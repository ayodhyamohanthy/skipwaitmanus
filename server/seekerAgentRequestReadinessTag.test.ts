// AGENT-ACT-request-readiness-tag (D-443 (2), D-760000): an agent acting for a verified referrer
// under the person's own live grant reads the pre-accept readiness projection on a pending request
// the grant owner can already preview — the same `createTwoSidedScoringService().getPreAcceptReadiness`
// service, `getUnclaimedCompanyReferralPreview` authorization and strict `preAcceptReadinessProjectionSchema`
// the person's GET /api/company-referrals/:requestId/readiness-tag route uses, always on the grant
// owner's own id. Any live grant reads; no scope is needed, the route is read-only, and the audit
// event carries only the outcome — never the tag, label, score, ratio, seeker identity or another
// account's request.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP } from "../shared/seekerAgents";
import {
  preAcceptReadinessProjectionSchema, TRUST_SCORING_ENABLED,
  type PreAcceptReadinessProjection,
} from "../shared/twoSidedScoring";
import { registerTwoSidedScoringRoutes } from "./twoSidedScoringRoutes";
import type {
  PreAcceptReadinessResult, TwoSidedScoringService,
} from "./twoSidedScoringService";
import {
  registerSeekerAgentRoutes, resetAgentCallWindowsForTest,
  type GrantRow, type SeekerAgentRouteDeps,
} from "./seekerAgentRoutes";

const NOW = new Date("2026-12-30T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "f".repeat(64);
const READ = "/api/agent/v1/requests/41/readiness-tag";
const PERSON_READ = "/api/company-referrals/41/readiness-tag";
const UNAVAILABLE = AGENT_ERROR.readinessTagUnavailable;
const NOT_AVAILABLE = AGENT_ERROR.readinessTagNotAvailable;
const ACTION = "agent.request_readiness_read";

const STRONG: PreAcceptReadinessProjection = { tag: "strong_readiness", label: "Strong fit signal · 3/3 pitch checks" };
const DEVELOPING: PreAcceptReadinessProjection = { tag: "developing", label: "Developing pitch" };
const UNRATED: PreAcceptReadinessProjection = { tag: "unrated_new", label: "New request · no prior history needed" };

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "readiness-bot", keyPrefix: "swa_ffff", canLookup: true, canDraft: true, canSend: false, autoSend: false,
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
  trustScoreEnabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  userId?: number;
  noDep?: boolean;
  missingMethod?: boolean;
  readinessResult?: PreAcceptReadinessResult;
  readinessError?: unknown;
} = {}): Harness {
  const userId = options.userId ?? 7;
  const events: Harness["events"] = [];
  const load = vi.fn(async (_userId: number, _requestId: number): Promise<PreAcceptReadinessResult> => {
    if (options.readinessError) throw options.readinessError;
    return options.readinessResult ?? { ok: true, readiness: STRONG };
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
    trustScoreEnabled: () => options.trustScoreEnabled ?? true,
    ...(options.noDep ? {} : {
      readinessTag: {
        ...(options.missingMethod ? {} : {
          load: load as unknown as NonNullable<SeekerAgentRouteDeps["readinessTag"]>["load"],
        }),
      } as NonNullable<SeekerAgentRouteDeps["readinessTag"]>,
    }),
  });
  return { app, events, load, findGrantByKeyHash };
}

afterEach(() => { resetAgentCallWindowsForTest(); });

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const readRequest = (app: express.Express) => auth(request(app).get(READ));

describe("shared agent request-readiness-tag contract (D-443 (2), D-760000)", () => {
  it("reuses the person route's strict preAcceptReadinessProjectionSchema and typed sentences", () => {
    for (const projection of [STRONG, DEVELOPING, UNRATED]) {
      expect(preAcceptReadinessProjectionSchema.parse(projection)).toEqual(projection);
    }
    expect(preAcceptReadinessProjectionSchema.safeParse({ ...STRONG, score: 73 }).success).toBe(false);
    expect(preAcceptReadinessProjectionSchema.safeParse({ ...STRONG, requestId: 41 }).success).toBe(false);
    expect(NOT_AVAILABLE).toBe("This private request is not available to your verified company account");
    expect(UNAVAILABLE).toBe("This readiness signal is unavailable right now. Try again in a minute.");
  });
});

