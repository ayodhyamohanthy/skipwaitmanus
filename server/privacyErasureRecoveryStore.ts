// PRIVACY-erasure-recovery: durable Drizzle store for the v2 receipt (migration 0142).
//
// Every mutation locks privacyRequests first, then its receipt (the fixed lock order), validates the
// complete strict receipt, checks immutable bindings and advances revision/fence by compare-and-swap.
// Malformed or inconsistent persisted state is rejected before any effect.
import { and, asc, eq, isNull, lte, or } from "drizzle-orm";
import { canonicalPeople, privacyErasureRecovery, privacyRequests, users, verifiedLoginAliases } from "../drizzle/schema";
import { erasureRecoveryReceiptSchema, type ErasureRecoveryReceipt, type LegacyErasureRecovery } from "../shared/privacyErasureRecovery";
import { isFounderSuperAdmin } from "./_core/adminIdentity";
import { FounderProtectedError, getDb } from "./db";
import type { ErasureSubject } from "./privacyErasureSteps";
import { claimErasureRecoveryLease, initialErasureRecoveryReceipt, renewErasureRecoveryLease } from "./privacyErasureRecoveryState";

export type ErasureDatabase = NonNullable<Awaited<ReturnType<typeof getDb>>>;
type Transaction = Parameters<Parameters<ErasureDatabase["transaction"]>[0]>[0];
type RecoveryRow = typeof privacyErasureRecovery.$inferSelect;

export class ErasureRecoveryConflictError extends Error {
  constructor() { super("The erasure recovery receipt changed concurrently"); this.name = "ErasureRecoveryConflictError"; }
}

export const toSqlTime = (iso: string) => iso.replace("T", " ").replace("Z", "");
export const fromSqlTime = (value: string | null | undefined): string | null => (value === null || value === undefined ? null : `${value.replace(" ", "T")}Z`);
const affectedRows = (result: unknown): number => {
  const header = Array.isArray(result) ? result[0] : result;
  return header && typeof header === "object" && "affectedRows" in header ? Number(header.affectedRows) || 0 : 0;
};

function requiredTime(value: string | null | undefined, field: string): string {
  const time = fromSqlTime(value);
  if (time === null) throw new Error(`Stored erasure recovery receipt is missing ${field}`);
  return time;
}
function requiredString(value: string | null | undefined, field: string): string {
  if (value === null || value === undefined) throw new Error(`Stored erasure recovery receipt is missing ${field}`);
  return value;
}

/** Reconstructs and strictly validates a receipt from its stored row. */
export function receiptFromRecoveryRow(row: RecoveryRow): ErasureRecoveryReceipt {
  const lease = row.leaseToken === null ? null : {
    token: row.leaseToken, claimedAt: requiredTime(row.leaseClaimedAt, "leaseClaimedAt"), expiresAt: requiredTime(row.leaseExpiresAt, "leaseExpiresAt"),
  };
  const recipient: ErasureRecoveryReceipt["recipient"] = (() => {
    switch (row.recipientState) {
      case "unresolved": return { state: "unresolved" };
      case "unavailable": return { state: "unavailable" };
      case "verified_absent": return { state: "verified_absent", checkedAt: requiredTime(row.recipientCheckedAt, "recipientCheckedAt") };
      case "encrypted":
        return {
          state: "encrypted", capturedAt: requiredTime(row.recipientCapturedAt, "recipientCapturedAt"), expiresAt: requiredTime(row.recipientExpiresAt, "recipientExpiresAt"),
          algorithm: requiredString(row.recipientAlgorithm, "recipientAlgorithm") as "A256GCM", keyId: requiredString(row.recipientKeyId, "recipientKeyId"),
          iv: requiredString(row.recipientIv, "recipientIv"), tag: requiredString(row.recipientTag, "recipientTag"), ciphertext: requiredString(row.recipientCiphertext, "recipientCiphertext"),
        };
      case "purged":
        return {
          state: "purged", capturedAt: requiredTime(row.recipientCapturedAt, "recipientCapturedAt"),
          expiresAt: requiredTime(row.recipientExpiresAt, "recipientExpiresAt"), purgedAt: requiredTime(row.recipientPurgedAt, "recipientPurgedAt"),
        };
    }
  })();
  return erasureRecoveryReceiptSchema.parse({
    v: row.v, requestId: row.requestId,
    subject: { userId: row.subjectUserId, personId: row.subjectPersonId, accountIds: row.accountIdsJson },
    revision: Number(row.revision), fence: Number(row.fence), lease,
    deletion: { steps: row.deletionStepsJson, confirmedAt: fromSqlTime(row.deletionConfirmedAt), reason: row.deletionReason },
    notice: {
      key: row.noticeKey, messageDigest: row.messageDigest, state: row.noticeState, attempts: row.noticeAttempts, provider: row.noticeProvider,
      attemptedAt: fromSqlTime(row.noticeAttemptedAt), retryAt: fromSqlTime(row.noticeRetryAt),
      acceptedAt: fromSqlTime(row.noticeAcceptedAt), evidenceDigest: row.noticeEvidenceDigest,
    },
    recipient, legacyNotice: row.legacyNotice, createdAt: requiredTime(row.createdAt, "createdAt"),
    updatedAt: requiredTime(row.updatedAt, "updatedAt"), completedAt: fromSqlTime(row.completedAt),
  });
}

