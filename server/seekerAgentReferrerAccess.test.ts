// AGENT-ACT-referrer-access (D-443 (2), D-620000): an agent acting for a referrer reads the grant
// owner's own work-email access verdict through the grant surface — the same
// `getVerifiedWorkEmailAccess` + `attachCompanyIdentities` helpers the person's
// GET /api/company-referrals/access route uses, always on the grant owner's own id. Any live grant
// reads (read-only, no send scope); an unverified verdict is a valid 200 with
// `verifiedCompanyAccess: false` and null fields, never a 403; the audit event carries only the
// outcome — never the domain, company, initials, verified boolean or reverifyRequired.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AGENT_ERROR, AGENT_HOURLY_CALL_CAP, agentReferrerAccessResponseSchema,
  type AgentReferrerAccessResponse,
} from "../shared/seekerAgents";
import { registerPrivateReferralRoutes, type PrivateReferralRouteDeps } from "./privateReferralRoutes";
import {
  registerSeekerAgentRoutes, resetAgentCallWindowsForTest,
  type GrantRow, type SeekerAgentRouteDeps,
} from "./seekerAgentRoutes";

const NOW = new Date("2026-12-30T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "e".repeat(64);
const READ = "/api/agent/v1/referrer/access";
const PERSON_READ = "/api/company-referrals/access";
const UNAVAILABLE = AGENT_ERROR.referrerAccessUnavailable;

const VERIFIED: AgentReferrerAccessResponse = {
  verifiedCompanyAccess: true,
  workEmailDomain: "acme.com",
  companyName: "Acme",
  companyInitials: "A",
  reverifyRequired: false,
};
const UNVERIFIED: AgentReferrerAccessResponse = {
  verifiedCompanyAccess: false,
  workEmailDomain: null,
  companyName: null,
  companyInitials: null,
};

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "access-bot", keyPrefix: "swa_eeee", canLookup: true, canDraft: true, canSend: false, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null }>;
  load: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  userId?: number;
  noDep?: boolean;
  verdict?: AgentReferrerAccessResponse;
  loadError?: unknown;
} = {}): Harness {
  const userId = options.userId ?? 7;
  const events: Harness["events"] = [];
  const load = vi.fn(async (_userId: number): Promise<AgentReferrerAccessResponse> => {
    if (options.loadError) throw options.loadError;
    return options.verdict ?? VERIFIED;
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
      referrerAccess: {
        load: load as unknown as NonNullable<SeekerAgentRouteDeps["referrerAccess"]>["load"],
      },
    }),
  });
  return { app, events, load, findGrantByKeyHash };
}

afterEach(() => { resetAgentCallWindowsForTest(); vi.unstubAllEnvs(); });

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const readRequest = (app: express.Express) => auth(request(app).get(READ));

describe("shared agent referrer-access contract (D-443 (2), D-620000)", () => {
  it("is a strict schema for the base verdict and has a typed unavailable sentence", () => {
    expect(agentReferrerAccessResponseSchema.parse(VERIFIED)).toEqual(VERIFIED);
    expect(agentReferrerAccessResponseSchema.parse(UNVERIFIED)).toEqual(UNVERIFIED);
    expect(agentReferrerAccessResponseSchema.parse({ ...VERIFIED, reverifyRequired: true })).toEqual({ ...VERIFIED, reverifyRequired: true });
    expect(agentReferrerAccessResponseSchema.safeParse({ ...VERIFIED, codeRequired: true }).success).toBe(false);
    expect(agentReferrerAccessResponseSchema.safeParse({ ...VERIFIED, openReferralsAvailable: true }).success).toBe(false);
    expect(agentReferrerAccessResponseSchema.safeParse({ ...VERIFIED, referrerSearchAvailable: true }).success).toBe(false);
    expect(agentReferrerAccessResponseSchema.safeParse({ ...VERIFIED, inboxNew: [] }).success).toBe(false);
    expect(agentReferrerAccessResponseSchema.safeParse({ ...VERIFIED, verifiedCompanyAccess: "yes" }).success).toBe(false);
    expect(agentReferrerAccessResponseSchema.safeParse({ ...VERIFIED, reverifyRequired: "no" }).success).toBe(false);
    expect(agentReferrerAccessResponseSchema.safeParse({ verifiedCompanyAccess: true }).success).toBe(false);
    expect(UNAVAILABLE).toBe("Your company-email access is unavailable right now. Try again in a moment.");
  });
});

