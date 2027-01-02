// AGENT-ACT-connected-assistants (D-443 (2), D-2311): an agent acting for a signed-in person reads
// the grant owner's own connected assistants, personal API tokens and assistant activity, and can
// disconnect a connection or revoke a token through the same assistant store and owner-scoped
// rules the person's /assistants routes use. The two writes need the existing `send` scope; the
// plaintext token never appears in a read response, an error or an audit detail.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AGENT_ERROR,
  AGENT_HOURLY_CALL_CAP,
  agentAssistantActivityResponseSchema,
  agentAssistantConnectionsResponseSchema,
  agentAssistantRevokedResponseSchema,
  agentAssistantTokensResponseSchema,
} from "../shared/seekerAgents";
import {
  registerSeekerAgentRoutes, resetAgentCallWindowsForTest,
  type GrantRow, type SeekerAgentRouteDeps,
} from "./seekerAgentRoutes";

const NOW = new Date("2026-12-28T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "d".repeat(64);

type Connection = { id: number; provider: "chatgpt" | "claude" | "custom"; appName: string; scopes: string[]; status: "connected" | "declined" | "expired" | "revoked"; lastUsedAt: string | null; connectedAt: string };
type Token = { id: number; name: string; prefix: string; lastUsedAt: string | null; createdAt: string };
type ActivityEvent = { action: string; outcome: "success" | "failure" | "denied"; resourceType: string | null; metadata: Record<string, unknown>; createdAt: string };

const CONNECTIONS: Connection[] = [
  { id: 11, provider: "chatgpt", appName: "ChatGPT", scopes: ["read", "draft"], status: "connected", lastUsedAt: "2026-12-27T10:00:00.000Z", connectedAt: "2026-12-20T10:00:00.000Z" },
  { id: 12, provider: "claude", appName: "Claude", scopes: ["read"], status: "revoked", lastUsedAt: null, connectedAt: "2026-12-18T10:00:00.000Z" },
];
const TOKENS: Token[] = [
  { id: 21, name: "Notion tracker", prefix: "sw_abcdefg", lastUsedAt: null, createdAt: "2026-12-21T10:00:00.000Z" },
];
const ACTIVITY: ActivityEvent[] = [
  { action: "assistant.token_created", outcome: "success", resourceType: "assistant_token", metadata: { prefix: "sw_abcdefg" }, createdAt: "2026-12-21T10:00:00.000Z" },
  { action: "assistant.disconnected", outcome: "success", resourceType: "assistant_connection", metadata: {}, createdAt: "2026-12-22T10:00:00.000Z" },
];

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "assistant-bot", keyPrefix: "swa_dddd", canLookup: true, canDraft: true, canSend: true, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null }>;
  listConnections: ReturnType<typeof vi.fn>;
  disconnect: ReturnType<typeof vi.fn>;
  listTokens: ReturnType<typeof vi.fn>;
  revokeToken: ReturnType<typeof vi.fn>;
  listActivity: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  assistantsDep?: false;
  connections?: Connection[];
  tokens?: Token[];
  activity?: ActivityEvent[];
  listConnectionsError?: unknown;
  listTokensError?: unknown;
  listActivityError?: unknown;
  disconnectError?: unknown;
  revokeTokenError?: unknown;
} = {}): Harness {
  const events: Harness["events"] = [];
  const listConnections = vi.fn(async (_userId: number) => {
    if (options.listConnectionsError) throw options.listConnectionsError;
    return options.connections ?? CONNECTIONS;
  });
  const disconnect = vi.fn(async (_userId: number, connectionId: number) => {
    if (options.disconnectError) throw options.disconnectError;
    return { revoked: true as const, id: connectionId };
  });
  const listTokens = vi.fn(async (_userId: number) => {
    if (options.listTokensError) throw options.listTokensError;
    return options.tokens ?? TOKENS;
  });
  const revokeToken = vi.fn(async (_userId: number, tokenId: number) => {
    if (options.revokeTokenError) throw options.revokeTokenError;
    return { revoked: true as const, id: tokenId };
  });
  const listActivity = vi.fn(async (_userId: number) => {
    if (options.listActivityError) throw options.listActivityError;
    return options.activity ?? ACTIVITY;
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
    resolveIdentity: async () => ({ account: { id: 9 } }),
    store,
    listCompanies: async () => [],
    prices: async () => ({}) as never,
    quoteCost: () => ({ level: 1, cost: 1 }),
    getCompanyDirectoryEntry: async () => undefined,
    listResumes: async () => [],
    listRequests: async () => [],
    notifySendRequest: async () => undefined,
    now: () => NOW.getTime(),
    ...(options.assistantsDep === false ? {} : {
      assistants: {
        listConnections: listConnections as unknown as NonNullable<SeekerAgentRouteDeps["assistants"]>["listConnections"],
        disconnect: disconnect as unknown as NonNullable<SeekerAgentRouteDeps["assistants"]>["disconnect"],
        listTokens: listTokens as unknown as NonNullable<SeekerAgentRouteDeps["assistants"]>["listTokens"],
        revokeToken: revokeToken as unknown as NonNullable<SeekerAgentRouteDeps["assistants"]>["revokeToken"],
        listActivity: listActivity as unknown as NonNullable<SeekerAgentRouteDeps["assistants"]>["listActivity"],
      },
    }),
  });
  return { app, events, listConnections, disconnect, listTokens, revokeToken, listActivity, findGrantByKeyHash };
}

