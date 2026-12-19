import { createHash } from "node:crypto";
import { parse as parseCookieHeader } from "cookie";
import type { Express, Request, Response } from "express";
import { safeSignInReturnTo } from "@shared/authReturnTo";
import { COOKIE_NAME } from "@shared/const";
import {
  PASSWORD_EVERYONE_ENABLED, REFERRER_PASSWORD_SAVE_PATH, REFERRER_PASSWORD_SIGN_IN_PATH,
  referrerPasswordSaveRequestSchema, referrerPasswordSignInRequestSchema,
} from "@shared/emailSignIn";
import { passwordPolicyError } from "@shared/passwordAuth";
import { REFERRER_PASSKEY_WORK_EMAIL_MAX_AGE_MS, referrerPasskeyWorkEmailSchema } from "@shared/referrerPasskeys";
import type { Profile, User } from "../../drizzle/schema";
import { recordAuthEvent } from "../authEvents";
import * as db from "../db";
import { isUndeliverableRecipient } from "../emailDelivery";
import { configuredPublicOrigin } from "./authPostGuard";
import { getSessionCookieOptions } from "./cookies";
import { recordDurableFailures } from "./durableRateLimit";
import { failureCounters, passwordLockKeys, referrerPasswordSaveLimits, requestIp, signInLimits } from "./passwordLimits";
import {
  clientContext, failUnexpectedly, guardPasswordPost, holdAnswersUntilFloor, noteWorkosSuccess, noteWorkosUnauthorized,
  passLimits, passLock, reportPasswordFailure, sendPasswordError, sendPasswordStep, type PasswordRouteContext,
} from "./passwordResponses";
import { sdk, SESSION_ACCESS_TTL_MS } from "./sdk";
import { classifyWorkosPasswordError } from "./workosPasswordErrors";

/**
 * D-494: email + password from the second sign-in for referrers. WorkOS holds the credential; SkipWait never
 * hashes or stores a password. A referrer password may be set only from a session that just proved that work
 * email by code, and sign-in resolves only to the existing `workemail_<address>` account. It never calls
 * resolveLoginIdentity or completeWorkosLogin, so it never creates, links or merges a person.
 */
export type ReferrerPasswordAccount = Pick<User, "id" | "openId" | "suspended">;
export type ReferrerPasswordProfile = Pick<Profile, "userId" | "accountType" | "workEmailDomain" | "workEmailVerifiedAt"> & { workEmailBouncedAt?: Date | null };

/** Source constant is the only production release; this exact test override exists so the on state is testable. */
export function passwordEveryoneOn(env: NodeJS.ProcessEnv = process.env): boolean {
  return PASSWORD_EVERYONE_ENABLED || (env.NODE_ENV === "test" && env.VITEST_PASSWORD_EVERYONE_ENABLED === "true");
}

/** A password session carries a non-account credential marker in the signed cookie (never a user-supplied value). */
export function passwordSessionCredentialOpenId(email: string): string {
  return `pwwork_${createHash("sha256").update(email).digest("hex").slice(0, 48)}`;
}

/** True only when the signed credential marker belongs to this exact `workemail_<address>` account. */
export function isPasswordCredentialForWorkEmail(credentialOpenId: string | undefined, accountOpenId: string): boolean {
  if (!credentialOpenId || !accountOpenId.startsWith("workemail_")) return false;
  const parsed = referrerPasskeyWorkEmailSchema.safeParse(accountOpenId.slice("workemail_".length));
  return parsed.success && credentialOpenId === passwordSessionCredentialOpenId(parsed.data);
}

/**
 * D-494 eligibility inside the D-408 30-day work-email window. A bounced (undeliverable) work address counts as
 * stale at once. Suspended accounts, personal accounts, changed domains and unverified addresses are refused.
 */
