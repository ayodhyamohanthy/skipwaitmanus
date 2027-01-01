import { createHash } from "node:crypto";
import { eq, getTableColumns } from "drizzle-orm";
import type { MySqlTable } from "drizzle-orm/mysql-core";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  canonicalPeople, groupPlanAllocations, groupPlanGroups, groupPlanOrders, groupPlanPaymentComponents, users,
} from "../drizzle/schema";
import {
  GROUP_PLAN_APPROVED_POLICY, GROUP_PLAN_CATALOG_WITNESS, GROUP_PLAN_POLICY_VERSION,
  quoteGroupPlan,
} from "./groupPlanQuote";
import { createInMemoryDrizzle, type Row } from "./inMemoryDrizzle.testkit";
import {
  GROUP_PLAN_CHECKOUT_REPLAY_WINDOW_MS, GROUP_PLAN_CHECKOUT_RESERVATION_TTL_MS,
  createGroupPlanCheckout, createGroupPlanCheckoutProvider, createGroupPlanCheckoutStore,
  type GroupPlanCheckoutCustomer, type GroupPlanCheckoutDeps, type GroupPlanCheckoutPriceVerdict,
  type GroupPlanCheckoutStore, GroupPlanCheckoutStoreError,
} from "./groupPlanCheckout";
import type { GroupPlanFounding } from "./groupPlanFounding";
import {
  GroupProviderRefusal, planGroupCheckout,
  type GroupCheckoutPageProgress, type GroupCheckoutRequest, type GroupHostedPage,
} from "./groupPlanProvider";
import { serializeGroupPlanQuoteFingerprintInput } from "../shared/groupPlanQuote";
import type { GroupPlanAllocation, GroupPlanOrder, GroupPlanQuote } from "../shared/groupPlan";
import type { ProviderComponent } from "../shared/groupPlanPayment";
import type { PlanFamilyId } from "../shared/planFamily";

const SITE = "group-proof";
const ENVIRONMENT = "test" as const;
const BUYER_PERSON = 17;
const BUYER_USER = 3;
const ORDER_ID = "10000000-0000-4000-8000-000000000011";
const GROUP_ID = "10000000-0000-4000-8000-000000000012";
const OTHER_GROUP = "10000000-0000-4000-8000-000000000099";
const QUOTE_ID = "10000000-0000-4000-8000-000000000013";
const ISSUED = "2026-12-16T10:00:00.000Z";
const NOW = new Date("2026-12-16T10:05:00.000Z");
const CHECKOUT_ID = "gp_intent_1";
const SCOPE = { userId: BUYER_USER, site: SITE, environment: ENVIRONMENT } as const;
const CUSTOMER: GroupPlanCheckoutCustomer = {
  id: "buyer_17", email: "buyer@example.com", firstName: "Buyer", lastName: "One",
};
const URLS = {
  redirectUrl: "https://skipwait.me/groups?payment=pending",
  cancelUrl: "https://skipwait.me/groups?payment=cancelled",
} as const;
const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

type Recipient = { readonly email: string; readonly plan: PlanFamilyId; readonly extras: readonly { level: "early" | "mid" | "senior" | "executive"; quantity: number }[] };

function makeQuote(options: {
  recipients?: readonly Recipient[]; currency?: "INR" | "USD"; institutionApproved?: boolean;
} = {}): GroupPlanQuote {
  const recipients = options.recipients ?? [{ email: "a@example.com", plan: "early_to_mid", extras: [] }];
  const currency = options.currency ?? "INR";
  const result = quoteGroupPlan({
    request: {
      kind: "initial", recipientInput: recipients.map(recipient => recipient.email).join("\n"),
      diagnosticsReviewed: false, recipients, currency,
    },
    quoteId: QUOTE_ID, orderId: ORDER_ID, site: SITE, environment: ENVIRONMENT, issuedAt: ISSUED,
    witness: {
      policy: GROUP_PLAN_APPROVED_POLICY, catalog: GROUP_PLAN_CATALOG_WITNESS,
      institutionApproved: options.institutionApproved ?? true, volumeDiscountBasis: "order",
      applicationApprovedEmails: recipients.filter(recipient => recipient.plan === "senior_to_executive").map(recipient => recipient.email),
    },
  });
  if (!result.ok) throw new Error(`fixture quote refused: ${result.code}`);
  return result.quote;
}

const allocationId = (index: number) => `20000000-0000-4000-8000-${String(10 + index).padStart(12, "0")}`;

function makeOrderAndAllocations(quote: GroupPlanQuote, over: Partial<GroupPlanOrder> = {}) {
  const snapshot = quote.fingerprintInput;
  const allocations: GroupPlanAllocation[] = snapshot.recipients.map((recipient, recipientIndex) => {
    const lines = snapshot.lines.filter(line => line.email === recipient.email);
    const amountShare = lines.reduce((sum, line) => ({
      subtotal: sum.subtotal + line.subtotal, discount: sum.discount + line.discount, total: sum.total + line.total,
    }), { subtotal: 0, discount: 0, total: 0 });
    return {
      version: 1, id: allocationId(recipientIndex), groupId: GROUP_ID, orderId: ORDER_ID,
      recipientIndex, normalizedEmail: recipient.email, buyerCanonicalPersonId: BUYER_PERSON,
      candidateId: null, verifiedAliasId: null, plan: recipient.plan, extras: recipient.extras,
      currency: snapshot.currency, amountShare, state: "awaiting_payment", paymentComponentId: null,
      paidAt: null, claimedAt: null, activatedAt: null, refundedAt: null, createdAt: ISSUED, updatedAt: ISSUED,
    };
  });
  const order: GroupPlanOrder = {
    version: 1, id: ORDER_ID, groupId: GROUP_ID, buyerCanonicalPersonId: BUYER_PERSON,
    site: SITE, environment: ENVIRONMENT, kind: { kind: "initial" }, state: "quoted",
    recipients: snapshot.recipients, currency: snapshot.currency, billingRoute: "chargebee_hosted",
    policyVersion: snapshot.policy.policyVersion, catalogVersion: snapshot.catalog.version,
    quoteFingerprint: quote.fingerprint, subtotal: snapshot.subtotal, discount: snapshot.discount,
    total: snapshot.total, idempotencyKey: "a".repeat(64), createdAt: ISSUED, updatedAt: ISSUED,
    ...over,
  };
  return { order, allocations };
}

function makeInput(quote: GroupPlanQuote, over: Record<string, unknown> = {}) {
  return {
    checkoutIntentId: CHECKOUT_ID, quote,
    confirmation: { quoteId: quote.fingerprintInput.quoteId, fingerprint: quote.fingerprint },
    customer: CUSTOMER, redirectUrl: URLS.redirectUrl, cancelUrl: URLS.cancelUrl,
    billingCountry: quote.fingerprintInput.currency === "INR" ? "IN" as const : "INTL" as const,
    ...over,
  };
}

