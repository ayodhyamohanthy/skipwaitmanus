// D-057-session-gate (§0 item 4, §0b.2; red first): the cookie identity carries
// the session's own claim and its session key, copied from the verified cookie.
import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ verifySession: vi.fn(), revokeSession: vi.fn(), revokeStepUps: vi.fn(), getUserByOpenId: vi.fn(), getDb: vi.fn(), capture: vi.fn() }));
vi.mock("./sdk", () => ({ SESSION_ACCESS_TTL_MS: 1, sdk: { verifySession: mocks.verifySession, revokeSession: mocks.revokeSession } }));
vi.mock("../referrerStepUp", () => ({ revokeReferrerStepUpsForSessionToken: mocks.revokeStepUps }));
vi.mock("../sentry", () => ({ captureServerError: mocks.capture }));
vi.mock("../db", () => ({ getUserByOpenId: mocks.getUserByOpenId, getDb: mocks.getDb }));
import type { Request } from "express";
import { registerDevAuthRoutes, resolveDevIdentity } from "./devAuth";

const req = (cookie: string) => ({ headers: { cookie } }) as unknown as Request;
const account = { id: 7, openId: "user_P", name: "P", email: "p@gmail.com", role: "user", suspended: false };
beforeEach(() => { Object.values(mocks).forEach(fn => fn.mockReset()); mocks.getUserByOpenId.mockResolvedValue(account); });

describe("development per-device logout", () => {
  const app = () => { const value = express(); registerDevAuthRoutes(value); return value; };

  it("revokes the presented cookie without revoking another device", async () => {
    const revoked = new Set<string>();
    mocks.revokeSession.mockImplementation(async (token: string | undefined) => { if (token) revoked.add(token); });
    mocks.verifySession.mockImplementation(async (token: string) => revoked.has(token) ? null : { openId: account.openId });
    const server = app();
    expect((await request(server).get("/api/dev-auth/session").set("Cookie", "app_session_id=device-B")).body.signedIn).toBe(true);
    const result = await request(server).post("/api/dev-auth/logout").set("Cookie", "app_session_id=device-A");
    expect(result.status).toBe(200);
    expect(result.body).toEqual({ signedIn: false });
    expect(mocks.revokeSession).toHaveBeenCalledExactlyOnceWith("device-A");
    expect(mocks.revokeStepUps).toHaveBeenCalledExactlyOnceWith("device-A");
    expect(mocks.revokeStepUps.mock.invocationCallOrder[0]).toBeLessThan(mocks.revokeSession.mock.invocationCallOrder[0]);
    expect((await request(server).get("/api/dev-auth/session").set("Cookie", "app_session_id=device-A")).body.signedIn).toBe(false);
    expect((await request(server).get("/api/dev-auth/session").set("Cookie", "app_session_id=device-B")).body.signedIn).toBe(true);
  });

  it("keeps the cookie after a failed revoke and completes a retry safely", async () => {
    mocks.revokeSession.mockRejectedValueOnce(new Error("SQL device-A private@example.com secret-token"));
    const server = app();
    const failed = await request(server).post("/api/dev-auth/logout").set("Cookie", "app_session_id=device-A");
    expect(failed.status).toBe(503);
    expect(failed.body).toEqual({ error: "Sign-out could not be completed. Please try again.", code: "sign_out_failed" });
    expect(failed.headers["set-cookie"]).toBeUndefined();
    expect(mocks.capture).toHaveBeenCalledWith(expect.objectContaining({ message: "SIGN_OUT_FAILED" }), { route: "/api/dev-auth/logout", code: "sign_out_failed" });
    expect(JSON.stringify([failed.body, mocks.capture.mock.calls])).not.toMatch(/SQL|device-A|private@|secret-token/);
    const retried = await request(server).post("/api/dev-auth/logout").set("Cookie", "app_session_id=device-A");
    expect(retried.status).toBe(200);
    expect(retried.body).toEqual({ signedIn: false });
    expect(retried.headers["set-cookie"]?.join(";")).toContain("app_session_id=;");
    expect(mocks.revokeSession.mock.calls).toEqual([["device-A"], ["device-A"]]);
    expect(mocks.revokeStepUps.mock.calls).toEqual([["device-A"], ["device-A"]]);
    expect(mocks.revokeStepUps.mock.invocationCallOrder[0]).toBeLessThan(mocks.revokeSession.mock.invocationCallOrder[0]);
  });

  it("keeps missing-cookie logout idempotent", async () => {
    const result = await request(app()).post("/api/dev-auth/logout");
    expect(result.status).toBe(200);
    expect(result.body).toEqual({ signedIn: false });
    expect(mocks.revokeSession).toHaveBeenCalledWith(undefined);
    expect(mocks.revokeStepUps).toHaveBeenCalledWith(undefined);
  });
});

