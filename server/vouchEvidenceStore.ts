// VOUCH-storage store (D-572, migration 0173): the owner-scoped persistence boundary for
// verified past employers, one-use email verification codes, send-time past-employer
// snapshots and the optional consented AI brief. Raw work email addresses live only inside a
// pending verification-code row and are deleted when the code is consumed or expires. Every
// employer and code query is scoped to the signed-in user; snapshots and briefs are scoped to
// their referral request and never expose a raw resume, job text, email or name.
import { randomUUID, timingSafeEqual } from "node:crypto";
import { and, desc, eq, gt, gte, inArray, isNull, lt, lte, or, sql } from "drizzle-orm";
import { z } from "zod";
import {
  askEvidenceBriefs, askPastEmployers, referralRequests, seekerEmployerVerificationCodes,
  seekerVerifiedEmployers, users,
} from "../drizzle/schema";
import { isCorporateEmailDomain } from "../shared/const";
import type { getDb } from "./db";

export type VouchEvidenceDb = NonNullable<Awaited<ReturnType<typeof getDb>>>;
export type VouchEvidenceTx = Parameters<Parameters<VouchEvidenceDb["transaction"]>[0]>[0];
export type VouchEvidenceStoreDeps = { clock?: () => Date };

export const VOUCH_CODE_TTL_MINUTES = 10;
export const VOUCH_CODE_MAX_ATTEMPTS = 5;
export const VOUCH_MAX_VERIFIED_EMPLOYERS = 5;
export const VOUCH_MAX_PAST_EMPLOYERS = 3;
export const VOUCH_BRIEF_MAX_ATTEMPTS = 3;
export const VOUCH_BRIEF_CLAIM_STALE_MS = 2 * 60 * 1000;

export type VouchStoreErrorCode =
  | "invalid_input"
  | "code_invalid"
  | "code_expired"
  | "code_locked"
  | "employer_limit"
  | "employer_not_found"
  | "employer_invalid"
  | "temporarily_unavailable";

const STATUS_BY_CODE: Record<VouchStoreErrorCode, number> = {
  invalid_input: 400,
  code_invalid: 400,
  code_expired: 410,
  code_locked: 429,
  employer_limit: 409,
  employer_not_found: 404,
  employer_invalid: 400,
  temporarily_unavailable: 503,
};

export class VouchEvidenceStoreError extends Error {
  readonly code: VouchStoreErrorCode;
  readonly status: number;
  constructor(code: VouchStoreErrorCode) {
    super(code);
    this.name = "VouchEvidenceStoreError";
    this.code = code;
    this.status = STATUS_BY_CODE[code];
  }
}

export type VouchVerifiedEmployer = {
  id: number;
  companyName: string;
  emailDomain: string;
  verifiedAt: string;
  createdAt: string;
};
export type VouchPastEmployer = { companyName: string; emailDomain: string; verifiedAt: string };
export type VouchAiBrief = {
  matched: Array<{ requirement: string; evidence: string }>;
  gaps: string[];
};
export type VouchAiBriefView =
  | { state: "not_requested" }
  | { state: "pending" }
  | { state: "ready"; brief: VouchAiBrief }
  | { state: "unavailable" };
export type VouchBriefRecord = {
  referralRequestId: number;
  state: "pending" | "ready" | "unavailable";
  brief: VouchAiBrief | null;
  attempts: number;
  createdAt: string;
  updatedAt: string;
};
export type VouchBriefClaim = { claimed: boolean; view: VouchAiBriefView; attempts: number };
export type VouchBriefUpdate = { updated: boolean; view: VouchAiBriefView };

function fail(code: VouchStoreErrorCode): never {
  throw new VouchEvidenceStoreError(code);
}

function sameHex(left: string, right: string): boolean {
  const a = Buffer.from(left, "utf8");
  const b = Buffer.from(right, "utf8");
  return a.length > 0 && a.length === b.length && timingSafeEqual(a, b);
}