export function isFreshReferrerPasswordAccount(
  account: ReferrerPasswordAccount | undefined,
  profile: ReferrerPasswordProfile | undefined,
  nowMs: number,
  credentialOpenId: string | undefined,
): boolean {
  if (!account || account.suspended !== false || !Number.isInteger(account.id) || account.id <= 0) return false;
  if (!isPasswordCredentialForWorkEmail(credentialOpenId, account.openId)) return false;
  if (!profile || profile.userId !== account.id || profile.accountType !== "referrer") return false;
  const email = referrerPasskeyWorkEmailSchema.safeParse(account.openId.slice("workemail_".length));
  if (!email.success || profile.workEmailDomain !== email.data.split("@")[1]) return false;
  if (isUndeliverableRecipient(email.data)) return false;
  if (profile.workEmailBouncedAt) return false;
  const verifiedAtMs = profile.workEmailVerifiedAt?.getTime();
  if (verifiedAtMs === undefined || !Number.isFinite(verifiedAtMs) || !Number.isFinite(nowMs)) return false;
  const ageMs = nowMs - verifiedAtMs;
  return ageMs >= 0 && ageMs < REFERRER_PASSKEY_WORK_EMAIL_MAX_AGE_MS;
}

function activity(req: Request, outcome: "success" | "failure" | "denied", email: string, extra: { reason?: "wrong_password" | "rate_limited" | "weak_password" | "unavailable" | "use_work_email_code" | "signed_in" | "account_inactive"; userId?: number } = {}): void {
  const domain = email.split("@")[1];
  void recordAuthEvent(req, {
    action: outcome === "success" ? "auth.password_sign_in" : "auth.password_sign_in", outcome, method: "password", plane: "referrer", email,
    ...(domain && /^[a-z0-9.-]+$/.test(domain) ? { companyDomain: domain } : {}),
    ...extra,
  });
}

