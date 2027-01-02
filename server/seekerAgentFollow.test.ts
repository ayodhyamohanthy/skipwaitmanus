// AGENT-ACT-follow (D-443 (2), D-6501): an agent acting for a signed-in member can read the
// grant owner's follow state for another member and follow or unfollow that member through the
// same follow store the person's /api/users/:userId/follow routes call. Any live grant reads;
// following and unfollowing need the existing `send` scope; every call records one audit event
// whose detail names only the member id — never a follower identity, email or name.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_ERROR, agentFollowResultSchema, agentFollowStateSchema } from "../shared/seekerAgents";
import { registerSeekerAgentRoutes, resetAgentCallWindowsForTest, type GrantRow, type SeekerAgentRouteDeps } from "./seekerAgentRoutes";

const NOW = new Date("2026-12-28T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "f".repeat(64);
const TARGET = 12;
const STATE_12 = {
  followers: 1, followingCount: 0, isFollowingViewer: true, isFollowingTarget: false, isMutual: false, joinedMonthYear: "September 2026",
};

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "follow-assistant", keyPrefix: "swa_ffff", canLookup: true, canDraft: true, canSend: true, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null }>;
  userExists: ReturnType<typeof vi.fn>;
  state: ReturnType<typeof vi.fn>;
  follow: ReturnType<typeof vi.fn>;
  unfollow: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  allowedUsers?: number[];
  followDep?: false;
  users?: number[];
  follows?: Array<[number, number]>;
  stateError?: unknown;
  followError?: unknown;
  unfollowError?: unknown;
} = {}): Harness {
  const events: Harness["events"] = [];
  const users = new Set(options.users ?? [7, 12, 13]);
  const follows = new Set((options.follows ?? []).map(([a, b]) => `${a}:${b}`));
  const userExists = vi.fn(async (userId: number) => users.has(userId));
  const follow = vi.fn(async (followerUserId: number, targetUserId: number) => {
    if (options.followError) throw options.followError;
    follows.add(`${followerUserId}:${targetUserId}`);
  });
  const unfollow = vi.fn(async (followerUserId: number, targetUserId: number) => {
    if (options.unfollowError) throw options.unfollowError;
    follows.delete(`${followerUserId}:${targetUserId}`);
  });
  const state = vi.fn(async (viewerUserId: number, targetUserId: number) => {
    if (options.stateError) throw options.stateError;
    const followers = [...follows].filter(entry => entry.endsWith(`:${targetUserId}`)).length;
    const followingCount = [...follows].filter(entry => entry.startsWith(`${targetUserId}:`)).length;
    const isFollowingViewer = follows.has(`${viewerUserId}:${targetUserId}`);
    const isFollowingTarget = follows.has(`${targetUserId}:${viewerUserId}`);
    return { followers, followingCount, isFollowingViewer, isFollowingTarget, isMutual: isFollowingViewer && isFollowingTarget, joinedMonthYear: "September 2026" };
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
    allowedUser: userId => (options.allowedUsers ?? [7]).includes(userId),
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
    ...(options.followDep === false ? {} : {
      follow: {
        userExists: userExists as unknown as NonNullable<SeekerAgentRouteDeps["follow"]>["userExists"],
        state: state as unknown as NonNullable<SeekerAgentRouteDeps["follow"]>["state"],
        follow: follow as unknown as NonNullable<SeekerAgentRouteDeps["follow"]>["follow"],
        unfollow: unfollow as unknown as NonNullable<SeekerAgentRouteDeps["follow"]>["unfollow"],
      },
    }),
  });
  return { app, events, userExists, state, follow, unfollow, findGrantByKeyHash };
}

afterEach(() => resetAgentCallWindowsForTest());

const auth = (req: request.Test, key = KEY) => req.set("Authorization", `Bearer ${key}`);
const getState = (app: express.Express, id: string | number = TARGET, key = KEY) =>
  request(app).get(`/api/agent/v1/users/${id}/follow-state`).set("Authorization", `Bearer ${key}`);
const postFollow = (app: express.Express, id: string | number = TARGET, key = KEY) =>
  request(app).post(`/api/agent/v1/users/${id}/follow`).set("Authorization", `Bearer ${key}`);
const deleteFollow = (app: express.Express, id: string | number = TARGET, key = KEY) =>
  request(app).delete(`/api/agent/v1/users/${id}/follow`).set("Authorization", `Bearer ${key}`);

