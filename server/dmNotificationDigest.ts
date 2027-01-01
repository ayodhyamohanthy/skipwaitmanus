// FIRSTVISIT-seeker-email-steps (packet §2.4): hourly digest of the unread direct-message outbox.
//
// server/db.ts has written directMessageNotificationOutbox on every direct message since D-067, but
// nothing read it. Each hour this job groups due unread rows by recipient and sends at most one
// short email per recipient per UTC day with a direct link to /messages. Rows are claimed with a
// short lease, marked sent only after the provider accepts, and marked failed with a one-hour retry
// on refusal/error; skipped rows (already read or no usable address) are closed without an email.
// The daily cap is stored on the outbox row itself: a sent row's nextAttemptAt is its sent time, so
// a later message the same UTC day waits for the next day. Inert while the shared switch is off.
import { and, asc, eq, gte, inArray, isNull, lt, lte, or, sql } from "drizzle-orm";
import { directMessageNotificationOutbox, messages, users } from "../drizzle/schema";
import { configuredPublicOrigin } from "./_core/authPostGuard";
import { getDb } from "./db";
import { sendTransactionalEmail, type TransactionalEmailResult } from "./emailDelivery";
import { JobRunStoreUnavailableError } from "./jobRunStore";
import { emailStepsEnabled } from "./referrerAskView";
import { captureServerError } from "./sentry";
import { blockedCounterpartsFailOpen } from "./blockedPairs";
import type { JobRunContext, JobRunOutput } from "./scheduledJobRunner";

export const DM_NOTIFICATION_DIGEST_JOB = "dm-notification-digest" as const;
export const DM_NOTIFICATION_DIGEST_BATCH = 200;
export const DM_NOTIFICATION_DIGEST_OUTBOX_LEASE_MS = 15 * 60_000;
export const DM_NOTIFICATION_DIGEST_RETRY_MS = 60 * 60_000;
export const DM_NOTIFICATION_DIGEST_MAX_ATTEMPTS = 5;
const DAY_MS = 24 * 60 * 60_000;

export type DmNotificationOutboxCandidate = {
  id: number;
  messageId: number;
  recipientId: number;
  senderId: number;
  attemptCount: number;
  readAt: Date | null;
};

export type DmNotificationDigestEmail = { subject: string; text: string; html: string };
export type DmNotificationDigestSendInput = DmNotificationDigestEmail & { to: string };

export type DmNotificationDigestDeps = {
  enabled: () => boolean;
  listDue: (now: Date, limit: number) => Promise<DmNotificationOutboxCandidate[]>;
  hasSentDigestToday: (recipientIds: readonly number[], dayStart: Date, dayEnd: Date) => Promise<ReadonlySet<number>>;
  getRecipientEmail: (recipientId: number) => Promise<string | null>;
  claim: (ids: readonly number[], now: Date, leaseUntil: Date) => Promise<readonly number[]>;
  markSent: (ids: readonly number[], sentAt: Date) => Promise<void>;
  markSkipped: (ids: readonly number[]) => Promise<void>;
  markFailed: (ids: readonly number[], now: Date, nextAttemptAt: Date) => Promise<void>;
  sendEmail: (input: DmNotificationDigestSendInput) => Promise<Pick<TransactionalEmailResult, "sent" | "reason">>;
  /** DM-block-enforcement (D-600000000000): the sender ids blocked with the recipient (either direction), fail-open. */
  blocked: (recipientId: number, senderIds: readonly number[]) => Promise<ReadonlySet<number>>;
  origin: () => string | undefined;
  capture: (error: unknown, context: Record<string, unknown>) => void;
};

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

/** The digest carries only the unread count and the direct messages link: no body, sender or subject. */
export function buildDmNotificationDigestEmail(input: { count: number; messagesUrl: string }): DmNotificationDigestEmail {
  const count = Math.max(1, Math.trunc(input.count));
  const noun = count === 1 ? "message" : "messages";
  const subject = `You have ${count} unread ${noun} on SkipWait`;
  const text = [
    `You have ${count} unread ${noun} on SkipWait.`,
    "",
    `Open your messages: ${input.messagesUrl}`,
    "",
    "You get at most one message digest email a day.",
  ].join("\n");
  const html = `<main style="max-width:560px;margin:0 auto;padding:24px;font-family:Arial,'Helvetica Neue',sans-serif;color:#0a0a0a"><h1 style="margin:0;font-size:22px">You have ${count} unread ${noun} on SkipWait.</h1>`
    + `<p style="margin:14px 0 0;line-height:1.5">Open your messages to read ${count === 1 ? "it" : "them"}.</p>`
    + `<a href="${escapeHtml(input.messagesUrl)}" style="display:block;margin-top:20px;border-radius:2px;background:#131311;padding:14px;color:#f4f4f1;text-align:center;font-weight:700;text-decoration:none">Open your messages</a>`
    + `<p style="margin:16px 0 0;font-size:13px;line-height:1.5;color:#3f3f46">You get at most one message digest email a day.</p></main>`;
  return { subject, text, html };
}

