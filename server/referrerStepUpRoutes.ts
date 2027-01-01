// D-057-session-gate (D-245, packet docs/plans/D-057-session-gate.md §0b.4):
// the in-session work-email step-up for a person who is already signed in.
//   POST /api/referrer/step-up/send   { email }             -> { sent, challengeId, expiresAt }
//   POST /api/referrer/step-up/verify { challengeId, code } -> { verified, expiresAt }
// Neither endpoint signs anyone in, creates, links or merges an account, or
// writes profiles/users/aliases/canonical people. They never call
// resolveLoginIdentity, saveVerifiedWorkEmail or completeWorkEmailOtpEnrollment,
// never mint `amr`, and set no cookie except send's re-sign of the caller's OWN
// session (same openId) when it predates the session key (§0b.2).
import { parse as parseCookieHeader } from "cookie";
import { randomBytes, randomInt } from "node:crypto";
import type { Express, Request, Response } from "express";
import { COOKIE_NAME } from "@shared/const";
import {
  REFERRER_STEP_UP_SEND_PATH, REFERRER_STEP_UP_VERIFY_PATH, STEP_UP_CODE_TTL_MS, STEP_UP_MAX_ATTEMPTS, STEP_UP_PROOF_TTL_MS,
  stepUpSendRequestSchema, stepUpVerifyRequestSchema, type StepUpErrorCode,
} from "../shared/referrerStepUp";
import { OTP_RESEND_COOLDOWN_SECONDS } from "./otpPolicy";
import { sha256Hex, stepUpCodeHash } from "./referrerStepUp";
import { defaultReferrerSessionGateDeps, hasPasswordSession, installReferrerSessionGate, referrerSessionPasses, type GateIdentity, type ReferrerSessionGateDeps } from "./referrerSessionGate";
import { isVerifiedEmployeeOfCompany } from "./referrerAvailability";
import { workEmailStorageKeys } from "./workEmailKey";
import { requestIp } from "./_core/passwordLimits";
import { passwordEveryoneOn } from "./_core/referrerPassword";
import { referrerPasskeyWorkEmailSchema } from "@shared/referrerPasskeys";
import { REFERRER_WORK_EMAIL_RENEWAL_PATH, REFERRER_WORK_EMAIL_RENEWAL_SEND_PATH } from "@shared/emailSignIn";

export type StepUpActivity = { actorUserId?: number; action: string; outcome: "success" | "failure" | "denied"; resourceType?: string; metadata?: Record<string, string | number | boolean | null | undefined> };
export type ReferrerRenewalDeps = {
  sendConfirm: (input: { to: string; company: string }) => Promise<{ sent: boolean; reason?: string; retryAfterSeconds?: number }>;
  hasSentToday: (userId: number, nowMs: number) => Promise<boolean>;
  markSent: (userId: number, nowMs: number) => Promise<void>;
};
export type ReferrerStepUpRouteDeps = {
  resolveIdentity: (req: Request) => Promise<GateIdentity | undefined>;
  gate?: ReferrerSessionGateDeps;
  now?: () => number;
  sendCode?: (input: { to: string; code: string }) => Promise<{ sent: boolean; reason: string }>;
  /** Throws an Error with message OTP_RATE_LIMITED and retryAfterSeconds when a limit is spent. */
  consumeLimits?: (keys: { ip: string; email: string; account: number }, now: number) => Promise<void>;
  /** Gives back the address's 10-minute and cooldown counts when the email was not sent (P0-email-code-server, D-491 (5)). */
  refundLimits?: (keys: { email: string }, now: number) => Promise<void>;
  lock?: { activeUntil: (key: string, ip: string, now: number) => Promise<Date | null>; recordFailure: (key: string, ip: string, now: number) => Promise<void> };
  /** §0b.2: re-sign the caller's own pre-ssid cookie so this session gets a key. */
  reSignOwnCookie?: (req: Request, identity: GateIdentity) => Promise<{ token: string; sessionKey: string } | null>;
  /** D-494: a fresh in-session code renews the 30-day work-email window. */
  renewWorkEmail?: (userId: number, workEmailDomain: string, atMs: number) => Promise<boolean>;
  /** D-494: the stale password session's one-click confirm email and its once-a-day marker. */
  renewal?: ReferrerRenewalDeps;
  recordActivity?: (entry: StepUpActivity) => Promise<void>;
  captureError?: (error: unknown, context: Record<string, unknown>) => void;
};

