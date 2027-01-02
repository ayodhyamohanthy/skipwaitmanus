import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import type { Express, Request, Response } from "express";
import { and, eq } from "drizzle-orm";
import { COOKIE_NAME } from "@shared/const";
import { employerAccounts, profiles, users } from "../../drizzle/schema";
import { ensureQaEmployerFixtureGrant, QA_FIXTURE_COMPANY_NAME } from "../employerQaFixture";
import * as db from "../db";
import { getSessionCookieOptions } from "./cookies";
import { sdk, SESSION_ACCESS_TTL_MS } from "./sdk";
import { requestIp } from "./passwordLimits";
import { recordAuthEvent } from "../authEvents";
import { suspensionSignInNotice } from "../suspensionSignInNotice";

/**
 * Reviewer sign-in (founder-approved Oct 22 2026, for the Razorpay website review and our own QA).
 * The public login stays code-only. This route is OFF unless REVIEWER_LOGIN_ENABLED=true, accepts only the
 * fixed demo emails below, checks a scrypt hash held in a secret, and issues an ordinary session for a demo
 * account that has no real data. The admin demo account exists only where REVIEWER_ALLOW_ADMIN=true and its
 * REVIEWER_ADMIN_PASSWORD_HASH was derived by a protected reset from the owner's REVIEWER_ADMIN_PASSWORD secret
 * (D-542, owner Dec 17 2026); without that hash it refuses like any other wrong password. The admin demo is the
 * fixed admin@reviewer.skipwait.me identity, never the founder and never a company authority (D-400).
 */
export const REVIEWER_DOMAIN = "reviewer.skipwait.me";
export type ReviewerRole = "seeker" | "referrer" | "employer" | "admin" | "suspended";
const ACCOUNTS: Record<ReviewerRole, { email: string; hashEnv: string; landing: string }> = {
  seeker: { email: `seeker@${REVIEWER_DOMAIN}`, hashEnv: "REVIEWER_SEEKER_PASSWORD_HASH", landing: "/plans" },
  referrer: { email: `referrer@${REVIEWER_DOMAIN}`, hashEnv: "REVIEWER_REFERRER_PASSWORD_HASH", landing: "/referrer-home" },
  employer: { email: `employer@${REVIEWER_DOMAIN}`, hashEnv: "REVIEWER_EMPLOYER_PASSWORD_HASH", landing: "/employer" },
  admin: { email: `admin@${REVIEWER_DOMAIN}`, hashEnv: "REVIEWER_ADMIN_PASSWORD_HASH", landing: "/admin" },
  // NO-SHOW-ban (D-1141): a demo identity that is suspended on purpose and can never hold a session.
  // Its only job is to let the real-device pass prove the suspension notice is on the sign-in screen.
  suspended: { email: `suspended@${REVIEWER_DOMAIN}`, hashEnv: "REVIEWER_SUSPENDED_PASSWORD_HASH", landing: "/" },
};

export function hashReviewerPassword(password: string) {
  const salt = randomBytes(16).toString("hex");
  return `scrypt$${salt}$${scryptSync(password, salt, 32).toString("hex")}`;
}
export function verifyReviewerPassword(password: string, stored: string | undefined) {
  const [scheme, salt, hash] = (stored ?? "").split("$");
  // Always do the same work so timing does not reveal which emails exist.
  const expected = Buffer.from(scheme === "scrypt" && hash ? hash : "0".repeat(64), "hex");
  const actual = scryptSync(password, salt || "unset-salt", expected.length || 32);
  return scheme === "scrypt" && !!hash && actual.length === expected.length && timingSafeEqual(actual, expected);
}

const WINDOW_MS = 15 * 60_000;
/**
 * BUG-5755: several live QA jobs sign the fixed demo accounts in at once (signed-in live QA, a11y, network and the
 * real-device matrix), and a correct password is not a try to stop. The budget counts failed attempts only, so a
 * burst of legitimate sign-ins no longer locks the demo seeker out of its own QA run; wrong passwords still hit it.
 */
