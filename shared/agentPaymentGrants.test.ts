import { describe, expect, it } from "vitest";
import {
  AGENT_PAYMENT_GRANTS_ENABLED,
  AGENT_PAYMENT_SCOPES,
  MAX_AGENT_PAID_REFERRALS_PER_GRANT,
  agentCheckoutIntentInputSchema,
  agentCheckoutIntentResultSchema,
  agentPaymentGrantSettingsSchema,
  agentPaymentScopeSchema,
  agentPaymentSpendInputSchema,
} from "./agentPaymentGrants";
import { PLAN_FAMILY_IDS, REFERRAL_LEVELS } from "./planFamily";
import { sameAcceptedAskCost } from "./acceptedAskCost";

const key = "11111111-1111-4111-8111-111111111111";
const disabled = { scopes: [], allowPaidBalanceSpend: false, maxReferralsPerGrant: 0, allowedBands: [], allowedPlanIds: [] };
const spend = { ...disabled, scopes: ["spend:referrals"], allowPaidBalanceSpend: true, maxReferralsPerGrant: 3, allowedBands: ["mid"] };
const checkout = { ...disabled, scopes: ["checkout:prepare"], allowedPlanIds: ["early_to_mid"] };
const purchasedCost = { units: 1, band: "mid", source: [{ bucket: "purchased", units: 1, cycleKey: null }] };
const spendInput = { draftId: 12, idempotencyKey: key, acceptedCost: purchasedCost };
const planInput = { kind: "plan", planId: "early_to_mid", billingCountry: "INTL", idempotencyKey: key };
const referralInput = { kind: "referrals", items: [{ level: "mid", quantity: 2 }], billingCountry: "IN", idempotencyKey: key };
const checkoutResult = { status: "awaiting_human_checkout", approvalId: 14, hostedPageId: "fictional-page", checkoutUrl: "https://example-test.chargebee.com/pages/v3/fictional/checkout" };

function roundTrip<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}

describe("agent payment grant settings", () => {
  it("keeps creation off and admits only the two payment capabilities", () => {
    expect(AGENT_PAYMENT_GRANTS_ENABLED).toBe(false);
    expect(AGENT_PAYMENT_SCOPES.map(scope => agentPaymentScopeSchema.parse(scope))).toEqual(["spend:referrals", "checkout:prepare"]);
    expect(agentPaymentScopeSchema.safeParse("charge:saved-card").success).toBe(false);
    expect(MAX_AGENT_PAID_REFERRALS_PER_GRANT).toBe(10);
  });

  it.each([disabled, spend, checkout, { ...checkout, allowedPlanIds: [], allowedBands: ["senior"] }, {
    ...spend, scopes: [...AGENT_PAYMENT_SCOPES], maxReferralsPerGrant: 10,
    allowedBands: [...REFERRAL_LEVELS], allowedPlanIds: [...PLAN_FAMILY_IDS],
  }])("round-trips explicit disabled, spend-only, checkout-only and combined settings: %j", input => {
    expect(agentPaymentGrantSettingsSchema.parse(roundTrip(input))).toEqual(input);
  });

  it.each([1, 10])("accepts the paid-spend cap boundary %i", maxReferralsPerGrant => {
    expect(agentPaymentGrantSettingsSchema.parse({ ...spend, maxReferralsPerGrant }).maxReferralsPerGrant).toBe(maxReferralsPerGrant);
  });

  it.each([-1, 0, 11, 1.5, "3", null, Number.NaN, Number.POSITIVE_INFINITY])("rejects an invalid enabled paid-spend cap %j", maxReferralsPerGrant => {
    expect(agentPaymentGrantSettingsSchema.safeParse({ ...spend, maxReferralsPerGrant }).success).toBe(false);
  });

  it.each([
    {}, { ...disabled, allowPaidBalanceSpend: undefined }, { ...disabled, scopes: undefined },
    { ...disabled, allowedBands: undefined }, { ...disabled, allowedPlanIds: undefined },
    { ...disabled, maxReferralsPerGrant: undefined }, { ...disabled, maxReferralsPerGrant: 1 },
    { ...spend, allowPaidBalanceSpend: false }, { ...spend, scopes: [] },
    { ...spend, allowedBands: [] }, { ...disabled, allowedBands: ["mid"] },
    { ...spend, allowedPlanIds: ["early_to_mid"] }, { ...checkout, allowedPlanIds: [] },
    { ...spend, scopes: ["spend:referrals", "spend:referrals"] },
    { ...spend, scopes: ["send"] }, { ...spend, allowedBands: ["mid", "mid"] },
    { ...spend, allowedBands: ["early_to_mid"] }, { ...spend, allowedBands: ["L4"] },
    { ...checkout, allowedPlanIds: ["early_to_mid", "early_to_mid"] },
    { ...checkout, allowedPlanIds: ["pro"] }, { ...spend, userId: 5 },
    { ...spend, grantId: 4 }, { ...spend, autoSend: true }, { ...checkout, chargeSavedCard: true },
    { ...spend, scopes: [...AGENT_PAYMENT_SCOPES, "lookup"] },
    { ...spend, allowedBands: [...REFERRAL_LEVELS, "mid"] },
    { ...checkout, allowedPlanIds: [...PLAN_FAMILY_IDS, "early_to_mid"] },
  ])("refuses incomplete, contradictory, duplicated or authority-widening settings: %j", input => {
    expect(agentPaymentGrantSettingsSchema.safeParse(input).success).toBe(false);
  });
});

