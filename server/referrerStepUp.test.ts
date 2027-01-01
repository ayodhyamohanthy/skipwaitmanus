// D-057-session-gate, packet docs/plans/D-057-session-gate.md §0b.7 (red first).
// The in-session work-email step-up: a Google-first referrer confirms the work
// email they verified on /verify with a fresh code inside the same session, and
// the referrer gate then passes for that account and that session only.
import express from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { MySql2PreparedQuery } from "drizzle-orm/mysql2/session";
import { drizzle } from "drizzle-orm/mysql2";
import { sdk } from "./_core/sdk";

const identityFns = vi.hoisted(() => ({
  getUserByOpenId: vi.fn(),
  resolveLoginIdentity: vi.fn(),
  saveVerifiedWorkEmail: vi.fn(),
  completeWorkEmailOtpEnrollment: vi.fn(),
  upsertUser: vi.fn(),
}));
// The step-up must never reach an identity, alias, link or merge function. Every
// one of them is a spy here; the route deps below never hand the router any db.
vi.mock("./db", async importOriginal => ({ ...(await importOriginal<typeof import("./db")>()), ...identityFns, getDb: async () => undefined }));

import { registerReferrerStepUpRoutes, reSignOwnCookie, stepUpSendLimits, type ReferrerStepUpRouteDeps } from "./referrerStepUpRoutes";
import { createDrizzleStepUpStore, createMemoryStepUpStore, isFreshStepUpProof, revokeReferrerStepUpsForSessionToken, sha256Hex, stepUpProofRefusal, type StepUpProfile } from "./referrerStepUp";
import type { CurrentReferrerEmploymentSnapshot } from "./referrerEmploymentAccess";
import { workEmailStorageKeys } from "./workEmailKey";
import type { ReferrerSessionGateDeps } from "./referrerSessionGate";
import { registerPrivateReferralRoutes, type PrivateReferralRouteDeps } from "./privateReferralRoutes";
import { OTP_LOCK_AFTER_FAILURES, OTP_RESEND_COOLDOWN_SECONDS } from "./otpPolicy";
import { passwordSessionCredentialOpenId } from "./_core/referrerPassword";
import { STEP_UP_CODE_TTL_MS, STEP_UP_PROOF_TTL_MS } from "../shared/referrerStepUp";

const T0 = Date.UTC(2026, 9, 30, 9, 0, 0);
type Account = { id: number; openId: string; suspended: boolean; sessionsValidAfter: Date };
type TestIdentity = { account: { id: number; openId: string }; sessionKey?: string; sessionOpenId?: string; sessionAmr?: "work_email_otp" };

function world() {
  let now = T0 + 60 * 60_000;
  const accounts = new Map<string, Account>([
    // P: Google-first (WorkOS) account, verified acme.com on /verify, no alias.
    ["user_P", { id: 1, openId: "user_P", suspended: false, sessionsValidAfter: new Date(T0 - 86_400_000) }],
    // Q: the second account the standalone code login made for the same address.
    ["workemail_ref@acme.com", { id: 2, openId: "workemail_ref@acme.com", suspended: false, sessionsValidAfter: new Date(T0 - 86_400_000) }],
    // R: a colleague at the same company.
    ["user_R", { id: 3, openId: "user_R", suspended: false, sessionsValidAfter: new Date(T0 - 86_400_000) }],
    // S: a seeker with no work email.
    ["user_S", { id: 4, openId: "user_S", suspended: false, sessionsValidAfter: new Date(T0 - 86_400_000) }],
  ]);
  const profiles = new Map<number, StepUpProfile>([
    [1, { accountType: "referrer", workEmailDomain: "acme.com", workEmailVerifiedAt: new Date(T0) }],
    [2, { accountType: "referrer", workEmailDomain: "acme.com", workEmailVerifiedAt: new Date(T0) }],
    [3, { accountType: "referrer", workEmailDomain: "acme.com", workEmailVerifiedAt: new Date(T0) }],
  ]);
  const byId = (id: number) => [...accounts.values()].find(account => account.id === id)!;
  const identities = new Map<string, TestIdentity>([
    ["P-S1", { account: { id: 1, openId: "user_P" }, sessionOpenId: "user_P", sessionKey: "workos:session_S1" }],
    ["P-S2", { account: { id: 1, openId: "user_P" }, sessionOpenId: "user_P", sessionKey: "workos:session_S2" }],
    ["P-app", { account: { id: 1, openId: "user_P" }, sessionOpenId: "user_P", sessionKey: "app:0f8fad5b-d9cb-469f-a165-70867728950e" }],
    ["P-bearer", { account: { id: 1, openId: "user_P" }, sessionOpenId: "user_P", sessionKey: "workos:session_S1" }],
    ["R-S9", { account: { id: 3, openId: "user_R" }, sessionOpenId: "user_R", sessionKey: "workos:session_S9" }],
    ["Q-code", { account: { id: 2, openId: "workemail_ref@acme.com" }, sessionOpenId: "workemail_ref@acme.com", sessionKey: "app:7c9e6679-7425-40de-944b-e07fc1f90ae7", sessionAmr: "work_email_otp" }],
    ["S-S5", { account: { id: 4, openId: "user_S" }, sessionOpenId: "user_S", sessionKey: "workos:session_S5" }],
  ]);
  // The app_session_id cookies the gate may verify (§0 item 8): token -> session.
  const cookies = new Map<string, { openId: string; amr?: "work_email_otp" }>([
    ["code-cookie-P", { openId: "user_P", amr: "work_email_otp" }],
    ["code-cookie-Q", { openId: "workemail_ref@acme.com", amr: "work_email_otp" }],
    ["plain-cookie-P", { openId: "user_P" }],
  ]);
  const store = createMemoryStepUpStore();
  const sent: Array<{ to: string; code: string }> = [];
  const activity: Array<{ action: string; outcome?: string; metadata?: Record<string, unknown> }> = [];
  const failures = new Map<string, number>();
  const locks = new Map<string, number>();
  const gate: ReferrerSessionGateDeps = {
    store,
    now: () => now,
    verifySessionCookie: async token => (token ? cookies.get(token) ?? null : null),
    getAccountByOpenId: async openId => accounts.get(openId),
    getProfile: async userId => profiles.get(userId),
    isReferrerOfRequest: async (userId, requestId) => userId === 1 && requestId === 701,
  };
  const deps: ReferrerStepUpRouteDeps = {
    resolveIdentity: async req => identities.get(String(req.header("x-test-user"))),
    gate,
    now: () => now,
    sendCode: async ({ to, code }) => { sent.push({ to, code }); return { sent: true, reason: "sent" }; },
    consumeLimits: async () => undefined,
    lock: {
      activeUntil: async (key, ip, at) => { const until = locks.get(`${key}|${ip}`); return until && until > at ? new Date(until) : null; },
      recordFailure: async (key, ip, at) => { const count = (failures.get(`${key}|${ip}`) ?? 0) + 1; failures.set(`${key}|${ip}`, count); if (count >= OTP_LOCK_AFTER_FAILURES) locks.set(`${key}|${ip}`, at + 15 * 60_000); },
    },
    recordActivity: async entry => { activity.push(entry); },
    captureError: () => undefined,
  };
  // Referrer and seeker functions behind the private routes: spies keyed by account.
  const route = {
    claimCompanyReferralRequest: vi.fn(async (userId: number, requestId: number) => ({ requestId, claimed: true, companyDomain: "acme.com", jobSeekerId: undefined, revision: 1, replayed: true })),
    listCompanyReferralInboxByState: vi.fn(async (userId: number, scope: string) => userId === 1 && scope === "completed" ? [{ id: 501, companyDomain: "acme.com", status: "approved" }, { id: 502, companyDomain: "acme.com", status: "referred" }] : userId === 1 ? [{ id: 503, companyDomain: "acme.com", status: "claimed" }] : []),
    listJobSeekerCompanyReferrals: vi.fn(async (userId: number) => userId === 1 ? [{ id: 900, companyDomain: "globex.com", status: "pending", createdAt: new Date(T0).toISOString() }] : []),
    getVerifiedWorkEmailAccess: vi.fn(async (userId: number) => profiles.get(userId)?.workEmailDomain ? { workEmailDomain: profiles.get(userId)!.workEmailDomain! } : undefined),
    updateReferralProgress: vi.fn(async (_userId: number, input: { status: string }) => ({ status: input.status, changed: true })),
  };
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { const cookie = req.header("x-test-cookie"); if (cookie) req.headers.cookie = `app_session_id=${cookie}`; next(); });
  registerReferrerStepUpRoutes(app, deps);
  registerPrivateReferralRoutes(app, {
    resolveIdentity: async req => identities.get(String(req.header("x-test-user"))),
    listCompanyReferralInbox: async () => [],
    recordActivity: async () => undefined,
    getBlockedReferralRequestIds: async () => new Set<number>(),
    resolveCompanyIdentities: async () => new Map(),
    ...route,
  } as unknown as PrivateReferralRouteDeps);
  const as = (who: string, cookie?: string) => ({
    get: (path: string) => { const call = request(app).get(path).set("x-test-user", who); return cookie ? call.set("x-test-cookie", cookie) : call; },
    post: (path: string, body: object = {}) => { const call = request(app).post(path).set("x-test-user", who); return (cookie ? call.set("x-test-cookie", cookie) : call).send(body); },
  });
  const stepUp = async (who: string, email = "ref@acme.com") => {
    const sentRes = await as(who).post("/api/referrer/step-up/send", { email });
    const code = sent.at(-1)?.code ?? "";
    return { sentRes, code, challengeId: sentRes.body.challengeId as string, verify: (override?: string) => as(who).post("/api/referrer/step-up/verify", { challengeId: sentRes.body.challengeId, code: override ?? code }) };
  };
  return { app, as, stepUp, store, sent, activity, accounts, profiles, identities, route, byId, deps, advance: (ms: number) => { now += ms; }, setNow: (value: number) => { now = value; }, now: () => now };
}

