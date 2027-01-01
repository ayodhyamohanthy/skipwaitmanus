import type { Express, Response } from "express";
import { passwordForgotRequestSchema, passwordPolicyError, passwordResetConfirmRequestSchema } from "@shared/passwordAuth";
import { clearDurableKeys } from "./_core/durableRateLimit";
import { emailLockResetKeys, forgotLimits, requestIp, resetConfirmLimits } from "./_core/passwordLimits";
import {
  failUnexpectedly, guardPasswordPost, passLimits, recordPasswordActivity, reportPasswordFailure, sendPasswordError, type PasswordRouteContext,
} from "./_core/passwordResponses";
import { finishPasswordLogin } from "./_core/passwordSession";
import { passwordEveryoneOn } from "./_core/referrerPassword";
import type { PasswordUser } from "./_core/passwordWorkosClient";
import { classifyWorkosPasswordError } from "./_core/workosPasswordErrors";
import { startPasswordReset } from "./passwordLinks";

/**
 * Seeker forgot / reset password through WorkOS (D-049). /forgot answers before any WorkOS work, so neither the
 * body nor the timing says whether an account exists; the deferred work (server/passwordLinks.ts) has WorkOS create
 * the reset token and emails a link to skipwait.me/reset-password through SkipWait's own sender (D-078 ruling 6),
 * never to a referrer's work email (referrers never get a password). Reset sets the password in WorkOS (which also
 * verifies the email and ends WorkOS sessions), then signs this browser in and every other session out.
 */
function sendResetDone(res: Response, signedIn: boolean, redirectTo?: string): void {
  res.set("Cache-Control", "no-store").status(200).json({ ok: true, signedIn, redirectTo: redirectTo ?? (signedIn ? "/explore" : "/sign-in") });
}

export function registerPasswordResetRoutes(app: Express, ctx: PasswordRouteContext): void {
  app.post("/api/auth/password/forgot", async (req, res) => {
    try {
      const body = guardPasswordPost(req, res, passwordForgotRequestSchema);
      if (!body) return;
      const client = ctx.client;
      if (!client) return sendPasswordError(res, "password_sign_in_unavailable");
      if (!(await passLimits(ctx, res, forgotLimits(body.email, requestIp(req))))) return recordPasswordActivity(res, body.email, "auth.password_forgot", "denied", { code: "rate_limited" });
      res.set("Cache-Control", "no-store").status(200).json({ ok: true });
      recordPasswordActivity(res, body.email, "auth.password_forgot", "success");
      ctx.defer(() => startPasswordReset(ctx, client, body.email, body.returnTo));
    } catch (error) {
      failUnexpectedly(res, "forgot", error);
    }
  });

  app.post("/api/auth/password/reset/confirm", async (req, res) => {
    try {
      const body = guardPasswordPost(req, res, passwordResetConfirmRequestSchema);
      if (!body) return;
      const policy = passwordPolicyError(body.password, body.confirm);
      if (policy) return sendPasswordError(res, "weak_password", { message: `${policy}.` });
      const client = ctx.client;
      if (!client) return sendPasswordError(res, "password_sign_in_unavailable");
      if (!(await passLimits(ctx, res, resetConfirmLimits(requestIp(req))))) return recordPasswordActivity(res, undefined, "auth.password_reset", "denied", { code: "rate_limited" });
      let user: PasswordUser;
      try {
        ({ user } = await client.resetPassword({ token: body.token, newPassword: body.password }));
      } catch (error) {
        const failure = classifyWorkosPasswordError(error, "reset");
        recordPasswordActivity(res, undefined, "auth.password_reset", "failure", { code: failure.kind });
        if (failure.kind === "expired") return sendPasswordError(res, "expired");
        if (failure.kind === "weak_password") return sendPasswordError(res, "weak_password");
        if (failure.kind === "rate_limited") return sendPasswordError(res, "rate_limited", { retryAfterSeconds: failure.retryAfterSeconds });
        reportPasswordFailure("reset", failure.kind, error);
        return sendPasswordError(res, "temporarily_unavailable");
      }
      // S-8: the owner just proved the inbox, so wrong passwords sprayed by anyone else stop locking this email.
      try {
        await clearDurableKeys(emailLockResetKeys(user.email.trim().toLowerCase()), { store: ctx.store, now: ctx.now() });
      } catch (error) {
        reportPasswordFailure("reset", "lock_not_cleared", error);
      }
      // The password is set. Sign this browser in only when every session rule allows it; otherwise say so plainly.
      try {
        const outcome = user.emailVerified === true ? await finishPasswordLogin(req, res, { authentication: { user }, mode: "reset", emailStanding: ctx.emailStanding, witness: ctx.witness }) : undefined;
        // A referrer's work email gets the work-email-code answer: no session, nobody signed out (D-078 ruling 3).
        // D-494: with the password-everyone switch on the reset itself succeeded; the person signs in with the new
        // password (the sign-in form leads with it) instead of a code or an automatic session here.
        if (outcome?.status === "refused" && outcome.code === "use_work_email_code") {
          if (passwordEveryoneOn()) {
            recordPasswordActivity(res, user.email, "auth.password_reset", "success", { code: "reset_only_work_email" });
            return sendResetDone(res, false, "/sign-in?intent=referrer");
          }
          recordPasswordActivity(res, user.email, "auth.password_reset", "denied", { code: outcome.code });
          return sendPasswordError(res, "use_work_email_code");
        }
        const signedIn = outcome?.status === "signed_in";
        recordPasswordActivity(res, user.email, "auth.password_reset", "success", { code: signedIn ? "signed_in" : "not_signed_in_after_reset", ...(outcome?.status === "signed_in" ? { userId: outcome.userId } : {}) });
        return sendResetDone(res, signedIn);
      } catch (error) {
        reportPasswordFailure("reset", "session_not_issued", error);
        return sendResetDone(res, false);
      }
    } catch (error) {
      failUnexpectedly(res, "reset", error);
    }
  });
}
