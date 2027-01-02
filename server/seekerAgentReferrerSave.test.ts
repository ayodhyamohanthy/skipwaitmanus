// AGENT-ACT-referrer-save (D-443 (2), D-5100000): an agent acting for a verified referrer
// under the person's own live grant saves or unsaves a pending referral request through the
// grant surface — the same `saveCompanyReferralRequest` store, verified-work-email check,
// company listed-domain family, D-393 sandbox pair, block, first-look and pending-state rules
// the person's POST /api/company-referrals/:requestId/save route uses, always on the grant
// owner's own id. Needs the existing `draft` scope; the answer is the store's own strict
// `{ requestId, saved }`; the audit event carries only the outcome and `request <id> saved=<bool>`
// — never the company domain, seeker, referrer identity, note or another account's row.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP, agentReferrerSaveRequestSchema, agentReferrerSaveResultSchema } from "../shared/seekerAgents";
import { registerPrivateReferralRoutes } from "./privateReferralRoutes";
import {
  registerSeekerAgentRoutes, resetAgentCallWindowsForTest,
  type GrantRow, type SeekerAgentRouteDeps,
} from "./seekerAgentRoutes";

const NOW = new Date("2026-12-31T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "a".repeat(64);
const REQUEST_ID = 42;
const URL = `/api/agent/v1/requests/${REQUEST_ID}/save`;
const PERSON_URL = `/api/company-referrals/${REQUEST_ID}/save`;
const SCOPE = AGENT_ERROR.referrerSaveScope;
const UNVERIFIED = AGENT_ERROR.referrerSaveUnverified;
const NOT_AVAILABLE = AGENT_ERROR.referrerSaveNotAvailable;
const INVALID = AGENT_ERROR.referrerSaveInvalid;
const UNAVAILABLE = AGENT_ERROR.referrerSaveUnavailable;
const ACTION = "agent.request_saved";

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "save-bot", keyPrefix: "swa_aaaa", canLookup: true, canDraft: true, canSend: false, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

type Event = { action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null; agentName?: string };

type Harness = {
  app: express.Express;
  events: Event[];
  save: ReturnType<typeof vi.fn>;
  blockedIds: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  userId?: number;
  noSaveDep?: boolean;
  noBlockDep?: boolean;
  blocked?: boolean;
  blockError?: unknown;
  saveResult?: { requestId: number; saved: boolean };
  saveError?: unknown;
} = {}): Harness {
  const userId = options.userId ?? 7;
  const events: Event[] = [];
  const blockedIds = vi.fn(async (_userId: number, _requestIds: number[]) => {
    if (options.blockError) throw options.blockError;
    return options.blocked ? new Set<number>([REQUEST_ID]) : new Set<number>();
  });
  const save = vi.fn(async (_userId: number, requestId: number, saved: boolean) => {
    if (options.saveError) throw options.saveError;
    return options.saveResult ?? { requestId, saved };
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
    ...(options.noBlockDep ? {} : { getBlockedReferralRequestIds: blockedIds as unknown as NonNullable<SeekerAgentRouteDeps["getBlockedReferralRequestIds"]> }),
    ...(options.noSaveDep ? {} : { saveReferralRequest: save as unknown as NonNullable<SeekerAgentRouteDeps["saveReferralRequest"]> }),
  });
  return { app, events, save, blockedIds, findGrantByKeyHash };
}

afterEach(() => resetAgentCallWindowsForTest());

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const postSave = (app: express.Express, body: unknown = {}) => auth(request(app).post(URL)).send(body);

