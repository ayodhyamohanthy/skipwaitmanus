import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { canonicalPeople, feedbackStatusWrites, userFeedback, users } from "../drizzle/schema";
import {
  feedbackAdminStatusSchema, feedbackAdminStatusResultSchema,
  type FeedbackAdminStatus, type FeedbackAdminStatusResult,
} from "../shared/feedback";
import { isDuplicateKeyError } from "./dbErrors";
import { FeedbackStoreError, type FeedbackActor, type FeedbackDatabase } from "./feedbackStoreTypes";

type Transaction = Parameters<Parameters<FeedbackDatabase["transaction"]>[0]>[0];
type StatusReceipt = typeof feedbackStatusWrites.$inferSelect;
const idSchema = z.number().int().min(1).max(2_147_483_647);
const actorSchema = z.strictObject({
  actorDigest: z.string().regex(/^[0-9a-f]{64}$/),
  account: z.strictObject({ userId: idSchema, canonicalPersonId: idSchema.nullable(),
    verifiedEmail: z.string().trim().max(320).email().nullable() }).nullable(),
});
const clockSchema = z.date().min(new Date("1000-01-01T00:00:00.000Z")).max(new Date("9999-12-31T23:59:59.999Z"));

function prepare(feedbackId: number, input: FeedbackAdminStatus, actor: FeedbackActor, now: Date) {
  const target = idSchema.safeParse(feedbackId), body = feedbackAdminStatusSchema.safeParse(input);
  const identity = actorSchema.safeParse(actor), clock = clockSchema.safeParse(now);
  if (!target.success || !body.success || !identity.success || !clock.success) throw new FeedbackStoreError("invalid_submission");
  if (!identity.data.account) throw new FeedbackStoreError("identity_required");
  // Fixed field order; mutable target state, reviewer and retry time are never body identity.
  const canonical = { feedbackId: target.data, status: body.data.status, adminNote: body.data.adminNote || null };
  return { ...canonical, clientRequestId: body.data.clientRequestId.toLowerCase(), actorDigest: identity.data.actorDigest,
    account: identity.data.account, now: new Date(clock.data.getTime()),
    payloadHash: createHash("sha256").update(JSON.stringify(canonical)).digest("hex") };
}
type Prepared = ReturnType<typeof prepare>;

async function lockAccount(tx: Transaction, account: Prepared["account"]) {
  // Match endAccess/erasure: user -> canonical person -> target. All reads are current locking reads.
  const [user] = await tx.select({ id: users.id, canonicalPersonId: users.canonicalPersonId, suspended: users.suspended })
    .from(users).where(eq(users.id, account.userId)).limit(1).for("update");
  if (!user || user.suspended || user.canonicalPersonId !== account.canonicalPersonId) throw new FeedbackStoreError("account_unavailable");
  if (user.canonicalPersonId !== null) {
    const [person] = await tx.select({ id: canonicalPeople.id, suspended: canonicalPeople.suspended }).from(canonicalPeople)
      .where(eq(canonicalPeople.id, user.canonicalPersonId)).limit(1).for("update");
    if (!person || person.suspended) throw new FeedbackStoreError("account_unavailable");
  }
}
function project(receipt: Pick<StatusReceipt, "status" | "adminNote" | "reviewedAt">): FeedbackAdminStatusResult {
  const parsed = feedbackAdminStatusResultSchema.safeParse({ ok: true, status: receipt.status,
    adminNote: receipt.adminNote, reviewedAt: receipt.reviewedAt.toISOString() });
  if (!parsed.success) throw new FeedbackStoreError("storage_unavailable");
  return parsed.data;
}
function authorizeReplay(receipt: StatusReceipt, prepared: Prepared) {
  if (receipt.actorDigest !== prepared.actorDigest || receipt.payloadHash !== prepared.payloadHash ||
    receipt.feedbackId !== prepared.feedbackId || receipt.reviewedByUserId !== prepared.account.userId) {
    throw new FeedbackStoreError("conflict");
  }
}
function isDeadlock(error: Error, depth = 0): boolean {
  if (("code" in error && error.code === "ER_LOCK_DEADLOCK") || ("errno" in error && error.errno === 1213)) return true;
  return depth < 4 && error.cause instanceof Error && isDeadlock(error.cause, depth + 1);
}
async function writeTransaction(tx: Transaction, prepared: Prepared): Promise<FeedbackAdminStatusResult | null> {
  await lockAccount(tx, prepared.account);
  // Lock the parent before its receipts so erasure's cascading delete has the same order.
  const [target] = await tx.select({ id: userFeedback.id, createdAt: userFeedback.createdAt }).from(userFeedback)
    .where(eq(userFeedback.id, prepared.feedbackId)).limit(1).for("update");
  const [receipt] = await tx.select().from(feedbackStatusWrites)
    .where(eq(feedbackStatusWrites.clientRequestId, prepared.clientRequestId)).limit(1).for("update");
  // A globally reused key must conflict even if the newly requested target does not exist.
  if (receipt) authorizeReplay(receipt, prepared);
  if (!target) return null;
  if (prepared.now < target.createdAt) throw new FeedbackStoreError("invalid_submission");
  if (receipt) return project(receipt);
  const committed = {
    clientRequestId: prepared.clientRequestId, actorDigest: prepared.actorDigest, payloadHash: prepared.payloadHash,
    feedbackId: prepared.feedbackId, status: prepared.status, adminNote: prepared.adminNote,
    reviewedByUserId: prepared.account.userId, reviewedAt: prepared.now,
  } satisfies typeof feedbackStatusWrites.$inferInsert;
  const result = project(committed);
  const [updated] = await tx.update(userFeedback).set({ status: committed.status, adminNote: committed.adminNote,
    reviewedByUserId: committed.reviewedByUserId, reviewedAt: committed.reviewedAt, updatedAt: prepared.now })
    .where(eq(userFeedback.id, prepared.feedbackId));
  if (updated.affectedRows !== 1) throw new FeedbackStoreError("storage_unavailable");
  // Never upsert: a duplicate rolls the target update back before a fresh transaction compares the winner.
  await tx.insert(feedbackStatusWrites).values(committed);
  return result;
}

/** Unmounted helper. Routes supply fresh administrator authorization, same-origin/nonce checks and auditing. */
export function createFeedbackStatusStore(database: FeedbackDatabase) {
  return {
    async write(feedbackId: number, input: FeedbackAdminStatus, actor: FeedbackActor, now: Date): Promise<FeedbackAdminStatusResult | null> {
      const prepared = prepare(feedbackId, input, actor, now);
      for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
          return await database.transaction(tx => writeTransaction(tx, prepared), { isolationLevel: "read committed" });
        } catch (error) {
          if (error instanceof FeedbackStoreError) throw error;
          if (attempt < 2 && (isDuplicateKeyError(error) || (error instanceof Error && isDeadlock(error)))) continue;
          // No raw driver message, SQL, bound values or nonce leaves this boundary.
          throw new FeedbackStoreError("storage_unavailable");
        }
      }
      throw new FeedbackStoreError("storage_unavailable");
    },
  };
}
