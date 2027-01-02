// AGENT-ACT-referrer-impact-me (D-443 (2), D-610000): an agent acting for a verified referrer
// reads the grant owner's own private referral impact summary through the grant surface — the
// same verified-work-email check and `getPrivateReferrerImpactSummary` read model the person's
// GET /api/referrer-impact/me route and the `/referrer-home` "Your private record" card use,
// always on the grant owner's own id. Any live grant reads (read-only, no send scope), a verified
// work email is required exactly as the person route requires it (403 typed), and the audit event
// carries only the outcome — never the counts, repliedWithin3DaysPct or another account's row.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP, agentReferrerImpactMeResponseSchema } from "../shared/seekerAgents";
import { registerPrivateReferralRoutes, type PrivateReferralRouteDeps } from "./privateReferralRoutes";
import {
  registerSeekerAgentRoutes, resetAgentCallWindowsForTest,
  type GrantRow, type SeekerAgentRouteDeps,
} from "./seekerAgentRoutes";

const NOW = new Date("2026-12-30T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "d".repeat(64);
const READ = "/api/agent/v1/referrer-impact/me";
const PERSON_READ = "/api/referrer-impact/me";
const UNAVAILABLE = AGENT_ERROR.referrerImpactMeUnavailable;
const UNVERIFIED = AGENT_ERROR.referrerImpactMeUnverified;

type Summary = { reviewed: number; approved: number; introductions: number; interviews: number; offers: number; repliedWithin3DaysPct: number | null };

const EMPTY: Summary = { reviewed: 0, approved: 0, introductions: 0, interviews: 0, offers: 0, repliedWithin3DaysPct: null };
const POPULATED: Summary = { reviewed: 14, approved: 9, introductions: 6, interviews: 3, offers: 1, repliedWithin3DaysPct: 86 };

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "impact-me-bot", keyPrefix: "swa_dddd", canLookup: true, canDraft: true, canSend: false, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null }>;
  access: ReturnType<typeof vi.fn>;
  load: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  userId?: number;
  noDep?: boolean;
  summary?: Summary;
  loadError?: unknown;
  unverified?: boolean;
  accessError?: unknown;
} = {}): Harness {
  const userId = options.userId ?? 7;
  const events: Harness["events"] = [];
  const access = vi.fn(async (_userId: number) => {
    if (options.accessError) throw options.accessError;
    return options.unverified ? null : { workEmailDomain: "acme.com" };
  });
  const load = vi.fn(async (_userId: number) => {
    if (options.loadError) throw options.loadError;
    return options.summary ?? POPULATED;
  });
  const findGrantByKeyHash = vi.fn(async () => ("grant" in options ? options.grant : grantFor({ userId })));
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
    allowedUser: user => user === userId || user === 7,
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
    ...(options.noDep ? {} : {
      referrerImpactMe: {
        access: access as unknown as NonNullable<SeekerAgentRouteDeps["referrerImpactMe"]>["access"],
        load: load as unknown as NonNullable<SeekerAgentRouteDeps["referrerImpactMe"]>["load"],
      },
    }),
  });
  return { app, events, access, load, findGrantByKeyHash };
}

afterEach(() => { resetAgentCallWindowsForTest(); vi.unstubAllEnvs(); });

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const readRequest = (app: express.Express) => auth(request(app).get(READ));

describe("shared agent private impact summary contract (D-443 (2), D-610000)", () => {
  it("parses the exact { summary } shape strictly and has typed unverified and unavailable sentences", () => {
    expect(agentReferrerImpactMeResponseSchema.parse({ summary: EMPTY })).toEqual({ summary: EMPTY });
    expect(agentReferrerImpactMeResponseSchema.parse({ summary: POPULATED })).toEqual({ summary: POPULATED });
    expect(agentReferrerImpactMeResponseSchema.parse({ summary: { ...POPULATED, repliedWithin3DaysPct: 0 } }).summary.repliedWithin3DaysPct).toBe(0);
    expect(agentReferrerImpactMeResponseSchema.parse({ summary: { ...POPULATED, repliedWithin3DaysPct: 100 } }).summary.repliedWithin3DaysPct).toBe(100);

    // Extra fields, negatives, floats, a percentage above 100 or below 0 and a missing key are refused.
    expect(agentReferrerImpactMeResponseSchema.safeParse({ summary: POPULATED, extra: true }).success).toBe(false);
    expect(agentReferrerImpactMeResponseSchema.safeParse({ summary: { ...POPULATED, extra: 1 } }).success).toBe(false);
    expect(agentReferrerImpactMeResponseSchema.safeParse({ summary: { ...POPULATED, reviewed: -1 } }).success).toBe(false);
    expect(agentReferrerImpactMeResponseSchema.safeParse({ summary: { ...POPULATED, approved: 1.5 } }).success).toBe(false);
    expect(agentReferrerImpactMeResponseSchema.safeParse({ summary: { ...POPULATED, repliedWithin3DaysPct: 100.1 } }).success).toBe(false);
    expect(agentReferrerImpactMeResponseSchema.safeParse({ summary: { ...POPULATED, repliedWithin3DaysPct: -1 } }).success).toBe(false);
    const { offers: _missing, ...withoutOffers } = POPULATED;
    expect(agentReferrerImpactMeResponseSchema.safeParse({ summary: withoutOffers }).success).toBe(false);

    expect(UNVERIFIED).toBe("Verify your company email to view your private impact");
    expect(UNAVAILABLE).toBe("Your private referral impact is unavailable right now. Try again in a moment.");
  });
});

