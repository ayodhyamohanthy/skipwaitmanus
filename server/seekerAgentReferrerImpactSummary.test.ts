// AGENT-ACT-referrer-impact-summary (D-443 (2), D-560000): an agent acting for a signed-in
// referrer reads the grant owner's own private impact summary through the grant surface — the
// same verified-work-email check and `getReferrerImpactSummary` / `summarizeReferrerImpact` read
// model the person's GET /api/referrer/impact-summary route and `/referrer/impact` page use,
// always on the grant owner's own id. Any live grant reads; no scope is needed, it is read-only,
// and the audit event carries only the outcome — never counts, unread messages, credits
// remaining, recent accepted ids, company domains or dates, or another account's row.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AGENT_ERROR, AGENT_HOURLY_CALL_CAP, agentReferrerImpactSummaryResponseSchema,
} from "../shared/seekerAgents";
import { summarizeReferrerImpact, type ReferrerImpactSource, type ReferrerImpactSummary } from "./db";
import { registerPrivateReferralRoutes } from "./privateReferralRoutes";
import {
  registerSeekerAgentRoutes, resetAgentCallWindowsForTest,
  type GrantRow, type SeekerAgentRouteDeps,
} from "./seekerAgentRoutes";

const NOW = new Date("2026-12-30T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "9".repeat(64);
const READ = "/api/agent/v1/referrer/impact-summary";
const PERSON_READ = "/api/referrer/impact-summary";
const UNAVAILABLE = AGENT_ERROR.referrerImpactUnavailable;
const UNVERIFIED = AGENT_ERROR.referrerImpactUnverified;
const ACTION = "agent.referrer_impact_summary_read";

const EMPTY: ReferrerImpactSummary = summarizeReferrerImpact({
  requests: [], milestones: [], threadedRequestIds: [], unreadMessageCount: 0, creditsRemaining: 0,
});

const POPULATED_SOURCE: ReferrerImpactSource = {
  requests: [
    { id: 11, status: "approved", companyDomain: "acme.com", updatedAt: new Date("2026-12-20T10:00:00.000Z") },
    { id: 12, status: "intro_made", companyDomain: "globex.io", updatedAt: new Date("2026-12-21T10:00:00.000Z") },
    { id: 13, status: "interview", companyDomain: "initech.com", updatedAt: new Date("2026-12-22T10:00:00.000Z") },
    { id: 14, status: "offer", companyDomain: "hooli.com", updatedAt: new Date("2026-12-23T10:00:00.000Z") },
    { id: 15, status: "closed", companyDomain: "umbrella.org", updatedAt: new Date("2026-12-24T10:00:00.000Z") },
    { id: 16, status: "approved", companyDomain: "stark.com", updatedAt: new Date("2026-12-25T10:00:00.000Z") },
    { id: 17, status: "pending", companyDomain: "wayne.com", updatedAt: new Date("2026-12-26T10:00:00.000Z") },
    { id: 18, status: "pending", companyDomain: "cyberdyne.com", updatedAt: new Date("2026-12-27T10:00:00.000Z") },
    { id: 19, status: "declined", companyDomain: "soylent.com", updatedAt: new Date("2026-12-28T10:00:00.000Z") },
  ],
  milestones: [
    { referralRequestId: 11, resultingStatus: "intro_made" },
    { referralRequestId: 12, resultingStatus: "interview" },
    { referralRequestId: 13, resultingStatus: "offer" },
  ],
  threadedRequestIds: [11, 13, 17],
  unreadMessageCount: 4,
  creditsRemaining: 6,
};
const POPULATED: ReferrerImpactSummary = summarizeReferrerImpact(POPULATED_SOURCE);

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "impact-summary-bot", keyPrefix: "swa_9999", canLookup: true, canDraft: true, canSend: false, autoSend: false,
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
  summary?: ReferrerImpactSummary;
  access?: { workEmailDomain: string } | null;
  accessError?: unknown;
  loadError?: unknown;
} = {}): Harness {
  const userId = options.userId ?? 7;
  const events: Harness["events"] = [];
  const access = vi.fn(async (_userId: number) => {
    if (options.accessError) throw options.accessError;
    return "access" in options ? options.access : { workEmailDomain: "acme.com" };
  });
  const load = vi.fn(async (_userId: number) => {
    if (options.loadError) throw options.loadError;
    return options.summary ?? EMPTY;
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
      referrerImpactSummary: {
        access: access as unknown as NonNullable<SeekerAgentRouteDeps["referrerImpactSummary"]>["access"],
        load: load as unknown as NonNullable<SeekerAgentRouteDeps["referrerImpactSummary"]>["load"],
      },
    }),
  });
  return { app, events, access, load, findGrantByKeyHash };
}

