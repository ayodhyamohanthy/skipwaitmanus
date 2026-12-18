// WALL-referrer-link (D-568 (3)(c), (4)): opt-in off by default, revocable at once with a fresh token on
// re-opt-in, cross-user isolation and a public read with no identity, no counts and only live own posts.
import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import type { StoredWallReferrerLink, WallReferrerLinkStore, WallReferrerPostRow } from "./wallReferrerLinkRoutes";
import { registerWallReferrerLinkRoutes } from "./wallReferrerLinkRoutes";

vi.mock("./sentry", () => ({ captureServerError: vi.fn() }));

const NOW = new Date("2026-12-18T10:00:00.000Z");
const DAY = 86_400_000;
const tokenA = "a".repeat(32);
const tokenB = "b".repeat(32);
const sameOrigin = (req: request.Test) => req.set("sec-fetch-site", "same-origin");

type State = { links: Map<number, StoredWallReferrerLink>; posts: Map<number, WallReferrerPostRow[]>; users: Record<number, string | null>; access: Record<number, string | undefined> };

function fakeStore(state: State): WallReferrerLinkStore {
  return {
    async getByReferrer(userId) { return state.links.get(userId) ?? null; },
    async enable(userId, input) { const row = { ...input, isActive: true }; state.links.set(userId, row); return row; },
    async saveDetails(userId, input) { const row = state.links.get(userId); if (!row) return null; const next = { ...row, ...input }; state.links.set(userId, next); return next; },
    async revoke(userId) { const row = state.links.get(userId); if (!row || !row.isActive) return false; state.links.set(userId, { ...row, isActive: false }); return true; },
    async getActiveByToken(token) { for (const [referrerId, row] of state.links) if (row.isActive && row.token === token) return { referrerId, showFirstName: row.showFirstName }; return null; },
    async listOwnActivePosts(referrerId) { return state.posts.get(referrerId) ?? []; },
    async companyForDomain(domain) { return { companyName: "Acme", domains: [domain, `www.${domain}`] }; },
    async displayNameOf(userId) { return state.users[userId] ?? null; },
  };
}

function appWith(state: State, user: number | null = 1) {
  const app = express();
  registerWallReferrerLinkRoutes(app, {
    resolveIdentity: async () => (user === null ? undefined : { account: { id: user } }),
    getAccess: async (userId: number) => (state.access[userId] ? { workEmailDomain: state.access[userId] as string } : undefined),
    store: fakeStore(state),
    now: () => NOW,
    rateLimitMax: 1000,
    newToken: () => (state.links.get(1)?.token === tokenA ? tokenB : tokenA),
  });
  return app;
}

const baseState = (): State => ({
  links: new Map(),
  posts: new Map([[1, [{ id: 31, companyDomain: "acme.com", roleTitle: "Platform Engineer", targetRoleUrl: "https://careers.acme.com/jobs/1", location: "Remote", createdAt: new Date(NOW.getTime() - DAY), expiresAt: new Date(NOW.getTime() + 5 * DAY), isActive: true, askRules: null }]]]),
  users: { 1: "Priya Sharma", 2: "Diego Ruiz" },
  access: { 1: "acme.com", 2: "other.com" },
});

describe("manage routes", () => {
  it("is off by default: no link url and the default share line before any opt-in", async () => {
    const app = appWith(baseState());
    const res = await request(app).get("/api/wall/referrer-link/me");
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ enabled: false, url: null, shareLine: "I refer for these roles at Acme", showFirstName: false, companyName: "Acme" });
  });

  it("requires a signed-in verified referrer", async () => {
    const state = baseState();
    const signedOut = await request(appWith(state, null)).get("/api/wall/referrer-link/me");
    expect(signedOut.status).toBe(401);
    state.access = { 1: undefined };
    const unverified = await request(appWith(state)).get("/api/wall/referrer-link/me");
    expect(unverified.status).toBe(403);
    expect(state.links.size).toBe(0);
  });

  it("opts in with a fresh 32-hex token, keeps the same link while active, and stores the edited line", async () => {
    const state = baseState();
    const app = appWith(state);
    const first = await sameOrigin(request(app).put("/api/wall/referrer-link").send({ enabled: true }));
    expect(first.status).toBe(200);
    expect(first.body.enabled).toBe(true);
    expect(first.body.url).toMatch(/^https:\/\/skipwait\.me\/w\/[a-f0-9]{32}$/);
    expect(first.body.showFirstName).toBe(false);
    const token = first.body.url.split("/").pop();
    const again = await sameOrigin(request(app).put("/api/wall/referrer-link").send({ enabled: true, shareLine: "I refer for these roles at Acme — ask me" }));
    expect(again.body.url).toBe(first.body.url);
    expect(again.body.shareLine).toBe("I refer for these roles at Acme — ask me");
    expect(state.links.get(1)?.token).toBe(token);
  });

  it("revoking breaks the link at once and a later opt-in mints a new token; the old url never returns", async () => {
    const state = baseState();
    state.links.set(1, { token: tokenA, isActive: true, showFirstName: false, shareLine: null });
    const app = appWith(state);
    expect((await request(app).get(`/api/wall/referrer-link/public/${tokenA}`)).status).toBe(200);
    const revoked = await sameOrigin(request(app).post("/api/wall/referrer-link/revoke").send({}));
    expect(revoked.status).toBe(200);
    expect(revoked.body).toMatchObject({ enabled: false, url: null });
    expect((await request(app).get(`/api/wall/referrer-link/public/${tokenA}`)).status).toBe(404);
    const reenabled = await sameOrigin(request(app).put("/api/wall/referrer-link").send({ enabled: true }));
    expect(reenabled.body.url).toBe(`https://skipwait.me/w/${tokenB}`);
    expect((await request(app).get(`/api/wall/referrer-link/public/${tokenA}`)).status).toBe(404);
    expect((await request(app).get(`/api/wall/referrer-link/public/${tokenB}`)).status).toBe(200);
  });

  it("cross-user: only the session's own row is read or changed", async () => {
    const state = baseState();
    state.links.set(1, { token: tokenA, isActive: true, showFirstName: false, shareLine: null });
    state.access[2] = "other.com";
    const asB = appWith(state, 2);
    const mine = await request(asB).get("/api/wall/referrer-link/me");
    expect(mine.body.enabled).toBe(false);
    const enableB = await sameOrigin(request(asB).put("/api/wall/referrer-link").send({ enabled: true }));
    expect(enableB.status).toBe(200);
    expect(state.links.get(1)).toMatchObject({ token: tokenA, isActive: true });
    expect(state.links.get(2)?.token).not.toBe(tokenA); // a fresh token, never the other user's
    const revokeB = await sameOrigin(request(asB).post("/api/wall/referrer-link/revoke").send({}));
    expect(revokeB.status).toBe(200);
    expect(state.links.get(1)?.isActive).toBe(true);
    expect(state.links.get(2)?.isActive).toBe(false);
  });

  it("refuses a cross-site or non-JSON write and an invalid body", async () => {
    const state = baseState();
    const app = appWith(state);
    expect((await request(app).put("/api/wall/referrer-link").send({ enabled: true })).status).toBe(403);
    expect((await request(app).put("/api/wall/referrer-link").set("sec-fetch-site", "cross-site").send({ enabled: true })).status).toBe(403);
    expect((await sameOrigin(request(app).put("/api/wall/referrer-link")).send({ enabled: "yes" })).status).toBe(400);
    expect((await sameOrigin(request(app).put("/api/wall/referrer-link")).send({ enabled: true, referrerId: 9 })).status).toBe(400);
    expect(state.links.size).toBe(0);
  });
});

