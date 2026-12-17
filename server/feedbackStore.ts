import { createHash, randomBytes } from "node:crypto";
import { and, desc, eq, gt, inArray, isNull, lt, or } from "drizzle-orm";
import { z } from "zod";
import { canonicalPeople, feedbackScreenshotUploads, userFeedback, users } from "../drizzle/schema";
import {
  feedbackSubmissionSchema, feedbackSubmissionResultSchema, feedbackScreenshotMetadataSchema,
  feedbackAdminListQuerySchema, feedbackAdminItemSchema, feedbackAdminListResultSchema,
  type FeedbackSubmission,
} from "../shared/feedback";
import { isDuplicateKeyError } from "./dbErrors";
import {
  FeedbackStoreError, type FeedbackActor, type FeedbackDatabase, type FeedbackInsert,
  type FeedbackRow, type FeedbackStore, type FeedbackUploadRow,
} from "./feedbackStoreTypes";

type Transaction = Parameters<Parameters<FeedbackDatabase["transaction"]>[0]>[0];
const id = z.number().int().min(1).max(2_147_483_647);
const actorSchema = z.strictObject({ actorDigest: z.string().regex(/^[0-9a-f]{64}$/), account: z.strictObject({
  userId: id, canonicalPersonId: id.nullable(), verifiedEmail: z.string().trim().max(320).email().nullable(),
}).nullable() });
function prepare(input: FeedbackSubmission) {
  const parsed = feedbackSubmissionSchema.safeParse(input);
  if (!parsed.success) throw new FeedbackStoreError("invalid_submission");
  const value = parsed.data, d = value.diagnostics;
  const body = {
    clientRequestId: value.clientRequestId.toLowerCase(), feedbackType: value.feedbackType, description: value.description,
    stepsToReproduce: value.stepsToReproduce || null, sendAsUser: value.sendAsUser, contactEmail: value.contactEmail ?? null,
    diagnostics: d === null ? null : { pathname: d.pathname, viewport: { width: d.viewport.width, height: d.viewport.height },
      online: d.online, releaseSha: d.releaseSha, errors: d.errors },
    screenshotUploadId: value.screenshotUploadId?.toLowerCase() ?? null,
  };
  return { body, payloadHash: createHash("sha256").update(JSON.stringify(body)).digest("hex") };
}
type Prepared = ReturnType<typeof prepare>;
function replay(row: FeedbackRow, prepared: Prepared, actor: FeedbackActor) {
  // Never expose a reference until BOTH the opaque binding and consented ownership match.
  if (row.actorDigest !== actor.actorDigest || row.payloadHash !== prepared.payloadHash) throw new FeedbackStoreError("conflict");
  if (prepared.body.sendAsUser && (!actor.account || row.userId !== actor.account.userId ||
    row.canonicalPersonId !== actor.account.canonicalPersonId)) throw new FeedbackStoreError("conflict");
  const result = feedbackSubmissionResultSchema.safeParse({ ok: true, publicRef: row.publicRef });
  if (!result.success) throw new FeedbackStoreError("storage_unavailable");
  return result.data;
}
async function sanitized<T>(run: () => Promise<T>): Promise<T> {
  try { return await run(); } catch (error) {
    throw error instanceof FeedbackStoreError ? error : new FeedbackStoreError("storage_unavailable");
  }
}
function retryable(error: Error, depth = 0): boolean {
  if ("code" in error && (error.code === "ER_LOCK_DEADLOCK" || error.code === "ER_LOCK_WAIT_TIMEOUT")) return true;
  return depth < 4 && error.cause instanceof Error && retryable(error.cause, depth + 1);
}
async function lockAccount(tx: Transaction, actor: FeedbackActor) {
  if (!actor.account) return;
  const account = actor.account;
  // Same order as erasure's endAccess: user, then canonical person. No snapshot read precedes these locks.
  const [user] = await tx.select({ id: users.id, canonicalPersonId: users.canonicalPersonId, suspended: users.suspended })
    .from(users).where(eq(users.id, account.userId)).limit(1).for("update");
  if (!user || user.suspended || user.canonicalPersonId !== account.canonicalPersonId) throw new FeedbackStoreError("account_unavailable");
  if (user.canonicalPersonId !== null) {
    const [person] = await tx.select({ id: canonicalPeople.id, suspended: canonicalPeople.suspended }).from(canonicalPeople)
      .where(eq(canonicalPeople.id, user.canonicalPersonId)).limit(1).for("update");
    if (!person || person.suspended) throw new FeedbackStoreError("account_unavailable");
  }
}
async function checkCap(tx: Transaction, account: NonNullable<FeedbackActor["account"]>, now: Date) {
  const aliases = account.canonicalPersonId === null ? [account.userId] : (await tx.select({ id: users.id }).from(users)
    .where(eq(users.canonicalPersonId, account.canonicalPersonId))).map(row => row.id);
  const scope = account.canonicalPersonId === null ? eq(userFeedback.userId, account.userId) :
    or(eq(userFeedback.canonicalPersonId, account.canonicalPersonId), inArray(userFeedback.userId, aliases));
  // A current locking read also protects this count if the connection defaults to REPEATABLE READ.
  const recent = await tx.select({ id: userFeedback.id }).from(userFeedback).where(and(scope,
    gt(userFeedback.createdAt, new Date(now.getTime() - 86_400_000)))).limit(20).for("update");
  if (recent.length >= 20) throw new FeedbackStoreError("rate_limited");
}
function checkedUpload(row: FeedbackUploadRow | undefined, prepared: Prepared, actor: FeedbackActor, now: Date) {
  const fail = (): never => { throw new FeedbackStoreError("invalid_screenshot"); };
  if (!row || row.clientRequestId !== prepared.body.clientRequestId || row.actorDigest !== actor.actorDigest ||
    row.state !== "stored" || row.consumedAt !== null || row.consumedFeedbackId !== null || row.actualKey === null ||
    row.deletePendingAt !== null || row.deletedAt !== null || !row.storedAt || row.storedAt > now ||
    row.storedAt < row.createdAt || row.expiresAt <= now) return fail();
  // An opaque browser binding cannot transfer another person's existing cleanup obligation.
  const differentOwner = row.canonicalPersonId !== null ? actor.account?.canonicalPersonId !== row.canonicalPersonId :
    row.userId !== null && actor.account?.userId !== row.userId;
  if (differentOwner) return fail();
  const metadata = feedbackScreenshotMetadataSchema.safeParse({ mimeType: row.mimeType, byteSize: row.byteSize });
  if (!metadata.success) return fail();
  const ext = metadata.data.mimeType === "image/png" ? "png" : metadata.data.mimeType === "image/jpeg" ? "jpg" : "webp";
  const intended = new RegExp(`^feedback-screenshots/[0-9]{4}-(0[1-9]|1[0-2])/${prepared.body.screenshotUploadId}[.]${ext}$`);
  const basename = row.intendedKey.slice(0, -ext.length - 1);
  if (!intended.test(row.intendedKey) || !row.actualKey.startsWith(`${basename}_`) ||
    !new RegExp(`^[0-9a-f]{8}[.]${ext}$`).test(row.actualKey.slice(basename.length + 1))) return fail();
  return { row, metadata: metadata.data, key: row.actualKey };
}

