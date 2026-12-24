import { describe, expect, it } from "vitest";
import { decideInvoiceResolution, parkedInvoiceEvidenceOf, reconcileParkedInvoices, type CustomerMatch, type HeldTerm } from "./billingReviewReconcile";

// The incident's own row: parked 2026-12-20T23:21:05Z, invoice "1", 22900 INR, and the subscription named on the
// invoice is the one granted at 2026-12-21T00:00:22Z, thirty-nine minutes later.
const INCIDENT_PAYLOAD = JSON.stringify({
  version: 1, classification: "unapplied", trigger: "subscription",
  evidence: { reason: "unapplied_event", detail: "unmatched_invoice invoice=1 amount=22900 INR reason=unpriced_amount", eventId: "ev_invoice_1", subscriptionId: "AzqPtjVeO6DFEBGsi" },
});
const HELD: HeldTerm = { record: "wallet:tokenBalances#42", field: "subscriptionId", subscriptionId: "AzqPtjVeO6DFEBGsi", planId: "early_to_mid", amount: 22900, currency: "INR" };

describe("PAY-invoice-reconcile", () => {
  it("reads the incident's own parked row back out of its payload", () => {
    expect(parkedInvoiceEvidenceOf(INCIDENT_PAYLOAD)).toEqual({
      invoiceId: "1", amount: 22900, currency: "INR", subscriptionId: "AzqPtjVeO6DFEBGsi", parkedReason: "unpriced_amount",
    });
  });

  it("ignores a row that is not an unmatched invoice", () => {
    const other = JSON.stringify({ version: 1, classification: "unapplied", trigger: "subscription", evidence: { reason: "unknown_subscription", detail: "no wallet or checkout intent names this subscription", eventId: "ev_x" } });
    expect(parkedInvoiceEvidenceOf(other)).toBeNull();
    expect(parkedInvoiceEvidenceOf(null)).toBeNull();
    expect(parkedInvoiceEvidenceOf("not json")).toBeNull();
  });

  it("resolves invoice #1 against the term that was granted, naming the record and the field", () => {
    const decision = decideInvoiceResolution(parkedInvoiceEvidenceOf(INCIDENT_PAYLOAD)!, HELD);
    expect(decision).toMatchObject({ status: "resolve", record: "wallet:tokenBalances#42", field: "subscriptionId", subscriptionId: "AzqPtjVeO6DFEBGsi" });
    expect(decision.status === "resolve" && decision.note).toContain("invoice 1 matched");
    expect(decision.status === "resolve" && decision.note).toContain("22900 INR");
  });

  it("stays parked when we do not hold the subscription, and says so", () => {
    const decision = decideInvoiceResolution(parkedInvoiceEvidenceOf(INCIDENT_PAYLOAD)!, null);
    expect(decision).toMatchObject({ status: "stay", reason: "subscription_not_held" });
  });

  it("stays parked when the invoice names no subscription at all", () => {
    const noSubscription = JSON.stringify({ version: 1, classification: "unapplied", trigger: "subscription", evidence: { reason: "unapplied_event", detail: "unmatched_invoice invoice=1 amount=22900 INR reason=unpriced_amount", eventId: "ev_invoice_1" } });
    expect(decideInvoiceResolution(parkedInvoiceEvidenceOf(noSubscription)!, HELD)).toMatchObject({ status: "stay", reason: "no_subscription_on_invoice" });
  });

  it("resolves an invoice that names no subscription against the term held on the paying account", () => {
    const noSubscription = JSON.stringify({ version: 1, classification: "unapplied", trigger: "subscription", evidence: { reason: "unapplied_event", detail: "unmatched_invoice invoice=1 amount=22900 INR reason=unpriced_amount", eventId: "ev_invoice_1" } });
    const customer: CustomerMatch = { customerId: "16Bl2NVeO6kTE2cDy", held: HELD, catalogPlan: { planId: "early_to_mid", itemPriceId: "skipwait_early_to_mid_monthly-INR" }, read: true };
    const decision = decideInvoiceResolution(parkedInvoiceEvidenceOf(noSubscription)!, null, { customer });
    expect(decision).toMatchObject({ status: "resolve", record: "wallet:tokenBalances#42", field: "customerId", subscriptionId: "AzqPtjVeO6DFEBGsi" });
    expect(decision.status === "resolve" && decision.note).toContain("on customerId=16Bl2NVeO6kTE2cDy");
    expect(decision.status === "resolve" && decision.note).toContain("the amount buys early_to_mid");
  });

  it("settles an invoice that buys no plan and credits nothing, rather than parking it forever", () => {
    const oneOff = JSON.stringify({ version: 1, classification: "unapplied", trigger: "subscription", evidence: { reason: "unapplied_event", detail: "unmatched_invoice invoice=9 amount=500 INR reason=unpriced_amount", eventId: "ev_invoice_9" } });
    const decision = decideInvoiceResolution(parkedInvoiceEvidenceOf(oneOff)!, null, { customer: { customerId: "cus_1", held: null, catalogPlan: null, read: true } });
    expect(decision.status).toBe("settle");
    expect(decision.status === "settle" && decision.note).toContain("nothing is owed");
  });

  it("stays parked when the invoice buys a plan and the account holds nothing, because money was taken", () => {
    const noSubscription = JSON.stringify({ version: 1, classification: "unapplied", trigger: "subscription", evidence: { reason: "unapplied_event", detail: "unmatched_invoice invoice=1 amount=22900 INR reason=unpriced_amount", eventId: "ev_invoice_1" } });
    const decision = decideInvoiceResolution(parkedInvoiceEvidenceOf(noSubscription)!, null, { customer: { customerId: "cus_1", held: null, catalogPlan: { planId: "early_to_mid", itemPriceId: "skipwait_early_to_mid_monthly-INR" }, read: true } });
    expect(decision).toMatchObject({ status: "stay", reason: "customer_not_held" });
  });

  it("stays parked when the account's term is not the plan this money buys", () => {
    const noSubscription = JSON.stringify({ version: 1, classification: "unapplied", trigger: "subscription", evidence: { reason: "unapplied_event", detail: "unmatched_invoice invoice=1 amount=22900 INR reason=unpriced_amount", eventId: "ev_invoice_1" } });
    const decision = decideInvoiceResolution(parkedInvoiceEvidenceOf(noSubscription)!, null, { customer: { customerId: "cus_1", held: HELD, catalogPlan: { planId: "mid_to_senior", itemPriceId: "skipwait_mid_to_senior_monthly-INR" }, read: true } });
    expect(decision).toMatchObject({ status: "stay", reason: "customer_plan_mismatch" });
  });

  it("never resolves a row whose reason is still true: the amount does not reconcile", () => {
    const short = decideInvoiceResolution(parkedInvoiceEvidenceOf(INCIDENT_PAYLOAD)!, { ...HELD, amount: 19900 });
    expect(short).toMatchObject({ status: "stay", reason: "amount_mismatch" });
    expect(short.status === "stay" && short.note).toContain("difference +3000");
    const wrongCurrency = decideInvoiceResolution(parkedInvoiceEvidenceOf(INCIDENT_PAYLOAD)!, { ...HELD, currency: "USD" });
    expect(wrongCurrency).toMatchObject({ status: "stay", reason: "currency_mismatch" });
  });
});

