// AGENT-ACT-employer-ats-connections (D-2000000000, D-443 (2)): an agent acting for an approved
// employer representative lists, connects and disconnects the grant owner's own company ATS
// connections through the same createAtsEmployerSubmitService() methods and closed error mapping
// the person's /api/employer/ats/connections routes call. Any live grant lists; connecting and
// disconnecting need the `send` scope. The response is the strict public connection view (never
// credentialRef, companyId or the credential), and the audit event carries only the outcome and,
// for a connect, the provider — never the credential, workspace id, company domain, consent email
// or connection id.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AGENT_ERROR, AGENT_HOURLY_CALL_CAP,
  agentEmployerAtsConnectionPublicSchema, agentEmployerAtsConnectionResponseSchema,
  agentEmployerAtsConnectionSchema, agentEmployerAtsConnectionsResponseSchema,
} from "../shared/seekerAgents";
import { AtsSubmitError, type AtsConnectionPublicView } from "./atsEmployerSubmit";
import { registerAtsEmployerRoutes } from "./atsEmployerRoutes";
import { createSeekerAgentSourceDeps } from "./seekerAgentDeps";
import {
  registerSeekerAgentRoutes, resetAgentCallWindowsForTest,
  type GrantRow, type SeekerAgentRouteDeps,
} from "./seekerAgentRoutes";

const NOW = new Date("2026-12-31T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "e".repeat(64);
const LIST_URL = "/api/agent/v1/employer/ats/connections";
const CONNECT_URL = "/api/agent/v1/employer/ats/connections";
const DISCONNECT_URL = "/api/agent/v1/employer/ats/connections/5/disconnect";
const SCOPE = "Managing ATS connections needs the send scope.";
const INVALID = "Check the ATS connection and try again.";
const UNAVAILABLE = "The ATS connections are unavailable right now. Try again in a moment.";
const FORBIDDEN = "You don't have access to do that.";
const NOT_FOUND = "That ATS connection was not found.";
const CREDENTIAL = "gh-secret-credential-value-123";
const SCOPES = [
  "harvest:candidates:create", "harvest:applications:create", "harvest:referrers:list",
  "harvest:users:list", "harvest:user_emails:list", "harvest:jobs:list", "harvest:sources:list",
];

const CONNECTION_VIEW: AtsConnectionPublicView = {
  id: 5,
  companyId: 1,
  provider: "greenhouse",
  workspaceId: "acme-workspace",
  companyDomain: "acme.test",
  scopes: SCOPES,
  consent: { connectedByEmail: "rep@acme.test", agreedAt: "2026-12-18T10:00:00.000Z", agreementVersion: "v1" },
  status: "active",
  lastVerifiedAt: "2026-12-18T10:00:00.000Z",
  createdAt: "2026-12-18T10:00:00.000Z",
  updatedAt: "2026-12-18T10:00:00.000Z",
  capability: "attributed_referral",
  missingScopes: [],
};

const CONNECT_BODY = {
  provider: "greenhouse",
  workspaceId: "acme-workspace",
  scopes: SCOPES,
  agreementVersion: "v1",
  credential: CREDENTIAL,
};

const EXPECTED_CONNECTION = {
  id: 5,
  provider: "greenhouse",
  workspaceId: "acme-workspace",
  companyDomain: "acme.test",
  scopes: SCOPES,
  consent: { connectedByEmail: "rep@acme.test", agreedAt: "2026-12-18T10:00:00.000Z", agreementVersion: "v1" },
  status: "active",
  lastVerifiedAt: "2026-12-18T10:00:00.000Z",
  createdAt: "2026-12-18T10:00:00.000Z",
  updatedAt: "2026-12-18T10:00:00.000Z",
  capability: "attributed_referral",
  missingScopes: [],
};

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "employer-bot", keyPrefix: "swa_eeee", canLookup: true, canDraft: true, canSend: false, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null }>;
  listConnections: ReturnType<typeof vi.fn>;
  connect: ReturnType<typeof vi.fn>;
  disconnect: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

type EmployerAtsDep = NonNullable<SeekerAgentRouteDeps["employerAts"]>;

