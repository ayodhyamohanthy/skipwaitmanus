// AGENT-ACT-invite-link (D-443 (2), D-895): the one-time invite link for a waiting referral
// request through the agent API. Same askInvites store and rules as the person's own
// /api/company-referrals/:id/invite-link routes: owner-only, waiting-only, one live link per
// ask, five links per rolling seven days, seven-day expiry and idempotent revoke.
import express from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP } from "../shared/seekerAgents";
import { AskInviteCapReachedError, AskInviteLinkActiveError, AskInviteNotFoundError, AskInviteNotWaitingError } from "./askInvites";
import { registerSeekerAgentRoutes, resetAgentCallWindowsForTest, type GrantRow, type SeekerAgentRouteDeps } from "./seekerAgentRoutes";

const NOW = new Date("2026-11-24T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "a".repeat(64);

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "hunt-bot", keyPrefix: "swa_aaaa", canLookup: true, canDraft: true, canSend: true,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

const TOKEN = "A".repeat(43);
const EXPIRES = new Date(NOW.getTime() + 7 * 24 * HOUR);
const createdFixture = { id: 41, token: TOKEN, createdAt: NOW, expiresAt: EXPIRES };

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  byorEnabled?: boolean;
  inviteLinks?: {
    enabled?: () => boolean;
    create?: ReturnType<typeof vi.fn>;
    revoke?: ReturnType<typeof vi.fn>;
  } | false;
} = {}) {
  const recordEvent = vi.fn(async () => undefined);
  const grant = "grant" in options ? options.grant : grantFor();
  const store = {
    findGrantByKeyHash: vi.fn(async () => grant),
    touchLastUsed: vi.fn(async () => undefined),
    isPaused: vi.fn(async () => options.paused ?? false),
    recordEvent,
  } as unknown as SeekerAgentRouteDeps["store"];
  const inviteLinks = options.inviteLinks === false ? undefined : {
    enabled: () => (options.inviteLinks && options.inviteLinks.enabled ? options.inviteLinks.enabled() : options.byorEnabled ?? true),
    create: (options.inviteLinks && options.inviteLinks.create) || vi.fn(async () => createdFixture),
    revoke: (options.inviteLinks && options.inviteLinks.revoke) || vi.fn(async () => ({ revoked: true, linkId: 41 })),
  };
  const app = express();
  app.use(express.json());
  registerSeekerAgentRoutes(app, {
    enabled: () => options.enabled ?? true,
    allowedUser: userId => userId === 7,
    resolveIdentity: async () => ({ account: { id: 7 } }),
    store,
    ...(inviteLinks ? { inviteLinks: inviteLinks as unknown as SeekerAgentRouteDeps["inviteLinks"] } : {}),
    listCompanies: async () => [],
    prices: async () => ({}) as never,
    quoteCost: () => ({ level: 1, cost: 1 }),
    getCompanyDirectoryEntry: async () => undefined,
    listResumes: async () => [],
    listRequests: async () => [],
    notifySendRequest: async () => undefined,
    getBlockedRequestIds: async () => new Set(),
    now: () => NOW.getTime(),
  });
  return { app, recordEvent, store, inviteLinks };
}

beforeEach(() => { vi.stubEnv("BYOR_LINK_ENABLED", "true"); });
afterEach(() => { resetAgentCallWindowsForTest(); vi.unstubAllEnvs(); });

