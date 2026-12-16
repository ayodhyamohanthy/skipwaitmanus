import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { REVERIFY_DAYS, REVERIFY_EPOCH_MS, effectiveVerifiedMs, reverifyDaysLeft, reverifyDueCutoff } from "../shared/reverify";
import { createWorkEmailReverifySweep, runDay25WorkEmailConfirmations } from "./workEmailReverifySweep";
import { isFreshReferrerPasswordAccount, passwordEveryoneOn, passwordSessionCredentialOpenId } from "./_core/referrerPassword";
import { referrerSessionPasses, type GateIdentity, type ReferrerSessionGateDeps } from "./referrerSessionGate";
import { SCHEDULED_JOBS } from "./scheduledJobRegistry";

const DAY = 24 * 60 * 60 * 1000;

describe("reverify policy (grandfathered)", () => {
  it("counts from the epoch for anyone verified before it", () => {
    expect(REVERIFY_DAYS).toBe(90);
    expect(effectiveVerifiedMs("2026-01-01T00:00:00Z")).toBe(REVERIFY_EPOCH_MS);
    expect(effectiveVerifiedMs(new Date(REVERIFY_EPOCH_MS + 5 * DAY))).toBe(REVERIFY_EPOCH_MS + 5 * DAY);
    expect(effectiveVerifiedMs(null)).toBeNull();
    expect(effectiveVerifiedMs("not a date")).toBeNull();
  });
  it("nobody has less than 90 days on the day the feature starts", () => {
    expect(reverifyDaysLeft("2025-01-01T00:00:00Z", REVERIFY_EPOCH_MS)).toBe(90);
    expect(reverifyDaysLeft("2026-10-20T00:00:00Z", REVERIFY_EPOCH_MS + 10 * DAY)).toBe(84);
    expect(reverifyDaysLeft("2026-10-16T00:00:00Z", REVERIFY_EPOCH_MS + 85 * DAY)).toBe(5);
    expect(reverifyDaysLeft("2026-10-16T00:00:00Z", REVERIFY_EPOCH_MS + 90 * DAY)).toBe(0);
    expect(reverifyDaysLeft(null, REVERIFY_EPOCH_MS)).toBeNull();
  });
});

describe("work-email-reverify-sweep (dry run)", () => {
  it("is registered and only logs: no rows are listed while the grandfathering window is open", async () => {
    expect(SCHEDULED_JOBS.map(job => job.name)).toContain("work-email-reverify-sweep");
    const listDue = vi.fn(async () => []); const log = vi.fn();
    const out = await createWorkEmailReverifySweep({ listDue, log })({ nowMs: REVERIFY_EPOCH_MS + 30 * DAY, windowKey: "w" });
    expect(out).toEqual({ processed: 0, failed: 0 });
    expect(listDue).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith(expect.stringContaining("grandfathering"), { dueCount: 0 });
  });
  it("after the window it counts due referrers but changes nothing", async () => {
    const now = REVERIFY_EPOCH_MS + 91 * DAY;
    const listDue = vi.fn(async () => [{ userId: 1 }, { userId: 2 }]); const log = vi.fn();
    const out = await createWorkEmailReverifySweep({ listDue, log })({ nowMs: now, windowKey: "w" });
    expect(out).toEqual({ processed: 0, failed: 0 });
    expect(listDue).toHaveBeenCalledWith(reverifyDueCutoff(now), 500);
    expect(log).toHaveBeenCalledWith(expect.stringContaining("dry run"), { dueCount: 2, enforced: false });
  });
});

