/**
 * DEVICE-SIGNIN-passkeys (owner, Oct 26): native passkey sign-in for seekers.
 *
 * Seekers with an account can add a device passkey and later sign in with the
 * browser's own saved-credential experience (WebAuthn conditional UI / autofill).
 * This is an additional first-class seeker method next to the social providers
 * and the email code - the owner directed the device-saved sign-in experience
 * (phonemsg-01M5RPGP3EDRHSPE2RKGPYVA9H, phonemsg-01M5SPCCW1C49HTKRJXBNF57TT,
 * phonemsg-01M5VG0DPC6QSD5VQGPTGW9AH7). Referrers stay work-email code only
 * (D-030/D-057; D-209 (4)(a) default: no referrer passkey).
 *
 * Flag: in-code constant PASSKEY_SIGNIN_ENABLED (true since the D-408 seeker release; false is the rollback). One method at a
 * time; no silent global enable.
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
import { COOKIE_NAME } from "@shared/const";
import * as db from "../db";
import * as store from "./passkeyStore";
import { getSessionCookieOptions } from "./cookies";
import { sdk, SESSION_ACCESS_TTL_MS } from "./sdk";
import { requestIp } from "./passwordLimits";
import { isServerSentryActive } from "../sentry";
import { recordAuthEvent, reduceUserAgent, type AuthReason } from "../authEvents";

// D-408 (1) seeker release: on with the owner present for the real phone and
// laptop check (D-415 (4)(d), (5)). Rollback: set false (rollback.yml); seekers
// keep every other sign-in method and referrer openIds stay refused either way.
const PASSKEY_SIGNIN_ENABLED = true;

function passkeySignInOn() {
  // Test-mode rule: tests may set the env either way to cover the live value
  // and the rollback; production reads only the in-code constant above.
  if (process.env.NODE_ENV === "test" && process.env.PASSKEY_SIGNIN_ENABLED !== undefined) {
    return process.env.PASSKEY_SIGNIN_ENABLED === "true";
  }
  return PASSKEY_SIGNIN_ENABLED;
}

const RP_NAME = "skipwait.me";
const rpID = () => process.env.PASSKEY_RP_ID ?? "skipwait.me";
const expectedOrigin = () => process.env.PASSKEY_ORIGIN ?? "https://skipwait.me";
const CHALLENGE_TTL_MS = 5 * 60 * 1000;

type ResolveIdentity = (req: Request) => Promise<{ account: { id?: number; openId: string; email: string | null; name: string | null; loginMethod: string | null } } | null | undefined>;

function isReferrerOpenId(openId: string) {
  return openId.startsWith("workemail_");
}

async function isReferrerAccount(openId: string): Promise<boolean> {
  if (isReferrerOpenId(openId)) return true;
  const user = await db.getUserByOpenId(openId);
  if (!user) return false;
  if (user.id) {
    const verified = await db.getVerifiedWorkEmailAccess(user.id);
    if (verified) return true;
  }
  return false;
}

/** D-437 (3): a name the person recognises in their passkey list ("iPhone · Safari"), from the browser's own user agent. */
export function passkeyDeviceName(userAgent: string | undefined): string | null {
  const { browser, os, device } = reduceUserAgent(userAgent);
  const ua = userAgent ?? "";
  const place = /iPad/.test(ua) ? "iPad" : /iPhone|iPod/.test(ua) ? "iPhone" : os === "macOS" ? "Mac" : os === "Android" ? (device === "tablet" ? "Android tablet" : "Android phone")
    : os === "Windows" ? "Windows PC" : os === "ChromeOS" ? "Chromebook" : os === "Linux" ? "Linux computer" : null;
  if (!place) return browser === "Other" ? null : browser;
  return browser === "Other" ? place : `${place} · ${browser}`;
}

// In-memory rate limiting per client IP and per action (60-second window). D-437 (4) any user, any location:
// mobile carriers put thousands of people behind one address, so each action has its own generous allowance;
// the WebAuthn signature check, not the limit, is what stops guessing.
const ipCallCounts = new Map<string, { count: number; windowStart: number }>();
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 60;

const RATE_LIMIT_PRUNE_AT = 10_000;

/** Drop windows that have ended, so the map stays bounded however many addresses call. */
function pruneRateLimits(nowMs: number) {
  for (const [ip, entry] of Array.from(ipCallCounts)) {
    if (nowMs - entry.windowStart > RATE_LIMIT_WINDOW_MS) ipCallCounts.delete(ip);
  }
}

export function checkPasskeyRateLimit(ip: string, nowMs = Date.now()): boolean {
  if (ipCallCounts.size >= RATE_LIMIT_PRUNE_AT) pruneRateLimits(nowMs);
  const current = ipCallCounts.get(ip);
  if (!current || nowMs - current.windowStart > RATE_LIMIT_WINDOW_MS) {
    ipCallCounts.set(ip, { count: 1, windowStart: nowMs });
    return true;
  }
  if (current.count >= RATE_LIMIT_MAX_REQUESTS) {
    return false;
  }
  current.count += 1;
  return true;
}

