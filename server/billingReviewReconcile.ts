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
  /** The amount the term was sold for, or 0 when the record carries none. 0 means "not recorded", not "free". */
  amount: number;
  /** The currency the term was sold in, or "" when the record carries none. */
  currency: string;
};

/**
 * What the provider says the invoice is attached to now. The parked row usually names no subscription - that is why it
 * was parked - so the invoice is read at reconcile time rather than trusted from the row.
 */
export type InvoiceTruth = {
  subscriptionId?: string;
  amount?: number;
  currency?: string;
  status?: string;
  customerId?: string;
  /**
   * Why the provider read failed, when it did. A read that failed and a read that found nothing are different facts: the
   * first says nothing about the invoice, the second says the invoice is not there. Only the read is present when it
   * happened, and only this field is present when it did not.
   */
  unread?: string;
};

/** The plan an amount buys in the frozen price book, when it buys one at all. */
export type CatalogPlan = { planId: string; itemPriceId: string };

/**
 * What we hold against the account an invoice's own customer id resolves to, and what its amount buys. The parked row
 * names no subscription, so the paying account is the only thing left to match on: the invoice says who paid, the price
 * book says what that money buys, and the wallet says whether the account already holds it.
 */
export type CustomerMatch = {
  customerId?: string;
  /** The term held on the paying account, or null when the account holds none. */
  held?: HeldTerm | null;
  /** The plan this amount buys; null when it buys no plan; absent when it was not looked up. */
  catalogPlan?: CatalogPlan | null;
  /** True only when the provider invoice itself was read, so its amount and customer are facts, not the row's claims. */
  read?: boolean;
  /**
   * The provider's own words when the read failed. Carried into the parked row so lastError can say "401 Unauthorized"
   * instead of leaving an operator to guess whether the account is empty or the credential is wrong.
   */
  unread?: string;
};