afterEach(() => resetAgentCallWindowsForTest());

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const getConnections = (app: express.Express) => auth(request(app).get("/api/agent/v1/assistants/connections"));
const deleteConnection = (app: express.Express, id: string | number = 11) => auth(request(app).delete(`/api/agent/v1/assistants/connections/${id}`));
const getTokens = (app: express.Express) => auth(request(app).get("/api/agent/v1/assistants/tokens"));
const deleteToken = (app: express.Express, id: string | number = 21) => auth(request(app).delete(`/api/agent/v1/assistants/tokens/${id}`));
const getActivity = (app: express.Express) => auth(request(app).get("/api/agent/v1/assistants/activity"));

describe("shared connected-assistants schemas and errors (D-443 (2), D-2311)", () => {
  it("validates the strict connection, token, activity and revoked responses and exposes the four sentences", () => {
    expect(agentAssistantConnectionsResponseSchema.parse({ connections: CONNECTIONS })).toEqual({ connections: CONNECTIONS });
    expect(agentAssistantConnectionsResponseSchema.safeParse({ connections: [{ ...CONNECTIONS[0], extra: true }] }).success).toBe(false);
    expect(agentAssistantConnectionsResponseSchema.safeParse({ connections: [{ ...CONNECTIONS[0], provider: "other" }] }).success).toBe(false);
    expect(agentAssistantConnectionsResponseSchema.safeParse({ connections: [{ ...CONNECTIONS[0], status: "pending" }] }).success).toBe(false);
    expect(agentAssistantConnectionsResponseSchema.safeParse({ connections: CONNECTIONS, extra: true }).success).toBe(false);

    expect(agentAssistantTokensResponseSchema.parse({ tokens: TOKENS })).toEqual({ tokens: TOKENS });
    expect(agentAssistantTokensResponseSchema.safeParse({ tokens: [{ ...TOKENS[0], token: "sw_plaintext" }] }).success).toBe(false);
    expect(agentAssistantTokensResponseSchema.safeParse({ tokens: [{ ...TOKENS[0], id: 0 }] }).success).toBe(false);
    expect(agentAssistantTokensResponseSchema.safeParse({ tokens: TOKENS, extra: true }).success).toBe(false);

    expect(agentAssistantActivityResponseSchema.parse({ activity: ACTIVITY })).toEqual({ activity: ACTIVITY });
    expect(agentAssistantActivityResponseSchema.safeParse({ activity: [{ ...ACTIVITY[0], outcome: "other" }] }).success).toBe(false);
    expect(agentAssistantActivityResponseSchema.safeParse({ activity: [{ ...ACTIVITY[0], extra: true }] }).success).toBe(false);

    expect(agentAssistantRevokedResponseSchema.parse({ revoked: true, id: 11 })).toEqual({ revoked: true, id: 11 });
    expect(agentAssistantRevokedResponseSchema.safeParse({ revoked: false, id: 11 }).success).toBe(false);
    expect(agentAssistantRevokedResponseSchema.safeParse({ revoked: true, id: 0 }).success).toBe(false);
    expect(agentAssistantRevokedResponseSchema.safeParse({ revoked: true, id: 11, extra: true }).success).toBe(false);

    expect(AGENT_ERROR.assistantConnectionNotFound).toBe("This assistant is not connected to your account");
    expect(AGENT_ERROR.assistantTokenNotFound).toBe("This token is not in your account");
    expect(AGENT_ERROR.assistantScope).toBe("This agent cannot manage your connected assistants");
    expect(AGENT_ERROR.assistantsUnavailable).toBe("Your connected assistants are unavailable right now. Try again in a moment.");
  });
});

