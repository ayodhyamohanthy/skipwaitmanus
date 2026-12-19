import { readFileSync } from "node:fs";
import { describe, expect, expectTypeOf, it } from "vitest";
import {
  candidateClaimSchema, groupPlanOrderStateSchema, groupPlanPolicySchema,
  groupPlanQuoteSchema, groupPlanQuoteLineSchema, groupPlanQuoteRequestSchema, groupPlanQuoteConfirmationInputSchema,
  groupPlanQuoteFingerprintInputSchema, serializeGroupPlanQuoteFingerprintInput,
  groupPlanOrderSchema, groupPlanAllocationSchema, providerComponentSchema,
  groupPlanPaymentEvidenceSchema, groupPlanTransactionRequestSchema,
  groupPlanTransactionStartSchema, groupPlanTransactionReceiptSchema,
  type GroupPlanPolicy, type GroupPlanQuote, type GroupPlanQuoteRequest,
  type GroupPlanQuoteFingerprintInput, type GroupPlanQuoteConfirmationInput,
} from "./groupPlan";
import { bandedPlanCatalogPrice, bandedReferralCatalogPrice } from "./bandedCatalog";

const orderId = "10000000-0000-4000-8000-000000000001";
const groupId = "10000000-0000-4000-8000-000000000002";
const quoteId = "10000000-0000-4000-8000-000000000003";
const issuedAt = "2026-11-28T10:00:00.000Z";
const expiresAt = "2026-11-28T10:10:00.000Z";
const fingerprint = "a".repeat(64);
const policy = {
  version: 1, policyVersion: "group-d413-v1", decision: "D-413",
  institutionDiscount: { eligibility: "admin_approved_institution_only", percent: 10,
    combination: "larger_applicable_no_stacking", additions: "same_rule" },
  payer: "buyer", renewer: "buyer", minimumCandidates: 1,
  term: { interval: "monthly", startsAt: "candidate_claim", duration: "full",
    evidence: "provider_confirmed", proration: "none", additions: "independent_existing_seats_unchanged" },
  unclaimed: "claimable_for_paid_term_existing_refund_policy_only",
  activePaidPlan: "exclude_before_payment_without_buyer_account_disclosure",
  founding: { count: "each_issued_membership_once", recycle: false, priceLock: "continuously_active" },
} as const;
const recipient = { email: "a@example.com", plan: "early_to_mid", extras: [{ level: "mid", quantity: 2 }] } as const;
const request = { kind: "initial", recipientInput: "A <A@example.com>", diagnosticsReviewed: false,
  recipients: [recipient], currency: "INR" } as const;
const lines = [
  { email: recipient.email, price: bandedPlanCatalogPrice("early_to_mid", "INR"), quantity: 1,
    subtotal: 22900, discount: 2290, total: 20610 },
  { email: recipient.email, price: bandedReferralCatalogPrice("mid", "INR"), quantity: 2,
    subtotal: 39800, discount: 3980, total: 35820 },
];
const input = { version: 1, quoteId, intent: { kind: "initial", orderId }, site: "skipwait-test",
  environment: "test", catalog: { version: "banded-d219-v1", fingerprint: "b".repeat(64) },
  policy, recipients: [recipient], currency: "INR", billingRoute: "chargebee_hosted",
  lines, subtotal: 62700, discount: 6270, total: 56430, issuedAt, expiresAt } as const;
const quote = { version: 1, fingerprintInput: input, fingerprint } as const;
const confirmation = { quoteId, fingerprint };

