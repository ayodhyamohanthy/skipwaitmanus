// AGENT-ACT-account-sessions (D-443 (2)): an agent acting for a signed-in person can list the
// person's own active hosted sessions and, with the `send` scope, sign one out by id through the
// same shared account-session helpers the person's Settings -> Account routes use. The agent never
// gets a `current` flag, raw user-agent, IP, email or WorkOS subject id, and "Sign out everywhere
// else" stays in the person's own signed-in session.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP } from "../shared/seekerAgents";
import {
  AccountSessionServiceError, LAG_NOTE, createAccountSessionService, type SessionsApi,
} from "./accountSessions";
import {
  registerSeekerAgentRoutes, resetAgentCallWindowsForTest,
  type GrantRow, type SeekerAgentRouteDeps,
} from "./seekerAgentRoutes";

const NOW = new Date("2026-12-20T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "a".repeat(64);
const SESSIONS = [
  { id: "session_two", device: "Safari on iOS", lastActive: "2026-12-19T10:00:00.000Z", signedInAt: "2026-12-01T08:00:00.000Z" },
  { id: "session_three", device: "Chrome on macOS", lastActive: "2026-12-18T10:00:00.000Z", signedInAt: "2026-11-20T08:00:00.000Z" },
];

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "hunt-bot", keyPrefix: "swa_aaaa", canLookup: true, canDraft: true, canSend: false, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null }>;
  list: ReturnType<typeof vi.fn>;
  revoke: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  accountSessionsDep?: false;
  available?: boolean;
  sessions?: typeof SESSIONS;
  listError?: unknown;
  revokeError?: unknown;
  pendingProofsCancelled?: number;
} = {}): Harness {
  const events: Harness["events"] = [];
  const list = vi.fn(async (_userId: number) => {
    if (options.listError) throw options.listError;
    return options.sessions ?? SESSIONS;
  });
  const revoke = vi.fn(async (_userId: number, _sessionId: string) => {
    if (options.revokeError) throw options.revokeError;
    return { revoked: 1 as const, pendingProofsCancelled: options.pendingProofsCancelled ?? 2 };
  });
  const findGrantByKeyHash = vi.fn(async () => ("grant" in options ? options.grant : grantFor()));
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
    allowedUser: userId => userId === 7,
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
    ...(options.accountSessionsDep === false ? {} : {
      accountSessions: {
        available: () => options.available ?? true,
        list: list as unknown as NonNullable<SeekerAgentRouteDeps["accountSessions"]>["list"],
        revoke: revoke as unknown as NonNullable<SeekerAgentRouteDeps["accountSessions"]>["revoke"],
      },
    }),
  });
  return { app, events, list, revoke, findGrantByKeyHash };
}

afterEach(() => resetAgentCallWindowsForTest());

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const listRequest = (app: express.Express) => auth(request(app).get("/api/agent/v1/account/sessions"));
const revokeRequest = (app: express.Express, sessionId = "session_two") =>
  auth(request(app).post(`/api/agent/v1/account/sessions/${sessionId}/revoke`));

describe("agent account sessions switches (D-443 (2), AGENT-ACT-account-sessions)", () => {
  it("answers 404 while the agent switch is off, before identity or store work", async () => {
    const off = makeApp({ enabled: false });
    expect((await listRequest(off.app)).status).toBe(404);
    expect((await revokeRequest(off.app)).status).toBe(404);
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.list).not.toHaveBeenCalled();
    expect(off.revoke).not.toHaveBeenCalled();
  });

  it("answers 503 with a plain fallback when the dep is not wired", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }), accountSessionsDep: false });
    const read = await listRequest(app.app);
    expect(read.status).toBe(503);
    expect(read.body).toEqual({ error: AGENT_ERROR.sessionManagementUnavailable, code: "session_management_unavailable"});
    const write = await revokeRequest(app.app);
    expect(write.status).toBe(503);
    expect(write.body).toEqual({ error: AGENT_ERROR.sessionManagementUnavailable, code: "session_management_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.account_sessions_list", outcome: "failure" }));
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.account_session_revoke", outcome: "failure" }));
  });
});

