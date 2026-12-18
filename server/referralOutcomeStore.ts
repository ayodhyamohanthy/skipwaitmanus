import { createHash } from "node:crypto";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { referralOutcomeReports, referralRequests } from "../drizzle/schema";
import {
  canonicalReferralOutcomeBody, projectReferralOutcomes, referralOutcomeRecordSchema,
  referralOutcomeStateSchema, referralOutcomeWriteResultSchema, referralOutcomeWriteSchema,
  type ReferralOutcomeBinding, type ReferralOutcomeRecord, type ReferralOutcomeReport,
  type ReferralOutcomeState, type ReferralOutcomeWrite, type ReferralOutcomeWriteResult,
} from "../shared/referralOutcomes";
import { OUTCOME_REFERRER_NOTIFY_VALUES } from "../shared/outcomeReferrerNotify";
import { getDb } from "./db";
import {
  notifyOutcomeReferrer as notifyOutcomeReferrerDefault, type OutcomeReferrerNotifyResult,
} from "./outcomeReferrerNotify";
import {
  decideReferralOutcomeEligibility, loadReferralOutcomeEligibilityFacts, type OutcomeDatabase, type OutcomeEligibilityFailure,
} from "./referralOutcomeEligibility";
import { captureServerError } from "./sentry";

export type ReferralOutcomeRow = typeof referralOutcomeReports.$inferSelect;
const signedId = z.number().int().min(1).max(2147483647);
const readRequestSchema = z.strictObject({ requestId: signedId, actorUserId: signedId, referrerSessionFresh: z.boolean().optional() });
const writeRequestSchema = z.strictObject({
  requestId: signedId, actorUserId: signedId, input: referralOutcomeWriteSchema,
  now: z.date().refine(value => Number.isFinite(value.getTime()), "Use a real UTC time").optional(),
  referrerSessionFresh: z.boolean().optional(),
});
export type ReferralOutcomeReadRequest = z.input<typeof readRequestSchema>;
export type ReferralOutcomeWriteRequest = z.input<typeof writeRequestSchema>;
export type ReferralOutcomeReadStoreResult =
  | { ok: true; state: ReferralOutcomeState }
  | { ok: false; error: "not_available" | "work_email_code_required" | "invalid_input" | "temporarily_unavailable" };
export type ReferralOutcomeWriteStoreResult =
  | { ok: true; result: ReferralOutcomeWriteResult }
  | { ok: false; error: "not_available" | "not_referred" | "work_email_code_required" | "operation_conflict" | "invalid_input" | "temporarily_unavailable" }
  | { ok: false; error: "revision_conflict"; revision: number };

/** Decodes one stored row into the strict contract shape; corrupt rows fail closed. */
export function decodeReferralOutcomeRecord(row: ReferralOutcomeRow): ReferralOutcomeRecord {
  if (!(row.createdAt instanceof Date) || !Number.isFinite(row.createdAt.getTime())) throw new Error("outcome_invalid_timestamp");
  return referralOutcomeRecordSchema.parse({
    id: row.id, requestId: row.requestId, acceptEventId: row.acceptEventId,
    reporterPersonId: row.reporterPersonId, actorUserId: row.actorUserId, reporterRole: row.reporterRole,
    operationId: row.operationId, bodyHash: row.bodyHash, revision: row.revision, value: row.value ?? null,
    shareWithPartner: Boolean(row.shareWithPartner), includeInCompanyCounts: Boolean(row.includeInCompanyCounts),
    createdAt: row.createdAt.toISOString(),
  });
}

function visibleReport(record: ReferralOutcomeRecord): ReferralOutcomeReport | null {
  if (record.value === null) return null;
  return {
    value: record.value, revision: record.revision, updatedAt: record.createdAt,
    shareWithPartner: record.shareWithPartner, includeInCompanyCounts: record.includeInCompanyCounts,
  };
}

export type ReferralOutcomeWriteDecision =
  | { action: "replay"; result: ReferralOutcomeWriteResult }
  | { action: "operation_conflict" }
  | { action: "revision_conflict"; revision: number }
  | { action: "append"; revision: number }
  | { action: "unavailable" };

