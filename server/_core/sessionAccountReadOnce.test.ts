// BUG-8042 (live QA seeker /ask 401s; refs #8042): every authenticated request read its account twice -
// verifySessionStrict read it (readAccount -> getUserByOpenId) and resolveDevIdentity read it again - so a page
// that fires a dozen API calls at load (the /ask page) spent ~7 session queries per call and filled the request
// pool's queue. A session read refused there answered 401 "Sign in..." on routes whose session was valid.
// One account read per request, with every refusal answer kept exactly as it was.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SignJWT } from "jose";
import type { Request } from "express";

const SECRET = "test-secret-at-least-32-characters-long";
const mocks = vi.hoisted(() => ({ getUserByOpenId: vi.fn(), isSessionChainRevoked: vi.fn<(chain: string) => Promise<boolean>>() }));
vi.mock("./env", async importOriginal => {
  const actual = await importOriginal<typeof import("./env")>();
  return { ...actual, ENV: { ...actual.ENV, cookieSecret: "test-secret-at-least-32-characters-long", appId: "skipwait-app" } };
});
vi.mock("../db", async importOriginal => ({ ...(await importOriginal<typeof import("../db")>()), getUserByOpenId: mocks.getUserByOpenId }));
vi.mock("./sessionRevocations", async importOriginal => ({ ...(await importOriginal<typeof import("./sessionRevocations")>()), isSessionChainRevoked: mocks.isSessionChainRevoked }));

import { sdk, SessionReadUnavailableError } from "./sdk";
import { resolveDevIdentity, sessionReadWasUnavailable } from "./devAuth";

const ACCOUNT = { id: 7, openId: "user_fixture", name: "Fixture", email: "fixture@example.test", role: "user", suspended: false, sessionsValidAfter: new Date(0) };
const key = new TextEncoder().encode(SECRET);
const cookie = async () => {
  const iat = Math.floor(Date.now() / 1000) - 60;
  return new SignJWT({ openId: ACCOUNT.openId, appId: "skipwait-app", name: "Fixture" })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" }).setIssuer("https://skipwait.me").setAudience("skipwait-web")
    .setSubject(ACCOUNT.openId).setIssuedAt(iat).setJti(`jti-${Math.random()}`).setExpirationTime(iat + 86400).sign(key);
};
const requestWith = (token: string) => ({ headers: { cookie: `app_session_id=${token}` } }) as unknown as Request;

beforeEach(() => {
  mocks.getUserByOpenId.mockReset().mockResolvedValue(ACCOUNT);
  mocks.isSessionChainRevoked.mockReset().mockResolvedValue(false);
});

describe("one account read per authenticated request (BUG-8042)", () => {
  it("resolving the identity reads the account once, not once in the check and again in the resolver", async () => {
    const identity = await resolveDevIdentity(requestWith(await cookie()));
    expect(identity).toMatchObject({ account: { id: 7, openId: "user_fixture" } });
    expect(mocks.getUserByOpenId).toHaveBeenCalledTimes(1);
  });

  it("a refused account read still answers 'could not check', marks the request and never authorizes", async () => {
    mocks.getUserByOpenId.mockRejectedValue(new Error("Queue limit reached"));
    const req = requestWith(await cookie());
    expect(await resolveDevIdentity(req)).toBeUndefined();
    expect(sessionReadWasUnavailable(req)).toBe(true);
  });

  it("keeps verifySessionStrict's session and refusal answers", async () => {
    const token = await cookie();
    await expect(sdk.verifySessionStrict(token)).resolves.toMatchObject({ openId: ACCOUNT.openId });
    await expect(sdk.verifySessionStrict(null)).resolves.toBeNull();
    mocks.isSessionChainRevoked.mockResolvedValue(true);
    await expect(sdk.verifySessionStrict(token)).resolves.toBeNull();
    mocks.isSessionChainRevoked.mockRejectedValue(new Error("read failed"));
    await expect(sdk.verifySessionStrict(token)).rejects.toBeInstanceOf(SessionReadUnavailableError);
  });
});