const fail = (res: Response, status: number, code: StepUpErrorCode, error: string, retryAfterSeconds?: number) => {
  if (retryAfterSeconds) res.set("Retry-After", String(retryAfterSeconds));
  return res.status(status).json({ code, error, ...(retryAfterSeconds ? { retryAfterSeconds } : {}) });
};
const WRONG_CODE = "That code did not work. Check the newest code or send a new one.";
/** The lock key is the account, never an address: a step-up lock is per (account, IP) and per IP. */
const lockKeyOf = (userId: number) => `stepup-user:${userId}`;
const domainOf = (email: string) => email.slice(email.lastIndexOf("@") + 1);
/** The address's own limits: five code emails per 10 minutes and one each 30 seconds; the ones a failed send gives back. */
const stepUpEmailLimits = (limiterKey: (kind: string, value: string) => string, email: string) => [
  { key: limiterKey("stepup-email10m", email), windowMs: 600_000, limit: 5 },
  { key: limiterKey("stepup-email30s", email), windowMs: OTP_RESEND_COOLDOWN_SECONDS * 1000, limit: 1 },
];
/** Step-up code sends one request address may start in 10 minutes. An office or campus behind one NAT shares the
 * address, so this is a burst ceiling for the building, not a per-person limit: the per-email, per-account and global
 * buckets below bound abuse without the address (REFER-stepup-ip-bucket, issue #7765). */
export const STEP_UP_IP_SENDS_PER_10_MIN = 30;
/** Every bucket one step-up code send consumes, in order. An unreadable address gets no per-IP bucket, so unknown
 * callers never share one limit (D-491 (2)). */
export const stepUpSendLimits = (limiterKey: (kind: string, value: string) => string, keys: { ip: string; email: string; account: number }) => [
  ...(keys.ip && keys.ip !== "unknown" ? [{ key: limiterKey("stepup-ip10m", keys.ip), windowMs: 600_000, limit: STEP_UP_IP_SENDS_PER_10_MIN }] : []),
  ...stepUpEmailLimits(limiterKey, keys.email),
  { key: limiterKey("stepup-account1h", String(keys.account)), windowMs: 3_600_000, limit: 10 },
  { key: limiterKey("stepup-global1h", "all"), windowMs: 3_600_000, limit: 200 },
];

type OwnCookieSession = {
  openId: string;
  name: string;
  sid?: string;
  amr?: GateIdentity["sessionAmr"];
  ssid?: string;
  authTime?: number;
  credentialOpenId?: string;
};
type OwnCookieRenewalOptions = {
  name?: string;
  sid?: string;
  amr?: GateIdentity["sessionAmr"];
  ssid?: string;
  authTime?: number;
  credentialOpenId?: string;
};
type OwnCookieRenewalDeps = {
  verifySession: (token: string) => Promise<OwnCookieSession | null>;
  getUserByOpenId: (openId: string) => Promise<{ id: number } | undefined>;
  createSessionToken: (openId: string, options: OwnCookieRenewalOptions) => Promise<string>;
};

