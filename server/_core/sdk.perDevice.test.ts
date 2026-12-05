import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { decodeJwt, SignJWT } from "jose";

interface ChainRevocation {
  sessionChainId: string;
  userId: number;
  revokedAt: Date;
  reason: "logout";
}
const state = vi.hoisted(() => ({
  account: { id: 7, openId: "account-7", canonicalPersonId: 7, suspended: false, sessionsValidAfter: new Date(0) },
  revocations: new Map<string, ChainRevocation>(),
}));
// Future persistence adapter signatures, temporarily exposed through the existing
// db mock so this red-first suite needs no nonexistent module or runtime bypass:
// isSessionRevoked(userId, sessionChainId) -> boolean; revokeSessionChain(row) -> void.
const mocks = vi.hoisted(() => ({
  getUserByOpenId: vi.fn<(openId: string) => Promise<typeof state.account | undefined>>(),
  revokeUserSessions: vi.fn<(openId: string) => Promise<void>>(),
  isSessionRevoked: vi.fn<(userId: number, sessionChainId: string) => Promise<boolean>>(),
  revokeSessionChain: vi.fn<(row: ChainRevocation) => Promise<void>>(),
}));
vi.mock("../db", () => mocks);
vi.mock("./env", () => ({ ENV: { cookieSecret: "test-secret-at-least-32-characters-long", appId: "skipwait-app" } }));
import { sdk, SESSION_ACCESS_TTL_MS } from "./sdk";

const DAY = 86_400_000;
const START = Date.parse("2026-12-05T10:00:00.000Z");
const CHAIN_A = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const CHAIN_B = "0f8fad5b-d9cb-469f-a165-70867728950e";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const key = new TextEncoder().encode("test-secret-at-least-32-characters-long");
const signIn = (ssid?: string, sid?: string) => sdk.createSessionToken("account-7", {
  name: "Test Member", ssid, amr: "work_email_otp", ...(sid ? { sid } : {}),
  credentialOpenId: "workemail_member@example.test",
});
const legacyToken = (jti: string, ssid?: string) => {
  const issuedAt = Math.floor(Date.now() / 1000);
  return new SignJWT({ openId: "account-7", appId: "skipwait-app", name: "Test Member", ...(ssid === undefined ? {} : { ssid }) })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" }).setIssuer("https://skipwait.me")
    .setAudience("skipwait-web").setSubject("account-7").setIssuedAt(issuedAt)
    .setJti(jti).setExpirationTime(issuedAt + 30 * DAY / 1000).sign(key);
};
const requireRenewal = async (token: string) => {
  const renewed = await sdk.renewSessionIfDue(token);
  if (typeof renewed !== "string") throw new Error("Expected the active session to renew");
  return renewed;
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(START);
  vi.resetAllMocks();
  state.account.sessionsValidAfter = new Date(0);
  state.revocations.clear();
  mocks.getUserByOpenId.mockImplementation(async openId => openId === state.account.openId ? { ...state.account } : undefined);
  mocks.revokeUserSessions.mockImplementation(async openId => {
    if (openId === state.account.openId) state.account.sessionsValidAfter = new Date(Date.now());
  });
  mocks.isSessionRevoked.mockImplementation(async (userId, sessionChainId) => state.revocations.get(sessionChainId)?.userId === userId);
  mocks.revokeSessionChain.mockImplementation(async row => {
    if (!state.revocations.has(row.sessionChainId)) state.revocations.set(row.sessionChainId, { ...row });
  });
});
afterEach(() => vi.useRealTimers());

