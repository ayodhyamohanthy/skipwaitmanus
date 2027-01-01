import express from "express";
import request from "supertest";
import { getTableColumns } from "drizzle-orm";
import type { MySqlTable } from "drizzle-orm/mysql-core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { canonicalPeople, identityEmailOwners, identityLinkAudits, users, verifiedLoginAliases } from "../../drizzle/schema";
import { createInMemoryDrizzle, type Row, type Seed } from "../inMemoryDrizzle.testkit";
const mocks = vi.hoisted(() => ({
  verifyCode: vi.fn(), checkCode: vi.fn(), sendCode: vi.fn(), getUserByOpenId: vi.fn(), upsertUser: vi.fn(), resolveLoginIdentity: vi.fn(), getVerifiedWorkEmailAccess: vi.fn(), saveVerifiedWorkEmail: vi.fn(), createSessionToken: vi.fn(), revokeSession: vi.fn(), verifySession: vi.fn(), recordAuthEvent: vi.fn(), revokeStepUps: vi.fn(), capture: vi.fn(), getDb: vi.fn(),
}));
vi.mock("../sentry", () => ({ captureServerError: mocks.capture }));
vi.mock("../authEvents", () => ({ recordAuthEvent: mocks.recordAuthEvent }));
vi.mock("../referrerStepUp", () => ({ revokeReferrerStepUpsForSessionToken: mocks.revokeStepUps }));
vi.mock("../workEmailOtp", () => ({ workEmailOtpService: { verifyCode: mocks.verifyCode, checkCode: mocks.checkCode, sendCode: mocks.sendCode } }));
/** The typed check answers from the boolean mock, so each test still sets only verifyCode. */
const checkFromVerify = () => mocks.checkCode.mockImplementation(async (...args: unknown[]) => ((await mocks.verifyCode(...args)) ? { status: "ok" } : { status: "wrong" }));
vi.mock("../db", () => ({ isWorkEmailDomain: () => true, getUserByOpenId: mocks.getUserByOpenId, upsertUser: mocks.upsertUser, resolveLoginIdentity: mocks.resolveLoginIdentity, getVerifiedWorkEmailAccess: mocks.getVerifiedWorkEmailAccess, saveVerifiedWorkEmail: mocks.saveVerifiedWorkEmail, getDb: mocks.getDb }));
vi.mock("./sdk", () => ({ SESSION_ACCESS_TTL_MS: 30 * 24 * 60 * 60_000, sdk: { createSessionToken: mocks.createSessionToken, revokeSession: mocks.revokeSession, verifySession: mocks.verifySession } }));
vi.mock("./cookies", () => ({ getSessionCookieOptions: () => ({ httpOnly: true, sameSite: "lax", secure: false, path: "/" }) }));
import { registerReferrerOtpLoginRoutes } from "./otpLogin";

