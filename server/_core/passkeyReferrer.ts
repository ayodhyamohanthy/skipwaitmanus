/**
 * DEVICE-SIGNIN-referrer-passkeys (D-408 (2)): work-email-bound passkeys for referrers.
 *
 * A referrer adds a passkey only in a session whose sign-in was the work-email
 * code (`amr: work_email_otp`) for a `workemail_<email>` account. The credential
 * is stored under that exact work-email alias, so sign-in resolves only to that
 * work-email account and never to a personal or seeker account. A passkey is
 * valid only while the account's work email was verified within the last 30
 * days (D-408, D-494). Otherwise the answer is "Enter your work-email code to
 * continue" and the code renews the window.
 *
 * Flag: shared constant `REFERRER_PASSKEY_SIGNIN_ENABLED` is released on;
 * setting it false is the rollback (the release row turned it on after the
 * full journey and freshness proof).
 */
import {
  generateRegistrationOptions,
  verifyRegistrationResponse,
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
} from "@simplewebauthn/server";
import * as Sentry from "@sentry/node";
import type { Express, Request, Response } from "express";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { COOKIE_NAME } from "@shared/const";
import {
  REFERRER_PASSKEY_WORK_EMAIL_REQUIRED_CODE,
  REFERRER_PASSKEY_WORK_EMAIL_REQUIRED_MESSAGE,
  referrerPasskeyWorkEmailSchema,
} from "@shared/referrerPasskeys";
import * as db from "../db";
import { verifiedLoginAliases } from "../../drizzle/schema";
import * as store from "./passkeyStore";
import { checkPasskeyRateLimit, passkeyDeviceName } from "./passkeyLogin";
import { getSessionCookieOptions } from "./cookies";
import { sdk, SESSION_ACCESS_TTL_MS, type SessionPayload } from "./sdk";
import { requestIp } from "./passwordLimits";
import { isServerSentryActive } from "../sentry";
import { recordAuthEvent, type AuthReason } from "../authEvents";
import { isFreshReferrerPasskeyAccount, referrerPasskeySignInOn, type ReferrerPasskeyProfile } from "./passkeyReferrerPolicy";
import { isUndeliverableRecipient } from "../emailDelivery";

const REFERRER_WORK_EMAIL_PREFIX = "workemail_";
const RP_NAME = "skipwait.me";
const rpID = () => process.env.PASSKEY_RP_ID ?? "skipwait.me";
const expectedOrigin = () => process.env.PASSKEY_ORIGIN ?? "https://skipwait.me";
const CHALLENGE_TTL_MS = 5 * 60 * 1000;

export type ReferrerResolveIdentity = (req: Request) => Promise<
  | {
      account: { id?: number; openId: string; email?: string | null; name?: string | null; loginMethod?: string | null };
      sessionAmr?: SessionPayload["amr"];
      sessionOpenId?: string;
    }
  | null
  | undefined
>;

type ReferrerPasskeySession = {
  alias: string;
  email: string;
  account: { id: number; openId: string; suspended: boolean; name: string | null };
  profile: ReferrerPasskeyProfile;
  amr: SessionPayload["amr"] | undefined;
};

function workEmailFromAlias(alias: string): string | null {
  if (!alias.startsWith(REFERRER_WORK_EMAIL_PREFIX)) return null;
  const parsed = referrerPasskeyWorkEmailSchema.safeParse(alias.slice(REFERRER_WORK_EMAIL_PREFIX.length));
  return parsed.success ? parsed.data : null;
}

/**
 * D-408 + D-057 exact-credential retirement: a work-email login alias retired by
 * an employer move or gap stays retired and never resurrects a passkey. An
 * account with no alias row yet (legacy) relies on the freshness proof below.
 */
async function workAliasIsLive(email: string): Promise<boolean> {
  const database = await db.getDb();
  if (!database) return false;
  const rows = await database.select({
    retiredAt: verifiedLoginAliases.retiredAt,
    retiredEmploymentVersion: verifiedLoginAliases.retiredEmploymentVersion,
    retirementReason: verifiedLoginAliases.retirementReason,
  }).from(verifiedLoginAliases)
    .where(and(eq(verifiedLoginAliases.provider, "work_email_otp"), eq(verifiedLoginAliases.subject, email)))
    .limit(1);
  const row = rows[0];
  return !row || (row.retiredAt === null && row.retiredEmploymentVersion === null && row.retirementReason === null);
}

