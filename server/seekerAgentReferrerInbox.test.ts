// AGENT-ACT-referrer-inbox (D-443 (2), D-680000): an agent acting for a verified referrer reads
// the grant owner's own private referral inbox through the grant surface — the same verified
// work email, `listCompanyReferralInboxByState` store and block/company/first-look/rules/
// sandbox rules the person's GET /api/company-referrals/inbox route uses, always on the grant
// owner's own id and through a strict allow-list. Any live grant reads (read-only, no send
// scope); an invalid scope is a typed 400; no verified work email is a typed 403; and the audit
// event carries only the outcome — never count, scope, title, company, seeker identity or status.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AGENT_ERROR, AGENT_HOURLY_CALL_CAP, agentReferrerInboxResponseSchema, type AgentReferrerInboxResponse,
} from "../shared/seekerAgents";
import { BlockCheckUnavailableError } from "./blocksRoutes";
import { registerPrivateReferralRoutes, type PrivateReferralRouteDeps } from "./privateReferralRoutes";
import {
  registerSeekerAgentRoutes, resetAgentCallWindowsForTest,
  type GrantRow, type SeekerAgentRouteDeps,
} from "./seekerAgentRoutes";

const NOW = new Date("2026-12-30T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "e".repeat(64);
const READ = "/api/agent/v1/referrer/inbox";
const PERSON_READ = "/api/company-referrals/inbox";
const UNAVAILABLE = AGENT_ERROR.referrerInboxUnavailable;
const UNVERIFIED = AGENT_ERROR.referrerInboxUnverified;
const SCOPE_ERROR = AGENT_ERROR.referrerInboxScope;
const ACTION = "agent.referrer_inbox_read";

const ROW = {
  id: 42,
  publicRef: "R-7KQ3M",
  companyDomain: "acme.com",
  companyName: "Acme",
  companyInitials: "A",
  jobFunction: "Engineering",
  status: "pending",
  createdAt: "2026-12-28T09:00:00.000Z",
  targetRoleUrl: "https://acme.com/jobs/42",
  isClaimedByYou: false,
  unreadMessageCount: 2,
  attachmentCount: 1,
  expiresAt: "2027-01-04T09:00:00.000Z",
  waitingForCoverage: false,
  coverageVisibleAt: "2026-12-28T09:00:00.000Z",
  decisionDueAt: null,
  jobTitle: "Senior Backend Engineer",
  askStrength: "strong",
  differentField: false,
  askedYouDirectly: false,
};

const INBOX: AgentReferrerInboxResponse = {
  requests: [ROW],
  scope: "new",
  hasEverReviewed: true,
  waitingCount: 3,
};

const EMPTY_INBOX: AgentReferrerInboxResponse = { requests: [], scope: "saved", hasEverReviewed: false };

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "inbox-bot", keyPrefix: "swa_eeee", canLookup: true, canDraft: true, canSend: false, autoSend: false,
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
  inbox?: AgentReferrerInboxResponse;
  access?: { workEmailDomain: string; reverifyRequired?: boolean } | null;
  accessError?: unknown;
  loadError?: unknown;
} = {}): Harness {
  const userId = options.userId ?? 7;
  const events: Harness["events"] = [];
  const access = vi.fn(async (_userId: number) => {
    if (options.accessError) throw options.accessError;
    return "access" in options ? options.access : { workEmailDomain: "acme.com" };
  });
  const load = vi.fn(async (_userId: number, _scope: "new" | "saved" | "completed") => {
    if (options.loadError) throw options.loadError;
    return options.inbox ?? INBOX;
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
      referrerInbox: {
        access: access as unknown as NonNullable<SeekerAgentRouteDeps["referrerInbox"]>["access"],
        load: load as unknown as NonNullable<SeekerAgentRouteDeps["referrerInbox"]>["load"],
      },
    }),
  });
  return { app, events, access, load, findGrantByKeyHash };
}

afterEach(() => { resetAgentCallWindowsForTest(); });

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const readRequest = (app: express.Express) => auth(request(app).get(READ));