/** Exact operation replay and optimistic revision rules, shared with its unit proof. */
export function classifyReferralOutcomeWrite(input: {
  existingOperation: ReferralOutcomeRecord | null;
  latestRevision: number;
  binding: ReferralOutcomeBinding;
  bodyHash: string;
}): ReferralOutcomeWriteDecision {
  const { existingOperation, binding, bodyHash } = input;
  if (existingOperation) {
    const same = existingOperation.bodyHash === bodyHash
      && existingOperation.requestId === binding.requestId
      && existingOperation.acceptEventId === binding.acceptEventId
      && existingOperation.reporterPersonId === binding.reporterPersonId
      && existingOperation.actorUserId === binding.actorUserId
      && existingOperation.reporterRole === binding.reporterRole
      && existingOperation.operationId === binding.input.operationId;
    if (!same) return { action: "operation_conflict" };
    return {
      action: "replay",
      result: referralOutcomeWriteResultSchema.parse({
        report: visibleReport(existingOperation), revision: existingOperation.revision, replayed: true,
      }),
    };
  }
  if (binding.input.expectedRevision !== input.latestRevision) {
    return { action: "revision_conflict", revision: input.latestRevision };
  }
  const revision = input.latestRevision + 1;
  if (!Number.isSafeInteger(revision) || revision > 2147483647) return { action: "unavailable" };
  return { action: "append", revision };
}

/** A unique-operation loser or InnoDB conflict rolls back and retries; the reread resolves replay or conflict. */
export function isReferralOutcomeRetryableConflict(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; current && depth < 5; depth += 1) {
    if (typeof current !== "object") return false;
    const value = current as { code?: unknown; errno?: unknown; cause?: unknown };
    if (value.code === "ER_DUP_ENTRY" || value.errno === 1062
      || value.code === "ER_LOCK_DEADLOCK" || value.errno === 1213
      || value.code === "ER_LOCK_WAIT_TIMEOUT" || value.errno === 1205) return true;
    current = value.cause;
  }
  return false;
}

const requestColumns = {
  id: referralRequests.id, jobId: referralRequests.jobId, jobSeekerId: referralRequests.jobSeekerId,
  referrerId: referralRequests.referrerId, status: referralRequests.status,
};

export type ReferralOutcomeStore = {
  read(input: ReferralOutcomeReadRequest): Promise<ReferralOutcomeReadStoreResult>;
  write(input: ReferralOutcomeWriteRequest): Promise<ReferralOutcomeWriteStoreResult>;
};

export type ReferralOutcomeStoreDeps = {
  database?: () => Promise<OutcomeDatabase | null>;
  notifyOutcomeReferrer?: (input: { reportId: number }) => Promise<OutcomeReferrerNotifyResult>;
  captureError?: (error: Error, extra: Record<string, unknown>) => void;
};

/** A new shared seeker interview, offer or hire report is the only write that can notify the referrer. */
export function shouldNotifyOutcomeReferrer(input: {
  reporterRole: "seeker" | "referrer";
  value: string | null;
  shareWithPartner: boolean;
}): boolean {
  return input.reporterRole === "seeker" && input.shareWithPartner && input.value !== null
    && (OUTCOME_REFERRER_NOTIFY_VALUES as readonly string[]).includes(input.value);
}

type WriteTransactionOutcome = {
  result: ReferralOutcomeWriteStoreResult;
  notifyReportId: number | null;
};