const idSchema = z.number().int().min(1).max(2_147_483_647);
const appDateSchema = z.date().refine(value => Number.isFinite(value.getTime()), "Invalid application time");
const dateLikeSchema = z.union([z.date(), z.string()]).transform((value, context) => {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) {
    context.addIssue({ code: "custom", message: "Invalid timestamp" });
    return new Date(Number.NaN);
  }
  return date;
});
const CONTROL_OR_MARKUP = /[\u0000-\u001F\u007F-\u009F<>]/;
const employerNameSchema = z.string().transform(value => value.trim())
  .pipe(z.string().min(1).max(160).refine(value => !CONTROL_OR_MARKUP.test(value), "Plain text only"));
const DOMAIN_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const normalizeDomain = (value: string): string => value.trim().toLowerCase().replace(/\.$/, "");
function isValidEmployerDomain(value: string): boolean {
  const host = normalizeDomain(value);
  if (!host || host.length > 255 || !isCorporateEmailDomain(host)) return false;
  const labels = host.split(".");
  if (labels.length < 2 || !labels.every(label => DOMAIN_LABEL.test(label))) return false;
  return /^[a-z]{2,}$/.test(labels[labels.length - 1] ?? "");
}
const domainSchema = z.string().transform(normalizeDomain)
  .pipe(z.string().min(1).max(255).refine(isValidEmployerDomain, "Work email domain required"));
const EMAIL_SHAPE = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const workEmailSchema = z.string().transform(value => value.trim().toLowerCase())
  .pipe(z.string().min(3).max(320).refine(value => {
    if (!EMAIL_SHAPE.test(value)) return false;
    const at = value.lastIndexOf("@");
    return at > 0 && at <= 64 && isValidEmployerDomain(value.slice(at + 1));
  }, "Work email required"));
const codeSchema = z.string().regex(/^\d{6}$/);
const verificationIdSchema = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);

const briefMatchedSchema = z.strictObject({
  requirement: z.string().trim().min(1).max(160),
  evidence: z.string().trim().min(1).max(240),
});
const briefSchema = z.strictObject({
  matched: z.array(briefMatchedSchema).max(3),
  gaps: z.array(z.string().trim().min(1).max(160)).max(4),
}).refine(value => value.matched.length + value.gaps.length >= 1, "At least one item is required");

const createCodeInput = z.strictObject({
  userId: idSchema, companyName: employerNameSchema, email: workEmailSchema, code: codeSchema,
});
const consumeCodeInput = z.strictObject({
  userId: idSchema, verificationId: verificationIdSchema, code: codeSchema,
});
const upsertEmployerInput = z.strictObject({ userId: idSchema, companyName: employerNameSchema, emailDomain: domainSchema });
const listEmployersInput = z.strictObject({ userId: idSchema });
const removeEmployerInput = z.strictObject({ userId: idSchema, employerId: idSchema });
const employerIdsSchema = z.array(idSchema).max(VOUCH_MAX_PAST_EMPLOYERS)
  .refine(ids => new Set(ids).size === ids.length, "Employer ids must be unique");
const snapshotInput = z.strictObject({
  userId: idSchema, referralRequestId: idSchema, employerIds: employerIdsSchema, now: appDateSchema,
});
const snapshotPublicInput = z.strictObject({
  userId: idSchema, referralRequestId: idSchema, employerIds: employerIdsSchema,
});
const readPastInput = z.strictObject({ referralRequestId: idSchema });
const createBriefInput = z.strictObject({ referralRequestId: idSchema, now: appDateSchema });
const createBriefPublicInput = z.strictObject({ referralRequestId: idSchema });
const requestInput = z.strictObject({ referralRequestId: idSchema });
const updateBriefInput = z.discriminatedUnion("state", [
  z.strictObject({ referralRequestId: idSchema, state: z.literal("ready"), brief: briefSchema }),
  z.strictObject({ referralRequestId: idSchema, state: z.literal("unavailable") }),
]);

const verifiedEmployerRowSchema = z.object({
  id: idSchema, companyName: z.string(), emailDomain: z.string(), verifiedAt: dateLikeSchema, createdAt: dateLikeSchema,
});
const pastEmployerRowSchema = z.object({
  companyName: z.string(), emailDomain: z.string(), verifiedAt: dateLikeSchema,
});
const briefRowSchema = z.object({
  referralRequestId: idSchema, state: z.enum(["pending", "ready", "unavailable"]),
  briefJson: z.string().nullable(), attempts: z.number().int().min(0).max(VOUCH_BRIEF_MAX_ATTEMPTS),
  createdAt: dateLikeSchema, updatedAt: dateLikeSchema,
});