describe("GET /api/agent/v1/users/:userId/follow-state (D-443 (2), D-6501)", () => {
  it("returns the grant owner's follow state for the target with the strict six fields and no-store", async () => {
    const h = makeApp({ follows: [[7, TARGET]] });
    const res = await getState(h.app);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toContain("private, no-store");
    expect(h.state).toHaveBeenCalledWith(7, TARGET);
    expect(res.body).toEqual(STATE_12);
    expect(agentFollowStateSchema.parse(res.body)).toEqual(STATE_12);
    expect(res.body.viewerSignedIn).toBeUndefined();
    expect(JSON.stringify(res.body)).not.toMatch(/@|email|name|followerIds/i);
    expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.follow_state_read", outcome: "success", detail: `member ${TARGET}`, userId: 7 }));
  });

  it("lets a read-only grant (no send scope) read the follow state", async () => {
    const h = makeApp({ grant: grantFor({ canSend: false }) });
    const res = await getState(h.app);
    expect(res.status).toBe(200);
    expect(h.state).toHaveBeenCalledWith(7, TARGET);
  });

  it("answers 404 for an unknown target and for an invalid member id", async () => {
    const h = makeApp();
    const unknown = await getState(h.app, 99);
    expect(unknown.status).toBe(404);
    expect(unknown.body).toEqual({ error: "This member is not available", code: "member_not_available"});
    const invalid = await getState(h.app, "nope");
    expect(invalid.status).toBe(404);
    expect(invalid.body).toEqual({ error: "This member is not available", code: "member_not_available"});
    expect(h.state).not.toHaveBeenCalled();
    expect(h.events.filter(entry => entry.action === "agent.follow_state_read" && entry.outcome === "denied").length).toBe(2);
  });

  it("answers 404 when the agent switch is off", async () => {
    const h = makeApp({ enabled: false });
    const res = await getState(h.app);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Not found", code: "not_found"});
    expect(h.state).not.toHaveBeenCalled();
  });

  it("answers 401 for a missing or invalid key and 403 when the grant is paused", async () => {
    const h = makeApp();
    expect((await request(h.app).get(`/api/agent/v1/users/${TARGET}/follow-state`)).status).toBe(401);
    const unknownKey = makeApp({ grant: undefined });
    expect((await getState(unknownKey.app, TARGET, "swa_" + "0".repeat(64))).status).toBe(401);
    const paused = makeApp({ paused: true });
    expect((await getState(paused.app)).status).toBe(403);
  });

  it("answers 503 when the follow store is missing or fails", async () => {
    const missing = makeApp({ followDep: false });
    const missingRes = await getState(missing.app);
    expect(missingRes.status).toBe(503);
    expect(missingRes.body).toEqual({ error: AGENT_ERROR.followUnavailable, code: "follow_unavailable"});
    const failing = makeApp({ stateError: new Error("db down") });
    const failingRes = await getState(failing.app);
    expect(failingRes.status).toBe(503);
    expect(failingRes.body).toEqual({ error: AGENT_ERROR.followUnavailable, code: "follow_unavailable"});
    expect(failing.events).toContainEqual(expect.objectContaining({ action: "agent.follow_state_read", outcome: "failure" }));
  });

  it("never exposes another account's follow state: the viewer is always the grant owner", async () => {
    const h = makeApp({ allowedUsers: [7, 8], grant: grantFor({ userId: 8 }), follows: [[7, TARGET]] });
    const res = await getState(h.app);
    expect(res.status).toBe(200);
    expect(h.state).toHaveBeenCalledWith(8, TARGET);
    expect(res.body).toMatchObject({ followers: 1, isFollowingViewer: false, isFollowingTarget: false, isMutual: false });
    expect(JSON.stringify(res.body)).not.toContain("7");
  });
});