describe("GET /api/agent/v1/account/sessions (D-443 (2), AGENT-ACT-account-sessions)", () => {
  it("lets any live grant list only the grant owner's own active sessions with the lag note and no current flag", async () => {
    const app = makeApp({ grant: grantFor({ canLookup: false, canDraft: false, canSend: false }) });
    const res = await listRequest(app.app);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ sessions: SESSIONS, note: LAG_NOTE });
    expect(app.list).toHaveBeenCalledWith(7);
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.account_sessions_list", outcome: "success", userId: 7, grantId: 1 }));
    expect(JSON.stringify(res.body)).not.toMatch(/current|Mozilla|userAgent|ipAddress|@|user_/);
    expect(res.headers["cache-control"]).toBe("private, no-store");
  });

  it("answers 503 when the session service is unavailable or fails and records a failure", async () => {
    const unavailable = makeApp({ available: false });
    const res = await listRequest(unavailable.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: AGENT_ERROR.sessionManagementUnavailable, code: "session_management_unavailable"});
    expect(unavailable.list).not.toHaveBeenCalled();
    expect(unavailable.events).toContainEqual(expect.objectContaining({ action: "agent.account_sessions_list", outcome: "failure" }));

    const failed = makeApp({ listError: new AccountSessionServiceError("unavailable") });
    expect((await listRequest(failed.app)).status).toBe(503);
    expect((await listRequest(failed.app)).body).toEqual({ error: AGENT_ERROR.sessionManagementUnavailable, code: "session_management_unavailable"});
    const boom = makeApp({ listError: new Error("boom") });
    expect((await listRequest(boom.app)).status).toBe(503);
    expect(boom.events).toContainEqual(expect.objectContaining({ action: "agent.account_sessions_list", outcome: "failure" }));
  });
});

describe("POST /api/agent/v1/account/sessions/:sessionId/revoke (D-443 (2), AGENT-ACT-account-sessions)", () => {
  it("revokes one of the owner's sessions with the send scope and answers the same shape as the person's route", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }), pendingProofsCancelled: 3 });
    const res = await revokeRequest(app.app, "session_two");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ revoked: 1, pendingProofsCancelled: 3, note: LAG_NOTE });
    expect(app.revoke).toHaveBeenCalledTimes(1);
    expect(app.revoke).toHaveBeenCalledWith(7, "session_two");
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.account_session_revoke", outcome: "success", userId: 7, grantId: 1 }));
    expect(JSON.stringify(app.events)).not.toMatch(/session_two|Safari|Mozilla|ipAddress|@|user_/);
    expect(res.headers["cache-control"]).toBe("private, no-store");
  });

  it("refuses a grant without the send scope with 403 and never calls the session service while list still works", async () => {
    const app = makeApp({ grant: grantFor({ canSend: false }) });
    const res = await revokeRequest(app.app);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: AGENT_ERROR.sessionsScope, code: "sessions_scope"});
    expect(app.revoke).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.account_session_revoke", outcome: "denied", detail: AGENT_ERROR.sessionsScope }));
    expect((await listRequest(app.app)).status).toBe(200);
  });

  it("answers the same 404 for an unknown, another person's or already-ended id and never revokes", async () => {
    for (const sessionId of ["session_unknown", "session_someone_else", "session_dead"]) {
      resetAgentCallWindowsForTest();
      const app = makeApp({ grant: grantFor({ canSend: true }), revokeError: new AccountSessionServiceError("not_found") });
      const res = await revokeRequest(app.app, sessionId);
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ error: AGENT_ERROR.sessionNotAvailable, code: "session_not_available"});
      expect(app.revoke).toHaveBeenCalledWith(7, sessionId);
      expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.account_session_revoke", outcome: "denied", detail: AGENT_ERROR.sessionNotAvailable }));
      expect(JSON.stringify(app.events)).not.toContain(sessionId);
    }
  });

  it("answers 503 when the session service is unavailable, the provider fails or the proof store fails", async () => {
    const unavailable = makeApp({ grant: grantFor({ canSend: true }), available: false });
    const res = await revokeRequest(unavailable.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: AGENT_ERROR.sessionManagementUnavailable, code: "session_management_unavailable"});
    expect(unavailable.revoke).not.toHaveBeenCalled();
    expect(unavailable.events).toContainEqual(expect.objectContaining({ action: "agent.account_session_revoke", outcome: "failure" }));

    for (const error of [new AccountSessionServiceError("unavailable"), new AccountSessionServiceError("provider", 1), new Error("proof store down")]) {
      resetAgentCallWindowsForTest();
      const failed = makeApp({ grant: grantFor({ canSend: true }), revokeError: error });
      const out = await revokeRequest(failed.app);
      expect(out.status).toBe(503);
      expect(out.body).toEqual({ error: AGENT_ERROR.sessionManagementUnavailable, code: "session_management_unavailable"});
      expect(failed.events).toContainEqual(expect.objectContaining({ action: "agent.account_session_revoke", outcome: "failure" }));
    }
  });
});

