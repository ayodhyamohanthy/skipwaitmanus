import express from "express";
import request from "supertest";
import { SignJWT, decodeJwt } from "jose";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HOSTED_LINK_COOKIE, signHostedLink } from "./hostedAccountSwitch";

const authUrl = vi.fn();
const authenticate = vi.fn(async () => ({ user: { id: "user_test", email: "test@example.com", firstName: "Test", lastName: "User" } }));
const account = { id: 1, openId: "workos_user_test", name: "Test User", email: "test@example.com", loginMethod: "workos", role: "user", suspended: false, sessionsValidAfter: new Date(0), createdAt: new Date(0), updatedAt: new Date(0), lastSignedIn: new Date(0) };
const accounts = vi.hoisted(() => new Map<string, Record<string, unknown>>());
const resolveLoginIdentity = vi.hoisted(() => vi.fn());
const standings = vi.hoisted(() => ({ byEmail: new Map<string, string>(), referrerDomains: new Set<string>(), calls: [] as Array<[string, string | undefined]> }));
const hosted = vi.hoisted(() => ({ list: vi.fn(async () => ({ data: [{ id: "session_live", status: "active" }] })), revoke: vi.fn(async () => {}) }));
const authEvents = vi.hoisted(() => ({ record: vi.fn(async () => undefined) }));
const revocations = vi.hoisted(() => ({
  chains: new Set<string>(),
  isSessionChainRevoked: vi.fn<(chain: string) => Promise<boolean>>(),
  revokeSessionChain: vi.fn<(input: { sessionChainId: string; userId: number; revokedAt: Date }) => Promise<void>>(),
}));
const logoutErrors = vi.hoisted(() => ({ capture: vi.fn() }));
vi.mock("./sessionRevocations", () => revocations);
vi.mock("../sentry", () => ({ captureServerError: logoutErrors.capture }));
beforeEach(() => {
  revocations.chains.clear();
  revocations.isSessionChainRevoked.mockReset().mockImplementation(async chain => revocations.chains.has(chain));
  revocations.revokeSessionChain.mockReset().mockImplementation(async input => { revocations.chains.add(input.sessionChainId); });
  hosted.list.mockReset().mockResolvedValue({ data: [{ id: "session_live", status: "active" }] });
  hosted.revoke.mockReset().mockResolvedValue(undefined);
  logoutErrors.capture.mockClear();
});
vi.mock("../authEvents", () => ({ recordAuthEvent: authEvents.record }));
vi.mock("../db", () => ({
  upsertUser: vi.fn(),
  getDb: vi.fn(async () => ({})),
  getUserByOpenId: vi.fn(async (openId: string) => openId === account.openId ? account : accounts.get(openId)),
  revokeUserSessions: vi.fn(async (openId: string) => { const row = openId === account.openId ? account : accounts.get(openId); if (row) row.sessionsValidAfter = new Date(Date.now() + 1000); }),
  resolveLoginIdentity,
  listWorkosSubjectsForUser: vi.fn(async (userId: number) => userId === 1 ? ["user_test"] : []),
}));
function defaultResolve(input: { openId: string; name: string; email: string }) {
  if (input.openId === account.openId) return account;
  const row = accounts.get(input.openId) ?? { ...account, id: accounts.size + 2, openId: input.openId, name: input.name, email: input.email };
  accounts.set(input.openId, row);
  return row;
}
resolveLoginIdentity.mockImplementation(async (input: { openId: string; name: string; email: string }) => defaultResolve(input));
const registrarFactory = vi.hoisted(() => ({
  registrar: undefined as unknown as (app: import("express").Express) => void,
}));

vi.mock("@workos-inc/node", () => {
  return {
    WorkOS: class {
      userManagement = {
        authenticateWithCode: authenticate,
        listSessions: hosted.list,
        revokeSession: hosted.revoke,
        getAuthorizationUrl: (options: { screenHint?: string; loginHint?: string; redirectUri: string }) => {
          authUrl(options);
          return `https://api.workos.com/user_management/authorize?screen=${options.screenHint ?? ""}&login=${options.loginHint ?? ""}&redirect=${encodeURIComponent(options.redirectUri)}`;
        },
      };
    },
  };
});

async function buildApp(env: Record<string, string | undefined>, extra: { continuity?: import("./workosSession").ContinuityGoogleLinkDispatch } = {}) {
  vi.resetModules();
  const previous = Object.entries(env).map(([key, value]) => [key, process.env[key]] as const);
  Object.entries(env).forEach(([key, value]) => { if (value === undefined) delete process.env[key]; else process.env[key] = value; });
  const { createWorkosAuthRoutesRegistrar } = await import("./workosAuth");
  const app = express();
  registrarFactory.registrar = createWorkosAuthRoutesRegistrar({ workos: undefined, password: { emailStanding: async (email, lookup) => { standings.calls.push([email, lookup?.workosUserId]); const exact = standings.byEmail.get(email.trim().toLowerCase()); if (!exact && lookup?.rule !== "social" && standings.referrerDomains.has(email.trim().toLowerCase().split("@")[1] ?? "")) return "referrer_work_email"; return (exact ?? "unknown") as never; } }, ...extra });
  registrarFactory.registrar(app);
  app.get("/session-proof", async (req, res) => {
    const { resolveWorkosIdentity } = await import("./workosAuth");
    const identity = await resolveWorkosIdentity(req);
    return identity ? res.json({ openId: identity.account.openId }) : res.status(401).json({ error: "Unauthorized" });
  });
  return { app, restore: () => previous.forEach(([key, value]) => { if (value === undefined) delete process.env[key]; else process.env[key] = value; }) };
}

const baseEnv = {
  WORKOS_CLIENT_ID: "client_test",
  WORKOS_API_KEY: "sk_test_key",
  WORKOS_COOKIE_PASSWORD: "c".repeat(32),
  JWT_SECRET: "test-secret-at-least-32-characters-long",
  VITE_APP_ID: "skipwait",
  SKIPWAIT_ADMIN_EMAIL: "ayodhyamohanthy@gmail.com",
  ENABLE_ADMIN_BOOTSTRAP: undefined,
  WORKOS_REDIRECT_URI: "https://skipwait.me/api/auth/workos/callback",
  WORKOS_POST_SIGNIN_PATH: undefined,
};

