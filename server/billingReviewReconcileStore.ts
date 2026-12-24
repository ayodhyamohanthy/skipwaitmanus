// The Drizzle side of PAY-invoice-reconcile: the narrow store the runner needs, built on the same outbox table.
import { and, asc, eq, isNull, or } from "drizzle-orm";
import { resolveBillingEnvironment } from "./chargebeeEnvironment";
import { bandedFoundingMemberships, billingReviewOutbox, tokenBalances } from "../drizzle/schema";
import { getDb } from "./db";
import type { HeldTerm, InvoiceTruth, ReconcileStore } from "./billingReviewReconcile";

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;

/**
 * What we hold for a subscription, named the way a support read would say it. The wallet is checked first because a
 * paid term lives there, then the founding membership, which names the subscription even when the wallet's own id has
 * drifted - the same two records the cancellation match uses.
 */
export async function heldTermFor(db: Db, subscriptionId: string): Promise<HeldTerm | null> {
  const [wallet] = await db.select().from(tokenBalances).where(eq(tokenBalances.subscriptionId, subscriptionId)).limit(1);
  if (wallet) {
    const amount = Number((wallet as { subscriptionAmount?: unknown }).subscriptionAmount ?? 0);
    return {
      record: `wallet:tokenBalances#${wallet.id}`,
      field: "subscriptionId",
      subscriptionId,
      planId: String(wallet.plan),
      amount: Number.isFinite(amount) ? amount : 0,
      currency: String((wallet as { subscriptionCurrency?: unknown }).subscriptionCurrency ?? ""),
    };
  }
  const [membership] = await db.select().from(bandedFoundingMemberships).where(eq(bandedFoundingMemberships.subscriptionId, subscriptionId)).limit(1);
  if (!membership?.userId) return null;
  const [memberWallet] = await db.select().from(tokenBalances).where(and(eq(tokenBalances.userId, membership.userId), eq(tokenBalances.role, "job_seeker"))).limit(1);
  const amount = Number((memberWallet as { subscriptionAmount?: unknown } | undefined)?.subscriptionAmount ?? 0);
  return {
    record: `membership:bandedFoundingMemberships#${membership.id}`,
    field: "subscriptionId",
    subscriptionId,
    planId: String(membership.planId),
    amount: Number.isFinite(amount) ? amount : 0,
    currency: String((memberWallet as { subscriptionCurrency?: unknown } | undefined)?.subscriptionCurrency ?? ""),
  };
}

/**
 * The provider's own answer for an invoice: what it is attached to now, which is the fact the parked row could not
 * carry. Read with the same credentials and site selection the rest of billing uses; an unreadable answer returns null
 * and the row simply stays parked for the reason it was parked for.
 */
export async function invoiceTruthFromChargebee(invoiceId: string, env: NodeJS.ProcessEnv = process.env): Promise<InvoiceTruth | null> {
  const site = resolveBillingEnvironment(env) === "live" ? env.CHARGEBEE_LIVE_SITE : env.CHARGEBEE_SITE;
  const apiKey = env.CHARGEBEE_API_KEY;
  if (!site?.trim() || !apiKey) return null;
  const authorization = `Basic ${Buffer.from(`${apiKey}:`).toString("base64")}`;
  const response = await fetch(`https://${site}.chargebee.com/api/v2/invoices/${encodeURIComponent(invoiceId)}`, {
    headers: { Authorization: authorization },
    signal: AbortSignal.timeout(8_000),
  }).catch(() => null);
  if (!response?.ok) return null;
  const invoice = (await response.json().catch(() => ({})))?.invoice as Record<string, unknown> | undefined;
  if (!invoice || invoice.id !== invoiceId) return null;
  const total = Number(invoice.total);
  return {
    subscriptionId: typeof invoice.subscription_id === "string" && invoice.subscription_id.length > 0 ? invoice.subscription_id : undefined,
    amount: Number.isFinite(total) ? total : undefined,
    currency: typeof invoice.currency_code === "string" ? invoice.currency_code.toUpperCase() : undefined,
    status: typeof invoice.status === "string" ? invoice.status : undefined,
  };
}

export function createDrizzleReconcileStore(database: () => Promise<Db | null> = getDb): ReconcileStore {
  const require = async () => {
    const db = await database();
    if (!db) throw new Error("Database unavailable");
    return db;
  };
  return {
    async listPending(limit) {
      const db = await require();
      // Pending rows, and accepted rows that were closed without any evidence of what closed them. The retry job emails
      // a parked row and marks it accepted; if that happens before this sweep, an accepted-but-unevidenced row is the
      // same silence in a different place, so it is answered here too rather than being skipped forever.
      const rows = await db.select({ id: billingReviewOutbox.id, payload: billingReviewOutbox.payload })
        .from(billingReviewOutbox)
        .where(or(
          eq(billingReviewOutbox.status, "pending"),
          and(eq(billingReviewOutbox.status, "accepted"), isNull(billingReviewOutbox.resolution)),
        ))
        .orderBy(asc(billingReviewOutbox.id))
        .limit(limit);
      return rows;
    },
    async heldTerm(subscriptionId) {
      return heldTermFor(await require(), subscriptionId);
    },
    async invoiceTruth(invoiceId) {
      await require();
      return invoiceTruthFromChargebee(invoiceId);
    },
    async resolve(id, input) {
      const db = await require();
      // "resolved" is its own terminal state, not "accepted": accepted means the alert email reached the provider, and
      // this row never needed one because the question it asked has an answer. The retry job only ever picks up pending
      // rows, so a resolved row is not emailed as an open question either way.
      await db.update(billingReviewOutbox).set({
        status: "resolved",
        resolution: input.note.slice(0, 200),
        resolvedAt: input.at,
        updatedAt: input.at,
      }).where(and(eq(billingReviewOutbox.id, id), or(
        eq(billingReviewOutbox.status, "pending"),
        and(eq(billingReviewOutbox.status, "accepted"), isNull(billingReviewOutbox.resolution)),
      )));
    },
    async stayParked(id, input) {
      const db = await require();
      await db.update(billingReviewOutbox).set({
        lastError: `${input.reason}: ${input.note}`.slice(0, 80),
        updatedAt: input.at,
      }).where(and(eq(billingReviewOutbox.id, id), or(
        eq(billingReviewOutbox.status, "pending"),
        and(eq(billingReviewOutbox.status, "accepted"), isNull(billingReviewOutbox.resolution)),
      )));
    },
  };
}