describe("D-494 password-everyone policy", () => {
  it("stays off in production unless the test-only exact override is set", () => {
    vi.stubEnv("VITEST_PASSWORD_EVERYONE_ENABLED", "");
    vi.stubEnv("NODE_ENV", "production");
    expect(passwordEveryoneOn()).toBe(false);
    vi.stubEnv("VITEST_PASSWORD_EVERYONE_ENABLED", "true");
    expect(passwordEveryoneOn()).toBe(false);
    vi.stubEnv("NODE_ENV", "test");
    expect(passwordEveryoneOn()).toBe(true);
    vi.stubEnv("VITEST_PASSWORD_EVERYONE_ENABLED", "TRUE");
    expect(passwordEveryoneOn()).toBe(false);
    vi.unstubAllEnvs();
  });

  it("accepts only a fresh work-email account inside 30 days, with a bounce counted as stale", () => {
    const now = Date.UTC(2026, 11, 16);
    const account = { id: 7, openId: "workemail_ref@acme.com", suspended: false };
    const profile = { userId: 7, accountType: "referrer", workEmailDomain: "acme.com", workEmailVerifiedAt: new Date(now - 1000) };
    const marker = passwordSessionCredentialOpenId("ref@acme.com");
    expect(isFreshReferrerPasswordAccount(account, profile, now, marker)).toBe(true);
    expect(isFreshReferrerPasswordAccount(account, profile, now, passwordSessionCredentialOpenId("other@acme.com"))).toBe(false);
    expect(isFreshReferrerPasswordAccount({ ...account, suspended: true }, profile, now, marker)).toBe(false);
    expect(isFreshReferrerPasswordAccount(account, { ...profile, accountType: "job_seeker" }, now, marker)).toBe(false);
    expect(isFreshReferrerPasswordAccount(account, { ...profile, workEmailDomain: "other.com" }, now, marker)).toBe(false);
    expect(isFreshReferrerPasswordAccount(account, { ...profile, workEmailVerifiedAt: new Date(now - 30 * 86_400_000) }, now, marker)).toBe(false);
    const bouncedAccount = { ...account, openId: "workemail_ref@reviewer.skipwait.me" };
    const bouncedProfile = { ...profile, workEmailDomain: "reviewer.skipwait.me" };
    expect(isFreshReferrerPasswordAccount(bouncedAccount, bouncedProfile, now, passwordSessionCredentialOpenId("ref@reviewer.skipwait.me"))).toBe(false);
  });

  it("a fresh password session passes the referrer gate, and a stale one reports code_required", async () => {
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("VITEST_PASSWORD_EVERYONE_ENABLED", "true");
    try {
      const now = Date.UTC(2026, 11, 16);
      const openId = "workemail_ref@acme.com";
      const profile = { userId: 7, accountType: "referrer", workEmailDomain: "acme.com", workEmailVerifiedAt: new Date(now - 1000) };
      const makeDeps = (workEmailVerifiedAt: Date): ReferrerSessionGateDeps => ({
        store: { latestProof: async () => null } as never,
        now: () => now,
        verifySessionCookie: async () => null,
        getAccountByOpenId: async (value: string) => value === openId ? ({ id: 7, openId, suspended: false } as never) : undefined,
        getProfile: async () => ({ ...profile, workEmailVerifiedAt } as never),
      });
      const identity: GateIdentity = { account: { id: 7, openId }, sessionOpenId: passwordSessionCredentialOpenId("ref@acme.com") };
      const req = { headers: {} } as never;
      expect(await referrerSessionPasses(req, identity, makeDeps(new Date(now - 1000)))).toBe(true);
      expect(await referrerSessionPasses(req, identity, makeDeps(new Date(now - 31 * 86_400_000)))).toBe(false);
      expect(await referrerSessionPasses(req, { ...identity, sessionOpenId: passwordSessionCredentialOpenId("other@acme.com") }, makeDeps(new Date(now - 1000)))).toBe(false);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("the day-25 confirm email is sent at most once per person per day", async () => {
    const now = Date.UTC(2026, 11, 16);
    const marked = new Set<string>();
    const sent: string[] = [];
    const deps = {
      listDue: vi.fn(async () => [{ userId: 1, email: "a@acme.com" }, { userId: 2, email: "b@acme.com" }]),
      hasSentToday: async (email: string) => marked.has(email),
      markSent: async (email: string) => { marked.add(email); },
      send: async (email: string) => { sent.push(email); return { sent: true }; },
    };
    expect(await runDay25WorkEmailConfirmations(now, deps)).toEqual({ processed: 2, failed: 0 });
    expect(sent).toEqual(["a@acme.com", "b@acme.com"]);
    expect(await runDay25WorkEmailConfirmations(now, deps)).toEqual({ processed: 0, failed: 0 });
    expect(sent).toEqual(["a@acme.com", "b@acme.com"]);
  });
});

describe("D-494 referrer password routes", () => {
  it("saves a password only from an OTP session, signs in only the work-email account, and refuses a personal email", async () => {
    vi.resetModules();
    process.env.NODE_ENV = "test";
    process.env.VITEST_PASSWORD_EVERYONE_ENABLED = "true";
    process.env.PUBLIC_BASE_URL = "https://skipwait.me";
    const now = Date.UTC(2026, 11, 16);
    const account = { id: 7, openId: "workemail_ref@acme.com", name: null, suspended: false, sessionsValidAfter: new Date(0) };
    const profile = { userId: 7, accountType: "referrer", workEmailDomain: "acme.com", workEmailVerifiedAt: new Date(now - 1000) };
    const verifySession = vi.fn(async () => ({ openId: "workemail_ref@acme.com", amr: "work_email_otp" }));
    const createSessionToken = vi.fn(async () => "token_new");
    const getUserByOpenId = vi.fn(async (openId: string) => openId === account.openId ? account : undefined);
    const getProfileByUserId = vi.fn(async (userId: number) => userId === account.id ? profile : undefined);
    vi.doMock("./db", () => ({ getUserByOpenId, getProfileByUserId }));
    vi.doMock("./_core/sdk", () => ({ sdk: { verifySession, createSessionToken }, SESSION_ACCESS_TTL_MS: 1000 }));
    vi.doMock("./_core/cookies", () => ({ getSessionCookieOptions: () => ({ path: "/", httpOnly: true, sameSite: "lax" as const, secure: true }) }));
    vi.doMock("./authEvents", () => ({ recordAuthEvent: vi.fn() }));
    const { registerReferrerPasswordRoutes, passwordSessionCredentialOpenId } = await import("./_core/referrerPassword");
    const { createMemoryDurableLimitStore } = await import("./_core/memoryDurableLimitStore");
    const client = {
      authenticateWithPassword: vi.fn(async ({ email }: { email: string }) => ({
        user: email === account.openId.slice("workemail_".length)
          ? { id: "user_w", email, emailVerified: true }
          : { id: "user_p", email, emailVerified: true },
      })),
      listUsers: vi.fn(async () => ({ data: [] })),
      createUser: vi.fn(async ({ email }: { email: string }) => ({ id: "user_created", email, emailVerified: false })),
      updateUser: vi.fn(async ({ userId }: { userId: string }) => ({ id: userId, email: "ref@acme.com", emailVerified: true })),
      createPasswordReset: vi.fn(), resetPassword: vi.fn(),
    };
    const app = express();
    app.set("trust proxy", true);
    app.use(express.json());
    registerReferrerPasswordRoutes(app, {
      client, store: createMemoryDurableLimitStore(), now: () => now, defer: () => {}, sendEmail: vi.fn(),
      witness: { has: async () => true, record: async () => {} }, responseFloorMs: 0, emailStanding: async () => "unknown",
    });
    const post = (path: string, body: object, cookie?: string) => {
      let call = request(app).post(path).set("Origin", "https://skipwait.me").set("X-Forwarded-Proto", "https").set("X-Forwarded-For", "203.0.113.9");
      if (cookie) call = call.set("Cookie", cookie);
      return call.send(body);
    };
    const save = await post("/api/auth/password/referrer/save", { password: "Longpassword1!" }, "app_session_id=otp");
    expect(save.status).toBe(200);
    expect(save.body).toEqual({ ok: true });
    expect(client.updateUser).toHaveBeenCalledWith({ userId: "user_created", password: "Longpassword1!", emailVerified: true });

    const signIn = await post("/api/auth/password/referrer/sign-in", { email: "Ref@Acme.com", password: "Longpassword1!" });
    expect(signIn.status).toBe(200);
    expect(signIn.body).toEqual({ ok: true, step: "signed_in", redirectTo: "/referrer-home" });
    expect(createSessionToken).toHaveBeenCalledWith(account.openId, { name: "ref@acme.com", credentialOpenId: passwordSessionCredentialOpenId("ref@acme.com") });
    expect(String(signIn.headers["set-cookie"])).toContain("app_session_id=token_new");

    const personal = await post("/api/auth/password/referrer/sign-in", { email: "asha@gmail.com", password: "Longpassword1!" });
    expect(personal.status).toBe(401);
    expect(personal.body.code).toBe("invalid_credentials");
    expect(createSessionToken).toHaveBeenCalledTimes(1);

    verifySession.mockResolvedValueOnce(null as never);
    const noOtp = await post("/api/auth/password/referrer/save", { password: "Longpassword1!" }, "app_session_id=bad");
    expect(noOtp.status).toBe(403);
    expect(noOtp.body.code).toBe("use_work_email_code");
    vi.doUnmock("./db"); vi.doUnmock("./_core/sdk"); vi.doUnmock("./_core/cookies"); vi.doUnmock("./authEvents");
    vi.unstubAllEnvs();
    delete process.env.VITEST_PASSWORD_EVERYONE_ENABLED;
  });
});