type EmployerLike = { id: number; companyName: string; emailDomain: string; verifiedAt: Date | string; createdAt: Date | string };
type PastEmployerLike = { companyName: string; emailDomain: string; verifiedAt: Date | string };

function parseInput<S extends z.ZodType>(schema: S, value: unknown): z.output<S> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) fail("invalid_input");
  return parsed.data;
}

async function sanitized<T>(run: () => Promise<T>): Promise<T> {
  try { return await run(); }
  catch (error) {
    if (error instanceof VouchEvidenceStoreError) throw error;
    // Never expose the driver error, its message or its parameters.
    fail("temporarily_unavailable");
  }
}

function toDate(value: Date | string): Date {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) fail("temporarily_unavailable");
  return date;
}

function employerView(row: EmployerLike): VouchVerifiedEmployer {
  const parsed = verifiedEmployerRowSchema.parse(row);
  return {
    id: parsed.id, companyName: parsed.companyName, emailDomain: parsed.emailDomain,
    verifiedAt: toDate(parsed.verifiedAt).toISOString(), createdAt: toDate(parsed.createdAt).toISOString(),
  };
}

function pastEmployerView(row: PastEmployerLike): VouchPastEmployer {
  const parsed = pastEmployerRowSchema.parse(row);
  return {
    companyName: parsed.companyName, emailDomain: parsed.emailDomain,
    verifiedAt: toDate(parsed.verifiedAt).toISOString(),
  };
}

function briefViewFromRow(row: typeof askEvidenceBriefs.$inferSelect): VouchAiBriefView {
  if (row.state === "pending") return { state: "pending" };
  if (row.state !== "ready" || row.briefJson === null) return { state: "unavailable" };
  try {
    const parsed = briefSchema.safeParse(JSON.parse(row.briefJson));
    return parsed.success ? { state: "ready", brief: parsed.data } : { state: "unavailable" };
  } catch {
    return { state: "unavailable" };
  }
}

function briefRecordFromRow(row: typeof askEvidenceBriefs.$inferSelect): VouchBriefRecord {
  const parsed = briefRowSchema.parse({
    referralRequestId: row.referralRequestId, state: row.state, briefJson: row.briefJson,
    attempts: Number(row.attempts), createdAt: row.createdAt, updatedAt: row.updatedAt,
  });
  let brief: VouchAiBrief | null = null;
  if (parsed.state === "ready" && parsed.briefJson !== null) {
    try {
      const decoded = briefSchema.safeParse(JSON.parse(parsed.briefJson));
      brief = decoded.success ? decoded.data : null;
    } catch { brief = null; }
  }
  return {
    referralRequestId: parsed.referralRequestId, state: parsed.state, brief, attempts: parsed.attempts,
    createdAt: toDate(parsed.createdAt).toISOString(), updatedAt: toDate(parsed.updatedAt).toISOString(),
  };
}

async function keyedCodeHash(email: string, code: string): Promise<string> {
  // Reuse the D-100 keyed work-email OTP hash (WORK_EMAIL_HMAC_KEY, else JWT_SECRET prefix);
  // loaded lazily so importing this store from a request-creation transaction has no module cycle.
  const { hashCode } = await import("./workEmailOtp");
  return hashCode(email, code);
}

