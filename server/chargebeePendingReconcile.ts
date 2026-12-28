// Scheduled job "chargebee-pending-reconcile": a missed webhook can no longer
// leave a paid checkout without its credits.
//
// Chargebee retries a failed webhook up to 7 times over about 3 days, but the
// app only credited early when the buyer came back (credit-recovery). This job
// finds checkouts still pending after a grace period, re-reads the hosted page
// and invoice from Chargebee (read only), and credits through the same safe
// path as the webhook (fulfillChargebeePayment: one transaction, idempotent by
// event id and by the single pending row). It never credits on its own
// judgement: only a succeeded page with a fully paid invoice whose checkout
// intent, amount and currency match the pending row.
// Anything that is paid but cannot be matched is parked as requires_review and
// the administrator is alerted, exactly like the webhook and credit-recovery.
// Unpaid pending rows are normal (abandoned checkouts) and are only re-checked.
import { and, asc, eq, gt, isNotNull, isNull, lt, like, or } from "drizzle-orm";
import { bandedCheckoutIntents, paymentFulfillments, users } from "../drizzle/schema";
import { retrieveChargebeeHostedPage } from "./chargebee";
import { resolveBillingEnvironment, resolveChargebeeRuntime, resolveChargebeeRuntimeForEnvironment } from "./chargebeeEnvironment";
import { DEMO_TEST_BILLING_EMAIL, demoTestBillingEnabled, resolveBillingRuntimeForAccount } from "./demoTestBilling";
import { alertDemoTestWebhook } from "./demoTestBillingWebhook";
import { applyChargebeeSubscriptionEvent, fulfillChargebeePayment, getDb, listPendingSubscriptionCheckoutIntents, markChargebeePaymentForReview, markSubscriptionCheckoutIntentCancelled, markSubscriptionCheckoutIntentReview } from "./db";
import { createPaymentReviewAlerter, createRetiredPlanAlerter } from "./errorAlerting";
import { JobRunStoreUnavailableError } from "./jobRunStore";
import type { JobRunContext, JobRunOutput } from "./scheduledJobRunner";
import { retrieveCheckoutSubscription, subscriptionEventFromCheckoutPage, type RetrievedCheckoutSubscription } from "./chargebeeSubscriptionApi";
import type { TokenRole } from "./chargebee";

/** Wait this long after checkout: the webhook and Chargebee's first retries (2 and 8 minutes) normally land first. */
export const PENDING_GRACE_MS = 15 * 60_000;
/** Pending rows older than this are no longer re-checked automatically (admin review and credit-recovery still work). */
export const PENDING_MAX_AGE_MS = 7 * 24 * 60 * 60_000;
/** One row is re-read from Chargebee at most this often (under the hourly cron period so every tick can re-check). */
export const PENDING_RECHECK_MS = 45 * 60_000;
export const PENDING_RECONCILE_BATCH = 50;
/** A batch where this many rows or more cannot be read from Chargebee at all looks like a broken key or site, not abandoned checkouts. */
export const UNVERIFIABLE_ALARM_MIN = 3;

export type PendingPayment = { id: number; hostedPageId: string; checkoutIntentId: string; amount: number; currency: string; billingSite: "test" | "live" | null };
export type ReconciledHostedPage = { hostedPageId: string; invoiceId?: string; passThruContent?: string; amount?: number; currency?: string; paid: boolean };
export type ReviewReason = "provider_page_mismatch" | "provider_page_incomplete" | "reconciliation_rejected";

export type PendingReconcileDeps = {
  listPending: (olderThan: Date, newerThan: Date, recheckBefore: Date, limit: number) => Promise<PendingPayment[]>;
  /** `billingSite` is the row's own stamp; the page is read from that site, never another. */
  retrieveHostedPage: (hostedPageId: string, billingSite: "test" | "live") => Promise<ReconciledHostedPage | undefined>;
  fulfill: (input: { eventId: string; hostedPageId: string; invoiceId?: string; passThruContent: string; amount: number; currency: string }) => Promise<{ status: string }>;
  markReview: (paymentId: number, reason: ReviewReason) => Promise<void>;
  touch: (paymentId: number, checkedAt: Date) => Promise<void>;
  alert: (input: { paymentId: number; reason: string; expectedAmount: number; expectedCurrency: string; paidAmount: number; paidCurrency: string }) => Promise<unknown>;
};