describe("shared agent referrer save contract (D-443 (2), D-5100000)", () => {
  it("parses the strict body and result and carries the typed sentences", () => {
    expect(agentReferrerSaveRequestSchema.parse({})).toEqual({ saved: true });
    expect(agentReferrerSaveRequestSchema.parse({ saved: true })).toEqual({ saved: true });
    expect(agentReferrerSaveRequestSchema.parse({ saved: false })).toEqual({ saved: false });
    expect(agentReferrerSaveRequestSchema.safeParse({ saved: true, note: "later" }).success).toBe(false);
    expect(agentReferrerSaveRequestSchema.safeParse({ saved: "yes" }).success).toBe(false);
    expect(agentReferrerSaveRequestSchema.safeParse({ saved: 1 }).success).toBe(false);
    expect(agentReferrerSaveRequestSchema.safeParse({ saved: null }).success).toBe(false);
    expect(agentReferrerSaveRequestSchema.safeParse({ userId: 8 }).success).toBe(false);
    expect(agentReferrerSaveRequestSchema.safeParse([true]).success).toBe(false);
    expect(agentReferrerSaveResultSchema.parse({ requestId: 42, saved: true })).toEqual({ requestId: 42, saved: true });
    expect(agentReferrerSaveResultSchema.parse({ requestId: 42, saved: false })).toEqual({ requestId: 42, saved: false });
    expect(agentReferrerSaveResultSchema.safeParse({ requestId: 42, saved: true, companyDomain: "acme.com" }).success).toBe(false);
    expect(agentReferrerSaveResultSchema.safeParse({ requestId: 0, saved: true }).success).toBe(false);
    expect(agentReferrerSaveResultSchema.safeParse({ requestId: 42 }).success).toBe(false);
    expect(SCOPE).toBe("This agent cannot change saved requests");
    expect(UNVERIFIED).toBe("Verify your work email to save referral requests");
    expect(NOT_AVAILABLE).toBe("This private referral request is no longer available to save");
    expect(INVALID).toBe("Send { saved: true } or { saved: false }.");
    expect(UNAVAILABLE).toBe("Saving this referral request is unavailable right now. Try again in a moment.");
  });
});

describe("POST /api/agent/v1/requests/:requestId/save: switch, scope and input refusals (D-443 (2), D-5100000)", () => {
  it("answers 404 while the agent switch is off, before identity or store work", async () => {
    const off = makeApp({ enabled: false });
    const res = await postSave(off.app);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Not found", code: "not_found"});
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.blockedIds).not.toHaveBeenCalled();
    expect(off.save).not.toHaveBeenCalled();
    expect(off.events).toEqual([]);
  });

  it("refuses a grant without the draft scope 403 before touching the store", async () => {
    for (const grant of [
      grantFor({ canDraft: false, canLookup: true, canSend: true }),
      grantFor({ canDraft: false, canLookup: false, canSend: false }),
    ]) {
      resetAgentCallWindowsForTest();
      const app = makeApp({ grant });
      const res = await postSave(app.app);
      expect(res.status).toBe(403);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(res.body).toEqual({ error: SCOPE, code: "referrer_save_scope"});
      expect(app.blockedIds).not.toHaveBeenCalled();
      expect(app.save).not.toHaveBeenCalled();
      expect(app.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "denied", userId: 7, grantId: 1 }));
    }
  });

  it("answers 400 referrerSaveInvalid for a malformed or zero request id before touching the store", async () => {
    for (const raw of ["abc", "0", "-1", "1.5", "9999999999", "2147483648"]) {
      const app = makeApp();
      const res = await auth(request(app.app).post(`/api/agent/v1/requests/${raw}/save`)).send({});
      expect(res.status).toBe(400);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(res.body).toEqual({ error: INVALID, code: "referrer_save_invalid"});
      expect(app.blockedIds).not.toHaveBeenCalled();
      expect(app.save).not.toHaveBeenCalled();
      expect(app.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "denied" }));
    }
  });

  it("answers 400 referrerSaveInvalid for every invalid body without calling the store", async () => {
    for (const body of [
      { saved: true, note: "later" },
      { saved: "yes" },
      { saved: 1 },
      { saved: null },
      { userId: 8 },
      { saved: false, userId: 8 },
      [true],
    ]) {
      const app = makeApp();
      const res = await postSave(app.app, body);
      expect(res.status).toBe(400);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(res.body).toEqual({ error: INVALID, code: "referrer_save_invalid"});
      expect(app.blockedIds).not.toHaveBeenCalled();
      expect(app.save).not.toHaveBeenCalled();
      expect(app.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "denied" }));
    }
  });

  it("answers 503 with the typed sentence when the save dep or the block dep is not wired", async () => {
    const noSave = makeApp({ noSaveDep: true });
    const first = await postSave(noSave.app);
    expect(first.status).toBe(503);
    expect(first.headers["cache-control"]).toBe("private, no-store");
    expect(first.body).toEqual({ error: UNAVAILABLE, code: "referrer_save_unavailable"});
    expect(noSave.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "failure", userId: 7, grantId: 1 }));

    resetAgentCallWindowsForTest();
    const noBlock = makeApp({ noBlockDep: true });
    const second = await postSave(noBlock.app);
    expect(second.status).toBe(503);
    expect(second.headers["cache-control"]).toBe("private, no-store");
    expect(second.body).toEqual({ error: UNAVAILABLE, code: "referrer_save_unavailable"});
    expect(noBlock.save).not.toHaveBeenCalled();
    expect(noBlock.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "failure", userId: 7, grantId: 1 }));
  });

  it("answers the neutral 404 for a blocked pair without calling the store", async () => {
    const app = makeApp({ blocked: true });
    const res = await postSave(app.app);
    expect(res.status).toBe(404);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: NOT_AVAILABLE, code: "referrer_save_not_available"});
    expect(app.blockedIds).toHaveBeenCalledExactlyOnceWith(7, [REQUEST_ID]);
    expect(app.save).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "denied", userId: 7, grantId: 1 }));
  });

  it("answers 503 fail-closed when the block check throws", async () => {
    const app = makeApp({ blockError: new Error("Database unavailable") });
    const res = await postSave(app.app);
    expect(res.status).toBe(503);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: UNAVAILABLE, code: "referrer_save_unavailable"});
    expect(app.save).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "failure", userId: 7, grantId: 1 }));
    expect(JSON.stringify(app.events)).not.toContain("Database unavailable");
  });
});