describe("Group policy and snapshot contracts through the central barrel", () => {
  it.each([
    [groupPlanPolicySchema, policy], [groupPlanQuoteRequestSchema, request],
    [groupPlanQuoteSchema, quote], [groupPlanQuoteFingerprintInputSchema, input],
    [groupPlanQuoteConfirmationInputSchema, confirmation],
  ] as const)("round trips valid JSON without accepting extra fields %#", (schema, value) => {
    const parsed = schema.parse(value);
    expect(schema.parse(JSON.parse(JSON.stringify(parsed)))).toEqual(parsed);
    expect(schema.safeParse({ ...value, unexpected: true }).success).toBe(false);
  });
  it("keeps inferred contracts readonly and retains existing barrel exports", () => {
    expectTypeOf(groupPlanPolicySchema.parse(policy)).toEqualTypeOf<GroupPlanPolicy>();
    expectTypeOf(groupPlanQuoteSchema.parse(quote)).toEqualTypeOf<GroupPlanQuote>();
    expectTypeOf(groupPlanQuoteRequestSchema.parse(request)).toEqualTypeOf<GroupPlanQuoteRequest>();
    expectTypeOf(groupPlanQuoteFingerprintInputSchema.parse(input)).toEqualTypeOf<GroupPlanQuoteFingerprintInput>();
    expectTypeOf(groupPlanQuoteConfirmationInputSchema.parse(confirmation)).toEqualTypeOf<GroupPlanQuoteConfirmationInput>();
    const parsed = groupPlanQuoteSchema.parse(quote);
    expect(Object.isFrozen(parsed.fingerprintInput.recipients[0]?.extras)).toBe(true);
    expect(Object.isFrozen(parsed.fingerprintInput.lines[0]?.price)).toBe(true);
    expect(Object.isFrozen(parsed.fingerprintInput.policy.term)).toBe(true);
    expect(groupPlanOrderStateSchema.parse("draft")).toBe("draft");
    expect(candidateClaimSchema.safeParse({}).success).toBe(false);
  });
  it.each([
    { version: 2 }, { policyVersion: "" }, { policyVersion: "x".repeat(129) }, { policyVersion: " v1" },
    { decision: "D-219" }, { payer: "candidate" }, { renewer: "candidate" }, { minimumCandidates: 2 },
    { institutionDiscount: { ...policy.institutionDiscount, eligibility: "email_domain" } },
    { institutionDiscount: { ...policy.institutionDiscount, percent: 20 } },
    { institutionDiscount: { ...policy.institutionDiscount, combination: "stack" } },
    { institutionDiscount: { ...policy.institutionDiscount, additions: "excluded" } },
    { term: { ...policy.term, startsAt: "payment" } }, { term: { ...policy.term, proration: "automatic" } },
    { term: { ...policy.term, evidence: "browser_success" } }, { term: { ...policy.term, duration: "remaining" } },
    { unclaimed: "expires_after_7_days" }, { activePaidPlan: "overwrite" },
    { founding: { ...policy.founding, recycle: true } }, { enabled: true },
  ])("requires explicit D-413 rules instead of implicit commercial defaults %#", patch => {
    expect(groupPlanPolicySchema.safeParse({ ...policy, ...patch }).success).toBe(false);
  });
  it("has no implicit policy and rejects nested/private policy assertions", () => {
    expect(groupPlanPolicySchema.safeParse(undefined).success).toBe(false);
    expect(groupPlanPolicySchema.safeParse({ ...policy, term: { ...policy.term, graceDays: 3 } }).success).toBe(false);
    expect(groupPlanPolicySchema.safeParse({ ...policy, institutionDiscount: { ...policy.institutionDiscount, approved: true } }).success).toBe(false);
  });
});

