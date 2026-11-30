import { afterEach, describe, expect, it, vi } from "vitest";
import type { ProviderComponent } from "../shared/groupPlanPayment";
import {
  createGroupCheckoutPages, groupCheckoutRequestSchema, groupIdempotencyKey,
  groupPageForm, planGroupCheckout, type GroupCheckoutRequest,
} from "./groupPlanProvider";

const credentials = { site: "fixture-test", environment: "test" as const, apiKey: "fixture-key" };
const orderId = "00000000-0000-4000-8000-000000000001";
const otherId = "00000000-0000-4000-8000-000000000002";
const component: ProviderComponent = {
  version: 1, id: "00000000-0000-4000-8000-000000000003", orderId,
  site: credentials.site, environment: "test", purpose: "referrals", kind: "one_time",
  itemPriceId: "skipwait_extra_referrals_mid-INR", quantity: 2, amount: 900, currency: "INR",
  state: "pending", idempotencyKey: "a".repeat(64), providerCustomerId: "buyer_1",
  providerPageId: null, providerInvoiceId: null, providerSubscriptionId: null,
  termStart: null, termEnd: null, paidAt: null,
  createdAt: "2026-11-27T00:00:00.000Z", updatedAt: "2026-11-27T00:00:00.000Z",
};
const second: ProviderComponent = { ...component, id: otherId, itemPriceId: "another-charge-INR", idempotencyKey: "b".repeat(64) };
const order: GroupCheckoutRequest = {
  site: credentials.site, environment: "test", orderId, policyVersion: "policy-2026-11-27",
  currency: "INR", components: [component], discountAmount: 100, checkoutIntentId: "gp_intent_1",
  billingCountry: "IN", customer: { id: "buyer_1", email: "buyer@example.com", firstName: "Fixture", lastName: "Buyer" },
  redirectUrl: "https://skipwait.me/groups?payment=pending", cancelUrl: "https://skipwait.me/groups?payment=cancelled",
};
const hosted = { id: "hp_fixture", url: "https://fixture-test.chargebee.com/pages/v4/hp_fixture/checkout" };
const response = () => new Response(JSON.stringify({ hosted_page: hosted }), { status: 200 });
function stubProvider(reply: () => Response | Promise<Response> = response) {
  const seen: { url: string; headers: Headers; form: URLSearchParams; signal: AbortSignal | null | undefined }[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: unknown, init?: RequestInit) => {
    seen.push({ url: String(url), headers: new Headers(init?.headers), form: new URLSearchParams(String(init?.body)), signal: init?.signal });
    return reply();
  }));
  return seen;
}
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("shared immutable checkout boundary", () => {
  const invalid: { label: string; input: unknown }[] = [
    { label: "unknown order key", input: { ...order, recipients: ["private@example.com"] } },
    { label: "unknown component key", input: { ...order, components: [{ ...component, recipient: "private" }] } },
    { label: "unknown customer key", input: { ...order, customer: { ...order.customer, candidateId: "private" } } },
    ...[0, -1, 1.5, 4_294_967_296].map(quantity => ({ label: `quantity ${quantity}`, input: { ...order, components: [{ ...component, quantity }] } })),
    ...[0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1].map(amount => ({ label: `amount ${amount}`, input: { ...order, components: [{ ...component, amount }] } })),
    ...[-1, 0.5, Number.MAX_SAFE_INTEGER + 1].map(discountAmount => ({ label: `discount ${discountAmount}`, input: { ...order, discountAmount } })),
    { label: "aggregate overflow", input: { ...order, components: [{ ...component, amount: Number.MAX_SAFE_INTEGER }, second] } },
    { label: "blank intent", input: { ...order, checkoutIntentId: "  " } },
    { label: "unsafe intent", input: { ...order, checkoutIntentId: "intent\r\nprivate" } },
    { label: "blank item", input: { ...order, components: [{ ...component, itemPriceId: " " }] } },
    { label: "unsafe item", input: { ...order, components: [{ ...component, itemPriceId: "x\nprivate" }] } },
    { label: "noncanonical item", input: { ...order, components: [{ ...component, itemPriceId: component.itemPriceId + "\n" }] } },
    { label: "noncanonical component customer", input: { ...order, components: [{ ...component, providerCustomerId: "buyer_1 " }] } },
    { label: "unsafe policy", input: { ...order, policyVersion: "policy\n" } },
    { label: "empty components", input: { ...order, components: [] } },
    { label: "item length overflow", input: { ...order, components: [{ ...component, itemPriceId: "x".repeat(101) }] } },
    { label: "blank customer", input: { ...order, customer: { id: " " } } },
    { label: "missing customer", input: { ...order, customer: undefined } },
    { label: "customer length overflow", input: { ...order, customer: { id: "x".repeat(51) } } },
    { label: "unsafe customer", input: { ...order, customer: { id: "buyer_1\n" } } },
    { label: "blank name", input: { ...order, customer: { ...order.customer, firstName: " " } } },
    { label: "unsafe name", input: { ...order, customer: { ...order.customer, lastName: "Buyer\nprivate" } } },
    { label: "empty email", input: { ...order, customer: { ...order.customer, email: "" } } },
    { label: "unsafe site", input: { ...order, site: "fixture.test" } },
    { label: "site overflow", input: { ...order, site: "a".repeat(51) } },
    { label: "wrong component site", input: { ...order, components: [{ ...component, site: "other" }] } },
    { label: "wrong component environment", input: { ...order, components: [{ ...component, environment: "live" }] } },
    { label: "wrong order", input: { ...order, components: [{ ...component, orderId: otherId }] } },
    { label: "wrong currency", input: { ...order, components: [{ ...component, currency: "USD" }] } },
    { label: "wrong billing route", input: { ...order, billingCountry: "INTL" } },
    { label: "wrong customer", input: { ...order, components: [{ ...component, providerCustomerId: "other" }] } },
    { label: "duplicate component", input: { ...order, components: [component, { ...second, id: component.id }] } },
    { label: "duplicate item", input: { ...order, components: [component, { ...second, itemPriceId: component.itemPriceId }] } },
    { label: "duplicate component key", input: { ...order, components: [component, { ...second, idempotencyKey: component.idempotencyKey }] } },
    { label: "invalid component key", input: { ...order, components: [{ ...component, idempotencyKey: " " }] } },
    { label: "already opened component", input: { ...order, components: [{ ...component, providerPageId: "hp_existing" }] } },
    { label: "settled state", input: { ...order, components: [{ ...component, state: "cancelled" }] } },
    { label: "unsafe return", input: { ...order, redirectUrl: "javascript:private" } },
    { label: "URL credentials", input: { ...order, cancelUrl: "https://private:secret@skipwait.me/groups" } },
  ];
  it.each(invalid)("rejects $label before HTTP and direct serialization", async ({ input }) => {
    const seen = stubProvider();
    expect(groupCheckoutRequestSchema.safeParse(input).success).toBe(false);
    await expect(createGroupCheckoutPages(credentials, input as GroupCheckoutRequest)).rejects.toMatchObject({ code: "invalid_input" });
    expect(() => groupPageForm(input as GroupCheckoutRequest, credentials.site)).toThrow();
    expect(seen).toHaveLength(0);
  });
  it.each([undefined, null, "", "  "])("has a typed missing-policy refusal (%s)", async policyVersion => {
    const seen = stubProvider();
    await expect(createGroupCheckoutPages(credentials, { ...order, policyVersion })).rejects.toMatchObject({ code: "policy_unresolved" });
    expect(() => groupPageForm({ ...order, policyVersion }, credentials.site)).toThrowError(expect.objectContaining({ code: "policy_unresolved" }));
    expect(() => groupIdempotencyKey({ ...order, policyVersion }, credentials.site)).toThrowError(expect.objectContaining({ code: "policy_unresolved" }));
    expect(seen).toHaveLength(0);
  });
  it("rejects wrong configured site/environment and blank credentials before HTTP", async () => {
    const seen = stubProvider();
    await expect(createGroupCheckoutPages({ ...credentials, site: "other" }, order)).rejects.toMatchObject({ code: "wrong_site" });
    await expect(createGroupCheckoutPages({ ...credentials, environment: "live" }, order)).rejects.toMatchObject({ code: "invalid_input" });
    await expect(createGroupCheckoutPages({ ...credentials, apiKey: " " }, order)).rejects.toMatchObject({ code: "invalid_input" });
    expect(seen).toHaveLength(0);
  });
});

