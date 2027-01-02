// AGENT-ACT-supply-rewards (D-443 (2)): an agent acting for a seeker reads the grant owner's own
// referral-reward summary through the same store and switch the person's /api/supply-rewards/me
// route uses. The route is read-only, fixed to the grant owner's user id, returns only the seven
// aggregate fields and records one audit event with an outcome only.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP, agentSupplyRewardsResponseSchema } from "../shared/seekerAgents";
import {
  registerSeekerAgentRoutes, resetAgentCallWindowsForTest,
  type GrantRow, type SeekerAgentRouteDeps,
} from "./seekerAgentRoutes";

const NOW = new Date("2026-12-20T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "c".repeat(64);
const SUMMARY_UNAVAILABLE = "We could not load your referral rewards right now. Try again in a moment.";

const SUMMARY = {
  verifiedReferrersBroughtIn: 9137,
  pendingFirstDecisionCount: 8213,
  peopleHelpedByThem: 7429,
  activeRewardRequestsRemaining: 6911,
  nextExpiresAt: "2027-01-15T00:00:00.000Z",
  monthlyCompaniesUnlocked: 2,
  monthlyCompaniesCap: 3 as const,
};
const SUMMARY_FIELDS = [
  "verifiedReferrersBroughtIn",
  "pendingFirstDecisionCount",
  "peopleHelpedByThem",
  "activeRewardRequestsRemaining",
  "nextExpiresAt",
  "monthlyCompaniesUnlocked",
  "monthlyCompaniesCap",
];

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
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  supplyRewardsOn?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  supplyRewardsDep?: false;
  summaryResult?: typeof SUMMARY;
  summaryError?: unknown;
} = {}): Harness {
  const events: Harness["events"] = [];
  const summary = vi.fn(async (_userId: number) => {
    if (options.summaryError) throw options.summaryError;
    return options.summaryResult ?? SUMMARY;
  });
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
    ...(options.supplyRewardsDep === false ? {} : {
      supplyRewards: {
        enabled: () => options.supplyRewardsOn ?? true,
        summary: summary as unknown as NonNullable<SeekerAgentRouteDeps["supplyRewards"]>["summary"],
      },
    }),
  });
  return { app, events, summary, findGrantByKeyHash };
}

afterEach(() => resetAgentCallWindowsForTest());

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const supplyRewardsRequest = (app: express.Express) => auth(request(app).get("/api/agent/v1/supply-rewards"));

describe("shared agent supply rewards schema (D-443 (2))", () => {
  it("accepts only the seven aggregate summary fields and rejects extra fields", () => {
    expect(agentSupplyRewardsResponseSchema.parse({ summary: SUMMARY })).toEqual({ summary: SUMMARY });
    expect(Object.keys(SUMMARY).sort()).toEqual([...SUMMARY_FIELDS].sort());
    expect(agentSupplyRewardsResponseSchema.safeParse({ summary: { ...SUMMARY, userId: 7 } }).success).toBe(false);
    expect(agentSupplyRewardsResponseSchema.safeParse({ summary: { ...SUMMARY, invitations: [] } }).success).toBe(false);
    expect(agentSupplyRewardsResponseSchema.safeParse({ summary: SUMMARY, extra: true }).success).toBe(false);
    expect(agentSupplyRewardsResponseSchema.safeParse({ summary: { ...SUMMARY, activeRewardRequestsRemaining: 0 } }).success).toBe(false);
  });

  it("publishes the typed store-unavailable sentence", () => {
    expect(AGENT_ERROR.supplyRewardsUnavailable).toBe(SUMMARY_UNAVAILABLE);
  });
});

describe("agent supply rewards switches and unavailable store (D-443 (2))", () => {
  it("answers 404 while the agent switch is off, before identity or store work", async () => {
    const off = makeApp({ enabled: false });
    const res = await supplyRewardsRequest(off.app);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Not found", code: "not_found"});
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.summary).not.toHaveBeenCalled();
  });

  it("answers 404 when the supply-reward switch is off before identity or any store call", async () => {
    const off = makeApp({ supplyRewardsOn: false });
    const res = await supplyRewardsRequest(off.app);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Supply rewards are not available yet", code: "supply_rewards_unavailable"});
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.summary).not.toHaveBeenCalled();
    const anonymous = await request(off.app).get("/api/agent/v1/supply-rewards");
    expect(anonymous.status).toBe(404);
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
  });

  it("answers 503 with the typed sentence when the dep is not wired", async () => {
    const app = makeApp({ supplyRewardsDep: false });
    const res = await supplyRewardsRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: SUMMARY_UNAVAILABLE, code: "supply_rewards_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.supply_rewards_read", outcome: "failure", userId: 7, grantId: 1,
    }));
  });
});