describe("resolveDevIdentity session fields", () => {
  it("copies amr and the app session key from a code session cookie", async () => {
    mocks.verifySession.mockResolvedValue({ openId: "user_P", appId: "a", name: "", amr: "work_email_otp", ssid: "7c9e6679-7425-40de-944b-e07fc1f90ae7" });
    const identity = await resolveDevIdentity(req("app_session_id=t"));
    expect(identity).toMatchObject({ sessionAmr: "work_email_otp", sessionKey: "app:7c9e6679-7425-40de-944b-e07fc1f90ae7" });
  });

  it("projects the work-email alias credential for a code session on a canonical personal account", async () => {
    const credential = "a".repeat(64);
    mocks.verifySession.mockResolvedValue({ openId: "user_personal", appId: "a", name: "", amr: "work_email_otp", credentialOpenId: credential, ssid: "7c9e6679-7425-40de-944b-e07fc1f90ae7" });
    mocks.getUserByOpenId.mockResolvedValue({ ...account, openId: "user_personal" });
    const identity = await resolveDevIdentity(req("app_session_id=t"));
    expect(mocks.getUserByOpenId).toHaveBeenCalledWith("user_personal");
    expect(identity).toMatchObject({
      account: { id: 7, openId: "user_personal" },
      sessionOpenId: credential,
      sessionAmr: "work_email_otp",
      sessionKey: "app:7c9e6679-7425-40de-944b-e07fc1f90ae7",
    });
  });

  it("keys a cookie that carries a hosted sid by the WorkOS session", async () => {
    mocks.verifySession.mockResolvedValue({ openId: "user_P", appId: "a", name: "", sid: "session_S1", ssid: "7c9e6679-7425-40de-944b-e07fc1f90ae7" });
    const identity = await resolveDevIdentity(req("app_session_id=t"));
    expect(identity?.sessionKey).toBe("workos:session_S1");
    expect(identity?.sessionAmr).toBeUndefined();
  });

  it("has no session key for an old cookie with neither, and never derives one from the openId", async () => {
    mocks.verifySession.mockResolvedValue({ openId: "workemail_ref@acme.com", appId: "a", name: "" });
    mocks.getUserByOpenId.mockResolvedValue({ ...account, openId: "workemail_ref@acme.com" });
    const identity = await resolveDevIdentity(req("app_session_id=t"));
    expect(identity?.sessionKey).toBeUndefined();
    expect(identity?.sessionAmr).toBeUndefined();
  });
});

describe("AUTH-session-transient-503: an unavailable session store is not signed out", () => {
  it("propagates an unavailable session classification instead of returning undefined", async () => {
    const unavailable = Object.assign(new Error("SESSION_STORE_UNAVAILABLE"), { name: "SessionStoreUnavailableError", storeCode: "SESSION_ACCOUNT_UNAVAILABLE" });
    mocks.verifySession.mockRejectedValue(unavailable);
    await expect(resolveDevIdentity(req("app_session_id=t"))).rejects.toBe(unavailable);
  });

  it("classifies a failed account lookup after a verified session as unavailable", async () => {
    mocks.verifySession.mockResolvedValue({ openId: "user_P", appId: "a", name: "" });
    mocks.getUserByOpenId.mockRejectedValue(new Error("connection dropped secret-detail"));
    await expect(resolveDevIdentity(req("app_session_id=t"))).rejects.toMatchObject({
      name: "SessionStoreUnavailableError", message: "SESSION_STORE_UNAVAILABLE", storeCode: "SESSION_ACCOUNT_UNAVAILABLE",
    });
  });

  it("keeps no cookie and an invalid session as signed out", async () => {
    mocks.verifySession.mockResolvedValue(null);
    await expect(resolveDevIdentity(req("app_session_id=bad"))).resolves.toBeUndefined();
    mocks.verifySession.mockResolvedValue({ openId: "user_P", appId: "a", name: "" });
    mocks.getUserByOpenId.mockResolvedValue(undefined);
    await expect(resolveDevIdentity(req("app_session_id=t"))).resolves.toBeUndefined();
  });
});