function app() { const value = express(); value.use(express.json()); registerReferrerOtpLoginRoutes(value); return value; }
describe("referrer OTP login completion", () => {
  beforeEach(() => { Object.values(mocks).forEach(mock => mock.mockReset()); checkFromVerify(); mocks.verifyCode.mockResolvedValue(true); mocks.resolveLoginIdentity.mockResolvedValue({ id: 7, openId: "workemail_employee@acme.com", name: "Employee", role: "user", suspended: false }); mocks.getVerifiedWorkEmailAccess.mockResolvedValue(undefined); mocks.saveVerifiedWorkEmail.mockResolvedValue(undefined); mocks.createSessionToken.mockResolvedValue("signed-session"); });
  it("turns the newest valid code into a provisioned account, profile, and session cookie", async () => {
    const response = await request(app()).post("/api/auth/otp/verify").send({ email: "employee@acme.com", code: "123456" });
    expect(response.status).toBe(200); expect(response.body).toMatchObject({ signedIn: true, email: "employee@acme.com" });
    expect(mocks.resolveLoginIdentity).toHaveBeenCalledWith(expect.objectContaining({ provider: "work_email_otp", subject: "employee@acme.com", openId: "workemail_employee@acme.com", emailVerified: true }));
    expect(mocks.saveVerifiedWorkEmail).toHaveBeenCalledWith(7, "employee@acme.com");
    expect(response.headers["set-cookie"]?.join(";")).toContain("app_session_id=signed-session");
  });
  // P0-referrer-exposure: the part before the @ plus the company rebuilds the work
  // email, and a referrer's identity stays hidden until they accept an ask.
  it("never stores the work email's local part as a new account's display name", async () => {
    const response = await request(app()).post("/api/auth/otp/verify").send({ email: "zoya.quill@quasar-ledgers.com", code: "123456" });
    expect(response.status).toBe(200);
    expect(mocks.resolveLoginIdentity).toHaveBeenCalledWith(expect.objectContaining({ subject: "zoya.quill@quasar-ledgers.com", name: null }));
  });
  it("fails before provisioning when the code is invalid", async () => { mocks.verifyCode.mockResolvedValue(false); const response = await request(app()).post("/api/auth/otp/verify").send({ email: "employee@acme.com", code: "000000" }); expect(response.status).toBe(400); expect(mocks.resolveLoginIdentity).not.toHaveBeenCalled(); });
  it("still issues a session when profile enrollment needs asynchronous repair", async () => {
  mocks.saveVerifiedWorkEmail.mockRejectedValue(new Error("profile schema drift"));
  const response = await request(app()).post("/api/auth/otp/verify").send({ email: "employee@acme.com", code: "123456" });
    expect(response.status).toBe(200); expect(response.headers["set-cookie"]?.join(";")).toContain("app_session_id=signed-session");
  });
  it("does not mutate or issue a session for a suspended OTP identity", async () => {
    const existing = { id: 7, openId: "workemail_employee@acme.com", name: "Employee", role: "user", suspended: true };
    mocks.resolveLoginIdentity.mockRejectedValue(new Error("ACCOUNT_NOT_ACTIVE"));
    const response = await request(app()).post("/api/auth/otp/verify").send({ email: "employee@acme.com", code: "123456" });
    expect(response.status).toBe(403); expect(response.body).toEqual({ error: "We could not complete sign-in." });
    expect(mocks.resolveLoginIdentity).toHaveBeenCalledOnce(); expect(mocks.saveVerifiedWorkEmail).not.toHaveBeenCalled(); expect(mocks.createSessionToken).not.toHaveBeenCalled();
    expect(response.headers["set-cookie"]).toBeUndefined();
  });
  it("mints the code session for the canonical account and carries the work-email alias as its credential", async () => {
    mocks.resolveLoginIdentity.mockResolvedValue({ id: 7, openId: "workos_user_personal", name: "Employee", role: "user", suspended: false });
    const response = await request(app()).post("/api/auth/otp/verify").send({ email: "employee@acme.com", code: "123456" });
    expect(response.status).toBe(200);
    expect(mocks.createSessionToken).toHaveBeenCalledExactlyOnceWith("workos_user_personal", {
      name: "Employee", amr: "work_email_otp", credentialOpenId: "workemail_employee@acme.com",
    });
    expect(response.headers["set-cookie"]?.join(";")).toContain("app_session_id=signed-session");
  });
  it("carries the exact opaque work-email alias openId as the session credential", async () => {
    const opaque = "a".repeat(64);
    const liveAlias = { openId: opaque, canonicalPersonId: 3, canonicalUserId: 7, retiredAt: null, retiredEmploymentVersion: null, retirementReason: null };
    mocks.getDb.mockResolvedValue({ select: () => ({ from: () => ({ where: () => ({ limit: async () => [liveAlias] }) }) }) });
    mocks.resolveLoginIdentity.mockResolvedValue({ id: 7, canonicalPersonId: 3, openId: "workos_user_personal", name: "Employee", role: "user", suspended: false });
    const response = await request(app()).post("/api/auth/otp/verify").send({ email: "employee@acme.com", code: "123456" });
    expect(response.status).toBe(200);
    expect(mocks.createSessionToken).toHaveBeenCalledExactlyOnceWith("workos_user_personal", {
      name: "Employee", amr: "work_email_otp", credentialOpenId: opaque,
    });
  });
  it.each([
    ["retired", { retiredAt: new Date("2026-12-10T00:00:00.000Z"), retiredEmploymentVersion: 1, retirementReason: "moved" }],
    ["incompletely retired", { retiredAt: null, retiredEmploymentVersion: 1, retirementReason: null }],
  ])("refuses an %s work alias neutrally before resolver, profile or session work", async (_label, retirement) => {
    mocks.getDb.mockResolvedValue({ select: () => ({ from: () => ({ where: () => ({ limit: async () => [{
      openId: "a".repeat(64), canonicalPersonId: 3, canonicalUserId: 7, ...retirement,
    }] }) }) }) });
    const response = await request(app()).post("/api/auth/otp/verify").send({ email: "employee@acme.com", code: "123456" });
    expect(response.status).toBe(403); expect(response.body).toEqual({ error: "We could not complete sign-in." });
    expect(mocks.resolveLoginIdentity).not.toHaveBeenCalled();
    expect(mocks.saveVerifiedWorkEmail).not.toHaveBeenCalled(); expect(mocks.createSessionToken).not.toHaveBeenCalled();
    expect(response.headers["set-cookie"]).toBeUndefined();
    expect(mocks.recordAuthEvent).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      action: "auth.work_email_code_verified", outcome: "denied", reason: "retired",
    }));
  });
  it("refuses an alias owned by a different canonical account without issuing a mismatched credential", async () => {
    mocks.getDb.mockResolvedValue({ select: () => ({ from: () => ({ where: () => ({ limit: async () => [{
      openId: "a".repeat(64), canonicalPersonId: 3, canonicalUserId: 99, retiredAt: null, retiredEmploymentVersion: null, retirementReason: null,
    }] }) }) }) });
    const response = await request(app()).post("/api/auth/otp/verify").send({ email: "employee@acme.com", code: "123456" });
    expect(response.status).toBe(403); expect(response.body).toEqual({ error: "We could not complete sign-in." });
    expect(mocks.saveVerifiedWorkEmail).not.toHaveBeenCalled(); expect(mocks.createSessionToken).not.toHaveBeenCalled();
    expect(response.headers["set-cookie"]).toBeUndefined();
  });
  it("refuses a retired work credential neutrally without mutating the account or issuing a session", async () => {
    mocks.resolveLoginIdentity.mockRejectedValue(new Error("ACCOUNT_NOT_ACTIVE"));
    const response = await request(app()).post("/api/auth/otp/verify").send({ email: "employee@acme.com", code: "123456" });
    expect(response.status).toBe(403); expect(response.body).toEqual({ error: "We could not complete sign-in." });
    expect(mocks.saveVerifiedWorkEmail).not.toHaveBeenCalled(); expect(mocks.createSessionToken).not.toHaveBeenCalled();
    expect(response.headers["set-cookie"]).toBeUndefined();
  });
  it("refuses an alias collision or recycled inbox neutrally with the same answer", async () => {
    mocks.resolveLoginIdentity.mockRejectedValue(new Error("IDENTITY_REVIEW_REQUIRED"));
    const response = await request(app()).post("/api/auth/otp/verify").send({ email: "employee@acme.com", code: "123456" });
    expect(response.status).toBe(403); expect(response.body).toEqual({ error: "We could not complete sign-in." });
    expect(mocks.saveVerifiedWorkEmail).not.toHaveBeenCalled(); expect(mocks.createSessionToken).not.toHaveBeenCalled();
    expect(response.headers["set-cookie"]).toBeUndefined();
    expect(mocks.recordAuthEvent).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ action: "auth.work_email_code_verified", outcome: "denied", reason: "account_review" }));
  });
  it("fails closed if suspension or session revocation races issuance", async () => {
    const existing = { id: 7, openId: "workemail_employee@acme.com", name: "Employee", role: "user", suspended: false };
    mocks.resolveLoginIdentity.mockResolvedValue(existing); mocks.createSessionToken.mockRejectedValue(new Error("ACCOUNT_NOT_ACTIVE"));
    const response = await request(app()).post("/api/auth/otp/verify").send({ email: "employee@acme.com", code: "123456" });
    expect(response.status).toBe(403); expect(response.headers["set-cookie"]).toBeUndefined();
  });
});

