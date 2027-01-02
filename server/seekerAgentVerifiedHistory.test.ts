// AGENT-ACT-verified-history (D-443 (2), D-1074): an agent acting for a signed-in person reads
// the grant owner's own verified work history and creates or revokes its share link through the
// same verified-history store and `shared/verifiedHistory.ts` contracts the person's own
// `/api/verified-history/*` routes use. Any live grant reads; creating or revoking the link
// needs the `send` scope; every answer is the strict `{ entries, share }` contract wrapped as
// `{ history }`, and no audit event carries an employer name, verified date, share URL or token.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP, agentVerifiedHistoryResponseSchema } from "../shared/seekerAgents";
import {
  verifiedHistoryMeSchema, verifiedHistoryRevokeSchema, verifiedHistoryShareCreateSchema,
  type VerifiedHistoryEntry, type VerifiedHistoryMe,
} from "../shared/verifiedHistory";
import {
  registerSeekerAgentRoutes, resetAgentCallWindowsForTest,
  type GrantRow, type SeekerAgentRouteDeps,
} from "./seekerAgentRoutes";

const NOW = new Date("2026-12-22T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "c".repeat(64);
const READ = "/api/agent/v1/verified-history";
const SHARE = "/api/agent/v1/verified-history/share";
const REVOKE = "/api/agent/v1/verified-history/share/revoke";
const UNAVAILABLE = AGENT_ERROR.verifiedHistoryUnavailable;
const SCOPE = AGENT_ERROR.verifiedHistoryScope;

const ENTRY_A: VerifiedHistoryEntry = { companyName: "Acme Example", verifiedFrom: "2023-01-10", verifiedUntil: null };
const ENTRY_B: VerifiedHistoryEntry = { companyName: "Beta Works", verifiedFrom: "2021-04-01", verifiedUntil: "2022-12-31" };
const HISTORY: VerifiedHistoryMe = {
  entries: [ENTRY_A, ENTRY_B],
  share: { status: "active", url: `https://skipwait.me/history/${"0".repeat(31)}1`, expiresAt: "2027-01-21T09:00:00.000Z" },
};

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "history-bot", keyPrefix: "swa_cccc", canLookup: true, canDraft: true, canSend: false, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

type ShareOutcome = { history: VerifiedHistoryMe } | { error: "account_unavailable" | "no_verified_history" };

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null }>;
  me: ReturnType<typeof vi.fn>;
  share: ReturnType<typeof vi.fn>;
  revoke: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  userId?: number;
  noDep?: boolean;
  meResult?: VerifiedHistoryMe | null;
  meError?: unknown;
  shareResult?: ShareOutcome;
  shareError?: unknown;
  revokeResult?: ShareOutcome;
  revokeError?: unknown;
} = {}): Harness {
  const userId = options.userId ?? 7;
  const events: Harness["events"] = [];
  const me = vi.fn(async (_userId: number) => {
    if (options.meError) throw options.meError;
    return "meResult" in options ? (options.meResult ?? null) : HISTORY;
  });
  const share = vi.fn(async (_userId: number, _expiresInDays: number): Promise<ShareOutcome> => {
    if (options.shareError) throw options.shareError;
    return options.shareResult ?? { history: HISTORY };
  });
  const revoke = vi.fn(async (_userId: number): Promise<ShareOutcome> => {
    if (options.revokeError) throw options.revokeError;
    return options.revokeResult ?? { history: { entries: HISTORY.entries, share: { status: "revoked", url: null, expiresAt: null } } };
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
      verifiedHistory: {
        me: me as unknown as NonNullable<SeekerAgentRouteDeps["verifiedHistory"]>["me"],
        share: share as unknown as NonNullable<SeekerAgentRouteDeps["verifiedHistory"]>["share"],
        revoke: revoke as unknown as NonNullable<SeekerAgentRouteDeps["verifiedHistory"]>["revoke"],
      },
    }),
  });
  return { app, events, me, share, revoke, findGrantByKeyHash };
}

afterEach(() => resetAgentCallWindowsForTest());

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const readRequest = (app: express.Express) => auth(request(app).get(READ));
const shareRequest = (app: express.Express, body: unknown = {}) => auth(request(app).post(SHARE)).send(body as object);
const revokeRequest = (app: express.Express, body: unknown = {}) => auth(request(app).post(REVOKE)).send(body as object);

