import { and, eq, gt, isNull, lt } from "drizzle-orm";
import { referrerContinuityIntents } from "../drizzle/schema";
import {
  continuityIntentIdSchema, continuityIntentSchema, continuityOperationIdSchema,
  continuityProofReceiptSchema, continuityResultSchema, continuitySourceBindingSchema,
  continuityTimeSchema, type ContinuityIntent, type ContinuityProofReceipt,
  type ContinuityResult, type ContinuitySourceBinding, type ContinuityTarget,
} from "../shared/referrerContinuity";
import type { ContinuityTx } from "./identityEmailOwnership";
import { ContinuityStorageError, decodeContinuityIntent, encodeContinuityIntent } from "./referrerContinuityRows";
import { ContinuityRefusalError, lockContinuityUserTx, readContinuityEmploymentTx } from "./referrerContinuityState";

export { ContinuityRefusalError } from "./referrerContinuityState";
export { readContinuityState, readContinuityHistoryTx, readContinuityEmploymentTx, readEndedContinuityCredentialTx } from "./referrerContinuityState";

/** Supplied only by the credential-selecting service, never by a request body.
 * assertSessionTx must recheck fresh interactive/scoped session authority locally;
 * provider/network operations do not belong inside this transaction. */
export interface ContinuityContext {
  source: ContinuitySourceBinding;
  now: Date;
  assertSessionTx(tx: ContinuityTx, source: ContinuitySourceBinding, now: Date): Promise<void>;
}
type Selector = { intentId: string } | { operationId: string };
const sourcePredicate = (source: ContinuitySourceBinding, checkEmployment = true) => and(
  eq(referrerContinuityIntents.sourcePersonId, source.sourcePersonId),
  eq(referrerContinuityIntents.sourceUserId, source.sourceUserId),
  eq(referrerContinuityIntents.sessionKeyDigest, source.sessionKeyDigest),
  eq(referrerContinuityIntents.sourceRevocationEpoch, BigInt(source.sourceRevocationEpoch)),
  checkEmployment ? eq(referrerContinuityIntents.expectedEmploymentVersion, source.expectedEmploymentVersion) : undefined,
);
const sameSource = (left: ContinuitySourceBinding, right: ContinuitySourceBinding) =>
  left.sourcePersonId === right.sourcePersonId && left.sourceUserId === right.sourceUserId
  && left.sessionKeyDigest === right.sessionKeyDigest && left.sourceRevocationEpoch === right.sourceRevocationEpoch
  && left.expectedEmploymentVersion === right.expectedEmploymentVersion;
function appTime(now: Date): string {
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) throw new ContinuityStorageError();
  const parsed = continuityTimeSchema.safeParse(now.toISOString());
  if (!parsed.success) throw new ContinuityStorageError();
  return parsed.data;
}
async function authorize(tx: ContinuityTx, context: ContinuityContext) {
  const parsed = continuitySourceBindingSchema.safeParse(context.source);
  if (!parsed.success) throw new ContinuityRefusalError("session_mismatch");
  appTime(context.now);
  const owner = await lockContinuityUserTx(tx, parsed.data.sourceUserId, parsed.data.sourcePersonId);
  if (Math.max(owner.person.sessionsValidAfter.getTime(), owner.user.sessionsValidAfter.getTime()) !== parsed.data.sourceRevocationEpoch
    || parsed.data.sourceRevocationEpoch > context.now.getTime()) throw new ContinuityRefusalError("reauth_required");
  await context.assertSessionTx(tx, parsed.data, context.now);
  return owner;
}
function live(intent: ContinuityIntent, context: ContinuityContext) {
  if (intent.createdAt > appTime(context.now)) throw new ContinuityRefusalError("proof_invalid");
  if (intent.expiresAt <= appTime(context.now) || intent.state === "expired") throw new ContinuityRefusalError("proof_expired");
  if (intent.state === "cancelled") throw new ContinuityRefusalError("proof_invalid");
}
async function expectedEmployment(tx: ContinuityTx, context: ContinuityContext) {
  const current = await readContinuityEmploymentTx(tx, context.source.sourcePersonId, context.source.sourceUserId, context.now);
  if (current.employmentVersion !== context.source.expectedEmploymentVersion) throw new ContinuityRefusalError("stale_employment");
}

/** Owner/session/revocation-bound recovery remains readable with creation switches off.
 * Committed results survive absolute expiry and later employment-version changes;
 * actual session revocation still refuses recovery. */
