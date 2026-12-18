import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type TestAccount = {
  id: number;
  openId: string;
  suspended: boolean;
  sessionsValidAfter: Date;
};

const mocks = vi.hoisted(() => ({
  getUserByOpenId: vi.fn<(openId: string) => Promise<TestAccount | undefined>>(),
  revokeUserSessions: vi.fn<(openId: string) => Promise<void>>(),
}));
vi.mock("../db", () => mocks);
const revocations = vi.hoisted(() => ({
  chains: new Set<string>(),
  isSessionChainRevoked: vi.fn<(chain: string) => Promise<boolean>>(),
  revokeSessionChain: vi.fn<(input: { sessionChainId: string; userId: number; revokedAt: Date }) => Promise<void>>(),
}));
vi.mock("./sessionRevocations", () => revocations);
vi.mock("./env", () => ({
  ENV: { cookieSecret: "test-secret-at-least-32-characters-long", appId: "skipwait-app" },
}));

import { decodeJwt, SignJWT } from "jose";
import { sdk, SESSION_ACCESS_TTL_MS } from "./sdk";

const DAY_MS = 86_400_000;
const YEAR_MS = 365 * DAY_MS;
const START_MS = Date.parse("2026-12-05T12:00:00.000Z");
const PERSON_OPEN_ID = "person-1";
const key = new TextEncoder().encode("test-secret-at-least-32-characters-long");
const deviceA = {
  name: "Test person",
  sid: "session_DEVICEA",
  amr: "work_email_otp",
  ssid: "7c9e6679-7425-40de-944b-e07fc1f90ae7",
  authTime: START_MS / 1000 - 7 * DAY_MS / 1000,
  credentialOpenId: "workemail_person@acme.test",
} as const;
const deviceB = {
  ...deviceA,
  sid: "session_DEVICEB",
  ssid: "0f8fad5b-d9cb-469f-a165-70867728950e",
} as const;

let globalCutoff = new Date(0);
const readAccount = async (openId: string): Promise<TestAccount | undefined> =>
  openId === PERSON_OPEN_ID ? {
    id: 7,
    openId: PERSON_OPEN_ID,
    suspended: false,
    sessionsValidAfter: new Date(globalCutoff.getTime()),
  } : undefined;

// Independently signed cookies model a late renewal with a newer iat. A global
// cutoff alone cannot identify that it still belongs to the signed-out chain.
const signedDeviceACookie = () => {
  const iat = Math.floor(Date.now() / 1000);
  return new SignJWT({
    openId: PERSON_OPEN_ID,
    appId: "skipwait-app",
    name: deviceA.name,
    sid: deviceA.sid,
    amr: deviceA.amr,
    ssid: deviceA.ssid,
    auth_time: deviceA.authTime,
    credential_open_id: deviceA.credentialOpenId,
  }).setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setIssuer("https://skipwait.me")
    .setAudience("skipwait-web")
    .setSubject(PERSON_OPEN_ID)
    .setIssuedAt(iat)
    .setJti(`device-a-${iat}`)
    .setExpirationTime(iat + YEAR_MS / 1000)
    .sign(key);
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(START_MS);
  globalCutoff = new Date(0);
  revocations.chains.clear();
  revocations.isSessionChainRevoked.mockReset().mockImplementation(async chain => revocations.chains.has(chain));
  revocations.revokeSessionChain.mockReset().mockImplementation(async input => { revocations.chains.add(input.sessionChainId); });
  mocks.getUserByOpenId.mockReset();
  mocks.getUserByOpenId.mockImplementation(readAccount);
  mocks.revokeUserSessions.mockReset();
  mocks.revokeUserSessions.mockImplementation(async openId => {
    if (openId === PERSON_OPEN_ID) globalCutoff = new Date(Date.now());
  });
});

afterEach(() => { vi.useRealTimers(); });