describe("agent referrer-access switches and unavailable verdict (D-443 (2), D-620000)", () => {
  it("answers 404 while the agent switch is off, before identity or store work", async () => {
    const off = makeApp({ enabled: false });
    const res = await readRequest(off.app);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Not found", code: "not_found"});
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.load).not.toHaveBeenCalled();
    expect(off.events).toEqual([]);
  });

  it("answers 503 with the typed sentence when the dep is not wired and records a failure", async () => {
    const app = makeApp({ noDep: true });
    const res = await readRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: UNAVAILABLE, code: "referrer_access_unavailable"});
    expect(app.load).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_access_read", outcome: "failure", userId: 7, grantId: 1 }));
  });

  it("answers 503 with the typed sentence when the verdict read fails and records a failure", async () => {
    const app = makeApp({ loadError: new Error("Database unavailable") });
    const res = await readRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: UNAVAILABLE, code: "referrer_access_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_access_read", outcome: "failure", userId: 7, grantId: 1 }));
  });

  it("answers 503 with the typed sentence when the verdict fails the strict schema and records a failure", async () => {
    const malformed = makeApp({ verdict: { ...VERIFIED, codeRequired: true } as unknown as AgentReferrerAccessResponse });
    const res = await readRequest(malformed.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: UNAVAILABLE, code: "referrer_access_unavailable"});
    expect(malformed.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_access_read", outcome: "failure", userId: 7, grantId: 1 }));
  });
});

describe("GET /api/agent/v1/referrer/access (D-443 (2), D-620000)", () => {
  it("lets any live grant read only the grant owner's own verdict, no-store", async () => {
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
      expect(res.body).toEqual(VERIFIED);
      expect(agentReferrerAccessResponseSchema.parse(res.body)).toEqual(VERIFIED);
      expect(app.load).toHaveBeenCalledExactlyOnceWith(7);
      expect(app.events).toContainEqual(expect.objectContaining({
        action: "agent.referrer_access_read", outcome: "success", userId: 7, grantId: 1,
      }));
      expect(JSON.stringify(app.events)).not.toMatch(/acme|Acme|reverify|workEmailDomain|companyInitials|verifiedCompanyAccess|companyName/);
    }
  });

  it("returns an unverified verdict as an honest 200 with null fields and no reverifyRequired", async () => {
    const app = makeApp({ verdict: UNVERIFIED });
    const res = await readRequest(app.app);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual(UNVERIFIED);
    expect(res.body).not.toHaveProperty("reverifyRequired");
    expect(agentReferrerAccessResponseSchema.parse(res.body)).toEqual(UNVERIFIED);
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_access_read", outcome: "success", userId: 7, grantId: 1 }));
  });

  it("carries reverifyRequired true for a stale verified work email", async () => {
    const app = makeApp({ verdict: { ...VERIFIED, reverifyRequired: true } });
    const res = await readRequest(app.app);
    expect(res.status).toBe(200);
    expect(res.body.reverifyRequired).toBe(true);
    expect(agentReferrerAccessResponseSchema.parse(res.body)).toEqual({ ...VERIFIED, reverifyRequired: true });
  });

  it("ignores the person route's query extras and never widens the answer", async () => {
    const app = makeApp();
    const res = await auth(request(app.app).get(`${READ}?inbox=1&openReferrals=1&referrerSearch=1&codeRequired=1`));
    expect(res.status).toBe(200);
    expect(res.body).toEqual(VERIFIED);
    expect(Object.keys(res.body).sort()).toEqual(["companyInitials", "companyName", "reverifyRequired", "verifiedCompanyAccess", "workEmailDomain"]);
    expect(app.load).toHaveBeenCalledExactlyOnceWith(7);
  });

  it("always reads the grant owner's own id, never another account", async () => {
    const app = makeApp({ userId: 9, grant: grantFor({ userId: 9 }) });
    const res = await readRequest(app.app);
    expect(res.status).toBe(200);
    expect(app.load).toHaveBeenCalledExactlyOnceWith(9);
  });
});