const utcDayBounds = (now: Date): readonly [Date, Date] => {
  const start = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return [new Date(start), new Date(start + DAY_MS)];
};

const dueCondition = (now: Date) => and(
  lt(directMessageNotificationOutbox.attemptCount, DM_NOTIFICATION_DIGEST_MAX_ATTEMPTS),
  or(
    and(inArray(directMessageNotificationOutbox.status, ["pending", "failed"]), or(isNull(directMessageNotificationOutbox.nextAttemptAt), lte(directMessageNotificationOutbox.nextAttemptAt, now))),
    and(eq(directMessageNotificationOutbox.status, "leased"), lte(directMessageNotificationOutbox.nextAttemptAt, now)),
  ),
);

export async function listDueDmOutbox(now: Date, limit: number): Promise<DmNotificationOutboxCandidate[]> {
  const db = await getDb();
  if (!db) throw new JobRunStoreUnavailableError();
  const rows = await db.select({
    id: directMessageNotificationOutbox.id,
    messageId: directMessageNotificationOutbox.messageId,
    recipientId: directMessageNotificationOutbox.recipientId,
    senderId: messages.senderId,
    attemptCount: directMessageNotificationOutbox.attemptCount,
    readAt: messages.readAt,
  }).from(directMessageNotificationOutbox)
    .innerJoin(messages, eq(messages.id, directMessageNotificationOutbox.messageId))
    .innerJoin(users, eq(users.id, directMessageNotificationOutbox.recipientId))
    .where(and(eq(users.suspended, false), dueCondition(now)))
    .orderBy(asc(directMessageNotificationOutbox.createdAt), asc(directMessageNotificationOutbox.id))
    .limit(limit);
  return rows;
}

export async function recipientsWithSentDmDigestToday(recipientIds: readonly number[], dayStart: Date, dayEnd: Date): Promise<Set<number>> {
  if (!recipientIds.length) return new Set();
  const db = await getDb();
  if (!db) throw new JobRunStoreUnavailableError();
  const rows = await db.select({ recipientId: directMessageNotificationOutbox.recipientId })
    .from(directMessageNotificationOutbox)
    .where(and(
      inArray(directMessageNotificationOutbox.recipientId, [...recipientIds]),
      eq(directMessageNotificationOutbox.status, "sent"),
      gte(directMessageNotificationOutbox.nextAttemptAt, dayStart),
      lt(directMessageNotificationOutbox.nextAttemptAt, dayEnd),
    ));
  return new Set(rows.map(row => row.recipientId));
}

export async function getDmDigestRecipientEmail(recipientId: number): Promise<string | null> {
  const db = await getDb();
  if (!db) throw new JobRunStoreUnavailableError();
  const [row] = await db.select({ email: users.email, suspended: users.suspended }).from(users).where(eq(users.id, recipientId)).limit(1);
  if (!row || row.suspended) return null;
  const email = typeof row.email === "string" ? row.email.trim() : "";
  return email && email.includes("@") ? email : null;
}

export async function claimDmOutboxRows(ids: readonly number[], now: Date, leaseUntil: Date): Promise<readonly number[]> {
  if (!ids.length) return [];
  const db = await getDb();
  if (!db) throw new JobRunStoreUnavailableError();
  const claimed: number[] = [];
  for (const id of ids) {
    const updated = await db.update(directMessageNotificationOutbox)
      .set({ status: "leased", attemptCount: sql`${directMessageNotificationOutbox.attemptCount} + 1`, nextAttemptAt: leaseUntil })
      .where(and(eq(directMessageNotificationOutbox.id, id), dueCondition(now)));
    if (Number(updated[0]?.affectedRows ?? 0) === 1) claimed.push(id);
  }
  return claimed;
}

export async function markDmOutboxSent(ids: readonly number[], sentAt: Date): Promise<void> {
  if (!ids.length) return;
  const db = await getDb();
  if (!db) throw new JobRunStoreUnavailableError();
  await db.update(directMessageNotificationOutbox).set({ status: "sent", nextAttemptAt: sentAt })
    .where(and(inArray(directMessageNotificationOutbox.id, [...ids]), eq(directMessageNotificationOutbox.status, "leased")));
}

export async function markDmOutboxSkipped(ids: readonly number[]): Promise<void> {
  if (!ids.length) return;
  const db = await getDb();
  if (!db) throw new JobRunStoreUnavailableError();
  await db.update(directMessageNotificationOutbox).set({ status: "sent", nextAttemptAt: null })
    .where(inArray(directMessageNotificationOutbox.id, [...ids]));
}

export async function markDmOutboxFailed(ids: readonly number[], _now: Date, nextAttemptAt: Date): Promise<void> {
  if (!ids.length) return;
  const db = await getDb();
  if (!db) throw new JobRunStoreUnavailableError();
  await db.update(directMessageNotificationOutbox).set({ status: "failed", nextAttemptAt })
    .where(and(inArray(directMessageNotificationOutbox.id, [...ids]), eq(directMessageNotificationOutbox.status, "leased")));
}

