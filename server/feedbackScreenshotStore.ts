// FEEDBACK-api (§7): durable screenshot settlement state machine over
// feedbackScreenshotUploads + feedbackScreenshotOperations. One protocol-v1 operation
// per upload; the provider upload ID is admitted under a pending CAS before any
// image bytes are sent; completion is terminal once and only once.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { and, eq, isNull, like, ne } from "drizzle-orm";
import { feedbackScreenshotOperations, feedbackScreenshotUploads, userFeedback } from "../drizzle/schema";
import { feedbackScreenshotMetadataSchema, type FeedbackScreenshotUploadRequest } from "../shared/feedback";
import {
  FeedbackNoSuchUploadError, FeedbackProviderUncertainError, type FeedbackMultipartProvider,
} from "./feedbackScreenshotR2";
import type { FeedbackActor } from "./feedbackStoreTypes";
import type { FeedbackDatabase } from "./feedbackStoreTypes";
import type { FeedbackScreenshotService, FeedbackUploadResult } from "./feedbackRouteDeps";
import { validateFeedbackScreenshot } from "../shared/feedback";

const UPLOAD_TTL_MS = 24 * 60 * 60 * 1000;
type Transaction = Parameters<Parameters<FeedbackDatabase["transaction"]>[0]>[0];
const hex8 = () => randomBytes(4).toString("hex");
const extOf = (mime: string) => mime === "image/png" ? "png" : mime === "image/jpeg" ? "jpg" : "webp";

/** The object key fixed BEFORE CreateMultipartUpload: intended basename plus a random 8-hex suffix. */
export function operationKeyFor(intendedKey: string, suffix = hex8()): string {
  const dot = intendedKey.lastIndexOf(".");
  if (dot < 0) throw new Error("intended key has no extension");
  return `${intendedKey.slice(0, dot)}_${suffix}${intendedKey.slice(dot)}`;
}

export interface FeedbackScreenshotStore extends FeedbackScreenshotService {
  /** Re-run an interrupted operation for one upload id; bounded, never starts image bytes for a cancelled upload. */
  reconcile(uploadId: string, now: Date): Promise<"settled" | "skipped">;
  /** Erasure: mark cancellation, settle the admitted operation, delete every object under the basename, confirm absence. */
  purgeUpload(uploadId: string, now: Date): Promise<"deleted" | "pending">;
}