export async function readContinuityIntentTx(tx: ContinuityTx, context: ContinuityContext, selector: Selector): Promise<ContinuityIntent | null> {
  await authorize(tx, context);
  const selected = "intentId" in selector
    ? eq(referrerContinuityIntents.intentId, continuityIntentIdSchema.parse(selector.intentId))
    : eq(referrerContinuityIntents.operationId, continuityOperationIdSchema.parse(selector.operationId));
  const row = (await tx.select().from(referrerContinuityIntents)
    .where(and(sourcePredicate(context.source, false), selected)).limit(1).for("update"))[0];
  if (!row) return null;
  const intent = decodeContinuityIntent(row);
  if (intent.createdAt > appTime(context.now) || (intent.consumedAt !== null && intent.consumedAt > appTime(context.now))) throw new ContinuityRefusalError("proof_invalid");
  if (intent.state === "pending" || intent.state === "proven") {
    if (intent.source.expectedEmploymentVersion !== context.source.expectedEmploymentVersion) throw new ContinuityRefusalError("stale_employment");
    live(intent, context);
    await expectedEmployment(tx, context);
  }
  return intent;
}

/** Caller has acquired normalized email keys first when this operation needs any.
 * Idempotency conflicts fail rather than rebinding an existing operation. */
export async function createContinuityIntentTx(tx: ContinuityTx, context: ContinuityContext, value: ContinuityIntent): Promise<ContinuityIntent> {
  const row = encodeContinuityIntent(value), intent = decodeContinuityIntent(row);
  if (!sameSource(intent.source, context.source) || intent.state !== "pending" || intent.attempts !== 0
    || intent.createdAt !== appTime(context.now)) throw new ContinuityRefusalError("proof_invalid");
  const existing = await readContinuityIntentTx(tx, context, { operationId: intent.operationId });
  if (existing) {
    if (JSON.stringify(existing.target) !== JSON.stringify(intent.target)) throw new ContinuityRefusalError("proof_invalid");
    return existing;
  }
  await expectedEmployment(tx, context);
  await tx.insert(referrerContinuityIntents).values(row);
  return intent;
}

/** Pin only once, before acquiring provider proof. Password subject/reset digest
 * and OTP receipt pins are immutable even after a failed external request. */
export async function pinContinuityTargetTx(tx: ContinuityTx, context: ContinuityContext, intentId: string, target: ContinuityTarget) {
  const intent = await readContinuityIntentTx(tx, context, { intentId });
  if (!intent || intent.state !== "pending" || intent.target.kind !== target.kind) throw new ContinuityRefusalError("proof_invalid");
  const previous = intent.target;
  if (("email" in previous && (!("email" in target) || previous.email !== target.email))
    || (previous.kind === "work_email_otp" && (target.kind !== "work_email_otp"
      || previous.workEmailDomain !== target.workEmailDomain || previous.workEmailFingerprint !== target.workEmailFingerprint))) throw new ContinuityRefusalError("proof_invalid");
  for (const field of ["expectedWorkosUserId", "resetTokenDigest", "receiptDigest"] as const) {
    if (field in previous && Reflect.get(previous, field) !== null && Reflect.get(previous, field) !== Reflect.get(target, field)) throw new ContinuityRefusalError("proof_invalid");
  }
  const row = encodeContinuityIntent({ ...intent, target });
  const written = await tx.update(referrerContinuityIntents).set({ expectedWorkosUserId: row.expectedWorkosUserId,
    resetTokenDigest: row.resetTokenDigest, receiptDigest: row.receiptDigest })
    .where(and(sourcePredicate(context.source), eq(referrerContinuityIntents.intentId, intent.intentId), eq(referrerContinuityIntents.state, "pending")));
  if (written[0].affectedRows !== 1) throw new ContinuityRefusalError("proof_invalid");
  return decodeContinuityIntent(row);
}