afterEach(() => { resetAgentCallWindowsForTest(); });

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const readRequest = (app: express.Express) => auth(request(app).get(READ));

describe("shared agent referrer impact-summary contract (D-443 (2), D-560000)", () => {
  it("parses the read model's own summary strictly and has typed sentences", () => {
    expect(agentReferrerImpactSummaryResponseSchema.parse(EMPTY)).toEqual(EMPTY);
    expect(agentReferrerImpactSummaryResponseSchema.parse(POPULATED)).toEqual(POPULATED);
    expect(POPULATED.recentAccepted).toHaveLength(5);
    expect(agentReferrerImpactSummaryResponseSchema.safeParse({ ...POPULATED, extra: 1 }).success).toBe(false);
    expect(agentReferrerImpactSummaryResponseSchema.safeParse({ ...EMPTY, acceptedReferrals: -1 }).success).toBe(false);
    expect(agentReferrerImpactSummaryResponseSchema.safeParse({ ...EMPTY, unreadMessages: 1.5 }).success).toBe(false);
    expect(agentReferrerImpactSummaryResponseSchema.safeParse({ acceptedReferrals: 0 }).success).toBe(false);
    expect(agentReferrerImpactSummaryResponseSchema.safeParse({
      ...EMPTY,
      recentAccepted: [11, 12, 13, 14, 15, 16].map(id => ({ id, companyDomain: "acme.com", acceptedAt: "2026-12-20T10:00:00.000Z" })),
    }).success).toBe(false);
    expect(agentReferrerImpactSummaryResponseSchema.safeParse({
      ...EMPTY,
      recentAccepted: [{ id: 1, companyDomain: "acme.com", acceptedAt: "2026-12-20T10:00:00.000Z", extra: 1 }],
    }).success).toBe(false);
    expect(agentReferrerImpactSummaryResponseSchema.safeParse({
      ...EMPTY,
      recentAccepted: [{ id: 0, companyDomain: "acme.com", acceptedAt: "2026-12-20T10:00:00.000Z" }],
    }).success).toBe(false);
    expect(UNVERIFIED).toBe("Verify your company email to view your private impact");
    expect(UNAVAILABLE).toBe("Your referral impact is unavailable right now. Try again in a moment.");
  });
});

describe("agent referrer impact-summary switches and unavailable store (D-443 (2), D-560000)", () => {
  it("answers 404 while the agent switch is off, before identity or store work", async () => {
    const off = makeApp({ enabled: false });
    const res = await readRequest(off.app);
    expect(res.status).toBe(404);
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
    expect(res.body).toEqual({ error: UNAVAILABLE, code: "referrer_impact_unavailable"});
    expect(app.access).not.toHaveBeenCalled();
    expect(app.load).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "failure", userId: 7, grantId: 1 }));
  });

  it("answers 503 with the typed sentence when the access check fails, never calling the store", async () => {
    const app = makeApp({ accessError: new Error("Database unavailable") });
    const res = await readRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: UNAVAILABLE, code: "referrer_impact_unavailable"});
    expect(app.access).toHaveBeenCalledExactlyOnceWith(7);
    expect(app.load).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "failure", userId: 7, grantId: 1 }));
  });

  it("answers 503 with the typed sentence when the summary store fails and records a failure", async () => {
    const app = makeApp({ loadError: new Error("Database unavailable") });
    const res = await readRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: UNAVAILABLE, code: "referrer_impact_unavailable"});
    expect(app.access).toHaveBeenCalledExactlyOnceWith(7);
    expect(app.load).toHaveBeenCalledExactlyOnceWith(7);
    expect(app.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "failure", userId: 7, grantId: 1 }));
  });

  it("answers 403 with the typed sentence and never calls the store when the work email is unverified", async () => {
    const app = makeApp({ access: null });
    const res = await readRequest(app.app);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: UNVERIFIED, code: "referrer_impact_unverified"});
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(app.access).toHaveBeenCalledExactlyOnceWith(7);
    expect(app.load).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "denied", userId: 7, grantId: 1 }));
  });
});