describe("shared agent verified-history schemas (D-443 (2), D-1074)", () => {
  it("accepts the strict person history wrapped as { history } and rejects extra fields", () => {
    expect(verifiedHistoryMeSchema.parse(HISTORY)).toEqual(HISTORY);
    expect(agentVerifiedHistoryResponseSchema.parse({ history: HISTORY })).toEqual({ history: HISTORY });
    expect(agentVerifiedHistoryResponseSchema.safeParse({ history: HISTORY, userId: 7 }).success).toBe(false);
    expect(agentVerifiedHistoryResponseSchema.safeParse({ history: { ...HISTORY, email: "a@acme.example" } }).success).toBe(false);
    expect(agentVerifiedHistoryResponseSchema.safeParse({ entries: HISTORY.entries, share: HISTORY.share }).success).toBe(false);
  });

  it("uses the person's own share-create and revoke bodies: 7/30/90 with default 30, strict empty revoke", () => {
    expect(verifiedHistoryShareCreateSchema.parse({})).toEqual({ expiresInDays: 30 });
    for (const days of [7, 30, 90]) expect(verifiedHistoryShareCreateSchema.parse({ expiresInDays: days })).toEqual({ expiresInDays: days });
    expect(verifiedHistoryShareCreateSchema.safeParse({ expiresInDays: 14 }).success).toBe(false);
    expect(verifiedHistoryShareCreateSchema.safeParse({ expiresInDays: 30, extra: true }).success).toBe(false);
    expect(verifiedHistoryRevokeSchema.parse({})).toEqual({});
    expect(verifiedHistoryRevokeSchema.safeParse({ extra: true }).success).toBe(false);
  });
});

describe("agent verified-history switches and unavailable store (D-443 (2), D-1074)", () => {
  it("answers 404 while the agent switch is off, before identity or store work", async () => {
    const off = makeApp({ enabled: false, grant: grantFor({ canSend: true }) });
    expect((await readRequest(off.app)).status).toBe(404);
    expect((await shareRequest(off.app)).status).toBe(404);
    expect((await revokeRequest(off.app)).status).toBe(404);
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.me).not.toHaveBeenCalled();
    expect(off.share).not.toHaveBeenCalled();
    expect(off.revoke).not.toHaveBeenCalled();
  });

  it("answers 503 with the typed sentence when the dep is not wired and records a failure", async () => {
    const app = makeApp({ noDep: true, grant: grantFor({ canSend: true }) });
    for (const res of [await readRequest(app.app), await shareRequest(app.app), await revokeRequest(app.app)]) {
      expect(res.status).toBe(503);
      expect(res.body).toEqual({ error: UNAVAILABLE, code: "verified_history_unavailable"});
    }
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.verified_history_read", outcome: "failure" }));
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.verified_history_share", outcome: "failure" }));
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.verified_history_revoke", outcome: "failure" }));
  });
});

describe("GET /api/agent/v1/verified-history (D-443 (2), D-1074)", () => {
  it("lets any live grant read only the grant owner's own history, no-store, and audits without names or dates", async () => {
    for (const grant of [grantFor({ canLookup: true, canDraft: false, canSend: false }), grantFor({ canLookup: false, canDraft: true, canSend: false }), grantFor({ canSend: true })]) {
      resetAgentCallWindowsForTest();
      const app = makeApp({ grant });
      const res = await readRequest(app.app);
      expect(res.status).toBe(200);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(agentVerifiedHistoryResponseSchema.parse(res.body)).toEqual({ history: HISTORY });
      expect(app.me).toHaveBeenCalledWith(7);
      expect(app.events).toContainEqual(expect.objectContaining({
        action: "agent.verified_history_read", outcome: "success", userId: 7, grantId: 1,
      }));
      expect(JSON.stringify(app.events)).not.toMatch(/Acme|Beta|https:\/\/skipwait\.me\/history|2023-01-10|2021-04-01|2027-01-21/);
    }
  });

  it("always reads the grant owner's own id, never another account", async () => {
    const app = makeApp({ userId: 9, grant: grantFor({ userId: 9 }) });
    const res = await readRequest(app.app);
    expect(res.status).toBe(200);
    expect(app.me).toHaveBeenCalledWith(9);
    expect(app.me).toHaveBeenCalledTimes(1);
  });

  it("answers 403 account_unavailable when the store says the account is unavailable", async () => {
    const app = makeApp({ meResult: null });
    const res = await readRequest(app.app);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: "account_unavailable", code: "account_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.verified_history_read", outcome: "denied", userId: 7, grantId: 1 }));
  });

  it("answers 503 with the typed sentence when the store fails and records a failure", async () => {
    const app = makeApp({ meError: new Error("Database unavailable") });
    const res = await readRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: UNAVAILABLE, code: "verified_history_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.verified_history_read", outcome: "failure", userId: 7, grantId: 1 }));
  });
});