type FakeStoreOptions = {
  allowedUserId?: number; snapshotGroupId?: string; snapshotBuyer?: number;
  failBind?: number; failInsert?: number; events?: string[];
};
function createFakeStore(
  initial: { order: GroupPlanOrder; allocations: readonly GroupPlanAllocation[] },
  options: FakeStoreOptions = {},
) {
  const state = {
    order: initial.order, allocations: [...initial.allocations], components: [] as ProviderComponent[],
  };
  const events = options.events ?? [];
  const calls = { withOrder: 0, insertComponents: 0, setOrderState: 0, bindPages: 0, discardIntent: 0 };
  let bindFailures = options.failBind ?? 0;
  let insertFailures = options.failInsert ?? 0;
  const store: GroupPlanCheckoutStore = {
    async withOrder(scope, orderId, run) {
      calls.withOrder += 1;
      if (options.allowedUserId !== undefined && scope.userId !== options.allowedUserId) throw new GroupPlanCheckoutStoreError("not_found");
      if (orderId !== state.order.id || scope.site !== state.order.site || scope.environment !== state.order.environment) {
        throw new GroupPlanCheckoutStoreError("not_found");
      }
      const snapshot = structuredClone({ order: state.order, allocations: state.allocations, components: state.components });
      try {
        return await run({
          groupId: options.snapshotGroupId ?? state.order.groupId,
          buyerCanonicalPersonId: options.snapshotBuyer ?? state.order.buyerCanonicalPersonId,
          order: snapshot.order, allocations: snapshot.allocations, components: snapshot.components,
          async setOrderState(expected, next, now) {
            calls.setOrderState += 1;
            if (state.order.state !== expected) throw new GroupPlanCheckoutStoreError("conflict");
            state.order = { ...state.order, state: next, updatedAt: now };
            events.push(`order:${expected}->${next}`);
          },
          async insertComponents(components) {
            calls.insertComponents += 1;
            if (state.components.length > 0) throw new GroupPlanCheckoutStoreError("conflict");
            if (insertFailures > 0) { insertFailures -= 1; throw new GroupPlanCheckoutStoreError("conflict"); }
            state.components = components.map(component => ({ ...component }));
            events.push("components:insert");
          },
          async bindPages(pages, now) {
            calls.bindPages += 1;
            if (bindFailures > 0) { bindFailures -= 1; throw new GroupPlanCheckoutStoreError("page_binding_conflict"); }
            for (const page of pages) {
              if (page.componentIds.length !== 1) throw new GroupPlanCheckoutStoreError("conflict");
              const component = state.components.find(candidate => candidate.id === page.componentIds[0]);
              if (!component || component.providerPageId !== null) throw new GroupPlanCheckoutStoreError("conflict");
              state.components = state.components.map(candidate => candidate.id === component.id
                ? { ...candidate, providerPageId: page.hostedPageId, state: "pending_payment", updatedAt: now } : candidate);
            }
            events.push("pages:bind");
          },
          async discardIntent(expectedIds, now) {
            calls.discardIntent += 1;
            if (state.order.state !== "creating_checkout" || state.components.some(component => component.providerPageId !== null)) {
              throw new GroupPlanCheckoutStoreError("conflict");
            }
            if (state.components.length !== expectedIds.length || state.components.some(component => !expectedIds.includes(component.id))) {
              throw new GroupPlanCheckoutStoreError("conflict");
            }
            state.components = [];
            state.order = { ...state.order, state: "quoted", updatedAt: now };
            events.push("intent:discard");
          },
        });
      } catch (error) {
        state.order = snapshot.order; state.allocations = snapshot.allocations; state.components = snapshot.components;
        throw error;
      }
    },
  };
  return { store, state, calls };
}

type FakeProviderOptions = {
  planMode?: "single" | "split" | "real";
  priceVerdict?: GroupPlanCheckoutPriceVerdict | "throw";
  createErrors?: unknown[];
  createPages?: (request: GroupCheckoutRequest) => Promise<GroupHostedPage[]>;
  retrieveProgress?: Partial<GroupCheckoutPageProgress>;
  retrieveError?: unknown;
  events?: string[];
};
function createFakeProvider(options: FakeProviderOptions = {}) {
  const events = options.events ?? [];
  const calls = { plan: 0, verifyPrices: 0, createPages: 0, retrievePage: 0 };
  const createRequests: GroupCheckoutRequest[] = [];
  const createErrors = [...(options.createErrors ?? [])];
  const pageKey = (request: GroupCheckoutRequest, index: number) =>
    `page-${sha256(JSON.stringify({ intent: request.checkoutIntentId, orderId: request.orderId, index, component: request.components[index]?.id ?? "all" })).slice(0, 40)}`;
  const pageKinds = new Map<string, "checkout_one_time" | "checkout_new">();
  const kindOf = (component: ProviderComponent | undefined) => component?.kind === "recurring" ? "subscription" as const : "one_time" as const;
  const pagesFor = (request: GroupCheckoutRequest) => {
    if (options.planMode === "split") {
      return request.components.map((component, index) => ({
        kind: kindOf(component), components: [component], idempotencyKey: pageKey(request, index),
      }));
    }
    return [{
      kind: request.components.length === 1 ? kindOf(request.components[0]) : "one_time" as const, components: request.components,
      idempotencyKey: `page-${sha256(JSON.stringify({ intent: request.checkoutIntentId, orderId: request.orderId, all: request.components.map(component => component.id) })).slice(0, 40)}`,
    }];
  };
  const hostedFor = (request: GroupCheckoutRequest, page: { components: readonly ProviderComponent[]; idempotencyKey: string }) => {
    const hostedPageId = `hp_${sha256(JSON.stringify([page.idempotencyKey, page.components.map(component => component.id)])).slice(0, 20)}`;
    const kind = kindOf(page.components[0]);
    pageKinds.set(hostedPageId, kind === "subscription" ? "checkout_new" : "checkout_one_time");
    return {
      kind, hostedPageId, checkoutUrl: `https://checkout.example.test/pay/${hostedPageId}`,
      site: request.site, environment: request.environment, orderId: request.orderId,
      expectedProviderCustomerId: request.customer.id,
      componentIds: page.components.map(component => component.id), idempotencyKey: page.idempotencyKey,
    };
  };
  const provider = {
    site: SITE, environment: ENVIRONMENT,
    plan(request: GroupCheckoutRequest, configuredSite: string) {
      calls.plan += 1;
      events.push("provider:plan");
      if (options.planMode === "real") return planGroupCheckout(request, configuredSite);
      const pages = pagesFor(request);
      return { pages: pages as never, requiresSeparatePages: pages.length > 1, discountAmount: request.discountAmount };
    },
    async verifyPrices() {
      calls.verifyPrices += 1;
      events.push("provider:verifyPrices");
      if (options.priceVerdict === "throw") throw new Error("provider down");
      return options.priceVerdict ?? "available";
    },
    async createPages(request: GroupCheckoutRequest): Promise<GroupHostedPage[]> {
      calls.createPages += 1;
      events.push("provider:createPages");
      createRequests.push(structuredClone(request));
      const nextError = createErrors.shift();
      if (nextError !== undefined) throw nextError;
      if (options.createPages) return options.createPages(request);
      const pages = options.planMode === "real" ? planGroupCheckout(request, SITE).pages : pagesFor(request);
      return pages.map(page => hostedFor(request, page));
    },
    async retrievePage(binding: { site: string; environment: "test" | "live"; orderId: string; checkoutIntentId: string; hostedPageId: string }, now: Date) {
      calls.retrievePage += 1;
      events.push("provider:retrievePage");
      if (options.retrieveError !== undefined) throw options.retrieveError;
      return {
        site: binding.site, environment: binding.environment, orderId: binding.orderId,
        checkoutIntentId: binding.checkoutIntentId, hostedPageId: binding.hostedPageId,
        pageType: pageKinds.get(binding.hostedPageId) ?? "checkout_one_time" as const, state: "created" as const,
        expiresAt: new Date(now.getTime() + 60_000),
        checkoutUrl: `https://checkout.example.test/pay/${binding.hostedPageId}`,
        canResume: true, providerCustomerId: null, invoice: null,
        ...options.retrieveProgress,
      };
    },
  };
  return { provider, calls, createRequests };
}