describe("public link", () => {
  it("answers 404 for an unknown, malformed or revoked token with no-store and no identity", async () => {
    const state = baseState();
    const app = appWith(state);
    for (const bad of ["nope", "f".repeat(32)]) {
      const res = await request(app).get(`/api/wall/referrer-link/public/${bad}`);
      expect(res.status).toBe(404);
      expect(res.headers["cache-control"]).toBe("no-store");
    }
    state.links.set(1, { token: tokenA, isActive: false, showFirstName: false, shareLine: null });
    expect((await request(app).get(`/api/wall/referrer-link/public/${tokenA}`)).status).toBe(404);
  });

  it("shows a verified employee by default, the first name only when chosen, and only live own-company posts", async () => {
    const state = baseState();
    state.links.set(1, { token: tokenA, isActive: true, showFirstName: false, shareLine: null });
    state.posts.set(1, [
      { id: 31, companyDomain: "acme.com", roleTitle: "Platform Engineer", targetRoleUrl: "https://careers.acme.com/jobs/1", location: "Remote", createdAt: new Date(NOW.getTime() - DAY), expiresAt: new Date(NOW.getTime() + 5 * DAY), isActive: true, askRules: [{ kind: "check", text: "Meet every must-have in the job post" }] },
      { id: 32, companyDomain: "acme.com", roleTitle: "Expired Role", targetRoleUrl: null, location: null, createdAt: new Date(NOW.getTime() - 60 * DAY), expiresAt: new Date(NOW.getTime() - DAY), isActive: true, askRules: null },
      { id: 33, companyDomain: "old-employer.com", roleTitle: "Old Company Role", targetRoleUrl: null, location: null, createdAt: new Date(NOW.getTime() - DAY), expiresAt: new Date(NOW.getTime() + 5 * DAY), isActive: true, askRules: null },
      { id: 34, companyDomain: "acme.com", roleTitle: "Closed Role", targetRoleUrl: null, location: null, createdAt: new Date(NOW.getTime() - DAY), expiresAt: new Date(NOW.getTime() + 5 * DAY), isActive: false, askRules: null },
    ]);
    const app = appWith(state);
    const res = await request(app).get(`/api/wall/referrer-link/public/${tokenA}`);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.headers["x-robots-tag"]).toBe("noindex, nofollow");
    expect(res.body).toEqual({
      companyName: "Acme",
      poster: { kind: "verified_employee" },
      posts: [{ id: 31, roleTitle: "Platform Engineer", location: "Remote", targetRoleUrl: "https://careers.acme.com/jobs/1", postedAt: new Date(NOW.getTime() - DAY).toISOString(), expiresAt: new Date(NOW.getTime() + 5 * DAY).toISOString(), hasRules: true }],
    });
    expect(JSON.stringify(res.body)).not.toMatch(/Priya|Sharma|referrerId|referrer_email|"count|"email"|acme\.com@/i);

    state.links.set(1, { token: tokenA, isActive: true, showFirstName: true, shareLine: null });
    const named = await request(app).get(`/api/wall/referrer-link/public/${tokenA}`);
    expect(named.body.poster).toEqual({ kind: "first_name", firstName: "Priya" });
  });

  it("hides the link when the referrer is no longer a verified employee", async () => {
    const state = baseState();
    state.links.set(1, { token: tokenA, isActive: true, showFirstName: false, shareLine: null });
    state.access[1] = undefined;
    expect((await request(appWith(state)).get(`/api/wall/referrer-link/public/${tokenA}`)).status).toBe(404);
  });
});
