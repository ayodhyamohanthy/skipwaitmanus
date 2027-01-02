// AGENT-ACT-employer-unlock-credits (D-443 (2), D-200000000000): an agent acting for an approved
// employer under the person's own live grant prepares the same prepaid unlock-credit Razorpay
// order the person's `POST /api/employer/unlock-credits/purchase` prepares, through the same
// unlock-credit checkout helper (intent binding, busy/blocked/reconcile rules and the pack-driven
// INR amount). Needs the `send` scope and an approved employer account; the refusal mapping matches
// the person route verbatim (400 pack, 428 Idempotency-Key, 202 creating, 409 review/reconcile,
// 503 Razorpay not configured, 502 could not start), the success 200 body is the strict order view,
// and the audit event carries only the outcome and pack — never the order id, key id, amount,
// credits, owner id or idempotency key. Never charged off-session: the person completes payment on
// Razorpay's hosted page and no card data reaches the route or the agent.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AGENT_ERROR,
  AGENT_HOURLY_CALL_CAP,
  agentEmployerUnlockCreditsPurchaseResponseSchema,
} from "../shared/seekerAgents";
import * as db from "./db";
import * as payments from "./payments";
import { registerEmployerRoutes, type EmployerRouteDeps } from "./employerRoutes";
import { createSeekerAgentSourceDeps } from "./seekerAgentDeps";
import {
  registerSeekerAgentRoutes, resetAgentCallWindowsForTest,
  type GrantRow, type SeekerAgentRouteDeps,
} from "./seekerAgentRoutes";

const NOW = new Date("2026-12-31T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "e".repeat(64);
const URL = "/api/agent/v1/employer/unlock-credits/purchase";
const PERSON_URL = "/api/employer/unlock-credits/purchase";
const IDEMPOTENCY = "checkout-key-1234567890";
const SCOPE = AGENT_ERROR.employerUnlockCreditsScope;
const UNAVAILABLE = AGENT_ERROR.employerUnlockCreditsUnavailable;
const ACCESS_REQUIRED = AGENT_ERROR.employerAccessRequired;
const PACK_ERROR = "Choose the starter, growth, or scale credit pack";
const IDEMPOTENCY_ERROR = "A valid Idempotency-Key header is required";
const ACTION = "agent.employer_unlock_credits_purchase";
const CHECKOUT_FAILED = "We could not start the Razorpay checkout. Try again shortly.";
const NOT_CONFIGURED = "Razorpay is not configured";
const REVIEW = "Checkout requires review before retry";
const RECONCILE = "Checkout requires payment reconciliation";
const PERSON_ONLY_ERROR = "Sign in to use the employer tools";

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "employer-bot", keyPrefix: "swa_eeee", canLookup: true, canDraft: true, canSend: true, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

type Event = { action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null };
type CheckoutAnswer = { status: number; body: Record<string, unknown> };
type PackId = "starter" | "growth" | "scale";

const purchaseAnswer = (pack: PackId, extra: Record<string, unknown> = {}): CheckoutAnswer => {
  const catalog = db.UNLOCK_CREDIT_PACKS[pack];
  return {
    status: 200,
    body: { orderId: "order_test", amount: catalog.amountInPaise, currency: "INR", keyId: "rzp_test_key", pack, credits: catalog.credits, ...extra },
  };
};

type Harness = {
  app: express.Express;
  events: Event[];
  isEmployer: ReturnType<typeof vi.fn>;
  purchaseUnlockCredits: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  noDep?: boolean;
  noPurchase?: boolean;
  isEmployer?: boolean;
  isEmployerError?: unknown;
  purchaseResult?: CheckoutAnswer;
  purchaseError?: unknown;
} = {}): Harness {
  const events: Event[] = [];
  const isEmployer = vi.fn(async (_userId: number) => {
    if (options.isEmployerError) throw options.isEmployerError;
    return options.isEmployer ?? true;
  });
  const purchaseUnlockCredits = vi.fn(async (_userId: number, input: { pack: PackId; idempotencyKey: string }) => {
    if (options.purchaseError) throw options.purchaseError;
    return options.purchaseResult ?? purchaseAnswer(input.pack);
  });
  const findGrantByKeyHash = vi.fn(async () => ("grant" in options ? options.grant : grantFor()));
  const store = {
    findGrantByKeyHash,
    touchLastUsed: async () => undefined,
    isPaused: async () => options.paused ?? false,
    recordEvent: async (input: Event) => { events.push(input); },
  } as unknown as SeekerAgentRouteDeps["store"];
  const employerTools = {
    account: vi.fn() as unknown as NonNullable<SeekerAgentRouteDeps["employerTools"]>["account"],
    talent: vi.fn() as unknown as NonNullable<SeekerAgentRouteDeps["employerTools"]>["talent"],
    opportunities: vi.fn() as unknown as NonNullable<SeekerAgentRouteDeps["employerTools"]>["opportunities"],
    spendHistory: vi.fn() as unknown as NonNullable<SeekerAgentRouteDeps["employerTools"]>["spendHistory"],
    publishOpportunity: vi.fn() as unknown as NonNullable<SeekerAgentRouteDeps["employerTools"]>["publishOpportunity"],
    isEmployer: isEmployer as unknown as NonNullable<SeekerAgentRouteDeps["employerTools"]>["isEmployer"],
    ...(options.noPurchase ? {} : { purchaseUnlockCredits: purchaseUnlockCredits as unknown as NonNullable<SeekerAgentRouteDeps["employerTools"]>["purchaseUnlockCredits"] }),
  } as unknown as NonNullable<SeekerAgentRouteDeps["employerTools"]>;
  const app = express();
  app.use(express.json());
  registerSeekerAgentRoutes(app, {
    enabled: () => options.enabled ?? true,
    allowedUser: () => true,
    resolveIdentity: async () => ({ account: { id: 7 } }),
    store,
    listCompanies: async () => [],
    prices: async () => ({}) as never,
    quoteCost: () => ({ level: 1, cost: 1 }),
    getCompanyDirectoryEntry: async () => undefined,
    listResumes: async () => [],
    listRequests: async () => [],
    notifySendRequest: async () => undefined,
    now: () => NOW.getTime(),
    ...(options.noDep ? {} : { employerTools }),
  });
  return { app, events, isEmployer, purchaseUnlockCredits, findGrantByKeyHash };
}