describe("shared agent referrer inbox contract (D-443 (2), D-680000)", () => {
  it("parses the strict allow-listed inbox strictly and has typed sentences", () => {
    expect(agentReferrerInboxResponseSchema.parse(INBOX)).toEqual(INBOX);
    expect(agentReferrerInboxResponseSchema.parse(EMPTY_INBOX)).toEqual(EMPTY_INBOX);
    // Nullable fields and the optional direct flag survive; absent waitingCount is valid.
    const minimal = agentReferrerInboxResponseSchema.parse({
      requests: [{
        ...ROW, companyName: null, companyInitials: null, jobFunction: null, targetRoleUrl: null, attachmentCount: null,
        expiresAt: null, waitingForCoverage: null, coverageVisibleAt: null, decisionDueAt: null, jobTitle: null,
        askStrength: null, differentField: null, askedYouDirectly: undefined,
      }],
      scope: "completed",
      hasEverReviewed: true,
    });
    expect(minimal.requests[0].companyName).toBeNull();
    expect(minimal.waitingCount).toBeUndefined();
    expect("askedYouDirectly" in (agentReferrerInboxResponseSchema.parse(EMPTY_INBOX) as object)).toBe(false);

    // Strict: unknown fields and bad values are refused.
    expect(agentReferrerInboxResponseSchema.safeParse({ ...INBOX, extra: 1 }).success).toBe(false);
    expect(agentReferrerInboxResponseSchema.safeParse({ ...INBOX, requests: [{ ...ROW, seekerName: "Asha" }] }).success).toBe(false);
    expect(agentReferrerInboxResponseSchema.safeParse({ ...INBOX, requests: [{ ...ROW, publicRef: "R-OINL1" }] }).success).toBe(false);
    expect(agentReferrerInboxResponseSchema.safeParse({ ...INBOX, requests: [{ ...ROW, status: "bogus" }] }).success).toBe(false);
    expect(agentReferrerInboxResponseSchema.safeParse({ ...INBOX, requests: [{ ...ROW, unreadMessageCount: -1 }] }).success).toBe(false);
    expect(agentReferrerInboxResponseSchema.safeParse({ ...INBOX, scope: "all" }).success).toBe(false);
    expect(agentReferrerInboxResponseSchema.safeParse({ ...INBOX, waitingCount: -1 }).success).toBe(false);
    expect(agentReferrerInboxResponseSchema.safeParse({ ...INBOX, requests: [ROW, { ...ROW, id: 0 }] }).success).toBe(false);

    expect(UNVERIFIED).toBe("Verify your work email to view your referral inbox.");
    expect(SCOPE_ERROR).toBe("Choose new, saved or completed.");
    expect(UNAVAILABLE).toBe("We could not load your referral inbox right now. Try again in a moment.");
  });
});

describe("agent referrer inbox switches, scope and unavailable store (D-443 (2), D-680000)", () => {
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
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: UNAVAILABLE, code: "referrer_inbox_unavailable"});
    expect(app.access).not.toHaveBeenCalled();
    expect(app.load).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "failure", userId: 7, grantId: 1 }));
  });

  it("answers 400 with the typed scope sentence for an invalid scope and never calls access or load", async () => {
    for (const query of ["?scope=bogus", "?scope=", "?scope=NEW", "?scope=new&scope=saved"]) {
      resetAgentCallWindowsForTest();
      const app = makeApp();
      const res = await auth(request(app.app).get(`${READ}${query}`));
      expect(res.status, query).toBe(400);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(res.body).toEqual({ error: SCOPE_ERROR, code: "referrer_inbox_scope"});
      expect(app.access).not.toHaveBeenCalled();
      expect(app.load).not.toHaveBeenCalled();
      expect(app.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "denied", userId: 7, grantId: 1 }));
    }
  });

  it("answers 503 with the typed sentence when the access check fails, never calling the store", async () => {
    const app = makeApp({ accessError: new Error("Database unavailable") });
    const res = await readRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: UNAVAILABLE, code: "referrer_inbox_unavailable"});
    expect(app.access).toHaveBeenCalledExactlyOnceWith(7);
    expect(app.load).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "failure", userId: 7, grantId: 1 }));
  });

  it("answers 503 with the typed sentence when the inbox store or block check fails and records a failure", async () => {
    for (const error of [new Error("Database unavailable"), new BlockCheckUnavailableError()]) {
      resetAgentCallWindowsForTest();
      const app = makeApp({ loadError: error });
      const res = await readRequest(app.app);
      expect(res.status).toBe(503);
      expect(res.body).toEqual({ error: UNAVAILABLE, code: "referrer_inbox_unavailable"});
      expect(app.access).toHaveBeenCalledExactlyOnceWith(7);
      expect(app.load).toHaveBeenCalledExactlyOnceWith(7, "new");
      expect(app.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "failure", userId: 7, grantId: 1 }));
    }
  });

  it("answers 403 with the typed sentence and never calls the store when the work email is unverified", async () => {
    const app = makeApp({ access: null });
    const res = await readRequest(app.app);
    expect(res.status).toBe(403);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: UNVERIFIED, code: "referrer_inbox_unverified"});
    expect(app.access).toHaveBeenCalledExactlyOnceWith(7);
    expect(app.load).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "denied", userId: 7, grantId: 1 }));
  });

  it("answers 403 with the typed sentence and never calls the store when the work email needs re-verifying", async () => {
    const app = makeApp({ access: { workEmailDomain: "acme.com", reverifyRequired: true } });
    const res = await readRequest(app.app);
    expect(res.status).toBe(403);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: UNVERIFIED, code: "referrer_inbox_unverified"});
    expect(app.access).toHaveBeenCalledExactlyOnceWith(7);
    expect(app.load).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "denied", userId: 7, grantId: 1 }));
  });
});