export async function listPendingChargebeePayments(olderThan: Date, newerThan: Date, recheckBefore: Date, limit: number): Promise<PendingPayment[]> {
  const db = await getDb();
  if (!db) throw new JobRunStoreUnavailableError();
  const rows = await db.select({ id: paymentFulfillments.id, hostedPageId: paymentFulfillments.providerHostedPageId, checkoutIntentId: paymentFulfillments.checkoutIntentId, amount: paymentFulfillments.amount, currency: paymentFulfillments.currency, billingSite: paymentFulfillments.billingSite })
    .from(paymentFulfillments)
    .where(and(
      eq(paymentFulfillments.provider, "chargebee"),
      eq(paymentFulfillments.status, "pending"),
      like(paymentFulfillments.providerEventId, "pending:%"),
      lt(paymentFulfillments.createdAt, olderThan),
      gt(paymentFulfillments.createdAt, newerThan),
      or(isNull(paymentFulfillments.lastCheckedAt), lt(paymentFulfillments.lastCheckedAt, recheckBefore)),
    ))
    .orderBy(asc(paymentFulfillments.createdAt), asc(paymentFulfillments.id))
    .limit(limit);
  return rows.flatMap(row => row.hostedPageId && row.checkoutIntentId ? [{ id: row.id, hostedPageId: row.hostedPageId, checkoutIntentId: row.checkoutIntentId, amount: row.amount, currency: row.currency, billingSite: row.billingSite ?? null }] : []);
}

async function touchPending(paymentId: number, checkedAt: Date) {
  const db = await getDb();
  if (!db) throw new JobRunStoreUnavailableError();
  await db.update(paymentFulfillments).set({ lastCheckedAt: checkedAt }).where(and(eq(paymentFulfillments.id, paymentId), eq(paymentFulfillments.status, "pending")));
}

/**
 * MONEY-check-billing-site-stamp (D-1307): read a pending row's hosted page from the stamped site's own
 * runtime. The row's stamp selects the site; an unstamped row is never queried at all.
 */
export async function retrievePendingHostedPage(hostedPageId: string, billingSite: "test" | "live"): Promise<ReconciledHostedPage | undefined> {
  const runtime = resolveChargebeeRuntime(undefined, { ...process.env, BILLING_ENV: billingSite });
  return retrieveChargebeeHostedPage(hostedPageId, { site: runtime.site, apiKey: runtime.apiKey });
}

const DEFAULT_PENDING_RECONCILE_DEPS: PendingReconcileDeps = {
  listPending: listPendingChargebeePayments,
  retrieveHostedPage: retrievePendingHostedPage,
  fulfill: fulfillChargebeePayment,
  markReview: markChargebeePaymentForReview,
  touch: touchPending,
  alert: createPaymentReviewAlerter(),
};

