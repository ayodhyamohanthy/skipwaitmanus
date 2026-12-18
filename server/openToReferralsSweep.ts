// OPEN-referrals-sweep (D-425 rules 6-7; transaction acceptance 5, OPEN-release): the hourly expiry and
// interest-email job the OPEN packet promises. Each run closes open interests past their exact 14-day
// window (writing one interest_closed outbox event and releasing the pair slot), then delivers the
// pending interest_created outbox rows as one short email per seeker per UTC day with a direct link to
// /requests. Recipients are resolved only from the canonical person's verified email or an active
// account email; suppressed addresses are closed without retry, while a refused or unconfigured send
// stays due and alerts through scrubbed Sentry. Inert while OPEN_TO_REFERRALS_ENABLED is false.
import { and, asc, eq, gt, gte, inArray, isNull, lt, lte, sql } from "drizzle-orm";
import {
  canonicalPeople, catalogJobs, companies, openReferralInterests, openReferralOutbox, users,
} from "../drizzle/schema";
import { OPEN_TO_REFERRALS_ENABLED } from "../shared/openToReferrals";
import { configuredPublicOrigin } from "./_core/authPostGuard";
import { getDb } from "./db";
import { sendTransactionalEmail, type TransactionalEmailResult } from "./emailDelivery";
import { JobRunStoreUnavailableError } from "./jobRunStore";
import { captureServerError } from "./sentry";
import type { JobRunContext, JobRunOutput } from "./scheduledJobRunner";

export const OPEN_REFERRALS_SWEEP_JOB = "open-referrals-sweep" as const;
export const OPEN_REFERRALS_SWEEP_BATCH = 100;
export const OPEN_REFERRALS_EXPIRY_BATCH = 100;
export const OPEN_REFERRALS_EXPIRY_ROUNDS = 5;
const DAY_MS = 24 * 60 * 60_000;

export type OpenReferralEmailCandidate = {
  outboxId: number;
  interestId: number;
  seekerPersonId: number;
  companyName: string;
  roleTitle: string;
  expiresAt: Date;
  companyListed: boolean;
  roleOpen: boolean;
  personActive: boolean;
};

export type OpenReferralInterestEmailItem = { companyName: string; roleTitle: string; count: number };
export type OpenReferralInterestEmail = { subject: string; text: string; html: string };
export type OpenReferralInterestEmailSendInput = OpenReferralInterestEmail & { to: string };

export type OpenReferralsSweepDeps = {
  enabled: () => boolean;
  expire: (now: Date, limit: number) => Promise<number>;
  listEmailCandidates: (now: Date, limit: number) => Promise<OpenReferralEmailCandidate[]>;
  hasEmailedPersonToday: (personIds: readonly number[], dayStart: Date, dayEnd: Date) => Promise<ReadonlySet<number>>;
  getRecipientEmail: (personId: number) => Promise<string | null>;
  claim: (ids: readonly number[], now: Date) => Promise<readonly number[]>;
  markSent: (ids: readonly number[], sentAt: Date) => Promise<void>;
  markSkipped: (ids: readonly number[], now: Date) => Promise<void>;
  markFailed: (ids: readonly number[], claimAt: Date) => Promise<void>;
  sendEmail: (input: OpenReferralInterestEmailSendInput) => Promise<Pick<TransactionalEmailResult, "sent" | "reason">>;
  origin: () => string | undefined;
  capture: (error: unknown, context: Record<string, unknown>) => void;
};

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

const utcDayBounds = (now: Date): readonly [Date, Date] => {
  const start = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return [new Date(start), new Date(start + DAY_MS)];
};

