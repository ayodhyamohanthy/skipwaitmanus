import { COOKIE_NAME } from "@shared/const";
import { parse as parseCookieHeader } from "cookie";
import type { Express, Request, Response } from "express";
import { randomUUID } from "node:crypto";
import * as db from "../db";
import { getSessionCookieOptions } from "./cookies";
import { sdk, SessionReadUnavailableError, SESSION_ACCESS_TTL_MS, type SessionPayload } from "./sdk";
import { captureServerError } from "../sentry";
import { revokeReferrerStepUpsForSessionToken } from "../referrerStepUp";

/**
 * Local development authentication.
 *
 * Production skipwait.me authenticates through WorkOS AuthKit (SDK JWT
 * bearer token plus the app session cookie). When this repo runs with no
 * provider keys configured (fresh clone, offline demo, CI), there is no
 * production authority to verify a session against.
 *
 * These routes provide an equivalent server-local session built on the same
 * `app_session_id` JWT the WorkOS/OTP callbacks use. They are registered
 * ONLY when WorkOS keys are absent, and they never grant admin role or touch
 * real identity providers.
 */

export type DevEmailAddress = { id: string; emailAddress: string; verification: { status: "verified" | "unverified" } };

export type DevIdentity = {
  account: { id: number; openId: string; role?: "user" | "admin"; name: string | null; email: string | null; loginMethod: string | null };
  primaryEmail: DevEmailAddress | null;
  emailAddresses: DevEmailAddress[];
  /** D-057 / D-408: copied only from this request's verified app-session credential. */
  sessionAmr?: SessionPayload["amr"];
  /** Exact authenticated alias, before the account lookup returns its canonical openId. */
  sessionOpenId?: string;
  /** D-057-session-gate §0b.2: `workos:<sid>` or `app:<ssid>`, from the verified credential only. */
  sessionKey?: string;
  /** D-140 / D-382: Unix epoch seconds of interactive authentication; undefined when legacy or absent. */
  authTime?: number;
};

function readSessionToken(req: Request): string | undefined {
  const parsed = parseCookieHeader(req.headers.cookie ?? "");
  const cookies = new Map(Object.entries(parsed));
  const cookieToken = cookies.get(COOKIE_NAME);
  if (cookieToken) return cookieToken;
  const authHeader = req.headers.authorization;
  if (typeof authHeader === "string" && authHeader.startsWith("Bearer ")) return authHeader.slice(7);
  return undefined;
}

function emailField(email: string | null): DevEmailAddress | null {
  return email ? { id: `dev-email-${email}`, emailAddress: email, verification: { status: "verified" } } : null;
}

type MemoryAccount = NonNullable<Awaited<ReturnType<typeof db.getUserByOpenId>>> & { name: string | null; email: string | null };

// When no DATABASE_URL is configured the db layer degrades to no-ops. Dev
// sessions then live in this process-local store so the signed-in experience
// still works for local development. Nothing here persists or leaves the box.
const memoryAccounts = new Map<string, MemoryAccount>();

async function databaseAvailable(): Promise<boolean> {
  return Boolean(await db.getDb());
}

async function upsertDevUser(input: { openId: string; name: string; email: string | null; loginMethod: string }): Promise<MemoryAccount | undefined> {
  if (await databaseAvailable()) {
    await db.upsertUser({ ...input, lastSignedIn: new Date() });
    return (await db.getUserByOpenId(input.openId)) as MemoryAccount | undefined;
  }
  const existing = memoryAccounts.get(input.openId);
  const account: MemoryAccount = existing
    ? { ...existing, name: input.name, email: input.email, lastSignedIn: new Date() }
    : { id: memoryAccounts.size + 1, openId: input.openId, canonicalPersonId: null, name: input.name, email: input.email, loginMethod: input.loginMethod, role: db.resolveSyncedUserRole({ openId: input.openId, email: input.email, loginMethod: input.loginMethod }), suspended: false, chargebeeCustomerId: null, sessionsValidAfter: new Date(), createdAt: new Date(), updatedAt: new Date(), lastSignedIn: new Date() };
  memoryAccounts.set(input.openId, account);
  return account;
}

// AUTH-session-read-transient-503 (#7693): requests whose session could not be checked because a durable read failed.
// They still resolve as no identity, so nothing is authorized; the tRPC context and the REST response guard below
// read this mark, so a protected or would-be-401 answer is a retryable 503 instead of "signed out".
const sessionReadUnavailable = new WeakSet<Request>();
export function sessionReadWasUnavailable(req: Request): boolean { return sessionReadUnavailable.has(req); }

// AUTH-rest-session-unavailable-503 (#7986): the REST answer for the same condition. The message is the existing tRPC
// 503 line (pinned equal in sessionReadTransient.test.ts), with the same code and a retryable flag.
export const REST_UNCHECKED_SESSION_MESSAGE = "We could not check your sign-in just now. Please try again.";
export const REST_UNCHECKED_SESSION_BODY = { error: REST_UNCHECKED_SESSION_MESSAGE, code: "SERVICE_UNAVAILABLE", retryable: true } as const;

/**
 * AUTH-rest-session-unavailable-503 (#7986): every REST route answers `if (!identity) return res.status(401)` when a
 * session is absent, and a route cannot tell that apart from "the session read itself could not be checked". This one
 * guard sits in front of the REST routes and rewrites exactly that 401, as it is sent, to a retryable 503 with the
 * neutral line, Retry-After and no-store. Genuine signed-out answers are untouched, and nothing is authorized.
 */