afterEach(() => resetAgentCallWindowsForTest());

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const postPurchase = (app: express.Express, body: Record<string, unknown> = { pack: "starter" }, key: string | null = IDEMPOTENCY) => {
  let req = auth(request(app).post(URL)).send(body);
  if (key !== null) req = req.set("Idempotency-Key", key);
  return req;
};

describe("shared agent employer unlock-credit purchase contract (D-443 (2), D-200000000000)", () => {
  it("parses the person route's own order body in a strict schema and carries the typed sentences", () => {
    expect(agentEmployerUnlockCreditsPurchaseResponseSchema.parse({
      orderId: "order_test", amount: 2900, currency: "INR", keyId: "rzp_test_key", pack: "starter", credits: 10,
    })).toEqual({ orderId: "order_test", amount: 2900, currency: "INR", keyId: "rzp_test_key", pack: "starter", credits: 10 });
    expect(Object.keys(agentEmployerUnlockCreditsPurchaseResponseSchema.shape)).toEqual([
      "orderId", "amount", "currency", "keyId", "pack", "credits", "replayed", "reconciled",
    ]);
    expect(agentEmployerUnlockCreditsPurchaseResponseSchema.parse({
      orderId: "order_replay", amount: 12900, currency: "INR", pack: "growth", credits: 50, replayed: true,
    })).toEqual({ orderId: "order_replay", amount: 12900, currency: "INR", pack: "growth", credits: 50, replayed: true });
    expect(agentEmployerUnlockCreditsPurchaseResponseSchema.parse({
      orderId: "order_found", amount: 39900, currency: "INR", keyId: "rzp_test_key", pack: "scale", credits: 200, reconciled: true,
    }).reconciled).toBe(true);

    for (const bad of [
      { orderId: "order_test", amount: 2900, currency: "USD", pack: "starter", credits: 10 },
      { orderId: "order_test", amount: 2900, currency: "INR", pack: "mega", credits: 10 },
      { orderId: "order_test", amount: 0, currency: "INR", pack: "starter", credits: 10 },
      { orderId: "order_test", amount: 2900, currency: "INR", pack: "starter", credits: 0 },
      { orderId: "order_test", amount: 1.5, currency: "INR", pack: "starter", credits: 10 },
      { orderId: "order_test", amount: 2900, currency: "INR", pack: "starter", credits: 10, replayed: "yes" },
      { orderId: "order_test", amount: 2900, currency: "INR", pack: "starter", credits: 10, userId: 7 },
      { orderId: "order_test", amount: 2900, currency: "INR", pack: "starter", credits: 10, email: "a@b.co" },
      { orderId: "order_test", amount: 2900, currency: "INR", pack: "starter", credits: 10, card: "4111" },
      { orderId: "order_test", amount: 2900, currency: "INR", pack: "starter", credits: 10, intentId: 7 },
      { amount: 2900, currency: "INR", pack: "starter", credits: 10 },
      {},
    ]) {
      expect(agentEmployerUnlockCreditsPurchaseResponseSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }

    expect(SCOPE).toBe("Buying unlock credits needs the send scope.");
    expect(UNAVAILABLE).toBe("Buying unlock credits is unavailable right now. Try again in a moment.");
    expect(ACCESS_REQUIRED).toBe("Employer access is required");
  });
});

describe("createSeekerAgentSourceDeps unlock-credit checkout wiring (D-443 (2), D-200000000000)", () => {
  it("wires the same checkout store functions and creates an order through the shared helper", async () => {
    const getDb = vi.spyOn(db, "getDb").mockResolvedValue({} as never);
    const prepare = vi.spyOn(db, "prepareUnlockCreditCheckout").mockImplementation(async input => ({
      id: 7, intentId: 7, providerOrderId: null, providerReceipt: "sw_receipt_1", status: "provider_create_in_progress",
      amount: input.amount, currency: input.currency, pack: input.pack, action: "create" as const, createLeaseOwner: "lease",
    }));
    const bind = vi.spyOn(db, "bindUnlockCreditProviderOrder").mockResolvedValue(undefined as never);
    const configured = vi.spyOn(payments, "razorpayConfigured").mockReturnValue(true);
    const order = vi.spyOn(payments, "razorpayOrderInPaise").mockResolvedValue({ id: "order_growth", amount: 12900, currency: "INR" } as never);
    const activity = vi.spyOn(db, "recordOperationalActivity").mockResolvedValue(undefined as never);
    try {
      const { employerTools } = createSeekerAgentSourceDeps();
      expect(typeof employerTools?.purchaseUnlockCredits).toBe("function");
      const answer = await employerTools!.purchaseUnlockCredits!(7, { pack: "growth", idempotencyKey: IDEMPOTENCY });
      expect(answer.status).toBe(200);
      expect(answer.body).toMatchObject({ orderId: "order_growth", amount: 12900, currency: "INR", pack: "growth", credits: 50 });
      expect(prepare).toHaveBeenCalledWith({ checkoutKey: IDEMPOTENCY, userId: 7, pack: "growth", amount: 12900, currency: "INR" });
      expect(order).toHaveBeenCalledWith({ amountInPaise: 12900, receipt: "sw_receipt_1", notes: { userId: "7", kind: "unlock_credits", pack: "growth", intentId: "7", correlationId: "receipt_1" } });
      expect(bind).toHaveBeenCalledWith({ intentId: 7, orderId: "order_growth", amount: 12900, currency: "INR", leaseOwner: "lease" });
      expect(activity).toHaveBeenCalledWith(expect.objectContaining({
        actorUserId: 7, action: "employer.unlock_credits_order_created", outcome: "success",
        resourceType: "payment", resourceId: "order_growth", metadata: { pack: "growth", amountInPaise: 12900, credits: 50 },
      }));
      expect(configured).toHaveBeenCalled();
    } finally {
      getDb.mockRestore(); prepare.mockRestore(); bind.mockRestore(); configured.mockRestore(); order.mockRestore(); activity.mockRestore();
    }
  });

  it("replays a bound intent without a second provider call and maps busy, blocked and reconcile", async () => {
    const getDb = vi.spyOn(db, "getDb").mockResolvedValue({} as never);
    const prepare = vi.spyOn(db, "prepareUnlockCreditCheckout");
    const bind = vi.spyOn(db, "bindUnlockCreditProviderOrder").mockResolvedValue(undefined as never);
    const findOrders = vi.spyOn(payments, "findRazorpayOrdersByReceipt");
    const review = vi.spyOn(db, "markUnlockCheckoutRequiresReview").mockResolvedValue(undefined as never);
    const configured = vi.spyOn(payments, "razorpayConfigured").mockReturnValue(true);
    const order = vi.spyOn(payments, "razorpayOrderInPaise").mockResolvedValue({ id: "order_should_not_exist", amount: 2900, currency: "INR" } as never);
    const base = { id: 7, intentId: 7, providerReceipt: "sw_same", status: "pending", amount: 2900, currency: "INR", pack: "starter" as const, createLeaseOwner: null };
    try {
      const { employerTools } = createSeekerAgentSourceDeps();
      prepare.mockResolvedValueOnce({ ...base, providerOrderId: "order_existing", action: "bound" as const });
      const replay = await employerTools!.purchaseUnlockCredits!(7, { pack: "starter", idempotencyKey: IDEMPOTENCY });
      expect(replay).toMatchObject({ status: 200, body: { orderId: "order_existing", amount: 2900, currency: "INR", pack: "starter", credits: 10, replayed: true } });
      expect(order).not.toHaveBeenCalled();

      prepare.mockResolvedValueOnce({ ...base, providerOrderId: null, action: "busy" as const });
      expect(await employerTools!.purchaseUnlockCredits!(7, { pack: "starter", idempotencyKey: IDEMPOTENCY })).toEqual({ status: 202, body: { status: "creating", retryAfterSeconds: 5 } });

      prepare.mockResolvedValueOnce({ ...base, providerOrderId: null, action: "blocked" as const });
      expect(await employerTools!.purchaseUnlockCredits!(7, { pack: "starter", idempotencyKey: IDEMPOTENCY })).toEqual({ status: 409, body: { error: REVIEW } });

      prepare.mockResolvedValueOnce({ ...base, providerOrderId: null, action: "reconcile" as const });
      findOrders.mockResolvedValueOnce([{ id: "order_a", amount: 2900, currency: "INR" }, { id: "order_b", amount: 2900, currency: "INR" }] as never);
      expect(await employerTools!.purchaseUnlockCredits!(7, { pack: "starter", idempotencyKey: IDEMPOTENCY })).toEqual({ status: 409, body: { error: RECONCILE } });
      expect(review).toHaveBeenCalledWith(7, "multiple_provider_orders_for_receipt");

      prepare.mockResolvedValueOnce({ ...base, providerOrderId: null, action: "reconcile" as const });
      findOrders.mockResolvedValueOnce([{ id: "order_found", amount: 2900, currency: "INR" }] as never);
      const reconciled = await employerTools!.purchaseUnlockCredits!(7, { pack: "starter", idempotencyKey: IDEMPOTENCY });
      expect(reconciled).toMatchObject({ status: 200, body: { orderId: "order_found", amount: 2900, currency: "INR", pack: "starter", credits: 10, reconciled: true } });
      expect(bind).toHaveBeenCalledWith({ intentId: 7, orderId: "order_found", amount: 2900, currency: "INR", leaseOwner: undefined });
      expect(order).not.toHaveBeenCalled();
      expect(configured).toHaveBeenCalled();
    } finally {
      getDb.mockRestore(); prepare.mockRestore(); bind.mockRestore(); findOrders.mockRestore(); review.mockRestore(); configured.mockRestore(); order.mockRestore();
    }
  });

  it("answers 503 Razorpay is not configured without calling the store and 502 for a thrown store error", async () => {
    const getDb = vi.spyOn(db, "getDb").mockResolvedValue({} as never);
    const prepare = vi.spyOn(db, "prepareUnlockCreditCheckout");
    const configured = vi.spyOn(payments, "razorpayConfigured").mockReturnValue(false);
    try {
      const { employerTools } = createSeekerAgentSourceDeps();
      expect(await employerTools!.purchaseUnlockCredits!(7, { pack: "starter", idempotencyKey: IDEMPOTENCY })).toEqual({ status: 503, body: { error: NOT_CONFIGURED } });
      expect(prepare).not.toHaveBeenCalled();
    } finally {
      configured.mockRestore();
    }

    try {
      const configured2 = vi.spyOn(payments, "razorpayConfigured").mockReturnValue(true);
      prepare.mockRejectedValueOnce(new Error("store exploded"));
      const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
      const { employerTools } = createSeekerAgentSourceDeps();
      expect(await employerTools!.purchaseUnlockCredits!(7, { pack: "starter", idempotencyKey: IDEMPOTENCY })).toEqual({ status: 502, body: { error: CHECKOUT_FAILED } });
      expect(JSON.stringify(prepare.mock.results)).not.toContain("store exploded");
      warn.mockRestore();
      configured2.mockRestore();
    } finally {
      getDb.mockRestore(); prepare.mockRestore();
    }
  });

  it("fails with the database error when no database is available, never calling the store", async () => {
    const getDb = vi.spyOn(db, "getDb").mockResolvedValue(null as never);
    const prepare = vi.spyOn(db, "prepareUnlockCreditCheckout");
    try {
      const { employerTools } = createSeekerAgentSourceDeps();
      await expect(employerTools!.purchaseUnlockCredits!(7, { pack: "starter", idempotencyKey: IDEMPOTENCY })).rejects.toThrow("Database is not available");
      expect(prepare).not.toHaveBeenCalled();
    } finally {
      getDb.mockRestore(); prepare.mockRestore();
    }
  });
});

describe("POST /api/agent/v1/employer/unlock-credits/purchase: switch and refusals (D-443 (2), D-200000000000)", () => {
  it("answers 404 while the agent switch is off, before identity or store work", async () => {
    const off = makeApp({ enabled: false });
    const res = await postPurchase(off.app);
    expect(res.status).toBe(404);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: "Not found", code: "not_found"});
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.isEmployer).not.toHaveBeenCalled();
    expect(off.purchaseUnlockCredits).not.toHaveBeenCalled();
    expect(off.events).toEqual([]);
  });

  it("refuses a lookup-only or draft-only grant 403 before any store work", async () => {
    for (const grant of [
      grantFor({ canLookup: true, canDraft: false, canSend: false }),
      grantFor({ canLookup: false, canDraft: true, canSend: false }),
    ]) {
      resetAgentCallWindowsForTest();
      const app = makeApp({ grant });
      const res = await postPurchase(app.app);
      expect(res.status).toBe(403);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(res.body).toEqual({ error: SCOPE, code: "employer_unlock_credits_scope"});
      expect(app.isEmployer).not.toHaveBeenCalled();
      expect(app.purchaseUnlockCredits).not.toHaveBeenCalled();
      expect(app.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "denied", userId: 7, grantId: 1 }));
    }
  });

  it("answers 403 Employer access is required for a non-employer or unapproved account without calling the dep", async () => {
    const app = makeApp({ isEmployer: false });
    const res = await auth(request(app.app).post(URL).set("Idempotency-Key", IDEMPOTENCY).send({ pack: "mega" }));
    expect(res.status).toBe(403);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: ACCESS_REQUIRED, code: "employer_access_required"});
    expect(app.isEmployer).toHaveBeenCalledExactlyOnceWith(7);
    expect(app.purchaseUnlockCredits).not.toHaveBeenCalled();
  });

  it("answers 400 Choose the starter, growth, or scale credit pack for a malformed or missing pack without calling the dep", async () => {
    for (const raw of ["mega", "", "STARTER", 5, null, undefined]) {
      resetAgentCallWindowsForTest();
      const app = makeApp();
      const res = await postPurchase(app.app, raw === undefined ? { pack: undefined } : { pack: raw });
      expect(res.status).toBe(400);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(res.body).toEqual({ error: PACK_ERROR, code: "credit_pack_required"});
      expect(app.isEmployer).toHaveBeenCalledExactlyOnceWith(7);
      expect(app.purchaseUnlockCredits).not.toHaveBeenCalled();
    }
  });

  it("answers 428 A valid Idempotency-Key header is required for a missing or malformed key without calling the dep", async () => {
    for (const key of [null, "", "short", "has a space inside 1234", "a".repeat(65), "tab\tinside-key-12345"]) {
      resetAgentCallWindowsForTest();
      const app = makeApp();
      const res = await postPurchase(app.app, { pack: "starter" }, key);
      expect(res.status).toBe(428);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(res.body).toEqual({ error: IDEMPOTENCY_ERROR, code: "idempotency_key_required"});
      expect(app.purchaseUnlockCredits).not.toHaveBeenCalled();
    }
  });

  it("answers 503 with the typed sentence when the dep is not wired or the purchase method is missing", async () => {
    for (const options of [{ noDep: true }, { noPurchase: true }]) {
      resetAgentCallWindowsForTest();
      const app = makeApp(options);
      const res = await postPurchase(app.app);
      expect(res.status).toBe(503);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(res.body).toEqual({ error: UNAVAILABLE, code: "employer_unlock_credits_unavailable"});
      expect(app.isEmployer).not.toHaveBeenCalled();
      expect(app.purchaseUnlockCredits).not.toHaveBeenCalled();
      expect(app.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "failure", userId: 7, grantId: 1 }));
    }
  });

  it("answers 503 with the typed sentence for a thrown employer check or Database unavailable", async () => {
    const check = makeApp({ isEmployerError: new Error("Database unavailable") });
    const first = await postPurchase(check.app);
    expect(first.status).toBe(503);
    expect(first.headers["cache-control"]).toBe("private, no-store");
    expect(first.body).toEqual({ error: UNAVAILABLE, code: "employer_unlock_credits_unavailable"});
    expect(check.purchaseUnlockCredits).not.toHaveBeenCalled();
    expect(JSON.stringify(check.events)).not.toContain("Database unavailable");

    for (const failure of ["Database is not available", "unexpected throw"]) {
      resetAgentCallWindowsForTest();
      const store = makeApp({ purchaseError: new Error(failure) });
      const second = await postPurchase(store.app);
      expect(second.status).toBe(503);
      expect(second.headers["cache-control"]).toBe("private, no-store");
      expect(second.body).toEqual({ error: UNAVAILABLE, code: "employer_unlock_credits_unavailable"});
      expect(JSON.stringify(store.events)).not.toContain(failure);
      expect(store.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "failure", userId: 7, grantId: 1 }));
    }
  });
});

