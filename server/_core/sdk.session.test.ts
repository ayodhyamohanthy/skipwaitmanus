// D-057-session-gate (§0 items 1-3, §0b.2; red first): the app session carries
// the work-email-code claim (`amr`) and a session-chain id (`ssid`), both kept
// on renewal and both read back only in their exact shape.
import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ getUserByOpenId: vi.fn(), revokeUserSessions: vi.fn() }));
vi.mock("../db", () => mocks);
vi.mock("./sessionRevocations", () => ({ isSessionChainRevoked: vi.fn(async () => false), revokeSessionChain: vi.fn(async () => {}) }));
vi.mock("./env", () => ({ ENV: { cookieSecret: "test-secret-at-least-32-characters-long", appId: "skipwait-app" } }));
import { decodeJwt, SignJWT } from "jose";
import { sdk, type SessionPayload } from "./sdk";
import express from "express";
import request from "supertest";
import { resolveDevIdentity } from "./devAuth";

const key = new TextEncoder().encode("test-secret-at-least-32-characters-long");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const forged = (claims: Record<string, unknown>, ageSec = 0) => {
  const iat = Math.floor(Date.now() / 1000) - ageSec;
  const openId = typeof claims.openId === "string" ? claims.openId : "user-1";
  return new SignJWT({ openId, appId: "skipwait-app", name: "User", ...claims }).setProtectedHeader({ alg: "HS256", typ: "JWT" }).setIssuer("https://skipwait.me").setAudience("skipwait-web").setSubject(openId).setIssuedAt(iat).setJti(`j-${Math.random()}`).setExpirationTime(iat + 86_400 * 30).sign(key);
};
beforeEach(() => { mocks.getUserByOpenId.mockReset(); mocks.getUserByOpenId.mockResolvedValue({ suspended: false, sessionsValidAfter: new Date(0) }); });

describe("dev identity credential projection", () => {
  const credentialOpenId = "0123456789abcdef".repeat(4);
  const ssid = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
  const authTime = 1700000000;
  const methods: NonNullable<SessionPayload["amr"]>[] = ["work_email_otp", "passkey"];
  const app = express();
  app.get("/identity", async (req, res) => { res.json(await resolveDevIdentity(req)); });
  beforeEach(() => { mocks.getUserByOpenId.mockResolvedValue({ id: 7, openId: "user_personal", suspended: false, sessionsValidAfter: new Date(0), email: "ref@acme.com", loginMethod: "work_email_otp" }); });

  it.each(methods)("projects the exact opaque 64-character credential for %s, not the canonical identity", async amr => {
    const token = await sdk.createSessionToken("user_personal", { credentialOpenId, amr, authTime, ssid });
    const response = await request(app).get("/identity").set("Cookie", `app_session_id=${token}`);
    expect(response.body).toMatchObject({
      account: { id: 7, openId: "user_personal" },
      sessionOpenId: credentialOpenId, sessionAmr: amr, authTime, sessionKey: `app:${ssid}`,
    });
  });

  it.each(methods)("keeps opaque provenance, original auth time and session chain on %s renewal", async amr => {
    const token = await forged({ openId: "user_personal", credential_open_id: credentialOpenId, amr, auth_time: authTime, ssid }, 2 * 86_400);
    const renewed = await sdk.renewSessionIfDue(token);
    if (!renewed) throw new Error("Expected a renewed credential-bound session");
    expect(decodeJwt(renewed)).toMatchObject({ openId: "user_personal", credential_open_id: credentialOpenId, amr, auth_time: authTime, ssid });
    expect(await sdk.verifySession(renewed)).toMatchObject({ openId: "user_personal", credentialOpenId, amr, authTime, ssid });
    const response = await request(app).get("/identity").set("Cookie", `app_session_id=${renewed}`);
    expect(response.body).toMatchObject({
      account: { id: 7, openId: "user_personal" },
      sessionOpenId: credentialOpenId, sessionAmr: amr, authTime, sessionKey: `app:${ssid}`,
    });
  });

  it("projects the verified token openId for a legacy session without credential provenance", async () => {
    const token = await sdk.signSession({ openId: "workemail_ref@acme.com", appId: "skipwait-app", name: "User", amr: "work_email_otp" });
    expect(decodeJwt(token)).not.toHaveProperty("credential_open_id");
    const response = await request(app).get("/identity").set("Cookie", `app_session_id=${token}`);
    expect(response.body).toMatchObject({ account: { id: 7, openId: "user_personal" }, sessionOpenId: "workemail_ref@acme.com", sessionAmr: "work_email_otp" });
  });

  it("never infers amr from credential provenance or the canonical account's work-email details", async () => {
    const token = await sdk.createSessionToken("user_personal", { credentialOpenId });
    const response = await request(app).get("/identity").set("Cookie", `app_session_id=${token}`);
    expect(response.body).not.toHaveProperty("sessionAmr");
    expect(response.body).toMatchObject({ account: { id: 7, openId: "user_personal" }, sessionOpenId: credentialOpenId });
  });
});