function makeApp(options: {
  enabled?: boolean;
  atsEnabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  employerAtsDep?: false;
  omitDep?: "listConnections" | "connect" | "disconnect";
  listError?: unknown;
  connectError?: unknown;
  disconnectError?: unknown;
  listResult?: AtsConnectionPublicView[];
  connectResult?: AtsConnectionPublicView;
  disconnectResult?: AtsConnectionPublicView;
  allowedUser?: (userId: number) => boolean;
} = {}): Harness {
  const events: Harness["events"] = [];
  const listConnections = vi.fn(async (_actor: unknown) => {
    if (options.listError) throw options.listError;
    return options.listResult ?? [CONNECTION_VIEW];
  });
  const connect = vi.fn(async (_actor: unknown, _body: unknown) => {
    if (options.connectError) throw options.connectError;
    return options.connectResult ?? CONNECTION_VIEW;
  });
  const disconnect = vi.fn(async (_actor: unknown, _connectionId: number) => {
    if (options.disconnectError) throw options.disconnectError;
    return options.disconnectResult ?? { ...CONNECTION_VIEW, status: "revoked" as const };
  });
  const findGrantByKeyHash = vi.fn(async () => ("grant" in options ? options.grant : grantFor()));
  const store = {
    findGrantByKeyHash,
    touchLastUsed: async () => undefined,
    isPaused: async () => options.paused ?? false,
    recordEvent: async (input: Harness["events"][number]) => { events.push(input); },
  } as unknown as SeekerAgentRouteDeps["store"];
  const employerAts: EmployerAtsDep | undefined = options.employerAtsDep === false ? undefined : {
    enabled: () => options.atsEnabled ?? true,
    ...(options.omitDep === "listConnections" ? {} : { listConnections: listConnections as unknown as EmployerAtsDep["listConnections"] }),
    ...(options.omitDep === "connect" ? {} : { connect: connect as unknown as EmployerAtsDep["connect"] }),
    ...(options.omitDep === "disconnect" ? {} : { disconnect: disconnect as unknown as EmployerAtsDep["disconnect"] }),
  };
  const app = express();
  app.use(express.json());
  registerSeekerAgentRoutes(app, {
    enabled: () => options.enabled ?? true,
    allowedUser: options.allowedUser ?? (userId => userId === 7),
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
    ...(employerAts ? { employerAts } : {}),
  });
  return { app, events, listConnections, connect, disconnect, findGrantByKeyHash };
}

afterEach(() => resetAgentCallWindowsForTest());

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const listRequest = (app: express.Express, query = "") => auth(request(app).get(`${LIST_URL}${query}`));
const connectRequest = (app: express.Express, body: unknown = CONNECT_BODY, query = "") =>
  auth(request(app).post(`${CONNECT_URL}${query}`)).send(body as object);
const disconnectRequest = (app: express.Express, path = DISCONNECT_URL) => auth(request(app).post(path));

