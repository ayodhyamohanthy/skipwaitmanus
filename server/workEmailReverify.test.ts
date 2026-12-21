import express from "express";
import request from "supertest";
import { eq, getTableColumns } from "drizzle-orm";
import type { MySqlTable } from "drizzle-orm/mysql-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as ReferralTitleModule from "./referralTitle";
import { notifications, profiles, referralAttachments, tokenBalances, users } from "../drizzle/schema";
import { REVERIFY_DAYS, REVERIFY_EPOCH_MS, effectiveVerifiedMs, reverifyDaysLeft, reverifyDueCutoff } from "../shared/reverify";
import { currentMonthlyCycleKey } from "../shared/subscriptionPlans";
import { createCompanyReferralRequest, referrerReverifyCurrent, renewVerifiedWorkEmail } from "./db";
import { isOpenReferrer } from "./referrerAvailability";
import { createInMemoryDrizzle, type Row } from "./inMemoryDrizzle.testkit";
import { createWorkEmailReverifySweep, runDay25WorkEmailConfirmations } from "./workEmailReverifySweep";
import { isFreshReferrerPasswordAccount, passwordEveryoneOn, passwordSessionCredentialOpenId } from "./_core/referrerPassword";
import { referrerSessionPasses, type GateIdentity, type ReferrerSessionGateDeps } from "./referrerSessionGate";
import { SCHEDULED_JOBS } from "./scheduledJobRegistry";
import { workEmailConfirmMessage } from "./workEmailOtp";
import { isHardBounceDelivery } from "./emailDelivery";
import { startPasswordReset } from "./passwordLinks";
import { createMemoryDurableLimitStore } from "./_core/memoryDurableLimitStore";
import { PASSWORD_EVERYONE_ENABLED } from "../shared/emailSignIn";

vi.mock("./referralTitle", async original => ({
  ...await original<typeof ReferralTitleModule>(),
  resolveReferralRoleTitle: vi.fn(async () => null),
}));
const mocks = vi.hoisted(() => ({ drizzle: vi.fn(), createPool: vi.fn() }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: mocks.drizzle }));
vi.mock("mysql2/promise", () => ({ createPool: mocks.createPool }));

const DAY = 24 * 60 * 60 * 1000;

describe("reverify policy (grandfathered)", () => {
  it("counts from the epoch for anyone verified before it", () => {
    expect(REVERIFY_DAYS).toBe(30);
    expect(effectiveVerifiedMs("2026-01-01T00:00:00Z")).toBe(REVERIFY_EPOCH_MS);
    expect(effectiveVerifiedMs(new Date(REVERIFY_EPOCH_MS + 5 * DAY))).toBe(REVERIFY_EPOCH_MS + 5 * DAY);
    expect(effectiveVerifiedMs(null)).toBeNull();
    expect(effectiveVerifiedMs("not a date")).toBeNull();
  });
  it("nobody has less than 30 days on the day the feature starts", () => {
    expect(reverifyDaysLeft("2025-01-01T00:00:00Z", REVERIFY_EPOCH_MS)).toBe(30);
    expect(reverifyDaysLeft("2026-10-20T00:00:00Z", REVERIFY_EPOCH_MS + 10 * DAY)).toBe(24);
    expect(reverifyDaysLeft("2026-10-16T00:00:00Z", REVERIFY_EPOCH_MS + 25 * DAY)).toBe(5);
    expect(reverifyDaysLeft("2026-10-16T00:00:00Z", REVERIFY_EPOCH_MS + 30 * DAY)).toBe(0);
    expect(reverifyDaysLeft(null, REVERIFY_EPOCH_MS)).toBeNull();
  });
});

