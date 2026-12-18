// VOUCH-backend routes (D-572, packet docs/plans/VOUCH-evidence.md):
//   GET/POST/DELETE /api/seeker/verified-employers...  (session-gated employer verification)
//   GET /api/company-referrals/:requestId/evidence      (the one referrer evidence read)
// Every route answers 404 while VOUCH_EVIDENCE_ENABLED is false, 401 signed out, uses the
// existing transactional email/limiter/store paths and never returns a raw work email back.
import { randomInt } from "node:crypto";
import type { Express, Request, Response } from "express";
import { z } from "zod";
import {
  VOUCH_EMPLOYER_CODE_PATH, VOUCH_EMPLOYERS_PATH, VOUCH_EMPLOYER_VERIFY_PATH,
  VOUCH_EVIDENCE_ENABLED, VOUCH_PAST_EMPLOYER_NOTE, VOUCH_VERIFICATION_MAX_RESENDS_PER_DAY,
  VOUCH_VERIFICATION_RESEND_COOLDOWN_SECONDS, vouchEvidenceResponseSchema,
  vouchEmployerNameSchema, vouchPastEmployerSchema, vouchWorkEmailSchema, type VouchEvidenceResponse,
} from "../shared/vouchEvidence";
import { sendTransactionalEmail, type TransactionalEmailInput, type TransactionalEmailResult } from "./emailDelivery";
import { setRetryAfter } from "./retryAfter";
import { getDb } from "./db";
import {
  consumeLimits, hasDeliverableMailDomain, limiterKey, refundLimits,
} from "./workEmailOtp";
import { createVouchEvidenceStore, VouchEvidenceStoreError, type VouchStoreErrorCode } from "./vouchEvidenceStore";
import { getVouchEvidence } from "./vouchEvidenceService";

type VouchStore = ReturnType<typeof createVouchEvidenceStore>;
export type VouchEmployerStore = Pick<VouchStore,
  "listVerifiedEmployers" | "createVerificationCode" | "consumeVerificationCode" | "removeVerifiedEmployer">;
export type VouchRateLimit = { key: string; windowMs: number; limit: number };
export type VouchIdentity = { account: { id: number } };

export type VouchEvidenceRouteDeps = {
  resolveIdentity: (req: Request) => Promise<VouchIdentity | undefined>;
  /** The server's resolved private-storage reader, used only for lazy brief generation. */
  storageGetBytes?: (key: string) => Promise<Buffer | Uint8Array | undefined>;
  now?: () => Date;
  getDb?: typeof getDb;
  store?: VouchEmployerStore;
  sendEmail?: (input: TransactionalEmailInput) => Promise<TransactionalEmailResult>;
  isDeliverableDomain?: (domain: string) => Promise<boolean>;
  consumeRateLimits?: (limits: VouchRateLimit[], timestamp: number) => Promise<void>;
  refundRateLimits?: (limits: VouchRateLimit[], timestamp: number) => Promise<void>;
  loadEvidence?: (userId: number, requestId: number) => Promise<VouchEvidenceResponse | null>;
};

const PRIVATE_NOT_AVAILABLE = "This private request is not available to your verified employee account.";
const STORE_ERROR_COPY: Record<VouchStoreErrorCode, string> = {
  invalid_input: "Check the details and try again.",
  code_invalid: "That code is not correct. Check the 6 digits and try again.",
  code_expired: "That code has expired. Send a new code.",
  code_locked: "Too many wrong codes. Send a new code.",
  employer_limit: "You can verify up to 5 employers. Remove one before adding another.",
  employer_not_found: "That verified employer was not found.",
  employer_invalid: "Choose up to 3 verified past employers.",
  temporarily_unavailable: "We could not save this right now. Try again.",
};

const employerCodeBodySchema = z.strictObject({
  companyName: vouchEmployerNameSchema,
  email: vouchWorkEmailSchema,
});
const employerVerifyBodySchema = z.strictObject({
  verificationId: z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/),
  code: z.string().regex(/^\d{6}$/),
});
// VOUCH-ui (merged PR #3274) parses these two replies with strict schemas: the list exposes only
// { id, companyName, emailDomain, verifiedAt } (never createdAt) and the code reply only { verificationId }.
const employerOptionResponseSchema = z.strictObject({
  id: z.number().int().min(1).max(2147483647),
  ...vouchPastEmployerSchema.shape,
});
const employerListResponseSchema = z.strictObject({ employers: z.array(employerOptionResponseSchema) });
const verificationCodeResponseSchema = z.strictObject({ verificationId: z.string().min(1).max(128) });

