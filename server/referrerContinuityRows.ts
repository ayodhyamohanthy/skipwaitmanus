import { continuityIntentSchema, continuityProofReceiptSchema, continuityResultSchema, type ContinuityIntent, type ContinuityProofReceipt, type ContinuityResult } from "../shared/referrerContinuity";
import { referrerContinuityIntents } from "../drizzle/schema";
import { normalizeVerifiedEmail } from "../shared/loginIdentity";

export type ReferrerContinuityIntentRow = typeof referrerContinuityIntents.$inferSelect;

export class ContinuityStorageError extends Error {
  readonly code = "continuity_storage_invalid" as const;

  constructor() {
    super("Continuity storage is invalid");
    this.name = "ContinuityStorageError";
  }
}

function invalid(): never {
  throw new ContinuityStorageError();
}

function canonicalEmail(value: string): string {
  const normalized = normalizeVerifiedEmail(value);
  return value === normalized ? value : invalid();
}

function canonicalDomain(value: string): string {
  const normalized = value.trim().toLowerCase();
  return value === normalized ? value : invalid();
}

function timestamp(value: Date): string {
  if (!(value instanceof Date) || !Number.isFinite(value.getTime())
    || value.getUTCFullYear() < 1000 || value.getUTCFullYear() > 9999) invalid();
  return value.toISOString();
}

function date(value: string): Date {
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString() !== value) invalid();
  return parsed;
}

function epoch(value: bigint): number {
  if (typeof value !== "bigint" || value < BigInt(0) || value > BigInt(Number.MAX_SAFE_INTEGER)) invalid();
  return Number(value);
}

function parseProof(value: ContinuityProofReceipt | null | undefined): ContinuityProofReceipt | null {
  if (value === null) return null;
  const raw = value ?? invalid();
  const parsed = continuityProofReceiptSchema.parse(raw);
  if (parsed.kind === "google" || parsed.kind === "password") {
    if (!("email" in raw) || raw.email !== parsed.email) invalid();
  }
  if (parsed.kind === "password") {
    if (!("setterWitness" in raw) || raw.setterWitness.email !== parsed.setterWitness.email) invalid();
  }
  if (parsed.kind === "work_email_otp") {
    if (!("workEmailDomain" in raw) || raw.workEmailDomain !== parsed.workEmailDomain) invalid();
  }
  return parsed;
}

function parseResult(value: ContinuityResult | null | undefined): ContinuityResult | null {
  if (value === null) return null;
  const raw = value ?? invalid();
  const parsed = continuityResultSchema.parse(raw);
  if (raw.state.companyDomain !== parsed.state.companyDomain) invalid();
  return parsed;
}

function targetFromRow(row: ReferrerContinuityIntentRow): ContinuityIntent["target"] {
  if (row.targetKind === "google") {
    if (row.purpose !== "personal_login" || row.resetTokenDigest !== null
      || row.workEmailDomain !== null || row.workEmailFingerprint !== null || row.receiptDigest !== null) invalid();
    return { kind: "google", email: canonicalEmail(row.targetEmail ?? invalid()), expectedWorkosUserId: row.expectedWorkosUserId };
  }
  if (row.targetKind === "password") {
    if (row.purpose !== "personal_login" || row.workEmailDomain !== null
      || row.workEmailFingerprint !== null || row.receiptDigest !== null) invalid();
    return { kind: "password", email: canonicalEmail(row.targetEmail ?? invalid()), expectedWorkosUserId: row.expectedWorkosUserId, resetTokenDigest: row.resetTokenDigest };
  }
  if (row.targetKind === "work_email_otp") {
    if (row.purpose !== "employment_change" || row.targetEmail !== null
      || row.expectedWorkosUserId !== null || row.resetTokenDigest !== null) invalid();
    return { kind: "work_email_otp", workEmailDomain: canonicalDomain(row.workEmailDomain ?? invalid()), workEmailFingerprint: row.workEmailFingerprint ?? invalid(), receiptDigest: row.receiptDigest };
  }
  if (row.targetKind === "gap") {
    if (row.purpose !== "employment_gap" || row.targetEmail !== null || row.expectedWorkosUserId !== null
      || row.resetTokenDigest !== null || row.workEmailDomain !== null
      || row.workEmailFingerprint !== null || row.receiptDigest !== null) invalid();
    return { kind: "gap" };
  }
  invalid();
}

