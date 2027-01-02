// AGENT-ACT-extend-referred-deadline (D-443 (2), D-2600000): an agent acting for a verified referrer
// under the person's own live grant extends the Referred deadline on the grant owner's own accepted
// referral through the same `extendReferredDeadlineForUser` transaction the person's
// POST /api/company-referrals/:requestId/extend-referred-deadline route calls, always on the grant
// owner's own user id: once per acceptance, only before the deadline, and a repeat replays the
// service's own `{ extended: false, replayed: true }` with no second transition. The route needs the
// `send` scope and a verified work email; the audit event carries the outcome only — never company
// domain, seeker id, role, note or deadline value.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP, agentExtendReferredDeadlineConflictSchema, agentExtendReferredDeadlineResponseSchema } from "../shared/seekerAgents";
import { ReferralTransitionConflict } from "./db";
import { registerPrivateReferralRoutes } from "./privateReferralRoutes";
import {
  registerSeekerAgentRoutes, resetAgentCallWindowsForTest,
  type GrantRow, type SeekerAgentRouteDeps,
} from "./seekerAgentRoutes";

const NOW = new Date("2026-12-30T18:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "c".repeat(64);
const REQUEST_ID = 9;
const URL = `/api/agent/v1/requests/${REQUEST_ID}/extend-referred-deadline`;
const PERSON_URL = `/api/company-referrals/${REQUEST_ID}/extend-referred-deadline`;
const SCOPE = AGENT_ERROR.extendDeadlineScope;
const UNVERIFIED = AGENT_ERROR.extendDeadlineUnverified;
const NOT_AVAILABLE = AGENT_ERROR.extendDeadlineNotAvailable;
const UNAVAILABLE = AGENT_ERROR.extendDeadlineUnavailable;
const ACTION = "agent.referrer_request_deadline_extended";

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "ext-bot", keyPrefix: "swa_cccc", canLookup: true, canDraft: true, canSend: true, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

type Event = { action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null; agentName?: string };

type Harness = {
  app: express.Express;
  events: Event[];
  access: ReturnType<typeof vi.fn>;
  isBlocked: ReturnType<typeof vi.fn>;
  extend: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  deadlineEnabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  userId?: number;
  noDep?: boolean;
  access?: { workEmailDomain: string } | null;
  accessError?: unknown;
  blocked?: boolean;
  blockError?: unknown;
  extendResult?: { extended: boolean; replayed?: boolean };
  extendError?: unknown;
} = {}): Harness {
  const userId = options.userId ?? 7;
  const events: Event[] = [];
  const access = vi.fn(async (_userId: number) => {
    if (options.accessError) throw options.accessError;
    return "access" in options ? options.access : { workEmailDomain: "acme.com" };
  });
  const isBlocked = vi.fn(async (_userId: number, _requestId: number) => {
    if (options.blockError) throw options.blockError;
    return options.blocked ?? false;
  });
  const extend = vi.fn(async (_userId: number, _requestId: number, _nowMs: number) => {
    if (options.extendError) throw options.extendError;
    return options.extendResult ?? { extended: true, replayed: false };
  });
  const findGrantByKeyHash = vi.fn(async () => ("grant" in options ? options.grant : grantFor({ userId })));
  const store = {
    findGrantByKeyHash,
    touchLastUsed: async () => undefined,
    isPaused: async () => options.paused ?? false,
    recordEvent: async (input: Event) => { events.push(input); },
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
    referredDeadlineEnabled: () => options.deadlineEnabled ?? true,
    ...(options.noDep ? {} : {
      referrerExtendDeadline: {
        access: access as unknown as NonNullable<SeekerAgentRouteDeps["referrerExtendDeadline"]>["access"],
        isBlocked: isBlocked as unknown as NonNullable<SeekerAgentRouteDeps["referrerExtendDeadline"]>["isBlocked"],
        extend: extend as unknown as NonNullable<SeekerAgentRouteDeps["referrerExtendDeadline"]>["extend"],
      },
    }),
  });
  return { app, events, access, isBlocked, extend, findGrantByKeyHash };
}

afterEach(() => resetAgentCallWindowsForTest());

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const postExtend = (app: express.Express) => auth(request(app).post(URL)).send({});