export function registerReferrerPasswordRoutes(app: Express, ctx: PasswordRouteContext): void {
  app.post(REFERRER_PASSWORD_SAVE_PATH, async (req: Request, res: Response) => {
    holdAnswersUntilFloor(res, ctx.responseFloorMs);
    try {
      if (!passwordEveryoneOn()) return sendPasswordError(res, "use_work_email_code");
      const body = guardPasswordPost(req, res, referrerPasswordSaveRequestSchema);
      if (!body) return;
      const client = ctx.client;
      if (!client || typeof client.updateUser !== "function") return sendPasswordError(res, "password_sign_in_unavailable");
      const token = parseCookieHeader(req.headers.cookie ?? "")[COOKIE_NAME];
      const session = token ? await sdk.verifySession(token) : null;
      const parsedEmail = session?.amr === "work_email_otp" && session.openId.startsWith("workemail_")
        ? referrerPasskeyWorkEmailSchema.safeParse(session.openId.slice("workemail_".length))
        : null;
      if (!session || !parsedEmail?.success) return sendPasswordError(res, "use_work_email_code");
      const email = parsedEmail.data;
      const account = await db.getUserByOpenId(session.openId);
      if (!account || account.suspended) return sendPasswordError(res, "account_inactive");
      const policy = passwordPolicyError(body.password, body.password);
      if (policy) return sendPasswordError(res, "weak_password", { message: `${policy}.` });
      const ip = requestIp(req);
      if (!(await passLimits(ctx, res, referrerPasswordSaveLimits(email, ip)))) return;
      let userId: string;
      try {
        const listed = await client.listUsers({ email, limit: 1 });
        const existing = listed.data.find(user => user.email.trim().toLowerCase() === email);
        userId = existing?.id ?? (await client.createUser({ email })).id;
      } catch (error) {
        const failure = classifyWorkosPasswordError(error, "reset");
        reportPasswordFailure("referrer_password_save", failure.kind, error);
        if (failure.kind === "weak_password") return sendPasswordError(res, "weak_password");
        if (failure.kind === "rate_limited") return sendPasswordError(res, "rate_limited", { retryAfterSeconds: failure.retryAfterSeconds });
        return sendPasswordError(res, "temporarily_unavailable");
      }
      try {
        await client.updateUser({ userId, password: body.password, emailVerified: true });
      } catch (error) {
        const failure = classifyWorkosPasswordError(error, "reset");
        if (failure.kind === "weak_password") return sendPasswordError(res, "weak_password");
        if (failure.kind === "rate_limited") return sendPasswordError(res, "rate_limited", { retryAfterSeconds: failure.retryAfterSeconds });
        reportPasswordFailure("referrer_password_save", failure.kind, error);
        return sendPasswordError(res, "temporarily_unavailable");
      }
      res.set("Cache-Control", "no-store").json({ ok: true });
    } catch (error) {
      failUnexpectedly(res, "referrer_password_save", error);
    }
  });

  app.post(REFERRER_PASSWORD_SIGN_IN_PATH, async (req: Request, res: Response) => {
    holdAnswersUntilFloor(res, ctx.responseFloorMs);
    try {
      if (!passwordEveryoneOn()) return sendPasswordError(res, "use_work_email_code");
      const body = guardPasswordPost(req, res, referrerPasswordSignInRequestSchema);
      if (!body) return;
      const client = ctx.client;
      if (!client) return sendPasswordError(res, "password_sign_in_unavailable");
      const ip = requestIp(req);
      if (!(await passLimits(ctx, res, signInLimits(body.email, ip)))) return;
      if (!(await passLock(ctx, res, passwordLockKeys(body.email, ip)))) return;
      let authentication;
      try {
        authentication = await client.authenticateWithPassword({ email: body.email, password: body.password, ...clientContext(req) });
        noteWorkosSuccess();
      } catch (error) {
        const failure = classifyWorkosPasswordError(error, "sign_in");
        if (failure.kind === "invalid_credentials") {
          await recordDurableFailures(failureCounters(body.email, ip), { store: ctx.store, now: ctx.now() }).catch(() => undefined);
          noteWorkosUnauthorized(error);
          activity(req, "denied", body.email, { reason: "wrong_password" });
          return sendPasswordError(res, "invalid_credentials");
        }
        if (failure.kind === "rate_limited") return sendPasswordError(res, "rate_limited", { retryAfterSeconds: failure.retryAfterSeconds });
        if (failure.kind === "verify_email") return sendPasswordError(res, "use_work_email_code");
        reportPasswordFailure("referrer_sign_in", failure.kind, error);
        activity(req, "failure", body.email, { reason: "unavailable" });
        return sendPasswordError(res, failure.kind === "password_sign_in_unavailable" ? "password_sign_in_unavailable" : "temporarily_unavailable");
      }
      const user = authentication.user;
      if (user.emailVerified !== true || user.email.trim().toLowerCase() !== body.email) {
        activity(req, "denied", body.email, { reason: "wrong_password" });
        return sendPasswordError(res, "invalid_credentials");
      }
      const openId = `workemail_${body.email}`;
      const account = await db.getUserByOpenId(openId);
      if (!account) {
        activity(req, "denied", body.email, { reason: "wrong_password" });
        return sendPasswordError(res, "invalid_credentials");
      }
      if (account.suspended) {
        activity(req, "denied", body.email, { reason: "account_inactive" });
        return sendPasswordError(res, "account_inactive");
      }
      const profile = await db.getProfileByUserId(account.id);
      const domain = body.email.split("@")[1];
      if (!profile || profile.accountType !== "referrer" || profile.workEmailDomain !== domain) {
        activity(req, "denied", body.email, { reason: "wrong_password" });
        return sendPasswordError(res, "invalid_credentials");
      }
      let token: string;
      try {
        token = await sdk.createSessionToken(account.openId, {
          name: account.name ?? body.email,
          credentialOpenId: passwordSessionCredentialOpenId(body.email),
        });
      } catch (error) {
        if (error instanceof Error && error.message === "ACCOUNT_NOT_ACTIVE") return sendPasswordError(res, "account_inactive");
        throw error;
      }
      res.cookie(COOKIE_NAME, token, { ...getSessionCookieOptions(req), maxAge: SESSION_ACCESS_TTL_MS });
      activity(req, "success", body.email, { reason: "signed_in", userId: account.id });
      const origin = configuredPublicOrigin() ?? `${req.protocol}://${req.get("host") ?? "localhost"}`;
      const redirectTo = safeSignInReturnTo(body.returnTo, origin) ?? "/referrer-home";
      sendPasswordStep(res, { ok: true, step: "signed_in", redirectTo });
    } catch (error) {
      failUnexpectedly(res, "referrer_sign_in", error);
    }
  });
}