describe("AGENT-ACT-invite-link: one-time invite link through the agent API", () => {
  const base = "/api/agent/v1/requests/31/invite-link";
  const post = (app: express.Express, path: string, body: unknown = {}) => request(app).post(path).set("Authorization", `Bearer ${KEY}`).send(body);

  it("creates and revokes the grant owner's own waiting request invite link", async () => {
    const { app, recordEvent, inviteLinks } = makeApp();
    const created = await post(app, base, {});
    expect(created.status).toBe(201);
    expect(created.body).toEqual({ token: TOKEN, url: expect.stringMatching(new RegExp(`/r/${TOKEN}$`)), expiresAt: EXPIRES.toISOString() });
    expect(new URL(created.body.url).pathname).toBe(`/r/${TOKEN}`);
    expect(inviteLinks!.create).toHaveBeenCalledTimes(1);
    expect(inviteLinks!.create).toHaveBeenCalledWith(7, 31);
    expect(recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.invite_link_create", outcome: "success", detail: "request 31 link 41" }));

    const revoked = await post(app, `${base}/revoke`, {});
    expect(revoked.status).toBe(200);
    expect(revoked.body).toEqual({ revoked: true });
    expect(inviteLinks!.revoke).toHaveBeenCalledWith(7, 31);
    expect(recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.invite_link_revoke", outcome: "success", detail: "request 31 link 41" }));

    // Audit detail carries only the request id and link id: never the token, URL, company or role.
    expect(JSON.stringify(recordEvent.mock.calls)).not.toMatch(/AAAA|skipwait\.me\/r|Wipro|Senior Designer/i);
  });

  it("needs the send scope to create or revoke and never touches the store without it", async () => {
    const { app, recordEvent, inviteLinks } = makeApp({ grant: grantFor({ canSend: false }) });
    const created = await post(app, base, {});
    expect(created.status).toBe(403);
    expect(created.body).toEqual({ error: AGENT_ERROR.inviteLinkScope, code: "invite_link_scope"});
    expect(inviteLinks!.create).not.toHaveBeenCalled();
    const revoked = await post(app, `${base}/revoke`, {});
    expect(revoked.status).toBe(403);
    expect(revoked.body).toEqual({ error: AGENT_ERROR.inviteLinkScope, code: "invite_link_scope"});
    expect(inviteLinks!.revoke).not.toHaveBeenCalled();
    expect(recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.invite_link_create", outcome: "denied", detail: AGENT_ERROR.inviteLinkScope }));
    expect(recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.invite_link_revoke", outcome: "denied", detail: AGENT_ERROR.inviteLinkScope }));
  });

  it("answers 400 for a malformed request id or a body with unknown fields without touching the store", async () => {
    const { app, recordEvent, inviteLinks } = makeApp();
    const badId = await post(app, "/api/agent/v1/requests/abc/invite-link", {});
    expect(badId.status).toBe(400);
    expect(badId.body).toEqual({ error: "Invalid referral reference", code: "invalid_referral_reference"});
    const zeroId = await post(app, "/api/agent/v1/requests/0/invite-link/revoke", {});
    expect(zeroId.status).toBe(400);
    expect(zeroId.body).toEqual({ error: "Invalid referral reference", code: "invalid_referral_reference"});
    const badBody = await post(app, base, { extra: true });
    expect(badBody.status).toBe(400);
    expect(badBody.body).toEqual({ error: "invalid_input", code: "invalid_input"});
    const badRevokeBody = await post(app, `${base}/revoke`, { extra: true });
    expect(badRevokeBody.status).toBe(400);
    expect(badRevokeBody.body).toEqual({ error: "invalid_input", code: "invalid_input"});
    expect(inviteLinks!.create).not.toHaveBeenCalled();
    expect(inviteLinks!.revoke).not.toHaveBeenCalled();
    expect(recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.invite_link_create", outcome: "denied" }));
  });

  it("answers 404 for another account's request and 409 for a request that is not waiting or already has a live link", async () => {
    const notOwned = vi.fn(async () => { throw new AskInviteNotFoundError(); });
    const { app, recordEvent } = makeApp({ inviteLinks: { create: notOwned, revoke: notOwned } });
    const notFound = await post(app, base, {});
    expect(notFound.status).toBe(404);
    expect(notFound.body).toEqual({ error: "This link is not available", code: "link_not_available"});
    const revokeNotFound = await post(app, `${base}/revoke`, {});
    expect(revokeNotFound.status).toBe(404);
    expect(revokeNotFound.body).toEqual({ error: "This link is not available", code: "link_not_available"});
    expect(recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.invite_link_create", outcome: "denied", detail: "request 31" }));

    const notWaiting = makeApp({ inviteLinks: { create: vi.fn(async () => { throw new AskInviteNotWaitingError(); }) } });
    const waitingRes = await post(notWaiting.app, base, {});
    expect(waitingRes.status).toBe(409);
    expect(waitingRes.body).toEqual({ error: "ask_not_waiting", code: "ask_not_waiting"});

    const active = makeApp({ inviteLinks: { create: vi.fn(async () => { throw new AskInviteLinkActiveError(); }) } });
    const activeRes = await post(active.app, base, {});
    expect(activeRes.status).toBe(409);
    expect(activeRes.body).toEqual({ error: "link_active", code: "link_active"});
  });

  it("answers 429 weekly_link_cap with nextSlotAt and Retry-After", async () => {
    const nextSlotAt = new Date(NOW.getTime() + HOUR);
    const capped = vi.fn(async () => { throw new AskInviteCapReachedError(nextSlotAt); });
    const { app, recordEvent } = makeApp({ inviteLinks: { create: capped } });
    const res = await post(app, base, {});
    expect(res.status).toBe(429);
    expect(res.headers["retry-after"]).toBe("3600");
    expect(res.body).toEqual({ error: "weekly_link_cap", code: "weekly_link_cap", nextSlotAt: nextSlotAt.toISOString() });
    expect(recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.invite_link_create", outcome: "denied", detail: "request 31" }));
  });

  it("revoke is idempotent and reports revoked false when there is no live link", async () => {
    const revoke = vi.fn(async () => ({ revoked: false, linkId: null }));
    const { app, recordEvent } = makeApp({ inviteLinks: { revoke } });
    const first = await post(app, `${base}/revoke`, {});
    expect(first.status).toBe(200);
    expect(first.body).toEqual({ revoked: false });
    const second = await post(app, `${base}/revoke`, {});
    expect(second.status).toBe(200);
    expect(second.body).toEqual({ revoked: false });
    expect(revoke).toHaveBeenCalledTimes(2);
    expect(recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.invite_link_revoke", outcome: "success", detail: "request 31" }));
  });

  it("refuses revoked, expired and paused grants and a call over the per-grant cap", async () => {
    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    const revokedRes = await post(revoked.app, base, {});
    expect(revokedRes.status).toBe(401);
    expect(revokedRes.body.error).toBe(AGENT_ERROR.revoked);
    expect(revoked.inviteLinks!.create).not.toHaveBeenCalled();

    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - HOUR) }) });
    expect((await post(expired.app, base, {})).status).toBe(401);
    expect(expired.inviteLinks!.create).not.toHaveBeenCalled();

    const paused = makeApp({ paused: true });
    const pausedRes = await post(paused.app, base, {});
    expect(pausedRes.status).toBe(403);
    expect(pausedRes.body.error).toBe(AGENT_ERROR.paused);
    expect(paused.inviteLinks!.create).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const limited = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) expect((await post(limited.app, base, {})).status).toBe(201);
    const over = await post(limited.app, base, {});
    expect(over.status).toBe(429);
    expect(over.body.error).toBe(AGENT_ERROR.rateLimited);
    expect(limited.inviteLinks!.create).toHaveBeenCalledTimes(AGENT_HOURLY_CALL_CAP);
  });

  it("answers 404 while the agent switch or the BYOR switch is off, before identity or store work", async () => {
    const agentOff = makeApp({ enabled: false });
    expect((await post(agentOff.app, base, {})).status).toBe(404);
    expect((await post(agentOff.app, `${base}/revoke`, {})).status).toBe(404);
    expect(agentOff.inviteLinks!.create).not.toHaveBeenCalled();
    expect(agentOff.store.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(agentOff.recordEvent).not.toHaveBeenCalled();

    const byorOff = makeApp({ byorEnabled: false });
    expect((await post(byorOff.app, base, {})).status).toBe(404);
    expect((await post(byorOff.app, `${base}/revoke`, {})).status).toBe(404);
    expect(byorOff.inviteLinks!.create).not.toHaveBeenCalled();
    expect(byorOff.inviteLinks!.revoke).not.toHaveBeenCalled();
    expect(byorOff.store.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(byorOff.recordEvent).not.toHaveBeenCalled();
  });

  it("answers 503 temporarily_unavailable when the store is unwired or unavailable and records a failure", async () => {
    const unwired = makeApp({ inviteLinks: false });
    const unwiredCreate = await post(unwired.app, base, {});
    expect(unwiredCreate.status).toBe(503);
    expect(unwiredCreate.body).toEqual({ error: "temporarily_unavailable", code: "temporarily_unavailable"});
    expect(unwired.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.invite_link_create", outcome: "failure", detail: "request 31" }));
    const unwiredRevoke = await post(unwired.app, `${base}/revoke`, {});
    expect(unwiredRevoke.status).toBe(503);
    expect(unwiredRevoke.body).toEqual({ error: "temporarily_unavailable", code: "temporarily_unavailable"});
    expect(unwired.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.invite_link_revoke", outcome: "failure", detail: "request 31" }));

    const down = makeApp({ inviteLinks: { create: vi.fn(async () => { throw new Error("Database unavailable"); }), revoke: vi.fn(async () => { throw new Error("Database unavailable"); }) } });
    const downCreate = await post(down.app, base, {});
    expect(downCreate.status).toBe(503);
    expect(downCreate.body).toEqual({ error: "temporarily_unavailable", code: "temporarily_unavailable"});
    expect(down.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.invite_link_create", outcome: "failure", detail: "request 31" }));
    const downRevoke = await post(down.app, `${base}/revoke`, {});
    expect(downRevoke.status).toBe(503);
    expect(downRevoke.body).toEqual({ error: "temporarily_unavailable", code: "temporarily_unavailable"});
    expect(down.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.invite_link_revoke", outcome: "failure", detail: "request 31" }));
  });
});
