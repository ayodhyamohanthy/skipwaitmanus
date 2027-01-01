import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { and, desc, eq, gt, inArray, isNull, lt, sql } from "drizzle-orm";
import { workEmailOtpCodes, workEmailOtpRateLimits, workEmailOtpReceipts, workEmailOtpSends } from "../drizzle/schema";
import { getDb, isWorkEmailDomain } from "./db";
import { isHardBounceDelivery, sendTransactionalEmail } from "./emailDelivery";
import { sandboxEmailRecipientDomain, type SandboxEmailTransportConfig } from "./sandboxEmailTransport";
import { EMAIL_SIGN_IN_LINK_ENABLED, emailSignInLink } from "../shared/emailSignIn";
import { captureServerError } from "./sentry";
import { resolve4, resolveMx } from "node:dns/promises";

/** `seeker` names the plane that asked, so a D-406 sign-in link finishes on the right verify endpoint. `confirmCompany` sends the D-494 day-25 / renewal confirm email instead. `returnTo` is the validated same-site page the emailed sign-in link returns to (D-1101, REFER-signin-email-link-return). */
export type WorkEmailOtpDeliveryInput = { to: string; code: string; seeker?: boolean; confirmCompany?: string; returnTo?: string };
export type WorkEmailOtpSendResult = { sent: boolean; reason: "sent" | "not_configured" | "delivery_failed" | "rate_limited" | "invalid_email" | "invalid_domain"; retryAfterSeconds?: number };
/** The answer to a code check (P0-email-code-server, D-491). Only `ok` signs in; a rate-limited check is never a wrong code. */
export type OtpVerifyResult =
  | { status: "ok" }
  | { status: "wrong" }
  | { status: "rate_limited"; retryAfterSeconds: number }
  | { status: "locked"; retryAfterSeconds: number; lockedUntil: Date };
/** Which sign-in asked: seeker code (`s`), referrer work-email login (`r`), or a work-email code inside the portal (`w`). */
export type OtpSendPlane = "s" | "r" | "w";
/** One line per code email sent (D-491 (6)): no email address, code or link. `addressHash` is the OTP tables' own one-way fingerprint. */
export type OtpSendLine = { event: "otp_send"; plane: OtpSendPlane; latencyMs: number; outcome: "sent" | "not_configured" | "delivery_failed" | "suppressed"; requestId?: string; addressHash?: string };
/** What a report reads back for one send: no address, no code, no link. */
export type OtpSendRow = { id: number; event: string; plane: string; latencyMs: number; outcome: string; requestId: string | null; addressHash: string | null; createdAt: Date };
/** Writes one send line to the database so it can be queried (P0-email-code-server). Never throws: the record never changes the answer. */
export async function recordOtpSend(line: OtpSendLine): Promise<void> {
  try {
    const db = await getDb(); if (!db) return;
    await db.insert(workEmailOtpSends).values({
      event: line.event, plane: line.plane, latencyMs: Math.max(0, Math.round(line.latencyMs)), outcome: line.outcome,
      requestId: line.requestId ?? null, addressHash: line.addressHash ?? null,
    });
  } catch { /* a missed record never changes the answer */ }
}
/** Newest send lines first, for the report that closes the row. An absent database reads as no rows, never an error. */
export async function readOtpSendRows(options: { limit?: number } = {}): Promise<OtpSendRow[]> {
  const db = await getDb(); if (!db) return [];
  const limit = Math.min(Math.max(Math.floor(options.limit ?? 20), 1), 200);
  const rows = await db.select().from(workEmailOtpSends).orderBy(desc(workEmailOtpSends.createdAt)).limit(limit);
  return rows as OtpSendRow[];
}
const SLOW_SEND_MS = 5_000;
/** Writes the send line and reports a slow or failed send to Sentry with the same fields. */
export function reportOtpSend(line: OtpSendLine, sinks: { log?: (text: string) => void; capture?: (error: Error, context: Record<string, unknown>) => void; record?: (line: OtpSendLine) => void } = {}): void {
  const log = sinks.log ?? (text => console.info(text));
  const capture = sinks.capture ?? captureServerError;
  log(JSON.stringify(line));
  // P0-email-code-server: a line nobody can query is not observability. The console keeps the live tail; the row is what a report reads back.
  try { (sinks.record ?? (written => { void recordOtpSend(written); }))(line); } catch { /* the record never changes the answer */ }
  // An address that never receives mail (the demo reviewer accounts) is not a provider failure.
  if (line.outcome === "suppressed") return;
  if (line.outcome !== "sent") capture(new Error("Sign-in code email was not sent"), { ...line });
  else if (line.latencyMs > SLOW_SEND_MS) capture(new Error("Sign-in code email took longer than 5 seconds"), { ...line });
}
/** An address we could not read is no address: it gets no per-IP bucket, so unknown callers never share one limit. */
const knownIp = (ip: string | undefined): string | null => { const value = (ip ?? "").trim(); return value && value !== "unknown" ? value : null; };

