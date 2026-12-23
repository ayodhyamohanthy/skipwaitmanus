import { afterEach, describe, expect, it, vi } from "vitest";
import type { ProviderComponent } from "../shared/groupPlanPayment";
import {
  createGroupCheckoutPages, groupCheckoutRequestSchema, groupHostedPageBindingSchema, groupIdempotencyKey,
  groupPageForm, planGroupCheckout, retrieveGroupCheckoutPage, retrieveGroupCreditNote, retrieveGroupInvoice,
  retrieveGroupPaymentSource, retrieveGroupSubscription,
  type GroupCheckoutRequest, type GroupHostedPageBinding,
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
    { components: [{ ...component, purpose: "plan" }] },
    { components: [{ ...recurring, kind: "one_time" }] },
    { components: [{ ...component, purpose: "referrals", kind: "recurring" }] },
  ])("refuses a disguised one-time plan or recurring referrals component (%j)", async ({ components }) => {
    const input = { ...order, components };
    const seen = stubProvider();
    expect(() => planGroupCheckout(input, credentials.site)).toThrowError(expect.objectContaining({ code: "unsupported_composition" }));
    expect(() => groupPageForm(input, credentials.site)).toThrowError(expect.objectContaining({ code: "unsupported_composition" }));
    expect(() => groupIdempotencyKey(input, credentials.site)).toThrowError(expect.objectContaining({ code: "unsupported_composition" }));
    await expect(createGroupCheckoutPages(credentials, input)).rejects.toMatchObject({ code: "unsupported_composition" });
    expect(seen).toHaveLength(0);
  });

  it("supports the real composition: one subscription page per recurring plan component and one one-time page per referrals component (GROUP-qa gap 2)", async () => {
    const input = { ...order, discountAmount: 0, components: [recurring, second] };
    const plan = planGroupCheckout(input, credentials.site);
    expect(plan.pages.map(page => [page.kind, page.components.map(entry => entry.id)])).toEqual([
      ["subscription", [recurring.id]], ["one_time", [second.id]],
    ]);
    expect(plan.requiresSeparatePages).toBe(false);
    expect(plan.pages[0]!.idempotencyKey).not.toBe(plan.pages[1]!.idempotencyKey);
  });
});

describe("live Group checkout before independent claim-start terms are proven", () => {
  const live = { site: "fixture-live", environment: "live" as const };
  const liveCredentials = { ...credentials, ...live };
  const liveOrder = { ...order, ...live, discountAmount: 0 };
  const seat: ProviderComponent = { ...component, ...live, purpose: "plan", kind: "recurring",
    itemPriceId: "skipwait_mid_to_senior_monthly-INR", quantity: 1, amount: 89_900 };
  const otherBand: ProviderComponent = { ...second, ...live, purpose: "plan", kind: "recurring",
    itemPriceId: "skipwait_early_to_mid_monthly-INR", quantity: 1, amount: 22_900 };
  const extras: ProviderComponent = { ...second, ...live, itemPriceId: "skipwait_referral_mid-INR", quantity: 2, amount: 39_800 };
  const reply = () => Response.json({ hosted_page: { id: hosted.id, url: `https://${live.site}.chargebee.com/pages/v4/${hosted.id}/checkout` } });

  it.each([
    { label: "one added seat", components: [seat] },
    { label: "multiple seats in one band", components: [{ ...seat, quantity: 2, amount: 179_800 }] },
    { label: "mixed plan bands", components: [seat, otherBand] },
    { label: "one-time referrals before a plan", components: [extras, seat] },
  ])("refuses the entire order before HTTP: $label", async ({ components }) => {
    const seen = stubProvider(reply);
    const input = { ...liveOrder, components };
    const refusal = { name: "GroupProviderRefusal", code: "unsupported_composition" };
    for (const operation of [planGroupCheckout, groupPageForm, groupIdempotencyKey]) {
      expect.soft(() => operation(input, live.site), operation.name).toThrowError(expect.objectContaining(refusal));
    }
    await expect.soft(createGroupCheckoutPages(liveCredentials, input)).rejects.toMatchObject(refusal);
    expect(seen).toHaveLength(0);
  });

  it("still opens a one-time referrals page without a plan", async () => {
    const seen = stubProvider(reply);
    const input = { ...liveOrder, components: [extras] };
    const idempotencyKey = groupIdempotencyKey(input, live.site);
    expect(planGroupCheckout(input, live.site).pages).toMatchObject([{ kind: "one_time", idempotencyKey }]);
    await expect(createGroupCheckoutPages(liveCredentials, input)).resolves.toMatchObject([
      { ...live, kind: "one_time", componentIds: [extras.id], idempotencyKey },
    ]);
    expect(seen).toHaveLength(1);
    expect(seen[0].url).toBe(`https://${live.site}.chargebee.com/api/v2/hosted_pages/checkout_one_time_for_items`);
    expect(seen[0].form.toString()).toBe(groupPageForm(input, live.site).toString());
  });
});