type FakeFoundingOptions = { status?: "full" | "key_used"; failReserve?: boolean; events?: string[] };
function createFakeFounding(options: FakeFoundingOptions = {}) {
  const events = options.events ?? [];
  const calls = { reserve: 0, release: 0 };
  const reserved = new Set<string>();
  const reserveInputs: Parameters<GroupPlanFounding["reserve"]>[0][] = [];
  const keyOf = (input: { environment: "test" | "live"; orderId: string; checkoutIntentId: string }) =>
    `${input.environment}|${input.orderId}|${input.checkoutIntentId}`;
  const founding: GroupPlanFounding = {
    async reserve(input) {
      calls.reserve += 1; events.push("founding:reserve");
      reserveInputs.push(structuredClone(input));
      if (options.failReserve) throw new Error("founding store down");
      const key = keyOf(input);
      if (reserved.has(key)) return { status: "existing" };
      if (options.status === "key_used") return { status: "key_used" };
      if (options.status === "full") return { status: "full", planId: "early_to_mid" };
      reserved.add(key);
      events.push("founding:reserved");
      return { status: "reserved" };
    },
    async release(input) {
      calls.release += 1; events.push("founding:release");
      reserved.delete(keyOf(input));
      return { released: 1 };
    },
  };
  return { founding, calls, reserved, reserveInputs };
}

function setup(options: {
  quote?: GroupPlanQuote; orderOver?: Partial<GroupPlanOrder>; allocationsOver?: (allocations: GroupPlanAllocation[]) => GroupPlanAllocation[];
  provider?: FakeProviderOptions; store?: FakeStoreOptions; founding?: FakeFoundingOptions;
  enabled?: boolean; now?: Date; applicationApproved?: (input: { email: string; plan: PlanFamilyId; groupId: string; orderId: string }) => Promise<boolean>;
  omitApplicationGate?: boolean;
} = {}) {
  const quote = options.quote ?? makeQuote();
  const built = makeOrderAndAllocations(quote, options.orderOver);
  const allocations = options.allocationsOver ? options.allocationsOver([...built.allocations]) : built.allocations;
  const events: string[] = [];
  const fakeStore = createFakeStore({ order: built.order, allocations }, { allowedUserId: BUYER_USER, ...options.store, events });
  const fakeProvider = createFakeProvider({ ...options.provider, events });
  const fakeFounding = createFakeFounding({ ...options.founding, events });
  const gateCalls: { email: string; plan: PlanFamilyId }[] = [];
  let clock = options.now ?? NOW;
  const deps: GroupPlanCheckoutDeps = {
    store: fakeStore.store, provider: fakeProvider.provider, founding: fakeFounding.founding,
    enabled: () => options.enabled ?? true,
    now: () => clock,
    ...(options.omitApplicationGate ? {} : {
      applicationApproved: options.applicationApproved ?? (async input => {
        gateCalls.push({ email: input.email, plan: input.plan }); return true;
      }),
    }),
  };
  const service = createGroupPlanCheckout(deps);
  return {
    quote, order: built.order, allocations, input: makeInput(quote), service, deps,
    store: fakeStore.state, storeCalls: fakeStore.calls, storeEvents: fakeStore,
    providerCalls: fakeProvider.calls, providerRequests: fakeProvider.createRequests,
    foundingCalls: fakeFounding.calls, foundingReserved: fakeFounding.reserved, foundingInputs: fakeFounding.reserveInputs,
    gateCalls, events, setNow: (date: Date) => { clock = date; },
  };
}

const providerCallsTotal = (calls: { plan: number; verifyPrices: number; createPages: number; retrievePage: number }) =>
  calls.plan + calls.verifyPrices + calls.createPages + calls.retrievePage;

