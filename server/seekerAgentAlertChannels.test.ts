// AGENT-ACT-alert-channels (D-443 (2), D-869): an agent acting for a seeker reads, connects and
// disconnects the person's own Slack/Teams alert channel through the same alert-channels store,
// validators, one-destination-per-person and destination-taken rules the person's own Settings ->
// Notifications routes use. Any live grant reads the masked status; connecting or disconnecting
// needs the existing `send` scope; every call records one audit event whose detail names only the
// channel (slack/teams), never the webhook URL or hint.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP } from "../shared/seekerAgents";
import { alertChannelMutationResponseSchema, alertChannelStatusResponseSchema } from "../shared/alertChannels";
import {
  registerSeekerAgentRoutes, resetAgentCallWindowsForTest,
  type GrantRow, type SeekerAgentRouteDeps,
} from "./seekerAgentRoutes";
import { AlertChannelsStoreError, type AlertChannelsErrorCode } from "./alertChannelsStore";

const NOW = new Date("2026-12-20T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "a".repeat(64);
const SLACK_URL = "https://hooks.slack.com/services/T000/B000/XXXXXXXXXXXXXXXX";
const TEAMS_URL = "https://contoso.webhook.office.com/webhookb2/abc123/IncomingWebhook/def456/ghi789";
const SLACK_MESSAGE = "Paste a Slack incoming webhook URL that starts with https://hooks.slack.com/.";
const TEAMS_MESSAGE = "Paste a Microsoft Teams webhook URL from webhook.office.com or logic.azure.com.";
const SLACK_DESTINATION = { channel: "slack", status: "active", hint: "https://hooks.slack.com/…" };
const TEAMS_DESTINATION = { channel: "teams", status: "active", hint: "https://contoso.webhook.office.com/…" };

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "hunt-bot", keyPrefix: "swa_aaaa", canLookup: true, canDraft: true, canSend: false, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null }>;
  status: ReturnType<typeof vi.fn>;
  connect: ReturnType<typeof vi.fn>;
  disconnect: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  alertChannelsEnabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  alertChannelsDep?: false;
  statusResult?: { destination: unknown };
  statusError?: unknown;
  connectResult?: { destination: unknown; destinationId: number };
  connectError?: unknown;
  disconnectResult?: { destination: unknown };
  disconnectError?: unknown;
} = {}): Harness {
  const events: Harness["events"] = [];
  const status = vi.fn(async (_userId: number) => {
    if (options.statusError) throw options.statusError;
    return options.statusResult ?? { destination: SLACK_DESTINATION };
  });
  const connect = vi.fn(async (_userId: number, _channel: "slack" | "teams", _input: unknown) => {
    if (options.connectError) throw options.connectError;
    return options.connectResult ?? { destination: SLACK_DESTINATION, destinationId: 41 };
  });
  const disconnect = vi.fn(async (_userId: number) => {
    if (options.disconnectError) throw options.disconnectError;
    return options.disconnectResult ?? { destination: null };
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
    ...(options.alertChannelsDep === false ? {} : {
      alertChannels: {
        enabled: () => options.alertChannelsEnabled ?? true,
        status: status as unknown as NonNullable<SeekerAgentRouteDeps["alertChannels"]>["status"],
        connect: connect as unknown as NonNullable<SeekerAgentRouteDeps["alertChannels"]>["connect"],
        disconnect: disconnect as unknown as NonNullable<SeekerAgentRouteDeps["alertChannels"]>["disconnect"],
      },
    }),
  });
  return { app, events, status, connect, disconnect, findGrantByKeyHash };
}

afterEach(() => resetAgentCallWindowsForTest());

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const statusRequest = (app: express.Express) => auth(request(app).get("/api/agent/v1/alert-channels"));
const slackRequest = (app: express.Express, body: unknown = { webhookUrl: SLACK_URL }) => auth(request(app).put("/api/agent/v1/alert-channels/slack")).send(body);
const teamsRequest = (app: express.Express, body: unknown = { webhookUrl: TEAMS_URL }) => auth(request(app).put("/api/agent/v1/alert-channels/teams")).send(body);
const disconnectRequest = (app: express.Express) => auth(request(app).delete("/api/agent/v1/alert-channels"));

