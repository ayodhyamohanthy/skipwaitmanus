// AUTH-session-read-transient-503 (#7693; red first): a signed-in person whose session could not be checked because a
// durable account or revocation read failed (as during an API rollout) is told "could not check" with a retryable 503,
// never "signed out". Every invalid, expired, suspended, missing, reset or revoked session still answers signed out / 401,
// and nothing is ever authorized on the failure path. Synthetic fixtures only.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TRPCError } from "@trpc/server";
import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
import { SignJWT } from "jose";
import type { Request } from "express";

const SECRET = "test-secret-at-least-32-characters-long";
const PRIVATE = "SYNTHETIC_PRIVATE query secret-token person@example.test";
const mocks = vi.hoisted(() => ({ getUserByOpenId: vi.fn(), isSessionChainRevoked: vi.fn<(chain: string) => Promise<boolean>>() }));
vi.mock("./env", async importOriginal => {
  const actual = await importOriginal<typeof import("./env")>();
  return { ...actual, ENV: { ...actual.ENV, cookieSecret: "test-secret-at-least-32-characters-long", appId: "skipwait-app" } };
});
vi.mock("../db", async importOriginal => ({ ...(await importOriginal<typeof import("../db")>()), getUserByOpenId: mocks.getUserByOpenId }));
vi.mock("./sessionRevocations", async importOriginal => ({ ...(await importOriginal<typeof import("./sessionRevocations")>()), isSessionChainRevoked: mocks.isSessionChainRevoked }));

import { sdk, SessionReadUnavailableError } from "./sdk";
import { resolveDevIdentity, sessionReadWasUnavailable } from "./devAuth";
import { createContext, type TrpcContext } from "./context";
import { AUTH_TEMPORARILY_UNAVAILABLE_MSG } from "./trpc";
import * as trpc from "./trpc";
import { appRouter } from "../routers";
import { UNAUTHED_ERR_MSG, NOT_ADMIN_ERR_MSG } from "@shared/const";

const ACCOUNT = { id: 7, openId: "user_fixture", name: "Fixture", email: "fixture@example.test", role: "user", suspended: false, sessionsValidAfter: new Date(0) };
const key = new TextEncoder().encode(SECRET);
const cookie = async (overrides: { exp?: number; iss?: string } = {}) => {
  const iat = Math.floor(Date.now() / 1000) - 60;
  return new SignJWT({ openId: ACCOUNT.openId, appId: "skipwait-app", name: "Fixture" })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" }).setIssuer(overrides.iss ?? "https://skipwait.me").setAudience("skipwait-web")
    .setSubject(ACCOUNT.openId).setIssuedAt(iat).setJti(`jti-${Math.random()}`).setExpirationTime(overrides.exp ?? iat + 86400).sign(key);
};
const requestWith = (token?: string) => ({ headers: token ? { cookie: `app_session_id=${token}` } : {} }) as unknown as Request;
const contextFor = (req: Request) => createContext({ req, res: {} } as never);

beforeEach(() => {
  mocks.getUserByOpenId.mockReset().mockResolvedValue(ACCOUNT);
  mocks.isSessionChainRevoked.mockReset().mockResolvedValue(false);
});