export function createChargebeePendingReconcile(injected?: PendingReconcileDeps) {
  const deps = injected ?? DEFAULT_PENDING_RECONCILE_DEPS;
  const runLive = async ({ nowMs }: JobRunContext): Promise<JobRunOutput> => {
    const now = new Date(nowMs);
    const pending = await deps.listPending(new Date(nowMs - PENDING_GRACE_MS), new Date(nowMs - PENDING_MAX_AGE_MS), new Date(nowMs - PENDING_RECHECK_MS), PENDING_RECONCILE_BATCH);
    const output: JobRunOutput = { processed: 0, failed: 0 };
    let unverifiable = 0;
    let unstamped = 0;
    const fail = (error: unknown) => { output.failed += 1; if (output.firstError === undefined) output.firstError = error; };
    for (const row of pending) {
      try {
        // MONEY-check-billing-site-stamp (D-1307): ask a row's own stamped site, never a different site.
        // A row with no stamp stays explicitly unverifiable rather than being queried at the wrong site.
        if (!row.billingSite) { unstamped += 1; await deps.touch(row.id, now); continue; }
        const page = await deps.retrieveHostedPage(row.hostedPageId, row.billingSite);
        if (!page) { unverifiable += 1; await deps.touch(row.id, now); continue; }
        if (!page.paid) { await deps.touch(row.id, now); continue; }
        if (!page.passThruContent || !Number.isInteger(page.amount) || !page.currency) {
          await deps.markReview(row.id, "provider_page_incomplete");
          void deps.alert({ paymentId: row.id, reason: "provider_page_incomplete", expectedAmount: row.amount, expectedCurrency: row.currency, paidAmount: page.amount ?? 0, paidCurrency: page.currency ?? "" });
          continue;
        }
        if (page.passThruContent !== row.checkoutIntentId || page.amount !== row.amount || page.currency !== row.currency) {
          await deps.markReview(row.id, "provider_page_mismatch");
          void deps.alert({ paymentId: row.id, reason: "provider_page_mismatch", expectedAmount: row.amount, expectedCurrency: row.currency, paidAmount: page.amount as number, paidCurrency: page.currency });
          continue;
        }
        const result = await deps.fulfill({ eventId: `hosted_page:${page.hostedPageId}`, hostedPageId: page.hostedPageId, invoiceId: page.invoiceId, passThruContent: page.passThruContent, amount: page.amount as number, currency: page.currency });
        if (result.status === "credited") output.processed += 1;
        else if (result.status !== "duplicate") {
          await deps.markReview(row.id, "reconciliation_rejected");
          void deps.alert({ paymentId: row.id, reason: "reconciliation_rejected", expectedAmount: row.amount, expectedCurrency: row.currency, paidAmount: page.amount as number, paidCurrency: page.currency });
        }
      } catch (error) {
        fail(error);
      }
    }
    // Every row unreadable at once points at a wrong key, site or an outage:
    // fail the window so it is retried and reaches Sentry instead of looking clean.
    if (unverifiable >= UNVERIFIABLE_ALARM_MIN && unverifiable === pending.length) fail(new Error(`Chargebee could not be read for ${unverifiable} pending checkouts in one window; check the API key, site and BILLING_ENV`));
    if (unstamped > 0) output.notes = [`${unstamped} pending pack checkout row(s) have no billing-site stamp; left unverifiable without querying any site`];
    return output;
  };
  // QA-demo-test-billing-parts (D-393): the production job (no injected deps) also reconciles the fixed
  // demo seeker's TEST-site banded intents on the TEST runtime. An injected test run stays exactly the
  // live loop it asked for, so live recovery tests never read TEST intents.
  if (injected !== undefined) return runLive;
  const runDemoTest = createDemoTestPendingReconcile();
  return async (ctx: JobRunContext): Promise<JobRunOutput> => mergeJobOutputs(await runLive(ctx), await runDemoTest(ctx));
}

/** Adds one run's counts to another, keeping the first error either reported. */
export function mergeJobOutputs(live: JobRunOutput, extra: JobRunOutput): JobRunOutput {
  return {
    processed: live.processed + extra.processed,
    failed: live.failed + extra.failed,
    ...(live.firstError !== undefined ? { firstError: live.firstError } : extra.firstError !== undefined ? { firstError: extra.firstError } : {}),
  };
}

// ---- GO-LIVE-1b ruling 3: pending pass checkouts reconcile the same way ----

export const SUBSCRIPTION_PENDING_GRACE_MS = 10 * 60_000; // >10 minutes old
export const SUBSCRIPTION_PENDING_MAX_AGE_MS = 3 * 86_400_000; // <3 days old
export const SUBSCRIPTION_RECONCILE_BATCH = 25; // <=25 per run

export type PendingSubscriptionIntentRow = {
  id: number;
  hostedPageId: string;
  checkoutIntentId: string;
  userId: number;
  role: TokenRole;
  plan: string;
  itemPriceId: string;
  currency: string;
  /** The site that issued this page (RECOVERY-site-from-intent, 28 Dec 2026). The row is the only thing that knows. */
  site: "test" | "live" | null;
};