describe("Untrusted Group quote requests", () => {
  it.each(["buyerId", "candidateId", "accountExists", "eligibility", "activePaidPlan", "discountPct",
    "institutionApproved", "price", "total", "policy", "recipientListResult", "fingerprintInput"])(
    "refuses caller authority or private field %s", field => {
      expect(groupPlanQuoteRequestSchema.safeParse({ ...request, [field]: true }).success).toBe(false);
      expect(groupPlanQuoteConfirmationInputSchema.safeParse({ ...confirmation, [field]: true }).success).toBe(false);
    },
  );
  it("reparses raw diagnostics and requires explicit review before retaining valid recipients", () => {
    const recipientInput = "a@example.com; A@example.com; invalid";
    expect(groupPlanQuoteRequestSchema.safeParse({ ...request, recipientInput }).success).toBe(false);
    expect(groupPlanQuoteRequestSchema.parse({ ...request, recipientInput, diagnosticsReviewed: true }).recipients).toEqual([recipient]);
    expect(groupPlanQuoteRequestSchema.safeParse({ ...request, diagnosticsReviewed: undefined }).success).toBe(false);
    expect(groupPlanQuoteRequestSchema.safeParse({ ...request, recipientInput: "invalid", diagnosticsReviewed: true }).success).toBe(false);
  });
  it.each([
    { recipients: [] }, { recipients: [recipient, recipient] },
    { recipients: [{ ...recipient, email: "A@example.com" }] },
    { recipients: [{ ...recipient, email: "b@example.com" }] },
    { recipientInput: "a@example.com;b@example.com" },
    { recipients: [{ ...recipient, candidateId: 7 }] },
    { recipients: [{ ...recipient, extras: [{ level: "mid", quantity: 1 }, { level: "mid", quantity: 1 }] }] },
    { recipients: [{ ...recipient, extras: [{ level: "senior", quantity: 1 }] }] },
    { recipients: [{ ...recipient, extras: [{ level: "mid", quantity: 0 }] }] },
    { recipients: [{ ...recipient, extras: [{ level: "mid", quantity: 1.5 }] }] },
    { recipients: [{ ...recipient, extras: [{ level: "mid", quantity: 2147483648 }] }] },
    { recipients: [{ ...recipient, extras: [{ level: "mid", quantity: 4294967296 }] }] },
    { recipients: [{ ...recipient, extras: [{ level: "mid", quantity: 1, price: 2 }] }] },
    { recipientInput: "x".repeat(200001) }, { recipientInput: "" }, { currency: "EUR" },
  ])("rejects dropped, mismatched, duplicate, unbounded or out-of-band selections %#", patch => {
    expect(groupPlanQuoteRequestSchema.safeParse({ ...request, ...patch }).success).toBe(false);
  });
  it("accepts 500 exact recipients and refuses 501 even when the selection silently drops one", () => {
    const recipients = Array.from({ length: 501 }, (_, i) => ({ ...recipient, email: `c${String(i).padStart(3, "0")}@example.com` }));
    const recipientInput = recipients.map(row => row.email).join("\n");
    expect(groupPlanQuoteRequestSchema.safeParse({ ...request, recipients: recipients.slice(0, 500),
      recipientInput: recipients.slice(0, 500).map(row => row.email).join("\n") }).success).toBe(true);
    for (const selected of [recipients, recipients.slice(0, 500)]) {
      expect(groupPlanQuoteRequestSchema.safeParse({ ...request, recipients: selected, recipientInput, diagnosticsReviewed: true }).success).toBe(false);
    }
  });
  it("allows one or multiple confirmed additions with a group identifier, never asserted ownership", () => {
    const addition = { ...request, kind: "addition", groupId };
    expect(groupPlanQuoteRequestSchema.parse(addition)).toEqual(addition);
    expect(groupPlanQuoteRequestSchema.safeParse({ ...request, groupId }).success).toBe(false);
    expect(groupPlanQuoteRequestSchema.safeParse({ ...addition, groupId: undefined }).success).toBe(false);
    expect(groupPlanQuoteRequestSchema.safeParse({ ...addition, recipients: [recipient, { ...recipient, email: "b@example.com" }],
      recipientInput: "a@example.com;b@example.com" }).success).toBe(true);
  });
  it("preserves first-occurrence recipient order and explicit extra selections without alphabetization", () => {
    const extras = [{ level: "mid", quantity: 1 }, { level: "early", quantity: 1 }] as const;
    const recipients = [{ ...recipient, email: "b@example.com", extras }, { ...recipient, extras }];
    const value = { ...request, recipientInput: "b@example.com;a@example.com", recipients };
    expect(groupPlanQuoteRequestSchema.parse(value)).toEqual(value);
    expect(groupPlanQuoteRequestSchema.safeParse({ ...value, recipients: [...recipients].reverse() }).success).toBe(false);
  });
});