describe("agent request-readiness-tag switches and unavailable service (D-443 (2), D-760000)", () => {
  it("answers 404 while the agent switch is off, before identity or store work", async () => {
    const off = makeApp({ enabled: false });
    const res = await readRequest(off.app);
    expect(res.status).toBe(404);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: "Not found", code: "not_found"});
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.load).not.toHaveBeenCalled();
    expect(off.events).toEqual([]);
  });

  it("answers 404 while TRUST_SCORING_ENABLED is off, before identity or store work", async () => {
    expect(TRUST_SCORING_ENABLED).toBe(true);
    const off = makeApp({ trustScoreEnabled: false });
    const res = await readRequest(off.app);
    expect(res.status).toBe(404);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: "Not found", code: "not_found"});
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.load).not.toHaveBeenCalled();
    expect(off.events).toEqual([]);
  });

  it("answers 503 with Retry-After when the dep is not wired and records a failure", async () => {
    const app = makeApp({ noDep: true });
    const res = await readRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.headers["retry-after"]).toBe("60");
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: UNAVAILABLE, code: "readiness_tag_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "failure", userId: 7, grantId: 1 }));
  });

  it("answers 503 with Retry-After when the dep has no load method", async () => {
    const app = makeApp({ missingMethod: true });
    const res = await readRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.headers["retry-after"]).toBe("60");
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: UNAVAILABLE, code: "readiness_tag_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "failure", userId: 7, grantId: 1 }));
  });

  it("answers 503 with Retry-After when the readiness service fails and records a failure", async () => {
    const app = makeApp({ readinessError: new Error("SELECT canary-token FROM trustScoreSnapshots") });
    const res = await readRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.headers["retry-after"]).toBe("60");
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: UNAVAILABLE, code: "readiness_tag_unavailable"});
    expect(JSON.stringify(res.body)).not.toContain("canary-token");
    expect(app.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "failure", userId: 7, grantId: 1 }));
    expect(JSON.stringify(app.events)).not.toMatch(/canary-token|strong_readiness|Strong fit/);
  });
});

