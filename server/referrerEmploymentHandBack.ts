// D-433 old-company hand-back (D-057-referrer-continuity.employment-access.handback):
// the transaction-local handBackOldWorkTx adapter plus the post-commit notice email helper.
//
// Runs inside the employment change transaction under the canonical-person/version lock.
// Unaccepted claims/allocations/first looks go through the D-038 lapse transition shape,
// accepted-not-Referred asks reopen exactly as the D-038 referred lapse does, finished
// referrals keep their history while old-company access ends, posts close, slots release
// and pending/leased dispatch is revoked before send. No ledger row moves, no network call
// runs inside the transaction, and unclassifiable old-company state refuses with nothing
// changed (active_referrals_require_policy).
import { and, asc, eq, inArray, isNull, or } from "drizzle-orm";
import { z } from "zod";
import {
  companyOpportunities, jobs, notifications, operationalActivityLogs, referralAvailabilitySlots,
  referralDocumentAccessGrants, referralRequests, referralReviewDeliveries, referralTransitionEvents,
  referrerReviewEmailLinks, users,
} from "../drizzle/schema";
import { continuityOperationIdSchema, employmentDispositionSchema, type EmploymentDisposition } from "../shared/referrerContinuity";
import { resolveListedCompanyDomainFamily } from "./companyDomainRouting";
import {
  employmentHandBackSeekerNotice, getDb, handBackAcceptedRequestTx, handBackPendingRequestTx,
  handBackRetainedReferredRequestTx,
} from "./db";
import { sendTransactionalEmail } from "./emailDelivery";
import type { ContinuityTx } from "./identityEmailOwnership";
import { ContinuityRefusalError } from "./referrerContinuityState";

const id = z.number().int().positive().max(2_147_483_647);
const employmentVersion = z.number().int().min(0).max(4_294_967_295);
const handBackInputSchema = z.strictObject({
  userId: id, personId: id, companyDomain: z.string().min(1).max(255),
  employmentVersion, nextEmploymentVersion: employmentVersion,
  operationId: continuityOperationIdSchema, now: z.date(), reason: z.literal("employment_change"),
}).superRefine((value, ctx) => {
  if (value.nextEmploymentVersion <= value.employmentVersion) {
    ctx.addIssue({ code: "custom", message: "A hand-back needs the next employment version" });
  }
});
export type EmploymentHandBackInput = z.infer<typeof handBackInputSchema>;

const PICKUP_OR_RELEASE_ACTIONS = ["claim", "claim_lapse", "referred_lapse", "step_back"] as const;
const ZERO_DISPOSITION: EmploymentDisposition = {
  releasedUnaccepted: 0, reopenedAccepted: 0, retainedReferred: 0, revokedGrants: 0,
  closedPosts: 0, releasedAllocations: 0, cancelledDispatches: 0,
};

type LockedRequest = {
  id: number; jobSeekerId: number; referrerId: number | null; firstLookReferrerId: number | null;
  status: typeof referralRequests.$inferSelect.status; waitingForCoverage: boolean; companyDomain: string;
};

async function latestPickupActionTx(tx: ContinuityTx, requestId: number): Promise<string | undefined> {
  const events = await tx.select({ id: referralTransitionEvents.id, action: referralTransitionEvents.action })
    .from(referralTransitionEvents).where(and(eq(referralTransitionEvents.referralRequestId, requestId),
      inArray(referralTransitionEvents.action, [...PICKUP_OR_RELEASE_ACTIONS]))).limit(200).for("update");
  return [...events].sort((a, b) => Number(b.id) - Number(a.id))[0]?.action;
}

async function hasAllocatedSlotTx(tx: ContinuityTx, requestId: number, referrerId: number): Promise<boolean> {
  const rows = await tx.select({ id: referralAvailabilitySlots.id }).from(referralAvailabilitySlots)
    .where(and(eq(referralAvailabilitySlots.referralRequestId, requestId), eq(referralAvailabilitySlots.referrerId, referrerId),
      eq(referralAvailabilitySlots.status, "allocated"))).limit(1).for("update");
  return rows.length > 0;
}