describe("the session check keeps 'could not check' apart from 'signed out'", () => {
  it("a failed account read throws the typed error from verifySessionStrict, and verifySession still fails closed", async () => {
    const token = await cookie();
    mocks.getUserByOpenId.mockRejectedValue(new Error(PRIVATE));
    const thrown = await sdk.verifySessionStrict(token).catch((error: unknown) => error);
    expect(thrown).toBeInstanceOf(SessionReadUnavailableError);
    expect(String((thrown as Error).message)).toBe("SESSION_READ_UNAVAILABLE");
    expect(await sdk.verifySession(token)).toBeNull();
  });

  it("a failed revocation read is the same 'could not check', never access", async () => {
    const token = await cookie();
    mocks.isSessionChainRevoked.mockRejectedValue(new Error("SESSION_REVOCATION_READ_FAILED"));
    await expect(sdk.verifySessionStrict(token)).rejects.toBeInstanceOf(SessionReadUnavailableError);
    expect(await sdk.verifySession(token)).toBeNull();
  });

  it.each([
    ["no cookie", async () => undefined, () => undefined],
    ["a wrong-issuer cookie", () => cookie({ iss: "https://elsewhere.test" }), () => undefined],
    ["an expired cookie", () => cookie({ exp: Math.floor(Date.now() / 1000) - 10 }), () => undefined],
    ["a missing account", () => cookie(), () => mocks.getUserByOpenId.mockResolvedValue(undefined)],
    ["a suspended account", () => cookie(), () => mocks.getUserByOpenId.mockResolvedValue({ ...ACCOUNT, suspended: true })],
    ["a reset (sessionsValidAfter) session", () => cookie(), () => mocks.getUserByOpenId.mockResolvedValue({ ...ACCOUNT, sessionsValidAfter: new Date(Date.now() + 60_000) })],
    ["a revoked chain", () => cookie(), () => mocks.isSessionChainRevoked.mockResolvedValue(true)],
  ])("%s still answers null, not the typed error", async (_label, makeToken, arrange) => {
    const token = await makeToken();
    arrange();
    await expect(sdk.verifySessionStrict(token)).resolves.toBeNull();
    const req = requestWith(token);
    expect(await resolveDevIdentity(req)).toBeUndefined();
    expect(sessionReadWasUnavailable(req)).toBe(false);
    const ctx = await contextFor(req);
    expect(ctx.user).toBeNull();
    expect(ctx.authUnavailable).toBe(false);
  });

  it("the cookie resolver keeps every route's 401 (no identity) and marks the request; the tRPC context carries it", async () => {
    const token = await cookie();
    mocks.getUserByOpenId.mockRejectedValue(new Error(PRIVATE));
    const req = requestWith(token);
    expect(await resolveDevIdentity(req)).toBeUndefined();
    expect(sessionReadWasUnavailable(req)).toBe(true);
    const ctx = await contextFor(requestWith(token));
    expect(ctx.user).toBeNull();
    expect(ctx.authUnavailable).toBe(true);
  });

  it("reads the session account once per request, so a page's API burst cannot double the session load", async () => {
    const ctx = await contextFor(requestWith(await cookie()));
    expect(ctx.user).toMatchObject({ id: 7 });
    expect(ctx.authUnavailable).toBe(false);
    expect(mocks.getUserByOpenId).toHaveBeenCalledTimes(1);
  });

  it("a readable session resolves the person as before", async () => {
    const ctx = await contextFor(requestWith(await cookie()));
    expect(ctx.user).toMatchObject({ id: 7 });
    expect(ctx.authUnavailable).toBe(false);
  });
});

describe("a full request-pool queue is retried before calling the session unchecked (BUG-8041)", () => {
  it("retries an account read the pool refused and resolves the identity, never a 401", async () => {
    const token = await cookie();
    mocks.getUserByOpenId.mockReset()
      .mockRejectedValueOnce(new Error("Queue limit reached."))
      .mockRejectedValueOnce(new Error("Queue limit reached."))
      .mockResolvedValue(ACCOUNT);
    const req = requestWith(token);
    const identity = await resolveDevIdentity(req);
    expect(identity?.account.id).toBe(ACCOUNT.id);
    expect(sessionReadWasUnavailable(req)).toBe(false);
    expect(mocks.getUserByOpenId).toHaveBeenCalledTimes(3);
  });

  it("retries a revocation read the pool refused, then resolves the session", async () => {
    const token = await cookie();
    mocks.isSessionChainRevoked.mockReset()
      .mockRejectedValueOnce(new Error("Queue limit reached."))
      .mockResolvedValue(false);
    await expect(sdk.verifySessionStrict(token)).resolves.toMatchObject({ openId: ACCOUNT.openId });
    expect(mocks.isSessionChainRevoked).toHaveBeenCalledTimes(2);
  });

  it("still fails closed when the pool refusal persists, after bounded attempts", async () => {
    const token = await cookie();
    mocks.getUserByOpenId.mockReset().mockRejectedValue(new Error("Queue limit reached."));
    const req = requestWith(token);
    expect(await resolveDevIdentity(req)).toBeUndefined();
    expect(sessionReadWasUnavailable(req)).toBe(true);
    expect(mocks.getUserByOpenId).toHaveBeenCalledTimes(4);
  });

  it("does not wait or retry a non-queue account failure", async () => {
    const token = await cookie();
    mocks.getUserByOpenId.mockRejectedValue(new Error(PRIVATE));
    await expect(sdk.verifySessionStrict(token)).rejects.toBeInstanceOf(SessionReadUnavailableError);
    expect(mocks.getUserByOpenId).toHaveBeenCalledTimes(1);
  });
});