describe("connected-assistants routes: switch off (D-443 (2), D-2311)", () => {
  it("answers 404 on all five routes while the agent switch is off, before identity or store work", async () => {
    const off = makeApp({ enabled: false });
    for (const res of [
      await getConnections(off.app),
      await deleteConnection(off.app),
      await getTokens(off.app),
      await deleteToken(off.app),
      await getActivity(off.app),
    ]) {
      expect(res.status).toBe(404);
    }
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.listConnections).not.toHaveBeenCalled();
    expect(off.disconnect).not.toHaveBeenCalled();
    expect(off.listTokens).not.toHaveBeenCalled();
    expect(off.revokeToken).not.toHaveBeenCalled();
    expect(off.listActivity).not.toHaveBeenCalled();
  });
});

describe("GET /api/agent/v1/assistants/connections|tokens|activity (D-443 (2), D-2311)", () => {
  it("reads the grant owner's own connections, tokens and activity with no-store and the person route's fields", async () => {
    const app = makeApp();
    const connections = await getConnections(app.app);
    expect(connections.status).toBe(200);
    expect(connections.headers["cache-control"]).toBe("private, no-store");
    expect(agentAssistantConnectionsResponseSchema.parse(connections.body)).toEqual({ connections: CONNECTIONS });
    expect(app.listConnections).toHaveBeenCalledWith(7);
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.assistant_connections_read", outcome: "success", userId: 7, grantId: 1 }));

    const tokens = await getTokens(app.app);
    expect(tokens.status).toBe(200);
    expect(tokens.headers["cache-control"]).toBe("private, no-store");
    expect(agentAssistantTokensResponseSchema.parse(tokens.body)).toEqual({ tokens: TOKENS });
    expect(app.listTokens).toHaveBeenCalledWith(7);
    expect(JSON.stringify(tokens.body)).not.toContain("sw_plaintext");
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.assistant_tokens_read", outcome: "success", userId: 7, grantId: 1 }));

    const activity = await getActivity(app.app);
    expect(activity.status).toBe(200);
    expect(activity.headers["cache-control"]).toBe("private, no-store");
    expect(agentAssistantActivityResponseSchema.parse(activity.body)).toEqual({ activity: ACTIVITY });
    expect(app.listActivity).toHaveBeenCalledWith(7);
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.assistant_activity_read", outcome: "success", userId: 7, grantId: 1 }));
  });

  it("lets a read-only grant read all three lists", async () => {
    const app = makeApp({ grant: grantFor({ canSend: false }) });
    expect((await getConnections(app.app)).status).toBe(200);
    expect((await getTokens(app.app)).status).toBe(200);
    expect((await getActivity(app.app)).status).toBe(200);
  });

  it("reads empty lists as honest empty arrays", async () => {
    const app = makeApp({ connections: [], tokens: [], activity: [] });
    expect((await getConnections(app.app)).body).toEqual({ connections: [] });
    expect((await getTokens(app.app)).body).toEqual({ tokens: [] });
    expect((await getActivity(app.app)).body).toEqual({ activity: [] });
  });

  it("answers 503 with the typed sentence when a read dep is missing or the store fails", async () => {
    const missing = makeApp({ assistantsDep: false });
    for (const res of [await getConnections(missing.app), await getTokens(missing.app), await getActivity(missing.app)]) {
      expect(res.status).toBe(503);
      expect(res.body).toEqual({ error: AGENT_ERROR.assistantsUnavailable, code: "assistants_unavailable"});
      expect(res.headers["cache-control"]).toBe("private, no-store");
    }
    expect(missing.events).toContainEqual(expect.objectContaining({ action: "agent.assistant_connections_read", outcome: "failure", userId: 7, grantId: 1 }));

    resetAgentCallWindowsForTest();
    const failing = makeApp({ listConnectionsError: new Error("Database unavailable"), listTokensError: new Error("Database unavailable"), listActivityError: new Error("Database unavailable") });
    for (const res of [await getConnections(failing.app), await getTokens(failing.app), await getActivity(failing.app)]) {
      expect(res.status).toBe(503);
      expect(res.body).toEqual({ error: AGENT_ERROR.assistantsUnavailable, code: "assistants_unavailable"});
    }
    expect(JSON.stringify(failing.events)).not.toContain("Database unavailable");
  });
});