describe("documented support boundary", () => {
  const recurring: ProviderComponent = { ...component, purpose: "plan", kind: "recurring", itemPriceId: "skipwait_mid_to_senior_monthly-INR" };
  it.each<{ components: ProviderComponent[] }>([
    { components: [recurring] }, { components: [{ ...recurring, quantity: 2 }] },
    { components: [recurring, { ...second, purpose: "plan", kind: "recurring" }] },
    { components: [recurring, second] }, { components: [{ ...component, purpose: "plan" }] },
  ])("refuses recurring seats, mixed bands, additions and disguised one-time plans (%j)", async ({ components }) => {
    const input = { ...order, components };
    const seen = stubProvider();
    expect(() => planGroupCheckout(input, credentials.site)).toThrowError(expect.objectContaining({ code: "unsupported_composition" }));
    expect(() => groupPageForm(input, credentials.site)).toThrowError(expect.objectContaining({ code: "unsupported_composition" }));
    expect(() => groupIdempotencyKey(input, credentials.site)).toThrowError(expect.objectContaining({ code: "unsupported_composition" }));
    await expect(createGroupCheckoutPages(credentials, input)).rejects.toMatchObject({ code: "unsupported_composition" });
    expect(seen).toHaveLength(0);
  });
});

describe("one supported one-time page", () => {
  it("pins every documented form field, applies one discount, and returns expected receipt bindings, not payment proof", async () => {
    const seen = stubProvider(), timeout = vi.spyOn(AbortSignal, "timeout");
    const input = { ...order, components: [component, second] };
    const plan = planGroupCheckout(input, credentials.site);
    expect(plan.pages).toHaveLength(1);
    expect(plan.requiresSeparatePages).toBe(false);
    const pages = await createGroupCheckoutPages(credentials, input);
    expect(pages).toEqual([{ kind: "one_time", hostedPageId: hosted.id, checkoutUrl: hosted.url,
      site: credentials.site, environment: "test", orderId, expectedProviderCustomerId: "buyer_1",
      componentIds: [component.id, second.id], idempotencyKey: groupIdempotencyKey(input, credentials.site) }]);
    expect(seen).toHaveLength(1);
    expect(seen[0].url).toBe("https://fixture-test.chargebee.com/api/v2/hosted_pages/checkout_one_time_for_items");
    expect(seen[0].headers.get("chargebee-idempotency-key")).toBe(plan.pages[0].idempotencyKey);
    expect(timeout).toHaveBeenCalledWith(25_000);
    expect(seen[0].signal).toBeInstanceOf(AbortSignal);
    expect([...seen[0].form]).toEqual([
      ["item_prices[item_price_id][0]", component.itemPriceId], ["item_prices[quantity][0]", "2"],
      ["item_prices[item_price_id][1]", second.itemPriceId], ["item_prices[quantity][1]", "2"],
      ["currency_code", "INR"], ["discounts[apply_on][0]", "invoice_amount"], ["discounts[amount][0]", "100"],
      ["customer[id]", "buyer_1"], ["customer[email]", "buyer@example.com"], ["customer[first_name]", "Fixture"],
      ["customer[last_name]", "Buyer"], ["billing_address[country]", "IN"],
      ["redirect_url", order.redirectUrl], ["cancel_url", order.cancelUrl], ["pass_thru_content", order.checkoutIntentId],
    ]);
  });
  it("supports USD one-time items, zero discount and shared positive quantity bounds without inventing a subscription", () => {
    const input: GroupCheckoutRequest = { ...order, currency: "USD", billingCountry: "INTL", discountAmount: 0,
      components: [{ ...component, currency: "USD", quantity: 4_294_967_295 }] };
    const form = groupPageForm(input, credentials.site);
    expect(form.get("currency_code")).toBe("USD");
    expect(form.get("item_prices[quantity][0]")).toBe("4294967295");
    expect([...form.keys()].some(key => key.startsWith("discounts") || key.startsWith("subscription_items"))).toBe(false);
    expect(form.has("billing_address[country]")).toBe(false);
  });
});