describe("POST /api/agent/v1/verified-history/share (D-443 (2), D-1074)", () => {
  it("needs the send scope: lookup-only and draft-only grants answer 403 and never call the store", async () => {
    for (const grant of [grantFor({ canLookup: true, canDraft: false, canSend: false }), grantFor({ canLookup: false, canDraft: true, canSend: false })]) {
      resetAgentCallWindowsForTest();
      const app = makeApp({ grant });
      const res = await shareRequest(app.app);
      expect(res.status).toBe(403);
      expect(res.body).toEqual({ error: SCOPE, code: "verified_history_scope"});
      expect(app.share).not.toHaveBeenCalled();
      expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.verified_history_share", outcome: "denied", detail: SCOPE }));
    }
  });

  it("creates or keeps the link with expiresInDays 7/30/90 and default 30, answering the strict { history }", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }) });
    const cases: Array<[unknown, number]> = [[{}, 30], [{ expiresInDays: 7 }, 7], [{ expiresInDays: 30 }, 30], [{ expiresInDays: 90 }, 90]];
    for (const [body, days] of cases) {
      const res = await shareRequest(app.app, body);
      expect(res.status).toBe(200);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(agentVerifiedHistoryResponseSchema.parse(res.body)).toEqual({ history: HISTORY });
      expect(app.share).toHaveBeenLastCalledWith(7, days);
    }
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.verified_history_share", outcome: "success", userId: 7, grantId: 1,
    }));
    expect(JSON.stringify(app.events)).not.toMatch(/Acme|Beta|https:\/\/skipwait\.me\/history|2023-01-10|2021-04-01|2027-01-21/);
  });

  it("rejects an invalid body with 400 invalid_input and never calls the store", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }) });
    for (const body of [{ expiresInDays: 14 }, { expiresInDays: "30" }, { expiresInDays: 30, extra: true }, { expiresInDays: null }]) {
      const res = await shareRequest(app.app, body);
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: "invalid_input", code: "invalid_input"});
    }
    expect(app.share).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.verified_history_share", outcome: "denied" }));
  });

  it("answers 409 no_verified_history and 403 account_unavailable from the store's own outcome", async () => {
    resetAgentCallWindowsForTest();
    const empty = makeApp({ grant: grantFor({ canSend: true }), shareResult: { error: "no_verified_history" } });
    const none = await shareRequest(empty.app);
    expect(none.status).toBe(409);
    expect(none.body).toEqual({ error: "no_verified_history", code: "no_verified_history"});
    expect(empty.events).toContainEqual(expect.objectContaining({ action: "agent.verified_history_share", outcome: "denied" }));

    resetAgentCallWindowsForTest();
    const inactive = makeApp({ grant: grantFor({ canSend: true }), shareResult: { error: "account_unavailable" } });
    const unavailable = await shareRequest(inactive.app);
    expect(unavailable.status).toBe(403);
    expect(unavailable.body).toEqual({ error: "account_unavailable", code: "account_unavailable"});
    expect(inactive.events).toContainEqual(expect.objectContaining({ action: "agent.verified_history_share", outcome: "denied" }));
  });

  it("answers 503 with the typed sentence when the store fails and records a failure", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }), shareError: new Error("Database unavailable") });
    const res = await shareRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: UNAVAILABLE, code: "verified_history_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.verified_history_share", outcome: "failure", userId: 7, grantId: 1 }));
  });
});