describe("GET /api/agent/v1/supply-rewards (D-443 (2))", () => {
  it.each([
    ["lookup-only", { canLookup: true, canDraft: false, canSend: false }],
    ["draft-only", { canLookup: false, canDraft: true, canSend: false }],
    ["send", { canLookup: false, canDraft: false, canSend: true }],
  ])("lets a %s grant read the grant owner's own aggregate summary", async (_label, grant) => {
    const app = makeApp({ grant: grantFor(grant) });
    const res = await supplyRewardsRequest(app.app);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(agentSupplyRewardsResponseSchema.parse(res.body)).toEqual({ summary: SUMMARY });
    expect(Object.keys(res.body.summary).sort()).toEqual([...SUMMARY_FIELDS].sort());
    expect(app.summary).toHaveBeenCalledWith(7);
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.supply_rewards_read", outcome: "success", userId: 7, grantId: 1,
    }));
    expect(app.events.every(event => event.detail === undefined)).toBe(true);
    expect(JSON.stringify(app.events)).not.toMatch(/9137|8213|7429|6911|verifiedReferrersBroughtIn|pendingFirstDecisionCount|peopleHelpedByThem|activeRewardRequestsRemaining|nextExpiresAt|monthlyCompanies|invitation|employee/);
  });

  it("always calls the store with the grant owner's own user id", async () => {
    const app = makeApp({ grant: grantFor({ userId: 99 }) });
    const res = await supplyRewardsRequest(app.app);
    expect(res.status).toBe(200);
    expect(app.summary).toHaveBeenCalledTimes(1);
    expect(app.summary).toHaveBeenCalledWith(99);
    expect(app.summary).not.toHaveBeenCalledWith(7);
  });

  it("answers 503 with the typed sentence when the store fails and records a failure", async () => {
    const app = makeApp({ summaryError: new Error("Database unavailable") });
    const res = await supplyRewardsRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: SUMMARY_UNAVAILABLE, code: "supply_rewards_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.supply_rewards_read", outcome: "failure", userId: 7, grantId: 1,
    }));
    expect(app.events.every(event => event.detail === undefined)).toBe(true);
  });
});

describe("agent supply rewards auth refusals (D-443 (2))", () => {
  it("refuses missing, invalid, revoked, expired and paused grants and caps calls like the existing routes", async () => {
    const app = makeApp();
    const missing = await request(app.app).get("/api/agent/v1/supply-rewards");
    expect(missing.status).toBe(401);
    expect(missing.body).toEqual({ error: AGENT_ERROR.badKey, code: "bad_key"});
    expect(app.summary).not.toHaveBeenCalled();

    const invalid = makeApp({ grant: undefined });
    const invalidRes = await supplyRewardsRequest(invalid.app);
    expect(invalidRes.status).toBe(401);
    expect(invalidRes.body).toEqual({ error: AGENT_ERROR.badKey, code: "unknown_key"});
    expect(invalid.summary).not.toHaveBeenCalled();

    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    expect((await supplyRewardsRequest(revoked.app)).status).toBe(401);
    expect(revoked.summary).not.toHaveBeenCalled();

    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) });
    expect((await supplyRewardsRequest(expired.app)).status).toBe(401);
    expect(expired.summary).not.toHaveBeenCalled();

    const paused = makeApp({ paused: true });
    expect((await supplyRewardsRequest(paused.app)).status).toBe(403);
    expect(paused.summary).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const capped = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) {
      expect((await supplyRewardsRequest(capped.app)).status).toBe(200);
    }
    const over = await supplyRewardsRequest(capped.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
  });

  it("applies a route-level 60-per-minute limiter with the typed 429", async () => {
    const app = makeApp();
    for (let i = 0; i < 60; i += 1) {
      expect((await request(app.app).get("/api/agent/v1/supply-rewards")).status).toBe(401);
    }
    const limited = await request(app.app).get("/api/agent/v1/supply-rewards");
    expect(limited.status).toBe(429);
    expect(limited.headers["cache-control"]).toBe("private, no-store");
    expect(limited.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
  });
});
