// AGENT-ACT-credits (D-443 (2), D-904): an agent acting for a seeker reads the grant owner's own
// referral balance, plan usage and credit history through the same wallet and ledger the person's
// /api/credits/summary and /api/credits/ledger routes call. Both routes are read-only, fixed to
// the grant owner's job-seeker wallet (no role query, never the referrer wallet), and record one
// audit event each without balances, amounts, plans or references.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP, agentCreditsResponseSchema, agentCreditsSummarySchema } from "../shared/seekerAgents";
import { creditLedgerResponseSchema } from "../shared/creditLedger";
import {
  registerSeekerAgentRoutes, resetAgentCallWindowsForTest,
  type GrantRow, type SeekerAgentRouteDeps,
} from "./seekerAgentRoutes";

const NOW = new Date("2026-12-20T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "c".repeat(64);
const SUMMARY_UNAVAILABLE = "We could not load your referral credits";
const LEDGER_UNAVAILABLE = "We could not load your credit history";
const LEDGER_LIMIT_MESSAGE = "Choose a page size of 1 to 100";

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
const LEDGER_ENTRIES = [
  { id: 2, kind: "credit_spend" as const, credits: -1, bucket: "cycle" as const, reference: { type: "referral_request", id: "31" }, createdAt: "2026-12-19T12:00:00.000Z" },
  { id: 1, kind: "plan_grant" as const, credits: 3, bucket: "cycle" as const, reference: null, createdAt: "2026-12-18T12:00:00.000Z" },
];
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
  id: 1, userId: 7, name: "hunt-bot", keyPrefix: "swa_cccc", canLookup: true, canDraft: true, canSend: false, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null }>;
  summary: ReturnType<typeof vi.fn>;
  ledger: ReturnType<typeof vi.fn>;
  reconcile: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  creditsDep?: false;
  summaryResult?: { summary: typeof RAW_SUMMARY; slots?: typeof SLOTS };
  summaryError?: unknown;
  ledgerResult?: typeof LEDGER_ENTRIES;
  ledgerError?: unknown;
  reconcile?: ReturnType<typeof vi.fn>;
} = {}): Harness {
  const events: Harness["events"] = [];
  const summary = vi.fn(async (_userId: number) => {
    if (options.summaryError) throw options.summaryError;
    return options.summaryResult ?? { summary: RAW_SUMMARY, slots: SLOTS };
  });
  const ledger = vi.fn(async (_userId: number, _limit: number) => {
    if (options.ledgerError) throw options.ledgerError;
    return options.ledgerResult ?? LEDGER_ENTRIES;
  });
  const reconcile = options.reconcile ?? vi.fn(async (_userId: number) => ({ checked: true, validated: true }));
  const findGrantByKeyHash = vi.fn(async () => ("grant" in options ? options.grant : grantFor()));
  const store = {
    findGrantByKeyHash,
    touchLastUsed: async () => undefined,
    isPaused: async () => options.paused ?? false,
    recordEvent: async (input: Harness["events"][number]) => { events.push(input); },
  } as unknown as SeekerAgentRouteDeps["store"];
  const app = express();
  app.use(express.json());
  registerSeekerAgentRoutes(app, {
    enabled: () => options.enabled ?? true,
    allowedUser: userId => userId === 7,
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
        ledger: ledger as unknown as NonNullable<SeekerAgentRouteDeps["credits"]>["ledger"],
      },
    }),
    ...(options.reconcile ? {
      cardValidation: {
        enabled: () => true,
        createPage: async () => ({ url: "https://hosted.example/unused" }),
        reconcile: reconcile as unknown as NonNullable<SeekerAgentRouteDeps["cardValidation"]>["reconcile"],
      },
    } : {}),
  });
  return { app, events, summary, ledger, reconcile, findGrantByKeyHash };
}

afterEach(() => resetAgentCallWindowsForTest());

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const summaryRequest = (app: express.Express) => auth(request(app).get("/api/agent/v1/credits"));
const ledgerRequest = (app: express.Express, query = "") => auth(request(app).get(`/api/agent/v1/credits/ledger${query}`));