describe("agent alert channels switches (D-443 (2), D-869)", () => {
  it("answers 404 while the agent switch is off, before identity or store work", async () => {
    const off = makeApp({ enabled: false });
    expect((await statusRequest(off.app)).status).toBe(404);
    expect((await slackRequest(off.app)).status).toBe(404);
    expect((await teamsRequest(off.app)).status).toBe(404);
    expect((await disconnectRequest(off.app)).status).toBe(404);
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.status).not.toHaveBeenCalled();
    expect(off.connect).not.toHaveBeenCalled();
    expect(off.disconnect).not.toHaveBeenCalled();
  });

  it("answers 404 while the alert-channels switch is off, before identity or store work", async () => {
    const off = makeApp({ alertChannelsEnabled: false });
    expect((await statusRequest(off.app)).status).toBe(404);
    expect((await slackRequest(off.app)).status).toBe(404);
    expect((await teamsRequest(off.app)).status).toBe(404);
    expect((await disconnectRequest(off.app)).status).toBe(404);
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.status).not.toHaveBeenCalled();
    expect(off.connect).not.toHaveBeenCalled();
    expect(off.disconnect).not.toHaveBeenCalled();
  });

  it("answers 503 with a plain fallback when the dep is not wired", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }), alertChannelsDep: false });
    const status = await statusRequest(app.app);
    expect(status.status).toBe(503);
    expect(status.body).toEqual({ error: "Your alert channel is unavailable right now. Try again in a moment.", code: "alert_channel_unavailable"});
    const slack = await slackRequest(app.app);
    expect(slack.status).toBe(503);
    expect(slack.body).toEqual({ error: "We could not connect Slack alerts right now. Try again.", code: "alert_channel_unavailable"});
    const teams = await teamsRequest(app.app);
    expect(teams.status).toBe(503);
    expect(teams.body).toEqual({ error: "We could not connect Microsoft Teams alerts right now. Try again.", code: "alert_channel_unavailable" });
    const disconnect = await disconnectRequest(app.app);
    expect(disconnect.status).toBe(503);
    expect(disconnect.body).toEqual({ error: "We could not disconnect your alert channel right now. Try again.", code: "alert_channel_disconnect_failed"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.alert_channel_status", outcome: "failure" }));
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.alert_channel_connect", outcome: "failure", detail: "slack" }));
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.alert_channel_connect", outcome: "failure", detail: "teams" }));
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.alert_channel_disconnect", outcome: "failure" }));
  });
});

describe("GET /api/agent/v1/alert-channels (D-443 (2), D-869)", () => {
  it("lets any live grant read only the grant owner's own masked status", async () => {
    const app = makeApp({ grant: grantFor({ canDraft: false, canSend: false, canLookup: false }) });
    const res = await statusRequest(app.app);
    expect(res.status).toBe(200);
    expect(alertChannelStatusResponseSchema.parse(res.body)).toEqual({ destination: SLACK_DESTINATION });
    expect(app.status).toHaveBeenCalledWith(7);
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.alert_channel_status", outcome: "success", userId: 7, grantId: 1 }));
    expect(JSON.stringify(app.events)).not.toMatch(/hooks\.slack\.com|contoso/);
    expect(JSON.stringify(res.body)).not.toContain(SLACK_URL);
  });

  it("answers { destination: null } when the person has no alert channel", async () => {
    const app = makeApp({ statusResult: { destination: null } });
    const res = await statusRequest(app.app);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ destination: null });
  });

  it("never returns extra fields or a raw webhook URL even if the store row carries them", async () => {
    const app = makeApp({ statusResult: { destination: { ...SLACK_DESTINATION, url: SLACK_URL, destination: SLACK_URL } } });
    const res = await statusRequest(app.app);
    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body)).not.toMatch(/services\/T000|"url"/);
    expect(Object.keys(res.body.destination).sort()).toEqual(["channel", "hint", "status"]);
    expect(alertChannelStatusResponseSchema.parse(res.body)).toEqual({ destination: SLACK_DESTINATION });
  });

  it("answers 503 with a plain fallback when the store fails and records a failure", async () => {
    const app = makeApp({ statusError: new Error("Database unavailable") });
    const res = await statusRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: "Your alert channel is unavailable right now. Try again in a moment.", code: "alert_channel_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.alert_channel_status", outcome: "failure" }));
  });
});