const codeRequired = { error: "Confirm your work email with a code to continue.", code: "work_email_code_required" };

describe("legacy step-up cookie renewal", () => {
  it("preserves the selected credential alias, authTime, and existing ssid", async () => {
    const cookieSession = {
      openId: "user_P",
      name: "P",
      credentialOpenId: "ref@acme.com",
      ssid: "0f8fad5b-d9cb-469f-a165-70867728950e",
      authTime: undefined,
    };
    const renewedSession = { ...cookieSession };
    const getUserByOpenId = vi.fn(async (openId: string) => openId === "user_P" ? { id: 1 } : undefined);
    const verifySession = vi.fn(async (token: string) => token === "old-cookie" ? cookieSession : token === "renewed-cookie" ? renewedSession : null);
    let created: { openId: string; options: { name?: string; ssid?: string; authTime?: number; credentialOpenId?: string } } | undefined;

    const result = await reSignOwnCookie(
      { headers: { cookie: "app_session_id=old-cookie" } },
      { account: { id: 1, openId: "user_P" }, sessionOpenId: "ref@acme.com" },
      {
        verifySession,
        getUserByOpenId,
        createSessionToken: async (openId, options) => {
          created = { openId, options };
          return "renewed-cookie";
        },
      },
    );

    expect(result).toEqual({ token: "renewed-cookie", sessionKey: "app:0f8fad5b-d9cb-469f-a165-70867728950e" });
    expect(getUserByOpenId).toHaveBeenCalledWith("user_P");
    expect(created).toEqual({
      openId: "user_P",
      options: {
        name: "P",
        ssid: "0f8fad5b-d9cb-469f-a165-70867728950e",
        authTime: undefined,
        credentialOpenId: "ref@acme.com",
      },
    });
    expect(created && Object.prototype.hasOwnProperty.call(created.options, "authTime")).toBe(true);
  });

  it("adds a session key only when renewing a pre-ssid cookie", async () => {
    const cookieSession = { openId: "user_P", name: "P", credentialOpenId: "ref@acme.com", authTime: undefined };
    const renewedSession = { ...cookieSession, ssid: "0f8fad5b-d9cb-469f-a165-70867728950e" };
    let createdOptions: { name?: string; ssid?: string; authTime?: number; credentialOpenId?: string } | undefined;
    const result = await reSignOwnCookie(
      { headers: { cookie: "app_session_id=old-cookie" } },
      { account: { id: 1, openId: "user_P" }, sessionOpenId: "ref@acme.com" },
      {
        verifySession: async token => token === "old-cookie" ? cookieSession : renewedSession,
        getUserByOpenId: async () => ({ id: 1 }),
        createSessionToken: async (_openId, options) => { createdOptions = options; return "renewed-cookie"; },
      },
    );

    expect(result).toEqual({ token: "renewed-cookie", sessionKey: "app:0f8fad5b-d9cb-469f-a165-70867728950e" });
    expect(createdOptions).toEqual({ name: "P", authTime: undefined, credentialOpenId: "ref@acme.com" });
    expect(createdOptions && Object.prototype.hasOwnProperty.call(createdOptions, "authTime")).toBe(true);
    expect(createdOptions && Object.prototype.hasOwnProperty.call(createdOptions, "ssid")).toBe(false);
  });

  it("will not renew a same-account cookie for a different selected credential or session", async () => {
    const cookieSession = {
      openId: "user_P",
      name: "P",
      credentialOpenId: "ref@acme.com",
      sid: "session_cookie",
      authTime: 100,
    };
    const getUserByOpenId = vi.fn(async () => ({ id: 1 }));
    const verifySession = vi.fn(async () => cookieSession);
    const createSessionToken = vi.fn(async () => "unused");

    const differentCredential = await reSignOwnCookie(
      { headers: { cookie: "app_session_id=old-cookie" } },
      { account: { id: 1, openId: "user_P" }, sessionOpenId: "user_P", authTime: 100 },
      { verifySession, getUserByOpenId, createSessionToken },
    );
    const differentSession = await reSignOwnCookie(
      { headers: { cookie: "app_session_id=old-cookie" } },
      { account: { id: 1, openId: "user_P" }, sessionOpenId: "ref@acme.com", sessionKey: "workos:session_selected", authTime: 100 },
      { verifySession, getUserByOpenId, createSessionToken },
    );

    expect(differentCredential).toBeNull();
    expect(differentSession).toBeNull();
    expect(createSessionToken).not.toHaveBeenCalled();
  });
});