describe("GET /api/agent/v1/referrer/impact-summary (D-443 (2), D-560000)", () => {
  it("lets any live grant read only the grant owner's own summary, no-store, with the read model's exact payload", async () => {
    for (const [summary, label] of [[EMPTY, "empty"], [POPULATED, "populated"]] as const) {
      for (const grant of [
        grantFor({ canLookup: true, canDraft: false, canSend: false }),
        grantFor({ canLookup: false, canDraft: true, canSend: false }),
        grantFor({ canLookup: false, canDraft: false, canSend: false }),
        grantFor({ canSend: true }),
      ]) {
        resetAgentCallWindowsForTest();
        const app = makeApp({ grant, summary });
        const res = await readRequest(app.app).query({ userId: 8, role: "referrer" });
        expect(res.status).toBe(200);
        expect(res.headers["cache-control"]).toBe("private, no-store");
        expect(res.body).toEqual(summary);
        expect(agentReferrerImpactSummaryResponseSchema.parse(res.body)).toEqual(summary);
        if (label === "empty") expect(res.body.recentAccepted).toEqual([]);
        expect(app.access).toHaveBeenCalledExactlyOnceWith(7);
        expect(app.load).toHaveBeenCalledExactlyOnceWith(7);
        expect(app.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "success", userId: 7, grantId: 1 }));
        const readEvents = app.events.filter(item => item.action === ACTION);
        expect(readEvents).toHaveLength(1);
        expect(readEvents[0]?.detail ?? null).toBeNull();
        expect(JSON.stringify(app.events)).not.toMatch(/acme\.com|globex\.io|initech\.com|hooli\.com|umbrella\.org|stark\.com|wayne\.com|2026-12-2|acceptedReferrals|introductions|activeConversations|outcomesShared|pendingRequests|declinedRequests|unreadMessages|creditsRemaining|recentAccepted/);
      }
    }
  });

  it("matches summarizeReferrerImpact's populated output, with recentAccepted capped at the five newest", () => {
    expect(POPULATED).toEqual({
      acceptedReferrals: 6,
      introductions: 3,
      activeConversations: 2,
      outcomesShared: 2,
      pendingRequests: 2,
      declinedRequests: 1,
      unreadMessages: 4,
      creditsRemaining: 6,
      recentAccepted: [
        { id: 16, companyDomain: "stark.com", acceptedAt: "2026-12-25T10:00:00.000Z" },
        { id: 15, companyDomain: "umbrella.org", acceptedAt: "2026-12-24T10:00:00.000Z" },
        { id: 14, companyDomain: "hooli.com", acceptedAt: "2026-12-23T10:00:00.000Z" },
        { id: 13, companyDomain: "initech.com", acceptedAt: "2026-12-22T10:00:00.000Z" },
        { id: 12, companyDomain: "globex.io", acceptedAt: "2026-12-21T10:00:00.000Z" },
      ],
    });
  });

  it("always reads the grant owner's own id, never another account", async () => {
    const app = makeApp({ userId: 9, grant: grantFor({ userId: 9 }), summary: POPULATED });
    const res = await readRequest(app.app).query({ userId: 8 });
    expect(res.status).toBe(200);
    expect(app.access).toHaveBeenCalledExactlyOnceWith(9);
    expect(app.load).toHaveBeenCalledExactlyOnceWith(9);
    expect(JSON.stringify(res.body)).not.toMatch(/userId|profile|workEmailDomain/);
  });

  it("carries only the outcome in the audit event, never counts, unread messages, credits or recent accepted data", async () => {
    const app = makeApp({ summary: POPULATED });
    expect((await readRequest(app.app)).status).toBe(200);
    expect(app.events.filter(item => item.action === ACTION)).toEqual([{
      userId: 7, grantId: 1, agentName: "impact-summary-bot", action: ACTION, outcome: "success",
    }]);
  });

  it("answers 404 for write methods: no write route is added", async () => {
    for (const method of ["post", "put", "delete"] as const) {
      const app = makeApp();
      const res = await auth((request(app.app) as unknown as Record<string, (url: string) => request.Test>)[method](READ));
      expect(res.status).toBe(404);
      expect(app.load).not.toHaveBeenCalled();
    }
  });
});

describe("agent referrer impact-summary auth refusals (D-443 (2), D-560000)", () => {
  it("refuses a missing or invalid key, a revoked or expired grant and a paused seeker as the other routes do", async () => {
    const missing = makeApp({ grant: undefined });
    expect((await readRequest(missing.app)).status).toBe(401);
    expect(missing.access).not.toHaveBeenCalled();
    expect(missing.load).not.toHaveBeenCalled();

    const bad = makeApp();
    expect((await request(bad.app).get(READ).set("Authorization", "Bearer nope")).status).toBe(401);
    expect(bad.access).not.toHaveBeenCalled();
    expect(bad.load).not.toHaveBeenCalled();

    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    expect((await readRequest(revoked.app)).status).toBe(401);
    expect(revoked.access).not.toHaveBeenCalled();
    expect(revoked.load).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) });
    expect((await readRequest(expired.app)).status).toBe(401);
    expect(expired.access).not.toHaveBeenCalled();
    expect(expired.load).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const paused = makeApp({ paused: true });
    expect((await readRequest(paused.app)).status).toBe(403);
    expect(paused.access).not.toHaveBeenCalled();
    expect(paused.load).not.toHaveBeenCalled();
  });

  it("answers 429 with the plain rate sentence once the grant's hourly call cap is spent", async () => {
    const app = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) expect((await readRequest(app.app)).status).toBe(200);
    const over = await readRequest(app.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
  });

  it("answers 429 past the route's 30/minute limiter", async () => {
    const app = makeApp();
    let nextId = 100;
    app.findGrantByKeyHash.mockImplementation(async () => grantFor({ id: nextId++, userId: 7 }));
    for (let i = 0; i < 30; i += 1) expect((await readRequest(app.app)).status).toBe(200);
    const over = await readRequest(app.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
    expect(over.headers["retry-after"]).toBeDefined();
  });
});