import { workEmailStorageKeys } from "./workEmailKey";
import { OTP_LOCK_AFTER_FAILURES, OTP_LOCK_MS, OTP_RESEND_COOLDOWN_SECONDS, OtpLockedError } from "./otpPolicy";
export { OtpLockedError, OTP_RESEND_COOLDOWN_SECONDS, OTP_LOCK_AFTER_FAILURES, OTP_LOCK_MS } from "./otpPolicy";

// A whole IP (for example a shared office) is only locked by a much larger spray of failures.
const OTP_IP_LOCK_AFTER_FAILURES = 30;
export type WorkEmailOtpDependencies = {
  sendEmail?: (input: WorkEmailOtpDeliveryInput) => Promise<{ sent: boolean; reason: string; providerStatus?: number; requestId?: string }>;
  now?: () => number;
  logSend?: (line: OtpSendLine) => void;
  /** D-494: called when delivery to a work address hard-bounces or is suppressed, so that session goes stale at once. */
  onHardBounce?: (email: string) => Promise<void>;
  /** QA-sandbox-email-transport (D-516): server-controlled only; asks the sink's domain for an admitted fixed account. */
  sandboxTransport?: SandboxEmailTransportConfig;
};

const CODE_TTL_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 5;
const VERIFICATION_RECEIPT_MS = 10 * 60 * 1000;
const receiptHash = (value: string) => createHash("sha256").update(value).digest("hex");
const domainCache = new Map<string, { valid: boolean; until: number }>();
const reservedDomain = /(?:^|\.)(?:invalid|localhost|local|test|example)$/i;
export async function hasDeliverableMailDomain(domain: string): Promise<boolean> {
  const normalized = domain.trim().toLowerCase();
  if (!normalized || reservedDomain.test(normalized) || /^\[.*\]$/.test(normalized) || /^\d+(?:\.\d+){3}$/.test(normalized)) return false;
  const cached = domainCache.get(normalized); if (cached && cached.until > Date.now()) return cached.valid;
  let valid = false;
  try { valid = (await resolveMx(normalized)).some(row => row.exchange && row.priority >= 0); }
  catch { try { valid = (await resolve4(normalized)).length > 0; } catch { valid = false; } }
  domainCache.set(normalized, { valid, until: Date.now() + (valid ? 300_000 : 60_000) });
  return valid;
}
export function limiterKey(kind: string, value: string) { return `${kind}:${createHash("sha256").update(value).digest("hex")}`; }
export function isValidWorkEmailOtpEmail(value: string): boolean {
  return isValidOtpLoginEmail(value);
}

/**
 * Email shape gate for the OTP planes. Referrers are work-email-only; job seekers sign in with
 * personal email, so the seeker plane accepts consumer domains (FOUNDER-LOCKED login rule, Oct 16 2026).
 * Deliverability is still enforced on send by hasDeliverableMailDomain (MX/A lookup).
 */