describe("GET /api/agent/v1/requests/:requestId/readiness-tag (D-443 (2), D-760000)", () => {
  it("lets any live grant, including a lookup-only or draft-only one, read the grant owner's own readiness tag", async () => {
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
      expect(res.body).toEqual(STRONG);
      expect(preAcceptReadinessProjectionSchema.parse(res.body)).toEqual(STRONG);
      expect(app.load).toHaveBeenCalledExactlyOnceWith(7, 41);
      expect(app.events).toContainEqual(expect.objectContaining({
        action: ACTION, outcome: "success", userId: 7, grantId: 1,
      }));
    }
  });

  it("serves each tag the service returns with only its tag and label", async () => {
    for (const projection of [STRONG, DEVELOPING, UNRATED]) {
      resetAgentCallWindowsForTest();
      const app = makeApp({ readinessResult: { ok: true, readiness: projection } });
      const res = await readRequest(app.app);
      expect(res.status).toBe(200);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(res.body).toEqual(projection);
      expect(Object.keys(res.body).sort()).toEqual(["label", "tag"]);
      expect(JSON.stringify(res.body)).not.toMatch(/\/100|rejected|declined|interview|\bscore\b/i);
    }
  });

  it("always reads the grant owner's own id with the request id and ignores query params", async () => {
    const app = makeApp({ userId: 9, grant: grantFor({ userId: 9 }) });
    const res = await auth(request(app.app).get(`${READ}?userId=8&requestId=99&request_id=12`));
    expect(res.status).toBe(200);
    expect(app.load).toHaveBeenCalledExactlyOnceWith(9, 41);
    expect(app.load).not.toHaveBeenCalledWith(7, expect.anything());
    expect(JSON.stringify(res.body)).not.toContain("userId");
  });

  it("answers the neutral 404 for a malformed or zero request id without calling the service", async () => {
    for (const path of [
      "/api/agent/v1/requests/abc/readiness-tag",
      "/api/agent/v1/requests/0/readiness-tag",
      "/api/agent/v1/requests/-1/readiness-tag",
      "/api/agent/v1/requests/1.5/readiness-tag",
      "/api/agent/v1/requests/2147483648/readiness-tag",
      "/api/agent/v1/requests/00041/readiness-tag",
    ]) {
      resetAgentCallWindowsForTest();
      const app = makeApp();
      const res = await auth(request(app.app).get(path));
      expect(res.status).toBe(404);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(res.body).toEqual({ error: NOT_AVAILABLE, code: "readiness_tag_not_available"});
      expect(app.load).not.toHaveBeenCalled();
      expect(app.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "denied", userId: 7, grantId: 1 }));
    }
  });

  it("answers the same neutral 404 when the service returns not_available, leaking no existence", async () => {
    const app = makeApp({ readinessResult: { ok: false, error: "not_available" } });
    const res = await readRequest(app.app);
    expect(res.status).toBe(404);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: NOT_AVAILABLE, code: "readiness_tag_not_available"});
    expect(app.load).toHaveBeenCalledExactlyOnceWith(7, 41);
    expect(app.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "denied", userId: 7, grantId: 1 }));
  });

  it("carries only the outcome in the audit event, never the tag, label, score or ratio", async () => {
    const app = makeApp();
    expect((await readRequest(app.app)).status).toBe(200);
    expect(app.events.filter(item => item.action === ACTION)).toEqual([{
      userId: 7, grantId: 1, agentName: "readiness-bot", action: ACTION, outcome: "success",
    }]);
    expect(JSON.stringify(app.events)).not.toMatch(/strong_readiness|Strong fit|developing|developing|unrated|pitch|score|ratio/i);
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

describe("agent request-readiness-tag auth refusals (D-443 (2), D-760000)", () => {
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

  it("answers 429 past the route's 30/minute limiter with Retry-After", async () => {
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

describe("the person's readiness-tag route stays session-only and unchanged (D-443 (2), D-760000)", () => {
  it("answers an agent Bearer 401 on /api/company-referrals/:requestId/readiness-tag while the grant route serves the same tag on the same service", async () => {
    const events: Harness["events"] = [];
    const getPreAcceptReadiness = vi.fn(async (_userId: number, _requestId: number): Promise<PreAcceptReadinessResult> => ({ ok: true, readiness: STRONG }));
    const service: TwoSidedScoringService = {
      getScoreSummary: async () => ({ ok: false, error: "not_available" }),
      getPreAcceptReadiness,
    };
    const findGrantByKeyHash = vi.fn(async () => grantFor());
    const store = {
      findGrantByKeyHash,
      touchLastUsed: async () => undefined,
      isPaused: async () => false,
      recordEvent: async (input: Harness["events"][number]) => { events.push(input); },
    } as unknown as SeekerAgentRouteDeps["store"];
    const app = express();
    app.use(express.json());
    registerTwoSidedScoringRoutes(app, {
      resolveIdentity: async req => req.header("x-session") === "member" ? { account: { id: 7 } } : undefined,
      service: () => service,
      enabled: () => true,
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
      readinessTag: { load: getPreAcceptReadiness as unknown as NonNullable<SeekerAgentRouteDeps["readinessTag"]>["load"] },
    });

    const personWithAgentKey = await auth(request(app).get(PERSON_READ));
    expect(personWithAgentKey.status).toBe(401);
    expect(personWithAgentKey.body).toEqual({ error: "Sign in to review this request" });
    expect(getPreAcceptReadiness).not.toHaveBeenCalled();

    const personWithSession = await request(app).get(PERSON_READ).set("x-session", "member");
    expect(personWithSession.status).toBe(200);
    expect(personWithSession.headers["cache-control"]).toBe("private, no-store");
    expect(personWithSession.body).toEqual(STRONG);
    expect(getPreAcceptReadiness).toHaveBeenCalledWith(7, 41);

    const agentWithoutKey = await request(app).get(READ).set("x-session", "member");
    expect(agentWithoutKey.status).toBe(401);

    const agentWithKey = await readRequest(app);
    expect(agentWithKey.status).toBe(200);
    expect(agentWithKey.headers["cache-control"]).toBe("private, no-store");
    expect(agentWithKey.body).toEqual(personWithSession.body);
    expect(events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "success", userId: 7, grantId: 1 }));
    expect(JSON.stringify(events)).not.toMatch(/strong_readiness|Strong fit|score|ratio/);
  });
});