/** Re-sign only the selected account credential and retain its authentication/session provenance. */
export async function reSignOwnCookie(
  req: Pick<Request, "headers">,
  identity: GateIdentity,
  deps: OwnCookieRenewalDeps,
): Promise<{ token: string; sessionKey: string } | null> {
  const token = parseCookieHeader(req.headers.cookie ?? "")[COOKIE_NAME];
  const session = token ? await deps.verifySession(token) : null;
  if (!session) return null;

  // Keep the canonical-account check; the account's other credentials are not interchangeable here.
  const account = await deps.getUserByOpenId(session.openId);
  if (!account || account.id !== identity.account.id) return null;

  const credentialOpenId = session.credentialOpenId ?? session.openId;
  if (identity.sessionOpenId && credentialOpenId !== identity.sessionOpenId) return null;
  if (identity.authTime !== undefined && session.authTime !== identity.authTime) return null;
  const selectedCookieSessionKey = session.sid ? `workos:${session.sid}` : session.ssid ? `app:${session.ssid}` : undefined;
  if (identity.sessionKey && identity.sessionKey !== selectedCookieSessionKey) return null;

  const renewed = await deps.createSessionToken(session.openId, {
    name: session.name,
    ...(session.sid ? { sid: session.sid } : {}),
    ...(session.amr ? { amr: session.amr } : {}),
    ...(session.ssid ? { ssid: session.ssid } : {}),
    // An explicit undefined preserves a legacy session without auth_time; omission would mint a new time.
    authTime: session.authTime,
    credentialOpenId,
  });
  const verified = await deps.verifySession(renewed);
  if (!verified
    || verified.openId !== session.openId
    || (verified.credentialOpenId ?? verified.openId) !== credentialOpenId
    || verified.authTime !== session.authTime
    || verified.sid !== session.sid
    || (session.ssid !== undefined && verified.ssid !== session.ssid)
    || verified.amr !== session.amr) return null;

  const sessionKey = verified.sid ? `workos:${verified.sid}` : verified.ssid ? `app:${verified.ssid}` : null;
  return sessionKey ? { token: renewed, sessionKey } : null;
}

/** Production wiring for limits, locks, delivery and the own-cookie re-sign; each one is replaceable in tests. */
async function productionDeps(): Promise<Required<Pick<ReferrerStepUpRouteDeps, "sendCode" | "consumeLimits" | "refundLimits" | "lock" | "reSignOwnCookie" | "renewWorkEmail" | "renewal" | "captureError">>> {
  const [{ consumeLimits, refundLimits, limiterKey, activeLockUntil, recordVerifyFailure, otpEmailMessage, reportOtpSend, workEmailOtpService }, { getDb, getUserByOpenId, renewVerifiedWorkEmail, workEmailConfirmSentSince, markWorkEmailConfirmSent, recordWorkEmailBouncedByEmail }, { sendTransactionalEmail, isHardBounceDelivery }, { sdk }, { captureServerError }] = await Promise.all([
    import("./workEmailOtp"), import("./db"), import("./emailDelivery"), import("./_core/sdk"), import("./sentry"),
  ]);
  const database = async () => { const value = await getDb(); if (!value) throw new Error("STEP_UP_DATABASE_UNAVAILABLE"); return value; };
  return {
    // One send line per code email, plane `w` (D-491 (6)); no address, code or link in it.
    sendCode: async ({ to, code }) => {
      const started = Date.now();
      const result = await sendTransactionalEmail({ to, ...otpEmailMessage(code) }).catch(() => ({ sent: false, reason: "delivery_failed" as const }));
      if (!result.sent && isHardBounceDelivery(result)) { try { await recordWorkEmailBouncedByEmail(to); } catch { /* bounce recording never changes the send answer */ } }
      try { reportOtpSend({ event: "otp_send", plane: "w", latencyMs: Math.max(0, Date.now() - started), outcome: result.sent ? "sent" : result.reason === "not_configured" ? "not_configured" : result.reason === "suppressed" ? "suppressed" : "delivery_failed", ...("requestId" in result && result.requestId ? { requestId: result.requestId } : {}) }); } catch { /* the line never changes the answer */ }
      return result;
    },
    consumeLimits: async (keys, now) => consumeLimits(await database(), stepUpSendLimits(limiterKey, keys), now),
    refundLimits: async (keys, now) => refundLimits(await database(), stepUpEmailLimits(limiterKey, keys.email), now),
    lock: {
      activeUntil: async (key, ip, now) => activeLockUntil(await database(), key, ip, now),
      recordFailure: async (key, ip, now) => recordVerifyFailure(await database(), key, ip, now),
    },
    reSignOwnCookie: (req, identity) => reSignOwnCookie(req, identity, {
      verifySession: token => sdk.verifySession(token),
      getUserByOpenId,
      createSessionToken: (openId, options) => sdk.createSessionToken(openId, options),
    }),
    renewWorkEmail: (userId, workEmailDomain, atMs) => renewVerifiedWorkEmail(userId, workEmailDomain, atMs),
    renewal: {
      sendConfirm: ({ to, company }) => workEmailOtpService.sendCode(to, { plane: "r", confirmCompany: company }),
      hasSentToday: (userId, nowMs) => workEmailConfirmSentSince(userId, nowMs - 86_400_000),
      markSent: (userId, nowMs) => markWorkEmailConfirmSent(userId, nowMs),
    },
    captureError: (error, context) => captureServerError(error, context),
  };
}