beforeEach(() => { Object.values(identityFns).forEach(fn => fn.mockReset()); });
afterEach(() => { vi.restoreAllMocks(); });

describe("per-device logout step-up revocation", () => {
  it.each(["hosted", "app"] as const)("ends only the signed-out %s session's proof and preserves other owners", async kind => {
    const w = world();
    const who = kind === "hosted" ? "P-S1" : "P-app";
    const sessionKey = kind === "hosted" ? "workos:session_S1" : "app:0f8fad5b-d9cb-469f-a165-70867728950e";
    for (const identity of [who, "P-S2", "R-S9"]) expect((await (await w.stepUp(identity)).verify()).status).toBe(200);
    // Even an identical session hash must never revoke another account's row.
    const crossOwner = { challengeIdHash: sha256Hex("cross-owner"), userId: 3, sessionKeyHash: sha256Hex(sessionKey), emailFingerprint: "fingerprint", workEmailDomain: "acme.com", codeHash: "digest", codeExpiresAt: new Date(w.now() + STEP_UP_CODE_TTL_MS), createdAt: new Date(w.now()) };
    await w.store.insertChallenge(crossOwner);
    const globalRevoke = vi.spyOn(w.store, "revokeForUser");
    vi.spyOn(sdk, "verifySession").mockResolvedValue({ openId: "user_P", appId: "skipwait", name: "", ssid: "0f8fad5b-d9cb-469f-a165-70867728950e", ...(kind === "hosted" ? { sid: "session_S1" } : {}) });
    identityFns.getUserByOpenId.mockResolvedValue(w.byId(1));

    await revokeReferrerStepUpsForSessionToken("verified-cookie", w.store);

    expect((await w.as(who).get("/api/company-referrals/access")).body.codeRequired).toBe(true);
    expect((await w.as("P-S2").get("/api/company-referrals/access")).body.codeRequired).toBe(false);
    expect((await w.as("R-S9").get("/api/company-referrals/access")).body.codeRequired).toBe(false);
    expect(w.store.rows().find(row => row.userId === 1 && row.sessionKeyHash === sha256Hex(sessionKey))?.revokedReason).toBe("logout");
    expect(w.store.rows().find(row => row.challengeIdHash === crossOwner.challengeIdHash)?.revokedAt).toBeNull();
    expect(globalRevoke).not.toHaveBeenCalled();
  });

  it("does no proof write for a missing, invalid, accountless or keyless session", async () => {
    const store = createMemoryStepUpStore();
    const globalRevoke = vi.spyOn(store, "revokeForUser");
    const verify = vi.spyOn(sdk, "verifySession");
    identityFns.getUserByOpenId.mockResolvedValue({ id: 1 });
    await revokeReferrerStepUpsForSessionToken(undefined, store);
    expect(verify).not.toHaveBeenCalled();
    verify.mockResolvedValueOnce(null).mockResolvedValueOnce({ openId: "user_P", appId: "skipwait", name: "" }).mockResolvedValueOnce({ openId: "missing", appId: "skipwait", name: "", sid: "session_S1" });
    await revokeReferrerStepUpsForSessionToken("forged", store);
    await revokeReferrerStepUpsForSessionToken("keyless", store);
    identityFns.getUserByOpenId.mockResolvedValue(undefined);
    await revokeReferrerStepUpsForSessionToken("accountless", store);
    expect(globalRevoke).not.toHaveBeenCalled();
    expect(store.rows()).toEqual([]);
  });

  it("binds the SQL update to the account, session hash and unrevoked rows", async () => {
    const database = drizzle.mock();
    const queryBuild = vi.spyOn(MySqlDialect.prototype, "buildUpdateQuery");
    vi.spyOn(MySql2PreparedQuery.prototype, "execute").mockResolvedValue([]);
    const store = createDrizzleStepUpStore(async () => database);
    const at = new Date(T0);
    const sessionHash = sha256Hex("workos:session_S1");
    await store.revokeForSession(1, sessionHash, at);
    const built = queryBuild.mock.results[0];
    if (!built || built.type !== "return") throw new Error("Step-up update was not built");
    const query = new MySqlDialect().sqlToQuery(built.value);
    expect(query.sql).toContain("`referrerStepUps`.`userId` = ?");
    expect(query.sql).toContain("`referrerStepUps`.`sessionKeyHash` = ?");
    expect(query.sql).toContain("`referrerStepUps`.`revokedAt` is null");
    expect(query.params).toEqual([expect.any(String), "logout", 1, sessionHash]);
  });
});