describe("referrer OTP per-device logout", () => {
  beforeEach(() => {
    Object.values(mocks).forEach(mock => mock.mockReset());
    mocks.verifySession.mockImplementation(async (token: string | undefined) => token === "device-A" ? { openId: "workemail_employee@acme.com", ssid: "chain-A" } : null);
    mocks.getUserByOpenId.mockResolvedValue({ id: 7 });
  });

  it("revokes only the cookie presented, after its step-up and before the success event", async () => {
    const response = await request(app()).post("/api/auth/otp/logout").set("Cookie", "app_session_id=device-A");
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ signedOut: true });
    expect(mocks.revokeSession).toHaveBeenCalledExactlyOnceWith("device-A");
    expect(mocks.revokeStepUps).toHaveBeenCalledExactlyOnceWith("device-A");
    expect(mocks.revokeStepUps.mock.invocationCallOrder[0]).toBeLessThan(mocks.revokeSession.mock.invocationCallOrder[0]);
    expect(mocks.recordAuthEvent.mock.invocationCallOrder[0]).toBeGreaterThan(mocks.revokeSession.mock.invocationCallOrder[0]);
    expect(response.headers["set-cookie"]?.join(";")).toContain("app_session_id=;");
  });

  it("retains cookies and reports a safe retry when durable revocation fails", async () => {
    mocks.revokeSession.mockRejectedValueOnce(new Error("SQL device-A employee@acme.com secret-token"));
    const server = app();
    const failed = await request(server).post("/api/auth/otp/logout").set("Cookie", "app_session_id=device-A");
    expect(failed.status).toBe(503);
    expect(failed.body).toEqual({ error: "Sign-out could not be completed. Please try again.", code: "sign_out_failed" });
    expect(failed.headers["set-cookie"]).toBeUndefined();
    expect(mocks.recordAuthEvent).not.toHaveBeenCalled();
    expect(mocks.capture).toHaveBeenCalledWith(expect.objectContaining({ message: "SIGN_OUT_FAILED" }), { route: "/api/auth/otp/logout", code: "sign_out_failed" });
    expect(JSON.stringify([failed.body, mocks.capture.mock.calls])).not.toMatch(/SQL|device-A|employee@|secret-token/);
    const retried = await request(server).post("/api/auth/otp/logout").set("Cookie", "app_session_id=device-A");
    expect(retried.status).toBe(200);
    expect(retried.body).toEqual({ signedOut: true });
    expect(mocks.revokeSession.mock.calls).toEqual([["device-A"], ["device-A"]]);
    expect(mocks.recordAuthEvent).toHaveBeenCalledTimes(1);
  });

  it("limits sign-out to the same per-network allowance before any step-up or session work", async () => {
    // A fresh minute, so earlier tests in this file do not count against this network.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 120_000);
    try {
      const server = app();
      for (let call = 0; call < 60; call += 1) expect((await request(server).post("/api/auth/otp/logout")).status).toBe(200);
      mocks.revokeSession.mockClear(); mocks.revokeStepUps.mockClear(); mocks.verifySession.mockClear();
      const limited = await request(server).post("/api/auth/otp/logout").set("Cookie", "app_session_id=device-A");
      expect(limited.status).toBe(429);
      expect(limited.headers["cache-control"]).toBe("no-store");
      expect(limited.body).toEqual({ error: "Too many sign-out attempts from this network. Wait a minute and try again.", code: "sign_out_rate_limited" });
      expect(limited.headers["set-cookie"]).toBeUndefined();
      expect(mocks.revokeStepUps).not.toHaveBeenCalled();
      expect(mocks.revokeSession).not.toHaveBeenCalled();
      expect(mocks.verifySession).not.toHaveBeenCalled();
      vi.setSystemTime(Date.now() + 61_000);
      expect((await request(server).post("/api/auth/otp/logout").set("Cookie", "app_session_id=device-A")).status).toBe(200);
    } finally { vi.useRealTimers(); }
  });

  it("keeps no-cookie logout idempotent without writing a success event", async () => {
    const response = await request(app()).post("/api/auth/otp/logout");
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ signedOut: true });
    expect(mocks.revokeSession).toHaveBeenCalledWith(undefined);
    expect(mocks.recordAuthEvent).not.toHaveBeenCalled();
  });
});