describe("shared agent employer ATS connection schemas (D-2000000000, D-443 (2))", () => {
  it("accepts the strict public connection view and rejects credentialRef, companyId, extra fields or unknown values", () => {
    expect(agentEmployerAtsConnectionSchema.parse(EXPECTED_CONNECTION)).toEqual(EXPECTED_CONNECTION);
    expect(agentEmployerAtsConnectionPublicSchema.parse(EXPECTED_CONNECTION)).toEqual(EXPECTED_CONNECTION);
    expect(agentEmployerAtsConnectionsResponseSchema.parse({ connections: [EXPECTED_CONNECTION] })).toEqual({ connections: [EXPECTED_CONNECTION] });
    expect(agentEmployerAtsConnectionResponseSchema.parse({ connection: EXPECTED_CONNECTION })).toEqual({ connection: EXPECTED_CONNECTION });
    for (const bad of [
      { ...EXPECTED_CONNECTION, credential: CREDENTIAL },
      { ...EXPECTED_CONNECTION, credentialRef: "vault://secret-ref-123" },
      { ...EXPECTED_CONNECTION, companyId: 1 },
      { ...EXPECTED_CONNECTION, provider: "workday" },
      { ...EXPECTED_CONNECTION, status: "pending" },
      { ...EXPECTED_CONNECTION, capability: "full_control" },
      { ...EXPECTED_CONNECTION, consent: { ...EXPECTED_CONNECTION.consent, extra: true } },
      { ...EXPECTED_CONNECTION, missingScopes: [1] },
    ]) expect(agentEmployerAtsConnectionSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    expect(agentEmployerAtsConnectionsResponseSchema.safeParse({ connections: [EXPECTED_CONNECTION], extra: true }).success).toBe(false);
    expect(agentEmployerAtsConnectionResponseSchema.safeParse({ connection: { ...EXPECTED_CONNECTION, credentialRef: "x" } }).success).toBe(false);
  });
});

describe("agent employer ATS connection switches and keys (D-2000000000)", () => {
  it("answers 404 on all three routes while the agent switch is off, before identity or store work", async () => {
    const off = makeApp({ enabled: false });
    for (const res of [
      await listRequest(off.app), await connectRequest(off.app), await disconnectRequest(off.app),
    ]) {
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ error: "Not found", code: "not_found"});
      expect(res.headers["cache-control"]).toBe("private, no-store");
    }
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.listConnections).not.toHaveBeenCalled();
    expect(off.connect).not.toHaveBeenCalled();
    expect(off.disconnect).not.toHaveBeenCalled();
  });

  it("answers 404 on all three routes while the ATS switch is off, before identity or store work", async () => {
    const off = makeApp({ atsEnabled: false });
    for (const res of [
      await listRequest(off.app), await connectRequest(off.app), await disconnectRequest(off.app),
    ]) {
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ error: "Not found", code: "not_found"});
      expect(res.headers["cache-control"]).toBe("private, no-store");
    }
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.listConnections).not.toHaveBeenCalled();
    expect(off.connect).not.toHaveBeenCalled();
    expect(off.disconnect).not.toHaveBeenCalled();
  });

  it("refuses missing, invalid, revoked, expired, paused and over-cap keys as the sibling agent routes do", async () => {
    const missing = makeApp();
    expect((await request(missing.app).get(LIST_URL)).status).toBe(401);
    expect(missing.findGrantByKeyHash).not.toHaveBeenCalled();

    const invalid = makeApp({ grant: undefined });
    expect((await listRequest(invalid.app)).status).toBe(401);
    expect(invalid.listConnections).not.toHaveBeenCalled();

    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    const revokedRes = await listRequest(revoked.app);
    expect(revokedRes.status).toBe(401);
    expect(revokedRes.body).toEqual({ error: AGENT_ERROR.revoked, code: "revoked"});
    expect(revoked.listConnections).not.toHaveBeenCalled();
    expect(revoked.connect).not.toHaveBeenCalled();
    expect(revoked.disconnect).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) });
    const expiredRes = await listRequest(expired.app);
    expect(expiredRes.status).toBe(401);
    expect(expiredRes.body).toEqual({ error: AGENT_ERROR.expired, code: "expired"});
    expect(expired.listConnections).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const paused = makeApp({ paused: true });
    const pausedRes = await listRequest(paused.app);
    expect(pausedRes.status).toBe(403);
    expect(pausedRes.body).toEqual({ error: AGENT_ERROR.paused, code: "paused"});
    expect(paused.listConnections).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const capped = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) expect((await listRequest(capped.app)).status).toBe(200);
    const over = await listRequest(capped.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
    expect(capped.listConnections).toHaveBeenCalledTimes(AGENT_HOURLY_CALL_CAP);
  });
});

