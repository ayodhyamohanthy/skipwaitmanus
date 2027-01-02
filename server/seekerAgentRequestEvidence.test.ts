// AGENT-ACT-request-evidence (D-443 (2), D-640000): an agent acting for a person under the person's
// own live grant reads the vouch evidence on a referral request the grant owner can already see —
// the same `getVouchEvidence` service, strict `vouchEvidenceResponseSchema` and existing
// claimed-detail / unclaimed-preview authorization the person's GET /api/company-referrals/:requestId/evidence
// route reads, always on the grant owner's own id. Any live grant reads; no scope is needed, the
// route is read-only, and the audit event carries only the outcome — never pinned work, a past
// employer name/domain/date, the AI brief or another account's request.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP } from "../shared/seekerAgents";
import {
  vouchEvidenceResponseSchema, type VouchAiBriefView, type VouchEvidenceResponse,
} from "../shared/vouchEvidence";
import { registerVouchEvidenceRoutes } from "./vouchEvidenceRoutes";
import {
  registerSeekerAgentRoutes, resetAgentCallWindowsForTest,
  type GrantRow, type SeekerAgentRouteDeps,
} from "./seekerAgentRoutes";

const NOW = new Date("2026-12-30T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "e".repeat(64);
const READ = "/api/agent/v1/requests/41/evidence";
const PERSON_READ = "/api/company-referrals/41/evidence";
const UNAVAILABLE = AGENT_ERROR.requestEvidenceUnavailable;
const NOT_AVAILABLE = AGENT_ERROR.requestEvidenceNotAvailable;
const ACTION = "agent.request_evidence_read";

const PAST = [{ companyName: "Acme Corp", emailDomain: "acme.example", verifiedAt: "2026-12-01T10:00:00.000Z" }];
const PINNED = [{
  title: "Billing reconciliation service", kind: "project" as const, source: "GitHub", url: "https://example.test/work/1",
}];

const evidenceFor = (aiBrief: VouchAiBriefView): VouchEvidenceResponse => ({
  requestId: 41,
  pinnedWork: PINNED,
  pastEmployers: PAST,
  aiBrief,
});

const NOT_REQUESTED = evidenceFor({ state: "not_requested" });
const PENDING = evidenceFor({ state: "pending" });
const READY = evidenceFor({
  state: "ready",
  brief: {
    matched: [{ requirement: "Owns billing reconciliation", evidence: "Led the billing reconciliation service" }],
    gaps: ["No mention of on-call rotation"],
  },
});
const UNAVAILABLE_BRIEF = evidenceFor({ state: "unavailable" });

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "evidence-bot", keyPrefix: "swa_eeee", canLookup: true, canDraft: true, canSend: false, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null }>;
  evidence: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  vouchEnabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  userId?: number;
  noDep?: boolean;
  missingMethod?: boolean;
  evidenceResult?: VouchEvidenceResponse | null;
  evidenceError?: unknown;
} = {}): Harness {
  const userId = options.userId ?? 7;
  const events: Harness["events"] = [];
  const evidence = vi.fn(async (_userId: number, _requestId: number) => {
    if (options.evidenceError) throw options.evidenceError;
    return "evidenceResult" in options ? options.evidenceResult : NOT_REQUESTED;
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
      vouchEvidence: {
        enabled: () => options.vouchEnabled ?? true,
        list: async () => [],
        createCode: async () => ({ verificationId: "unused" }),
        verifyCode: async () => ({ id: 1, companyName: "Unused", emailDomain: "unused.example", verifiedAt: "2026-12-20T08:00:00.000Z" }),
        remove: async () => undefined,
        ...(options.missingMethod ? {} : {
          evidence: evidence as unknown as NonNullable<NonNullable<SeekerAgentRouteDeps["vouchEvidence"]>["evidence"]>,
        }),
      },
    }),
  });
  return { app, events, evidence, findGrantByKeyHash };
}

afterEach(() => { resetAgentCallWindowsForTest(); });

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const readRequest = (app: express.Express) => auth(request(app).get(READ));

describe("shared agent request-evidence contract (D-443 (2), D-640000)", () => {
  it("reuses the person route's strict vouchEvidenceResponseSchema and typed sentences", () => {
    for (const evidence of [NOT_REQUESTED, PENDING, READY, UNAVAILABLE_BRIEF]) {
      expect(vouchEvidenceResponseSchema.parse(evidence)).toEqual(evidence);
    }
    expect(vouchEvidenceResponseSchema.safeParse({ ...NOT_REQUESTED, extra: 1 }).success).toBe(false);
    expect(vouchEvidenceResponseSchema.safeParse({ ...NOT_REQUESTED, requestId: 0 }).success).toBe(false);
    expect(NOT_AVAILABLE).toBe("This private request is not available to your verified employee account.");
    expect(UNAVAILABLE).toBe("This request's evidence is unavailable right now. Try again in a moment.");
  });
});