describe("agent account sessions auth refusals (D-443 (2), AGENT-ACT-account-sessions)", () => {
  it("refuses revoked, expired, paused and over-cap grants as the existing routes do", async () => {
    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW, canSend: true }) });
    expect((await listRequest(revoked.app)).status).toBe(401);
    expect((await revokeRequest(revoked.app)).status).toBe(401);
    expect(revoked.list).not.toHaveBeenCalled();
    expect(revoked.revoke).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1), canSend: true }) });
    expect((await listRequest(expired.app)).status).toBe(401);
    expect((await revokeRequest(expired.app)).status).toBe(401);
    expect(expired.list).not.toHaveBeenCalled();
    expect(expired.revoke).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const paused = makeApp({ paused: true, grant: grantFor({ canSend: true }) });
    expect((await listRequest(paused.app)).status).toBe(403);
    expect((await revokeRequest(paused.app)).status).toBe(403);
    expect(paused.list).not.toHaveBeenCalled();
    expect(paused.revoke).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const capped = makeApp({ grant: grantFor({ canSend: true }) });
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) {
      expect((await listRequest(capped.app)).status).toBe(200);
    }
    const over = await listRequest(capped.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
  });
});

describe("shared account session service (D-443 (2), AGENT-ACT-account-sessions)", () => {
  const CHROME_MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";
  const SAFARI_IOS = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";

  function service(over: { api?: SessionsApi | undefined; revoke?: SessionsApi["revokeSession"]; revokeProofs?: () => Promise<number>; record?: ReturnType<typeof vi.fn> } = {}) {
    const revokeSession = vi.fn(over.revoke ?? (async () => undefined));
    const api: SessionsApi = over.api ?? {
      listSessions: vi.fn(async (userId: string) => ({
        data: userId === "user_a"
          ? [{ id: "session_cur", userAgent: CHROME_MAC, createdAt: "2026-12-01T08:00:00.000Z", updatedAt: "2026-12-19T10:00:00.000Z" },
             { id: "session_two", userAgent: SAFARI_IOS, createdAt: "2026-11-20T08:00:00.000Z", updatedAt: "2026-12-18T10:00:00.000Z" },
             { id: "session_dead", status: "revoked", userAgent: CHROME_MAC }]
          : [{ id: "session_three", userAgent: CHROME_MAC }],
      })),
      revokeSession,
    };
    const record = over.record ?? vi.fn();
    const revokeProofs = vi.fn(over.revokeProofs ?? (async () => 2));
    const svc = createAccountSessionService({
      listWorkosSubjects: async () => ["user_a", "user_b"],
      api: () => (over.api === null ? undefined : api),
      record,
      revokeOtherSessionProofs: revokeProofs,
    });
    return { svc, revokeSession, record, revokeProofs, api };
  }

  it("lists the owner's active sessions with no current flag and no raw user-agent", async () => {
    const { svc } = service();
    expect(svc.available()).toBe(true);
    const rows = await svc.list(7);
    expect(rows).toEqual([
      { id: "session_cur", device: "Chrome on macOS", lastActive: "2026-12-19T10:00:00.000Z", signedInAt: "2026-12-01T08:00:00.000Z" },
      { id: "session_two", device: "Safari on iOS", lastActive: "2026-12-18T10:00:00.000Z", signedInAt: "2026-11-20T08:00:00.000Z" },
      { id: "session_three", device: "Chrome on macOS", lastActive: null, signedInAt: null },
    ]);
    expect(JSON.stringify(rows)).not.toMatch(/current|Mozilla|userAgent/);
  });

  it("revokes an owned session, cancels its proofs before the provider revoke and records the person's audit event", async () => {
    const { svc, revokeSession, record, revokeProofs } = service();
    const result = await svc.revoke(7, "session_two");
    expect(result).toEqual({ revoked: 1, pendingProofsCancelled: 2 });
    expect(revokeProofs).toHaveBeenCalledWith({ actorUserId: 7, hostedSessionId: "session_two" });
    expect(revokeSession).toHaveBeenCalledWith({ sessionId: "session_two" });
    expect(revokeProofs.mock.invocationCallOrder[0]).toBeLessThan(revokeSession.mock.invocationCallOrder[0]!);
    expect(record).toHaveBeenCalledWith({
      actorUserId: 7, action: "account.session_revoked", outcome: "success", resourceType: "hosted_session", metadata: { pendingProofsCancelled: 2 },
    });
  });

  it("refuses an unknown, foreign or ended id without cancelling proofs or calling the provider", async () => {
    for (const id of ["session_unknown", "session_someone_else", "session_dead"]) {
      const { svc, revokeSession, revokeProofs } = service();
      await expect(svc.revoke(7, id)).rejects.toMatchObject({ code: "not_found" });
      expect(revokeProofs).not.toHaveBeenCalled();
      expect(revokeSession).not.toHaveBeenCalled();
    }
  });

  it("refuses the current session only when the person's route passes its current session id", async () => {
    const { svc, revokeSession, revokeProofs } = service();
    await expect(svc.revoke(7, "session_cur", { currentSid: "session_cur" })).rejects.toMatchObject({ code: "current" });
    expect(revokeProofs).not.toHaveBeenCalled();
    expect(revokeSession).not.toHaveBeenCalled();
    const agent = service();
    expect(await agent.svc.revoke(7, "session_cur")).toEqual({ revoked: 1, pendingProofsCancelled: 2 });
  });

  it("reports unavailable, provider failure and proof failure honestly", async () => {
    const unavailable = createAccountSessionService({ listWorkosSubjects: async () => [], api: () => undefined });
    expect(unavailable.available()).toBe(false);
    await expect(unavailable.list(7)).rejects.toMatchObject({ code: "unavailable" });
    await expect(unavailable.revoke(7, "session_two")).rejects.toMatchObject({ code: "unavailable" });

    const provider = service({ revoke: async () => { throw new Error("provider"); } });
    await expect(provider.svc.revoke(7, "session_two")).rejects.toMatchObject({ code: "provider", pendingProofsCancelled: 2 });
    expect(provider.record).not.toHaveBeenCalled();

    const proof = service({ revokeProofs: async () => { throw new Error("proof store down"); } });
    await expect(proof.svc.revoke(7, "session_two")).rejects.toThrow("proof store down");
    expect(proof.revokeSession).not.toHaveBeenCalled();
  });
});
