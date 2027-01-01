// BUG-8039 (live QA seeker /plans: "request answered 401 GET /api/notifications"): a signed-in person whose session
// could not be checked because the account or revocation read failed (as when the request pool queue is full) must be
// told "could not check" with a retryable 503 from private REST routes, never a 401 that reads as signed out.
// Red first: on the unfixed code every case below answers 401. Synthetic fixtures only.
import express from "express";
import request from "supertest";
import { SignJWT } from "jose";
import { beforeEach, describe, expect, it, vi } from "vitest";

const SECRET = "test-secret-at-least-32-characters-long";
const PRIVATE = "SYNTHETIC_PRIVATE query secret-token person@example.test";
const mocks = vi.hoisted(() => ({ getUserByOpenId: vi.fn(), isSessionChainRevoked: vi.fn<(chain: string) => Promise<boolean>>() }));
vi.mock("./env", async importOriginal => {
  const actual = await importOriginal<typeof import("./env")>();
  return { ...actual, ENV: { ...actual.ENV, cookieSecret: "test-secret-at-least-32-characters-long", appId: "skipwait-app" } };
});
vi.mock("../db", async importOriginal => ({ ...(await importOriginal<typeof import("../db")>()), getUserByOpenId: mocks.getUserByOpenId }));
vi.mock("./sessionRevocations", async importOriginal => ({ ...(await importOriginal<typeof import("./sessionRevocations")>()), isSessionChainRevoked: mocks.isSessionChainRevoked }));

import { resolveDevIdentity } from "./devAuth";
import { AUTH_TEMPORARILY_UNAVAILABLE_MSG } from "./trpc";
import { SESSION_CHECK_UNAVAILABLE_CODE, sessionReadUnavailableResponse } from "./sessionReadUnavailable";

const ACCOUNT = { id: 7, openId: "user_fixture", name: "Fixture", email: "fixture@example.test", role: "user", suspended: false, sessionsValidAfter: new Date(0) };
const key = new TextEncoder().encode(SECRET);
const cookie = async (overrides: { exp?: number } = {}) => {
  const iat = Math.floor(Date.now() / 1000) - 60;
  return new SignJWT({ openId: ACCOUNT.openId, appId: "skipwait-app", name: "Fixture" })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" }).setIssuer("https://skipwait.me").setAudience("skipwait-web")
    .setSubject(ACCOUNT.openId).setIssuedAt(iat).setJti(`jti-${Math.random()}`)
    .setExpirationTime(overrides.exp ?? iat + 86400).sign(key);
};

function appWithRoutes() {
  const app = express();
  app.use("/api", sessionReadUnavailableResponse());
  app.get("/api/notifications", async (req, res) => {
    const identity = await resolveDevIdentity(req);
    if (!identity) return res.status(401).json({ error: "Sign in to view your private updates" });
    return res.json({ notifications: [] });
  });
  app.get("/api/company-referrals/access", async (req, res) => {
    const identity = await resolveDevIdentity(req);
    if (!identity) return res.status(401).json({ error: "Sign in to check referral access" });
    return res.json({ verifiedCompanyAccess: true });
  });
  app.get("/api/other-403", (_req, res) => res.status(403).json({ error: "No access" }));
  return app;
}

beforeEach(() => {
  mocks.getUserByOpenId.mockReset().mockResolvedValue(ACCOUNT);
  mocks.isSessionChainRevoked.mockReset().mockResolvedValue(false);
});

describe("BUG-8039: an uncheckable session on a private REST route answers a retryable 503, not 401", () => {
  it("GET /api/notifications with a valid cookie and a failed account read answers 503 with Retry-After, reproduced twice", async () => {
    const token = await cookie();
    mocks.getUserByOpenId.mockRejectedValue(new Error("Queue limit reached"));
    const app = appWithRoutes();
    for (const attempt of [1, 2]) {
      const response = await request(app).get("/api/notifications").set("cookie", `app_session_id=${token}`);
      expect(response.status, `attempt ${attempt}`).toBe(503);
      expect(response.headers["retry-after"]).toBe("1");
      expect(response.headers["cache-control"]).toContain("private");
      expect(response.headers["content-type"]).toContain("application/json");
      expect(response.body).toEqual({ error: AUTH_TEMPORARILY_UNAVAILABLE_MSG, code: SESSION_CHECK_UNAVAILABLE_CODE });
    }
  });

  it("the same 503 covers another private route and a failed revocation read", async () => {
    const token = await cookie();
    mocks.isSessionChainRevoked.mockRejectedValue(new Error("SESSION_REVOCATION_READ_FAILED"));
    const response = await request(appWithRoutes()).get("/api/company-referrals/access").set("cookie", `app_session_id=${token}`);
    expect(response.status).toBe(503);
    expect(response.headers["retry-after"]).toBe("1");
    expect(response.body).toEqual({ error: AUTH_TEMPORARILY_UNAVAILABLE_MSG, code: SESSION_CHECK_UNAVAILABLE_CODE });
  });

  it("a missing or expired cookie still answers 401 and never claims the session could not be checked", async () => {
    const app = appWithRoutes();
    const anonymous = await request(app).get("/api/notifications");
    expect(anonymous.status).toBe(401);
    expect(anonymous.body).toEqual({ error: "Sign in to view your private updates" });
    const expired = await request(app).get("/api/notifications").set("cookie", `app_session_id=${await cookie({ exp: Math.floor(Date.now() / 1000) - 10 })}`);
    expect(expired.status).toBe(401);
    expect(expired.body).toEqual({ error: "Sign in to view your private updates" });
  });

  it("a readable session answers 200 unchanged, and a route's own 403 is never rewritten", async () => {
    const token = await cookie();
    const app = appWithRoutes();
    const ok = await request(app).get("/api/notifications").set("cookie", `app_session_id=${token}`);
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual({ notifications: [] });
    const forbidden = await request(app).get("/api/other-403").set("cookie", `app_session_id=${token}`);
    expect(forbidden.status).toBe(403);
    expect(forbidden.body).toEqual({ error: "No access" });
  });
});