describe("role-aware WorkOS sign-in entries", () => {
  afterEach(() => { vi.restoreAllMocks(); authUrl.mockClear(); });

  it("sends the administrator gate to AuthKit with the admin state marker and login hint for the durable admin only", { timeout: 20000 }, async () => {
    const { app, restore } = await buildApp({ ...baseEnv });
    const allowed = await request(app).get("/api/auth/workos/admin?email=ayodhyamohanthy@gmail.com");
    expect(allowed.status).toBe(302);
    expect(authUrl).toHaveBeenCalledWith(expect.objectContaining({ loginHint: "ayodhyamohanthy@gmail.com", screenHint: "sign-in", state: "skipwait-admin" }));
    const denied = await request(app).get("/api/auth/workos/admin?email=someone@gmail.com");
    expect(denied.status).toBe(403);
    const deniedNoEmail = await request(app).get("/api/auth/workos/admin");
    expect(deniedNoEmail.status).toBe(403);
    const wrongLocalPart = await request(app).get("/api/auth/workos/admin?email=someone@skipwait.me");
    expect(wrongLocalPart.status).toBe(403);
    expect(authUrl).toHaveBeenCalledTimes(1);
    restore();
  });


  it("uses sign-in while the one-time bootstrap flag is explicitly enabled", { timeout: 20000 }, async () => {
    const { app, restore } = await buildApp({ ...baseEnv, ENABLE_ADMIN_BOOTSTRAP: "true" });
    expect((await request(app).get("/api/auth/workos/admin?email=ayodhyamohanthy@gmail.com")).status).toBe(302);
    expect(authUrl).toHaveBeenLastCalledWith(expect.objectContaining({ screenHint: "sign-in", state: "skipwait-admin-bootstrap", loginHint: "ayodhyamohanthy@gmail.com" }));
    restore();
  });

  it("a provider-less or unknown-provider start never reaches hosted AuthKit (D-030, D-049)", { timeout: 20000 }, async () => {
    const { app, restore } = await buildApp({ ...baseEnv });
    try {
      for (const route of ["sign-in", "sign-up"]) {
        for (const provider of [undefined, "AppleOAuth", "apple", "authkit", "constructor", "__proto__", "toString"]) {
          authUrl.mockClear();
          const response = await request(app).get(`/api/auth/workos/${route}`).query(provider === undefined ? { returnTo: "/plans" } : { returnTo: "/plans", provider });
          expect(response.status, `${route} provider=${String(provider)}`).toBe(302);
          expect(response.headers.location).toBe("/sign-in?returnTo=%2Fplans");
          expect(response.headers["cache-control"]).toBe("no-store");
          expect(response.headers["set-cookie"]).toBeUndefined();
          expect(authUrl).not.toHaveBeenCalled();
        }
      }
      expect((await request(app).get("/api/auth/workos/sign-in")).headers.location).toBe("/sign-in");
      for (const unsafe of ["https://evil.example/plans", "//evil.example", "/api/auth/workos/sign-in", "/sign-in"]) {
        expect((await request(app).get("/api/auth/workos/sign-in").query({ returnTo: unsafe })).headers.location).toBe("/sign-in");
      }
      const google = await request(app).get("/api/auth/workos/sign-in").query({ returnTo: "/plans", provider: "google" });
      expect(google.status).toBe(302);
      expect(google.headers.location).toContain("https://api.workos.com/user_management/authorize");
      expect(authUrl).toHaveBeenCalledTimes(1);
      expect(authUrl).toHaveBeenLastCalledWith(expect.objectContaining({ provider: "GoogleOAuth" }));
    } finally { restore(); }
  });

  it("forwards a valid typed email as the provider login hint and drops anything else", { timeout: 20000 }, async () => {
    const { app, restore } = await buildApp({ ...baseEnv });
    await request(app).get("/api/auth/workos/sign-in").query({ provider: "google", login_hint: "  Asha@Example.com " });
    expect((authUrl.mock.calls.at(-1)?.[0] as { loginHint?: string }).loginHint).toBe("asha@example.com");
    for (const bad of ["not-an-email", `${"a".repeat(320)}@example.com`, "a b@example.com"]) {
      await request(app).get("/api/auth/workos/sign-in").query({ provider: "google", login_hint: bad });
      expect((authUrl.mock.calls.at(-1)?.[0] as { loginHint?: string }).loginHint).toBeUndefined();
    }
    restore();
  });
});