describe("POST /api/agent/v1/users/:userId/follow (D-443 (2), D-6501)", () => {
  it("follows the target and returns 201 { following: true, ...state }", async () => {
    const h = makeApp();
    const res = await postFollow(h.app);
    expect(res.status).toBe(201);
    expect(res.headers["cache-control"]).toContain("private, no-store");
    expect(h.follow).toHaveBeenCalledWith(7, TARGET);
    expect(res.body).toEqual({ following: true, ...STATE_12 });
    expect(agentFollowResultSchema.parse(res.body)).toEqual({ following: true, ...STATE_12 });
    expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.follow_created", outcome: "success", detail: `member ${TARGET}`, userId: 7 }));
  });

  it("is idempotent: a repeated follow keeps one row and returns the same state", async () => {
    const h = makeApp();
    const first = await postFollow(h.app);
    const second = await postFollow(h.app);
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(second.body).toEqual(first.body);
    expect(second.body.followers).toBe(1);
    expect(h.follow).toHaveBeenCalledTimes(2);
  });

  it("answers 400 for self-follow and never calls the store", async () => {
    const h = makeApp();
    const res = await postFollow(h.app, 7);
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: "You cannot follow yourself", code: "cannot_follow_self"});
    expect(h.follow).not.toHaveBeenCalled();
    expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.follow_created", outcome: "denied", detail: "self" }));
  });

  it("answers 400 for an invalid member id and 404 for an unknown target", async () => {
    const h = makeApp();
    const invalid = await postFollow(h.app, "nope");
    expect(invalid.status).toBe(400);
    expect(invalid.body).toEqual({ error: "Invalid member", code: "invalid_member"});
    const unknown = await postFollow(h.app, 99);
    expect(unknown.status).toBe(404);
    expect(unknown.body).toEqual({ error: "This member is not available", code: "member_not_available"});
    expect(h.follow).not.toHaveBeenCalled();
  });

  it("needs the send scope: a read-only grant is refused with 403", async () => {
    const h = makeApp({ grant: grantFor({ canSend: false }) });
    const res = await postFollow(h.app);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: AGENT_ERROR.followScope, code: "follow_scope"});
    expect(h.follow).not.toHaveBeenCalled();
    expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.follow_created", outcome: "denied", detail: AGENT_ERROR.followScope }));
  });

  it("answers 404 when the agent switch is off and 401 for a missing key", async () => {
    const off = makeApp({ enabled: false });
    expect((await postFollow(off.app)).status).toBe(404);
    const h = makeApp();
    expect((await request(h.app).post(`/api/agent/v1/users/${TARGET}/follow`)).status).toBe(401);
  });

  it("answers 503 when the follow store is missing or fails", async () => {
    const missing = makeApp({ followDep: false });
    const missingRes = await postFollow(missing.app);
    expect(missingRes.status).toBe(503);
    expect(missingRes.body).toEqual({ error: AGENT_ERROR.followUnavailable, code: "follow_unavailable"});
    const failing = makeApp({ followError: new Error("db down") });
    const failingRes = await postFollow(failing.app);
    expect(failingRes.status).toBe(503);
    expect(failingRes.body).toEqual({ error: AGENT_ERROR.followUnavailable, code: "follow_unavailable"});
    expect(failing.events).toContainEqual(expect.objectContaining({ action: "agent.follow_created", outcome: "failure" }));
  });
});

describe("DELETE /api/agent/v1/users/:userId/follow (D-443 (2), D-6501)", () => {
  it("unfollows the target and returns 200 { following: false, ...state }", async () => {
    const h = makeApp({ follows: [[7, TARGET]] });
    const res = await deleteFollow(h.app);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toContain("private, no-store");
    expect(h.unfollow).toHaveBeenCalledWith(7, TARGET);
    expect(res.body).toEqual({ following: false, followers: 0, followingCount: 0, isFollowingViewer: false, isFollowingTarget: false, isMutual: false, joinedMonthYear: "September 2026" });
    expect(agentFollowResultSchema.parse(res.body).following).toBe(false);
    expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.follow_removed", outcome: "success", detail: `member ${TARGET}`, userId: 7 }));
  });

  it("is idempotent: unfollowing when not following returns 200 with the same state", async () => {
    const h = makeApp();
    const first = await deleteFollow(h.app);
    const second = await deleteFollow(h.app);
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(second.body).toEqual(first.body);
    expect(second.body.following).toBe(false);
    expect(h.unfollow).toHaveBeenCalledTimes(2);
  });

  it("answers 400 for an invalid member id", async () => {
    const h = makeApp();
    const res = await deleteFollow(h.app, "nope");
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: "Invalid member", code: "invalid_member"});
    expect(h.unfollow).not.toHaveBeenCalled();
  });

  it("needs the send scope: a read-only grant is refused with 403", async () => {
    const h = makeApp({ grant: grantFor({ canSend: false }) });
    const res = await deleteFollow(h.app);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: AGENT_ERROR.followScope, code: "follow_scope"});
    expect(h.unfollow).not.toHaveBeenCalled();
    expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.follow_removed", outcome: "denied", detail: AGENT_ERROR.followScope }));
  });

  it("answers 404 when the agent switch is off and 401 for a missing key", async () => {
    const off = makeApp({ enabled: false });
    expect((await deleteFollow(off.app)).status).toBe(404);
    const h = makeApp();
    expect((await request(h.app).delete(`/api/agent/v1/users/${TARGET}/follow`)).status).toBe(401);
  });

  it("answers 503 when the follow store is missing or fails", async () => {
    const missing = makeApp({ followDep: false });
    const missingRes = await deleteFollow(missing.app);
    expect(missingRes.status).toBe(503);
    expect(missingRes.body).toEqual({ error: AGENT_ERROR.followUnavailable, code: "follow_unavailable"});
    const failing = makeApp({ unfollowError: new Error("db down") });
    const failingRes = await deleteFollow(failing.app);
    expect(failingRes.status).toBe(503);
    expect(failingRes.body).toEqual({ error: AGENT_ERROR.followUnavailable, code: "follow_unavailable"});
    expect(failing.events).toContainEqual(expect.objectContaining({ action: "agent.follow_removed", outcome: "failure" }));
  });
});
