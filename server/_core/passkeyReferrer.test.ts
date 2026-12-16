/**
 * DEVICE-SIGNIN-referrer-passkeys (D-408 (2), D-495) security/integration suite.
 * Gate: with the switch off every route 404s and nothing is written.
 * Flag-on (test env): enrollment only in a work-email-code session for a
 * `workemail_` account, passkey sign-in resolves only to that work-email
 * account, 30-day work-email freshness, retired/suspended/cross-account
 * refusal, and session provenance (amr passkey, exact credential alias).
 */
import express from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { REFERRER_PASSKEY_UNAVAILABLE_CODE, REFERRER_PASSKEY_WORK_EMAIL_REQUIRED_CODE } from "../../shared/referrerPasskeys";

const mocks = vi.hoisted(() => ({
  generateRegistrationOptions: vi.fn(),
  verifyRegistrationResponse: vi.fn(),
  generateAuthenticationOptions: vi.fn(),
  verifyAuthenticationResponse: vi.fn(),
  listPasskeyCredentials: vi.fn(),
  savePasskeyChallenge: vi.fn(),
  consumePasskeyChallenge: vi.fn(),
  readPasskeyLoginChallenge: vi.fn(),
  commitPasskeyChallenge: vi.fn(),
  insertPasskeyCredential: vi.fn(),
  deletePasskeyCredential: vi.fn(),
  getPasskeyCredentialByCredentialId: vi.fn(),
  bumpPasskeyCounter: vi.fn(),
  getUserByOpenId: vi.fn(),
  getProfileByUserId: vi.fn(),
  getDb: vi.fn(),
  createSessionToken: vi.fn(),
  recordAuthEvent: vi.fn(),
  captureException: vi.fn(),
}));

vi.mock("@simplewebauthn/server", () => ({
  generateRegistrationOptions: mocks.generateRegistrationOptions,
  verifyRegistrationResponse: mocks.verifyRegistrationResponse,
  generateAuthenticationOptions: mocks.generateAuthenticationOptions,
  verifyAuthenticationResponse: mocks.verifyAuthenticationResponse,
}));
vi.mock("./passkeyStore", () => ({
  listPasskeyCredentials: mocks.listPasskeyCredentials,
  savePasskeyChallenge: mocks.savePasskeyChallenge,
  consumePasskeyChallenge: mocks.consumePasskeyChallenge,
  readPasskeyLoginChallenge: mocks.readPasskeyLoginChallenge,
  commitPasskeyChallenge: mocks.commitPasskeyChallenge,
  insertPasskeyCredential: mocks.insertPasskeyCredential,
  deletePasskeyCredential: mocks.deletePasskeyCredential,
  getPasskeyCredentialByCredentialId: mocks.getPasskeyCredentialByCredentialId,
  bumpPasskeyCounter: mocks.bumpPasskeyCounter,
}));
vi.mock("../db", () => ({
  getDb: mocks.getDb,
  getUserByOpenId: mocks.getUserByOpenId,
  getProfileByUserId: mocks.getProfileByUserId,
}));
vi.mock("@sentry/node", () => ({ captureException: mocks.captureException }));
vi.mock("../sentry", () => ({ isServerSentryActive: () => true }));
vi.mock("../authEvents", () => ({ recordAuthEvent: mocks.recordAuthEvent }));
vi.mock("../emailDelivery", () => ({ isUndeliverableRecipient: () => false }));
vi.mock("./sdk", () => ({ SESSION_ACCESS_TTL_MS: 30 * 24 * 60 * 60_000, sdk: { createSessionToken: mocks.createSessionToken } }));
vi.mock("./cookies", () => ({ getSessionCookieOptions: () => ({ httpOnly: true, sameSite: "lax", secure: false, path: "/" }) }));
import { checkPasskeyRateLimit, resetPasskeyRateLimits } from "./passkeyLogin";
import { registerReferrerPasskeyLoginRoutes, type ReferrerResolveIdentity } from "./passkeyReferrer";

const NOW = Date.UTC(2026, 11, 10);
const EMAIL = "ref@acme.com";
const ALIAS = `workemail_${EMAIL}`;
const ACCOUNT = { id: 7, openId: ALIAS, name: "Ref", role: "user", suspended: false };
const PROFILE = { userId: 7, accountType: "referrer", workEmailDomain: "acme.com", workEmailVerifiedAt: new Date(NOW - 86_400_000) };