describe("§0b.7 item 1: a Google-first account completes the step-up with no account change", () => {
  it("unlocks referrer actions for the same account and keeps its history", async () => {
    const w = world();
    const accountsBefore = JSON.stringify([...w.accounts.values()]);
    const profilesBefore = JSON.stringify([...w.profiles.entries()]);
    // Before: a personal-login session shows the record but no referrer action.
    expect((await w.as("P-S1").get("/api/company-referrals/access")).body).toMatchObject({ verifiedCompanyAccess: true, workEmailDomain: "acme.com", codeRequired: true });
    const blocked = await w.as("P-S1").post("/api/company-referrals/701/claim");
    expect(blocked.status).toBe(403);
    expect(blocked.body).toEqual(codeRequired);
    expect(w.route.claimCompanyReferralRequest).not.toHaveBeenCalled();

    const { sentRes, verify } = await w.stepUp("P-S1");
    expect(sentRes.status).toBe(200);
    expect(sentRes.body).toMatchObject({ sent: true });
    expect(sentRes.body.challengeId).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(w.sent).toEqual([{ to: "ref@acme.com", code: expect.stringMatching(/^\d{6}$/) }]);
    const verified = await verify();
    expect(verified.status).toBe(200);
    expect(verified.body).toMatchObject({ verified: true });
    expect(new Date(verified.body.expiresAt).getTime()).toBe(w.now() + STEP_UP_PROOF_TTL_MS);
    expect(verified.headers["set-cookie"]).toBeUndefined();

    expect((await w.as("P-S1").get("/api/company-referrals/access")).body).toMatchObject({ verifiedCompanyAccess: true, codeRequired: false });
    const claimed = await w.as("P-S1").post("/api/company-referrals/701/claim");
    expect(claimed.status).toBe(200);
    expect(w.route.claimCompanyReferralRequest).toHaveBeenCalledWith(1, 701);
    // P's own history is still P's: accepted referrals and claims are listed for account 1.
    const completed = await w.as("P-S1").get("/api/company-referrals/inbox?scope=completed");
    expect(completed.status).toBe(200);
    expect(completed.body.requests.map((row: { id: number }) => row.id)).toEqual([501, 502]);
    expect(w.route.listCompanyReferralInboxByState).toHaveBeenCalledWith(1, "completed");

    // No account was made, changed, linked or merged; only the step-up table was written.
    expect(identityFns.resolveLoginIdentity).not.toHaveBeenCalled();
    expect(identityFns.saveVerifiedWorkEmail).not.toHaveBeenCalled();
    expect(identityFns.completeWorkEmailOtpEnrollment).not.toHaveBeenCalled();
    expect(identityFns.upsertUser).not.toHaveBeenCalled();
    expect(JSON.stringify([...w.accounts.values()])).toBe(accountsBefore);
    expect(JSON.stringify([...w.profiles.entries()])).toBe(profilesBefore);
    expect(w.store.rows()).toHaveLength(1);
    expect(w.store.rows()[0]).toMatchObject({ userId: 1, purpose: "referrer_actions", workEmailDomain: "acme.com" });
    // Only digests are kept: never the address, the code or the challenge id.
    const stored = JSON.stringify(w.store.rows());
    expect(stored).not.toContain("ref@acme.com");
    expect(stored).not.toContain(sentRes.body.challengeId);
    expect(stored).not.toContain("workos:session_S1");
    // Activity rows carry the domain only.
    const stepUpActivity = w.activity.filter(row => row.action.startsWith("work_email.step_up_"));
    // The first claim was refused by the gate (denied), then the code was sent and verified.
    expect(stepUpActivity.map(row => row.action)).toEqual(["work_email.step_up_denied", "work_email.step_up_sent", "work_email.step_up_verified"]);
    expect(stepUpActivity[0].metadata).toEqual({ reason: "code_required" });
    expect(stepUpActivity.slice(1).map(row => row.metadata)).toEqual([{ domain: "acme.com" }, { domain: "acme.com" }]);
    expect(JSON.stringify(stepUpActivity)).not.toContain("ref@acme.com");
  });

  it("refuses a signed-out caller (401) and an unverified one (403 not_verified_referrer) without sending", async () => {
    const w = world();
    expect((await request(w.app).post("/api/referrer/step-up/send").send({ email: "ref@acme.com" })).status).toBe(401);
    const seeker = await w.as("S-S5").post("/api/referrer/step-up/send", { email: "me@globex.com" });
    expect(seeker.status).toBe(403);
    expect(seeker.body.code).toBe("not_verified_referrer");
    expect(w.sent).toEqual([]);
  });
});

describe("§0b.7 item 2: a different account never passes P's gate", () => {
  it("ignores Q's fresh proof and Q's code cookie, and refuses Q's challenge", async () => {
    const w = world();
    // Q (the code-login account) has a code session; its code cookie on P's request never counts.
    expect((await w.as("P-S1", "code-cookie-Q").post("/api/company-referrals/701/claim")).status).toBe(403);
    // R makes a proof in its own session, then that proof is not P's.
    const r = await w.stepUp("R-S9");
    expect((await r.verify()).status).toBe(200);
    expect((await w.as("P-S1").post("/api/company-referrals/701/claim")).status).toBe(403);
    // P sending another account's challenge id: refused before the code is looked at.
    const fromQ = await w.stepUp("R-S9");
    const stolen = await w.as("P-S1").post("/api/referrer/step-up/verify", { challengeId: fromQ.challengeId, code: fromQ.code });
    expect(stolen.status).toBe(403);
    expect(stolen.body.code).toBe("step_up_session_mismatch");
    expect(w.route.claimCompanyReferralRequest).not.toHaveBeenCalled();
  });
});

describe("§0b.7 item 3: the same company is not the same person", () => {
  it("does not let R's proof pass P, and holds P to its address of record", async () => {
    const w = world();
    const r = await w.stepUp("R-S9", "colleague@acme.com");
    expect((await r.verify()).status).toBe(200);
    expect((await w.as("P-S1").get("/api/company-referrals/access")).body.codeRequired).toBe(true);
    const p = await w.stepUp("P-S1", "ref@acme.com");
    expect((await p.verify()).status).toBe(200);
    // P now has an address of record; another address at the same domain is refused.
    const other = await w.as("P-S2").post("/api/referrer/step-up/send", { email: "someone.else@acme.com" });
    expect(other.status).toBe(400);
    expect(other.body).toEqual({ code: "step_up_email_mismatch", error: "Use the work email you verified at acme.com." });
    // And a different domain is refused even before any record exists.
    const domain = await w.as("R-S9").post("/api/referrer/step-up/send", { email: "colleague@globex.com" });
    expect(domain.status).toBe(400);
    expect(domain.body.code).toBe("step_up_email_mismatch");
  });
});