describe("shared agent extend-referred-deadline contract (D-443 (2), D-2600000)", () => {
  it("mirrors the service result in a strict response and carries the typed sentences", () => {
    expect(agentExtendReferredDeadlineResponseSchema.parse({ extended: true, replayed: false })).toEqual({ extended: true, replayed: false });
    expect(agentExtendReferredDeadlineResponseSchema.parse({ extended: false, replayed: true })).toEqual({ extended: false, replayed: true });
    expect(Object.keys(agentExtendReferredDeadlineResponseSchema.shape).sort()).toEqual(["extended", "replayed"]);
    expect(agentExtendReferredDeadlineResponseSchema.safeParse({ extended: true, replayed: false, jobSeekerId: 55 }).success).toBe(false);
    expect(agentExtendReferredDeadlineResponseSchema.safeParse({ extended: true }).success).toBe(false);
    expect(agentExtendReferredDeadlineResponseSchema.safeParse({ extended: "yes", replayed: false }).success).toBe(false);
    expect(agentExtendReferredDeadlineConflictSchema.parse({ error: "The deadline to mark this referral as referred has passed", currentState: { status: "approved", revision: 4 } }))
      .toEqual({ error: "The deadline to mark this referral as referred has passed", currentState: { status: "approved", revision: 4 } });
    expect(agentExtendReferredDeadlineConflictSchema.safeParse({ error: "x", currentState: { status: "approved", revision: 4 }, deadline: "2026-12-30T00:00:00.000Z" }).success).toBe(false);
    expect(agentExtendReferredDeadlineConflictSchema.safeParse({ error: "x", currentState: { status: "approved" } }).success).toBe(false);
    expect(SCOPE).toBe("This agent cannot extend a referral deadline");
    expect(UNVERIFIED).toBe("Verify your work email to extend a referral deadline");
    expect(NOT_AVAILABLE).toBe("This private request is not available");
    expect(UNAVAILABLE).toBe("Extending this referral deadline is unavailable right now. Try again in a moment.");
  });
});

describe("POST /api/agent/v1/requests/:requestId/extend-referred-deadline: switch and refusals (D-443 (2), D-2600000)", () => {
  it("answers 404 while the agent switch is off, before identity or store work", async () => {
    const off = makeApp({ enabled: false });
    const res = await postExtend(off.app);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Not found", code: "not_found"});
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.access).not.toHaveBeenCalled();
    expect(off.extend).not.toHaveBeenCalled();
    expect(off.events).toEqual([]);
  });

  it("refuses a grant without the send scope 403 before touching the dep", async () => {
    const app = makeApp({ grant: grantFor({ canSend: false }) });
    const res = await postExtend(app.app);
    expect(res.status).toBe(403);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: SCOPE, code: "extend_deadline_scope"});
    expect(app.access).not.toHaveBeenCalled();
    expect(app.isBlocked).not.toHaveBeenCalled();
    expect(app.extend).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "denied", userId: 7, grantId: 1 }));
  });

  it("answers the neutral 404 for a malformed or zero request id before touching the dep", async () => {
    for (const raw of ["abc", "0", "-1", "1.5", "9999999999"]) {
      resetAgentCallWindowsForTest();
      const app = makeApp();
      const res = await auth(request(app.app).post(`/api/agent/v1/requests/${raw}/extend-referred-deadline`)).send({});
      expect(res.status).toBe(404);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(res.body).toEqual({ error: NOT_AVAILABLE, code: "extend_deadline_not_available"});
      expect(app.access).not.toHaveBeenCalled();
      expect(app.extend).not.toHaveBeenCalled();
    }
  });

  it("answers 409 not_available_yet while the referred-action switch is off", async () => {
    const app = makeApp({ deadlineEnabled: false });
    const res = await postExtend(app.app);
    expect(res.status).toBe(409);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ code: "not_available_yet", error: "This option is not available yet. Nothing has changed." });
    expect(app.access).not.toHaveBeenCalled();
    expect(app.extend).not.toHaveBeenCalled();
  });

  it("answers 403 unverified without touching the service when the grant owner has no verified work email", async () => {
    const app = makeApp({ access: null });
    const res = await postExtend(app.app);
    expect(res.status).toBe(403);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: UNVERIFIED, code: "extend_deadline_unverified"});
    expect(app.access).toHaveBeenCalledExactlyOnceWith(7);
    expect(app.isBlocked).not.toHaveBeenCalled();
    expect(app.extend).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "denied", userId: 7, grantId: 1 }));
  });

  it("answers the neutral 404 for a blocked pair without calling the service", async () => {
    const app = makeApp({ blocked: true });
    const res = await postExtend(app.app);
    expect(res.status).toBe(404);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: NOT_AVAILABLE, code: "extend_deadline_not_available"});
    expect(app.isBlocked).toHaveBeenCalledWith(7, REQUEST_ID);
    expect(app.extend).not.toHaveBeenCalled();
  });

  it("answers 503 with the typed sentence when the dep is not wired and records a failure", async () => {
    const app = makeApp({ noDep: true });
    const res = await postExtend(app.app);
    expect(res.status).toBe(503);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: UNAVAILABLE, code: "extend_deadline_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "failure", userId: 7, grantId: 1 }));
  });

  it("answers 503 with the typed sentence when the service throws an unexpected failure", async () => {
    const app = makeApp({ extendError: new Error("Database unavailable") });
    const res = await postExtend(app.app);
    expect(res.status).toBe(503);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: UNAVAILABLE, code: "extend_deadline_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "failure", userId: 7, grantId: 1 }));
    expect(JSON.stringify(app.events)).not.toContain("Database unavailable");
  });

  it("maps a not-owned service refusal to the neutral 404", async () => {
    const app = makeApp({ extendError: new Error("Referral Request not in your account") });
    const res = await postExtend(app.app);
    expect(res.status).toBe(404);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: NOT_AVAILABLE, code: "extend_deadline_not_available"});
    expect(app.extend).toHaveBeenCalledExactlyOnceWith(7, REQUEST_ID, NOW.getTime());
  });

  it("maps a state conflict and a passed deadline to 409 with the service message and currentState", async () => {
    const conflict = makeApp({ extendError: new ReferralTransitionConflict("This referral request is not in an accepted state", { status: "pending", revision: 3 }) });
    const res = await postExtend(conflict.app);
    expect(res.status).toBe(409);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: "This referral request is not in an accepted state", currentState: { status: "pending", revision: 3 } });

    resetAgentCallWindowsForTest();
    const passed = makeApp({ extendError: new ReferralTransitionConflict("The deadline to mark this referral as referred has passed", { status: "approved", revision: 5 }) });
    const second = await postExtend(passed.app);
    expect(second.status).toBe(409);
    expect(second.headers["cache-control"]).toBe("private, no-store");
    expect(second.body).toEqual({ error: "The deadline to mark this referral as referred has passed", currentState: { status: "approved", revision: 5 } });
  });
});