export type SubscriptionReconcileDeps = {
  listPendingIntents: (olderThan: Date, newerThan: Date, limit: number) => Promise<PendingSubscriptionIntentRow[]>;
  /** `site` is the row's own stamp: the page is read from the site that issued it, never the process default. */
  retrieveCheckout: (hostedPageId: string, site: "test" | "live" | null) => Promise<RetrievedCheckoutSubscription | null>;
  applySubscriptionEvent: (input: NonNullable<ReturnType<typeof subscriptionEventFromCheckoutPage>>) => Promise<{ status?: string; reason?: string }>;
  cancelIntent: (hostedPageId: string, failureReason: string) => Promise<void>;
  markIntentReview: (hostedPageId: string, reviewReason: string) => Promise<void>;
  alert: (input: { eventId?: string; eventType?: string; subscriptionId?: string; itemPriceId?: string }) => Promise<unknown>;
};

/**
 * RECOVERY-site-from-intent (28 Dec 2026), job side: the hourly subscription reconciler used to read every page
 * from the process runtime (BILLING_ENV=live), so a TEST page id was looked up on the LIVE site, answered null and
 * sat "pending" for three days. The intent row records its site; that is the site the page is read from. Only a row
 * with no site at all (written before migration 0063) falls back to the configured environment.
 */
export async function retrieveCheckoutFromIntentSite(hostedPageId: string, site: "test" | "live" | null) {
  const runtime = resolveChargebeeRuntimeForEnvironment(site ?? resolveBillingEnvironment());
  return retrieveCheckoutSubscription(runtime, hostedPageId);
}

/**
 * GO-LIVE-1b: the safety net under a missed webhook. Pending pass checkouts
 * older than 10 minutes (the return page recovers fresher ones) and younger
 * than 3 days re-check their provider checkout page: a paid one activates
 * through the same single activation path, an expired unpaid one marks its
 * intent cancelled, a disagreement alerts the owner, and one failure never
 * stops the run. The 3-day window is a hard bound: a paid pass never sits
 * unactivated beyond it without the webhook alert (GO-LIVE-1b ruling 4).
 */
export function createSubscriptionPendingReconcile(deps: SubscriptionReconcileDeps = {
  listPendingIntents: (olderThan, newerThan, limit) => listPendingSubscriptionCheckoutIntents(olderThan, newerThan, limit),
  retrieveCheckout: retrieveCheckoutFromIntentSite,
  applySubscriptionEvent: applyChargebeeSubscriptionEvent,
  cancelIntent: markSubscriptionCheckoutIntentCancelled,
  markIntentReview: markSubscriptionCheckoutIntentReview,
  alert: input => createRetiredPlanAlerter()({ ...input, reason: "unlinked_subscription" }),
}) {
  return async function runSubscriptionPendingReconcile({ nowMs }: JobRunContext): Promise<JobRunOutput> {
    let firstError: unknown;
    const current = new Date(nowMs);
    const olderThan = new Date(current.getTime() - SUBSCRIPTION_PENDING_GRACE_MS);
    const newerThan = new Date(current.getTime() - SUBSCRIPTION_PENDING_MAX_AGE_MS);
    const intents = await deps.listPendingIntents(olderThan, newerThan, SUBSCRIPTION_RECONCILE_BATCH);
    let activated = 0, cancelled = 0, stillPending = 0, review = 0, failed = 0;
    for (const intent of intents) {
      try {
        const page = await deps.retrieveCheckout(intent.hostedPageId, intent.site);
        if (!page) { stillPending += 1; continue; }
        if (page.state === "cancelled" || page.state === "expired") {
          await deps.cancelIntent(intent.hostedPageId, "checkout_expired");
          cancelled += 1;
          continue;
        }
        if (page.state !== "succeeded") { stillPending += 1; continue; }
        const event = subscriptionEventFromCheckoutPage(page);
        const mismatched = !event || page.passThruContent !== intent.checkoutIntentId
          || (event.itemPriceId && event.itemPriceId !== intent.itemPriceId)
          || (event.currency && event.currency !== intent.currency);
        if (mismatched) {
          review += 1;
          await deps.markIntentReview(intent.hostedPageId, "review_mismatch");
          void deps.alert({ eventId: event?.eventId ?? `hosted_page:${intent.hostedPageId}`, eventType: "subscription_reconcile", subscriptionId: event?.subscriptionId, itemPriceId: event?.itemPriceId }).catch(() => undefined);
          continue;
        }
        // QA review (#359 finding 2): "activated" is only claimed for a status that keeps access.
        if (event.status !== "active" && event.status !== "non_renewing") {
          review += 1;
          await deps.markIntentReview(intent.hostedPageId, "review_status");
          void deps.alert({ eventId: event.eventId, eventType: "subscription_reconcile", subscriptionId: event.subscriptionId, itemPriceId: event.itemPriceId }).catch(() => undefined);
          continue;
        }
        const result = await deps.applySubscriptionEvent(event);
        if (result?.status === "applied" || result?.status === "duplicate") { activated += 1; continue; }
        review += 1;
        await deps.markIntentReview(intent.hostedPageId, "review_refused");
        void deps.alert({ eventId: event.eventId, eventType: "subscription_reconcile", subscriptionId: event.subscriptionId, itemPriceId: event.itemPriceId }).catch(() => undefined);
      } catch (error) {
        failed += 1;
        if (firstError === undefined) firstError = error;
        console.error("[Chargebee] subscription reconcile intent failed", { hostedPageId: intent.hostedPageId, error });
      }
    }
    console.log(`[Chargebee] subscription reconcile: ${activated} activated, ${cancelled} expired, ${stillPending} pending, ${review} review, ${failed} failed of ${intents.length}`);
    return { processed: intents.length, failed, firstError };
  };
}