function createLimiter(max: number) {
  const hits = new Map<string, number[]>();
  const recent = (key: string, now: number) => (hits.get(key) ?? []).filter(t => now - t < WINDOW_MS);
  return {
    exhausted: (key: string, now: number) => recent(key, now).length >= max,
    recordFailure: (key: string, now: number) => {
      const list = recent(key, now);
      list.push(now);
      hits.set(key, list);
      if (hits.size > 5000) hits.clear();
    },
  };
}

type Provisioned = { account: { id: number; openId: string; name: string | null } } | { suspendedUserId: number };

async function provision(role: ReviewerRole, email: string): Promise<Provisioned | undefined> {
  const openId = `reviewer_${role}`;
  const account = await db.resolveLoginIdentity({ provider: "reviewer", subject: email, openId, email, emailVerified: true, name: `Demo ${role}`, loginMethod: "reviewer_password" });
  // A suspended demo account gets no session, but the door tells it why (D-1141): the password was
  // already checked, so the reader is the holder of this account, and the notice is the consequence.
  if (account.suspended) return { suspendedUserId: account.id };
  const handle = await db.getDb(); if (!handle) throw new Error("Database unavailable");
  if (role === "referrer") await db.saveVerifiedWorkEmail(account.id, email).catch(async () => {
    await handle.insert(profiles).values({ userId: account.id, accountType: "referrer", company: REVIEWER_DOMAIN, workEmailDomain: REVIEWER_DOMAIN, workEmailVerifiedAt: new Date(), isOnboarded: true }).onDuplicateKeyUpdate({ set: { accountType: "referrer", company: REVIEWER_DOMAIN, workEmailDomain: REVIEWER_DOMAIN, workEmailVerifiedAt: new Date(), isOnboarded: true } });
  });
  else if (role === "employer") {
    await handle.insert(profiles).values({ userId: account.id, accountType: "employer", isOnboarded: true }).onDuplicateKeyUpdate({ set: { accountType: "employer", isOnboarded: true } });
    const existing = (await handle.select({ id: employerAccounts.id }).from(employerAccounts).where(eq(employerAccounts.userId, account.id)).limit(1))[0];
    if (!existing) await handle.insert(employerAccounts).values({ userId: account.id, companyName: QA_FIXTURE_COMPANY_NAME, billingEmail: email, approvalStatus: "approved", approvedAt: new Date() });
    // QA-FIXTURE-employer-claimed-item (2 Jan 2027): the reviewer employer holds one marked starter pack so a
    // served-bytes check can claim a talent item. Idempotent, refuses any account that is not this reviewer
    // employer, and never blocks the sign-in: a fixture that cannot be granted is a QA problem, not a door.
    await ensureQaEmployerFixtureGrant(handle, { userId: account.id, email }).catch(error => {
      console.warn("[ReviewerLogin] QA employer fixture grant skipped", error instanceof Error ? error.message : "unknown");
    });
  } else if (role === "seeker") {
    await handle.insert(profiles).values({ userId: account.id, accountType: "job_seeker", isOnboarded: true }).onDuplicateKeyUpdate({ set: { accountType: "job_seeker", isOnboarded: true } });
  } else if (role === "admin") {
    await handle.update(users).set({ role: "admin" }).where(and(eq(users.id, account.id), eq(users.openId, account.openId)));
  }
  return { account };
}

/** A Group Plan link the reviewer was sent is the only landing followed; every other value keeps the role's own. */
const GROUP_LINK_PREFIX = "/groups/";
export function reviewerLanding(role: ReviewerRole, returnTo: unknown): string {
  const landing = ACCOUNTS[role].landing;
  if (typeof returnTo !== "string" || returnTo.length === 0 || returnTo.length > 512) return landing;
  if (!returnTo.startsWith(GROUP_LINK_PREFIX) || returnTo.includes("\\") || returnTo.includes("..") || /\s/.test(returnTo)) return landing;
  return returnTo;
}