describe("§0b.7 item 4: a proof belongs to one session", () => {
  it("does not pass another WorkOS session or another app session, and refuses a cross-session verify", async () => {
    const w = world();
    const s1 = await w.stepUp("P-S1");
    expect((await s1.verify()).status).toBe(200);
    expect((await w.as("P-S2").post("/api/company-referrals/701/claim")).status).toBe(403);
    expect((await w.as("P-app").post("/api/company-referrals/701/claim")).status).toBe(403);
    const pending = await w.stepUp("P-S1");
    const crossed = await w.as("P-S2").post("/api/referrer/step-up/verify", { challengeId: pending.challengeId, code: pending.code });
    expect(crossed.status).toBe(403);
    expect(crossed.body.code).toBe("step_up_session_mismatch");
  });

  it("keeps the proof through an app-cookie renewal, which keeps the ssid", async () => {
    const w = world();
    const app = await w.stepUp("P-app");
    expect((await app.verify()).status).toBe(200);
    // A renewed cookie carries the same ssid (server/_core/sdk.session.test.ts), so the
    // identity's session key, and with it the proof, is unchanged an hour later.
    w.advance(60 * 60_000);
    expect((await w.as("P-app").post("/api/company-referrals/701/claim")).status).toBe(200);
  });
});

describe("§0b.7 item 5: expired, replayed and locked", () => {
  it("fails a proof older than 12 hours", async () => {
    const w = world();
    expect((await (await w.stepUp("P-S1")).verify()).status).toBe(200);
    w.advance(STEP_UP_PROOF_TTL_MS + 1000);
    expect((await w.as("P-S1").post("/api/company-referrals/701/claim")).status).toBe(403);
    expect((await w.as("P-S1").get("/api/company-referrals/access")).body.codeRequired).toBe(true);
  });

  it("fails a code older than 10 minutes", async () => {
    const w = world();
    const s = await w.stepUp("P-S1");
    w.advance(STEP_UP_CODE_TTL_MS + 1000);
    const late = await s.verify();
    expect(late.status).toBe(400);
    expect(late.body.code).toBe("step_up_code_invalid");
    expect((await w.as("P-S1").post("/api/company-referrals/701/claim")).status).toBe(403);
  });

  it("refuses the same challenge and code a second time", async () => {
    const w = world();
    const s = await w.stepUp("P-S1");
    expect((await s.verify()).status).toBe(200);
    const replay = await s.verify();
    expect(replay.status).toBe(400);
    expect(replay.body.code).toBe("step_up_code_invalid");
  });

  it("refuses the sixth try and answers the lock with 429", async () => {
    const w = world();
    const s = await w.stepUp("P-S1");
    const wrong = s.code === "000000" ? "111111" : "000000";
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 5; attempt += 1) statuses.push((await s.verify(wrong)).status);
    expect(statuses.slice(0, 4)).toEqual([400, 400, 400, 400]);
    expect(statuses[4]).toBe(429);
    const sixth = await s.verify();
    expect(sixth.status).toBe(429);
    expect(sixth.headers["retry-after"]).toMatch(/^\d+$/);
    expect((await w.as("P-S1").get("/api/company-referrals/access")).body.codeRequired).toBe(true);
    expect(w.store.rows().every(row => row.verifiedAt === null)).toBe(true);
  });
});

describe("§0b.7 item 6: logout, revocation, suspension and employer change end the proof", () => {
  const blockedAfter = async (mutate: (w: ReturnType<typeof world>) => void | Promise<void>) => {
    const w = world();
    expect((await (await w.stepUp("P-S1")).verify()).status).toBe(200);
    expect((await w.as("P-S1").post("/api/company-referrals/701/claim")).status).toBe(200);
    w.advance(1000);
    await mutate(w);
    w.advance(1000);
    const after = await w.as("P-S1").post("/api/company-referrals/701/claim");
    const access = await w.as("P-S1").get("/api/company-referrals/access");
    return { w, after, access };
  };

  it("global revokeUserSessions still moves sessionsValidAfter", async () => {
    const { after, access } = await blockedAfter(w => { w.accounts.get("user_P")!.sessionsValidAfter = new Date(w.now()); });
    expect(after.status).toBe(403);
    expect(after.body).toEqual(codeRequired);
    expect(access.body.codeRequired).toBe(true);
  });

  it("explicit account-wide logout still marks every proof revoked", async () => {
    const { w, after } = await blockedAfter(async w => { await w.store.revokeForUser(1, "logout", new Date(w.now())); });
    expect(after.status).toBe(403);
    expect(w.store.rows().find(row => row.verifiedAt)?.revokedReason).toBe("logout");
  });

  it("suspension ends it, and unsuspension never revives it", async () => {
    const { w, after } = await blockedAfter(w => { const p = w.accounts.get("user_P")!; p.suspended = true; p.sessionsValidAfter = new Date(w.now()); });
    expect(after.status).toBe(403);
    w.accounts.get("user_P")!.suspended = false;
    expect((await w.as("P-S1").post("/api/company-referrals/701/claim")).status).toBe(403);
  });

  it("an employer change (a new workEmailDomain) ends it", async () => {
    const { after, access } = await blockedAfter(w => { w.profiles.set(1, { accountType: "referrer", workEmailDomain: "globex.com", workEmailVerifiedAt: new Date(w.now()) }); });
    expect(after.status).toBe(403);
    expect(access.body.codeRequired).toBe(true);
  });

  it("a re-enrolment that moves workEmailVerifiedAt ends it", async () => {
    const { after } = await blockedAfter(w => { w.profiles.set(1, { accountType: "referrer", workEmailDomain: "acme.com", workEmailVerifiedAt: new Date(w.now()) }); });
    expect(after.status).toBe(403);
  });
});

describe("§0b.7 item 7: seeker access is unchanged", () => {
  it("keeps P's seeker routes open in the same session with no step-up", async () => {
    const w = world();
    const mine = await w.as("P-S1").get("/api/company-referrals/mine");
    expect(mine.status).toBe(200);
    expect(mine.body.requests.map((row: { id: number }) => row.id)).toEqual([900]);
    expect((await w.as("S-S5").get("/api/company-referrals/mine")).status).toBe(200);
    // Progress on an ask where P is the seeker never asks for the referrer code.
    expect((await w.as("P-S1").post("/api/company-referrals/702/progress", { status: "interviewing" })).status).not.toBe(403);
    // Progress where P is the referrer does.
    expect((await w.as("P-S1").post("/api/company-referrals/701/progress", { status: "intro_made" })).body).toEqual(codeRequired);
  });
});

