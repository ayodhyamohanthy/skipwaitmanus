// AGENT-ACT-trust-score (D-443 (2)): an agent acting for a seeker reads the grant owner's own
// private referral score through the same two-sided scoring service, canonical person, bands and
// checks the person's own /api/trust/score-summary route uses. Any live grant reads the grant
// owner's own seeker block only, never the referrer block, never another person's score; nothing
// is sent, spent or recomputed; the audit detail never records a score, ratio, check or summary.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP, agentTrustScoreResponseSchema } from "../shared/seekerAgents";
import {
  registerSeekerAgentRoutes, resetAgentCallWindowsForTest,
  type GrantRow, type SeekerAgentRouteDeps,
} from "./seekerAgentRoutes";
import type { TwoSidedScoringSummaryResult } from "./twoSidedScoringService";

const NOW = new Date("2026-12-21T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "d".repeat(64);

const SEEKER_BLOCK = {
  decidedRequests: 6,
  waitingRequests: 1,
  confirmedReferrals: 4,
  corroboratedInterviews: 2,
  interviewYieldPct: 50,
  requestsPerInterview: 3,
  referralAcceptancePct: 80,
  ratioLabel: "CANARY-RATIO-LABEL",
  score: 73,
  band: "strong_signal" as const,
  checks: ["weak_pitch_readiness" as const],
  summary: "CANARY-SUMMARY-TEXT",
};
const REFERRER_CANARY = {
  confirmedReferrals: 9,
  corroboratedInterviews: 9,
  interviewYieldPct: 100,
  score: 99,
  band: "standout",
  checks: [],
  summary: "REFERRER-CANARY-TEXT",
};

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "hunt-bot", keyPrefix: "swa_dddd", canLookup: true, canDraft: true, canSend: false, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null }>;
  getScoreSummary: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | null;
  paused?: boolean;
  trustScoreDep?: false;
  trustScoreEnabled?: boolean;
  allowedUser?: (userId: number) => boolean;
  summaryResult?: TwoSidedScoringSummaryResult;
  summaryError?: unknown;
} = {}): Harness {
  const events: Harness["events"] = [];
  const getScoreSummary = vi.fn(async (_userId: number): Promise<TwoSidedScoringSummaryResult> => {
    if (options.summaryError) throw options.summaryError;
    return options.summaryResult ?? {
      ok: true,
      summary: {
        referrer: REFERRER_CANARY as never,
        seeker: SEEKER_BLOCK,
      },
    };
  });
  const findGrantByKeyHash = vi.fn(async () => ("grant" in options ? (options.grant ?? undefined) : grantFor()));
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
    allowedUser: options.allowedUser ?? (userId => userId === 7),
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
    trustScoreEnabled: () => options.trustScoreEnabled ?? true,
    ...(options.trustScoreDep === false ? {} : {
      trustScore: {
        getScoreSummary: getScoreSummary as unknown as NonNullable<SeekerAgentRouteDeps["trustScore"]>["getScoreSummary"],
      },
    }),
  });
  return { app, events, getScoreSummary, findGrantByKeyHash };
}

afterEach(() => resetAgentCallWindowsForTest());

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const trustScoreRequest = (app: express.Express) => auth(request(app).get("/api/agent/v1/trust-score"));

describe("shared agent trust-score schema (D-443 (2))", () => {
  it("accepts only the enabled flag and the private seeker block, never a referrer block or extra key", () => {
    const valid = { enabled: true, seeker: SEEKER_BLOCK };
    expect(agentTrustScoreResponseSchema.parse(valid)).toEqual(valid);
    expect(agentTrustScoreResponseSchema.parse({ enabled: false, seeker: null })).toEqual({ enabled: false, seeker: null });
    expect(agentTrustScoreResponseSchema.safeParse({ enabled: true, seeker: SEEKER_BLOCK, referrer: REFERRER_CANARY }).success).toBe(false);
    expect(agentTrustScoreResponseSchema.safeParse({ enabled: true, seeker: { ...SEEKER_BLOCK, userId: 7 } }).success).toBe(false);
    expect(agentTrustScoreResponseSchema.safeParse({ seeker: SEEKER_BLOCK }).success).toBe(false);
  });
});