describe("state-bound authentication return", () => {
  afterEach(() => { vi.useRealTimers(); authenticate.mockClear(); });

  it.each(["/premium?role=referrer&quantity=7&currency=INR", "/plans?role=job_seeker&plan=max&currency=USD", "https://skipwait.me/premium?role=job_seeker"]) ("restores %s after provider authentication, including an existing session", async returnTo => {
    const { app, restore } = await buildApp(baseEnv);
    try {
      const agent = request.agent(app);
      const entry = await agent.get("/api/auth/workos/sign-in").set("Cookie", "app_session_id=existing-session").query({ returnTo, provider: "google" });
      const state = authUrl.mock.calls.at(-1)![0].state;
      expect(entry.headers["set-cookie"][0]).toContain("HttpOnly");
      expect(entry.headers["set-cookie"][0]).toContain("SameSite=Lax");
      expect(state).not.toBe("skipwait-auth");
      const callback = await agent.get("/api/auth/workos/callback").set("X-Forwarded-Proto", "https").query({ code: "provider-code", state, returnTo: "/" });
      expect(callback.status).toBe(302);
      expect(callback.headers.location).toBe(returnTo.replace("https://skipwait.me", ""));
      const sessionCookie = callback.headers["set-cookie"].find((value: string) => value.startsWith("app_session_id="));
      expect(sessionCookie).toContain("Path=/");
      expect(sessionCookie).toContain("HttpOnly");
      expect(sessionCookie).toContain("Secure");
      expect(sessionCookie).toContain("SameSite=Lax");
      const authenticated = await request(app).get("/session-proof").set("Cookie", sessionCookie!.split(";")[0]);
      expect(authenticated.status).toBe(200);
      expect(authenticated.body).toMatchObject({ openId: "workos_user_test" });
      expect((await agent.get("/api/auth/workos/callback").query({ code: "provider-code", state })).status).toBe(400);
    } finally { restore(); }
  });

  it.each(["https://other.example/premium", "//other.example", "/\\\\other.example", "/api/auth/workos/sign-in", "/..//other.example"]) ("does not redirect outside the app for %s", async returnTo => {
    const { app, restore } = await buildApp(baseEnv);
    try {
      const agent = request.agent(app);
      await agent.get("/api/auth/workos/sign-up").query({ returnTo, provider: "google" });
      const state = authUrl.mock.calls.at(-1)![0].state;
      const callback = await agent.get("/api/auth/workos/callback").query({ code: "provider-code", state });
      expect(callback.status).toBe(302);
      expect(callback.headers.location).toBe("/explore");
    } finally { restore(); }
  });

  it.each(["missing", "mismatched", "tampered", "expired", "raw-return"]) ("rejects %s state binding before contacting the provider", async failure => {
    const { app, restore } = await buildApp(baseEnv);
    try {
      const entry = await request(app).get("/api/auth/workos/sign-in").query({ returnTo: "/premium?role=referrer", provider: "google" });
      let state = authUrl.mock.calls.at(-1)![0].state;
      let cookie = entry.headers["set-cookie"][0].split(";")[0];
      if (failure === "mismatched") state = "wrong-state";
      if (failure === "raw-return") state = "return=%2Fpremium";
      if (failure === "tampered") cookie += "x";
      if (failure === "expired") { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(Date.now() + 11 * 60_000); }
      const callback = await request(app).get("/api/auth/workos/callback").set("Cookie", failure === "missing" ? "" : cookie).query({ code: "provider-code", state });
      expect(callback.status).toBe(400);
      expect(authenticate).not.toHaveBeenCalled();
    } finally { restore(); }
  });

  it("retains the admin destination and exact-email check", async () => {
    const { app, restore } = await buildApp(baseEnv);
    try {
      // The administrator plane keeps its own exact-email gate; it is not a seeker sign-in, so a founder whose
      // admin address is also a verified work email still reaches /admin.
      standings.byEmail.set(baseEnv.SKIPWAIT_ADMIN_EMAIL, "referrer_work_email");
      authenticate.mockResolvedValueOnce({ user: { id: "user_admin", email: baseEnv.SKIPWAIT_ADMIN_EMAIL, firstName: "Admin", lastName: "User" } });
      const allowed = await request(app).get("/api/auth/workos/callback").query({ code: "provider-code", state: "skipwait-admin", returnTo: "/premium" });
      expect(allowed.headers.location).toBe("/admin/users");
      standings.byEmail.clear();
      expect((await request(app).get("/api/auth/workos/callback").query({ code: "provider-code", state: "skipwait-admin" })).status).toBe(403);
    } finally { restore(); }
  });
});

describe("administrator callback equality",()=>{
 it("accepts only the provider-returned exact configured address",async()=>{const {adminCallbackAllowed}=await import("./workosAuth");expect(adminCallbackAllowed({email:"ayodhya@skipwait.me",state:"skipwait-admin",configuredEmail:"ayodhya@skipwait.me"})).toBe(true);expect(adminCallbackAllowed({email:"someone@skipwait.me",state:"skipwait-admin",configuredEmail:"ayodhya@skipwait.me"})).toBe(false);expect(adminCallbackAllowed({email:"ayodhya@gmail.com",state:"skipwait-admin",configuredEmail:"ayodhya@skipwait.me"})).toBe(false)});
 it("rejects a stale bootstrap callback after the flag is removed",async()=>{const {adminCallbackAllowed}=await import("./workosAuth");expect(adminCallbackAllowed({email:"ayodhya@skipwait.me",state:"skipwait-admin-bootstrap",configuredEmail:"ayodhya@skipwait.me",bootstrapEnabled:false})).toBe(false);expect(adminCallbackAllowed({email:"ayodhya@skipwait.me",state:"skipwait-admin-bootstrap",configuredEmail:"ayodhya@skipwait.me",bootstrapEnabled:true})).toBe(true)});
});