/** Maps a strict receipt onto the exact column shape of 0142 (nulls for absent optional groups). */
export function recoveryRowValues(receipt: ErasureRecoveryReceipt): typeof privacyErasureRecovery.$inferInsert {
  const strict = erasureRecoveryReceiptSchema.parse(receipt);
  const { recipient, notice, lease } = strict;
  const captured = recipient.state === "encrypted" || recipient.state === "purged";
  return {
    requestId: strict.requestId, v: strict.v, subjectUserId: strict.subject.userId, subjectPersonId: strict.subject.personId,
    accountIdsJson: [...strict.subject.accountIds], revision: strict.revision, fence: strict.fence,
    leaseToken: lease?.token ?? null, leaseClaimedAt: lease ? toSqlTime(lease.claimedAt) : null, leaseExpiresAt: lease ? toSqlTime(lease.expiresAt) : null,
    deletionStepsJson: { ...strict.deletion.steps }, deletionConfirmedAt: strict.deletion.confirmedAt ? toSqlTime(strict.deletion.confirmedAt) : null,
    deletionReason: strict.deletion.reason,
    noticeKey: notice.key, messageDigest: notice.messageDigest, legacyNotice: strict.legacyNotice, noticeState: notice.state,
    noticeAttempts: notice.attempts, noticeProvider: notice.provider,
    noticeAttemptedAt: notice.attemptedAt ? toSqlTime(notice.attemptedAt) : null, noticeRetryAt: notice.retryAt ? toSqlTime(notice.retryAt) : null,
    noticeAcceptedAt: notice.acceptedAt ? toSqlTime(notice.acceptedAt) : null, noticeEvidenceDigest: notice.evidenceDigest,
    recipientState: recipient.state,
    recipientCheckedAt: recipient.state === "verified_absent" ? toSqlTime(recipient.checkedAt) : null,
    recipientCapturedAt: captured ? toSqlTime(recipient.capturedAt) : null, recipientExpiresAt: captured ? toSqlTime(recipient.expiresAt) : null,
    recipientPurgedAt: recipient.state === "purged" ? toSqlTime(recipient.purgedAt) : null,
    recipientAlgorithm: recipient.state === "encrypted" ? recipient.algorithm : null,
    recipientKeyId: recipient.state === "encrypted" ? recipient.keyId : null,
    recipientIv: recipient.state === "encrypted" ? recipient.iv : null,
    recipientTag: recipient.state === "encrypted" ? recipient.tag : null,
    recipientCiphertext: recipient.state === "encrypted" ? recipient.ciphertext : null,
    createdAt: toSqlTime(strict.createdAt), updatedAt: toSqlTime(strict.updatedAt),
    completedAt: strict.completedAt ? toSqlTime(strict.completedAt) : null,
  };
}

export function recoverySubject(input: ErasureSubject): ErasureRecoveryReceipt["subject"] {
  const accountIds = Array.from(new Set(input.accountIds)).sort((a, b) => a - b);
  return { userId: input.userId, personId: input.personId, accountIds };
}

function sameScope(a: ErasureRecoveryReceipt["subject"], b: ErasureRecoveryReceipt["subject"]): boolean {
  return a.userId === b.userId && a.personId === b.personId && a.accountIds.length === b.accountIds.length
    && a.accountIds.every((value, index) => value === b.accountIds[index]);
}