describe("agent request-evidence switches and unavailable service (D-443 (2), D-640000)", () => {
  it("answers 404 while the agent switch is off, before identity or store work", async () => {
    const off = makeApp({ enabled: false });
    const res = await readRequest(off.app);
    expect(res.status).toBe(404);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: "Not found", code: "not_found"});
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.evidence).not.toHaveBeenCalled();
    expect(off.events).toEqual([]);
  });

  it("answers 404 while VOUCH_EVIDENCE_ENABLED is off, before identity or store work", async () => {
    const off = makeApp({ vouchEnabled: false });
    const res = await readRequest(off.app);
    expect(res.status).toBe(404);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: "Not found", code: "not_found"});
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.evidence).not.toHaveBeenCalled();
    expect(off.events).toEqual([]);
  });

  it("answers 503 with the typed sentence when the dep is not wired and records a failure", async () => {
    const app = makeApp({ noDep: true });
    const res = await readRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: UNAVAILABLE, code: "request_evidence_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "failure", userId: 7, grantId: 1 }));
  });

  it("answers 503 with the typed sentence when the dep has no evidence method", async () => {
    const app = makeApp({ missingMethod: true });
    const res = await readRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: UNAVAILABLE, code: "request_evidence_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "failure", userId: 7, grantId: 1 }));
  });

  it("answers 503 with the typed sentence when the evidence service fails and records a failure", async () => {
    const app = makeApp({ evidenceError: new Error("Database unavailable") });
    const res = await readRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: UNAVAILABLE, code: "request_evidence_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "failure", userId: 7, grantId: 1 }));
  });
});

describe("GET /api/agent/v1/requests/:requestId/evidence (D-443 (2), D-640000)", () => {
  it("lets any live grant, including a lookup-only or draft-only one, read the grant owner's own evidence", async () => {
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
      expect(res.body).toEqual(NOT_REQUESTED);
      expect(vouchEvidenceResponseSchema.parse(res.body)).toEqual(NOT_REQUESTED);
      expect(app.evidence).toHaveBeenCalledExactlyOnceWith(7, 41);
      expect(app.events).toContainEqual(expect.objectContaining({
        action: ACTION, outcome: "success", userId: 7, grantId: 1,
      }));
    }
  });

  it("covers pinned work, snapshotted past employers and each aiBrief state", async () => {
    for (const evidence of [NOT_REQUESTED, PENDING, READY, UNAVAILABLE_BRIEF]) {
      resetAgentCallWindowsForTest();
      const app = makeApp({ evidenceResult: evidence });
      const res = await readRequest(app.app);
      expect(res.status).toBe(200);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(res.body).toEqual(evidence);
      expect(vouchEvidenceResponseSchema.parse(res.body)).toEqual(evidence);
      expect(res.body.pinnedWork).toEqual(PINNED);
      expect(res.body.pastEmployers).toEqual(PAST);
      expect(res.body.aiBrief.state).toBe(evidence.aiBrief.state);
    }
  });

  it("always reads the grant owner's own id with the request id and ignores query params", async () => {
    const app = makeApp({ userId: 9, grant: grantFor({ userId: 9 }) });
    const res = await auth(request(app.app).get(`${READ}?userId=8&requestId=99&request_id=12`));
    expect(res.status).toBe(200);
    expect(app.evidence).toHaveBeenCalledExactlyOnceWith(9, 41);
    expect(JSON.stringify(res.body)).not.toContain("userId");
  });

  it("answers the neutral 404 for a malformed or zero request id without calling the service", async () => {
    for (const path of [
      "/api/agent/v1/requests/abc/evidence",
      "/api/agent/v1/requests/0/evidence",
      "/api/agent/v1/requests/-1/evidence",
      "/api/agent/v1/requests/1.5/evidence",
    ]) {
      resetAgentCallWindowsForTest();
      const app = makeApp();
      const res = await auth(request(app.app).get(path));
      expect(res.status).toBe(404);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(res.body).toEqual({ error: NOT_AVAILABLE, code: "request_evidence_not_available"});
      expect(app.evidence).not.toHaveBeenCalled();
      expect(app.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "denied", userId: 7, grantId: 1 }));
    }
  });

  it("answers the same neutral 404 when the evidence service returns null, leaking no existence", async () => {
    const app = makeApp({ evidenceResult: null });
    const res = await readRequest(app.app);
    expect(res.status).toBe(404);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: NOT_AVAILABLE, code: "request_evidence_not_available"});
    expect(app.evidence).toHaveBeenCalledExactlyOnceWith(7, 41);
    expect(app.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "denied", userId: 7, grantId: 1 }));
  });

  it("carries only the outcome in the audit event, never pinned work, employer, domain, date or brief text", async () => {
    const app = makeApp({ evidenceResult: READY });
    expect((await readRequest(app.app)).status).toBe(200);
    expect(app.events.filter(item => item.action === ACTION)).toEqual([{
      userId: 7, grantId: 1, agentName: "evidence-bot", action: ACTION, outcome: "success",
    }]);
    expect(JSON.stringify(app.events)).not.toMatch(
      /Billing reconciliation|Acme Corp|acme\.example|2026-12-01|Owns billing|on-call rotation/,
    );
  });

  it("answers 404 for write methods: no write route is added", async () => {
    for (const method of ["post", "put", "delete"] as const) {
      resetAgentCallWindowsForTest();
      const app = makeApp();
      const res = await auth((request(app.app) as unknown as Record<string, (url: string) => request.Test>)[method](READ));
      expect(res.status).toBe(404);
      expect(app.evidence).not.toHaveBeenCalled();
    }
  });
});

