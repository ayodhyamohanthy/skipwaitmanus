// AGENT-ACT-request-detail (D-443 (2), D-690000): an agent acting for a signed-in referrer reads
// the grant owner's own claimed referral request detail through the grant surface — the same
// `getClaimedCompanyReferralDetail` / `getReferrerPassedRequestState` loaders and
// `buildClaimedAskDetailView` allow-list the person's GET /api/company-referrals/:requestId route
// and the claimed-review page read, always on the grant owner's own id. Any live grant reads
// (read-only, no `send` scope); a verified work email is required; the block check runs; and the
// audit event carries only the outcome — never candidate name, note, contact, attachments,
// status, company, vouch answer or another account's request.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AGENT_ERROR, AGENT_HOURLY_CALL_CAP, agentRequestDetailResponseSchema,
} from "../shared/seekerAgents";
import { buildClaimedAskDetailView } from "./referrerAskView";
import { registerPrivateReferralRoutes } from "./privateReferralRoutes";
import {
  registerSeekerAgentRoutes, resetAgentCallWindowsForTest,
  type GrantRow, type SeekerAgentRouteDeps,
} from "./seekerAgentRoutes";

const NOW = new Date("2026-12-30T12:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "7".repeat(64);
const READ = "/api/agent/v1/requests/42";
const PERSON_READ = "/api/company-referrals/42";
const ACTION = "agent.request_detail_read";
const NOT_AVAILABLE = AGENT_ERROR.requestDetailNotAvailable;

const PENDING = {
  id: 42,
  title: "Senior Engineer",
  targetRoleUrl: "https://jobs.example.com/senior-engineer",
  companyDomain: "acme.com",
  companyName: "Acme, Inc.",
  companyInitials: "AC",
  jobFunction: "Engineering",
  candidateMessage: "I build distributed systems.",
  status: "pending",
  referrerId: 7,
  revision: 2,
  attachments: [{ mimeType: "application/pdf", fileSize: 12345, availability: "after_claim" }],
  decisionDueAt: "2026-12-31T12:00:00.000Z",
  rules: [{ kind: "check", text: "Meet every must-have in the job post" }],
  ruleAnswers: [{ kind: "check", met: true }],
  rulesStillMatch: true,
} as const;

const ACCEPTED = {
  id: 42,
  title: "Senior Engineer",
  targetRoleUrl: "https://jobs.example.com/senior-engineer",
  companyDomain: "acme.com",
  companyName: "Acme, Inc.",
  companyInitials: "AC",
  jobFunction: "Engineering",
  candidateMessage: "I build distributed systems.",
  status: "approved",
  referrerId: 7,
  revision: 3,
  attachments: [{ id: 9, fileName: "resume.pdf", mimeType: "application/pdf", fileSize: 12345, url: "/api/agent/v1/documents/9" }],
  candidateName: "Sam Seeker",
  sentViaAssistant: true,
  vouchBasis: "known_work",
  candidateContact: { email: "sam@example.com", phone: null, linkedin: null },
  resumeRemoved: true,
  rulesPost: true,
} as const;

const PASSED = { request: null, passedByYou: true, stillOpen: true } as const;

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "request-detail-bot", keyPrefix: "swa_7777", canLookup: true, canDraft: true, canSend: false, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null }>;
  access: ReturnType<typeof vi.fn>;
  load: ReturnType<typeof vi.fn>;
  blockedCalls: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  userId?: number;
  noDep?: boolean;
  noMethod?: boolean;
  noBlockDep?: boolean;
  detail?: typeof PENDING | typeof ACCEPTED | typeof PASSED | null;
  access?: { workEmailDomain: string } | null;
  accessError?: unknown;
  loadError?: unknown;
  blocked?: number[];
  blockError?: unknown;
} = {}): Harness {
  const userId = options.userId ?? 7;
  const events: Harness["events"] = [];
  const access = vi.fn(async (_userId: number) => {
    if (options.accessError) throw options.accessError;
    return "access" in options ? options.access : { workEmailDomain: "acme.com" };
  });
  const load = vi.fn(async (_userId: number, _requestId: number) => {
    if (options.loadError) throw options.loadError;
    const detail = options.detail === undefined ? PENDING : options.detail;
    return detail === null || detail === PASSED ? detail : { request: detail };
  });
  const blockedCalls = vi.fn(async (_userId: number, _ids: number[]) => {
    if (options.blockError) throw options.blockError;
    return new Set<number>(options.blocked ?? []);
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
    ...(options.noBlockDep ? {} : { getBlockedReferralRequestIds: blockedCalls as unknown as NonNullable<SeekerAgentRouteDeps["getBlockedReferralRequestIds"]> }),
    ...(options.noDep ? {} : {
      requestDetail: {
        access: access as unknown as NonNullable<SeekerAgentRouteDeps["requestDetail"]>["access"],
        ...(options.noMethod ? {} : { load: load as unknown as NonNullable<SeekerAgentRouteDeps["requestDetail"]>["load"] }),
      } as NonNullable<SeekerAgentRouteDeps["requestDetail"]>,
    }),
  });
  return { app, events, access, load, blockedCalls, findGrantByKeyHash };
}