describe("shared agent credits schemas (D-443 (2), D-904)", () => {
  it("accepts the whitelisted summary view, optional slots, and rejects extra fields", () => {
    expect(agentCreditsSummarySchema.parse(EXPECTED_SUMMARY)).toEqual(EXPECTED_SUMMARY);
    const withSlots = agentCreditsSummarySchema.parse({ ...EXPECTED_SUMMARY, slots: SLOTS });
    expect(withSlots).toEqual({ ...EXPECTED_SUMMARY, slots: SLOTS });
    expect(agentCreditsSummarySchema.safeParse({ ...EXPECTED_SUMMARY, userId: 7 }).success).toBe(false);
    expect(agentCreditsResponseSchema.safeParse({ summary: EXPECTED_SUMMARY }).success).toBe(true);
    expect(agentCreditsResponseSchema.safeParse({ summary: EXPECTED_SUMMARY, extra: true }).success).toBe(false);
  });
});

describe("agent credits switches and unavailable store (D-443 (2), D-904)", () => {
  it("answers 404 while the agent switch is off, before identity or store work", async () => {
    const off = makeApp({ enabled: false });
    expect((await summaryRequest(off.app)).status).toBe(404);
    expect((await ledgerRequest(off.app)).status).toBe(404);
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.summary).not.toHaveBeenCalled();
    expect(off.ledger).not.toHaveBeenCalled();
  });

  it("answers 503 with the person's plain fallback when the dep is not wired", async () => {
    const app = makeApp({ creditsDep: false });
    const summary = await summaryRequest(app.app);
    expect(summary.status).toBe(503);
    expect(summary.body).toEqual({ error: SUMMARY_UNAVAILABLE, code: "credits_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.credits_summary", outcome: "failure" }));
    const ledger = await ledgerRequest(app.app);
    expect(ledger.status).toBe(503);
    expect(ledger.body).toEqual({ error: LEDGER_UNAVAILABLE, code: "credit_history_unavailable" });
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.credits_ledger", outcome: "failure" }));
  });
});

describe("GET /api/agent/v1/credits (D-443 (2), D-904)", () => {
  it("lets any live grant read only its own job-seeker summary with ISO dates and fail-open slots", async () => {
    const app = makeApp({ grant: grantFor({ canLookup: false, canDraft: false, canSend: false }) });
    const res = await summaryRequest(app.app);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(agentCreditsResponseSchema.parse(res.body)).toEqual({ summary: { ...EXPECTED_SUMMARY, slots: SLOTS } });
    expect(app.summary).toHaveBeenCalledWith(7);
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.credits_summary", outcome: "success", userId: 7, grantId: 1,
    }));
    expect(JSON.stringify(app.events)).not.toMatch(/totalAvailable|monthlyAllowance|plan_grant|purchase/);
  });

  it("omits slots when the open-ask slots read failed (fail-open)", async () => {
    const app = makeApp({ summaryResult: { summary: RAW_SUMMARY } });
    const res = await summaryRequest(app.app);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ summary: EXPECTED_SUMMARY });
    expect(app.summary).toHaveBeenCalledWith(7);
  });

  it("answers 503 with the person's plain fallback when the store fails and records a failure", async () => {
    const app = makeApp({ summaryError: new Error("Database unavailable") });
    const res = await summaryRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: SUMMARY_UNAVAILABLE, code: "credits_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.credits_summary", outcome: "failure", userId: 7, grantId: 1 }));
  });
});

describe("GET /api/agent/v1/credits/ledger (D-443 (2), D-904)", () => {
  it("reads the own job-seeker ledger with the default limit 50 and explicit limits", async () => {
    const app = makeApp({ grant: grantFor({ canLookup: false, canDraft: false, canSend: false }) });
    const res = await ledgerRequest(app.app);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(creditLedgerResponseSchema.parse(res.body)).toEqual({ entries: LEDGER_ENTRIES });
    expect(app.ledger).toHaveBeenCalledWith(7, 50);
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.credits_ledger", outcome: "success", userId: 7, grantId: 1, detail: "limit 50",
    }));
    expect(JSON.stringify(app.events)).not.toMatch(/referral_request|credit_spend|plan_grant|-1|totalAvailable|monthlyAllowance/);
    expect((await ledgerRequest(app.app, "?limit=1")).status).toBe(200);
    expect(app.ledger).toHaveBeenLastCalledWith(7, 1);
    expect((await ledgerRequest(app.app, "?limit=100")).status).toBe(200);
    expect(app.ledger).toHaveBeenLastCalledWith(7, 100);
  });

  it("rejects an invalid limit or any role query with 400 and never calls the store", async () => {
    const app = makeApp();
    for (const query of ["?limit=0", "?limit=101", "?limit=abc", "?limit=1.5", "?limit=01", "?limit=10&role=referrer", "?role=referrer", "?role=job_seeker", "?extra=1"]) {
      const res = await ledgerRequest(app.app, query);
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: LEDGER_LIMIT_MESSAGE, code: "invalid_credit_ledger_limit"});
    }
    expect(app.ledger).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.credits_ledger", outcome: "denied" }));
  });

  it("answers 503 with the person's plain fallback when the store fails and records a failure", async () => {
    const app = makeApp({ ledgerError: new Error("Database unavailable") });
    const res = await ledgerRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: LEDGER_UNAVAILABLE, code: "credit_history_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.credits_ledger", outcome: "failure", userId: 7, grantId: 1 }));
  });
});