describe("work-email-reverify-sweep (dry run)", () => {
  it("is registered and only logs: no rows are listed while the grandfathering window is open", async () => {
    expect(SCHEDULED_JOBS.map(job => job.name)).toContain("work-email-reverify-sweep");
    const listDue = vi.fn(async () => []); const log = vi.fn();
    const out = await createWorkEmailReverifySweep({ listDue, log, runDay25: async () => ({ processed: 0, failed: 0 }) })({ nowMs: REVERIFY_EPOCH_MS + 30 * DAY, windowKey: "w" });
    expect(out).toEqual({ processed: 0, failed: 0 });
    expect(listDue).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith(expect.stringContaining("grandfathering"), { dueCount: 0 });
  });
  it("after the window it counts due referrers but changes nothing", async () => {
    const now = REVERIFY_EPOCH_MS + 91 * DAY;
    const listDue = vi.fn(async () => [{ userId: 1 }, { userId: 2 }]); const log = vi.fn();
    const out = await createWorkEmailReverifySweep({ listDue, log, runDay25: async () => ({ processed: 0, failed: 0 }) })({ nowMs: now, windowKey: "w" });
    expect(out).toEqual({ processed: 0, failed: 0 });
    expect(listDue).toHaveBeenCalledWith(reverifyDueCutoff(now), 500);
    expect(log).toHaveBeenCalledWith(expect.stringContaining("dry run"), { dueCount: 2, enforced: false });
  });
  it("runs the D-494 day-25 confirmations only while the password-everyone switch is on", async () => {
    const now = REVERIFY_EPOCH_MS + 91 * DAY;
    const runDay25 = vi.fn(async () => ({ processed: 2, failed: 1 }));
    const off = await createWorkEmailReverifySweep({ listDue: async () => [], log: () => {}, passwordEveryone: () => false, runDay25 })({ nowMs: now, windowKey: "w" });
    expect(off).toEqual({ processed: 0, failed: 0 });
    expect(runDay25).not.toHaveBeenCalled();
    const on = await createWorkEmailReverifySweep({ listDue: async () => [], log: () => {}, passwordEveryone: () => true, runDay25 })({ nowMs: now, windowKey: "w" });
    expect(runDay25).toHaveBeenCalledWith(now);
    expect(on).toEqual({ processed: 2, failed: 1 });
  });
});

