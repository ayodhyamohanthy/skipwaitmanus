// AGENT-ACT-referrer-slack-webhook (D-443 (2), D-430000): an agent acting for a verified
// referrer reads, connects and disconnects the person's own Slack review-alert delivery
// through the grant surface — the same store functions, encryption, `isValidSlackIncomingWebhookUrl`
// validator and `{ connected, active }` shape the person's own GET/PUT/DELETE
// /api/referrer/slack-webhook routes use, always on the grant owner's own id. Any live grant
// reads the connection status; connecting or disconnecting needs the `send` scope; a verified
// work email is required on all three. The webhook URL, hint and updatedAt are never returned
// or audited.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AGENT_ERROR, AGENT_HOURLY_CALL_CAP,
  agentReferrerSlackWebhookConnectBodySchema,
  agentReferrerSlackWebhookConnectResponseSchema,
  agentReferrerSlackWebhookDisconnectResponseSchema,
  agentReferrerSlackWebhookStatusSchema,
} from "../shared/seekerAgents";
import { registerPrivateReferralRoutes } from "./privateReferralRoutes";
import { registerSeekerAgentRoutes, resetAgentCallWindowsForTest, type GrantRow, type SeekerAgentRouteDeps } from "./seekerAgentRoutes";

const NOW = new Date("2026-12-30T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "f".repeat(64);
const READ = "/api/agent/v1/referrer/slack-webhook";
const PERSON_READ = "/api/referrer/slack-webhook";
const VALID_URL = "https://hooks.slack.com/services/T000/B000/XXXXXXXXXXXXXXXX";
const INVALID_URL_MESSAGE = "Use a valid Slack incoming-webhook URL (https://hooks.slack.com/...)";
const UNAVAILABLE = AGENT_ERROR.referrerSlackWebhookUnavailable;
const UPDATED_AT = new Date("2026-12-30T08:00:00.000Z");

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "slack-bot", keyPrefix: "swa_ffff", canLookup: true, canDraft: true, canSend: false, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null }>;
  access: ReturnType<typeof vi.fn>;
  status: ReturnType<typeof vi.fn>;
  connect: ReturnType<typeof vi.fn>;
  disconnect: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  noDep?: boolean;
  unverified?: boolean;
  distinctGrants?: boolean;
  accessError?: unknown;
  statusResult?: { connected: boolean; active: boolean; updatedAt?: Date };
  statusError?: unknown;
  connectError?: unknown;
  disconnectResult?: { deactivated: boolean };
  disconnectError?: unknown;
} = {}): Harness {
  const events: Harness["events"] = [];
  const access = vi.fn(async (_userId: number) => {
    if (options.accessError) throw options.accessError;
    return options.unverified ? undefined : { workEmailDomain: "acme.com" };
  });
  const status = vi.fn(async (_userId: number) => {
    if (options.statusError) throw options.statusError;
    return options.statusResult ?? { connected: true, active: true, updatedAt: UPDATED_AT };
  });
  const connect = vi.fn(async (_userId: number, _webhookUrl: string) => {
    if (options.connectError) throw options.connectError;
    return { connected: true as const };
  });
  const disconnect = vi.fn(async (_userId: number) => {
    if (options.disconnectError) throw options.disconnectError;
    return options.disconnectResult ?? { deactivated: true };
  });
  let seq = 0;
  const findGrantByKeyHash = vi.fn(async () => {
    if ("grant" in options) return options.grant;
    if (options.distinctGrants) { seq += 1; return grantFor({ id: seq }); }
    return grantFor();
  });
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
    allowedUser: user => user === 7 || user === options.grant?.userId,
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
      referrerSlackWebhook: {
        access: access as unknown as NonNullable<SeekerAgentRouteDeps["referrerSlackWebhook"]>["access"],
        status: status as unknown as NonNullable<SeekerAgentRouteDeps["referrerSlackWebhook"]>["status"],
        connect: connect as unknown as NonNullable<SeekerAgentRouteDeps["referrerSlackWebhook"]>["connect"],
        disconnect: disconnect as unknown as NonNullable<SeekerAgentRouteDeps["referrerSlackWebhook"]>["disconnect"],
      },
    }),
  });
  return { app, events, access, status, connect, disconnect, findGrantByKeyHash };
}

afterEach(() => { resetAgentCallWindowsForTest(); vi.unstubAllEnvs(); });

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const getRequest = (app: express.Express) => auth(request(app).get(READ));
const putRequest = (app: express.Express, body: unknown = { webhookUrl: VALID_URL }) => auth(request(app).put(READ)).send(body);
const deleteRequest = (app: express.Express) => auth(request(app).delete(READ));