describe("GROUP-checkout local refusals before any provider action", () => {
  it("answers not_available before any store or provider read while GROUP_PLAN_ENABLED is off", async () => {
    const world = setup({ enabled: false });
    const result = await world.service.start({ scope: SCOPE, orderId: ORDER_ID, input: world.input });
    expect(result).toMatchObject({ ok: false, code: "not_available", status: 404 });
    expect(world.storeCalls.withOrder).toBe(0);
    expect(providerCallsTotal(world.providerCalls)).toBe(0);
    expect(world.foundingCalls.reserve).toBe(0);
  });

  it("refuses invalid input before reading the order or calling the provider", async () => {
    for (const bad of [
      { ...setup().input, redirectUrl: "http://skipwait.me/groups" },
      { ...setup().input, checkoutIntentId: "bad intent" },
      { ...setup().input, unexpected: true },
      { ...setup().input, customer: { ...CUSTOMER, id: "bad buyer id" } },
    ]) {
      const world = setup();
      const result = await world.service.start({ scope: SCOPE, orderId: ORDER_ID, input: bad });
      expect(result).toMatchObject({ ok: false, code: "invalid_input", status: 400 });
      expect(world.storeCalls.withOrder).toBe(0);
      expect(providerCallsTotal(world.providerCalls)).toBe(0);
    }
  });

  it("refuses another buyer and an unauthorized group as not_found before any provider lookup", async () => {
    const crossBuyer = setup({ store: { allowedUserId: 99 } });
    const start = await crossBuyer.service.start({ scope: SCOPE, orderId: ORDER_ID, input: crossBuyer.input });
    expect(start).toMatchObject({ ok: false, code: "not_found", status: 404 });
    expect(crossBuyer.storeCalls.withOrder).toBe(1);
    expect(providerCallsTotal(crossBuyer.providerCalls)).toBe(0);
    const recover = await crossBuyer.service.recover({ scope: SCOPE, orderId: ORDER_ID, input: crossBuyer.input });
    expect(recover).toMatchObject({ ok: false, code: "not_found", status: 404 });
    expect(providerCallsTotal(crossBuyer.providerCalls)).toBe(0);

    const wrongGroup = setup({ store: { snapshotGroupId: OTHER_GROUP } });
    const groupResult = await wrongGroup.service.start({ scope: SCOPE, orderId: ORDER_ID, input: wrongGroup.input });
    expect(groupResult).toMatchObject({ ok: false, code: "not_found", status: 404 });
    expect(providerCallsTotal(wrongGroup.providerCalls)).toBe(0);
    expect(wrongGroup.storeCalls.insertComponents).toBe(0);
  });

  it("requires the exact confirmed quote and an unexpired fresh quote", async () => {
    const mismatch = setup();
    const wrong = await mismatch.service.start({
      scope: SCOPE, orderId: ORDER_ID,
      input: makeInput(mismatch.quote, { confirmation: { quoteId: QUOTE_ID, fingerprint: "f".repeat(64) } }),
    });
    expect(wrong).toMatchObject({ ok: false, code: "quote_changed", status: 409 });
    expect(providerCallsTotal(mismatch.providerCalls)).toBe(0);

    const expired = setup({ now: new Date(Date.parse(ISSUED) + 10 * 60_000) });
    const late = await expired.service.start({ scope: SCOPE, orderId: ORDER_ID, input: expired.input });
    expect(late).toMatchObject({ ok: false, code: "quote_changed", status: 409 });
    expect(providerCallsTotal(expired.providerCalls)).toBe(0);
    expect(expired.foundingCalls.reserve).toBe(0);

    const allocations = setup({ allocationsOver: rows => {
      const first = rows[0]!;
      return [{ ...first, amountShare: { ...first.amountShare, subtotal: first.amountShare.subtotal + 1, total: first.amountShare.total + 1 } }];
    } });
    const badAllocations = await allocations.service.start({ scope: SCOPE, orderId: ORDER_ID, input: allocations.input });
    expect(badAllocations).toMatchObject({ ok: false, code: "quote_changed", status: 409 });
    expect(providerCallsTotal(allocations.providerCalls)).toBe(0);
  });

  it("refuses unconfirmed policy, catalog and missing/denied application approval before provider calls", async () => {
    for (const orderOver of [{ policyVersion: "group-old" }, { catalogVersion: "old-catalog" }]) {
      const world = setup({ orderOver });
      const result = await world.service.start({ scope: SCOPE, orderId: ORDER_ID, input: world.input });
      expect(result).toMatchObject({ ok: false, code: "group_terms_unconfirmed", status: 409 });
      expect(providerCallsTotal(world.providerCalls)).toBe(0);
      expect(world.foundingCalls.reserve).toBe(0);
    }

    const quote = makeQuote({ recipients: [{ email: "exec@example.com", plan: "senior_to_executive", extras: [] }] });
    const deniedGateCalls: string[] = [];
    const denied = setup({
      quote, applicationApproved: async input => { deniedGateCalls.push(input.email); return false; },
    });
    const deniedResult = await denied.service.start({ scope: SCOPE, orderId: ORDER_ID, input: denied.input });
    expect(deniedResult).toMatchObject({ ok: false, code: "group_terms_unconfirmed", status: 409 });
    expect(deniedGateCalls).toEqual(["exec@example.com"]);
    expect(providerCallsTotal(denied.providerCalls)).toBe(0);

    const missingGate = setup({ quote, omitApplicationGate: true });
    const missingResult = await missingGate.service.start({ scope: SCOPE, orderId: ORDER_ID, input: missingGate.input });
    expect(missingResult).toMatchObject({ ok: false, code: "group_terms_unconfirmed", status: 409 });
    expect(providerCallsTotal(missingGate.providerCalls)).toBe(0);
  });

  it("re-checks the current catalog witness and refuses a stale quote before provider calls", async () => {
    const quote = makeQuote();
    const snapshot = { ...quote.fingerprintInput, catalog: { ...quote.fingerprintInput.catalog, fingerprint: "b".repeat(64) } };
    const stale: GroupPlanQuote = {
      version: 1, fingerprintInput: snapshot,
      fingerprint: sha256(serializeGroupPlanQuoteFingerprintInput(snapshot)),
    };
    const world = setup({ quote: stale });
    const result = await world.service.start({ scope: SCOPE, orderId: ORDER_ID, input: world.input });
    expect(result).toMatchObject({ ok: false, code: "group_terms_unconfirmed", status: 409 });
    expect(providerCallsTotal(world.providerCalls)).toBe(0);
    expect(world.foundingCalls.reserve).toBe(0);
  });

  it("refuses out-of-band extras as invalid input before reads", async () => {
    const quote = makeQuote();
    const input = makeInput(quote);
    const bad = { ...input, quote: { ...quote, fingerprintInput: { ...quote.fingerprintInput,
      recipients: [{ email: "a@example.com", plan: "early_to_mid", extras: [{ level: "executive", quantity: 1 }] }],
    } } };
    const world = setup();
    const result = await world.service.start({ scope: SCOPE, orderId: ORDER_ID, input: bad });
    expect(result).toMatchObject({ ok: false, code: "invalid_input", status: 400 });
    expect(world.storeCalls.withOrder).toBe(0);
    expect(providerCallsTotal(world.providerCalls)).toBe(0);
  });
});

describe("configured Group checkout provider", () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  function configuredProvider() {
    const lookupItemPrice = vi.fn(async () => ({
      id: "skipwait_early_to_mid_monthly-INR", status: "active", item_type: "plan", currency_code: "INR",
      price: 22_900, period_unit: "month", period: 1,
    }));
    const http = vi.fn(async () => Response.json({ hosted_page: {
      id: "hp_fixture", url: `https://${SITE}.chargebee.com/pages/v4/hp_fixture/checkout`,
    } }));
    vi.stubGlobal("fetch", http);
    const provider = createGroupPlanCheckoutProvider({ site: SITE, environment: ENVIRONMENT, apiKey: "fixture-key" }, { lookupItemPrice });
    return { provider, lookupItemPrice, http };
  }

  it("refuses a plan even on TEST before reservation, intent writes or provider calls", async () => {
    const world = setup({ enabled: true });
    const { provider, lookupItemPrice, http } = configuredProvider();
    const service = createGroupPlanCheckout({ ...world.deps, provider });
    const result = await service.start({ scope: SCOPE, orderId: ORDER_ID, input: world.input });
    expect.soft(result).toMatchObject({ ok: false, code: "unsupported_composition", status: 409 });
    expect.soft(lookupItemPrice).not.toHaveBeenCalled();
    expect.soft(http).not.toHaveBeenCalled();
    expect.soft(world.foundingCalls).toEqual({ reserve: 0, release: 0 });
    expect.soft(world.storeCalls).toEqual({ withOrder: 1, insertComponents: 0, setOrderState: 0, bindPages: 0, discardIntent: 0 });
    expect(world.store).toEqual({ order: world.order, allocations: world.allocations, components: [] });
  });

  it("rejects direct requests with a plan after extras but accepts one-time referrals alone", async () => {
    const quote = makeQuote({ institutionApproved: false, recipients: [
      { email: "a@example.com", plan: "early_to_mid", extras: [{ level: "mid", quantity: 1 }] },
    ] });
    const world = setup({ quote, provider: { planMode: "real" } });
    const { provider, lookupItemPrice, http } = configuredProvider();
    expect((await world.service.start({ scope: SCOPE, orderId: ORDER_ID, input: world.input })).ok).toBe(true);
    const [request] = world.providerRequests;
    const extras = request.components.filter(component => component.purpose === "referrals");
    const mixed = { ...request, components: [...extras, ...request.components.filter(component => component.purpose === "plan")] };
    const refusal = { code: "unsupported_composition" };
    expect.soft(() => provider.plan(mixed, SITE)).toThrowError(expect.objectContaining(refusal));
    await expect.soft(provider.verifyPrices(mixed)).rejects.toMatchObject(refusal);
    await expect.soft(provider.createPages(mixed)).rejects.toMatchObject(refusal);
    expect.soft(lookupItemPrice).not.toHaveBeenCalled();
    expect(http).not.toHaveBeenCalled();

    const oneTime = { ...request, components: extras, componentDiscounts: undefined };
    expect(provider.plan(oneTime, SITE).pages).toMatchObject([{ kind: "one_time" }]);
    await expect(provider.createPages(oneTime)).resolves.toMatchObject([{ kind: "one_time", hostedPageId: "hp_fixture" }]);
    expect(http).toHaveBeenCalledTimes(1);
    expect(http).toHaveBeenCalledWith(`https://${SITE}.chargebee.com/api/v2/hosted_pages/checkout_one_time_for_items`, expect.objectContaining({ method: "POST" }));
  });

  it("recovers an already-bound subscription page without initiating checkout", async () => {
    const world = setup();
    const { provider, lookupItemPrice, http } = configuredProvider();
    const args = { scope: SCOPE, orderId: ORDER_ID, input: world.input };
    const bound = await world.service.start(args);
    if (!bound.ok || !bound.hostedPageId) throw new Error("Expected a bound fixture page");
    http.mockImplementationOnce(async () => Response.json({ hosted_page: {
      id: bound.hostedPageId, type: "checkout_new", state: "acknowledged", pass_thru_content: CHECKOUT_ID,
    } }));
    const service = createGroupPlanCheckout({ ...world.deps, provider });
    await expect(service.recover(args)).resolves.toMatchObject({ ok: true, replayed: true, hostedPageId: bound.hostedPageId });
    expect(lookupItemPrice).not.toHaveBeenCalled();
    expect(http).toHaveBeenCalledTimes(1);
    expect(http).toHaveBeenCalledWith(`https://${SITE}.chargebee.com/api/v2/hosted_pages/${bound.hostedPageId}`, expect.objectContaining({ method: "GET" }));
  });
});