export type InvoiceResolution =
  | { status: "resolve"; record: string; field: string; subscriptionId: string; note: string }
  | { status: "settle"; note: string }
 | { status: "stay"; reason: "no_subscription_on_invoice" | "subscription_not_held" | "amount_mismatch" | "currency_mismatch" | "customer_not_held" | "customer_unknown" | "customer_plan_mismatch"; note: string };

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
export function decideInvoiceResolution(
  evidence: ParkedInvoiceEvidence,
  held: HeldTerm | null,
  options: { subscriptionFrom?: string; customer?: CustomerMatch } = {},
): InvoiceResolution {
  const from = options.subscriptionFrom ?? "the parked row";
  if (!evidence.subscriptionId) {
    const customer = options.customer;
    // Nobody has looked at the account behind the invoice yet, so the row keeps the reason it was parked for.
    if (!customer) {
      return { status: "stay", reason: "no_subscription_on_invoice", note: "the invoice names no subscription and the provider attaches none, so nothing can match it" };
    }
    const onAccount = customer.held ?? null;
    if (onAccount) {
      // The paying account already holds a term, so the money did buy something. Check it is the thing this money buys.
      const currencyRecorded = onAccount.currency.trim().length > 0;
      if (currencyRecorded && onAccount.currency.toUpperCase() !== evidence.currency.toUpperCase()) {
        return { status: "stay", reason: "currency_mismatch", note: `paid ${evidence.amount} ${evidence.currency}, term sold in ${onAccount.currency}` };
      }
      const amountRecorded = onAccount.amount > 0;
      if (amountRecorded && onAccount.amount !== evidence.amount) {
        const difference = evidence.amount - onAccount.amount;
        return { status: "stay", reason: "amount_mismatch", note: `paid ${evidence.amount} ${evidence.currency}, term sold for ${onAccount.amount}: difference ${difference > 0 ? "+" : ""}${difference}` };
      }
      const plan = customer.catalogPlan ?? null;
      if (plan && onAccount.planId !== plan.planId) {
        return { status: "stay", reason: "customer_plan_mismatch", note: `paid ${evidence.amount} ${evidence.currency}, which buys ${plan.planId}, but the account holds ${onAccount.planId}` };
      }
      const amountNote = amountRecorded ? `amount ${onAccount.amount} ${onAccount.currency} matches` : "the held record carries no amount, so the amount was not checked";
      return {
        status: "resolve",
        record: onAccount.record,
        field: "customerId",
        subscriptionId: onAccount.subscriptionId,
        note: `invoice ${evidence.invoiceId} matched ${onAccount.record} on customerId=${customer.customerId ?? "unknown"} (the invoice names no subscription); ${plan ? `the amount buys ${plan.planId}` : "the price book has no plan at this amount"}; ${amountNote}`,
      };
    }
    // The provider could not be read, so neither its amount nor the customer behind it is a fact yet (owner, 24 Dec
    // 2026). Answering "the account holds no term" here would state something we never asked: the row keeps the reason
    // it was parked for, and an admin reading lastError is not told a fact we do not have.
    if (!customer.read) {
      const why = customer.unread ? ` (${customer.unread})` : "";
      return { status: "stay", reason: "no_subscription_on_invoice", note: `the invoice names no subscription and the provider invoice could not be read${why}, so which account paid it is not known yet` };
    }
    // Nothing is held on the account. An invoice that buys no plan at all is answered here rather than parked forever;
    // an invoice that does buy a plan stays parked, because money was taken and nothing was given for it.
    if (customer.catalogPlan === null) {
      const behind = customer.customerId
        ? `the account behind customer ${customer.customerId} holds no term`
        : "the invoice names no customer, so there is no account to hold anything";
      return { status: "settle", note: `invoice ${evidence.invoiceId} buys no plan in the price book and ${behind}, so nothing is owed and the row is closed` };
    }
    // Read, but it named no customer: there is no account to compare against, so "holds no term" is not a fact either
    // (owner, 24 Dec 2026). The reason says what is true - the provider answered and named nobody - rather than
    // collapsing an unknown account into an empty one.
    if (!customer.customerId) {
      return { status: "stay", reason: "customer_unknown", note: `invoice ${evidence.invoiceId} names no subscription and no customer, so there is no account to match this money to` };
    }
    return { status: "stay", reason: "customer_not_held", note: `the invoice names no subscription and the account behind customer ${customer.customerId} holds no term` };
  }
  if (!held) {
    return { status: "stay", reason: "subscription_not_held", note: `invoice names subscription ${evidence.subscriptionId} (from ${from}); we hold no record for it` };
  }
  // A record that carries no amount or currency was never written that field. That is not a difference and it is not a
  // match either, so the note says which check ran and which field was absent rather than implying it reconciled.
  const currencyRecorded = held.currency.trim().length > 0;
  if (currencyRecorded && held.currency.toUpperCase() !== evidence.currency.toUpperCase()) {
    return {
      status: "stay",
      reason: "currency_mismatch",
      note: `paid ${evidence.amount} ${evidence.currency}, term sold in ${held.currency}`,
    };
  }
  const amountRecorded = held.amount > 0;
  if (amountRecorded && held.amount !== evidence.amount) {
    const difference = evidence.amount - held.amount;
    return {
      status: "stay",
      reason: "amount_mismatch",
      note: `paid ${evidence.amount} ${evidence.currency}, term sold for ${held.amount}: difference ${difference > 0 ? "+" : ""}${difference}`,
    };
  }
  const amountNote = amountRecorded
    ? `amount ${held.amount} ${held.currency} matches`
    : "the held record carries no amount, so the amount was not checked";
  return {
    status: "resolve",
    record: held.record,
    field: held.field,
    subscriptionId: held.subscriptionId,
    note: `invoice ${evidence.invoiceId} matched ${held.record} on ${held.field}=${held.subscriptionId} (subscription read from ${from}); ${amountNote}`,
  };
}