/** Freshness follows D-408/D-494: 30-day window and a bounced address counts as stale at once. */
async function freshReferrerProof(
  account: { id: number; openId: string; suspended: boolean },
  profile: ReferrerPasskeyProfile | undefined,
  nowMs: number,
  alias: string,
  email: string,
): Promise<boolean> {
  if (!isFreshReferrerPasskeyAccount(account, profile, nowMs, alias)) return false;
  if (isUndeliverableRecipient(email)) return false;
  return workAliasIsLive(email);
}

/**
 * Resolve the requesting session to the exact work-email account. `requireOtp`
 * is true for enrollment (D-408 (1)): only a work-email-code session may add
 * a referrer passkey. Management may also use a fresh passkey session.
 */
async function resolveReferrerSession(
  me: Awaited<ReturnType<ReferrerResolveIdentity>>,
  opts: { requireOtp: boolean; nowMs?: number } = { requireOtp: false },
): Promise<ReferrerPasskeySession | null> {
  if (!me?.account) return null;
  const alias = me.sessionOpenId ?? me.account.openId;
  const email = workEmailFromAlias(alias);
  if (!email) return null;
  if (opts.requireOtp && me.sessionAmr !== "work_email_otp") return null;
  if (me.sessionAmr !== "work_email_otp" && me.sessionAmr !== "passkey") return null;
  const account = await db.getUserByOpenId(alias);
  if (!account || account.suspended || !Number.isInteger(account.id) || account.id <= 0) return null;
  if (me.account.id !== undefined && account.id !== me.account.id) return null;
  const profile = await db.getProfileByUserId(account.id);
  if (!profile) return null;
  const normalizedProfile: ReferrerPasskeyProfile = {
    userId: profile.userId,
    accountType: profile.accountType,
    workEmailDomain: profile.workEmailDomain ?? null,
    workEmailVerifiedAt: profile.workEmailVerifiedAt ?? null,
  };
  const fresh = await freshReferrerProof(
    { id: account.id, openId: account.openId, suspended: account.suspended },
    normalizedProfile,
    opts.nowMs ?? Date.now(),
    alias,
    email,
  );
  if (!fresh) return null;
  return {
    alias,
    email,
    account: { id: account.id, openId: account.openId, suspended: account.suspended, name: account.name ?? null },
    profile: normalizedProfile,
    amr: me.sessionAmr,
  };
}

function handleRouteError(err: unknown, route: string, userMessage: string, res: Response) {
  if (isServerSentryActive()) {
    Sentry.captureException(err, { tags: { route: `passkey_referrer_${route}` } });
  }
  console.error(`[passkey-referrer] ${route} error:`, err instanceof Error ? err.message : String(err));
  res.status(500).json({ error: userMessage });
}

