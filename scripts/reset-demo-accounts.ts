/**
 * FIRSTVISIT-demo-accounts (§2.16): reset the two fixed D-393 reviewer demo accounts
 * (`seeker@reviewer.skipwait.me` and `referrer@reviewer.skipwait.me`) to one clean,
 * labelled sandbox journey ending in "Referred".
 *
 * Usage:
 *   DATABASE_URL='mysql://...' pnpm tsx scripts/reset-demo-accounts.ts --reset
 *
 * Sandbox only, never real data (D-086/D-087): the account rows must carry the fixed
 * reviewer openIds and emails, and the transaction refuses to proceed if any request,
 * message, event or outcome touching them also belongs to a real account. Real-company
 * requests, identities, payment/billing records, credit ledgers, group plans and audit
 * logs are left untouched. The reset itself is idempotent: run it again to replace the
 * demo journey with a fresh copy.
 */
import { inArray, or } from "drizzle-orm";
import {
  askCosts, askDrafts, askInviteLinks, askOrigins, askWorkItems, atsReferralProofs,
  companyCoverageInvitations, companyOpportunities, directMessageNotificationOutbox,
  directMessageQuotaWindows, groupPlanGroups, groupPlanSendApprovals, jobs, landedJourney,
  messages, notifications, openReferralInterests, openReferralOutbox, opportunitySponsorshipPurchases,
  preAcceptQuestionOutbox, preAcceptQuestions, profiles, referralAttachments,
  referralAvailabilitySlots, referralDocumentAccessGrants, referralOutcomeReports,
  referralProofLinks, referralRequestPasses, referralRequestSaves, referralRequests,
  referralReviewDeliveries, referralReviewGrantRotations, referralShareCards,
  referralTransitionEvents, referrerFastTrackLinks, referrerReviewEmailLinks,
  referrerSearchInterests, referrerSlackWebhooks, requestShareLinks, requestSharePublications,
  requestShareQuotas, resumeUploadSessions, savedRoles, seekerAlertDigestReceipts,
  seekerAlerts, seekerJobAlerts, userBlocks, userFollows, users, wallReferrerLinks,
  webPushDeliveries, webPushEvents, webPushRecipients, webPushSubscriptions, workItems,
} from "../drizzle/schema";
import {
  DEMO_ACCOUNTS, DEMO_JOURNEY, demoJourneyEventRows, demoJourneyJobRow, demoJourneyRequestRow,
} from "./seed-test-accounts";
import { getDb } from "../server/db";

type ResetDb = NonNullable<Awaited<ReturnType<typeof getDb>>>;

export type DemoResetDeps = { db: ResetDb; now?: Date; log?: (line: string) => void };

export type DemoResetSummary = {
  seekerUserId: number;
  referrerUserId: number;
  requestId: number;
  jobId: number;
  removedRequests: number;
  removedNotifications: number;
  removedMessages: number;
};

const normalized = (email: string | null | undefined) => (email ?? "").trim().toLowerCase();

/** The only two rows this script may ever modify; exact emails AND fixed reviewer openIds. */
function resolveDemoAccounts<T extends { id: number; openId: string; email: string | null; canonicalPersonId: number | null }>(rows: readonly T[]) {
  const pick = (expected: (typeof DEMO_ACCOUNTS)[number]) => {
    const matches = rows.filter(row => normalized(row.email) === normalized(expected.email));
    if (matches.length !== 1) throw new Error(`Demo account ${expected.email} must exist exactly once before resetting (found ${matches.length}); sign in as it once first`);
    const account = matches[0];
    if (account.openId !== expected.openId) throw new Error(`Refusing to reset ${expected.email}: expected openId ${expected.openId}, found ${account.openId}`);
    if (!account.canonicalPersonId || account.canonicalPersonId <= 0) throw new Error(`Refusing to reset ${expected.email}: missing canonical person`);
    return { ...account, canonicalPersonId: account.canonicalPersonId };
  };
  const seeker = pick(DEMO_ACCOUNTS[0]);
  const referrer = pick(DEMO_ACCOUNTS[1]);
  if (seeker.id === referrer.id || seeker.canonicalPersonId === referrer.canonicalPersonId) throw new Error("Refusing to reset: demo seeker and referrer must be separate accounts");
  return { seeker, referrer };
}