describe("the work-email-code claim (amr)", () => {
  it("is written only when it is exactly work_email_otp, and read back only then", async () => {
    expect((await sdk.verifySession(await sdk.createSessionToken("user-1", { amr: "work_email_otp" })))?.amr).toBe("work_email_otp");
    expect((await sdk.verifySession(await sdk.createSessionToken("user-1")))?.amr).toBeUndefined();
    expect((await sdk.verifySession(await forged({ amr: "pwd" })))?.amr).toBeUndefined();
    expect((await sdk.verifySession(await forged({ amr: ["work_email_otp"] })))?.amr).toBeUndefined();
  });

  it("is never inferred from a workemail_ subject", async () => {
    const token = await sdk.createSessionToken("workemail_ref@acme.com");
    expect((await sdk.verifySession(token))?.amr).toBeUndefined();
  });
});

describe("the passkey authentication claim (D-408)", () => {
  it("preserves the exact passkey literal when creating, signing and verifying sessions", async () => {
    expect((await sdk.verifySession(await sdk.createSessionToken("workemail_ref@acme.com", { amr: "passkey" })))?.amr).toBe("passkey");
    const signed = await sdk.signSession({ openId: "user-1", appId: "skipwait-app", name: "User", amr: "passkey" });
    expect((await sdk.verifySession(signed))?.amr).toBe("passkey");
    expect((await sdk.verifySession(await forged({ amr: "passkey" })))?.amr).toBe("passkey");
  });

  it.each(["PASSKEY", "passkey ", ["passkey"], ["work_email_otp", "passkey"], null])("strips a nonliteral amr %j", async amr => {
    expect((await sdk.verifySession(await forged({ amr })))?.amr).toBeUndefined();
  });

  it("preserves passkey and the original authentication time through renewal", async () => {
    const ssid = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
    const session = await sdk.verifySession(await sdk.renewSessionIfDue(await forged({ amr: "passkey", ssid, auth_time: 1700000000 }, 2 * 86_400)));
    expect(session).toMatchObject({ amr: "passkey", ssid, authTime: 1700000000 });
  });

  it("refuses suspended or revoked passkey sessions", async () => {
    const token = await forged({ amr: "passkey" });
    mocks.getUserByOpenId.mockResolvedValue({ suspended: true, sessionsValidAfter: new Date(0) });
    expect(await sdk.verifySession(token)).toBeNull();
    mocks.getUserByOpenId.mockResolvedValue({ suspended: false, sessionsValidAfter: new Date(Date.now() + 2000) });
    expect(await sdk.verifySession(token)).toBeNull();
  });

  it("copies the verified token alias into dev identity even when the canonical openId is personal", async () => {
    mocks.getUserByOpenId.mockResolvedValue({ id: 7, openId: "user_personal", suspended: false, sessionsValidAfter: new Date(0), email: "ref@acme.com" });
    const token = await sdk.createSessionToken("workemail_ref@acme.com", { amr: "passkey" });
    const app = express();
    app.get("/identity", async (req, res) => { res.json(await resolveDevIdentity(req)); });
    const response = await request(app).get("/identity").set("Cookie", `app_session_id=${token}`);
    expect(response.body).toMatchObject({ account: { id: 7, openId: "user_personal" }, sessionOpenId: "workemail_ref@acme.com", sessionAmr: "passkey" });
  });
});