describe("the person's impact-summary route stays session-only and unchanged (D-443 (2), D-560000)", () => {
  it("answers an agent Bearer 401 on /api/referrer/impact-summary while the grant route serves the same summary on the same read model", async () => {
    const activity: Array<Record<string, unknown>> = [];
    const access = vi.fn(async () => ({ workEmailDomain: "acme.com" }));
    const load = vi.fn(async (_userId: number) => POPULATED);
    const events: Harness["events"] = [];
    const store = {
      findGrantByKeyHash: vi.fn(async () => grantFor()),
      touchLastUsed: async () => undefined,
      isPaused: async () => false,
      recordEvent: async (input: Harness["events"][number]) => { events.push(input); },
    } as unknown as SeekerAgentRouteDeps["store"];
    const app = express();
    app.use(express.json());
    registerPrivateReferralRoutes(app, {
      resolveIdentity: async req => (req.header("x-session") === "referrer" ? { account: { id: 7 } } : undefined) as never,
      dataUrlToBuffer: () => Buffer.from("x"), sanitizeDocumentName: value => value,
      storagePut: async () => ({ key: "k" }), storageGetSignedUrl: async () => "https://signed.example/x",
      createReferralAttachment: async () => ({}) as never, getAccessibleReferralAttachment: async () => undefined,
      saveVerifiedWorkEmail: async () => ({ workEmailDomain: "acme.com" }), createCompanyReferralRequest: async () => ({ requestId: 1, companyDomain: "acme.com", notifiedEmployees: 0 }),
      listCompanyReferralInbox: async () => [], claimCompanyReferralRequest: async () => ({ requestId: 1, claimed: true }), getClaimedCompanyReferralDetail: async () => undefined,
      listPublicCompanyOpportunities: async () => [], publishCompanyOpportunity: async () => ({ id: 1 }),
      recordActivity: async input => { activity.push(input as Record<string, unknown>); },
      getReferrerImpactSummary: load,
    });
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
      referrerImpactSummary: {
        access: access as unknown as NonNullable<SeekerAgentRouteDeps["referrerImpactSummary"]>["access"],
        load: load as unknown as NonNullable<SeekerAgentRouteDeps["referrerImpactSummary"]>["load"],
      },
    });

    const personWithAgentKey = await auth(request(app).get(PERSON_READ));
    expect(personWithAgentKey.status).toBe(401);
    expect(personWithAgentKey.body).toEqual({ error: "Sign in with your work email to see your referral impact" });
    expect(activity).toEqual([]);

    const personWithSession = await request(app).get(PERSON_READ).set("x-session", "referrer");
    expect(personWithSession.status).toBe(200);
    expect(personWithSession.headers["cache-control"]).toBe("private, no-store");
    expect(personWithSession.body).toEqual(POPULATED);
    expect(activity).toContainEqual(expect.objectContaining({
      actorUserId: 7, action: "referrer_impact.viewed", outcome: "success",
      metadata: { acceptedReferrals: 6, introductions: 3, activeConversations: 2, outcomesShared: 2, pendingRequests: 2 },
    }));

    const agentWithoutKey = await request(app).get(READ).set("x-session", "referrer");
    expect(agentWithoutKey.status).toBe(401);

    const agentWithKey = await readRequest(app);
    expect(agentWithKey.status).toBe(200);
    expect(agentWithKey.body).toEqual(personWithSession.body);
    expect(access).toHaveBeenCalledWith(7);
    expect(load).toHaveBeenCalledWith(7);
    expect(events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "success", userId: 7, grantId: 1 }));
    expect(JSON.stringify(events)).not.toMatch(/acme\.com|globex\.io|initech\.com|hooli\.com|unreadMessages|creditsRemaining/);
  });
});