describe("PAY-invoice-reconcile runner", () => {
  it("settles a one-off row through the store's settle surface", async () => {
    const oneOff = JSON.stringify({ version: 1, classification: "unapplied", trigger: "subscription", evidence: { reason: "unapplied_event", detail: "unmatched_invoice invoice=9 amount=500 INR reason=unpriced_amount", eventId: "ev_invoice_9" } });
    const settled: Array<{ id: number; note: string }> = [];
    const outcome = await reconcileParkedInvoices({
      listPending: async () => [{ id: 9, payload: oneOff }],
      heldTerm: async () => null,
      invoiceTruth: async () => ({ customerId: "cus_1", amount: 500, currency: "INR", status: "paid" }),
      customerTerm: async () => null,
      catalogPlan: async () => null,
      resolve: async () => { throw new Error("a one-off must not be resolved as a match"); },
      settle: async (id, input) => { settled.push({ id, note: input.note }); },
      stayParked: async () => { throw new Error("a one-off must not stay parked"); },
    });
    expect(outcome).toMatchObject({ scanned: 1, settled: 1, resolved: 0, stayed: 0 });
    expect(settled[0]?.id).toBe(9);
    expect(settled[0]?.note).toContain("nothing is owed");
  });

  const row = (id: number, payload: string | null) => ({ id, payload });

  it("resolves the row whose reason is gone and writes the evidence that closed it", async () => {
    const resolved: Array<{ id: number; note: string; record: string }> = [];
    const stayed: number[] = [];
    const outcome = await reconcileParkedInvoices({
      listPending: async () => [row(1, INCIDENT_PAYLOAD)],
      heldTerm: async () => HELD,
      resolve: async (id, input) => { resolved.push({ id, note: input.note, record: input.record }); },
      stayParked: async id => { stayed.push(id); },
    }, { now: () => new Date("2026-12-22T05:00:00.000Z") });
    expect(outcome).toEqual({ scanned: 1, resolved: 1, settled: 0, stayed: 0, skipped: 0 });
    expect(resolved[0]).toMatchObject({ id: 1, record: "wallet:tokenBalances#42" });
    expect(resolved[0].note).toContain("invoice 1 matched");
    expect(stayed).toHaveLength(0);
  });

  it("leaves a row parked while its reason still stands, and never closes it on something nearby", async () => {
    const resolved: number[] = [];
    const stayed: Array<{ id: number; reason: string }> = [];
    const outcome = await reconcileParkedInvoices({
      listPending: async () => [row(2, INCIDENT_PAYLOAD)],
      heldTerm: async () => ({ ...HELD, amount: 19900 }),
      resolve: async id => { resolved.push(id); },
      stayParked: async (id, input) => { stayed.push({ id, reason: input.reason }); },
    });
    expect(outcome).toEqual({ scanned: 1, resolved: 0, settled: 0, stayed: 1, skipped: 0 });
    expect(resolved).toHaveLength(0);
    expect(stayed[0]).toEqual({ id: 2, reason: "amount_mismatch" });
  });

  it("skips rows that are not unmatched invoices without touching them", async () => {
    const outcome = await reconcileParkedInvoices({
      listPending: async () => [row(3, null), row(4, JSON.stringify({ evidence: { reason: "plan_retired", eventId: "ev_y" } }))],
      heldTerm: async () => HELD,
      resolve: async () => { throw new Error("must not resolve"); },
      stayParked: async () => { throw new Error("must not stay"); },
    });
    expect(outcome).toEqual({ scanned: 2, resolved: 0, settled: 0, stayed: 0, skipped: 2 });
  });

  // The parked row usually names no subscription - that is why it was parked - so the invoice is read from the provider
  // at reconcile time. The provider's answer is what makes invoice #1 answerable at all.
  const NAMELESS_PAYLOAD = JSON.stringify({
    version: 1, classification: "unapplied", trigger: "subscription",
    evidence: { reason: "unapplied_event", detail: "unmatched_invoice invoice=1 amount=22900 INR reason=unpriced_amount", eventId: "ev_invoice_1" },
  });

  it("asks the provider what the invoice is attached to when the row names no subscription", async () => {
    const resolved: Array<{ note: string; record: string }> = [];
    const asked: string[] = [];
    const outcome = await reconcileParkedInvoices({
      listPending: async () => [row(5, NAMELESS_PAYLOAD)],
      heldTerm: async () => HELD,
      invoiceTruth: async invoiceId => { asked.push(invoiceId); return { subscriptionId: "AzqPtjVeO6DFEBGsi", amount: 22900, currency: "INR", status: "paid" }; },
      resolve: async (_id, input) => { resolved.push({ note: input.note, record: input.record }); },
      stayParked: async () => { throw new Error("must not stay"); },
    });
    expect(asked).toEqual(["1"]);
    expect(outcome).toEqual({ scanned: 1, resolved: 1, settled: 0, stayed: 0, skipped: 0 });
    expect(resolved[0].record).toBe("wallet:tokenBalances#42");
    expect(resolved[0].note).toContain("read from the provider invoice 1");
  });

  it("stays parked when the provider attaches no subscription either", async () => {
    const stayed: string[] = [];
    const outcome = await reconcileParkedInvoices({
      listPending: async () => [row(6, NAMELESS_PAYLOAD)],
      heldTerm: async () => HELD,
      invoiceTruth: async () => ({ amount: 22900, currency: "INR", status: "paid" }),
      resolve: async () => { throw new Error("must not resolve"); },
      stayParked: async (_id, input) => { stayed.push(input.reason); },
    });
    expect(outcome.stayed).toBe(1);
    // The provider answered and named no customer: that is customer_unknown, not a customer that holds no term.
    expect(stayed[0]).toBe("customer_unknown");
  });

  it("stays parked when the provider cannot be read, rather than guessing", async () => {
    const stayed: string[] = [];
    await reconcileParkedInvoices({
      listPending: async () => [row(7, NAMELESS_PAYLOAD)],
      heldTerm: async () => HELD,
      invoiceTruth: async () => null,
      resolve: async () => { throw new Error("must not resolve"); },
      stayParked: async (_id, input) => { stayed.push(input.reason); },
    });
    expect(stayed).toEqual(["no_subscription_on_invoice"]);
  });

  it("resolves when the held record carries no amount, and says the amount was not checked", () => {
    const decision = decideInvoiceResolution(parkedInvoiceEvidenceOf(INCIDENT_PAYLOAD)!, { ...HELD, amount: 0, currency: "" });
    expect(decision.status).toBe("resolve");
    expect(decision.status === "resolve" && decision.note).toContain("carries no amount, so the amount was not checked");
  });

  it("does not treat an unrecorded currency as a mismatch, and does not pretend it matched", () => {
    const decision = decideInvoiceResolution(parkedInvoiceEvidenceOf(INCIDENT_PAYLOAD)!, { ...HELD, currency: "" });
    expect(decision.status).toBe("resolve");
    expect(decision.status === "resolve" && decision.note).not.toContain("INR matches");
  });

  // The retry job emails a parked row and marks it accepted. If that lands before this sweep, the row is closed with no
  // evidence of what closed it - which is the same silence in a different place. The runner is given rows of both kinds
  // and answers each the same way; what it must never do is skip a row because something else already touched it.
  it("answers a row that was closed without evidence, not only a pending one", async () => {
    const resolved: Array<{ id: number; note: string }> = [];
    const outcome = await reconcileParkedInvoices({
      listPending: async () => [row(11, INCIDENT_PAYLOAD)],
      heldTerm: async () => HELD,
      resolve: async (id, input) => { resolved.push({ id, note: input.note }); },
      stayParked: async () => { throw new Error("must not stay"); },
    });
    expect(outcome.resolved).toBe(1);
    expect(resolved[0].note).toContain("wallet:tokenBalances#42");
  });
});