export function resetPasskeyRateLimits() {
  ipCallCounts.clear();
}

export function passkeyRateLimitEntriesForTests(): number {
  return ipCallCounts.size;
}

function handleRouteError(err: unknown, route: string, userMessage: string, res: Response) {
  if (isServerSentryActive()) {
    Sentry.captureException(err, { tags: { route: `passkey_${route}` } });
  }
  console.error(`[passkey] ${route} error:`, err instanceof Error ? err.message : String(err));
  res.status(500).json({ error: userMessage });
}

export function registerPasskeyLoginRoutes(app: Express, opts: { resolveIdentity: ResolveIdentity }) {
  app.get("/api/auth/passkey/availability", (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.json({ enabled: passkeySignInOn() });
  });
  const disabled = (_req: Request, res: Response) => res.status(404).json({ error: "Not found" });
  if (!passkeySignInOn()) {
    app.post("/api/auth/passkey/register/options", disabled);
    app.post("/api/auth/passkey/register/verify", disabled);
    app.post("/api/auth/passkey/login/options", disabled);
    app.post("/api/auth/passkey/login/verify", disabled);
    app.get("/api/auth/passkey/list", disabled);
    app.post("/api/auth/passkey/revoke", disabled);
    return;
  }

  // ADMIN-activity-log (D-393): passkey sign-ins, additions and removals in the admin log; never a credential or challenge.
  const passkeyEvent = (req: Request, action: "auth.passkey_sign_in" | "auth.passkey_registered" | "auth.passkey_revoked", outcome: "success" | "failure" | "denied", extra: { reason?: AuthReason; userId?: number } = {}) =>
    void recordAuthEvent(req, { action, outcome, method: "passkey", plane: "seeker", ...extra });

  const rateLimitGuard = (req: Request, res: Response, next: () => void) => {
    // The visitor's own address (P0-email-code-server, D-491 (2)); an unreadable one gets no shared bucket.
    const clientIp = requestIp(req);
    if (clientIp !== "unknown" && !checkPasskeyRateLimit(`${req.path}|${clientIp}`)) {
      if (req.path === "/api/auth/passkey/login/verify") passkeyEvent(req, "auth.passkey_sign_in", "denied", { reason: "rate_limited" });
      res.status(429).json({ error: "Too many requests from this network. Wait a minute and try again." });
      return;
    }
    next();
  };

  app.post("/api/auth/passkey/register/options", rateLimitGuard, async (req: Request, res: Response) => {
    try {
      const me = await opts.resolveIdentity(req);
      if (!me?.account?.openId || (await isReferrerAccount(me.account.openId))) {
        return res.status(403).json({ error: "Sign in first to add a passkey." });
      }
      const existing = await store.listPasskeyCredentials(me.account.openId);
      const options = await generateRegistrationOptions({
        rpName: RP_NAME,
        rpID: rpID(),
        userName: me.account.email ?? me.account.openId,
        userDisplayName: me.account.name ?? me.account.email ?? undefined,
        attestationType: "none",
        excludeCredentials: existing.map(c => ({ id: c.credentialId, transports: c.transports ?? undefined })),
        authenticatorSelection: { residentKey: "preferred", userVerification: "preferred" },
      });
      await store.savePasskeyChallenge(me.account.openId, options.challenge, "registration", new Date(Date.now() + CHALLENGE_TTL_MS));
      res.json(options);
    } catch (err) {
      handleRouteError(err, "register_options", "We could not start passkey setup", res);
    }
  });

  app.post("/api/auth/passkey/register/verify", rateLimitGuard, async (req: Request, res: Response) => {
    try {
      const me = await opts.resolveIdentity(req);
      if (!me?.account?.openId || (await isReferrerAccount(me.account.openId))) {
        return res.status(403).json({ error: "Sign in first to add a passkey." });
      }
      const challenge = await store.consumePasskeyChallenge(me.account.openId, "registration");
      if (!challenge) return res.status(400).json({ error: "Passkey setup expired. Try again." });
      const verification = await verifyRegistrationResponse({
        response: req.body,
        expectedChallenge: challenge,
        expectedOrigin: expectedOrigin(),
        expectedRPID: rpID(),
      });
      if (!verification.verified || !verification.registrationInfo) {
        passkeyEvent(req, "auth.passkey_registered", "failure", { reason: "passkey_rejected", userId: me.account.id });
        return res.status(400).json({ error: "That passkey could not be verified. Try again." });
      }
      const { credential } = verification.registrationInfo;
      await store.insertPasskeyCredential({
        openId: me.account.openId,
        credentialId: credential.id,
        publicKey: Buffer.from(credential.publicKey).toString("base64url"),
        counter: credential.counter,
        transports: Array.isArray(req.body?.response?.transports) ? req.body.response.transports.join(",") : null,
        deviceName: typeof req.body?.deviceName === "string" && req.body.deviceName.trim() ? req.body.deviceName.slice(0, 120) : passkeyDeviceName(req.get("user-agent")),
      });
      passkeyEvent(req, "auth.passkey_registered", "success", { userId: me.account.id });
      res.json({ registered: true });
    } catch (err) {
      handleRouteError(err, "register_verify", "We could not finish passkey setup", res);
    }
  });

  app.post("/api/auth/passkey/login/options", rateLimitGuard, async (_req: Request, res: Response) => {
    try {
      // Conditional UI: discoverable credentials only - the browser offers
      // the passkeys saved for skipwait.me on this device.
      const options = await generateAuthenticationOptions({
        rpID: rpID(),
        userVerification: "preferred",
        allowCredentials: [],
      });
      const ceremonyId = await store.savePasskeyChallenge(null, options.challenge, "login", new Date(Date.now() + CHALLENGE_TTL_MS));
      res.json({ ...options, ceremonyId });
    } catch (err) {
      handleRouteError(err, "login_options", "We could not start passkey sign-in", res);
    }
  });

  app.post("/api/auth/passkey/login/verify", rateLimitGuard, async (req: Request, res: Response) => {
    try {
      const credentialId = req.body?.id;
      if (typeof credentialId !== "string" || !credentialId) {
        return res.status(400).json({ error: "That sign-in could not be verified. Try again." });
      }
      const stored = await store.getPasskeyCredentialByCredentialId(credentialId);
      if (!stored || (await isReferrerAccount(stored.openId))) {
        passkeyEvent(req, "auth.passkey_sign_in", "failure", { reason: stored ? "not_allowed" : "unknown_account" });
        return res.status(400).json({ error: "That sign-in could not be verified. Try again." });
      }
      const ceremony = z.number().int().positive().safe().safeParse(req.body?.ceremonyId);
      if (!ceremony.success) return res.status(400).json({ error: "Sign-in expired. Try again." });
      const ceremonyId = ceremony.data;
      // G1: read the ceremony without consuming it. Ids are sequential, so
      // consuming before the assertion verifies would let anyone with a passkey
      // cancel other people's sign-ins.
      const pending = await store.readPasskeyLoginChallenge(ceremonyId);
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
      // Only a verified assertion consumes the ceremony, and only the one caller
      // whose single-row delete wins goes on: a replay or a concurrent second use
      // of the same challenge gets nothing.
      if (!(await store.commitPasskeyChallenge(null, "login", pending.id, pending.challenge))) {
        return res.status(400).json({ error: "Sign-in expired. Try again." });
      }
      await store.bumpPasskeyCounter(stored.id, verification.authenticationInfo.newCounter);
      // The credential is bound to an existing account at registration, so
      // sign-in only resolves that account - no identity provisioning.
      const account = await db.getUserByOpenId(stored.openId);
      if (!account || (await isReferrerAccount(account.openId))) {
        return res.status(400).json({ error: "That sign-in could not be verified. Try again." });
      }
      if (account.suspended) { passkeyEvent(req, "auth.passkey_sign_in", "denied", { reason: "suspended", userId: account.id }); return res.status(403).json({ error: "We could not complete sign-in." }); }
      const token = await sdk.createSessionToken(stored.openId, { name: account.name ?? undefined, authTime: Math.floor(Date.now() / 1000) });
      res.cookie(COOKIE_NAME, token, { ...getSessionCookieOptions(req), maxAge: SESSION_ACCESS_TTL_MS });
      passkeyEvent(req, "auth.passkey_sign_in", "success", { userId: account.id });
      res.json({ signedIn: true, role: account.role });
    } catch (err) {
      handleRouteError(err, "login_verify", "We could not complete passkey sign-in", res);
    }
  });

  app.get("/api/auth/passkey/list", rateLimitGuard, async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "private, no-store");
    try {
      const me = await opts.resolveIdentity(req);
      if (!me?.account?.openId || (await isReferrerAccount(me.account.openId))) {
        return res.status(403).json({ error: "Sign in first to view passkeys." });
      }
      const credentials = await store.listPasskeyCredentials(me.account.openId);
      res.json({
        credentials: credentials.map(c => ({
          id: c.credentialId,
          deviceName: c.deviceName,
          createdAt: c.createdAt,
          lastUsedAt: c.lastUsedAt,
        })),
      });
    } catch (err) {
      handleRouteError(err, "list", "We could not load passkeys", res);
    }
  });

  app.post("/api/auth/passkey/revoke", rateLimitGuard, async (req: Request, res: Response) => {
    try {
      const me = await opts.resolveIdentity(req);
      if (!me?.account?.openId || (await isReferrerAccount(me.account.openId))) {
        return res.status(403).json({ error: "Sign in first to manage passkeys." });
      }
      const credentialId = req.body?.credentialId;
      if (typeof credentialId !== "string" || !credentialId) {
        return res.status(400).json({ error: "Invalid credential id." });
      }
      const revoked = await store.deletePasskeyCredential(me.account.openId, credentialId);
      if (!revoked) return res.status(404).json({ error: "That passkey was not found. Reload your passkeys and try again." });
      passkeyEvent(req, "auth.passkey_revoked", "success", { userId: me.account.id });
      res.json({ revoked: true });
    } catch (err) {
      handleRouteError(err, "revoke", "We could not revoke passkey", res);
    }
  });
}
