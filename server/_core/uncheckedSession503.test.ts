// BUG-8040 (#8040; red first): during a transient account or session-revocation read failure, the raw /api routes
// answered 401 "Sign in ..." to a signed-in person while tRPC already answered a retryable 503
// (AUTH-session-read-transient-503, #7693). Live QA run 53191407825 recorded 401s on /api/notifications,
// /api/credits/ledger and /api/billing/receipts while /api/trpc/auth.me answered 503 and 500 in the same window.
// Every genuinely signed-out request keeps its 401, and nothing is ever authorized on the failure path.
// Synthetic fixtures only.
import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { SignJWT } from "jose";

const SECRET = "test-secret-at-least-32-characters-long";
const PRIVATE = "SYNTHETIC_PRIVATE account person@example.test";
const mocks = vi.hoisted(() => ({ getUserByOpenId: vi.fn(), isSessionChainRevoked: vi.fn<(chain: string) => Promise<boolean>>() }));
vi.mock("./env", async importOriginal => {
  const actual = await importOriginal<typeof import("./env")>();
  return { ...actual, ENV: { ...actual.ENV, cookieSecret: "test-secret-at-least-32-characters-long", appId: "skipwait-app" } };
});
vi.mock("../db", async importOriginal => ({ ...(await importOriginal<typeof import("../db")>()), getUserByOpenId: mocks.getUserByOpenId }));
vi.mock("./sessionRevocations", async importOriginal => ({ ...(await importOriginal<typeof import("./sessionRevocations")>()), isSessionChainRevoked: mocks.isSessionChainRevoked }));

import { uncheckedSession503 } from "./uncheckedSession503";
import { resolveDevIdentity } from "./devAuth";
import { AUTH_TEMPORARILY_UNAVAILABLE_MSG } from "./trpc";
import { registerPrivateReferralRoutes } from "../privateReferralRoutes";

const ACCOUNT = { id: 7, openId: "user_fixture", name: "Fixture", email: "fixture@example.test", role: "user", suspended: false, sessionsValidAfter: new Date(0) };
const key = new TextEncoder().encode(SECRET);
const cookie = async (overrides: { exp?: number } = {}) => {
  const iat = Math.floor(Date.now() / 1000) - 60;
  return new SignJWT({ openId: ACCOUNT.openId, appId: "skipwait-app", name: "Fixture" })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" }).setIssuer("https://skipwait.me").setAudience("skipwait-web")
    .setSubject(ACCOUNT.openId).setIssuedAt(iat).setJti(`jti-${Math.random()}`).setExpirationTime(overrides.exp ?? iat + 86400).sign(key);
};

/** The production shape: the /api middleware mounted before the route registrars, and the real cookie resolver. */
const app = (readCalls: number[] = []) => {
  const a = express();
  a.use("/api", uncheckedSession503);
  registerPrivateReferralRoutes(a, {
    resolveIdentity: resolveDevIdentity,
    dataUrlToBuffer: () => Buffer.from("pdf"), sanitizeDocumentName: (value: string) => value,
    storagePut: async () => ({ key: "private/resume.pdf" }), storageGetSignedUrl: async () => "https://signed.example/resume.pdf",
    createReferralAttachment: async () => ({ id: 1, fileName: "resume.pdf", mimeType: "application/pdf", fileSize: 3 }), getAccessibleReferralAttachment: async () => undefined,
    saveVerifiedWorkEmail: async () => ({ workEmailDomain: "acme.com" }), createCompanyReferralRequest: async () => ({ requestId: 1, companyDomain: "acme.com", notifiedEmployees: 0 }),
    listCompanyReferralInbox: async () => [], claimCompanyReferralRequest: async () => ({ requestId: 1, claimed: true }), getClaimedCompanyReferralDetail: async () => undefined,
    listPublicCompanyOpportunities: async () => [], publishCompanyOpportunity: async () => ({ id: 1 }),
    listNotifications: async (userId: number) => { readCalls.push(userId); return []; },
    markNotificationRead: async () => ({ success: true }),
    listCreditLedger: async () => [],
    listMyPaymentReceipts: async () => [],
    extendReferredDeadlineTx: async () => ({ extended: false }),
    stepBackFromReferral: async () => ({ lapsed: false }),
    confirmReferredBySeeker: async () => ({ confirmed: false }),
    lapseReferredTx: async () => ({ lapsed: false }),
    recordActivity: async () => undefined,
  });
  return a;
};

beforeEach(() => {
  mocks.getUserByOpenId.mockReset().mockResolvedValue(ACCOUNT);
  mocks.isSessionChainRevoked.mockReset().mockResolvedValue(false);
});

