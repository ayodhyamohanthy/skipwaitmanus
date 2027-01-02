// Caller-driven pending recovery (28 Dec 2026).
//
// The return page used to be the only thing that recovered a paid checkout, and it only posted when the browser
// still held a marker in sessionStorage. Close the tab, switch device, or clear storage and the payment sat pending
// until the hourly reconcile job - which only looks at rows older than its grace period.
//
// This module answers one question for one caller: "of my own open checkouts, is the newest one already paid?" It
// never lists another user's row (the queries are scoped by userId in SQL), it never creates a checkout, and it
// delegates the actual crediting to the two existing reconcile functions so the money path is unchanged - same
// single activation path, same idempotency, same review parking.
import {
  createDemoTestPendingReconcile,
  createSubscriptionPendingReconcile,
  defaultDemoTestPendingReconcileDeps,
  type DemoTestPendingIntent,
  type PendingSubscriptionIntentRow,
} from "./chargebeePendingReconcile";
import { applyChargebeeSubscriptionEvent, getBandedCheckoutIntentStatus, getSubscriptionCheckoutIntent, listCallerOpenBandedIntents, listCallerOpenSubscriptionIntents, markSubscriptionCheckoutIntentCancelled, markSubscriptionCheckoutIntentReview } from "./db";
import { resolveBillingEnvironment, resolveChargebeeRuntimeForEnvironment } from "./chargebeeEnvironment";
import { retrieveCheckoutSubscription } from "./chargebeeSubscriptionApi";
import { createRetiredPlanAlerter } from "./errorAlerting";
import type { TokenRole } from "./chargebee";

/** Only checkouts from the last day are recovered this way; older ones are the reconcile job's or an admin's problem. */
export const PENDING_RECOVERY_MAX_AGE_MS = 24 * 60 * 60_000;

export type PendingRecoveryOutcome = {
  /** activated: the checkout is paid and credited. pending: not paid yet (or Chargebee has not settled it). */
  status: "activated" | "pending" | "requires_review" | "cancelled" | "nothing_to_recover";
  hostedPageId?: string;
  /** Which site answered, so the caller can tell a TEST page from a LIVE one. */
  site?: "test" | "live";
  /** Why nothing could be resolved. Only set with requires_review. */
  reason?: "checkout_not_resolvable_here" | "checkout_requires_review";
};

type RecoverInput = { userId: number; role: TokenRole; nowMs?: number };

async function outcomeForBandedIntent(intentId: number, hostedPageId: string): Promise<PendingRecoveryOutcome> {
  const row = await getBandedCheckoutIntentStatus(intentId);
  if (!row) return { status: "nothing_to_recover", hostedPageId, site: "test" };
  if (row.status === "fulfilled") return { status: "activated", hostedPageId, site: "test" };
  if (row.status === "requires_review") return { status: "requires_review", hostedPageId, site: "test" };
  if (row.status === "cancelled") return { status: "cancelled", hostedPageId, site: "test" };
  return { status: "pending", hostedPageId, site: "test" };
}

async function recoverBandedTestIntent(intent: DemoTestPendingIntent, nowMs: number): Promise<PendingRecoveryOutcome> {
  const run = createDemoTestPendingReconcile({
    ...defaultDemoTestPendingReconcileDeps,
    // The caller is asking about a checkout that may be seconds old, so the batch window is bypassed on purpose:
    // this one row is handed straight to the same per-intent body the job uses.
    listPending: async () => [intent],
  });
  await run({ nowMs });
  return outcomeForBandedIntent(intent.id, intent.hostedPageId);
}

type SubscriptionIntentWithSite = PendingSubscriptionIntentRow & { site?: string | null };

async function recoverSubscriptionIntent(intent: SubscriptionIntentWithSite, nowMs: number): Promise<PendingRecoveryOutcome> {
  const run = createSubscriptionPendingReconcile({
    listPendingIntents: async () => [intent],
    retrieveCheckout: async (pageId, site) => retrieveCheckoutSubscription(resolveChargebeeRuntimeForEnvironment(site ?? resolveBillingEnvironment()), pageId),
    applySubscriptionEvent: applyChargebeeSubscriptionEvent,
    cancelIntent: markSubscriptionCheckoutIntentCancelled,
    markIntentReview: markSubscriptionCheckoutIntentReview,
    alert: input => createRetiredPlanAlerter()({ ...input, reason: "unlinked_subscription" }),
  });
  await run({ nowMs });
  const after = await getSubscriptionCheckoutIntent(intent.hostedPageId);
  if (!after) return { status: "nothing_to_recover", hostedPageId: intent.hostedPageId };
  const site: "test" | "live" = intent.site === "test" ? "test" : "live";
  if (after.status === "activated") return { status: "activated", hostedPageId: intent.hostedPageId, site };
  if (after.status === "cancelled") return { status: "cancelled", hostedPageId: intent.hostedPageId, site };
  if (after.failureReason) return { status: "requires_review", hostedPageId: intent.hostedPageId, site };
  return { status: "pending", hostedPageId: intent.hostedPageId, site };
}