describe("POST /api/agent/v1/requests/:requestId/save: store refusals map to typed answers (D-443 (2), D-5100000)", () => {
  it("maps the unverified work-email refusal to 403 referrerSaveUnverified", async () => {
    const app = makeApp({ saveError: new Error("Verify your work email before saving referrals") });
    const res = await postSave(app.app);
    expect(res.status).toBe(403);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: UNVERIFIED, code: "referrer_save_unverified"});
    expect(app.save).toHaveBeenCalledExactlyOnceWith(7, REQUEST_ID, true);
    expect(app.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "denied", detail: `request ${REQUEST_ID} saved=true` }));
  });

  it("maps the no-longer-available refusal to 409 referrerSaveNotAvailable", async () => {
    const app = makeApp({ saveError: new Error("This private referral request is no longer available to save") });
    const res = await postSave(app.app, { saved: false });
    expect(res.status).toBe(409);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: NOT_AVAILABLE, code: "referrer_save_not_available"});
    expect(app.save).toHaveBeenCalledExactlyOnceWith(7, REQUEST_ID, false);
    expect(app.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "denied", detail: `request ${REQUEST_ID} saved=false` }));
  });

  it("maps Database unavailable and any other throw to 503 without forwarding SQL, emails or another account's data", async () => {
    const db = makeApp({ saveError: new Error("Database unavailable") });
    const first = await postSave(db.app);
    expect(first.status).toBe(503);
    expect(first.headers["cache-control"]).toBe("private, no-store");
    expect(first.body).toEqual({ error: UNAVAILABLE, code: "referrer_save_unavailable"});
    expect(db.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "failure" }));

    resetAgentCallWindowsForTest();
    const leak = makeApp({ saveError: new Error("ER_PARSE_ERROR: SELECT email FROM users WHERE email='seeker@example.com'") });
    const second = await postSave(leak.app);
    expect(second.status).toBe(503);
    expect(second.headers["cache-control"]).toBe("private, no-store");
    expect(second.body).toEqual({ error: UNAVAILABLE, code: "referrer_save_unavailable"});
    expect(JSON.stringify(second.body)).not.toMatch(/ER_PARSE_ERROR|SELECT|seeker@example\.com/);
    expect(JSON.stringify(leak.events)).not.toMatch(/ER_PARSE_ERROR|SELECT|seeker@example\.com/);
  });

  it("never forwards extra store fields beyond the strict { requestId, saved } result", async () => {
    const app = makeApp({ saveResult: { requestId: REQUEST_ID, saved: true, companyDomain: "acme.com", jobSeekerId: 55 } as never });
    const res = await postSave(app.app);
    expect(res.status).toBe(503);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: UNAVAILABLE, code: "referrer_save_unavailable"});
    expect(JSON.stringify(res.body)).not.toMatch(/acme\.com|55/);
    expect(JSON.stringify(app.events)).not.toMatch(/acme\.com|\b55\b/);
  });
});