// ADMIN-activity-log (D-393): every work-email code send, verify and sign-out leaves one auth row, with no code in it.
describe("referrer OTP sign-in events", () => {
  beforeEach(() => { Object.values(mocks).forEach(mock => mock.mockReset()); checkFromVerify(); mocks.verifyCode.mockResolvedValue(true); mocks.resolveLoginIdentity.mockResolvedValue({ id: 7, openId: "workemail_employee@acme.com", name: null, role: "user", suspended: false }); mocks.getVerifiedWorkEmailAccess.mockResolvedValue({ workEmailDomain: "acme.com" }); mocks.createSessionToken.mockResolvedValue("signed-session"); });
  const events = () => mocks.recordAuthEvent.mock.calls.map(call => call[1]);
  it("records a verified code as a referrer sign-in for that account and company", async () => {
    await request(app()).post("/api/auth/otp/verify").send({ email: "employee@acme.com", code: "123456" });
    expect(events()).toEqual([{ action: "auth.work_email_code_verified", outcome: "success", email: "employee@acme.com", method: "work_email_code", plane: "referrer", companyDomain: "acme.com", userId: 7 }]);
  });
  it("records a wrong code as a failure and never the code itself", async () => {
    mocks.verifyCode.mockResolvedValue(false);
    await request(app()).post("/api/auth/otp/verify").send({ email: "employee@acme.com", code: "654321" });
    expect(events()).toEqual([expect.objectContaining({ action: "auth.work_email_code_verified", outcome: "failure", reason: "wrong_code" })]);
    expect(JSON.stringify(events())).not.toContain("654321");
  });
  it("records a suspended account as denied", async () => {
    mocks.resolveLoginIdentity.mockRejectedValue(new Error("ACCOUNT_NOT_ACTIVE"));
    await request(app()).post("/api/auth/otp/verify").send({ email: "employee@acme.com", code: "123456" });
    expect(events()).toEqual([expect.objectContaining({ outcome: "denied", reason: "suspended" })]);
  });
  it("records a sent code, and a rate-limited send as denied", async () => {
    mocks.sendCode.mockResolvedValueOnce({ sent: true }).mockResolvedValueOnce({ sent: false, reason: "rate_limited", retryAfterSeconds: 30 });
    await request(app()).post("/api/auth/otp/send").send({ email: "employee@acme.com" });
    await request(app()).post("/api/auth/otp/send").send({ email: "employee@acme.com" });
    expect(events()).toEqual([
      expect.objectContaining({ action: "auth.work_email_code_sent", outcome: "success", companyDomain: "acme.com" }),
      expect.objectContaining({ action: "auth.work_email_code_sent", outcome: "denied", reason: "rate_limited" }),
    ]);
  });
  it("records a sign-out for the account whose session it was", async () => {
    mocks.verifySession.mockResolvedValue({ openId: "workemail_employee@acme.com" });
    mocks.getUserByOpenId.mockResolvedValue({ id: 7 });
    await request(app()).post("/api/auth/otp/logout").set("Cookie", "app_session_id=signed-session").send();
    expect(events()).toEqual([{ action: "auth.sign_out", outcome: "success", userId: 7, method: "work_email_code", plane: "referrer" }]);
  });
});

