// AGENT-ACT-card-validation (D-443 (2)): an agent acting for a signed-in seeker can start the
// free-allowance card validation through the same provider-hosted Chargebee page, switch, `send`
// scope and no-card-data rule the person's POST /api/chargebee/card-validation route uses,
// always on the grant owner's own user id, email and name. The audit event records the outcome
// only, every answer is no-store, and GET /api/agent/v1/credits reconciles provider truth
// (fail-open) before reading the summary.
import { createHash } from "node:crypto";
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP, agentCardValidationResponseSchema } from "../shared/seekerAgents";
import {
  registerSeekerAgentRoutes, resetAgentCallWindowsForTest,
  type GrantRow, type SeekerAgentRouteDeps,
} from "./seekerAgentRoutes";

const NOW = new Date("2026-12-20T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "e".repeat(64);
const ORIGIN = /^http:\/\/127\.0\.0\.1:\d+$/;
const PAGE_URL = "https://hosted.example/card-validation-page-1";
const OWNER = { email: "seeker@example.com", name: "Seeker One" };
const UNAVAILABLE = AGENT_ERROR.cardValidationUnavailable;
const NOT_AVAILABLE = AGENT_ERROR.cardValidationNotAvailable;
const SCOPE = AGENT_ERROR.cardValidationScope;

const RAW_SUMMARY = {
  plan: "free" as const,
  monthlyAllowance: 3,
  monthlyCreditsRemaining: 2,
  purchasedCreditsRemaining: 1,
  promoCreditsRemaining: 0,
  promoExpiresAt: new Date("2027-01-01T00:00:00.000Z"),
  promoStatus: null,
  promoOfferActive: false,
  totalAvailable: 3,
  cycleKey: "2026-12",
  subscriptionStatus: null,
  subscriptionCurrentTermEnd: null,
  cardValidated: true,
  freeCreditsLocked: false,
};
const SLOTS = { plan: "free" as const, planLabel: "Free", open: 1, cap: 3, full: false, nextPlan: null };
const EXPECTED_SUMMARY = {
  plan: "free",
  monthlyAllowance: 3,
  monthlyCreditsRemaining: 2,
  purchasedCreditsRemaining: 1,
  promoCreditsRemaining: 0,
  promoExpiresAt: "2027-01-01T00:00:00.000Z",
  promoStatus: null,
  promoOfferActive: false,
  totalAvailable: 3,
  cycleKey: "2026-12",
  subscriptionStatus: null,
  subscriptionCurrentTermEnd: null,
  cardValidated: true,
  freeCreditsLocked: false,
};

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "hunt-bot", keyPrefix: "swa_eeee", canLookup: true, canDraft: true, canSend: false, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

type EventRow = { action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null };

type Harness = {
  app: express.Express;
  events: EventRow[];
  createPage: ReturnType<typeof vi.fn>;
  ownerContact: ReturnType<typeof vi.fn>;
  alertPageError: ReturnType<typeof vi.fn>;
  reconcile: ReturnType<typeof vi.fn>;
  enabled: ReturnType<typeof vi.fn>;
  summary: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | undefined;
  grantsByKey?: Record<string, GrantRow>;
  allowedUsers?: number[];
  paused?: boolean;
  creditsDep?: false;
  cardValidationDep?: false;
  cardValidationEnabled?: boolean;
  ownerContact?: { email: string | null; name: string | null } | null;
  ownerContactError?: unknown;
  page?: { url: string };
  pageError?: unknown;
  alertError?: unknown;
  reconcileError?: unknown;
  summaryError?: unknown;
  summaryResult?: { summary: typeof RAW_SUMMARY; slots?: typeof SLOTS };
} = {}): Harness {
  const events: EventRow[] = [];
  const createPage = vi.fn(async (_input: { userId: number; email: string | null; name: string | null; origin: string }) => {
    if (options.pageError) throw options.pageError;
    return options.page ?? { url: PAGE_URL };
  });
  const ownerContact = vi.fn(async (_userId: number) => {
    if (options.ownerContactError) throw options.ownerContactError;
    return "ownerContact" in options ? options.ownerContact : OWNER;
  });
  const alertPageError = vi.fn(async (_error: unknown) => {
    if (options.alertError) throw options.alertError;
    return { alerted: true };
  });
  const reconcile = vi.fn(async (_userId: number) => {
    if (options.reconcileError) throw options.reconcileError;
    return { checked: true, validated: true };
  });
  const enabled = vi.fn(() => options.cardValidationEnabled ?? true);
  const summary = vi.fn(async (_userId: number) => {
    if (options.summaryError) throw options.summaryError;
    return options.summaryResult ?? { summary: RAW_SUMMARY, slots: SLOTS };
  });
  const grantsByHash = new Map<string, GrantRow | undefined>();
  if (options.grantsByKey) {
    for (const [key, grant] of Object.entries(options.grantsByKey)) {
      grantsByHash.set(createHash("sha256").update(key).digest("hex"), grant);
    }
  }
  const findGrantByKeyHash = vi.fn(async (hash: string) => {
    if (options.grantsByKey) return grantsByHash.get(hash);
    return "grant" in options ? options.grant : grantFor();
  });
  const store = {
    findGrantByKeyHash,
    touchLastUsed: async () => undefined,
    isPaused: async () => options.paused ?? false,
    recordEvent: async (input: EventRow) => { events.push(input); },
  } as unknown as SeekerAgentRouteDeps["store"];
  const allowed = new Set(options.allowedUsers ?? [7]);
  const app = express();
  app.use(express.json());
  registerSeekerAgentRoutes(app, {
    enabled: () => options.enabled ?? true,
    allowedUser: userId => allowed.has(userId),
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
    ...(options.creditsDep === false ? {} : {
      credits: {
        summary: summary as unknown as NonNullable<SeekerAgentRouteDeps["credits"]>["summary"],
        ledger: (async () => []) as unknown as NonNullable<SeekerAgentRouteDeps["credits"]>["ledger"],
      },
    }),
    ...(options.cardValidationDep === false ? {} : {
      cardValidation: {
        enabled,
        createPage: createPage as unknown as NonNullable<SeekerAgentRouteDeps["cardValidation"]>["createPage"],
        ownerContact: ownerContact as unknown as NonNullable<NonNullable<SeekerAgentRouteDeps["cardValidation"]>["ownerContact"]>,
        alertPageError,
        reconcile,
      },
    }),
  });
  return { app, events, createPage, ownerContact, alertPageError, reconcile, enabled, summary, findGrantByKeyHash };
}