export function registerReferrerStepUpRoutes(app: Express, deps: ReferrerStepUpRouteDeps): void {
  const now = deps.now ?? Date.now;
  let wired: ReturnType<typeof productionDeps> | undefined;
  const prod = () => (wired ??= productionDeps());
  let gateWired: Promise<ReferrerSessionGateDeps> | undefined;
  const gate = () => (gateWired ??= deps.gate ? Promise.resolve(deps.gate) : defaultReferrerSessionGateDeps());
  const record = (entry: StepUpActivity) => { void deps.recordActivity?.({ resourceType: "work_email_step_up", ...entry }).catch(() => undefined); };
  const capture = async (error: unknown, context: Record<string, unknown>) => { try { (deps.captureError ?? (await prod()).captureError)(error, context); } catch { console.error("[step-up] error report failed", context); } };

  installReferrerSessionGate(app, {
    resolveIdentity: deps.resolveIdentity,
    gate,
    onDenied: (_req, identity) => record({ actorUserId: identity.account.id, action: "work_email.step_up_denied", outcome: "denied", metadata: { reason: "code_required" } }),
    onError: (error, req) => { void capture(error, { route: `${req.method} ${req.route?.path ?? "referrer action"}`, step: "referrer_session_gate" }); },
  });

  app.post(REFERRER_STEP_UP_SEND_PATH, async (req: Request, res: Response) => {
    res.set("Cache-Control", "private, no-store");
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to continue." });
      const parsed = stepUpSendRequestSchema.safeParse(req.body ?? {});
      if (!parsed.success) return fail(res, 400, "step_up_email_mismatch", "Enter your work email address.");
      const email = parsed.data.email;
      const g = await gate();
      const profile = await g.getProfile(identity.account.id);
      const verifiedDomain = profile?.workEmailDomain ?? null;
      if (!profile || !verifiedDomain || !isVerifiedEmployeeOfCompany(profile, verifiedDomain)) return fail(res, 403, "not_verified_referrer", "Verify your work email first.");
      const mismatch = () => { record({ actorUserId: identity.account.id, action: "work_email.step_up_denied", outcome: "denied", metadata: { domain: verifiedDomain, reason: "email_mismatch" } }); return fail(res, 400, "step_up_email_mismatch", `Use the work email you verified at ${verifiedDomain}.`); };
      // Exact address inside this one account: the domain of record, then the address of record once one exists.
      if (domainOf(email) !== verifiedDomain) return mismatch();
      const fingerprint = workEmailStorageKeys(email).write;
      const ofRecord = await g.store.addressOfRecord(identity.account.id, verifiedDomain, profile.workEmailVerifiedAt ?? null);
      if (ofRecord && ofRecord !== fingerprint) return mismatch();

      let sessionKey = identity.sessionKey;
      if (!sessionKey) {
        const reSigned = await (deps.reSignOwnCookie ?? (await prod()).reSignOwnCookie)(req, identity);
        if (reSigned) {
          const [{ getSessionCookieOptions }, { SESSION_ACCESS_TTL_MS }] = await Promise.all([import("./_core/cookies"), import("./_core/sdk")]);
          res.cookie(COOKIE_NAME, reSigned.token, { ...getSessionCookieOptions(req), maxAge: SESSION_ACCESS_TTL_MS });
          sessionKey = reSigned.sessionKey;
        }
      }
      if (!sessionKey) {
        await capture(new Error("STEP_UP_SESSION_UNBINDABLE"), { route: `POST ${REFERRER_STEP_UP_SEND_PATH}` });
        return fail(res, 409, "session_unbindable", "Sign out and sign in again, then confirm your work email.");
      }

      const at = now();
      try {
        await (deps.consumeLimits ?? (await prod()).consumeLimits)({ ip: requestIp(req), email: fingerprint, account: identity.account.id }, at);
      } catch (error) {
        if (error instanceof Error && error.message === "OTP_RATE_LIMITED") {
          const retryAfterSeconds = Math.max(1, Number((error as Error & { retryAfterSeconds?: number }).retryAfterSeconds) || 600);
          return fail(res, 429, "step_up_rate_limited", retryAfterSeconds <= OTP_RESEND_COOLDOWN_SECONDS ? "Wait a moment before requesting another code." : "Too many code requests. Wait before trying again.", retryAfterSeconds);
        }
        throw error;
      }
      const sessionKeyHash = sha256Hex(sessionKey);
      const challengeId = randomBytes(32).toString("base64url");
      const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
      const codeExpiresAt = new Date(at + STEP_UP_CODE_TTL_MS);
      const delivery = await (deps.sendCode ?? (await prod()).sendCode)({ to: email, code }).catch(() => ({ sent: false, reason: "delivery_failed" }));
      if (!delivery.sent) {
        try { await (deps.refundLimits ?? (deps.consumeLimits ? undefined : (await prod()).refundLimits))?.({ email: fingerprint }, at); } catch (error) { await capture(error, { route: `POST ${REFERRER_STEP_UP_SEND_PATH}`, step: "limit_refund" }); }
        record({ actorUserId: identity.account.id, action: "work_email.step_up_sent", outcome: "failure", metadata: { domain: verifiedDomain, reason: delivery.reason === "not_configured" ? "not_configured" : "delivery_failed" } });
        if (delivery.reason === "not_configured") return fail(res, 503, "step_up_unavailable", "Email delivery is not configured yet");
        return fail(res, 502, "step_up_unavailable", "We could not deliver the code. Try again shortly.");
      }
      await g.store.supersedePending(identity.account.id, sessionKeyHash, new Date(at));
      await g.store.insertChallenge({ challengeIdHash: sha256Hex(challengeId), userId: identity.account.id, sessionKeyHash, emailFingerprint: fingerprint, workEmailDomain: verifiedDomain, codeHash: stepUpCodeHash(challengeId, fingerprint, code), codeExpiresAt, createdAt: new Date(at) });
      record({ actorUserId: identity.account.id, action: "work_email.step_up_sent", outcome: "success", metadata: { domain: verifiedDomain } });
      return res.json({ sent: true, challengeId, expiresAt: codeExpiresAt.toISOString() });
    } catch (error) {
      await capture(error, { route: `POST ${REFERRER_STEP_UP_SEND_PATH}` });
      return res.status(500).json({ error: "We could not send the code. Nothing changed. Try again in a moment." });
    }
  });

  app.post(REFERRER_STEP_UP_VERIFY_PATH, async (req: Request, res: Response) => {
    res.set("Cache-Control", "private, no-store");
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to continue." });
      const parsed = stepUpVerifyRequestSchema.safeParse(req.body ?? {});
      if (!parsed.success) return fail(res, 400, "step_up_code_invalid", WRONG_CODE);
      const { challengeId, code } = parsed.data;
      const g = await gate();
      const row = await g.store.findByChallengeIdHash(sha256Hex(challengeId));
      if (!row) return fail(res, 400, "step_up_code_invalid", WRONG_CODE);
      // Bound to this account and this session before the code is looked at (§0b.4).
      if (!identity.sessionKey || row.userId !== identity.account.id || row.sessionKeyHash !== sha256Hex(identity.sessionKey)) {
        record({ actorUserId: identity.account.id, action: "work_email.step_up_denied", outcome: "denied", metadata: { domain: row.workEmailDomain, reason: "session_mismatch" } });
        return fail(res, 403, "step_up_session_mismatch", "This code was sent in another sign-in. Send a new code here.");
      }
      const at = now();
      const ip = requestIp(req);
      const lock = deps.lock ?? (await prod()).lock;
      const lockKey = lockKeyOf(identity.account.id);
      const lockedResponse = (until: Date) => fail(res, 429, "step_up_locked", "Too many tries. Try again later.", Math.max(1, Math.ceil((until.getTime() - at) / 1000)));
      const lockedUntil = await lock.activeUntil(lockKey, ip, at);
      if (lockedUntil) return lockedResponse(lockedUntil);
      const usable = row.verifiedAt === null && row.revokedAt === null && row.codeExpiresAt.getTime() > at && row.attempts < STEP_UP_MAX_ATTEMPTS;
      const matches = row.codeHash === stepUpCodeHash(challengeId, row.emailFingerprint, code);
      if (usable && matches && await g.store.consume(row.id, new Date(at), new Date(at + STEP_UP_PROOF_TTL_MS), STEP_UP_MAX_ATTEMPTS)) {
        await g.store.supersedeProofs(identity.account.id, row.sessionKeyHash, row.id, new Date(at));
        // D-494/D-529: a fresh in-session code renews the 30-day work-email window. Fail-soft: the session proof stands.
        try { await (deps.renewWorkEmail ?? (await prod()).renewWorkEmail)(identity.account.id, row.workEmailDomain, at); }
        catch (error) { await capture(error, { route: `POST ${REFERRER_STEP_UP_VERIFY_PATH}`, step: "work_email_renewal" }); }
        record({ actorUserId: identity.account.id, action: "work_email.step_up_verified", outcome: "success", metadata: { domain: row.workEmailDomain } });
        return res.json({ verified: true, expiresAt: new Date(at + STEP_UP_PROOF_TTL_MS).toISOString() });
      }
      if (usable && !matches) await g.store.recordWrongAttempt(row.id, STEP_UP_MAX_ATTEMPTS);
      record({ actorUserId: identity.account.id, action: "work_email.step_up_denied", outcome: "denied", metadata: { domain: row.workEmailDomain, reason: matches ? "used_or_expired" : "wrong_code" } });
      if (!matches) {
        try { await lock.recordFailure(lockKey, ip, at); } catch (error) { await capture(error, { route: `POST ${REFERRER_STEP_UP_VERIFY_PATH}`, step: "lock_counter" }); }
        const nowLocked = await lock.activeUntil(lockKey, ip, at).catch(() => null);
        if (nowLocked) return lockedResponse(nowLocked);
      }
      return fail(res, 400, "step_up_code_invalid", WRONG_CODE);
    } catch (error) {
      await capture(error, { route: `POST ${REFERRER_STEP_UP_VERIFY_PATH}` });
      return res.status(500).json({ error: "We could not check the code. Nothing changed. Try again in a moment." });
    }
  });

  /** The stale D-494 password session's own account, work address of record and company label. */
  const renewalProfile = async (g: ReferrerSessionGateDeps, identity: GateIdentity) => {
    const profile = await g.getProfile(identity.account.id);
    const workEmailDomain = profile?.workEmailDomain?.trim().toLowerCase() ?? "";
    if (!profile || profile.accountType !== "referrer" || !workEmailDomain || !isVerifiedEmployeeOfCompany(profile, workEmailDomain)) return undefined;
    if (!identity.account.openId.startsWith("workemail_")) return undefined;
    const parsed = referrerPasskeyWorkEmailSchema.safeParse(identity.account.openId.slice("workemail_".length));
    if (!parsed.success || parsed.data.split("@")[1] !== workEmailDomain) return undefined;
    return { profile, email: parsed.data, company: profile.company?.trim() || workEmailDomain };
  };

  // D-494: tell a stale work-email password session that one tap on "Confirm you still work at <Company>" is enough.
  app.get(REFERRER_WORK_EMAIL_RENEWAL_PATH, async (req: Request, res: Response) => {
    res.set("Cache-Control", "private, no-store");
    try {
      if (!passwordEveryoneOn()) return res.json({ renewalRequired: false });
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to continue." });
      const g = await gate();
      const stale = (await hasPasswordSession(req, identity, g))
        && !(await referrerSessionPasses(req, identity, g))
        && Boolean(await renewalProfile(g, identity));
      return res.json({ renewalRequired: stale });
    } catch (error) {
      await capture(error, { route: `GET ${REFERRER_WORK_EMAIL_RENEWAL_PATH}` });
      return res.status(500).json({ error: "We could not check your work email. Try again in a moment." });
    }
  });

  // D-494: send the D-406 one-click confirm link (code included) to the work address of record; at most one a day.
  app.post(REFERRER_WORK_EMAIL_RENEWAL_SEND_PATH, async (req: Request, res: Response) => {
    res.set("Cache-Control", "private, no-store");
    try {
      if (!passwordEveryoneOn()) return res.status(404).json({ error: "Not found." });
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to continue." });
      const g = await gate();
      if (!(await hasPasswordSession(req, identity, g))) return res.status(403).json({ error: "Sign in with your work email and password to confirm it." });
      const eligible = await renewalProfile(g, identity);
      if (!eligible) return res.status(403).json({ error: "Verify your work email first." });
      const at = now();
      const renewal = deps.renewal ?? (await prod()).renewal;
      if (await renewal.hasSentToday(identity.account.id, at)) return res.json({ sent: true });
      const result: { sent: boolean; reason?: string; retryAfterSeconds?: number } = await renewal.sendConfirm({ to: eligible.email, company: eligible.company }).catch(() => ({ sent: false, reason: "delivery_failed" }));
      if (!result.sent) {
        if (result.reason === "rate_limited") return fail(res, 429, "step_up_rate_limited", "Wait a moment before requesting another email.", result.retryAfterSeconds ?? OTP_RESEND_COOLDOWN_SECONDS);
        if (result.reason === "not_configured") return fail(res, 503, "step_up_unavailable", "Email delivery is not configured yet");
        return fail(res, 502, "step_up_unavailable", "We could not deliver the email. Try again shortly.");
      }
      try { await renewal.markSent(identity.account.id, at); }
      catch (error) { await capture(error, { route: `POST ${REFERRER_WORK_EMAIL_RENEWAL_SEND_PATH}`, step: "confirm_marker" }); }
      record({ actorUserId: identity.account.id, action: "work_email.renewal_sent", outcome: "success", metadata: { domain: eligible.profile.workEmailDomain ?? undefined } });
      return res.json({ sent: true });
    } catch (error) {
      await capture(error, { route: `POST ${REFERRER_WORK_EMAIL_RENEWAL_SEND_PATH}` });
      return res.status(500).json({ error: "We could not send the email. Nothing changed. Try again in a moment." });
    }
  });
}
