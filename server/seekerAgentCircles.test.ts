// AGENT-ACT-circles (D-443 (2), D-847): an agent acting for a seeker can list the person's own
// Trusted Referral Circles and create, join, leave and rotate the invite link of one through the exact
// same store functions the person's /api/circles routes call. Any live grant may list; changing a
// circle needs the existing send scope. An invite link is a bearer secret: it is returned only to the
// grant owner and never enters an audit event, error text or log.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP } from "../shared/seekerAgents";
import { REFERRAL_CIRCLE_ERROR_MESSAGES } from "./referralCirclesRoutes";
import { registerSeekerAgentRoutes, resetAgentCallWindowsForTest, type GrantRow, type SeekerAgentRouteDeps } from "./seekerAgentRoutes";

const NOW = new Date("2026-12-20T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "a".repeat(64);
const INVITE_CODE = "b".repeat(43);
const INVITE_PATH = `/circles/join/${INVITE_CODE}`;
const CIRCLE = { circleId: 11, name: "Alumni 2024", kind: "alumni" as const, role: "owner" as const, joinedAt: "2026-12-19T10:00:00.000Z" };
const MEMBER = { ...CIRCLE, role: "member" as const };
const SUMMARY = {
  circle: { ...CIRCLE, role: "member" as const },
  companies: [{
    companySlug: "acme", companyName: "Acme",
    verifiedInsiders: { state: "count" as const, people: 4 },
    requestingPeople: { state: "few" as const },
  }],
};
const UNAVAILABLE = REFERRAL_CIRCLE_ERROR_MESSAGES.temporarily_unavailable;
const UUID = "3f2504e0-4f89-41d3-9a0c-0305e82c3301";
const UUID2 = "3f2504e0-4f89-41d3-9a0c-0305e82c3302";

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "circle-bot", keyPrefix: "swa_aaaa", canLookup: true, canDraft: true, canSend: true, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null }>;
  summaries: ReturnType<typeof vi.fn>;
  create: ReturnType<typeof vi.fn>;
  join: ReturnType<typeof vi.fn>;
  revokeInvite: ReturnType<typeof vi.fn>;
  leave: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  circlesEnabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  circlesDep?: false;
  summariesResult?: unknown;
  summariesError?: unknown;
  createResult?: unknown;
  createError?: unknown;
  joinResult?: unknown;
  joinError?: unknown;
  revokeResult?: unknown;
  revokeError?: unknown;
  leaveResult?: unknown;
  leaveError?: unknown;
} = {}): Harness {
  const events: Harness["events"] = [];
  const summaries = vi.fn(async () => {
    if (options.summariesError) throw options.summariesError;
    return options.summariesResult ?? { ok: true, circles: [SUMMARY] };
  });
  const create = vi.fn(async () => {
    if (options.createError) throw options.createError;
    return options.createResult ?? { ok: true, replayed: false, circle: CIRCLE, invitePath: INVITE_PATH };
  });
  const join = vi.fn(async () => {
    if (options.joinError) throw options.joinError;
    return options.joinResult ?? { ok: true, already: false, circle: MEMBER };
  });
  const revokeInvite = vi.fn(async () => {
    if (options.revokeError) throw options.revokeError;
    return options.revokeResult ?? { ok: true, circleId: 11, invitePath: `/circles/join/${"c".repeat(43)}` };
  });
  const leave = vi.fn(async () => {
    if (options.leaveError) throw options.leaveError;
    return options.leaveResult ?? { ok: true, circleId: 11 };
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
    ...(options.circlesDep === false ? {} : {
      circles: {
        enabled: () => options.circlesEnabled ?? true,
        summaries: summaries as unknown as NonNullable<SeekerAgentRouteDeps["circles"]>["summaries"],
        create: create as unknown as NonNullable<SeekerAgentRouteDeps["circles"]>["create"],
        join: join as unknown as NonNullable<SeekerAgentRouteDeps["circles"]>["join"],
        revokeInvite: revokeInvite as unknown as NonNullable<SeekerAgentRouteDeps["circles"]>["revokeInvite"],
        leave: leave as unknown as NonNullable<SeekerAgentRouteDeps["circles"]>["leave"],
      },
    }),
  });
  return { app, events, summaries, create, join, revokeInvite, leave, findGrantByKeyHash };
}