afterEach(() => resetAgentCallWindowsForTest());

const auth = (req: request.Test, key = KEY) => req.set("Authorization", `Bearer ${key}`);
const cardRequest = (app: express.Express, key = KEY) => auth(request(app).post("/api/agent/v1/card-validation"), key);
const creditsRequest = (app: express.Express) => auth(request(app).get("/api/agent/v1/credits"));

describe("shared agent card-validation schema (D-443 (2))", () => {
  it("accepts only the strict { url } shape and rejects extra fields, bad urls and overlong urls", () => {
    expect(agentCardValidationResponseSchema.parse({ url: PAGE_URL })).toEqual({ url: PAGE_URL });
    expect(agentCardValidationResponseSchema.safeParse({ url: PAGE_URL, customerId: "cus_1" }).success).toBe(false);
    expect(agentCardValidationResponseSchema.safeParse({ url: "not a url" }).success).toBe(false);
    expect(agentCardValidationResponseSchema.safeParse({ url: `https://hosted.example/${"a".repeat(2048)}` }).success).toBe(false);
    expect(agentCardValidationResponseSchema.safeParse({}).success).toBe(false);
  });
});

describe("agent card-validation switches and unwired dep (D-443 (2))", () => {
  it("answers 404 while the agent switch is off, before identity or store work", async () => {
    const off = makeApp({ enabled: false, grant: grantFor({ canSend: true }) });
    const res = await cardRequest(off.app);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Not found", code: "not_found"});
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.createPage).not.toHaveBeenCalled();
  });

  it("answers 503 with the person's sentence while the card-validation switch is off and never creates a page", async () => {
    const off = makeApp({ grant: grantFor({ canSend: true }), cardValidationEnabled: false });
    const res = await cardRequest(off.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: NOT_AVAILABLE, code: "card_validation_not_available"});
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(off.createPage).not.toHaveBeenCalled();
    expect(off.ownerContact).not.toHaveBeenCalled();
    expect(off.events).toContainEqual(expect.objectContaining({ action: "agent.card_validation", outcome: "failure" }));
  });

  it("answers 503 cardValidationNotAvailable when the dep is not wired", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }), cardValidationDep: false });
    const res = await cardRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: NOT_AVAILABLE, code: "card_validation_not_available"});
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(app.createPage).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.card_validation", outcome: "failure" }));
  });
});