export function isValidOtpLoginEmail(value: string, opts: { seeker?: boolean } = {}): boolean {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value) || value.length > 320) return false;
  if (opts.seeker) return true;
  return isWorkEmailDomain(value.slice(value.lastIndexOf("@") + 1).toLowerCase());
}
/**
 * D-100.otp-hmac: a six-digit code has a million values, so an unkeyed SHA-256 of `email:code`
 * is recoverable offline from one database row. The stored hash is HMAC-SHA256 under a server
 * key derived like `workEmailFingerprintSecret` (`server/workEmailKey.ts`) with its own
 * `work-email-otp:` prefix: `WORK_EMAIL_HMAC_KEY` when set, otherwise `JWT_SECRET`. Same 64-hex
 * width, so no migration. Rotating the key only voids codes in flight (each lives 10 minutes).
 */
export function otpCodeHashSecret(env: NodeJS.ProcessEnv = process.env): string {
  const configured = env.WORK_EMAIL_HMAC_KEY?.trim();
  return configured ? `work-email-otp:${configured}` : `work-email-otp-jwt:${env.JWT_SECRET?.trim() || "skipwait-local-development-secret"}`;
}
export function hashCode(email: string, code: string, secret: string = otpCodeHashSecret()): string {
  return createHmac("sha256", secret).update(`${email.toLowerCase()}:${code}`).digest("hex");
}
/** The pre-D-100 form, read only for rows created before OTP_HMAC_SINCE. */
function legacyHashCode(email: string, code: string): string { return createHash("sha256").update(`${email.toLowerCase()}:${code}`).digest("hex"); }
/**
 * Rows created before this instant may still hold the legacy SHA-256 form. Codes live
 * CODE_TTL_MS (10 minutes), so the legacy read dies on its own once this has passed; a later
 * row may delete it. Rows created at or after it must carry the HMAC.
 */
export const OTP_HMAC_SINCE = "2026-12-01T00:00:00.000Z";
const OTP_HMAC_SINCE_MS = Date.parse(OTP_HMAC_SINCE);
function sameHex(a: string, b: string): boolean {
  const left = Buffer.from(a, "utf8"), right = Buffer.from(b, "utf8");
  return left.length === right.length && timingSafeEqual(left, right);
}
function storedCodeMatches(row: { codeHash: string; createdAt: Date | string | null }, email: string, code: string): boolean {
  if (sameHex(row.codeHash, hashCode(email, code))) return true;
  const createdMs = row.createdAt == null ? Number.NaN : new Date(row.createdAt).getTime();
  return Number.isFinite(createdMs) && createdMs < OTP_HMAC_SINCE_MS && sameHex(row.codeHash, legacyHashCode(email, code));
}

type Limit = { key: string; windowMs: number; limit: number };
function fixedWindow(timestamp: number, windowMs: number) { return Math.floor(timestamp / windowMs) * windowMs; }
export async function consumeLimits(db: NonNullable<Awaited<ReturnType<typeof getDb>>>, limits: Limit[], timestamp: number) {
  return db.transaction(async tx => {
    await tx.delete(workEmailOtpRateLimits).where(lt(workEmailOtpRateLimits.expiresAt, new Date(timestamp)));
    for (const limit of limits) {
      const start = fixedWindow(timestamp, limit.windowMs);
      const inserted = await tx.execute(sql`INSERT IGNORE INTO workEmailOtpRateLimits (limiterKey, windowStart, hitCount, expiresAt) VALUES (${limit.key}, ${new Date(start)}, 1, ${new Date(start + limit.windowMs)})`);
      if (Number((inserted as unknown as Array<{ affectedRows?: number }>)[0]?.affectedRows ?? 0) === 1) continue;
      const incremented = await tx.update(workEmailOtpRateLimits).set({ hitCount: sql`${workEmailOtpRateLimits.hitCount} + 1` }).where(and(eq(workEmailOtpRateLimits.limiterKey, limit.key), eq(workEmailOtpRateLimits.windowStart, new Date(start)), lt(workEmailOtpRateLimits.hitCount, limit.limit)));
      if (Number(incremented[0]?.affectedRows ?? 0) !== 1) throw Object.assign(new Error("OTP_RATE_LIMITED"), { retryAfterSeconds: Math.max(1, Math.ceil((start + limit.windowMs - timestamp) / 1000)) });
    }
  });
}