describe("agent trust-score switches (D-443 (2))", () => {
  it("answers 404 while the agent switch is off, before identity or store work", async () => {
    const app = makeApp({ enabled: false });
    const res = await trustScoreRequest(app.app);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Not found", code: "not_found"});
    expect(app.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(app.getScoreSummary).not.toHaveBeenCalled();
    expect(app.events).toHaveLength(0);
  });

  it("answers 404 while trust scoring is off, before auth or any score read", async () => {
    const app = makeApp({ trustScoreEnabled: false });
    const res = await trustScoreRequest(app.app);
    expect(res.status).toBe(404);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: "Not found", code: "not_found"});
    expect(app.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(app.getScoreSummary).not.toHaveBeenCalled();
    expect(app.events).toHaveLength(0);
  });

  it("answers 503 with Retry-After when the scoring dep is not wired, and records a failure", async () => {
    const app = makeApp({ trustScoreDep: false });
    const res = await trustScoreRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.headers["retry-after"]).toBe("60");
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: AGENT_ERROR.trustScoreUnavailable, code: "trust_score_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.trust_score_read", outcome: "failure", userId: 7, grantId: 1,
    }));
  });
});

describe("GET /api/agent/v1/trust-score (D-443 (2))", () => {
  it("lets any live grant read only the grant owner's own seeker score block", async () => {
    const app = makeApp({ grant: grantFor({ canLookup: false, canDraft: false, canSend: false }) });
    const res = await trustScoreRequest(app.app);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ enabled: true, seeker: SEEKER_BLOCK });
    expect(res.body).not.toHaveProperty("referrer");
    expect(JSON.stringify(res.body)).not.toContain("REFERRER-CANARY-TEXT");
    expect(agentTrustScoreResponseSchema.parse(res.body)).toEqual({ enabled: true, seeker: SEEKER_BLOCK });
    expect(app.getScoreSummary).toHaveBeenCalledWith(7);
    expect(app.getScoreSummary).toHaveBeenCalledTimes(1);
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.trust_score_read", outcome: "success", userId: 7, grantId: 1,
    }));
    expect(JSON.stringify(app.events)).not.toMatch(/CANARY|73|strong_signal|weak_pitch_readiness|REFERRER/);
  });

  it("reads the grant owner's own score, never the session identity's or another person's", async () => {
    const app = makeApp({ grant: grantFor({ userId: 8 }), allowedUser: userId => userId === 8 });
    const res = await trustScoreRequest(app.app);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ enabled: true, seeker: SEEKER_BLOCK });
    expect(app.getScoreSummary).toHaveBeenCalledWith(8);
    expect(app.getScoreSummary).not.toHaveBeenCalledWith(7);
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.trust_score_read", outcome: "success", userId: 8, grantId: 1,
    }));
  });

  it("lets a send-scope grant read the same route and response (no send, draft or scope needed)", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }) });
    const res = await trustScoreRequest(app.app);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ enabled: true, seeker: SEEKER_BLOCK });
    expect(app.getScoreSummary).toHaveBeenCalledWith(7);
  });

  it("answers 404 with the typed message when the account has no score summary and records a denial", async () => {
    const app = makeApp({ summaryResult: { ok: false, error: "not_available" } });
    const res = await trustScoreRequest(app.app);
    expect(res.status).toBe(404);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: AGENT_ERROR.trustScoreNotAvailable, code: "trust_score_not_available"});
    expect(app.getScoreSummary).toHaveBeenCalledWith(7);
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.trust_score_read", outcome: "denied", userId: 7, grantId: 1,
    }));
  });

  it("answers 503 with Retry-After when the scoring store fails and records a failure", async () => {
    const app = makeApp({ summaryError: new Error("Two-sided scoring storage is unavailable") });
    const res = await trustScoreRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.headers["retry-after"]).toBe("60");
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: AGENT_ERROR.trustScoreUnavailable, code: "trust_score_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.trust_score_read", outcome: "failure", userId: 7, grantId: 1,
    }));
    expect(JSON.stringify(app.events)).not.toMatch(/CANARY|73|strong_signal|weak_pitch_readiness|REFERRER/);
  });

  it("answers 429 with the shared rate-limit error after the per-grant call cap", async () => {
    const app = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) {
      expect((await trustScoreRequest(app.app)).status).toBe(200);
    }
    const over = await trustScoreRequest(app.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
    expect(app.getScoreSummary).toHaveBeenCalledTimes(AGENT_HOURLY_CALL_CAP);
  });
});

describe("agent trust-score auth refusals (D-443 (2))", () => {
  it("refuses a bad, revoked or paused grant without reading the score", async () => {
    const bad = makeApp({ grant: null });
    expect((await trustScoreRequest(bad.app)).status).toBe(401);
    expect(bad.getScoreSummary).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    expect((await trustScoreRequest(revoked.app)).status).toBe(401);
    expect(revoked.getScoreSummary).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const paused = makeApp({ paused: true });
    expect((await trustScoreRequest(paused.app)).status).toBe(403);
    expect(paused.getScoreSummary).not.toHaveBeenCalled();
  });
});