async function acceptedByLeaverTx(tx: ContinuityTx, requestId: number, userId: number): Promise<boolean> {
  const rows = await tx.select({ id: referralTransitionEvents.id }).from(referralTransitionEvents)
    .where(and(eq(referralTransitionEvents.referralRequestId, requestId), eq(referralTransitionEvents.actorUserId, userId),
      inArray(referralTransitionEvents.action, ["approve", "review"]), eq(referralTransitionEvents.fromStatus, "pending"),
      eq(referralTransitionEvents.resultingStatus, "approved"))).limit(1);
  return rows.length > 0;
}

function operationKeyFor(operationId: string, requestId: number): string {
  return `employment-change:${operationId}:${requestId}`;
}

/** Strict count-only leaver summary copy; no request ID, seeker identity, note or file. */
export function employmentHandBackSummary(companyDomain: string, disposition: EmploymentDisposition): { title: string; body: string } {
  const d = employmentDispositionSchema.parse(disposition);
  const parts: string[] = [];
  const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;
  if (d.releasedUnaccepted > 0) parts.push(`${plural(d.releasedUnaccepted, "open request")} went back to other verified employees at ${companyDomain}`);
  if (d.reopenedAccepted > 0) parts.push(`${plural(d.reopenedAccepted, "accepted request")} ${d.reopenedAccepted === 1 ? "was" : "were"} reopened to other verified employees at ${companyDomain}`);
  if (d.retainedReferred > 0) parts.push(`${plural(d.retainedReferred, "finished referral")} stayed in your private record`);
  if (d.revokedGrants > 0) parts.push(`${plural(d.revokedGrants, "document access")} ended`);
  if (d.closedPosts > 0) parts.push(`${plural(d.closedPosts, "old-company post")} closed`);
  if (d.releasedAllocations > 0) parts.push(`${plural(d.releasedAllocations, "queue allocation")} released`);
  if (d.cancelledDispatches > 0) parts.push(`${plural(d.cancelledDispatches, "pending message")} cancelled before sending`);
  return {
    title: "Your old-company requests were handed back",
    body: `${parts.length ? `${parts.join(". ")}. ` : ""}Nothing about what anyone was charged has changed.`,
  };
}