export async function recordContinuityProofTx(tx: ContinuityTx, context: ContinuityContext, proof: ContinuityProofReceipt): Promise<ContinuityIntent> {
  const parsed = continuityProofReceiptSchema.safeParse(proof);
  if (!parsed.success || !sameSource(parsed.data.source, context.source) || parsed.data.provedAt > appTime(context.now)) throw new ContinuityRefusalError("proof_invalid");
  const intent = await readContinuityIntentTx(tx, context, { intentId: parsed.data.intentId });
  if (!intent) throw new ContinuityRefusalError("proof_invalid");
  if (intent.state === "committed" || intent.state === "proven") {
    if (JSON.stringify(intent.proof) !== JSON.stringify(parsed.data)) throw new ContinuityRefusalError("proof_invalid");
    return intent;
  }
  live(intent, context);
  const updated = continuityIntentSchema.safeParse({ ...intent, state: "proven", proof: parsed.data });
  if (!updated.success) throw new ContinuityRefusalError("proof_invalid");
  const written = await tx.update(referrerContinuityIntents).set({ state: "proven", proof: parsed.data })
    .where(and(sourcePredicate(context.source), eq(referrerContinuityIntents.intentId, intent.intentId),
      eq(referrerContinuityIntents.state, "pending"), isNull(referrerContinuityIntents.proof), gt(referrerContinuityIntents.expiresAt, context.now)));
  if (written[0].affectedRows !== 1) throw new ContinuityRefusalError("proof_invalid");
  return updated.data;
}

/** Consumes only the receipt. Alias/witness/event/profile/audit writes and existing
 * OTP consumption belong in the SAME caller transaction; errors must escape it. */
export async function commitContinuityIntentTx(tx: ContinuityTx, context: ContinuityContext, intentId: string, result: ContinuityResult): Promise<ContinuityIntent> {
  const parsed = continuityResultSchema.safeParse(result);
  if (!parsed.success) throw new ContinuityRefusalError("proof_invalid");
  const intent = await readContinuityIntentTx(tx, context, { intentId });
  if (!intent) throw new ContinuityRefusalError("proof_invalid");
  if (intent.state === "committed") return intent; // Original immutable response, never the retry's snapshot.
  if (intent.state !== "proven") throw new ContinuityRefusalError("proof_invalid");
  live(intent, context);
  const updated = continuityIntentSchema.safeParse({ ...intent, state: "committed", result: parsed.data, consumedAt: appTime(context.now) });
  if (!updated.success) throw new ContinuityRefusalError("proof_invalid");
  const written = await tx.update(referrerContinuityIntents).set({ state: "committed", result: parsed.data, consumedAt: context.now })
    .where(and(sourcePredicate(context.source), eq(referrerContinuityIntents.intentId, intent.intentId), eq(referrerContinuityIntents.state, "proven"),
      isNull(referrerContinuityIntents.result), isNull(referrerContinuityIntents.consumedAt), gt(referrerContinuityIntents.expiresAt, context.now)));
  if (written[0].affectedRows !== 1) throw new ContinuityRefusalError("proof_invalid");
  return updated.data;
}

export async function cancelContinuityIntentTx(tx: ContinuityTx, context: ContinuityContext, intentId: string): Promise<ContinuityIntent> {
  const intent = await readContinuityIntentTx(tx, context, { intentId });
  if (!intent) throw new ContinuityRefusalError("proof_invalid");
  if (intent.state === "committed" || intent.state === "cancelled" || intent.state === "expired") return intent;
  live(intent, context);
  const updated = continuityIntentSchema.parse({ ...intent, state: "cancelled", cancelledAt: appTime(context.now) });
  const written = await tx.update(referrerContinuityIntents).set({ state: "cancelled", cancelledAt: context.now })
    .where(and(sourcePredicate(context.source), eq(referrerContinuityIntents.intentId, intentId), eq(referrerContinuityIntents.state, intent.state)));
  if (written[0].affectedRows !== 1) throw new ContinuityRefusalError("proof_invalid");
  return updated;
}

export async function recordContinuityAttemptTx(tx: ContinuityTx, context: ContinuityContext, intentId: string): Promise<number> {
  const intent = await readContinuityIntentTx(tx, context, { intentId });
  if (!intent || (intent.state !== "pending" && intent.state !== "proven") || intent.attempts === 65_535) throw new ContinuityRefusalError("proof_invalid");
  const attempts = intent.attempts + 1;
  const written = await tx.update(referrerContinuityIntents).set({ attempts }).where(and(sourcePredicate(context.source),
    eq(referrerContinuityIntents.intentId, intentId), eq(referrerContinuityIntents.state, intent.state),
    eq(referrerContinuityIntents.attempts, intent.attempts), lt(referrerContinuityIntents.attempts, 65_535)));
  if (written[0].affectedRows !== 1) throw new ContinuityRefusalError("proof_invalid");
  return attempts;
}