describe("D-437 sessions on independent devices", () => {
  it("creates independent UUID chains for simultaneous logins to account 7", async () => {
    const a = await signIn();
    const b = await signIn();
    const sessionA = await sdk.verifySession(a);
    const sessionB = await sdk.verifySession(b);
    expect(sessionA).toMatchObject({ openId: "account-7" });
    expect(sessionB).toMatchObject({ openId: "account-7" });
    expect(sessionA?.ssid).toMatch(UUID);
    expect(sessionB?.ssid).toMatch(UUID);
    expect(sessionA?.ssid).not.toBe(sessionB?.ssid);
  });

  it("leaves device B and a later unrelated login active after A signs out", async () => {
    const a = await signIn(CHAIN_A);
    const b = await signIn(CHAIN_B);
    vi.setSystemTime(START + 1000);
    await sdk.revokeSession(a);
    const c = await signIn();
    expect(await sdk.verifySession(a)).toBeNull();
    expect(await sdk.verifySession(b)).toMatchObject({ openId: "account-7", ssid: CHAIN_B });
    expect(await sdk.verifySession(c)).toMatchObject({ openId: "account-7" });
    expect(mocks.revokeUserSessions).not.toHaveBeenCalled();
  });

  it("refuses original and renewed cookies when another process revoked their chain", async () => {
    const a = await signIn(CHAIN_A);
    const b = await signIn(CHAIN_B);
    vi.setSystemTime(START + 2 * DAY);
    const renewedA = await requireRenewal(a);
    state.revocations.set(CHAIN_A, { userId: 7, sessionChainId: CHAIN_A, revokedAt: new Date(Date.now()), reason: "logout" });
    expect(await Promise.all([
      sdk.verifySession(a), sdk.verifySession(renewedA), sdk.renewSessionIfDue(a), sdk.verifySession(b),
    ])).toEqual([null, null, null, expect.objectContaining({ ssid: CHAIN_B })]);
  });

  it("signing out with a renewed cookie also invalidates its original cookie", async () => {
    const a = await signIn(CHAIN_A);
    vi.setSystemTime(START + 2 * DAY);
    const renewedA = await requireRenewal(a);
    expect(decodeJwt(renewedA).jti).not.toBe(decodeJwt(a).jti);
    expect(decodeJwt(renewedA).ssid).toBe(CHAIN_A);
    vi.setSystemTime(START + 2 * DAY + 1000);
    await sdk.revokeSession(renewedA);
    expect(await sdk.verifySession(a)).toBeNull();
    expect(await sdk.verifySession(renewedA)).toBeNull();
    expect(await sdk.renewSessionIfDue(renewedA)).toBeNull();
    expect(mocks.revokeUserSessions).not.toHaveBeenCalled();
  });

  it("derives a stable UUID for a legacy cookie and keeps it across reads and renewal", async () => {
    const legacyA = await legacyToken("legacy-a");
    const legacyB = await legacyToken("legacy-b");
    const first = await sdk.verifySession(legacyA);
    const repeated = await sdk.verifySession(legacyA);
    vi.setSystemTime(START + 2 * DAY);
    const renewed = await requireRenewal(legacyA);
    expect(first?.ssid).toMatch(UUID);
    expect(repeated?.ssid).toBe(first?.ssid);
    expect((await sdk.verifySession(legacyB))?.ssid).not.toBe(first?.ssid);
    expect(decodeJwt(renewed).ssid).toBe(first?.ssid);
    expect((await sdk.verifySession(renewed))?.ssid).toBe(first?.ssid);
    await sdk.revokeSession(renewed);
    expect(await sdk.verifySession(legacyA)).toBeNull();
    expect(await sdk.verifySession(legacyB)).toMatchObject({ openId: "account-7" });
  });

  it("rejects a supplied malformed ssid instead of dropping or replacing it", async () => {
    const malformed = await legacyToken("malformed-chain", "not-a-uuid");
    vi.setSystemTime(START + 2 * DAY);
    expect.soft(await sdk.verifySession(malformed)).toBeNull();
    expect.soft(await sdk.renewSessionIfDue(malformed)).toBeNull();
    await expect.soft(signIn("not-a-uuid")).rejects.toThrow();
    await expect.soft(sdk.signSession({ openId: "account-7", appId: "skipwait-app", name: "Test Member", ssid: "not-a-uuid" })).rejects.toThrow();
  });

  it("still rejects both devices after an explicit global sessionsValidAfter cutoff", async () => {
    const a = await signIn(CHAIN_A);
    const b = await signIn(CHAIN_B);
    vi.setSystemTime(START + 2 * DAY);
    await mocks.revokeUserSessions("account-7");
    expect(await sdk.verifySession(a)).toBeNull();
    expect(await sdk.verifySession(b)).toBeNull();
    expect(await sdk.renewSessionIfDue(a)).toBeNull();
    expect(await sdk.renewSessionIfDue(b)).toBeNull();
  });

  it("issues and renews a 365-day token and caps a larger requested lifetime", async () => {
    const initial = await signIn(CHAIN_A);
    const capped = await sdk.createSessionToken("account-7", { expiresInMs: 2 * 365 * DAY });
    vi.setSystemTime(START + 2 * DAY);
    const renewed = await requireRenewal(initial);
    const lifetimes = [initial, capped, renewed].map(token => {
      const { exp, iat } = decodeJwt(token);
      if (typeof exp !== "number" || typeof iat !== "number") throw new Error("Expected numeric JWT lifetime claims");
      return (exp - iat) * 1000;
    });
    expect({ exported: SESSION_ACCESS_TTL_MS, lifetimes }).toEqual({ exported: 365 * DAY, lifetimes: [365 * DAY, 365 * DAY, 365 * DAY] });
  });

  it("stays usable until the 365-day idle deadline and refuses expiry and renewal then", async () => {
    const token = await signIn(CHAIN_A);
    vi.setSystemTime(START + 365 * DAY - 1000);
    const beforeDeadline = await sdk.verifySession(token);
    vi.setSystemTime(START + 365 * DAY);
    const atDeadline = await sdk.verifySession(token);
    const renewalAtDeadline = await sdk.renewSessionIfDue(token);
    vi.setSystemTime(START + 366 * DAY);
    expect({ beforeDeadline, atDeadline, renewalAtDeadline, afterDeadline: await sdk.verifySession(token) }).toEqual({
      beforeDeadline: expect.objectContaining({ ssid: CHAIN_A }), atDeadline: null, renewalAtDeadline: null, afterDeadline: null,
    });
  });

  it("daily renewal keeps the original auth time, credential, amr and chain beyond a year", async () => {
    const original = await signIn(CHAIN_A, "session_DEVICE7");
    let current = original;
    for (let day = 1; day <= 366; day += 1) {
      vi.setSystemTime(START + day * DAY);
      current = await requireRenewal(current);
    }
    expect(await sdk.verifySession(current)).toMatchObject({
      openId: "account-7", ssid: CHAIN_A, authTime: START / 1000,
      credentialOpenId: "workemail_member@example.test", amr: "work_email_otp", sid: "session_DEVICE7",
    });
    expect(decodeJwt(current).iat).toBe((START + 366 * DAY) / 1000);
    expect(await sdk.verifySession(original)).toBeNull();
  });

  it("treats revoked replay as unauthenticated but distinguishes logout read outages", async () => {
    const revoked = await signIn(CHAIN_A);
    state.revocations.set(CHAIN_A, { userId: 7, sessionChainId: CHAIN_A, revokedAt: new Date(Date.now()), reason: "logout" });
    expect.soft(await sdk.verifySession(revoked)).toBeNull();
    await expect(sdk.revokeSession(revoked)).resolves.toBeUndefined();
    const active = await signIn(CHAIN_B);
    const accountFailure = new Error("Account read unavailable");
    mocks.getUserByOpenId.mockRejectedValueOnce(accountFailure);
    await expect.soft(sdk.revokeSession(active)).rejects.toBe(accountFailure);
    const revocationFailure = new Error("Revocation read unavailable");
    mocks.isSessionRevoked.mockRejectedValueOnce(revocationFailure);
    await expect.soft(sdk.revokeSession(active)).rejects.toBe(revocationFailure);
  });

  it("reports a logout write failure and allows a safe retry without revoking B", async () => {
    const a = await signIn(CHAIN_A);
    const b = await signIn(CHAIN_B);
    vi.setSystemTime(START + 1000);
    const failure = new Error("Revocation write unavailable");
    mocks.revokeSessionChain.mockRejectedValueOnce(failure);
    await expect.soft(sdk.revokeSession(a)).rejects.toBe(failure);
    expect.soft(await sdk.verifySession(a)).toMatchObject({ ssid: CHAIN_A });
    expect.soft(state.account.sessionsValidAfter).toEqual(new Date(0));
    await sdk.revokeSession(a);
    await sdk.revokeSession(a);
    expect.soft(await sdk.verifySession(a)).toBeNull();
    expect.soft(await sdk.verifySession(b)).toMatchObject({ ssid: CHAIN_B });
    expect(state.revocations.size).toBe(1);
  });
});