describe("shared agent referrer Slack webhook contract (D-443 (2), D-430000)", () => {
  it("reuses the strict status, connect and disconnect contracts and the typed sentences", () => {
    expect(agentReferrerSlackWebhookStatusSchema.parse({ connected: true, active: true })).toEqual({ connected: true, active: true });
    expect(agentReferrerSlackWebhookStatusSchema.parse({ connected: false, active: false })).toEqual({ connected: false, active: false });
    expect(agentReferrerSlackWebhookStatusSchema.safeParse({ connected: true, active: true, url: VALID_URL }).success).toBe(false);
    expect(agentReferrerSlackWebhookConnectBodySchema.parse({ webhookUrl: ` ${VALID_URL} ` })).toEqual({ webhookUrl: VALID_URL });
    expect(agentReferrerSlackWebhookConnectBodySchema.safeParse({ webhookUrl: "" }).success).toBe(false);
    expect(agentReferrerSlackWebhookConnectBodySchema.safeParse({ webhookUrl: "https://hooks.slack.com/" + "a".repeat(520) }).success).toBe(false);
    expect(agentReferrerSlackWebhookConnectBodySchema.safeParse({ webhookUrl: VALID_URL, userId: 9 }).success).toBe(false);
    expect(agentReferrerSlackWebhookConnectResponseSchema.parse({ connected: true })).toEqual({ connected: true });
    expect(agentReferrerSlackWebhookConnectResponseSchema.safeParse({ connected: false }).success).toBe(false);
    expect(agentReferrerSlackWebhookDisconnectResponseSchema.parse({ connected: false })).toEqual({ connected: false });
    expect(agentReferrerSlackWebhookDisconnectResponseSchema.safeParse({ connected: true }).success).toBe(false);
    expect(AGENT_ERROR.referrerSlackWebhookUnverified).toBe("Verify your work email to manage your Slack review alerts");
    expect(AGENT_ERROR.referrerSlackWebhookScope).toBe("This agent cannot change your Slack review alerts");
    expect(UNAVAILABLE).toBe("Slack review alerts are unavailable right now. Try again in a moment.");
  });
});