describe("per-device sign-out (D-437)", () => {
  it("refuses device A after logout while device B of the same person stays signed in", async () => {
    const tokenA = await sdk.createSessionToken(PERSON_OPEN_ID, deviceA);
    const tokenB = await sdk.createSessionToken(PERSON_OPEN_ID, deviceB);
    expect(await sdk.verifySession(tokenA)).toMatchObject({ openId: PERSON_OPEN_ID, ssid: deviceA.ssid });
    expect(await sdk.verifySession(tokenB)).toMatchObject({ openId: PERSON_OPEN_ID, ssid: deviceB.ssid });
    expect(deviceA.ssid).not.toBe(deviceB.ssid);

    vi.setSystemTime(START_MS + 1000);
    await sdk.revokeSession(tokenA);

    expect(await sdk.verifySession(tokenA)).toBeNull();
    expect(await sdk.verifySession(tokenB)).toMatchObject({ openId: PERSON_OPEN_ID, ssid: deviceB.ssid });
    expect(mocks.revokeUserSessions).not.toHaveBeenCalled();
    expect(revocations.revokeSessionChain).toHaveBeenCalledExactlyOnceWith({ sessionChainId: deviceA.ssid, userId: 7, revokedAt: new Date(START_MS + 1000) });
  });

  it("does not renew the original cookie after its chain is signed out", async () => {
    const tokenA = await sdk.createSessionToken(PERSON_OPEN_ID, deviceA);
    vi.setSystemTime(START_MS + 1000);
    await sdk.revokeSession(tokenA);

    vi.setSystemTime(START_MS + 2 * DAY_MS);
    expect(await sdk.renewSessionIfDue(tokenA)).toBeNull();
    expect(await sdk.verifySession(tokenA)).toBeNull();
  });

  it("refuses a correctly signed cookie in a revoked chain even with an iat after logout", async () => {
    const tokenA = await sdk.createSessionToken(PERSON_OPEN_ID, deviceA);
    vi.setSystemTime(START_MS + 1000);
    await sdk.revokeSession(tokenA);

    vi.setSystemTime(START_MS + 2000);
    const lateCookie = await signedDeviceACookie();
    expect(decodeJwt(lateCookie).iat).toBeGreaterThan(globalCutoff.getTime() / 1000);
    expect(await sdk.verifySession(lateCookie)).toBeNull();
  });

  it("cannot revive a revoked chain by renewing a valid newer cookie", async () => {
    const tokenA = await sdk.createSessionToken(PERSON_OPEN_ID, deviceA);
    vi.setSystemTime(START_MS + 1000);
    await sdk.revokeSession(tokenA);

    vi.setSystemTime(START_MS + 2000);
    const lateCookie = await signedDeviceACookie();
    vi.setSystemTime(START_MS + 2 * DAY_MS);
    expect(await sdk.renewSessionIfDue(lateCookie)).toBeNull();
  });

  it("leaves an in-flight renewal unusable when logout commits before issuance completes", async () => {
    const tokenA = await sdk.createSessionToken(PERSON_OPEN_ID, deviceA);
    vi.setSystemTime(START_MS + 2 * DAY_MS);
    const signingRead = Promise.withResolvers<void>();
    const resumeSigning = Promise.withResolvers<void>();
    mocks.getUserByOpenId
      .mockImplementationOnce(readAccount)
      .mockImplementationOnce(async openId => {
        const account = await readAccount(openId);
        signingRead.resolve();
        await resumeSigning.promise;
        return account;
      });
    const pendingRenewal = sdk.renewSessionIfDue(tokenA).catch(() => null);

    try {
      await signingRead.promise;
      vi.setSystemTime(START_MS + 2 * DAY_MS + 1000);
      await sdk.revokeSession(tokenA);
    } finally {
      resumeSigning.resolve();
    }

    const renewed = await pendingRenewal;
    if (renewed) expect(await sdk.verifySession(renewed)).toBeNull();
    expect(await sdk.verifySession(tokenA)).toBeNull();
  });

  it("keeps global password-reset, suspension and all-device cutoffs effective for both chains", async () => {
    const tokenA = await sdk.createSessionToken(PERSON_OPEN_ID, deviceA);
    const tokenB = await sdk.createSessionToken(PERSON_OPEN_ID, deviceB);
    expect(await sdk.verifySession(tokenA)).toMatchObject({ ssid: deviceA.ssid });
    expect(await sdk.verifySession(tokenB)).toMatchObject({ ssid: deviceB.ssid });

    vi.setSystemTime(START_MS + 1000);
    await mocks.revokeUserSessions(PERSON_OPEN_ID);
    vi.setSystemTime(START_MS + 2 * DAY_MS);

    expect(await sdk.verifySession(tokenA)).toBeNull();
    expect(await sdk.verifySession(tokenB)).toBeNull();
    expect(await sdk.renewSessionIfDue(tokenA)).toBeNull();
    expect(await sdk.renewSessionIfDue(tokenB)).toBeNull();
  });
});