describe("agent request-evidence auth refusals (D-443 (2), D-640000)", () => {
  it("refuses a missing or invalid key, a revoked or expired grant and a paused seeker as the other routes do", async () => {
    const missing = makeApp({ grant: undefined });
    expect((await readRequest(missing.app)).status).toBe(401);
    expect(missing.evidence).not.toHaveBeenCalled();

    const bad = makeApp();
    expect((await request(bad.app).get(READ).set("Authorization", "Bearer nope")).status).toBe(401);
    expect(bad.evidence).not.toHaveBeenCalled();

    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    expect((await readRequest(revoked.app)).status).toBe(401);
    expect(revoked.evidence).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) });
    expect((await readRequest(expired.app)).status).toBe(401);
    expect(expired.evidence).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const paused = makeApp({ paused: true });
    expect((await readRequest(paused.app)).status).toBe(403);
    expect(paused.evidence).not.toHaveBeenCalled();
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

describe("the person's evidence route stays session-only and unchanged (D-443 (2), D-640000)", () => {
  it("answers an agent Bearer 401 on /api/company-referrals/:requestId/evidence while the grant route serves the same evidence on the same service", async () => {
    const events: Harness["events"] = [];
    const loadEvidence = vi.fn(async (_userId: number, _requestId: number) => READY);
    const findGrantByKeyHash = vi.fn(async () => grantFor());
    const store = {
      findGrantByKeyHash,
      touchLastUsed: async () => undefined,
      isPaused: async () => false,
      recordEvent: async (input: Harness["events"][number]) => { events.push(input); },
    } as unknown as SeekerAgentRouteDeps["store"];
    const app = express();
    app.use(express.json());
    registerVouchEvidenceRoutes(app, {
      resolveIdentity: async req => req.header("x-session") === "member" ? { account: { id: 7 } } : undefined,
      loadEvidence,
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
      vouchEvidence: {
        enabled: () => true,
        list: async () => [],
        createCode: async () => ({ verificationId: "unused" }),
        verifyCode: async () => ({ id: 1, companyName: "Unused", emailDomain: "unused.example", verifiedAt: "2026-12-20T08:00:00.000Z" }),
        remove: async () => undefined,
        evidence: loadEvidence as unknown as NonNullable<NonNullable<SeekerAgentRouteDeps["vouchEvidence"]>["evidence"]>,
      },
    });

    const personWithAgentKey = await auth(request(app).get(PERSON_READ));
    expect(personWithAgentKey.status).toBe(401);
    expect(personWithAgentKey.body).toEqual({ error: "Sign in with your work email to review this request" });
    expect(loadEvidence).not.toHaveBeenCalled();

    const personWithSession = await request(app).get(PERSON_READ).set("x-session", "member");
    expect(personWithSession.status).toBe(200);
    expect(personWithSession.headers["cache-control"]).toBe("private, no-store");
    expect(personWithSession.body).toEqual(READY);
    expect(loadEvidence).toHaveBeenCalledWith(7, 41);

    const agentWithoutKey = await request(app).get(READ).set("x-session", "member");
    expect(agentWithoutKey.status).toBe(401);

    const agentWithKey = await readRequest(app);
    expect(agentWithKey.status).toBe(200);
    expect(agentWithKey.headers["cache-control"]).toBe("private, no-store");
    expect(agentWithKey.body).toEqual(personWithSession.body);
    expect(events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "success", userId: 7, grantId: 1 }));
    expect(JSON.stringify(events)).not.toMatch(/Billing reconciliation|Acme Corp|acme\.example|Owns billing/);
  });
});