/** One plain email for the day's claimed interests: anonymous, direct link, never the referrer's identity. */
export function buildOpenReferralInterestEmail(input: { items: ReadonlyArray<{ companyName: string; roleTitle: string }>; inboxUrl: string }): OpenReferralInterestEmail {
  const grouped = new Map<string, OpenReferralInterestEmailItem>();
  for (const item of input.items) {
    const key = `${item.companyName}\u0000${item.roleTitle}`;
    const existing = grouped.get(key);
    if (existing) existing.count += 1;
    else grouped.set(key, { companyName: item.companyName, roleTitle: item.roleTitle, count: 1 });
  }
  const items = Array.from(grouped.values());
  const total = items.reduce((sum, item) => sum + item.count, 0);
  const single = items.length === 1 && items[0]!.count === 1;
  const subject = single
    ? `A verified employee at ${items[0]!.companyName} is interested in referring you`
    : "Verified employees are interested in referring you on SkipWait";
  const lead = single
    ? `A verified employee at ${items[0]!.companyName} is interested in referring you for ${items[0]!.roleTitle}.`
    : `Verified employees are interested in referring you (${total} open ${total === 1 ? "interest" : "interests"}):`;
  const lines = single ? [] : items.map(item => `- ${item.companyName}: ${item.roleTitle}${item.count > 1 ? ` (${item.count} employees)` : ""}`);
  const text = [
    lead,
    ...(lines.length ? ["", ...lines] : []),
    "",
    `Open "Interested in you" to see the details and choose whether to accept: ${input.inboxUrl}`,
    "Nothing is shared with them unless you accept.",
    "You have 14 days to answer; if you do nothing, the interest closes quietly.",
    "You get at most one email a day when a verified employee is interested in referring you.",
  ].join("\n");
  const listHtml = single ? "" : `<ul style="margin:12px 0 0;padding-left:20px;line-height:1.5">${items.map(item => `<li>${escapeHtml(item.companyName)}: ${escapeHtml(item.roleTitle)}${item.count > 1 ? ` (${item.count} employees)` : ""}</li>`).join("")}</ul>`;
  const html = `<main style="max-width:560px;margin:0 auto;padding:24px;font-family:Arial,'Helvetica Neue',sans-serif;color:#0a0a0a">`
    + `<h1 style="margin:0;font-size:22px">${escapeHtml(subject)}</h1>`
    + `<p style="margin:14px 0 0;line-height:1.5">${escapeHtml(lead)}</p>${listHtml}`
    + `<p style="margin:14px 0 0;line-height:1.5">Nothing is shared with them unless you accept. You have 14 days to answer; if you do nothing, the interest closes quietly.</p>`
    + `<a href="${escapeHtml(input.inboxUrl)}" style="display:block;margin-top:20px;border-radius:2px;background:#131311;padding:14px;color:#f4f4f1;text-align:center;font-weight:700;text-decoration:none">Open Interested in you</a>`
    + `<p style="margin:16px 0 0;font-size:13px;line-height:1.5;color:#3f3f46">You get at most one email a day when a verified employee is interested in referring you.</p></main>`;
  return { subject, text, html };
}