// ---- QA-demo-test-billing-parts (D-393): the demo seeker's TEST-site banded intents reconcile on the TEST runtime ----

export const DEMO_TEST_PENDING_RECONCILE_BATCH = 25;
/** TEST banded checkouts older than this are no longer auto-rechecked (the webhook and manual recovery still work). */
export const DEMO_TEST_PENDING_MAX_AGE_MS = 3 * 86_400_000;

export type DemoTestPendingIntent = { id: number; kind: "plan" | "referral"; hostedPageId: string; checkoutIntentId: string; userId: number | null; expectedTotal: number; currency: string };
export type DemoTestPendingReconcileDeps = {
  enabled: () => boolean;
  demoSeekerUserId: () => Promise<number | null>;
  listPending: (olderThan: Date, newerThan: Date, recheckBefore: Date, limit: number) => Promise<DemoTestPendingIntent[]>;
  retrieveHostedPage: (hostedPageId: string) => Promise<ReconciledHostedPage | undefined>;
  retrieveCheckout: (hostedPageId: string) => Promise<RetrievedCheckoutSubscription | null>;
  fulfillReferral: (input: { eventId: string; hostedPageId: string; invoiceId?: string; passThruContent: string; amount: number; currency: string; site: "test" }) => Promise<{ status: string; reason?: string }>;
  applyPlanSubscription: (input: NonNullable<ReturnType<typeof subscriptionEventFromCheckoutPage>> & { site: "test" }) => Promise<{ status?: string; reason?: string }>;
  markReview: (intentId: number, reason: string) => Promise<void>;
  cancelPlanIntent: (hostedPageId: string, failureReason: string) => Promise<void>;
  touch: (intentId: number, checkedAt: Date) => Promise<void>;
  alert: (input: { intentId: number; kind: string; reason: string }) => Promise<unknown>;
};