/** Gives back one hit in each named window counted at `timestamp`; never below zero. */
export async function refundLimits(db: NonNullable<Awaited<ReturnType<typeof getDb>>>, limits: Limit[], timestamp: number) {
  for (const limit of limits) {
    const start = fixedWindow(timestamp, limit.windowMs);
    await db.update(workEmailOtpRateLimits).set({ hitCount: sql`${workEmailOtpRateLimits.hitCount} - 1` }).where(and(eq(workEmailOtpRateLimits.limiterKey, limit.key), eq(workEmailOtpRateLimits.windowStart, new Date(start)), gt(workEmailOtpRateLimits.hitCount, 0)));
  }
}

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;
// With no readable IP the pair key still holds (the email alone); the IP-wide key is left out.
const lockKeys = (email: string, ip: string) => ({ pair: limiterKey("vlock-pair", `${email}|${ip}`), ip: knownIp(ip) ? limiterKey("vlock-ip", ip) : null });
const failKeys = (email: string, ip: string) => ({ pair: limiterKey("vfail-pair", `${email}|${ip}`), ip: knownIp(ip) ? limiterKey("vfail-ip", ip) : null });

export async function activeLockUntil(db: Db, email: string, ip: string, timestamp: number): Promise<Date | null> {
  const keys = lockKeys(email, ip);
  const wanted = keys.ip ? sql`${keys.pair}, ${keys.ip}` : sql`${keys.pair}`;
  const result = await db.execute(sql`SELECT MAX(expiresAt) AS until FROM workEmailOtpRateLimits WHERE limiterKey IN (${wanted}) AND expiresAt > ${new Date(timestamp)}`);
  const row = (result as unknown as Array<Array<{ until: Date | string | null }>>)[0]?.[0];
  return row?.until ? new Date(row.until) : null;
}

/** Counts a wrong code against the (email, IP) pair and the IP; locks either once its threshold is reached. */
export async function recordVerifyFailure(db: Db, email: string, ip: string, timestamp: number) {
  const fails = failKeys(email, ip), locks = lockKeys(email, ip);
  await db.transaction(async tx => {
    const start = fixedWindow(timestamp, OTP_LOCK_MS);
    for (const [kind, threshold] of [["pair", OTP_LOCK_AFTER_FAILURES], ["ip", OTP_IP_LOCK_AFTER_FAILURES]] as const) {
      const failKey = fails[kind], lockKey = locks[kind];
      if (!failKey || !lockKey) continue;
      await tx.execute(sql`INSERT INTO workEmailOtpRateLimits (limiterKey, windowStart, hitCount, expiresAt) VALUES (${failKey}, ${new Date(start)}, 1, ${new Date(start + OTP_LOCK_MS)}) ON DUPLICATE KEY UPDATE hitCount = hitCount + 1`);
      const counted = await tx.execute(sql`SELECT hitCount FROM workEmailOtpRateLimits WHERE limiterKey = ${failKey} AND windowStart = ${new Date(start)} LIMIT 1`);
      const hits = Number((counted as unknown as Array<Array<{ hitCount: number }>>)[0]?.[0]?.hitCount ?? 0);
      if (hits >= threshold) await tx.execute(sql`INSERT IGNORE INTO workEmailOtpRateLimits (limiterKey, windowStart, hitCount, expiresAt) VALUES (${lockKey}, ${new Date(timestamp)}, 1, ${new Date(timestamp + OTP_LOCK_MS)})`);
    }
  });
}