describe("GET /api/agent/v1/employer/ats/connections (D-2000000000)", () => {
  it("lets any live grant list the grant owner's own connections in the strict public view with no-store", async () => {
    for (const scopes of [
      { canLookup: true, canDraft: false, canSend: false },
      { canLookup: false, canDraft: true, canSend: false },
      { canLookup: false, canDraft: false, canSend: true },
      { canLookup: false, canDraft: false, canSend: false },
    ]) {
      resetAgentCallWindowsForTest();
      const app = makeApp({ grant: grantFor(scopes) });
      const res = await listRequest(app.app);
      expect(res.status).toBe(200);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(res.body).toEqual({ connections: [EXPECTED_CONNECTION] });
      expect(agentEmployerAtsConnectionsResponseSchema.parse(res.body)).toEqual({ connections: [EXPECTED_CONNECTION] });
      expect(JSON.stringify(res.body)).not.toContain("credentialRef");
      expect(JSON.stringify(res.body)).not.toContain("companyId");
      expect(JSON.stringify(res.body)).not.toContain(CREDENTIAL);
      expect(app.listConnections).toHaveBeenCalledWith({ userId: 7, role: "user" });
      expect(app.events).toContainEqual(expect.objectContaining({
        action: "agent.employer_ats_connections_read", outcome: "success", userId: 7, grantId: 1,
      }));
      expect(JSON.stringify(app.events)).not.toMatch(/acme-workspace|acme\.test|rep@acme\.test|vault:\/\//);
    }
  });

  it("always uses the grant owner's own user id, never a caller-chosen ?userId=", async () => {
    const app = makeApp({ grant: grantFor({ userId: 42, canSend: false }), allowedUser: userId => userId === 42 });
    const res = await listRequest(app.app, "?userId=99");
    expect(res.status).toBe(200);
    expect(app.listConnections).toHaveBeenCalledWith({ userId: 42, role: "user" });
    expect(app.listConnections).not.toHaveBeenCalledWith(expect.objectContaining({ userId: 99 }));
  });

  it("maps the service's closed errors to their own status, sentence and code", async () => {
    for (const error of [
      new AtsSubmitError("forbidden"),
      new AtsSubmitError("identity_unavailable"),
      new AtsSubmitError("temporarily_unavailable"),
    ]) {
      resetAgentCallWindowsForTest();
      const app = makeApp({ listError: error });
      const res = await listRequest(app.app);
      expect(res.status).toBe(error.status);
      expect(res.body).toEqual({ error: error.message, code: error.code });
      expect(res.headers["cache-control"]).toBe("private, no-store");
      const denied = error.code !== "temporarily_unavailable";
      expect(app.events).toContainEqual(expect.objectContaining({
        action: "agent.employer_ats_connections_read", outcome: denied ? "denied" : "failure", userId: 7, grantId: 1,
      }));
    }
    resetAgentCallWindowsForTest();
    const forbidden = makeApp({ listError: new AtsSubmitError("forbidden") });
    const forbiddenRes = await listRequest(forbidden.app);
    expect(forbiddenRes.status).toBe(403);
    expect(forbiddenRes.body).toEqual({ error: FORBIDDEN, code: "forbidden" });
  });

  it("answers 503 with the typed sentence when the dep is missing, partial or throws, without leaking the error text", async () => {
    for (const options of [
      { employerAtsDep: false as const },
      { omitDep: "listConnections" as const },
      { listError: new Error("Database unavailable") },
    ]) {
      resetAgentCallWindowsForTest();
      const app = makeApp(options);
      const res = await listRequest(app.app);
      expect(res.status).toBe(503);
      expect(res.body).toEqual({ error: UNAVAILABLE, code: "employer_ats_unavailable"});
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(JSON.stringify(res.body)).not.toContain("Database unavailable");
      expect(JSON.stringify(app.events)).not.toMatch(/Database unavailable|acme-workspace|acme\.test|rep@acme\.test/);
      expect(app.events).toContainEqual(expect.objectContaining({
        action: "agent.employer_ats_connections_read", outcome: "failure", userId: 7, grantId: 1,
      }));
    }
  });
});

describe("POST /api/agent/v1/employer/ats/connections (D-2000000000)", () => {
  it("answers 403 employerAtsScope for lookup-only and draft-only grants without touching the service", async () => {
    for (const scopes of [
      { canLookup: true, canDraft: false, canSend: false },
      { canLookup: false, canDraft: true, canSend: false },
      { canLookup: true, canDraft: true, canSend: false },
    ]) {
      resetAgentCallWindowsForTest();
      const app = makeApp({ grant: grantFor(scopes) });
      const res = await connectRequest(app.app);
      expect(res.status).toBe(403);
      expect(res.body).toEqual({ error: SCOPE, code: "employer_ats_scope"});
      expect(SCOPE).toBe(AGENT_ERROR.employerAtsScope);
      expect(app.connect).not.toHaveBeenCalled();
      expect(app.events).toContainEqual(expect.objectContaining({
        action: "agent.employer_ats_connection_connected", outcome: "denied", userId: 7, grantId: 1,
      }));
    }
  });

  it("connects with a send-only grant through the service on the grant owner's own actor, never echoing the credential", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true, canLookup: false, canDraft: false }) });
    const res = await connectRequest(app.app, CONNECT_BODY, "?userId=99");
    expect(res.status).toBe(201);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ connection: EXPECTED_CONNECTION });
    expect(agentEmployerAtsConnectionResponseSchema.parse(res.body)).toEqual({ connection: EXPECTED_CONNECTION });
    expect(app.connect).toHaveBeenCalledTimes(1);
    expect(app.connect).toHaveBeenCalledWith({ userId: 7, role: "user" }, CONNECT_BODY);
    expect(JSON.stringify(res.body)).not.toContain(CREDENTIAL);
    expect(JSON.stringify(res.body)).not.toContain("credentialRef");
    expect(JSON.stringify(res.body)).not.toContain("companyId");
    expect(app.events).toContainEqual({
      userId: 7, grantId: 1, agentName: "employer-bot", action: "agent.employer_ats_connection_connected",
      outcome: "success", detail: "provider greenhouse",
    });
    expect(JSON.stringify(app.events)).not.toMatch(/gh-secret-credential|acme-workspace|acme\.test|rep@acme\.test|vault:\/\//);
  });

  it("maps refused bodies, scopes, providers and forbidden/identity errors through the service's own status, sentence and code", async () => {
    const table = [
      new AtsSubmitError("invalid_input"),
      new AtsSubmitError("validation_failed"),
      new AtsSubmitError("form_field_missing"),
      new AtsSubmitError("scope_missing"),
      new AtsSubmitError("provider_unsupported"),
      new AtsSubmitError("forbidden"),
      new AtsSubmitError("identity_unavailable"),
      new AtsSubmitError("temporarily_unavailable"),
    ];
    for (const error of table) {
      resetAgentCallWindowsForTest();
      const app = makeApp({ grant: grantFor({ canSend: true }), connectError: error });
      const res = await connectRequest(app.app);
      expect(res.status, error.code).toBe(error.status);
      expect(res.body, error.code).toEqual({ error: error.message, code: error.code });
      expect(res.headers["cache-control"]).toBe("private, no-store");
      const denied = error.code !== "temporarily_unavailable";
      expect(app.events).toContainEqual(expect.objectContaining({
        action: "agent.employer_ats_connection_connected", outcome: denied ? "denied" : "failure", userId: 7, grantId: 1,
      }));
      expect(JSON.stringify(app.events)).not.toMatch(/gh-secret-credential|acme-workspace|acme\.test|rep@acme\.test/);
    }
    const invalid = makeApp({ grant: grantFor({ canSend: true }), connectError: new AtsSubmitError("invalid_input") });
    const invalidRes = await connectRequest(invalid.app);
    expect(invalidRes.status).toBe(400);
    expect(invalidRes.body).toEqual({ error: "Check the request and try again.", code: "invalid_input" });
    const forbidden = makeApp({ grant: grantFor({ canSend: true }), connectError: new AtsSubmitError("forbidden") });
    const forbiddenRes = await connectRequest(forbidden.app);
    expect(forbiddenRes.status).toBe(403);
    expect(forbiddenRes.body).toEqual({ error: FORBIDDEN, code: "forbidden" });
  });

  it("answers 503 with the typed sentence when the dep is missing, partial or throws, keeping the audit to outcome and provider", async () => {
    for (const options of [
      { employerAtsDep: false as const },
      { omitDep: "connect" as const },
      { connectError: new Error("Database unavailable") },
    ]) {
      resetAgentCallWindowsForTest();
      const app = makeApp({ grant: grantFor({ canSend: true }), ...options });
      const res = await connectRequest(app.app);
      expect(res.status).toBe(503);
      expect(res.body).toEqual({ error: UNAVAILABLE, code: "employer_ats_unavailable"});
      expect(JSON.stringify(res.body)).not.toContain("Database unavailable");
      expect(app.events).toContainEqual(expect.objectContaining({
        action: "agent.employer_ats_connection_connected", outcome: "failure", userId: 7, grantId: 1,
      }));
      expect(JSON.stringify(app.events)).not.toMatch(/Database unavailable|gh-secret-credential|acme-workspace|acme\.test|rep@acme\.test|vault:\/\//);
    }
  });
});

