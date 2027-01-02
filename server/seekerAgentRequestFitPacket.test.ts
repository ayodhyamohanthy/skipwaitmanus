// AGENT-ACT-request-fit-packet (D-443 (2), D-660000): an agent acting for a signed-in
// referrer reads the fit packet on the grant owner's own claimed referral request through
// the grant surface — the same verified-work-email check and `getFitPacket` service the
// person's GET /api/company-referrals/:requestId/fit-packet route uses, always on the
// grant owner's own id. Any live grant reads; no scope is needed, it is read-only, and the
// audit event carries only the outcome — never the role title, company domain, verified or
// claimed facts, the match label/detail, profile functions or another account's request.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FIT_PACKET_NO_SCORE_NOTE, fitPacketResponseSchema, type FitPacketResponse } from "../shared/fitPacket";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP } from "../shared/seekerAgents";
import { buildFitPacket, registerFitPacketRoutes, type FitPacketDetail, type FitPacketSeekerSignals } from "./fitPacket";
import {
  registerSeekerAgentRoutes, resetAgentCallWindowsForTest,
  type GrantRow, type SeekerAgentRouteDeps,
} from "./seekerAgentRoutes";

const NOW = new Date("2026-12-30T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "9".repeat(64);
const READ = "/api/agent/v1/requests/9/fit-packet";
const PERSON_READ = "/api/company-referrals/9/fit-packet";
const UNAVAILABLE = AGENT_ERROR.fitPacketUnavailable;
const UNVERIFIED = AGENT_ERROR.fitPacketUnverified;
const NOT_AVAILABLE = AGENT_ERROR.fitPacketNotAvailable;
const ACTION = "agent.request_fit_packet_read";

const detail = (over: Partial<FitPacketDetail> = {}): FitPacketDetail => ({
  id: 9,
  title: "Senior Backend Engineer",
  targetRoleUrl: "https://www.acme.com/careers/123",
  companyDomain: "acme.com",
  jobFunction: "Engineering",
  candidateMessage: "I have five years of backend experience building payment systems and leading small teams.",
  attachments: [{ fileName: "Rao_Verma_Resume.pdf", mimeType: "application/pdf", fileSize: 245_760 }],
  candidateName: "Rao Verma",
  ...over,
});

const signals = (over: Partial<FitPacketSeekerSignals> = {}): FitPacketSeekerSignals => ({
  emailPresent: true,
  currentTitle: "Backend Engineer",
  headline: null,
  openTo: null,
  ...over,
});

const PACKET_SAME: FitPacketResponse = buildFitPacket({ requestId: 9, detail: detail(), signals: signals() });
const PACKET_DIFFERENT: FitPacketResponse = buildFitPacket({ requestId: 9, detail: detail({ jobFunction: "Sales" }), signals: signals() });
const PACKET_UNKNOWN: FitPacketResponse = buildFitPacket({ requestId: 9, detail: detail({ jobFunction: null }), signals: signals() });

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "fit-packet-bot", keyPrefix: "swa_9999", canLookup: true, canDraft: true, canSend: false, autoSend: false,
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
  brokenDep?: boolean;
  packet?: FitPacketResponse | null;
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
  const load = vi.fn(async (_userId: number, _requestId: number) => {
    if (options.loadError) throw options.loadError;
    return "packet" in options ? options.packet : PACKET_SAME;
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
      fitPacket: (options.brokenDep
        ? { access: access as unknown as NonNullable<SeekerAgentRouteDeps["fitPacket"]>["access"] }
        : {
          access: access as unknown as NonNullable<SeekerAgentRouteDeps["fitPacket"]>["access"],
          load: load as unknown as NonNullable<SeekerAgentRouteDeps["fitPacket"]>["load"],
        }) as NonNullable<SeekerAgentRouteDeps["fitPacket"]>,
    }),
  });
  return { app, events, access, load, findGrantByKeyHash };
}

afterEach(() => { resetAgentCallWindowsForTest(); });

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const readRequest = (app: express.Express, url = READ) => auth(request(app).get(url));

describe("shared agent fit-packet contract (D-443 (2), D-660000)", () => {
  it("keeps the strict fit-packet shape and the typed sentences", () => {
    for (const packet of [PACKET_SAME, PACKET_DIFFERENT, PACKET_UNKNOWN]) {
      expect(fitPacketResponseSchema.parse(packet)).toEqual(packet);
      expect(packet.noScoreNote).toBe(FIT_PACKET_NO_SCORE_NOTE);
    }
    expect(PACKET_SAME.match.state).toBe("same");
    expect(PACKET_DIFFERENT.match.state).toBe("different");
    expect(PACKET_UNKNOWN.match.state).toBe("unknown");
    expect(PACKET_SAME.verified.map(fact => fact.key)).toEqual(["email", "official_link", "resume_file", "note"]);
    expect(PACKET_SAME.claimed.map(fact => fact.key)).toEqual(["note", "resume", "profile"]);
    expect(fitPacketResponseSchema.safeParse({ ...PACKET_SAME, extra: 1 }).success).toBe(false);
    expect(fitPacketResponseSchema.safeParse({ ...PACKET_SAME, match: { ...PACKET_SAME.match, score: 9 } }).success).toBe(false);
    expect(fitPacketResponseSchema.safeParse({ ...PACKET_SAME, noScoreNote: "Strong fit" }).success).toBe(false);
    expect(UNVERIFIED).toBe("Verify your work email to review this request.");
    expect(NOT_AVAILABLE).toBe("This private request is not available to your verified employee account.");
    expect(UNAVAILABLE).toBe("This request's fit packet is unavailable right now. Try again in a moment.");
  });
});

