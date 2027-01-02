// AGENT-ACT-skippie-access (D-443 (2), D-740000): an agent acting for a signed-in person reads the
// grant owner's own Skippy availability verdict through the grant surface — the same
// `SKIPPIE_SEEKER_ENABLED` and `skippieSeekerAllowed` answer and strict `skippyAccessSchema` the
// person's GET /api/skippie/access route and the account menu, /explore and /requests prefetch
// read, always on the grant owner's own id. Any live grant reads (read-only, no `send` scope); the
// audit event carries only the outcome — never allow-list ids, user id, session, resumes or another
// account's verdict.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP } from "../shared/seekerAgents";
import { skippyAccessSchema, type SkippyAccess } from "../shared/skippyAccess";
import { SKIPPIE_SEEKER_DAILY_CAP, rulesAnalyzeFit, type SkippieSeekerDeps } from "./skippieSeeker";
import { registerSkippieSeekerRoutes } from "./skippieSeekerRoutes";
import {
  registerSeekerAgentRoutes, resetAgentCallWindowsForTest,
  type GrantRow, type SeekerAgentRouteDeps,
} from "./seekerAgentRoutes";

const NOW = new Date("2026-12-30T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "a".repeat(64);
const READ = "/api/agent/v1/skippie/access";
const PERSON_READ = "/api/skippie/access";
const UNAVAILABLE = AGENT_ERROR.skippieAccessUnavailable;

const YES: SkippyAccess = { available: true };
const NO: SkippyAccess = { available: false };

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "skippy-bot", keyPrefix: "swa_aaaa", canLookup: true, canDraft: true, canSend: false, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

function makeSkippyDeps(): SkippieSeekerDeps {
  return {
    previewJob: vi.fn(async url => ({ canonicalUrl: url, status: "fresh", employerConfidence: "direct-domain", companyDomain: "acme.com", reason: "Company identified from the job link.", recoveryAction: "Continue to your resume." })),
    fetchJobText: vi.fn(async () => "Senior Backend Engineer at Acme\nNode.js and MySQL"),
    extractResumeText: vi.fn(async () => "Asha Rao\nSenior Backend Engineer\nNode.js, MySQL"),
    analyzeFit: vi.fn(async input => rulesAnalyzeFit(input)),
    getQuote: vi.fn(async () => ({ level: 5, cost: 1, totalAvailable: 3, shortfall: 0 })),
    getOwnedResume: vi.fn(async () => undefined),
    createAsk: vi.fn(async () => ({ requestId: 42, companyDomain: "acme.com", coverageStatus: "covered" as const, notifiedEmployees: 2 })),
    saveTailoredResume: vi.fn(async () => ({ id: 12, fileName: "t.docx" })),
    getBandedOffer: vi.fn(async () => ({ onSale: false })),
    createMoneyCard: vi.fn(() => { throw new Error("no money card in this test"); }),
  };
}

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null }>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
  enabled: ReturnType<typeof vi.fn>;
  allowed: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  userId?: number;
  noDep?: boolean;
  skippieEnabled?: boolean;
  skippieAllowed?: (userId: number) => boolean;
  enabledError?: unknown;
  allowedError?: unknown;
} = {}): Harness {
  const userId = options.userId ?? 7;
  const events: Harness["events"] = [];
  const enabled = vi.fn(() => {
    if (options.enabledError) throw options.enabledError;
    return options.skippieEnabled ?? true;
  });
  const allowed = vi.fn((target: number) => {
    if (options.allowedError) throw options.allowedError;
    return options.skippieAllowed ? options.skippieAllowed(target) : target === userId;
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
      skippie: {
        enabled,
        allowed,
        stateOf: vi.fn(async () => { throw new Error("not used"); }),
        turnOf: vi.fn(async () => { throw new Error("not used"); }),
      },
    }),
  });
  return { app, events, findGrantByKeyHash, enabled, allowed };
}

afterEach(() => resetAgentCallWindowsForTest());

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const readRequest = (app: express.Express) => auth(request(app).get(READ));

describe("shared agent Skippy access contract (D-443 (2), D-740000)", () => {
  it("reuses the person's strict skippyAccessSchema and has the typed unavailable sentence", () => {
    expect(skippyAccessSchema.parse(YES)).toEqual(YES);
    expect(skippyAccessSchema.parse(NO)).toEqual(NO);
    expect(Object.keys(skippyAccessSchema.shape).sort()).toEqual(["available"]);
    expect(skippyAccessSchema.safeParse({ available: true, extra: true }).success).toBe(false);
    expect(skippyAccessSchema.safeParse({ available: "yes" }).success).toBe(false);
    expect(skippyAccessSchema.safeParse({}).success).toBe(false);
    expect(UNAVAILABLE).toBe("Skippy access is unavailable right now. Try again in a moment.");
  });
});