/** Closes open interests past their 14-day window, one interest_closed event each, releasing the pair slot. */
export async function expireOpenReferralInterests(now: Date, limit: number): Promise<number> {
  const db = await getDb();
  if (!db) throw new JobRunStoreUnavailableError();
  let closed = 0;
  for (let round = 0; round < OPEN_REFERRALS_EXPIRY_ROUNDS; round += 1) {
    const candidates = await db.select({
      id: openReferralInterests.id, publicRef: openReferralInterests.publicRef, consentId: openReferralInterests.consentId,
    }).from(openReferralInterests)
      .where(and(eq(openReferralInterests.state, "open"), lte(openReferralInterests.expiresAt, now)))
      .orderBy(asc(openReferralInterests.expiresAt), asc(openReferralInterests.id))
      .limit(limit);
    if (!candidates.length) break;
    for (const candidate of candidates) {
      const didClose = await db.transaction(async tx => {
        const [current] = await tx.select({
          id: openReferralInterests.id, state: openReferralInterests.state, expiresAt: openReferralInterests.expiresAt,
        }).from(openReferralInterests).where(eq(openReferralInterests.id, candidate.id)).limit(1).for("update");
        if (!current || current.state !== "open" || current.expiresAt.getTime() > now.getTime()) return false;
        await tx.update(openReferralInterests)
          .set({ state: "closed", closedReason: "expired", decidedAt: now })
          .where(and(eq(openReferralInterests.id, candidate.id), eq(openReferralInterests.state, "open")));
        // A closed interest sends no interest email; close its pending outbox receipt in the same transaction.
        await tx.update(openReferralOutbox).set({ deliveredAt: now })
          .where(and(
            eq(openReferralOutbox.interestId, candidate.id),
            eq(openReferralOutbox.eventName, "interest_created"),
            isNull(openReferralOutbox.deliveredAt),
          ));
        await tx.insert(openReferralOutbox).values({
          eventKey: `open_referrals.interest_closed:${candidate.publicRef}`,
          eventName: "interest_closed",
          consentId: candidate.consentId,
          interestId: candidate.id,
          createdAt: now,
          deliveredAt: null,
        }).onDuplicateKeyUpdate({ set: { eventKey: sql`${openReferralOutbox.eventKey}` } });
        return true;
      });
      if (didClose) closed += 1;
    }
    if (candidates.length < limit) break;
  }
  return closed;
}

/** Pending interest_created rows for still-open interests; role/company/person gates are rechecked by the job. */
export async function listOpenReferralEmailCandidates(now: Date, limit: number): Promise<OpenReferralEmailCandidate[]> {
  const db = await getDb();
  if (!db) throw new JobRunStoreUnavailableError();
  const rows = await db.select({
    outboxId: openReferralOutbox.id,
    interestId: openReferralInterests.id,
    seekerPersonId: openReferralInterests.seekerPersonId,
    companyName: companies.name,
    roleTitle: catalogJobs.title,
    expiresAt: openReferralInterests.expiresAt,
    companyStatus: companies.status,
    roleClosedAt: catalogJobs.closedAt,
    personSuspended: canonicalPeople.suspended,
    personReviewReason: canonicalPeople.reviewReason,
  }).from(openReferralOutbox)
    .innerJoin(openReferralInterests, eq(openReferralInterests.id, openReferralOutbox.interestId))
    .innerJoin(companies, eq(companies.id, openReferralInterests.companyId))
    .innerJoin(catalogJobs, eq(catalogJobs.id, openReferralInterests.catalogJobId))
    .innerJoin(canonicalPeople, eq(canonicalPeople.id, openReferralInterests.seekerPersonId))
    .where(and(
      eq(openReferralOutbox.eventName, "interest_created"),
      isNull(openReferralOutbox.deliveredAt),
      eq(openReferralInterests.state, "open"),
      gt(openReferralInterests.expiresAt, now),
    ))
    .orderBy(asc(openReferralOutbox.createdAt), asc(openReferralOutbox.id))
    .limit(limit);
  return rows.map(row => ({
    outboxId: row.outboxId,
    interestId: row.interestId,
    seekerPersonId: row.seekerPersonId,
    companyName: row.companyName,
    roleTitle: row.roleTitle,
    expiresAt: row.expiresAt,
    companyListed: row.companyStatus === "listed",
    roleOpen: row.roleClosedAt === null,
    personActive: !row.personSuspended && row.personReviewReason === null,
  }));
}

/** D-060: canonical people who already had an interest email (or a skipped receipt) in this UTC day. */
export async function peopleEmailedInterestToday(personIds: readonly number[], dayStart: Date, dayEnd: Date): Promise<Set<number>> {
  if (!personIds.length) return new Set();
  const db = await getDb();
  if (!db) throw new JobRunStoreUnavailableError();
  const rows = await db.select({ personId: openReferralInterests.seekerPersonId })
    .from(openReferralOutbox)
    .innerJoin(openReferralInterests, eq(openReferralInterests.id, openReferralOutbox.interestId))
    .where(and(
      eq(openReferralOutbox.eventName, "interest_created"),
      inArray(openReferralInterests.seekerPersonId, [...personIds]),
      gte(openReferralOutbox.deliveredAt, dayStart),
      lt(openReferralOutbox.deliveredAt, dayEnd),
    ));
  return new Set(rows.map(row => row.personId));
}