describe("agent referrer Slack webhook switches and unavailable store (D-443 (2), D-430000)", () => {
  it("answers 404 while the agent switch is off, before identity or store work", async () => {
    const off = makeApp({ enabled: false });
    for (const res of [await getRequest(off.app), await putRequest(off.app), await deleteRequest(off.app)]) {
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ error: "Not found", code: "not_found"});
    }
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.access).not.toHaveBeenCalled();
    expect(off.status).not.toHaveBeenCalled();
    expect(off.connect).not.toHaveBeenCalled();
    expect(off.disconnect).not.toHaveBeenCalled();
    expect(off.events).toEqual([]);
  });

  it("answers 503 with the typed sentence when the dep is not wired and records a failure", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }), noDep: true });
    for (const res of [await getRequest(app.app), await putRequest(app.app), await deleteRequest(app.app)]) {
      expect(res.status).toBe(503);
      expect(res.body).toEqual({ error: UNAVAILABLE, code: "referrer_slack_webhook_unavailable"});
    }
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_slack_webhook_read", outcome: "failure", userId: 7, grantId: 1 }));
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_slack_webhook_connect", outcome: "failure", userId: 7, grantId: 1 }));
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_slack_webhook_disconnect", outcome: "failure", userId: 7, grantId: 1 }));
  });

  it("answers 503 with the typed sentence when the access check or a store call fails and records a failure", async () => {
    const accessFail = makeApp({ grant: grantFor({ canSend: true }), accessError: new Error("Database unavailable") });
    const readRes = await getRequest(accessFail.app);
    expect(readRes.status).toBe(503);
    expect(readRes.body).toEqual({ error: UNAVAILABLE, code: "referrer_slack_webhook_unavailable"});
    expect(accessFail.status).not.toHaveBeenCalled();

    const statusFail = makeApp({ statusError: new Error("Database unavailable") });
    const statusRes = await getRequest(statusFail.app);
    expect(statusRes.status).toBe(503);
    expect(statusRes.body).toEqual({ error: UNAVAILABLE, code: "referrer_slack_webhook_unavailable"});
    expect(statusFail.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_slack_webhook_read", outcome: "failure", userId: 7, grantId: 1 }));

    const connectFail = makeApp({ grant: grantFor({ canSend: true }), connectError: new Error("Database unavailable") });
    const connectRes = await putRequest(connectFail.app);
    expect(connectRes.status).toBe(503);
    expect(connectRes.body).toEqual({ error: UNAVAILABLE, code: "referrer_slack_webhook_unavailable"});
    expect(connectFail.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_slack_webhook_connect", outcome: "failure", userId: 7, grantId: 1 }));

    const disconnectFail = makeApp({ grant: grantFor({ canSend: true }), disconnectError: new Error("Database unavailable") });
    const disconnectRes = await deleteRequest(disconnectFail.app);
    expect(disconnectRes.status).toBe(503);
    expect(disconnectRes.body).toEqual({ error: UNAVAILABLE, code: "referrer_slack_webhook_unavailable"});
    expect(disconnectFail.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_slack_webhook_disconnect", outcome: "failure", userId: 7, grantId: 1 }));
  });
});

describe("agent referrer Slack webhook auth refusals (D-443 (2), D-430000)", () => {
  it("refuses a missing or invalid key, a revoked or expired grant and a paused user as sibling routes do", async () => {
    const missing = makeApp({ grant: undefined });
    for (const res of [await getRequest(missing.app), await putRequest(missing.app), await deleteRequest(missing.app)]) expect(res.status).toBe(401);
    expect(missing.access).not.toHaveBeenCalled();
    expect(missing.status).not.toHaveBeenCalled();

    const bad = makeApp();
    expect((await request(bad.app).get(READ).set("Authorization", "Bearer nope")).status).toBe(401);
    expect(bad.status).not.toHaveBeenCalled();

    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    expect((await getRequest(revoked.app)).status).toBe(401);
    expect(revoked.status).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) });
    expect((await getRequest(expired.app)).status).toBe(401);
    expect(expired.status).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const paused = makeApp({ paused: true });
    expect((await getRequest(paused.app)).status).toBe(403);
    expect(paused.status).not.toHaveBeenCalled();
  });

  it("answers 429 with the plain rate sentence once the grant's hourly call cap is spent", async () => {
    const app = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) expect((await getRequest(app.app)).status).toBe(200);
    const over = await getRequest(app.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
  });

  it("answers 429 with the plain rate sentence once the route's 30-a-minute limit is spent", async () => {
    const app = makeApp({ distinctGrants: true });
    for (let i = 0; i < 30; i += 1) expect((await getRequest(app.app)).status).toBe(200);
    const over = await getRequest(app.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
  });
});

describe("GET /api/agent/v1/referrer/slack-webhook (D-443 (2), D-430000)", () => {
  it("lets any live grant read { connected, active } without ever returning the URL, hint or updatedAt", async () => {
    for (const body of [
      { status: { connected: true, active: true, updatedAt: UPDATED_AT }, expected: { connected: true, active: true } },
      { status: { connected: true, active: false, updatedAt: UPDATED_AT }, expected: { connected: true, active: false } },
      { status: { connected: false, active: false }, expected: { connected: false, active: false } },
    ]) {
      resetAgentCallWindowsForTest();
      const app = makeApp({ grant: grantFor({ canLookup: true, canDraft: false, canSend: false }), statusResult: body.status });
      const res = await getRequest(app.app);
      expect(res.status).toBe(200);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(res.body).toEqual(body.expected);
      expect(Object.keys(res.body).sort()).toEqual(["active", "connected"]);
      expect(JSON.stringify(res.body)).not.toMatch(/hooks\.slack\.com|updatedAt|hint|services/i);
      expect(app.status).toHaveBeenCalledExactlyOnceWith(7);
      expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_slack_webhook_read", outcome: "success", userId: 7, grantId: 1 }));
      expect(JSON.stringify(app.events)).not.toMatch(/hooks\.slack\.com|services|XXXX/);
    }
  });

  it("always reads the grant owner's own id, never another account", async () => {
    const app = makeApp({ grant: grantFor({ userId: 9 }) });
    const res = await getRequest(app.app);
    expect(res.status).toBe(200);
    expect(app.status).toHaveBeenCalledExactlyOnceWith(9);
  });
});