describe("POST /api/agent/v1/employer/ats/connections/:connectionId/disconnect (D-2000000000)", () => {
  it("answers 403 employerAtsScope without the send scope and never touches the service", async () => {
    const app = makeApp({ grant: grantFor({ canSend: false, canLookup: true, canDraft: true }) });
    const res = await disconnectRequest(app.app);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: SCOPE, code: "employer_ats_scope"});
    expect(app.disconnect).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.employer_ats_connection_disconnected", outcome: "denied", userId: 7, grantId: 1,
    }));
  });

  it("disconnects with a send-only grant through the service on the grant owner's own actor with no-store", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true, canLookup: false, canDraft: false }) });
    const res = await disconnectRequest(app.app);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ connection: { ...EXPECTED_CONNECTION, status: "revoked" } });
    expect(agentEmployerAtsConnectionResponseSchema.parse(res.body)).toEqual({ connection: { ...EXPECTED_CONNECTION, status: "revoked" } });
    expect(app.disconnect).toHaveBeenCalledTimes(1);
    expect(app.disconnect).toHaveBeenCalledWith({ userId: 7, role: "user" }, 5);
    expect(app.events).toContainEqual({
      userId: 7, grantId: 1, agentName: "employer-bot", action: "agent.employer_ats_connection_disconnected", outcome: "success",
    });
    expect(JSON.stringify(app.events)).not.toMatch(/gh-secret-credential|acme-workspace|acme\.test|rep@acme\.test|vault:\/\//);
  });

  it("answers 400 employerAtsInvalid for malformed connection ids before calling the service", async () => {
    for (const raw of ["abc", "0", "-1", "1.5", "01", "10000000000"]) {
      resetAgentCallWindowsForTest();
      const app = makeApp({ grant: grantFor({ canSend: true }) });
      const res = await disconnectRequest(app.app, `/api/agent/v1/employer/ats/connections/${raw}/disconnect`);
      expect(res.status, raw).toBe(400);
      expect(res.body).toEqual({ error: INVALID, code: "employer_ats_invalid"});
      expect(INVALID).toBe(AGENT_ERROR.employerAtsInvalid);
      expect(app.disconnect).not.toHaveBeenCalled();
      expect(app.events).toContainEqual(expect.objectContaining({
        action: "agent.employer_ats_connection_disconnected", outcome: "denied", userId: 7, grantId: 1,
      }));
    }
  });

  it("answers the service's 404 for an unknown connection and maps other closed errors through their own status and code", async () => {
    const notFound = makeApp({ grant: grantFor({ canSend: true }), disconnectError: new AtsSubmitError("connection_not_found") });
    const notFoundRes = await disconnectRequest(notFound.app);
    expect(notFoundRes.status).toBe(404);
    expect(notFoundRes.body).toEqual({ error: NOT_FOUND, code: "connection_not_found" });
    expect(notFound.events).toContainEqual(expect.objectContaining({
      action: "agent.employer_ats_connection_disconnected", outcome: "denied", userId: 7, grantId: 1,
    }));

    for (const error of [
      new AtsSubmitError("forbidden"),
      new AtsSubmitError("identity_unavailable"),
      new AtsSubmitError("temporarily_unavailable"),
    ]) {
      resetAgentCallWindowsForTest();
      const app = makeApp({ grant: grantFor({ canSend: true }), disconnectError: error });
      const res = await disconnectRequest(app.app);
      expect(res.status, error.code).toBe(error.status);
      expect(res.body, error.code).toEqual({ error: error.message, code: error.code });
      expect(res.headers["cache-control"]).toBe("private, no-store");
    }
  });

  it("answers 503 with the typed sentence when the dep is missing, partial or throws", async () => {
    for (const options of [
      { employerAtsDep: false as const },
      { omitDep: "disconnect" as const },
      { disconnectError: new Error("Database unavailable") },
    ]) {
      resetAgentCallWindowsForTest();
      const app = makeApp({ grant: grantFor({ canSend: true }), ...options });
      const res = await disconnectRequest(app.app);
      expect(res.status).toBe(503);
      expect(res.body).toEqual({ error: UNAVAILABLE, code: "employer_ats_unavailable"});
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(JSON.stringify(res.body)).not.toContain("Database unavailable");
      expect(app.events).toContainEqual(expect.objectContaining({
        action: "agent.employer_ats_connection_disconnected", outcome: "failure", userId: 7, grantId: 1,
      }));
      expect(JSON.stringify(app.events)).not.toMatch(/Database unavailable|acme-workspace|acme\.test|rep@acme\.test/);
    }
  });
});