afterEach(() => { resetAgentCallWindowsForTest(); });

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const readRequest = (app: express.Express, id = "42") => auth(request(app).get(`/api/agent/v1/requests/${id}`));

describe("shared agent request-detail contract (D-443 (2), D-690000)", () => {
  it("parses pending, accepted and passed states strictly and has typed sentences", () => {
    expect(agentRequestDetailResponseSchema.parse({ request: PENDING })).toEqual({ request: PENDING });
    expect(agentRequestDetailResponseSchema.parse({ request: ACCEPTED })).toEqual({ request: ACCEPTED });
    expect(agentRequestDetailResponseSchema.parse(PASSED)).toEqual(PASSED);
    for (const extra of ["documentAccessActive", "askRulesVersion", "askChannel", "seekerAccountId", "storageKey"]) {
      expect(agentRequestDetailResponseSchema.safeParse({ request: { ...PENDING, [extra]: "x" } }).success).toBe(false);
      expect(agentRequestDetailResponseSchema.safeParse({ request: { ...ACCEPTED, [extra]: "x" } }).success).toBe(false);
    }
    expect(agentRequestDetailResponseSchema.safeParse({ request: { ...PENDING, status: "unknown" } }).success).toBe(false);
    expect(agentRequestDetailResponseSchema.safeParse({ request: { ...PENDING, id: 0 } }).success).toBe(false);
    expect(agentRequestDetailResponseSchema.safeParse({ request: null, passedByYou: true }).success).toBe(false);
    expect(AGENT_ERROR.requestDetailUnverified).toBe("Verify your work email to view this request.");
    expect(AGENT_ERROR.requestDetailNotAvailable).toBe("This private request is not assigned to your verified employee account");
    expect(AGENT_ERROR.requestDetailUnavailable).toBe("We could not load this private referral request right now. Try again in a moment.");
  });
});

describe("agent request-detail switches and unavailable store (D-443 (2), D-690000)", () => {
  it("answers 404 while the agent switch is off, before identity or store work", async () => {
    const off = makeApp({ enabled: false });
    const res = await readRequest(off.app);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Not found", code: "not_found"});
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.access).not.toHaveBeenCalled();
    expect(off.blockedCalls).not.toHaveBeenCalled();
    expect(off.load).not.toHaveBeenCalled();
    expect(off.events).toEqual([]);
  });

  it("answers 503 with the typed sentence when the dep, method or block check is missing and records a failure", async () => {
    for (const app of [makeApp({ noDep: true }), makeApp({ noMethod: true }), makeApp({ noBlockDep: true })]) {
      const res = await readRequest(app.app);
      expect(res.status).toBe(503);
      expect(res.body).toEqual({ error: AGENT_ERROR.requestDetailUnavailable, code: "request_detail_unavailable"});
      expect(app.load).not.toHaveBeenCalled();
      expect(app.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "failure", userId: 7, grantId: 1 }));
    }
  });

  it("answers 503 typed when the access check throws, never calling the block check or loader", async () => {
    const app = makeApp({ accessError: new Error("Database unavailable") });
    const res = await readRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: AGENT_ERROR.requestDetailUnavailable, code: "request_detail_unavailable"});
    expect(app.access).toHaveBeenCalledExactlyOnceWith(7);
    expect(app.blockedCalls).not.toHaveBeenCalled();
    expect(app.load).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "failure", userId: 7, grantId: 1 }));
  });

  it("answers 503 typed when the block check throws, never calling the loader", async () => {
    const app = makeApp({ blockError: new Error("blocks unavailable") });
    const res = await readRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: AGENT_ERROR.requestDetailUnavailable, code: "request_detail_unavailable"});
    expect(app.access).toHaveBeenCalledExactlyOnceWith(7);
    expect(app.blockedCalls).toHaveBeenCalledExactlyOnceWith(7, [42]);
    expect(app.load).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "failure", userId: 7, grantId: 1 }));
  });

  it("answers 503 typed when the loader throws, records a failure, and only 404 when it returns null", async () => {
    const failing = makeApp({ loadError: new Error("Database unavailable") });
    const failed = await readRequest(failing.app);
    expect(failed.status).toBe(503);
    expect(failed.body).toEqual({ error: AGENT_ERROR.requestDetailUnavailable, code: "request_detail_unavailable"});
    expect(failing.load).toHaveBeenCalledExactlyOnceWith(7, 42);
    expect(failing.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "failure", userId: 7, grantId: 1 }));

    const missing = makeApp({ detail: null });
    const notFound = await readRequest(missing.app);
    expect(notFound.status).toBe(404);
    expect(notFound.body).toEqual({ error: NOT_AVAILABLE, code: "request_detail_not_available"});
    expect(notFound.headers["cache-control"]).toBe("private, no-store");
    expect(missing.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "denied", userId: 7, grantId: 1 }));
  });

  it("answers 403 with the typed sentence and never runs the block check or loader when the work email is unverified", async () => {
    const app = makeApp({ access: null });
    const res = await readRequest(app.app);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: AGENT_ERROR.requestDetailUnverified, code: "request_detail_unverified"});
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(app.access).toHaveBeenCalledExactlyOnceWith(7);
    expect(app.blockedCalls).not.toHaveBeenCalled();
    expect(app.load).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "denied", userId: 7, grantId: 1 }));
  });
});