export function createWorkEmailOtpService(dependencies: WorkEmailOtpDependencies = {}) {
  const now = dependencies.now ?? (() => Date.now());
  const sendEmail = dependencies.sendEmail;
  const logSend = dependencies.logSend ?? ((line: OtpSendLine) => reportOtpSend(line));
  async function checkCode(rawEmail: string, rawCode: string, context: { ip?: string; seeker?: boolean } = {}): Promise<OtpVerifyResult> {
    const email = rawEmail.trim().toLowerCase(), code = rawCode.trim();
    if (!isValidOtpLoginEmail(email, { seeker: context.seeker }) || !/^\d{6}$/.test(code)) return { status: "wrong" };
    const db = await getDb(); if (!db) return { status: "wrong" };
    const timestamp = now();
    const ip = knownIp(context.ip);
    const clientIp = ip ?? "unknown";
    const locked = (until: Date): OtpVerifyResult => ({ status: "locked", retryAfterSeconds: Math.max(1, Math.ceil((until.getTime() - timestamp) / 1000)), lockedUntil: until });
    const lockedUntil = await activeLockUntil(db, email, clientIp, timestamp);
    if (lockedUntil) return locked(lockedUntil);
    try {
      await consumeLimits(db, [
        ...(ip ? [{ key: limiterKey("verify-ip10m", ip), windowMs: 600_000, limit: 20 }] : []),
        { key: limiterKey("verify-email10m", email), windowMs: 600_000, limit: 10 },
      ], timestamp);
    } catch (error) {
      // Too many checks is not a wrong code: nothing is counted against the person.
      if (error instanceof Error && error.message === "OTP_RATE_LIMITED") return { status: "rate_limited", retryAfterSeconds: Math.max(1, (error as Error & { retryAfterSeconds?: number }).retryAfterSeconds ?? 1) };
      throw error;
    }
    const storage = workEmailStorageKeys(email).read;
    const accepted = await db.transaction(async tx => {
      // The last three live codes (three emails) are checked, each with its own attempts, so a slow first email still
      // works after a resend. Locking serializes correct and
      // wrong guesses, so one request signs in and counters never lose increments.
      const selected = await tx.execute(sql`SELECT id, codeHash, attempts, createdAt FROM workEmailOtpCodes WHERE email IN (${sql.join(storage.map(value => sql`${value}`), sql`, `)}) AND consumedAt IS NULL AND expiresAt > ${new Date(timestamp)} ORDER BY createdAt DESC, id DESC LIMIT 3 FOR UPDATE`);
      const first = (selected as unknown as Array<unknown>)[0];
      const rows = Array.isArray(first) ? (first as Array<{ id: number; codeHash: string; attempts: number; createdAt: Date | string | null }>) : [];
      const usable = rows.filter(row => Number(row.attempts) < MAX_ATTEMPTS);
      if (usable.length === 0) return false;
      if (!usable.some(row => storedCodeMatches(row, email, code))) {
        await tx.update(workEmailOtpCodes).set({ attempts: sql`${workEmailOtpCodes.attempts} + 1` }).where(and(inArray(workEmailOtpCodes.id, usable.map(row => row.id)), isNull(workEmailOtpCodes.consumedAt), lt(workEmailOtpCodes.attempts, MAX_ATTEMPTS)));
        return false;
      }
      // Signing in spends every live code for the address, so a code from a slow email is dead afterwards.
      const claimed = await tx.update(workEmailOtpCodes).set({ consumedAt: new Date(timestamp) }).where(and(inArray(workEmailOtpCodes.email, storage), isNull(workEmailOtpCodes.consumedAt)));
      return Number(claimed[0]?.affectedRows ?? 0) >= 1;
    });
    if (accepted) return { status: "ok" };
    // Fail-open: a counter error must never block a legitimate sign-in path.
    try { await recordVerifyFailure(db, email, clientIp, timestamp); } catch { /* counters are best effort */ }
    const nowLocked = await activeLockUntil(db, email, clientIp, timestamp).catch(() => null);
    return nowLocked ? locked(nowLocked) : { status: "wrong" };
  }
  return {
    async sendCode(rawEmail: string, context: { ip?: string; seeker?: boolean; plane?: OtpSendPlane; confirmCompany?: string; returnTo?: string } = {}): Promise<WorkEmailOtpSendResult> {
      const email = rawEmail.trim().toLowerCase();
      if (!isValidOtpLoginEmail(email, { seeker: context.seeker })) return { sent: false, reason: "invalid_email" };
      const domain = email.slice(email.lastIndexOf("@") + 1);
      // D-516: an admitted fixed sandbox account uses the derived sink's domain for the MX/A check; every
      // ordinary recipient keeps its own domain (reviewer mail still has no mail domain and never sends).
      const deliveryDomain = sandboxEmailRecipientDomain(email, dependencies.sandboxTransport) ?? domain;
      if (!(await hasDeliverableMailDomain(deliveryDomain))) return { sent: false, reason: "invalid_domain" };
      const db = await getDb(); if (!db) return { sent: false, reason: "not_configured" };
      if (!sendEmail) return { sent: false, reason: "not_configured" };
      const timestamp = now();
      const ip = knownIp(context.ip);
      // The address's own allowance and cooldown come back when the email is not sent; the IP and global counts stay spent.
      const perEmail: Limit[] = [
        { key: limiterKey("email10m", email), windowMs: 600_000, limit: 5 },
        { key: limiterKey("email30s", email), windowMs: OTP_RESEND_COOLDOWN_SECONDS * 1000, limit: 1 },
      ];
      const limits: Limit[] = [
        ...(ip ? [{ key: limiterKey("ip10m", ip), windowMs: 600_000, limit: 5 }] : []),
        // Seeker codes go to shared mailbox domains (gmail.com), so the per-domain cap would throttle everyone.
        context.seeker ? { key: limiterKey("seeker-global1h", "all"), windowMs: 3_600_000, limit: 500 } : { key: limiterKey("domain10m", domain), windowMs: 600_000, limit: 8 },
        { key: limiterKey("global1h", "all"), windowMs: 3_600_000, limit: context.seeker ? 700 : 200 },
        ...perEmail,
      ];
      try { await consumeLimits(db, limits, timestamp); } catch (error) {
        if (error instanceof Error && error.message === "OTP_RATE_LIMITED") return { sent: false, reason: "rate_limited", retryAfterSeconds: (error as Error & { retryAfterSeconds?: number }).retryAfterSeconds };
        throw error;
      }
      const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
      const startedAt = now();
      const delivery: { sent: boolean; reason: string; providerStatus?: number; requestId?: string } = await sendEmail({ to: email, code, ...(context.seeker ? { seeker: true } : {}), ...(context.confirmCompany ? { confirmCompany: context.confirmCompany } : {}), ...(context.returnTo ? { returnTo: context.returnTo } : {}) }).catch(() => ({ sent: false, reason: "delivery_failed" }));
      const outcome: OtpSendLine["outcome"] = delivery.sent ? "sent" : delivery.reason === "not_configured" ? "not_configured" : delivery.reason === "suppressed" ? "suppressed" : "delivery_failed";
      try {
        logSend({ event: "otp_send", plane: context.plane ?? (context.seeker ? "s" : "r"), latencyMs: Math.max(0, now() - startedAt), outcome, addressHash: workEmailStorageKeys(email).write, ...(delivery.requestId ? { requestId: delivery.requestId } : {}) });
      } catch { /* the send line never changes the answer */ }
      if (!delivery.sent) {
        try { await refundLimits(db, perEmail, timestamp); } catch { /* a missed refund only shortens the person's allowance */ }
        if (!context.seeker && isHardBounceDelivery({ sent: delivery.sent, reason: outcome === "suppressed" ? "suppressed" : "delivery_failed", ...(delivery.providerStatus === undefined ? {} : { providerStatus: delivery.providerStatus }) })) {
          try { await (dependencies.onHardBounce ?? (async () => undefined))(email); } catch { /* the send answer never changes on a bounce record */ }
        }
        return { sent: false, reason: outcome === "not_configured" ? "not_configured" : "delivery_failed" };
      }
      await db.insert(workEmailOtpCodes).values({ email: workEmailStorageKeys(email).write, codeHash: hashCode(email, code), expiresAt: new Date(now() + CODE_TTL_MS), attempts: 0, createdAt: new Date(now()) });
      return { sent: true, reason: "sent" };
    },
    checkCode,
    /** The yes/no form for callers that need no reason: a lock still throws OtpLockedError, as before. */
    async verifyCode(rawEmail: string, rawCode: string, context: { ip?: string; seeker?: boolean } = {}): Promise<boolean> {
      const result = await checkCode(rawEmail, rawCode, context);
      if (result.status === "locked") throw new OtpLockedError(result.lockedUntil, result.retryAfterSeconds);
      return result.status === "ok";
    },
    async issueEnrollmentReceipt(rawEmail: string, userId: number): Promise<{ receipt: string; expiresAt: Date }> {
      const email = rawEmail.trim().toLowerCase();
      if (!isValidWorkEmailOtpEmail(email) || !Number.isInteger(userId) || userId <= 0) throw new Error("Invalid OTP receipt scope");
      const db = await getDb(); if (!db) throw new Error("Database unavailable");
      const receipt = randomBytes(32).toString("base64url");
      const expiresAt = new Date(now() + VERIFICATION_RECEIPT_MS);
      await db.insert(workEmailOtpReceipts).values({ receiptHash: receiptHash(receipt), email: workEmailStorageKeys(email).write, userId, purpose: "work_email_enrollment", expiresAt });
      return { receipt, expiresAt };
    },
    async registerFailedAttempt(rawEmail: string, rawCode: string): Promise<void> {
      const email = rawEmail.trim().toLowerCase(), code = rawCode.trim();
      if (!isValidWorkEmailOtpEmail(email) || !/^\d{6}$/.test(code)) return;
      const db = await getDb(); if (!db) return;
      await db.update(workEmailOtpCodes).set({ attempts: sql`${workEmailOtpCodes.attempts} + 1` }).where(and(inArray(workEmailOtpCodes.email, workEmailStorageKeys(email).read), isNull(workEmailOtpCodes.consumedAt), gt(workEmailOtpCodes.expiresAt, new Date(now())), lt(workEmailOtpCodes.attempts, MAX_ATTEMPTS)));
    },

  };
}
/** The code email. The code leads the subject so lock-screen previews and the phone's code
 *  autofill (iOS AutoFill from Mail, Android suggestions) can offer it without opening the email. */
