// The Drizzle side of PAY-invoice-reconcile: the narrow store the runner needs, built on the same outbox table.
import { and, asc, eq, isNull, or } from "drizzle-orm";
import { resolveChargebeeRuntime, type ChargebeeRuntime } from "./chargebeeEnvironment";
import { bandedFoundingMemberships, billingReviewOutbox, tokenBalances, users } from "../drizzle/schema";
import { getDb } from "./db";
import { bandedPlanItemPriceId } from "../shared/bandedCatalog";
import { PLAN_FAMILY_IDS, planFeeMinor, type PlanPriceBook } from "../shared/planFamily";
import type { CatalogPlan, HeldTerm, InvoiceTruth, ReconcileStore } from "./billingReviewReconcile";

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
/**
 * The site and key for this process, or null when billing is not configured. Both come from the one resolver the rest of
 * billing uses, because BILLING_ENV selects the credential set process-wide: live reads CHARGEBEE_LIVE_SITE with
 * CHARGEBEE_LIVE_API_KEY, test reads CHARGEBEE_SITE with CHARGEBEE_API_KEY.
 *
 * This used to take the site from BILLING_ENV and then read the key from CHARGEBEE_API_KEY regardless. On the live Worker
 * that variable is not set at all, so every read returned null before a request was made and the parked row said the
 * provider could not be read when in fact the provider was never asked. Read-only either way: this file only ever GETs.
 */
function chargebeeRuntimeOrNull(env: NodeJS.ProcessEnv): ChargebeeRuntime | null {
  try {
    return resolveChargebeeRuntime(undefined, env);
  } catch {
    return null;
  }
}

export async function invoiceTruthFromChargebee(invoiceId: string, env: NodeJS.ProcessEnv = process.env): Promise<InvoiceTruth | null> {
  const runtime = chargebeeRuntimeOrNull(env);
  if (!runtime) return { unread: "billing credentials are not configured for this environment" };
  const authorization = `Basic ${Buffer.from(`${runtime.apiKey}:`).toString("base64")}`;
  const response = await fetch(`https://${runtime.site}.chargebee.com/api/v2/invoices/${encodeURIComponent(invoiceId)}`, {
    headers: { Authorization: authorization },
    signal: AbortSignal.timeout(8_000),
  }).catch(() => null);
  // Each of these answers "unread", never "empty": the caller writes it into the row's lastError, and the status the
  // provider did send is the most useful thing an operator can be given.
  if (!response) return { unread: "the provider did not answer within 8s" };
  if (!response.ok) return { unread: `the provider answered ${response.status}${response.statusText ? ` ${response.statusText}` : ""}` };
  const invoice = (await response.json().catch(() => ({})))?.invoice as Record<string, unknown> | undefined;
  if (!invoice) return { unread: "the provider answered without an invoice body" };
  if (invoice.id !== invoiceId) return { unread: `the provider answered with invoice ${String(invoice.id)} instead of ${invoiceId}` };
  const total = Number(invoice.total);
  return {
    subscriptionId: typeof invoice.subscription_id === "string" && invoice.subscription_id.length > 0 ? invoice.subscription_id : undefined,
    amount: Number.isFinite(total) ? total : undefined,
    currency: typeof invoice.currency_code === "string" ? invoice.currency_code.toUpperCase() : undefined,
    status: typeof invoice.status === "string" ? invoice.status : undefined,
    // PAY-invoice-reconcile (owner, 24 Dec 2026): an invoice that names no subscription still says who paid, and the
    // paying account is what a resolution has to match on. The id alone is not enough to find the account, so the
    // customer record is read for its verified email in customerTermFor below.
    customerId: typeof invoice.customer_id === "string" && invoice.customer_id.length > 0 ? invoice.customer_id : undefined,
  };
}

/**
 * The provider's own record of a customer, read for the one field that maps it to an account of ours: the email.
 * `users.chargebeeCustomerId` is empty on accounts created before D-079, so the id alone would find nobody. An
 * unreadable answer returns null and the row stays parked rather than being closed on a guess.
 */