export async function getOpenReferralRecipientEmail(personId: number): Promise<string | null> {
  const db = await getDb();
  if (!db) throw new JobRunStoreUnavailableError();
  const [person] = await db.select({
    email: canonicalPeople.normalizedVerifiedEmail,
    suspended: canonicalPeople.suspended,
    reviewReason: canonicalPeople.reviewReason,
  }).from(canonicalPeople).where(eq(canonicalPeople.id, personId)).limit(1);
  if (!person || person.suspended || person.reviewReason !== null) return null;
  const accounts = await db.select({ email: users.email, suspended: users.suspended }).from(users)
    .where(eq(users.canonicalPersonId, personId)).orderBy(asc(users.id));
  const candidates = [person.email, ...accounts.filter(account => !account.suspended).map(account => account.email)];
  for (const candidate of candidates) {
    const email = typeof candidate === "string" ? candidate.trim() : "";
    if (email && email.includes("@")) return email;
  }
  return null;
}

/**
 * Claims pending outbox rows by setting deliveredAt to this run's clock. The claim doubles as the
 * one-per-day receipt; markFailed clears only rows still holding this claim so a retry stays due.
 */
export async function claimOpenReferralOutboxRows(ids: readonly number[], now: Date): Promise<readonly number[]> {
  if (!ids.length) return [];
  const db = await getDb();
  if (!db) throw new JobRunStoreUnavailableError();
  const claimed: number[] = [];
  for (const id of ids) {
    const updated = await db.update(openReferralOutbox).set({ deliveredAt: now })
      .where(and(eq(openReferralOutbox.id, id), isNull(openReferralOutbox.deliveredAt)));
    if (Number(updated[0]?.affectedRows ?? 0) === 1) claimed.push(id);
  }
  return claimed;
}

export async function markOpenReferralOutboxSent(ids: readonly number[], sentAt: Date): Promise<void> {
  if (!ids.length) return;
  const db = await getDb();
  if (!db) throw new JobRunStoreUnavailableError();
  await db.update(openReferralOutbox).set({ deliveredAt: sentAt })
    .where(inArray(openReferralOutbox.id, [...ids]));
}

export async function markOpenReferralOutboxSkipped(ids: readonly number[], now: Date): Promise<void> {
  if (!ids.length) return;
  const db = await getDb();
  if (!db) throw new JobRunStoreUnavailableError();
  await db.update(openReferralOutbox).set({ deliveredAt: now })
    .where(and(inArray(openReferralOutbox.id, [...ids]), isNull(openReferralOutbox.deliveredAt)));
}

export async function markOpenReferralOutboxFailed(ids: readonly number[], claimAt: Date): Promise<void> {
  if (!ids.length) return;
  const db = await getDb();
  if (!db) throw new JobRunStoreUnavailableError();
  await db.update(openReferralOutbox).set({ deliveredAt: null })
    .where(and(inArray(openReferralOutbox.id, [...ids]), eq(openReferralOutbox.deliveredAt, claimAt)));
}

const defaultDeps: OpenReferralsSweepDeps = {
  enabled: () => OPEN_TO_REFERRALS_ENABLED,
  expire: expireOpenReferralInterests,
  listEmailCandidates: listOpenReferralEmailCandidates,
  hasEmailedPersonToday: peopleEmailedInterestToday,
  getRecipientEmail: getOpenReferralRecipientEmail,
  claim: claimOpenReferralOutboxRows,
  markSent: markOpenReferralOutboxSent,
  markSkipped: markOpenReferralOutboxSkipped,
  markFailed: markOpenReferralOutboxFailed,
  sendEmail: input => sendTransactionalEmail(input),
  origin: configuredPublicOrigin,
  capture: (error, context) => captureServerError(error, context),
};

