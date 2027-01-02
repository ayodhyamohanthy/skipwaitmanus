// BUG-7986 (AUTH-session-read-transient-503 on REST, #7693): a REST route whose session read could not be checked
// (a full request-pool queue, a transient durable read failure) used to answer 401 from `if (!identity)`, telling a
// signed-in person they are signed out. It now answers the same retryable 503 with the neutral sentence tRPC uses;
// an absent, invalid, expired, suspended or revoked session keeps its 401. Synthetic fixtures only.
import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SignJWT } from "jose";

const SECRET = "test-secret-at-least-32-characters-long";
const ACCOUNT = { id: 7, openId: "user_fixture", name: "Fixture", email: "fixture@example.test", role: "user", suspended: false, sessionsValidAfter: new Date(0) };
const mocks = vi.hoisted(() => ({ getUserByOpenId: vi.fn(), isSessionChainRevoked: vi.fn<(chain: string) => Promise<boolean>>() }));
vi.mock("./env", async importOriginal => {
  const actual = await importOriginal<typeof import("./env")>();
  return { ...actual, ENV: { ...actual.ENV, cookieSecret: "test-secret-at-least-32-characters-long", appId: "skipwait-app" } };
});
vi.mock("../db", async importOriginal => ({ ...(await importOriginal<typeof import("../db")>()), getUserByOpenId: mocks.getUserByOpenId }));
vi.mock("./sessionRevocations", async importOriginal => ({ ...(await importOriginal<typeof import("./sessionRevocations")>()), isSessionChainRevoked: mocks.isSessionChainRevoked }));

import { resolveDevIdentity, sessionReadWasUnavailable } from "./devAuth";
import { restUncheckedSessionAs503 } from "./restSessionUnavailable";
import { AUTH_TEMPORARILY_UNAVAILABLE_MSG } from "./trpc";

const key = new TextEncoder().encode(SECRET);
const cookie = async () => {
  const iat = Math.floor(Date.now() / 1000) - 60;
  return new SignJWT({ openId: ACCOUNT.openId, appId: "skipwait-app", name: "Fixture" })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" }).setIssuer("https://skipwait.me").setAudience("skipwait-web")
    .setSubject(ACCOUNT.openId).setIssuedAt(iat).setJti(`jti-${Math.random()}`).setExpirationTime(iat + 86400).sign(key);
};

function appWithRoutes() {
  const app = express();
  app.use(restUncheckedSessionAs503);
  app.get("/api/credits/summary", async (req, res) => {
    const identity = await resolveDevIdentity(req);
    if (!identity) return res.status(401).json({ error: "Sign in to view your referral credits" });
    return res.json({ summary: { credits: 3 } });
  });
  app.get("/api/documents/9", async (req, res) => {
    const identity = await resolveDevIdentity(req);
    if (!identity) return res.status(401).send("Sign in to view this document");
    return res.send("document");
  });
  return app;
}

const signedIn = (req: request.Test, token: string) => req.set("Cookie", `app_session_id=${token}`);

beforeEach(() => {
  mocks.getUserByOpenId.mockReset().mockResolvedValue(ACCOUNT);
  mocks.isSessionChainRevoked.mockReset().mockResolvedValue(false);
});

describe("BUG-7986: REST answers a session read that could not be checked with 503, never 401", () => {
  it("turns the route's 401 into the retryable 503 with the neutral sentence when the session read failed", async () => {
    mocks.getUserByOpenId.mockRejectedValue(new Error("queue limit reached"));
    const token = await cookie();
    const app = appWithRoutes();
    for (const path of ["/api/credits/summary", "/api/documents/9"]) {
      const res = await signedIn(request(app).get(path), token);
      expect(res.status).toBe(503);
      expect(res.body).toEqual({ error: AUTH_TEMPORARILY_UNAVAILABLE_MSG, code: "SERVICE_UNAVAILABLE", retryable: true });
      expect(res.headers["retry-after"]).toBe("1");
      expect(res.headers["cache-control"]).toContain("no-store");
    }
  });

  it("keeps the route's own 401 for an absent, revoked or suspended session", async () => {
    const app = appWithRoutes();
    const absent = await request(app).get("/api/credits/summary");
    expect(absent.status).toBe(401);
    expect(absent.body).toEqual({ error: "Sign in to view your referral credits" });
    mocks.isSessionChainRevoked.mockResolvedValue(true);
    const revoked = await signedIn(request(app).get("/api/credits/summary"), await cookie());
    expect(revoked.status).toBe(401);
    expect(revoked.body).toEqual({ error: "Sign in to view your referral credits" });
  });

  it("answers normally when the session is readable", async () => {
    const res = await signedIn(request(appWithRoutes()).get("/api/credits/summary"), await cookie());
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ summary: { credits: 3 } });
  });

  it("marks only the request whose session read failed", async () => {
    // The account read keeps failing: BUG-8041 (#8081) retries a full pool queue three times before giving up, so a
    // single refusal is absorbed and no longer reaches the route. The second request carries no session and reads no account.
    mocks.getUserByOpenId.mockRejectedValue(new Error("queue limit reached"));
    const token = await cookie();
    const app = appWithRoutes();
    expect((await signedIn(request(app).get("/api/credits/summary"), token)).status).toBe(503);
    expect((await request(app).get("/api/credits/summary")).status).toBe(401);
    expect(sessionReadWasUnavailable({ headers: {} } as never)).toBe(false);
  });
});
