import { COOKIE_NAME } from "@shared/const";
import { safeSignInReturnTo } from "@shared/authReturnTo";
import { and, eq } from "drizzle-orm";
import { rateLimit } from "express-rate-limit";
import { OTP_RESEND_COOLDOWN_SECONDS, OtpLockedError } from "../otpPolicy";
import type { Express, Request, Response } from "express";
import { configuredPublicOrigin } from "./authPostGuard";
import { requestIp } from "./passwordLimits";
import { allowSignOut, SIGN_OUT_RATE_LIMITED } from "./signOutLimit";
import { answerCodeLimit, checkSignInCode } from "./otpCheckAnswer";
import { suspensionSignInNotice } from "../suspensionSignInNotice";
import * as db from "../db";
import { isWorkEmailDomain } from "../db";
import { getSessionCookieOptions } from "./cookies";
import { sdk, SESSION_ACCESS_TTL_MS } from "./sdk";
import { workEmailOtpService } from "../workEmailOtp";
import { revokeReferrerStepUpsForSessionToken } from "../referrerStepUp";
import { recordAuthEvent, type AuthReason } from "../authEvents";
import { captureServerError } from "../sentry";
import { passwordEveryoneOn } from "./referrerPassword";
import { verifiedLoginAliases } from "../../drizzle/schema";

/**
 * Referrer OTP-first login: the work-email OTP IS the sign-in.
 *
 * Flow: POST /api/auth/otp/send { email }  -> code via ZeptoMail (work domains only)
 *       POST /api/auth/otp/verify { email, code } -> app_session_id JWT issued.
 *
 * A verified work email resolves to its existing canonical account and any
 * proved alias through the shared identity resolver; the session is minted
 * for that account's `openId`, with the exact work-email alias as its
 * credential (D-057 step 5). A retired credential or conflicting ownership is
 * refused neutrally, with no new account and no profile mutation. Seekers and
 * admins keep their separate entries (AuthKit / admin gate).
 */