describe("agent referrer-access auth refusals and no write route (D-443 (2), D-620000)", () => {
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

  it("answers 429 once the route's own 30-per-minute limiter is spent", async () => {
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
  });

  it("adds no write route: POST, PUT, PATCH and DELETE on the read path answer 404 without loading", async () => {
    const app = makeApp();
    for (const method of ["post", "put", "patch", "delete"] as const) {
      const res = await auth((request(app.app) as unknown as Record<string, (path: string) => request.Test>)[method](READ));
      expect(res.status, method).toBe(404);
    }
    expect(app.load).not.toHaveBeenCalled();
  });
});

describe("the person's access route stays session-only and unchanged (D-443 (2), D-620000)", () => {
  function sharedApp(options: { verified?: boolean } = {}) {
    const events: Harness["events"] = [];
    const grant = grantFor();
    const load = vi.fn(async (_userId: number): Promise<AgentReferrerAccessResponse> => options.verified === false ? UNVERIFIED : VERIFIED);
    const store = {
      findGrantByKeyHash: vi.fn(async () => grant),
      touchLastUsed: async () => undefined,
      isPaused: async () => false,
      recordEvent: async (input: Harness["events"][number]) => { events.push(input); },
    } as unknown as SeekerAgentRouteDeps["store"];
    const app = express();
    app.use(express.json());
    registerPrivateReferralRoutes(app, {
      getBlockedReferralRequestIds: async () => new Set<number>(),
      resolveIdentity: async req => req.header("x-session") === "member" ? { account: { id: 7 } } : undefined,
      getVerifiedWorkEmailAccess: async userId => options.verified === false || userId !== 7 ? undefined : { workEmailDomain: "acme.com", reverifyRequired: false },
      resolveCompanyIdentities: async () => new Map([["acme.com", { slug: "acme", name: "Acme", initials: "A" }]]),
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
      referrerAccess: { load: load as unknown as NonNullable<SeekerAgentRouteDeps["referrerAccess"]>["load"] },
    });
    return { app, load, events };
  }

  it("answers an agent Bearer 401 on /api/company-referrals/access while the grant route serves the same verdict", async () => {
    const shared = sharedApp();

    const personWithAgentKey = await auth(request(shared.app).get(PERSON_READ));
    expect(personWithAgentKey.status).toBe(401);
    expect(personWithAgentKey.body).toEqual({ error: "Sign in with your company email to continue" });

    const personWithSession = await request(shared.app).get(PERSON_READ).set("x-session", "member");
    expect(personWithSession.status).toBe(200);
    expect(personWithSession.headers["cache-control"]).toBe("private, no-store");
    expect(personWithSession.body).toEqual(VERIFIED);

    const agentWithoutKey = await request(shared.app).get(READ).set("x-session", "member");
    expect(agentWithoutKey.status).toBe(401);

    const agentWithKey = await readRequest(shared.app);
    expect(agentWithKey.status).toBe(200);
    expect(agentWithKey.body).toEqual(personWithSession.body);
    expect(shared.load).toHaveBeenCalledWith(7);
    expect(shared.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_access_read", outcome: "success", userId: 7, grantId: 1 }));
  });

  it("answers the person route's honest unverified 200 and the agent route the same verdict", async () => {
    const shared = sharedApp({ verified: false });
    const person = await request(shared.app).get(PERSON_READ).set("x-session", "member");
    expect(person.status).toBe(200);
    expect(person.body).toEqual(UNVERIFIED);
    expect(person.body).not.toHaveProperty("reverifyRequired");

    const agent = await readRequest(shared.app);
    expect(agent.status).toBe(200);
    expect(agent.body).toEqual(person.body);
  });
});
