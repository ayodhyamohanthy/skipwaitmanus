// AGENT-ACT-referrer-colleague-invite (D-443 (2), D-750000000000): an agent acting for a verified
// referrer reads the grant owner's own colleague invite — the verified company domain and the count
// of waiting referral requests the person's GET /api/referrer/colleague-invite route and the
// `/referrer-home` "Bring a colleague" card read — through the grant surface, on the same
// verified-work-email check and `countColleagueWaitingRequests` aggregate, always on the grant
// owner's own id, through the shared strict `{ companyDomain, waitingCount }` schema. Any live
// grant reads (read-only, no scope); no verified work email is a typed 403; either switch off is a
// 404 before identity or store work; and the audit event carries only the outcome — never the
// company domain or the count.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { colleagueInviteResponseSchema, type ColleagueInvite } from "../shared/colleagueInvite";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP } from "../shared/seekerAgents";
import { registerColleagueInviteRoutes, type ColleagueInviteRouteDeps } from "./colleagueInviteRoutes";
import { createMemoryStepUpStore } from "./referrerStepUp";
import {
  registerSeekerAgentRoutes, resetAgentCallWindowsForTest,
  type GrantRow, type SeekerAgentRouteDeps,
} from "./seekerAgentRoutes";

const NOW = new Date("2026-12-30T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "f".repeat(64);
const READ = "/api/agent/v1/referrer/colleague-invite";
const PERSON_READ = "/api/referrer/colleague-invite";
const UNAVAILABLE = AGENT_ERROR.referrerColleagueInviteUnavailable;
const UNVERIFIED = AGENT_ERROR.referrerColleagueInviteUnverified;
const ACTION = "agent.referrer_colleague_invite_read";

const INVITE: ColleagueInvite = { companyDomain: "acme.com", waitingCount: 3 };
const ZERO_INVITE: ColleagueInvite = { companyDomain: "acme.com", waitingCount: 0 };

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "colleague-bot", keyPrefix: "swa_ffff", canLookup: true, canDraft: true, canSend: false, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null; agentName?: string }>;
  access: ReturnType<typeof vi.fn>;
  load: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  inviteEnabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  userId?: number;
  noDep?: boolean;
  invite?: ColleagueInvite;
  access?: { workEmailDomain: string } | null;
  accessError?: unknown;
  loadError?: unknown;
  defaultSwitch?: boolean;
} = {}): Harness {
  const userId = options.userId ?? 7;
  const events: Harness["events"] = [];
  const access = vi.fn(async (_userId: number) => {
    if (options.accessError) throw options.accessError;
    return "access" in options ? options.access : { workEmailDomain: "acme.com" };
  });
  const load = vi.fn(async (_userId: number) => {
    if (options.loadError) throw options.loadError;
    return options.invite ?? INVITE;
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
      referrerColleagueInvite: {
        ...(options.defaultSwitch ? {} : { enabled: () => options.inviteEnabled ?? true }),
        access: access as unknown as NonNullable<SeekerAgentRouteDeps["referrerColleagueInvite"]>["access"],
        load: load as unknown as NonNullable<SeekerAgentRouteDeps["referrerColleagueInvite"]>["load"],
      },
    }),
  });
  return { app, events, access, load, findGrantByKeyHash };
}

afterEach(() => { resetAgentCallWindowsForTest(); });

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const readRequest = (app: express.Express) => auth(request(app).get(READ));

describe("shared agent colleague-invite contract (D-443 (2), D-750000000000)", () => {
  it("reuses the strict person schema and carries the typed sentences", () => {
    expect(colleagueInviteResponseSchema.parse(INVITE)).toEqual(INVITE);
    expect(colleagueInviteResponseSchema.parse(ZERO_INVITE)).toEqual(ZERO_INVITE);
    // Strict: extra private fields, negative or fractional counts and non-company domains are refused.
    expect(colleagueInviteResponseSchema.safeParse({ ...INVITE, extra: 1 }).success).toBe(false);
    expect(colleagueInviteResponseSchema.safeParse({ ...INVITE, seekerName: "Asha" }).success).toBe(false);
    expect(colleagueInviteResponseSchema.safeParse({ ...INVITE, waitingCount: -1 }).success).toBe(false);
    expect(colleagueInviteResponseSchema.safeParse({ ...INVITE, waitingCount: 0.5 }).success).toBe(false);
    expect(colleagueInviteResponseSchema.safeParse({ ...INVITE, companyDomain: "gmail.com" }).success).toBe(false);

    expect(UNVERIFIED).toBe("Verify your work email to see your colleague invite.");
    expect(UNAVAILABLE).toBe("We could not load the colleague invite right now. Try again in a moment.");
  });
});