afterEach(() => { resetAgentCallWindowsForTest(); vi.restoreAllMocks(); });

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const listCircles = (app: express.Express, key = KEY) => request(app).get("/api/agent/v1/circles").set("Authorization", `Bearer ${key}`);
const postCircle = (app: express.Express, body: unknown = { name: "Alumni 2024", kind: "alumni", idempotencyKey: UUID }) =>
  auth(request(app).post("/api/agent/v1/circles")).send(body as object);
const postJoin = (app: express.Express, body: unknown = { inviteCode: INVITE_CODE, idempotencyKey: UUID }) =>
  auth(request(app).post("/api/agent/v1/circles/join")).send(body as object);
const postRevoke = (app: express.Express, id: string | number = 11, body: unknown = { circleId: 11, idempotencyKey: UUID }) =>
  auth(request(app).post(`/api/agent/v1/circles/${id}/invite/revoke`)).send(body as object);
const postLeave = (app: express.Express, id: string | number = 11, body: unknown = { circleId: 11, idempotencyKey: UUID }) =>
  auth(request(app).post(`/api/agent/v1/circles/${id}/leave`)).send(body as object);

describe("agent circle routes: switches and grant checks (D-443 (2), D-847)", () => {
  it("answers 404 before identity or store work when the agent switch is off", async () => {
    const h = makeApp({ enabled: false });
    for (const res of [await listCircles(h.app), await postCircle(h.app), await postJoin(h.app), await postRevoke(h.app), await postLeave(h.app)]) {
      expect(res.status).toBe(404);
    }
    expect(h.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(h.summaries).not.toHaveBeenCalled();
    expect(h.create).not.toHaveBeenCalled();
    expect(h.events).toEqual([]);
  });

  it("answers 404 before identity or store work when the circles feature switch is off", async () => {
    const h = makeApp({ circlesEnabled: false });
    expect((await listCircles(h.app)).status).toBe(404);
    expect((await postCircle(h.app)).status).toBe(404);
    expect(h.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(h.summaries).not.toHaveBeenCalled();
  });

  it("refuses revoked, expired and paused grants and calls over the per-grant cap as existing agent routes do", async () => {
    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    expect((await listCircles(revoked.app)).status).toBe(401);
    expect((await listCircles(revoked.app)).body.error).toBe(AGENT_ERROR.revoked);
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) });
    expect((await postCircle(expired.app)).body.error).toBe(AGENT_ERROR.expired);
    const paused = makeApp({ paused: true });
    expect((await postJoin(paused.app)).status).toBe(403);
    expect((await postJoin(paused.app)).body.error).toBe(AGENT_ERROR.paused);
    expect(paused.join).not.toHaveBeenCalled();
    const capped = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) expect((await listCircles(capped.app)).status).toBe(200);
    const over = await listCircles(capped.app);
    expect(over.status).toBe(429);
    expect(over.body.error).toBe(AGENT_ERROR.rateLimited);
  });
});

describe("GET /api/agent/v1/circles (D-443 (2), D-847)", () => {
  it("lists only the grant owner's own circles with aggregate-only counts and no invitePath", async () => {
    const h = makeApp({ grant: grantFor({ canSend: false }) });
    const res = await listCircles(h.app);
    expect(res.status).toBe(200);
    expect(h.summaries).toHaveBeenCalledTimes(1);
    expect(h.summaries).toHaveBeenCalledWith(7);
    expect(res.body).toEqual({ circles: [SUMMARY] });
    expect(JSON.stringify(res.body)).not.toContain("invitePath");
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.circles_list", outcome: "success" }));
  });

  it("answers 503 with a plain message when the circles store fails and never leaks driver text", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const h = makeApp({ summariesError: new Error(`driver failed at ${INVITE_PATH}`) });
    const res = await listCircles(h.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: UNAVAILABLE, code: "temporarily_unavailable"});
    expect(JSON.stringify(res.body)).not.toContain(INVITE_CODE);
    expect(errorSpy.mock.calls.flat().join(" ")).not.toContain(INVITE_CODE);
    const noDep = makeApp({ circlesDep: false });
    expect((await listCircles(noDep.app)).status).toBe(503);
  });
});