async function callTrpc(router: Parameters<typeof fetchRequestHandler>[0]["router"], path: string, ctx: Partial<TrpcContext>) {
  const res = await fetchRequestHandler({
    endpoint: "/api/trpc",
    req: new Request(`http://localhost/api/trpc/${path}`),
    router,
    createContext: () => ({ req: {}, res: {}, user: null, ...ctx }) as never,
    onError: () => undefined,
  });
  const text = await res.text();
  const body = JSON.parse(text);
  const data = body.result?.data;
  return { status: res.status, text, error: body.error?.json ?? body.error, data: data && typeof data === "object" && "json" in data ? data.json : data };
}

const probeRouter = trpc.router({
  needsUser: trpc.protectedProcedure.query(() => "ok"),
  needsAdmin: trpc.adminProcedure.query(() => "ok"),
});

describe("what the browser is told", () => {
  it("auth.me answers a retryable 503 with the neutral line when the session could not be checked", async () => {
    const result = await callTrpc(appRouter, "auth.me", { authUnavailable: true });
    expect(result.status).toBe(503);
    expect(result.error.message).toBe(AUTH_TEMPORARILY_UNAVAILABLE_MSG);
    expect(result.error.data).toMatchObject({ code: "SERVICE_UNAVAILABLE", httpStatus: 503, path: "auth.me" });
    expect(result.text).not.toMatch(/SYNTHETIC_PRIVATE|secret-token|person@example|SESSION_READ_UNAVAILABLE|stack/);
  });

  it("auth.me still answers null for a signed-out request", async () => {
    const result = await callTrpc(appRouter, "auth.me", { authUnavailable: false });
    expect(result.status).toBe(200);
    expect(result.data).toBeNull();
  });

  it("protected and admin procedures answer 503 on an unchecked session and keep 401/403 otherwise", async () => {
    for (const path of ["needsUser", "needsAdmin"]) {
      const unchecked = await callTrpc(probeRouter, path, { authUnavailable: true });
      expect(unchecked.status).toBe(503);
      expect(unchecked.error.message).toBe(AUTH_TEMPORARILY_UNAVAILABLE_MSG);
    }
    const signedOut = await callTrpc(probeRouter, "needsUser", {});
    expect(signedOut.status).toBe(401);
    expect(signedOut.error.message).toBe(UNAUTHED_ERR_MSG);
    const notAdmin = await callTrpc(probeRouter, "needsAdmin", {});
    expect(notAdmin.status).toBe(403);
    expect(notAdmin.error.message).toBe(NOT_ADMIN_ERR_MSG);
  });

  it("a signed-in user is never refused because of a stale mark", async () => {
    const user = { ...ACCOUNT, loginMethod: "email", createdAt: new Date(), updatedAt: new Date(), lastSignedIn: new Date() };
    const result = await callTrpc(probeRouter, "needsUser", { user: user as never, authUnavailable: true });
    expect(result.status).toBe(200);
  });

  it("any other 503 keeps a neutral line, never its own message", () => {
    const error = new TRPCError({ code: "SERVICE_UNAVAILABLE", message: PRIVATE });
    expect(trpc.clientSafeErrorMessage(error)).toBe("This is temporarily unavailable. Please try again.");
  });
});