describe("agent credits auth refusals (D-443 (2), D-904)", () => {
  it("refuses revoked, expired, paused and over-cap grants as the existing routes do", async () => {
    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    expect((await summaryRequest(revoked.app)).status).toBe(401);
    expect((await ledgerRequest(revoked.app)).status).toBe(401);
    expect(revoked.summary).not.toHaveBeenCalled();
    expect(revoked.ledger).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) });
    expect((await summaryRequest(expired.app)).status).toBe(401);
    expect((await ledgerRequest(expired.app)).status).toBe(401);
    expect(expired.summary).not.toHaveBeenCalled();
    expect(expired.ledger).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const paused = makeApp({ paused: true });
    expect((await summaryRequest(paused.app)).status).toBe(403);
    expect((await ledgerRequest(paused.app)).status).toBe(403);
    expect(paused.summary).not.toHaveBeenCalled();
    expect(paused.ledger).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const capped = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) {
      expect((await summaryRequest(capped.app)).status).toBe(200);
    }
    const over = await summaryRequest(capped.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
  });
});

// D-443 (2), AGENT-ACT-card-validation: the agent credits read reconciles provider truth first
// (the same fail-open order the person's GET /api/credits/summary uses), so an agent polling
// right after the person finishes Chargebee's hosted card-validation page sees the unlocked card.
describe("GET /api/agent/v1/credits provider reconcile (D-443 (2), AGENT-ACT-card-validation)", () => {
  it("calls the card-validation reconcile once with the grant owner's id before reading the summary", async () => {
    const order: string[] = [];
    const reconcile = vi.fn(async (userId: number) => { order.push(`reconcile:${userId}`); return { checked: true, validated: true }; });
    const app = makeApp({ reconcile });
    app.summary.mockImplementation(async (userId: number) => { order.push(`summary:${userId}`); return { summary: RAW_SUMMARY, slots: SLOTS }; });
    const res = await summaryRequest(app.app);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ summary: { ...EXPECTED_SUMMARY, slots: SLOTS } });
    expect(order).toEqual(["reconcile:7", "summary:7"]);
    expect(reconcile).toHaveBeenCalledTimes(1);
    expect(reconcile).toHaveBeenCalledWith(7);
  });

  it("still answers 200 with the same summary when the reconcile throws (no 503)", async () => {
    const reconcile = vi.fn(async () => { throw new Error("chargebee down"); });
    const app = makeApp({ reconcile });
    const res = await summaryRequest(app.app);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ summary: { ...EXPECTED_SUMMARY, slots: SLOTS } });
    expect(reconcile).toHaveBeenCalledWith(7);
    expect(app.summary).toHaveBeenCalledWith(7);
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.credits_summary", outcome: "success", userId: 7, grantId: 1 }));
  });

  it("leaves the credits read unchanged when the card-validation dep is absent", async () => {
    const app = makeApp();
    const res = await summaryRequest(app.app);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ summary: { ...EXPECTED_SUMMARY, slots: SLOTS } });
    expect(app.reconcile).not.toHaveBeenCalled();
    expect(app.summary).toHaveBeenCalledWith(7);
  });

  it("never reconciles on the credits ledger route", async () => {
    const reconcile = vi.fn(async () => ({ checked: true, validated: true }));
    const app = makeApp({ reconcile });
    const res = await ledgerRequest(app.app);
    expect(res.status).toBe(200);
    expect(reconcile).not.toHaveBeenCalled();
  });
});