describe("composition, reservation and provider price boundaries", () => {
  it("plans the real plan/recurring composition as a subscription page per plan component (GROUP-qa gap 2)", async () => {
    const world = setup({ provider: { planMode: "real" } });
    const result = await world.service.start({ scope: SCOPE, orderId: ORDER_ID, input: world.input });
    expect(result.ok, JSON.stringify(result)).toBe(true);
    if (!result.ok) return;
    expect(result.pages).toHaveLength(1);
    expect(world.providerCalls).toEqual({ plan: 1, verifyPrices: 1, createPages: 1, retrievePage: 0 });
    expect(world.store.components).toHaveLength(1);
    expect(world.store.components[0]).toMatchObject({ purpose: "plan", kind: "recurring" });
  });

  it("plans a plan plus referrals order as one subscription page and one one-time page (GROUP-qa gap 2)", async () => {
    const quote = makeQuote({ recipients: [{ email: "a@example.com", plan: "early_to_mid", extras: [{ level: "mid", quantity: 2 }] }] });
    const world = setup({ quote, provider: { planMode: "real" } });
    const result = await world.service.start({ scope: SCOPE, orderId: ORDER_ID, input: world.input });
    expect(result.ok, JSON.stringify(result)).toBe(true);
    if (!result.ok) return;
    expect(result.pages).toHaveLength(2);
    expect(world.store.components.map(component => `${component.purpose}:${component.kind}`).sort())
      .toEqual(["plan:recurring", "referrals:one_time"]);
  });

  it("refuses a multi-component page before any provider action or reservation", async () => {
    const quote = makeQuote({ recipients: [{ email: "a@example.com", plan: "early_to_mid", extras: [{ level: "mid", quantity: 2 }] }] });
    const world = setup({ quote, provider: { planMode: "single" } });
    const result = await world.service.start({ scope: SCOPE, orderId: ORDER_ID, input: world.input });
    expect(result).toMatchObject({ ok: false, code: "unsupported_composition", status: 409 });
    expect(world.providerCalls).toEqual({ plan: 1, verifyPrices: 0, createPages: 0, retrievePage: 0 });
    expect(world.foundingCalls.reserve).toBe(0);
    expect(world.storeCalls.insertComponents).toBe(0);
    expect(world.store.order.state).toBe("quoted");
  });

  it("refuses founding full and a reused key before provider price or page calls", async () => {
    for (const [founding, code] of [
      [{ status: "full" as const }, "founding_full"],
      [{ status: "key_used" as const }, "checkout_key_used"],
    ] as const) {
      const world = setup({ founding });
      const result = await world.service.start({ scope: SCOPE, orderId: ORDER_ID, input: world.input });
      expect(result).toMatchObject({ ok: false, code, status: 409 });
      expect(world.providerCalls).toEqual({ plan: 1, verifyPrices: 0, createPages: 0, retrievePage: 0 });
      expect(world.storeCalls.insertComponents).toBe(0);
      expect(world.store.order.state).toBe("quoted");
    }
  });

  it("refuses provider price missing or unknown, discards the intent and releases the reservation", async () => {
    for (const [verdict, expected] of [
      ["missing" as const, { code: "quote_changed", status: 409 }],
      ["unknown" as const, { code: "provider_unavailable", status: 503 }],
      ["throw" as const, { code: "provider_unavailable", status: 503 }],
    ] as const) {
      const world = setup({ provider: { priceVerdict: verdict } });
      const result = await world.service.start({ scope: SCOPE, orderId: ORDER_ID, input: world.input });
      expect(result).toMatchObject({ ok: false, ...expected });
      expect(world.providerCalls).toEqual({ plan: 1, verifyPrices: 1, createPages: 0, retrievePage: 0 });
      expect(world.storeCalls.insertComponents).toBe(1);
      expect(world.storeCalls.discardIntent).toBe(1);
      expect(world.store.order.state).toBe("quoted");
      expect(world.store.components).toHaveLength(0);
      expect(world.foundingCalls.release).toBe(1);
      expect(world.foundingReserved.size).toBe(0);
      expect(world.events.indexOf("components:insert")).toBeLessThan(world.events.indexOf("provider:verifyPrices"));
    }
  });
});