describe("the session key (ssid)", () => {
  it("mints a UUID per new session chain and keeps one it is handed", async () => {
    const first = (await sdk.verifySession(await sdk.createSessionToken("user-1")))?.ssid;
    const second = (await sdk.verifySession(await sdk.createSessionToken("user-1")))?.ssid;
    expect(first).toMatch(UUID);
    expect(second).toMatch(UUID);
    expect(first).not.toBe(second);
    const kept = "0f8fad5b-d9cb-469f-a165-70867728950e";
    expect((await sdk.verifySession(await sdk.createSessionToken("user-1", { ssid: kept })))?.ssid).toBe(kept);
  });

  it("rejects malformed explicit chains and derives a UUID only for a missing legacy chain", async () => {
    expect(await sdk.verifySession(await forged({ ssid: "not-a-uuid" }))).toBeNull();
    expect((await sdk.verifySession(await forged({})))?.ssid).toMatch(UUID);
  });
});

describe("credential provenance", () => {
  it.each(["WorkEmail_Alias@Acme.com", "x".repeat(64)])("round-trips an explicit credential alias distinct from the canonical account (%s)", async credentialOpenId => {
    const token = await sdk.createSessionToken("user-1", { credentialOpenId });
    const session = await sdk.verifySession(token);

    expect(decodeJwt(token).credential_open_id).toBe(credentialOpenId);
    expect(session).toMatchObject({ openId: "user-1", credentialOpenId });
  });

  it("writes canonical credential provenance by default on new tokens", async () => {
    const token = await sdk.createSessionToken("user-1");
    expect(decodeJwt(token).credential_open_id).toBe("user-1");
    expect(await sdk.verifySession(token)).toMatchObject({ openId: "user-1", credentialOpenId: "user-1" });
  });

  it.each([undefined, 1_690_000_000])("keeps the exact credential alias and auth time (%s) when renewing a code session", async authTime => {
    const credentialOpenId = "workemail_alias@acme.com";
    const ssid = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
    const token = await forged({
      amr: "work_email_otp",
      auth_time: authTime,
      credential_open_id: credentialOpenId,
      sid: "session_ABC123",
      ssid,
    }, 2 * 86_400);

    const renewed = await sdk.renewSessionIfDue(token);
    expect(renewed).toBeTruthy();
    if (!renewed) throw new Error("Expected a renewed code session");
    expect(decodeJwt(renewed).auth_time).toBe(authTime);
    if (authTime === undefined) expect(decodeJwt(renewed)).not.toHaveProperty("auth_time");
    const session = await sdk.verifySession(renewed);
    expect(session).toMatchObject({
      openId: "user-1",
      credentialOpenId,
      authTime,
      amr: "work_email_otp",
      sid: "session_ABC123",
      ssid,
    });
  });

  it("accepts a legacy sign payload without provenance and reads its canonical identity", async () => {
    const token = await sdk.signSession({ openId: "user-1", appId: "skipwait-app", name: "User" });
    const session = await sdk.verifySession(token);

    expect(session).toMatchObject({ openId: "user-1", credentialOpenId: "user-1" });
    expect(decodeJwt(token)).not.toHaveProperty("credential_open_id");
  });

  it.each(["", " ", "contains whitespace", "\talias", "alias\n", "a\u00a0b", "x".repeat(65)])("rejects an invalid supplied credential identity (%j)", async credentialOpenId => {
    await expect(sdk.signSession({
      openId: "user-1",
      appId: "skipwait-app",
      name: "User",
      credentialOpenId,
    })).rejects.toThrow("Invalid session identity");
    await expect(sdk.createSessionToken("user-1", { credentialOpenId })).rejects.toThrow("Invalid credential identity");
    expect(await sdk.verifySession(await forged({ credential_open_id: credentialOpenId }))).toBeNull();
    expect(await sdk.renewSessionIfDue(await forged({ credential_open_id: credentialOpenId }, 2 * 86_400))).toBeNull();
  });

  it.each([null, 123, false, ["alias"], { openId: "alias" }].map(credentialOpenId => ({ credentialOpenId })))("rejects a non-string supplied credential identity (%j)", async ({ credentialOpenId }) => {
    await expect(sdk.signSession({
      openId: "user-1",
      appId: "skipwait-app",
      name: "User",
      // @ts-expect-error Exercise malformed runtime input, not a valid SessionPayload.
      credentialOpenId,
    })).rejects.toThrow("Invalid session identity");
    // @ts-expect-error Exercise malformed runtime input, not valid session options.
    await expect(sdk.createSessionToken("user-1", { credentialOpenId })).rejects.toThrow("Invalid credential identity");
    expect(await sdk.verifySession(await forged({ credential_open_id: credentialOpenId }))).toBeNull();
    expect(await sdk.renewSessionIfDue(await forged({ credential_open_id: credentialOpenId }, 2 * 86_400))).toBeNull();
  });
});