describe("POST /api/agent/v1/employer/unlock-credits/purchase: answers (D-443 (2), D-200000000000)", () => {
  it("lets a send-scope grant prepare the order on the grant owner's own account with the pack catalog amount and credits", async () => {
    const app = makeApp();
    const res = await postPurchase(app.app, { pack: "growth" });
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(agentEmployerUnlockCreditsPurchaseResponseSchema.parse(res.body)).toEqual({
      orderId: "order_test", amount: db.UNLOCK_CREDIT_PACKS.growth.amountInPaise, currency: "INR", keyId: "rzp_test_key", pack: "growth", credits: db.UNLOCK_CREDIT_PACKS.growth.credits,
    });
    expect(res.body).toEqual({
      orderId: "order_test", amount: 12900, currency: "INR", keyId: "rzp_test_key", pack: "growth", credits: 50,
    });
    expect(app.isEmployer).toHaveBeenCalledExactlyOnceWith(7);
    expect(app.purchaseUnlockCredits).toHaveBeenCalledExactlyOnceWith(7, { pack: "growth", idempotencyKey: IDEMPOTENCY });
    expect(app.events).toHaveLength(1);
    expect(app.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "success", userId: 7, grantId: 1 }));
    expect(app.events[0]?.detail).toBe("pack growth");
    expect(JSON.stringify(app.events)).not.toMatch(/order_test|rzp_test_key|12900|checkout-key|\b50\b/);
  });

  it("always uses the grant owner's own id and layout and ignores body fields and query parameters", async () => {
    const app = makeApp({ grant: grantFor({ userId: 9 }) });
    const res = await auth(request(app.app).post(`${URL}?userId=8&amount=1&currency=USD`))
      .set("Idempotency-Key", IDEMPOTENCY)
      .send({ pack: "starter", userId: 8, amount: 1, currency: "USD" });
    expect(res.status).toBe(200);
    expect(app.isEmployer).toHaveBeenCalledExactlyOnceWith(9);
    expect(app.purchaseUnlockCredits).toHaveBeenCalledExactlyOnceWith(9, { pack: "starter", idempotencyKey: IDEMPOTENCY });
    expect(app.purchaseUnlockCredits).not.toHaveBeenCalledWith(8, expect.anything());
    expect(res.body).toMatchObject({ amount: db.UNLOCK_CREDIT_PACKS.starter.amountInPaise, currency: "INR", pack: "starter", credits: db.UNLOCK_CREDIT_PACKS.starter.credits });
  });

  it("answers the person route's replay, busy, blocked, reconcile, not-configured and thrown answers verbatim", async () => {
    const cases: Array<{ result: CheckoutAnswer; status: number; body: Record<string, unknown>; outcome: string }> = [
      { result: { status: 200, body: { orderId: "order_existing", amount: 2900, currency: "INR", keyId: "rzp_test_key", pack: "starter", credits: 10, replayed: true } }, status: 200, body: { orderId: "order_existing", amount: 2900, currency: "INR", keyId: "rzp_test_key", pack: "starter", credits: 10, replayed: true }, outcome: "success" },
      { result: { status: 202, body: { status: "creating", retryAfterSeconds: 5 } }, status: 202, body: { status: "creating", retryAfterSeconds: 5 }, outcome: "denied" },
      { result: { status: 409, body: { error: REVIEW } }, status: 409, body: { error: REVIEW, code: "checkout_review_required" }, outcome: "denied" },
      { result: { status: 409, body: { error: RECONCILE } }, status: 409, body: { error: RECONCILE, code: "checkout_reconciliation_required" }, outcome: "denied" },
      { result: { status: 200, body: { orderId: "order_found", amount: 2900, currency: "INR", keyId: "rzp_test_key", pack: "starter", credits: 10, reconciled: true } }, status: 200, body: { orderId: "order_found", amount: 2900, currency: "INR", keyId: "rzp_test_key", pack: "starter", credits: 10, reconciled: true }, outcome: "success" },
      { result: { status: 503, body: { error: NOT_CONFIGURED } }, status: 503, body: { error: NOT_CONFIGURED, code: "checkout_unavailable" }, outcome: "failure" },
      { result: { status: 502, body: { error: CHECKOUT_FAILED } }, status: 502, body: { error: CHECKOUT_FAILED, code: "checkout_start_failed" }, outcome: "failure" },
    ];
    for (const entry of cases) {
      resetAgentCallWindowsForTest();
      const app = makeApp({ purchaseResult: entry.result });
      const res = await postPurchase(app.app);
      expect(res.status, JSON.stringify(entry.result)).toBe(entry.status);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(res.body).toEqual(entry.body);
      if (entry.status === 200) expect(agentEmployerUnlockCreditsPurchaseResponseSchema.parse(res.body)).toEqual(entry.body);
      expect(app.events).toHaveLength(1);
      expect(app.events[0]).toMatchObject({ action: ACTION, outcome: entry.outcome, userId: 7, grantId: 1, detail: "pack starter" });
      expect(JSON.stringify(app.events)).not.toMatch(/order_existing|order_found|rzp_test_key|2900|\b10\b|checkout-key/);
    }
  });

  it("answers 503 employerUnlockCreditsUnavailable for an unexpected status from the dep", async () => {
    const app = makeApp({ purchaseResult: { status: 500, body: { error: "something" } } });
    const res = await postPurchase(app.app);
    expect(res.status).toBe(503);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: UNAVAILABLE, code: "employer_unlock_credits_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "failure", userId: 7, grantId: 1 }));
  });
});