export function createOpenReferralsSweep(overrides: Partial<OpenReferralsSweepDeps> = {}) {
  const deps: OpenReferralsSweepDeps = { ...defaultDeps, ...overrides };
  return async ({ nowMs }: JobRunContext): Promise<JobRunOutput> => {
    const output: JobRunOutput = { processed: 0, failed: 0 };
    if (!deps.enabled()) return output;
    const now = new Date(nowMs);
    try {
      output.processed += await deps.expire(now, OPEN_REFERRALS_EXPIRY_BATCH);
    } catch (error) {
      output.failed += 1;
      if (output.firstError === undefined) output.firstError = error;
      deps.capture(error, { job: OPEN_REFERRALS_SWEEP_JOB, step: "expire" });
    }
    const rows = await deps.listEmailCandidates(now, OPEN_REFERRALS_SWEEP_BATCH);
    if (!rows.length) return output;
    const invalidIds = rows.filter(row => !row.companyListed || !row.roleOpen || !row.personActive).map(row => row.outboxId);
    if (invalidIds.length) await deps.markSkipped(invalidIds, now);
    const valid = rows.filter(row => row.companyListed && row.roleOpen && row.personActive);
    if (!valid.length) return output;
    const origin = deps.origin();
    if (!origin) {
      const error = new Error("Public origin is not configured (PUBLIC_BASE_URL or WORKOS_REDIRECT_URI); open referral interest emails cannot be sent");
      deps.capture(error, { job: OPEN_REFERRALS_SWEEP_JOB, reason: "origin_missing" });
      throw error;
    }
    const groups = new Map<number, OpenReferralEmailCandidate[]>();
    for (const row of valid) groups.set(row.seekerPersonId, [...(groups.get(row.seekerPersonId) ?? []), row]);
    const personIds = Array.from(groups.keys()).sort((a, b) => a - b);
    const [dayStart, dayEnd] = utcDayBounds(now);
    const emailedToday = await deps.hasEmailedPersonToday(personIds, dayStart, dayEnd);
    for (const personId of personIds) {
      if (emailedToday.has(personId)) continue;
      const items = groups.get(personId) ?? [];
      const ids = items.map(item => item.outboxId);
      try {
        const email = await deps.getRecipientEmail(personId);
        if (!email) { await deps.markSkipped(ids, now); continue; }
        const claimed = await deps.claim(ids, now);
        if (!claimed.length) continue;
        const claimedItems = items.filter(item => claimed.includes(item.outboxId));
        const message = buildOpenReferralInterestEmail({
          items: claimedItems.map(item => ({ companyName: item.companyName, roleTitle: item.roleTitle })),
          inboxUrl: `${origin}/requests`,
        });
        let result: Pick<TransactionalEmailResult, "sent" | "reason">;
        try {
          result = await deps.sendEmail({ to: email, ...message });
        } catch (error) {
          await deps.markFailed(claimed, now).catch(() => undefined);
          throw error;
        }
        if (!result.sent && result.reason === "suppressed") {
          // Undeliverable demo/reserved addresses are terminal, never retried.
          await deps.markSent(claimed, now);
          continue;
        }
        if (!result.sent) {
          await deps.markFailed(claimed, now);
          throw new Error(`Open referral interest email delivery failed: ${result.reason ?? "delivery_failed"}`);
        }
        await deps.markSent(claimed, now);
        output.processed += 1;
      } catch (error) {
        output.failed += 1;
        if (output.firstError === undefined) output.firstError = error;
        deps.capture(error, { job: OPEN_REFERRALS_SWEEP_JOB, reason: "delivery_failed" });
      }
    }
    return output;
  };
}