// P0-email-code-server (D-491): every per-IP code limit read the container's socket address, so the whole site
// shared five code emails per ten minutes. The Worker writes each visitor's CF-Connecting-IP as X-Forwarded-For.
describe("referrer code limits per real visitor (P0-email-code-server)", () => {
  beforeEach(() => { Object.values(mocks).forEach(mock => mock.mockReset()); checkFromVerify(); mocks.verifyCode.mockResolvedValue(true); mocks.resolveLoginIdentity.mockResolvedValue({ id: 7, openId: "workemail_employee@acme.com", name: null, role: "user", suspended: false }); mocks.getVerifiedWorkEmailAccess.mockResolvedValue({ workEmailDomain: "acme.com" }); mocks.createSessionToken.mockResolvedValue("signed-session"); });
  const proxied = () => { const value = express(); value.set("trust proxy", true); value.use(express.json()); registerReferrerOtpLoginRoutes(value); return value; };

  it("six people behind one container each get their code: five per ten minutes is per visitor, not site-wide", async () => {
    const perIp = new Map<string, number>();
    mocks.sendCode.mockImplementation(async (_email: string, context: { ip?: string }) => {
      const key = context.ip ?? "unknown"; const used = (perIp.get(key) ?? 0) + 1; perIp.set(key, used);
      return used > 5 ? { sent: false, reason: "rate_limited", retryAfterSeconds: 540 } : { sent: true, reason: "sent" };
    });
    const server = proxied();
    const statuses: number[] = [];
    for (let person = 1; person <= 6; person += 1) {
      const response = await request(server).post("/api/auth/otp/send").set("X-Forwarded-For", `198.51.100.${person}`).send({ email: `person${person}@acme.com` });
      statuses.push(response.status);
    }
    expect(statuses).toEqual([200, 200, 200, 200, 200, 200]);
    expect(mocks.sendCode.mock.calls.map(call => (call[1] as { ip?: string }).ip)).toEqual(["198.51.100.1", "198.51.100.2", "198.51.100.3", "198.51.100.4", "198.51.100.5", "198.51.100.6"]);
  });

  it("checks a code against the visitor's own address", async () => {
    await request(proxied()).post("/api/auth/otp/verify").set("X-Forwarded-For", "203.0.113.44").send({ email: "employee@acme.com", code: "123456" });
    expect(mocks.checkCode).toHaveBeenCalledWith("employee@acme.com", "123456", expect.objectContaining({ ip: "203.0.113.44" }));
  });

  it("a rate-limited check answers 429 with its wait in plain words, never 'wrong code', and records no wrong code", async () => {
    mocks.checkCode.mockResolvedValue({ status: "rate_limited", retryAfterSeconds: 42 });
    const response = await request(proxied()).post("/api/auth/otp/verify").send({ email: "employee@acme.com", code: "123456" });
    expect(response.status).toBe(429);
    expect(response.headers["retry-after"]).toBe("42");
    expect(response.body).toEqual({ error: "Too many tries. Wait 42 seconds, then enter the code again.", retryAfterSeconds: 42 });
    expect(mocks.resolveLoginIdentity).not.toHaveBeenCalled();
    expect(mocks.recordAuthEvent.mock.calls.map(call => call[1])).toEqual([expect.objectContaining({ action: "auth.work_email_code_verified", outcome: "denied", reason: "rate_limited" })]);
  });

  it("a locked address answers 429 with the time it ends", async () => {
    const lockedUntil = new Date(Date.now() + 600_000);
    mocks.checkCode.mockResolvedValue({ status: "locked", retryAfterSeconds: 600, lockedUntil });
    const response = await request(proxied()).post("/api/auth/otp/verify").send({ email: "employee@acme.com", code: "123456" });
    expect(response.status).toBe(429);
    expect(response.headers["retry-after"]).toBe("600");
    expect(response.body).toEqual({ error: "Too many tries. Try again later.", retryAfterSeconds: 600, lockedUntil: lockedUntil.toISOString() });
  });
});