describe("canonical WorkOS callback session", () => {
  afterEach(() => { authenticate.mockClear(); resolveLoginIdentity.mockClear(); resolveLoginIdentity.mockImplementation(async (input: { openId: string; name: string; email: string }) => defaultResolve(input)); accounts.clear(); account.sessionsValidAfter = new Date(0); });

  async function signIn(app: import("express").Express) {
    const agent = request.agent(app);
    await agent.get("/api/auth/workos/sign-in").query({ returnTo: "/premium", provider: "google" });
    const state = authUrl.mock.calls.at(-1)![0].state;
    return agent.get("/api/auth/workos/callback").query({ code: "provider-code", state });
  }

  it("resolves through the canonical resolver with the provider's verified-email evidence", async () => {
    const { app, restore } = await buildApp(baseEnv);
    try {
      authenticate.mockResolvedValueOnce({ user: { id: "user_test", email: "Test@Example.com", emailVerified: true, firstName: "Test", lastName: "User" } });
      expect((await signIn(app)).status).toBe(302);
      expect(resolveLoginIdentity).toHaveBeenCalledWith({ provider: "workos", subject: "user_test", openId: "workos_user_test", email: "Test@Example.com", emailVerified: true, name: "Test User", loginMethod: "workos" });
      authenticate.mockResolvedValueOnce({ user: { id: "user_test", email: "test@example.com", firstName: "Test", lastName: "User" } });
      await signIn(app);
      expect(resolveLoginIdentity.mock.calls.at(-1)![0].emailVerified).toBe(false);
    } finally { restore(); }
  });

  // S-11: an email's local part next to a company name rebuilds the address (P0-referrer-exposure), so a new
  // account takes no name from the email when WorkOS has none.
  it("a WorkOS user with no first or last name creates an unnamed account, never one named after the email", async () => {
    const { app, restore } = await buildApp(baseEnv);
    try {
      for (const names of [{}, { firstName: null, lastName: null }, { firstName: "", lastName: "" }]) {
        authenticate.mockResolvedValueOnce({ user: { id: "user_noname", email: "asha.k@corp.example", emailVerified: true, ...names } } as never);
        const callback = await signIn(app);
        expect(callback.status).toBe(302);
        expect(resolveLoginIdentity.mock.calls.at(-1)![0]).toEqual(expect.objectContaining({ subject: "user_noname", name: null }));
        const cookie = callback.headers["set-cookie"].find((value: string) => value.startsWith("app_session_id="))!.split(";")[0];
        expect(JSON.stringify(decodeJwt(cookie.slice("app_session_id=".length)))).not.toContain("asha.k");
      }
      authenticate.mockResolvedValueOnce({ user: { id: "user_named", email: "asha.k@corp.example", emailVerified: true, firstName: "Asha", lastName: null } } as never);
      await signIn(app);
      expect(resolveLoginIdentity.mock.calls.at(-1)![0]).toEqual(expect.objectContaining({ name: "Asha" }));
    } finally { restore(); }
  });

  // D-078 ruling 4 (S-4, minimal part): a referrer's verified work email never gets a session from a social
  // provider; the callback sends them to the work-email code instead, before the resolver writes anything.
  it("refuses a referrer's verified work email with the work-email-code step and no session", async () => {
    const { app, restore } = await buildApp(baseEnv);
    try {
      standings.byEmail.set("asha@wipro.com", "referrer_work_email");
      authenticate.mockResolvedValueOnce({ user: { id: "user_ref", email: "Asha@Wipro.com", emailVerified: true, firstName: "Asha", lastName: "K" } } as never);
      const callback = await signIn(app);
      expect(callback.status).toBe(302);
      expect(callback.headers.location).toBe("/sign-in?intent=referrer&reason=use_work_email_code");
      expect(callback.headers["cache-control"]).toBe("no-store");
      expect((callback.headers["set-cookie"] ?? []).some((value: string) => /^(app_session_id|workos_session)=[^;]/.test(value))).toBe(false);
      expect(resolveLoginIdentity).not.toHaveBeenCalled();
      expect(standings.calls.at(-1)).toEqual(["Asha@Wipro.com", "user_ref"]);
    } finally { standings.byEmail.clear(); standings.calls = []; restore(); }
  });

  // Review F1 (callback half): with Email + Password on in WorkOS, someone could finish the hosted AuthKit page with
  // a password and come back through this callback, skipping the workos_password witness (D-078 ruling 5). A
  // seeker callback only accepts a social provider's sign-in; a password, magic code or passkey is sent to
  // SkipWait's own password sign-in instead, before the resolver writes anything.
  it.each(["Password", "MagicAuth", "Passkey"])("refuses a %s sign-in that comes back through the callback", async method => {
    const { app, restore } = await buildApp(baseEnv);
    try {
      authenticate.mockResolvedValueOnce({ user: { id: "user_pw", email: "asha@gmail.com", emailVerified: true, firstName: "Asha", lastName: "K" }, authenticationMethod: method } as never);
      const callback = await signIn(app);
      expect(callback.status).toBe(302);
      expect(callback.headers.location).toBe("/sign-in?reason=use_password_sign_in");
      expect(callback.headers["cache-control"]).toBe("no-store");
      expect((callback.headers["set-cookie"] ?? []).some((value: string) => /^(app_session_id|workos_session)=[^;]/.test(value))).toBe(false);
      expect(resolveLoginIdentity).not.toHaveBeenCalled();
    } finally { standings.calls = []; restore(); }
  });

  it("a social provider's sign-in still signs in through the callback", async () => {
    const { app, restore } = await buildApp(baseEnv);
    try {
      for (const method of ["GoogleOAuth", "LinkedInOAuth", "SlackOAuth", undefined]) {
        authenticate.mockResolvedValueOnce({ user: { id: "user_test", email: "test@example.com", emailVerified: true, firstName: "Test", lastName: "User" }, ...(method ? { authenticationMethod: method } : {}) } as never);
        const callback = await signIn(app);
        expect(callback.status, String(method)).toBe(302);
        expect(callback.headers.location, String(method)).toBe("/premium");
        expect((callback.headers["set-cookie"] ?? []).some((value: string) => value.startsWith("app_session_id="))).toBe(true);
      }
    } finally { standings.calls = []; restore(); }
  });

  // D-081: the verified-referrer-domain rule is for the password paths only. Social sign-in keeps the exact-email
  // rule, so a seeker's own Google account at a company with referrers on SkipWait still signs in.
  it("a social sign-in at a verified referrer domain is not refused unless the exact address is a referrer's", async () => {
    const { app, restore } = await buildApp(baseEnv);
    try {
      standings.referrerDomains.add("wipro.com");
      authenticate.mockResolvedValueOnce({ user: { id: "user_wipro_seeker", email: "asha@wipro.com", emailVerified: true, firstName: "Asha", lastName: "K" }, authenticationMethod: "GoogleOAuth" } as never);
      const callback = await signIn(app);
      expect(callback.status).toBe(302);
      expect(callback.headers.location).toBe("/premium");
      expect((callback.headers["set-cookie"] ?? []).some((value: string) => value.startsWith("app_session_id="))).toBe(true);
    } finally { standings.referrerDomains.clear(); standings.calls = []; restore(); }
  });

  it("a standing lookup failure fails closed: no session", async () => {
    const { app, restore } = await buildApp(baseEnv);
    try {
      standings.byEmail.set("test@example.com", "throw");
      const original = standings.byEmail.get.bind(standings.byEmail);
      vi.spyOn(standings.byEmail, "get").mockImplementation(key => { if (original(key) === "throw") throw new Error("Database unavailable"); return original(key); });
      const callback = await signIn(app);
      expect(callback.status).toBe(502);
      expect(resolveLoginIdentity).not.toHaveBeenCalled();
      expect((callback.headers["set-cookie"] ?? []).some((value: string) => value.startsWith("app_session_id="))).toBe(false);
    } finally { vi.restoreAllMocks(); standings.byEmail.clear(); standings.calls = []; restore(); }
  });

  // FIX-founder-admin-role: the 502 names its step and error type, never the message, email, code or token.
  it("a failed provider exchange answers 502 naming the step and error type only", async () => {
    const { app, restore } = await buildApp(baseEnv);
    try {
      class GenericServerException extends Error { constructor() { super("invalid_grant for founder@skipwait.me code=abc"); this.name = "GenericServerException"; } }
      authenticate.mockRejectedValueOnce(new GenericServerException());
      const callback = await signIn(app);
      expect(callback.status).toBe(502);
      expect(callback.text).toContain("Authentication could not be completed (step authenticate, GenericServerException)");
      expect(callback.text).not.toMatch(/invalid_grant|@|code=/);
    } finally { restore(); }
  });

  it("answers 400, not 502, when the authorization code was reused or expired", async () => {
    const { app, restore } = await buildApp(baseEnv);
    try {
      class OauthException extends Error { error = "invalid_grant"; constructor() { super("Error: invalid_grant for founder@skipwait.me"); this.name = "OauthException"; } }
      authenticate.mockRejectedValueOnce(new OauthException());
      const callback = await signIn(app);
      expect(callback.status).toBe(400);
      expect(callback.text).toContain("expired or was already used");
      expect(callback.text).not.toMatch(/invalid_grant|@/);
    } finally { restore(); }
  });

  it("keeps the 502 for an OAuth error that is not an unusable code", async () => {
    const { app, restore } = await buildApp(baseEnv);
    try {
      class OauthException extends Error { error = "server_error"; constructor() { super("upstream broke"); this.name = "OauthException"; } }
      authenticate.mockRejectedValueOnce(new OauthException());
      const callback = await signIn(app);
      expect(callback.status).toBe(502);
      expect(callback.text).toContain("Authentication could not be completed (step authenticate, OauthException)");
    } finally { restore(); }
  });

  it("caps repeated callback requests from one client with a plain 429", { timeout: 20000 }, async () => {
    const { app, restore } = await buildApp(baseEnv);
    try {
      for (let i = 0; i < 120; i += 1) {
        expect((await request(app).get("/api/auth/workos/callback")).status).toBe(400);
      }
      const limited = await request(app).get("/api/auth/workos/callback");
      expect(limited.status).toBe(429);
      expect(limited.text).toContain("Too many sign-in attempts");
    } finally { restore(); }
  });

  it("mints the session for the canonical account, not the provider openId", async () => {
    const { app, restore } = await buildApp(baseEnv);
    try {
      authenticate.mockResolvedValueOnce({ user: { id: "user_second_provider", email: "test@example.com", emailVerified: true, firstName: "Test", lastName: "User" } });
      resolveLoginIdentity.mockResolvedValueOnce(account);
      const callback = await signIn(app);
      expect(callback.status).toBe(302);
      const cookie = callback.headers["set-cookie"].find((value: string) => value.startsWith("app_session_id="))!.split(";")[0];
      const proof = await request(app).get("/session-proof").set("Cookie", cookie);
      expect(proof.status).toBe(200);
      expect(proof.body).toEqual({ openId: "workos_user_test" });
      expect(accounts.has("workos_user_second_provider")).toBe(false);
    } finally { restore(); }
  });

  it("links a hosted sign-in's session id into the app session and a hosted-link cookie", async () => {
    const { app, restore } = await buildApp(baseEnv);
    try {
      // A real WorkOS access token always verifies with WorkOS's keys; the helper
      // only reads the payload, so an unsigned-body JWT is enough here.
      const accessToken = await new SignJWT({ sid: "session_live" }).setProtectedHeader({ alg: "HS256" }).sign(new TextEncoder().encode("workos-test"));
      authenticate.mockResolvedValueOnce({ user: { id: "user_test", email: "test@example.com", emailVerified: true, firstName: "Test", lastName: "User" }, accessToken, sealedSession: "sealed" });
      const callback = await signIn(app);
      expect(callback.status).toBe(302);
      const cookies: string[] = callback.headers["set-cookie"];
      expect(decodeJwt(cookies.find(value => value.startsWith("app_session_id="))!.split(";")[0].slice("app_session_id=".length)).sid).toBe("session_live");
      const hostedCookie = cookies.find(value => value.startsWith(`${HOSTED_LINK_COOKIE}=`));
      expect(hostedCookie).toBeDefined();
      expect(hostedCookie).toContain("Path=/api/auth/workos");
      expect(hostedCookie).toContain("HttpOnly");
    } finally { restore(); }
  });

  it("sets no hosted-link cookie when the access token carries no session id", async () => {
    const { app, restore } = await buildApp(baseEnv);
    try {
      authenticate.mockResolvedValueOnce({ user: { id: "user_test", email: "test@example.com", emailVerified: true, firstName: "Test", lastName: "User" }, accessToken: "not-a-jwt" });
      const callback = await signIn(app);
      expect(callback.status).toBe(302);
      const cookies: string[] = callback.headers["set-cookie"];
      expect(cookies.some(value => value.startsWith(`${HOSTED_LINK_COOKIE}=`))).toBe(false);
      expect(decodeJwt(cookies.find(value => value.startsWith("app_session_id="))!.split(";")[0].slice("app_session_id=".length)).sid).toBeUndefined();
    } finally { restore(); }
  });

  it.each([["IDENTITY_REVIEW_REQUIRED", /review/], ["ACCOUNT_NOT_ACTIVE", /not active/]]) ("returns 403 without a session cookie when the resolver reports %s", async (code, message) => {
    const { app, restore } = await buildApp(baseEnv);
    try {
      resolveLoginIdentity.mockRejectedValueOnce(new Error(code));
      const callback = await signIn(app);
      expect(callback.status).toBe(403);
      expect(callback.text).toMatch(message);
      expect((callback.headers["set-cookie"] ?? []).some((value: string) => value.startsWith("app_session_id="))).toBe(false);
    } finally { restore(); }
  });

  it("does not mint a session for an account suspended between resolve and signing", async () => {
    const { app, restore } = await buildApp(baseEnv);
    try {
      resolveLoginIdentity.mockResolvedValueOnce({ ...account, openId: "workos_gone" });
      const callback = await signIn(app);
      expect(callback.status).toBe(502);
      expect((callback.headers["set-cookie"] ?? []).some((value: string) => value.startsWith("app_session_id="))).toBe(false);
    } finally { restore(); }
  });

  it("rejects the session cookie after logout (replay fails)", async () => {
    const { app, restore } = await buildApp(baseEnv);
    try {
      const callback = await signIn(app);
      const cookie = callback.headers["set-cookie"].find((value: string) => value.startsWith("app_session_id="))!.split(";")[0];
      expect((await request(app).get("/session-proof").set("Cookie", cookie)).status).toBe(200);
      expect((await request(app).post("/api/auth/workos/logout").set("Cookie", cookie)).body).toEqual({ signedOut: true });
      expect((await request(app).get("/session-proof").set("Cookie", cookie)).status).toBe(401);
    } finally { restore(); }
  });

  it("ends only the signed-out device's hosted session and preserves its second device", async () => {
    const { app, restore } = await buildApp(baseEnv);
    try {
      const { sdk } = await import("./sdk");
      const tokenA = await sdk.createSessionToken(account.openId, { sid: "session_DEVICEA" });
      const tokenB = await sdk.createSessionToken(account.openId, { sid: "session_DEVICEB" });
      hosted.list.mockClear(); hosted.revoke.mockClear();
      const response = await request(app).post("/api/auth/workos/logout").set("Cookie", `app_session_id=${tokenA}`);
      expect(response.status).toBe(200);
      expect(response.body).toEqual({ signedOut: true });
      expect(hosted.list).not.toHaveBeenCalled();
      expect(hosted.revoke).toHaveBeenCalledExactlyOnceWith({ sessionId: "session_DEVICEA" });
      expect(await sdk.verifySession(tokenA)).toBeNull();
      expect(await sdk.verifySession(tokenB)).toMatchObject({ openId: account.openId, sid: "session_DEVICEB" });
      expect(account.sessionsValidAfter).toEqual(new Date(0));
    } finally { restore(); }
  });

  it("keeps cleanup claims on provider failure and retries only the original hosted session", async () => {
    const { app, restore } = await buildApp(baseEnv);
    try {
      const { sdk } = await import("./sdk");
      const token = await sdk.createSessionToken(account.openId, { sid: "session_DEVICEA" });
      hosted.revoke.mockRejectedValueOnce(new Error("provider private detail"));
      const response = await request(app).post("/api/auth/workos/logout").set("Cookie", `app_session_id=${token}`);
      expect(response.status).toBe(503);
      expect(response.body).toEqual({ error: "Sign-out could not be completed. Please try again.", code: "sign_out_failed" });
      expect(response.headers["set-cookie"]).toBeUndefined();
      expect(await sdk.verifySession(token)).toBeNull();
      expect(logoutErrors.capture).toHaveBeenCalledWith(expect.objectContaining({ message: "SIGN_OUT_FAILED" }), expect.objectContaining({ code: "sign_out_failed" }));
      expect(JSON.stringify(logoutErrors.capture.mock.calls)).not.toContain("provider private detail");
      const retried = await request(app).post("/api/auth/workos/logout").set("Cookie", `app_session_id=${token}`);
      expect(retried.status).toBe(200);
      expect(retried.body).toEqual({ signedOut: true });
      expect(hosted.revoke.mock.calls).toEqual([[{ sessionId: "session_DEVICEA" }], [{ sessionId: "session_DEVICEA" }]]);
      expect(hosted.list).not.toHaveBeenCalled();
    } finally { restore(); }
  });

  it("never enumerates hosted sessions for absent, invalid or app-only cookies", async () => {
    const { app, restore } = await buildApp(baseEnv);
    try {
      const { sdk } = await import("./sdk");
      const token = await sdk.createSessionToken(account.openId);
      for (const cookie of ["", "app_session_id=invalid", `app_session_id=${token}`]) {
        const response = await request(app).post("/api/auth/workos/logout").set("Cookie", cookie);
        expect(response.status).toBe(200);
        expect(response.body).toEqual({ signedOut: true });
      }
      expect(hosted.list).not.toHaveBeenCalled();
      expect(hosted.revoke).not.toHaveBeenCalled();
    } finally { restore(); }
  });

  it("limits sign-out to a generous per-network allowance before any session or provider work", { timeout: 20000 }, async () => {
    const { app, restore } = await buildApp(baseEnv);
    try {
      const { sdk } = await import("./sdk");
      const token = await sdk.createSessionToken(account.openId, { sid: "session_DEVICEA" });
      for (let call = 0; call < 60; call += 1) {
        expect((await request(app).post("/api/auth/workos/logout").set("Cookie", "app_session_id=invalid")).status).toBe(200);
      }
      hosted.revoke.mockClear();
      const limited = await request(app).post("/api/auth/workos/logout").set("Cookie", `app_session_id=${token}`);
      expect(limited.status).toBe(429);
      expect(limited.headers["cache-control"]).toBe("no-store");
      expect(limited.body).toEqual({ error: "Too many sign-out attempts from this network. Wait a minute and try again.", code: "sign_out_rate_limited" });
      expect(limited.headers["set-cookie"]).toBeUndefined();
      expect(hosted.revoke).not.toHaveBeenCalled();
      expect(await sdk.verifySession(token)).toMatchObject({ openId: account.openId, sid: "session_DEVICEA" });
    } finally { restore(); }
  });

  it("starts a listed social provider and sends anything else to the skipwait.me sign-in", { timeout: 20000 }, async () => {
    const { app, restore } = await buildApp({ ...baseEnv });
    authUrl.mockClear();
    const providerFor = async (provider: string) => { await request(app).get("/api/auth/workos/sign-in").query({ provider }); return (authUrl.mock.calls.at(-1)?.[0] as { provider?: string; screenHint?: string }); };
    expect((await providerFor("google")).provider).toBe("GoogleOAuth");
    expect((await providerFor("microsoft")).provider).toBe("MicrosoftOAuth");
    expect((await providerFor("github")).provider).toBe("GitHubOAuth");
    expect((await providerFor("linkedin")).provider).toBe("LinkedInOAuth");
    expect((await providerFor("slack")).provider).toBe("SlackOAuth");
    expect(authUrl.mock.calls.every(([options]) => (options as { screenHint?: string }).screenHint === undefined)).toBe(true);
    const callsBefore = authUrl.mock.calls.length;
    const unknown = await request(app).get("/api/auth/workos/sign-in").query({ provider: "AppleOAuth" });
    expect(unknown.status).toBe(302);
    expect(unknown.headers.location).toBe("/sign-in");
    expect(authUrl.mock.calls.length).toBe(callsBefore);
    restore();
  });

  it("forces interactive provider sign-in and revokes the linked session on step_up=1 or fresh=1 (D-140 / D-382)", async () => {
    const { app, restore } = await buildApp({ ...baseEnv });
    try {
      const linkedCookie = await signHostedLink({ uid: "user_test", sid: "session_live" }, new TextEncoder().encode(baseEnv.WORKOS_COOKIE_PASSWORD));
      expect(linkedCookie).not.toBeNull();

      authUrl.mockClear();
      hosted.revoke.mockClear();
      await request(app).get("/api/auth/workos/sign-in").query({ provider: "google", step_up: "1" }).set("Cookie", `${HOSTED_LINK_COOKIE}=${linkedCookie}`);
      const stepUpCall = authUrl.mock.calls.at(-1)?.[0] as { prompt?: string; maxAge?: number };
      expect(stepUpCall.prompt).toBe("login");
      expect(stepUpCall.maxAge).toBe(900);
      expect(hosted.revoke).toHaveBeenCalledWith({ sessionId: "session_live" });

      authUrl.mockClear();
      hosted.revoke.mockClear();
      await request(app).get("/api/auth/workos/sign-in").query({ provider: "google", fresh: "1" }).set("Cookie", `${HOSTED_LINK_COOKIE}=${linkedCookie}`);
      const freshCall = authUrl.mock.calls.at(-1)?.[0] as { prompt?: string; maxAge?: number };
      expect(freshCall.prompt).toBe("login");
      expect(freshCall.maxAge).toBe(900);
      expect(hosted.revoke).toHaveBeenCalledWith({ sessionId: "session_live" });

      authUrl.mockClear();
      hosted.revoke.mockClear();
      await request(app).get("/api/auth/workos/sign-in").query({ provider: "google" });
      const normalCall = authUrl.mock.calls.at(-1)?.[0] as { prompt?: string; maxAge?: number };
      expect(normalCall.prompt).toBeUndefined();
      expect(normalCall.maxAge).toBeUndefined();
      expect(hosted.revoke).not.toHaveBeenCalled();

      authUrl.mockClear();
      const providerless = await request(app).get("/api/auth/workos/sign-in").query({ fresh: "1" });
      expect(providerless.status).toBe(302);
      expect(providerless.headers.location).toBe("/sign-in");
      expect(authUrl).not.toHaveBeenCalled();
    } finally {
      restore();
    }
  });
});