/** Decode a complete driver row and reject malformed persisted authority without leaking row data. */
export function decodeContinuityIntent(row: ReferrerContinuityIntentRow): ContinuityIntent {
  try {
    const target = targetFromRow(row);
    const candidate = {
      version: row.version,
      intentId: row.intentId,
      operationId: row.operationId,
      source: {
        sourcePersonId: row.sourcePersonId,
        sourceUserId: row.sourceUserId,
        sessionKeyDigest: row.sessionKeyDigest,
        sourceRevocationEpoch: epoch(row.sourceRevocationEpoch),
        expectedEmploymentVersion: row.expectedEmploymentVersion,
      },
      target,
      stateDigest: row.stateDigest,
      createdAt: timestamp(row.createdAt),
      expiresAt: timestamp(row.expiresAt),
      attempts: row.attempts,
      state: row.state,
      proof: parseProof(row.proof),
      result: parseResult(row.result),
      consumedAt: row.consumedAt === null ? null : timestamp(row.consumedAt),
      cancelledAt: row.cancelledAt === null ? null : timestamp(row.cancelledAt),
      expiredAt: row.expiredAt === null ? null : timestamp(row.expiredAt),
    };
    return continuityIntentSchema.parse(candidate);
  } catch (error) {
    if (error instanceof ContinuityStorageError) throw error;
    throw new ContinuityStorageError();
  }
}

function nullableTargetFields(value: ContinuityIntent): Pick<ReferrerContinuityIntentRow, "targetEmail" | "expectedWorkosUserId" | "resetTokenDigest" | "workEmailDomain" | "workEmailFingerprint" | "receiptDigest"> {
  switch (value.target.kind) {
    case "google": return { targetEmail: value.target.email, expectedWorkosUserId: value.target.expectedWorkosUserId, resetTokenDigest: null, workEmailDomain: null, workEmailFingerprint: null, receiptDigest: null };
    case "password": return { targetEmail: value.target.email, expectedWorkosUserId: value.target.expectedWorkosUserId, resetTokenDigest: value.target.resetTokenDigest, workEmailDomain: null, workEmailFingerprint: null, receiptDigest: null };
    case "work_email_otp": return { targetEmail: null, expectedWorkosUserId: null, resetTokenDigest: null, workEmailDomain: value.target.workEmailDomain, workEmailFingerprint: value.target.workEmailFingerprint, receiptDigest: value.target.receiptDigest };
    case "gap": return { targetEmail: null, expectedWorkosUserId: null, resetTokenDigest: null, workEmailDomain: null, workEmailFingerprint: null, receiptDigest: null };
  }
}

/** Encode a validated contract into a complete SQL row with explicit nulls. */
export function encodeContinuityIntent(value: ContinuityIntent): ReferrerContinuityIntentRow {
  try {
    const parsed = continuityIntentSchema.parse(value);
    const fields = nullableTargetFields(parsed);
    return {
      intentId: parsed.intentId,
      operationId: parsed.operationId,
      version: parsed.version,
      sourcePersonId: parsed.source.sourcePersonId,
      sourceUserId: parsed.source.sourceUserId,
      sessionKeyDigest: parsed.source.sessionKeyDigest,
      sourceRevocationEpoch: BigInt(parsed.source.sourceRevocationEpoch),
      expectedEmploymentVersion: parsed.source.expectedEmploymentVersion,
      purpose: parsed.target.kind === "gap" ? "employment_gap" : parsed.target.kind === "work_email_otp" ? "employment_change" : "personal_login",
      targetKind: parsed.target.kind,
      ...fields,
      stateDigest: parsed.stateDigest,
      state: parsed.state,
      attempts: parsed.attempts,
      proof: parsed.proof,
      result: parsed.result,
      createdAt: date(parsed.createdAt),
      expiresAt: date(parsed.expiresAt),
      consumedAt: parsed.consumedAt === null ? null : date(parsed.consumedAt),
      cancelledAt: parsed.cancelledAt === null ? null : date(parsed.cancelledAt),
      expiredAt: parsed.expiredAt === null ? null : date(parsed.expiredAt),
    };
  } catch (error) {
    if (error instanceof ContinuityStorageError) throw error;
    throw new ContinuityStorageError();
  }
}