describe("agent colleague-invite switches and unavailable store (D-443 (2), D-750000000000)", () => {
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

  it("answers 404 while the colleague-invite switch is off, before identity or store work", async () => {
    const off = makeApp({ inviteEnabled: false });
    const res = await readRequest(off.app);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Not found", code: "not_found"});
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.access).not.toHaveBeenCalled();
    expect(off.load).not.toHaveBeenCalled();
    expect(off.events).toEqual([]);
  });

  it("defaults the colleague-invite switch to COLLEAGUE_INVITE_ENABLED (now true) when the dep omits enabled", async () => {
    const app = makeApp({ defaultSwitch: true });
    const res = await readRequest(app.app);
    expect(res.status).toBe(200);
    expect(res.body).toEqual(INVITE);
  });

  it("answers 503 with the typed sentence when the dep is not wired and records a failure", async () => {
    const app = makeApp({ noDep: true });
    const res = await readRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: UNAVAILABLE, code: "referrer_colleague_invite_unavailable"});
    expect(app.access).not.toHaveBeenCalled();
    expect(app.load).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "failure", userId: 7, grantId: 1 }));
  });

  it("answers 503 with the typed sentence when the access check or count read fails, never returning a silent zero", async () => {
    for (const [options, expectedLoadCalls] of [[{ accessError: new Error("Database unavailable") }, 0], [{ loadError: new Error("Database unavailable") }, 1]] as const) {
      resetAgentCallWindowsForTest();
      const app = makeApp(options);
      const res = await readRequest(app.app);
      expect(res.status).toBe(503);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(res.body).toEqual({ error: UNAVAILABLE, code: "referrer_colleague_invite_unavailable"});
      expect(app.access).toHaveBeenCalledExactlyOnceWith(7);
      expect(app.load).toHaveBeenCalledTimes(expectedLoadCalls);
      expect(app.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "failure", userId: 7, grantId: 1 }));
    }
  });

  it("answers 403 with the typed sentence and never calls the count when the work email is unverified", async () => {
    const app = makeApp({ access: null });
    const res = await readRequest(app.app);
    expect(res.status).toBe(403);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: UNVERIFIED, code: "referrer_colleague_invite_unverified"});
    expect(app.access).toHaveBeenCalledExactlyOnceWith(7);
    expect(app.load).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "denied", userId: 7, grantId: 1 }));
  });
});