export function registerReferrerPasskeyLoginRoutes(app: Express, opts: { resolveIdentity: ReferrerResolveIdentity }) {
  app.get("/api/auth/passkey/referrer/availability", (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.json({ enabled: referrerPasskeySignInOn() });
  });
  const disabled = (_req: Request, res: Response) => res.status(404).json({ error: "Not found" });
  if (!referrerPasskeySignInOn()) {
    app.post("/api/auth/passkey/referrer/register/options", disabled);
    app.post("/api/auth/passkey/referrer/register/verify", disabled);
    app.post("/api/auth/passkey/referrer/login/options", disabled);
    app.post("/api/auth/passkey/referrer/login/verify", disabled);
    app.get("/api/auth/passkey/referrer/list", disabled);
    app.post("/api/auth/passkey/referrer/revoke", disabled);
    return;
  }

  const passkeyEvent = (req: Request, action: "auth.passkey_sign_in" | "auth.passkey_registered" | "auth.passkey_revoked", outcome: "success" | "failure" | "denied", extra: { reason?: AuthReason; userId?: number; companyDomain?: string } = {}) =>
    void recordAuthEvent(req, { action, outcome, method: "passkey", plane: "referrer", ...extra });

  const requireEmailCode = (res: Response) =>
    res.status(403).json({ code: REFERRER_PASSKEY_WORK_EMAIL_REQUIRED_CODE, error: REFERRER_PASSKEY_WORK_EMAIL_REQUIRED_MESSAGE });

  const rateLimitGuard = (req: Request, res: Response, next: () => void) => {
    const clientIp = requestIp(req);
    if (clientIp !== "unknown" && !checkPasskeyRateLimit(`${req.path}|${clientIp}`)) {
      if (req.path === "/api/auth/passkey/referrer/login/verify") passkeyEvent(req, "auth.passkey_sign_in", "denied", { reason: "rate_limited" });
      res.status(429).json({ error: "Too many requests from this network. Wait a minute and try again." });
      return;
    }
    next();
  };

  app.post("/api/auth/passkey/referrer/register/options", rateLimitGuard, async (req: Request, res: Response) => {
    try {
      const me = await opts.resolveIdentity(req);
      const session = await resolveReferrerSession(me, { requireOtp: true });
      if (!session) {
        if (me?.account) passkeyEvent(req, "auth.passkey_registered", "denied", { reason: "use_work_email_code" });
        return requireEmailCode(res);
      }
      const existing = await store.listPasskeyCredentials(session.alias);
      const options = await generateRegistrationOptions({
        rpName: RP_NAME,
        rpID: rpID(),
        userName: session.email,
        userDisplayName: session.email,
        attestationType: "none",
        excludeCredentials: existing.map(c => ({ id: c.credentialId, transports: c.transports ?? undefined })),
        authenticatorSelection: { residentKey: "preferred", userVerification: "preferred" },
      });
      await store.savePasskeyChallenge(session.alias, options.challenge, "registration", new Date(Date.now() + CHALLENGE_TTL_MS));
      res.json(options);
    } catch (err) {
      handleRouteError(err, "register_options", "We could not start referrer passkey setup", res);
    }
  });

  app.post("/api/auth/passkey/referrer/register/verify", rateLimitGuard, async (req: Request, res: Response) => {
    try {
      const me = await opts.resolveIdentity(req);
      const session = await resolveReferrerSession(me, { requireOtp: true });
      if (!session) {
        if (me?.account) passkeyEvent(req, "auth.passkey_registered", "denied", { reason: "use_work_email_code" });
        return requireEmailCode(res);
      }
      const challenge = await store.consumePasskeyChallenge(session.alias, "registration");
      if (!challenge) return res.status(400).json({ error: "Passkey setup expired. Try again." });
      const verification = await verifyRegistrationResponse({
        response: req.body,
        expectedChallenge: challenge,
        expectedOrigin: expectedOrigin(),
        expectedRPID: rpID(),
      });
      if (!verification.verified || !verification.registrationInfo) {
        passkeyEvent(req, "auth.passkey_registered", "failure", { reason: "passkey_rejected", userId: session.account.id });
        return res.status(400).json({ error: "That passkey could not be verified. Try again." });
      }
      const { credential } = verification.registrationInfo;
      await store.insertPasskeyCredential({
        openId: session.alias,
        credentialId: credential.id,
        publicKey: Buffer.from(credential.publicKey).toString("base64url"),
        counter: credential.counter,
        transports: Array.isArray(req.body?.response?.transports) ? req.body.response.transports.join(",") : null,
        deviceName: typeof req.body?.deviceName === "string" && req.body.deviceName.trim() ? req.body.deviceName.slice(0, 120) : passkeyDeviceName(req.get("user-agent")),
      });
      passkeyEvent(req, "auth.passkey_registered", "success", { userId: session.account.id });
      res.json({ registered: true });
    } catch (err) {
      handleRouteError(err, "register_verify", "We could not finish referrer passkey setup", res);
    }
  });

  app.post("/api/auth/passkey/referrer/login/options", rateLimitGuard, async (_req: Request, res: Response) => {
    try {
      // Conditional UI / discoverable credential: the browser offers the
      // passkeys saved for skipwait.me on this device.
      const options = await generateAuthenticationOptions({
        rpID: rpID(),
        userVerification: "preferred",
        allowCredentials: [],
      });
      const ceremonyId = await store.savePasskeyChallenge(null, options.challenge, "login", new Date(Date.now() + CHALLENGE_TTL_MS));
      res.json({ ...options, ceremonyId });
    } catch (err) {
      handleRouteError(err, "login_options", "We could not start referrer passkey sign-in", res);
    }
  });

  app.post("/api/auth/passkey/referrer/login/verify", rateLimitGuard, async (req: Request, res: Response) => {
    try {
      const credentialId = req.body?.id;
      if (typeof credentialId !== "string" || !credentialId) {
        return res.status(400).json({ error: "That sign-in could not be verified. Try again." });
      }
      const stored = await store.getPasskeyCredentialByCredentialId(credentialId);
      const storedEmail = stored ? workEmailFromAlias(stored.openId) : null;
      // A seeker credential (user_...) stored here by any path is refused:
      // referrer passkeys open only workemail_ accounts.
      if (!stored || !storedEmail) {
        passkeyEvent(req, "auth.passkey_sign_in", "failure", { reason: stored ? "not_allowed" : "unknown_account" });
        return res.status(400).json({ error: "That sign-in could not be verified. Try again." });
      }
      const ceremony = z.number().int().positive().safe().safeParse(req.body?.ceremonyId);
      if (!ceremony.success) return res.status(400).json({ error: "Sign-in expired. Try again." });
      const pending = await store.readPasskeyLoginChallenge(ceremony.data);
      if (!pending) return res.status(400).json({ error: "Sign-in expired. Try again." });
      const verification = await verifyAuthenticationResponse({
        response: req.body,
        expectedChallenge: pending.challenge,
        expectedOrigin: expectedOrigin(),
        expectedRPID: rpID(),
        credential: {
          id: stored.credentialId,
          publicKey: new Uint8Array(Buffer.from(stored.publicKey, "base64url")),
          counter: stored.counter,
          transports: stored.transports ?? undefined,
        },
      });
      if (!verification.verified) {
        passkeyEvent(req, "auth.passkey_sign_in", "failure", { reason: "passkey_rejected" });
        return res.status(400).json({ error: "That sign-in could not be verified. Try again." });
      }
      if (!(await store.commitPasskeyChallenge(null, "login", pending.id, pending.challenge))) {
        return res.status(400).json({ error: "Sign-in expired. Try again." });
      }
      await store.bumpPasskeyCounter(stored.id, verification.authenticationInfo.newCounter);
      const account = await db.getUserByOpenId(stored.openId);
      if (!account || account.suspended) {
        passkeyEvent(req, "auth.passkey_sign_in", "denied", { reason: account?.suspended ? "suspended" : "unknown_account", userId: account?.id });
        return res.status(403).json({ error: "We could not complete sign-in." });
      }
      const profile = await db.getProfileByUserId(account.id);
      const nowMs = Date.now();
      const fresh = account.id > 0 && await freshReferrerProof(
        { id: account.id, openId: account.openId, suspended: account.suspended },
        profile ? {
          userId: profile.userId,
          accountType: profile.accountType,
          workEmailDomain: profile.workEmailDomain ?? null,
          workEmailVerifiedAt: profile.workEmailVerifiedAt ?? null,
        } : undefined,
        nowMs,
        stored.openId,
        storedEmail,
      );
      if (!fresh) {
        passkeyEvent(req, "auth.passkey_sign_in", "denied", { reason: "use_work_email_code", userId: account.id, companyDomain: storedEmail.split("@")[1] });
        return requireEmailCode(res);
      }
      const token = await sdk.createSessionToken(stored.openId, {
        name: account.name ?? storedEmail,
        amr: "passkey",
        credentialOpenId: stored.openId,
        authTime: Math.floor(nowMs / 1000),
      });
      res.cookie(COOKIE_NAME, token, { ...getSessionCookieOptions(req), maxAge: SESSION_ACCESS_TTL_MS });
      passkeyEvent(req, "auth.passkey_sign_in", "success", { userId: account.id, companyDomain: storedEmail.split("@")[1] });
      res.json({ signedIn: true, role: account.role, email: storedEmail });
    } catch (err) {
      handleRouteError(err, "login_verify", "We could not complete referrer passkey sign-in", res);
    }
  });

  app.get("/api/auth/passkey/referrer/list", rateLimitGuard, async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "private, no-store");
    try {
      const me = await opts.resolveIdentity(req);
      const session = await resolveReferrerSession(me);
      if (!session) return requireEmailCode(res);
      const credentials = await store.listPasskeyCredentials(session.alias);
      res.json({
        credentials: credentials.map(c => ({
          id: c.credentialId,
          deviceName: c.deviceName,
          createdAt: c.createdAt,
          lastUsedAt: c.lastUsedAt,
        })),
      });
    } catch (err) {
      handleRouteError(err, "list", "We could not load referrer passkeys", res);
    }
  });

  app.post("/api/auth/passkey/referrer/revoke", rateLimitGuard, async (req: Request, res: Response) => {
    try {
      const me = await opts.resolveIdentity(req);
      const session = await resolveReferrerSession(me);
      if (!session) return requireEmailCode(res);
      const credentialId = req.body?.credentialId;
      if (typeof credentialId !== "string" || !credentialId) {
        return res.status(400).json({ error: "Invalid credential id." });
      }
      const revoked = await store.deletePasskeyCredential(session.alias, credentialId);
      if (!revoked) return res.status(404).json({ error: "That passkey was not found. Reload your passkeys and try again." });
      passkeyEvent(req, "auth.passkey_revoked", "success", { userId: session.account.id });
      res.json({ revoked: true });
    } catch (err) {
      handleRouteError(err, "revoke", "We could not revoke referrer passkey", res);
    }
  });
}