async function upsertVerifiedEmployerTx(
  tx: VouchEvidenceTx,
  input: { userId: number; companyName: string; emailDomain: string },
  now: Date,
): Promise<EmployerLike> {
  const owner = await tx.select({ id: users.id }).from(users).where(eq(users.id, input.userId)).limit(1).for("update");
  if (!owner[0]) fail("invalid_input");
  const existing = await tx.select().from(seekerVerifiedEmployers)
    .where(and(eq(seekerVerifiedEmployers.userId, input.userId), eq(seekerVerifiedEmployers.emailDomain, input.emailDomain)))
    .limit(1).for("update");
  if (existing[0]) {
    await tx.update(seekerVerifiedEmployers).set({ companyName: input.companyName, verifiedAt: now })
      .where(and(eq(seekerVerifiedEmployers.id, existing[0].id), eq(seekerVerifiedEmployers.userId, input.userId)));
    return { ...existing[0], companyName: input.companyName, verifiedAt: now };
  }
  const current = await tx.select({ id: seekerVerifiedEmployers.id }).from(seekerVerifiedEmployers)
    .where(eq(seekerVerifiedEmployers.userId, input.userId)).limit(VOUCH_MAX_VERIFIED_EMPLOYERS + 1);
  if (current.length >= VOUCH_MAX_VERIFIED_EMPLOYERS) fail("employer_limit");
  const inserted = await tx.insert(seekerVerifiedEmployers).values({
    userId: input.userId, companyName: input.companyName, emailDomain: input.emailDomain,
    verifiedAt: now, createdAt: now,
  });
  const id = Number(inserted[0]?.insertId);
  if (!Number.isInteger(id) || id <= 0) fail("temporarily_unavailable");
  return {
    id, companyName: input.companyName, emailDomain: input.emailDomain, verifiedAt: now, createdAt: now,
  };
}

/** Send-time snapshot helper for the request-creation transaction (owns its caller's tx). */
export async function snapshotPastEmployersTx(tx: VouchEvidenceTx, raw: unknown): Promise<VouchPastEmployer[]> {
  return sanitized(async () => {
    const input = parseInput(snapshotInput, raw);
    const request = await tx.select({ id: referralRequests.id }).from(referralRequests)
      .where(eq(referralRequests.id, input.referralRequestId)).limit(1);
    if (!request[0]) fail("invalid_input");
    if (input.employerIds.length === 0) return [];
    const rows = await tx.select().from(seekerVerifiedEmployers).where(and(
      eq(seekerVerifiedEmployers.userId, input.userId),
      inArray(seekerVerifiedEmployers.id, input.employerIds),
    )).limit(VOUCH_MAX_PAST_EMPLOYERS + 1);
    if (rows.length !== input.employerIds.length) fail("employer_invalid");
    const byId = new Map(rows.map(row => [Number(row.id), row]));
    const ordered = input.employerIds.map(id => byId.get(id) ?? fail("employer_invalid"));
    const domains = new Set(ordered.map(row => row.emailDomain));
    if (domains.size !== ordered.length) fail("invalid_input");
    const snapshots = ordered.map(row => pastEmployerView(row));
    await tx.insert(askPastEmployers).values(ordered.map((row, position) => ({
      referralRequestId: input.referralRequestId,
      companyName: row.companyName,
      emailDomain: row.emailDomain,
      verifiedAt: toDate(row.verifiedAt),
      position,
      createdAt: input.now,
    })));
    return snapshots;
  });
}

/** Creates the pending AI-brief row for a consented send inside the caller's transaction. */
export async function createPendingBriefTx(tx: VouchEvidenceTx, raw: unknown): Promise<VouchBriefRecord> {
  return sanitized(async () => {
    const input = parseInput(createBriefInput, raw);
    const request = await tx.select({ id: referralRequests.id }).from(referralRequests)
      .where(eq(referralRequests.id, input.referralRequestId)).limit(1);
    if (!request[0]) fail("invalid_input");
    const existing = await tx.select().from(askEvidenceBriefs)
      .where(eq(askEvidenceBriefs.referralRequestId, input.referralRequestId)).limit(1).for("update");
    if (existing[0]) return briefRecordFromRow(existing[0]);
    await tx.insert(askEvidenceBriefs).values({
      referralRequestId: input.referralRequestId, state: "pending", briefJson: null,
      attempts: 0, createdAt: input.now, updatedAt: input.now,
    });
    return {
      referralRequestId: input.referralRequestId, state: "pending", brief: null, attempts: 0,
      createdAt: input.now.toISOString(), updatedAt: input.now.toISOString(),
    };
  });
}