describe("DELETE /api/agent/v1/assistants/connections/:id and tokens/:id (D-443 (2), D-2311)", () => {
  it("disconnects a connection and revokes a token for the grant owner with the send scope", async () => {
    const app = makeApp();
    const disconnected = await deleteConnection(app.app, 11);
    expect(disconnected.status).toBe(200);
    expect(disconnected.headers["cache-control"]).toBe("private, no-store");
    expect(agentAssistantRevokedResponseSchema.parse(disconnected.body)).toEqual({ revoked: true, id: 11 });
    expect(app.disconnect).toHaveBeenCalledWith(7, 11);
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.assistant_disconnected", outcome: "success", userId: 7, grantId: 1, detail: "connection 11" }));

    const revoked = await deleteToken(app.app, 21);
    expect(revoked.status).toBe(200);
    expect(revoked.headers["cache-control"]).toBe("private, no-store");
    expect(agentAssistantRevokedResponseSchema.parse(revoked.body)).toEqual({ revoked: true, id: 21 });
    expect(app.revokeToken).toHaveBeenCalledWith(7, 21);
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.assistant_token_revoked", outcome: "success", userId: 7, grantId: 1, detail: "token 21" }));
  });

  it("refuses a read-only grant with 403 on both writes and never calls the store", async () => {
    const app = makeApp({ grant: grantFor({ canSend: false }) });
    const disconnected = await deleteConnection(app.app, 11);
    expect(disconnected.status).toBe(403);
    expect(disconnected.body).toEqual({ error: AGENT_ERROR.assistantScope, code: "assistant_scope"});
    expect(app.disconnect).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.assistant_disconnected", outcome: "denied", detail: AGENT_ERROR.assistantScope }));

    const revoked = await deleteToken(app.app, 21);
    expect(revoked.status).toBe(403);
    expect(revoked.body).toEqual({ error: AGENT_ERROR.assistantScope, code: "assistant_scope"});
    expect(app.revokeToken).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.assistant_token_revoked", outcome: "denied", detail: AGENT_ERROR.assistantScope }));
  });

  it("answers 404 with the typed sentence for an invalid id or another account's row and never calls the store for an invalid id", async () => {
    const app = makeApp();
    for (const id of ["0", "abc", "-1", "1.5", "99999999999"]) {
      const res = await deleteConnection(app.app, id);
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ error: AGENT_ERROR.assistantConnectionNotFound, code: "assistant_connection_not_found"});
      expect(app.disconnect).not.toHaveBeenCalled();
      const tokenRes = await deleteToken(app.app, id);
      expect(tokenRes.status).toBe(404);
      expect(tokenRes.body).toEqual({ error: AGENT_ERROR.assistantTokenNotFound, code: "assistant_token_not_found"});
      expect(app.revokeToken).not.toHaveBeenCalled();
    }

    const otherConnection = makeApp({ disconnectError: new Error("This assistant is not connected to your account") });
    const res = await deleteConnection(otherConnection.app, 11);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: AGENT_ERROR.assistantConnectionNotFound, code: "assistant_connection_not_found"});
    expect(otherConnection.events).toContainEqual(expect.objectContaining({ action: "agent.assistant_disconnected", outcome: "denied", detail: "not found" }));

    const otherToken = makeApp({ revokeTokenError: new Error("This token is not in your account") });
    const tokenRes = await deleteToken(otherToken.app, 21);
    expect(tokenRes.status).toBe(404);
    expect(tokenRes.body).toEqual({ error: AGENT_ERROR.assistantTokenNotFound, code: "assistant_token_not_found"});
    expect(otherToken.events).toContainEqual(expect.objectContaining({ action: "agent.assistant_token_revoked", outcome: "denied", detail: "not found" }));
  });

  it("answers 503 with the typed sentence when a write dep is missing or the store fails", async () => {
    const missing = makeApp({ assistantsDep: false });
    expect((await deleteConnection(missing.app)).status).toBe(503);
    expect((await deleteConnection(missing.app)).body).toEqual({ error: AGENT_ERROR.assistantsUnavailable, code: "assistants_unavailable"});
    expect((await deleteToken(missing.app)).status).toBe(503);
    expect((await deleteToken(missing.app)).body).toEqual({ error: AGENT_ERROR.assistantsUnavailable, code: "assistants_unavailable"});

    resetAgentCallWindowsForTest();
    const failing = makeApp({ disconnectError: new Error("Database unavailable"), revokeTokenError: new Error("Database unavailable") });
    const disconnected = await deleteConnection(failing.app);
    expect(disconnected.status).toBe(503);
    expect(disconnected.body).toEqual({ error: AGENT_ERROR.assistantsUnavailable, code: "assistants_unavailable"});
    expect(failing.events).toContainEqual(expect.objectContaining({ action: "agent.assistant_disconnected", outcome: "failure", userId: 7, grantId: 1 }));
    const revoked = await deleteToken(failing.app);
    expect(revoked.status).toBe(503);
    expect(revoked.body).toEqual({ error: AGENT_ERROR.assistantsUnavailable, code: "assistants_unavailable"});
    expect(failing.events).toContainEqual(expect.objectContaining({ action: "agent.assistant_token_revoked", outcome: "failure", userId: 7, grantId: 1 }));
    expect(JSON.stringify(failing.events)).not.toContain("Database unavailable");
  });
});

describe("connected-assistants auth refusals (D-443 (2), D-2311)", () => {
  it("refuses a missing, invalid, revoked, expired, paused or over-cap grant without touching the store", async () => {
    const missing = makeApp();
    expect((await request(missing.app).get("/api/agent/v1/assistants/connections")).status).toBe(401);
    expect(missing.listConnections).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const invalid = makeApp();
    expect((await request(invalid.app).get("/api/agent/v1/assistants/tokens").set("Authorization", "Bearer not-a-key")).status).toBe(401);
    expect(invalid.listTokens).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    expect((await getActivity(revoked.app)).status).toBe(401);
    expect(revoked.listActivity).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) });
    expect((await deleteConnection(expired.app)).status).toBe(401);
    expect(expired.disconnect).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const paused = makeApp({ paused: true });
    expect((await deleteToken(paused.app)).status).toBe(403);
    expect(paused.revokeToken).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const capped = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) {
      expect((await getConnections(capped.app)).status).toBe(200);
    }
    const over = await getConnections(capped.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
  });
});