describe("agent employer ATS connection limiter, wiring and unchanged surfaces (D-2000000000)", () => {
  it("limits the routes to 30 calls a minute per client with Retry-After, the agent sentence and no-store", async () => {
    const app = makeApp();
    for (let i = 0; i < 30; i += 1) {
      resetAgentCallWindowsForTest();
      expect((await listRequest(app.app)).status).toBe(200);
    }
    resetAgentCallWindowsForTest();
    const over = await listRequest(app.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
    expect(over.headers["retry-after"]).toBeDefined();
    expect(over.headers["cache-control"]).toBe("private, no-store");
    expect(app.listConnections).toHaveBeenCalledTimes(30);
  });

  it("wires employerAts to the ATS employer submit service and its switch in createSeekerAgentSourceDeps", async () => {
    const { employerAts } = createSeekerAgentSourceDeps();
    expect(employerAts).toBeDefined();
    expect(employerAts!.enabled?.()).toBe(true);
    expect(typeof employerAts!.listConnections).toBe("function");
    expect(typeof employerAts!.connect).toBe("function");
    expect(typeof employerAts!.disconnect).toBe("function");
    await expect(employerAts!.listConnections!({ userId: 0, role: "user" })).rejects.toMatchObject({ code: "identity_unavailable" });
  });

  it("keeps the person /api/employer/ats/connections routes session-only and unchanged", async () => {
    const listConnections = vi.fn(async () => [CONNECTION_VIEW]);
    const connect = vi.fn(async () => CONNECTION_VIEW);
    const disconnect = vi.fn(async () => ({ ...CONNECTION_VIEW, status: "revoked" as const }));
    const personApp = express();
    personApp.use(express.json());
    registerAtsEmployerRoutes(personApp, {
      resolveIdentity: async (req: express.Request) => (req.get("Authorization") ? undefined : { account: { id: 10, role: "user" } }),
      service: { listConnections, connect, disconnect } as never,
      enabled: () => true,
    });
    const listed = await auth(request(personApp).get("/api/employer/ats/connections"));
    expect(listed.status).toBe(401);
    expect(listed.body).toEqual({ error: "Sign in to continue." });
    const connected = await auth(request(personApp).post("/api/employer/ats/connections")).send(CONNECT_BODY);
    expect(connected.status).toBe(401);
    expect(connected.body).toEqual({ error: "Sign in to continue." });
    const revoked = await auth(request(personApp).post("/api/employer/ats/connections/5/disconnect"));
    expect(revoked.status).toBe(401);
    expect(revoked.body).toEqual({ error: "Sign in to continue." });
    expect(listConnections).not.toHaveBeenCalled();
    expect(connect).not.toHaveBeenCalled();
    expect(disconnect).not.toHaveBeenCalled();
  });

  it("adds no other agent write route for ATS connections", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }) });
    const call = (method: "post" | "put" | "patch" | "delete" | "get", path: string) => {
      const req = request(app.app);
      if (method === "post") return auth(req.post(path)).send(CONNECT_BODY);
      if (method === "put") return auth(req.put(path)).send(CONNECT_BODY);
      if (method === "patch") return auth(req.patch(path)).send(CONNECT_BODY);
      if (method === "delete") return auth(req.delete(path));
      return auth(req.get(path));
    };
    const paths: Array<["post" | "put" | "patch" | "delete" | "get", string]> = [
      ["put", "/api/agent/v1/employer/ats/connections"],
      ["patch", "/api/agent/v1/employer/ats/connections"],
      ["delete", "/api/agent/v1/employer/ats/connections"],
      ["post", "/api/agent/v1/employer/ats/connections/5"],
      ["get", "/api/agent/v1/employer/ats/connections/5/disconnect"],
    ];
    for (const [method, path] of paths) {
      const res = await call(method, path);
      expect(res.status, `${method.toUpperCase()} ${path}`).toBe(404);
    }
    expect(app.listConnections).not.toHaveBeenCalled();
    expect(app.connect).not.toHaveBeenCalled();
    expect(app.disconnect).not.toHaveBeenCalled();
  });
});
