// PAY-invoice-reconcile (owner, 22 Dec 2026): a parked row is not a verdict, it is a question waiting for an answer.
// Invoice #1 was parked at 2026-12-20T23:21:05Z as an unmatched paid invoice and the plan it paid for was granted at
// 2026-12-21T00:00:22Z - thirty-nine minutes later. Nothing ever went back to the row, so it stayed parked forever.
// This module answers the question again, and only closes it when the reason it was parked for is actually gone.
//
// Two rules the owner set, both load-bearing:
//   1. Resolve only what now matches, and record what matched it - which record, which field, and when. A row closed
//      without its evidence is the same silence in a different place.
//   2. Never resolve a row whose reason is still true. If the invoice is matched but the amount does not reconcile,
//      it stays parked with the difference written into the row. Resolution is for the reason being gone, not for
//      something nearby having appeared.

/** What a parked unmatched-invoice row says about the payment it could not place. */
export type ParkedInvoiceEvidence = {
  invoiceId: string;
  amount: number;
  currency: string;
  subscriptionId?: string;
  parkedReason: string;
};

/** What we now hold for the subscription the invoice names, if we hold it at all. */
export type HeldTerm = {
  /** The record that resolved it, named the way a support read would say it: "wallet:tokenBalances#42". */
  record: string;
  field: string;
  subscriptionId: string;
  planId: string;
  amount: number;
  currency: string;
};

export type InvoiceResolution =
  | { status: "resolve"; record: string; field: string; subscriptionId: string; note: string }
  | { status: "stay"; reason: "no_subscription_on_invoice" | "subscription_not_held" | "amount_mismatch" | "currency_mismatch"; note: string };

/** "unmatched_invoice invoice=1 amount=22900 INR reason=unpriced_amount" -> its parts. */
export function parkedInvoiceEvidenceOf(payload: string | null | undefined): ParkedInvoiceEvidence | null {
  if (!payload) return null;
  let evidence: Record<string, unknown>;
  try {
    const parsed = JSON.parse(payload) as { evidence?: Record<string, unknown> };
    evidence = parsed?.evidence ?? {};
  } catch {
    return null;
  }
  const detail = typeof evidence.detail === "string" ? evidence.detail : "";
  if (!detail.startsWith("unmatched_invoice")) return null;
  const field = (name: string) => {
    const match = new RegExp(`${name}=([^\\s]+)`).exec(detail);
    return match ? match[1] : undefined;
  };
  const amount = Number(field("amount"));
  const currency = field("currency") ?? field("INR") ?? "";
  const invoiceId = field("invoice");
  if (!invoiceId || !Number.isFinite(amount) || amount <= 0) return null;
  const subscriptionId = typeof evidence.subscriptionId === "string" && evidence.subscriptionId.length > 0 ? evidence.subscriptionId : undefined;
  return { invoiceId, amount, currency: currency || "INR", subscriptionId, parkedReason: field("reason") ?? "unknown" };
}

/**
 * The decision, pure: given what the row says and what we hold now, either resolve it with its evidence or keep it
 * parked with the reason it is still parked for.
 */
export function decideInvoiceResolution(evidence: ParkedInvoiceEvidence, held: HeldTerm | null): InvoiceResolution {
  if (!evidence.subscriptionId) {
    return { status: "stay", reason: "no_subscription_on_invoice", note: "the invoice names no subscription, so nothing can match it" };
  }
  if (!held) {
    return { status: "stay", reason: "subscription_not_held", note: `we do not hold subscription ${evidence.subscriptionId}` };
  }
  if (held.currency.toUpperCase() !== evidence.currency.toUpperCase()) {
    return {
      status: "stay",
      reason: "currency_mismatch",
      note: `paid ${evidence.amount} ${evidence.currency}, term sold in ${held.currency}`,
    };
  }
  if (held.amount !== evidence.amount) {
    const difference = evidence.amount - held.amount;
    return {
      status: "stay",
      reason: "amount_mismatch",
      note: `paid ${evidence.amount} ${evidence.currency}, term sold for ${held.amount}: difference ${difference > 0 ? "+" : ""}${difference}`,
    };
  }
  return {
    status: "resolve",
    record: held.record,
    field: held.field,
    subscriptionId: held.subscriptionId,
    note: `invoice ${evidence.invoiceId} matched ${held.record} on ${held.field}=${held.subscriptionId} for ${held.amount} ${held.currency}`,
  };
}

/** The narrow surface the runner needs, so it can be tested without a database. */
export type ReconcileStore = {
  /** Every pending row, oldest first. */
  listPending(limit: number): Promise<Array<{ id: number; payload: string | null }>>;
  /** What we hold for this subscription now, or null. */
  heldTerm(subscriptionId: string): Promise<HeldTerm | null>;
  /** Close the row, recording the evidence that closed it. */
  resolve(id: number, input: { note: string; record: string; field: string; subscriptionId: string; at: Date }): Promise<void>;
  /** Keep it parked, recording why the reason still stands. */
  stayParked(id: number, input: { reason: string; note: string; at: Date }): Promise<void>;
};

export type ReconcileOutcome = { scanned: number; resolved: number; stayed: number; skipped: number };

/**
 * One pass. Resolves only rows whose parked reason is gone, and writes the evidence that closed each one; everything
 * else is left parked with the reason it is still parked for, so the queue never loses the question.
 */
export async function reconcileParkedInvoices(store: ReconcileStore, options: { now?: () => Date; limit?: number } = {}): Promise<ReconcileOutcome> {
  const now = options.now ?? (() => new Date());
  const rows = await store.listPending(options.limit ?? 200);
  const outcome: ReconcileOutcome = { scanned: rows.length, resolved: 0, stayed: 0, skipped: 0 };
  for (const row of rows) {
    const evidence = parkedInvoiceEvidenceOf(row.payload);
    if (!evidence) {
      outcome.skipped += 1;
      continue;
    }
    const held = evidence.subscriptionId ? await store.heldTerm(evidence.subscriptionId) : null;
    const decision = decideInvoiceResolution(evidence, held);
    if (decision.status === "resolve") {
      await store.resolve(row.id, { note: decision.note, record: decision.record, field: decision.field, subscriptionId: decision.subscriptionId, at: now() });
      outcome.resolved += 1;
    } else {
      await store.stayParked(row.id, { reason: decision.reason, note: decision.note, at: now() });
      outcome.stayed += 1;
    }
  }
  return outcome;
}