describe("GET /api/agent/v1/referrer/inbox (D-443 (2), D-680000)", () => {
  it("lets any live grant read only the grant owner's own inbox for each scope, no-store, with the strict payload", async () => {
    for (const [scope, inbox] of [["new", INBOX], ["saved", EMPTY_INBOX], ["completed", { ...INBOX, scope: "completed" as const }]] as const) {
      for (const grant of [
        grantFor({ canLookup: true, canDraft: false, canSend: false }),
        grantFor({ canLookup: false, canDraft: true, canSend: false }),
        grantFor({ canLookup: false, canDraft: false, canSend: false }),
        grantFor({ canSend: true }),
      ]) {
        resetAgentCallWindowsForTest();
        const app = makeApp({ grant, inbox });
        const res = await readRequest(app.app).query({ scope, userId: 8, role: "referrer" });
        expect(res.status).toBe(200);
        expect(res.headers["cache-control"]).toBe("private, no-store");
        expect(res.body).toEqual(inbox);
        expect(agentReferrerInboxResponseSchema.parse(res.body)).toEqual(inbox);
        expect(app.access).toHaveBeenCalledExactlyOnceWith(7);
        expect(app.load).toHaveBeenCalledExactlyOnceWith(7, scope);
        expect(app.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "success", userId: 7, grantId: 1 }));
        const readEvents = app.events.filter(item => item.action === ACTION);
        expect(readEvents).toHaveLength(1);
        expect(readEvents[0]?.detail ?? null).toBeNull();
        expect(JSON.stringify(app.events)).not.toMatch(/acme\.com|Acme|Senior Backend|Engineering|R-7KQ3M|pending|waitingCount|"scope"|hasEverReviewed|unread/);
      }
    }
  });

  it("defaults to the new scope when scope is absent and ignores every other query parameter", async () => {
    const app = makeApp();
    const res = await readRequest(app.app).query({ limit: 9, status: "approved", scope: undefined });
    expect(res.status).toBe(200);
    expect(app.load).toHaveBeenCalledExactlyOnceWith(7, "new");
    expect(res.body.scope).toBe("new");
  });

  it("carries an empty inbox and omitted waitingCount as a valid 200", async () => {
    const app = makeApp({ inbox: EMPTY_INBOX });
    const res = await readRequest(app.app).query({ scope: "saved" });
    expect(res.status).toBe(200);
    expect(res.body).toEqual(EMPTY_INBOX);
    expect(res.body.requests).toEqual([]);
    expect(res.body.hasEverReviewed).toBe(false);
    expect("waitingCount" in res.body).toBe(false);
  });

  it("always reads the grant owner's own id, never another account", async () => {
    const app = makeApp({ userId: 9, grant: grantFor({ userId: 9 }) });
    const res = await readRequest(app.app).query({ userId: 8, scope: "completed" });
    expect(res.status).toBe(200);
    expect(app.access).toHaveBeenCalledExactlyOnceWith(9);
    expect(app.load).toHaveBeenCalledExactlyOnceWith(9, "completed");
  });

  it("carries only the outcome in the audit event, never inbox data", async () => {
    const app = makeApp();
    expect((await readRequest(app.app)).status).toBe(200);
    expect(app.events.filter(item => item.action === ACTION)).toEqual([{
      userId: 7, grantId: 1, agentName: "inbox-bot", action: ACTION, outcome: "success",
    }]);
  });

  it("answers 404 for write methods: no write route is added", async () => {
    for (const method of ["post", "put", "delete"] as const) {
      resetAgentCallWindowsForTest();
      const app = makeApp();
      const res = await auth((request(app.app) as unknown as Record<string, (url: string) => request.Test>)[method](READ));
      expect(res.status).toBe(404);
      expect(app.load).not.toHaveBeenCalled();
    }
  });
});