describe("GET /api/agent/v1/skippie/access: switch and failures (D-443 (2), D-740000)", () => {
  it("answers 404 while the agent switch is off, before identity or store work", async () => {
    const off = makeApp({ enabled: false });
    const res = await readRequest(off.app);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Not found", code: "not_found"});
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.enabled).not.toHaveBeenCalled();
    expect(off.allowed).not.toHaveBeenCalled();
    expect(off.events).toEqual([]);
  });

  it("answers 503 with the typed sentence when the dep is not wired and records a failure", async () => {
    const app = makeApp({ noDep: true });
    const res = await readRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: UNAVAILABLE, code: "skippie_access_unavailable"});
    expect(app.enabled).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.skippie_access_read", outcome: "failure", userId: 7, grantId: 1 }));
  });

  it("answers 503 with the typed sentence when the enabled or allowed predicate throws and records a failure", async () => {
    const enabledThrows = makeApp({ enabledError: new Error("flag store down") });
    const first = await readRequest(enabledThrows.app);
    expect(first.status).toBe(503);
    expect(first.headers["cache-control"]).toBe("private, no-store");
    expect(first.body).toEqual({ error: UNAVAILABLE, code: "skippie_access_unavailable"});
    expect(enabledThrows.events).toContainEqual(expect.objectContaining({ action: "agent.skippie_access_read", outcome: "failure", userId: 7, grantId: 1 }));
    expect(JSON.stringify(enabledThrows.events)).not.toContain("flag store down");

    resetAgentCallWindowsForTest();
    const allowedThrows = makeApp({ allowedError: new Error("allow-list down") });
    const second = await readRequest(allowedThrows.app);
    expect(second.status).toBe(503);
    expect(second.headers["cache-control"]).toBe("private, no-store");
    expect(second.body).toEqual({ error: UNAVAILABLE, code: "skippie_access_unavailable"});
    expect(allowedThrows.events).toContainEqual(expect.objectContaining({ action: "agent.skippie_access_read", outcome: "failure", userId: 7, grantId: 1 }));
  });
});

describe("GET /api/agent/v1/skippie/access (D-443 (2), D-740000)", () => {
  it("lets any live grant read the grant owner's own verdict, no-store, with the person route's exact payload", async () => {
    for (const grant of [
      grantFor({ canLookup: true, canDraft: false, canSend: false }),
      grantFor({ canLookup: false, canDraft: true, canSend: false }),
      grantFor({ canSend: true }),
    ]) {
      resetAgentCallWindowsForTest();
      const app = makeApp({ grant });
      const res = await readRequest(app.app);
      expect(res.status).toBe(200);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(skippyAccessSchema.parse(res.body)).toEqual(YES);
      expect(res.body).toEqual(YES);
      expect(app.enabled).toHaveBeenCalledTimes(1);
      expect(app.allowed).toHaveBeenCalledExactlyOnceWith(7);
      expect(app.events).toContainEqual(expect.objectContaining({
        action: "agent.skippie_access_read", outcome: "success", userId: 7, grantId: 1,
      }));
      expect(JSON.stringify(app.events)).not.toMatch(/allowed|allow-list|allowlist|resume|session|available/);
    }
  });

  it("answers an honest 200 available false when the Skippy switch is off or the account is not allowed", async () => {
    const flagOff = makeApp({ skippieEnabled: false });
    const offRes = await readRequest(flagOff.app);
    expect(offRes.status).toBe(200);
    expect(offRes.headers["cache-control"]).toBe("private, no-store");
    expect(offRes.body).toEqual(NO);
    expect(flagOff.allowed).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const notAllowed = makeApp({ skippieAllowed: () => false });
    const notAllowedRes = await readRequest(notAllowed.app);
    expect(notAllowedRes.status).toBe(200);
    expect(notAllowedRes.headers["cache-control"]).toBe("private, no-store");
    expect(notAllowedRes.body).toEqual(NO);
    expect(notAllowed.allowed).toHaveBeenCalledExactlyOnceWith(7);
  });

  it("always reads the grant owner's own id, never another account, and ignores query params", async () => {
    const app = makeApp({ userId: 9, grant: grantFor({ userId: 9 }), skippieAllowed: target => target === 9 });
    const res = await readRequest(app.app);
    expect(res.status).toBe(200);
    expect(res.body).toEqual(YES);
    expect(app.allowed).toHaveBeenCalledExactlyOnceWith(9);

    const query = await auth(request(app.app).get(`${READ}?userId=8`));
    expect(query.status).toBe(200);
    expect(app.allowed).toHaveBeenCalledTimes(2);
    expect(app.allowed).toHaveBeenLastCalledWith(9);
    expect(app.allowed).not.toHaveBeenCalledWith(8);
  });
});