describe("D-494 password-everyone policy", () => {
  it("is on in production and test after AUTH-password-everyone-release; false is the rollback", () => {
    expect(PASSWORD_EVERYONE_ENABLED).toBe(true);
    vi.stubEnv("VITEST_PASSWORD_EVERYONE_ENABLED", "");
    vi.stubEnv("NODE_ENV", "production");
    expect(passwordEveryoneOn()).toBe(true);
    vi.stubEnv("VITEST_PASSWORD_EVERYONE_ENABLED", "true");
    expect(passwordEveryoneOn()).toBe(true);
    vi.stubEnv("NODE_ENV", "test");
    expect(passwordEveryoneOn()).toBe(true);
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
    // D-494 persisted bounce signal: a hard-bounced/suppressed work email is stale at once, even inside 30 days.
    expect(isFreshReferrerPasswordAccount(account, { ...profile, workEmailBouncedAt: new Date(now - 500) }, now, marker)).toBe(false);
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
    const marked = new Set<number>();
    const sent: Array<{ userId: number; email: string; company?: string }> = [];
    const deps = {
      listDue: vi.fn(async () => [{ userId: 1, email: "a@acme.com", company: "Acme" }, { userId: 2, email: "b@acme.com", company: "Beta" }]),
      hasSentToday: async (candidate: { userId: number }) => marked.has(candidate.userId),
      markSent: async (candidate: { userId: number }) => { marked.add(candidate.userId); },
      send: async (candidate: { userId: number; email: string; company?: string }) => { sent.push(candidate); return { sent: true }; },
    };
    expect(await runDay25WorkEmailConfirmations(now, deps)).toEqual({ processed: 2, failed: 0 });
    expect(sent).toEqual([{ userId: 1, email: "a@acme.com", company: "Acme" }, { userId: 2, email: "b@acme.com", company: "Beta" }]);
    expect(await runDay25WorkEmailConfirmations(now, deps)).toEqual({ processed: 0, failed: 0 });
    expect(sent).toHaveLength(2);
  });

  it("the confirm email carries the D-406 one-click link and code under the Still at <Company> subject", () => {
    const message = workEmailConfirmMessage("ref@acme.com", "482913", "Acme", { origin: "https://skipwait.me" });
    expect(message.subject).toBe("Still at Acme? Tap to confirm.");
    expect(message.text).toContain("Still at Acme?");
    expect(message.text).toContain("482913");
    expect(message.text).toContain("https://skipwait.me/sign-in#email-link&e=ref%40acme.com&c=482913&p=r");
    expect(message.html ?? "").toContain("Confirm you still work at Acme");
  });

  it("classifies a suppressed address or provider recipient refusal (422) as a hard bounce, never a transient failure", () => {
    expect(isHardBounceDelivery({ sent: false, reason: "suppressed" })).toBe(true);
    expect(isHardBounceDelivery({ sent: false, reason: "delivery_failed", providerStatus: 422 })).toBe(true);
    expect(isHardBounceDelivery({ sent: false, reason: "delivery_failed", providerStatus: 503 })).toBe(false);
    expect(isHardBounceDelivery({ sent: true, reason: "sent" })).toBe(false);
  });

  it("D-494 referrer forgot-password emails a reset link only for a work-email password that exists", async () => {
    const originalBase = process.env.PUBLIC_BASE_URL;
    process.env.PUBLIC_BASE_URL = "https://skipwait.me";
    const sent: Array<{ to: string }> = [];
    const store = createMemoryDurableLimitStore();
    const client = (users: Array<{ email: string; id: string; emailVerified: boolean }>) => ({
      listUsers: vi.fn(async () => ({ data: users })),
      createUser: vi.fn(async ({ email }: { email: string }) => ({ id: "new", email, emailVerified: false })),
      createPasswordReset: vi.fn(async ({ email }: { email: string }) => ({ passwordResetToken: "Z1uX3RbwcIl5fIGJJJCXXisdI", passwordResetUrl: `https://skipwait.me/reset-password?token=Z1uX3RbwcIl5fIGJJJCXXisdI` })),
    });
    const ctx = { emailStanding: async () => "referrer_work_email" as const, store, now: () => Date.UTC(2026, 11, 16), sendEmail: async (input: { to: string }) => { sent.push(input); return { sent: true, reason: "sent" }; } };
    try {
      vi.stubEnv("NODE_ENV", "production");
      vi.stubEnv("VITEST_PASSWORD_EVERYONE_ENABLED", "");
      const existing = client([{ email: "ref@acme.com", id: "user_1", emailVerified: true }]);
      await startPasswordReset(ctx, existing as never, "ref@acme.com");
      expect(existing.createPasswordReset).toHaveBeenCalledWith({ email: "ref@acme.com" });
      expect(existing.createUser).not.toHaveBeenCalled();
      expect(sent.map(input => input.to)).toEqual(["ref@acme.com"]);

      const noPassword = client([]);
      await startPasswordReset(ctx, noPassword as never, "ref@acme.com");
      expect(noPassword.createUser).not.toHaveBeenCalled();
      expect(noPassword.createPasswordReset).not.toHaveBeenCalled();
      expect(sent).toHaveLength(1);
    } finally {
      if (originalBase === undefined) delete process.env.PUBLIC_BASE_URL; else process.env.PUBLIC_BASE_URL = originalBase;
      vi.unstubAllEnvs();
    }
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

describe("D-494 every work-email code verify renews the 30-day window", () => {
  it("saves the verified work email even when the profile already has a verified domain", async () => {
    vi.resetModules();
    const saveVerifiedWorkEmail = vi.fn(async () => undefined);
    const resolveLoginIdentity = vi.fn(async () => ({ id: 7, openId: "workemail_ref@acme.com", name: null, role: "user", suspended: false }));
    vi.doMock("./db", () => ({ isWorkEmailDomain: () => true, resolveLoginIdentity, saveVerifiedWorkEmail }));
    vi.doMock("./workEmailOtp", () => ({ workEmailOtpService: { checkCode: vi.fn(async () => ({ status: "ok" })), sendCode: vi.fn(), verifyCode: vi.fn() } }));
    vi.doMock("./_core/sdk", () => ({ sdk: { createSessionToken: vi.fn(async () => "token_new"), verifySession: vi.fn() }, SESSION_ACCESS_TTL_MS: 1000 }));
    vi.doMock("./_core/cookies", () => ({ getSessionCookieOptions: () => ({ path: "/", httpOnly: true, sameSite: "lax" as const, secure: true }) }));
    vi.doMock("./authEvents", () => ({ recordAuthEvent: vi.fn() }));
    vi.doMock("./referrerStepUp", () => ({ revokeReferrerStepUpsForSessionToken: vi.fn() }));
    vi.doMock("./sentry", () => ({ captureServerError: vi.fn() }));
    const { registerReferrerOtpLoginRoutes } = await import("./_core/otpLogin");
    const app = express();
    app.use(express.json());
    registerReferrerOtpLoginRoutes(app);
    const res = await request(app).post("/api/auth/otp/verify").send({ email: "ref@acme.com", code: "123456" });
    expect(res.status).toBe(200);
    expect(saveVerifiedWorkEmail).toHaveBeenCalledWith(7, "ref@acme.com");
    vi.doUnmock("./db"); vi.doUnmock("./workEmailOtp"); vi.doUnmock("./_core/sdk"); vi.doUnmock("./_core/cookies");
    vi.doUnmock("./authEvents"); vi.doUnmock("./referrerStepUp"); vi.doUnmock("./sentry");
  });
});

describe("work-email-reverify-sweep enforcement (REVERIFY_ENFORCE)", () => {
  const candidate = {
    userId: 5, email: "ref@acme.com", company: "Acme",
    workEmailVerifiedAt: new Date(REVERIFY_EPOCH_MS - 10 * DAY), noticeSentAt: null as Date | null,
  };

  it("sends one code-link notice per due referrer and records it so later runs send none", async () => {
    const now = REVERIFY_EPOCH_MS + 91 * DAY;
    let sentAt: Date | null = null;
    const listDue = vi.fn(async () => [{ ...candidate, noticeSentAt: sentAt }]);
    const sent: string[] = [];
    const sendNotice = vi.fn(async (row: { email?: string }) => { sent.push(row.email ?? ""); return { sent: true }; });
    const markNotified = vi.fn(async (_row: unknown, atMs: number) => { sentAt = new Date(atMs); });
    const log = vi.fn();
    const sweep = createWorkEmailReverifySweep({ listDue, log, enforce: () => true, sendNotice, markNotified, passwordEveryone: () => false });
    expect(await sweep({ nowMs: now, windowKey: "w1" })).toEqual({ processed: 1, failed: 0 });
    expect(sent).toEqual(["ref@acme.com"]);
    expect(markNotified).toHaveBeenCalledWith(expect.objectContaining({ userId: 5 }), now);
    expect(await sweep({ nowMs: now + 60 * 60 * 1000, windowKey: "w2" })).toEqual({ processed: 0, failed: 0 });
    expect(sent).toEqual(["ref@acme.com"]);
  });

  it("sends nothing before the grandfathering window closes", async () => {
    const listDue = vi.fn(async () => [{ ...candidate }]);
    const sendNotice = vi.fn(async () => ({ sent: true }));
    const out = await createWorkEmailReverifySweep({ listDue, log: () => {}, enforce: () => true, sendNotice, markNotified: async () => {}, passwordEveryone: () => false })({ nowMs: REVERIFY_EPOCH_MS + 29 * DAY, windowKey: "w" });
    expect(out).toEqual({ processed: 0, failed: 0 });
    expect(listDue).not.toHaveBeenCalled();
    expect(sendNotice).not.toHaveBeenCalled();
  });

  it("keeps the dry run and sends nothing while the switch is off", async () => {
    const sendNotice = vi.fn(async () => ({ sent: true }));
    const markNotified = vi.fn(async () => {});
    const out = await createWorkEmailReverifySweep({ listDue: async () => [{ ...candidate }], log: () => {}, enforce: () => false, sendNotice, markNotified, passwordEveryone: () => false })({ nowMs: REVERIFY_EPOCH_MS + 91 * DAY, windowKey: "w" });
    expect(out).toEqual({ processed: 0, failed: 0 });
    expect(sendNotice).not.toHaveBeenCalled();
    expect(markNotified).not.toHaveBeenCalled();
  });

  it("neither marks nor counts a failed notice as sent", async () => {
    const markNotified = vi.fn(async () => {});
    const out = await createWorkEmailReverifySweep({ listDue: async () => [{ ...candidate }], log: () => {}, enforce: () => true, sendNotice: async () => ({ sent: false }), markNotified, passwordEveryone: () => false })({ nowMs: REVERIFY_EPOCH_MS + 91 * DAY, windowKey: "w" });
    expect(out).toEqual({ processed: 0, failed: 1 });
    expect(markNotified).not.toHaveBeenCalled();
  });
});

describe("work-email re-verify enforcement in request routing", () => {
  const DOMAIN = "fictional.example";
  const SEEKER = 7;
  const REFERRER = 8;
  const store = createInMemoryDrizzle();
  const CYCLE = currentMonthlyCycleKey(new Date(REVERIFY_EPOCH_MS + 29 * DAY));
  const full = (table: MySqlTable, values: Row): Row => ({ ...Object.fromEntries(Object.keys(getTableColumns(table)).map(key => [key, null])), ...values });
  const send = (key: string, attachmentId: number) => createCompanyReferralRequest(SEEKER, {
    selectedCompany: { name: "Fictional Company", domains: [DOMAIN] },
    targetRoleUrl: `https://careers.${DOMAIN}/jobs/platform-engineer`,
    personalPitch: "I build reliable systems and would like to join your engineering team.",
    attachmentIds: [attachmentId], idempotencyKey: key,
  });
  const askNotices = () => store.rows(notifications).filter(row => row.userId === REFERRER && row.kind === "ask_new");

  beforeEach(() => {
    vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
    for (const flag of ["BANDED_SALES_ENABLED", "ASK_LEVEL_COST", "PROMO_GRANTS_ENABLED", "FREE_CREDITS_REQUIRE_CARD_VALIDATION"]) vi.stubEnv(flag, "false");
    mocks.createPool.mockResolvedValue({});
    mocks.drizzle.mockReturnValue(store.db);
    store.reset([
      [users, [full(users, { id: SEEKER, email: "seeker@example.invalid", suspended: false }), full(users, { id: REFERRER, email: `ref@${DOMAIN}`, suspended: false })]],
      [profiles, [full(profiles, { id: 1, userId: REFERRER, accountType: "referrer", workEmailDomain: DOMAIN, workEmailVerifiedAt: new Date(REVERIFY_EPOCH_MS - 10 * DAY), referralCapacity: 3, paused: false, notifyNewAsk: true })]],
      [tokenBalances, [full(tokenBalances, { id: 1, userId: SEEKER, role: "job_seeker", plan: "free", balance: 0, monthlyAllowance: 3, monthlyCreditsRemaining: 3, monthlyCycleKey: CYCLE })]],
      [referralAttachments, [77, 78, 79].map(id => full(referralAttachments, { id, ownerId: SEEKER, referralRequestId: null, fileName: "fictional-resume.pdf", fileKey: `fictional/resume-${id}`, mimeType: "application/pdf", fileSize: 20 }))],
    ]);
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

  it("grandfathers an old verification until the epoch window, then stops routing new requests until re-verified", async () => {
    vi.stubEnv("REVERIFY_ENFORCE", "true");
    vi.useFakeTimers({ now: REVERIFY_EPOCH_MS + 29 * DAY });
    await send("reverify-request-0001", 77);
    expect(askNotices()).toHaveLength(1);

    vi.useFakeTimers({ now: REVERIFY_EPOCH_MS + 31 * DAY });
    await send("reverify-request-0002", 78);
    expect(askNotices()).toHaveLength(1);

    expect(await renewVerifiedWorkEmail(REFERRER, DOMAIN, REVERIFY_EPOCH_MS + 31 * DAY)).toBe(true);
    await send("reverify-request-0003", 79);
    expect(askNotices()).toHaveLength(2);
  });

  it("leaves routing untouched while the switch is off", async () => {
    vi.stubEnv("REVERIFY_ENFORCE", "");
    vi.useFakeTimers({ now: REVERIFY_EPOCH_MS + 91 * DAY });
    await send("reverify-off-request-0001", 77);
    expect(askNotices()).toHaveLength(1);
  });

  it("stops routing at once when the work email bounced and resumes after renewal (D-494)", async () => {
    vi.stubEnv("REVERIFY_ENFORCE", "true");
    const nowMs = REVERIFY_EPOCH_MS + 29 * DAY;
    vi.useFakeTimers({ now: nowMs });
    await store.db.update(profiles).set({ workEmailVerifiedAt: new Date(REVERIFY_EPOCH_MS + 25 * DAY), workEmailBouncedAt: new Date(REVERIFY_EPOCH_MS + 10 * DAY) }).where(eq(profiles.userId, REFERRER));
    await send("reverify-bounced-0001", 77);
    expect(askNotices()).toHaveLength(0);
    expect(await renewVerifiedWorkEmail(REFERRER, DOMAIN, nowMs)).toBe(true);
    await send("reverify-bounced-0002", 78);
    expect(askNotices()).toHaveLength(1);
  });
});

describe("D-494 30-day freshness predicate under REVERIFY_ENFORCE (D-724)", () => {
  const nowMs = REVERIFY_EPOCH_MS + 40 * DAY;
  const candidate = {
    accountType: "referrer", workEmailDomain: "acme.com", workEmailVerifiedAt: new Date(nowMs - 29 * DAY),
    workEmailBouncedAt: null as Date | null, paused: false, userSuspended: false, personSuspended: false, referralCapacity: 3,
  };
  afterEach(() => { vi.unstubAllEnvs(); });

  it("routes a verified referrer inside 30 days, never one past 30 days or bounced, and restores today's rule when off", () => {
    vi.stubEnv("REVERIFY_ENFORCE", "true");
    expect(referrerReverifyCurrent(candidate.workEmailVerifiedAt, nowMs)).toBe(true);
    expect(referrerReverifyCurrent(new Date(nowMs - 31 * DAY), nowMs)).toBe(false);
    expect(referrerReverifyCurrent(candidate.workEmailVerifiedAt, nowMs, new Date(nowMs - 1_000))).toBe(false);
    expect(isOpenReferrer(candidate, "acme.com", 0, nowMs)).toBe(true);
    expect(isOpenReferrer({ ...candidate, workEmailVerifiedAt: new Date(nowMs - 31 * DAY) }, "acme.com", 0, nowMs)).toBe(false);
    expect(isOpenReferrer({ ...candidate, workEmailBouncedAt: new Date(nowMs - 1_000) }, "acme.com", 0, nowMs)).toBe(false);
    vi.stubEnv("REVERIFY_ENFORCE", "");
    expect(referrerReverifyCurrent(new Date(nowMs - 31 * DAY), nowMs)).toBe(true);
    expect(referrerReverifyCurrent(candidate.workEmailVerifiedAt, nowMs, new Date(nowMs - 1_000))).toBe(true);
    expect(isOpenReferrer({ ...candidate, workEmailVerifiedAt: new Date(nowMs - 31 * DAY) }, "acme.com", 0, nowMs)).toBe(true);
  });

  it("never makes a grandfathered referrer due before the epoch plus 30 days", () => {
    vi.stubEnv("REVERIFY_ENFORCE", "true");
    const old = new Date(REVERIFY_EPOCH_MS - 400 * DAY);
    expect(referrerReverifyCurrent(old, REVERIFY_EPOCH_MS + 29 * DAY)).toBe(true);
    expect(referrerReverifyCurrent(old, REVERIFY_EPOCH_MS + 31 * DAY)).toBe(false);
  });
});