/** Unmounted persistence facade. Callers own feature gating, origin/rate checks and authenticated admin access. */
export function createFeedbackStore(db: FeedbackDatabase): FeedbackStore {
  const find = (database: FeedbackDatabase | Transaction, requestId: string) => database.select().from(userFeedback)
    .where(eq(userFeedback.clientRequestId, requestId)).limit(1).for("update");
  return {
    submit: (input, suppliedActor, now) => sanitized(async () => {
      const prepared = prepare(input), parsedActor = actorSchema.safeParse(suppliedActor);
      if (!parsedActor.success || !(now instanceof Date) || !Number.isFinite(now.getTime())) throw new FeedbackStoreError("invalid_submission");
      const actor: FeedbackActor = parsedActor.data, body = prepared.body;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
          return await db.transaction(async tx => {
            const [existing] = await find(tx, body.clientRequestId);
            if (existing) return replay(existing, prepared, actor);
            if (actor.account && body.contactEmail !== null) throw new FeedbackStoreError("invalid_submission");
            if (body.sendAsUser && !actor.account?.verifiedEmail) throw new FeedbackStoreError("identity_required");
            await lockAccount(tx, actor);
            // The owner lock may have waited behind the first submission of this request.
            const [afterLock] = await find(tx, body.clientRequestId);
            if (afterLock) return replay(afterLock, prepared, actor);
            const owner = body.sendAsUser ? actor.account : null;
            if (owner) await checkCap(tx, owner, now);
            const [receipt] = body.screenshotUploadId === null ? [] : await tx.select().from(feedbackScreenshotUploads)
              .where(eq(feedbackScreenshotUploads.uploadId, body.screenshotUploadId)).limit(1).for("update");
            // A concurrent matching submit may have just consumed the locked screenshot.
            if (body.screenshotUploadId !== null) {
              const [afterUploadLock] = await find(tx, body.clientRequestId);
              if (afterUploadLock) return replay(afterUploadLock, prepared, actor);
            }
            const upload = body.screenshotUploadId === null ? null : checkedUpload(receipt, prepared, actor, now);
            const publicRef = `FB-${randomBytes(8).readBigUInt64BE() + BigInt(1)}`;
            const ownership = { userId: owner?.userId ?? null, canonicalPersonId: owner?.canonicalPersonId ?? null };
            const values: FeedbackInsert = { ...ownership, publicRef, clientRequestId: body.clientRequestId,
              actorDigest: actor.actorDigest, payloadHash: prepared.payloadHash, feedbackType: body.feedbackType,
              description: body.description, stepsToReproduce: body.stepsToReproduce,
              contactEmail: owner?.verifiedEmail ?? (actor.account ? null : body.contactEmail), contactEmailVerified: owner !== null,
              diagnosticsJson: body.diagnostics, screenshotKey: upload?.key ?? null, screenshotMime: upload?.metadata.mimeType ?? null,
              screenshotBytes: upload?.metadata.byteSize ?? null, status: "new", adminNote: null, reviewedByUserId: null,
              reviewedAt: null, createdAt: now, updatedAt: now };
            const [inserted] = await tx.insert(userFeedback).values(values);
            if (!Number.isInteger(inserted.insertId) || inserted.insertId <= 0) throw new FeedbackStoreError("storage_unavailable");
            if (upload) {
              const [consumed] = await tx.update(feedbackScreenshotUploads).set({ ...ownership, state: "consumed",
                consumedFeedbackId: inserted.insertId, consumedAt: now, updatedAt: now }).where(and(
                eq(feedbackScreenshotUploads.uploadId, upload.row.uploadId), eq(feedbackScreenshotUploads.state, "stored"),
                isNull(feedbackScreenshotUploads.consumedAt)));
              if (consumed.affectedRows !== 1) throw new FeedbackStoreError("invalid_screenshot");
            }
            return feedbackSubmissionResultSchema.parse({ ok: true, publicRef });
          }, { isolationLevel: "read committed" });
        } catch (error) {
          if (error instanceof FeedbackStoreError) throw error;
          if (isDuplicateKeyError(error)) {
            // The failed transaction rolled back; a fresh read sees the unique-key winner's committed result.
            const [existing] = await find(db, body.clientRequestId);
            if (existing) return replay(existing, prepared, actor);
          }
          if (attempt < 2 && error instanceof Error && (retryable(error) || isDuplicateKeyError(error))) continue;
          throw new FeedbackStoreError("storage_unavailable");
        }
      }
      throw new FeedbackStoreError("storage_unavailable");
    }),
    list: suppliedQuery => sanitized(async () => {
      const parsed = feedbackAdminListQuerySchema.safeParse(suppliedQuery);
      if (!parsed.success) throw new FeedbackStoreError("invalid_submission");
      const query = parsed.data;
      const rows = await db.select({ id: userFeedback.id, publicRef: userFeedback.publicRef, feedbackType: userFeedback.feedbackType,
        description: userFeedback.description, stepsToReproduce: userFeedback.stepsToReproduce, contactEmail: userFeedback.contactEmail,
        contactEmailVerified: userFeedback.contactEmailVerified, diagnosticsJson: userFeedback.diagnosticsJson,
        screenshotMime: userFeedback.screenshotMime, screenshotBytes: userFeedback.screenshotBytes, status: userFeedback.status,
        adminNote: userFeedback.adminNote, reviewedAt: userFeedback.reviewedAt, createdAt: userFeedback.createdAt, updatedAt: userFeedback.updatedAt,
      }).from(userFeedback).where(and(query.cursor === undefined ? undefined : lt(userFeedback.id, query.cursor),
        query.status === undefined ? undefined : eq(userFeedback.status, query.status),
        query.feedbackType === undefined ? undefined : eq(userFeedback.feedbackType, query.feedbackType)))
        .orderBy(desc(userFeedback.id)).limit(query.limit + 1);
      const items = rows.slice(0, query.limit).map(row => feedbackAdminItemSchema.parse({
        id: row.id, publicRef: row.publicRef, feedbackType: row.feedbackType, description: row.description,
        stepsToReproduce: row.stepsToReproduce, contact: row.contactEmail === null ? { kind: "anonymous" } : {
          kind: row.contactEmailVerified ? "verified_account" : "unverified_visitor", email: row.contactEmail },
        diagnostics: row.diagnosticsJson, screenshot: row.screenshotMime === null && row.screenshotBytes === null ? null : {
          mimeType: row.screenshotMime, byteSize: row.screenshotBytes }, status: row.status, adminNote: row.adminNote,
        reviewedAt: row.reviewedAt?.toISOString() ?? null, createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString(),
      }));
      return feedbackAdminListResultSchema.parse({ items, nextCursor: rows.length > query.limit ? items.at(-1)?.id ?? null : null });
    }),
  };
}