/** D-433 transaction-local adapter for createReferrerEmploymentService; never a no-op. */
export async function handBackOldWorkTx(tx: ContinuityTx, rawInput: EmploymentHandBackInput): Promise<EmploymentDisposition> {
  const input = handBackInputSchema.parse(rawInput);
  const companyDomain = input.companyDomain.trim().toLowerCase();
  const { domains } = await resolveListedCompanyDomainFamily(tx, companyDomain);

  // Lock the leaver's old-company requests in id order (the employment transaction already
  // holds the canonical-person and version locks; this keeps one request lock order).
  const requests = await tx.select({
    id: referralRequests.id, jobSeekerId: referralRequests.jobSeekerId, referrerId: referralRequests.referrerId,
    firstLookReferrerId: referralRequests.firstLookReferrerId, status: referralRequests.status,
    waitingForCoverage: referralRequests.waitingForCoverage, companyDomain: jobs.company,
  }).from(referralRequests).innerJoin(jobs, eq(jobs.id, referralRequests.jobId))
    .where(and(inArray(jobs.company, domains), or(
      eq(referralRequests.referrerId, input.userId),
      eq(referralRequests.firstLookReferrerId, input.userId),
    ))).orderBy(asc(referralRequests.id)).for("update") as LockedRequest[];

  // Revoke every active old-company document grant held by the leaver, not only on
  // requests currently assigned to them.
  const grantRows = await tx.select({ id: referralDocumentAccessGrants.id }).from(referralDocumentAccessGrants)
    .innerJoin(referralRequests, eq(referralRequests.id, referralDocumentAccessGrants.referralRequestId))
    .innerJoin(jobs, eq(jobs.id, referralRequests.jobId))
    .where(and(eq(referralDocumentAccessGrants.referrerId, input.userId),
      isNull(referralDocumentAccessGrants.revokedAt), inArray(jobs.company, domains))).for("update");
  let revokedGrants = 0;
  if (grantRows.length > 0) {
    const updated = await tx.update(referralDocumentAccessGrants)
      .set({ revokedAt: input.now, revokeReason: "employment_change" })
      .where(and(inArray(referralDocumentAccessGrants.id, grantRows.map(row => row.id)), isNull(referralDocumentAccessGrants.revokedAt)));
    revokedGrants = Number((updated as unknown as Array<{ affectedRows?: number }>)[0]?.affectedRows ?? 0);
  }

  // Select the leaver's old-company capacity allocations now (classification below still
  // needs the allocated slot); the release itself runs after the request transitions.
  const slotRows = await tx.select({ id: referralAvailabilitySlots.id }).from(referralAvailabilitySlots)
    .where(and(eq(referralAvailabilitySlots.referrerId, input.userId),
      eq(referralAvailabilitySlots.status, "allocated"), inArray(referralAvailabilitySlots.companyDomain, domains))).for("update");
  const releasedAllocations = slotRows.length;

  // Close the leaver's live old-company opportunity posts; history stays.
  const postRows = await tx.select({ id: companyOpportunities.id }).from(companyOpportunities)
    .where(and(eq(companyOpportunities.ownerId, input.userId), eq(companyOpportunities.isActive, true),
      inArray(companyOpportunities.companyDomain, domains))).for("update");
  let closedPosts = 0;
  if (postRows.length > 0) {
    const updated = await tx.update(companyOpportunities).set({ isActive: false })
      .where(inArray(companyOpportunities.id, postRows.map(row => row.id)));
    closedPosts = Number((updated as unknown as Array<{ affectedRows?: number }>)[0]?.affectedRows ?? 0);
  }

  // Cancel pending or leased email/Slack dispatch to the leaver for old-company work before
  // a sender can claim it. A message already handed to the provider is not recalled; only
  // still-pending/leased rows change, and they are counted as cancelled, never recalled.
  const deliveryRows = await tx.select({ id: referralReviewDeliveries.id }).from(referralReviewDeliveries)
    .innerJoin(referralRequests, eq(referralRequests.id, referralReviewDeliveries.referralRequestId))
    .innerJoin(jobs, eq(jobs.id, referralRequests.jobId))
    .where(and(eq(referralReviewDeliveries.referrerId, input.userId),
      inArray(referralReviewDeliveries.status, ["pending", "leased"]), inArray(jobs.company, domains))).for("update");
  let cancelledDispatches = 0;
  if (deliveryRows.length > 0) {
    const updated = await tx.update(referralReviewDeliveries)
      .set({ status: "revoked", leaseOwner: null, leaseExpiresAt: null, nextAttemptAt: null })
      .where(inArray(referralReviewDeliveries.id, deliveryRows.map(row => row.id)));
    cancelledDispatches = Number((updated as unknown as Array<{ affectedRows?: number }>)[0]?.affectedRows ?? 0);
  }

  // Consume the leaver's old-company review links so no old-company review opens from a
  // former employee's emailed link.
  const linkRows = await tx.select({ id: referrerReviewEmailLinks.id }).from(referrerReviewEmailLinks)
    .innerJoin(referralRequests, eq(referralRequests.id, referrerReviewEmailLinks.referralRequestId))
    .innerJoin(jobs, eq(jobs.id, referralRequests.jobId))
    .where(and(eq(referrerReviewEmailLinks.referrerId, input.userId),
      isNull(referrerReviewEmailLinks.consumedAt), inArray(jobs.company, domains))).for("update");
  if (linkRows.length > 0) {
    await tx.update(referrerReviewEmailLinks).set({ consumedAt: input.now })
      .where(inArray(referrerReviewEmailLinks.id, linkRows.map(row => row.id)));
  }

  let releasedUnaccepted = 0;
  let reopenedAccepted = 0;
  let retainedReferred = 0;
  for (const request of requests) {
    const operationKey = operationKeyFor(input.operationId, request.id);
    if (request.status === "pending" && request.referrerId === input.userId) {
      const latest = await latestPickupActionTx(tx, request.id);
      let kind: "claim" | "allocation" | null = null;
      if (latest === "claim") kind = "claim";
      else if ((latest === undefined || latest === "claim_lapse" || latest === "referred_lapse" || latest === "step_back")
        && await hasAllocatedSlotTx(tx, request.id, input.userId)) kind = "allocation";
      if (kind === null) throw new ContinuityRefusalError("active_referrals_require_policy");
      if (await handBackPendingRequestTx(tx, { requestId: request.id, referrerId: input.userId,
        companyDomain: request.companyDomain, operationKey, kind, now: input.now })) releasedUnaccepted += 1;
    } else if (request.status === "pending" && request.referrerId === null && request.firstLookReferrerId === input.userId) {
      if (await handBackPendingRequestTx(tx, { requestId: request.id, referrerId: input.userId,
        companyDomain: request.companyDomain, operationKey, kind: "first_look", now: input.now })) releasedUnaccepted += 1;
    } else if (request.status === "approved" && request.referrerId === input.userId) {
      if (await handBackAcceptedRequestTx(tx, { requestId: request.id, referrerId: input.userId,
        companyDomain: request.companyDomain, operationKey, now: input.now })) reopenedAccepted += 1;
    } else if (request.referrerId === input.userId
      && (request.status === "intro_made" || request.status === "interview" || request.status === "offer"
        || (request.status === "closed" && await acceptedByLeaverTx(tx, request.id, input.userId)))) {
      if (await handBackRetainedReferredRequestTx(tx, { requestId: request.id, referrerId: input.userId })) retainedReferred += 1;
    } else if (request.status === "closed" && request.referrerId === input.userId) {
      // A closed expiring/terminal ask this leaver never accepted is not a finished
      // referral; only clear the live assignee so no old-company access survives.
      await tx.update(referralRequests).set({ referrerId: null })
        .where(and(eq(referralRequests.id, request.id), eq(referralRequests.referrerId, input.userId),
          eq(referralRequests.status, "closed")));
    }
    // Declined/withdrawn requests and stale first-look pointers on non-pending asks are
    // finished state, not active old-company work; they are left untouched.
  }

  // Release the leaver's old-company capacity allocations after the request transitions
  // (the request helpers release their own tied slots too); the active key is freed so the
  // reopened work can be allocated again.
  if (slotRows.length > 0) {
    await tx.update(referralAvailabilitySlots)
      .set({ status: "released", releasedAt: input.now, activeRequestKey: null })
      .where(inArray(referralAvailabilitySlots.id, slotRows.map(row => row.id)));
  }

  const disposition = employmentDispositionSchema.parse({
    releasedUnaccepted, reopenedAccepted, retainedReferred, revokedGrants, closedPosts,
    releasedAllocations, cancelledDispatches,
  } satisfies EmploymentDisposition);
  const touched = releasedUnaccepted + reopenedAccepted + retainedReferred + revokedGrants
    + closedPosts + releasedAllocations + cancelledDispatches;
  if (touched > 0) {
    const eventKey = `employment-handback-summary:${input.operationId}`.slice(0, 120);
    const summary = employmentHandBackSummary(companyDomain, disposition);
    await tx.insert(notifications).values({ userId: input.userId, category: "referral", kind: "employment_handback_summary",
      title: summary.title, body: summary.body, eventKey }).onDuplicateKeyUpdate({ set: { eventKey } });
  }
  return disposition;
}