describe("agent request fit-packet switches and unavailable service (D-443 (2), D-660000)", () => {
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
    expect(res.body).toEqual({ error: UNAVAILABLE, code: "fit_packet_unavailable"});
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(app.access).not.toHaveBeenCalled();
    expect(app.load).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "failure", userId: 7, grantId: 1 }));
  });

  it("answers 503 with the typed sentence when a dep method is missing, the access check fails or the loader throws", async () => {
    const broken = makeApp({ brokenDep: true });
    const brokenRes = await readRequest(broken.app);
    expect(brokenRes.status).toBe(503);
    expect(brokenRes.body).toEqual({ error: UNAVAILABLE, code: "fit_packet_unavailable"});
    expect(broken.access).toHaveBeenCalledExactlyOnceWith(7);

    resetAgentCallWindowsForTest();
    const accessFail = makeApp({ accessError: new Error("Database unavailable") });
    const accessRes = await readRequest(accessFail.app);
    expect(accessRes.status).toBe(503);
    expect(accessRes.body).toEqual({ error: UNAVAILABLE, code: "fit_packet_unavailable"});
    expect(accessFail.access).toHaveBeenCalledExactlyOnceWith(7);
    expect(accessFail.load).not.toHaveBeenCalled();
    expect(accessFail.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "failure", userId: 7, grantId: 1 }));

    resetAgentCallWindowsForTest();
    const loadFail = makeApp({ loadError: new Error("Database unavailable") });
    const loadRes = await readRequest(loadFail.app);
    expect(loadRes.status).toBe(503);
    expect(loadRes.body).toEqual({ error: UNAVAILABLE, code: "fit_packet_unavailable"});
    expect(loadFail.access).toHaveBeenCalledExactlyOnceWith(7);
    expect(loadFail.load).toHaveBeenCalledExactlyOnceWith(7, 9);
    expect(loadFail.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "failure", userId: 7, grantId: 1 }));
  });

  it("answers 403 with the typed sentence and never calls the loader when the work email is unverified", async () => {
    const app = makeApp({ access: null });
    const res = await readRequest(app.app);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: UNVERIFIED, code: "fit_packet_unverified"});
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(app.access).toHaveBeenCalledExactlyOnceWith(7);
    expect(app.load).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "denied", userId: 7, grantId: 1 }));
  });
});