function immutableMatches(current: ErasureRecoveryReceipt, next: ErasureRecoveryReceipt): boolean {
  return current.v === next.v && current.requestId === next.requestId && sameScope(current.subject, next.subject)
    && current.notice.key === next.notice.key && current.notice.messageDigest === next.notice.messageDigest
    && current.legacyNotice === next.legacyNotice && current.createdAt === next.createdAt;
}

/** Re-resolves the authoritative canonical scope inside the request lock (creation never trusts client scope). */
async function resolveSubjectInTx(tx: Transaction, requestId: number, userId: number): Promise<ErasureSubject | undefined> {
  const account = (await tx.select({ id: users.id, personId: users.canonicalPersonId, email: users.email, openId: users.openId }).from(users).where(eq(users.id, userId)).limit(1).for("update"))[0];
  if (!account) return undefined;
  const personId = account.personId;
  const siblings = personId ? await tx.select({ id: users.id, email: users.email, openId: users.openId }).from(users).where(eq(users.canonicalPersonId, personId)) : [];
  const aliases = await tx.select({ userId: verifiedLoginAliases.canonicalUserId, email: verifiedLoginAliases.normalizedVerifiedEmail, openId: verifiedLoginAliases.openId }).from(verifiedLoginAliases)
    .where(personId ? or(eq(verifiedLoginAliases.canonicalPersonId, personId), eq(verifiedLoginAliases.canonicalUserId, userId)) : eq(verifiedLoginAliases.canonicalUserId, userId));
  const person = personId ? (await tx.select({ email: canonicalPeople.normalizedVerifiedEmail, reviewReason: canonicalPeople.reviewReason }).from(canonicalPeople).where(eq(canonicalPeople.id, personId)).limit(1).for("update"))[0] : undefined;
  const unique = <T>(values: readonly (T | null | undefined)[]) => Array.from(new Set(values.filter((value): value is T => value !== null && value !== undefined && value !== "")));
  return {
    requestId, userId, personId,
    accountIds: unique([account.id, ...siblings.map(row => row.id), ...aliases.map(row => row.userId)]),
    openIds: unique([account.openId, ...siblings.map(row => row.openId), ...aliases.map(row => row.openId)]),
    emails: unique([account.email, ...siblings.map(row => row.email), ...aliases.map(row => row.email), person?.email]),
    identityReviewPending: Boolean(person?.reviewReason),
  };
}

async function lockRequest(tx: Transaction, requestId: number) {
  return (await tx.select({ id: privacyRequests.id, userId: privacyRequests.userId, status: privacyRequests.status, resolution: privacyRequests.resolution })
    .from(privacyRequests).where(and(eq(privacyRequests.id, requestId), eq(privacyRequests.kind, "erasure"))).limit(1).for("update"))[0];
}
async function lockRecovery(tx: Transaction, requestId: number) {
  return (await tx.select().from(privacyErasureRecovery).where(eq(privacyErasureRecovery.requestId, requestId)).limit(1).for("update"))[0];
}

export type ErasureRecoveryPersistence = {
  loadRecovery(requestId: number): Promise<ErasureRecoveryReceipt | undefined>;
  ensureRecovery(input: {
    requestId: number; subject: ErasureSubject; legacy: LegacyErasureRecovery; noticeKey: string; messageDigest: string; now: Date;
  }): Promise<ErasureRecoveryReceipt>;
  claimRecoveryLease(input: { requestId: number; leaseToken: string; expectedRevision: number; expectedFence: number; now: Date }): Promise<ErasureRecoveryReceipt | null>;
  renewRecoveryLease(input: { requestId: number; leaseToken: string; expectedRevision: number; expectedFence: number; now: Date }): Promise<ErasureRecoveryReceipt | null>;
  saveRecovery(input: {
    expected: { requestId: number; revision: number; fence: number; leaseToken: string | null };
    next: ErasureRecoveryReceipt;
    request?: { resolution: string; completed: boolean; adminUserId: number; now: Date };
  }): Promise<ErasureRecoveryReceipt | null>;
};