// A read that failed and a read that found nothing are different facts. The row's lastError has to be able to say which
// one it is, or an operator cannot tell a broken credential from an account that holds nothing.
describe("PAY-invoice-reconcile: an unread provider is not an empty account", () => {
  const NO_SUBSCRIPTION = { invoiceId: "1", amount: 22900, currency: "INR", parkedReason: "unpriced_amount" };

  it("says why the provider could not be read instead of implying the account is empty", () => {
    const decision = decideInvoiceResolution(NO_SUBSCRIPTION, null, { customer: { read: false, unread: "the provider answered 401 Unauthorized" } });
    expect(decision.status).toBe("stay");
    expect(decision.status === "stay" && decision.reason).toBe("no_subscription_on_invoice");
    expect(decision.status === "stay" && decision.note).toContain("401 Unauthorized");
  });

  it("still closes an invoice that bought nothing when the account really is empty", () => {
    const decision = decideInvoiceResolution(NO_SUBSCRIPTION, null, { customer: { read: true, customerId: "cus_1", held: null, catalogPlan: null } });
    expect(decision.status).toBe("settle");
  });

  it("carries the provider's own words into the row the runner parks", async () => {
    const parked: Array<{ id: number; reason: string; note: string }> = [];
    const outcome = await reconcileParkedInvoices({
      listPending: async () => [{
        id: 21,
        payload: JSON.stringify({ version: 1, classification: "unapplied", trigger: "subscription", evidence: { reason: "unapplied_event", detail: "unmatched_invoice invoice=1 amount=22900 INR reason=unpriced_amount", eventId: "ev_invoice_1" } }),
      }],
      heldTerm: async () => null,
      invoiceTruth: async () => ({ unread: "the provider answered 401 Unauthorized" }),
      customerTerm: async () => null,
      catalogPlan: async () => null,
      stayParked: async (id, input) => { parked.push({ id, reason: input.reason, note: input.note }); },
      resolve: async () => { throw new Error("must not resolve"); },
    });
    expect(outcome.stayed).toBe(1);
    expect(parked[0]?.note).toContain("401 Unauthorized");
  });
});