export function createVouchEvidenceStore(db: VouchEvidenceDb, deps: VouchEvidenceStoreDeps = {}) {
  const clock = (): Date => {
    const value = deps.clock ? deps.clock() : new Date();
    if (!Number.isFinite(value.getTime())) fail("temporarily_unavailable");
    return value;
  };

  async function readBriefView(referralRequestId: number): Promise<VouchAiBriefView> {
    const rows = await db.select().from(askEvidenceBriefs)
      .where(eq(askEvidenceBriefs.referralRequestId, referralRequestId)).limit(1);
    return rows[0] ? briefViewFromRow(rows[0]) : { state: "not_requested" };
  }

  return {
    /** Creates a pending one-use verification code; only its keyed hash is stored. */
    async createVerificationCode(raw: unknown) {
      const input = parseInput(createCodeInput, raw);
      return sanitized(async () => {
        const now = clock();
        const emailDomain = input.email.slice(input.email.lastIndexOf("@") + 1);
        const owner = await db.select({ id: users.id }).from(users).where(eq(users.id, input.userId)).limit(1);
        if (!owner[0]) fail("invalid_input");
        const existing = await db.select({ id: seekerVerifiedEmployers.id }).from(seekerVerifiedEmployers)
          .where(and(eq(seekerVerifiedEmployers.userId, input.userId), eq(seekerVerifiedEmployers.emailDomain, emailDomain))).limit(1);
        if (!existing[0]) {
          const current = await db.select({ id: seekerVerifiedEmployers.id }).from(seekerVerifiedEmployers)
            .where(eq(seekerVerifiedEmployers.userId, input.userId)).limit(VOUCH_MAX_VERIFIED_EMPLOYERS + 1);
          if (current.length >= VOUCH_MAX_VERIFIED_EMPLOYERS) fail("employer_limit");
        }
        const codeHash = await keyedCodeHash(input.email, input.code);
        const verificationId = randomUUID();
        const expiresAt = new Date(now.getTime() + VOUCH_CODE_TTL_MINUTES * 60 * 1000);
        await db.insert(seekerEmployerVerificationCodes).values({
          userId: input.userId, verificationId, email: input.email, emailDomain,
          companyName: input.companyName, codeHash, attempts: 0, expiresAt, consumedAt: null, createdAt: now,
        });
        return { verificationId, emailDomain, expiresAt: expiresAt.toISOString() };
      });
    },

    /** Atomically consumes a code once, saves the verified employer and deletes the raw email row. */
    async consumeVerificationCode(raw: unknown) {
      const input = parseInput(consumeCodeInput, raw);
      return sanitized(async () => {
        const now = clock();
        const outcome = await db.transaction(async tx => {
          const rows = await tx.select().from(seekerEmployerVerificationCodes).where(and(
            eq(seekerEmployerVerificationCodes.verificationId, input.verificationId),
            eq(seekerEmployerVerificationCodes.userId, input.userId),
          )).limit(1).for("update");
          const row = rows[0];
          if (!row) return { ok: false as const, error: "code_invalid" as const };
          const expiresAt = toDate(row.expiresAt);
          if (now.getTime() >= expiresAt.getTime()) {
            await tx.delete(seekerEmployerVerificationCodes).where(and(
              eq(seekerEmployerVerificationCodes.id, row.id),
              eq(seekerEmployerVerificationCodes.userId, input.userId),
            ));
            return { ok: false as const, error: "code_expired" as const };
          }
          if (Number(row.attempts) >= VOUCH_CODE_MAX_ATTEMPTS) {
            return { ok: false as const, error: "code_locked" as const };
          }
          const expected = await keyedCodeHash(row.email, input.code);
          if (!sameHex(expected, row.codeHash)) {
            const updated = await tx.update(seekerEmployerVerificationCodes)
              .set({ attempts: sql`${seekerEmployerVerificationCodes.attempts} + 1` })
              .where(and(
                eq(seekerEmployerVerificationCodes.id, row.id),
                eq(seekerEmployerVerificationCodes.userId, input.userId),
                isNull(seekerEmployerVerificationCodes.consumedAt),
                lt(seekerEmployerVerificationCodes.attempts, VOUCH_CODE_MAX_ATTEMPTS),
              ));
            const attempts = Number(row.attempts) + (Number(updated[0]?.affectedRows ?? 0) === 1 ? 1 : 0);
            return { ok: false as const, error: attempts >= VOUCH_CODE_MAX_ATTEMPTS ? "code_locked" as const : "code_invalid" as const };
          }
          const consumed = await tx.update(seekerEmployerVerificationCodes).set({ consumedAt: now }).where(and(
            eq(seekerEmployerVerificationCodes.id, row.id),
            eq(seekerEmployerVerificationCodes.userId, input.userId),
            isNull(seekerEmployerVerificationCodes.consumedAt),
            lt(seekerEmployerVerificationCodes.attempts, VOUCH_CODE_MAX_ATTEMPTS),
            gt(seekerEmployerVerificationCodes.expiresAt, now),
          ));
          if (Number(consumed[0]?.affectedRows ?? 0) !== 1) {
            return { ok: false as const, error: "code_invalid" as const };
          }
          const employer = await upsertVerifiedEmployerTx(tx, {
            userId: input.userId, companyName: row.companyName, emailDomain: row.emailDomain,
          }, now);
          // Every raw email for this domain is deleted together with the consumed code row.
          await tx.delete(seekerEmployerVerificationCodes).where(and(
            eq(seekerEmployerVerificationCodes.userId, input.userId),
            eq(seekerEmployerVerificationCodes.emailDomain, row.emailDomain),
          ));
          return { ok: true as const, employer };
        });
        if (!outcome.ok) fail(outcome.error);
        return employerView(outcome.employer);
      });
    },

    async upsertVerifiedEmployer(raw: unknown) {
      const input = parseInput(upsertEmployerInput, raw);
      return sanitized(async () => {
        const now = clock();
        const employer = await db.transaction(tx => upsertVerifiedEmployerTx(tx, input, now));
        return employerView(employer);
      });
    },

    async listVerifiedEmployers(raw: unknown) {
      const input = parseInput(listEmployersInput, raw);
      return sanitized(async () => {
        const rows = await db.select().from(seekerVerifiedEmployers)
          .where(eq(seekerVerifiedEmployers.userId, input.userId))
          .orderBy(desc(seekerVerifiedEmployers.verifiedAt), desc(seekerVerifiedEmployers.id))
          .limit(VOUCH_MAX_VERIFIED_EMPLOYERS + 1);
        if (rows.length > VOUCH_MAX_VERIFIED_EMPLOYERS) fail("temporarily_unavailable");
        return rows.map(employerView).sort((a, b) =>
          new Date(b.verifiedAt).getTime() - new Date(a.verifiedAt).getTime() || b.id - a.id);
      });
    },

    async removeVerifiedEmployer(raw: unknown) {
      const input = parseInput(removeEmployerInput, raw);
      await sanitized(async () => {
        const deleted = await db.delete(seekerVerifiedEmployers).where(and(
          eq(seekerVerifiedEmployers.id, input.employerId),
          eq(seekerVerifiedEmployers.userId, input.userId),
        ));
        if (Number(deleted[0]?.affectedRows ?? 0) !== 1) fail("employer_not_found");
      });
    },

    async snapshotPastEmployers(raw: unknown): Promise<VouchPastEmployer[]> {
      const input = parseInput(snapshotPublicInput, raw);
      return sanitized(async () => {
        const now = clock();
        return db.transaction(tx => snapshotPastEmployersTx(tx, { ...input, now }));
      });
    },

    async readPastEmployers(raw: unknown): Promise<VouchPastEmployer[]> {
      const input = parseInput(readPastInput, raw);
      return sanitized(async () => {
        const rows = await db.select().from(askPastEmployers)
          .where(eq(askPastEmployers.referralRequestId, input.referralRequestId))
          .orderBy(askPastEmployers.position, askPastEmployers.id)
          .limit(VOUCH_MAX_PAST_EMPLOYERS + 1);
        if (rows.length > VOUCH_MAX_PAST_EMPLOYERS) fail("temporarily_unavailable");
        return rows
          .slice()
          .sort((a, b) => Number(a.position) - Number(b.position) || Number(a.id) - Number(b.id))
          .map(pastEmployerView);
      });
    },

    async createPendingBrief(raw: unknown): Promise<VouchBriefRecord> {
      const input = parseInput(createBriefPublicInput, raw);
      return sanitized(async () => {
        const now = clock();
        return db.transaction(tx => createPendingBriefTx(tx, { referralRequestId: input.referralRequestId, now }));
      });
    },

    async readBrief(raw: unknown): Promise<VouchAiBriefView> {
      const input = parseInput(requestInput, raw);
      return sanitized(() => readBriefView(input.referralRequestId));
    },

    /** Claims one generation attempt atomically; a stale pending lease may retry up to the limit. */
    async claimBrief(raw: unknown): Promise<VouchBriefClaim> {
      const input = parseInput(requestInput, raw);
      return sanitized(async () => {
        const now = clock();
        const staleBefore = new Date(now.getTime() - VOUCH_BRIEF_CLAIM_STALE_MS);
        const claimed = await db.update(askEvidenceBriefs)
          .set({ attempts: sql`${askEvidenceBriefs.attempts} + 1`, updatedAt: now })
          .where(and(
            eq(askEvidenceBriefs.referralRequestId, input.referralRequestId),
            eq(askEvidenceBriefs.state, "pending"),
            lt(askEvidenceBriefs.attempts, VOUCH_BRIEF_MAX_ATTEMPTS),
            or(eq(askEvidenceBriefs.attempts, 0), lte(askEvidenceBriefs.updatedAt, staleBefore)),
          ));
        if (Number(claimed[0]?.affectedRows ?? 0) === 1) {
          const rows = await db.select({ attempts: askEvidenceBriefs.attempts }).from(askEvidenceBriefs)
            .where(eq(askEvidenceBriefs.referralRequestId, input.referralRequestId)).limit(1);
          const attempts = Number(rows[0]?.attempts ?? 1);
          return { claimed: true, view: { state: "pending" as const }, attempts };
        }
        let rows = await db.select().from(askEvidenceBriefs)
          .where(eq(askEvidenceBriefs.referralRequestId, input.referralRequestId)).limit(1);
        let row = rows[0];
        if (!row) return { claimed: false, view: { state: "not_requested" as const }, attempts: 0 };
        if (row.state === "pending" && Number(row.attempts) >= VOUCH_BRIEF_MAX_ATTEMPTS
          && toDate(row.updatedAt).getTime() <= staleBefore.getTime()) {
          await db.update(askEvidenceBriefs).set({ state: "unavailable", briefJson: null, updatedAt: now }).where(and(
            eq(askEvidenceBriefs.referralRequestId, input.referralRequestId),
            eq(askEvidenceBriefs.state, "pending"),
            gte(askEvidenceBriefs.attempts, VOUCH_BRIEF_MAX_ATTEMPTS),
            lte(askEvidenceBriefs.updatedAt, staleBefore),
          ));
          rows = await db.select().from(askEvidenceBriefs)
            .where(eq(askEvidenceBriefs.referralRequestId, input.referralRequestId)).limit(1);
          row = rows[0];
        }
        if (!row) return { claimed: false, view: { state: "not_requested" as const }, attempts: 0 };
        return { claimed: false, view: briefViewFromRow(row), attempts: Number(row.attempts) };
      });
    },

    async updateBrief(raw: unknown): Promise<VouchBriefUpdate> {
      const input = parseInput(updateBriefInput, raw);
      return sanitized(async () => {
        const now = clock();
        const ready = input.state === "ready" ? input.brief : null;
        const updated = await db.update(askEvidenceBriefs).set({
          state: input.state,
          briefJson: ready === null ? null : JSON.stringify(ready),
          updatedAt: now,
        }).where(and(
          eq(askEvidenceBriefs.referralRequestId, input.referralRequestId),
          eq(askEvidenceBriefs.state, "pending"),
        ));
        if (Number(updated[0]?.affectedRows ?? 0) === 1) {
          return { updated: true, view: ready === null ? { state: "unavailable" as const } : { state: "ready" as const, brief: ready } };
        }
        const rows = await db.select().from(askEvidenceBriefs)
          .where(eq(askEvidenceBriefs.referralRequestId, input.referralRequestId)).limit(1);
        return { updated: false, view: rows[0] ? briefViewFromRow(rows[0]) : { state: "not_requested" as const } };
      });
    },
  };
}