// REFER-signin-email-link-return (D-10000000000000000000): the referrer send route carries a validated
// same-site returnTo to the OTP service so the emailed one-click link returns to the waiting request.
describe("referrer OTP send returnTo", () => {
  beforeEach(() => {
    Object.values(mocks).forEach(mock => mock.mockReset());
    mocks.sendCode.mockResolvedValue({ sent: true, reason: "sent" });
  });

  it("passes a safe same-site returnTo to sendCode on the referrer plane", async () => {
    const response = await request(app()).post("/api/auth/otp/send").send({ email: "employee@acme.com", returnTo: "/referrer?request=9" });
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ sent: true });
    expect(mocks.sendCode).toHaveBeenCalledWith("employee@acme.com", expect.objectContaining({ plane: "r", returnTo: "/referrer?request=9" }));
  });

  it.each(["https://evil.example/x", "//evil.example/x", "/sign-in", "/pricing", "/api/auth/workos/sign-in"])(
    "ignores an unsafe returnTo %s and still sends the code", async returnTo => {
      const response = await request(app()).post("/api/auth/otp/send").send({ email: "employee@acme.com", returnTo });
      expect(response.status).toBe(200);
      expect(response.body).toEqual({ sent: true });
      expect(mocks.sendCode).toHaveBeenCalledOnce();
      expect(mocks.sendCode.mock.calls[0][1]).not.toHaveProperty("returnTo");
    });
});