describe("POST /api/agent/v1/circles (D-443 (2), D-847)", () => {
  it("needs the send scope and never touches the store without it", async () => {
    const h = makeApp({ grant: grantFor({ canSend: false }) });
    const res = await postCircle(h.app);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: AGENT_ERROR.circlesScope, code: "circles_scope"});
    expect(h.create).not.toHaveBeenCalled();
    expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.circle_create", outcome: "denied" }));
  });

  it("creates 201 and replays 200 with the same idempotency key", async () => {
    const h = makeApp();
    const first = await postCircle(h.app);
    expect(first.status).toBe(201);
    expect(first.body).toEqual({ circle: CIRCLE, invitePath: INVITE_PATH });
    expect(h.create).toHaveBeenCalledWith(7, { name: "Alumni 2024", kind: "alumni", idempotencyKey: UUID });
    const replay = makeApp({ createResult: { ok: true, replayed: true, circle: CIRCLE, invitePath: INVITE_PATH } });
    expect((await postCircle(replay.app)).status).toBe(200);
  });

  it("refuses an invalid body 400 before the store", async () => {
    const h = makeApp();
    const res = await postCircle(h.app, { name: "", kind: "friends", idempotencyKey: "not-a-uuid", extra: 1 });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe(REFERRAL_CIRCLE_ERROR_MESSAGES.invalid_input);
    expect(h.create).not.toHaveBeenCalled();
  });

  it("returns the invitePath only in the response and never in an audit event, error or log", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const h = makeApp();
    const res = await postCircle(h.app);
    expect(res.body.invitePath).toBe(INVITE_PATH);
    const detail = JSON.stringify(h.events);
    expect(detail).not.toContain(INVITE_CODE);
    expect(detail).not.toContain(INVITE_PATH);
    expect(detail).not.toContain("invitePath");
    const failing = makeApp({ createError: new Error(`lost ${INVITE_PATH}`) });
    const failed = await postCircle(failing.app);
    expect(failed.status).toBe(503);
    expect(JSON.stringify(failed.body)).not.toContain(INVITE_CODE);
    expect(errorSpy.mock.calls.flat().join(" ")).not.toContain(INVITE_CODE);
  });
});

describe("POST /api/agent/v1/circles/join (D-443 (2), D-847)", () => {
  it("needs the send scope", async () => {
    const h = makeApp({ grant: grantFor({ canSend: false }) });
    const res = await postJoin(h.app);
    expect(res.status).toBe(403);
    expect(res.body.error).toBe(AGENT_ERROR.circlesScope);
    expect(h.join).not.toHaveBeenCalled();
  });

  it("answers 201 for a new member and 200 when the person is already a member", async () => {
    const h = makeApp();
    const created = await postJoin(h.app);
    expect(created.status).toBe(201);
    expect(created.body).toEqual({ circle: MEMBER });
    expect(h.join).toHaveBeenCalledWith(7, { inviteCode: INVITE_CODE, idempotencyKey: UUID });
    const already = makeApp({ joinResult: { ok: true, already: true, circle: MEMBER } });
    expect((await postJoin(already.app)).status).toBe(200);
  });

  it("reduces a join path or canonical link with the shared extractor before the schema", async () => {
    const pathJoin = makeApp();
    expect((await postJoin(pathJoin.app, { inviteCode: INVITE_PATH, idempotencyKey: UUID2 })).status).toBe(201);
    expect(pathJoin.join).toHaveBeenCalledWith(7, { inviteCode: INVITE_CODE, idempotencyKey: UUID2 });
    const urlJoin = makeApp();
    expect((await postJoin(urlJoin.app, { inviteCode: `https://skipwait.me${INVITE_PATH}`, idempotencyKey: UUID2 })).status).toBe(201);
    expect(urlJoin.join).toHaveBeenCalledWith(7, { inviteCode: INVITE_CODE, idempotencyKey: UUID2 });
  });

  it("refuses an invalid invite value 400 and never logs the raw value", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const h = makeApp();
    const raw = `https://evil.example/circles/join/${INVITE_CODE}?token=secret#x`;
    const res = await postJoin(h.app, { inviteCode: raw, idempotencyKey: UUID });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe(REFERRAL_CIRCLE_ERROR_MESSAGES.invalid_input);
    expect(h.join).not.toHaveBeenCalled();
    expect(JSON.stringify(res.body)).not.toContain(INVITE_CODE);
    expect(errorSpy.mock.calls.flat().join(" ")).not.toContain(INVITE_CODE);
  });
});

