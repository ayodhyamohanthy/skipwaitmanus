import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Request, Response } from "express";
import { GoogleOneTapCeremonyError, type GoogleOneTapCeremony } from "./googleOneTapCeremony";
import { GoogleOneTapIdentityError } from "./googleOneTapIdentity";
import { registerGoogleOneTapRoutes, type GoogleOneTapRouteOptions } from "./workosAuth";

const sentry = vi.hoisted(() => ({ capture: vi.fn() }));
vi.mock("../sentry", async importOriginal => ({
  ...(await importOriginal<typeof import("../sentry")>()),
  captureServerError: sentry.capture,
}));

const now = new Date("2026-12-15T10:00:00.000Z");
const proof = { subject: "google-sub-1", email: "seeker@gmail.com", emailAuthoritative: true };
const binding = {
  user: { id: "user_ABC123", email: "seeker@gmail.com", emailVerified: true as const, externalId: null, firstName: null, lastName: null },
  googleSubject: proof.subject, reservedExternalId: "google-one-tap:v1:abc",
};

type HarnessOverrides = {
  ceremonyError?: Error;
  resolverError?: Error;
  blocked?: boolean;
  standing?: string;
  loginError?: Error;
};

function harness(overrides: HarnessOverrides = {}) {
  const app = express();
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));
  const issue = vi.fn(async () => ({ nonce: "n".repeat(43), ceremonyToken: "ceremony-token-1", expiresAt: new Date(now.getTime() + 300_000) }));
  const consume = vi.fn(async () => {
    if (overrides.ceremonyError) throw overrides.ceremonyError;
    return proof;
  });
  const ceremony: GoogleOneTapCeremony = { issue, consume };
  const resolver = {
    resolve: vi.fn(async () => {
      if (overrides.resolverError) throw overrides.resolverError;
      return binding;
    }),
  };
  const completeLogin = vi.fn(async (_req: Request, res: Response) => {
    if (overrides.loginError) throw overrides.loginError;
    if (overrides.blocked) return { status: "blocked" as const, code: "ACCOUNT_NOT_ACTIVE" as const };
    res.cookie("app_session_id", "session-cookie", { httpOnly: true, secure: true });
    return { status: "signed_in" as const, openId: "workos_user_ABC123", userId: 42 };
  });
  const emailStanding = vi.fn(async () => overrides.standing ?? "seeker");
  const options: GoogleOneTapRouteOptions = {
    enabled: () => true,
    ceremony,
    resolver,
    completeLogin: completeLogin as unknown as GoogleOneTapRouteOptions["completeLogin"],
    emailStanding: emailStanding as unknown as GoogleOneTapRouteOptions["emailStanding"],
  };
  registerGoogleOneTapRoutes(app, options);
  return { app, issue, consume, resolver, completeLogin, emailStanding };
}

const origin = { Host: "localhost", Origin: "http://localhost" };
const cookieHeader = "skipwait_one_tap_ceremony=ceremony-token-1";

beforeEach(() => sentry.capture.mockClear());