describe("§0b.7 item 8 / §0 item 8: the same-account code cookie still passes", () => {
  it("P Bearer + P code cookie passes; P Bearer + Q code cookie fails; Bearer alone fails", async () => {
    const w = world();
    expect((await w.as("P-bearer", "code-cookie-P").post("/api/company-referrals/701/claim")).status).toBe(200);
    expect((await w.as("P-bearer", "code-cookie-Q").post("/api/company-referrals/701/claim")).status).toBe(403);
    expect((await w.as("P-bearer", "plain-cookie-P").post("/api/company-referrals/701/claim")).status).toBe(403);
    expect((await w.as("P-bearer").post("/api/company-referrals/701/claim")).status).toBe(403);
    // A code session's own claim passes, and /access says so.
    expect((await w.as("Q-code").get("/api/company-referrals/access")).body.codeRequired).toBe(false);
    expect((await w.as("Q-code").post("/api/company-referrals/701/claim")).status).toBe(200);
  });
});

// P0-email-code-server (D-491): the step-up code counts the visitor's own address, and a send that fails gives back
// the address's own 10-minute and cooldown counts.
describe("step-up code limits per real visitor (P0-email-code-server)", () => {
  it("passes the visitor's own address to the limits and to the lock", async () => {
    const w = world();
    const seen: string[] = [];
    w.deps.consumeLimits = async keys => { seen.push(keys.ip); };
    w.app.set("trust proxy", true);
    const sentRes = await request(w.app).post("/api/referrer/step-up/send").set("x-test-user", "P-S1").set("X-Forwarded-For", "198.51.100.31").send({ email: "ref@acme.com" });
    expect(sentRes.status).toBe(200);
    expect(seen).toEqual(["198.51.100.31"]);
    const locks: string[] = [];
    w.deps.lock = { activeUntil: async (_key, ip) => { locks.push(ip); return null; }, recordFailure: async () => undefined };
    const code = w.sent.at(-1)?.code ?? "";
    await request(w.app).post("/api/referrer/step-up/verify").set("x-test-user", "P-S1").set("X-Forwarded-For", "198.51.100.32").send({ challengeId: sentRes.body.challengeId, code });
    expect(locks[0]).toBe("198.51.100.32");
  });

  it("gives back the address's counts when the email is not sent, and only then", async () => {
    const w = world();
    const refundLimits = vi.fn(async () => undefined);
    w.deps.refundLimits = refundLimits;
    w.deps.sendCode = async () => ({ sent: false, reason: "delivery_failed" });
    const failed = await w.as("P-S1").post("/api/referrer/step-up/send", { email: "ref@acme.com" });
    expect(failed.status).toBe(502);
    expect(refundLimits).toHaveBeenCalledTimes(1);
    expect(refundLimits.mock.calls[0][0]).toEqual({ email: expect.any(String) });
    w.deps.sendCode = async () => ({ sent: true, reason: "sent" });
    w.advance(31_000);
    expect((await w.as("P-S1").post("/api/referrer/step-up/send", { email: "ref@acme.com" })).status).toBe(200);
    expect(refundLimits).toHaveBeenCalledTimes(1);
  });
});

// REFER-stepup-ip-bucket (issue #7765): an office or campus behind one public address (one NAT) is a burst ceiling
// for step-up code sends, not a per-person limit; the per-email, per-account and global buckets bound abuse without
// the address and stay as they are.
describe("step-up send limits: a shared office address (REFER-stepup-ip-bucket)", () => {
  const plainKey = (kind: string, value: string) => `${kind}:${value}`;
  // The same fixed-window rule as workEmailOtp.consumeLimits: one transaction per send, so a refused bucket gives back
  // the hits the earlier buckets took, and the refusal's retry seconds run to the end of that bucket's window.
  const fixedWindowLimiter = () => {
    const hits = new Map<string, number>();
    return async (limits: Array<{ key: string; windowMs: number; limit: number }>, at: number) => {
      const taken: string[] = [];
      for (const limit of limits) {
        const start = Math.floor(at / limit.windowMs) * limit.windowMs;
        const slot = `${limit.key}|${start}`;
        const count = hits.get(slot) ?? 0;
        if (count >= limit.limit) {
          for (const undo of taken) hits.set(undo, (hits.get(undo) ?? 1) - 1);
          throw Object.assign(new Error("OTP_RATE_LIMITED"), { retryAfterSeconds: Math.max(1, Math.ceil((start + limit.windowMs - at) / 1000)) });
        }
        hits.set(slot, count + 1);
        taken.push(slot);
      }
    };
  };
  // Thirty-one verified colleagues at acme.com, each with their own session and their own work address.
  const office = () => {
    const w = world();
    const limiter = fixedWindowLimiter();
    w.deps.consumeLimits = (keys, at) => limiter(stepUpSendLimits(plainKey, keys), at);
    w.app.set("trust proxy", true);
    const colleagues = Array.from({ length: 31 }, (_, index) => {
      const id = 100 + index, openId = `user_office_${id}`, who = `O-${id}`;
      w.accounts.set(openId, { id, openId, suspended: false, sessionsValidAfter: new Date(T0 - 86_400_000) });
      w.profiles.set(id, { accountType: "referrer", workEmailDomain: "acme.com", workEmailVerifiedAt: new Date(T0) });
      w.identities.set(who, { account: { id, openId }, sessionOpenId: openId, sessionKey: `workos:session_office_${id}` });
      return { who, email: `colleague${id}@acme.com` };
    });
    const send = (who: string, email: string, ip: string) => request(w.app).post("/api/referrer/step-up/send").set("x-test-user", who).set("X-Forwarded-For", ip).send({ email });
    return { w, colleagues, send };
  };

  it("admits thirty colleagues' code sends from one office address inside ten minutes", async () => {
    const { w, colleagues, send } = office();
    const statuses: number[] = [];
    for (const colleague of colleagues.slice(0, 30)) { statuses.push((await send(colleague.who, colleague.email, "203.0.113.10")).status); w.advance(1_000); }
    expect(statuses).toEqual(Array(30).fill(200));
    expect(w.sent).toHaveLength(30);
  });

  it("refuses the thirty-first with step_up_rate_limited and the seconds left in the 10-minute window", async () => {
    const { w, colleagues, send } = office();
    for (const colleague of colleagues.slice(0, 30)) expect((await send(colleague.who, colleague.email, "203.0.113.10")).status).toBe(200);
    const last = colleagues[30];
    const refused = await send(last.who, last.email, "203.0.113.10");
    expect(refused.status).toBe(429);
    const windowEnd = (Math.floor(w.now() / 600_000) + 1) * 600_000;
    expect(refused.body).toEqual({ code: "step_up_rate_limited", error: "Too many code requests. Wait before trying again.", retryAfterSeconds: Math.ceil((windowEnd - w.now()) / 1000) });
    expect(refused.headers["retry-after"]).toBe(String(Math.ceil((windowEnd - w.now()) / 1000)));
    expect(w.sent).toHaveLength(30);
    // Another address is a different office: its first colleague is still admitted.
    expect((await send(last.who, last.email, "198.51.100.77")).status).toBe(200);
  });

  it("keeps every other bucket as it was, and gives an unreadable address no per-IP bucket", () => {
    const keys = { ip: "203.0.113.10", email: "fp-colleague", account: 100 };
    expect(stepUpSendLimits(plainKey, keys)).toEqual([
      { key: "stepup-ip10m:203.0.113.10", windowMs: 600_000, limit: 30 },
      { key: "stepup-email10m:fp-colleague", windowMs: 600_000, limit: 5 },
      { key: "stepup-email30s:fp-colleague", windowMs: OTP_RESEND_COOLDOWN_SECONDS * 1000, limit: 1 },
      { key: "stepup-account1h:100", windowMs: 3_600_000, limit: 10 },
      { key: "stepup-global1h:all", windowMs: 3_600_000, limit: 200 },
    ]);
    for (const ip of ["unknown", ""]) expect(stepUpSendLimits(plainKey, { ...keys, ip }).map(limit => limit.key.split(":")[0])).toEqual(["stepup-email10m", "stepup-email30s", "stepup-account1h", "stepup-global1h"]);
  });

  it("still gives one account one code each 30 seconds and five each 10 minutes from any address", async () => {
    const { w, colleagues, send } = office();
    const { who, email } = colleagues[0];
    expect((await send(who, email, "203.0.113.10")).status).toBe(200);
    const tooSoon = await send(who, email, "203.0.113.10");
    expect(tooSoon.status).toBe(429);
    expect(tooSoon.body.error).toBe("Wait a moment before requesting another code.");
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 5; attempt += 1) { w.advance(31_000); statuses.push((await send(who, email, `198.51.100.${attempt + 1}`)).status); }
    expect(statuses).toEqual([200, 200, 200, 200, 429]);
  });
});

