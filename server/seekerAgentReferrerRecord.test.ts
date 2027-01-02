// AGENT-ACT-referrer-record (D-443 (2), D-300000): an agent acting for a verified referrer
// reads the grant owner's own private referral record through the grant surface — the same
// `getReferrerRecord` loader and strict `referrerRecordResponseSchema` the person's
// GET /api/referrer/record route and `/referrer/impact` page use, always on the grant owner's
// own id. Any live grant reads (read-only, no send scope), a verified work email is required
// exactly as the person route requires it (403 typed), and the audit event carries only the
// outcome — never a request id, role title, company, state, outcome, bonus or waiting demand.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP } from "../shared/seekerAgents";
import { referrerRecordResponseSchema, type ReferrerRecordResponse } from "../shared/referrerRecord";
import { ReferrerRecordUnverifiedError, registerReferrerRecordRoutes } from "./referrerRecordRoutes";
import {
  registerSeekerAgentRoutes, resetAgentCallWindowsForTest,
  type GrantRow, type SeekerAgentRouteDeps,
} from "./seekerAgentRoutes";

const NOW = new Date("2026-12-30T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "f".repeat(64);
const READ = "/api/agent/v1/referrer-record";
const PERSON_READ = "/api/referrer/record";
const UNAVAILABLE = AGENT_ERROR.referrerRecordUnavailable;
const UNVERIFIED = AGENT_ERROR.referrerRecordUnverified;

const READY: ReferrerRecordResponse = {
  generatedAt: NOW.toISOString(),
  company: { domain: "acme.com", name: "Acme", slug: "acme" },
  waiting: { state: "count", people: 4 },
  people: [{
    requestId: 9,
    roleTitle: "Senior Backend Engineer",
    companyDomain: "acme.com",
    companyName: "Acme",
    referredAt: "2026-12-20T09:00:00.000Z",
    state: "referred",
    outcome: null,
    bonus: null,
  }],
  outcomesEnabled: false,
  bonusEnabled: true,
};

const EMPTY: ReferrerRecordResponse = { ...READY, waiting: { state: "none" }, people: [], outcomesEnabled: true, bonusEnabled: false };

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "record-bot", keyPrefix: "swa_ffff", canLookup: true, canDraft: true, canSend: false, autoSend: false,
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
  record?: ReferrerRecordResponse;
  loadError?: unknown;
} = {}): Harness {
  const userId = options.userId ?? 7;
  const events: Harness["events"] = [];
  const load = vi.fn(async (_userId: number) => {
    if (options.loadError) throw options.loadError;
    return options.record ?? READY;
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
      referrerRecord: {
        load: load as unknown as NonNullable<SeekerAgentRouteDeps["referrerRecord"]>["load"],
      },
    }),
  });
  return { app, events, load, findGrantByKeyHash };
}

afterEach(() => { resetAgentCallWindowsForTest(); vi.unstubAllEnvs(); });

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const readRequest = (app: express.Express) => auth(request(app).get(READ));

describe("shared agent referrer-record contract (D-443 (2), D-300000)", () => {
  it("reuses the person's strict referrerRecordResponseSchema and has typed unverified and unavailable sentences", () => {
    expect(referrerRecordResponseSchema.parse(READY)).toEqual(READY);
    expect(referrerRecordResponseSchema.parse(EMPTY)).toEqual(EMPTY);
    expect(referrerRecordResponseSchema.safeParse({ ...READY, extra: true }).success).toBe(false);
    expect(UNVERIFIED).toBe("Verify your work email to see your referral record");
    expect(UNAVAILABLE).toBe("Your referral record is unavailable right now. Try again in a moment.");
  });
});

describe("agent referrer-record switches and unavailable store (D-443 (2), D-300000)", () => {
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
    expect(res.body).toEqual({ error: UNAVAILABLE, code: "referrer_record_unavailable"});
    expect(app.load).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_record_read", outcome: "failure", userId: 7, grantId: 1 }));
  });

  it("answers 503 with the typed sentence when the record store fails and records a failure", async () => {
    const app = makeApp({ loadError: new Error("Database unavailable") });
    const res = await readRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: UNAVAILABLE, code: "referrer_record_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_record_read", outcome: "failure", userId: 7, grantId: 1 }));
  });

  it("answers 403 with the typed sentence when the person has no verified work email and records a denial", async () => {
    const app = makeApp({ loadError: new ReferrerRecordUnverifiedError() });
    const res = await readRequest(app.app);
    expect(res.status).toBe(403);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: UNVERIFIED, code: "referrer_record_unverified"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_record_read", outcome: "denied", userId: 7, grantId: 1 }));
  });
});