function normalizeEmail(value: unknown): string {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

type WorkEmailAlias = Pick<typeof verifiedLoginAliases.$inferSelect,
  "openId" | "canonicalPersonId" | "canonicalUserId" | "retiredAt" | "retiredEmploymentVersion" | "retirementReason">;

/**
 * The stored work-email alias for this address: employment-attached aliases
 * use an opaque 64-character openId; legacy aliases use `workemail_<address>`.
 * Returns undefined when the lookup is unavailable (e.g. a unit double without
 * a database) or no alias exists yet.
 */
async function readWorkEmailAlias(email: string): Promise<WorkEmailAlias | undefined> {
  try {
    const read = (db as { getDb?: () => Promise<Awaited<ReturnType<typeof db.getDb>>> }).getDb;
    if (typeof read !== "function") return undefined;
    const handle = await read();
    if (!handle) return undefined;
    return (await handle.select({
      openId: verifiedLoginAliases.openId,
      canonicalPersonId: verifiedLoginAliases.canonicalPersonId,
      canonicalUserId: verifiedLoginAliases.canonicalUserId,
      retiredAt: verifiedLoginAliases.retiredAt,
      retiredEmploymentVersion: verifiedLoginAliases.retiredEmploymentVersion,
      retirementReason: verifiedLoginAliases.retirementReason,
    }).from(verifiedLoginAliases)
      .where(and(eq(verifiedLoginAliases.provider, "work_email_otp"), eq(verifiedLoginAliases.subject, email)))
      .limit(1))[0] as WorkEmailAlias | undefined;
  } catch { return undefined; }
}

const liveWorkEmailAlias = (alias: WorkEmailAlias) =>
  alias.retiredAt == null && alias.retiredEmploymentVersion == null && alias.retirementReason == null;

/** ADMIN-activity-log (D-393): the referrer's work-email code, sent and verified, success or not. */
function otpEvent(req: Request, action: "auth.work_email_code_sent" | "auth.work_email_code_verified", outcome: "success" | "failure" | "denied", email: string, extra: { reason?: AuthReason; userId?: number } = {}) {
  const domain = email.split("@")[1];
  void recordAuthEvent(req, { action, outcome, email, method: "work_email_code", plane: "referrer", ...(domain && /^[a-z0-9.-]+$/.test(domain) ? { companyDomain: domain } : {}), ...extra });
}

/** The signed-in account behind a session cookie, for the sign-out row; undefined when it is not a live session. */
export async function sessionAccountId(token: string | undefined): Promise<number | undefined> {
  try {
    const session = await sdk.verifySession(token);
    return session ? (await db.getUserByOpenId(session.openId))?.id : undefined;
  } catch { return undefined; }
}

// API runtime marker: first-sign-in provisioning and hosted-link fixes.
export function registerReferrerOtpLoginRoutes(app: Express) {
  // Per-IP guard on the verifying route (CodeQL js/missing-rate-limiting); per-email/IP durable limits still run
  // in checkSignInCode, and the container's trusted proxy resolves requestIp to the visitor's own address.
  const verifyRateLimit = rateLimit({
    windowMs: 60_000,
    limit: 60,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    // The API sets trust proxy=true intentionally; the Worker writes one sanitized X-Forwarded-For (server/_core/index.ts).
    validate: { trustProxy: false },
    handler: (_req, res) => {
      res.set("Retry-After", "60");
      res.status(429).json({ error: "Too many tries. Wait a minute and try again." });
    },
  });
  app.post("/api/auth/otp/send", async (req: Request, res: Response) => {
    try {
      const email = normalizeEmail(req.body?.email);
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || email.length > 320) {
        return res.status(400).json({ error: "Enter a valid work email address" });
      }
      const domain = email.split("@")[1];
      if (!isWorkEmailDomain(domain)) {
        otpEvent(req, "auth.work_email_code_sent", "denied", email, { reason: "not_work_email" });
        return res.status(400).json({ error: "Referrers sign in with a company email. Personal email providers are not accepted." });
      }
      // REFER-signin-email-link-return (D-10000000000000000000): the emailed one-click link returns the referrer
      // to the page that asked for sign-in. An absent, malformed or external value is ignored (today's link) and
      // never shown as an error.
      const origin = configuredPublicOrigin() ?? `${req.protocol}://${req.get("host") ?? "localhost"}`;
      const returnTo = safeSignInReturnTo(req.body?.returnTo, origin);
      // P0-email-code-server (D-491 (2)): the visitor's own address (the Worker's CF-Connecting-IP), never the container's.
      const result = await workEmailOtpService.sendCode(email, { ip: requestIp(req), plane: "r", ...(returnTo ? { returnTo } : {}) });
      otpEvent(req, "auth.work_email_code_sent", result.sent ? "success" : result.reason === "rate_limited" ? "denied" : "failure", email, result.sent ? {} : { reason: result.reason === "rate_limited" ? "rate_limited" : result.reason === "invalid_domain" ? "not_work_email" : result.reason === "not_configured" ? "unavailable" : "provider_error" });
      if (!result.sent) console.warn("[OTP] send failed:", result.reason, "| zepto key len:", (process.env.ZEPTOMAIL_API_KEY || "").length, "| from:", process.env.ZEPTOMAIL_FROM_EMAIL);
      if (result.sent) return res.json({ sent: true });
      if (result.reason === "rate_limited") { const retryAfterSeconds = result.retryAfterSeconds ?? 600; res.set("Retry-After", String(retryAfterSeconds)); return res.status(429).json({ error: retryAfterSeconds <= OTP_RESEND_COOLDOWN_SECONDS ? "Wait a moment before requesting another code." : "Too many code requests. Wait before trying again.", retryAfterSeconds }); }
      if (result.reason === "invalid_domain") return res.status(400).json({ error: "Enter a deliverable work email address" });
      if (result.reason === "not_configured") return res.status(503).json({ error: "Email delivery is not configured yet" });
      return res.status(502).json({ error: "We could not deliver the code. Try again shortly." });
    } catch {
      res.status(500).json({ error: "We could not send the verification code" });
    }
  });

  app.post("/api/auth/otp/verify", verifyRateLimit, async (req: Request, res: Response) => {
    try {
      const email = normalizeEmail(req.body?.email);
      const code = normalizeEmail(req.body?.code);
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || !/^\d{6}$/.test(code)) {
        return res.status(400).json({ error: "Enter the six-digit code from your company email" });
      }
      const checked = await checkSignInCode(workEmailOtpService, email, code, { ip: requestIp(req) });
      if (checked.status === "rate_limited" || checked.status === "locked") {
        // A limit is never a wrong code (D-491 (3)): the person is told how long to wait, and nothing is counted.
        otpEvent(req, "auth.work_email_code_verified", "denied", email, { reason: checked.status });
        answerCodeLimit(res, checked);
        return;
      }
      if (checked.status !== "ok") {
        otpEvent(req, "auth.work_email_code_verified", "failure", email, { reason: "wrong_code" });
        return res.status(400).json({ error: "That code could not be verified. Check the latest code and try again." });
      }
      const credentialInput = `workemail_${email}`;
      // An ended (retired) or inconsistent work alias never re-enrolls the old company or restores former access,
      // whatever the continuity switches say. Answer neutrally before any resolver, profile or session work.
      const existingAlias = await readWorkEmailAlias(email);
      if (existingAlias && !liveWorkEmailAlias(existingAlias)) {
        otpEvent(req, "auth.work_email_code_verified", "denied", email, { reason: "retired" });
        return res.status(403).json({ error: "We could not complete sign-in." });
      }
      // No display name from the address: its local part plus the company rebuilds the work
      // email, and a referrer stays anonymous until they accept. Existing names are untouched.
      const account = await db.resolveLoginIdentity({ provider: "work_email_otp", subject: email, openId: credentialInput, email, emailVerified: true, name: null, loginMethod: "otp_work_email" });
      // Do not refresh profile, sign-in timestamps, or identity state for a
      // suspended account. D-1131 amends the earlier generic refusal: the work-email code has
      // just been verified, so the person controls the inbox and is the account holder, and the
      // owner's rule is that a suspension is a consequence they must be told about - which rule,
      // which call, and the appeal date - on the screen itself. Anyone who has not verified the
      // code still gets the neutral refusal below.
      if (account.suspended) {
        otpEvent(req, "auth.work_email_code_verified", "denied", email, { reason: "suspended", userId: account.id });
        const notice = await suspensionSignInNotice(account.id).catch(() => null);
        return res.status(403).json({ error: notice?.message ?? "We could not complete sign-in." });
      }
      // A stored alias naming a different canonical owner is ambiguous ownership, never permission to re-issue it.
      if (existingAlias && (existingAlias.canonicalUserId !== account.id
        || (account.canonicalPersonId != null && existingAlias.canonicalPersonId !== account.canonicalPersonId))) {
        otpEvent(req, "auth.work_email_code_verified", "denied", email, { reason: "account_review" });
        return res.status(403).json({ error: "We could not complete sign-in." });
      }
      // D-494/D-529: every successful work-email code (including the day-25 one-click confirm link) renews the
      // 30-day window and clears a bounce marker. Fail-soft: profile repair never blocks sign-in.
      try { await db.saveVerifiedWorkEmail(account.id, email); } catch { /* profile repair never blocks sign-in */ }
      // The resolver may have just attached the alias; the session is minted for the canonical account with
      // the exact work-email alias credential.
      const credentialOpenId = existingAlias?.openId ?? (await readWorkEmailAlias(email))?.openId ?? credentialInput;
      const token = await sdk.createSessionToken(account.openId, { name: account.name ?? email, amr: "work_email_otp", credentialOpenId });
      res.cookie(COOKIE_NAME, token, { ...getSessionCookieOptions(req), maxAge: SESSION_ACCESS_TTL_MS });
      otpEvent(req, "auth.work_email_code_verified", "success", email, { userId: account.id });
      res.json({ signedIn: true, role: account.role, email, ...(passwordEveryoneOn() ? { savePasswordOffer: true } : {}) });
    } catch (error) {
      const email = normalizeEmail(req.body?.email);
      if (error instanceof OtpLockedError) { otpEvent(req, "auth.work_email_code_verified", "denied", email, { reason: "locked" }); res.set("Retry-After", String(error.retryAfterSeconds)); return res.status(429).json({ error: "Too many tries. Try again later.", retryAfterSeconds: error.retryAfterSeconds, lockedUntil: error.lockedUntil.toISOString() }); }
      // Retired credentials, ambiguous ownership and a recycled inbox all get the same neutral refusal.
      if (error instanceof Error && (error.message === "ACCOUNT_NOT_ACTIVE" || error.message === "IDENTITY_REVIEW_REQUIRED")) {
        otpEvent(req, "auth.work_email_code_verified", "denied", email, { reason: error.message === "ACCOUNT_NOT_ACTIVE" ? "suspended" : "account_review" });
        return res.status(403).json({ error: "We could not complete sign-in." });
      }
      otpEvent(req, "auth.work_email_code_verified", "failure", email, { reason: "unavailable" });
      res.status(500).json({ error: "We could not verify the code" });
    }
  });

  app.post("/api/auth/otp/logout", async (req: Request, res: Response) => {
    const token = req.headers.cookie?.match(/(?:^|;\s*)app_session_id=([^;]+)/)?.[1];
    res.set("Cache-Control", "no-store");
    // The same per-network allowance as the WorkOS sign-out, spent before any step-up or session work.
    const clientIp = requestIp(req);
    if (clientIp !== "unknown" && !allowSignOut(clientIp)) return res.status(429).json(SIGN_OUT_RATE_LIMITED);
    try {
      const userId = await sessionAccountId(token);
      // D-057 / D-437: revoke this session's proof before its app chain becomes unusable.
      await revokeReferrerStepUpsForSessionToken(token);
      await sdk.revokeSession(token);
      if (userId !== undefined) void recordAuthEvent(req, { action: "auth.sign_out", outcome: "success", userId, method: "work_email_code", plane: "referrer" });
      res.clearCookie(COOKIE_NAME, getSessionCookieOptions(req));
      res.json({ signedOut: true });
    } catch {
      captureServerError(new Error("SIGN_OUT_FAILED"), { route: "/api/auth/otp/logout", code: "sign_out_failed" });
      res.status(503).json({ error: "Sign-out could not be completed. Please try again.", code: "sign_out_failed" });
    }
  });
}