describe("agent referrer inbox auth refusals (D-443 (2), D-680000)", () => {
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
});

describe("the person's inbox route stays session-only and unchanged (D-443 (2), D-680000)", () => {
  it("answers an agent Bearer 401 on /api/company-referrals/inbox while the grant route serves the same allow-listed row", async () => {
    const events: Harness["events"] = [];
    const activity: Array<{ action: string; outcome?: string }> = [];
    const storedRows = [{
      id: 42, companyDomain: "acme.com", jobFunction: "Engineering", status: "pending",
      createdAt: new Date("2026-12-28T09:00:00.000Z"), referrerId: null, queueAllocationId: null, savedByYouAt: null,
      waitingForCoverage: false, coverageVisibleAt: new Date("2026-12-28T09:00:00.000Z"), attachmentCount: 1,
      targetRoleUrl: "https://acme.com/jobs/42", decisionDueAt: null, unreadMessageCount: 2, isClaimedByYou: false,
      askStrength: "strong", differentField: false, jobTitle: "Senior Backend Engineer",
    }];
    const listCompanyReferralInboxByState = vi.fn(async (_userId: number, _scope: string) => storedRows);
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
      resolveIdentity: async req => req.header("x-session") === "member" ? { account: { id: 7 } } : undefined,
      listCompanyReferralInboxByState,
      getBlockedReferralRequestIds: async () => new Set<number>(),
      hasEverReviewedReferral: async () => true,
      countWaitingPoolRequestsForReferrer: async () => 0,
      resolveCompanyIdentities: async () => new Map(),
      recordActivity: async (entry: { action: string; outcome?: string }) => { activity.push(entry); },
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
      referrerInbox: {
        access: (async () => ({ workEmailDomain: "acme.com" })) as unknown as NonNullable<SeekerAgentRouteDeps["referrerInbox"]>["access"],
        load: (async () => INBOX) as unknown as NonNullable<SeekerAgentRouteDeps["referrerInbox"]>["load"],
      },
    });

    const personWithAgentKey = await auth(request(app).get(PERSON_READ));
    expect(personWithAgentKey.status).toBe(401);
    expect(personWithAgentKey.body).toEqual({ error: "Sign in to view employee requests" });
    expect(listCompanyReferralInboxByState).not.toHaveBeenCalled();

    const personWithSession = await request(app).get(PERSON_READ).set("x-session", "member");
    expect(personWithSession.status).toBe(200);
    expect(listCompanyReferralInboxByState).toHaveBeenCalledWith(7, "new");
    expect(personWithSession.body.requests).toHaveLength(1);
    expect(personWithSession.body.requests[0].id).toBe(42);
    expect(personWithSession.body.requests[0].publicRef).toMatch(/^R-[0-9A-HJKMNP-TV-Z]{5}$/);
    expect(activity).toContainEqual(expect.objectContaining({ action: "company_referral.inbox_viewed", outcome: "success" }));

    const agentWithoutKey = await request(app).get(READ).set("x-session", "member");
    expect(agentWithoutKey.status).toBe(401);

    const agentWithKey = await readRequest(app);
    expect(agentWithKey.status).toBe(200);
    expect(agentWithKey.body.requests).toHaveLength(1);
    expect(agentWithKey.body.requests[0]).toEqual(INBOX.requests[0]);
    expect(events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "success", userId: 7, grantId: 1 }));
    expect(JSON.stringify(events)).not.toMatch(/acme\.com|Acme|Senior Backend|Engineering|R-7KQ3M|pending/);
  });
});