describe("PUT /api/agent/v1/referrer/slack-webhook (D-443 (2), D-430000)", () => {
  it("requires the send scope, refusing a read-only grant with the scope sentence and no store call", async () => {
    for (const grant of [
      grantFor({ canLookup: true, canDraft: false, canSend: false }),
      grantFor({ canLookup: false, canDraft: true, canSend: false }),
    ]) {
      resetAgentCallWindowsForTest();
      const app = makeApp({ grant });
      const res = await putRequest(app.app);
      expect(res.status).toBe(403);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(res.body).toEqual({ error: AGENT_ERROR.referrerSlackWebhookScope, code: "referrer_slack_webhook_scope"});
      expect(app.connect).not.toHaveBeenCalled();
      expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_slack_webhook_connect", outcome: "denied", userId: 7, grantId: 1 }));
    }
  });

  it("with the send scope trims a valid URL, saves only for the grant owner and answers { connected: true }", async () => {
    const app = makeApp({ grant: grantFor({ userId: 9, canSend: true }) });
    const res = await putRequest(app.app, { webhookUrl: ` ${VALID_URL} ` });
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ connected: true });
    expect(app.connect).toHaveBeenCalledExactlyOnceWith(9, VALID_URL);
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_slack_webhook_connect", outcome: "success", userId: 9, grantId: 1 }));
    expect(JSON.stringify(app.events)).not.toMatch(/hooks\.slack\.com|services|XXXX/);
  });

  it("answers 400 with the person route's own sentence for every invalid URL or body and never calls the store", async () => {
    const overlong = "https://hooks.slack.com/services/" + "a".repeat(520);
    for (const body of [
      { webhookUrl: "" },
      { webhookUrl: overlong },
      { webhookUrl: "http://hooks.slack.com/services/T000/B000/XXXX" },
      { webhookUrl: "https://evil.example/hook" },
      { webhookUrl: "https://hooks.slack.com.evil.example/services/T000/B000/XXXX" },
      { webhookUrl: "https://user:pass@hooks.slack.com/services/T000/B000/XXXX" },
      { webhookUrl: "https://hooks.slack.com/services/T000/B000/XXXX?x=1" },
      { webhookUrl: 5 },
      {},
      { webhookUrl: VALID_URL, userId: 9 },
    ]) {
      resetAgentCallWindowsForTest();
      const app = makeApp({ grant: grantFor({ canSend: true }) });
      const res = await putRequest(app.app, body);
      expect(res.status).toBe(400);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(res.body).toEqual({ error: INVALID_URL_MESSAGE, code: "invalid_slack_webhook"});
      expect(app.connect).not.toHaveBeenCalled();
      expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_slack_webhook_connect", outcome: "denied", userId: 7, grantId: 1 }));
    }
  });
});

describe("DELETE /api/agent/v1/referrer/slack-webhook (D-443 (2), D-430000)", () => {
  it("requires the send scope, refusing a read-only grant with the scope sentence and no store call", async () => {
    const app = makeApp({ grant: grantFor({ canLookup: true, canDraft: true, canSend: false }) });
    const res = await deleteRequest(app.app);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: AGENT_ERROR.referrerSlackWebhookScope, code: "referrer_slack_webhook_scope"});
    expect(app.disconnect).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_slack_webhook_disconnect", outcome: "denied", userId: 7, grantId: 1 }));
  });

  it("with the send scope answers { connected: false } and is idempotent when nothing was connected", async () => {
    for (const deactivated of [true, false]) {
      resetAgentCallWindowsForTest();
      const app = makeApp({ grant: grantFor({ userId: 9, canSend: true }), disconnectResult: { deactivated } });
      const res = await deleteRequest(app.app);
      expect(res.status).toBe(200);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(res.body).toEqual({ connected: false });
      expect(app.disconnect).toHaveBeenCalledExactlyOnceWith(9);
      expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_slack_webhook_disconnect", outcome: "success", userId: 9, grantId: 1 }));
    }
  });
});

describe("verified work email on all three routes (D-443 (2), D-430000)", () => {
  it("refuses an unverified work email with the typed sentence on GET, PUT and DELETE and never touches the store", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }), unverified: true });
    for (const res of [await getRequest(app.app), await putRequest(app.app), await deleteRequest(app.app)]) {
      expect(res.status).toBe(403);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(res.body).toEqual({ error: AGENT_ERROR.referrerSlackWebhookUnverified, code: "referrer_slack_webhook_unverified"});
    }
    expect(app.access).toHaveBeenCalledTimes(3);
    expect(app.access).toHaveBeenCalledWith(7);
    expect(app.status).not.toHaveBeenCalled();
    expect(app.connect).not.toHaveBeenCalled();
    expect(app.disconnect).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_slack_webhook_read", outcome: "denied", userId: 7, grantId: 1 }));
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_slack_webhook_connect", outcome: "denied", userId: 7, grantId: 1 }));
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_slack_webhook_disconnect", outcome: "denied", userId: 7, grantId: 1 }));
  });
});