describe("D-510 One Tap availability and ceremony routes", () => {
  it("stays off by default and answers 404 on both endpoints", async () => {
    const app = express();
    registerGoogleOneTapRoutes(app, { enabled: () => false });
    const availability = await request(app).get("/api/auth/device-auto-prompt/availability");
    expect(availability.status).toBe(200);
    expect(availability.body).toEqual({ enabled: false, oneTap: false });
    expect(availability.headers["cache-control"]).toBe("private, no-store");
    expect((await request(app).post("/api/auth/one-tap/ceremony").send({})).status).toBe(404);
    expect((await request(app).post("/api/auth/one-tap/verify").send({})).status).toBe(404);
  });

  it("reports One Tap ready only when the switch is on and a ceremony can be issued", async () => {
    const { app } = harness();
    expect((await request(app).get("/api/auth/device-auto-prompt/availability")).body).toEqual({ enabled: true, oneTap: true });
    const saved = { id: process.env.VITE_GOOGLE_ONE_TAP_CLIENT_ID, secret: process.env.WORKOS_COOKIE_PASSWORD };
    delete process.env.VITE_GOOGLE_ONE_TAP_CLIENT_ID;
    delete process.env.WORKOS_COOKIE_PASSWORD;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const bare = express();
      registerGoogleOneTapRoutes(bare, { enabled: () => true });
      expect((await request(bare).get("/api/auth/device-auto-prompt/availability")).body).toEqual({ enabled: true, oneTap: false });
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("One Tap stays hidden"));
    } finally {
      warn.mockRestore();
      if (saved.id === undefined) delete process.env.VITE_GOOGLE_ONE_TAP_CLIENT_ID; else process.env.VITE_GOOGLE_ONE_TAP_CLIENT_ID = saved.id;
      if (saved.secret === undefined) delete process.env.WORKOS_COOKIE_PASSWORD; else process.env.WORKOS_COOKIE_PASSWORD = saved.secret;
    }
  });

  it("issues a nonce and an HttpOnly browser-bound ceremony cookie", async () => {
    const { app, issue } = harness();
    const res = await request(app).post("/api/auth/one-tap/ceremony").set(origin).send({});
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ nonce: "n".repeat(43), expiresAt: "2026-12-15T10:05:00.000Z" });
    const cookie = String(res.headers["set-cookie"]);
    expect(cookie).toContain("skipwait_one_tap_ceremony=ceremony-token-1");
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Lax");
    expect(cookie).toContain("Path=/api/auth/one-tap");
    expect(issue).toHaveBeenCalledTimes(1);
  });

  it("refuses a cross-site or non-JSON ceremony request before issuing", async () => {
    const { app, issue } = harness();
    expect((await request(app).post("/api/auth/one-tap/ceremony").set("Host", "localhost").set("Origin", "https://evil.example").send({})).status).toBe(403);
    expect((await request(app).post("/api/auth/one-tap/ceremony").set("Host", "localhost").set("Content-Type", "text/plain").send("{}")).status).toBe(403);
    expect(issue).not.toHaveBeenCalled();
  });
});

