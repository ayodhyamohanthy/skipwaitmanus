// AGENT-ACT-best-bets (D-443 (2), D-1007): an agent acting for a seeker reads the grant owner's own
// deterministic best bets through the same getBestBets ranking and strict response the person's
// /api/best-bets route returns. Any live grant may read the grant owner's own list; no filters, no
// charge, no credit movement. Every call records one audit event whose detail carries at most the
// bet count, never a title, company, location, URL, reason or profile field.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP } from "../shared/seekerAgents";
import { bestBetsResponseSchema, type BestBetsResponse } from "../shared/bestBets";
import { registerSeekerAgentRoutes, resetAgentCallWindowsForTest, type GrantRow, type SeekerAgentRouteDeps } from "./seekerAgentRoutes";

const NOW = new Date("2026-12-21T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "c".repeat(64);

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "hunt-bot", keyPrefix: "swa_cccc", canLookup: true, canDraft: true, canSend: false, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

const BETS = [
  {
    jobId: 101,
    title: "Senior Backend Engineer",
    companyName: "Stripe",
    companySlug: "stripe",
    location: "Bengaluru, India",
    workMode: "hybrid" as const,
    applyUrl: "https://jobs.example/stripe/101",
    reason: "Matches your title, function and city · a verified employee can see requests",
    canReferNow: true,
  },
];
const FULL: BestBetsResponse = { profilePrompt: false, bets: BETS };
const PROFILE_PROMPT: BestBetsResponse = { profilePrompt: true, bets: [] };
const EMPTY: BestBetsResponse = { profilePrompt: false, bets: [] };

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null }>;
  load: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  bestBetsEnabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  bestBetsDep?: false;
  loadResult?: BestBetsResponse;
  loadError?: unknown;
} = {}): Harness {
  const events: Harness["events"] = [];
  const load = vi.fn(async (_userId: number) => {
    if (options.loadError) throw options.loadError;
    return options.loadResult ?? FULL;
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
    ...(options.bestBetsDep === false ? {} : {
      bestBets: {
        enabled: () => options.bestBetsEnabled ?? true,
        load: load as unknown as NonNullable<SeekerAgentRouteDeps["bestBets"]>["load"],
      },
    }),
  });
  return { app, events, load, findGrantByKeyHash };
}

afterEach(() => resetAgentCallWindowsForTest());

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const bestBetsRequest = (app: express.Express, query = "") => auth(request(app).get(`/api/agent/v1/best-bets${query}`));

describe("shared agent best-bets errors (D-443 (2), D-1007)", () => {
  it("exposes the query and unavailable sentences", () => {
    expect(AGENT_ERROR.bestBetsQuery).toBe("Best bets takes no filters.");
    expect(AGENT_ERROR.bestBetsUnavailable).toBe("We could not load your best bets. Try again.");
  });
});

describe("GET /api/agent/v1/best-bets switches and unavailable store (D-443 (2), D-1007)", () => {
  it("answers 404 while the agent switch is off, before identity or store work", async () => {
    const off = makeApp({ enabled: false });
    const res = await bestBetsRequest(off.app);
    expect(res.status).toBe(404);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.load).not.toHaveBeenCalled();
  });

  it("answers 404 while the best-bets switch is off, before identity or store work", async () => {
    const off = makeApp({ bestBetsEnabled: false });
    const res = await bestBetsRequest(off.app);
    expect(res.status).toBe(404);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.load).not.toHaveBeenCalled();
  });

  it("answers 503 with the typed sentence when the dep is not wired and records a failure", async () => {
    const app = makeApp({ bestBetsDep: false });
    const res = await bestBetsRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: AGENT_ERROR.bestBetsUnavailable, code: "best_bets_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.best_bets_read", outcome: "failure" }));
  });
});