describe("agent employer unlock-credit purchase auth refusals (D-443 (2), D-200000000000)", () => {
  it("refuses a missing or invalid key, a revoked or expired grant and a paused seeker as the other routes do", async () => {
    const missing = makeApp({ grant: undefined });
    expect((await postPurchase(missing.app)).status).toBe(401);
    expect(missing.purchaseUnlockCredits).not.toHaveBeenCalled();

    const bad = makeApp();
    expect((await request(bad.app).post(URL).set("Authorization", "Bearer nope").set("Idempotency-Key", IDEMPOTENCY).send({ pack: "starter" })).status).toBe(401);
    expect(bad.purchaseUnlockCredits).not.toHaveBeenCalled();

    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    expect((await postPurchase(revoked.app)).status).toBe(401);
    expect(revoked.purchaseUnlockCredits).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) });
    expect((await postPurchase(expired.app)).status).toBe(401);
    expect(expired.purchaseUnlockCredits).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const paused = makeApp({ paused: true });
    expect((await postPurchase(paused.app)).status).toBe(403);
    expect(paused.purchaseUnlockCredits).not.toHaveBeenCalled();
  });

  it("answers 429 with the plain rate sentence once the grant's hourly call cap is spent", async () => {
    const app = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) expect((await postPurchase(app.app)).status).toBe(200);
    const over = await postPurchase(app.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
  });

  it("shares the employer tools 30-a-minute limiter and answers 429 with Retry-After", async () => {
    const app = makeApp();
    const responses = await Promise.all(Array.from({ length: 31 }, () => request(app.app).post(URL).send({ pack: "starter" })));
    expect(responses.filter(res => res.status === 401)).toHaveLength(30);
    const limited = responses.filter(res => res.status === 429);
    expect(limited).toHaveLength(1);
    expect(limited[0]!.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
    expect(limited[0]!.headers["retry-after"]).toBeDefined();
    expect(app.purchaseUnlockCredits).not.toHaveBeenCalled();
  });

  it("adds no other agent write route beside the unlock-credit purchase route", async () => {
    const app = makeApp();
    for (const path of [
      "/api/agent/v1/employer/talent",
      "/api/agent/v1/employer/unlock-credits",
      `${URL}/extra`,
    ]) {
      const res = await auth(request(app.app).post(path)).set("Idempotency-Key", IDEMPOTENCY).send({ pack: "starter" });
      expect(res.status, path).toBe(404);
    }
    expect(app.purchaseUnlockCredits).not.toHaveBeenCalled();
  });
});