describe("one supported one-time page", () => {
  it("pins every documented form field, applies one discount, and returns expected receipt bindings, not payment proof", async () => {
    const seen = stubProvider(), timeout = vi.spyOn(AbortSignal, "timeout");
    const input = { ...order, components: [component] };
    const plan = planGroupCheckout(input, credentials.site);
    expect(plan.pages).toHaveLength(1);
    expect(plan.pages[0]!.kind).toBe("one_time");
    expect(plan.requiresSeparatePages).toBe(false);
    const pages = await createGroupCheckoutPages(credentials, input);
    expect(pages).toEqual([{ kind: "one_time", hostedPageId: hosted.id, checkoutUrl: hosted.url,
      site: credentials.site, environment: "test", orderId, expectedProviderCustomerId: "buyer_1",
      componentIds: [component.id], idempotencyKey: groupIdempotencyKey(input, credentials.site) }]);
    expect(seen).toHaveLength(1);
    expect(seen[0].url).toBe("https://fixture-test.chargebee.com/api/v2/hosted_pages/checkout_one_time_for_items");
    expect(seen[0].headers.get("chargebee-idempotency-key")).toBe(plan.pages[0]!.idempotencyKey);
    expect(timeout).toHaveBeenCalledWith(25_000);
    expect(seen[0].signal).toBeInstanceOf(AbortSignal);
    expect([...seen[0].form]).toEqual([
      ["item_prices[item_price_id][0]", component.itemPriceId], ["item_prices[quantity][0]", "2"],
      ["currency_code", "INR"], ["discounts[apply_on][0]", "invoice_amount"], ["discounts[amount][0]", "100"],
      ["customer[id]", "buyer_1"], ["customer[email]", "buyer@example.com"], ["customer[first_name]", "Fixture"],
      ["customer[last_name]", "Buyer"], ["billing_address[country]", "IN"],
      ["redirect_url", order.redirectUrl], ["cancel_url", order.cancelUrl], ["pass_thru_content", order.checkoutIntentId],
    ]);
  });
  it("opens a subscription checkout for a recurring plan component with its own discount share (GROUP-qa gap 2)", async () => {
    const recurring: ProviderComponent = { ...component, purpose: "plan", kind: "recurring", itemPriceId: "skipwait_mid_to_senior_monthly-INR", quantity: 2, amount: 179800 };
    const input: GroupCheckoutRequest = {
      ...order, discountAmount: 100, componentDiscounts: { [recurring.id]: 100 }, components: [recurring],
    };
    const seen = stubProvider();
    const pages = await createGroupCheckoutPages(credentials, input);
    expect(pages).toEqual([{ kind: "subscription", hostedPageId: hosted.id, checkoutUrl: hosted.url,
      site: credentials.site, environment: "test", orderId, expectedProviderCustomerId: "buyer_1",
      componentIds: [recurring.id], idempotencyKey: planGroupCheckout(input, credentials.site).pages[0]!.idempotencyKey }]);
    expect(seen).toHaveLength(1);
    expect(seen[0].url).toBe("https://fixture-test.chargebee.com/api/v2/hosted_pages/checkout_new_for_items");
    expect([...seen[0].form]).toEqual([
      ["subscription_items[item_price_id][0]", recurring.itemPriceId], ["subscription_items[quantity][0]", "2"],
      ["discounts[apply_on][0]", "invoice_amount"], ["discounts[amount][0]", "100"], ["discounts[duration_type][0]", "one_time"],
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

const hostedPageId = "hp_fixture";
const invoiceId = "inv_fixture_1";
const subscriptionId = "sub_fixture_1";
const pageUrl = "https://fixture-test.chargebee.com/pages/v4/hp_fixture/checkout";
const binding: GroupHostedPageBinding = {
  site: credentials.site, environment: "test", orderId, hostedPageId, checkoutIntentId: order.checkoutIntentId,
};
type Json = Record<string, unknown>;
const hostedPage = (over: Json = {}): { hosted_page: Json } => ({ hosted_page: {
  id: hostedPageId, type: "checkout_one_time", state: "succeeded", url: pageUrl,
  pass_thru_content: order.checkoutIntentId, expires_at: 1_700_010_800, created_at: 1_700_000_000,
  resource_version: 1_700_000_100_000,
  content: { customer: { id: "buyer_1", email: "private@example.com" }, invoice: { id: invoiceId, email: "private@example.com" } },
  ...over,
} });
const invoiceFixture = (over: Json = {}): { invoice: Json } => ({ invoice: {
  id: invoiceId, customer_id: "buyer_1", subscription_id: null, status: "paid", currency_code: "INR",
  total: 900, amount_paid: 900, amount_due: 0, paid_at: 1_700_000_500, resource_version: 1_700_000_500_000,
  customer: { email: "private@example.com" },
  line_items_next_offset: null,
  line_items: [{ id: "li_fixture_1", entity_id: "skipwait_extra_referrals_mid-INR", entity_type: "charge_item_price",
    quantity: 2, amount: 900, unit_amount: 450, discount_amount: 100, tax_amount: 0, pricing_model: "flat_fee",
    date_from: 1_700_000_000, date_to: 1_700_000_000, subscription_id: null, customer_id: "buyer_1", private_note: "private" }],
  ...over,
} });
const lineItemFixture = (over: Json = {}): Json => ({
  id: "li_fixture_1", entity_id: "skipwait_extra_referrals_mid-INR", entity_type: "charge_item_price",
  quantity: 2, amount: 900, unit_amount: 450, discount_amount: 100, tax_amount: 0, pricing_model: "flat_fee",
  date_from: 1_700_000_000, date_to: 1_700_000_000, subscription_id: null, customer_id: "buyer_1", ...over,
});
const subscriptionFixture = (over: Json = {}): { subscription: Json } => ({ subscription: {
  id: subscriptionId, customer_id: "buyer_1", status: "active", currency_code: "INR",
  current_term_start: 1_700_000_000, current_term_end: 1_702_592_000, next_billing_at: 1_702_592_000,
  resource_version: 1_700_000_000_000,
  subscription_items: [{ item_price_id: "skipwait_mid_to_senior_monthly-INR", item_type: "plan", quantity: 1, amount: 89900,
    current_term_start: 1_700_000_000, current_term_end: 1_702_592_000, private_note: "private" }],
  ...over,
} });
function routeProvider(routes: Record<string, () => Response | Promise<Response>>) {
  const seen: { method: string; path: string; search: string; headers: Headers; signal: AbortSignal | null | undefined; body: string }[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: unknown, init?: RequestInit) => {
    const parsed = new URL(String(url));
    const path = parsed.pathname.replace("/api/v2", "");
    seen.push({ method: init?.method ?? "GET", path, search: parsed.search, headers: new Headers(init?.headers), signal: init?.signal, body: String(init?.body ?? "") });
    const reply = routes[path];
    return reply ? reply() : new Response(JSON.stringify({ message: "unexpected path" }), { status: 404 });
  }));
  return seen;
}

describe("provider progress and recovery readers", () => {
  it("validates the stored page binding and read credentials before HTTP", async () => {
    const seen = routeProvider({});
    const invalidBindings: unknown[] = [
      undefined, null, "page",
      { ...binding, hostedPageId: "" }, { ...binding, hostedPageId: "hp_fixture " }, { ...binding, hostedPageId: "x".repeat(71) },
      { ...binding, orderId: "not-a-uuid" }, { ...binding, checkoutIntentId: " " },
      { ...binding, checkoutIntentId: "intent\nprivate" }, { ...binding, extra: "private" },
      { ...binding, site: "Fixture_bad" }, { ...binding, environment: "prod" },
    ];
    for (const input of invalidBindings) {
      expect(groupHostedPageBindingSchema.safeParse(input).success).toBe(false);
      await expect(retrieveGroupCheckoutPage(credentials, input as GroupHostedPageBinding)).rejects.toMatchObject({ code: "invalid_input" });
    }
    await expect(retrieveGroupCheckoutPage({ ...credentials, site: "other" }, binding)).rejects.toMatchObject({ code: "wrong_site" });
    await expect(retrieveGroupCheckoutPage({ ...credentials, environment: "live" }, binding)).rejects.toMatchObject({ code: "invalid_input" });
    await expect(retrieveGroupCheckoutPage({ ...credentials, apiKey: " " }, binding)).rejects.toMatchObject({ code: "invalid_input" });
    await expect(retrieveGroupInvoice({ ...credentials, site: "Bad_Site" }, invoiceId)).rejects.toMatchObject({ code: "invalid_input" });
    await expect(retrieveGroupSubscription({ ...credentials, apiKey: "" }, subscriptionId)).rejects.toMatchObject({ code: "invalid_input" });
    for (const id of ["", " ", "id\nprivate", "x".repeat(51)]) {
      await expect(retrieveGroupInvoice(credentials, id)).rejects.toMatchObject({ code: "invalid_input" });
      await expect(retrieveGroupSubscription(credentials, id)).rejects.toMatchObject({ code: "invalid_input" });
    }
    expect(seen).toHaveLength(0);
  });

  it("recovers a succeeded one-time page and its invoice facts from provider truth without provider PII", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    const seen = routeProvider({
      [`/hosted_pages/${hostedPageId}`]: () => new Response(JSON.stringify(hostedPage())),
      [`/invoices/${invoiceId}`]: () => new Response(JSON.stringify(invoiceFixture({ subscription_id: "sub_fixture_1" }))),
    });
    const result = await retrieveGroupCheckoutPage(credentials, binding, new Date("2026-11-27T00:00:00.000Z"));
    expect(result).toEqual({
      site: credentials.site, environment: "test", orderId, hostedPageId, checkoutIntentId: order.checkoutIntentId,
      pageType: "checkout_one_time", state: "succeeded", expiresAt: new Date(1_700_010_800_000), checkoutUrl: pageUrl,
      canResume: false, providerCustomerId: "buyer_1",
      invoice: { invoiceId, customerId: "buyer_1", subscriptionId: "sub_fixture_1", status: "paid", currency: "INR",
        total: 900, amountPaid: 900, amountDue: 0, paidAt: new Date(1_700_000_500_000),
        resourceVersion: 1_700_000_500_000, paid: true, lineItemsNextOffset: null,
        lineItems: [{ lineItemId: "li_fixture_1", entityId: "skipwait_extra_referrals_mid-INR", entityType: "charge_item_price",
          quantity: 2, amount: 900, unitAmount: 450, discountAmount: 100, taxAmount: 0, pricingModel: "flat_fee",
          dateFrom: new Date(1_700_000_000_000), dateTo: new Date(1_700_000_000_000), subscriptionId: null }] },
    });
    expect(seen.map(call => [call.method, call.path, call.search, call.signal instanceof AbortSignal, call.body])).toEqual([
      ["GET", `/hosted_pages/${hostedPageId}`, "", true, ""], ["GET", `/invoices/${invoiceId}`, "?line_items_limit=300", true, ""],
    ]);
    expect(timeout).toHaveBeenCalledWith(8_000);
    expect(JSON.stringify(result)).not.toContain("private@example.com");
  });

  it("recovers a succeeded subscription page (checkout_new) and its invoice facts (GROUP-qa gap 2)", async () => {
    const seen = routeProvider({
      [`/hosted_pages/${hostedPageId}`]: () => new Response(JSON.stringify(hostedPage({
        type: "checkout_new",
        content: { customer: { id: "buyer_1" }, invoice: { id: invoiceId }, subscription: { id: "sub_fixture_1" } },
      }))),
      [`/invoices/${invoiceId}`]: () => new Response(JSON.stringify(invoiceFixture({ subscription_id: "sub_fixture_1" }))),
    });
    const result = await retrieveGroupCheckoutPage(credentials, binding, new Date("2026-11-27T00:00:00.000Z"));
    expect(result).toMatchObject({
      pageType: "checkout_new", state: "succeeded", providerCustomerId: "buyer_1",
      invoice: { invoiceId, subscriptionId: "sub_fixture_1" },
    });
    expect(seen.map(call => call.path)).toEqual([`/hosted_pages/${hostedPageId}`, `/invoices/${invoiceId}`]);
  });

  it("reopens an unexpired page, stops offering it on expiry/cancel and does not invent an invoice", async () => {
    let seen = routeProvider({ [`/hosted_pages/${hostedPageId}`]: () => new Response(JSON.stringify(hostedPage({ state: "created", content: {} }))) });
    expect(await retrieveGroupCheckoutPage(credentials, binding, new Date(1_700_010_799 * 1000))).toMatchObject({
      state: "created", checkoutUrl: pageUrl, canResume: true, invoice: null, providerCustomerId: null,
    });
    expect(await retrieveGroupCheckoutPage(credentials, binding, new Date(1_700_010_801 * 1000))).toMatchObject({
      state: "created", canResume: false,
    });
    expect(seen.map(call => call.path)).toEqual([`/hosted_pages/${hostedPageId}`, `/hosted_pages/${hostedPageId}`]);

    seen = routeProvider({ [`/hosted_pages/${hostedPageId}`]: () => new Response(JSON.stringify(hostedPage({ state: "requested", content: undefined }))) });
    expect(await retrieveGroupCheckoutPage(credentials, binding, new Date(1_700_000_000 * 1000))).toMatchObject({
      state: "requested", checkoutUrl: pageUrl, canResume: true, invoice: null,
    });

    seen = routeProvider({ [`/hosted_pages/${hostedPageId}`]: () => new Response(JSON.stringify(hostedPage({ state: "cancelled", content: {} }))) });
    expect(await retrieveGroupCheckoutPage(credentials, binding)).toMatchObject({ state: "cancelled", invoice: null, canResume: false });
    expect(seen.map(call => call.path)).toEqual([`/hosted_pages/${hostedPageId}`]);

    seen = routeProvider({ [`/hosted_pages/${hostedPageId}`]: () => new Response(JSON.stringify(hostedPage({ content: { customer: { id: "buyer_1" } } }))) });
    expect(await retrieveGroupCheckoutPage(credentials, binding)).toMatchObject({
      state: "succeeded", invoice: null, providerCustomerId: "buyer_1", canResume: false,
    });
    expect(seen.map(call => call.path)).toEqual([`/hosted_pages/${hostedPageId}`]);
  });

  it.each([
    { label: "another checkout intent", body: hostedPage({ pass_thru_content: "gp_other" }) },
    { label: "missing checkout intent", body: hostedPage({ pass_thru_content: null }) },
  ])("refuses a page bound to $label without reading an invoice", async ({ body }) => {
    const seen = routeProvider({ [`/hosted_pages/${hostedPageId}`]: () => new Response(JSON.stringify(body)) });
    await expect(retrieveGroupCheckoutPage(credentials, binding)).rejects.toMatchObject({ code: "binding_mismatch" });
    expect(seen.map(call => call.path)).toEqual([`/hosted_pages/${hostedPageId}`]);
  });

  it.each([
    { label: "another page id", body: hostedPage({ id: "hp_other" }) },
    { label: "another hosted page type", body: hostedPage({ type: "checkout_existing" }) },
    { label: "an undocumented page state", body: hostedPage({ state: "paid" }) },
    { label: "a wrong-origin page URL", body: hostedPage({ url: "https://other.chargebee.com/pages/v4/hp_fixture/checkout" }) },
    { label: "an insecure page URL", body: hostedPage({ url: "http://fixture-test.chargebee.com/pages/checkout" }) },
    { label: "a malformed embedded invoice", body: hostedPage({ content: { invoice: { total: 900 } } }) },
    { label: "a negative expiry", body: hostedPage({ expires_at: -1 }) },
    { label: "a missing hosted_page", body: {} },
  ])("refuses malformed provider page data ($label)", async ({ body }) => {
    const seen = routeProvider({ [`/hosted_pages/${hostedPageId}`]: () => new Response(JSON.stringify(body)) });
    await expect(retrieveGroupCheckoutPage(credentials, binding)).rejects.toMatchObject({ code: "invalid_response", status: 502 });
    expect(seen).toHaveLength(1);
  });

  it.each([
    { label: "paid in full", over: {}, paid: true },
    { label: "paid with extra transaction amount", over: { amount_paid: 950 }, paid: true },
    { label: "payment_due", over: { status: "payment_due", amount_paid: 0, amount_due: 900 }, paid: false },
    { label: "posted", over: { status: "posted", amount_paid: 0, amount_due: 900 }, paid: false },
    { label: "not_paid", over: { status: "not_paid", amount_paid: 0, amount_due: 900 }, paid: false },
    { label: "voided", over: { status: "voided", amount_paid: 0, amount_due: 0 }, paid: false },
    { label: "pending", over: { status: "pending", amount_paid: 0, amount_due: 900 }, paid: false },
    { label: "paid status with an amount due", over: { amount_due: 100 }, paid: false },
    { label: "paid status with a short amount", over: { amount_paid: 800 }, paid: false },
    { label: "a zero-total invoice", over: { total: 0, amount_paid: 0 }, paid: false },
  ])("projects invoice payment facts without settling ($label)", async ({ over, paid }) => {
    const body = invoiceFixture(over);
    const row = body.invoice as { status: string; total: number; amount_paid: number; amount_due: number; paid_at: number; subscription_id: string | null };
    const seen = routeProvider({ [`/invoices/${invoiceId}`]: () => new Response(JSON.stringify(body)) });
    const result = await retrieveGroupInvoice(credentials, invoiceId);
    expect(result).toMatchObject({
      invoiceId, customerId: "buyer_1", subscriptionId: row.subscription_id, status: row.status, currency: "INR",
      total: row.total, amountPaid: row.amount_paid, amountDue: row.amount_due, paidAt: new Date(row.paid_at * 1000), paid,
    });
    expect(seen.map(call => [call.method, call.path])).toEqual([["GET", `/invoices/${invoiceId}`]]);
    expect(JSON.stringify(result)).not.toContain("private@example.com");
  });

  it("projects invoice line items with item-price, quantity, amount and pagination facts", async () => {
    const offset = "[\"1700000000000\",\"li_prev\"]";
    const seen = routeProvider({ [`/invoices/${invoiceId}`]: () => new Response(JSON.stringify(invoiceFixture({
      line_items_next_offset: "[\"1700000500000\",\"li_next\"]",
    }))) });
    const result = await retrieveGroupInvoice(credentials, invoiceId, offset);
    expect(result.lineItems).toEqual([{
      lineItemId: "li_fixture_1", entityId: "skipwait_extra_referrals_mid-INR", entityType: "charge_item_price",
      quantity: 2, amount: 900, unitAmount: 450, discountAmount: 100, taxAmount: 0, pricingModel: "flat_fee",
      dateFrom: new Date(1_700_000_000_000), dateTo: new Date(1_700_000_000_000), subscriptionId: null,
    }]);
    expect(result.lineItemsNextOffset).toBe("[\"1700000500000\",\"li_next\"]");
    expect(seen).toHaveLength(1);
    expect(seen[0].path).toBe(`/invoices/${invoiceId}`);
    const query = new URLSearchParams(seen[0].search);
    expect(query.get("line_items_limit")).toBe("300");
    expect(query.get("line_items_offset")).toBe(offset);
    expect(JSON.stringify(result)).not.toContain("private");

    const defaults = routeProvider({ [`/invoices/${invoiceId}`]: () => new Response(JSON.stringify(invoiceFixture())) });
    expect((await retrieveGroupInvoice(credentials, invoiceId)).lineItemsNextOffset).toBeNull();
    expect(defaults[0].search).toBe("?line_items_limit=300");
  });

  it("refuses invalid invoice line-item offsets before HTTP", async () => {
    const seen = routeProvider({});
    for (const offset of ["", " ", "offset\nprivate", "x".repeat(1001)]) {
      await expect(retrieveGroupInvoice(credentials, invoiceId, offset)).rejects.toMatchObject({ code: "invalid_input" });
    }
    expect(seen).toHaveLength(0);
  });

  it.each([
    { label: "a missing invoice", body: {} },
    { label: "another invoice id", body: invoiceFixture({ id: "inv_other" }) },
    { label: "an undocumented status", body: invoiceFixture({ status: "partly_paid" }) },
    { label: "a negative total", body: invoiceFixture({ total: -1 }) },
    { label: "a fractional amount", body: invoiceFixture({ amount_paid: 1.5 }) },
    { label: "an overflowing amount", body: invoiceFixture({ amount_due: Number.MAX_SAFE_INTEGER + 1 }) },
    { label: "a non-plan currency", body: invoiceFixture({ currency_code: "EUR" }) },
    { label: "a missing customer", body: invoiceFixture({ customer_id: "" }) },
    { label: "missing line items", body: invoiceFixture({ line_items: undefined }) },
    { label: "empty line items", body: invoiceFixture({ line_items: [] }) },
    { label: "a line item without an id", body: invoiceFixture({ line_items: [lineItemFixture({ id: "" })] }) },
    { label: "a zero-quantity line item", body: invoiceFixture({ line_items: [lineItemFixture({ quantity: 0 })] }) },
    { label: "a negative line amount", body: invoiceFixture({ line_items: [lineItemFixture({ amount: -1 })] }) },
    { label: "a fractional line amount", body: invoiceFixture({ line_items: [lineItemFixture({ amount: 1.5 })] }) },
    { label: "an unsafe line entity id", body: invoiceFixture({ line_items: [lineItemFixture({ entity_id: "item\nprivate" })] }) },
    { label: "an overflowing line-items offset", body: invoiceFixture({ line_items_next_offset: "x".repeat(1001) }) },
  ])("refuses malformed invoice data ($label)", async ({ body }) => {
    routeProvider({ [`/invoices/${invoiceId}`]: () => new Response(JSON.stringify(body)) });
    await expect(retrieveGroupInvoice(credentials, invoiceId)).rejects.toMatchObject({ code: "invalid_response", status: 502 });
  });

  it("projects subscription status, plan item and current-term facts without unrelated provider data", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    const seen = routeProvider({ [`/subscriptions/${subscriptionId}`]: () => new Response(JSON.stringify(subscriptionFixture())) });
    const result = await retrieveGroupSubscription(credentials, subscriptionId);
    expect(result).toEqual({
      subscriptionId, customerId: "buyer_1", status: "active", currency: "INR",
      currentTermStart: new Date(1_700_000_000_000), currentTermEnd: new Date(1_702_592_000_000),
      nextBillingAt: new Date(1_702_592_000_000), resourceVersion: 1_700_000_000_000,
      items: [{ itemPriceId: "skipwait_mid_to_senior_monthly-INR", itemType: "plan", quantity: 1, amount: 89900,
        currentTermStart: new Date(1_700_000_000_000), currentTermEnd: new Date(1_702_592_000_000) }],
    });
    expect(seen.map(call => [call.method, call.path, call.body])).toEqual([["GET", `/subscriptions/${subscriptionId}`, ""]]);
    expect(timeout).toHaveBeenCalledWith(8_000);
    expect(JSON.stringify(result)).not.toContain("private");
  });

  it("keeps missing subscription term fields explicit instead of inventing a term", async () => {
    routeProvider({ [`/subscriptions/${subscriptionId}`]: () => new Response(JSON.stringify(subscriptionFixture({
      status: "future", current_term_start: null, current_term_end: null, next_billing_at: null,
      subscription_items: [{ item_price_id: "skipwait_mid_to_senior_monthly-INR", item_type: "plan" }],
    }))) });
    const result = await retrieveGroupSubscription(credentials, subscriptionId);
    expect(result).toMatchObject({ status: "future", currentTermStart: null, currentTermEnd: null, nextBillingAt: null });
    expect(result.items).toEqual([{ itemPriceId: "skipwait_mid_to_senior_monthly-INR", itemType: "plan",
      quantity: null, amount: null, currentTermStart: null, currentTermEnd: null }]);
  });

  it.each([
    { label: "a missing subscription", body: {} },
    { label: "another subscription id", body: subscriptionFixture({ id: "sub_other" }) },
    { label: "an undocumented status", body: subscriptionFixture({ status: "paused_forever" }) },
    { label: "a reversed term", body: subscriptionFixture({ current_term_start: 1_702_592_000, current_term_end: 1_700_000_000 }) },
    { label: "no items", body: subscriptionFixture({ subscription_items: [] }) },
    { label: "no plan item", body: subscriptionFixture({ subscription_items: [{ item_price_id: "charge-1", item_type: "charge", quantity: 1 }] }) },
    { label: "two plan items", body: subscriptionFixture({ subscription_items: [
      { item_price_id: "plan-1", item_type: "plan", quantity: 1 },
      { item_price_id: "plan-2", item_type: "plan", quantity: 1 },
    ] }) },
    { label: "a zero item quantity", body: subscriptionFixture({ subscription_items: [{ item_price_id: "plan-1", item_type: "plan", quantity: 0 }] }) },
    { label: "a non-plan currency", body: subscriptionFixture({ currency_code: "INRUPEE" }) },
  ])("refuses malformed subscription data ($label)", async ({ body }) => {
    routeProvider({ [`/subscriptions/${subscriptionId}`]: () => new Response(JSON.stringify(body)) });
    await expect(retrieveGroupSubscription(credentials, subscriptionId)).rejects.toMatchObject({ code: "invalid_response", status: 502 });
  });

  it("sanitizes reader failures, maps a missing resource and never retries", async () => {
    const seen = routeProvider({
      [`/invoices/${invoiceId}`]: () => new Response(JSON.stringify({ api_error_code: order.customer.email, message: JSON.stringify(order) }), { status: 429 }),
    });
    const error = await retrieveGroupInvoice(credentials, invoiceId).catch(error => error);
    expect(error).toMatchObject({ code: "provider_error", status: 429 });
    expect(`${error.message} ${JSON.stringify(error)}`).not.toContain(order.customer.email);
    expect(error.cause).toBeUndefined();
    expect(seen).toHaveLength(1);

    routeProvider({ [`/invoices/${invoiceId}`]: () => new Response("{}", { status: 404 }) });
    await expect(retrieveGroupInvoice(credentials, invoiceId)).rejects.toMatchObject({ code: "not_found", status: 404 });

    const timeoutRoutes = routeProvider({
      [`/subscriptions/${subscriptionId}`]: () => { throw new DOMException("private provider detail", "TimeoutError"); },
    });
    await expect(retrieveGroupSubscription(credentials, subscriptionId)).rejects.toMatchObject({ code: "provider_timeout" });
    expect(timeoutRoutes).toHaveLength(1);

    const unavailableRoutes = routeProvider({
      [`/hosted_pages/${hostedPageId}`]: () => { throw new Error("private network detail"); },
    });
    await expect(retrieveGroupCheckoutPage(credentials, binding)).rejects.toMatchObject({ code: "provider_unavailable" });
    expect(unavailableRoutes).toHaveLength(1);
  });

  it("does not treat a succeeded page whose invoice lookup fails as paid", async () => {
    const seen = routeProvider({
      [`/hosted_pages/${hostedPageId}`]: () => new Response(JSON.stringify(hostedPage())),
      [`/invoices/${invoiceId}`]: () => new Response("{}", { status: 404 }),
    });
    await expect(retrieveGroupCheckoutPage(credentials, binding)).rejects.toMatchObject({ code: "not_found", status: 404 });
    expect(seen.map(call => call.path)).toEqual([`/hosted_pages/${hostedPageId}`, `/invoices/${invoiceId}`]);
  });
});

const creditNoteId = "cn_fixture_1";
const creditNoteFixture = (over: Json = {}): { credit_note: Json } => ({ credit_note: {
  id: creditNoteId, customer_id: "buyer_1", reference_invoice_id: invoiceId,
  type: "refundable", status: "refunded", total: 900, currency_code: "INR", date: 1_700_001_000,
  amount_refunded: 900, amount_allocated: 0, amount_available: 0, refunded_at: 1_700_002_000,
  voided_at: null, resource_version: 1_700_002_000_000,
  customer: { email: "private@example.com" },
  linked_refunds: [{ txn_id: "txn_refund_1", applied_amount: 900, applied_at: 1_700_002_000,
    txn_status: "success", txn_date: 1_700_002_000, txn_amount: 900, refund_reason_code: "requested_by_customer",
    private_note: "private" }],
  ...over,
} });

describe("credit note and refund evidence reader", () => {
  it("validates credentials and credit note ids before HTTP", async () => {
    const seen = routeProvider({});
    await expect(retrieveGroupCreditNote({ ...credentials, site: "Bad_Site" }, creditNoteId)).rejects.toMatchObject({ code: "invalid_input" });
    await expect(retrieveGroupCreditNote({ ...credentials, apiKey: "" }, creditNoteId)).rejects.toMatchObject({ code: "invalid_input" });
    for (const id of ["", " ", "id\nprivate", "x".repeat(51)]) {
      await expect(retrieveGroupCreditNote(credentials, id)).rejects.toMatchObject({ code: "invalid_input" });
    }
    expect(seen).toHaveLength(0);
  });

  it("projects refund facts from provider truth without provider PII or a refund claim", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    const seen = routeProvider({ [`/credit_notes/${creditNoteId}`]: () => new Response(JSON.stringify(creditNoteFixture())) });
    const result = await retrieveGroupCreditNote(credentials, creditNoteId);
    expect(result).toEqual({
      creditNoteId, customerId: "buyer_1", referenceInvoiceId: invoiceId,
      type: "refundable", status: "refunded", currency: "INR", total: 900,
      date: new Date(1_700_001_000_000), amountRefunded: 900, amountAllocated: 0,
      amountAvailable: 0, refundedAt: new Date(1_700_002_000_000), voidedAt: null,
      resourceVersion: 1_700_002_000_000,
      linkedRefunds: [{ txnId: "txn_refund_1", appliedAmount: 900, appliedAt: new Date(1_700_002_000_000),
        txnStatus: "success", txnDate: new Date(1_700_002_000_000), txnAmount: 900,
        refundReasonCode: "requested_by_customer" }],
    });
    expect(seen.map(call => [call.method, call.path, call.search, call.signal instanceof AbortSignal])).toEqual([
      ["GET", `/credit_notes/${creditNoteId}`, "", true],
    ]);
    expect(timeout).toHaveBeenCalledWith(8_000);
    expect(JSON.stringify(result)).not.toContain("private@example.com");
    expect(JSON.stringify(result)).not.toContain("private");
  });

  it("keeps partial and not-yet-refunded notes explicit instead of inventing completion", async () => {
    routeProvider({ [`/credit_notes/${creditNoteId}`]: () => new Response(JSON.stringify(creditNoteFixture({
      status: "refund_due", amount_refunded: 400, amount_available: 500, refunded_at: null,
      linked_refunds: [{ txn_id: "txn_refund_1", applied_amount: 400, applied_at: 1_700_002_000,
        txn_status: "in_progress", txn_amount: 400 }],
    }))) });
    const partial = await retrieveGroupCreditNote(credentials, creditNoteId);
    expect(partial).toMatchObject({ status: "refund_due", amountRefunded: 400, amountAvailable: 500, refundedAt: null });
    expect(partial.linkedRefunds).toEqual([{ txnId: "txn_refund_1", appliedAmount: 400,
      appliedAt: new Date(1_700_002_000_000), txnStatus: "in_progress",
      txnDate: null, txnAmount: 400, refundReasonCode: null }]);

    routeProvider({ [`/credit_notes/${creditNoteId}`]: () => new Response(JSON.stringify(creditNoteFixture({
      status: "adjusted", type: "adjustment", reference_invoice_id: null, amount_refunded: 0,
      refunded_at: null, voided_at: 1_700_003_000, linked_refunds: undefined,
    }))) });
    const adjusted = await retrieveGroupCreditNote(credentials, creditNoteId);
    expect(adjusted).toMatchObject({ type: "adjustment", status: "adjusted", referenceInvoiceId: null,
      amountRefunded: 0, refundedAt: null, voidedAt: new Date(1_700_003_000_000), linkedRefunds: [] });
  });

  it.each([
    { label: "a missing credit note", body: {} },
    { label: "another credit note id", body: creditNoteFixture({ id: "cn_other" }) },
    { label: "an undocumented type", body: creditNoteFixture({ type: "refund" }) },
    { label: "an undocumented status", body: creditNoteFixture({ status: "partly_refunded" }) },
    { label: "a negative total", body: creditNoteFixture({ total: -1 }) },
    { label: "a fractional refunded amount", body: creditNoteFixture({ amount_refunded: 1.5 }) },
    { label: "an overflowing refunded amount", body: creditNoteFixture({ amount_refunded: Number.MAX_SAFE_INTEGER + 1 }) },
    { label: "a negative allocated amount", body: creditNoteFixture({ amount_allocated: -1 }) },
    { label: "a non-plan currency", body: creditNoteFixture({ currency_code: "EUR" }) },
    { label: "a missing customer", body: creditNoteFixture({ customer_id: "" }) },
    { label: "an unsafe reference invoice", body: creditNoteFixture({ reference_invoice_id: "inv\nprivate" }) },
    { label: "a negative date", body: creditNoteFixture({ date: -1 }) },
    { label: "a negative refunded_at", body: creditNoteFixture({ refunded_at: -1 }) },
    { label: "an undocumented linked refund status", body: creditNoteFixture({ linked_refunds: [
      { txn_id: "txn_refund_1", applied_amount: 900, applied_at: 1_700_002_000, txn_status: "completed" },
    ] }) },
    { label: "a linked refund without an id", body: creditNoteFixture({ linked_refunds: [
      { txn_id: "", applied_amount: 900, applied_at: 1_700_002_000 },
    ] }) },
    { label: "a negative linked refund amount", body: creditNoteFixture({ linked_refunds: [
      { txn_id: "txn_refund_1", applied_amount: -1, applied_at: 1_700_002_000 },
    ] }) },
    { label: "an unsafe linked refund id", body: creditNoteFixture({ linked_refunds: [
      { txn_id: "txn\nprivate", applied_amount: 900, applied_at: 1_700_002_000 },
    ] }) },
    { label: "too many linked refunds", body: creditNoteFixture({ linked_refunds: Array.from({ length: 101 }, (_, index) => ({
      txn_id: `txn_refund_${index}`, applied_amount: 1, applied_at: 1_700_002_000,
    })) }) },
  ])("refuses malformed credit note data ($label)", async ({ body }) => {
    routeProvider({ [`/credit_notes/${creditNoteId}`]: () => new Response(JSON.stringify(body)) });
    await expect(retrieveGroupCreditNote(credentials, creditNoteId)).rejects.toMatchObject({ code: "invalid_response", status: 502 });
  });

  it("sanitizes credit note failures, maps a missing note and never retries", async () => {
    const seen = routeProvider({
      [`/credit_notes/${creditNoteId}`]: () => new Response(JSON.stringify({ api_error_code: order.customer.email, message: JSON.stringify(order) }), { status: 429 }),
    });
    const error = await retrieveGroupCreditNote(credentials, creditNoteId).catch(error => error);
    expect(error).toMatchObject({ code: "provider_error", status: 429 });
    expect(`${error.message} ${JSON.stringify(error)}`).not.toContain(order.customer.email);
    expect(error.cause).toBeUndefined();
    expect(seen).toHaveLength(1);

    routeProvider({ [`/credit_notes/${creditNoteId}`]: () => new Response("{}", { status: 404 }) });
    await expect(retrieveGroupCreditNote(credentials, creditNoteId)).rejects.toMatchObject({ code: "not_found", status: 404 });

    const timeoutRoutes = routeProvider({
      [`/credit_notes/${creditNoteId}`]: () => { throw new DOMException("private provider detail", "TimeoutError"); },
    });
    await expect(retrieveGroupCreditNote(credentials, creditNoteId)).rejects.toMatchObject({ code: "provider_timeout" });
    expect(timeoutRoutes).toHaveLength(1);

    const unavailableRoutes = routeProvider({
      [`/credit_notes/${creditNoteId}`]: () => { throw new Error("private network detail"); },
    });
    await expect(retrieveGroupCreditNote(credentials, creditNoteId)).rejects.toMatchObject({ code: "provider_unavailable" });
    expect(unavailableRoutes).toHaveLength(1);
  });
});


const paymentSourceId = "ps_fixture_1";
const paymentSourceFixture = (over: Json = {}): { payment_source: Json } => ({ payment_source: {
  id: paymentSourceId, customer_id: "buyer_1", type: "card", status: "valid",
  gateway: "razorpay", gateway_account_id: "gw_acc_1", reference_id: "ref_private_1",
  created_at: 1_700_000_000, updated_at: 1_700_001_000, resource_version: 1_700_001_000_000,
  deleted: false,
  card: { first_name: "Private", last_name: "Buyer", email: "private@example.com",
    iin: "411111", last4: "4242", brand: "visa", expiry_month: 12, expiry_year: 2030,
    funding_type: "credit", masked_number: "411111XXXXXX4242" },
  mandates: [{ id: "mandate_1", subscription_id: subscriptionId, created_at: 1_700_000_500, private_note: "private" }],
  billing_address: { line1: "private street", email: "private@example.com" },
  ...over,
} });

describe("payment source and recurring mandate evidence reader", () => {
  it("validates credentials and payment source ids before HTTP", async () => {
    const seen = routeProvider({});
    await expect(retrieveGroupPaymentSource({ ...credentials, site: "Bad_Site" }, paymentSourceId)).rejects.toMatchObject({ code: "invalid_input" });
    await expect(retrieveGroupPaymentSource({ ...credentials, apiKey: "" }, paymentSourceId)).rejects.toMatchObject({ code: "invalid_input" });
    for (const id of ["", " ", "id\nprivate", "x".repeat(41)]) {
      await expect(retrieveGroupPaymentSource(credentials, id)).rejects.toMatchObject({ code: "invalid_input" });
    }
    expect(seen).toHaveLength(0);
  });

  it("projects payment source, card summary and recurring mandates from provider truth without PII", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    const seen = routeProvider({ [`/payment_sources/${paymentSourceId}`]: () => new Response(JSON.stringify(paymentSourceFixture())) });
    const result = await retrieveGroupPaymentSource(credentials, paymentSourceId);
    expect(result).toEqual({
      paymentSourceId, customerId: "buyer_1", type: "card", status: "valid", gateway: "razorpay",
      gatewayAccountId: "gw_acc_1", createdAt: new Date(1_700_000_000_000), updatedAt: new Date(1_700_001_000_000),
      resourceVersion: 1_700_001_000_000,
      card: { last4: "4242", brand: "visa", fundingType: "credit", expiryMonth: 12, expiryYear: 2030, iin: "411111" },
      mandates: [{ mandateId: "mandate_1", subscriptionId, createdAt: new Date(1_700_000_500_000) }],
    });
    expect(seen.map(call => [call.method, call.path, call.search, call.signal instanceof AbortSignal])).toEqual([
      ["GET", `/payment_sources/${paymentSourceId}`, "", true],
    ]);
    expect(timeout).toHaveBeenCalledWith(8_000);
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain("private@example.com");
    expect(serialized).not.toContain("private street");
    expect(serialized).not.toContain("ref_private_1");
    expect(serialized).not.toContain("411111XXXXXX4242");
    expect(serialized).not.toContain("Private");
  });

  it("keeps a non-card source and missing mandates explicit instead of inventing them", async () => {
    routeProvider({ [`/payment_sources/${paymentSourceId}`]: () => new Response(JSON.stringify(paymentSourceFixture({
      type: "direct_debit", card: undefined, mandates: undefined, gateway_account_id: null,
      updated_at: null, resource_version: null,
      bank_account: { last4: "1234", name_at_bank: "Private Buyer" },
    }))) });
    const result = await retrieveGroupPaymentSource(credentials, paymentSourceId);
    expect(result).toMatchObject({
      type: "direct_debit", status: "valid", gatewayAccountId: null, updatedAt: null, resourceVersion: null, card: null,
    });
    expect(result.mandates).toEqual([]);

    routeProvider({ [`/payment_sources/${paymentSourceId}`]: () => new Response(JSON.stringify(paymentSourceFixture({
      card: { last4: "9876" }, mandates: [],
    }))) });
    const cardOnly = await retrieveGroupPaymentSource(credentials, paymentSourceId);
    expect(cardOnly.card).toEqual({ last4: "9876", brand: null, fundingType: null, expiryMonth: null, expiryYear: null, iin: null });
    expect(cardOnly.mandates).toEqual([]);
  });

  it("keeps a payment source with several subscription mandates bound to each exact subscription", async () => {
    routeProvider({ [`/payment_sources/${paymentSourceId}`]: () => new Response(JSON.stringify(paymentSourceFixture({
      mandates: [
        { id: "mandate_1", subscription_id: subscriptionId, created_at: 1_700_000_500 },
        { id: "mandate_2", subscription_id: "sub_fixture_2", created_at: 1_700_000_600 },
      ],
    }))) });
    const result = await retrieveGroupPaymentSource(credentials, paymentSourceId);
    expect(result.mandates).toEqual([
      { mandateId: "mandate_1", subscriptionId, createdAt: new Date(1_700_000_500_000) },
      { mandateId: "mandate_2", subscriptionId: "sub_fixture_2", createdAt: new Date(1_700_000_600_000) },
    ]);
  });

  it.each([
    { label: "a missing payment source", body: {} },
    { label: "another payment source id", body: paymentSourceFixture({ id: "ps_other" }) },
    { label: "an undocumented status", body: paymentSourceFixture({ status: "active" }) },
    { label: "an empty type", body: paymentSourceFixture({ type: "" }) },
    { label: "an unsafe type", body: paymentSourceFixture({ type: "card\nprivate" }) },
    { label: "a missing gateway", body: paymentSourceFixture({ gateway: "" }) },
    { label: "a non-boolean deleted flag", body: paymentSourceFixture({ deleted: "false" }) },
    { label: "a missing created time", body: paymentSourceFixture({ created_at: null }) },
    { label: "a negative created time", body: paymentSourceFixture({ created_at: -1 }) },
    { label: "a negative updated time", body: paymentSourceFixture({ updated_at: -1 }) },
    { label: "a negative resource version", body: paymentSourceFixture({ resource_version: -1 }) },
    { label: "an empty customer", body: paymentSourceFixture({ customer_id: "" }) },
    { label: "an unsafe gateway account", body: paymentSourceFixture({ gateway_account_id: "acc\nprivate" }) },
    { label: "too many mandates", body: paymentSourceFixture({ mandates: Array.from({ length: 101 }, (_, index) => ({
      id: `mandate_${index}`, subscription_id: subscriptionId, created_at: 1_700_000_500,
    })) }) },
    { label: "a mandate without an id", body: paymentSourceFixture({ mandates: [{ id: "", subscription_id: subscriptionId, created_at: 1_700_000_500 }] }) },
    { label: "an unsafe mandate id", body: paymentSourceFixture({ mandates: [{ id: "mandate\nprivate", subscription_id: subscriptionId, created_at: 1_700_000_500 }] }) },
    { label: "an overflowing mandate id", body: paymentSourceFixture({ mandates: [{ id: "x".repeat(251), subscription_id: subscriptionId, created_at: 1_700_000_500 }] }) },
    { label: "a mandate without a subscription", body: paymentSourceFixture({ mandates: [{ id: "mandate_1", subscription_id: "", created_at: 1_700_000_500 }] }) },
    { label: "a mandate without a created time", body: paymentSourceFixture({ mandates: [{ id: "mandate_1", subscription_id: subscriptionId }] }) },
    { label: "a negative mandate created time", body: paymentSourceFixture({ mandates: [{ id: "mandate_1", subscription_id: subscriptionId, created_at: -1 }] }) },
    { label: "a card with a short iin", body: paymentSourceFixture({ card: { iin: "41111", last4: "4242" } }) },
    { label: "a card with a non-numeric iin", body: paymentSourceFixture({ card: { iin: "41111X", last4: "4242" } }) },
    { label: "a card with a long last4", body: paymentSourceFixture({ card: { last4: "42421" } }) },
    { label: "a card with a non-numeric last4", body: paymentSourceFixture({ card: { last4: "42a2" } }) },
    { label: "a card with an unsafe brand", body: paymentSourceFixture({ card: { last4: "4242", brand: "visa\nprivate" } }) },
    { label: "a card with month zero", body: paymentSourceFixture({ card: { last4: "4242", expiry_month: 0 } }) },
    { label: "a card with month thirteen", body: paymentSourceFixture({ card: { last4: "4242", expiry_month: 13 } }) },
    { label: "a card with a fractional month", body: paymentSourceFixture({ card: { last4: "4242", expiry_month: 1.5 } }) },
    { label: "a card with a non-positive year", body: paymentSourceFixture({ card: { last4: "4242", expiry_year: 0 } }) },
    { label: "a card with a fractional year", body: paymentSourceFixture({ card: { last4: "4242", expiry_year: 2030.5 } }) },
    { label: "a card with an undocumented funding type", body: paymentSourceFixture({ card: { last4: "4242", funding_type: "deferred_debit" } }) },
  ])("refuses malformed payment source data ($label)", async ({ body }) => {
    routeProvider({ [`/payment_sources/${paymentSourceId}`]: () => new Response(JSON.stringify(body)) });
    await expect(retrieveGroupPaymentSource(credentials, paymentSourceId)).rejects.toMatchObject({ code: "invalid_response", status: 502 });
  });

  it("refuses a deleted payment source as not found and never projects it as usable", async () => {
    routeProvider({ [`/payment_sources/${paymentSourceId}`]: () => new Response(JSON.stringify(paymentSourceFixture({ deleted: true }))) });
    await expect(retrieveGroupPaymentSource(credentials, paymentSourceId)).rejects.toMatchObject({ code: "not_found", status: 404 });
  });

  it("sanitizes payment source read failures, maps a missing source and never retries", async () => {
    const seen = routeProvider({
      [`/payment_sources/${paymentSourceId}`]: () => new Response(JSON.stringify({ api_error_code: order.customer.email, message: JSON.stringify(order) }), { status: 429 }),
    });
    const error = await retrieveGroupPaymentSource(credentials, paymentSourceId).catch(error => error);
    expect(error).toMatchObject({ code: "provider_error", status: 429 });
    expect(`${error.message} ${JSON.stringify(error)}`).not.toContain(order.customer.email);
    expect(error.cause).toBeUndefined();
    expect(seen).toHaveLength(1);

    routeProvider({ [`/payment_sources/${paymentSourceId}`]: () => new Response("{}", { status: 404 }) });
    await expect(retrieveGroupPaymentSource(credentials, paymentSourceId)).rejects.toMatchObject({ code: "not_found", status: 404 });

    const timeoutRoutes = routeProvider({
      [`/payment_sources/${paymentSourceId}`]: () => { throw new DOMException("private provider detail", "TimeoutError"); },
    });
    await expect(retrieveGroupPaymentSource(credentials, paymentSourceId)).rejects.toMatchObject({ code: "provider_timeout" });
    expect(timeoutRoutes).toHaveLength(1);

    const unavailableRoutes = routeProvider({
      [`/payment_sources/${paymentSourceId}`]: () => { throw new Error("private network detail"); },
    });
    await expect(retrieveGroupPaymentSource(credentials, paymentSourceId)).rejects.toMatchObject({ code: "provider_unavailable" });
    expect(unavailableRoutes).toHaveLength(1);
  });
});