describe("PUT /api/agent/v1/alert-channels/slack (D-443 (2), D-869)", () => {
  it("connects Slack with the exact validated input and grant.userId and answers { destination }", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }) });
    const res = await slackRequest(app.app);
    expect(res.status).toBe(200);
    expect(alertChannelMutationResponseSchema.parse(res.body)).toEqual({ destination: SLACK_DESTINATION });
    expect(app.connect).toHaveBeenCalledWith(7, "slack", { webhookUrl: SLACK_URL });
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.alert_channel_connect", outcome: "success", detail: "slack" }));
    expect(JSON.stringify(app.events)).not.toMatch(/hooks\.slack\.com|services\/T000/);
    expect(JSON.stringify(res.body)).not.toContain(SLACK_URL);
  });

  it("refuses a grant without the send scope with 403 and never calls the store", async () => {
    const app = makeApp({ grant: grantFor({ canSend: false }) });
    const res = await slackRequest(app.app);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: AGENT_ERROR.alertChannelScope, code: "alert_channel_scope"});
    expect(app.connect).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.alert_channel_connect", outcome: "denied", detail: "slack" }));
  });

  it("answers 400 with the schema's plain message for an invalid body and never calls the store", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }) });
    for (const body of [
      { webhookUrl: "https://evil.example/x" },
      { webhookUrl: "http://hooks.slack.com/services/T000/B000/XXXX" },
      { webhookUrl: "https://hooks.slack.com/services/T000/B000/XXXX?token=1" },
      { webhookUrl: SLACK_URL, extra: true },
      {},
    ]) {
      const res = await slackRequest(app.app, body);
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: SLACK_MESSAGE, code: "invalid_alert_channel"});
    }
    expect(app.connect).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.alert_channel_connect", outcome: "denied", detail: "slack" }));
    expect(JSON.stringify(app.events)).not.toMatch(/evil\.example|hooks\.slack\.com/);
  });

  it.each([
    ["destination_taken", 409, "This destination is already connected to another SkipWait account. Disconnect it there first."],
    ["account_not_ready", 403, "Your account is not ready for alerts yet."],
    ["unavailable", 503, "Alert channels are unavailable right now."],
  ] as Array<[AlertChannelsErrorCode, number, string]>)("maps %s to %i with the store's plain message", async (code, status, message) => {
    const app = makeApp({ grant: grantFor({ canSend: true }), connectError: new AlertChannelsStoreError(code, message) });
    const res = await slackRequest(app.app);
    expect(res.status).toBe(status);
    expect(res.body).toEqual({ error: message, code });
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.alert_channel_connect", outcome: status < 500 ? "denied" : "failure", detail: "slack",
    }));
  });

  it("answers 503 with a plain fallback on an unexpected store failure and records a failure", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }), connectError: new Error("boom") });
    const res = await slackRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: "We could not connect Slack alerts right now. Try again.", code: "alert_channel_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.alert_channel_connect", outcome: "failure", detail: "slack" }));
  });
});