describe("the person's referrer Slack webhook routes stay session-only and unchanged (D-443 (2), D-430000)", () => {
  it("answers an agent Bearer 401 on /api/referrer/slack-webhook while the grant route serves the same store on the same id", async () => {
    const activity: Array<{ action: string; metadata?: Record<string, unknown> }> = [];
    const saved: string[] = [];
    const app = express();
    app.use(express.json());
    registerPrivateReferralRoutes(app, {
      resolveIdentity: async req => req.header("x-test-user") === "member" ? { account: { id: 7, openId: "workos-referrer" } } : undefined,
      dataUrlToBuffer: () => Buffer.from("pdf"), sanitizeDocumentName: value => value,
      storagePut: async () => ({ key: "private/resume.pdf" }), storageGetSignedUrl: async () => "https://signed.example/resume.pdf",
      createReferralAttachment: async () => ({ id: 1, fileName: "resume.pdf", mimeType: "application/pdf", fileSize: 3 }), getAccessibleReferralAttachment: async () => undefined,
      saveVerifiedWorkEmail: async () => ({ workEmailDomain: "acme.com" }), createCompanyReferralRequest: async () => ({ requestId: 1, companyDomain: "acme.com", notifiedEmployees: 0 }),
      listCompanyReferralInbox: async () => [], claimCompanyReferralRequest: async () => ({ requestId: 1, claimed: true }), getClaimedCompanyReferralDetail: async () => undefined,
      listPublicCompanyOpportunities: async () => [], publishCompanyOpportunity: async () => ({ id: 1 }),
      recordActivity: async entry => { activity.push(entry); },
      saveReferrerSlackWebhook: async (_userId: number, url: string) => { saved.push(url); return { connected: true as const }; },
      getReferrerSlackWebhookStatus: async () => ({ connected: true, active: true, updatedAt: UPDATED_AT }),
      deactivateReferrerSlackWebhook: async () => ({ deactivated: true }),
    });
    registerSeekerAgentRoutes(app, {
      enabled: () => true,
      allowedUser: () => true,
      resolveIdentity: async () => ({ account: { id: 7 } }),
      store: {
        findGrantByKeyHash: vi.fn(async () => grantFor({ canSend: true })),
        touchLastUsed: async () => undefined,
        isPaused: async () => false,
        recordEvent: async () => undefined,
      } as unknown as SeekerAgentRouteDeps["store"],
      listCompanies: async () => [],
      prices: async () => ({}) as never,
      quoteCost: () => ({ level: 1, cost: 1 }),
      getCompanyDirectoryEntry: async () => undefined,
      listResumes: async () => [],
      listRequests: async () => [],
      notifySendRequest: async () => undefined,
      now: () => NOW.getTime(),
      referrerSlackWebhook: {
        access: async () => ({ workEmailDomain: "acme.com" }),
        status: async () => ({ connected: true, active: true, updatedAt: UPDATED_AT }),
        connect: async () => ({ connected: true as const }),
        disconnect: async () => ({ deactivated: true }),
      },
    });

    const personWithAgentKey = await auth(request(app).get(PERSON_READ));
    expect(personWithAgentKey.status).toBe(401);
    expect(personWithAgentKey.body).toEqual({ error: "Sign in to manage your private triage delivery" });

    const personPut = await request(app).put(PERSON_READ).set("x-test-user", "member").send({ webhookUrl: ` ${VALID_URL} ` });
    expect(personPut.status).toBe(200);
    expect(personPut.body).toEqual({ connected: true });
    expect(saved).toEqual([VALID_URL]);

    const personGet = await request(app).get(PERSON_READ).set("x-test-user", "member");
    expect(personGet.status).toBe(200);
    expect(personGet.headers["cache-control"]).toBe("private, no-store");
    expect(personGet.body).toEqual({ connected: true, active: true });

    const personDelete = await request(app).delete(PERSON_READ).set("x-test-user", "member");
    expect(personDelete.status).toBe(200);
    expect(personDelete.body).toEqual({ connected: false });
    expect(activity).toContainEqual(expect.objectContaining({ action: "slack_webhook.saved" }));
    expect(activity).toContainEqual(expect.objectContaining({ action: "slack_webhook.disconnected" }));

    const agentGet = await getRequest(app);
    expect(agentGet.status).toBe(200);
    expect(agentGet.body).toEqual({ connected: true, active: true });
  });
});