describe("POST /api/agent/v1/circles/:circleId/invite/revoke and /leave (D-443 (2), D-847)", () => {
  it("needs the send scope on both routes", async () => {
    const h = makeApp({ grant: grantFor({ canSend: false }) });
    const revoke = await postRevoke(h.app);
    const leave = await postLeave(h.app);
    expect(revoke.status).toBe(403);
    expect(leave.status).toBe(403);
    expect(revoke.body.error).toBe(AGENT_ERROR.circlesScope);
    expect(leave.body.error).toBe(AGENT_ERROR.circlesScope);
    expect(h.revokeInvite).not.toHaveBeenCalled();
    expect(h.leave).not.toHaveBeenCalled();
  });

  it("validates the path id and matching body id and answers 400 on a mismatch", async () => {
    const h = makeApp();
    expect((await postRevoke(h.app, "11", { circleId: 12, idempotencyKey: UUID })).status).toBe(400);
    expect((await postLeave(h.app, "11", { circleId: 12, idempotencyKey: UUID })).status).toBe(400);
    expect((await postLeave(h.app, "0", { circleId: 0, idempotencyKey: UUID })).status).toBe(400);
    expect((await postRevoke(h.app, "2147483648", { circleId: 2147483648, idempotencyKey: UUID })).status).toBe(400);
    expect(h.revokeInvite).not.toHaveBeenCalled();
    expect(h.leave).not.toHaveBeenCalled();
  });

  it("passes the store's membership body through and returns the invite path only to the owner", async () => {
    const h = makeApp();
    const revoke = await postRevoke(h.app);
    expect(revoke.status).toBe(200);
    expect(revoke.body).toEqual({ circleId: 11, invitePath: `/circles/join/${"c".repeat(43)}` });
    expect(h.revokeInvite).toHaveBeenCalledWith(7, { circleId: 11, idempotencyKey: UUID });
    expect(JSON.stringify(h.events)).not.toContain("c".repeat(43));
    const disabled = makeApp({ revokeResult: { ok: true, circleId: 11, invitePath: null } });
    expect((await postRevoke(disabled.app)).body).toEqual({ circleId: 11, invitePath: null });
    const leave = await postLeave(h.app);
    expect(leave.status).toBe(200);
    expect(leave.body).toEqual({ circleId: 11, left: true });
    expect(h.leave).toHaveBeenCalledWith(7, { circleId: 11, idempotencyKey: UUID });
  });

  it("maps owner-required 403, owner-cannot-leave 409 and an unavailable store 503", async () => {
    const notOwner = makeApp({ revokeResult: { ok: false, error: "owner_required" } });
    const revoke = await postRevoke(notOwner.app);
    expect(revoke.status).toBe(403);
    expect(revoke.body.error).toBe(REFERRAL_CIRCLE_ERROR_MESSAGES.owner_required);
    const ownerLeaves = makeApp({ leaveResult: { ok: false, error: "owner_cannot_leave" } });
    const leave = await postLeave(ownerLeaves.app);
    expect(leave.status).toBe(409);
    expect(leave.body.error).toBe(REFERRAL_CIRCLE_ERROR_MESSAGES.owner_cannot_leave);
    const down = makeApp({ leaveResult: { ok: false, error: "temporarily_unavailable" } });
    expect((await postLeave(down.app)).status).toBe(503);
    const missing = makeApp({ revokeResult: { ok: false, error: "not_available" } });
    expect((await postRevoke(missing.app)).status).toBe(404);
  });
});