describe("PUT /api/agent/v1/alert-channels/teams (D-443 (2), D-869)", () => {
  it("connects Teams with the exact validated input and grant.userId and answers { destination }", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }), connectResult: { destination: TEAMS_DESTINATION, destinationId: 42 } });
    const res = await teamsRequest(app.app);
    expect(res.status).toBe(200);
    expect(alertChannelMutationResponseSchema.parse(res.body)).toEqual({ destination: TEAMS_DESTINATION });
    expect(app.connect).toHaveBeenCalledWith(7, "teams", { webhookUrl: TEAMS_URL });
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.alert_channel_connect", outcome: "success", detail: "teams" }));
    expect(JSON.stringify(app.events)).not.toMatch(/webhook\.office\.com|webhookb2/);
    expect(JSON.stringify(res.body)).not.toContain(TEAMS_URL);
  });

  it("refuses a grant without the send scope with 403 and never calls the store", async () => {
    const app = makeApp({ grant: grantFor({ canSend: false }) });
    const res = await teamsRequest(app.app);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: AGENT_ERROR.alertChannelScope, code: "alert_channel_scope"});
    expect(app.connect).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.alert_channel_connect", outcome: "denied", detail: "teams" }));
  });

  it("answers 400 with the schema's plain message for an invalid body and never calls the store", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }) });
    for (const body of [
      { webhookUrl: "https://evil.example/x" },
      { webhookUrl: "https://hooks.slack.com/services/T000/B000/XXXX" },
      { webhookUrl: TEAMS_URL, extra: true },
      {},
    ]) {
      const res = await teamsRequest(app.app, body);
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: TEAMS_MESSAGE, code: "invalid_alert_channel"});
    }
    expect(app.connect).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.alert_channel_connect", outcome: "denied", detail: "teams" }));
    expect(JSON.stringify(app.events)).not.toMatch(/evil\.example|webhook\.office\.com/);
  });

  it("maps destination_taken to 409 and account_not_ready to 403 with the store's plain message", async () => {
    const taken = makeApp({
      grant: grantFor({ canSend: true }),
      connectError: new AlertChannelsStoreError("destination_taken", "This destination is already connected to another SkipWait account. Disconnect it there first."),
    });
    const takenRes = await teamsRequest(taken.app);
    expect(takenRes.status).toBe(409);
    expect(takenRes.body).toEqual({ error: "This destination is already connected to another SkipWait account. Disconnect it there first.", code: "destination_taken"});
    expect(taken.events).toContainEqual(expect.objectContaining({ action: "agent.alert_channel_connect", outcome: "denied", detail: "teams" }));

    resetAgentCallWindowsForTest();
    const notReady = makeApp({
      grant: grantFor({ canSend: true }),
      connectError: new AlertChannelsStoreError("account_not_ready", "Your account is not ready for alerts yet."),
    });
    const notReadyRes = await teamsRequest(notReady.app);
    expect(notReadyRes.status).toBe(403);
    expect(notReadyRes.body).toEqual({ error: "Your account is not ready for alerts yet.", code: "account_not_ready" });
    expect(notReady.events).toContainEqual(expect.objectContaining({ action: "agent.alert_channel_connect", outcome: "denied", detail: "teams" }));
  });
});

describe("DELETE /api/agent/v1/alert-channels (D-443 (2), D-869)", () => {
  it("disconnects the grant owner's own alert channel and answers { destination: null }", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }) });
    const res = await disconnectRequest(app.app);
    expect(res.status).toBe(200);
    expect(alertChannelStatusResponseSchema.parse(res.body)).toEqual({ destination: null });
    expect(app.disconnect).toHaveBeenCalledWith(7);
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.alert_channel_disconnect", outcome: "success" }));
  });

  it("refuses a grant without the send scope with 403 and never calls the store", async () => {
    const app = makeApp({ grant: grantFor({ canSend: false }) });
    const res = await disconnectRequest(app.app);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: AGENT_ERROR.alertChannelScope, code: "alert_channel_scope"});
    expect(app.disconnect).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.alert_channel_disconnect", outcome: "denied" }));
  });

  it("answers 503 with the store's plain message when unavailable and records a failure", async () => {
    const app = makeApp({
      grant: grantFor({ canSend: true }),
      disconnectError: new AlertChannelsStoreError("unavailable", "Alert channels are unavailable right now."),
    });
    const res = await disconnectRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: "Alert channels are unavailable right now.", code: "unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.alert_channel_disconnect", outcome: "failure" }));
  });
});

describe("agent alert channels auth refusals (D-443 (2), D-869)", () => {
  it("refuses revoked, expired, paused and over-cap grants as the existing routes do", async () => {
    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW, canSend: true }) });
    expect((await statusRequest(revoked.app)).status).toBe(401);
    expect((await slackRequest(revoked.app)).status).toBe(401);
    expect((await teamsRequest(revoked.app)).status).toBe(401);
    expect((await disconnectRequest(revoked.app)).status).toBe(401);
    expect(revoked.status).not.toHaveBeenCalled();
    expect(revoked.connect).not.toHaveBeenCalled();
    expect(revoked.disconnect).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1), canSend: true }) });
    expect((await statusRequest(expired.app)).status).toBe(401);
    expect((await slackRequest(expired.app)).status).toBe(401);
    expect(expired.status).not.toHaveBeenCalled();
    expect(expired.connect).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const paused = makeApp({ paused: true, grant: grantFor({ canSend: true }) });
    expect((await statusRequest(paused.app)).status).toBe(403);
    expect((await slackRequest(paused.app)).status).toBe(403);
    expect(paused.status).not.toHaveBeenCalled();
    expect(paused.connect).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const capped = makeApp({ grant: grantFor({ canSend: true }) });
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) {
      expect((await statusRequest(capped.app)).status).toBe(200);
    }
    const over = await statusRequest(capped.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
  });
});