describe("quote-bound agent balance spend", () => {
  it.each(REFERRAL_LEVELS)("preserves the purchased allocation at %s", band => {
    const input = { ...spendInput, acceptedCost: { ...purchasedCost, band } };
    expect(agentPaymentSpendInputSchema.parse(roundTrip(input))).toEqual(input);
  });

  it.each(["included", "free"])("preserves the %s cycle rather than reducing the quote to a count", bucket => {
    const acceptedCost = { units: 1, band: "mid", source: [{ bucket, units: 1, cycleKey: "cycle:2026-12" }] };
    expect(agentPaymentSpendInputSchema.parse({ ...spendInput, acceptedCost }).acceptedCost).toEqual(acceptedCost);
  });

  it("preserves zero-cost waiting requests without inventing a debit", () => {
    const acceptedCost = { units: 0, band: "executive", source: [] };
    expect(agentPaymentSpendInputSchema.parse({ ...spendInput, acceptedCost }).acceptedCost).toEqual(acceptedCost);
  });

  it("retains the source and cycle evidence needed to reject a stale quote", () => {
    const original = agentPaymentSpendInputSchema.parse({ ...spendInput, acceptedCost: {
      units: 1, band: "mid", source: [{ bucket: "included", units: 1, cycleKey: "cycle:old" }],
    } }).acceptedCost;
    const changed = agentPaymentSpendInputSchema.parse({ ...spendInput, acceptedCost: {
      units: 1, band: "mid", source: [{ bucket: "included", units: 1, cycleKey: "cycle:new" }],
    } }).acceptedCost;
    expect(sameAcceptedAskCost(original, changed)).toBe(false);
    expect(sameAcceptedAskCost(original, agentPaymentSpendInputSchema.parse(spendInput).acceptedCost)).toBe(false);
  });

  it.each([
    { ...spendInput, acceptedCost: undefined }, { ...spendInput, idempotencyKey: undefined },
    { ...spendInput, idempotencyKey: "retry-me" }, { ...spendInput, draftId: "12" },
    { ...spendInput, draftId: 0 }, { ...spendInput, draftId: -1 }, { ...spendInput, draftId: 1.5 },
    { ...spendInput, draftId: 2_147_483_648 }, { ...spendInput, userId: 2 },
    { ...spendInput, grantId: 4 }, { ...spendInput, allowPaidBalanceSpend: true },
    { ...spendInput, acceptedCost: { ...purchasedCost, amount: 1 } },
    { ...spendInput, acceptedCost: { ...purchasedCost, units: 0 } },
    { ...spendInput, acceptedCost: { ...purchasedCost, source: [] } },
    { ...spendInput, acceptedCost: { ...purchasedCost, source: [{ bucket: "purchased", units: 1, cycleKey: "cycle" }] } },
    { ...spendInput, acceptedCost: { ...purchasedCost, source: [{ bucket: "free", units: 1, cycleKey: null }] } },
    { ...spendInput, acceptedCost: { ...purchasedCost, source: [{ bucket: "purchased", units: 1, cycleKey: null, userId: 2 }] } },
  ])("refuses unverifiable, malformed or caller-authorized spend: %j", input => {
    expect(agentPaymentSpendInputSchema.safeParse(input).success).toBe(false);
  });
});