export function createReferralOutcomeStore(deps: ReferralOutcomeStoreDeps = {}): ReferralOutcomeStore {
  const database = deps.database ?? (async () => (await getDb()) as unknown as OutcomeDatabase | null);
  const notifyOutcomeReferrer = deps.notifyOutcomeReferrer ?? notifyOutcomeReferrerDefault;
  const reportError = deps.captureError ?? ((error: Error, extra: Record<string, unknown>) => captureServerError(error, extra));

  /** Fire-and-forget after commit: the write response never waits for the notice; reconcile catches misses. */
  function startOutcomeReferrerNotify(reportId: number): void {
    const reportFailure = (error: unknown): void => {
      reportError(error instanceof Error ? error : new Error("Outcome referrer notification failed"), {
        feature: "referral_outcomes", stage: "notify",
      });
    };
    try {
      void Promise.resolve(notifyOutcomeReferrer({ reportId })).catch(reportFailure);
    } catch (error) {
      reportFailure(error);
    }
  }

  async function readInTransaction(db: OutcomeDatabase, parsed: z.output<typeof readRequestSchema>): Promise<ReferralOutcomeReadStoreResult> {
    return db.transaction(async (tx): Promise<ReferralOutcomeReadStoreResult> => {
      const [request] = await tx.select(requestColumns).from(referralRequests)
        .where(eq(referralRequests.id, parsed.requestId)).limit(1);
      if (!request) return { ok: false, error: "not_available" };
      const facts = await loadReferralOutcomeEligibilityFacts(tx, { request, actorUserId: parsed.actorUserId });
      const decision = decideReferralOutcomeEligibility(facts, { referrerSessionFresh: parsed.referrerSessionFresh, requireReferred: false });
      if (decision.state !== "authorized") {
        return { ok: false, error: decision.reason === "not_referred" ? "not_available" : decision.reason };
      }
      const auth = decision.authorization;
      const rows = await tx.select().from(referralOutcomeReports).where(and(
        eq(referralOutcomeReports.requestId, auth.requestId),
        eq(referralOutcomeReports.acceptEventId, auth.acceptEventId),
        inArray(referralOutcomeReports.reporterPersonId, [auth.reporterPersonId, auth.partnerPersonId]),
      )).orderBy(asc(referralOutcomeReports.id));
      const state = projectReferralOutcomes(rows.map(decodeReferralOutcomeRecord), {
        requestId: auth.requestId, acceptEventId: auth.acceptEventId,
        reporterPersonId: auth.reporterPersonId, partnerPersonId: auth.partnerPersonId, canReport: auth.canReport,
      });
      return { ok: true, state: referralOutcomeStateSchema.parse(state) };
    });
  }

  async function writeInTransaction(
    db: OutcomeDatabase,
    parsed: z.output<typeof writeRequestSchema>,
  ): Promise<WriteTransactionOutcome> {
    return db.transaction(async (tx): Promise<WriteTransactionOutcome> => {
      const fail = (result: Extract<ReferralOutcomeWriteStoreResult, { ok: false }>): WriteTransactionOutcome => ({
        result, notifyReportId: null,
      });
      // One transaction: request row lock first, sharing the existing transition lock order.
      const [request] = await tx.select(requestColumns).from(referralRequests)
        .where(eq(referralRequests.id, parsed.requestId)).limit(1).for("update");
      if (!request) return fail({ ok: false, error: "not_available" });
      const facts = await loadReferralOutcomeEligibilityFacts(tx, { request, actorUserId: parsed.actorUserId });
      const decision = decideReferralOutcomeEligibility(facts, { referrerSessionFresh: parsed.referrerSessionFresh, requireReferred: true });
      if (decision.state !== "authorized") return fail({ ok: false, error: decision.reason });
      const auth = decision.authorization;
      const binding: ReferralOutcomeBinding = {
        requestId: request.id, acceptEventId: auth.acceptEventId, reporterPersonId: auth.reporterPersonId,
        actorUserId: auth.actorUserId, reporterRole: auth.reporterRole, input: parsed.input,
      };
      let canonical: string;
      try {
        canonical = canonicalReferralOutcomeBody(binding);
      } catch {
        return fail({ ok: false, error: "invalid_input" });
      }
      const bodyHash = createHash("sha256").update(canonical, "utf8").digest("hex");
      const [existingRow] = await tx.select().from(referralOutcomeReports).where(and(
        eq(referralOutcomeReports.reporterPersonId, auth.reporterPersonId),
        eq(referralOutcomeReports.operationId, parsed.input.operationId),
      )).limit(1).for("update");
      const existingOperation = existingRow ? decodeReferralOutcomeRecord(existingRow) : null;
      let latestRevision = 0;
      if (!existingOperation) {
        const [latest] = await tx.select({ revision: referralOutcomeReports.revision }).from(referralOutcomeReports).where(and(
          eq(referralOutcomeReports.requestId, request.id),
          eq(referralOutcomeReports.acceptEventId, auth.acceptEventId),
          eq(referralOutcomeReports.reporterPersonId, auth.reporterPersonId),
        )).orderBy(desc(referralOutcomeReports.revision)).limit(1);
        latestRevision = latest?.revision ?? 0;
      }
      const writeDecision = classifyReferralOutcomeWrite({ existingOperation, latestRevision, binding, bodyHash });
      if (writeDecision.action === "replay") return { result: { ok: true, result: writeDecision.result }, notifyReportId: null };
      if (writeDecision.action === "operation_conflict") return fail({ ok: false, error: "operation_conflict" });
      if (writeDecision.action === "revision_conflict") return fail({ ok: false, error: "revision_conflict", revision: writeDecision.revision });
      if (writeDecision.action === "unavailable") return fail({ ok: false, error: "temporarily_unavailable" });
      // Recheck current authorization immediately before commit; revocation, blocking or a new epoch wins.
      const recheckFacts = await loadReferralOutcomeEligibilityFacts(tx, { request, actorUserId: parsed.actorUserId });
      const recheck = decideReferralOutcomeEligibility(recheckFacts, {
        referrerSessionFresh: parsed.referrerSessionFresh, requireReferred: true,
      });
      if (recheck.state !== "authorized") return fail({ ok: false, error: recheck.reason });
      if (recheck.authorization.acceptEventId !== auth.acceptEventId
        || recheck.authorization.reporterPersonId !== auth.reporterPersonId
        || recheck.authorization.actorUserId !== auth.actorUserId
        || recheck.authorization.reporterRole !== auth.reporterRole) return fail({ ok: false, error: "not_available" });
      const createdAt = parsed.now ?? new Date();
      const inserted = await tx.insert(referralOutcomeReports).values({
        requestId: binding.requestId, acceptEventId: binding.acceptEventId, reporterPersonId: binding.reporterPersonId,
        actorUserId: binding.actorUserId, reporterRole: binding.reporterRole, operationId: binding.input.operationId,
        bodyHash, revision: writeDecision.revision, value: binding.input.value,
        shareWithPartner: binding.input.shareWithPartner, includeInCompanyCounts: binding.input.includeInCompanyCounts,
        createdAt,
      });
      const insertId = Number((inserted as unknown as Array<{ insertId?: number | string }>)[0]?.insertId ?? 0);
      if (!Number.isInteger(insertId) || insertId <= 0) throw new Error("outcome_insert_without_id");
      const record = decodeReferralOutcomeRecord({
        id: insertId, requestId: binding.requestId, acceptEventId: binding.acceptEventId,
        reporterPersonId: binding.reporterPersonId, actorUserId: binding.actorUserId, reporterRole: binding.reporterRole,
        operationId: binding.input.operationId, bodyHash, revision: writeDecision.revision, value: binding.input.value,
        shareWithPartner: binding.input.shareWithPartner, includeInCompanyCounts: binding.input.includeInCompanyCounts,
        createdAt,
      });
      return {
        result: {
          ok: true,
          result: referralOutcomeWriteResultSchema.parse({ report: visibleReport(record), revision: record.revision, replayed: false }),
        },
        notifyReportId: shouldNotifyOutcomeReferrer({
          reporterRole: binding.reporterRole, value: binding.input.value, shareWithPartner: binding.input.shareWithPartner,
        }) ? insertId : null,
      };
    });
  }

  return {
    async read(input) {
      const parsed = readRequestSchema.safeParse(input);
      if (!parsed.success) return { ok: false, error: "invalid_input" };
      let db: OutcomeDatabase | null;
      try {
        db = await database();
      } catch {
        db = null;
      }
      if (!db) return { ok: false, error: "temporarily_unavailable" };
      try {
        return await readInTransaction(db, parsed.data);
      } catch {
        captureServerError(new Error("Referral outcome read failed"), { feature: "referral_outcomes", stage: "read" });
        return { ok: false, error: "temporarily_unavailable" };
      }
    },
    async write(input) {
      const parsed = writeRequestSchema.safeParse(input);
      if (!parsed.success) return { ok: false, error: "invalid_input" };
      let db: OutcomeDatabase | null;
      try {
        db = await database();
      } catch {
        db = null;
      }
      if (!db) return { ok: false, error: "temporarily_unavailable" };
      for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
          const outcome = await writeInTransaction(db, parsed.data);
          if (outcome.notifyReportId !== null) startOutcomeReferrerNotify(outcome.notifyReportId);
          return outcome.result;
        } catch (error) {
          if (isReferralOutcomeRetryableConflict(error) && attempt < 2) {
            // A unique-operation loser or lock conflict rolls back; the fresh transaction rereads the committed binding.
            await new Promise(resolve => setTimeout(resolve, 5 * (attempt + 1)));
            continue;
          }
          captureServerError(new Error("Referral outcome write failed"), { feature: "referral_outcomes", stage: attempt ? "write_replay" : "write" });
          return { ok: false, error: "temporarily_unavailable" };
        }
      }
      return { ok: false, error: "temporarily_unavailable" };
    },
  };
}

const defaultStore = createReferralOutcomeStore();
export const readReferralOutcomes = (input: ReferralOutcomeReadRequest): Promise<ReferralOutcomeReadStoreResult> => defaultStore.read(input);
export const writeReferralOutcome = (input: ReferralOutcomeWriteRequest): Promise<ReferralOutcomeWriteStoreResult> => defaultStore.write(input);

export type { OutcomeEligibilityFailure, ReferralOutcomeWrite };