export async function chargebeeCustomerEmail(customerId: string, env: NodeJS.ProcessEnv = process.env): Promise<string | null> {
  const runtime = chargebeeRuntimeOrNull(env);
  if (!runtime) return null;
  const authorization = `Basic ${Buffer.from(`${runtime.apiKey}:`).toString("base64")}`;
  const response = await fetch(`https://${runtime.site}.chargebee.com/api/v2/customers/${encodeURIComponent(customerId)}`, {
    headers: { Authorization: authorization },
    signal: AbortSignal.timeout(8_000),
  }).catch(() => null);
  if (!response?.ok) return null;
  const customer = (await response.json().catch(() => ({})))?.customer as Record<string, unknown> | undefined;
  if (!customer || customer.id !== customerId) return null;
  return typeof customer.email === "string" && customer.email.trim().length > 0 ? customer.email.trim() : null;
}

/**
 * What the paying account holds, found from the invoice's own customer id. The column is checked first because it is
 * ours and exact; the provider's customer email is the fallback, because most accounts predate the column. The record
 * and field named here are what a support read would quote, the same way the subscription path names the wallet.
 */
export async function customerTermFor(
  db: Db,
  customerId: string,
  readCustomerEmail: (customerId: string) => Promise<string | null> = chargebeeCustomerEmail,
): Promise<HeldTerm | null> {
  const [byColumn] = await db.select({ id: users.id }).from(users).where(eq(users.chargebeeCustomerId, customerId)).limit(1);
  let userId = byColumn?.id;
  if (!userId) {
    const email = await readCustomerEmail(customerId).catch(() => null);
    if (!email) return null;
    const [byEmail] = await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
    userId = byEmail?.id;
  }
  if (!userId) return null;
  const [wallet] = await db.select().from(tokenBalances).where(and(eq(tokenBalances.userId, userId), eq(tokenBalances.role, "job_seeker"))).limit(1);
  if (!wallet) return null;
  const amount = Number((wallet as { subscriptionAmount?: unknown }).subscriptionAmount ?? 0);
  const subscriptionId = (wallet as { subscriptionId?: unknown }).subscriptionId;
  return {
    record: `wallet:tokenBalances#${wallet.id}`,
    field: "customerId",
    subscriptionId: typeof subscriptionId === "string" ? subscriptionId : "",
    planId: String(wallet.plan),
    amount: Number.isFinite(amount) ? amount : 0,
    currency: String((wallet as { subscriptionCurrency?: unknown }).subscriptionCurrency ?? ""),
  };
}

/** What this amount buys in the frozen price book, or null when it buys no plan at all. */
export function catalogPlanFor(amount: number, currency: string): CatalogPlan | null {
  const book = currency.toUpperCase() === "USD" ? "USD" : currency.toUpperCase() === "INR" ? "INR" : null;
  if (!book) return null;
  for (const planId of PLAN_FAMILY_IDS) {
    if (planFeeMinor(planId, book as PlanPriceBook) === amount) return { planId, itemPriceId: bandedPlanItemPriceId(planId, book as PlanPriceBook) };
  }
  return null;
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
    async customerTerm(customerId) {
      return customerTermFor(await require(), customerId);
    },
    async catalogPlan(amount, currency) {
      return catalogPlanFor(amount, currency);
    },
    async settle(id, input) {
      const db = await require();
      // A row that bought nothing is closed like a resolved one, with the reason it needed nothing written where the
      // evidence goes, so an operator reading the table sees why it closed rather than an unexplained terminal state.
      await db.update(billingReviewOutbox).set({
        status: "resolved",
        resolution: `settled: ${input.note}`.slice(0, 200),
        resolvedAt: input.at,
        updatedAt: input.at,
      }).where(and(eq(billingReviewOutbox.id, id), or(
        eq(billingReviewOutbox.status, "pending"),
        and(eq(billingReviewOutbox.status, "accepted"), isNull(billingReviewOutbox.resolution)),
      )));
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
        lastError: `${input.reason}: ${input.note}`.slice(0, 255),
        updatedAt: input.at,
      }).where(and(eq(billingReviewOutbox.id, id), or(
        eq(billingReviewOutbox.status, "pending"),
        and(eq(billingReviewOutbox.status, "accepted"), isNull(billingReviewOutbox.resolution)),
      )));
    },
  };
}