/** Delete rows of a request-owned child table only after the request ownership checks above passed. */
export async function resetDemoAccounts(deps: DemoResetDeps): Promise<DemoResetSummary> {
  const now = deps.now ?? new Date();
  const log = deps.log ?? (() => {});

  return deps.db.transaction(async tx => {
    const accountRows = await tx.select({
      id: users.id, openId: users.openId, email: users.email, canonicalPersonId: users.canonicalPersonId,
    }).from(users).where(or(
      inArray(users.email, [DEMO_ACCOUNTS[0].email, DEMO_ACCOUNTS[1].email]),
      inArray(users.openId, [DEMO_ACCOUNTS[0].openId, DEMO_ACCOUNTS[1].openId]),
    ));
    const { seeker, referrer } = resolveDemoAccounts(accountRows);
    const demoUserIds = [seeker.id, referrer.id];
    const personIds = [seeker.canonicalPersonId, referrer.canonicalPersonId];

    const requests = await tx.select({
      id: referralRequests.id, jobId: referralRequests.jobId, jobSeekerId: referralRequests.jobSeekerId, referrerId: referralRequests.referrerId,
    }).from(referralRequests).where(or(
      inArray(referralRequests.jobSeekerId, demoUserIds), inArray(referralRequests.referrerId, demoUserIds),
    ));
    for (const request of requests) {
      if (request.jobSeekerId !== seeker.id) throw new Error(`Refusing to reset: request ${request.id} belongs to a real seeker`);
      if (request.referrerId !== null && request.referrerId !== referrer.id) throw new Error(`Refusing to reset: request ${request.id} reached a real referrer`);
    }
    const requestIds = requests.map(row => row.id);
    const jobIds = [...new Set(requests.map(row => row.jobId))];

    if (jobIds.length) {
      const jobRows = await tx.select({ id: jobs.id, isPrivateReferral: jobs.isPrivateReferral }).from(jobs).where(inArray(jobs.id, jobIds));
      if (jobRows.some(row => row.isPrivateReferral !== true)) throw new Error("Refusing to reset: a demo request points at a shared or public job row");
      const sharing = await tx.select({ id: referralRequests.id }).from(referralRequests).where(inArray(referralRequests.jobId, jobIds));
      if (sharing.some(row => !requestIds.includes(row.id))) throw new Error("Refusing to reset: a demo-owned job is used by another request");
      const saved = await tx.select({ id: savedRoles.id, jobSeekerId: savedRoles.jobSeekerId }).from(savedRoles).where(inArray(savedRoles.jobId, jobIds));
      if (saved.some(row => !demoUserIds.includes(row.jobSeekerId))) throw new Error("Refusing to reset: a real account saved a demo-owned job");
    }
    const demoOpportunities = await tx.select({ id: companyOpportunities.id }).from(companyOpportunities).where(inArray(companyOpportunities.ownerId, demoUserIds));
    const demoOpportunityIds = demoOpportunities.map(row => row.id);
    if (demoOpportunityIds.length) {
      const using = await tx.select({ id: referralRequests.id, jobSeekerId: referralRequests.jobSeekerId }).from(referralRequests).where(inArray(referralRequests.opportunityId, demoOpportunityIds));
      if (using.some(row => row.jobSeekerId !== seeker.id)) throw new Error("Refusing to reset: a demo opportunity is attached to a real request");
      const paid = await tx.select({ id: opportunitySponsorshipPurchases.id }).from(opportunitySponsorshipPurchases).where(inArray(opportunitySponsorshipPurchases.opportunityId, demoOpportunityIds));
      if (paid.length) throw new Error("Refusing to reset: a demo opportunity has a sponsorship purchase; paid records are not touched");
    }

    // Core guards: never delete or disorder a row that belongs to a real person.
    const eventRows = await tx.select({
      id: referralTransitionEvents.id, requestId: referralTransitionEvents.referralRequestId, actorUserId: referralTransitionEvents.actorUserId,
    }).from(referralTransitionEvents).where(or(
      inArray(referralTransitionEvents.actorUserId, demoUserIds),
      ...(requestIds.length ? [inArray(referralTransitionEvents.referralRequestId, requestIds)] : []),
    ));
    for (const event of eventRows) {
      if (requestIds.includes(event.requestId) !== demoUserIds.includes(event.actorUserId)) {
        throw new Error(`Refusing to reset: transition event ${event.id} mixes sandbox and real-account history`);
      }
    }
    const messageConditions = [inArray(messages.senderId, demoUserIds), inArray(messages.recipientId, demoUserIds)];
    if (requestIds.length) messageConditions.push(inArray(messages.referralRequestId, requestIds));
    const messageRows = await tx.select({ id: messages.id, senderId: messages.senderId, recipientId: messages.recipientId }).from(messages).where(or(...messageConditions));
    for (const message of messageRows) {
      if (!demoUserIds.includes(message.senderId) || !demoUserIds.includes(message.recipientId)) {
        throw new Error(`Refusing to reset: message ${message.id} involves a real account`);
      }
    }
    const notificationRows = await tx.select({ id: notifications.id }).from(notifications).where(inArray(notifications.userId, demoUserIds));

    // Web Push rows reference notifications, subscriptions and requests without cascades.
    const pushSubscriptions = await tx.select({ id: webPushSubscriptions.id }).from(webPushSubscriptions).where(or(
      inArray(webPushSubscriptions.recipientUserId, demoUserIds), inArray(webPushSubscriptions.canonicalPersonId, personIds),
    ));
    const pushEvents = await tx.select({
      id: webPushEvents.id, recipientUserId: webPushEvents.recipientUserId, canonicalPersonId: webPushEvents.canonicalPersonId,
    }).from(webPushEvents).where(or(
      inArray(webPushEvents.recipientUserId, demoUserIds), inArray(webPushEvents.canonicalPersonId, personIds),
      ...(requestIds.length ? [inArray(webPushEvents.requestId, requestIds)] : []),
      ...(notificationRows.length ? [inArray(webPushEvents.notificationId, notificationRows.map(row => row.id))] : []),
    ));
    for (const event of pushEvents) {
      if (!demoUserIds.includes(event.recipientUserId) || !personIds.includes(event.canonicalPersonId)) throw new Error(`Refusing to reset: push event ${event.id} belongs to a real account`);
    }
    const pushEventIds = pushEvents.map(row => row.id);
    const pushSubscriptionIds = pushSubscriptions.map(row => row.id);
    const pushDeliveryConditions = [];
    if (pushSubscriptionIds.length) pushDeliveryConditions.push(inArray(webPushDeliveries.subscriptionId, pushSubscriptionIds));
    if (pushEventIds.length) pushDeliveryConditions.push(inArray(webPushDeliveries.eventId, pushEventIds));
    if (pushDeliveryConditions.length) {
      await tx.delete(webPushDeliveries).where(or(...pushDeliveryConditions));
      await tx.delete(webPushEvents).where(inArray(webPushEvents.id, pushEventIds));
      await tx.delete(webPushSubscriptions).where(inArray(webPushSubscriptions.id, pushSubscriptionIds));
    }
    await tx.delete(webPushRecipients).where(inArray(webPushRecipients.canonicalPersonId, personIds));

    // Messages and notifications for the demo accounts only.
    if (messageRows.length) {
      const messageIds = messageRows.map(row => row.id);
      await tx.delete(directMessageNotificationOutbox).where(or(inArray(directMessageNotificationOutbox.messageId, messageIds), inArray(directMessageNotificationOutbox.recipientId, demoUserIds)));
      await tx.delete(messages).where(or(...messageConditions));
    }
    await tx.delete(directMessageQuotaWindows).where(inArray(directMessageQuotaWindows.senderId, demoUserIds));
    await tx.delete(notifications).where(inArray(notifications.userId, demoUserIds));

    // Request-linked rows protected by RESTRICT foreign keys must go before the request rows.
    const interestConditions = [inArray(openReferralInterests.referrerPersonId, personIds), inArray(openReferralInterests.seekerPersonId, personIds)];
    if (requestIds.length) interestConditions.push(inArray(openReferralInterests.referralRequestId, requestIds));
    const interests = await tx.select({ id: openReferralInterests.id, requestId: openReferralInterests.referralRequestId, referrerPersonId: openReferralInterests.referrerPersonId, seekerPersonId: openReferralInterests.seekerPersonId }).from(openReferralInterests).where(or(...interestConditions));
    for (const interest of interests) {
      if ((interest.requestId !== null && !requestIds.includes(interest.requestId)) || !personIds.includes(interest.referrerPersonId) || !personIds.includes(interest.seekerPersonId)) {
        throw new Error(`Refusing to reset: open-referral interest ${interest.id} involves a real account`);
      }
    }
    if (interests.length) {
      const interestIds = interests.map(row => row.id);
      await tx.delete(openReferralOutbox).where(inArray(openReferralOutbox.interestId, interestIds));
      await tx.delete(openReferralInterests).where(inArray(openReferralInterests.id, interestIds));
    }

    const shareLinks = await tx.select({
      id: requestShareLinks.id, requestId: requestShareLinks.requestId, personId: requestShareLinks.canonicalPersonId,
    }).from(requestShareLinks).where(or(inArray(requestShareLinks.requestId, requestIds.length ? requestIds : [-1]), inArray(requestShareLinks.canonicalPersonId, personIds)));
    for (const link of shareLinks) {
      if (!requestIds.includes(link.requestId) || !personIds.includes(link.personId)) throw new Error(`Refusing to reset: request share link ${link.id} involves a real account`);
    }
    if (shareLinks.length) {
      const linkIds = shareLinks.map(row => row.id);
      await tx.delete(requestSharePublications).where(inArray(requestSharePublications.linkId, linkIds));
      await tx.delete(requestShareLinks).where(inArray(requestShareLinks.id, linkIds));
    }
    await tx.delete(requestShareQuotas).where(inArray(requestShareQuotas.canonicalPersonId, personIds));

    const proofLinks = await tx.select({
      id: referralProofLinks.id, requestId: referralProofLinks.requestId,
      seeker: referralProofLinks.seekerCanonicalPersonId, referrer: referralProofLinks.referrerCanonicalPersonId, creator: referralProofLinks.createdByCanonicalPersonId,
    }).from(referralProofLinks).where(or(
      inArray(referralProofLinks.requestId, requestIds.length ? requestIds : [-1]),
      inArray(referralProofLinks.seekerCanonicalPersonId, personIds),
      inArray(referralProofLinks.referrerCanonicalPersonId, personIds),
      inArray(referralProofLinks.createdByCanonicalPersonId, personIds),
    ));
    for (const link of proofLinks) {
      if (!requestIds.includes(link.requestId) || ![link.seeker, link.referrer, link.creator].every(id => personIds.includes(id))) {
        throw new Error(`Refusing to reset: referral proof link ${link.id} involves a real account`);
      }
    }
    if (proofLinks.length) await tx.delete(referralProofLinks).where(inArray(referralProofLinks.id, proofLinks.map(row => row.id)));

    const searchInterests = await tx.select({
      interestRef: referrerSearchInterests.interestRef, requestId: referrerSearchInterests.referralRequestId,
      seeker: referrerSearchInterests.seekerPersonId, referrer: referrerSearchInterests.referrerPersonId,
    }).from(referrerSearchInterests).where(or(
      inArray(referrerSearchInterests.referralRequestId, requestIds.length ? requestIds : [-1]),
      inArray(referrerSearchInterests.seekerPersonId, personIds),
      inArray(referrerSearchInterests.referrerPersonId, personIds),
    ));
    for (const interest of searchInterests) {
      if (!personIds.includes(interest.seeker) || !personIds.includes(interest.referrer) || (interest.requestId !== null && !requestIds.includes(interest.requestId))) {
        throw new Error(`Refusing to reset: referrer-search interest ${interest.interestRef} involves a real account`);
      }
    }
    if (searchInterests.length) await tx.delete(referrerSearchInterests).where(inArray(referrerSearchInterests.interestRef, searchInterests.map(row => row.interestRef)));

    if (requestIds.length) {
      const plans = await tx.select({ id: groupPlanSendApprovals.id }).from(groupPlanSendApprovals).where(inArray(groupPlanSendApprovals.requestId, requestIds));
      if (plans.length) throw new Error("Refusing to reset: a demo request has retained group-plan send approvals; paid records are not touched");
    }
    const demoPlans = await tx.select({ id: groupPlanGroups.id }).from(groupPlanGroups).where(or(inArray(groupPlanGroups.buyerUserId, demoUserIds), inArray(groupPlanGroups.buyerCanonicalPersonId, personIds)));
    if (demoPlans.length) throw new Error("Refusing to reset: a demo account has retained group-plan records; paid records are not touched");

    const questionConditions = [inArray(preAcceptQuestions.referrerCanonicalPersonId, personIds), inArray(preAcceptQuestions.seekerCanonicalPersonId, personIds)];
    if (requestIds.length) questionConditions.push(inArray(preAcceptQuestions.referralRequestId, requestIds));
    const questions = await tx.select({
      questionId: preAcceptQuestions.questionId, requestId: preAcceptQuestions.referralRequestId,
      referrer: preAcceptQuestions.referrerCanonicalPersonId, seeker: preAcceptQuestions.seekerCanonicalPersonId,
    }).from(preAcceptQuestions).where(or(...questionConditions));
    for (const question of questions) {
      if (!requestIds.includes(question.requestId) || !personIds.includes(question.referrer) || !personIds.includes(question.seeker)) {
        throw new Error(`Refusing to reset: pre-accept question ${question.questionId} involves a real account`);
      }
    }
    if (questions.length) {
      const questionIds = questions.map(row => row.questionId);
      await tx.delete(preAcceptQuestionOutbox).where(or(inArray(preAcceptQuestionOutbox.questionId, questionIds), inArray(preAcceptQuestionOutbox.recipientCanonicalPersonId, personIds)));
      await tx.delete(preAcceptQuestions).where(inArray(preAcceptQuestions.questionId, questionIds));
    }

    const outcomes = await tx.select({
      id: referralOutcomeReports.id, requestId: referralOutcomeReports.requestId, actor: referralOutcomeReports.actorUserId, reporter: referralOutcomeReports.reporterPersonId,
    }).from(referralOutcomeReports).where(or(
      inArray(referralOutcomeReports.requestId, requestIds.length ? requestIds : [-1]),
      inArray(referralOutcomeReports.reporterPersonId, personIds),
      inArray(referralOutcomeReports.actorUserId, demoUserIds),
    ));
    for (const outcome of outcomes) {
      if (!requestIds.includes(outcome.requestId) || !demoUserIds.includes(outcome.actor) || !personIds.includes(outcome.reporter)) {
        throw new Error(`Refusing to reset: referral outcome ${outcome.id} involves a real account`);
      }
    }
    if (outcomes.length) await tx.delete(referralOutcomeReports).where(inArray(referralOutcomeReports.id, outcomes.map(row => row.id)));

    const attachments = await tx.select({ id: referralAttachments.id, requestId: referralAttachments.referralRequestId, ownerId: referralAttachments.ownerId })
      .from(referralAttachments).where(or(inArray(referralAttachments.ownerId, demoUserIds), inArray(referralAttachments.referralRequestId, requestIds.length ? requestIds : [-1])));
    for (const attachment of attachments) {
      if (!demoUserIds.includes(attachment.ownerId) || (attachment.requestId !== null && !requestIds.includes(attachment.requestId))) {
        throw new Error(`Refusing to reset: attachment ${attachment.id} involves a real account`);
      }
    }
    if (attachments.length) await tx.delete(referralAttachments).where(inArray(referralAttachments.id, attachments.map(row => row.id)));

    if (requestIds.length) {
      for (const [table, column] of [
        [referralReviewDeliveries, referralReviewDeliveries.referralRequestId],
        [referrerReviewEmailLinks, referrerReviewEmailLinks.referralRequestId],
        [referralReviewGrantRotations, referralReviewGrantRotations.referralRequestId],
        [referralDocumentAccessGrants, referralDocumentAccessGrants.referralRequestId],
        [referralAvailabilitySlots, referralAvailabilitySlots.referralRequestId],
        [referralRequestSaves, referralRequestSaves.referralRequestId],
        [referralRequestPasses, referralRequestPasses.referralRequestId],
        [referralShareCards, referralShareCards.referralRequestId],
        [askInviteLinks, askInviteLinks.referralRequestId],
        [askCosts, askCosts.referralRequestId],
        [askWorkItems, askWorkItems.referralRequestId],
        [askOrigins, askOrigins.referralRequestId],
        [companyCoverageInvitations, companyCoverageInvitations.referralRequestId],
        [landedJourney, landedJourney.referralRequestId],
        [atsReferralProofs, atsReferralProofs.referralRequestId],
        [referralTransitionEvents, referralTransitionEvents.referralRequestId],
      ] as const) {
        await tx.delete(table).where(inArray(column, requestIds));
      }
      await tx.delete(referralRequests).where(inArray(referralRequests.id, requestIds));
    }
    if (jobIds.length) await tx.delete(jobs).where(inArray(jobs.id, jobIds));
    if (demoOpportunityIds.length) await tx.delete(companyOpportunities).where(inArray(companyOpportunities.id, demoOpportunityIds));

    // Sandbox-only account housekeeping. Credits, payment/billing rows and audit logs stay intact.
    await tx.delete(seekerAlertDigestReceipts).where(inArray(seekerAlertDigestReceipts.canonicalPersonId, personIds));
    await tx.delete(seekerJobAlerts).where(or(inArray(seekerJobAlerts.userId, demoUserIds), inArray(seekerJobAlerts.canonicalPersonId, personIds)));
    await tx.delete(seekerAlerts).where(inArray(seekerAlerts.userId, demoUserIds));
    await tx.delete(askDrafts).where(inArray(askDrafts.userId, demoUserIds));
    await tx.delete(savedRoles).where(inArray(savedRoles.jobSeekerId, demoUserIds));
    await tx.delete(workItems).where(inArray(workItems.userId, demoUserIds));
    await tx.delete(resumeUploadSessions).where(inArray(resumeUploadSessions.ownerId, demoUserIds));
    await tx.delete(userBlocks).where(inArray(userBlocks.blockerUserId, demoUserIds));
    await tx.delete(userFollows).where(inArray(userFollows.followerUserId, demoUserIds));
    await tx.delete(referrerSlackWebhooks).where(inArray(referrerSlackWebhooks.referrerId, demoUserIds));
    await tx.delete(referrerFastTrackLinks).where(inArray(referrerFastTrackLinks.referrerId, demoUserIds));
    await tx.delete(wallReferrerLinks).where(inArray(wallReferrerLinks.referrerId, demoUserIds));

    // Reset the two profiles to the labelled sandbox baseline; the referrer stays verified at the sandbox domain.
    await tx.insert(profiles).values({ userId: seeker.id, accountType: "job_seeker", headline: "Demo seeker (sandbox)", location: "Remote", isOnboarded: true, paused: false, notifyNewAsk: true })
      .onDuplicateKeyUpdate({ set: { accountType: "job_seeker", headline: "Demo seeker (sandbox)", location: "Remote", isOnboarded: true, paused: false, notifyNewAsk: true } });
    await tx.insert(profiles).values({
      userId: referrer.id, accountType: "referrer", headline: "Demo referrer (sandbox)", company: DEMO_JOURNEY.companyDomain,
      workEmailDomain: DEMO_JOURNEY.companyDomain, workEmailVerifiedAt: now, workEmailBouncedAt: null, workEmailConfirmSentAt: null,
      referralCapacity: 3, isOnboarded: true, paused: false, notifyNewAsk: true,
    }).onDuplicateKeyUpdate({ set: {
      accountType: "referrer", headline: "Demo referrer (sandbox)", company: DEMO_JOURNEY.companyDomain,
      workEmailDomain: DEMO_JOURNEY.companyDomain, workEmailVerifiedAt: now, workEmailBouncedAt: null, workEmailConfirmSentAt: null,
      referralCapacity: 3, isOnboarded: true, paused: false, notifyNewAsk: true,
    } });

    const jobInsert = await tx.insert(jobs).values(demoJourneyJobRow(now));
    const jobId = Number(jobInsert[0].insertId);
    const requestInsert = await tx.insert(referralRequests).values(demoJourneyRequestRow({ seekerUserId: seeker.id, referrerUserId: referrer.id, jobId }, now));
    const requestId = Number(requestInsert[0].insertId);
    await tx.insert(referralTransitionEvents).values(demoJourneyEventRows({ requestId, referrerUserId: referrer.id }, now));

    const summary = {
      seekerUserId: seeker.id, referrerUserId: referrer.id, requestId, jobId,
      removedRequests: requests.length, removedNotifications: notificationRows.length, removedMessages: messageRows.length,
    };
    log(`Demo accounts reset to one labelled Referred journey (request ${requestId}, job ${jobId}); removed ${summary.removedRequests} requests, ${summary.removedNotifications} alerts, ${summary.removedMessages} messages.`);
    return summary;
  });
}

async function main() {
  if (!process.argv.includes("--reset")) throw new Error("Pass --reset to remove old sandbox demo rows and create the one labelled Referred journey");
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required (sandbox or staging database; never real user data)");
  const db = await getDb();
  if (!db) throw new Error("Database unavailable — check DATABASE_URL");
  const summary = await resetDemoAccounts({ db, log: line => console.info(line) });
  console.info(JSON.stringify(summary));
  process.exit(0);
}

if (process.argv[1]?.endsWith("reset-demo-accounts.ts")) {
  main().catch(error => {
    console.error("demo reset failed:", error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