describe("365-day sliding sessions (D-437)", () => {
  it("uses a 365-day default in both its exported lifetime and signed claims", async () => {
    const token = await sdk.createSessionToken(PERSON_OPEN_ID, deviceA);
    const claims = decodeJwt(token);

    expect.soft(SESSION_ACCESS_TTL_MS).toBe(YEAR_MS);
    expect(claims.iat).toBe(START_MS / 1000);
    expect(claims.exp).toBe((START_MS + YEAR_MS) / 1000);
  });

  it("caps an oversized requested lifetime at 365 days", async () => {
    const token = await sdk.createSessionToken(PERSON_OPEN_ID, { ...deviceA, expiresInMs: 2 * YEAR_MS });
    expect(decodeJwt(token).exp).toBe((START_MS + YEAR_MS) / 1000);
  });

  it.each(["work_email_otp", "passkey"] as const)("slides expiry while preserving %s authentication provenance and chain", async amr => {
    const token = await sdk.createSessionToken(PERSON_OPEN_ID, { ...deviceA, amr });
    vi.setSystemTime(START_MS + 2 * DAY_MS);
    const renewed = await sdk.renewSessionIfDue(token);
    if (!renewed) throw new Error("Expected daily sliding renewal");

    expect(await sdk.verifySession(renewed)).toMatchObject({ openId: PERSON_OPEN_ID, appId: "skipwait-app", ...deviceA, amr });
    const claims = decodeJwt(renewed);
    expect(claims.iat).toBe((START_MS + 2 * DAY_MS) / 1000);
    expect(claims.auth_time).toBe(deviceA.authTime);
    expect(claims.credential_open_id).toBe(deviceA.credentialOpenId);
    expect(claims.jti).not.toBe(decodeJwt(token).jti);
    expect(claims.exp).toBe((START_MS + 2 * DAY_MS + YEAR_MS) / 1000);
  });

  it("renews at the daily boundary, without renewing a younger cookie", async () => {
    const token = await sdk.createSessionToken(PERSON_OPEN_ID, deviceA);
    vi.setSystemTime(START_MS + DAY_MS - 1000);
    expect(await sdk.renewSessionIfDue(token)).toBeNull();
    vi.setSystemTime(START_MS + DAY_MS);
    const renewed = await sdk.renewSessionIfDue(token);
    if (!renewed) throw new Error("Expected renewal at exactly one day");
    expect(await sdk.verifySession(renewed)).toMatchObject({ ssid: deviceA.ssid, authTime: deviceA.authTime });
  });

  it("accepts a one-year cookie just before expiry but refuses it at and after expiry, including renewal", async () => {
    const token = await signedDeviceACookie();
    vi.setSystemTime(START_MS + YEAR_MS - 1000);
    expect(await sdk.verifySession(token)).toMatchObject({ openId: PERSON_OPEN_ID, ssid: deviceA.ssid });

    vi.setSystemTime(START_MS + YEAR_MS);
    expect(await sdk.verifySession(token)).toBeNull();
    expect(await sdk.renewSessionIfDue(token)).toBeNull();
    vi.setSystemTime(START_MS + YEAR_MS + 1000);
    expect(await sdk.verifySession(token)).toBeNull();
    expect(await sdk.renewSessionIfDue(token)).toBeNull();
  });
});