describe("GET /api/agent/v1/requests/:requestId (D-443 (2), D-690000)", () => {
  it("lets any live grant read only the grant owner's own pending or accepted detail, no-store, with the strict allow-list", async () => {
    for (const [detail, label] of [[PENDING, "pending"], [ACCEPTED, "accepted"]] as const) {
      for (const grant of [
        grantFor({ canLookup: true, canDraft: false, canSend: false }),
        grantFor({ canLookup: false, canDraft: true, canSend: false }),
        grantFor({ canLookup: false, canDraft: false, canSend: false }),
        grantFor({ canSend: true }),
      ]) {
        resetAgentCallWindowsForTest();
        const app = makeApp({ grant, detail });
        const res = await readRequest(app.app).query({ userId: 8, requestId: 99 });
        expect(res.status).toBe(200);
        expect(res.headers["cache-control"]).toBe("private, no-store");
        expect(res.body).toEqual({ request: detail });
        expect(agentRequestDetailResponseSchema.parse(res.body)).toEqual({ request: detail });
        expect(app.access).toHaveBeenCalledExactlyOnceWith(7);
        expect(app.blockedCalls).toHaveBeenCalledExactlyOnceWith(7, [42]);
        expect(app.load).toHaveBeenCalledExactlyOnceWith(7, 42);
        expect(app.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "success", userId: 7, grantId: 1 }));
        const readEvents = app.events.filter(item => item.action === ACTION);
        expect(readEvents).toHaveLength(1);
        expect(readEvents[0]?.detail ?? null).toBeNull();
        expect(JSON.stringify(app.events)).not.toMatch(/Sam Seeker|sam@example\.com|distributed systems|acme\.com|resume\.pdf|known_work|candidateName|candidateContact|vouchBasis|decisionDueAt/);
        if (label === "pending") expect(res.body.request.attachments).toEqual(PENDING.attachments);
        if (label === "accepted") expect(res.body.request.attachments).toEqual(ACCEPTED.attachments);
      }
    }
  });

  it("serves the passed state for the caller's own pass, and answers the neutral 404 for a blocked pair", async () => {
    const passed = makeApp({ detail: PASSED });
    const ok = await readRequest(passed.app);
    expect(ok.status).toBe(200);
    expect(ok.headers["cache-control"]).toBe("private, no-store");
    expect(ok.body).toEqual(PASSED);
    expect(agentRequestDetailResponseSchema.parse(ok.body)).toEqual(PASSED);
    expect(passed.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "success", userId: 7, grantId: 1 }));

    resetAgentCallWindowsForTest();
    const blocked = makeApp({ blocked: [42], detail: ACCEPTED });
    const denied = await readRequest(blocked.app);
    expect(denied.status).toBe(404);
    expect(denied.body).toEqual({ error: NOT_AVAILABLE, code: "request_detail_not_available"});
    expect(denied.headers["cache-control"]).toBe("private, no-store");
    expect(blocked.blockedCalls).toHaveBeenCalledExactlyOnceWith(7, [42]);
    expect(blocked.load).not.toHaveBeenCalled();
    expect(blocked.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "denied", userId: 7, grantId: 1 }));
  });

  it("answers the neutral 404 for malformed, zero, negative and over-wide request ids before access, block check or load", async () => {
    for (const id of ["0", "-1", "abc", "1.5", "99999999999999999999"]) {
      const app = makeApp();
      const res = await readRequest(app.app, id);
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ error: NOT_AVAILABLE, code: "request_detail_not_available"});
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(app.access).not.toHaveBeenCalled();
      expect(app.blockedCalls).not.toHaveBeenCalled();
      expect(app.load).not.toHaveBeenCalled();
      expect(app.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "denied", userId: 7, grantId: 1 }));
    }
  });

  it("always reads the grant owner's own id, never another account", async () => {
    const app = makeApp({ userId: 9, grant: grantFor({ userId: 9 }), detail: ACCEPTED });
    const res = await readRequest(app.app).query({ userId: 8 });
    expect(res.status).toBe(200);
    expect(app.access).toHaveBeenCalledExactlyOnceWith(9);
    expect(app.blockedCalls).toHaveBeenCalledExactlyOnceWith(9, [42]);
    expect(app.load).toHaveBeenCalledExactlyOnceWith(9, 42);
    expect(JSON.stringify(res.body)).not.toMatch(/userId|profile|workEmailDomain|seekerAccountId/);
  });

  it("answers 503 when the loader result carries an internal field the strict schema refuses", async () => {
    const app = makeApp({ detail: { ...PENDING, documentAccessActive: true } as unknown as typeof PENDING });
    const res = await readRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: AGENT_ERROR.requestDetailUnavailable, code: "request_detail_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "failure", userId: 7, grantId: 1 }));
  });

  it("carries only the outcome in the audit event", async () => {
    const app = makeApp({ detail: ACCEPTED });
    expect((await readRequest(app.app)).status).toBe(200);
    expect(app.events.filter(item => item.action === ACTION)).toEqual([{
      userId: 7, grantId: 1, agentName: "request-detail-bot", action: ACTION, outcome: "success",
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

describe("agent request-detail auth refusals (D-443 (2), D-690000)", () => {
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

describe("the person's claimed-detail route stays session-only and unchanged (D-443 (2), D-690000)", () => {
  it("answers an agent Bearer 401 on /api/company-referrals/:requestId while the grant route serves the same detail", async () => {
    const rawRow = {
      id: 42, title: PENDING.title, targetRoleUrl: PENDING.targetRoleUrl, companyDomain: PENDING.companyDomain,
      jobFunction: PENDING.jobFunction, candidateMessage: PENDING.candidateMessage, status: "pending", referrerId: 7, revision: 2,
      documentAccessActive: false, attachments: [{ id: 9, fileName: "resume.pdf", mimeType: "application/pdf", fileSize: 12345 }],
      decisionDueAt: PENDING.decisionDueAt, rules: PENDING.rules, ruleAnswers: PENDING.ruleAnswers, rulesStillMatch: true,
      sentViaAssistant: undefined, vouchBasis: null, candidateName: null,
    };
    const built = buildClaimedAskDetailView(rawRow);
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const personView = { ...built.view, companyName: "Acme, Inc.", companyInitials: "AC" };
    const activity: Array<Record<string, unknown>> = [];
    const access = vi.fn(async () => ({ workEmailDomain: "acme.com" }));
    const load = vi.fn(async (_userId: number, _requestId: number) => ({ request: personView }));
    const blocked = vi.fn(async () => new Set<number>());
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
      getBlockedReferralRequestIds: blocked as unknown as NonNullable<Parameters<typeof registerPrivateReferralRoutes>[1]["getBlockedReferralRequestIds"]>,
      recordActivity: async input => { activity.push(input as Record<string, unknown>); },
    } as never);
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
      getBlockedReferralRequestIds: blocked as unknown as NonNullable<SeekerAgentRouteDeps["getBlockedReferralRequestIds"]>,
      requestDetail: {
        access: access as unknown as NonNullable<SeekerAgentRouteDeps["requestDetail"]>["access"],
        load: load as unknown as NonNullable<SeekerAgentRouteDeps["requestDetail"]>["load"],
      },
    });

    const personWithAgentKey = await auth(request(app).get(PERSON_READ));
    expect(personWithAgentKey.status).toBe(401);
    expect(personWithAgentKey.body).toEqual({ error: "Sign in to view this request" });

    const agentWithoutKey = await request(app).get(READ).set("x-session", "referrer");
    expect(agentWithoutKey.status).toBe(401);

    const agentWithKey = await readRequest(app);
    expect(agentWithKey.status).toBe(200);
    expect(agentWithKey.body).toEqual({ request: personView });
    expect(agentWithKey.headers["cache-control"]).toBe("private, no-store");
    expect(access).toHaveBeenCalledWith(7);
    expect(load).toHaveBeenCalledWith(7, 42);
    expect(events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "success", userId: 7, grantId: 1 }));
    expect(JSON.stringify(events)).not.toMatch(/Sam Seeker|acme\.com|distributed systems|resume\.pdf|known_work/);
  });
});