async function listPendingDemoTestBandedIntents(olderThan: Date, newerThan: Date, recheckBefore: Date, limit: number): Promise<DemoTestPendingIntent[]> {
  const db = await getDb();
  if (!db) throw new JobRunStoreUnavailableError();
  const rows = await db.select({
    id: bandedCheckoutIntents.id, kind: bandedCheckoutIntents.kind, hostedPageId: bandedCheckoutIntents.hostedPageId,
    checkoutIntentId: bandedCheckoutIntents.checkoutIntentId, userId: bandedCheckoutIntents.userId,
    expectedTotal: bandedCheckoutIntents.expectedTotal, currency: bandedCheckoutIntents.currency,
  }).from(bandedCheckoutIntents).where(and(
    eq(bandedCheckoutIntents.site, "test"),
    eq(bandedCheckoutIntents.status, "pending"),
    isNotNull(bandedCheckoutIntents.hostedPageId),
    lt(bandedCheckoutIntents.createdAt, olderThan),
    gt(bandedCheckoutIntents.createdAt, newerThan),
    or(isNull(bandedCheckoutIntents.lastCheckedAt), lt(bandedCheckoutIntents.lastCheckedAt, recheckBefore)),
  )).orderBy(asc(bandedCheckoutIntents.createdAt), asc(bandedCheckoutIntents.id)).limit(limit);
  return rows.flatMap(row => row.hostedPageId ? [{ id: row.id, kind: row.kind, hostedPageId: row.hostedPageId, checkoutIntentId: row.checkoutIntentId, userId: row.userId, expectedTotal: row.expectedTotal, currency: row.currency }] : []);
}

async function markDemoTestBandedIntentReview(intentId: number, reason: string) {
  const db = await getDb();
  if (!db) throw new JobRunStoreUnavailableError();
  await db.update(bandedCheckoutIntents).set({ status: "requires_review", failureReason: reason.slice(0, 255), lastCheckedAt: new Date() }).where(and(eq(bandedCheckoutIntents.id, intentId), eq(bandedCheckoutIntents.status, "pending")));
}

async function touchDemoTestBandedIntent(intentId: number, checkedAt: Date) {
  const db = await getDb();
  if (!db) throw new JobRunStoreUnavailableError();
  await db.update(bandedCheckoutIntents).set({ lastCheckedAt: checkedAt }).where(and(eq(bandedCheckoutIntents.id, intentId), eq(bandedCheckoutIntents.status, "pending")));
}

async function demoTestSeekerUserId(): Promise<number | null> {
  const db = await getDb();
  if (!db) throw new JobRunStoreUnavailableError();
  const [row] = await db.select({ id: users.id }).from(users).where(eq(users.email, DEMO_TEST_BILLING_EMAIL)).limit(1);
  return row?.id ?? null;
}

function demoTestRuntime() {
  return resolveBillingRuntimeForAccount({ email: DEMO_TEST_BILLING_EMAIL });
}

async function retrieveDemoTestHostedPage(hostedPageId: string): Promise<ReconciledHostedPage | undefined> {
  try {
    const runtime = demoTestRuntime();
    return await retrieveChargebeeHostedPage(hostedPageId, { site: runtime.site, apiKey: runtime.apiKey });
  } catch { return undefined; }
}

async function retrieveDemoTestCheckout(hostedPageId: string): Promise<RetrievedCheckoutSubscription | null> {
  try {
    const runtime = demoTestRuntime();
    return await retrieveCheckoutSubscription(runtime, hostedPageId);
  } catch { return null; }
}

async function demoTestAlert(input: { intentId: number; kind: string; reason: string }) {
  return alertDemoTestWebhook({ eventId: `demo-test-intent:${input.intentId}`, eventType: `test_reconcile_${input.kind}`, reason: input.reason });
}

export const defaultDemoTestPendingReconcileDeps: DemoTestPendingReconcileDeps = {
  enabled: () => demoTestBillingEnabled(),
  demoSeekerUserId: demoTestSeekerUserId,
  listPending: listPendingDemoTestBandedIntents,
  retrieveHostedPage: retrieveDemoTestHostedPage,
  retrieveCheckout: retrieveDemoTestCheckout,
  fulfillReferral: async input => fulfillChargebeePayment(input),
  applyPlanSubscription: async input => applyChargebeeSubscriptionEvent(input),
  markReview: markDemoTestBandedIntentReview,
  cancelPlanIntent: markSubscriptionCheckoutIntentCancelled,
  touch: touchDemoTestBandedIntent,
  alert: demoTestAlert,
};