describe("POST /api/agent/v1/requests/:requestId/extend-referred-deadline (D-443 (2), D-2600000)", () => {
  it("lets a send-scope grant extend the grant owner's own accepted referral deadline once", async () => {
    for (const grant of [
      grantFor({ canLookup: false, canDraft: false, canSend: true }),
      grantFor({ canLookup: true, canDraft: false, canSend: true }),
      grantFor({ canLookup: false, canDraft: true, canSend: true }),
    ]) {
      resetAgentCallWindowsForTest();
      const app = makeApp({ grant });
      const res = await postExtend(app.app);
      expect(res.status).toBe(200);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(agentExtendReferredDeadlineResponseSchema.parse(res.body)).toEqual({ extended: true, replayed: false });
      expect(res.body).toEqual({ extended: true, replayed: false });
      expect(app.access).toHaveBeenCalledExactlyOnceWith(7);
      expect(app.isBlocked).toHaveBeenCalledExactlyOnceWith(7, REQUEST_ID);
      expect(app.extend).toHaveBeenCalledExactlyOnceWith(7, REQUEST_ID, NOW.getTime());
      expect(app.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "success", userId: 7, grantId: 1 }));
      expect(app.events[0]?.detail ?? null).toBeNull();
      expect(JSON.stringify(app.events)).not.toMatch(/acme\.com|software engineer|cover letter|\b55\b/);
    }
  });

  it("replays a repeat on the same acceptance as 200 { extended: false, replayed: true }", async () => {
    const app = makeApp({ extendResult: { extended: false, replayed: true } });
    const res = await postExtend(app.app);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ extended: false, replayed: true });
    expect(agentExtendReferredDeadlineResponseSchema.parse(res.body)).toEqual({ extended: false, replayed: true });
    expect(app.extend).toHaveBeenCalledExactlyOnceWith(7, REQUEST_ID, NOW.getTime());
  });

  it("always reads the grant owner's own user id and ignores query parameters and bodies", async () => {
    const app = makeApp({ userId: 9, grant: grantFor({ userId: 9 }) });
    const res = await auth(request(app.app).post(`${URL}?userId=8&referrerId=5`)).send({ userId: 8, referrerId: 5, requestId: 2 });
    expect(res.status).toBe(200);
    expect(app.access).toHaveBeenCalledExactlyOnceWith(9);
    expect(app.isBlocked).toHaveBeenCalledExactlyOnceWith(9, REQUEST_ID);
    expect(app.extend).toHaveBeenCalledExactlyOnceWith(9, REQUEST_ID, NOW.getTime());
    expect(app.extend).not.toHaveBeenCalledWith(8, expect.anything(), expect.anything());
  });

  it("adds no read route for the deadline extension", async () => {
    const app = makeApp();
    const res = await auth(request(app.app).get(URL));
    expect(res.status).toBe(404);
    expect(app.extend).not.toHaveBeenCalled();
  });
});