// ADMIN-activity-log (D-393): each WorkOS sign-in outcome is one auth row with a closed method, never a code or token.
describe("WorkOS sign-in events", () => {
  beforeEach(() => { authEvents.record.mockClear(); authenticate.mockClear(); });
  const events = () => authEvents.record.mock.calls.map(call => (call as unknown as [unknown, Record<string, unknown>])[1]);
  it("records a Google sign-in for the canonical account", async () => {
    const { app, restore } = await buildApp(baseEnv);
    try {
      const agent = request.agent(app);
      await agent.get("/api/auth/workos/sign-in").query({ returnTo: "/explore", provider: "google" });
      const state = authUrl.mock.calls.at(-1)![0].state;
      authenticate.mockResolvedValueOnce({ user: { id: "user_test", email: "test@example.com", firstName: "Test", lastName: "User" }, authenticationMethod: "GoogleOAuth" } as never);
      await agent.get("/api/auth/workos/callback").query({ code: "provider-code", state });
      expect(events()).toEqual([{ action: "auth.social_sign_in", outcome: "success", plane: "seeker", method: "google", email: "test@example.com", userId: 1 }]);
      expect(JSON.stringify(events())).not.toContain("provider-code");
    } finally { restore(); }
  });
  it("records a refused administrator sign-in at the entry and at the callback", async () => {
    const { app, restore } = await buildApp(baseEnv);
    try {
      await request(app).get("/api/auth/workos/admin").query({ email: "someone@gmail.com" });
      authenticate.mockResolvedValueOnce({ user: { id: "user_x", email: "intruder@gmail.com", firstName: "I", lastName: "N" } });
      await request(app).get("/api/auth/workos/callback").query({ code: "provider-code", state: "skipwait-admin" });
      expect(events()).toEqual([
        { action: "auth.admin_sign_in", outcome: "denied", reason: "not_allowed", plane: "admin", email: "someone@gmail.com" },
        { action: "auth.admin_sign_in", outcome: "denied", reason: "not_allowed", plane: "admin", method: "unknown", email: "intruder@gmail.com" },
      ]);
    } finally { restore(); }
  });
});