export function registerReviewerLoginRoutes(app: Express) {
  const perIp = createLimiter(15), perEmail = createLimiter(8);
  app.post("/api/auth/reviewer/sign-in", async (req: Request, res: Response) => {
    if (process.env.REVIEWER_LOGIN_ENABLED !== "true") return res.status(404).json({ error: "Not found" });
    const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
    const password = typeof req.body?.password === "string" ? req.body.password : "";
    const now = Date.now();
    // The visitor's own address (P0-email-code-server, D-491 (2)); an unreadable one is held by the per-email limit only.
    const ip = requestIp(req);
    const emailKey = email.slice(0, 320);
    // BUG-5755: only a failed attempt spends the limit; a successful QA sign-in is not a try to stop.
    const fail = () => {
      perEmail.recordFailure(emailKey, now);
      if (ip !== "unknown") perIp.recordFailure(ip, now);
      return res.status(401).json({ error: "Email or password is not right." });
    };
    // ADMIN-activity-log (D-393): every demo sign-in and attempt is logged like any other, never the password.
    const event = (outcome: "success" | "failure" | "denied", extra: { reason?: "rate_limited" | "wrong_password" | "unavailable" | "suspended"; userId?: number } = {}) => void recordAuthEvent(req, { action: "auth.reviewer_sign_in", outcome, email, method: "reviewer", plane: "reviewer", ...extra });
    if ((ip !== "unknown" && perIp.exhausted(ip, now)) || perEmail.exhausted(emailKey, now)) { event("denied", { reason: "rate_limited" }); res.set("Retry-After", "900"); return res.status(429).json({ error: "Too many tries. Wait 15 minutes." }); }
    if (!password || password.length > 256) { event("failure", { reason: "wrong_password" }); return fail(); }
    const role = (Object.keys(ACCOUNTS) as ReviewerRole[]).find(r => ACCOUNTS[r].email === email && (r !== "admin" || process.env.REVIEWER_ALLOW_ADMIN === "true"));
    const ok = verifyReviewerPassword(password, role ? process.env[ACCOUNTS[role].hashEnv] : undefined);
    if (!role || !ok) { console.warn("[ReviewerLogin] rejected sign-in"); event("failure", { reason: "wrong_password" }); return fail(); }
    try {
      const provisioned = await provision(role, email);
      if (!provisioned) { event("failure", { reason: "unavailable" }); return fail(); }
      if ("suspendedUserId" in provisioned) {
        event("denied", { reason: "suspended", userId: provisioned.suspendedUserId });
        const notice = await suspensionSignInNotice(provisioned.suspendedUserId).catch(() => null);
        return res.status(403).json({ error: notice?.message ?? "We could not sign in." });
      }
      const account = provisioned.account;
      // D-057 §0 item 3: the founder-approved demo referrer (off unless REVIEWER_LOGIN_ENABLED) keeps a code-session claim; no other role gets it.
      const token = await sdk.createSessionToken(account.openId, { name: account.name ?? email, ...(role === "referrer" ? { amr: "work_email_otp" as const } : {}) });
      res.cookie(COOKIE_NAME, token, { ...getSessionCookieOptions(req), maxAge: SESSION_ACCESS_TTL_MS });
      console.info("[ReviewerLogin] signed in", { role });
      event("success", { userId: account.id });
      // A reviewer arriving from a Group Plan quote keeps that link instead of losing it on /plans.
      res.json({ signedIn: true, role, redirectTo: reviewerLanding(role, req.body?.returnTo) });
    } catch (error) {
      console.error("[ReviewerLogin] failed", error instanceof Error ? error.message : error);
      event("failure", { reason: "unavailable" });
      res.status(500).json({ error: "We could not sign in." });
    }
  });
}