describe("GET /api/agent/v1/referrer-record (D-443 (2), D-300000)", () => {
  it("lets any live grant read only the grant owner's own record, no-store, with the person route's exact payload", async () => {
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
      expect(res.body).toEqual(READY);
      expect(referrerRecordResponseSchema.parse(res.body)).toEqual(READY);
      expect(app.load).toHaveBeenCalledExactlyOnceWith(7);
      expect(app.events).toContainEqual(expect.objectContaining({
        action: "agent.referrer_record_read", outcome: "success", userId: 7, grantId: 1,
      }));
      expect(JSON.stringify(app.events)).not.toMatch(/Senior Backend|acme\.com|Acme|requestId|waiting|"people"/);
    }
  });

  it("carries the record's own switches and an empty record as a valid 200", async () => {
    const app = makeApp({ record: EMPTY });
    const res = await readRequest(app.app);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual(EMPTY);
    expect(res.body.outcomesEnabled).toBe(true);
    expect(res.body.bonusEnabled).toBe(false);
    expect(res.body.people).toEqual([]);
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_record_read", outcome: "success", userId: 7, grantId: 1 }));
  });

  it("always reads the grant owner's own id, never another account", async () => {
    const app = makeApp({ userId: 9, grant: grantFor({ userId: 9 }) });
    const res = await readRequest(app.app);
    expect(res.status).toBe(200);
    expect(app.load).toHaveBeenCalledExactlyOnceWith(9);
  });
});

describe("agent referrer-record auth refusals (D-443 (2), D-300000)", () => {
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
});

describe("the person's referral record route stays session-only and unchanged (D-443 (2), D-300000)", () => {
  it("answers an agent Bearer 401 on /api/referrer/record while the grant route serves the same record on the same loader", async () => {
    const events: Harness["events"] = [];
    const loadRecord = vi.fn(async (_userId: number) => READY);
    const recordActivity = vi.fn(async () => undefined);
    const findGrantByKeyHash = vi.fn(async () => grantFor());
    const store = {
      findGrantByKeyHash,
      touchLastUsed: async () => undefined,
      isPaused: async () => false,
      recordEvent: async (input: Harness["events"][number]) => { events.push(input); },
    } as unknown as SeekerAgentRouteDeps["store"];
    const app = express();
    app.use(express.json());
    registerReferrerRecordRoutes(app, {
      resolveIdentity: async req => req.header("x-session") === "member" ? { account: { id: 7 } } : undefined,
      loadRecord,
      recordActivity,
      now: () => NOW,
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
      referrerRecord: { load: loadRecord as unknown as NonNullable<SeekerAgentRouteDeps["referrerRecord"]>["load"] },
    });

    const personWithAgentKey = await auth(request(app).get(PERSON_READ));
    expect(personWithAgentKey.status).toBe(401);
    expect(personWithAgentKey.body).toEqual({ error: "Sign in with your work email to see your referral record" });
    expect(recordActivity).not.toHaveBeenCalled();

    const personWithSession = await request(app).get(PERSON_READ).set("x-session", "member");
    expect(personWithSession.status).toBe(200);
    expect(personWithSession.headers["cache-control"]).toBe("private, no-store");
    expect(personWithSession.body).toEqual(READY);
    expect(recordActivity).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      actorUserId: 7, action: "referrer_record.viewed", outcome: "success", metadata: { people: 1, waiting: "count" },
    }));

    const agentWithoutKey = await request(app).get(READ).set("x-session", "member");
    expect(agentWithoutKey.status).toBe(401);

    const agentWithKey = await readRequest(app);
    expect(agentWithKey.status).toBe(200);
    expect(agentWithKey.body).toEqual(personWithSession.body);
    expect(events).toContainEqual(expect.objectContaining({ action: "agent.referrer_record_read", outcome: "success", userId: 7, grantId: 1 }));
    expect(JSON.stringify(events)).not.toMatch(/Senior Backend|acme\.com|Acme|requestId|"people"/);
  });
});