export function otpEmailMessage(code: string): { subject: string; text: string } {
  return {
    subject: `${code} is your skipwait.me verification code`,
    text: `Your skipwait.me verification code is ${code}. It expires in 10 minutes and works once.\n\nIf you did not request it, ignore this email - nothing changes.`,
  };
}

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[char] ?? char);

/** The origin the D-406 link points at: PUBLIC_BASE_URL when it is an http(s) origin, otherwise the canonical site. */
function signInLinkOrigin(): string {
  const configured = (process.env.PUBLIC_BASE_URL ?? "").trim();
  return /^https?:\/\/[^\s/]+\/?$/.test(configured) ? configured : "https://skipwait.me";
}

/**
 * D-406: the sign-in email. Switch off: exactly today's code email. Switch on: the sign-in subject (code first, for
 * lock-screen preview and phone autofill) plus a one-click link whose fragment holds the email and code; /sign-in
 * spends the code only when the person presses Sign in. The D-245 step-up keeps calling otpEmailMessage, no link.
 */
export function signInEmailMessage(input: WorkEmailOtpDeliveryInput, options: { enabled?: boolean; origin?: string } = {}): { subject: string; text: string; html?: string } {
  const base = otpEmailMessage(input.code);
  if (!(options.enabled ?? EMAIL_SIGN_IN_LINK_ENABLED)) return base;
  const link = emailSignInLink(options.origin ?? signInLinkOrigin(), { email: input.to, code: input.code, plane: input.seeker ? "s" : "r", ...(input.returnTo ? { returnTo: input.returnTo } : {}) });
  return {
    subject: `${input.code} is your skipwait.me sign-in code`,
    text: `Your skipwait.me sign-in code is ${input.code}. It expires in 10 minutes and works once.\n\nOr sign in with one click:\n${link}\n\nIf you did not request it, ignore this email - nothing changes.`,
    html: `<p>Your skipwait.me sign-in code is <strong style="font-size:20px;letter-spacing:3px">${input.code}</strong>.</p>`
      + `<p>Or sign in with one click as ${escapeHtml(input.to)}:</p>`
      + `<p><a href="${escapeHtml(link)}" style="display:inline-block;padding:10px 18px;background:#0a0a0a;color:#ffffff;border-radius:8px;text-decoration:none">Sign in to skipwait.me</a></p>`
      + `<p style="color:#555">The code and link expire in 10 minutes and work once. If you did not request this, ignore this email - nothing changes.</p>`,
  };
}
/**
 * D-494 day-25 / renewal confirm email: "Still at <Company>? Tap to confirm." It carries the same D-406 one-click
 * link (email, code and plane r in the fragment) plus the code, so tapping it or entering the code renews the
 * 30-day work-email window without asking the person to sign in again on this screen.
 */