describe("durable immutable intent and recoverable page binding", () => {
  it("persists the exact order and components before provider price/page calls, binds before returning and records a single page", async () => {
    const world = setup();
    const result = await world.service.start({ scope: SCOPE, orderId: ORDER_ID, input: world.input });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.replayed).toBe(false);
    expect(result.orderId).toBe(ORDER_ID);
    expect(result.checkoutIntentId).toBe(CHECKOUT_ID);
    expect(result.checkoutUrl).toMatch(/^https:\/\/checkout\.example\.test\/pay\/hp_/);
    expect(result.hostedPageId).toMatch(/^hp_/);
    expect(result.pages).toHaveLength(1);
    expect(result.pages[0]).toMatchObject({ componentId: expect.any(String), state: "pending_payment", checkoutUrl: result.checkoutUrl });

    expect(world.providerCalls).toEqual({ plan: 1, verifyPrices: 1, createPages: 1, retrievePage: 0 });
    expect(world.foundingCalls).toEqual({ reserve: 1, release: 0 });
    expect(world.foundingReserved.size).toBe(1);
    expect(world.foundingInputs).toHaveLength(1);
    expect(world.foundingInputs[0]).toMatchObject({
      environment: ENVIRONMENT, orderId: ORDER_ID, checkoutIntentId: CHECKOUT_ID,
      buyerCanonicalPersonId: BUYER_PERSON, seats: [{ recipientIndex: 0, plan: "early_to_mid" }], now: NOW,
    });
    expect(world.foundingInputs[0]!.expiresAt.getTime()).toBe(NOW.getTime() + GROUP_PLAN_CHECKOUT_RESERVATION_TTL_MS);
    expect(world.storeCalls).toMatchObject({ insertComponents: 1, bindPages: 1, discardIntent: 0 });
    expect(world.store.order.state).toBe("pending_payment");
    expect(world.store.allocations.every(allocation => allocation.state === "awaiting_payment")).toBe(true);
    expect(world.store.components).toHaveLength(1);
    const component = world.store.components[0]!;
    expect(component).toMatchObject({
      orderId: ORDER_ID, site: SITE, environment: ENVIRONMENT, purpose: "plan", kind: "recurring",
      itemPriceId: "skipwait_early_to_mid_monthly-INR", quantity: 1, amount: 20610, currency: "INR",
      state: "pending_payment", providerCustomerId: CUSTOMER.id, providerPageId: result.hostedPageId,
    });
    expect(component.idempotencyKey).toMatch(/^[a-f0-9]{64}$/);
    expect(component.providerInvoiceId).toBeNull();
    expect(component.providerSubscriptionId).toBeNull();
    expect(world.providerRequests).toHaveLength(1);
    expect(world.providerRequests[0]).toMatchObject({
      orderId: ORDER_ID, checkoutIntentId: CHECKOUT_ID, discountAmount: 2290, currency: "INR",
      policyVersion: GROUP_PLAN_POLICY_VERSION,
      customer: { id: CUSTOMER.id, email: CUSTOMER.email },
    });

    const insertIndex = world.events.indexOf("components:insert");
    const verifyIndex = world.events.indexOf("provider:verifyPrices");
    const createIndex = world.events.indexOf("provider:createPages");
    const bindIndex = world.events.indexOf("pages:bind");
    expect(insertIndex).toBeGreaterThanOrEqual(0);
    expect(insertIndex).toBeLessThan(verifyIndex);
    expect(verifyIndex).toBeLessThan(createIndex);
    expect(createIndex).toBeLessThan(bindIndex);
    expect(world.events).toContain("order:creating_checkout->pending_payment");
    expect(world.events.indexOf("order:quoted->creating_checkout")).toBeLessThan(verifyIndex);
    const reservation = world.events.indexOf("founding:reserved");
    expect(reservation).toBeGreaterThan(world.events.indexOf("provider:plan"));
    expect(reservation).toBeLessThan(insertIndex);
  });

  it("supports separate single-component pages and binds every component to its own page", async () => {
    const quote = makeQuote({ recipients: [{ email: "a@example.com", plan: "early_to_mid", extras: [{ level: "mid", quantity: 2 }] }] });
    const world = setup({ quote, provider: { planMode: "split" } });
    const result = await world.service.start({ scope: SCOPE, orderId: ORDER_ID, input: world.input });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.pages).toHaveLength(2);
    expect(new Set(result.pages.map(page => page.hostedPageId)).size).toBe(2);
    expect(world.store.components).toHaveLength(2);
    expect(world.store.components.every(component => component.providerPageId !== null && component.state === "pending_payment")).toBe(true);
    expect(new Set(world.store.components.map(component => component.providerPageId)).size).toBe(2);
    expect(world.store.components.map(component => [component.purpose, component.kind, component.quantity, component.amount]).sort()).toEqual([
      ["plan", "recurring", 1, 20610], ["referrals", "one_time", 2, 35820],
    ]);
  });

  it("replays the same bound checkout key without opening another page and conflicts on a changed body", async () => {
    const world = setup();
    const first = await world.service.start({ scope: SCOPE, orderId: ORDER_ID, input: world.input });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const again = await world.service.start({ scope: SCOPE, orderId: ORDER_ID, input: world.input });
    expect(again.ok).toBe(true);
    if (!again.ok) return;
    expect(again.replayed).toBe(true);
    expect(again.checkoutUrl).toBe(first.checkoutUrl);
    expect(again.hostedPageId).toBe(first.hostedPageId);
    expect(world.providerCalls).toEqual({ plan: 1, verifyPrices: 1, createPages: 1, retrievePage: 1 });
    expect(world.store.components).toHaveLength(1);

    const changed = await world.service.start({
      scope: SCOPE, orderId: ORDER_ID,
      input: { ...world.input, customer: { ...CUSTOMER, firstName: "Changed" } },
    });
    expect(changed).toMatchObject({ ok: false, code: "idempotency_conflict", status: 409 });
    expect(world.providerCalls).toEqual({ plan: 1, verifyPrices: 1, createPages: 1, retrievePage: 1 });
    expect(world.storeCalls.discardIntent).toBe(0);
  });

  it("recovers a timed-out create with the same key inside the replay window and never re-reserves", async () => {
    const world = setup({ provider: { createErrors: [new GroupProviderRefusal("provider_timeout", "timed out")] } });
    const timedOut = await world.service.start({ scope: SCOPE, orderId: ORDER_ID, input: world.input });
    expect(timedOut).toMatchObject({ ok: false, code: "provider_timeout", status: 503 });
    expect(world.store.order.state).toBe("creating_checkout");
    expect(world.store.components[0]).toMatchObject({ state: "creating_checkout", providerPageId: null });
    expect(world.foundingCalls).toEqual({ reserve: 1, release: 0 });
    expect(world.providerCalls).toEqual({ plan: 1, verifyPrices: 1, createPages: 1, retrievePage: 0 });

    const recovered = await world.service.start({ scope: SCOPE, orderId: ORDER_ID, input: world.input });
    expect(recovered.ok).toBe(true);
    if (!recovered.ok) return;
    expect(recovered.replayed).toBe(true);
    expect(recovered.checkoutUrl).toMatch(/^https:\/\/checkout\.example\.test\/pay\/hp_/);
    expect(world.foundingCalls).toEqual({ reserve: 2, release: 0 });
    expect(world.foundingReserved.size).toBe(1);
    expect(world.providerCalls).toEqual({ plan: 2, verifyPrices: 1, createPages: 2, retrievePage: 0 });
    expect(world.providerRequests).toHaveLength(2);
    expect(world.providerRequests[1]).toEqual(world.providerRequests[0]);
    expect(world.store.order.state).toBe("pending_payment");
    expect(world.store.components[0]?.providerPageId).toBe(recovered.hostedPageId);

    const secondRecover = await world.service.recover({ scope: SCOPE, orderId: ORDER_ID, input: world.input });
    expect(secondRecover.ok).toBe(true);
    if (!secondRecover.ok) return;
    expect(secondRecover.replayed).toBe(true);
    expect(secondRecover.checkoutUrl).toBe(recovered.checkoutUrl);
    expect(world.providerCalls.retrievePage).toBe(1);
  });

  it("refuses an unbound old key after the provider replay window without calling the provider", async () => {
    const world = setup({ provider: { createErrors: [new GroupProviderRefusal("provider_timeout", "timed out")] } });
    await world.service.start({ scope: SCOPE, orderId: ORDER_ID, input: world.input });
    world.setNow(new Date(NOW.getTime() + GROUP_PLAN_CHECKOUT_REPLAY_WINDOW_MS + 1));
    const late = await world.service.start({ scope: SCOPE, orderId: ORDER_ID, input: world.input });
    expect(late).toMatchObject({ ok: false, code: "checkout_key_used", status: 409 });
    expect(world.providerCalls).toEqual({ plan: 1, verifyPrices: 1, createPages: 1, retrievePage: 0 });
    expect(world.store.order.state).toBe("creating_checkout");
    expect(world.foundingCalls.release).toBe(0);
  });

  it("recovers an uncertain page bind on retry without returning the URL until it is persisted", async () => {
    const world = setup({ store: { failBind: 1 } });
    const uncertain = await world.service.start({ scope: SCOPE, orderId: ORDER_ID, input: world.input });
    expect(uncertain).toMatchObject({ ok: false, code: "requires_review", status: 409 });
    expect(world.store.order.state).toBe("creating_checkout");
    expect(world.store.components[0]).toMatchObject({ state: "creating_checkout", providerPageId: null });
    expect(world.foundingReserved.size).toBe(1);
    expect(world.foundingCalls.release).toBe(0);
    expect(world.providerCalls).toEqual({ plan: 1, verifyPrices: 1, createPages: 1, retrievePage: 0 });

    const recovered = await world.service.recover({ scope: SCOPE, orderId: ORDER_ID, input: world.input });
    expect(recovered.ok).toBe(true);
    if (!recovered.ok) return;
    expect(recovered.checkoutUrl).toMatch(/^https:\/\/checkout\.example\.test\/pay\/hp_/);
    expect(world.providerCalls).toEqual({ plan: 2, verifyPrices: 1, createPages: 2, retrievePage: 0 });
    expect(world.providerRequests[1]).toEqual(world.providerRequests[0]);
    expect(world.store.order.state).toBe("pending_payment");
    expect(world.store.components[0]?.providerPageId).toBe(recovered.hostedPageId);
  });

  it("restores the quoted order and releases the reservation after a definite pre-HTTP create refusal", async () => {
    const world = setup({ provider: { createErrors: [new GroupProviderRefusal("invalid_input", "bad request")] } });
    const result = await world.service.start({ scope: SCOPE, orderId: ORDER_ID, input: world.input });
    expect(result).toMatchObject({ ok: false, code: "invalid_input", status: 400 });
    expect(world.store.order.state).toBe("quoted");
    expect(world.store.components).toHaveLength(0);
    expect(world.storeCalls.discardIntent).toBe(1);
    expect(world.foundingCalls.release).toBe(1);
    expect(world.foundingReserved.size).toBe(0);
    expect(world.providerCalls).toEqual({ plan: 1, verifyPrices: 1, createPages: 1, retrievePage: 0 });
  });

  it("keeps the intent for review on a mismatched provider page or invalid provider response", async () => {
    const mismatch = setup({
      provider: {
        createPages: async request => [{
          kind: "one_time", hostedPageId: "hp_mismatch", checkoutUrl: "https://checkout.example.test/pay/hp_mismatch",
          site: request.site, environment: request.environment, orderId: request.orderId,
          expectedProviderCustomerId: request.customer.id,
          componentIds: ["99999999-9999-4999-8999-999999999999"],
          idempotencyKey: "page-wrong",
        }],
      },
    });
    const mismatchResult = await mismatch.service.start({ scope: SCOPE, orderId: ORDER_ID, input: mismatch.input });
    expect(mismatchResult).toMatchObject({ ok: false, code: "requires_review", status: 409 });
    expect(mismatch.store.order.state).toBe("creating_checkout");
    expect(mismatch.store.components[0]).toMatchObject({ providerPageId: null, state: "creating_checkout" });
    expect(mismatch.foundingCalls.release).toBe(0);

    const invalid = setup({ provider: { createErrors: [new GroupProviderRefusal("invalid_response", "bad response")] } });
    const invalidResult = await invalid.service.start({ scope: SCOPE, orderId: ORDER_ID, input: invalid.input });
    expect(invalidResult).toMatchObject({ ok: false, code: "requires_review", status: 409 });
    expect(invalid.store.order.state).toBe("creating_checkout");
    expect(invalid.store.components[0]?.providerPageId).toBeNull();
    expect(invalid.foundingCalls.release).toBe(0);
  });

  it("never reopens another chargeable page when a bound page is cancelled or missing", async () => {
    const cancelled = setup({ provider: { retrieveProgress: { state: "cancelled", canResume: false, checkoutUrl: null } } });
    await cancelled.service.start({ scope: SCOPE, orderId: ORDER_ID, input: cancelled.input });
    const again = await cancelled.service.start({ scope: SCOPE, orderId: ORDER_ID, input: cancelled.input });
    expect(again).toMatchObject({ ok: false, code: "checkout_key_used", status: 409 });
    expect(cancelled.providerCalls.createPages).toBe(1);

    const missing = setup({ provider: { retrieveError: new GroupProviderRefusal("not_found", "gone", 404) } });
    await missing.service.start({ scope: SCOPE, orderId: ORDER_ID, input: missing.input });
    const gone = await missing.service.recover({ scope: SCOPE, orderId: ORDER_ID, input: missing.input });
    expect(gone).toMatchObject({ ok: false, code: "checkout_key_used", status: 409 });
    expect(missing.providerCalls.createPages).toBe(1);
  });

  it("requires an existing intent for recovery and scopes recovery to the buyer before lookup", async () => {
    const fresh = setup();
    const missing = await fresh.service.recover({ scope: SCOPE, orderId: ORDER_ID, input: fresh.input });
    expect(missing).toMatchObject({ ok: false, code: "not_found", status: 404 });
    expect(providerCallsTotal(fresh.providerCalls)).toBe(0);
    expect(fresh.foundingCalls.reserve).toBe(0);

    const bound = setup();
    expect((await bound.service.start({ scope: SCOPE, orderId: ORDER_ID, input: bound.input })).ok).toBe(true);
    const cross = await bound.service.recover({ scope: { ...SCOPE, userId: 99 }, orderId: ORDER_ID, input: bound.input });
    expect(cross).toMatchObject({ ok: false, code: "not_found", status: 404 });
    expect(bound.providerCalls.retrievePage).toBe(0);
  });
});