export function answerUncheckedSessionOnRest(app: Express): void {
  app.use((req: Request, res: Response, next) => {
    const setStatus = res.status.bind(res);
    const sendJson = res.json.bind(res);
    const send = res.send.bind(res);
    let unchecked = false;
    let replacing = false;
    const replaceBody = () => {
      replacing = true;
      try { return sendJson({ ...REST_UNCHECKED_SESSION_BODY }); }
      finally { replacing = false; }
    };
    res.status = ((statusCode: number) => {
      if (statusCode === 401 && sessionReadWasUnavailable(req)) {
        unchecked = true;
        res.setHeader("Retry-After", "1");
        res.setHeader("Cache-Control", "no-store");
        return setStatus(503);
      }
      return setStatus(statusCode);
    }) as Response["status"];
    res.json = ((body: unknown) => (unchecked ? replaceBody() : sendJson(body))) as Response["json"];
    res.send = ((body: unknown) => {
      if (!unchecked) return send(body);
      if (replacing) return send(body);
      return replaceBody();
    }) as Response["send"];
    next();
  });
}

export async function resolveDevIdentity(req: Request): Promise<DevIdentity | undefined> {
  try {
    const session = await sdk.verifySessionStrict(readSessionToken(req));
    if (!session) return undefined;
    let account = (await db.getUserByOpenId(session.openId).catch(() => { throw new SessionReadUnavailableError(); })) as MemoryAccount | undefined;
    if (!account && !(await databaseAvailable())) account = memoryAccounts.get(session.openId);
    if (!account) return undefined;
    // Suspension choke point: every per-request identity (dev sessions, the
    // WorkOS cookie fallback, tRPC createContext, and the private-route
    // resolveIdentity wrapper) ends here, so a suspended account resolves as
    // signed out everywhere with zero extra queries — the row is already in
    // hand. Returning undefined maps to the routes' existing 401 handling.
    if (account.suspended) return undefined;
    const primaryEmail = emailField(account.email);
    // D-057: the session's own claim and key, copied from the verified cookie only (never the openId or subject).
    const sessionKey = session.sid ? `workos:${session.sid}` : session.ssid ? `app:${session.ssid}` : undefined;
    return {
      account,
      primaryEmail,
      emailAddresses: primaryEmail ? [primaryEmail] : [],
      sessionOpenId: session.credentialOpenId ?? session.openId,
      ...(session.amr ? { sessionAmr: session.amr } : {}),
      ...(sessionKey ? { sessionKey } : {}),
      ...(session.authTime ? { authTime: session.authTime } : {}),
    };
  } catch (error) {
    if (error instanceof SessionReadUnavailableError) sessionReadUnavailable.add(req);
    return undefined;
  }
}

export function registerDevAuthRoutes(app: Express) {
  app.get("/api/dev-auth/session", async (req: Request, res: Response) => {
    const identity = await resolveDevIdentity(req);
    if (!identity) {
      res.json({ signedIn: false });
      return;
    }
    res.json({ signedIn: true, account: { id: identity.account.id, name: identity.account.name, email: identity.account.email, role: identity.account.role } });
  });

  app.post("/api/dev-auth/login", async (req: Request, res: Response) => {
    const existing = await resolveDevIdentity(req);
    if (existing) {
      res.json({ signedIn: true, account: { id: existing.account.id, name: existing.account.name, email: existing.account.email, role: existing.account.role } });
      return;
    }
    const body = (typeof req.body === "object" && req.body !== null ? req.body : {}) as { name?: unknown; email?: unknown };
    const name = typeof body.name === "string" && body.name.trim() ? body.name.trim().slice(0, 120) : "Dev User";
    const email = typeof body.email === "string" && body.email.trim() ? body.email.trim().slice(0, 320) : null;
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: "Provide a valid email address" });
      return;
    }
    const openId = `dev_${randomUUID().replace(/-/g, "")}`.slice(0, 64);
    // `dev`: no identity provider vouches for this session, so recording a
    // provider name here would misrepresent how it was created.
    const account = await upsertDevUser({ openId, name, email, loginMethod: "dev" });
    if (!account) {
      res.status(500).json({ error: "Dev session could not be created" });
      return;
    }
    try {
      const sessionToken = await sdk.createSessionToken(openId, { name });
      res.cookie(COOKIE_NAME, sessionToken, { ...getSessionCookieOptions(req), maxAge: SESSION_ACCESS_TTL_MS });
      res.json({ signedIn: true, account: { id: account.id, name: account.name, email: account.email, role: account.role } });
    } catch {
      // Without a database the account lookup inside createSessionToken rejects
      // (ACCOUNT_NOT_ACTIVE). An unhandled rejection here used to kill the process.
      res.status(503).json({ error: "Dev session could not be created. Is DATABASE_URL set?" });
    }
  });

  app.post("/api/dev-auth/logout", async (req: Request, res: Response) => {
    try {
      const token = readSessionToken(req);
      // D-057 continuity step 7: end this selected session's pending proof and
      // continuity intents before the app chain receipt makes the cookie unusable.
      await revokeReferrerStepUpsForSessionToken(token);
      await sdk.revokeSession(token);
      res.clearCookie(COOKIE_NAME, getSessionCookieOptions(req));
      res.json({ signedIn: false });
    } catch {
      captureServerError(new Error("SIGN_OUT_FAILED"), { route: "/api/dev-auth/logout", code: "sign_out_failed" });
      res.status(503).json({ error: "Sign-out could not be completed. Please try again.", code: "sign_out_failed" });
    }
  });
}