describe("BUG-8040: raw /api routes say 'could not check' with a retryable 503, never a false 401, when the session read fails", () => {
  it.each(["/api/notifications", "/api/credits/ledger", "/api/billing/receipts"])("%s answers 503 when the account read fails, and authorizes nothing", async path => {
    mocks.getUserByOpenId.mockRejectedValue(new Error(PRIVATE));
    const readCalls: number[] = [];
    const res = await request(app(readCalls)).get(path).set("Cookie", `app_session_id=${await cookie()}`);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: AUTH_TEMPORARILY_UNAVAILABLE_MSG, code: "auth_unavailable" });
    expect(res.headers["cache-control"]).toContain("no-store");
    expect(res.headers["retry-after"]).toBe("1");
    expect(readCalls).toEqual([]);
    expect(JSON.stringify(res.body)).not.toContain(PRIVATE);
  });

  it("a failed revocation read is the same 503, not 401", async () => {
    mocks.isSessionChainRevoked.mockRejectedValue(new Error("SESSION_REVOCATION_READ_FAILED"));
    const res = await request(app()).get("/api/notifications").set("Cookie", `app_session_id=${await cookie()}`);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: AUTH_TEMPORARILY_UNAVAILABLE_MSG, code: "auth_unavailable" });
  });

  it("a readable session still answers 200 and reads that account's own rows", async () => {
    const readCalls: number[] = [];
    const res = await request(app(readCalls)).get("/api/notifications").set("Cookie", `app_session_id=${await cookie()}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ notifications: [] });
    expect(readCalls).toEqual([7]);
  });

  it.each([
    ["no cookie", () => undefined],
    ["an expired cookie", () => cookie({ exp: Math.floor(Date.now() / 1000) - 10 })],
    ["a tampered cookie", async () => `${await cookie()}x`],
  ])("%s still answers the route's own 401 sentence", async (_label, make) => {
    const token = await make();
    const pending = request(app()).get("/api/notifications");
    const res = token ? await pending.set("Cookie", `app_session_id=${token}`) : await pending;
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: "Sign in to view your private updates" });
  });

  it("a suspended account still answers 401", async () => {
    mocks.getUserByOpenId.mockResolvedValue({ ...ACCOUNT, suspended: true });
    const res = await request(app()).get("/api/notifications").set("Cookie", `app_session_id=${await cookie()}`);
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: "Sign in to view your private updates" });
  });

  it("a revoked session chain still answers 401", async () => {
    mocks.isSessionChainRevoked.mockResolvedValue(true);
    const res = await request(app()).get("/api/notifications").set("Cookie", `app_session_id=${await cookie()}`);
    expect(res.status).toBe(401);
  });

  it("leaves every other answer alone on a marked request (only a 401 becomes the 503)", async () => {
    mocks.getUserByOpenId.mockRejectedValue(new Error(PRIVATE));
    const a = app();
    a.get("/api/probe-forbidden", async (req, res) => {
      await resolveDevIdentity(req);
      res.status(403).json({ error: "Not yours" });
    });
    a.get("/api/probe-true-401", async (req, res) => {
      await resolveDevIdentity(req);
      res.status(401).json({ error: "Sign in to continue" });
    });
    const cookieHeader = `app_session_id=${await cookie()}`;
    expect((await request(a).get("/api/probe-forbidden").set("Cookie", cookieHeader)).status).toBe(403);
    const converted = await request(a).get("/api/probe-true-401").set("Cookie", cookieHeader);
    expect(converted.status).toBe(503);
    expect(converted.body).toEqual({ error: AUTH_TEMPORARILY_UNAVAILABLE_MSG, code: "auth_unavailable" });
  });

  it("leaves the tRPC namespace to tRPC: a 401 under /api/trpc is never rewritten", async () => {
    mocks.getUserByOpenId.mockRejectedValue(new Error(PRIVATE));
    const a = app();
    a.get("/api/trpc/probe", async (req, res) => {
      await resolveDevIdentity(req);
      res.status(401).json({ error: "Please sign in to continue." });
    });
    const res = await request(a).get("/api/trpc/probe").set("Cookie", `app_session_id=${await cookie()}`);
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: "Please sign in to continue." });
  });

  it("the server mounts it on /api before the route registrars", () => {
    const src = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
    expect(src).toMatch(/app\.use\("\/api", uncheckedSession503\)/);
    expect(src.indexOf('app.use("/api", uncheckedSession503)')).toBeLessThan(src.indexOf("registerPrivateReferralRoutes(app"));
  });
});