describe("immutable intent replay", () => {
  it("has deterministic bounded non-PII keys, independent of mutable state and object key order", () => {
    const input = { ...order, checkoutIntentId: "gp_" + "a".repeat(180) };
    const key = groupIdempotencyKey(input, credentials.site);
    expect(key).toMatch(/^group-[a-f0-9]{64}$/);
    expect(key.length).toBeLessThanOrEqual(100);
    expect(groupIdempotencyKey({ ...input, components: [{ ...component, state: "creating_checkout", updatedAt: "2026-11-28T00:00:00.000Z" }] }, credentials.site)).toBe(key);
    expect(groupIdempotencyKey({ ...input, customer: { lastName: "Buyer", firstName: "Fixture", email: "buyer@example.com", id: "buyer_1" } }, credentials.site)).toBe(key);
    expect(groupIdempotencyKey({ ...input, checkoutIntentId: "gp_" + "a".repeat(179) + "b" }, credentials.site)).not.toBe(key);
  });
  it.each([
    { ...order, checkoutIntentId: "gp_intent_2" }, { ...order, policyVersion: "policy-2" },
    { ...order, discountAmount: 99 }, { ...order, redirectUrl: "https://skipwait.me/other" },
    { ...order, cancelUrl: "https://skipwait.me/other" }, { ...order, customer: { ...order.customer, firstName: "Changed" } },
    { ...order, components: [{ ...component, quantity: 3 }] }, { ...order, components: [{ ...component, amount: 901 }] },
    { ...order, components: [{ ...component, id: otherId }] }, { ...order, components: [{ ...component, idempotencyKey: "c".repeat(64) }] },
    { ...order, components: [{ ...component, itemPriceId: "another-charge-INR" }] },
    { ...order, orderId: otherId, components: [{ ...component, orderId: otherId }] },
    { ...order, customer: { id: "buyer_2" }, components: [{ ...component, providerCustomerId: "buyer_2" }] },
    { ...order, site: "other", components: [{ ...component, site: "other" }] },
    { ...order, environment: "live" as const, components: [{ ...component, environment: "live" as const }] },
    { ...order, currency: "USD" as const, billingCountry: "INTL" as const, components: [{ ...component, currency: "USD" as const }] },
  ])("changes its key when a bound immutable input changes", input => {
    expect(groupIdempotencyKey(input, input.site)).not.toBe(groupIdempotencyKey(order, credentials.site));
  });
  it("makes no automatic retry after a lost response; an explicit same-intent retry uses the original key", async () => {
    const reply = vi.fn<() => Response | Promise<Response>>().mockRejectedValueOnce(new Error("private upstream detail")).mockImplementation(response);
    const seen = stubProvider(reply);
    await expect(createGroupCheckoutPages(credentials, order)).rejects.toMatchObject({ code: "provider_unavailable" });
    expect(seen).toHaveLength(1);
    const first = await createGroupCheckoutPages(credentials, order), replay = await createGroupCheckoutPages(credentials, order);
    expect(first).toEqual(replay);
    expect(seen.map(call => call.headers.get("chargebee-idempotency-key"))).toEqual(Array(3).fill(groupIdempotencyKey(order, credentials.site)));
    expect(seen[0].form.toString()).toBe(seen[1].form.toString());
  });
});