describe("POST /api/agent/v1/requests/:requestId/save (D-443 (2), D-5100000)", () => {
  it("saves with the default empty body and unsaves with { saved: false } through the grant owner's own id", async () => {
    const app = makeApp();
    const saved = await postSave(app.app);
    expect(saved.status).toBe(200);
    expect(saved.headers["cache-control"]).toBe("private, no-store");
    expect(saved.body).toEqual({ requestId: REQUEST_ID, saved: true });
    expect(agentReferrerSaveResultSchema.parse(saved.body)).toEqual({ requestId: REQUEST_ID, saved: true });
    expect(app.blockedIds).toHaveBeenCalledExactlyOnceWith(7, [REQUEST_ID]);
    expect(app.save).toHaveBeenCalledExactlyOnceWith(7, REQUEST_ID, true);
    expect(app.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "success", userId: 7, grantId: 1, detail: `request ${REQUEST_ID} saved=true` }));
    expect(JSON.stringify(app.events)).not.toMatch(/acme\.com|seeker|note/i);

    const unsaved = await postSave(app.app, { saved: false });
    expect(unsaved.status).toBe(200);
    expect(unsaved.headers["cache-control"]).toBe("private, no-store");
    expect(unsaved.body).toEqual({ requestId: REQUEST_ID, saved: false });
    expect(app.save).toHaveBeenLastCalledWith(7, REQUEST_ID, false);
    expect(app.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "success", detail: `request ${REQUEST_ID} saved=false` }));
  });

  it("saves with no body at all (optional body defaults to saved: true)", async () => {
    const app = makeApp();
    const res = await auth(request(app.app).post(URL));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ requestId: REQUEST_ID, saved: true });
    expect(app.save).toHaveBeenCalledExactlyOnceWith(7, REQUEST_ID, true);
  });

  it("works with a draft-only grant and ignores query ids in favour of the grant owner's own id", async () => {
    const app = makeApp({ userId: 9, grant: grantFor({ userId: 9, canLookup: false, canDraft: true, canSend: false }) });
    const res = await auth(request(app.app).post(`${URL}?userId=8&id=2&referrerId=5`)).send({ saved: false });
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ requestId: REQUEST_ID, saved: false });
    expect(app.blockedIds).toHaveBeenCalledExactlyOnceWith(9, [REQUEST_ID]);
    expect(app.save).toHaveBeenCalledExactlyOnceWith(9, REQUEST_ID, false);
    expect(app.save).not.toHaveBeenCalledWith(8, expect.anything(), expect.anything());
  });

  it("is idempotent on a repeat: the same saved value answers the same { requestId, saved } with no error", async () => {
    const app = makeApp();
    const first = await postSave(app.app, { saved: true });
    const repeat = await postSave(app.app, { saved: true });
    expect(first.status).toBe(200);
    expect(repeat.status).toBe(200);
    expect(repeat.body).toEqual(first.body);
    expect(app.save).toHaveBeenCalledTimes(2);
    expect(app.save).toHaveBeenNthCalledWith(1, 7, REQUEST_ID, true);
    expect(app.save).toHaveBeenNthCalledWith(2, 7, REQUEST_ID, true);
  });

  it("adds no read route for saving a request", async () => {
    const app = makeApp();
    const res = await auth(request(app.app).get(URL));
    expect(res.status).toBe(404);
    expect(app.save).not.toHaveBeenCalled();
  });
});