/** Reconciles pending TEST-site banded intents for the fixed demo seeker on the TEST runtime only. */
export function createDemoTestPendingReconcile(deps: DemoTestPendingReconcileDeps = defaultDemoTestPendingReconcileDeps) {
  return async ({ nowMs }: JobRunContext): Promise<JobRunOutput> => {
    if (!deps.enabled()) return { processed: 0, failed: 0 };
    const now = new Date(nowMs);
    const olderThan = new Date(nowMs - PENDING_GRACE_MS);
    const newerThan = new Date(nowMs - DEMO_TEST_PENDING_MAX_AGE_MS);
    const recheckBefore = new Date(nowMs - PENDING_RECHECK_MS);
    const intents = await deps.listPending(olderThan, newerThan, recheckBefore, DEMO_TEST_PENDING_RECONCILE_BATCH);
    let processed = 0;
    let failed = 0;
    let firstError: unknown;
    const fail = (error: unknown) => { failed += 1; if (firstError === undefined) firstError = error; };
    const demoId = await deps.demoSeekerUserId();
    for (const intent of intents) {
      const alertRefusal = (reason: string) => { void deps.alert({ intentId: intent.id, kind: intent.kind, reason }).catch(() => undefined); };
      try {
        if (demoId === null || intent.userId !== demoId) {
          await deps.markReview(intent.id, "non_demo_account");
          alertRefusal("non_demo_account");
          continue;
        }
        if (intent.kind === "plan") {
          const page = await deps.retrieveCheckout(intent.hostedPageId);
          if (!page) { await deps.touch(intent.id, now); continue; }
          if (page.state === "cancelled" || page.state === "expired") { await deps.cancelPlanIntent(intent.hostedPageId, "checkout_expired"); await deps.touch(intent.id, now); processed += 1; continue; }
          if (page.state !== "succeeded") { await deps.touch(intent.id, now); continue; }
          const event = subscriptionEventFromCheckoutPage(page);
          const mismatched = !event || page.passThruContent !== intent.checkoutIntentId || (event.currency && event.currency !== intent.currency);
          if (mismatched) { await deps.markReview(intent.id, "review_mismatch"); alertRefusal("review_mismatch"); continue; }
          if (event.status !== "active" && event.status !== "non_renewing") { await deps.markReview(intent.id, "review_status"); alertRefusal("review_status"); continue; }
          const result = await deps.applyPlanSubscription({ ...event, site: "test" });
          if (result?.status === "applied" || result?.status === "duplicate") { processed += 1; continue; }
          await deps.markReview(intent.id, "review_refused");
          alertRefusal(result?.reason ?? "review_refused");
          continue;
        }
        const page = await deps.retrieveHostedPage(intent.hostedPageId);
        if (!page) { await deps.touch(intent.id, now); continue; }
        if (!page.paid) { await deps.touch(intent.id, now); continue; }
        if (!page.passThruContent || !Number.isInteger(page.amount) || !page.currency) { await deps.markReview(intent.id, "review_incomplete"); alertRefusal("review_incomplete"); continue; }
        if (page.passThruContent !== intent.checkoutIntentId || page.amount !== intent.expectedTotal || page.currency !== intent.currency) { await deps.markReview(intent.id, "review_mismatch"); alertRefusal("review_mismatch"); continue; }
        const result = await deps.fulfillReferral({ eventId: `hosted_page:${page.hostedPageId}`, hostedPageId: page.hostedPageId, invoiceId: page.invoiceId, passThruContent: page.passThruContent, amount: page.amount as number, currency: page.currency, site: "test" });
        if (result.status === "credited" || result.status === "duplicate") { processed += 1; continue; }
        await deps.markReview(intent.id, "reconciliation_rejected");
        alertRefusal(result.reason ?? "reconciliation_rejected");
      } catch (error) { fail(error); }
    }
    console.log(`[Chargebee] demo TEST reconcile: ${processed} processed, ${failed} failed of ${intents.length}`);
    return { processed, failed, firstError };
  };
}