export function createFeedbackScreenshotStore(database: FeedbackDatabase, provider: FeedbackMultipartProvider): FeedbackScreenshotStore {
  async function objectExists(uploadId: string): Promise<boolean> {
    const [op] = await database.select().from(feedbackScreenshotOperations)
      .where(eq(feedbackScreenshotOperations.uploadId, uploadId)).limit(1);
    if (!op) return false;
    return provider.headObject(op.objectKey);
  }

  async function purgeUpload(uploadId: string, now: Date): Promise<"deleted" | "pending"> {
    // Lock the owner receipt and operation together; cancellation wins before any new admission.
    const pending = await database.transaction(async tx => {
      const [upload] = await tx.select().from(feedbackScreenshotUploads)
        .where(eq(feedbackScreenshotUploads.uploadId, uploadId)).limit(1).for("update");
      if (!upload) return { done: true as const };
      const [op] = await tx.select().from(feedbackScreenshotOperations)
        .where(eq(feedbackScreenshotOperations.uploadId, uploadId)).limit(1).for("update");
      if (upload.deletedAt) return { done: true as const };
      if (op?.terminalEvidence === null && op.providerUploadId) {
        // An admitted operation must settle before any object under the basename is deleted.
        const parts = await provider.listParts({ key: op.objectKey, providerUploadId: op.providerUploadId }).catch(() => null);
        if (parts && parts.terminal) {
          await tx.update(feedbackScreenshotOperations).set({ terminalEvidence: "no_such_upload", terminalAt: now, updatedAt: now })
            .where(eq(feedbackScreenshotOperations.uploadId, uploadId));
          const [after] = await tx.select().from(feedbackScreenshotOperations).where(eq(feedbackScreenshotOperations.uploadId, uploadId)).limit(1);
          return { done: false as const, upload, op: after ?? null };
        }
        return { done: true as const, pending: true };
      }
      if (op?.terminalEvidence === null && !op.providerUploadId) {
        // Cancellation won with no admitted provider ID: lock-proven never admitted.
        await tx.update(feedbackScreenshotOperations).set({ terminalEvidence: "never_admitted", terminalAt: now, updatedAt: now })
          .where(eq(feedbackScreenshotOperations.uploadId, uploadId));
      }
      await tx.update(feedbackScreenshotUploads).set({ state: "delete_pending", deletePendingAt: upload.deletePendingAt ?? now, updatedAt: now })
        .where(eq(feedbackScreenshotUploads.uploadId, uploadId));
      const [after] = await tx.select().from(feedbackScreenshotOperations).where(eq(feedbackScreenshotOperations.uploadId, uploadId)).limit(1);
      return { done: false as const, upload, op: after ?? null };
    });
    if (pending.done) return pending.pending ? "pending" : "deleted";
    const upload = "upload" in pending ? pending.upload : null;
    const op = "op" in pending ? pending.op : null;
    if (!upload) return "deleted";
    const base = upload.intendedKey.slice(0, -extOf(upload.mimeType).length - 1);
    // Paginate the registered basename and delete every committed object, then confirm absence.
    let token: string | undefined;
    for (let page = 0; page < 20; page += 1) {
      const listed = await provider.listObjects({ prefix: `${base}_`, continuationToken: token }).catch(() => null);
      if (!listed) return "pending";
      for (const key of listed.keys) {
        await provider.deleteObject(key).catch(() => null);
      }
      if (!listed.nextToken) break;
      token = listed.nextToken;
    }
    for (const key of op?.providerUploadId || op?.objectKey ? [op?.objectKey].filter(Boolean) as string[] : []) {
      await provider.deleteObject(key).catch(() => null);
    }
    const remaining = await provider.listObjects({ prefix: `${base}_` }).catch(() => null);
    if (!remaining || remaining.keys.length > 0) return "pending";
    await database.update(feedbackScreenshotUploads).set({ state: "deleted", deletedAt: now, updatedAt: now })
      .where(eq(feedbackScreenshotUploads.uploadId, uploadId));
    return "deleted";
  }

  return {
    async upload(input: FeedbackScreenshotUploadRequest, bytes: Uint8Array, mimeType: string, actor: FeedbackActor, now: Date): Promise<FeedbackUploadResult> {
      const validation = validateFeedbackScreenshot(bytes, mimeType);
      if (!validation.ok) return { ok: false, status: 400, error: "That screenshot could not be verified as a PNG, JPEG, or WebP image." };
      const uploadId = randomUUID();
      const ext = extOf(mimeType);
      const month = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
      const intendedKey = `feedback-screenshots/${month}/${uploadId}.${ext}`;
      const objectKey = operationKeyFor(intendedKey);
      const payloadHash = createHash("sha256").update(bytes).digest("hex");
      const owner = input.sendAsUser && actor.account ? { userId: actor.account.userId, canonicalPersonId: actor.account.canonicalPersonId } : { userId: null, canonicalPersonId: null };
      // Persist the pending receipt and the fixed operation key BEFORE any provider call.
      try {
        await database.transaction(async tx => {
          await tx.insert(feedbackScreenshotUploads).values({
            uploadId, clientRequestId: input.clientRequestId, actorDigest: actor.actorDigest,
            userId: owner.userId, canonicalPersonId: owner.canonicalPersonId,
            intendedKey, mimeType, byteSize: bytes.length, state: "pending",
            expiresAt: new Date(now.getTime() + UPLOAD_TTL_MS), createdAt: now, updatedAt: now,
          });
          await tx.insert(feedbackScreenshotOperations).values({
            uploadId, objectKey, payloadHash, createdAt: now, updatedAt: now,
          });
        });
      } catch { return { ok: false, status: 503, error: "Screenshot upload is temporarily unavailable. Remove the screenshot to submit now, or try again later." }; }

      let providerUploadId: string;
      try {
        providerUploadId = await provider.createMultipart({ key: objectKey, contentType: mimeType, uploadId });
      } catch {
        // The empty initiation may exist; a later bounded reconcile reclaims it. No bytes were sent.
        return { ok: false, status: 503, error: "Screenshot upload is temporarily unavailable. Remove the screenshot to submit now, or try again later." };
      }
      // Admit the provider ID only while the receipt is still pending and owned (CAS).
      const admitted = await database.transaction(async tx => {
        const [upload] = await tx.select().from(feedbackScreenshotUploads).where(eq(feedbackScreenshotUploads.uploadId, uploadId)).limit(1).for("update");
        const [op] = await tx.select().from(feedbackScreenshotOperations).where(eq(feedbackScreenshotOperations.uploadId, uploadId)).limit(1).for("update");
        if (!upload || upload.state !== "pending" || upload.deletePendingAt !== null || !op || op.providerUploadId !== null) return false;
        await tx.update(feedbackScreenshotOperations).set({ providerUploadId, updatedAt: now }).where(and(eq(feedbackScreenshotOperations.uploadId, uploadId), isNull(feedbackScreenshotOperations.providerUploadId)));
        return true;
      });
      if (!admitted) {
        await provider.abortMultipart({ key: objectKey, providerUploadId }).catch(() => undefined);
        return { ok: false, status: 503, error: "Screenshot upload is temporarily unavailable. Remove the screenshot to submit now, or try again later." };
      }

      let etag: string;
      try {
        ({ etag } = await provider.uploadPart({ key: objectKey, providerUploadId, bytes }));
      } catch {
        await this.reconcile(uploadId, now).catch(() => undefined);
        return { ok: false, status: 503, error: "Screenshot upload is temporarily unavailable. Remove the screenshot to submit now, or try again later." };
      }
      await database.update(feedbackScreenshotOperations).set({ partETag: etag, updatedAt: now }).where(eq(feedbackScreenshotOperations.uploadId, uploadId));
      try {
        await provider.completeMultipart({ key: objectKey, providerUploadId, etag });
      } catch {
        await this.reconcile(uploadId, now).catch(() => undefined);
        return { ok: false, status: 503, error: "Screenshot upload is temporarily unavailable. Remove the screenshot to submit now, or try again later." };
      }
      // Completion success is terminal for the provider ID.
      const committed = await database.transaction(async tx => {
        const [op] = await tx.select().from(feedbackScreenshotOperations).where(eq(feedbackScreenshotOperations.uploadId, uploadId)).limit(1).for("update");
        if (!op || op.terminalEvidence !== null) return false;
        await tx.update(feedbackScreenshotOperations).set({ terminalEvidence: "completed", terminalAt: now, updatedAt: now })
          .where(and(eq(feedbackScreenshotOperations.uploadId, uploadId), isNull(feedbackScreenshotOperations.terminalEvidence)));
        const [upload] = await tx.select().from(feedbackScreenshotUploads).where(eq(feedbackScreenshotUploads.uploadId, uploadId)).limit(1).for("update");
        if (!upload || upload.state !== "pending" || upload.deletePendingAt !== null) return false;
        await tx.update(feedbackScreenshotUploads).set({ state: "stored", actualKey: objectKey, storedAt: now, updatedAt: now }).where(eq(feedbackScreenshotUploads.uploadId, uploadId));
        return true;
      });
      if (!committed) return { ok: false, status: 503, error: "Screenshot upload is temporarily unavailable. Remove the screenshot to submit now, or try again later." };
      return { ok: true, uploadId };
    },

    async adminUrl(feedbackId: number): Promise<string | null> {
      const [row] = await database.select({ key: userFeedback.screenshotKey }).from(userFeedback)
        .where(and(eq(userFeedback.id, feedbackId), ne(userFeedback.screenshotKey, ""))).limit(1);
      if (!row?.key) return null;
      try { return await provider.signedGetUrl(row.key); } catch { return null; }
    },

    async reconcile(uploadId: string, now: Date): Promise<"settled" | "skipped"> {
      const [upload] = await database.select().from(feedbackScreenshotUploads).where(eq(feedbackScreenshotUploads.uploadId, uploadId)).limit(1);
      const [op] = await database.select().from(feedbackScreenshotOperations).where(eq(feedbackScreenshotOperations.uploadId, uploadId)).limit(1);
      if (!upload || !op || op.terminalEvidence !== null) return "settled";
      if (!op.providerUploadId) {
        // An empty initiation whose ID was never admitted can only be reclaimed by exact-key listing.
        const listed = await provider.listObjects({ prefix: op.objectKey, continuationToken: undefined }).catch(() => null);
        if (!listed) return "skipped";
        // No committed object exists and no ID was admitted under a live lock; record never_admitted only when
        // the receipt itself is still pending and cancelled/dead. Otherwise leave recovery open.
        return "skipped";
      }
      try {
        if (!op.partETag) {
          const parts = await provider.listParts({ key: op.objectKey, providerUploadId: op.providerUploadId });
          if (parts.terminal) {
            await database.update(feedbackScreenshotOperations).set({ terminalEvidence: "no_such_upload", terminalAt: now, updatedAt: now })
              .where(and(eq(feedbackScreenshotOperations.uploadId, uploadId), isNull(feedbackScreenshotOperations.terminalEvidence)));
            return "settled";
          }
          if (parts.parts.length === 0) {
            // No part was ever accepted: abort the empty operation so nothing can commit later.
            await provider.abortMultipart({ key: op.objectKey, providerUploadId: op.providerUploadId }).catch(() => undefined);
            await database.update(feedbackScreenshotOperations).set({ terminalEvidence: "no_such_upload", terminalAt: now, updatedAt: now })
              .where(and(eq(feedbackScreenshotOperations.uploadId, uploadId), isNull(feedbackScreenshotOperations.terminalEvidence)));
            return "settled";
          }
          return "skipped";
        }
        // A part was accepted and stored: complete against the same ID and original part list.
        await provider.completeMultipart({ key: op.objectKey, providerUploadId: op.providerUploadId, etag: op.partETag });
        await database.transaction(async tx => {
          await tx.update(feedbackScreenshotOperations).set({ terminalEvidence: "completed", terminalAt: now, updatedAt: now })
            .where(and(eq(feedbackScreenshotOperations.uploadId, uploadId), isNull(feedbackScreenshotOperations.terminalEvidence)));
          const [current] = await tx.select().from(feedbackScreenshotUploads).where(eq(feedbackScreenshotUploads.uploadId, uploadId)).limit(1).for("update");
          if (current && current.state === "pending" && current.deletePendingAt === null) {
            await tx.update(feedbackScreenshotUploads).set({ state: "stored", actualKey: op.objectKey, storedAt: now, updatedAt: now }).where(eq(feedbackScreenshotUploads.uploadId, uploadId));
          }
        });
        return "settled";
      } catch (error) {
        if (error instanceof FeedbackNoSuchUploadError) {
          await database.update(feedbackScreenshotOperations).set({ terminalEvidence: "no_such_upload", terminalAt: now, updatedAt: now })
            .where(and(eq(feedbackScreenshotOperations.uploadId, uploadId), isNull(feedbackScreenshotOperations.terminalEvidence)));
          return "settled";
        }
        if (error instanceof FeedbackProviderUncertainError) return "skipped";
        return "skipped";
      }
    },

    purgeUpload,
  };
}