// D-057 step 5: a proved work-email alias attaches to the existing canonical person, the code session is minted
// for that account, and the retired credential is refused neutrally. This drives the route against the real resolver.
describe("referrer OTP with the real identity resolver (in-memory fixture)", () => {
  const full = (table: MySqlTable, values: Row): Row => ({
    ...Object.fromEntries(Object.keys(getTableColumns(table)).map(key => [key, null])), ...values,
  });
  const now = new Date("2026-12-17T00:00:00.000Z");
  const email = "employee@newco.test";
  const seedWith = (aliases: Row[] = []): Seed => [
    [canonicalPeople, [full(canonicalPeople, { id: 3, normalizedVerifiedEmail: "person@example.test", suspended: false, reviewReason: null, sessionsValidAfter: now })]],
    [users, [full(users, { id: 9, canonicalPersonId: 3, openId: "workos_user_personal", email: "person@example.test", role: "user", suspended: false, sessionsValidAfter: now })]],
    [identityEmailOwners, [full(identityEmailOwners, { normalizedVerifiedEmail: email, canonicalPersonId: 3, canonicalUserId: 9, createdAt: now })]],
    [verifiedLoginAliases, aliases],
    [identityLinkAudits, []],
  ];
  it("attaches the newly proved work-email alias to the canonical person, mints its account session, and refuses the retired credential", async () => {
    vi.resetModules();
    mocks.verifyCode.mockReset().mockResolvedValue(true);
    checkFromVerify();
    mocks.recordAuthEvent.mockReset();
    mocks.createSessionToken.mockReset().mockResolvedValue("signed-session");
    const fixture = createInMemoryDrizzle(seedWith());
    vi.doMock("drizzle-orm/mysql2", () => ({ drizzle: () => fixture.db }));
    vi.doMock("mysql2/promise", () => ({ createPool: async () => ({}) }));
    vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
    vi.doUnmock("../db");
    try {
      const { registerReferrerOtpLoginRoutes: registerReal } = await import("./otpLogin");
      const realApp = express(); realApp.use(express.json()); registerReal(realApp);
      const response = await request(realApp).post("/api/auth/otp/verify").send({ email, code: "123456" });
      expect(response.status).toBe(200);
      expect(mocks.createSessionToken).toHaveBeenCalledExactlyOnceWith("workos_user_personal", expect.objectContaining({
        amr: "work_email_otp", credentialOpenId: `workemail_${email}`,
      }));
      expect(fixture.rows(users)).toHaveLength(1);
      expect(fixture.rows(verifiedLoginAliases)).toContainEqual(expect.objectContaining({
        provider: "work_email_otp", subject: email, canonicalPersonId: 3, canonicalUserId: 9,
      }));
      expect(fixture.rows(identityLinkAudits)).toContainEqual(expect.objectContaining({
        canonicalUserId: 9, provider: "work_email_otp", action: "verified_alias_linked",
      }));

      mocks.createSessionToken.mockClear();
      fixture.reset(seedWith([full(verifiedLoginAliases, {
        id: 51, provider: "work_email_otp", subject: email, openId: "a".repeat(64), canonicalPersonId: 3, canonicalUserId: 9,
        normalizedVerifiedEmail: email, verifiedAt: now, createdAt: now, retiredAt: now, retiredEmploymentVersion: 1, retirementReason: "moved",
      })]));
      const retired = await request(realApp).post("/api/auth/otp/verify").send({ email, code: "123456" });
      expect(retired.status).toBe(403); expect(retired.body).toEqual({ error: "We could not complete sign-in." });
      expect(mocks.createSessionToken).not.toHaveBeenCalled();
      expect(fixture.rows(users)).toHaveLength(1);
    } finally {
      vi.unstubAllEnvs();
      vi.doUnmock("drizzle-orm/mysql2");
      vi.doUnmock("mysql2/promise");
    }
  });
});