export function workEmailConfirmMessage(to: string, code: string, company: string, options: { origin?: string } = {}): { subject: string; text: string; html?: string } {
  const companyName = company.trim() || "your company";
  const link = emailSignInLink(options.origin ?? signInLinkOrigin(), { email: to, code, plane: "r" });
  const subject = `Still at ${companyName}? Tap to confirm.`;
  return {
    subject,
    text: `Still at ${companyName}? Confirm your work email for skipwait.me.\n\nTap to confirm:\n${link}\n\nOr enter this code: ${code}\n\nThe link and code expire in 10 minutes and work once. If you have left ${companyName}, ignore this email.`,
    html: `<p>Still at ${escapeHtml(companyName)}? Confirm your work email for skipwait.me.</p>`
      + `<p><a href="${escapeHtml(link)}" style="display:inline-block;padding:10px 18px;background:#0a0a0a;color:#ffffff;border-radius:8px;text-decoration:none">Confirm you still work at ${escapeHtml(companyName)}</a></p>`
      + `<p>Or enter this code: <strong style="font-size:20px;letter-spacing:3px">${code}</strong></p>`
      + `<p style="color:#555">The link and code expire in 10 minutes and work once. If you have left ${escapeHtml(companyName)}, ignore this email.</p>`,
  };
}
export const workEmailOtpService = createWorkEmailOtpService({
  sendEmail: async input => sendTransactionalEmail({ to: input.to, ...(input.confirmCompany ? workEmailConfirmMessage(input.to, input.code, input.confirmCompany) : signInEmailMessage(input)) }),
  onHardBounce: async email => { try { const { recordWorkEmailBouncedByEmail } = await import("./db"); await recordWorkEmailBouncedByEmail(email); } catch { /* bounce recording never changes the send answer */ } },
});