describe("GET /api/agent/v1/best-bets (D-443 (2), D-1007)", () => {
  it("lets any live grant read only its own best bets with the strict response and no-store", async () => {
    const app = makeApp({ grant: grantFor({ canLookup: true, canDraft: false, canSend: false }) });
    const res = await bestBetsRequest(app.app);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(bestBetsResponseSchema.parse(res.body)).toEqual(FULL);
    expect(app.load).toHaveBeenCalledTimes(1);
    expect(app.load).toHaveBeenCalledWith(7);
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.best_bets_read", outcome: "success", userId: 7, grantId: 1, detail: "bets 1",
    }));
    expect(JSON.stringify(app.events)).not.toMatch(/Senior Backend Engineer|Stripe|stripe|Bengaluru|jobs\.example|Matches your/);
  });

  it("passes through the profile prompt for a profile-less seeker and an honest empty list", async () => {
    const prompt = makeApp({ loadResult: PROFILE_PROMPT });
    const promptRes = await bestBetsRequest(prompt.app);
    expect(promptRes.status).toBe(200);
    expect(promptRes.body).toEqual(PROFILE_PROMPT);
    expect(prompt.events).toContainEqual(expect.objectContaining({ action: "agent.best_bets_read", outcome: "success", detail: "bets 0" }));

    resetAgentCallWindowsForTest();
    const empty = makeApp({ loadResult: EMPTY });
    const emptyRes = await bestBetsRequest(empty.app);
    expect(emptyRes.status).toBe(200);
    expect(emptyRes.body).toEqual(EMPTY);
  });

  it("rejects any query parameter with 400 without loading", async () => {
    const app = makeApp();
    for (const query of ["?limit=5", "?q=engineer", "?role=referrer", "?extra=1", "?a=1&a=2"]) {
      const res = await bestBetsRequest(app.app, query);
      expect(res.status).toBe(400);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(res.body).toEqual({ error: AGENT_ERROR.bestBetsQuery, code: "best_bets_query"});
    }
    expect(app.load).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.best_bets_read", outcome: "denied" }));
  });

  it("answers 503 with the typed sentence when the loader fails and records a failure", async () => {
    const app = makeApp({ loadError: new Error("Database unavailable") });
    const res = await bestBetsRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: AGENT_ERROR.bestBetsUnavailable, code: "best_bets_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.best_bets_read", outcome: "failure", userId: 7, grantId: 1 }));
  });
});

describe("agent best-bets auth refusals (D-443 (2), D-1007)", () => {
  it("refuses missing, invalid, revoked, expired, paused and over-cap grants as the existing routes do", async () => {
    const missing = makeApp({ grant: undefined });
    expect((await bestBetsRequest(missing.app)).status).toBe(401);
    expect(missing.load).not.toHaveBeenCalled();

    const badKey = makeApp();
    const badRes = await request(badKey.app).get("/api/agent/v1/best-bets").set("Authorization", "Bearer not-a-key");
    expect(badRes.status).toBe(401);
    expect(badRes.body).toEqual({ error: AGENT_ERROR.badKey, code: "bad_key"});
    expect(badKey.load).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    expect((await bestBetsRequest(revoked.app)).status).toBe(401);
    expect(revoked.load).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) });
    expect((await bestBetsRequest(expired.app)).status).toBe(401);
    expect(expired.load).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const paused = makeApp({ paused: true });
    expect((await bestBetsRequest(paused.app)).status).toBe(403);
    expect(paused.load).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const capped = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) expect((await bestBetsRequest(capped.app)).status).toBe(200);
    const over = await bestBetsRequest(capped.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
  });

  it("applies the 30-per-minute route limiter with Retry-After beside the per-grant cap", async () => {
    const app = makeApp();
    let nextId = 100;
    app.findGrantByKeyHash.mockImplementation(async () => grantFor({ id: nextId++ }));
    for (let i = 0; i < 30; i += 1) expect((await bestBetsRequest(app.app)).status).toBe(200);
    const over = await bestBetsRequest(app.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
    expect(over.headers["retry-after"]).toBeDefined();
  });
});