describe("GET /api/agent/v1/referrer/colleague-invite (D-443 (2), D-750000000000)", () => {
  it("lets any live grant read only the grant owner's own colleague invite, no-store, with the strict payload", async () => {
    for (const grant of [
      grantFor({ canLookup: true, canDraft: false, canSend: false }),
      grantFor({ canLookup: false, canDraft: true, canSend: false }),
      grantFor({ canLookup: false, canDraft: false, canSend: false }),
      grantFor({ canSend: true }),
    ]) {
      resetAgentCallWindowsForTest();
      const app = makeApp({ grant });
      const res = await readRequest(app.app);
      expect(res.status).toBe(200);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(res.body).toEqual(INVITE);
      expect(colleagueInviteResponseSchema.parse(res.body)).toEqual(INVITE);
      expect(app.access).toHaveBeenCalledExactlyOnceWith(7);
      expect(app.load).toHaveBeenCalledExactlyOnceWith(7);
      expect(app.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "success", userId: 7, grantId: 1 }));
      const readEvents = app.events.filter(item => item.action === ACTION);
      expect(readEvents).toHaveLength(1);
      expect(readEvents[0]?.detail ?? null).toBeNull();
      expect(JSON.stringify(app.events)).not.toMatch(/acme\.com|waitingCount|"companyDomain"/);
    }
  });

  it("ignores every other query parameter and never reads another account", async () => {
    const app = makeApp({ userId: 9, grant: grantFor({ userId: 9 }) });
    const res = await readRequest(app.app).query({ userId: 8, companyDomain: "other.example", waitingCount: 99 });
    expect(res.status).toBe(200);
    expect(res.body).toEqual(INVITE);
    expect(app.access).toHaveBeenCalledExactlyOnceWith(9);
    expect(app.load).toHaveBeenCalledExactlyOnceWith(9);
  });

  it("carries a zero waiting count as a valid 200", async () => {
    const app = makeApp({ invite: ZERO_INVITE });
    const res = await readRequest(app.app);
    expect(res.status).toBe(200);
    expect(res.body).toEqual(ZERO_INVITE);
  });

  it("carries only the outcome in the audit event, never the company domain or the count", async () => {
    const app = makeApp();
    expect((await readRequest(app.app)).status).toBe(200);
    expect(app.events.filter(item => item.action === ACTION)).toEqual([{
      userId: 7, grantId: 1, agentName: "colleague-bot", action: ACTION, outcome: "success",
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

describe("agent colleague-invite auth refusals (D-443 (2), D-750000000000)", () => {
  it("refuses a missing or invalid key, a revoked or expired grant and a paused seeker as the other routes do", async () => {
    const missing = makeApp({ grant: undefined });
    expect((await readRequest(missing.app)).status).toBe(401);
    expect(missing.access).not.toHaveBeenCalled();
    expect(missing.load).not.toHaveBeenCalled();

    const bad = makeApp();
    expect((await request(bad.app).get(READ).set("Authorization", "Bearer nope")).status).toBe(401);
    expect(bad.access).not.toHaveBeenCalled();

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
});

describe("the person's colleague-invite route stays session-only and unchanged (D-443 (2), D-750000000000)", () => {
  it("answers an agent Bearer 401 on /api/referrer/colleague-invite while the grant route serves the same strict shape", async () => {
    const events: Harness["events"] = [];
    const loadPersonCount = vi.fn(async (_userId: number, _domain: string) => INVITE.waitingCount);
    const app = express();
    app.use(express.json());
    registerColleagueInviteRoutes(app, {
      resolveIdentity: async req => req.header("x-session") === "member" ? { account: { id: 7, openId: "employee-7" }, sessionAmr: "work_email_otp" } : undefined,
      enabled: () => true,
      getAccess: async () => ({ workEmailDomain: "acme.com" }),
      loadCount: loadPersonCount,
      gate: { store: createMemoryStepUpStore(), verifySessionCookie: async () => null, getAccountByOpenId: async () => undefined, getProfile: async () => undefined },
    } as unknown as ColleagueInviteRouteDeps);
    registerSeekerAgentRoutes(app, {
      enabled: () => true,
      allowedUser: () => true,
      resolveIdentity: async () => ({ account: { id: 7 } }),
      store: {
        findGrantByKeyHash: vi.fn(async () => grantFor()),
        touchLastUsed: async () => undefined,
        isPaused: async () => false,
        recordEvent: async (input: Harness["events"][number]) => { events.push(input); },
      } as unknown as SeekerAgentRouteDeps["store"],
      listCompanies: async () => [],
      prices: async () => ({}) as never,
      quoteCost: () => ({ level: 1, cost: 1 }),
      getCompanyDirectoryEntry: async () => undefined,
      listResumes: async () => [],
      listRequests: async () => [],
      notifySendRequest: async () => undefined,
      now: () => NOW.getTime(),
      referrerColleagueInvite: {
        access: (async () => ({ workEmailDomain: "acme.com" })) as unknown as NonNullable<SeekerAgentRouteDeps["referrerColleagueInvite"]>["access"],
        load: (async () => INVITE) as unknown as NonNullable<SeekerAgentRouteDeps["referrerColleagueInvite"]>["load"],
      },
    });

    const personWithAgentKey = await auth(request(app).get(PERSON_READ));
    expect(personWithAgentKey.status).toBe(401);
    expect(personWithAgentKey.body).toEqual({ error: "Sign in with your work email to continue." });
    expect(loadPersonCount).not.toHaveBeenCalled();

    const personWithSession = await request(app).get(PERSON_READ).set("x-session", "member");
    expect(personWithSession.status).toBe(200);
    expect(loadPersonCount).toHaveBeenCalledWith(7, "acme.com");
    expect(personWithSession.body).toEqual(INVITE);

    const agentWithoutKey = await request(app).get(READ).set("x-session", "member");
    expect(agentWithoutKey.status).toBe(401);

    const agentWithKey = await readRequest(app);
    expect(agentWithKey.status).toBe(200);
    expect(agentWithKey.body).toEqual(INVITE);
    expect(events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "success", userId: 7, grantId: 1 }));
    expect(JSON.stringify(events)).not.toMatch(/acme\.com|waitingCount/);
  });
});