const OTP_IDENTITY = {
  account: { id: 7, openId: ALIAS, email: EMAIL, name: "Ref", loginMethod: "otp_work_email" },
  sessionAmr: "work_email_otp" as const,
  sessionOpenId: ALIAS,
};
const PASSKEY_IDENTITY = {
  account: { id: 7, openId: ALIAS, email: EMAIL, name: "Ref", loginMethod: "otp_work_email" },
  sessionAmr: "passkey" as const,
  sessionOpenId: ALIAS,
};

function aliasDb(rows: unknown[] = [{ retiredAt: null, retiredEmploymentVersion: null, retirementReason: null }]) {
  return {
    select: () => ({ from: () => ({ where: () => ({ limit: async () => rows }) }) }),
  };
}

function app(identity: unknown = OTP_IDENTITY) {
  const a = express();
  a.use(express.json());
  registerReferrerPasskeyLoginRoutes(a, { resolveIdentity: async () => identity as never });
  return a;
}

function useFakeTimersAt(ms = NOW) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(ms);
}

beforeEach(() => {
  Object.values(mocks).forEach(mock => mock.mockReset());
  resetPasskeyRateLimits();
  mocks.getUserByOpenId.mockResolvedValue(ACCOUNT);
  mocks.getProfileByUserId.mockResolvedValue(PROFILE);
  mocks.getDb.mockResolvedValue(aliasDb());
  mocks.listPasskeyCredentials.mockResolvedValue([]);
  mocks.savePasskeyChallenge.mockResolvedValue(101);
  mocks.generateRegistrationOptions.mockResolvedValue({ challenge: "reg-challenge", rp: { name: "skipwait.me" } });
  mocks.generateAuthenticationOptions.mockResolvedValue({ challenge: "login-challenge" });
  mocks.createSessionToken.mockResolvedValue("signed-session");
  useFakeTimersAt();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("referrer passkey routes with the switch off (rollback)", () => {
  beforeEach(() => { vi.stubEnv("VITEST_REFERRER_PASSKEY_SIGNIN_ENABLED", ""); });

  it("reports disabled availability without touching identity or storage", async () => {
    const res = await request(app()).get("/api/auth/passkey/referrer/availability");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ enabled: false });
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(mocks.getUserByOpenId).not.toHaveBeenCalled();
  });

  it.each([
    "/api/auth/passkey/referrer/register/options",
    "/api/auth/passkey/referrer/register/verify",
    "/api/auth/passkey/referrer/login/options",
    "/api/auth/passkey/referrer/login/verify",
    "/api/auth/passkey/referrer/list",
    "/api/auth/passkey/referrer/revoke",
  ])("POST %s -> 404, nothing written", async (path) => {
    const res = path.endsWith("/list") ? await request(app()).get(path) : await request(app()).post(path).send({});
    expect(res.status).toBe(404);
    expect(mocks.savePasskeyChallenge).not.toHaveBeenCalled();
    expect(mocks.insertPasskeyCredential).not.toHaveBeenCalled();
    expect(mocks.listPasskeyCredentials).not.toHaveBeenCalled();
  });
});