describe("GET /api/agent/v1/requests/:requestId/fit-packet (D-443 (2), D-660000)", () => {
  it("lets any live grant read only the grant owner's own fit packet, no-store, with the strict claimed-review payload", async () => {
    for (const [packet, label] of [[PACKET_SAME, "same"], [PACKET_DIFFERENT, "different"], [PACKET_UNKNOWN, "unknown"]] as const) {
      for (const grant of [
        grantFor({ canLookup: true, canDraft: false, canSend: false }),
        grantFor({ canLookup: false, canDraft: true, canSend: false }),
        grantFor({ canLookup: false, canDraft: false, canSend: false }),
        grantFor({ canSend: true }),
      ]) {
        resetAgentCallWindowsForTest();
        const app = makeApp({ grant, packet });
        const res = await readRequest(app.app).query({ userId: 8, requestId: 12, role: "referrer" });
        expect(res.status).toBe(200);
        expect(res.headers["cache-control"]).toBe("private, no-store");
        expect(res.body).toEqual(packet);
        expect(fitPacketResponseSchema.parse(res.body)).toEqual(packet);
        expect(res.body.match.state).toBe(label);
        expect(res.body.requestId).toBe(9);
        expect(app.access).toHaveBeenCalledExactlyOnceWith(7);
        expect(app.load).toHaveBeenCalledExactlyOnceWith(7, 9);
        expect(app.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "success", userId: 7, grantId: 1 }));
        const readEvents = app.events.filter(item => item.action === ACTION);
        expect(readEvents).toHaveLength(1);
        expect(readEvents[0]?.detail ?? null).toBeNull();
        expect(JSON.stringify(app.events)).not.toMatch(/Senior Backend Engineer|acme\.com|Same field|Different field|Engineering|Sales|Official role link|Stated profile field|Rao|Verma/i);
      }
    }
  });

  it("always reads the grant owner's own id, never another account", async () => {
    const app = makeApp({ userId: 9, grant: grantFor({ userId: 9 }), packet: PACKET_SAME });
    const res = await readRequest(app.app).query({ userId: 8, requestId: 12 });
    expect(res.status).toBe(200);
    expect(app.access).toHaveBeenCalledExactlyOnceWith(9);
    expect(app.load).toHaveBeenCalledExactlyOnceWith(9, 9);
    expect(JSON.stringify(res.body)).not.toMatch(/userId|Rao|Verma|@|Rao_Verma|payment systems/i);
    expect(res.body).not.toHaveProperty("candidateName");
  });

  it("answers the neutral 404 for a malformed or zero request id without calling the loader", async () => {
    for (const raw of ["0", "00", "-1", "abc", "1.5", "9999999999999"]) {
      resetAgentCallWindowsForTest();
      const app = makeApp();
      const res = await readRequest(app.app, `/api/agent/v1/requests/${raw}/fit-packet`);
      expect(res.status).toBe(404);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(res.body).toEqual({ error: NOT_AVAILABLE, code: "fit_packet_not_available"});
      expect(app.access).not.toHaveBeenCalled();
      expect(app.load).not.toHaveBeenCalled();
      expect(app.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "denied", userId: 7, grantId: 1 }));
    }
  });

  it("answers the neutral 404 when the loader returns null (foreign, unclaimed or passed request)", async () => {
    const app = makeApp({ packet: null });
    const res = await readRequest(app.app);
    expect(res.status).toBe(404);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: NOT_AVAILABLE, code: "fit_packet_not_available"});
    expect(app.access).toHaveBeenCalledExactlyOnceWith(7);
    expect(app.load).toHaveBeenCalledExactlyOnceWith(7, 9);
    expect(app.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "denied", userId: 7, grantId: 1 }));
  });

  it("carries only the outcome in the audit event, never the role title, company, facts, match or profile functions", async () => {
    const app = makeApp({ packet: PACKET_SAME });
    expect((await readRequest(app.app)).status).toBe(200);
    expect(app.events.filter(item => item.action === ACTION)).toEqual([{
      userId: 7, grantId: 1, agentName: "fit-packet-bot", action: ACTION, outcome: "success",
    }]);
    expect(JSON.stringify(app.events)).not.toMatch(/Senior Backend Engineer|acme\.com|Same field|Engineering|Official role link|Resume attached|Stated profile field|Rao|Verma/i);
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

describe("agent request fit-packet auth refusals (D-443 (2), D-660000)", () => {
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

describe("the person's fit-packet route stays session-only and unchanged (D-443 (2), D-660000)", () => {
  it("answers an agent Bearer 401 on /api/company-referrals/9/fit-packet while the grant route serves the same packet", async () => {
    const access = vi.fn(async () => ({ workEmailDomain: "acme.com" }));
    const load = vi.fn(async (_userId: number, _requestId: number) => PACKET_SAME);
    const events: Harness["events"] = [];
    const store = {
      findGrantByKeyHash: vi.fn(async () => grantFor()),
      touchLastUsed: async () => undefined,
      isPaused: async () => false,
      recordEvent: async (input: Harness["events"][number]) => { events.push(input); },
    } as unknown as SeekerAgentRouteDeps["store"];
    const app = express();
    app.use(express.json());
    registerFitPacketRoutes(app, {
      resolveIdentity: async req => (req.header("x-session") === "referrer" ? { account: { id: 7 } } : undefined),
      loadFitPacket: async () => PACKET_SAME,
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
      fitPacket: {
        access: access as unknown as NonNullable<SeekerAgentRouteDeps["fitPacket"]>["access"],
        load: load as unknown as NonNullable<SeekerAgentRouteDeps["fitPacket"]>["load"],
      },
    });

    const personWithAgentKey = await auth(request(app).get(PERSON_READ));
    expect(personWithAgentKey.status).toBe(401);
    expect(personWithAgentKey.body).toEqual({ error: "Sign in with your work email to review this request" });

    const personWithSession = await request(app).get(PERSON_READ).set("x-session", "referrer");
    expect(personWithSession.status).toBe(200);
    expect(personWithSession.headers["cache-control"]).toBe("private, no-store");
    expect(personWithSession.body).toEqual(PACKET_SAME);

    const agentWithoutKey = await request(app).get(READ).set("x-session", "referrer");
    expect(agentWithoutKey.status).toBe(401);

    const agentWithKey = await readRequest(app);
    expect(agentWithKey.status).toBe(200);
    expect(agentWithKey.headers["cache-control"]).toBe("private, no-store");
    expect(agentWithKey.body).toEqual(personWithSession.body);
    expect(access).toHaveBeenCalledWith(7);
    expect(load).toHaveBeenCalledWith(7, 9);
    expect(events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "success", userId: 7, grantId: 1 }));
    expect(JSON.stringify(events)).not.toMatch(/Senior Backend Engineer|acme\.com|Same field|Engineering|Rao|Verma/i);
  });
});