describe("D-057 Google linking callback dispatch (.google-callback)", () => {
  const source = { source: { canonicalPersonId: 7 }, assertSessionTx: async () => undefined } as never;
  const proven = (state: "proven" | "committed" | "cancelled" | "expired" = "proven") => ({ version: 1 as const, operationId: "11111111-1111-4111-8111-111111111111", intentId: "22222222-2222-4222-8222-222222222222", expiresAt: "2026-12-10T20:00:00.000Z", state });
  const linkState = async () => { const { continuityLinkState, newContinuityLinkChallenge } = await import("./workosLinkProof"); return continuityLinkState(newContinuityLinkChallenge().challenge); };
  const fragment = (location: string) => { const url = new URL(location, "https://skipwait.me"); return { path: url.pathname, query: url.search, hash: Object.fromEntries(new URLSearchParams(url.hash.slice(1))) }; };
  beforeEach(() => { authenticate.mockClear(); resolveLoginIdentity.mockClear(); authEvents.record.mockClear(); });

  it("refuses a linking state as not available while no linking service is wired, before any sign-in work", async () => {
    const { app, restore } = await buildApp(baseEnv);
    try {
      const callback = await request(app).get("/api/auth/workos/callback").query({ code: "provider-code", state: await linkState() });
      expect(callback.status).toBe(302);
      expect(callback.headers["cache-control"]).toBe("no-store");
      expect(fragment(callback.headers.location)).toEqual({ path: "/settings", query: "", hash: { purpose: "continuity-link", refused: "not_available" } });
      expect(authenticate).not.toHaveBeenCalled();
      expect(resolveLoginIdentity).not.toHaveBeenCalled();
      expect(callback.headers["set-cookie"] ?? []).toEqual([]);
      expect(authEvents.record).not.toHaveBeenCalled();
    } finally { restore(); }
  });

  it("hands the state, code and the server-selected source to the linking proof, and signs nobody in", async () => {
    const resolveSource = vi.fn(async () => source);
    const completeGoogleLinkProof = vi.fn(async () => proven());
    const { app, restore } = await buildApp(baseEnv, { continuity: { resolveSource, completeGoogleLinkProof } });
    try {
      const state = await linkState();
      const callback = await request(app).get("/api/auth/workos/callback").set("Cookie", "app_session_id=source-session").query({ code: "provider-code", state, returnTo: "https://other.example/" });
      expect(resolveSource).toHaveBeenCalledTimes(1);
      expect(completeGoogleLinkProof).toHaveBeenCalledWith(source, { state, code: "provider-code" });
      expect(callback.status).toBe(302);
      expect(callback.headers["cache-control"]).toBe("no-store");
      expect(fragment(callback.headers.location)).toEqual({ path: "/settings", query: "", hash: { purpose: "continuity-link", result: "proven" } });
      expect(authenticate).not.toHaveBeenCalled();
      expect(resolveLoginIdentity).not.toHaveBeenCalled();
      expect(callback.headers["set-cookie"] ?? []).toEqual([]);
    } finally { restore(); }
  });

  it.each(["committed", "cancelled", "expired"] as const)("reports a %s operation as its own result", async state => {
    const { app, restore } = await buildApp(baseEnv, { continuity: { resolveSource: async () => source, completeGoogleLinkProof: async () => proven(state) } });
    try {
      const callback = await request(app).get("/api/auth/workos/callback").query({ code: "provider-code", state: await linkState() });
      expect(fragment(callback.headers.location).hash).toEqual({ purpose: "continuity-link", result: state });
    } finally { restore(); }
  });

  it("dispatches a provider cancellation (no code) to the linking proof instead of the sign-in error page", async () => {
    const completeGoogleLinkProof = vi.fn(async () => { const { ContinuityRefusalError } = await import("../referrerContinuityState"); throw new ContinuityRefusalError("proof_invalid"); });
    const { app, restore } = await buildApp(baseEnv, { continuity: { resolveSource: async () => source, completeGoogleLinkProof } });
    try {
      const state = await linkState();
      const callback = await request(app).get("/api/auth/workos/callback").query({ error: "access_denied", error_description: "user cancelled", state });
      expect(completeGoogleLinkProof).toHaveBeenCalledWith(source, { state, error: "access_denied" });
      expect(callback.status).toBe(302);
      expect(fragment(callback.headers.location).hash).toEqual({ purpose: "continuity-link", refused: "proof_invalid" });
      expect(authenticate).not.toHaveBeenCalled();
    } finally { restore(); }
  });

  it.each(["reauth_required", "session_mismatch", "proof_expired", "alias_conflict", "not_available", "rate_limited"] as const)("passes the closed refusal %s through without account detail", async code => {
    const { app, restore } = await buildApp(baseEnv, { continuity: { resolveSource: async () => null, completeGoogleLinkProof: async () => { const { ContinuityRefusalError } = await import("../referrerContinuityState"); throw new ContinuityRefusalError(code); } } });
    try {
      const callback = await request(app).get("/api/auth/workos/callback").query({ code: "provider-code", state: await linkState() });
      expect(fragment(callback.headers.location)).toEqual({ path: "/settings", query: "", hash: { purpose: "continuity-link", refused: code } });
    } finally { restore(); }
  });

  it("answers an unexpected failure as provider_unavailable without echoing its message", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { app, restore } = await buildApp(baseEnv, { continuity: { resolveSource: async () => { throw new Error("db down for person@example.com"); }, completeGoogleLinkProof: vi.fn() } });
    try {
      const callback = await request(app).get("/api/auth/workos/callback").query({ code: "provider-code", state: await linkState() });
      expect(fragment(callback.headers.location).hash).toEqual({ purpose: "continuity-link", refused: "provider_unavailable" });
      expect(JSON.stringify(error.mock.calls)).not.toContain("person@example.com");
      expect(JSON.stringify(callback.headers)).not.toContain("person@example.com");
    } finally { restore(); error.mockRestore(); }
  });

  it("refuses an oversized linking callback as proof_invalid", async () => {
    const { app, restore } = await buildApp(baseEnv, { continuity: { resolveSource: async () => source, completeGoogleLinkProof: async (_from, value) => { const { z } = await import("zod"); z.strictObject({ state: z.string().max(512), code: z.string().max(2048).optional() }).parse(value); return proven(); } } });
    try {
      const callback = await request(app).get("/api/auth/workos/callback").query({ code: "x".repeat(3000), state: await linkState() });
      expect(fragment(callback.headers.location).hash).toEqual({ purpose: "continuity-link", refused: "proof_invalid" });
    } finally { restore(); }
  });

  it("never lets a linking-purpose state reach ordinary login, even beside a valid sign-in return cookie", async () => {
    const completeGoogleLinkProof = vi.fn(async () => proven());
    const { app, restore } = await buildApp(baseEnv, { continuity: { resolveSource: async () => source, completeGoogleLinkProof } });
    try {
      const agent = request.agent(app);
      await agent.get("/api/auth/workos/sign-in").query({ returnTo: "/premium", provider: "google" });
      const prefixed = (await linkState()).replace(/\.[^.]*$/, ".not-a-challenge");
      const callback = await agent.get("/api/auth/workos/callback").query({ code: "provider-code", state: prefixed });
      expect(callback.status).toBe(302);
      expect(fragment(callback.headers.location).path).toBe("/settings");
      expect(authenticate).not.toHaveBeenCalled();
      expect(resolveLoginIdentity).not.toHaveBeenCalled();
    } finally { restore(); }
  });

  it("keeps ordinary and administrator callbacks unchanged when the linking service is wired", async () => {
    const completeGoogleLinkProof = vi.fn(async () => proven());
    const resolveSource = vi.fn(async () => source);
    const { app, restore } = await buildApp(baseEnv, { continuity: { resolveSource, completeGoogleLinkProof } });
    try {
      const agent = request.agent(app);
      await agent.get("/api/auth/workos/sign-in").query({ returnTo: "/premium", provider: "google" });
      const state = authUrl.mock.calls.at(-1)![0].state;
      const ordinary = await agent.get("/api/auth/workos/callback").query({ code: "provider-code", state });
      expect(ordinary.status).toBe(302);
      expect(ordinary.headers.location).toBe("/premium");
      expect(ordinary.headers["set-cookie"].some((value: string) => value.startsWith("app_session_id="))).toBe(true);
      authenticate.mockResolvedValueOnce({ user: { id: "user_admin", email: baseEnv.SKIPWAIT_ADMIN_EMAIL, firstName: "Admin", lastName: "User" } });
      const admin = await request(app).get("/api/auth/workos/callback").query({ code: "provider-code", state: "skipwait-admin" });
      expect(admin.headers.location).toBe("/admin/users");
      expect(resolveSource).not.toHaveBeenCalled();
      expect(completeGoogleLinkProof).not.toHaveBeenCalled();
    } finally { restore(); }
  });
});