/**
 * Reconcile the caller's own open checkouts, newest first.
 *
 * `pending` is only ever returned when something is genuinely in flight - a provider page we read and that has not
 * settled yet. It is never a resting state: a checkout we cannot read at all is not "still confirming", so the next
 * candidate is tried, and when none of them can be read the caller is told a person will look at it instead of being
 * left on a spinner. Safe to call on every page load and safe to call twice: the second call finds the intent no
 * longer pending and answers "activated" without touching the wallet again.
 */
export async function recoverCallerPendingCheckout(input: RecoverInput): Promise<PendingRecoveryOutcome> {
  const nowMs = input.nowMs ?? Date.now();
  const since = new Date(nowMs - PENDING_RECOVERY_MAX_AGE_MS);
  const [bandedRows, subscriptionRows] = await Promise.all([
    listCallerOpenBandedIntents(input.userId, since),
    listCallerOpenSubscriptionIntents(input.userId, input.role, since),
  ]);
  if (!bandedRows.length && !subscriptionRows.length) return { status: "nothing_to_recover" };

  // One ordered walk across both tables. A banded row and its subscription row describe one payment; when their
  // timestamps tie the banded row goes first, because reconciling both would be two writes for one checkout.
  const candidates = [
    ...bandedRows.map(row => ({ type: "banded" as const, at: row.createdAt.getTime(), banded: row })),
    ...subscriptionRows.map(row => ({ type: "subscription" as const, at: row.createdAt.getTime(), subscription: row })),
  ].sort((a, b) => b.at - a.at || (a.type === "banded" ? -1 : 1));

  // A live banded checkout is recovered through its subscription row, which is where the grant lives.
  const subscriptionPages = new Set(subscriptionRows.map(row => row.hostedPageId).filter(Boolean));
  let lastSeen: { hostedPageId?: string; site?: "test" | "live" } | undefined;

  for (const candidate of candidates) {
    if (candidate.type === "banded") {
      const row = candidate.banded;
      if (!row.hostedPageId) continue;
      lastSeen = { hostedPageId: row.hostedPageId, site: row.site === "test" ? "test" : "live" };
      if (row.site !== "test") {
        // Nothing readable on this row alone: if a subscription row exists for the same page the subscription
        // candidate covers it, and if it does not, the next candidate is the buyer's other checkout.
        if (subscriptionPages.has(row.hostedPageId)) continue;
        continue;
      }
      const outcome = await recoverBandedTestIntent({
        id: row.id,
        kind: row.kind === "referral" ? "referral" : "plan",
        hostedPageId: row.hostedPageId,
        checkoutIntentId: row.checkoutIntentId,
        userId: row.userId,
        expectedTotal: row.expectedTotal,
        currency: row.currency,
      }, nowMs);
      // The provider answered and the page has not settled: that is in flight, and it is an answer. Only a row we
      // could not read at all falls through to the next candidate.
      return outcome;
    }
    const row = candidate.subscription;
    if (!row.hostedPageId) continue;
    lastSeen = { hostedPageId: row.hostedPageId, site: row.site === "test" ? "test" : "live" };
    const outcome = await recoverSubscriptionIntent({
      id: row.id,
      hostedPageId: row.hostedPageId,
      checkoutIntentId: row.checkoutIntentId,
      userId: row.userId,
      role: row.role,
      plan: row.plan,
      itemPriceId: row.itemPriceId,
      currency: row.currency,
      // The site travels with the row: without it the reconciler would read a TEST page on the LIVE site.
      site: row.site ?? null,
    } as SubscriptionIntentWithSite, nowMs);
    return outcome;
  }

  // Every candidate was unreadable or unsettled and none could be resolved. A person looks at that checkout; the
  // buyer is not told it is still confirming.
  return { status: "requires_review", hostedPageId: lastSeen?.hostedPageId, site: lastSeen?.site, reason: "checkout_not_resolvable_here" };
}