function fieldMessage(error: z.ZodError, fallback: string): string {
  const message = error.issues[0]?.message ?? "";
  if (!message || /^(Invalid input|Too small|Too big|Invalid string)/i.test(message)) return fallback;
  return message;
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

/** The verification email: the code leads the subject, the exact honest note names what a code proves. */
export function vouchEmployerCodeEmail(input: { to: string; companyName: string; emailDomain: string; code: string }): TransactionalEmailInput {
  const text = [
    `Your SkipWait verification code is ${input.code}.`,
    `Enter it in SkipWait to confirm control of an email address at ${input.emailDomain} for ${input.companyName}. The code expires in 10 minutes and works once.`,
    VOUCH_PAST_EMPLOYER_NOTE,
  ].join("\n\n");
  const html = `<p>Your SkipWait verification code is <strong>${escapeHtml(input.code)}</strong>.</p>`
    + `<p>Enter it in SkipWait to confirm control of an email address at ${escapeHtml(input.emailDomain)} for ${escapeHtml(input.companyName)}. The code expires in 10 minutes and works once.</p>`
    + `<p>${escapeHtml(VOUCH_PAST_EMPLOYER_NOTE)}</p>`;
  return { to: input.to, subject: `Your SkipWait verification code: ${input.code}`, text, html };
}

function rateLimitRetryAfter(error: unknown): number | null {
  if (error instanceof Error && error.message === "OTP_RATE_LIMITED") {
    const value = (error as Error & { retryAfterSeconds?: unknown }).retryAfterSeconds;
    return typeof value === "number" && Number.isFinite(value) ? value : 1;
  }
  return null;
}

function respondStoreError(res: Response, error: unknown, fallback: string): Response {
  if (error instanceof VouchEvidenceStoreError) {
    return res.status(error.status).json({ error: STORE_ERROR_COPY[error.code] });
  }
  return res.status(503).json({ error: fallback });
}

export function registerVouchEvidenceRoutes(app: Express, deps: VouchEvidenceRouteDeps): void {
  const database = async () => {
    const db = await (deps.getDb ?? getDb)();
    if (!db) throw new Error("Database unavailable");
    return db;
  };
  const resolveStore = async (): Promise<VouchEmployerStore> => {
    if (deps.store) return deps.store;
    const db = await database();
    return createVouchEvidenceStore(db, deps.now ? { clock: deps.now } : {});
  };
  const consumeRateLimits = deps.consumeRateLimits
    ?? (async (limits: VouchRateLimit[], timestamp: number) => { await consumeLimits(await database(), limits, timestamp); });
  const refundRateLimits = deps.refundRateLimits
    ?? (async (limits: VouchRateLimit[], timestamp: number) => { await refundLimits(await database(), limits, timestamp); });

  // GET /api/company-referrals/:requestId/evidence (D-572 §3.6)
  app.get("/api/company-referrals/:requestId/evidence", async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    if (!VOUCH_EVIDENCE_ENABLED) return res.status(404).json({ error: "Not found" });
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in with your work email to review this request" });
      const requestId = Number(req.params.requestId);
      if (!Number.isInteger(requestId) || requestId <= 0) return res.status(404).json({ error: PRIVATE_NOT_AVAILABLE });
      const load = deps.loadEvidence ?? ((userId: number, id: number) => getVouchEvidence(userId, id, {
        ...(deps.storageGetBytes ? { storageGetBytes: deps.storageGetBytes } : {}),
      }));
      const evidence = await load(identity.account.id, requestId);
      if (!evidence) return res.status(404).json({ error: PRIVATE_NOT_AVAILABLE });
      return res.json(vouchEvidenceResponseSchema.parse(evidence));
    } catch {
      return res.status(500).json({ error: "We could not load the evidence" });
    }
  });

  // GET /api/seeker/verified-employers (D-572 §3.2)
  app.get(VOUCH_EMPLOYERS_PATH, async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    if (!VOUCH_EVIDENCE_ENABLED) return res.status(404).json({ error: "Not found" });
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to manage your verified employers" });
      const store = await resolveStore();
      const employers = (await store.listVerifiedEmployers({ userId: identity.account.id })).map(({ id, companyName, emailDomain, verifiedAt }) => ({ id, companyName, emailDomain, verifiedAt }));
      return res.json(employerListResponseSchema.parse({ employers }));
    } catch (error) {
      return respondStoreError(res, error, "We could not load your verified employers");
    }
  });

  // POST /api/seeker/verified-employers/code (D-572 §3.2): one 6-digit code through the existing email path.
  app.post(VOUCH_EMPLOYER_CODE_PATH, async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    if (!VOUCH_EVIDENCE_ENABLED) return res.status(404).json({ error: "Not found" });
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to manage your verified employers" });
      const parsed = employerCodeBodySchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: fieldMessage(parsed.error, "Enter the company name and your work email at that company.") });
      }
      const { companyName, email } = parsed.data;
      const emailDomain = email.slice(email.lastIndexOf("@") + 1);
      const deliverable = await (deps.isDeliverableDomain ?? hasDeliverableMailDomain)(emailDomain);
      if (!deliverable) {
        return res.status(400).json({ error: "We could not reach a mail server for that work email address. Check it and try again." });
      }
      const timestamp = (deps.now?.() ?? new Date()).getTime();
      const hourlyUser: VouchRateLimit = { key: limiterKey("vouch-employer-user1h", String(identity.account.id)), windowMs: 3_600_000, limit: 10 };
      const cooldown: VouchRateLimit = { key: limiterKey("vouch-employer-email30s", email), windowMs: VOUCH_VERIFICATION_RESEND_COOLDOWN_SECONDS * 1000, limit: 1 };
      const dailyEmail: VouchRateLimit = { key: limiterKey("vouch-employer-email1d", email), windowMs: 86_400_000, limit: VOUCH_VERIFICATION_MAX_RESENDS_PER_DAY };
      try {
        await consumeRateLimits([hourlyUser, cooldown, dailyEmail], timestamp);
      } catch (error) {
        const retryAfter = rateLimitRetryAfter(error);
        if (retryAfter !== null) {
          const seconds = setRetryAfter(res, retryAfter);
          return res.status(429).json({ error: "Too many code requests. Try again in a minute.", retryAfterSeconds: seconds });
        }
        throw error;
      }
      const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
      const store = await resolveStore();
      const created = await store.createVerificationCode({ userId: identity.account.id, companyName, email, code });
      const delivery = await (deps.sendEmail ?? sendTransactionalEmail)(vouchEmployerCodeEmail({ to: email, companyName, emailDomain, code }));
      if (!delivery.sent) {
        try { await refundRateLimits([cooldown, dailyEmail], timestamp); } catch { /* a missed refund only shortens the cooldown */ }
        return res.status(503).json({ error: "We could not send the code email. Try again." });
      }
      return res.json(verificationCodeResponseSchema.parse({ verificationId: created.verificationId }));
    } catch (error) {
      return respondStoreError(res, error, "We could not send a code right now. Try again.");
    }
  });

  // POST /api/seeker/verified-employers/verify (D-572 §3.2): consumes the code once and saves domain + date only.
  app.post(VOUCH_EMPLOYER_VERIFY_PATH, async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    if (!VOUCH_EVIDENCE_ENABLED) return res.status(404).json({ error: "Not found" });
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to manage your verified employers" });
      const parsed = employerVerifyBodySchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ error: "Enter the 6-digit code we emailed you." });
      const store = await resolveStore();
      const employer = await store.consumeVerificationCode({
        userId: identity.account.id, verificationId: parsed.data.verificationId, code: parsed.data.code,
      });
      return res.json({ employer });
    } catch (error) {
      return respondStoreError(res, error, "We could not verify that code right now. Try again.");
    }
  });

  // DELETE /api/seeker/verified-employers/:employerId (D-572 §3.2): owner-scoped; snapshots already sent stay.
  app.delete(`${VOUCH_EMPLOYERS_PATH}/:employerId`, async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    if (!VOUCH_EVIDENCE_ENABLED) return res.status(404).json({ error: "Not found" });
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to manage your verified employers" });
      const employerId = Number(req.params.employerId);
      if (!Number.isInteger(employerId) || employerId <= 0) return res.status(404).json({ error: STORE_ERROR_COPY.employer_not_found });
      const store = await resolveStore();
      await store.removeVerifiedEmployer({ userId: identity.account.id, employerId });
      return res.json({ removed: true, id: employerId });
    } catch (error) {
      return respondStoreError(res, error, "We could not remove that verified employer right now. Try again.");
    }
  });
}