describe("real Drizzle checkout store", () => {
  const store = createInMemoryDrizzle();
  const full = (table: MySqlTable, values: Row): Row => ({
    ...Object.fromEntries(Object.keys(getTableColumns(table)).map(key => [key, null])), ...values,
  });
  function seed(quote: GroupPlanQuote) {
    const built = makeOrderAndAllocations(quote);
    const order = built.order;
    store.reset([
      [canonicalPeople, [
        full(canonicalPeople, { id: BUYER_PERSON, suspended: false }),
        full(canonicalPeople, { id: 99, suspended: false }),
      ]],
      [users, [
        full(users, { id: BUYER_USER, canonicalPersonId: BUYER_PERSON, suspended: false }),
        full(users, { id: 99, canonicalPersonId: 99, suspended: false }),
      ]],
      [groupPlanGroups, [full(groupPlanGroups, {
        id: GROUP_ID, buyerCanonicalPersonId: BUYER_PERSON, buyerUserId: BUYER_USER,
        site: SITE, environment: ENVIRONMENT, createdAt: new Date(ISSUED), updatedAt: new Date(ISSUED),
      })]],
      [groupPlanOrders, [full(groupPlanOrders, {
        id: order.id, groupId: order.groupId, buyerCanonicalPersonId: order.buyerCanonicalPersonId,
        kind: order.kind.kind, state: order.state, site: order.site, environment: order.environment,
        currency: order.currency, billingRoute: order.billingRoute, policyVersion: order.policyVersion,
        catalogVersion: order.catalogVersion, quoteFingerprint: order.quoteFingerprint,
        idempotencyKey: order.idempotencyKey, recipientCount: order.recipients.length,
        normalizedRecipients: order.recipients, subtotal: BigInt(order.subtotal),
        discount: BigInt(order.discount), total: BigInt(order.total),
        createdAt: new Date(order.createdAt), updatedAt: new Date(order.updatedAt),
      })]],
      [groupPlanAllocations, built.allocations.map(allocation => full(groupPlanAllocations, {
        id: allocation.id, groupId: allocation.groupId, orderId: allocation.orderId,
        recipientIndex: allocation.recipientIndex, normalizedEmail: allocation.normalizedEmail,
        buyerCanonicalPersonId: allocation.buyerCanonicalPersonId, candidateCanonicalPersonId: null,
        verifiedAliasId: null, plan: allocation.plan, extras: allocation.extras, currency: allocation.currency,
        subtotal: BigInt(allocation.amountShare.subtotal), discount: BigInt(allocation.amountShare.discount),
        total: BigInt(allocation.amountShare.total), state: allocation.state, paymentComponentId: null,
        paidAt: null, claimedAt: null, activatedAt: null, refundedAt: null,
        createdAt: new Date(allocation.createdAt), updatedAt: new Date(allocation.updatedAt),
      }))],
      [groupPlanPaymentComponents, []],
    ]);
    return built;
  }
  /** The in-memory test client assigns a numeric id on insert; restore the string component id. */
  function dbWithStringComponentIds() {
    const base = store.db;
    return {
      ...base,
      transaction: async <T>(run: (tx: never) => Promise<T>): Promise<T> => base.transaction(async tx => {
        const wrapped = {
          ...tx,
          insert(table: MySqlTable) {
            if (table !== groupPlanPaymentComponents) return tx.insert(table as never);
            return {
              values: (values: Row | Row[]) => (async () => {
                const list = Array.isArray(values) ? values : [values];
                const results: unknown[] = [];
                for (const value of list) {
                  const result = await tx.insert(table as never).values(value as never) as unknown as Array<{ insertId: number; affectedRows: number }>;
                  const insertId = result?.[0]?.insertId;
                  if (typeof insertId === "number" && typeof value.id === "string") {
                    await tx.update(table as never).set({ id: value.id as never })
                      .where(eq(groupPlanPaymentComponents.id, insertId) as never);
                  }
                  results.push(result?.[0]);
                }
                return results;
              })(),
            };
          },
        };
        return run(wrapped as never);
      }),
    };
  }
  function world(quote: GroupPlanQuote, options: { provider?: FakeProviderOptions; founding?: FakeFoundingOptions } = {}) {
    const fakeProvider = createFakeProvider(options.provider);
    const fakeFounding = createFakeFounding(options.founding);
    const service = createGroupPlanCheckout({
      store: createGroupPlanCheckoutStore(dbWithStringComponentIds() as never),
      provider: fakeProvider.provider, founding: fakeFounding.founding,
      enabled: () => true, now: () => NOW,
      applicationApproved: async () => true,
    });
    const input = makeInput(quote);
    return { service, input, providerCalls: fakeProvider.calls, foundingCalls: fakeFounding.calls, founding: fakeFounding };
  }

  it("persists components and page binding through the migrated Drizzle tables and scopes buyer ownership", async () => {
    const quote = makeQuote();
    seed(quote);
    const testWorld = world(quote);
    const result = await testWorld.service.start({ scope: SCOPE, orderId: ORDER_ID, input: testWorld.input });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const orderRows = store.rows(groupPlanOrders);
    expect(orderRows[0]).toMatchObject({ state: "pending_payment", quoteFingerprint: quote.fingerprint });
    const components = store.rows(groupPlanPaymentComponents);
    expect(components).toHaveLength(1);
    expect(components[0]).toMatchObject({
      orderId: ORDER_ID, site: SITE, environment: ENVIRONMENT, purpose: "plan", kind: "recurring",
      itemPriceId: "skipwait_early_to_mid_monthly-INR", quantity: BigInt(1), amount: BigInt(20610),
      currency: "INR", state: "pending_payment", providerCustomerId: CUSTOMER.id,
      providerPageId: result.hostedPageId, providerInvoiceId: null, providerSubscriptionId: null,
    });
    expect(String(components[0]?.idempotencyKey)).toMatch(/^[a-f0-9]{64}$/);
    expect(store.rows(groupPlanAllocations)[0]).toMatchObject({ state: "awaiting_payment", paymentComponentId: null });

    const replay = await testWorld.service.start({ scope: SCOPE, orderId: ORDER_ID, input: testWorld.input });
    expect(replay.ok).toBe(true);
    if (!replay.ok) return;
    expect(replay.replayed).toBe(true);
    expect(testWorld.providerCalls.retrievePage).toBe(1);

    const cross = await testWorld.service.recover({ scope: { ...SCOPE, userId: 99 }, orderId: ORDER_ID, input: testWorld.input });
    expect(cross).toMatchObject({ ok: false, code: "not_found", status: 404 });
    expect(testWorld.providerCalls.retrievePage).toBe(1);
  });

  it("discards an unbound Drizzle intent back to quoted and releases its reservation after a definite refusal", async () => {
    const quote = makeQuote();
    seed(quote);
    const testWorld = world(quote, { provider: { createErrors: [new GroupProviderRefusal("invalid_input", "bad")] } });
    const result = await testWorld.service.start({ scope: SCOPE, orderId: ORDER_ID, input: testWorld.input });
    expect(result).toMatchObject({ ok: false, code: "invalid_input", status: 400 });
    expect(store.rows(groupPlanOrders)[0]).toMatchObject({ state: "quoted" });
    expect(store.rows(groupPlanPaymentComponents)).toHaveLength(0);
    expect(testWorld.foundingCalls.release).toBe(1);
  });
});