describe("POST /api/agent/v1/card-validation (D-443 (2))", () => {
  it("prepares the grant owner's own hosted page with the send scope and answers { url } no-store", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }) });
    const res = await cardRequest(app.app);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(agentCardValidationResponseSchema.parse(res.body)).toEqual({ url: PAGE_URL });
    expect(app.createPage).toHaveBeenCalledTimes(1);
    expect(app.createPage).toHaveBeenCalledWith({ userId: 7, email: "seeker@example.com", name: "Seeker One", origin: expect.stringMatching(ORIGIN) });
    expect(app.ownerContact).toHaveBeenCalledWith(7);
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.card_validation", outcome: "success", userId: 7, grantId: 1 }));
    expect(JSON.stringify(app.events)).not.toMatch(/hosted\.example|card-validation-page|chargebee|customerId|cus_|seeker@example\.com|Seeker One/);
  });

  it("reads only the grant owner and ignores body fields", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }) });
    const res = await auth(request(app.app).post("/api/agent/v1/card-validation"))
      .send({ userId: 999, email: "attacker@example.com", name: "Attacker", origin: "https://evil.example" });
    expect(res.status).toBe(200);
    expect(app.createPage).toHaveBeenCalledWith({ userId: 7, email: "seeker@example.com", name: "Seeker One", origin: expect.stringMatching(ORIGIN) });
    expect(app.ownerContact).toHaveBeenCalledWith(7);
  });

  it("passes null email and name when the owner contact is unavailable", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }), ownerContact: null });
    const res = await cardRequest(app.app);
    expect(res.status).toBe(200);
    expect(app.createPage).toHaveBeenCalledWith({ userId: 7, email: null, name: null, origin: expect.stringMatching(ORIGIN) });
  });

  it("still prepares the page with null contact fields when the owner contact lookup fails", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }), ownerContactError: new Error("Database unavailable") });
    const res = await cardRequest(app.app);
    expect(res.status).toBe(200);
    expect(app.createPage).toHaveBeenCalledWith({ userId: 7, email: null, name: null, origin: expect.stringMatching(ORIGIN) });
  });

  it("answers 502 cardValidationUnavailable, alerts the owner once and keeps the answer when the alert throws", async () => {
    for (const alertError of [undefined, new Error("alert delivery down")]) {
      resetAgentCallWindowsForTest();
      const app = makeApp({ grant: grantFor({ canSend: true }), pageError: new Error("chargebee down"), alertError });
      const res = await cardRequest(app.app);
      expect(res.status).toBe(502);
      expect(res.body).toEqual({ error: UNAVAILABLE, code: "card_validation_unavailable"});
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(app.alertPageError).toHaveBeenCalledTimes(1);
      expect((app.alertPageError.mock.calls[0]?.[0] as Error).message).toBe("chargebee down");
      expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.card_validation", outcome: "failure", userId: 7, grantId: 1 }));
      expect(JSON.stringify(app.events)).not.toMatch(/chargebee down|hosted\.example|seeker@example\.com|Seeker One/);
    }
  });

  it("answers 502 when the provider page is outside the strict { url } shape", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }), page: { url: "not-a-url" } });
    const res = await cardRequest(app.app);
    expect(res.status).toBe(502);
    expect(res.body).toEqual({ error: UNAVAILABLE, code: "card_validation_unavailable"});
    expect(app.alertPageError).toHaveBeenCalledTimes(1);
  });
});

describe("agent card-validation scope refusals (D-443 (2))", () => {
  it("refuses lookup-only and draft-only grants with 403 cardValidationScope and never creates a page", async () => {
    for (const grant of [
      grantFor({ canLookup: true, canDraft: false, canSend: false }),
      grantFor({ canLookup: false, canDraft: true, canSend: false }),
    ]) {
      resetAgentCallWindowsForTest();
      const app = makeApp({ grant });
      const res = await cardRequest(app.app);
      expect(res.status).toBe(403);
      expect(res.body).toEqual({ error: SCOPE, code: "card_validation_scope"});
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(app.createPage).not.toHaveBeenCalled();
      expect(app.events).toContainEqual(expect.objectContaining({
        action: "agent.card_validation", outcome: "denied", detail: SCOPE,
      }));
    }
  });
});