export function createDbErasureRecoveryStore(db: ErasureDatabase): ErasureRecoveryPersistence {
  return {
    async loadRecovery(requestId) {
      const row = (await db.select().from(privacyErasureRecovery).where(eq(privacyErasureRecovery.requestId, requestId)).limit(1))[0];
      return row ? receiptFromRecoveryRow(row) : undefined;
    },
    async ensureRecovery(input) {
      return db.transaction(async tx => {
        if (!await lockRequest(tx, input.requestId)) throw new Error("Privacy request not found");
        const existing = await lockRecovery(tx, input.requestId);
        if (existing) return receiptFromRecoveryRow(existing);
        if (input.legacy.kind === "invalid") throw new Error("Stored erasure progress is invalid");
        const fresh = await resolveSubjectInTx(tx, input.requestId, input.subject.userId);
        if (!fresh) throw new Error("Privacy request subject not found");
        if (fresh.identityReviewPending) throw new Error("Identity review pending");
        if (fresh.emails.some(email => isFounderSuperAdmin(email))) throw new FounderProtectedError();
        const scope = recoverySubject(fresh);
        if (!sameScope(scope, recoverySubject(input.subject))) throw new Error("Subject scope changed; reload the request");
        const legacyNotice = input.legacy.kind === "legacy" && input.legacy.noticeMayHaveBeenSent ? "uncertain" : "none";
        const receipt = initialErasureRecoveryReceipt({
          requestId: input.requestId, subject: scope, legacyNotice, noticeKey: input.noticeKey, messageDigest: input.messageDigest, now: input.now,
        });
        await tx.insert(privacyErasureRecovery).values(recoveryRowValues(receipt));
        return receipt;
      });
    },
    async claimRecoveryLease(input) {
      return db.transaction(async tx => {
        if (!await lockRequest(tx, input.requestId)) return null;
        const row = await lockRecovery(tx, input.requestId);
        if (!row) return null;
        const current = receiptFromRecoveryRow(row);
        if (current.revision !== input.expectedRevision || current.fence !== input.expectedFence || current.lease !== null) return null;
        const next = claimErasureRecoveryLease(current, input.leaseToken, input.now);
        const updated = await tx.update(privacyErasureRecovery).set(recoveryRowValues(next))
          .where(and(eq(privacyErasureRecovery.requestId, input.requestId), eq(privacyErasureRecovery.revision, input.expectedRevision),
            eq(privacyErasureRecovery.fence, input.expectedFence), isNull(privacyErasureRecovery.leaseToken)));
        return affectedRows(updated) === 1 ? next : null;
      });
    },
    async renewRecoveryLease(input) {
      return db.transaction(async tx => {
        if (!await lockRequest(tx, input.requestId)) return null;
        const row = await lockRecovery(tx, input.requestId);
        if (!row) return null;
        const current = receiptFromRecoveryRow(row);
        if (current.revision !== input.expectedRevision || current.fence !== input.expectedFence || current.lease?.token !== input.leaseToken) return null;
        const next = renewErasureRecoveryLease(current, input.leaseToken, input.now);
        if (!next) return null;
        const updated = await tx.update(privacyErasureRecovery).set(recoveryRowValues(next))
          .where(and(eq(privacyErasureRecovery.requestId, input.requestId), eq(privacyErasureRecovery.revision, input.expectedRevision),
            eq(privacyErasureRecovery.fence, input.expectedFence), eq(privacyErasureRecovery.leaseToken, input.leaseToken)));
        return affectedRows(updated) === 1 ? next : null;
      });
    },
    async saveRecovery(input) {
      const next = erasureRecoveryReceiptSchema.parse(input.next);
      return db.transaction(async tx => {
        if (!await lockRequest(tx, next.requestId)) return null;
        const row = await lockRecovery(tx, next.requestId);
        if (!row) return null;
        const current = receiptFromRecoveryRow(row);
        if (current.revision !== input.expected.revision || current.fence !== input.expected.fence) return null;
        if ((current.lease?.token ?? null) !== input.expected.leaseToken) return null;
        if (!immutableMatches(current, next)) throw new Error("Erasure recovery receipt immutable bindings changed");
        if (next.revision !== current.revision + 1) throw new Error("Erasure recovery revision must advance by one");
        if (next.updatedAt < current.updatedAt) return null;
        if (current.lease === null) {
          if (next.lease !== null) throw new Error("saveRecovery cannot acquire a lease");
          if (next.fence !== current.fence) throw new Error("A fence cannot advance without a new lease or expiry cancellation");
        } else {
          const activeAtWrite = next.updatedAt <= current.lease.expiresAt;
          if (next.lease !== null) {
            if (next.lease.token !== current.lease.token) throw new Error("saveRecovery cannot change the lease token");
            if (!activeAtWrite) return null;
            if (next.fence !== current.fence) throw new Error("Lease renewal cannot advance the fence");
          } else {
            const leaseExpired = next.updatedAt >= current.lease.expiresAt;
            const expiryPurge = current.recipient.state === "encrypted" && next.recipient.state === "purged"
              && next.updatedAt >= current.recipient.expiresAt && next.fence === current.fence + 1;
            const expiryCancellation = (leaseExpired || expiryPurge) && next.fence === current.fence + 1;
            const normalRelease = next.updatedAt <= current.lease.expiresAt && next.fence === current.fence;
            if (!expiryCancellation && !normalRelease) return null;
          }
        }
        if (input.request?.completed && next.completedAt === null) throw new Error("Cannot complete a request without a completed receipt");
        if (input.request && input.request.resolution.length > 500) throw new Error("Resolution exceeds the stored limit");
        const updated = await tx.update(privacyErasureRecovery).set(recoveryRowValues(next))
          .where(and(eq(privacyErasureRecovery.requestId, next.requestId), eq(privacyErasureRecovery.revision, current.revision),
            eq(privacyErasureRecovery.fence, current.fence), current.lease ? eq(privacyErasureRecovery.leaseToken, current.lease.token) : isNull(privacyErasureRecovery.leaseToken)));
        if (affectedRows(updated) !== 1) return null;
        if (input.request) {
          const scope = and(eq(privacyRequests.id, next.requestId), eq(privacyRequests.kind, "erasure"), eq(privacyRequests.status, "in_review"));
          const changed = input.request.completed
            ? await tx.update(privacyRequests).set({ status: "completed", activeKey: null, resolution: input.request.resolution, reviewedByUserId: input.request.adminUserId, reviewedAt: input.request.now }).where(scope)
            : await tx.update(privacyRequests).set({ resolution: input.request.resolution }).where(scope);
          if (affectedRows(changed) !== 1) throw new ErasureRecoveryConflictError();
        }
        return next;
      });
    },
  };
}