describe("D-510 One Tap verification route", () => {
  async function verify(body: object = { credential: "google-jwt" }, overrides: HarnessOverrides = {}, cookie = cookieHeader) {
    const ctx = harness(overrides);
    const res = await request(ctx.app).post("/api/auth/one-tap/verify").set(origin).set("Cookie", cookie).send(body);
    return { ...ctx, res };
  }

  it("consumes the ceremony, resolves the canonical user and signs in through the shared login path", async () => {
    const { res, consume, resolver, completeLogin, emailStanding } = await verify({ credential: "google-jwt", returnTo: "/explore/acme?x=1" });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ signedIn: true, redirectTo: "/explore/acme?x=1" });
    expect(consume).toHaveBeenCalledWith({ ceremonyToken: "ceremony-token-1", credential: "google-jwt" });
    expect(resolver.resolve).toHaveBeenCalledWith(proof);
    expect(emailStanding).toHaveBeenCalledWith("seeker@gmail.com", { workosUserId: "user_ABC123", rule: "social" });
    expect(completeLogin).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
      user: { id: "user_ABC123", email: "seeker@gmail.com", emailVerified: true, firstName: null, lastName: null },
    });
    expect(String(res.headers["set-cookie"])).toContain("app_session_id=session-cookie");
  });

  it("never redirects outside this origin", async () => {
    expect((await verify({ credential: "google-jwt", returnTo: "https://evil.example/x" })).res.body.redirectTo).toBe("/explore");
    expect((await verify({ credential: "google-jwt", returnTo: "//evil.example" })).res.body.redirectTo).toBe("/explore");
    expect((await verify({ credential: "google-jwt", returnTo: "/pricing" })).res.body.redirectTo).toBe("/explore");
    expect((await verify({ credential: "google-jwt", returnTo: "/" })).res.body.redirectTo).toBe("/explore");
  });

  it("refuses a missing cookie or malformed body before consuming", async () => {
    const missing = await verify({ credential: "google-jwt" }, {}, "");
    expect(missing.res.status).toBe(400);
    expect(missing.consume).not.toHaveBeenCalled();
    const malformed = await verify({ credential: "" });
    expect(malformed.res.status).toBe(400);
    expect(malformed.consume).not.toHaveBeenCalled();
  });

  it.each([
    ["proof_invalid", 400],
    ["ceremony_invalid", 400],
    ["replayed", 400],
    ["unavailable", 503],
  ] as const)("maps ceremony error %s to %d without leaking details", async (code, status) => {
    const { res, completeLogin } = await verify({ credential: "google-jwt" }, { ceremonyError: new GoogleOneTapCeremonyError(code) });
    expect(res.status).toBe(status);
    expect(JSON.stringify(res.body)).not.toContain("ceremony-token-1");
    expect(completeLogin).not.toHaveBeenCalled();
  });

  it.each(["link_required", "identity_conflict"] as const)("continues identity %s to Google sign-in with the email prefilled", async code => {
    const { res, completeLogin } = await verify(
      { credential: "google-jwt", returnTo: "/explore/acme?x=1" },
      { resolverError: new GoogleOneTapIdentityError(code) },
    );
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("use_another_method");
    expect(res.body.error).toMatch(/Google/);
    const destination = new URL(res.body.redirectTo, "http://localhost");
    expect(destination.pathname).toBe("/api/auth/workos/sign-in");
    expect(destination.searchParams.get("provider")).toBe("google");
    expect(destination.searchParams.get("login_hint")).toBe("seeker@gmail.com");
    expect(destination.searchParams.get("returnTo")).toBe("/explore/acme?x=1");
    expect(completeLogin).not.toHaveBeenCalled();
  });

  it("keeps the Google sign-in continuation on this origin", async () => {
    const { res } = await verify(
      { credential: "google-jwt", returnTo: "https://evil.example/x" },
      { resolverError: new GoogleOneTapIdentityError("link_required") },
    );
    expect(new URL(res.body.redirectTo, "http://localhost").searchParams.get("returnTo")).toBe("/explore");
  });

  it("names the closed upstream failure in Sentry when the identity provider is unavailable", async () => {
    class UpstreamFailure extends Error {
      readonly code = "not_found";
      readonly status = 404;
      constructor() { super("WorkOS said seeker@gmail.com and token_secret were missing"); this.name = "WorkOSError"; }
    }
    const { res } = await verify({ credential: "google-jwt" }, { resolverError: new UpstreamFailure() });
    expect(res.status).toBe(503);
    expect(sentry.capture).toHaveBeenCalledWith(expect.objectContaining({ message: "ONE_TAP_IDENTITY_UNAVAILABLE" }), expect.objectContaining({
      route: "/api/auth/one-tap/verify", stage: "identity", upstream: "WorkOSError:not_found",
    }));
    const recorded = JSON.stringify(sentry.capture.mock.calls.at(-1));
    expect(recorded).not.toContain("seeker@gmail.com");
    expect(recorded).not.toContain("token_secret");
  });

  it("names the ceremony stage and its closed code in Sentry", async () => {
    const { res } = await verify({ credential: "google-jwt" }, { ceremonyError: new GoogleOneTapCeremonyError("unavailable") });
    expect(res.status).toBe(503);
    expect(sentry.capture).toHaveBeenCalledWith(expect.objectContaining({ message: "ONE_TAP_CEREMONY_UNAVAILABLE" }), expect.objectContaining({
      route: "/api/auth/one-tap/verify", stage: "ceremony", code: "unavailable", upstream: "GoogleOneTapCeremonyError:unavailable",
    }));
  });

  it("names the session stage and its closed upstream failure in Sentry", async () => {
    class SessionWriteError extends Error {
      readonly status = 503;
      constructor() { super("session store rejected seeker@gmail.com"); this.name = "SessionError"; }
    }
    const { res } = await verify({ credential: "google-jwt" }, { loginError: new SessionWriteError() });
    expect(res.status).toBe(503);
    expect(sentry.capture).toHaveBeenCalledWith(expect.objectContaining({ message: "ONE_TAP_SESSION_FAILED" }), expect.objectContaining({
      route: "/api/auth/one-tap/verify", stage: "session", upstream: "SessionError:503",
    }));
    expect(JSON.stringify(sentry.capture.mock.calls.at(-1))).not.toContain("seeker@gmail.com");
  });

  it("refuses a referrer's verified work email and sends the person to the work-email code", async () => {
    const { res, completeLogin } = await verify({ credential: "google-jwt" }, { standing: "referrer_work_email" });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("use_work_email_code");
    expect(res.body.redirectTo).toContain("intent=referrer");
    expect(completeLogin).not.toHaveBeenCalled();
  });

  it("refuses a blocked account without setting a session", async () => {
    const { res } = await verify({ credential: "google-jwt" }, { blocked: true });
    expect(res.status).toBe(403);
    expect(res.body.error).toContain("not active");
    expect(String(res.headers["set-cookie"] ?? "")).not.toContain("app_session_id=session-cookie");
  });
});