describe("Immutable quote arithmetic and fingerprint inputs", () => {
  it.each([-1, 0.5, Number.MAX_SAFE_INTEGER + 1, Number.MAX_VALUE, NaN, Infinity, "62700"])(
    "rejects unsafe/noninteger amount %s at every amount boundary", amount => {
      for (const field of ["subtotal", "discount", "total"] as const) {
        expect(groupPlanQuoteSchema.safeParse({ ...quote, fingerprintInput: { ...input, [field]: amount } }).success).toBe(false);
        expect(groupPlanQuoteSchema.safeParse({ ...quote, fingerprintInput: { ...input,
          lines: lines.map(line => ({ ...line, [field]: amount })) } }).success).toBe(false);
      }
      expect(groupPlanQuoteSchema.safeParse({ ...quote, fingerprintInput: { ...input,
        lines: lines.map(line => ({ ...line, price: { ...line.price, amount } })) } }).success).toBe(false);
    },
  );
  it.each([
    { subtotal: 62701 }, { discount: 6271 }, { total: 56431 }, { discount: 62701, total: 0 },
    { version: 2 }, { issuedAt: "2026-02-29T10:00:00.000Z" }, { expiresAt: issuedAt },
    { issuedAt: expiresAt, expiresAt: issuedAt }, { expiresAt: "2026-11-28T11:00:00Z" },
    { currency: "USD" }, { billingRoute: "paypal" }, { catalog: { version: "", fingerprint } },
    { catalog: { version: "v1", fingerprint: "bad" } }, { recipients: [] }, { lines: [] },
    { lines: [...lines].reverse() }, { lines: [lines[0]] }, { lines: [...lines, ...lines] },
    { lines: lines.map(line => ({ ...line, email: "b@example.com" })) },
    { lines: lines.map(line => ({ ...line, quantity: 2 })) },
    { lines: lines.map(line => ({ ...line, subtotal: line.subtotal + 1 })) },
    { lines: lines.map(line => ({ ...line, total: line.total + 1 })) },
    { lines: lines.map(line => ({ ...line, discount: line.subtotal + 1, total: 0 })) },
    { lines: lines.map(line => ({ ...line, price: { ...line.price, itemPriceId: "forged" } })) },
    { lines: lines.map(line => ({ ...line, candidateId: 7 })) },
    { recipients: [{ ...recipient, accountExists: true }] }, { candidateEligibilityEvidence: [] },
  ])("refuses inconsistent versioned snapshots %#", patch => {
    expect(groupPlanQuoteSchema.safeParse({ ...quote, fingerprintInput: { ...input, ...patch } }).success).toBe(false);
  });
  it("rejects a mixed-currency quote even when each price independently matches its book", () => {
    expect(groupPlanQuoteSchema.safeParse({ ...quote, fingerprintInput: { ...input, lines: [lines[0],
      { ...lines[1], price: bandedReferralCatalogPrice("mid", "USD"), subtotal: 800, discount: 80, total: 720 }] } }).success).toBe(false);
  });
  it("uses exact intermediates and rejects aggregate overflow", () => {
    const recipients = Array.from({ length: 500 }, (_, i) => ({ email: `c${String(i).padStart(3, "0")}@example.com`,
      plan: "senior_to_executive", extras: [{ level: "executive", quantity: 2147483647 }] }));
    const expensiveLines = recipients.flatMap(row => [
      { email: row.email, price: bandedPlanCatalogPrice("senior_to_executive", "INR"), quantity: 1, subtotal: 129900, discount: 0, total: 129900 },
      { email: row.email, price: bandedReferralCatalogPrice("executive", "INR"), quantity: 2147483647,
        subtotal: 171583943395300, discount: 0, total: 171583943395300 },
    ]);
    expect(expensiveLines.every(line => groupPlanQuoteLineSchema.safeParse(line).success)).toBe(true);
    expect(groupPlanQuoteSchema.safeParse({ ...quote, fingerprintInput: { ...input, recipients, lines: expensiveLines,
      subtotal: Number.MAX_SAFE_INTEGER, discount: 0, total: Number.MAX_SAFE_INTEGER } }).success).toBe(false);
  });
  it("binds every changed confirmation dimension and canonicalizes object key order", () => {
    const baseline = serializeGroupPlanQuoteFingerprintInput(input);
    const variants: readonly GroupPlanQuoteFingerprintInput[] = [
      { ...input, quoteId: groupId }, { ...input, intent: { kind: "initial", orderId: groupId } },
      { ...input, intent: { kind: "addition", orderId, groupId } },
      { ...input, policy: { ...policy, policyVersion: "group-d413-v2" } },
      { ...input, catalog: { ...input.catalog, version: "banded-v2" } },
      { ...input, catalog: { ...input.catalog, fingerprint } }, { ...input, site: "another-test" },
      { ...input, issuedAt: "2026-11-28T10:01:00.000Z" },
    ];
    for (const variant of variants) expect(serializeGroupPlanQuoteFingerprintInput(variant)).not.toBe(baseline);
    const changed = { ...input, recipients: [{ ...recipient, email: "b@example.com" }], lines: lines.map(line => ({ ...line, email: "b@example.com" })) };
    expect(serializeGroupPlanQuoteFingerprintInput(changed)).not.toBe(baseline);
    const { version, quoteId: id, intent, site, environment, catalog, policy: terms, recipients,
      currency, billingRoute, lines: pricedLines, subtotal, discount, total, issuedAt: issued, expiresAt: expires } = input;
    expect(serializeGroupPlanQuoteFingerprintInput({ expiresAt: expires, issuedAt: issued, total, discount, subtotal,
      lines: pricedLines, billingRoute, currency, recipients, policy: terms, catalog, environment, site, intent,
      quoteId: id, version })).toBe(baseline);
    expect(groupPlanQuoteConfirmationInputSchema.safeParse({ ...confirmation, fingerprint: "bad" }).success).toBe(false);
  });
  it("changes confirmation bytes for consistent quantity, plan/level and currency changes", () => {
    const baseline = serializeGroupPlanQuoteFingerprintInput(input);
    const variants: readonly GroupPlanQuoteFingerprintInput[] = [
      { ...input, recipients: [{ ...recipient, extras: [{ level: "mid", quantity: 3 }] }],
        lines: [lines[0], { ...lines[1], quantity: 3, subtotal: 59700, discount: 5970, total: 53730 }],
        subtotal: 82600, discount: 8260, total: 74340 },
      { ...input, recipients: [{ email: recipient.email, plan: "mid_to_senior", extras: [{ level: "senior", quantity: 2 }] }],
        lines: [{ ...lines[0], price: bandedPlanCatalogPrice("mid_to_senior", "INR"), subtotal: 89900, discount: 8990, total: 80910 },
          { ...lines[1], price: bandedReferralCatalogPrice("senior", "INR"), subtotal: 79800, discount: 7980, total: 71820 }],
        subtotal: 169700, discount: 16970, total: 152730 },
      { ...input, currency: "USD", lines: [
        { ...lines[0], price: bandedPlanCatalogPrice("early_to_mid", "USD"), subtotal: 449, discount: 45, total: 404 },
        { ...lines[1], price: bandedReferralCatalogPrice("mid", "USD"), subtotal: 800, discount: 80, total: 720 }],
        subtotal: 1249, discount: 125, total: 1124 },
    ];
    for (const variant of variants) expect(serializeGroupPlanQuoteFingerprintInput(variant)).not.toBe(baseline);
  });
  it("binds recipient and extra array order while preserving ordinary unsorted input", () => {
    const second = { ...recipient, email: "b@example.com" };
    const secondLines = lines.map(line => ({ ...line, email: second.email }));
    const unsorted: GroupPlanQuoteFingerprintInput = { ...input, recipients: [second, recipient],
      lines: [...secondLines, ...lines], subtotal: 125400, discount: 12540, total: 112860 };
    const sorted: GroupPlanQuoteFingerprintInput = { ...unsorted, recipients: [recipient, second], lines: [...lines, ...secondLines] };
    expect(groupPlanQuoteFingerprintInputSchema.parse(unsorted).recipients).toEqual([second, recipient]);
    expect(serializeGroupPlanQuoteFingerprintInput(unsorted)).not.toBe(serializeGroupPlanQuoteFingerprintInput(sorted));
    const earlyLine = { email: recipient.email, price: bandedReferralCatalogPrice("early", "INR"),
      quantity: 1, subtotal: 4900, discount: 490, total: 4410 };
    const extraOrder: GroupPlanQuoteFingerprintInput = { ...input,
      recipients: [{ ...recipient, extras: [...recipient.extras, { level: "early", quantity: 1 }] }],
      lines: [...lines, earlyLine], subtotal: 67600, discount: 6760, total: 60840 };
    const reversed: GroupPlanQuoteFingerprintInput = { ...extraOrder,
      recipients: [{ ...recipient, extras: [{ level: "early", quantity: 1 }, ...recipient.extras] }],
      lines: [lines[0], earlyLine, lines[1]] };
    expect(serializeGroupPlanQuoteFingerprintInput(extraOrder)).not.toBe(serializeGroupPlanQuoteFingerprintInput(reversed));
  });
  it("keeps shared implementation free of crypto, I/O and server imports", () => {
    for (const name of ["groupPlan.ts", "groupPlanStates.ts", "groupPlanConsent.ts", "groupPlanPolicy.ts",
      "groupPlanQuote.ts", "groupPlanPayment.ts", "groupPlanTransactions.ts"]) {
      const source = readFileSync(new URL(name, import.meta.url), "utf8");
      expect(source).not.toMatch(/node:|from ["'][^"']*server\/|\b(?:fetch|require|process|crypto)\s*[.(]/);
    }
  });
});

describe("Group Plan persistence and provider contracts", () => {
  const order = {
    version: 1, id: orderId, groupId, buyerCanonicalPersonId: 42, site: "skipwait-test", environment: "test",
    kind: { kind: "initial" }, state: "quoted", recipients: [recipient], currency: "INR",
    billingRoute: "chargebee_hosted", policyVersion: policy.policyVersion,
    catalogVersion: "banded-d219-v1", quoteFingerprint: fingerprint, subtotal: 62700,
    discount: 6270, total: 56430, idempotencyKey: "c".repeat(64), createdAt: issuedAt, updatedAt: expiresAt,
  } as const;
  const component = {
    version: 1, id: quoteId, orderId, site: "skipwait-test", environment: "test", purpose: "plan",
    kind: "recurring", itemPriceId: "skipwait_early_to_mid_monthly-INR", quantity: 1, amount: 22900,
    currency: "INR", state: "paid", idempotencyKey: "d".repeat(64), providerCustomerId: "customer-1",
    providerPageId: "page-1", providerInvoiceId: "invoice-1", providerSubscriptionId: "subscription-1",
    termStart: issuedAt, termEnd: "2026-12-28T10:00:00.000Z", paidAt: issuedAt,
    createdAt: issuedAt, updatedAt: expiresAt,
  } as const;
  const allocation = {
    version: 1, id: quoteId, groupId, orderId, recipientIndex: 0, normalizedEmail: recipient.email,
    buyerCanonicalPersonId: 42, candidateId: null, verifiedAliasId: null, plan: recipient.plan, extras: recipient.extras,
    currency: "INR", amountShare: { subtotal: 22900, discount: 2290, total: 20610 },
    state: "paid", paymentComponentId: component.id, paidAt: issuedAt,
    claimedAt: null, activatedAt: null, refundedAt: null, createdAt: issuedAt, updatedAt: expiresAt,
  } as const;

  it("round trips order, allocation and provider snapshots without private fields", () => {
    expect(groupPlanOrderSchema.parse(order)).toEqual(order);
    expect(groupPlanAllocationSchema.parse(allocation)).toEqual(allocation);
    expect(providerComponentSchema.parse(component)).toEqual(component);
    expect(groupPlanPaymentEvidenceSchema.parse({
      version: 1, componentId: component.id, site: component.site, environment: component.environment,
      providerCustomerId: "customer-1", providerInvoiceId: "invoice-1", providerSubscriptionId: "subscription-1",
      status: "paid", amount: component.amount, currency: component.currency, paidAt: issuedAt,
      termStart: issuedAt, termEnd: component.termEnd,
    })).toMatchObject({ componentId: component.id, status: "paid" });
    expect(providerComponentSchema.safeParse({ ...component, recipientEmail: recipient.email }).success).toBe(false);
    expect(groupPlanOrderSchema.safeParse({ ...order, candidateId: 7 }).success).toBe(false);
    expect(groupPlanOrderSchema.safeParse({ ...order, recipients: [recipient, recipient] }).success).toBe(false);
    expect(groupPlanOrderSchema.safeParse({ ...order, kind: { kind: "addition", groupId: orderId } }).success).toBe(false);
  });

  it("requires payment evidence for paid allocation/provider states", () => {
    expect(groupPlanAllocationSchema.safeParse({ ...allocation, paidAt: null }).success).toBe(false);
    expect(groupPlanAllocationSchema.safeParse({ ...allocation, paymentComponentId: null }).success).toBe(false);
    expect(groupPlanAllocationSchema.safeParse({ ...allocation, state: "refunded", refundedAt: null }).success).toBe(false);
    expect(groupPlanAllocationSchema.safeParse({ ...allocation, state: "claimed", candidateId: null }).success).toBe(false);
    expect(providerComponentSchema.safeParse({ ...component, providerInvoiceId: null }).success).toBe(false);
    expect(groupPlanPaymentEvidenceSchema.safeParse({
      version: 1, componentId: component.id, site: component.site, environment: component.environment,
      providerCustomerId: "customer-1", providerInvoiceId: "invoice-1", providerSubscriptionId: null,
      status: "paid", amount: 0, currency: component.currency, paidAt: issuedAt, termStart: null, termEnd: null,
    }).success).toBe(false);
  });

  it("keeps transaction requests strict and free of caller authority", () => {
    const request = groupPlanTransactionRequestSchema.parse({
      version: 1, operation: "settle_payment", groupId, orderId, allocationIds: [quoteId], actorId: 42,
      idempotencyKey: "e".repeat(64), expectedVersion: 1,
    });
    expect(request.lockOrder).toBe("group");
    expect(groupPlanTransactionRequestSchema.safeParse({ ...request, allocationIds: [quoteId, quoteId] }).success).toBe(false);
    expect(groupPlanTransactionRequestSchema.safeParse({ ...request, providerSecret: "hidden" }).success).toBe(false);
    expect(groupPlanTransactionRequestSchema.safeParse({ ...request, operation: "grant" }).success).toBe(false);
    expect(groupPlanTransactionRequestSchema.safeParse({ ...request, allocationIds: [groupId, orderId] }).success).toBe(false);
    const receipt = groupPlanTransactionReceiptSchema.parse({
      version: 1, operation: "settle_payment", idempotencyKey: request.idempotencyKey,
      status: "committed", committedAt: issuedAt, affectedAllocationIds: [quoteId],
    });
    expect(groupPlanTransactionStartSchema.parse({ kind: "replay", receipt })).toEqual({ kind: "replay", receipt });
    expect(groupPlanTransactionStartSchema.safeParse({ kind: "active", handle: { version: 1 } }).success).toBe(false);
  });

  it("pins every durable entity and critical uniqueness/retention constraint in the DDL blueprint", () => {
    const ddl = readFileSync(new URL("../docs/plans/GROUP-schema-contract.md", import.meta.url), "utf8");
    for (const table of ["groupPlanGroups", "groupPlanOrders", "groupPlanAllocations", "groupPlanPaymentComponents",
      "groupPlanProviderEvents", "groupPlanGrantReceipts", "groupPlanEmailOutbox", "groupPlanDelegations", "groupPlanSendApprovals"]) {
      expect(ddl).toContain(`CREATE TABLE ${table}`);
    }
    for (const invariant of [
      "group_plan_orders_idempotency_unique", "group_plan_allocations_order_recipient_unique",
      "group_plan_components_invoice_unique", "group_plan_events_site_event_unique",
      "group_plan_grants_allocation_term_level_kind_unique", "group_plan_email_allocation_purpose_unique",
      "group_plan_delegations_allocation_revision_unique", "group_plan_send_approval_idempotency_unique",
      "ON DELETE RESTRICT", "group_plan_allocations_component_fk", "group_plan_grants_ledger_fk",
    ]) expect(ddl).toContain(invariant);
  });
});