describe("D-057 step 6: step-up proofs belong to the current employment version", () => {
  const proof = {
    id: 1, challengeIdHash: sha256Hex("challenge"), userId: 1, sessionKeyHash: sha256Hex("workos:session_S1"),
    purpose: "referrer_actions" as const, emailFingerprint: workEmailStorageKeys("ref@acme.com").write, workEmailDomain: "acme.com",
    codeHash: "code", codeExpiresAt: new Date(T0), attempts: 0, verifiedAt: new Date(T0 + 60_000),
    proofExpiresAt: new Date(T0 + 120_000), revokedAt: null, revokedReason: null, createdAt: new Date(T0),
  };
  const account = { id: 1, suspended: false, sessionsValidAfter: new Date(T0 - 1000) };
  const profile: StepUpProfile = { accountType: "referrer", workEmailDomain: "acme.com", workEmailVerifiedAt: new Date(T0) };
  const context = { userId: 1, sessionKeyHash: sha256Hex("workos:session_S1"), account, profile, now: T0 + 90_000 };
  const employment = (overrides: Partial<CurrentReferrerEmploymentSnapshot> = {}): CurrentReferrerEmploymentSnapshot => ({
    canonicalUserId: 1, canonicalPersonId: 11, authority: "managed", employment: "verified", companyDomain: "acme.com",
    employmentVersion: 1, verifiedAt: new Date(T0), workEmailFingerprint: workEmailStorageKeys("ref@acme.com").write, ...overrides,
  });

  it("keeps the legacy check when no employment guard is supplied", () => {
    expect(isFreshStepUpProof(proof, context)).toBe(true);
  });

  it("accepts the current employer's proof and refuses an ended version, gap or unreadable snapshot", () => {
    expect(isFreshStepUpProof(proof, { ...context, employment: employment() })).toBe(true);
    expect(isFreshStepUpProof(proof, { ...context, employment: employment({ workEmailFingerprint: workEmailStorageKeys("new@acme.com").write }) })).toBe(false);
    expect(isFreshStepUpProof(proof, { ...context, employment: employment({ companyDomain: "newco.com" }) })).toBe(false);
    expect(isFreshStepUpProof(proof, { ...context, employment: employment({ employment: "gap", companyDomain: null, workEmailFingerprint: null }) })).toBe(false);
    expect(isFreshStepUpProof(proof, { ...context, employment: employment({ verifiedAt: new Date(T0 + 70_000) }) })).toBe(false);
    expect(isFreshStepUpProof(proof, { ...context, employment: null })).toBe(false);
  });

  it("names why a proof is refused, and the boolean is exactly that reason being absent", () => {
    const otherSession = sha256Hex("workos:session_S2");
    const cases: Array<[typeof proof | undefined, Parameters<typeof isFreshStepUpProof>[1]]> = [
      [proof, context],
      [proof, { ...context, employment: employment() }],
      [proof, { ...context, employment: employment({ workEmailFingerprint: workEmailStorageKeys("new@acme.com").write }) }],
      [proof, { ...context, employment: employment({ companyDomain: "newco.com" }) }],
      [proof, { ...context, employment: employment({ employment: "gap", companyDomain: null, workEmailFingerprint: null }) }],
      [proof, { ...context, employment: employment({ verifiedAt: new Date(T0 + 70_000) }) }],
      [proof, { ...context, employment: null }],
      [undefined, context],
      [{ ...proof, verifiedAt: null }, context],
      [{ ...proof, proofExpiresAt: null }, context],
      [{ ...proof, revokedAt: new Date(T0 + 70_000), revokedReason: "logout" as const }, context],
      [{ ...proof, purpose: "other_purpose" as unknown as typeof proof.purpose }, context],
      [{ ...proof, userId: 2 }, context],
      [{ ...proof, sessionKeyHash: otherSession }, context],
      [{ ...proof, proofExpiresAt: new Date(T0 + 80_000) }, context],
      [proof, { ...context, account: undefined }],
      [proof, { ...context, account: { ...account, id: 2 } }],
      [proof, { ...context, account: { ...account, suspended: true } }],
      [proof, { ...context, account: { ...account, sessionsValidAfter: new Date(T0 + 120_000) } }],
      [proof, { ...context, profile: { accountType: "referrer", workEmailDomain: null, workEmailVerifiedAt: new Date(T0) } }],
      [proof, { ...context, profile: { accountType: "referrer", workEmailDomain: "other.com", workEmailVerifiedAt: new Date(T0) } }],
      [proof, { ...context, profile: { accountType: "job_seeker", workEmailDomain: "acme.com", workEmailVerifiedAt: new Date(T0) } }],
      [proof, { ...context, profile: { accountType: "referrer", workEmailDomain: "acme.com", workEmailVerifiedAt: new Date(T0 + 120_000) } }],
    ];
    // The invariant that makes this safe to keep: the boolean is the reason being absent, in every case, so a
    // future edit that reorders one and not the other fails here rather than in production.
    for (const [candidate, ctx] of cases) {
      const reason = stepUpProofRefusal(candidate, ctx);
      expect(isFreshStepUpProof(candidate, ctx), `reason: ${reason}`).toBe(reason === null);
      if (reason !== null) expect(reason.length).toBeGreaterThan(0);
    }
    expect(stepUpProofRefusal(undefined, context)).toBe("no_proof");
    expect(stepUpProofRefusal({ ...proof, revokedAt: new Date(T0 + 70_000), revokedReason: "logout" }, context)).toBe("proof_revoked");
    expect(stepUpProofRefusal({ ...proof, sessionKeyHash: otherSession }, context)).toBe("proof_other_session");
    expect(stepUpProofRefusal({ ...proof, proofExpiresAt: new Date(T0 + 80_000) }, context)).toBe("proof_expired");
    expect(stepUpProofRefusal(proof, { ...context, employment: null })).toBe("employment_unreadable");
    expect(stepUpProofRefusal(proof, context)).toBeNull();
  });

  it("D-494: refuses a proof as work_email_not_current when the work email aged out or bounced", () => {
    vi.stubEnv("REVERIFY_ENFORCE", "true");
    try {
      // After REVERIFY_EPOCH_MS (16 Oct 2026) + 30 days so a 30-day-old verification really is stale.
      const now = Date.UTC(2026, 11, 31, 12, 0, 0);
      const freshProof = { ...proof, verifiedAt: new Date(now - 60_000), proofExpiresAt: new Date(now + 60_000) };
      const currentProfile = { accountType: "referrer", workEmailDomain: "acme.com", workEmailVerifiedAt: new Date(now - 86_400_000), workEmailBouncedAt: null };
      const freshContext = { userId: 1, sessionKeyHash: sha256Hex("workos:session_S1"), account, profile: currentProfile, now };
      expect(stepUpProofRefusal(freshProof, freshContext)).toBeNull();
      expect(stepUpProofRefusal(freshProof, { ...freshContext, profile: { ...currentProfile, workEmailVerifiedAt: new Date(now - 31 * 86_400_000) } })).toBe("work_email_not_current");
      expect(stepUpProofRefusal(freshProof, { ...freshContext, profile: { ...currentProfile, workEmailBouncedAt: new Date(now - 1_000) } })).toBe("work_email_not_current");
      expect(stepUpProofRefusal(freshProof, { ...freshContext, profile: { ...currentProfile, workEmailVerifiedAt: new Date(now - 30 * 86_400_000) } })).toBe("work_email_not_current");
    } finally { vi.unstubAllEnvs(); }
  });
});