describe("hosted checkout preparation", () => {
  it.each(PLAN_FAMILY_IDS)("reuses the frozen plan selector %s", planId => {
    const input = { ...planInput, planId };
    expect(agentCheckoutIntentInputSchema.parse(roundTrip(input))).toEqual(input);
  });

  it("retains the existing human-checkout cart limits, country and idempotency key", () => {
    const input = { ...referralInput, items: [{ level: "mid", quantity: 1_000 }] };
    expect(agentCheckoutIntentInputSchema.parse(roundTrip(input))).toEqual(input);
    expect(agentCheckoutIntentInputSchema.parse({ ...planInput, billingCountry: "IN" })).toEqual({ ...planInput, billingCountry: "IN" });
  });

  it.each([
    { ...planInput, kind: "charge" }, { ...planInput, kind: undefined },
    { ...planInput, planId: "pro" }, { ...planInput, planId: "free" },
    { ...planInput, billingCountry: "US" }, { ...planInput, billingCountry: "in" },
    { ...planInput, billingCountry: "USA" }, { ...planInput, billingCountry: undefined },
    { ...planInput, idempotencyKey: undefined }, { ...planInput, idempotencyKey: "same" },
    { ...planInput, amount: 1 }, { ...planInput, currency: "USD" },
    { ...planInput, itemPriceId: "caller-price" }, { ...planInput, coupon: "caller-discount" },
    { ...planInput, customerId: "another-person" }, { ...planInput, userId: 2 },
    { ...planInput, paymentMethodId: "saved-card" }, { ...planInput, cardNumber: "not-a-card" },
    { ...planInput, returnUrl: "https://example.test/" }, { ...planInput, items: referralInput.items },
    { ...referralInput, planId: "early_to_mid" }, { ...referralInput, items: [] },
    { ...referralInput, items: [{ level: "mid", quantity: 0 }] },
    { ...referralInput, items: [{ level: "mid", quantity: 1.5 }] },
    { ...referralInput, items: [{ level: "mid", quantity: 1_001 }] },
    { ...referralInput, items: [{ level: "early", quantity: 600 }, { level: "mid", quantity: 500 }] },
    { ...referralInput, items: [{ level: "mid", quantity: 1 }, { level: "mid", quantity: 1 }] },
    { ...referralInput, items: [{ level: "mid", quantity: 1, unitAmount: 1 }] },
    { ...referralInput, items: [{ level: "unknown", quantity: 1 }] },
  ])("refuses bypasses of the existing checkout contract: %j", input => {
    expect(agentCheckoutIntentInputSchema.safeParse(input).success).toBe(false);
  });

  it.each(["https://example-test.chargebee.com/pages/v3/fictional/checkout", "https://example.chargebee.com/pages/v3/fictional/checkout?locale=en"])("returns only a pending human checkout at %s", checkoutUrl => {
    const result = { ...checkoutResult, checkoutUrl };
    expect(agentCheckoutIntentResultSchema.parse(roundTrip(result))).toEqual(result);
  });

  it.each([
    "http://example.chargebee.com/pages/fictional", "javascript:alert(1)", "not-a-url",
    "https://example.test/checkout", "https://example.chargebee.com.evil.test/checkout",
    "https://example.chargebee.com@evil.test/checkout", "https://user:password@example.chargebee.com/checkout",
    "https://example.chargebee.com:8443/checkout", "https://example.chargebee.com/checkout#token",
    "https://chargebee.com/checkout", "https://nested.example.chargebee.com/checkout",
  ])("rejects an untrusted hosted checkout URL %s", checkoutUrl => {
    expect(agentCheckoutIntentResultSchema.safeParse({ ...checkoutResult, checkoutUrl }).success).toBe(false);
  });

  it.each([
    { ...checkoutResult, status: "paid" }, { ...checkoutResult, status: "approved" },
    { ...checkoutResult, status: undefined }, { ...checkoutResult, approvalId: undefined },
    { ...checkoutResult, approvalId: 0 }, { ...checkoutResult, approvalId: 1.5 },
    { ...checkoutResult, approvalId: 2_147_483_648 }, { ...checkoutResult, hostedPageId: "" },
    { ...checkoutResult, hostedPageId: "p".repeat(81) }, { ...checkoutResult, agentKey: "private-key" },
    { ...checkoutResult, charged: true }, { ...checkoutResult, checkoutUrl: `https://example.chargebee.com/${"x".repeat(2_048)}` },
  ])("never represents preparation as payment or leaks extra data: %j", input => {
    expect(agentCheckoutIntentResultSchema.safeParse(input).success).toBe(false);
  });
});