describe("agent private impact summary switches and unavailable store (D-443 (2), D-610000)", () => {
  it("answers 404 while the agent switch is off, before identity or store work", async () => {
    const off = makeApp({ enabled: false });
    const res = await readRequest(off.app);
    expect(res.status).toBe(404);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: "Not found", code: "not_found"});
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.access).not.toHaveBeenCalled();
    expect(off.load).not.toHaveBeenCalled();
    expect(off.events).toEqual([]);
  });

  it("answers 503 with the typed sentence when the dep is not wired and records a failure", async () => {
    const app = makeApp({ noDep: true });
    const res = await readRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: UNAVAILABLE, code: "referrer_impact_me_unavailable"});
    expect(app.access).not.toHaveBeenCalled();
    expect(app.load).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_impact_me_read", outcome: "failure", userId: 7, grantId: 1 }));
  });

  it("answers 403 with the person route's own sentence when the person has no verified work email and never calls the store", async () => {
    const app = makeApp({ unverified: true });
    const res = await readRequest(app.app);
    expect(res.status).toBe(403);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: UNVERIFIED, code: "referrer_impact_me_unverified"});
    expect(app.access).toHaveBeenCalledExactlyOnceWith(7);
    expect(app.load).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_impact_me_read", outcome: "denied", userId: 7, grantId: 1 }));
  });

  it("answers 503 with the typed sentence when the summary store fails and records a failure", async () => {
    const app = makeApp({ loadError: new Error("Database unavailable") });
    const res = await readRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: UNAVAILABLE, code: "referrer_impact_me_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_impact_me_read", outcome: "failure", userId: 7, grantId: 1 }));
  });

  it("answers 503 with the typed sentence when the verified-work-email check throws and never calls the store", async () => {
    const app = makeApp({ accessError: new Error("Database unavailable") });
    const res = await readRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: UNAVAILABLE, code: "referrer_impact_me_unavailable"});
    expect(app.load).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_impact_me_read", outcome: "failure", userId: 7, grantId: 1 }));
  });
});

describe("GET /api/agent/v1/referrer-impact/me (D-443 (2), D-610000)", () => {
  it("lets any live grant read only the grant owner's own summary, no-store, with the person route's exact payload", async () => {
    for (const grant of [
      grantFor({ canLookup: true, canDraft: false, canSend: false }),
      grantFor({ canLookup: false, canDraft: true, canSend: false }),
      grantFor({ canLookup: true, canDraft: true, canSend: false }),
      grantFor({ canSend: true }),
    ]) {
      resetAgentCallWindowsForTest();
      const app = makeApp({ grant });
      const res = await readRequest(app.app);
      expect(res.status).toBe(200);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(res.body).toEqual({ summary: POPULATED });
      expect(agentReferrerImpactMeResponseSchema.parse(res.body)).toEqual({ summary: POPULATED });
      expect(app.access).toHaveBeenCalledExactlyOnceWith(7);
      expect(app.load).toHaveBeenCalledExactlyOnceWith(grant.userId);
      expect(app.events).toContainEqual(expect.objectContaining({
        action: "agent.referrer_impact_me_read", outcome: "success", userId: 7, grantId: 1,
      }));
      expect(JSON.stringify(app.events)).not.toMatch(/reviewed|approved|introductions|interviews|offers|repliedWithin3DaysPct|acme\.com/);
    }
  });

  it("carries the empty summary as a valid 200 and refuses a malformed summary with extra fields", async () => {
    const empty = makeApp({ summary: EMPTY });
    const emptyRes = await readRequest(empty.app);
    expect(emptyRes.status).toBe(200);
    expect(emptyRes.headers["cache-control"]).toBe("private, no-store");
    expect(emptyRes.body).toEqual({ summary: EMPTY });
    expect(empty.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_impact_me_read", outcome: "success", userId: 7, grantId: 1 }));

    resetAgentCallWindowsForTest();
    const extra = makeApp({ summary: { ...POPULATED, extra: "never echoed" } as Summary });
    const extraRes = await readRequest(extra.app);
    expect(extraRes.status).toBe(503);
    expect(extraRes.body).toEqual({ error: UNAVAILABLE, code: "referrer_impact_me_unavailable"});
    expect(JSON.stringify(extraRes.body)).not.toContain("never echoed");
  });

  it("always reads the grant owner's own id, ignores query params and never reaches another account", async () => {
    const app = makeApp({ userId: 9, grant: grantFor({ userId: 9 }) });
    const res = await auth(request(app.app).get(`${READ}?userId=7&summary=1`));
    expect(res.status).toBe(200);
    expect(app.access).toHaveBeenCalledExactlyOnceWith(9);
    expect(app.load).toHaveBeenCalledExactlyOnceWith(9);
    expect(app.load).not.toHaveBeenCalledWith(7);
  });

  it("answers 503 typed when the store returns a malformed summary shape", async () => {
    const app = makeApp({ summary: { ...POPULATED, offers: -1 } });
    const res = await readRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: UNAVAILABLE, code: "referrer_impact_me_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_impact_me_read", outcome: "failure", userId: 7, grantId: 1 }));
  });

  it("adds no write route beside the read", async () => {
    const app = makeApp();
    for (const method of ["post", "put", "delete"] as const) {
      const res = await auth((request(app.app) as unknown as Record<string, (path: string) => request.Test>)[method](READ));
      expect(res.status).toBe(404);
    }
    expect(app.load).not.toHaveBeenCalled();
  });
});