// D-494/D-529: the 30-day window is renewed by a fresh code, and a stale password session gets one-click confirm.
describe("D-494 work-email renewal", () => {
  it("a successful in-session step-up renews the work-email window for the account", async () => {
    const w = world();
    const renew = vi.fn(async () => true);
    w.deps.renewWorkEmail = renew;
    const s = await w.stepUp("P-S1");
    const res = await s.verify();
    expect(res.status).toBe(200);
    expect(res.body.verified).toBe(true);
    expect(renew).toHaveBeenCalledWith(1, "acme.com", w.now());
  });

  it("offers a stale password session the one-click confirm link and sends it at most once a day", async () => {
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("VITEST_PASSWORD_EVERYONE_ENABLED", "true");
    try {
      const w = world();
      w.setNow(T0 + 31 * 24 * 60 * 60 * 1000);
      w.identities.set("Q-pass", { account: { id: 2, openId: "workemail_ref@acme.com" }, sessionOpenId: passwordSessionCredentialOpenId("ref@acme.com") });
      w.profiles.set(2, Object.assign(w.profiles.get(2)!, { userId: 2 }) as never);
      const status = await w.as("Q-pass").get("/api/referrer/work-email/renewal");
      expect(status.status).toBe(200);
      expect(status.body).toEqual({ renewalRequired: true });
      // A personal-login session keeps the in-session code step-up, never the one-click work-email link.
      expect((await w.as("P-S1").get("/api/referrer/work-email/renewal")).body).toEqual({ renewalRequired: false });
      expect((await w.as("P-S1").post("/api/referrer/work-email/renewal/send")).status).toBe(403);

      const sentLinks: Array<{ to: string; company: string }> = [];
      const marked: number[] = [];
      w.deps.renewal = {
        sendConfirm: async input => { sentLinks.push(input); return { sent: true, reason: "sent" }; },
        hasSentToday: async () => false,
        markSent: async userId => { marked.push(userId); },
      };
      const res = await w.as("Q-pass").post("/api/referrer/work-email/renewal/send");
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ sent: true });
      expect(sentLinks).toEqual([{ to: "ref@acme.com", company: "acme.com" }]);
      expect(marked).toEqual([2]);

      const secondSend = vi.fn(async () => ({ sent: true, reason: "sent" }));
      w.deps.renewal = { ...w.deps.renewal, hasSentToday: async () => true, sendConfirm: secondSend };
      expect((await w.as("Q-pass").post("/api/referrer/work-email/renewal/send")).body).toEqual({ sent: true });
      expect(secondSend).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("reports renewalRequired false while the password session is still fresh", async () => {
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("VITEST_PASSWORD_EVERYONE_ENABLED", "true");
    try {
      const w = world();
      w.identities.set("Q-pass", { account: { id: 2, openId: "workemail_ref@acme.com" }, sessionOpenId: passwordSessionCredentialOpenId("ref@acme.com") });
      w.profiles.set(2, Object.assign(w.profiles.get(2)!, { userId: 2 }) as never);
      expect((await w.as("Q-pass").get("/api/referrer/work-email/renewal")).body).toEqual({ renewalRequired: false });
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