describe("renewal keeps sid, amr and ssid (§0b.2)", () => {
  it("re-issues an old code session with the same claim and the same ssid", async () => {
    const ssid = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
    const renewed = await sdk.renewSessionIfDue(await forged({ amr: "work_email_otp", ssid, sid: "session_ABC123" }, 2 * 86_400));
    expect(renewed).toBeTruthy();
    const session = await sdk.verifySession(renewed);
    expect(session).toMatchObject({ openId: "user-1", amr: "work_email_otp", ssid, sid: "session_ABC123" });
  });

  it("keeps a personal session claim-free through renewal", async () => {
    const ssid = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
    const session = await sdk.verifySession(await sdk.renewSessionIfDue(await forged({ ssid }, 2 * 86_400)));
    expect(session?.amr).toBeUndefined();
    expect(session?.ssid).toBe(ssid);
  });
});

describe("the interactive authentication timestamp (auth_time) (D-140 / D-382)", () => {
  it("defaults authTime to current Unix timestamp on new interactive session", async () => {
    const before = Math.floor(Date.now() / 1000);
    const token = await sdk.createSessionToken("user-1");
    const after = Math.floor(Date.now() / 1000);
    const session = await sdk.verifySession(token);
    expect(typeof session?.authTime).toBe("number");
    expect(session!.authTime).toBeGreaterThanOrEqual(before);
    expect(session!.authTime).toBeLessThanOrEqual(after);
  });

  it("accepts and preserves an explicit authTime", async () => {
    const explicit = 1700000000;
    const token = await sdk.createSessionToken("user-1", { authTime: explicit });
    const session = await sdk.verifySession(token);
    expect(session?.authTime).toBe(explicit);
  });

  it("reads back only positive safe integers", async () => {
    expect((await sdk.verifySession(await forged({ auth_time: "not-a-number" })))?.authTime).toBeUndefined();
    expect((await sdk.verifySession(await forged({ auth_time: -500 })))?.authTime).toBeUndefined();
    expect((await sdk.verifySession(await forged({ auth_time: 0 })))?.authTime).toBeUndefined();
    expect((await sdk.verifySession(await forged({ auth_time: 1.5 })))?.authTime).toBeUndefined();
    expect((await sdk.verifySession(await forged({})))?.authTime).toBeUndefined();
  });

  it("preserves original authTime across session renewal while refreshing iat", async () => {
    const originalAuthTime = 1690000000;
    const twoDaysAgo = 2 * 86_400;
    // Old session from 2 days ago with originalAuthTime
    const oldToken = await forged({ auth_time: originalAuthTime }, twoDaysAgo);
    const renewedToken = await sdk.renewSessionIfDue(oldToken);
    expect(renewedToken).toBeTruthy();

    const renewedSession = await sdk.verifySession(renewedToken);
    expect(renewedSession?.authTime).toBe(originalAuthTime);

    // Verify iat is refreshed (current second)
    const [, p] = renewedToken!.split(".");
    const payload = JSON.parse(Buffer.from(p, "base64url").toString());
    const now = Math.floor(Date.now() / 1000);
    expect(payload.iat).toBeGreaterThanOrEqual(now - 2);
    expect(payload.auth_time).toBe(originalAuthTime);
  });

  it("preserves absence of authTime across renewal for legacy tokens", async () => {
    // Old legacy token with no auth_time
    const oldLegacyToken = await forged({}, 2 * 86_400);
    const renewedToken = await sdk.renewSessionIfDue(oldLegacyToken);
    expect(renewedToken).toBeTruthy();

    const renewedSession = await sdk.verifySession(renewedToken);
    expect(renewedSession?.authTime).toBeUndefined();
    if (!renewedToken) throw new Error("Expected a renewed legacy token");
    expect(decodeJwt(renewedToken)).not.toHaveProperty("auth_time");
  });
});
