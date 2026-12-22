import type { Express, Request, Response } from "express";
import { parse as parseCookieHeader } from "cookie";
import { COOKIE_NAME } from "@shared/const";
import {
  PASSWORD_EVERYONE_ENABLED, SEEKER_PASSWORD_SAVE_PATH,
  seekerPasswordSaveRequestSchema,
} from "@shared/emailSignIn";
import { passwordPolicyError } from "@shared/passwordAuth";
import * as db from "../db";
import { isUndeliverableRecipient } from "../emailDelivery";
import { requestIp, seekerPasswordSaveLimits } from "./passwordLimits";
import {
  clientContext, failUnexpectedly, guardPasswordPost, holdAnswersUntilFloor, noteWorkosSuccess,
  passLimits, reportPasswordFailure, sendPasswordError, type PasswordRouteContext,
} from "./passwordResponses";
import { sdk } from "./sdk";
import { classifyWorkosPasswordError } from "./workosPasswordErrors";

/** D-494: a seeker saves a password only from a session that just proved the personal email by code. */
export function passwordEveryoneOn(env: NodeJS.ProcessEnv = process.env): boolean {
  return PASSWORD_EVERYONE_ENABLED || (env.NODE_ENV === "test" && env.VITEST_PASSWORD_EVERYONE_ENABLED === "true");
}

export function registerSeekerPasswordSaveRoute(app: Express, ctx: PasswordRouteContext): void {
  app.post(SEEKER_PASSWORD_SAVE_PATH, async (req: Request, res: Response) => {
    holdAnswersUntilFloor(res, ctx.responseFloorMs);
    try {
      if (!passwordEveryoneOn()) return sendPasswordError(res, "use_work_email_code");
      const body = guardPasswordPost(req, res, seekerPasswordSaveRequestSchema);
      if (!body) return;
      const client = ctx.client;
      if (!client || typeof client.updateUser !== "function") return sendPasswordError(res, "password_sign_in_unavailable");
      const token = parseCookieHeader(req.headers.cookie ?? "")[COOKIE_NAME];
      const session = token ? await sdk.verifySession(token) : null;
      if (!session || !session.openId.startsWith("emailcode_")) return sendPasswordError(res, "use_work_email_code");
      const email = session.openId.slice("emailcode_".length).trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return sendPasswordError(res, "use_work_email_code");
      if (isUndeliverableRecipient(email)) return sendPasswordError(res, "use_work_email_code");
      const account = await db.getUserByOpenId(session.openId);
      if (!account || account.suspended) return sendPasswordError(res, "account_inactive");
      const policy = passwordPolicyError(body.password, body.password);
      if (policy) return sendPasswordError(res, "weak_password", { message: `${policy}.` });
      const ip = requestIp(req);
      if (!(await passLimits(ctx, res, seekerPasswordSaveLimits(email, ip)))) return;
      let userId: string;
      try {
        const listed = await client.listUsers({ email, limit: 1 });
        const existing = listed.data.find(user => user.email.trim().toLowerCase() === email);
        userId = existing?.id ?? (await client.createUser({ email })).id;
      } catch (error) {
        const failure = classifyWorkosPasswordError(error, "reset");
        reportPasswordFailure("seeker_password_save", failure.kind, error);
        return sendPasswordError(res, "temporarily_unavailable");
      }
      try {
        await client.updateUser({ userId, password: body.password, emailVerified: true });
        noteWorkosSuccess();
      } catch (error) {
        const failure = classifyWorkosPasswordError(error, "reset");
        if (failure.kind === "weak_password") return sendPasswordError(res, "weak_password");
        if (failure.kind === "rate_limited") return sendPasswordError(res, "rate_limited", { retryAfterSeconds: failure.retryAfterSeconds });
        reportPasswordFailure("seeker_password_save", failure.kind, error);
        return sendPasswordError(res, "temporarily_unavailable");
      }
      res.set("Cache-Control", "no-store").json({ ok: true });
    } catch (error) {
      failUnexpectedly(res, "seeker_password_save", error);
    }
  });
}