/** Bounded oldest-first due work for the recovery tick: expired envelopes and expired sending leases. */
export async function listDueErasureRecoveryRequestIds(db: ErasureDatabase, now: Date, limit = 25): Promise<number[]> {
  const nowSql = toSqlTime(now.toISOString());
  const rows = await db.select({ requestId: privacyErasureRecovery.requestId }).from(privacyErasureRecovery)
    .where(or(
      and(eq(privacyErasureRecovery.recipientState, "encrypted"), lte(privacyErasureRecovery.recipientExpiresAt, nowSql)),
      and(eq(privacyErasureRecovery.noticeState, "sending"), lte(privacyErasureRecovery.leaseExpiresAt, nowSql)),
    ))
    .orderBy(asc(privacyErasureRecovery.updatedAt), asc(privacyErasureRecovery.requestId))
    .limit(Math.max(1, Math.min(limit, 100)));
  return rows.map(row => row.requestId);
}

/** Readback proof that the envelope columns are actually null after a purge. */
export async function confirmErasureRecipientPurged(db: ErasureDatabase, requestId: number): Promise<boolean> {
  const row = (await db.select({
    recipientState: privacyErasureRecovery.recipientState, recipientPurgedAt: privacyErasureRecovery.recipientPurgedAt,
    recipientAlgorithm: privacyErasureRecovery.recipientAlgorithm, recipientKeyId: privacyErasureRecovery.recipientKeyId,
    recipientIv: privacyErasureRecovery.recipientIv, recipientTag: privacyErasureRecovery.recipientTag,
    recipientCiphertext: privacyErasureRecovery.recipientCiphertext,
  }).from(privacyErasureRecovery).where(eq(privacyErasureRecovery.requestId, requestId)).limit(1))[0];
  return Boolean(row && row.recipientState === "purged" && row.recipientPurgedAt !== null
    && row.recipientAlgorithm === null && row.recipientKeyId === null && row.recipientIv === null
    && row.recipientTag === null && row.recipientCiphertext === null);
}