describe("agent extend-referred-deadline auth refusals (D-443 (2), D-2600000)", () => {
  it("refuses a missing or invalid key, a revoked or expired grant and a paused seeker as the other routes do", async () => {
    const missing = makeApp({ grant: undefined });
    expect((await postExtend(missing.app)).status).toBe(401);
    expect(missing.extend).not.toHaveBeenCalled();

    const bad = makeApp();
    expect((await request(bad.app).post(URL).set("Authorization", "Bearer nope").send({})).status).toBe(401);
    expect(bad.extend).not.toHaveBeenCalled();

    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    expect((await postExtend(revoked.app)).status).toBe(401);
    expect(revoked.extend).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) });
    expect((await postExtend(expired.app)).status).toBe(401);
    expect(expired.extend).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const paused = makeApp({ paused: true });
    expect((await postExtend(paused.app)).status).toBe(403);
    expect(paused.extend).not.toHaveBeenCalled();
  });

  it("answers 429 with the plain rate sentence once the grant's hourly call cap is spent", async () => {
    const app = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) expect((await postExtend(app.app)).status).toBe(200);
    const over = await postExtend(app.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
  });

  it("answers 429 once the route's own 30-per-minute limiter is spent", async () => {
    const app = makeApp();
    for (let i = 0; i < 30; i += 1) {
      resetAgentCallWindowsForTest();
      expect((await postExtend(app.app)).status).toBe(200);
    }
    resetAgentCallWindowsForTest();
    const over = await postExtend(app.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
    expect(over.headers["cache-control"]).toBe("private, no-store");
  });
});

describe("the person's extend-referred-deadline route stays session-only and unchanged (D-443 (2), D-2600000)", () => {
  it("answers an agent Bearer 401 on the person route while the grant route acts for the grant owner", async () => {
    const activity: Array<Record<string, unknown>> = [];
    const personExtend = vi.fn(async () => ({ extended: true, replayed: false }));
    const agentExtend = vi.fn(async () => ({ extended: true, replayed: false }));
    const access = vi.fn(async () => ({ workEmailDomain: "acme.com" }));
    const isBlocked = vi.fn(async () => false);
    const events: Event[] = [];
    const store = {
      findGrantByKeyHash: vi.fn(async () => grantFor()),
      touchLastUsed: async () => undefined,
      isPaused: async () => false,
      recordEvent: async (input: Event) => { events.push(input); },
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
      getBlockedReferralRequestIds: async () => new Set<number>(),
      recordActivity: async input => { activity.push(input as Record<string, unknown>); },
      extendReferredDeadlineTx: personExtend as never,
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
      referrerExtendDeadline: {
        access: access as unknown as NonNullable<SeekerAgentRouteDeps["referrerExtendDeadline"]>["access"],
        isBlocked: isBlocked as unknown as NonNullable<SeekerAgentRouteDeps["referrerExtendDeadline"]>["isBlocked"],
        extend: agentExtend as unknown as NonNullable<SeekerAgentRouteDeps["referrerExtendDeadline"]>["extend"],
      },
    });

    const personWithAgentKey = await auth(request(app).post(PERSON_URL)).send({});
    expect(personWithAgentKey.status).toBe(401);
    expect(personWithAgentKey.body).toEqual({ error: "Sign in to extend this referral deadline" });
    expect(personExtend).not.toHaveBeenCalled();

    const personWithSession = await request(app).post(PERSON_URL).set("x-session", "referrer").send({});
    expect(personWithSession.status).toBe(200);
    expect(personWithSession.body).toEqual({ extended: true, replayed: false });
    expect(personExtend).toHaveBeenCalledWith(7, REQUEST_ID, expect.any(Number));
    expect(activity).toContainEqual(expect.objectContaining({ actorUserId: 7, action: "company_referral.extend_referred_deadline", outcome: "success" }));

    const agentWithSession = await request(app).post(URL).set("x-session", "referrer").send({});
    expect(agentWithSession.status).toBe(401);
    expect(agentExtend).not.toHaveBeenCalled();

    const agentWithKey = await postExtend(app);
    expect(agentWithKey.status).toBe(200);
    expect(agentWithKey.headers["cache-control"]).toBe("private, no-store");
    expect(agentWithKey.body).toEqual(personWithSession.body);
    expect(access).toHaveBeenCalledWith(7);
    expect(isBlocked).toHaveBeenCalledWith(7, REQUEST_ID);
    expect(agentExtend).toHaveBeenCalledWith(7, REQUEST_ID, NOW.getTime());
    expect(events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "success", userId: 7, grantId: 1 }));
  });
});