describe("agent referrer save auth refusals (D-443 (2), D-5100000)", () => {
  it("refuses a missing or invalid key, a revoked or expired grant and a paused seeker as the other routes do", async () => {
    const missing = makeApp({ grant: undefined });
    expect((await postSave(missing.app)).status).toBe(401);
    expect(missing.save).not.toHaveBeenCalled();

    const bad = makeApp();
    expect((await request(bad.app).post(URL).set("Authorization", "Bearer nope").send({})).status).toBe(401);
    expect(bad.save).not.toHaveBeenCalled();

    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    expect((await postSave(revoked.app)).status).toBe(401);
    expect(revoked.save).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) });
    expect((await postSave(expired.app)).status).toBe(401);
    expect(expired.save).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const paused = makeApp({ paused: true });
    expect((await postSave(paused.app)).status).toBe(403);
    expect(paused.save).not.toHaveBeenCalled();
  });

  it("answers 429 with the plain rate sentence once the grant's hourly call cap is spent", async () => {
    const app = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) {
      const res = await postSave(app.app);
      expect(res.status, `i=${i} body=${JSON.stringify(res.body)}`).toBe(200);
    }
    const over = await postSave(app.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
  });

  it("answers 429 with Retry-After once the route's own 60-per-minute limiter is spent", async () => {
    const app = makeApp();
    let nextId = 100;
    app.findGrantByKeyHash.mockImplementation(async () => grantFor({ id: nextId++ }));
    for (let i = 0; i < 60; i += 1) expect((await postSave(app.app)).status).toBe(200);
    const over = await postSave(app.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
    expect(over.headers["retry-after"]).toBeDefined();
    expect(over.headers["cache-control"]).toBe("private, no-store");
  });
});

describe("the person's save route stays session-only and unchanged (D-443 (2), D-5100000)", () => {
  it("answers an agent Bearer 401 on the person route while the grant route acts for the grant owner", async () => {
    const activity: Array<Record<string, unknown>> = [];
    const personSave = vi.fn(async (_userId: number, requestId: number, saved: boolean) => ({ requestId, saved }));
    const agentSave = vi.fn(async (_userId: number, requestId: number, saved: boolean) => ({ requestId, saved }));
    const blockedIds = vi.fn(async () => new Set<number>());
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
      saveCompanyReferralRequest: personSave as never,
      extendReferredDeadlineTx: async () => ({ extended: true, replayed: false }),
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
      getBlockedReferralRequestIds: blockedIds as unknown as NonNullable<SeekerAgentRouteDeps["getBlockedReferralRequestIds"]>,
      saveReferralRequest: agentSave as unknown as NonNullable<SeekerAgentRouteDeps["saveReferralRequest"]>,
    });

    const personWithAgentKey = await auth(request(app).post(PERSON_URL)).send({ saved: true });
    expect(personWithAgentKey.status).toBe(401);
    expect(personWithAgentKey.body).toEqual({ error: "Sign in to save a private request" });
    expect(personSave).not.toHaveBeenCalled();

    const personWithSession = await request(app).post(PERSON_URL).set("x-session", "referrer").send({ saved: false });
    expect(personWithSession.status).toBe(200);
    expect(personWithSession.body).toEqual({ requestId: REQUEST_ID, saved: false });
    expect(personSave).toHaveBeenCalledWith(7, REQUEST_ID, false);
    expect(activity).toContainEqual(expect.objectContaining({ actorUserId: 7, action: "company_referral.unsaved", outcome: "success", resourceType: "referral_request", resourceId: REQUEST_ID }));

    const personDefault = await request(app).post(PERSON_URL).set("x-session", "referrer").send({});
    expect(personDefault.status).toBe(200);
    expect(personDefault.body).toEqual({ requestId: REQUEST_ID, saved: true });
    expect(personSave).toHaveBeenLastCalledWith(7, REQUEST_ID, true);
    expect(activity).toContainEqual(expect.objectContaining({ actorUserId: 7, action: "company_referral.saved", outcome: "success", resourceType: "referral_request", resourceId: REQUEST_ID }));

    const agentWithSession = await request(app).post(URL).set("x-session", "referrer").send({});
    expect(agentWithSession.status).toBe(401);
    expect(agentSave).not.toHaveBeenCalled();

    const agentWithKey = await postSave(app);
    expect(agentWithKey.status).toBe(200);
    expect(agentWithKey.headers["cache-control"]).toBe("private, no-store");
    expect(agentWithKey.body).toEqual({ requestId: REQUEST_ID, saved: true });
    expect(blockedIds).toHaveBeenCalledWith(7, [REQUEST_ID]);
    expect(agentSave).toHaveBeenCalledWith(7, REQUEST_ID, true);
    expect(events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "success", userId: 7, grantId: 1 }));
  });
});