describe("provider response and failure safety", () => {
  it.each([
    { id: "", url: hosted.url }, { ...hosted, url: "not-a-url" },
    { ...hosted, url: "http://fixture-test.chargebee.com/pages/checkout" },
    { ...hosted, url: "https://other.chargebee.com/pages/checkout" },
    { ...hosted, url: "https://fixture-test.chargebee.com.evil.example/pages/checkout" },
    { ...hosted, url: "https://fixture-test.chargebee.com:444/pages/checkout" },
    { ...hosted, url: "https://private:secret@fixture-test.chargebee.com/pages/checkout" },
  ])("refuses malformed/wrong-origin hosted pages (%j)", async hosted_page => {
    stubProvider(() => new Response(JSON.stringify({ hosted_page }), { status: 200 }));
    await expect(createGroupCheckoutPages(credentials, order)).rejects.toMatchObject({ code: "invalid_response", status: 502 });
  });
  it("does not expose submitted PII through provider error messages, codes or causes", async () => {
    stubProvider(() => new Response(JSON.stringify({ api_error_code: order.customer.email, error_code: "private", message: JSON.stringify(order) }), { status: 429 }));
    const error = await createGroupCheckoutPages(credentials, order).catch(error => error);
    expect(error).toMatchObject({ code: "provider_error", status: 429 });
    expect(`${error.message} ${JSON.stringify(error)}`).not.toContain(order.customer.email);
    expect(error.cause).toBeUndefined();
  });
  it("surfaces timeout with no retry and no provider detail", async () => {
    const seen = stubProvider(() => { throw new DOMException("private submitted data", "TimeoutError"); });
    await expect(createGroupCheckoutPages(credentials, order)).rejects.toMatchObject({ code: "provider_timeout" });
    expect(seen).toHaveLength(1);
  });
});