describe("POST /api/agent/v1/verified-history/share/revoke (D-443 (2), D-1074)", () => {
  it("needs the send scope: a lookup-only grant answers 403 and never calls the store", async () => {
    const app = makeApp({ grant: grantFor({ canDraft: false, canSend: false }) });
    const res = await revokeRequest(app.app);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: SCOPE, code: "verified_history_scope"});
    expect(app.revoke).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.verified_history_revoke", outcome: "denied", detail: SCOPE }));
  });

  it("revokes the grant owner's own link with the strict empty body and answers the strict { history }", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }) });
    const res = await revokeRequest(app.app, {});
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(agentVerifiedHistoryResponseSchema.parse(res.body)).toEqual({
      history: { entries: HISTORY.entries, share: { status: "revoked", url: null, expiresAt: null } },
    });
    expect(app.revoke).toHaveBeenCalledWith(7);
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.verified_history_revoke", outcome: "success", userId: 7, grantId: 1,
    }));
    expect(JSON.stringify(app.events)).not.toMatch(/Acme|Beta|https:\/\/skipwait\.me\/history|2023-01-10|2021-04-01/);
  });

  it("rejects any field in the revoke body with 400 invalid_input and never calls the store", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }) });
    for (const body of [{ extra: true }, { token: "x" }]) {
      const res = await revokeRequest(app.app, body);
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: "invalid_input", code: "invalid_input"});
    }
    expect(app.revoke).not.toHaveBeenCalled();
  });

  it("answers 403 account_unavailable and 503 with the typed sentence on store failures", async () => {
    resetAgentCallWindowsForTest();
    const inactive = makeApp({ grant: grantFor({ canSend: true }), revokeResult: { error: "account_unavailable" } });
    const res = await revokeRequest(inactive.app);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: "account_unavailable", code: "account_unavailable"});
    expect(inactive.events).toContainEqual(expect.objectContaining({ action: "agent.verified_history_revoke", outcome: "denied" }));

    resetAgentCallWindowsForTest();
    const failing = makeApp({ grant: grantFor({ canSend: true }), revokeError: new Error("Database unavailable") });
    const failed = await revokeRequest(failing.app);
    expect(failed.status).toBe(503);
    expect(failed.body).toEqual({ error: UNAVAILABLE, code: "verified_history_unavailable"});
    expect(failing.events).toContainEqual(expect.objectContaining({ action: "agent.verified_history_revoke", outcome: "failure", userId: 7, grantId: 1 }));
  });
});

describe("agent verified-history auth refusals (D-443 (2), D-1074)", () => {
  it("refuses a missing or invalid key, a revoked or expired grant and a paused seeker as the other routes do", async () => {
    const missing = makeApp({ grant: undefined });
    expect((await readRequest(missing.app)).status).toBe(401);
    expect((await shareRequest(missing.app)).status).toBe(401);
    expect(missing.me).not.toHaveBeenCalled();
    expect(missing.share).not.toHaveBeenCalled();

    const bad = makeApp();
    expect((await request(bad.app).get(READ).set("Authorization", "Bearer nope")).status).toBe(401);
    expect(bad.me).not.toHaveBeenCalled();

    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW, canSend: true }) });
    expect((await readRequest(revoked.app)).status).toBe(401);
    expect((await shareRequest(revoked.app)).status).toBe(401);
    expect(revoked.me).not.toHaveBeenCalled();
    expect(revoked.share).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1), canSend: true }) });
    expect((await readRequest(expired.app)).status).toBe(401);
    expect(expired.me).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const paused = makeApp({ grant: grantFor({ canSend: true }), paused: true });
    expect((await readRequest(paused.app)).status).toBe(403);
    expect((await shareRequest(paused.app)).status).toBe(403);
    expect(paused.me).not.toHaveBeenCalled();
    expect(paused.share).not.toHaveBeenCalled();
  });

  it("answers 429 with the plain rate sentence once the grant's hourly call cap is spent", async () => {
    const app = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) expect((await readRequest(app.app)).status).toBe(200);
    const over = await readRequest(app.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
  });
});