describe("agent card-validation auth refusals (D-443 (2))", () => {
  it("refuses a missing or invalid key with 401 and never creates a page", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }) });
    const missing = await request(app.app).post("/api/agent/v1/card-validation");
    expect(missing.status).toBe(401);
    expect(missing.body).toEqual({ error: AGENT_ERROR.badKey, code: "bad_key"});
    expect(missing.headers["cache-control"]).toBe("private, no-store");
    const unknown = makeApp({ grant: undefined });
    const invalid = await cardRequest(unknown.app);
    expect(invalid.status).toBe(401);
    expect(invalid.body).toEqual({ error: AGENT_ERROR.badKey, code: "unknown_key"});
    expect(app.createPage).not.toHaveBeenCalled();
    expect(unknown.createPage).not.toHaveBeenCalled();
  });

  it("refuses revoked, expired, paused and over-cap grants as the existing routes do", async () => {
    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW, canSend: true }) });
    expect((await cardRequest(revoked.app)).status).toBe(401);
    expect(revoked.createPage).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1), canSend: true }) });
    expect((await cardRequest(expired.app)).status).toBe(401);
    expect(expired.createPage).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const paused = makeApp({ paused: true, grant: grantFor({ canSend: true }) });
    expect((await cardRequest(paused.app)).status).toBe(403);
    expect(paused.createPage).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const capped = makeApp({ grant: grantFor({ canSend: true }) });
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) {
      expect((await cardRequest(capped.app)).status).toBe(200);
    }
    const over = await cardRequest(capped.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
    expect(over.headers["cache-control"]).toBe("private, no-store");
  });
});

describe("agent card-validation route limiter (D-443 (2))", () => {
  it("answers 429 with the shared sentence after 30 calls a minute from one client, across grants", async () => {
    const keyA = "swa_" + "1".repeat(64);
    const keyB = "swa_" + "2".repeat(64);
    const app = makeApp({
      allowedUsers: [7, 8],
      grantsByKey: {
        [keyA]: grantFor({ id: 1, userId: 7, canSend: true }),
        [keyB]: grantFor({ id: 2, userId: 8, canSend: true }),
      },
    });
    for (let i = 0; i < 16; i += 1) expect((await cardRequest(app.app, keyA)).status).toBe(200);
    for (let i = 0; i < 14; i += 1) expect((await cardRequest(app.app, keyB)).status).toBe(200);
    const over = await cardRequest(app.app, keyA);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
    expect(over.headers["cache-control"]).toBe("private, no-store");
  });
});

describe("GET /api/agent/v1/credits provider reconcile (D-443 (2))", () => {
  it("reconciles the grant owner's card validation once before reading the summary", async () => {
    const order: string[] = [];
    const app = makeApp();
    app.reconcile.mockImplementation(async (userId: number) => { order.push(`reconcile:${userId}`); return { checked: true, validated: true }; });
    app.summary.mockImplementation(async (userId: number) => { order.push(`summary:${userId}`); return { summary: RAW_SUMMARY, slots: SLOTS }; });
    const res = await creditsRequest(app.app);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ summary: { ...EXPECTED_SUMMARY, slots: SLOTS } });
    expect(order).toEqual(["reconcile:7", "summary:7"]);
    expect(app.reconcile).toHaveBeenCalledTimes(1);
    expect(app.reconcile).toHaveBeenCalledWith(7);
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.credits_summary", outcome: "success", userId: 7, grantId: 1 }));
    expect(JSON.stringify(app.events)).not.toMatch(/service\.card_validation|reconcile/i);
  });

  it("answers 200 with the same summary when the reconcile throws (fail-open)", async () => {
    const app = makeApp({ reconcileError: new Error("chargebee down") });
    const res = await creditsRequest(app.app);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ summary: { ...EXPECTED_SUMMARY, slots: SLOTS } });
    expect(app.summary).toHaveBeenCalledWith(7);
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.credits_summary", outcome: "success" }));
  });

  it("leaves the credits read unchanged when the card-validation dep is not wired", async () => {
    const app = makeApp({ cardValidationDep: false });
    const res = await creditsRequest(app.app);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ summary: { ...EXPECTED_SUMMARY, slots: SLOTS } });
    expect(app.reconcile).not.toHaveBeenCalled();
  });
});
