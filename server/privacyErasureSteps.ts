// PRIVACY-erasure-workflow (D-436): the eight erasure steps, written against a narrow data port so each
// step's rule is tested on fixtures and the database adapter (server/privacyErasure.ts) stays thin.
//
// Every step is safe to run twice: it reads what is left and acts only on that, and "already gone"
// counts as done. A step never moves money: open work closes only through the existing withdrawal and
// D-038 lapse transitions, so their refund rules apply unchanged (D-034, D-038, D-147). Ledger, payment,
// refund and invoice rows are never touched; they keep the account id, which after the last step has no
// name, email or provider identity attached (the opaque erased-person id).
import { DeleteObjectCommand, HeadObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { WorkOS } from "@workos-inc/node";
import { and, desc, eq, inArray, isNotNull, isNull, ne, or } from "drizzle-orm";
import {
  accountPreferences, alertChannelDeliveries, alertChannelDestinations, askDrafts, askEvidenceBriefs, askPastEmployers, assistantConnections, assistantTokens, atsEmployerConnections, atsEmployerSubmissions, atsReferralProofs, canonicalPeople, companyOpportunities, dataExports, documentBlobs, employerAccounts,
  feedbackScreenshotOperations, feedbackScreenshotUploads, feedbackStatusWrites, identityEmailOwners, identityLinkAudits, jobs, messages, notifications, operationalActivityLogs, passkeyChallenges, passkeyCredentials, profiles, referralAttachments, referralRequests,
  preAcceptQuestionOutbox, preAcceptQuestions, referralProofLinks, referralShareCards, referralCircleMembers, referralCircles, referralDriveCoHosts, referralDrives, referrerFastTrackLinks, referrerSlackWebhooks, resumeUploadChunks, resumeUploadSessions, savedRoles, seekerAgentGrants, seekerAlertDigestReceipts, seekerAlerts, seekerEmployerVerificationCodes, seekerJobAlerts, seekerVerifiedEmployers, wallReferrerLinks,
  userFeedback, userFollows, users, verifiedHistoryLinks, verifiedLoginAliases, webPushDeliveries, webPushEvents, webPushRecipients,
  webPushSubscriptions, workEmailOtpReceipts,
} from "../drizzle/schema";
import { ALERT_CHANNEL_ACTIVITY_ACTIONS } from "./alertChannelsStore";
import { SEEKER_JOB_ALERT_REQUEST_ACTION } from "./seekerJobAlertsStore";
import { revokePushBindingsTx } from "./pushNotificationStore";
import { configuredFeedbackR2Provider } from "./feedbackScreenshotR2";
import type { ErasureFailureReason, ErasureStepId } from "../shared/privacyErasure";
import { BOTH_ROLES_PROMPT_DISMISS_ACTION } from "../shared/bothRolesPrompt";
import { REFERRED_DEADLINE_ENABLED } from "../shared/referral";
import { isFounderSuperAdmin } from "./_core/adminIdentity";
import { getDb, lapseAllocationTx, lapseClaimTx, lapseReferredTx, withdrawCompanyReferralRequest } from "./db";
import { supplyRewardGrants } from "./supplyReward";

/** Everything the steps act on: one canonical person and every account row that belongs to them. */
export type ErasureSubject = {
  readonly requestId: number;
  readonly userId: number;
  readonly personId: number | null;
  readonly accountIds: readonly number[];
  readonly openIds: readonly string[];
  /** Every address on record for the person, read only for the founder check. */
  readonly emails: readonly string[];
  /** The person is frozen for an identity review (an ambiguous historic duplicate). */
  readonly identityReviewPending: boolean;
};

export type StepOutcome = { readonly state: "done" | "not_needed" } | { readonly state: "failed"; readonly reason: ErasureFailureReason };
export type HeldWork = { readonly requestId: number; readonly status: "pending" | "approved" };

/** The file store cannot delete from here (for example the managed Forge proxy has no delete call). */
export class StorageDeleteUnsupportedError extends Error {
  constructor() { super("The configured file storage cannot delete files"); this.name = "StorageDeleteUnsupportedError"; }
}
/** The sign-in provider is not configured or could not be reached. */
export class ProviderUnavailableError extends Error {
  constructor() { super("The sign-in provider is unavailable"); this.name = "ProviderUnavailableError"; }
}

export type ErasurePort = {
  /** Suspends every account row and the canonical person, moves sessionsValidAfter to now, removes passkeys and API keys, pauses referring. */
  endAccess(subject: ErasureSubject, now: Date): Promise<void>;
  /** Work this person holds as a referrer: pending requests they claimed or were allocated, and accepted ones not yet marked Referred. */
  listHeldWork(subject: ErasureSubject): Promise<HeldWork[]>;
  /** Runs the existing D-038 lapse transition for that request now; "not_released" when no lapse transition applies. */
  releaseHeldWork(subject: ErasureSubject, work: HeldWork): Promise<"released" | "not_released">;
  /** This person's own pending requests, with the account that sent each. */
  listOwnPendingRequests(subject: ErasureSubject): Promise<Array<{ requestId: number; seekerUserId: number }>>;
  /** The existing seeker withdrawal transition; "picked_up" when it refuses because an employee claimed the request. */
  withdrawOwnRequest(seekerUserId: number, requestId: number): Promise<"withdrawn" | "picked_up">;
  /** This person's own requests an employee accepted and has not yet marked Referred. */
  countOwnAcceptedRequests(subject: ErasureSubject): Promise<number>;
  /** Deletes profile, preferences, notifications, alerts, drafts, saved roles, follows, links, webhooks and share cards; closes posts. */
  removeProfileData(subject: ErasureSubject): Promise<number>;
  /** Storage keys of every resume, document and upload part this person owns. */
  listStoredObjects(subject: ErasureSubject): Promise<string[]>;
  deleteStoredObject(key: string): Promise<void>;
  storedObjectExists(key: string): Promise<boolean>;
  /** Deletes the document, upload and data-export rows once their files are confirmed gone. */
  forgetStoredDocuments(subject: ErasureSubject): Promise<number>;
  /** Replaces every message this person wrote with "Deleted message" and clears their request notes. */
  replaceWrittenText(subject: ErasureSubject): Promise<number>;
  listProviderAccounts(subject: ErasureSubject): Promise<string[]>;
  /** Deletes one provider account; "absent" when the provider no longer has it. */
  deleteProviderAccount(providerUserId: string): Promise<"deleted" | "absent">;
  lastVerifiedAddress(subject: ErasureSubject): Promise<string | null>;
  sendCompletionEmail(to: string): Promise<boolean>;
  /** Removes name, every email address, login aliases and provider subjects; keeps account ids for retained records. */
  removeIdentity(subject: ErasureSubject): Promise<void>;
};

/** D-400: the founder is never erasable, whichever login of the founder's canonical person asked. */
export const isFounderSubject = (subject: ErasureSubject) => subject.emails.some(email => isFounderSuperAdmin(email));

const done: StepOutcome = { state: "done" };
const notNeeded: StepOutcome = { state: "not_needed" };
const failed = (reason: ErasureFailureReason): StepOutcome => ({ state: "failed", reason });

async function closeOpenWork(port: ErasurePort, subject: ErasureSubject): Promise<StepOutcome> {
  let touched = 0;
  // Referrer side first (D-038, as D-433 does on an employment change): each held request goes back to colleagues.
  for (const work of await port.listHeldWork(subject)) {
    if (await port.releaseHeldWork(subject, work) === "released") touched += 1;
  }
  if ((await port.listHeldWork(subject)).length > 0) return failed("unreleasable_hold");
  // Seeker side: the existing withdrawal, so its refund rules apply unchanged. A picked-up or accepted request waits.
  let waiting = false;
  for (const request of await port.listOwnPendingRequests(subject)) {
    if (await port.withdrawOwnRequest(request.seekerUserId, request.requestId) === "withdrawn") touched += 1;
    else waiting = true;
  }
  if (waiting || await port.countOwnAcceptedRequests(subject) > 0) return failed("waiting_on_referrer");
  return touched > 0 ? done : notNeeded;
}

async function deleteDocuments(port: ErasurePort, subject: ErasureSubject): Promise<StepOutcome> {
  const keys = Array.from(new Set(await port.listStoredObjects(subject)));
  for (const key of keys) {
    try { await port.deleteStoredObject(key); } catch (error) {
      if (error instanceof StorageDeleteUnsupportedError) return failed("storage_unsupported");
      return failed("storage_unconfirmed");
    }
    // Confirmed by the store itself, never assumed from a delete call that returned.
    if (await port.storedObjectExists(key)) return failed("storage_unconfirmed");
  }
  const forgotten = await port.forgetStoredDocuments(subject);
  return keys.length > 0 || forgotten > 0 ? done : notNeeded;
}

async function deleteProviderAccounts(port: ErasurePort, subject: ErasureSubject): Promise<StepOutcome> {
  const accounts = Array.from(new Set(await port.listProviderAccounts(subject)));
  if (accounts.length === 0) return notNeeded;
  for (const account of accounts) {
    try { await port.deleteProviderAccount(account); } catch (error) {
      return failed(error instanceof ProviderUnavailableError ? "provider_unavailable" : "provider_failed");
    }
  }
  return done;
}

async function sendCompletionEmail(port: ErasurePort, subject: ErasureSubject): Promise<StepOutcome> {
  const address = await port.lastVerifiedAddress(subject);
  if (!address) return notNeeded;
  return await port.sendCompletionEmail(address) ? done : failed("email_failed");
}

export const ERASURE_STEP_RUNNERS: Readonly<Record<ErasureStepId, (port: ErasurePort, subject: ErasureSubject, now: Date) => Promise<StepOutcome>>> = {
  access_ended: async (port, subject, now) => { await port.endAccess(subject, now); return done; },
  open_work_closed: (port, subject) => closeOpenWork(port, subject),
  profile_removed: async (port, subject) => await port.removeProfileData(subject) > 0 ? done : notNeeded,
  documents_deleted: (port, subject) => deleteDocuments(port, subject),
  messages_replaced: async (port, subject) => await port.replaceWrittenText(subject) > 0 ? done : notNeeded,
  provider_account_deleted: (port, subject) => deleteProviderAccounts(port, subject),
  completion_email_sent: (port, subject) => sendCompletionEmail(port, subject),
  identity_removed: async (port, subject) => { await port.removeIdentity(subject); return done; },
};

// ---- Database port ---------------------------------------------------------------------------------------
// Every query is scoped to subject.accountIds / subject.openIds / subject.personId, read only from rows already
// linked to one canonical person. A forced "now" past every deadline runs the existing lapse transitions at once
// (as D-433 does for an employment change); their exclusion rows, slot release and ledger behaviour are unchanged.

export const ERASED_MESSAGE = "Deleted message";
const LAPSE_NOW = Number.MAX_SAFE_INTEGER;
const LAPSE_NOTICE_KEYS = { claim: "claim-lapsed", allocation: "allocation-lapsed", accepted: "referred-lapsed" } as const;
const affected = (result: unknown) => {
  const header = Array.isArray(result) ? result[0] : result;
  return header && typeof header === "object" && "affectedRows" in header ? Number(header.affectedRows) || 0 : 0;
};

/** The seeker's notice after an erasure release says what happened, not "didn't decide within 48 hours". */
export function erasureReleaseNotice(companyDomain: string) {
  return {
    title: `Update on your referral request — ${companyDomain}`,
    body: `The verified employee who had your request can no longer take it on. It's open again to other verified employees at ${companyDomain}. Nothing about what you were charged has changed.`,
  };
}

function r2Client(): { client: S3Client; bucket: string } | null {
  const { R2_ACCOUNT_ID: accountId, R2_ACCESS_KEY_ID: accessKeyId, R2_SECRET_ACCESS_KEY: secretAccessKey, R2_BUCKET: bucket } = process.env;
  if (!accountId || !accessKeyId || !secretAccessKey || !bucket) return null;
  return { client: new S3Client({ region: "auto", endpoint: `https://${accountId}.r2.cloudflarestorage.com`, credentials: { accessKeyId, secretAccessKey } }), bucket };
}
const forgeConfigured = () => Boolean(process.env.BUILT_IN_FORGE_API_URL && process.env.BUILT_IN_FORGE_API_KEY);
const objectKey = (key: string) => key.replace(/^\/+/, "");
const isNotFound = (error: unknown) => error instanceof Error && (error.name === "NotFound" || error.name === "NoSuchKey"
  || ("$metadata" in error && typeof error.$metadata === "object" && error.$metadata !== null && "httpStatusCode" in error.$metadata && error.$metadata.httpStatusCode === 404));
const providerStatus = (error: unknown) => error && typeof error === "object" && "status" in error ? Number(error.status) : 0;

/**
 * D-472/§7: settle every owned screenshot operation under its receipt lock, then list the
 * object keys (registered basename and admitted actual key) for deletion and confirmation.
 * A provider is used only when private R2 is configured; otherwise the keys still come from
 * durable receipts so erasure can confirm absence through the existing object store.
 */
async function feedbackScreenshotKeys(
  db: NonNullable<Awaited<ReturnType<typeof getDb>>>,
  subject: ErasureSubject,
  r2: { client: S3Client; bucket: string } | null,
): Promise<string[]> {
  const owned = [...subject.accountIds];
  const uploads = await db.select({
    uploadId: feedbackScreenshotUploads.uploadId, userId: feedbackScreenshotUploads.userId,
    canonicalPersonId: feedbackScreenshotUploads.canonicalPersonId,
  }).from(feedbackScreenshotUploads).where(and(
    or(inArray(feedbackScreenshotUploads.userId, owned), subject.personId ? eq(feedbackScreenshotUploads.canonicalPersonId, subject.personId) : undefined),
    isNotNull(feedbackScreenshotUploads.userId),
  ));
  const personUploads = subject.personId ? await db.select({ uploadId: feedbackScreenshotUploads.uploadId })
    .from(feedbackScreenshotUploads).where(eq(feedbackScreenshotUploads.canonicalPersonId, subject.personId)) : [];
  const uploadIds = Array.from(new Set([...uploads.map(row => row.uploadId), ...personUploads.map(row => row.uploadId)]));
  if (uploadIds.length === 0) return [];
  const operations = await db.select({
    uploadId: feedbackScreenshotOperations.uploadId, objectKey: feedbackScreenshotOperations.objectKey,
    providerUploadId: feedbackScreenshotOperations.providerUploadId, terminalEvidence: feedbackScreenshotOperations.terminalEvidence,
  }).from(feedbackScreenshotOperations).where(inArray(feedbackScreenshotOperations.uploadId, uploadIds));
  if (r2) {
    const provider = configuredFeedbackR2Provider();
    if (provider) {
      for (const op of operations) {
        if (op.terminalEvidence !== null) continue;
        // Cancellation wins under the receipt lock: an unsettled admitted operation must reach a
        // terminal provider state before its objects may be deleted.
        if (op.providerUploadId) {
          try {
            const parts = await provider.listParts({ key: op.objectKey, providerUploadId: op.providerUploadId });
            if (parts.terminal) {
              await db.update(feedbackScreenshotOperations).set({ terminalEvidence: "no_such_upload", terminalAt: new Date(), updatedAt: new Date() })
                .where(and(eq(feedbackScreenshotOperations.uploadId, op.uploadId), isNull(feedbackScreenshotOperations.terminalEvidence)));
            } else if (parts.parts.length === 0) {
              await provider.abortMultipart({ key: op.objectKey, providerUploadId: op.providerUploadId });
              await db.update(feedbackScreenshotOperations).set({ terminalEvidence: "no_such_upload", terminalAt: new Date(), updatedAt: new Date() })
                .where(and(eq(feedbackScreenshotOperations.uploadId, op.uploadId), isNull(feedbackScreenshotOperations.terminalEvidence)));
            }
          } catch { /* provider uncertain: keep the operation unsettled so erasure stays blocked */ }
        }
      }
    }
  }
  return operations.map(op => op.objectKey);
}

export async function createDbErasurePort(wiring: { sendCompletionEmail: (to: string) => Promise<boolean> }): Promise<ErasurePort> {
  const db = await getDb(); if (!db) throw new Error("Database unavailable");
  const r2 = r2Client();
  const ids = (subject: ErasureSubject) => [...subject.accountIds];
  const openIds = (subject: ErasureSubject) => subject.openIds.length > 0 ? [...subject.openIds] : ["\u0000"];
  const aliasScope = (subject: ErasureSubject) => subject.personId
    ? or(eq(verifiedLoginAliases.canonicalPersonId, subject.personId), inArray(verifiedLoginAliases.canonicalUserId, ids(subject)))
    : inArray(verifiedLoginAliases.canonicalUserId, ids(subject));

  /** Every canonical person behind this subject's accounts (normally just subject.personId). */
  async function canonicalPersonIds(tx: any, subject: ErasureSubject): Promise<number[]> {
    const rows = await tx.select({ canonicalPersonId: users.canonicalPersonId }).from(users).where(inArray(users.id, ids(subject)));
    const discovered = (rows as Array<{ canonicalPersonId?: number | null }>).map(row => row.canonicalPersonId)
      .filter((id): id is number => typeof id === "number" && Number.isInteger(id) && id > 0);
    return Array.from(new Set([...(subject.personId ? [subject.personId] : []), ...discovered])).sort((a, b) => a - b);
  }

  /** Child-first removal of push endpoint material, events, deliveries and quota bookkeeping. */
  async function deletePushDataTx(tx: any, subject: ErasureSubject, personIds: readonly number[]): Promise<unknown[]> {
    const owned = ids(subject);
    const subscriptionFilter = personIds.length
      ? or(inArray(webPushSubscriptions.canonicalPersonId, [...personIds]), inArray(webPushSubscriptions.recipientUserId, owned))
      : inArray(webPushSubscriptions.recipientUserId, owned);
    const eventFilter = personIds.length
      ? or(inArray(webPushEvents.canonicalPersonId, [...personIds]), inArray(webPushEvents.recipientUserId, owned))
      : inArray(webPushEvents.recipientUserId, owned);
    const subscriptions = await tx.select({ id: webPushSubscriptions.id }).from(webPushSubscriptions).where(subscriptionFilter);
    const events = await tx.select({ id: webPushEvents.id }).from(webPushEvents).where(eventFilter);
    const results: unknown[] = [];
    if (subscriptions.length) results.push(await tx.delete(webPushDeliveries).where(inArray(webPushDeliveries.subscriptionId, subscriptions.map((row: { id: string }) => row.id))));
    if (events.length) results.push(await tx.delete(webPushDeliveries).where(inArray(webPushDeliveries.eventId, events.map((row: { id: string }) => row.id))));
    results.push(await tx.delete(webPushEvents).where(eventFilter));
    results.push(await tx.delete(webPushSubscriptions).where(subscriptionFilter));
    if (personIds.length) results.push(await tx.delete(webPushRecipients).where(inArray(webPushRecipients.canonicalPersonId, [...personIds])));
    return results;
  }

  return {
    async endAccess(subject, now) {
      await db.transaction(async tx => {
        // PUSH-integration: fence dispatch and revoke every device binding for the
        // whole canonical person before suspending any account row.
        const personIds = await canonicalPersonIds(tx, subject);
        for (const canonicalPersonId of personIds) await revokePushBindingsTx(tx as never, { canonicalPersonId, now });
        await tx.update(users).set({ suspended: true, sessionsValidAfter: now }).where(inArray(users.id, ids(subject)));
        if (subject.personId) await tx.update(canonicalPeople).set({ suspended: true, sessionsValidAfter: now }).where(eq(canonicalPeople.id, subject.personId));
        await tx.delete(passkeyCredentials).where(inArray(passkeyCredentials.openId, openIds(subject)));
        await tx.delete(passkeyChallenges).where(inArray(passkeyChallenges.openId, openIds(subject)));
        await tx.update(assistantTokens).set({ revokedAt: now }).where(and(inArray(assistantTokens.userId, ids(subject)), isNull(assistantTokens.revokedAt)));
        await tx.update(seekerAgentGrants).set({ revokedAt: now }).where(and(inArray(seekerAgentGrants.userId, ids(subject)), isNull(seekerAgentGrants.revokedAt)));
        await tx.update(assistantConnections).set({ status: "revoked", revokedAt: now }).where(and(inArray(assistantConnections.userId, ids(subject)), eq(assistantConnections.status, "connected")));
        // No new request is routed to a referrer who asked to be erased.
        await tx.update(profiles).set({ paused: true, workEmailVerifiedAt: null }).where(inArray(profiles.userId, ids(subject)));
      });
    },
    async listHeldWork(subject) {
      const rows = await db.select({ requestId: referralRequests.id, status: referralRequests.status }).from(referralRequests).where(and(inArray(referralRequests.referrerId, ids(subject)), inArray(referralRequests.status, ["pending", "approved"])));
      return rows.flatMap(row => row.status === "pending" || row.status === "approved" ? [{ requestId: row.requestId, status: row.status }] : []);
    },
    async releaseHeldWork(subject, work) {
      return db.transaction(async tx => {
        const current = (await tx.select({ referrerId: referralRequests.referrerId, seekerId: referralRequests.jobSeekerId, companyDomain: jobs.company }).from(referralRequests).innerJoin(jobs, eq(referralRequests.jobId, jobs.id)).where(eq(referralRequests.id, work.requestId)).limit(1))[0];
        if (!current?.referrerId || !subject.accountIds.includes(current.referrerId)) return "not_released";
        let kind: keyof typeof LAPSE_NOTICE_KEYS | null = null;
        if (work.status === "pending") {
          if ((await lapseClaimTx(tx, work.requestId, LAPSE_NOW)).lapsed) kind = "claim";
          else if ((await lapseAllocationTx(tx, work.requestId, LAPSE_NOW)).lapsed) kind = "allocation";
        } else if (REFERRED_DEADLINE_ENABLED && (await lapseReferredTx(tx, work.requestId, LAPSE_NOW)).lapsed) kind = "accepted";
        if (!kind) return "not_released";
        const eventKey = `${LAPSE_NOTICE_KEYS[kind]}:${work.requestId}:${current.referrerId}`.slice(0, 120);
        await tx.update(notifications).set(erasureReleaseNotice(current.companyDomain)).where(and(eq(notifications.eventKey, eventKey), eq(notifications.userId, current.seekerId)));
        return "released";
      });
    },
    async listOwnPendingRequests(subject) {
      const rows = await db.select({ requestId: referralRequests.id, seekerUserId: referralRequests.jobSeekerId }).from(referralRequests).where(and(inArray(referralRequests.jobSeekerId, ids(subject)), eq(referralRequests.status, "pending")));
      return rows;
    },
    async withdrawOwnRequest(seekerUserId, requestId) {
      try { await withdrawCompanyReferralRequest(seekerUserId, requestId); return "withdrawn"; } catch (error) {
        if (error instanceof Error && /already claimed by a verified employee/.test(error.message)) return "picked_up";
        throw error;
      }
    },
    async countOwnAcceptedRequests(subject) {
      return (await db.select({ id: referralRequests.id }).from(referralRequests).where(and(inArray(referralRequests.jobSeekerId, ids(subject)), eq(referralRequests.status, "approved")))).length;
    },
    async removeProfileData(subject) {
      return db.transaction(async tx => {
        const owned = ids(subject); const now = new Date();
        // PUSH-integration: erase push endpoints, preferences, events and quota
        // receipts before notifications (which events reference) are deleted.
        const personIds = await canonicalPersonIds(tx, subject);
        const pushDeletes = await deletePushDataTx(tx, subject, personIds);
        const results = [
          ...pushDeletes,
          await tx.delete(profiles).where(inArray(profiles.userId, owned)),
          await tx.delete(accountPreferences).where(inArray(accountPreferences.userId, owned)),
          await tx.delete(operationalActivityLogs).where(and(eq(operationalActivityLogs.action, BOTH_ROLES_PROMPT_DISMISS_ACTION), inArray(operationalActivityLogs.actorUserId, owned))),
          await tx.delete(notifications).where(inArray(notifications.userId, owned)),
          await tx.delete(seekerAlerts).where(inArray(seekerAlerts.userId, owned)),
          // ALERTS-backend (D-455, D-475): saved job searches, their digest receipts and create-request
          // idempotency records go with the person, matched by canonical person id and every owned account.
          await tx.delete(seekerJobAlerts).where(personIds.length > 0
            ? or(inArray(seekerJobAlerts.userId, owned), inArray(seekerJobAlerts.canonicalPersonId, personIds))
            : inArray(seekerJobAlerts.userId, owned)),
          ...(personIds.length > 0 ? [await tx.delete(seekerAlertDigestReceipts).where(inArray(seekerAlertDigestReceipts.canonicalPersonId, personIds))] : []),
          // ALERTS-channels (D-571): the person's alert destination, its daily delivery ledger and
          // channel activity records go with the profile data (deliveries first, then the RESTRICT FK row).
          ...(personIds.length > 0 ? [await tx.delete(alertChannelDeliveries).where(inArray(alertChannelDeliveries.canonicalPersonId, personIds))] : []),
          await tx.delete(alertChannelDestinations).where(personIds.length > 0
            ? or(inArray(alertChannelDestinations.canonicalPersonId, personIds), inArray(alertChannelDestinations.userId, owned))
            : inArray(alertChannelDestinations.userId, owned)),
          await tx.delete(operationalActivityLogs).where(and(
            inArray(operationalActivityLogs.action, [...ALERT_CHANNEL_ACTIVITY_ACTIONS]),
            inArray(operationalActivityLogs.actorUserId, owned),
          )),
          await tx.delete(operationalActivityLogs).where(and(
            eq(operationalActivityLogs.action, SEEKER_JOB_ALERT_REQUEST_ACTION), inArray(operationalActivityLogs.actorUserId, owned),
          )),
          await tx.delete(askDrafts).where(inArray(askDrafts.userId, owned)),
          await tx.delete(savedRoles).where(inArray(savedRoles.jobSeekerId, owned)),
          await tx.delete(userFollows).where(or(inArray(userFollows.followerUserId, owned), inArray(userFollows.followingUserId, owned))),
          await tx.delete(referrerSlackWebhooks).where(inArray(referrerSlackWebhooks.referrerId, owned)),
          await tx.update(referrerFastTrackLinks).set({ isActive: false, vanityAlias: null, deactivatedAt: now }).where(and(inArray(referrerFastTrackLinks.referrerId, owned), or(eq(referrerFastTrackLinks.isActive, true), isNotNull(referrerFastTrackLinks.vanityAlias)))),
          // WALL-referrer-link (D-568): erasure removes the public wall link row outright.
          await tx.delete(wallReferrerLinks).where(inArray(wallReferrerLinks.referrerId, owned)),
          // VERIFIED-history (D-553): erasure removes the verified-work-history share link row outright.
          await tx.delete(verifiedHistoryLinks).where(inArray(verifiedHistoryLinks.userId, owned)),
          await tx.update(referralShareCards).set({ isActive: false, revokedAt: now }).where(and(inArray(referralShareCards.createdByUserId, owned), eq(referralShareCards.isActive, true))),
          await tx.update(companyOpportunities).set({ isActive: false }).where(and(inArray(companyOpportunities.ownerId, owned), eq(companyOpportunities.isActive, true))),
          // DRIVE-backend (D-177/D-476): the person's drives close at once and their co-host
          // memberships go with the profile data; drive rows stay without any contact field.
          ...(personIds.length > 0 ? [
            await tx.update(referralDrives).set({ state: "closed", closedAt: now })
              .where(and(inArray(referralDrives.canonicalPersonId, personIds), eq(referralDrives.state, "active"))),
            await tx.delete(referralDriveCoHosts).where(inArray(referralDriveCoHosts.canonicalPersonId, personIds)),
          ] : []),
          // CIRCLE-backend (D-476): the person's circle memberships go with their profile data.
          // Circles they own are removed with every membership, so no invite outlives the owner.
          ...(personIds.length > 0 ? await (async () => {
            const results = [await tx.delete(referralCircleMembers).where(inArray(referralCircleMembers.canonicalPersonId, personIds))];
            const ownedCircles = await tx.select({ id: referralCircles.id }).from(referralCircles)
              .where(inArray(referralCircles.ownerCanonicalPersonId, personIds));
            const circleIds = (ownedCircles as Array<{ id: number }>).map(row => row.id)
              .filter(id => Number.isInteger(id) && id > 0);
            if (circleIds.length > 0) {
              results.push(await tx.delete(referralCircleMembers).where(inArray(referralCircleMembers.circleId, circleIds)));
              results.push(await tx.delete(referralCircles).where(inArray(referralCircles.id, circleIds)));
            }
            return results;
          })() : []),
          // REFERRAL-proof-link (D-556, D-569): the person's proof links are removed with the profile
          // data on every side they appear (seeker, referrer or creator); the bearer URL dies at once.
          ...(personIds.length > 0 ? [
            await tx.delete(referralProofLinks).where(or(
              inArray(referralProofLinks.seekerCanonicalPersonId, personIds),
              inArray(referralProofLinks.referrerCanonicalPersonId, personIds),
              inArray(referralProofLinks.createdByCanonicalPersonId, personIds),
            )),
          ] : []),
          await tx.delete(workEmailOtpReceipts).where(inArray(workEmailOtpReceipts.userId, owned)),
          // VOUCH-storage (D-572): verified past employers and pending verification codes (including
          // every raw email address) go with the account. Request-scoped snapshots and briefs follow below.
          await tx.delete(seekerVerifiedEmployers).where(inArray(seekerVerifiedEmployers.userId, owned)),
          await tx.delete(seekerEmployerVerificationCodes).where(inArray(seekerEmployerVerificationCodes.userId, owned)),
          // D-473: supply reward grants link the inviter and the invited employee; an erased person's
          // grant rows go on either side. Ledger audit rows stay untouched.
          await tx.delete(supplyRewardGrants).where(or(
            inArray(supplyRewardGrants.inviterUserId, owned),
            inArray(supplyRewardGrants.joinerUserId, owned),
            ...(personIds.length ? [inArray(supplyRewardGrants.inviterCanonicalPersonId, personIds), inArray(supplyRewardGrants.joinerCanonicalPersonId, personIds)] : []),
          )),
          // D-475 (CLARIFY-backend): remove every exchange where either canonical owner is erased; its
          // outbox rows cascade from the exchange in MySQL (explicit child-first here too).
          ...(personIds.length ? await (async () => {
            const exchanges = await tx.select({ questionId: preAcceptQuestions.questionId }).from(preAcceptQuestions)
              .where(or(inArray(preAcceptQuestions.referrerCanonicalPersonId, personIds), inArray(preAcceptQuestions.seekerCanonicalPersonId, personIds)));
            const questionIds = exchanges.map((row: { questionId: string }) => row.questionId);
            if (!questionIds.length) return [];
            return [
              await tx.delete(preAcceptQuestionOutbox).where(inArray(preAcceptQuestionOutbox.questionId, questionIds)),
              await tx.delete(preAcceptQuestions).where(inArray(preAcceptQuestions.questionId, questionIds)),
            ];
          })() : []),
          // D-179/D-475: proof receipts are bound to the erased person's referral requests; remove them
          // with the profile data. No ledger, transition or request row is touched.
          // VOUCH-storage (D-572): past-employer snapshots and AI-brief rows follow their request too.
          // ATS-EMPLOYER-store (D-179/D-553): submission receipts and their consent records follow the request.
          ...(await (async () => {
            const ownedRequests = await tx.select({ id: referralRequests.id }).from(referralRequests)
              .where(or(inArray(referralRequests.jobSeekerId, owned), inArray(referralRequests.referrerId, owned)));
            const requestIds = ownedRequests.map((row: { id: number }) => row.id).filter((id: number) => Number.isInteger(id) && id > 0);
            if (!requestIds.length) return [];
            return [
              await tx.delete(atsReferralProofs).where(inArray(atsReferralProofs.referralRequestId, requestIds)),
              await tx.delete(atsEmployerSubmissions).where(inArray(atsEmployerSubmissions.referralRequestId, requestIds)),
              await tx.delete(askPastEmployers).where(inArray(askPastEmployers.referralRequestId, requestIds)),
              await tx.delete(askEvidenceBriefs).where(inArray(askEvidenceBriefs.referralRequestId, requestIds)),
            ];
          })()),
          // ATS-EMPLOYER-store (D-179/D-553): a connection the erased person created carries their
          // consent record and sealed credential; remove its submissions first, then the connection.
          ...(await (async () => {
            const ownedConnections = await tx.select({ id: atsEmployerConnections.id }).from(atsEmployerConnections)
              .where(inArray(atsEmployerConnections.connectedByUserId, owned));
            const connectionIds = ownedConnections.map((row: { id: number }) => row.id).filter((id: number) => Number.isInteger(id) && id > 0);
            const results = [];
            if (connectionIds.length) results.push(await tx.delete(atsEmployerSubmissions).where(inArray(atsEmployerSubmissions.connectionId, connectionIds)));
            results.push(await tx.delete(atsEmployerConnections).where(inArray(atsEmployerConnections.connectedByUserId, owned)));
            return results;
          })()),
          // D-472: feedback without a screenshot upload has no provider cleanup; delete it now.
          // Owned feedback with an upload is removed in forgetStoredDocuments after §7 settlement.
          await tx.delete(userFeedback).where(and(
            or(inArray(userFeedback.userId, owned), subject.personId ? eq(userFeedback.canonicalPersonId, subject.personId) : undefined),
            isNull(userFeedback.screenshotKey),
          )),
        ];
        return results.reduce<number>((sum, result) => sum + affected(result), 0);
      });
    },
    async listStoredObjects(subject) {
      const owned = ids(subject);
      const attachments = await db.select({ key: referralAttachments.fileKey }).from(referralAttachments).where(inArray(referralAttachments.ownerId, owned));
      const sessions = await db.select({ id: resumeUploadSessions.id, key: resumeUploadSessions.permanentStorageKey }).from(resumeUploadSessions).where(inArray(resumeUploadSessions.ownerId, owned));
      const chunks = sessions.length > 0 ? await db.select({ key: resumeUploadChunks.storageKey }).from(resumeUploadChunks).where(inArray(resumeUploadChunks.sessionId, sessions.map(row => row.id))) : [];
      // D-472/§7: settle every owned screenshot operation under the erasure lock, then enumerate
      // every committed object under its registered basename for deletion and confirmation.
      const feedbackKeys = await feedbackScreenshotKeys(db, subject, r2);
      return [...attachments.map(row => row.key), ...sessions.flatMap(row => row.key ? [row.key] : []), ...chunks.map(row => row.key), ...feedbackKeys];
    },
    async deleteStoredObject(key) {
      await db.delete(documentBlobs).where(eq(documentBlobs.fileKey, key));
      if (r2) {
        try { await r2.client.send(new DeleteObjectCommand({ Bucket: r2.bucket, Key: objectKey(key) })); } catch (error) { if (!isNotFound(error)) throw error; }
      } else if (forgeConfigured()) throw new StorageDeleteUnsupportedError();
    },
    async storedObjectExists(key) {
      if ((await db.select({ id: documentBlobs.id }).from(documentBlobs).where(eq(documentBlobs.fileKey, key)).limit(1)).length > 0) return true;
      if (!r2) return false;
      try { await r2.client.send(new HeadObjectCommand({ Bucket: r2.bucket, Key: objectKey(key) })); return true; } catch (error) {
        if (isNotFound(error)) return false;
        throw error;
      }
    },
    async forgetStoredDocuments(subject) {
      return db.transaction(async tx => {
        const owned = ids(subject);
        const results = [
          await tx.delete(referralAttachments).where(inArray(referralAttachments.ownerId, owned)),
          await tx.delete(resumeUploadSessions).where(inArray(resumeUploadSessions.ownerId, owned)),
          await tx.delete(dataExports).where(inArray(dataExports.userId, owned)),
          // D-472: owned feedback rows go after their §7 screenshot objects are confirmed gone;
          // screenshot/operation/consumption receipts are retained for recovery (never deleted here).
          await tx.delete(userFeedback).where(or(
            inArray(userFeedback.userId, owned), subject.personId ? eq(userFeedback.canonicalPersonId, subject.personId) : undefined,
          )),
        ];
        return results.reduce((sum, result) => sum + affected(result), 0);
      });
    },
    async replaceWrittenText(subject) {
      return db.transaction(async tx => {
        const owned = ids(subject);
        const results = [
          await tx.update(messages).set({ body: ERASED_MESSAGE }).where(and(inArray(messages.senderId, owned), ne(messages.body, ERASED_MESSAGE))),
          await tx.update(referralRequests).set({ personalPitch: "" }).where(and(inArray(referralRequests.jobSeekerId, owned), ne(referralRequests.personalPitch, ""))),
          await tx.update(referralRequests).set({ referrerMessage: null }).where(and(inArray(referralRequests.referrerId, owned), isNotNull(referralRequests.referrerMessage))),
          // FIRSTVISIT-packet-contact (§2.8): erasure removes every seeker-shared contact field.
          await tx.update(referralRequests).set({ contactEmail: null }).where(and(inArray(referralRequests.jobSeekerId, owned), isNotNull(referralRequests.contactEmail))),
          await tx.update(referralRequests).set({ contactPhone: null }).where(and(inArray(referralRequests.jobSeekerId, owned), isNotNull(referralRequests.contactPhone))),
          await tx.update(referralRequests).set({ contactLinkedIn: null }).where(and(inArray(referralRequests.jobSeekerId, owned), isNotNull(referralRequests.contactLinkedIn))),
        ];
        return results.reduce((sum, result) => sum + affected(result), 0);
      });
    },
    async listProviderAccounts(subject) {
      const aliases = await db.select({ subject: verifiedLoginAliases.subject }).from(verifiedLoginAliases).where(and(eq(verifiedLoginAliases.provider, "workos"), aliasScope(subject)));
      const fromOpenIds = subject.openIds.flatMap(openId => openId.startsWith("workos_") ? [openId.slice("workos_".length)] : []);
      return [...aliases.map(row => row.subject), ...fromOpenIds];
    },
    async deleteProviderAccount(providerUserId) {
      const apiKey = process.env.WORKOS_API_KEY;
      if (!apiKey) throw new ProviderUnavailableError();
      try { await new WorkOS(apiKey).userManagement.deleteUser(providerUserId); return "deleted"; } catch (error) {
        if (providerStatus(error) === 404) return "absent";
        throw error;
      }
    },
    async lastVerifiedAddress(subject) {
      const alias = (await db.select({ email: verifiedLoginAliases.normalizedVerifiedEmail }).from(verifiedLoginAliases).where(and(aliasScope(subject), isNotNull(verifiedLoginAliases.normalizedVerifiedEmail))).orderBy(desc(verifiedLoginAliases.verifiedAt)).limit(1))[0];
      if (alias?.email) return alias.email;
      if (!subject.personId) return null;
      return (await db.select({ email: canonicalPeople.normalizedVerifiedEmail }).from(canonicalPeople).where(eq(canonicalPeople.id, subject.personId)).limit(1))[0]?.email ?? null;
    },
    sendCompletionEmail: to => wiring.sendCompletionEmail(to),
    async removeIdentity(subject) {
      await db.transaction(async tx => {
        const owned = ids(subject);
        for (const id of owned) {
          await tx.update(users).set({ name: null, email: null, loginMethod: null, openId: `erased_${subject.requestId}_${id}`, suspended: true }).where(eq(users.id, id));
        }
        if (subject.personId) await tx.update(canonicalPeople).set({ normalizedVerifiedEmail: null, suspended: true }).where(eq(canonicalPeople.id, subject.personId));
        await tx.delete(verifiedLoginAliases).where(aliasScope(subject));
        await tx.delete(identityEmailOwners).where(inArray(identityEmailOwners.canonicalUserId, owned));
        await tx.update(identityLinkAudits).set({ subject: null, evidence: null }).where(subject.personId ? or(eq(identityLinkAudits.canonicalPersonId, subject.personId), inArray(identityLinkAudits.canonicalUserId, owned)) : inArray(identityLinkAudits.canonicalUserId, owned));
        await tx.update(employerAccounts).set({ billingEmail: "" }).where(inArray(employerAccounts.userId, owned));
      });
    },
  };
}