describe("agent private impact summary auth refusals (D-443 (2), D-610000)", () => {
  it("refuses a missing or invalid key, a revoked or expired grant and a paused seeker as the other routes do", async () => {
    const missing = makeApp({ grant: undefined });
    expect((await readRequest(missing.app)).status).toBe(401);
    expect(missing.load).not.toHaveBeenCalled();

    const bad = makeApp();
    expect((await request(bad.app).get(READ).set("Authorization", "Bearer nope")).status).toBe(401);
    expect(bad.load).not.toHaveBeenCalled();

    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    expect((await readRequest(revoked.app)).status).toBe(401);
    expect(revoked.load).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) });
    expect((await readRequest(expired.app)).status).toBe(401);
    expect(expired.load).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const paused = makeApp({ paused: true });
    expect((await readRequest(paused.app)).status).toBe(403);
    expect(paused.load).not.toHaveBeenCalled();
  });

  it("answers 429 with the plain rate sentence once the grant's hourly call cap is spent", async () => {
    const app = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) expect((await readRequest(app.app)).status).toBe(200);
    const over = await readRequest(app.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
  });

  it("applies the 30-per-minute route limiter with Retry-After beside the per-grant cap", async () => {
    const app = makeApp();
    let nextId = 100;
    app.findGrantByKeyHash.mockImplementation(async () => grantFor({ id: nextId++ }));
    for (let i = 0; i < 30; i += 1) expect((await readRequest(app.app)).status).toBe(200);
    const over = await readRequest(app.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
    expect(over.headers["retry-after"]).toBeDefined();
  });
});

describe("the person's private impact route stays session-only and unchanged (D-443 (2), D-610000)", () => {
  it("answers an agent Bearer 401 on /api/referrer-impact/me while the grant route serves the same { summary } on the same store", async () => {
    const events: Harness["events"] = [];
    const getPrivateReferrerImpactSummary = vi.fn(async (_userId: number) => POPULATED);
    const findGrantByKeyHash = vi.fn(async () => grantFor());
    const store = {
      findGrantByKeyHash,
      touchLastUsed: async () => undefined,
      isPaused: async () => false,
      recordEvent: async (input: Harness["events"][number]) => { events.push(input); },
    } as unknown as SeekerAgentRouteDeps["store"];
    const app = express();
    app.use(express.json());
    registerPrivateReferralRoutes(app, {
      resolveIdentity: async (req: express.Request) => req.header("x-session") === "member" ? { account: { id: 7 } } : undefined,
      getPrivateReferrerImpactSummary,
    } as unknown as PrivateReferralRouteDeps);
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
      referrerImpactMe: {
        access: (async () => ({ workEmailDomain: "acme.com" })) as unknown as NonNullable<SeekerAgentRouteDeps["referrerImpactMe"]>["access"],
        load: getPrivateReferrerImpactSummary as unknown as NonNullable<SeekerAgentRouteDeps["referrerImpactMe"]>["load"],
      },
    });

    const personWithAgentKey = await auth(request(app).get(PERSON_READ));
    expect(personWithAgentKey.status).toBe(401);
    expect(personWithAgentKey.body).toEqual({ error: "Sign in with your company email to view private impact" });
    expect(getPrivateReferrerImpactSummary).not.toHaveBeenCalled();

    const personWithSession = await request(app).get(PERSON_READ).set("x-session", "member");
    expect(personWithSession.status).toBe(200);
    expect(personWithSession.headers["cache-control"]).toBe("private, no-store");
    expect(personWithSession.body).toEqual({ summary: POPULATED });
    expect(getPrivateReferrerImpactSummary).toHaveBeenCalledExactlyOnceWith(7);

    const agentWithoutKey = await request(app).get(READ).set("x-session", "member");
    expect(agentWithoutKey.status).toBe(401);

    const agentWithKey = await readRequest(app);
    expect(agentWithKey.status).toBe(200);
    expect(agentWithKey.body).toEqual(personWithSession.body);
    expect(events).toContainEqual(expect.objectContaining({ action: "agent.referrer_impact_me_read", outcome: "success", userId: 7, grantId: 1 }));
    expect(JSON.stringify(events)).not.toMatch(/reviewed|approved|introductions|interviews|offers|repliedWithin3DaysPct|acme\.com/);
  });
});