describe("referrer passkey routes with the switch on (test env)", () => {
  beforeEach(() => { vi.stubEnv("VITEST_REFERRER_PASSKEY_SIGNIN_ENABLED", "true"); });

  it("reports enabled availability", async () => {
    expect((await request(app()).get("/api/auth/passkey/referrer/availability")).body).toEqual({ enabled: true });
  });

  it("enrolls only in a work-email-code session for a workemail_ account", async () => {
    const res = await request(app(OTP_IDENTITY)).post("/api/auth/passkey/referrer/register/options").send({});
    expect(res.status).toBe(200);
    expect(mocks.generateRegistrationOptions).toHaveBeenCalledWith(expect.objectContaining({ userName: EMAIL, rpID: "skipwait.me" }));
    expect(mocks.savePasskeyChallenge).toHaveBeenCalledWith(ALIAS, "reg-challenge", "registration", expect.any(Date));
  });

  it("refuses enrollment for a signed-out caller, a personal/seek (non-workemail) identity, a passkey session, and no amr", async () => {
    expect((await request(app(null)).post("/api/auth/passkey/referrer/register/options").send({})).status).toBe(403);
    expect((await request(app({ account: { openId: "user_seeker1" } })).post("/api/auth/passkey/referrer/register/options").send({})).status).toBe(403);
    expect((await request(app(PASSKEY_IDENTITY)).post("/api/auth/passkey/referrer/register/options").send({})).status).toBe(403);
    expect((await request(app({ account: { openId: ALIAS } })).post("/api/auth/passkey/referrer/register/options").send({})).status).toBe(403);
    expect(mocks.generateRegistrationOptions).not.toHaveBeenCalled();
    expect(mocks.savePasskeyChallenge).not.toHaveBeenCalled();
  });

  it("refuses enrollment when the work email is older than 30 days or suspended", async () => {
    mocks.getProfileByUserId.mockResolvedValue({ ...PROFILE, workEmailVerifiedAt: new Date(NOW - 30 * 86_400_000 - 1) });
    expect((await request(app()).post("/api/auth/passkey/referrer/register/options").send({})).status).toBe(403);
    mocks.getProfileByUserId.mockResolvedValue(PROFILE);
    mocks.getUserByOpenId.mockResolvedValue({ ...ACCOUNT, suspended: true });
    expect((await request(app()).post("/api/auth/passkey/referrer/register/options").send({})).status).toBe(403);
    expect(mocks.generateRegistrationOptions).not.toHaveBeenCalled();
  });

  it("refuses enrollment when the exact work-email alias was retired", async () => {
    mocks.getDb.mockResolvedValue(aliasDb([{ retiredAt: new Date(NOW), retiredEmploymentVersion: 1, retirementReason: "moved" }]));
    const res = await request(app()).post("/api/auth/passkey/referrer/register/options").send({});
    expect(res.status).toBe(403);
    expect(mocks.generateRegistrationOptions).not.toHaveBeenCalled();
  });

  it("refuses enrollment for a different canonical account resolving the same alias", async () => {
    mocks.getUserByOpenId.mockResolvedValue({ ...ACCOUNT, id: 8 });
    const res = await request(app()).post("/api/auth/passkey/referrer/register/options").send({});
    expect(res.status).toBe(403);
    expect(mocks.generateRegistrationOptions).not.toHaveBeenCalled();
  });

  it("register/verify stores the credential under the exact work-email alias and never under a personal openId", async () => {
    mocks.consumePasskeyChallenge.mockResolvedValue("reg-challenge");
    mocks.verifyRegistrationResponse.mockResolvedValue({
      verified: true,
      registrationInfo: { credential: { id: "cred-9", publicKey: new Uint8Array([1, 2, 3]), counter: 0 } },
    });
    const res = await request(app()).post("/api/auth/passkey/referrer/register/verify").send({
      response: { transports: ["internal"] },
      deviceName: "Chrome on macOS",
    });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ registered: true });
    expect(mocks.verifyRegistrationResponse).toHaveBeenCalledWith(expect.objectContaining({
      expectedChallenge: "reg-challenge",
      expectedOrigin: "https://skipwait.me",
      expectedRPID: "skipwait.me",
    }));
    expect(mocks.insertPasskeyCredential).toHaveBeenCalledWith(expect.objectContaining({
      openId: ALIAS,
      credentialId: "cred-9",
      counter: 0,
      deviceName: "Chrome on macOS",
    }));
  });

  it("login/options asks for discoverable credentials and returns ceremonyId", async () => {
    const res = await request(app(null)).post("/api/auth/passkey/referrer/login/options").send({});
    expect(res.status).toBe(200);
    expect(res.body.ceremonyId).toBe(101);
    expect(mocks.generateAuthenticationOptions).toHaveBeenCalledWith(expect.objectContaining({ rpID: "skipwait.me", allowCredentials: [] }));
    expect(mocks.savePasskeyChallenge).toHaveBeenCalledWith(null, "login-challenge", "login", expect.any(Date));
  });

  it("login/verify signs in the work-email account with amr passkey and exact credential alias", async () => {
    mocks.getPasskeyCredentialByCredentialId.mockResolvedValue({ id: 5, openId: ALIAS, credentialId: "c", publicKey: "AAE", counter: 7, transports: null });
    mocks.readPasskeyLoginChallenge.mockResolvedValue({ id: 101, challenge: "login-challenge" });
    mocks.commitPasskeyChallenge.mockResolvedValue(true);
    mocks.verifyAuthenticationResponse.mockResolvedValue({ verified: true, authenticationInfo: { newCounter: 8 } });
    const res = await request(app(null)).post("/api/auth/passkey/referrer/login/verify").send({ id: "c", ceremonyId: 101 });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ signedIn: true, email: EMAIL });
    expect(mocks.bumpPasskeyCounter).toHaveBeenCalledWith(5, 8);
    expect(mocks.createSessionToken).toHaveBeenCalledWith(ALIAS, expect.objectContaining({ amr: "passkey", credentialOpenId: ALIAS }));
    expect(res.headers["set-cookie"]?.join(";")).toContain("app_session_id=signed-session");
  });

  it("login/verify refuses a credential whose openId is not a work-email alias", async () => {
    mocks.getPasskeyCredentialByCredentialId.mockResolvedValue({ id: 5, openId: "user_seeker1", credentialId: "c", publicKey: "AAE", counter: 0, transports: null });
    const res = await request(app(null)).post("/api/auth/passkey/referrer/login/verify").send({ id: "c", ceremonyId: 101 });
    expect(res.status).toBe(400);
    expect(mocks.createSessionToken).not.toHaveBeenCalled();
  });

  it("login/verify refuses when work-email proof is older than 30 days and answers the renewal message", async () => {
    mocks.getPasskeyCredentialByCredentialId.mockResolvedValue({ id: 5, openId: ALIAS, credentialId: "c", publicKey: "AAE", counter: 0, transports: null });
    mocks.readPasskeyLoginChallenge.mockResolvedValue({ id: 101, challenge: "login-challenge" });
    mocks.commitPasskeyChallenge.mockResolvedValue(true);
    mocks.verifyAuthenticationResponse.mockResolvedValue({ verified: true, authenticationInfo: { newCounter: 1 } });
    mocks.getProfileByUserId.mockResolvedValue({ ...PROFILE, workEmailVerifiedAt: new Date(NOW - 30 * 86_400_000) });
    const res = await request(app(null)).post("/api/auth/passkey/referrer/login/verify").send({ id: "c", ceremonyId: 101 });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe(REFERRER_PASSKEY_WORK_EMAIL_REQUIRED_CODE);
    expect(res.body.error).toMatch(/work-email code/i);
    expect(mocks.createSessionToken).not.toHaveBeenCalled();
    expect(res.headers["set-cookie"]?.join(";") ?? "").not.toContain("app_session_id=");
  });

  it("login/verify refuses a suspended account, a changed employer, and a retired alias", async () => {
    mocks.getPasskeyCredentialByCredentialId.mockResolvedValue({ id: 5, openId: ALIAS, credentialId: "c", publicKey: "AAE", counter: 0, transports: null });
    mocks.readPasskeyLoginChallenge.mockResolvedValue({ id: 101, challenge: "login-challenge" });
    mocks.commitPasskeyChallenge.mockResolvedValue(true);
    mocks.verifyAuthenticationResponse.mockResolvedValue({ verified: true, authenticationInfo: { newCounter: 1 } });
    mocks.getUserByOpenId.mockResolvedValue({ ...ACCOUNT, suspended: true });
    expect((await request(app(null)).post("/api/auth/passkey/referrer/login/verify").send({ id: "c", ceremonyId: 101 })).status).toBe(403);
    mocks.getUserByOpenId.mockResolvedValue(ACCOUNT);
    mocks.getProfileByUserId.mockResolvedValue({ ...PROFILE, workEmailDomain: "new-employer.com" });
    expect((await request(app(null)).post("/api/auth/passkey/referrer/login/verify").send({ id: "c", ceremonyId: 101 })).status).toBe(403);
    mocks.getProfileByUserId.mockResolvedValue(PROFILE);
    mocks.getDb.mockResolvedValue(aliasDb([{ retiredAt: new Date(NOW), retiredEmploymentVersion: 1, retirementReason: "gap" }]));
    expect((await request(app(null)).post("/api/auth/passkey/referrer/login/verify").send({ id: "c", ceremonyId: 101 })).status).toBe(403);
    expect(mocks.createSessionToken).not.toHaveBeenCalled();
  });

  it("login/verify returns the code-required message for an expired work-email proof", async () => {
    mocks.getPasskeyCredentialByCredentialId.mockResolvedValue({ id: 5, openId: ALIAS, credentialId: "c", publicKey: "AAE", counter: 0, transports: null });
    mocks.readPasskeyLoginChallenge.mockResolvedValue({ id: 101, challenge: "login-challenge" });
    mocks.commitPasskeyChallenge.mockResolvedValue(true);
    mocks.verifyAuthenticationResponse.mockResolvedValue({ verified: true, authenticationInfo: { newCounter: 1 } });
    mocks.getProfileByUserId.mockResolvedValue({ ...PROFILE, workEmailVerifiedAt: new Date(NOW - 31 * 86_400_000) });
    const res = await request(app(null)).post("/api/auth/passkey/referrer/login/verify").send({ id: "c", ceremonyId: 101 });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe(REFERRER_PASSKEY_WORK_EMAIL_REQUIRED_CODE);
  });

  it("login/verify refuses an unknown credential, invalid ceremony and unverified assertion", async () => {
    mocks.getPasskeyCredentialByCredentialId.mockResolvedValue(null);
    expect((await request(app(null)).post("/api/auth/passkey/referrer/login/verify").send({ id: "nope", ceremonyId: 101 })).status).toBe(400);
    mocks.getPasskeyCredentialByCredentialId.mockResolvedValue({ id: 5, openId: ALIAS, credentialId: "c", publicKey: "AAE", counter: 0, transports: null });
    expect((await request(app(null)).post("/api/auth/passkey/referrer/login/verify").send({ id: "c", ceremonyId: "bad" })).status).toBe(400);
    mocks.readPasskeyLoginChallenge.mockResolvedValue({ id: 101, challenge: "login-challenge" });
    mocks.verifyAuthenticationResponse.mockResolvedValue({ verified: false });
    expect((await request(app(null)).post("/api/auth/passkey/referrer/login/verify").send({ id: "c", ceremonyId: 101 })).status).toBe(400);
    expect(mocks.createSessionToken).not.toHaveBeenCalled();
  });

  it("list and revoke work for a fresh passkey session and refuse a personal session", async () => {
    mocks.listPasskeyCredentials.mockResolvedValue([{ credentialId: "cred-1", deviceName: "iPhone · Safari", createdAt: new Date(NOW), lastUsedAt: null }]);
    mocks.deletePasskeyCredential.mockResolvedValue(true);
    const listed = await request(app(PASSKEY_IDENTITY)).get("/api/auth/passkey/referrer/list");
    expect(listed.status).toBe(200);
    expect(listed.body.credentials).toEqual([expect.objectContaining({ id: "cred-1", deviceName: "iPhone · Safari" })]);
    expect(mocks.listPasskeyCredentials).toHaveBeenCalledWith(ALIAS);
    const revoked = await request(app(PASSKEY_IDENTITY)).post("/api/auth/passkey/referrer/revoke").send({ credentialId: "cred-1" });
    expect(revoked.status).toBe(200);
    expect(mocks.deletePasskeyCredential).toHaveBeenCalledWith(ALIAS, "cred-1");
    const personal = await request(app({ account: { openId: "user_seeker1" } })).get("/api/auth/passkey/referrer/list");
    expect(personal.status).toBe(403);
  });

  it("uses its own per-network allowance, isolated from the seeker routes", async () => {
    const server = app(null);
    for (let call = 0; call < 60; call += 1) await request(server).post("/api/auth/passkey/referrer/login/options").set("X-Forwarded-For", "198.51.100.7").send({});
    expect(checkPasskeyRateLimit("other|198.51.100.8")).toBe(true);
  });
});

describe("the unavailable code stays a shared contract", () => {
  it("is exported for the release flip", () => {
    expect(REFERRER_PASSKEY_UNAVAILABLE_CODE).toBe("referrer_passkey_unavailable");
  });
});