describe("agent Skippy access auth refusals (D-443 (2), D-740000)", () => {
  it("refuses a missing or invalid key, a revoked or expired grant and a paused seeker as the other routes do", async () => {
    const missing = makeApp({ grant: undefined });
    expect((await readRequest(missing.app)).status).toBe(401);
    expect(missing.enabled).not.toHaveBeenCalled();
    expect(missing.allowed).not.toHaveBeenCalled();

    const bad = makeApp();
    expect((await request(bad.app).get(READ).set("Authorization", "Bearer nope")).status).toBe(401);
    expect(bad.enabled).not.toHaveBeenCalled();

    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    expect((await readRequest(revoked.app)).status).toBe(401);
    expect(revoked.enabled).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) });
    expect((await readRequest(expired.app)).status).toBe(401);
    expect(expired.enabled).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const paused = makeApp({ paused: true });
    expect((await readRequest(paused.app)).status).toBe(403);
    expect(paused.enabled).not.toHaveBeenCalled();
  });

  it("answers 429 with the plain rate sentence once the grant's hourly call cap is spent", async () => {
    const app = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) expect((await readRequest(app.app)).status).toBe(200);
    const over = await readRequest(app.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
  });

  it("answers 429 with Retry-After once the route's own 30-per-minute limiter is spent", async () => {
    const app = makeApp();
    for (let i = 0; i < 30; i += 1) {
      resetAgentCallWindowsForTest();
      expect((await readRequest(app.app)).status).toBe(200);
    }
    resetAgentCallWindowsForTest();
    const over = await readRequest(app.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
    expect(over.headers["cache-control"]).toBe("private, no-store");
    expect(over.headers["retry-after"]).toBeDefined();
  });
});

describe("the person's Skippy access route stays session-only and unchanged (D-443 (2), D-740000)", () => {
  function sharedApp() {
    const enabled = vi.fn(() => true);
    const allowed = vi.fn((userId: number) => userId === 7);
    const events: Harness["events"] = [];
    const findGrantByKeyHash = vi.fn(async () => grantFor());
    const store = {
      findGrantByKeyHash,
      touchLastUsed: async () => undefined,
      isPaused: async () => false,
      recordEvent: async (input: Harness["events"][number]) => { events.push(input); },
    } as unknown as SeekerAgentRouteDeps["store"];
    const app = express();
    app.use(express.json());
    registerSkippieSeekerRoutes(app, {
      resolveIdentity: async req => req.header("x-session") === "member" ? { account: { id: 7, role: "user" } } : undefined,
      recordActivity: () => undefined,
      enabled,
      allowed,
      deps: () => makeSkippyDeps(),
      listOwnedResumes: async () => [],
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
      skippie: {
        enabled: () => enabled(),
        allowed,
        stateOf: async () => ({ session: { step: "job_link" }, resumes: [], dailyCap: SKIPPIE_SEEKER_DAILY_CAP }) as never,
        turnOf: async () => ({ status: "failed" }) as never,
      },
    });
    return { app, enabled, allowed, events, findGrantByKeyHash };
  }

  it("keeps the person route session-only and serves the same verdict on the grant route", async () => {
    const shared = sharedApp();
    const personWithAgentKey = await auth(request(shared.app).get(PERSON_READ));
    expect(personWithAgentKey.status).toBe(401);
    expect(personWithAgentKey.body).toEqual({ error: "Sign in to continue" });
    expect(shared.allowed).not.toHaveBeenCalled();

    const personWithSession = await request(shared.app).get(PERSON_READ).set("x-session", "member");
    expect(personWithSession.status).toBe(200);
    expect(personWithSession.headers["cache-control"]).toBe("private, no-store");
    expect(skippyAccessSchema.parse(personWithSession.body)).toEqual(YES);
    expect(shared.allowed).toHaveBeenCalledWith(7);

    const agentWithSession = await request(shared.app).get(READ).set("x-session", "member");
    expect(agentWithSession.status).toBe(401);
    expect(shared.findGrantByKeyHash).not.toHaveBeenCalled();

    const agentWithKey = await readRequest(shared.app);
    expect(agentWithKey.status).toBe(200);
    expect(agentWithKey.headers["cache-control"]).toBe("private, no-store");
    expect(agentWithKey.body).toEqual(personWithSession.body);
    expect(shared.events).toContainEqual(expect.objectContaining({
      action: "agent.skippie_access_read", outcome: "success", userId: 7, grantId: 1,
    }));
  });

  it("adds no write route for Skippy access", async () => {
    const shared = sharedApp();
    for (const method of ["post", "put", "patch", "delete"] as const) {
      const res = await (request(shared.app) as unknown as Record<string, (path: string) => request.Test>)[method](READ).set("Authorization", `Bearer ${KEY}`);
      expect(res.status, `${method} ${READ}`).toBe(404);
    }
    expect(shared.events).toEqual([]);
  });
});