/** The narrow surface the runner needs, so it can be tested without a database. */
export type ReconcileStore = {
  /** Every pending row, oldest first. */
  listPending(limit: number): Promise<Array<{ id: number; payload: string | null }>>;
  /** What we hold for this subscription now, or null. */
  heldTerm(subscriptionId: string): Promise<HeldTerm | null>;
  /** What the provider says this invoice is attached to now. Absent when the store has no provider read. */
  invoiceTruth?(invoiceId: string): Promise<InvoiceTruth | null>;
  /** The term held on the account this customer id resolves to, or null. Absent when the store cannot map customers. */
  customerTerm?(customerId: string): Promise<HeldTerm | null>;
  /** The plan this amount buys in this currency, or null when it buys no plan. Absent when the store has no price book. */
  catalogPlan?(amount: number, currency: string): Promise<CatalogPlan | null>;
  /** Close a row that bought nothing, recording why nothing is owed. */
  settle?(id: number, input: { note: string; at: Date }): Promise<void>;
  /** Close the row, recording the evidence that closed it. */
  resolve(id: number, input: { note: string; record: string; field: string; subscriptionId: string; at: Date }): Promise<void>;
  /** Keep it parked, recording why the reason still stands. */
  stayParked(id: number, input: { reason: string; note: string; at: Date }): Promise<void>;
};

export type ReconcileOutcome = { scanned: number; resolved: number; settled: number; stayed: number; skipped: number };

/**
 * One pass. Resolves only rows whose parked reason is gone, and writes the evidence that closed each one; everything
 * else is left parked with the reason it is still parked for, so the queue never loses the question.
 */
export async function reconcileParkedInvoices(store: ReconcileStore, options: { now?: () => Date; limit?: number } = {}): Promise<ReconcileOutcome> {
  const now = options.now ?? (() => new Date());
  const rows = await store.listPending(options.limit ?? 200);
  const outcome: ReconcileOutcome = { scanned: rows.length, resolved: 0, settled: 0, stayed: 0, skipped: 0 };
  for (const row of rows) {
    const evidence = parkedInvoiceEvidenceOf(row.payload);
    if (!evidence) {
      outcome.skipped += 1;
      continue;
    }
    // The row is the question, not the answer: it usually names no subscription, so ask the provider what the invoice is
    // attached to now, and only then ask what we hold for it.
    let subscriptionId = evidence.subscriptionId;
    let subscriptionFrom = "the parked row";
    let truth: InvoiceTruth | null = null;
    if (!subscriptionId && store.invoiceTruth) {
      truth = await store.invoiceTruth(evidence.invoiceId).catch(() => null);
      if (truth?.subscriptionId) {
        subscriptionId = truth.subscriptionId;
        subscriptionFrom = `the provider invoice ${evidence.invoiceId}`;
      }
    }
    const held = subscriptionId ? await store.heldTerm(subscriptionId) : null;
    // No subscription anywhere, so the account is what is left: the invoice says who paid, the price book says what
    // that money buys, and the wallet says whether the paying account already holds it.
    let customer: CustomerMatch | undefined;
    if (!subscriptionId) {
      const customerId = truth?.customerId;
      const onAccount = customerId && store.customerTerm ? await store.customerTerm(customerId).catch(() => null) : null;
      const catalogPlan = store.catalogPlan ? await store.catalogPlan(evidence.amount, evidence.currency).catch(() => null) : undefined;
      customer = { customerId, held: onAccount, catalogPlan, read: Boolean(truth) && !truth?.unread, unread: truth?.unread };
    }
    const decision = decideInvoiceResolution({ ...evidence, subscriptionId }, held, { subscriptionFrom, customer });
    if (decision.status === "resolve") {
      await store.resolve(row.id, { note: decision.note, record: decision.record, field: decision.field, subscriptionId: decision.subscriptionId, at: now() });
      outcome.resolved += 1;
    } else if (decision.status === "settle" && store.settle) {
      await store.settle(row.id, { note: decision.note, at: now() });
      outcome.settled += 1;
    } else if (decision.status === "settle") {
      // A store with no settle surface cannot close the row, so it is left for one that can rather than lost.
      outcome.skipped += 1;
    } else {
      await store.stayParked(row.id, { reason: decision.reason, note: decision.note, at: now() });
      outcome.stayed += 1;
    }
  }
  return outcome;
}