export async function blockedDmDigestSenders(recipientId: number, senderIds: readonly number[]): Promise<ReadonlySet<number>> {
  const db = await getDb();
  if (!db) throw new JobRunStoreUnavailableError();
  return blockedCounterpartsFailOpen(db, recipientId, senderIds, "dm_digest");
}

const defaultDeps: DmNotificationDigestDeps = {
  enabled: () => emailStepsEnabled(),
  listDue: listDueDmOutbox,
  hasSentDigestToday: recipientsWithSentDmDigestToday,
  getRecipientEmail: getDmDigestRecipientEmail,
  claim: claimDmOutboxRows,
  markSent: markDmOutboxSent,
  markSkipped: markDmOutboxSkipped,
  markFailed: markDmOutboxFailed,
  sendEmail: input => sendTransactionalEmail(input),
  blocked: blockedDmDigestSenders,
  origin: configuredPublicOrigin,
  capture: (error, context) => captureServerError(error, context),
};

export function createDmNotificationDigest(overrides: Partial<DmNotificationDigestDeps> = {}) {
  const deps: DmNotificationDigestDeps = { ...defaultDeps, ...overrides };
  return async ({ nowMs }: JobRunContext): Promise<JobRunOutput> => {
    const output: JobRunOutput = { processed: 0, failed: 0 };
    if (!deps.enabled()) return output;
    const now = new Date(nowMs);
    const rows = await deps.listDue(now, DM_NOTIFICATION_DIGEST_BATCH);
    if (!rows.length) return output;
    const readIds = rows.filter(row => row.readAt !== null).map(row => row.id);
    const unread = rows.filter(row => row.readAt === null);
    if (readIds.length) await deps.markSkipped(readIds);
    if (!unread.length) return output;
    const groups = new Map<number, DmNotificationOutboxCandidate[]>();
    for (const row of unread) groups.set(row.recipientId, [...(groups.get(row.recipientId) ?? []), row]);
    // DM-block-enforcement (D-600000000000): a message from a sender blocked with the recipient (either direction) is
    // skipped like a read row — it never counts toward the "You have N unread messages" email.
    const blockedIds: number[] = [];
    for (const recipientId of Array.from(groups.keys())) {
      const items = groups.get(recipientId) ?? [];
      const senderIds = Array.from(new Set(items.map(item => item.senderId)));
      let blocked: ReadonlySet<number> = new Set();
      try { blocked = await deps.blocked(recipientId, senderIds); }
      catch (error) { deps.capture(error, { job: DM_NOTIFICATION_DIGEST_JOB, recipientId, area: "dm_digest" }); }
      if (!blocked.size) continue;
      const visible: DmNotificationOutboxCandidate[] = [];
      for (const item of items) {
        if (blocked.has(item.senderId)) blockedIds.push(item.id); else visible.push(item);
      }
      if (visible.length) groups.set(recipientId, visible); else groups.delete(recipientId);
    }
    if (blockedIds.length) await deps.markSkipped(blockedIds);
    if (!groups.size) return output;
    const origin = deps.origin();
    if (!origin) {
      const error = new Error("Public origin is not configured (PUBLIC_BASE_URL or WORKOS_REDIRECT_URI); message digests cannot be sent");
      deps.capture(error, { job: DM_NOTIFICATION_DIGEST_JOB });
      throw error;
    }
    const recipients = Array.from(groups.keys()).sort((a, b) => a - b);
    const [dayStart, dayEnd] = utcDayBounds(now);
    const sentToday = await deps.hasSentDigestToday(recipients, dayStart, dayEnd);
    for (const recipientId of recipients) {
      if (sentToday.has(recipientId)) continue;
      const items = groups.get(recipientId) ?? [];
      const ids = items.map(item => item.id);
      try {
        const email = await deps.getRecipientEmail(recipientId);
        if (!email) { await deps.markSkipped(ids); continue; }
        const claimed = await deps.claim(ids, now, new Date(now.getTime() + DM_NOTIFICATION_DIGEST_OUTBOX_LEASE_MS));
        if (!claimed.length) continue;
        const message = buildDmNotificationDigestEmail({ count: claimed.length, messagesUrl: `${origin}/messages` });
        let result: Pick<TransactionalEmailResult, "sent" | "reason">;
        try {
          result = await deps.sendEmail({ to: email, ...message });
        } catch (error) {
          await deps.markFailed(claimed, now, new Date(now.getTime() + DM_NOTIFICATION_DIGEST_RETRY_MS)).catch(() => undefined);
          throw error;
        }
        if (!result.sent) {
          await deps.markFailed(claimed, now, new Date(now.getTime() + DM_NOTIFICATION_DIGEST_RETRY_MS));
          throw new Error(`Direct message digest delivery failed: ${result.reason ?? "delivery_failed"}`);
        }
        await deps.markSent(claimed, now);
        output.processed += 1;
      } catch (error) {
        output.failed += 1;
        if (output.firstError === undefined) output.firstError = error;
        deps.capture(error, { job: DM_NOTIFICATION_DIGEST_JOB, recipientId });
      }
    }
    return output;
  };
}