/** D-060 daily key for one recipient's hand-back email (existing activity log, no migration). */
export function employmentHandBackEmailKey(recipientUserId: number, now: Date): string {
  return `d433_handback_email:${recipientUserId}:${now.toISOString().slice(0, 10)}`;
}

export type EmploymentHandBackEmailDeps = {
  sendEmail?: (input: { to: string; subject: string; html: string; text: string }) => Promise<{ sent: boolean }>;
};

/**
 * Best-effort post-commit notice email (D-433 (7), D-060): one email per recipient per UTC
 * day, told from the operation's committed `employment_change` events and the count-only
 * disposition. Never runs inside the employment transaction; a missing email, an already
 * used daily key or a send failure never reverses the committed hand-back.
 */
export async function deliverEmploymentHandBackEmails(
  rawInput: { leaverUserId: number; operationId: string; companyDomain: string; disposition: EmploymentDisposition; now: Date },
  deps: EmploymentHandBackEmailDeps = {},
): Promise<{ sent: number; skipped: number; failed: number }> {
  const input = z.strictObject({
    leaverUserId: id, operationId: continuityOperationIdSchema, companyDomain: z.string().min(1).max(255),
    disposition: employmentDispositionSchema, now: z.date(),
  }).parse(rawInput);
  const db = await getDb();
  if (!db) return { sent: 0, skipped: 0, failed: 0 };
  const send = deps.sendEmail ?? sendTransactionalEmail;
  const summary = employmentHandBackSummary(input.companyDomain, input.disposition);
  const touched = Object.values(input.disposition).some(value => value > 0);
  if (!touched) return { sent: 0, skipped: 0, failed: 0 };

  const changed = await db.select({ requestId: referralTransitionEvents.referralRequestId, operationKey: referralTransitionEvents.operationKey })
    .from(referralTransitionEvents)
    .where(and(eq(referralTransitionEvents.action, "employment_change"), eq(referralTransitionEvents.actorUserId, input.leaverUserId)));
  const prefix = `employment-change:${input.operationId}:`;
  const changedIds = Array.from(new Set(changed
    .filter(row => typeof row.operationKey === "string" && row.operationKey.startsWith(prefix))
    .map(row => Number(row.requestId)).filter(value => Number.isSafeInteger(value) && value > 0)));
  const seekerRows = changedIds.length === 0 ? [] : await db.select({ userId: referralRequests.jobSeekerId })
    .from(referralRequests).where(inArray(referralRequests.id, changedIds));
  const recipientIds = new Set<number>([input.leaverUserId, ...seekerRows.map(row => Number(row.userId))]);
  const usersRows = await db.select({ id: users.id, email: users.email }).from(users).where(inArray(users.id, Array.from(recipientIds)));
  const emailOf = new Map(usersRows.map(row => [Number(row.id), row.email]));
  const seekerIds = new Set(seekerRows.map(row => Number(row.userId)));

  let sent = 0, skipped = 0, failed = 0;
  for (const recipientUserId of Array.from(recipientIds)) {
    const email = emailOf.get(recipientUserId)?.trim();
    if (!email) { skipped += 1; continue; }
    const dayKey = employmentHandBackEmailKey(recipientUserId, input.now);
    const prior = (await db.select({ id: operationalActivityLogs.id }).from(operationalActivityLogs)
      .where(eq(operationalActivityLogs.action, dayKey)).limit(1))[0];
    if (prior) { skipped += 1; continue; }
    const isLeaver = recipientUserId === input.leaverUserId && !seekerIds.has(recipientUserId);
    const subject = isLeaver
      ? `Your old-company requests were handed back — ${input.companyDomain}`
      : `Update on your referral request — ${input.companyDomain}`;
    const text = isLeaver ? summary.body : employmentHandBackSeekerNotice(input.companyDomain).body;
    const html = isLeaver
      ? `<p>${escapeHandBackText(summary.body)}</p><p><a href="https://skipwait.me/settings">Open your settings</a></p>`
      : `<p>${escapeHandBackText(text)}</p><p><a href="https://skipwait.me/requests">See your request</a></p>`;
    // Mark the D-060 daily slot before the send so a retry or concurrent delivery cannot send
    // a second email that day; the slot is kept even when the provider fails.
    const marker = await db.insert(operationalActivityLogs).values({
      action: dayKey, outcome: "success", resourceType: "employment_handback_email",
      resourceId: input.operationId.slice(0, 120), createdAt: input.now,
    });
    void marker;
    let outcome = { sent: false };
    try { outcome = await send({ to: email, subject, html, text }); }
    catch { outcome = { sent: false }; }
    if (outcome.sent) sent += 1;
    else {
      failed += 1;
      await db.update(operationalActivityLogs).set({ outcome: "failure" })
        .where(and(eq(operationalActivityLogs.action, dayKey), eq(operationalActivityLogs.outcome, "success")));
    }
  }
  return { sent, skipped, failed };
}

function escapeHandBackText(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