describe("the person's employer unlock-credit purchase route stays session-only and unchanged (D-443 (2), D-200000000000)", () => {
  it("answers an agent Bearer 401 on the person route while the grant route prepares the order for the grant owner", async () => {
    const prepare = vi.fn(async (input: { checkoutKey: string; userId: number; pack: PackId; amount: number; currency: string }) => ({
      id: 7, intentId: 7, providerOrderId: null, providerReceipt: "sw_deterministic", status: "provider_create_in_progress",
      amount: input.amount, currency: input.currency, pack: input.pack, action: "create" as const, createLeaseOwner: "lease",
    }));
    const bind = vi.fn(async () => undefined);
    const createOrder = vi.fn(async (input: { amountInPaise: number; receipt: string; notes: Record<string, string> }) => ({ id: "order_person", amount: input.amountInPaise, currency: "INR" }));
    const agentPurchase = vi.fn(async (_userId: number, input: { pack: PackId; idempotencyKey: string }) => purchaseAnswer(input.pack));
    const events: Event[] = [];
    const store = {
      findGrantByKeyHash: vi.fn(async () => grantFor()),
      touchLastUsed: async () => undefined,
      isPaused: async () => false,
      recordEvent: async (input: Event) => { events.push(input); },
    } as unknown as SeekerAgentRouteDeps["store"];
    const app = express();
    app.use(express.json());
    registerEmployerRoutes(app, {
      resolveIdentity: async req => (req.header("x-session") === "employer" ? { account: { id: 7, openId: "employer-7" } } : undefined),
      isEmployer: async () => true,
      prepareUnlockCreditCheckout: prepare,
      bindUnlockCreditProviderOrder: bind,
      createRazorpayUnlockOrder: createOrder,
    } as unknown as EmployerRouteDeps);
    registerSeekerAgentRoutes(app, {
      enabled: () => true,
      allowedUser: () => true,
      resolveIdentity: async () => ({ account: { id: 7 } }),
      store,
      listCompanies: async () => [],
      prices: async () => ({}) as never,
      quoteCost: () => ({ level: 1, cost: 1 }),
      getCompanyDirectoryEntry: async () => undefined,
      listResumes: async () => [],
      listRequests: async () => [],
      notifySendRequest: async () => undefined,
      now: () => NOW.getTime(),
      employerTools: {
        isEmployer: (async () => true) as unknown as NonNullable<SeekerAgentRouteDeps["employerTools"]>["isEmployer"],
        purchaseUnlockCredits: agentPurchase as unknown as NonNullable<SeekerAgentRouteDeps["employerTools"]>["purchaseUnlockCredits"],
      } as unknown as NonNullable<SeekerAgentRouteDeps["employerTools"]>,
    });

    const personSignedOut = await request(app).post(PERSON_URL).set("Idempotency-Key", IDEMPOTENCY).send({ pack: "starter" });
    expect(personSignedOut.status).toBe(401);
    expect(personSignedOut.body).toEqual({ error: PERSON_ONLY_ERROR });
    expect(prepare).not.toHaveBeenCalled();

    const personWithAgentKey = await auth(request(app).post(PERSON_URL)).set("Idempotency-Key", IDEMPOTENCY).send({ pack: "starter" });
    expect(personWithAgentKey.status).toBe(401);
    expect(personWithAgentKey.body).toEqual({ error: PERSON_ONLY_ERROR });
    expect(prepare).not.toHaveBeenCalled();

    const personMissingKey = await request(app).post(PERSON_URL).set("x-session", "employer").send({ pack: "starter" });
    expect(personMissingKey.status).toBe(428);
    expect(personMissingKey.body).toEqual({ error: IDEMPOTENCY_ERROR });

    const personBadPack = await request(app).post(PERSON_URL).set("x-session", "employer").set("Idempotency-Key", IDEMPOTENCY).send({ pack: "mega" });
    expect(personBadPack.status).toBe(400);
    expect(personBadPack.body).toEqual({ error: PACK_ERROR });

    const personOrder = await request(app).post(PERSON_URL).set("x-session", "employer").set("Idempotency-Key", IDEMPOTENCY).send({ pack: "growth" });
    expect(personOrder.status).toBe(200);
    expect(personOrder.body).toMatchObject({ orderId: "order_person", amount: 12900, currency: "INR", pack: "growth", credits: 50 });
    expect(prepare).toHaveBeenCalledWith({ checkoutKey: IDEMPOTENCY, userId: 7, pack: "growth", amount: 12900, currency: "INR" });
    expect(bind).toHaveBeenCalledWith({ intentId: 7, orderId: "order_person", amount: 12900, currency: "INR", leaseOwner: "lease" });

    const agentWithSession = await request(app).post(URL).set("x-session", "employer").set("Idempotency-Key", IDEMPOTENCY).send({ pack: "starter" });
    expect(agentWithSession.status).toBe(401);
    expect(agentPurchase).not.toHaveBeenCalled();

    const agentWithKey = await auth(request(app).post(URL)).set("Idempotency-Key", IDEMPOTENCY).send({ pack: "starter" });
    expect(agentWithKey.status).toBe(200);
    expect(agentWithKey.headers["cache-control"]).toBe("private, no-store");
    expect(agentWithKey.body).toMatchObject({ orderId: "order_test", amount: 2900, currency: "INR", pack: "starter", credits: 10 });
    expect(agentPurchase).toHaveBeenCalledExactlyOnceWith(7, { pack: "starter", idempotencyKey: IDEMPOTENCY });
    expect(events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "success", userId: 7, grantId: 1 }));
  });
});
