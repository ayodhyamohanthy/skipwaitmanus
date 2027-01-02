// Real store and data sources for Skippy step 5 (D-141). Reads reuse the same
// live sources as the public pages (company directory, plan catalog); drafts
// price with the same helpers as /api/company-referrals/quote (D-137).
import { randomBytes, randomInt } from "node:crypto";
import { and, desc, eq, gte, isNull, or, sql } from "drizzle-orm";
import { assistantApprovals, canonicalPeople, notifications, referralAttachments, seekerAgentControls, seekerAgentDrafts, seekerAgentEvents, seekerAgentGrants, users } from "../drizzle/schema";
import { deleteDocumentBlob, deactivateReferrerFastTrackLink, getDb, getOrCreateReferralShareCard, getOrCreateReferrerFastTrackLink, getOwnedResumeAttachmentForPitch, getReferralShareCardState, getUserSubscription, listOwnedReferralRequestResumes, listWorkosSubjectsForUser, markSubscriptionNonRenewing, recordOperationalActivity, removeOwnedReferralRequestAttachment, resumeReferrerFastTrackLink, revokeReferralShareCard, saveReferrerSlackWebhook, getReferrerSlackWebhookStatus, deactivateReferrerSlackWebhook } from "./db";
import { draftSmartReferralPitch } from "./ai";
import { setReferrerScreenName } from "./referrerScreenName";
import { loadPitchCardPrefill } from "./pitchCardRoutes";
import { createReasonsCoachService } from "./reasonsCoachProvider";
import { deleteAskDraft, getAskDraft, saveAskDraft } from "./askDrafts";
import { WEB_PUSH_ENABLED } from "../shared/pushNotifications";
import { readPushConfig } from "./pushNotificationEndpoint";
import { deletePushSubscription, getSafePushPreview, listPushSubscriptionSummaries, resolvePushGrantActor, updatePushPreferences, PushStoreError } from "./pushNotificationStore";
import { currentSkippieSurface, skippieSeekerAllowed } from "./skippieSeekerRoutes";
import type { CoachDatabase } from "./reasonsCoachBudgetAuthority";
import { companyClaimEnabled, confirmCompanyClaim, loadCompanyClaimDashboard, sendCompanyClaimLink } from "./companyClaim";
import { createLazyCompanyReferralDemandStore } from "./companyReferralDemandRoutes";
import { createJobLinkCatalogLookup, createJobLinkCatalogPreviewByUrlLookup } from "./jobLinkCatalogLookup";
import { previewJobLinkRequest } from "./jobLinkPreviewRoutes";
import { createWallCareersPicksSurface } from "./wallCareersPicksRoutes";
import type { WallCareersPicksQuery, WallCareersPicksTickRequest } from "../shared/wallCareersPicks";
import { SUPPLY_REWARD_V2_ENABLED } from "../shared/supplyReward";
import { WorkOS } from "@workos-inc/node";
import { configuredWorkosClientId, workosConfigured } from "./_core/workosAuth";
import { createAccountSessionService } from "./accountSessions";
import { getSupplyRewardSummary, askLevelCostEnabled, countRecentMessagesBySender, getApprovedReferralProgressStatus, listJobSeekerCompanyReferrals, listReferralConversation, previewBandedAskCost, resolveAskJobContext, confirmReferredBySeekerForUser, stepBackFromReferralForUser, reconfirmWaitingAsk, sendReferralConversationMessage, updateReferralProgress, withdrawCompanyReferralRequest, getMyProfile, updateMyProfile, listMyWorkItems, createWorkItem, updateWorkItem, deleteWorkItem, listSavedRoles, setSavedRole, createReferralAttachment, recordLandedJourney, createCompanySuggestion, listMyCompanySuggestions, getOrCreatePersonalReferralInvite, claimPersonalReferralInvite, clearUnattachedResumeUploads, getTokenWallet, getOpenAskSlots, listCreditLedger, getAccountPreferences, saveAccountPreferences, getReferrerPreferences, updateReferrerPreferences, listDmThreads, listDmThread, sendDirectMessage, dmThreadExists, dmRecipientExists, isMutualFollow, followState, followUser, unfollowUser, listDeveloperApps, createDeveloperApp, getDeveloperApp, updateDeveloperAppWebhook, submitDeveloperAppForReview, listAssistantConnections, disconnectAssistant, listAssistantTokens, revokeAssistantToken, listAssistantActivity, getAssistantAccess, listSeekerTalentHides, addSeekerTalentHide, removeSeekerTalentHide, getTalentConsentState, listTalentAccessHistory, grantTalentDiscoveryConsent, revokeTalentDiscoveryConsent, revokeTalentEmployerAccess, listNotifications, markNotificationRead, listSeekerAlerts, createSeekerAlert, setSeekerAlertPaused, deleteSeekerAlert, createSafetyReport, listMySafetyReports, listMyPrivacyRequests, listMyPaymentReceipts, listActiveCoverageInviteCodesForRequests, getEmployerAccount, listAnonymizedSeekerProfiles, listEmployerOpportunities, listEmployerSpendHistory, isEmployer, publishEmployerOpportunity, sponsorCompanyOpportunity, resolveEmployerTalentRef, getUnlockedProfile, requestEmployerTalentIntro, createNotification, ensureEmployerAccount, getUserEmailById, spendEmployerUnlockCredit, resolveEmployerDomainFromTargetUrl, prepareUnlockCreditCheckout, bindUnlockCreditProviderOrder, markUnlockCheckoutRequiresReview, UNLOCK_CREDIT_PACKS } from "./db";
import { findRazorpayOrdersByReceipt, razorpayConfigured, razorpayOrderInPaise } from "./payments";
import { startEmployerUnlockCreditCheckout } from "./employerRoutes";
import { loadReferrerDmGate } from "./dmReferrerGate";
import { countRecentDmRefusals } from "./dmRefusalLimit";
import { getAccountLanguage, saveAccountLanguage } from "./accountLanguage";
import { preparePrivateDocument, UPLOAD_ACTIVE_CONTENT_CHECK } from "./documentValidation";
import { sanitizeDocumentName } from "./documentUpload";
import { getAccessibleReferralAttachment } from "./db";
import { r2Configured, storageDelete as r2StorageDelete, storageGetBytes as r2StorageGetBytes, storageGetSignedUrl as r2StorageGetSignedUrl, storagePut as r2StoragePut } from "./storageCloudflare";
import { storageDelete as forgeStorageDelete, storageGetBytes as forgeStorageGetBytes, storageGetSignedUrl as forgeStorageGetSignedUrl, storagePut as forgeStoragePut } from "./storage";
import { dbStorageGetBytes, dbStoragePut } from "./storageDb";
import { runResumeAutofill } from "./resumeAutofillRoutes";
import { getSeekerSetup, updateSeekerSetup } from "./seekerSetup";
import { createTwoSidedScoringService } from "./twoSidedScoringService";
import { TRUST_SCORING_ENABLED } from "../shared/twoSidedScoring";
import { defaultBlockUser, defaultFindCounterpart, defaultListBlocks, defaultUnblockUser, getBlockedRequestIds as getBlockedReferralRequestIds } from "./blocksRoutes";
import { askPreAcceptQuestion, readPreAcceptQuestion, replyPreAcceptQuestion } from "./preAcceptQuestionStore";
import { applyAgentRequestReviewState } from "./agentRequestReviewState";
import { captureServerError } from "./sentry";
import { readReferralOutcomes, writeReferralOutcome } from "./referralOutcomeStore";
import { getSeekerJobAlertsStore } from "./seekerJobAlertsStore";
import { getDataExportFile, getLatestDataExport, requestDataExport } from "./dataExport";
import { ALERTS_DIGEST_ENABLED } from "../shared/seekerJobAlerts";
import { createRequestShareStore, RequestShareStoreError } from "./requestShareStore";
import { REQUEST_SHARING_ENABLED } from "../shared/requestSharing";
import { bandedAskQuoteSchema } from "../shared/acceptedAskCost";
import { createOpenReferralInterestStore, OpenReferralInterestError, type OpenReferralInterestDatabase } from "./openToReferralsInterest";
import { createOpenReferralStore, OpenReferralsError, type OpenReferralDatabase } from "./openToReferralsStore";
import { createOpenToReferralsReferrerService } from "./openToReferralsReferrerService";
import { createDrizzleOpenReferralReferrerStore } from "./openToReferralsReferrerStore";
import { OPEN_TO_REFERRALS_ENABLED } from "../shared/openToReferrals";
import { createDrizzleReferrerSearchStore, getReferrerSearchVisibility, setReferrerSearchVisibility, searchReferrerCandidates, referrerSearchAggregate, sendReferrerSearchInterest, listReferrerSearchSentInterests, withdrawReferrerSearchInterest, type ReferrerSearchServiceOptions } from "./referrerSearch";
import { REFERRER_SEARCH_ENABLED, type ReferrerSearchFilters, type ReferrerSearchSendInput, type ReferrerSearchVisibilityInput } from "../shared/referrerSearch";
import { ENV } from "./_core/env";
import { createReferralCircleStore, type ReferralCircleStore } from "./referralCirclesStore";
import { REFERRAL_CIRCLES_ENABLED } from "../shared/referralCircles";
import { createAtsEmployerSubmitService, type AtsActor, type AtsEmployerSubmitService, type AtsReferrerSubmitView, type AtsSubmissionReceiptView } from "./atsEmployerSubmit";
import { countColleagueWaitingRequests } from "./colleagueInviteRoutes";
import { createAtsProofService } from "./atsReferralProof";
import { ATS_RECEIPT_PROOF_ENABLED } from "../shared/atsReferralProof";
import { ATS_EMPLOYER_SUBMIT_ENABLED } from "../shared/atsEmployerSubmit";
import { createVouchEvidenceStore } from "./vouchEvidenceStore";
import { vouchEmployerCodeEmail } from "./vouchEvidenceRoutes";
import { getVouchEvidence } from "./vouchEvidenceService";
import { createVerifiedHistoryStore } from "./verifiedHistoryRoutes";
import { createGivingCardStore } from "./givingCardRoutes";
import { impactCardEnabled, loadImpactCard } from "./impactCard";
import { getReferrerRecord } from "./referrerRecordRoutes";
import { readOwnedContinuityOperation } from "./referrerContinuityRoutes";
import { readContinuityState } from "./referrerContinuityState";
import { REFERRER_CONTINUITY_ENABLED } from "../shared/referrerContinuity";
import { loadInsiderPrepNoteStore } from "./insiderPrepNote";
import { loadReferHandoffStore } from "./referHandoffRoutes";
import { normalizeAppealToken, resolveAppealToken, submitModerationAppeal, viewerIsDecisionPerson, type AppealResolution, type SubmitAppealResult } from "./appeals";
import type { ReferHandoffRequest } from "../shared/referHandoff";
import { INSIDER_PREP_NOTE_ENABLED } from "../shared/insiderPrepNote";
import { createReferralDriveStore } from "./referralDrivesStore";
import { REFERRAL_DRIVES_ENABLED } from "../shared/referralDrives";
import { createWallReferrerLinkSettings } from "./wallReferrerLinkRoutes";
import { loadSeekerRadarFromDb } from "./seekerRadarRoutes";
import { WARM_PATH_FINDER_ENABLED } from "../shared/warmPathFinder";
import { drizzleOwnEmployerStore } from "./ownEmployerGuard";
import { loadOwnEmployerDomains } from "./warmPathDomains";
import { buildClaimedAskDetailView } from "./referrerAskView";
import { claimCompanyReferralRequest, closeCompanyOpportunity, countWaitingPoolRequestsForReferrer, extendReferredDeadlineForUser, getClaimedCompanyReferralDetail, getPrivateReferrerImpactSummary, getReferrerHome, getReferrerImpactSummary, getReferrerPassedRequestState, getSlotOpenedAlertRecipients, getUnclaimedCompanyReferralPreview, getVerifiedWorkEmailAccess, hasEverReviewedReferral, listCompanyReferralInboxByState, listMyCompanyOpportunities, listReferrerThankYous, oneClickReviewReferralRequest, openCompanyReferralAvailability, publishCompanyOpportunity, renewCompanyOpportunity, reviewReferralRequest, saveCompanyReferralRequest } from "./db";
import { sendSlotOpenedAlertEmail } from "./slotOpenedAlertEmail";
import { getFitPacket } from "./fitPacket";
import { lastPosterOpportunityAskRules, listOpportunityAskRules, savePublishedOpportunityAskRules, updatePosterOpportunityAskRules, withOpportunityAskRules } from "./opportunityAskRulesStore";
import type { OpportunityAskRules } from "../shared/opportunityAskRules";
import { verifiedHistoryShareExpiry, verifiedHistoryShareView } from "../shared/verifiedHistory";
import { getAlertChannelsStore } from "./alertChannelsStore";
import { ALERTS_CHANNELS_ENABLED } from "../shared/alertChannels";
import { createReferralProofStore } from "./referralProofStore";
import { byorLinkEnabled, claimAskInvite, createAskInvite, revokeAskInvite } from "./askInvites";
import { consumeLimits, hasDeliverableMailDomain, limiterKey, refundLimits } from "./workEmailOtp";
import { BOTH_ROLES_PROMPT } from "../shared/bothRolesPrompt";
import { loadBothRolesPromptStore } from "./bothRolesPrompt";
import {
  VOUCH_EVIDENCE_ENABLED, VOUCH_VERIFICATION_MAX_RESENDS_PER_DAY, VOUCH_VERIFICATION_RESEND_COOLDOWN_SECONDS,
} from "../shared/vouchEvidence";
import { attachCompanyIdentities, listCompanyDirectory, getCompanyDirectoryEntry } from "./companyDirectory";
import { POOL_NUDGES_ENABLED } from "../shared/poolNudges";
import { publicAskRef } from "./askRef";
import { toLockedAskAttachment } from "../shared/referrerAskView";
import { withParsedJobFunction } from "../shared/jobFunctions";
import { getBestBets } from "./bestBets";
import { BEST_BETS_ENABLED } from "../shared/bestBets";
import { COMPANY_RESPONSE_TIME_ENABLED } from "../shared/companyResponseTime";
import { readCompanyResponseTimeForUser } from "./companyResponseTimeRoutes";
import { defaultReferralBonusStore } from "./referralBonusStore";
import { bonusPagesEnabled, loadReferrerBonusTracker } from "./referralBonusRoutes";
import { GIVE_FEEDBACK_ENABLED, type FeedbackScreenshotUploadRequest } from "../shared/feedback";
import { createFeedbackStore } from "./feedbackStore";
import { createFeedbackScreenshotStore } from "./feedbackScreenshotStore";
import { configuredFeedbackR2Provider } from "./feedbackScreenshotR2";
import type { FeedbackScreenshotService } from "./feedbackRouteDeps";
import type { FeedbackActor } from "./feedbackStoreTypes";
import { planCatalogResponse, sellableItemPrices } from "../shared/billingCatalog";
import { priceAvailability } from "./billingAvailability";
import { resolveChargebeeRuntime } from "./chargebeeEnvironment";
import { bandedSalesEnabled, indiaGstRegistered, humanReviewersStaffed, usdRecurringConfirmed, employerSponsorshipEnabled, freeCreditsRequireCardValidation } from "./billingSettings";
import { bandedCheckoutStore } from "./bandedCheckoutStore";
import { readBandedOffer } from "./bandedCheckoutRoutes";
import { createCardValidationPageForUser, reconcileCardValidationFromProvider } from "./cardValidation";
import { createCardValidationAlerter } from "./errorAlerting";
import { scheduleChargebeeSubscriptionCancellation } from "./chargebee";
import { assignJobLevel, creditsForLevel } from "../shared/jobLevel";
import { normalizeTargetRoleUrl } from "../shared/referralUrl";
import { sendTransactionalEmail } from "./emailDelivery";
import { companyDomainSchema, type PublicCompany } from "../shared/companies";
import { COLLEAGUE_INVITE_ENABLED, colleagueInviteResponseSchema, type ColleagueInvite } from "../shared/colleagueInvite";
import type { PlanCatalogResponse } from "../shared/billingCatalog";
import type { Request } from "express";
import type { AgentAskQuoteResponse, AgentEmployerOpportunityPostInput, AgentLimits, AgentReferrerInboxResponse, AgentReferrerInboxRow, AgentReferrerPreviewRequest } from "../shared/seekerAgents";
import { AGENT_EXPIRY_DEFAULT_DAYS, AGENT_EXPIRY_MAX_DAYS, AGENT_LIMIT_DEFAULTS } from "../shared/seekerAgents";
import { hashAgentKey, mintAgentKey } from "./agentGrantAuth";
import { AgentAskQuotePreviewError, AgentVouchEvidenceError } from "./seekerAgentRoutes";
import type { DraftRow, EventRow, GrantRow, SeekerAgentRouteDeps, SeekerAgentStore } from "./seekerAgentRoutes";
import { createNoShowStore, listReferralCalls } from "./noShowStore";
import { fileNoShow, proposeCall, recordAttendance, respondToCall, type NoShowStore } from "./noShowService";
import { noShowBanEnabled } from "./noShowGate";

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;

const toGrant = (row: typeof seekerAgentGrants.$inferSelect): GrantRow => ({
  id: row.id, userId: row.userId, name: row.name, keyPrefix: row.keyPrefix,
  canLookup: row.canLookup, canDraft: row.canDraft, canSend: row.canSend,
  autoSend: row.autoSend ?? false,
  maxCreditsPerAsk: row.maxCreditsPerAsk, maxCreditsPerDay: row.maxCreditsPerDay, maxCreditsPerWeek: row.maxCreditsPerWeek, maxAsksPerDay: row.maxAsksPerDay,
  expiresAt: row.expiresAt, revokedAt: row.revokedAt, lastUsedAt: row.lastUsedAt, createdAt: row.createdAt,
  // BUG-7986: the list response carries each agent's payment grant, so these columns ride the same row read.
  paymentScopes: row.paymentScopes, allowPaidBalanceSpend: row.allowPaidBalanceSpend, maxReferralsPerGrant: row.maxReferralsPerGrant,
  paidReferralsSpent: row.paidReferralsSpent, allowedBands: row.allowedBands, allowedPlanIds: row.allowedPlanIds,
});
const toDraft = (row: typeof seekerAgentDrafts.$inferSelect): DraftRow => ({ id: row.id, grantId: row.grantId, userId: row.userId, companySlug: row.companySlug, targetRoleUrl: row.targetRoleUrl, note: row.note, jobLevel: row.jobLevel, creditCost: row.creditCost, status: row.status, createdAt: row.createdAt });
const toEvent = (row: typeof seekerAgentEvents.$inferSelect): EventRow => ({ id: row.id, grantId: row.grantId, agentName: row.agentName, action: row.action, outcome: row.outcome, detail: row.detail, createdAt: row.createdAt });

async function requireDb(): Promise<Db> {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db;
}

export function createSeekerAgentStore(): SeekerAgentStore {
  return {
    async createGrant(input) {
      const db = await requireDb();
      const limits: AgentLimits = input.limits;
      await db.insert(seekerAgentGrants).values({
        userId: input.userId, name: input.name, keyPrefix: input.keyPrefix, keyHash: input.keyHash,
        canLookup: input.canLookup, canDraft: input.canDraft, canSend: input.canSend,
        maxCreditsPerAsk: limits.creditsPerAsk, maxCreditsPerDay: limits.creditsPerDay, maxCreditsPerWeek: limits.creditsPerWeek, maxAsksPerDay: limits.asksPerDay,
        expiresAt: input.expiresAt,
      });
      const [row] = await db.select().from(seekerAgentGrants).where(eq(seekerAgentGrants.keyHash, input.keyHash)).limit(1);
      return toGrant(row);
    },
    async listGrants(userId) {
      const db = await requireDb();
      const rows = await db.select().from(seekerAgentGrants).where(eq(seekerAgentGrants.userId, userId)).orderBy(desc(seekerAgentGrants.createdAt));
      return rows.map(toGrant);
    },
    async getGrantForUser(userId, id) {
      const db = await requireDb();
      const [row] = await db.select().from(seekerAgentGrants).where(and(eq(seekerAgentGrants.id, id), eq(seekerAgentGrants.userId, userId))).limit(1);
      return row ? toGrant(row) : undefined;
    },
    async findGrantByKeyHash(keyHash) {
      const db = await requireDb();
      const [row] = await db.select().from(seekerAgentGrants).where(eq(seekerAgentGrants.keyHash, keyHash)).limit(1);
      return row ? toGrant(row) : undefined;
    },
    async revokeGrant(userId, id, now) {
      const db = await requireDb();
      await db.update(seekerAgentGrants).set({ revokedAt: now }).where(and(eq(seekerAgentGrants.id, id), eq(seekerAgentGrants.userId, userId)));
      return true;
    },
    async touchLastUsed(id, now) {
      const db = await requireDb();
      await db.update(seekerAgentGrants).set({ lastUsedAt: now }).where(eq(seekerAgentGrants.id, id));
    },
    async setAutoSend(userId, id, enabled) {
      const db = await requireDb();
      // Ownership is in the WHERE clause, so another seeker's grant can never be written even if a caller skips its own check.
      const result = await db.update(seekerAgentGrants).set({ autoSend: enabled }).where(and(eq(seekerAgentGrants.id, id), eq(seekerAgentGrants.userId, userId)));
      return Number(result[0]?.affectedRows ?? 0) > 0;
    },
    async isPaused(userId) {
      const db = await requireDb();
      const [row] = await db.select({ pausedAt: seekerAgentControls.pausedAt }).from(seekerAgentControls).where(eq(seekerAgentControls.userId, userId)).limit(1);
      return row?.pausedAt != null;
    },
    async setPaused(userId, paused, now) {
      const db = await requireDb();
      await db.insert(seekerAgentControls).values({ userId, pausedAt: paused ? now : null })
        .onDuplicateKeyUpdate({ set: { pausedAt: paused ? now : null } });
    },
    async createDraft(input) {
      const db = await requireDb();
      await db.insert(seekerAgentDrafts).values(input);
      const [row] = await db.select().from(seekerAgentDrafts).where(eq(seekerAgentDrafts.grantId, input.grantId)).orderBy(desc(seekerAgentDrafts.id)).limit(1);
      return toDraft(row);
    },
    async listDraftsByGrant(grantId, limit) {
      const db = await requireDb();
      const rows = await db.select().from(seekerAgentDrafts).where(eq(seekerAgentDrafts.grantId, grantId)).orderBy(desc(seekerAgentDrafts.createdAt)).limit(limit);
      return rows.map(toDraft);
    },
    async getDraftForGrant(grantId, draftId) {
      const db = await requireDb();
      const [row] = await db.select().from(seekerAgentDrafts).where(and(eq(seekerAgentDrafts.id, draftId), eq(seekerAgentDrafts.grantId, grantId))).limit(1);
      return row ? toDraft(row) : undefined;
    },
    async createSendRequest(input) {
      const db = await requireDb();
      // SKIPPY-6 (D-290 (1)): the existing approvals queue, with the grant set.
      // The draft keeps its status; nothing is sent and no credit moves here.
      const expiresAt = input.expiresAt;
      const inserted = await db.insert(assistantApprovals).values({
        userId: input.userId,
        connectionId: null,
        grantId: input.grantId,
        kind: "ask_send",
        provider: "agent",
        companyDomain: input.companyDomain,
        role: null,
        note: input.draft.note || null,
        creditCount: input.draft.creditCost,
        slotCount: null,
        targetRoleUrl: input.draft.targetRoleUrl,
        attachmentIds: null,
        // Fixed on the row so a retried approve can never send twice.
        idempotencyKey: `agent-draft-${input.draft.id}`,
        expiresAt,
      });
      return { id: Number(inserted[0].insertId), expiresAt };
    },
    async sumDraftCreditsSince(grantId, since) {
      const db = await requireDb();
      const [row] = await db.select({ total: sql<number>`COALESCE(SUM(${seekerAgentDrafts.creditCost}),0)` }).from(seekerAgentDrafts)
        .where(and(eq(seekerAgentDrafts.grantId, grantId), gte(seekerAgentDrafts.createdAt, since), eq(seekerAgentDrafts.status, "draft")));
      // AGENT-ACT-interests (D-443 (2), D-629): an accepted agent interest is a referral
      // request made under this grant, so it counts against the same day/week credit
      // limits as a draft (its durable record is the audit event; no schema change).
      // AGENT-ACT-skippy-send-scope (D-443 (2), D-4003): a successful Skippy send is a
      // referral request made under this grant too, so the same durable event counts.
      const counted = await db.select({ id: seekerAgentEvents.id }).from(seekerAgentEvents)
        .where(and(eq(seekerAgentEvents.grantId, grantId), or(eq(seekerAgentEvents.action, "agent.interest_accepted"), eq(seekerAgentEvents.action, "agent.skippie_send_request")), eq(seekerAgentEvents.outcome, "success"), gte(seekerAgentEvents.createdAt, since)));
      return Number(row?.total ?? 0) + counted.length;
    },
    async countDraftsSince(grantId, since) {
      const db = await requireDb();
      const [row] = await db.select({ total: sql<number>`COUNT(*)` }).from(seekerAgentDrafts)
        .where(and(eq(seekerAgentDrafts.grantId, grantId), gte(seekerAgentDrafts.createdAt, since), eq(seekerAgentDrafts.status, "draft")));
      // AGENT-ACT-interests (D-443 (2), D-629): accepted agent interests count as requests too.
      // AGENT-ACT-skippy-send-scope (D-443 (2), D-4003): a successful Skippy send does as well.
      const counted = await db.select({ id: seekerAgentEvents.id }).from(seekerAgentEvents)
        .where(and(eq(seekerAgentEvents.grantId, grantId), or(eq(seekerAgentEvents.action, "agent.interest_accepted"), eq(seekerAgentEvents.action, "agent.skippie_send_request")), eq(seekerAgentEvents.outcome, "success"), gte(seekerAgentEvents.createdAt, since)));
      return Number(row?.total ?? 0) + counted.length;
    },
    async listEvents(userId, grantId, limit) {
      const db = await requireDb();
      const rows = await db.select().from(seekerAgentEvents)
        .where(and(eq(seekerAgentEvents.userId, userId), eq(seekerAgentEvents.grantId, grantId)))
        .orderBy(desc(seekerAgentEvents.createdAt)).limit(limit);
      return rows.map(toEvent);
    },
    async recordEvent(input) {
      const db = await requireDb();
      await db.insert(seekerAgentEvents).values({ userId: input.userId, grantId: input.grantId, agentName: input.agentName, action: input.action, outcome: input.outcome, detail: input.detail ?? null });
    },
  };
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * D-178.grant (D-290 R1): the OAuth exchange creates the canonical D-141 grant
 * and returns its `swa_` key. Default scopes and limits; D-178.screen carries
 * the consent page's 1-30 day choice here (7 when absent). No new column.
 */
export async function createOAuthAgentGrant(input: {
  userId: number;
  clientName: string;
  expiresInDays?: number;
  store?: Pick<SeekerAgentStore, "createGrant">;
  now?: () => number;
}): Promise<{ token: string; grantId: number; expiresAt: Date }> {
  const store = input.store ?? createSeekerAgentStore();
  const nowMs = (input.now ?? Date.now)();
  const token = mintAgentKey();
  const name = (input.clientName.replace(/\s+/g, " ").trim() || "Assistant").slice(0, 120);
  // The route validates too; this clamp keeps a direct caller from minting a longer grant.
  const days = Number.isInteger(input.expiresInDays) ? Math.min(Math.max(input.expiresInDays!, 1), AGENT_EXPIRY_MAX_DAYS) : AGENT_EXPIRY_DEFAULT_DAYS;
  const expiresAt = new Date(nowMs + days * DAY_MS);
  const grant = await store.createGrant({
    userId: input.userId,
    name,
    keyPrefix: token.slice(0, 12),
    keyHash: hashAgentKey(token),
    canLookup: true,
    canDraft: true,
    // SKIPPY-6: an OAuth-created grant never gets `send` by default; the seeker
    // turns it on when granting.
    canSend: false,
    limits: { ...AGENT_LIMIT_DEFAULTS },
    expiresAt,
  });
  return { token, grantId: grant.id, expiresAt };
}

/**
 * AGENT-ACT-coverage-invite (D-443 (2), D-1004): the owner's own waiting request row is the
 * only row that carries an active company-coverage invitation code. Same eligibility rule as
 * the person's GET /api/company-referrals/mine route: pending, waiting for coverage, no
 * referrer yet. Never another account's row (the caller passes the grant owner's id).
 */
const coverageInviteEligible = (row: Record<string, unknown>): boolean =>
  row.status === "pending" && (row.waitingForCoverage === true || row.waitingForCoverage === 1) && row.referrerId == null;

export function coverageInviteEligibleRequestIds(rows: ReadonlyArray<Record<string, unknown>>): number[] {
  return rows
    .filter(coverageInviteEligible)
    .map(row => Number(row.id))
    .filter(id => Number.isInteger(id) && id > 0);
}

/** Attach the owner-scoped code map's answer only to the owner's eligible waiting rows. */
export function withCoverageInviteCodes(
  rows: ReadonlyArray<Record<string, unknown>>,
  codes: ReadonlyMap<number, string>,
): Array<Record<string, unknown>> {
  if (!codes.size) return [...rows];
  return rows.map(row => {
    if (!coverageInviteEligible(row)) return row;
    const code = codes.get(Number(row.id));
    return typeof code === "string" && code ? { ...row, coverageInviteCode: code } : row;
  });
}

type ReferralCallsDep = NonNullable<SeekerAgentRouteDeps["referralCalls"]>;
type ReferralCallListRow = { id: number; startsAt: string; minutes: number; status: string; proposedByUserId: number; seekerAttendance: string; referrerAttendance: string };

/**
 * D-443 (2), D-1318 (AGENT-ACT-referral-calls): the referral-call dep the agent routes call. Every
 * read and write goes through the same no-show service, policy and store the person's own
 * /api/referrals/:id/calls routes use, always on the grant owner's own seeker-side request (an
 * agent never acts as a referrer). A retried propose of the same time and length returns the
 * existing call; a repeated answer returns its state without a second write. Injectable so the
 * replay rules can be proved in memory without MySQL.
 */
export function createReferralCallsDep(options: {
  store?: () => Promise<NoShowStore>;
  list?: (requestId: number) => Promise<ReferralCallListRow[]>;
  now?: () => Date;
} = {}): ReferralCallsDep {
  const loadStore = options.store ?? (() => createNoShowStore());
  const listCalls = options.list ?? listReferralCalls;
  const now = options.now ?? (() => new Date());
  const notFound = { ok: false as const, error: "That call could not be found." };

  return {
    enabled: noShowBanEnabled,
    async list(userId, requestId) {
      const store = await loadStore();
      const request = await store.loadRequest(requestId);
      if (!request || request.jobSeekerId !== userId) return null;
      return { calls: await listCalls(requestId) };
    },
    async propose(userId, input) {
      const store = await loadStore();
      const request = await store.loadRequest(input.referralRequestId);
      if (!request || request.jobSeekerId !== userId) return { ok: false, error: "That referral could not be found." };
      const existing = (await listCalls(input.referralRequestId)).find(call =>
        call.proposedByUserId === userId &&
        call.minutes === input.minutes &&
        new Date(call.startsAt).getTime() === input.startsAt.getTime() &&
        (call.status === "proposed" || call.status === "confirmed"));
      if (existing) return { ok: true, value: { callId: existing.id, replayed: true } };
      const result = await proposeCall({ store, now }, userId, input);
      return result.ok ? { ok: true, value: { callId: result.value.callId, replayed: false } } : result;
    },
    async respond(userId, input) {
      const store = await loadStore();
      const call = await store.loadCall(input.callId);
      if (!call || call.seekerId !== userId) return notFound;
      const target = input.accept ? "confirmed" : "declined";
      if (call.proposedByUserId !== userId && call.status === target) return { ok: true, value: { status: target } };
      return respondToCall({ store, now }, userId, input);
    },
    async attendance(userId, input) {
      const store = await loadStore();
      const call = await store.loadCall(input.callId);
      if (!call || call.seekerId !== userId) return notFound;
      const target = input.attended ? "attended" : "missed";
      if (call.seekerAttendance === target) return { ok: true, value: { attendance: target } };
      return recordAttendance({ store, now }, userId, input);
    },
    async fileNoShow(userId, input) {
      const store = await loadStore();
      const request = await store.loadRequest(input.referralRequestId);
      if (!request || request.jobSeekerId !== userId) return { ok: false, error: "That referral could not be found." };
      return fileNoShow({ store, now }, userId, input);
    },
  };
}

/** A date carried by an inbox row as ISO text, or null when unreadable. */
const referrerInboxIsoText = (value: unknown): string | null => {
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.toISOString() : null;
  return typeof value === "string" && value ? value : null;
};

/**
 * D-443 (2), AGENT-ACT-referrer-inbox (D-680000): the explicit allow-list projection of one
 * inbox store row. Only the strict `agentReferrerInboxRowSchema` fields leave the raw row —
 * never seeker identity, resume, internal ids, compensation or raw job fields.
 */
function projectReferrerInboxRow(row: Record<string, unknown>): AgentReferrerInboxRow {
  const askStrength = row.askStrength === "strong" || row.askStrength === "good" || row.askStrength === "basic" ? row.askStrength : null;
  const projected: AgentReferrerInboxRow = {
    id: Number(row.id),
    publicRef: typeof row.publicRef === "string" ? row.publicRef : "",
    companyDomain: typeof row.companyDomain === "string" ? row.companyDomain : "",
    companyName: typeof row.companyName === "string" ? row.companyName : null,
    companyInitials: typeof row.companyInitials === "string" ? row.companyInitials : null,
    jobFunction: (row.jobFunction ?? null) as AgentReferrerInboxRow["jobFunction"],
    status: row.status as AgentReferrerInboxRow["status"],
    createdAt: referrerInboxIsoText(row.createdAt) ?? "",
    targetRoleUrl: typeof row.targetRoleUrl === "string" ? row.targetRoleUrl : null,
    isClaimedByYou: row.isClaimedByYou === true,
    unreadMessageCount: typeof row.unreadMessageCount === "number" ? row.unreadMessageCount : 0,
    attachmentCount: typeof row.attachmentCount === "number" ? row.attachmentCount : null,
    expiresAt: referrerInboxIsoText(row.expiresAt),
    waitingForCoverage: typeof row.waitingForCoverage === "boolean" ? row.waitingForCoverage : null,
    coverageVisibleAt: referrerInboxIsoText(row.coverageVisibleAt),
    decisionDueAt: referrerInboxIsoText(row.decisionDueAt),
    jobTitle: typeof row.jobTitle === "string" ? row.jobTitle : null,
    askStrength,
    differentField: typeof row.differentField === "boolean" ? row.differentField : null,
  };
  if (typeof row.askedYouDirectly === "boolean") projected.askedYouDirectly = row.askedYouDirectly;
  return projected;
}

/** Live read-only sources + pricing helpers for the route module. */
export function createSeekerAgentSourceDeps(options: { accountSessions?: SeekerAgentRouteDeps["accountSessions"]; storageDelete?: (key: string) => Promise<void> } = {}): Pick<SeekerAgentRouteDeps, "listCompanies" | "prices" | "bandedOffer" | "quoteCost" | "askQuote" | "getCompanyDirectoryEntry" | "listResumes" | "uploadResume" | "clearResumes" | "requestResumes" | "documents" | "resumeAutofill" | "smartPitch" | "pitchCard" | "reasonsCoach" | "askDraft" | "listRequests" | "notifySendRequest" | "withdrawRequest" | "reconfirmRequest" | "confirmReferredRequest" | "stepBackRequest" | "readClarification" | "askClarification" | "clarificationAccess" | "replyClarification" | "openReferralInterests" | "openReferrals" | "openReferralsReferrer" | "referrerSearch" | "referrerSearchVisibility" | "referrerPreferences" | "referrerHome" | "referrerAccess" | "referrerImpactMe" | "referrerImpactSummary" | "referrerInbox" | "referrerColleagueInvite" | "referrerAvailability" | "saveReferralRequest" | "jobLinkPreview" | "referrerPreview" | "fitPacket" | "requestDetail" | "jobAlerts" | "companyAlerts" | "savedRoles" | "shareLinks" | "shareCards" | "inviteLinks" | "askInviteClaim" | "blocks" | "safetyReports" | "referralCalls" | "talentHides" | "talentConsent" | "recordProgress" | "readOutcome" | "writeOutcome" | "listReferralConversation" | "getApprovedReferralProgressStatus" | "sendReferralConversationMessage" | "countRecentMessagesBySender" | "getBlockedReferralRequestIds" | "profile" | "dataExport" | "privacyRequests" | "circles" | "atsConsent" | "atsProof" | "referrerAtsSubmit" | "referrerClaim" | "vouchEvidence" | "verifiedHistory" | "impactCard" | "referrerRecord" | "referrerContinuity" | "referrerThankYous" | "referrerSlackWebhook" | "referrerBonusTracker" | "wallLink" | "referralLink" | "referralDrives" | "ownEmployerDomains" | "givingCard" | "opportunityWall" | "wallCareersPicks" | "dms" | "follow" | "bothRolesPrompt" | "alertChannels" | "companySuggestions" | "companyReferralDemand" | "companyClaim" | "personalInvite" | "companyBonusReports" | "feedback" | "credits" | "cardValidation" | "billingReceipts" | "employerTools" | "employerAts" | "trustScore" | "trustScoreEnabled" | "readinessTag" | "bestBets" | "companyResponseTime" | "subscription" | "supplyRewards" | "landedJourney" | "referralProof" | "preferences" | "pushNotifications" | "developerApps" | "assistants" | "assistantsAccess" | "listNotifications" | "markNotificationRead" | "accountSessions" | "skippie" | "seekerRadar" | "prepNote" | "referrerDecision" | "referrerExtendDeadline" | "referrerHandoff" | "appeal"> { let sessionsApi: WorkOS | undefined;
  const accountSessions = options.accountSessions ?? createAccountSessionService({
    listWorkosSubjects: listWorkosSubjectsForUser,
    api: () => {
      if (!workosConfigured()) return undefined;
      sessionsApi ??= new WorkOS(process.env.WORKOS_API_KEY!, { clientId: configuredWorkosClientId() });
      return sessionsApi.userManagement as never;
    },
    record: input => { void recordOperationalActivity(input as never)?.catch?.(() => undefined); },
  });
  const requireRequestShareStore = async () => {
    const database = await getDb();
    if (!database) throw new RequestShareStoreError({ error: "temporarily_unavailable" });
    return createRequestShareStore(database);
  };
  const interestStore = async () => {
    const database = await getDb();
    if (!database) return null;
    return createOpenReferralInterestStore(database as unknown as OpenReferralInterestDatabase);
  };
  const requireInterestStore = async () => {
    const store = await interestStore();
    if (!store) throw new OpenReferralInterestError("storage_unavailable", "Open to referrals is unavailable right now. Try again.");
    return store;
  };
  const requireOpenReferralStore = async () => {
    const database = await getDb();
    if (!database) throw new OpenReferralsError("storage_unavailable", "Open to referrals is unavailable right now. Try again.");
    return createOpenReferralStore(database as unknown as OpenReferralDatabase);
  };
  let openReferralsReferrerService: ReturnType<typeof createOpenToReferralsReferrerService> | undefined;
  const requireOpenReferralsReferrerService = () => openReferralsReferrerService ??= createOpenToReferralsReferrerService({
    store: createDrizzleOpenReferralReferrerStore(),
    cursorSecret: ENV.cookieSecret,
  });
  let referrerSearchServiceOptions: ReferrerSearchServiceOptions | undefined;
  const referrerSearchOptions = (): ReferrerSearchServiceOptions => {
    referrerSearchServiceOptions ??= {
      store: createDrizzleReferrerSearchStore(getDb),
      cursorSecret: ENV.cookieSecret,
      now: () => new Date(),
      enabled: () => REFERRER_SEARCH_ENABLED,
    };
    return referrerSearchServiceOptions;
  };
  let circleStore: Promise<ReferralCircleStore> | undefined;
  const requireCircleStore = (): Promise<ReferralCircleStore> => {
    if (!circleStore) {
      circleStore = getDb().then(db => {
        if (!db) throw new Error("Referral circles database unavailable");
        return createReferralCircleStore(db);
      });
      void circleStore.catch(() => { circleStore = undefined; });
    }
    return circleStore;
  };
  let atsService: AtsEmployerSubmitService | undefined;
  const requireAtsService = (): AtsEmployerSubmitService => {
    if (!atsService) atsService = createAtsEmployerSubmitService();
    return atsService;
  };
  const atsActor = (userId: number): AtsActor => ({ userId, role: "user" });
  const atsProofService = createAtsProofService();
  const requireVouchStore = async () => createVouchEvidenceStore(await requireDb());
  // D-443 (2), AGENT-ACT-verified-history: one verified-history store instance for the agent dep,
  // the same `createVerifiedHistoryStore` and `shared/verifiedHistory.ts` contracts the person's
  // `/api/verified-history/*` routes use.
  const verifiedHistoryStore = createVerifiedHistoryStore();
  // D-443 (2), AGENT-ACT-wall-link (D-5000): the one public-referrals-link settings helper, the
  // same store, verified work email check, token rule and `manageOf` response the person's
  // `/api/wall/referrer-link*` routes use.
  const wallLinkSettings = createWallReferrerLinkSettings();
  // D-443 (2), AGENT-ACT-giving-card (D-95000): one giving-card store instance for the agent dep,
  // the same store, verified work email check and `shared/givingCard.ts` contracts the person's
  // `/api/giving-card/me` routes use.
  const givingCardStore = createGivingCardStore();
  // D-443 (2), AGENT-ACT-reasons-coach: the same reasons-coach service the person's
  // /api/ask/reasons-coach route builds (server/_core/index.ts): the durable free-only budget,
  // caps, HMAC'd replay keys and switch live in the database and REASONS_COACH_ENABLED, so this
  // instance spends the same budget. Admit and call stay on this one instance, which mints and
  // redeems its own one-shot capability. Construction reads nothing.
  const reasonsCoachService = createReasonsCoachService({ database: async () => (await getDb()) as unknown as CoachDatabase | null });
  // D-443 (2), AGENT-ACT-request-evidence (D-640000): the same R2/Forge/db private-storage byte reader the
  // person's evidence route uses (server/_core/index.ts) and resumeAutofill resolves below, so a pending
  // evidence brief triggers generation from the same storage as the person route.
  const resolvedStorageGetBytes = r2Configured()
    ? r2StorageGetBytes
    : process.env.BUILT_IN_FORGE_API_URL && process.env.BUILT_IN_FORGE_API_KEY
      ? forgeStorageGetBytes
      : dbStorageGetBytes;
  // The same adapter selection for a signed URL (server/_core/index.ts): R2, Forge, or the authenticated DB proxy.
  const resolvedStorageGetSignedUrl = r2Configured()
    ? r2StorageGetSignedUrl
    : process.env.BUILT_IN_FORGE_API_URL && process.env.BUILT_IN_FORGE_API_KEY
      ? forgeStorageGetSignedUrl
      : async (key: string) => `/api/documents/by-key/${encodeURIComponent(key)}`;
  const companyReferralDemandStore = createLazyCompanyReferralDemandStore();
  // AGENT-ACT-banded-offer (D-443 (2), D-4012): the same banded checkout wiring (and the same
  // `readBandedOffer` helper) the Chargebee routes use, so the agent offer read answers the one
  // live banded offer the /plans page reads; the grant owner's own membership only.
  const bandedCheckout = bandedCheckoutStore(getDb);
  return {
    listCompanies: async (): Promise<PublicCompany[]> => (await listCompanyDirectory()).companies,
    prices: async (req: Request, region: "IN" | "INTL"): Promise<PlanCatalogResponse> => {
      const credentials = resolveChargebeeRuntime(req.hostname);
      const prices = sellableItemPrices();
      const verdicts = await priceAvailability(prices, { credentials });
      if (credentials && prices.length > 0 && verdicts.unknown.size === prices.length) throw new Error("price provider unreachable");
      return planCatalogResponse({
        region,
        available: itemPriceId => verdicts.available.has(itemPriceId),
        indiaGstRegistered: indiaGstRegistered(),
        usdRecurringConfirmed: usdRecurringConfirmed(),
        sessionsStaffed: humanReviewersStaffed(),
      });
    },
    bandedOffer: async (userId: number) => {
      const outcome = await readBandedOffer({
        identity: { account: { id: userId } },
        demo: false,
        onSale: bandedSalesEnabled(),
        checkout: bandedCheckout.checkout,
        record: input => { void recordOperationalActivity(input as never)?.catch?.(() => undefined); },
      });
      if (!outcome.ok) throw new Error(outcome.error);
      return outcome.body;
    },
    quoteCost: (targetRoleUrl: string) => {
      const level = assignJobLevel({ url: normalizeTargetRoleUrl(targetRoleUrl) }).level;
      return { level, cost: askLevelCostEnabled() ? creditsForLevel(level) : 1 };
    },
    /**
     * D-443 (2), AGENT-ACT-quote: the same pre-send quote the person's ask form reads
     * (`GET /api/company-referrals/quote`): `previewBandedAskCost` when banded sales is on,
     * otherwise the legacy level/cost with `getTokenWallet`'s balance — always on the grant
     * owner's own user id, never a second pricing rule or balance query.
     */
    askQuote: async (userId: number, input: { url?: string; catalogJobId?: number; opportunityId?: number }): Promise<AgentAskQuoteResponse> => {
      if (bandedSalesEnabled()) {
        const quoteInput = input.catalogJobId || input.opportunityId
          ? { catalogJobId: input.catalogJobId, opportunityId: input.opportunityId, targetRoleUrl: input.url ? normalizeTargetRoleUrl(input.url) : undefined }
          : normalizeTargetRoleUrl(input.url ?? "");
        let previewed: unknown;
        try {
          previewed = await previewBandedAskCost(userId, quoteInput);
        } catch {
          throw new AgentAskQuotePreviewError();
        }
        return bandedAskQuoteSchema.parse(previewed);
      }
      const level = input.catalogJobId || input.opportunityId
        ? (await resolveAskJobContext(await requireDb(), {
            ...(input.catalogJobId ? { catalogJobId: input.catalogJobId } : {}),
            ...(input.opportunityId ? { opportunityId: input.opportunityId } : {}),
          })).level
        : assignJobLevel({ url: normalizeTargetRoleUrl(input.url ?? "") }).level;
      const cost = askLevelCostEnabled() ? creditsForLevel(level) : 1;
      const readSummary = async (): Promise<{ ok: boolean; summary?: { totalAvailable?: unknown } }> => {
        try {
          return { ok: true, summary: (await getTokenWallet(userId, "job_seeker")) as { totalAvailable?: unknown } | undefined };
        } catch { return { ok: false }; }
      };
      const first = await readSummary();
      const summary = first.ok && typeof first.summary?.totalAvailable !== "number" ? (await readSummary()).summary : first.summary;
      const totalAvailable = typeof summary?.totalAvailable === "number" ? summary.totalAvailable : null;
      return { level, cost, totalAvailable, shortfall: totalAvailable === null ? null : Math.max(0, cost - totalAvailable) };
    },
    getCompanyDirectoryEntry,
    listResumes: async (userId: number) => {
      const db = await requireDb();
      return db.select({ id: referralAttachments.id, fileName: referralAttachments.fileName, createdAt: referralAttachments.createdAt })
        .from(referralAttachments)
        .where(and(eq(referralAttachments.ownerId, userId), isNull(referralAttachments.referralRequestId)))
        .orderBy(desc(referralAttachments.createdAt)).limit(25);
    },
    /**
     * D-443 (2), D-995 (AGENT-ACT-resume-clear): the same clearUnattachedResumeUploads
     * call the person's DELETE /api/documents/draft route uses — only the grant
     * owner's unattached uploads and upload sessions, never the saved profile
     * resume or a request-attached resume, and a replay clears 0.
     */
    clearResumes: async (userId: number) => ({ cleared: (await clearUnattachedResumeUploads(userId)).cleared }),
    /**
     * D-443 (2), D-1321 (AGENT-ACT-resume-remove): the resumes attached to the grant owner's
     * own referral request and the same owner-scoped removal the person's
     * DELETE /api/documents/:attachmentId route gives (ASK-resume-remove, D-1263): the row
     * delete, the same stored-object delete adapter selection, the `document.removed`
     * activity record and the request left open. The list is null for a foreign or unknown
     * request; the remove answer carries no file key or signed URL.
     */
    requestResumes: {
      list: (userId: number, requestId: number) => listOwnedReferralRequestResumes(userId, requestId),
      remove: async (userId: number, requestId: number, attachmentId: number) => {
        const removed = await removeOwnedReferralRequestAttachment(userId, requestId, attachmentId);
        if (!removed) return undefined;
        let objectDeleted = false;
        try {
          const deleteObject = options.storageDelete ?? (r2Configured()
            ? r2StorageDelete
            : process.env.BUILT_IN_FORGE_API_URL && process.env.BUILT_IN_FORGE_API_KEY
              ? forgeStorageDelete
              : deleteDocumentBlob);
          await deleteObject(removed.fileKey);
          objectDeleted = true;
        } catch (error) {
          console.error("[agent] stored object delete failed after removing the request attachment row", { attachmentId, error: error instanceof Error ? error.message : String(error) });
          captureServerError(error instanceof Error ? error : new Error("Stored document delete failed"), { area: "document_remove", attachmentId });
        }
        try {
          await recordOperationalActivity({
            actorUserId: userId,
            action: "document.removed",
            outcome: "success",
            resourceType: "referral_request",
            resourceId: removed.referralRequestId ?? requestId,
            metadata: { attachmentId, objectDeleted },
          });
        } catch (error) {
          console.error("[agent] document.removed activity record failed", { attachmentId, error: error instanceof Error ? error.message : String(error) });
          captureServerError(error instanceof Error ? error : new Error("Document removal activity record failed"), { area: "document_remove_activity", attachmentId });
        }
        return { removed: true as const };
      },
    },
    /**
     * D-443 (2), AGENT-ACT-document-download (D-13000000000000000000): the grant owner's own readable referral
     * document through the same `getAccessibleReferralAttachment` access check, block rule and storage readers
     * the person's GET /api/documents/:attachmentId route uses, always on the grant owner's own user id.
     */
    documents: {
      getAccessible: (userId: number, attachmentId: number) => getAccessibleReferralAttachment(userId, attachmentId),
      blockedRequestIds: (userId: number, requestIds: number[]) => getBlockedReferralRequestIds(userId, requestIds),
      storageGetBytes: resolvedStorageGetBytes,
      storageGetSignedUrl: resolvedStorageGetSignedUrl,
    },
    /**
     * D-443 (2), AGENT-ACT-resume-autofill: the person's own resume-based suggestions
     * (`runResumeAutofill`), on the grant owner's own attachment and the same shared
     * `resume-autofill-user:<userId>` 20/hour budget as POST /api/profile/resume-autofill.
     * Storage byte reads follow the same selection as server/_core/index.ts.
     */
    resumeAutofill: (userId, attachmentId) => runResumeAutofill(userId, attachmentId, {
      storageGetBytes: resolvedStorageGetBytes,
    }),
    /**
     * D-178.read: the same rows the seeker's /requests page lists, scoped to the
     * seeker (`jobSeekerId = userId`). The route whitelists fields and drops
     * every referrer identity field (D-019(e)).
     * D-1157: attach the shared reviewState and omit foreign/blocked rows; REST
     * stays uncapped.
     */
    listRequests: async (userId: number) => {
      const rows = await listJobSeekerCompanyReferrals(userId);
      // AGENT-ACT-coverage-invite (D-443 (2), D-1004): the owner's own active coverage code goes
      // on their own waiting row, through the same owner-scoped read the person's /mine route
      // uses. An unavailable projection leaves the row listed without a code (as /mine does).
      const eligibleIds = coverageInviteEligibleRequestIds(rows);
      let codes = new Map<number, string>();
      if (eligibleIds.length) {
        try {
          codes = await listActiveCoverageInviteCodesForRequests(userId, eligibleIds);
        } catch (error) {
          captureServerError(error, { area: "coverage_invite_agent_projection" });
        }
      }
      return applyAgentRequestReviewState({
        ownerUserId: userId,
        rows: withCoverageInviteCodes(rows, codes),
        nowMs: Date.now(),
      });
    },
    /** D-443 (2), D-620: the same person-owned withdraw transaction the seeker's own route calls. */
    withdrawRequest: (userId: number, requestId: number) => withdrawCompanyReferralRequest(userId, requestId),
    /** D-443 (2), D-635 (AGENT-ACT-progress): the same person-owned progress transaction the conversation route calls. */
    recordProgress: (userId, input) => updateReferralProgress(userId, input),
    /** D-443 (2), AGENT-ACT-outcomes: the same person-owned outcome read the person's own route calls. */
    readOutcome: input => readReferralOutcomes(input),
    /** D-443 (2), AGENT-ACT-outcomes: the same person-owned outcome write the person's own route calls. */
    writeOutcome: input => writeReferralOutcome(input),
    /** D-443 (2), D-627: the same person-owned reconfirm transaction the seeker's own Confirm control calls. */
    reconfirmRequest: (userId, requestId) => reconfirmWaitingAsk(userId, requestId),
    /** D-443 (2), D-630 (AGENT-ACT-confirm-referred): the same person-owned confirm-referred transaction the seeker's own Confirm control calls. */
    confirmReferredRequest: (userId, requestId) => confirmReferredBySeekerForUser(userId, requestId, Date.now()),
    /** D-443 (2), D-2700000 (AGENT-ACT-referrer-step-back): the same person-owned step-back transaction the referrer's own Step back control calls. */
    stepBackRequest: (userId, requestId) => stepBackFromReferralForUser(userId, requestId, Date.now()),
    /** D-443 (2), D-627: the same clarification read the seeker's own route calls; the store limits a seeker to their own exchange. */
    readClarification: input => readPreAcceptQuestion(input),
    /** D-443 (2), AGENT-ACT-pre-accept-question-ask: the same clarification ask the claiming referrer's panel calls; the store keeps every rule. */
    askClarification: input => askPreAcceptQuestion(input),
    /** D-443 (2), AGENT-ACT-pre-accept-question-ask: the same verified-work-email access check the sibling referrer routes use. */
    clarificationAccess: (userId: number) => getVerifiedWorkEmailAccess(userId),
    /** D-443 (2), D-627: the same clarification reply the seeker's own route calls; the store keeps every rule. */
    replyClarification: input => replyPreAcceptQuestion(input),
    /**
     * D-443 (2), D-634 (AGENT-ACT-conversation): the person's own accepted
     * conversation read, progress, idempotent send, 30-per-hour sender count
     * and two-way block check, always on the grant owner's user id.
     */
    listReferralConversation,
    getApprovedReferralProgressStatus,
    sendReferralConversationMessage: (userId: number, requestId: number, body: string, idempotencyKey: string) => sendReferralConversationMessage(userId, requestId, body, idempotencyKey),
    countRecentMessagesBySender,
    getBlockedReferralRequestIds,
    /**
     * D-443 (2), AGENT-ACT-referrer-claim (D-940000): the grant owner's own claim of a
     * pending referral request through the same `claimCompanyReferralRequest` transaction
     * the person's POST /api/company-referrals/:requestId/claim route calls, the same
     * `getVerifiedWorkEmailAccess` check and the same `getBlockedRequestIds` lookup the
     * sibling agent routes use, always on the grant owner's own user id.
     */
    referrerClaim: {
      access: (userId: number) => getVerifiedWorkEmailAccess(userId),
      isBlocked: async (userId: number, requestId: number) => (await getBlockedReferralRequestIds(userId, [requestId])).has(requestId),
      claim: (userId: number, requestId: number) => claimCompanyReferralRequest(userId, requestId),
    },
    /**
     * D-443 (2), AGENT-ACT-referrer-decision (D-750000): the grant owner's own accept or decline
     * decision on a referral request through the same verified-work-email check, block check and
     * `reviewReferralRequest` / `oneClickReviewReferralRequest` services the person's review routes
     * call, always on the grant owner's own user id.
     */
    referrerDecision: {
      access: (userId: number) => getVerifiedWorkEmailAccess(userId),
      isBlocked: async (userId: number, requestId: number) => (await getBlockedReferralRequestIds(userId, [requestId])).has(requestId),
      review: (userId, input) => reviewReferralRequest(userId, input),
      oneClickReview: (userId, input) => oneClickReviewReferralRequest(userId, input),
    },
    /**
     * D-443 (2), AGENT-ACT-referrer-handoff (D-3100000): the grant owner's own hand-off of a
     * claimed pending referral request to a verified colleague at the same company through the
     * same `ReferHandoffStore.handoff` transaction and `REFER_HANDOFF_ENABLED` gate the person's
     * POST /api/referrer/handoff route calls, the same `getVerifiedWorkEmailAccess` check the
     * sibling agent routes use, always on the grant owner's own user id.
     */
    referrerHandoff: {
      access: (userId: number) => getVerifiedWorkEmailAccess(userId),
      handoff: async (userId: number, input: ReferHandoffRequest) => {
        const store = await loadReferHandoffStore();
        if (!store) throw new Error("Hand-off store unavailable");
        return store.handoff(userId, input);
      },
    },
    /**
     * D-443 (2), AGENT-ACT-extend-referred-deadline (D-2600000): the grant owner's own one-time extension
     * of the Referred deadline on an accepted referral through the same `extendReferredDeadlineForUser`
     * transaction the person's POST /api/company-referrals/:requestId/extend-referred-deadline route
     * calls, the same `getVerifiedWorkEmailAccess` check and the same `getBlockedRequestIds` lookup the
     * sibling agent routes use, always on the grant owner's own user id.
     */
    referrerExtendDeadline: {
      access: (userId: number) => getVerifiedWorkEmailAccess(userId),
      isBlocked: async (userId: number, requestId: number) => (await getBlockedReferralRequestIds(userId, [requestId])).has(requestId),
      extend: (userId: number, requestId: number, nowMs: number) => extendReferredDeadlineForUser(userId, requestId, nowMs),
    },
    /**
     * D-443 (2), D-629 (AGENT-ACT-interests): the person's own "Interested in you"
     * store and banded quote, scoped by the grant owner's user id. The agent routes
     * call the same store `decide` and `previewBandedAskCost` the person's routes use.
     */
    openReferralInterests: {
      inbox: async (userId: number) => (await requireInterestStore()).inbox(userId),
      quote: async (userId: number, catalogJobId: number) => bandedAskQuoteSchema.parse(await previewBandedAskCost(userId, { catalogJobId })),
      decide: async (userId: number, interestRef: string, input) => (await requireInterestStore()).decide(userId, interestRef, input),
    },
    /**
     * D-443 (2), D-905 (AGENT-ACT-open-referrals): the person's own Open to
     * referrals consent store (`createOpenReferralStore`), scoped by the grant
     * owner's user id. The agent routes call the same store `state`, `options`,
     * `preview` and `consent` the person's own routes use; the pilot allowlist
     * defaults to the retired empty list and the clock to `Date`.
     */
    openReferrals: {
      state: async (userId: number) => (await requireOpenReferralStore()).state(userId),
      options: async (input) => (await requireOpenReferralStore()).options(input),
      preview: async (userId: number, input) => (await requireOpenReferralStore()).preview(userId, input),
      consent: async (userId: number, input) => (await requireOpenReferralStore()).consent(userId, input),
    },
    /**
     * D-443 (2), D-122000 (AGENT-ACT-open-referrals-referrer): the person's own Open to
     * referrals referrer cards, company roles and role-tied interest
     * (`createOpenToReferralsReferrerService`), scoped by the grant owner's user id. The
     * agent routes call the same service, store and options the person's own
     * /api/open-referrals/referrer/* routes call; `sessionPassed: true` is set here
     * inside the dependency wrapper only (never from request input), and `enabled`
     * follows OPEN_TO_REFERRALS_ENABLED.
     */
    openReferralsReferrer: {
      enabled: () => OPEN_TO_REFERRALS_ENABLED,
      access: (userId: number) => getVerifiedWorkEmailAccess(userId),
      cards: async (userId: number, query) => requireOpenReferralsReferrerService().cards({ userId, sessionPassed: true }, query),
      roles: async (userId: number, query) => requireOpenReferralsReferrerService().roles({ userId, sessionPassed: true }, query),
      createInterest: async (userId: number, input) => requireOpenReferralsReferrerService().createInterest({ userId, sessionPassed: true }, input),
    },
    /**
     * D-443 (2), D-16000 (AGENT-ACT-referrer-search-visibility): the person's own
     * "Let verified employees find me" visibility store (`getReferrerSearchVisibility`,
     * `setReferrerSearchVisibility`), scoped by the grant owner's user id. The agent
     * routes call the same store, service options and policy version the person's
     * own /api/referrer-search/visibility routes call; `enabled` follows
     * REFERRER_SEARCH_ENABLED.
     */
    referrerSearchVisibility: {
      enabled: () => REFERRER_SEARCH_ENABLED,
      get: async (userId: number) => getReferrerSearchVisibility(referrerSearchOptions(), userId),
      set: async (userId: number, input: ReferrerSearchVisibilityInput) => setReferrerSearchVisibility(referrerSearchOptions(), userId, input),
    },
    /**
     * D-443 (2), D-850000 (AGENT-ACT-referrer-search): the grant owner's own candidate
     * search, aggregate and candidate interests through the same services and service
     * options the person's /api/referrer-search/* routes call (`searchReferrerCandidates`,
     * `referrerSearchAggregate`, `sendReferrerSearchInterest`,
     * `listReferrerSearchSentInterests`, `withdrawReferrerSearchInterest`), always on the
     * grant owner's own user id; consent, visibility, relevance-only ranking, quotas,
     * expiry and replay stay single-sourced. `enabled` follows REFERRER_SEARCH_ENABLED.
     */
    referrerSearch: {
      enabled: () => REFERRER_SEARCH_ENABLED,
      access: (userId: number) => getVerifiedWorkEmailAccess(userId),
      search: async (userId: number, query: { filters: ReferrerSearchFilters; cursor: string | null; limit: number }) =>
        searchReferrerCandidates(referrerSearchOptions(), { userId }, query),
      aggregate: async (userId: number) => referrerSearchAggregate(referrerSearchOptions(), { userId }),
      sendInterest: async (userId: number, input: ReferrerSearchSendInput) =>
        sendReferrerSearchInterest(referrerSearchOptions(), { userId }, input),
      listInterests: async (userId: number) => listReferrerSearchSentInterests(referrerSearchOptions(), { userId }),
      withdrawInterest: async (userId: number, interestRef: string, idempotencyKey: string) =>
        withdrawReferrerSearchInterest(referrerSearchOptions(), { userId }, interestRef, idempotencyKey),
    },
    /**
     * D-443 (2), D-200000 (AGENT-ACT-referrer-preferences): the person's own referral
     * settings (`getReferrerPreferences`, `updateReferrerPreferences` in server/db.ts),
     * scoped by the grant owner's user id. The agent routes call the same store the
     * person's /api/referrer-preferences routes call; defaults, taxonomy filtering and
     * the profiles row write stay single-sourced. A missing database or store failure
     * reads as null so the route answers 503 typed.
     */
    referrerPreferences: {
      read: async (userId: number) => {
        try {
          const stored = await getReferrerPreferences(userId);
          return { ...stored, referrerVisibility: stored.referrerVisibility === "named" ? "named" as const : "anon" as const };
        } catch { return null; }
      },
      update: async (userId: number, input) => {
        try {
          const stored = await updateReferrerPreferences(userId, input);
          return { ...stored, referrerVisibility: stored.referrerVisibility === "named" ? "named" as const : "anon" as const };
        } catch { return null; }
      },
    },
    /**
     * D-443 (2), D-420000 (AGENT-ACT-referrer-monthly-home): the grant owner's own monthly
     * capacity read model through the same `getReferrerHome` the person's GET /api/referrer/home
     * route uses, always on the grant owner's user id; the read model, D-062 allocated slots and
     * routing state stay single-sourced.
     */
    referrerHome: {
      load: (userId: number) => getReferrerHome(userId),
    },
    /**
     * D-443 (2), D-620000 (AGENT-ACT-referrer-access): the grant owner's own work-email access
     * verdict through the same `getVerifiedWorkEmailAccess` + `attachCompanyIdentities` helpers
     * the person's GET /api/company-referrals/access route uses, always on the grant owner's own
     * user id; the verdict fields, freshness rule and directory names stay single-sourced.
     */
    referrerAccess: {
      load: async (userId: number) => {
        const access = await getVerifiedWorkEmailAccess(userId);
        const [named] = access ? await attachCompanyIdentities([access], row => row.workEmailDomain) : [];
        return {
          verifiedCompanyAccess: Boolean(access),
          workEmailDomain: access?.workEmailDomain ?? null,
          companyName: named?.companyName ?? null,
          companyInitials: named?.companyInitials ?? null,
          ...(access?.reverifyRequired === undefined ? {} : { reverifyRequired: access.reverifyRequired === true }),
        };
      },
    },
    /**
     * D-443 (2), D-610000 (AGENT-ACT-referrer-impact-me): the grant owner's own private referral
     * impact summary through the same verified-work-email access check and
     * `getPrivateReferrerImpactSummary` read model the person's GET /api/referrer-impact/me route
     * uses, always on the grant owner's own user id.
     */
    referrerImpactMe: {
      access: (userId: number) => getVerifiedWorkEmailAccess(userId),
      load: (userId: number) => getPrivateReferrerImpactSummary(userId),
    },
    /**
     * D-443 (2), AGENT-ACT-referrer-impact-summary (D-560000): the grant owner's own private impact
     * summary through the same verified-work-email check and `getReferrerImpactSummary` /
     * `summarizeReferrerImpact` read model the person's GET /api/referrer/impact-summary route uses,
     * always on the grant owner's own user id; the counts are never recomputed here.
     */
    referrerImpactSummary: {
      access: (userId: number) => getVerifiedWorkEmailAccess(userId),
      load: (userId: number) => getReferrerImpactSummary(userId),
    },
    /**
     * D-443 (2), AGENT-ACT-referrer-inbox (D-680000): the grant owner's own private referral
     * inbox through the same verified-work-email check, `listCompanyReferralInboxByState` store
     * and block/company/first-look/rules/sandbox rules the person's GET /api/company-referrals/inbox
     * route uses, always on the grant owner's own user id; `publicRef`, parsed job function,
     * fail-closed `hasEverReviewed` and the fail-soft `waitingCount` stay single-sourced. Each row
     * is projected through an explicit allow-list; a block-check or store failure throws so the
     * route answers 503 instead of a silent empty inbox.
     */
    referrerInbox: {
      access: (userId: number) => getVerifiedWorkEmailAccess(userId),
      load: async (userId: number, requestedScope: "new" | "saved" | "completed"): Promise<AgentReferrerInboxResponse> => {
        const scope = requestedScope === "saved" || requestedScope === "completed" ? requestedScope : "new";
        const rows = await listCompanyReferralInboxByState(userId, scope);
        const ids = rows
          .map(row => Number((row as Record<string, unknown>).id))
          .filter(id => Number.isInteger(id) && id > 0);
        const blocked = await getBlockedReferralRequestIds(userId, ids);
        const visible = rows.filter(row => !blocked.has(Number((row as Record<string, unknown>).id)));
        let hasEverReviewed = true;
        try { hasEverReviewed = await hasEverReviewedReferral(userId); } catch { hasEverReviewed = true; }
        let waitingCount: number | undefined;
        if (POOL_NUDGES_ENABLED) {
          try { waitingCount = await countWaitingPoolRequestsForReferrer(userId); } catch { waitingCount = undefined; }
        }
        const withRefs = visible.map(row => {
          const parsed = withParsedJobFunction(row);
          const id = Number(parsed.id);
          return Number.isInteger(id) && id > 0 ? { ...parsed, publicRef: publicAskRef(id) } : parsed;
        });
        const enriched = await attachCompanyIdentities(withRefs, row => row.companyDomain);
        return {
          requests: enriched.map(row => projectReferrerInboxRow(row as unknown as Record<string, unknown>)),
          scope,
          hasEverReviewed,
          ...(waitingCount === undefined ? {} : { waitingCount }),
        };
      },
    },
    /**
     * D-443 (2), D-750000000000 (AGENT-ACT-referrer-colleague-invite): the grant owner's own colleague
     * invite through the same `getVerifiedWorkEmailAccess` check and `countColleagueWaitingRequests`
     * aggregate the person's GET /api/referrer/colleague-invite route uses, always on the grant
     * owner's own id; parsed through the shared `colleagueInviteResponseSchema` so the agent answer
     * can never drift from the person route's strict `{ companyDomain, waitingCount }`.
     */
    referrerColleagueInvite: {
      enabled: () => COLLEAGUE_INVITE_ENABLED,
      access: (userId: number) => getVerifiedWorkEmailAccess(userId),
      load: async (userId: number): Promise<ColleagueInvite> => {
        const access = await getVerifiedWorkEmailAccess(userId);
        if (!access) throw new Error("Verify your work email to see your colleague invite.");
        const companyDomain = companyDomainSchema.parse(access.workEmailDomain);
        const waitingCount = await countColleagueWaitingRequests(userId, companyDomain);
        return colleagueInviteResponseSchema.parse({ companyDomain, waitingCount });
      },
    },
    /**
     * D-443 (2), AGENT-ACT-referrer-availability (D-1200000): opening the grant owner's own referral
     * capacity through the same verified-work-email access check, `openCompanyReferralAvailability`
     * store, `getSlotOpenedAlertRecipients` and `sendSlotOpenedAlertEmail` the person's
     * POST /api/company-referrals/availability/open route uses, always on the grant owner's own id.
     */
    referrerAvailability: {
      access: (userId: number) => getVerifiedWorkEmailAccess(userId),
      open: (userId: number, input: { slotCount?: number }) => openCompanyReferralAvailability(userId, input),
      alertRecipients: async (userId: number, requestIds: number[]) => {
        const rows = await getSlotOpenedAlertRecipients(userId, requestIds);
        return rows.map(row => ({ email: row.email ?? "", companyDomain: row.companyDomain }));
      },
      sendAlert: (input: { to: string; companyDomain: string; requestsUrl: string }) => sendSlotOpenedAlertEmail(input),
    },
    /**
     * D-443 (2), AGENT-ACT-referrer-save (D-5100000): the grant owner's own save or unsave on a pending
     * referral request through the same `saveCompanyReferralRequest` store and verified-work-email,
     * company-employee, sandbox, block, first-look and pending-state rules the person's
     * POST /api/company-referrals/:requestId/save route uses, always on the grant owner's own id.
     */
    saveReferralRequest: (userId: number, requestId: number, saved: boolean) => saveCompanyReferralRequest(userId, requestId, saved),
    /**
     * D-443 (2), AGENT-ACT-moderation-appeal (D-18000000): the grant owner's own moderation appeal
     * through the same `resolveAppealToken`, `viewerIsDecisionPerson` and `submitModerationAppeal`
     * store functions the person's /appeal/:token routes call; the token is the credential and the
     * decision-person check keeps the grant owner off anyone else's decision.
     */
    appeal: {
      preview: async (userId: number, token: string): Promise<AppealResolution> => {
        const normalized = normalizeAppealToken(token);
        if (!normalized) return { status: "invalid" };
        const resolved = await resolveAppealToken(normalized);
        if (resolved.status === "invalid" || !resolved.userId) return { status: "invalid" };
        if (!(await viewerIsDecisionPerson(resolved.userId, userId))) return { status: "invalid" };
        return resolved;
      },
      submit: async (userId: number, token: string, statement: string): Promise<SubmitAppealResult> => {
        const normalized = normalizeAppealToken(token);
        if (!normalized) return { status: "invalid" };
        const resolved = await resolveAppealToken(normalized);
        if (resolved.status === "invalid" || !resolved.userId) return { status: "invalid" };
        if (!(await viewerIsDecisionPerson(resolved.userId, userId))) return { status: "invalid" };
        return submitModerationAppeal(normalized, statement);
      },
    },
    /**
     * D-443 (2), AGENT-ACT-request-detail (D-690000): the grant owner's own claimed referral request
     * detail through the same `getClaimedCompanyReferralDetail` / `getReferrerPassedRequestState`
     * loaders and `buildClaimedAskDetailView` allow-list the person's GET /api/company-referrals/:requestId
     * route reads, always on the grant owner's own id; never the raw store row or internal fields.
     */
    requestDetail: {
      access: (userId: number) => getVerifiedWorkEmailAccess(userId),
      load: async (userId: number, requestId: number) => {
        const row = await getClaimedCompanyReferralDetail(userId, requestId);
        if (!row) {
          const passed = await getReferrerPassedRequestState(userId, requestId);
          return passed ? { request: null, passedByYou: true, stillOpen: passed.stillOpen } : null;
        }
        const built = buildClaimedAskDetailView(row);
        if (!built.ok) throw built.error;
        // AGENT-ACT-document-download (D-13000000000000000000): the attachment URL the agent receives points at the
        // agent document route its grant can call; an inactive document access keeps its null url as the person view.
        const view = {
          ...built.view,
          attachments: built.view.attachments.map(attachment => ("url" in attachment && typeof attachment.url === "string"
            ? { ...attachment, url: `/api/agent/v1/documents/${attachment.id}` }
            : attachment)),
        };
        const [named] = await attachCompanyIdentities([view], item => item.companyDomain);
        return { request: { ...view, companyName: named?.companyName ?? null, companyInitials: named?.companyInitials ?? null } };
      },
    },
    /**
     * D-443 (2), D-670000 (AGENT-ACT-referrer-preview): the anonymous preview of a pending referral
     * request through the same verified-work-email check, `getUnclaimedCompanyReferralPreview`
     * loader and `toLockedAskAttachment` projection the person's
     * GET /api/company-referrals/:requestId/preview route uses, always on the grant owner's own user
     * id. Only the strict allow-list leaves: locked attachment type/size only (never the file name,
     * key, id or storage URL), company identity, `publicRef`, parsed job function, pinned work and
     * optional deadline/rules facts; the seeker's name and ask channel are dropped.
     */
    referrerPreview: {
      access: (userId: number) => getVerifiedWorkEmailAccess(userId),
      load: async (userId: number, requestId: number): Promise<AgentReferrerPreviewRequest | null> => {
        const request = await getUnclaimedCompanyReferralPreview(userId, requestId);
        if (!request) return null;
        const attachments = Array.isArray(request.attachments) ? request.attachments.map(toLockedAskAttachment) : [];
        // Privacy: the seeker's name is never part of the unclaimed preview (revealed only after accept).
        const { candidateName: _withheld, ...anonymousRequest } = request as typeof request & { candidateName?: unknown }; void _withheld;
        const [named] = await attachCompanyIdentities([anonymousRequest], row => row.companyDomain);
        const parsed = withParsedJobFunction(anonymousRequest);
        return {
          id: parsed.id,
          publicRef: publicAskRef(requestId),
          title: parsed.title ?? null,
          targetRoleUrl: parsed.targetRoleUrl ?? null,
          companyDomain: parsed.companyDomain,
          companyName: named?.companyName ?? null,
          companyInitials: named?.companyInitials ?? null,
          jobFunction: parsed.jobFunction,
          candidateMessage: parsed.candidateMessage ?? null,
          sentViaAssistant: parsed.sentViaAssistant === true,
          attachments,
          workItems: Array.isArray(parsed.workItems) ? parsed.workItems : [],
          ...(parsed.decisionDueAt ? { decisionDueAt: parsed.decisionDueAt } : {}),
          ...(parsed.rules !== undefined ? { rules: parsed.rules } : {}),
          ...(parsed.ruleAnswers !== undefined ? { ruleAnswers: parsed.ruleAnswers } : {}),
          ...(parsed.rulesVersion !== undefined ? { rulesVersion: parsed.rulesVersion } : {}),
          ...(parsed.rulesStillMatch !== undefined ? { rulesStillMatch: parsed.rulesStillMatch } : {}),
        };
      },
    },
    /**
     * D-443 (2), AGENT-ACT-job-link-preview (D-110000000000): a pasted job link's preview through the
     * same exported `previewJobLinkRequest` helper, resolver, catalog lookups and employer-suggestion
     * default `server/_core/index.ts` wires for the person's POST /api/job-link/preview route; never
     * records a browser visit funnel count.
     */
    jobLinkPreview: (url: string) => previewJobLinkRequest({ url }, {
      resolveEmployerDomainFromTargetUrl,
      lookupCatalogJob: createJobLinkCatalogLookup(),
      lookupCatalogJobByUrl: createJobLinkCatalogPreviewByUrlLookup(),
    }),
    /**
     * D-443 (2), AGENT-ACT-request-fit-packet (D-660000): the fit packet on one of the grant
     * owner's own claimed referral requests through the same verified-work-email access check and
     * `getFitPacket` service the person's GET /api/company-referrals/:requestId/fit-packet route
     * uses, always on the grant owner's own user id; `getClaimedCompanyReferralDetail` decides
     * whether that person is the assigned referrer.
     */
    fitPacket: {
      access: (userId: number) => getVerifiedWorkEmailAccess(userId),
      load: (userId: number, requestId: number) => getFitPacket(userId, requestId),
    },
    /**
     * D-443 (2), D-640 (AGENT-ACT-job-alerts): the person's own saved job-search
     * store (`getSeekerJobAlertsStore()`), scoped by the grant owner's user id.
     */
    jobAlerts: {
      enabled: () => ALERTS_DIGEST_ENABLED,
      list: async (userId: number) => (await getSeekerJobAlertsStore()).list(userId),
      create: async (userId: number, input: unknown) => (await getSeekerJobAlertsStore()).create(userId, input),
      setPaused: async (userId: number, alertId: number, input: unknown) => (await getSeekerJobAlertsStore()).setPaused(userId, alertId, input),
      remove: async (userId: number, alertId: number) => (await getSeekerJobAlertsStore()).remove(userId, alertId),
    },
    /**
     * D-443 (2), D-734 (AGENT-ACT-company-alerts): the person's own watched-company
     * alert store (`listSeekerAlerts`, `createSeekerAlert`, `setSeekerAlertPaused`,
     * `deleteSeekerAlert`), always on the grant owner's user id.
     */
    companyAlerts: {
      list: (userId: number) => listSeekerAlerts(userId),
      create: (userId: number, input: { companyDomain?: unknown }) => createSeekerAlert(userId, input),
      setPaused: (userId: number, alertId: number, paused: boolean) => setSeekerAlertPaused(userId, alertId, paused),
      remove: (userId: number, alertId: number) => deleteSeekerAlert(userId, alertId),
    },
    /**
     * D-443 (2), D-836 (AGENT-ACT-saved-roles): the person's own saved-roles store
     * (`listSavedRoles`, `setSavedRole`), always on the grant owner's user id.
     */
    savedRoles: {
      list: (userId: number) => listSavedRoles(userId),
      set: (userId: number, jobId: number, saved: boolean) => setSavedRole(userId, jobId, saved),
    },
    /**
     * D-443 (2), D-725 (AGENT-ACT-share-link): the person's own waiting-request
     * share-link store (`createRequestShareStore(db)`), always on the grant
     * owner's user id; eligibility, weekly cap, idempotency and revocation stay
     * single-sourced in the store. AGENT-ACT-request-share-resolve (D-17000000)
     * adds `access` and the read-only recipient `resolve` on the same store.
     */
    shareLinks: {
      enabled: () => REQUEST_SHARING_ENABLED,
      access: (userId: number) => getVerifiedWorkEmailAccess(userId),
      resolve: async input => (await requireRequestShareStore()).resolve({ token: input.token, viewerUserId: input.userId }),
      preview: async input => (await requireRequestShareStore()).preview(input),
      metadata: async input => (await requireRequestShareStore()).metadata(input),
      create: async input => (await requireRequestShareStore()).create(input),
      revoke: async input => (await requireRequestShareStore()).revoke(input),
    },
    /**
     * D-443 (2), AGENT-ACT-referral-share-card: the person's own referral win
     * share-card store (`getOrCreateReferralShareCard`, `getReferralShareCardState`,
     * `revokeReferralShareCard` in server/db.ts), always on the grant owner's user
     * id; eligibility, token reuse and revocation stay single-sourced.
     */
    shareCards: {
      getOrCreate: (userId: number, requestId: number) => getOrCreateReferralShareCard(userId, requestId),
      state: (userId: number, requestId: number) => getReferralShareCardState(userId, requestId),
      revoke: (userId: number, requestId: number) => revokeReferralShareCard(userId, requestId),
    },
    /**
     * D-443 (2), D-895 (AGENT-ACT-invite-link): the person's own one-time invite-link
     * store (`createAskInvite`, `revokeAskInvite`), always on the grant owner's user id;
     * owner-only, waiting-only, one live link, weekly cap, expiry and idempotent revoke
     * stay single-sourced in server/askInvites.ts.
     */
    inviteLinks: {
      enabled: () => byorLinkEnabled(),
      create: (userId, requestId) => createAskInvite(userId, requestId),
      revoke: (userId, requestId) => revokeAskInvite(userId, requestId),
    },
    /**
     * D-443 (2), D-5200000 (AGENT-ACT-ask-invite-claim): claiming a one-time direct referral
     * invite link (`/r/:token`) through the same `claimAskInvite` store the person's
     * `POST /api/ask-invites/:token/claim` route uses, always on the grant owner's user id;
     * link state, blocks, verified employment and the single D-034 delivery stay single-sourced
     * in server/askInvites.ts.
     */
    askInviteClaim: {
      claim: (userId, token) => claimAskInvite(token, userId),
    },
    /**
     * D-443 (2), D-722 (AGENT-ACT-blocks): the person's own block list, block transaction,
     * ownership delete and conversation counterpart check, always on the grant owner's user id.
     */
    blocks: {
      list: userId => defaultListBlocks(userId),
      block: (blockerUserId, blockedUserId, reason) => defaultBlockUser(blockerUserId, blockedUserId, reason),
      unblock: (blockerUserId, blockId) => defaultUnblockUser(blockerUserId, blockId),
      findCounterpart: (userId, referralRequestId) => defaultFindCounterpart(userId, referralRequestId),
    },
    /**
     * D-443 (2), D-1058 (AGENT-ACT-safety-reports): the person's own safety-report list and
     * filing (`listMySafetyReports`, `createSafetyReport`), always on the grant owner's user id.
     */
    safetyReports: {
      list: userId => listMySafetyReports(userId),
      create: (userId, input) => createSafetyReport(userId, input),
    },
    /**
     * D-443 (2), D-1318 (AGENT-ACT-referral-calls): the person's own referral calls through the
     * same no-show service, policy and store the person's /api/referrals/:id/calls routes call
     * (`createNoShowStore`, `listReferralCalls`, `proposeCall`, `respondToCall`, `recordAttendance`,
     * `fileNoShow`), always on the grant owner's own seeker-side request.
     */
    referralCalls: createReferralCallsDep(),
    /**
     * D-443 (2), D-930 (AGENT-ACT-talent-hides): the person's own hidden companies for employer
     * talent discovery (`listSeekerTalentHides`, `addSeekerTalentHide`,
     * `removeSeekerTalentHide`), always on the grant owner's user id.
     */
    talentHides: {
      list: userId => listSeekerTalentHides(userId),
      add: (userId, input) => addSeekerTalentHide(userId, input),
      remove: (userId, hideId) => removeSeekerTalentHide(userId, hideId),
    },
    /**
     * D-443 (2), D-1953 (AGENT-ACT-talent-consent): the person's own employer talent-discovery
     * consent and access history through the same server/db.ts store the person's tRPC
     * `talentConsent` procedures call, always on the grant owner's own user id.
     */
    talentConsent: {
      state: userId => getTalentConsentState(userId),
      accessHistory: userId => listTalentAccessHistory(userId),
      grant: (userId, input) => grantTalentDiscoveryConsent(userId, input),
      revoke: (userId, reason) => revokeTalentDiscoveryConsent(userId, reason),
      revokeEmployer: (userId, employerUserId) => revokeTalentEmployerAccess(userId, employerUserId),
    },
    /**
     * D-443 (2), D-878 (AGENT-ACT-notifications): the person's own private updates
     * (`listNotifications`, `markNotificationRead`), always on the grant owner's user id.
     */
    listNotifications: (userId: number) => listNotifications(userId),
    markNotificationRead: (userId: number, notificationId: number) => markNotificationRead(userId, notificationId),
    /**
     * D-443 (2), D-764 (AGENT-ACT-profile): the person's own profile, setup and
     * work-item functions, always on the grant owner's user id, so the same rows,
     * validation, handle uniqueness, visibility, open-to ceiling, showcase limit
     * and ownership rules the person's own routes apply.
     */
    profile: {
      get: getMyProfile,
      update: updateMyProfile,
      getSetup: getSeekerSetup,
      updateSetup: updateSeekerSetup,
      listItems: listMyWorkItems,
      createItem: createWorkItem,
      updateItem: updateWorkItem,
      deleteItem: deleteWorkItem,
    },
    /**
     * D-443 (2), D-774 (AGENT-ACT-data-export): the person's own personal-data
     * export store (`server/dataExport.ts`), always on the grant owner's user id;
     * the 24-hour cooldown, active-key single row, 7-day availability and owner
     * scope stay single-sourced.
     */
    dataExport: {
      latest: userId => getLatestDataExport(userId),
      request: userId => requestDataExport(userId),
      file: (userId, id) => getDataExportFile(userId, id),
    },
    /**
     * D-443 (2), AGENT-ACT-privacy-requests: the person's own privacy-requests list
     * (`listMyPrivacyRequests` in `server/db.ts`), always on the grant owner's user id;
     * the same rows the person's GET /api/privacy/requests answers. Read-only: account
     * deletion stays person-only (D-774).
     */
    privacyRequests: {
      list: async userId => {
        // The shared store returns [] without a database; an agent must not report that as no requests.
        await requireDb();
        return listMyPrivacyRequests(userId);
      },
    },
    /**
     * D-443 (2), D-846 (AGENT-ACT-resume-upload): the person's own private resume
     * upload pipeline (`preparePrivateDocument` + `storagePut` +
     * `createReferralAttachment`), on the grant owner's own private prefix. The
     * same five types, 10 MB cap, signature/active-content checks and storage
     * backend selection the person's own upload routes use.
     */
    uploadResume: async (userId, input) => {
      const db = await requireDb();
      const [owner] = await db.select({ openId: users.openId }).from(users).where(eq(users.id, userId)).limit(1);
      if (!owner?.openId) throw new Error("Account is not available");
      const prepared = await preparePrivateDocument(input, UPLOAD_ACTIVE_CONTENT_CHECK);
      const path = `skipwait/private-referrals/${owner.openId}/${Date.now()}-${sanitizeDocumentName(prepared.fileName)}`;
      const put = (r2Configured() ? r2StoragePut : process.env.BUILT_IN_FORGE_API_URL && process.env.BUILT_IN_FORGE_API_KEY ? forgeStoragePut : dbStoragePut) as (key: string, data: Buffer, contentType?: string) => Promise<{ key: string }>;
      const { key } = await put(path, prepared.buffer, prepared.mimeType);
      const { id } = await createReferralAttachment(userId, { fileName: prepared.fileName, mimeType: prepared.mimeType, fileSize: prepared.fileSize, fileKey: key });
      return { id, fileName: prepared.fileName, mimeType: prepared.mimeType, fileSize: prepared.fileSize };
    },
    // D-49000: the same query and shaping used by the person's private /api/pitch-card read.
    pitchCard: { read: loadPitchCardPrefill },
    /**
     * D-443 (2), AGENT-ACT-smart-pitch: the person's own resume-grounded starting
     * draft (`getOwnedResumeAttachmentForPitch` + signed PDF URL +
     * `draftSmartReferralPitch`), always on the grant owner's user id; the same
     * ownership check, AI path, durable cap and deterministic fallback stay
     * single-sourced with the person's own POST /api/smart-pitch.
     */
    smartPitch: async (userId, input) => {
      const db = await requireDb();
      const attachment = await getOwnedResumeAttachmentForPitch(userId, input.attachmentId);
      const [owner] = await db.select({ canonicalPersonId: users.canonicalPersonId }).from(users).where(eq(users.id, userId)).limit(1);
      const requestedCompany = typeof input.companyDomain === "string" && /^[a-z0-9][a-z0-9.-]{1,251}[a-z0-9]$/i.test(input.companyDomain.trim())
        ? input.companyDomain.trim().toLowerCase()
        : new URL(input.targetRoleUrl).hostname.replace(/^www\./, "").toLowerCase();
      const getSignedUrl = r2Configured()
        ? r2StorageGetSignedUrl
        : process.env.BUILT_IN_FORGE_API_URL && process.env.BUILT_IN_FORGE_API_KEY
          ? forgeStorageGetSignedUrl
          : async (key: string) => `/api/documents/by-key/${encodeURIComponent(key)}`;
      let resumeUrl: string | undefined;
      if (attachment.mimeType === "application/pdf") { try { resumeUrl = await getSignedUrl(attachment.fileKey); } catch { resumeUrl = undefined; } }
      const draft = await draftSmartReferralPitch({
        canonicalPersonId: owner?.canonicalPersonId ?? null,
        companyDomain: requestedCompany,
        targetRoleUrl: normalizeTargetRoleUrl(input.targetRoleUrl),
        resumeUrl,
        resumeMimeType: attachment.mimeType,
      });
      return { draft, pdfUsed: Boolean(resumeUrl) };
    },
    /**
     * D-443 (2), AGENT-ACT-reasons-coach: the person's own reasons coach; the route passes the
     * grant owner's account id to both calls.
     */
    reasonsCoach: {
      ready: () => reasonsCoachService.ready(),
      admit: attempt => reasonsCoachService.admit(attempt),
      call: request => reasonsCoachService.call(request),
    },
    /**
     * D-443 (2), D-1223 (AGENT-ACT-ask-draft): the person's own saved ask draft — the same
     * `getAskDraft`/`saveAskDraft`/`deleteAskDraft` the person's /api/ask-drafts routes call; the
     * route passes the grant owner's user id.
     */
    askDraft: {
      get: userId => getAskDraft(userId),
      save: (userId, input) => saveAskDraft(userId, input),
      clear: userId => deleteAskDraft(userId),
    },
    /**
     * D-443 (2), D-1346 (AGENT-ACT-skippy): the person's own Skippy assistant surface
     * (`createSkippieSurface` registered by registerSkippieSeekerRoutes in server/_core/index.ts before the
     * agent routes), so the grant owner sees and advances the same session map, daily caps, state machine,
     * audit events and ask-creation path as their own /api/skippie/* routes; the same
     * SKIPPIE_SEEKER_ENABLED + skippieSeekerAllowed gate applies.
     */
    skippie: {
      enabled: () => process.env.SKIPPIE_SEEKER_ENABLED === "true",
      allowed: userId => skippieSeekerAllowed(userId),
      stateOf: async userId => {
        const surface = currentSkippieSurface();
        if (!surface) throw new Error("Skippy surface is not registered");
        return surface.stateOf(userId);
      },
      turnOf: async (req, userId, body) => {
        const surface = currentSkippieSurface();
        if (!surface) throw new Error("Skippy surface is not registered");
        return surface.turnOf(req, userId, body);
      },
    },
    /**
     * D-443 (2), D-847 (AGENT-ACT-circles): the person's own Trusted Referral
     * Circles store (`createReferralCircleStore`), lazily created on the existing DB
     * handle, always on the grant owner's user id; ownership, the 500-member cap,
     * idempotency replay, invite rotation and the k=3 aggregate exclusion stay
     * single-sourced in the store.
     */
    circles: {
      enabled: () => REFERRAL_CIRCLES_ENABLED,
      summaries: async userId => (await requireCircleStore()).summaries({ userId }),
      create: async (userId, input) => (await requireCircleStore()).create({ userId, input, now: new Date() }),
      join: async (userId, input) => (await requireCircleStore()).join({ userId, input, now: new Date() }),
      revokeInvite: async (userId, input) => (await requireCircleStore()).revokeInvite({ userId, input, now: new Date() }),
      leave: async (userId, input) => (await requireCircleStore()).leave({ userId, input, now: new Date() }),
    },
    /**
     * D-443 (2), D-61000 (AGENT-ACT-seeker-radar): the grant owner's own composed
     * radar through the same `loadSeekerRadarFromDb` the person's signed-in
     * /api/seeker/radar route calls, always on the grant owner's user id; the query
     * schema, clamp, caps and coverage rules stay single-sourced.
     */
    seekerRadar: {
      load: (input) => loadSeekerRadarFromDb(input),
    },
    /**
     * D-443 (2), D-863 (AGENT-ACT-ats-consent): the person's own ATS submission
     * consent through the same ATS employer submit service the person's
     * /api/company-referrals/:requestId/ats-consent routes call, always on the
     * grant owner's user id; owner scope, field availability, digest idempotency
     * and the consent state machine stay single-sourced in the service.
     */
    atsConsent: {
      enabled: () => ATS_EMPLOYER_SUBMIT_ENABLED,
      get: async (userId, requestId) => requireAtsService().getSeekerConsent(atsActor(userId), requestId),
      approve: async (userId, requestId, input) => requireAtsService().approveSeekerConsent(atsActor(userId), requestId, input),
      withdraw: async (userId, requestId) => requireAtsService().withdrawSeekerConsent(atsActor(userId), requestId),
    },
    /**
     * D-443 (2), AGENT-ACT-ats-proof: the person's own ATS receipt proof through the
     * same receipt service the person's /api/company-referrals/:requestId/ats-proof
     * routes call, always on the grant owner's user id; owner scope, block check,
     * accepted-request rule, verifier, digest uniqueness and four-field record stay
     * single-sourced in the service.
     */
    atsProof: {
      enabled: () => ATS_RECEIPT_PROOF_ENABLED,
      status: async (userId, requestId) => atsProofService.status(userId, requestId),
      upload: async (userId, requestId, bytes) => atsProofService.upload(userId, requestId, bytes),
    },
    /**
     * D-443 (2), D-710000 / AGENT-ACT-referrer-ats-send: the grant owner's own ATS
     * referral submit status and send on an accepted referral through the same ATS
     * employer submit service, `getReferrerSubmitState` and `sendReferral` the
     * person's GET/POST /api/company-referrals/:requestId/ats-submit routes call,
     * always on the grant owner's own user id; owning-referrer scope, suspended
     * account, block pair, verified work-email match, the closed truth label, the
     * send rules, lease and replay stay single-sourced.
     */
    referrerAtsSubmit: {
      enabled: () => ATS_EMPLOYER_SUBMIT_ENABLED,
      access: (userId: number) => getVerifiedWorkEmailAccess(userId),
      get: (userId: number, requestId: number): Promise<AtsReferrerSubmitView> => requireAtsService().getReferrerSubmitState(atsActor(userId), requestId),
      send: (userId: number, requestId: number): Promise<AtsSubmissionReceiptView> => requireAtsService().sendReferral(atsActor(userId), requestId),
    },
    /**
     * D-443 (2), D-858 (AGENT-ACT-vouch-evidence): the person's own verified past
     * employers store (`createVouchEvidenceStore`), always on the grant owner's user
     * id; the code TTL, attempt lock, 5-employer cap, domain-only storage and owner
     * scope stay single-sourced. The same deliverable-domain check, three rate limits
     * and code email the person's own Settings -> Verified employers routes use.
     */
    vouchEvidence: {
      enabled: () => VOUCH_EVIDENCE_ENABLED,
      list: async userId => {
        const store = await requireVouchStore();
        return (await store.listVerifiedEmployers({ userId })).map(({ id, companyName, emailDomain, verifiedAt }) => ({ id, companyName, emailDomain, verifiedAt }));
      },
      createCode: async (userId, input) => {
        const emailDomain = input.email.slice(input.email.lastIndexOf("@") + 1);
        const deliverable = await hasDeliverableMailDomain(emailDomain);
        if (!deliverable) {
          throw new AgentVouchEvidenceError(400, "We could not reach a mail server for that work email address. Check it and try again.");
        }
        const timestamp = Date.now();
        const hourlyUser = { key: limiterKey("vouch-employer-user1h", String(userId)), windowMs: 3_600_000, limit: 10 };
        const cooldown = { key: limiterKey("vouch-employer-email30s", input.email), windowMs: VOUCH_VERIFICATION_RESEND_COOLDOWN_SECONDS * 1000, limit: 1 };
        const dailyEmail = { key: limiterKey("vouch-employer-email1d", input.email), windowMs: 86_400_000, limit: VOUCH_VERIFICATION_MAX_RESENDS_PER_DAY };
        const db = await requireDb();
        try {
          await consumeLimits(db, [hourlyUser, cooldown, dailyEmail], timestamp);
        } catch (error) {
          if (error instanceof Error && error.message === "OTP_RATE_LIMITED") {
            const value = (error as Error & { retryAfterSeconds?: unknown }).retryAfterSeconds;
            throw new AgentVouchEvidenceError(429, "Too many code requests. Try again in a minute.", typeof value === "number" && Number.isFinite(value) ? value : 1);
          }
          throw error;
        }
        const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
        const store = await requireVouchStore();
        const created = await store.createVerificationCode({ userId, companyName: input.companyName, email: input.email, code });
        const delivery = await sendTransactionalEmail(vouchEmployerCodeEmail({ to: input.email, companyName: input.companyName, emailDomain, code }));
        if (!delivery.sent) {
          try { await refundLimits(db, [cooldown, dailyEmail], timestamp); } catch { /* a missed refund only shortens the cooldown */ }
          throw new AgentVouchEvidenceError(503, "We could not send the code email. Try again.");
        }
        return { verificationId: created.verificationId };
      },
      verifyCode: async (userId, input) => {
        const store = await requireVouchStore();
        const employer = await store.consumeVerificationCode({ userId, verificationId: input.verificationId, code: input.code });
        return { id: employer.id, companyName: employer.companyName, emailDomain: employer.emailDomain, verifiedAt: employer.verifiedAt };
      },
      remove: async (userId, employerId) => {
        const store = await requireVouchStore();
        await store.removeVerifiedEmployer({ userId, employerId });
      },
      // D-443 (2), AGENT-ACT-request-evidence (D-640000): the same `getVouchEvidence` service the person's
      // GET /api/company-referrals/:requestId/evidence route reads, always on the grant owner's own id;
      // the existing claimed-detail / unclaimed-preview loaders decide whether the grant owner may see it.
      evidence: async (userId, requestId) => getVouchEvidence(userId, requestId, { storageGetBytes: resolvedStorageGetBytes }),
    },
    /**
     * D-443 (2), AGENT-ACT-verified-history: the person's own verified work history
     * and its share link through the same `createVerifiedHistoryStore` and
     * `shared/verifiedHistory.ts` contracts the person's `/api/verified-history/*`
     * routes use, always on the grant owner's user id; the entries, share state,
     * expiry, token and owner rules stay single-sourced.
     */
    verifiedHistory: {
      me: async userId => {
        const entries = await verifiedHistoryStore.loadHistory(userId);
        if (entries === null) return null;
        const share = await verifiedHistoryStore.getShare(userId);
        return { entries, share: verifiedHistoryShareView(share, new Date()) };
      },
      share: async (userId, expiresInDays) => {
        const entries = await verifiedHistoryStore.loadHistory(userId);
        if (entries === null) return { error: "account_unavailable" as const };
        if (entries.length === 0) return { error: "no_verified_history" as const };
        const at = new Date();
        const token = randomBytes(16).toString("hex");
        const { share } = await verifiedHistoryStore.obtainShare(userId, {
          now: at, expiresAt: verifiedHistoryShareExpiry(at, expiresInDays), token,
        });
        return { history: { entries, share: verifiedHistoryShareView(share, at) } };
      },
      revoke: async userId => {
        const entries = await verifiedHistoryStore.loadHistory(userId);
        if (entries === null) return { error: "account_unavailable" as const };
        const at = new Date();
        const share = await verifiedHistoryStore.revokeShare(userId, at);
        return { history: { entries, share: verifiedHistoryShareView(share, at) } };
      },
    },
    /**
     * D-443 (2), AGENT-ACT-impact-card (D-9400): the grant owner's own aggregate impact card
     * through the same `loadImpactCard` and `impactCardEnabled()` switch the person's
     * GET /api/referrer/impact-card route uses, always on the grant owner's user id.
     */
    impactCard: {
      load: loadImpactCard,
      enabled: impactCardEnabled,
    },
    /**
     * D-443 (2), AGENT-ACT-referrer-record (D-300000): the grant owner's own private referral record
     * through the same `getReferrerRecord` loader the person's GET /api/referrer/record route uses,
     * always on the grant owner's own user id.
     */
    referrerRecord: {
      load: userId => getReferrerRecord(userId),
    },
    /**
     * D-443 (2), AGENT-ACT-referrer-continuity: the grant owner's own D-057 referral continuity record
     * and one owned continuity operation through the same `readContinuityState` and the account-scoped
     * `readOwnedContinuityOperation` helper the person's `/api/account/referrer-continuity` routes use,
     * always on the grant owner's own user id.
     */
    referrerContinuity: {
      enabled: () => REFERRER_CONTINUITY_ENABLED,
      readState: userId => readContinuityState(userId),
      readOperation: (userId, operationId) => readOwnedContinuityOperation(userId, operationId),
    },
    /**
     * D-443 (2), AGENT-ACT-referrer-slack-webhook (D-430000): the grant owner's own referrer Slack
     * review-alert delivery through the same verified work email check, store functions, encryption
     * and one-row-per-referrer upsert the person's `/api/referrer/slack-webhook` routes use, always
     * on the grant owner's own user id.
     */
    referrerSlackWebhook: {
      access: (userId: number) => getVerifiedWorkEmailAccess(userId),
      status: userId => getReferrerSlackWebhookStatus(userId),
      connect: (userId, webhookUrl) => saveReferrerSlackWebhook(userId, webhookUrl),
      disconnect: userId => deactivateReferrerSlackWebhook(userId),
    },
    /**
     * D-443 (2), AGENT-ACT-referrer-thank-yous (D-410000): the grant owner's own private thank-you
     * wall through the same verified-work-email check and `listReferrerThankYous` store the
     * person's GET /api/referrer/thank-yous route uses, always on the grant owner's own user id;
     * null when the person has no verified work email.
     */
    referrerThankYous: {
      load: async userId => {
        const access = await getVerifiedWorkEmailAccess(userId);
        if (!access) return null;
        return listReferrerThankYous(userId);
      },
    },
    /**
     * D-443 (2), AGENT-ACT-prep-note (D-700000): the grant owner's own optional interview prep
     * note on an accepted referral request, through the same `loadInsiderPrepNoteStore` store,
     * strict `insiderPrepNote*Schema` contracts and `INSIDER_PREP_NOTE_ENABLED` switch the
     * person's GET/POST /api/company-referrals/:requestId/prep-note routes use, always on the
     * grant owner's own user id; the same verified-work-email check as `referrerThankYous`.
     */
    prepNote: {
      access: (userId: number) => getVerifiedWorkEmailAccess(userId),
      enabled: () => INSIDER_PREP_NOTE_ENABLED,
      store: () => loadInsiderPrepNoteStore(),
    },
    /**
     * D-443 (2), AGENT-ACT-referrer-bonus-tracker (D-310000): the grant owner's own private referral
     * tracker and their employer's published referral bonus through the same `loadReferrerBonusTracker`
     * reader and `BONUS_PAGES_ENABLED` switch the person's GET /api/referrer/bonus-tracker route uses,
     * always on the grant owner's own user id.
     */
    referrerBonusTracker: {
      load: userId => loadReferrerBonusTracker(userId),
      enabled: bonusPagesEnabled,
    },
    /**
     * D-443 (2), AGENT-ACT-wall-link (D-5000): the grant owner's own public referrals link
     * through `createWallReferrerLinkSettings` — the same store, verified work email check,
     * token rule, share-line rule and strict manage schema the person's own
     * `/api/wall/referrer-link*` routes use, always on the grant owner's user id.
     */
    wallLink: {
      read: userId => wallLinkSettings.read(userId),
      save: (userId, input) => wallLinkSettings.save(userId, input),
      revoke: userId => wallLinkSettings.revoke(userId),
    },
    /**
     * D-443 (2), AGENT-ACT-referral-link (D-80001): the grant owner's own personal referral link
     * through `getOrCreateReferrerFastTrackLink`, `setReferrerScreenName`,
     * `deactivateReferrerFastTrackLink` and `resumeReferrerFastTrackLink` — the same store
     * functions, verified-company-email gate, screen-name rules and `REQUEST_INBOX_LINK_ENABLED`
     * switch the person's `/api/referrer-fast-track/me*` routes use, always on the grant owner's
     * user id.
     */
    referralLink: {
      read: userId => getOrCreateReferrerFastTrackLink(userId),
      setScreenName: (userId, input) => setReferrerScreenName(userId, input),
      pause: userId => deactivateReferrerFastTrackLink(userId),
      resume: userId => resumeReferrerFastTrackLink(userId),
    },
    /**
     * D-443 (2), AGENT-ACT-referral-drives (D-87000): the grant owner's own 30-day referral
     * drives through `createReferralDriveStore` and REFERRAL_DRIVES_ENABLED — the same store
     * methods, verified work email and company-employee check, attestation, idempotency and
     * close rules the person's own `/api/drives*` routes use, always on the grant owner's user id.
     */
    referralDrives: {
      enabled: () => REFERRAL_DRIVES_ENABLED,
      listPublic: async now => (await createReferralDriveStore(await requireDb())).listPublic({ now }),
      readPublic: async (slug, now) => (await createReferralDriveStore(await requireDb())).readPublic({ slug, now }),
      publish: async (userId, input, now) => (await createReferralDriveStore(await requireDb())).publish({ userId, input, now }),
      joinCoHost: async (userId, slug, now) => (await createReferralDriveStore(await requireDb())).joinCoHost({ userId, slug, now }),
      close: async (userId, slug, now, role = null) => (await createReferralDriveStore(await requireDb())).close({ userId, slug, now, role }),
    },
    /**
     * D-443 (2), AGENT-ACT-own-employer-domains (D-121000): the grant owner's own verified
     * employer domains through the same `loadOwnEmployerDomains` loader and
     * `drizzleOwnEmployerStore` reads the person's `/api/account/own-employer-domains` route
     * uses, always on the grant owner's user id; WARM_PATH_FINDER_ENABLED is the switch and
     * a missing database answers null.
     */
    ownEmployerDomains: {
      enabled: () => WARM_PATH_FINDER_ENABLED,
      read: async (userId: number) => {
        const db = await getDb();
        return db ? loadOwnEmployerDomains(userId, drizzleOwnEmployerStore(db)) : null;
      },
    },
    /**
     * D-443 (2), AGENT-ACT-giving-card (D-95000): the grant owner's own giving-card settings,
     * card counts and share URL through `createGivingCardStore` — the same store, verified work
     * email check and strict `shared/givingCard.ts` contracts the person's `/api/giving-card/me`
     * routes use, always on the grant owner's user id.
     */
    givingCard: {
      owner: (userId, origin) => givingCardStore.owner(userId, origin),
      save: (userId, settings, origin) => givingCardStore.save(userId, settings, origin),
      request: (viewerUserId, requestId) => givingCardStore.requestCard(requestId, viewerUserId),
    },
    /**
     * D-443 (2), AGENT-ACT-opportunity-wall-manage (D-49500): the grant owner's own Opportunity
     * Wall openings through the same store functions, rules stores and verified work-email check
     * the person's /api/opportunities* routes use, always on the grant owner's user id.
     */
    opportunityWall: {
      verified: userId => getVerifiedWorkEmailAccess(userId),
      listMine: async (userId: number) => {
        const opportunities = await listMyCompanyOpportunities(userId, Date.now());
        const listRules = listOpportunityAskRules;
        const ids = (opportunities as ReadonlyArray<{ id?: unknown } | null>).flatMap(post => (post && typeof post.id === "number" ? [post.id] : []));
        const rulesById = ids.length ? await listRules(ids).catch((): Record<number, { rules: OpportunityAskRules; rulesVersion: string }> => ({})) : {};
        return withOpportunityAskRules(opportunities as ReadonlyArray<{ id?: unknown }>, rulesById);
      },
      lastRules: async (userId: number) => {
        const last = await lastPosterOpportunityAskRules(userId);
        return last ? { rules: last.rules, rulesVersion: last.rulesVersion } : null;
      },
      publish: (userId, input) => publishCompanyOpportunity(userId, input),
      saveRules: (opportunityId, rules) => savePublishedOpportunityAskRules(opportunityId, rules),
      updateRules: (userId, opportunityId, input) => updatePosterOpportunityAskRules(userId, opportunityId, input),
      renew: (userId, opportunityId, nowMs) => renewCompanyOpportunity(userId, opportunityId, nowMs),
      close: (userId, opportunityId) => closeCompanyOpportunity(userId, opportunityId),
    },
    /**
     * D-443 (2), AGENT-ACT-wall-careers-picks (D-5000000000000000000000000000000000000000000000000):
     * the grant owner's own verified employer's open careers roles and ticking or unticking one
     * for the Opportunity Wall through the same shared `createWallCareersPicksSurface` the
     * person's /api/wall/careers-jobs* routes call, always on the grant owner's user id; the
     * employer-policy answer, one live post per job, 25-open-post cap, closed-job handling,
     * 30-day posts and verified work-email check stay single-sourced. The verified work email
     * comes from the same `getVerifiedWorkEmailAccess` read `opportunityWall.verified` uses.
     */
    wallCareersPicks: (() => {
      const surface = createWallCareersPicksSurface();
      return {
        verified: (userId: number) => getVerifiedWorkEmailAccess(userId),
        listOf: (userId: number, workEmailDomain: string, query: WallCareersPicksQuery) => surface.listOf(userId, workEmailDomain, query),
        tickOf: (userId: number, workEmailDomain: string, jobId: number, input: WallCareersPicksTickRequest) => surface.tickOf(userId, workEmailDomain, jobId, input),
        untickOf: (userId: number, workEmailDomain: string, jobId: number) => surface.untickOf(userId, workEmailDomain, jobId),
      };
    })(),
    /**
     * D-443 (2), D-9965 (AGENT-ACT-both-roles-prompt): the grant owner's own first-request
     * "Where do you work now?" offer and its durable dismissal, through the same
     * `bothRolesPromptFor` eligibility helper, `store.dismiss` and `BOTH_ROLES_PROMPT`
     * switch the person's /api/account/both-roles-prompt* routes use, always on the
     * grant owner's user id.
     */
    bothRolesPrompt: {
      enabled: () => BOTH_ROLES_PROMPT,
      store: loadBothRolesPromptStore,
    },
    /**
     * D-443 (2), D-867 (AGENT-ACT-dms): the person's own direct-message store and
     * gates (`server/dmRoutes.ts` / `server/db.ts`), always on the grant owner's
     * user id; the referrer gate, mutual-follow gate, refusal limit, 30-per-hour
     * sender limit, idempotent replay and money-request flag stay single-sourced.
     */
    dms: {
      listThreads: userId => listDmThreads(userId),
      thread: (userId, counterpartUserId) => listDmThread(userId, counterpartUserId),
      send: (userId, counterpartUserId, body, idempotencyKey) => sendDirectMessage(userId, counterpartUserId, body, idempotencyKey),
      threadExists: (userId, counterpartUserId) => dmThreadExists(userId, counterpartUserId),
      recipientExists: userId => dmRecipientExists(userId),
      mutualFollow: (userA, userB) => isMutualFollow(userA, userB),
      referrerGate: async (senderUserId, recipientUserId) => loadReferrerDmGate(await requireDb(), senderUserId, recipientUserId),
      recentRefusals: async senderUserId => countRecentDmRefusals(await requireDb(), senderUserId),
    },
    /**
     * D-443 (2), D-6501 (AGENT-ACT-follow): the person's own follow graph
     * (`followUser`, `unfollowUser`, `followState` in server/db.ts), always on the grant
     * owner's user id; the idempotent writes, target existence check and six-field state
     * stay single-sourced with the person's own /api/users/:userId/follow routes.
     */
    follow: {
      userExists: userId => dmRecipientExists(userId),
      state: (viewerUserId, targetUserId) => followState(viewerUserId, targetUserId),
      follow: (followerUserId, targetUserId) => followUser(followerUserId, targetUserId),
      unfollow: (followerUserId, targetUserId) => unfollowUser(followerUserId, targetUserId),
    },
    /**
     * D-443 (2), D-869 (AGENT-ACT-alert-channels): the person's own alert-channel
     * store (`getAlertChannelsStore()`), always on the grant owner's user id; the
     * webhook validation, encryption, one-destination-per-person, destination-taken
     * and masked-hint rules stay single-sourced.
     */
    alertChannels: {
      enabled: () => ALERTS_CHANNELS_ENABLED,
      status: async userId => (await getAlertChannelsStore()).getStatus(userId),
      connect: async (userId, channel, input) => (await getAlertChannelsStore()).connectWebhook(userId, channel, input),
      disconnect: async userId => (await getAlertChannelsStore()).disconnect(userId),
    },
    /**
     * D-443 (2), AGENT-ACT-company-suggestions (D-874): the person's own company-suggestions
     * store (`listMyCompanySuggestions`, `createCompanySuggestion`), always on the grant owner's
     * user id; name, website, role and function validation, repeat replay and the three-a-day
     * cap stay single-sourced.
     */
    companySuggestions: {
      list: (userId: number) => listMyCompanySuggestions(userId),
      create: (userId, input) => createCompanySuggestion(userId, input),
    },
    /**
     * D-443 (2), D-900000000 (AGENT-ACT-company-referral-demand): the person's own "Refer me here"
     * company-wish store (`createLazyCompanyReferralDemandStore`), always on the grant owner's user
     * id with source "agent"; the per-person-and-company idempotent record stays single-sourced
     * with the person's own /api/company-referral-demand route.
     */
    companyReferralDemand: {
      record: (userId, input) => companyReferralDemandStore.record({ userId, source: "agent", companySlug: input.companySlug, companyName: input.companyName, roleUrl: input.roleUrl }),
    },
    /**
     * D-443 (2), D-983 (AGENT-ACT-personal-invite): the person's own personal invite link store
     * (`getOrCreatePersonalReferralInvite`), always on the grant owner's user id; the one-time code
     * row, uniqueness and idempotent replay stay single-sourced with the person's own
     * `/api/personal-invites/me` route.
     * D-443 (2), D-1580 (AGENT-ACT-personal-invite-claim): the same claim store the person's
     * `POST /api/personal-invites/claim` route uses (`claimPersonalReferralInvite`) and the grant
     * owner's own verified email (`users` joined to `canonicalPeople.normalizedVerifiedEmail`), so
     * eligibility, the duplicate no-op and the two pending rewards stay single-sourced.
     */
    personalInvite: {
      getOrCreate: (userId: number) => getOrCreatePersonalReferralInvite(userId),
      claim: (userId: number, input: { inviteCode: string; verifiedEmail: string }) => claimPersonalReferralInvite(userId, input),
      verifiedEmail: async (userId: number) => {
        const db = await requireDb();
        const [row] = await db.select({ verifiedEmail: canonicalPeople.normalizedVerifiedEmail })
          .from(users).leftJoin(canonicalPeople, eq(canonicalPeople.id, users.canonicalPersonId))
          .where(eq(users.id, userId)).limit(1);
        return row?.verifiedEmail?.trim() || null;
      },
    },
    /**
     * D-443 (2), D-1032 (AGENT-ACT-company-claim): the person's own company-claim store and feature
     * gate (`companyClaimEnabled`, `sendCompanyClaimLink`, `confirmCompanyClaim`,
     * `loadCompanyClaimDashboard`), always on the grant owner's user id; the work-email,
     * deliverable-domain, directory, caps, 10-minute single-use token and aggregate-only
     * projection stay single-sourced with the person's own /api/company-claim routes.
     */
    companyClaim: {
      enabled: companyClaimEnabled,
      send: sendCompanyClaimLink,
      confirm: confirmCompanyClaim,
      dashboard: loadCompanyClaimDashboard,
    },
    /**
     * D-443 (2), D-978 (AGENT-ACT-company-bonus-report): the person's own company referral-bonus
     * report store (`defaultReferralBonusStore`), always on the grant owner's user id; the
     * validation, company-slug rule, unknown/hidden-company 404 and five-a-day cap stay
     * single-sourced.
     */
    companyBonusReports: {
      enabled: () => bonusPagesEnabled(),
      report: async (userId, slug, input) => {
        const store = await defaultReferralBonusStore();
        if (!store) throw new Error("Referral bonus store unavailable");
        const company = await store.companyBySlug(slug);
        if (!company || company.status === "hidden") return "not_found";
        return store.createReport(company.id, userId, input, new Date());
      },
    },
    /**
     * D-443 (2), D-981 (AGENT-ACT-feedback): the person's own product feedback store
     * (`createFeedbackStore().submit`) and screenshot service, always on the grant owner's own
     * account row (`users` joined to `canonicalPeople` for the verified email); the strict
     * submission schema, 20-per-day cap, verified-account vs anonymous choice and idempotent
     * clientRequestId replay stay single-sourced.
     */
    feedback: {
      enabled: () => GIVE_FEEDBACK_ENABLED,
      account: async (userId: number) => {
        const db = await requireDb();
        const [row] = await db.select({
          userId: users.id,
          canonicalPersonId: users.canonicalPersonId,
          verifiedEmail: canonicalPeople.normalizedVerifiedEmail,
        }).from(users).leftJoin(canonicalPeople, eq(canonicalPeople.id, users.canonicalPersonId))
          .where(eq(users.id, userId)).limit(1);
        return row ?? null;
      },
      submit: async (input, actor, now) => {
        const db = await requireDb();
        return createFeedbackStore(db as unknown as Parameters<typeof createFeedbackStore>[0]).submit(input, actor, now);
      },
      get screenshots(): FeedbackScreenshotService | null {
        const provider = configuredFeedbackR2Provider();
        if (!provider) return null;
        const store = async () => {
          const db = await requireDb();
          return createFeedbackScreenshotStore(db as unknown as Parameters<typeof createFeedbackScreenshotStore>[0], provider);
        };
        return {
          upload: async (input: FeedbackScreenshotUploadRequest, bytes: Uint8Array, mimeType: string, actor: FeedbackActor, now: Date) => {
            const screenshots = await store();
            return screenshots.upload(input, bytes, mimeType, actor, now);
          },
          adminUrl: async (feedbackId: number) => {
            const screenshots = await store();
            return screenshots.adminUrl(feedbackId);
          },
        };
      },
    },
    /**
     * D-443 (2), D-904 (AGENT-ACT-credits): the person's own job-seeker wallet
     * (`getTokenWallet`, fail-open `getOpenAskSlots`) and credit ledger
     * (`listCreditLedger`), always on the grant owner's user id; the wallet
     * reconciliation, ledger query and hidden-kind filter stay single-sourced.
     */
    credits: {
      summary: async (userId: number) => {
        const summary = await getTokenWallet(userId, "job_seeker");
        try {
          return { summary, slots: await getOpenAskSlots(userId, Date.now()) };
        } catch {
          return { summary };
        }
      },
      ledger: (userId: number, limit: number) => listCreditLedger(userId, "job_seeker", limit),
    },
    /**
     * D-443 (2), AGENT-ACT-card-validation: the person's own free-allowance card validation through
     * the same `createCardValidationPageForUser` helper, `FREE_CREDITS_REQUIRE_CARD_VALIDATION`
     * switch, owner alert and fail-open provider reconcile (`reconcileCardValidationFromProvider`)
     * the person's `POST /api/chargebee/card-validation` and `GET /api/credits/summary` routes use,
     * always on the grant owner's own user id, email and name. The hosted Chargebee page is the only
     * card entry; no card data reaches SkipWait or the agent.
     */
    cardValidation: {
      enabled: () => freeCreditsRequireCardValidation(),
      createPage: createCardValidationPageForUser,
      ownerContact: async (userId: number) => {
        const db = await getDb();
        if (!db) return { email: null, name: null };
        const [row] = await db.select({ email: users.email, name: users.name }).from(users).where(eq(users.id, userId)).limit(1);
        return { email: row?.email ?? null, name: row?.name ?? null };
      },
      alertPageError: () => createCardValidationAlerter()({ reason: "hosted_page_creation_failed" }),
      reconcile: async (userId: number) => {
        try {
          await reconcileCardValidationFromProvider({ userId });
        } catch (error) {
          console.error("[Chargebee] card-validation reconcile failed", error);
          void createCardValidationAlerter()({ reason: "provider_reconcile_failed" }).catch(() => undefined);
        }
      },
    },
    /**
     * D-443 (2), D-1200 (AGENT-ACT-billing-receipts): the person's own settled job-seeker payment
     * receipts (`listMyPaymentReceipts` in `server/db.ts`), always fixed to the grant owner's user
     * id and `job_seeker` (never `role=referrer`); the status filter and row query stay
     * single-sourced in the same store the person's `GET /api/billing/receipts` route calls.
     */
    billingReceipts: {
      list: async userId => {
        // The shared store returns [] without a database; an agent must not report that as no receipts.
        await requireDb();
        return listMyPaymentReceipts(userId, "job_seeker", 50);
      },
    },
    /**
     * D-443 (2), AGENT-ACT-employer-tools: the person's own employer account, anonymized talent list,
     * opportunities and spend history through the same owner-scoped store functions the person's
     * `/api/employer/*` read routes call (`getEmployerAccount`, `listAnonymizedSeekerProfiles`,
     * `listEmployerOpportunities`, `listEmployerSpendHistory`, `isEmployer`), always on the grant
     * owner's user id. D-45000 (AGENT-ACT-employer-post-role) adds `publishOpportunity`, the same
     * `publishEmployerOpportunity` store the person's `POST /api/employer/opportunities` calls.
     * D-85000 (AGENT-ACT-employer-talent-profile) adds `talentProfile`, the same
     * `resolveEmployerTalentRef` + `getUnlockedProfile` store the person's
     * `GET /api/employer/talent/:displayRef` calls, spending nothing.
     * D-800000000 (AGENT-ACT-employer-account) adds `openAccount`, the same `ensureEmployerAccount`
     * transaction the person's `POST /api/employer/account` calls, and `primaryEmail`, the same
     * `getUserEmailById` primary email the person route uses as the verified billing email.
     * uses as the billing email. D-7000000000 (AGENT-ACT-employer-sponsor) adds `sponsorOpportunity`,
     * the same `sponsorCompanyOpportunity` transaction the person's
     * `POST /api/employer/opportunities/:opportunityId/sponsor` calls, and `sponsorEnabled`, the D-040
     * paid-placement pause switch (nothing is charged while paused). D-100000000
     * (AGENT-ACT-employer-talent-unlock) adds `unlockTalent`, the same
     * `resolveEmployerTalentRef` + `spendEmployerUnlockCredit` transaction and one-time seeker
     * notification the person's `POST /api/employer/talent/:displayRef/unlock` calls.
     * D-200000000000 (AGENT-ACT-employer-unlock-credits) adds `purchaseUnlockCredits`, the same
     * `startEmployerUnlockCreditCheckout` helper the person's `POST /api/employer/unlock-credits/purchase`
     * calls (prepare/bind/review/reconcile store functions, Razorpay order when configured and the
     * operational activity record). Optional so an older caller answers 503 until wired.
     * A missing database is a store failure (503), never a false empty answer.
     */
    employerTools: {
      account: async (userId: number) => {
        await requireDb();
        return getEmployerAccount(userId);
      },
      openAccount: async (userId: number, companyName: string, billingEmail: string) => {
        await requireDb();
        return ensureEmployerAccount(userId, companyName, billingEmail);
      },
      primaryEmail: async (userId: number) => getUserEmailById(userId),
      talent: async (userId: number, input: { query?: string; location?: string }) => {
        await requireDb();
        return listAnonymizedSeekerProfiles(userId, input);
      },
      opportunities: async (userId: number) => {
        await requireDb();
        return listEmployerOpportunities(userId);
      },
      spendHistory: async (userId: number) => {
        await requireDb();
        return listEmployerSpendHistory(userId);
      },
      isEmployer: (userId: number) => isEmployer(userId),
      publishOpportunity: async (userId: number, input: AgentEmployerOpportunityPostInput) => {
        await requireDb();
        return publishEmployerOpportunity(userId, input);
      },
      sponsorOpportunity: async (userId: number, opportunityId: number, input: { tier: "featured" | "spotlight"; idempotencyKey: string }) => {
        await requireDb();
        return sponsorCompanyOpportunity(userId, opportunityId, input);
      },
      sponsorEnabled: () => employerSponsorshipEnabled(),
      talentProfile: async (userId: number, displayRef: string) => {
        await requireDb();
        const seekerUserId = await resolveEmployerTalentRef(userId, displayRef);
        if (seekerUserId === undefined) return undefined;
        const profile = await getUnlockedProfile(userId, seekerUserId);
        if (!profile) return { locked: true };
        return { profile };
      },
      talentIntro: async (userId: number, displayRef: string) => {
        await requireDb();
        const seekerUserId = await resolveEmployerTalentRef(userId, displayRef);
        if (seekerUserId === undefined) return { status: "not_found" as const };
        const result = await requestEmployerTalentIntro(userId, seekerUserId);
        if (!result.ok) return { status: "requires_unlock" as const };
        if (!result.created) return { status: "existing" as const };
        await createNotification(seekerUserId, "referral", "An employer requested an introduction", "An employer on skipwait.me requested an introduction. You choose whether to respond.");
        return { status: "created" as const };
      },
      unlockTalent: async (userId: number, displayRef: string) => {
        await requireDb();
        const seekerUserId = await resolveEmployerTalentRef(userId, displayRef);
        if (seekerUserId === undefined) return { ok: false as const, reason: "not_found" as const };
        const result = await spendEmployerUnlockCredit(userId, seekerUserId);
        if (!result.ok) return { ok: false as const, reason: result.reason, credits: result.credits };
        if (!result.alreadyUnlocked) {
          await createNotification(seekerUserId, "referral", "An employer unlocked your profile", "An employer on skipwait.me unlocked your anonymized profile. You stay in control of contact requests.");
        }
        return { ok: true as const, remaining: result.remaining, alreadyUnlocked: result.alreadyUnlocked === true };
      },
      purchaseUnlockCredits: async (userId: number, input: { pack: "starter" | "growth" | "scale"; idempotencyKey: string }) => {
        await requireDb();
        return startEmployerUnlockCreditCheckout(
          {
            prepareUnlockCreditCheckout,
            bindUnlockCreditProviderOrder,
            markUnlockCheckoutRequiresReview,
            findRazorpayOrdersByReceipt,
            createRazorpayUnlockOrder: razorpayConfigured() ? razorpayOrderInPaise : undefined,
            unlockCreditPacks: UNLOCK_CREDIT_PACKS,
            recordActivity: recordOperationalActivity,
          },
          { userId, pack: input.pack, idempotencyKey: input.idempotencyKey },
        );
      },
    },
    /**
     * D-443 (2), D-2000000000 (AGENT-ACT-employer-ats-connections): the grant owner's own employer ATS
     * connections through the same `createAtsEmployerSubmitService()` connection methods the person's
     * `/api/employer/ats/connections` routes call (`listConnections`, `connect`, `disconnect`), always
     * on the grant owner's own user id; the company, approved-account, verified-work-email, scope,
     * consent and vault rules stay single-sourced in the service.
     */
    employerAts: {
      enabled: () => ATS_EMPLOYER_SUBMIT_ENABLED,
      listConnections: (actor: AtsActor) => requireAtsService().listConnections(actor),
      connect: (actor: AtsActor, body: unknown) => requireAtsService().connect(actor, body),
      disconnect: (actor: AtsActor, connectionId: number) => requireAtsService().disconnect(actor, connectionId),
    },
    /**
     * D-443 (2), AGENT-ACT-trust-score: the person's own private score summary through
     * `createTwoSidedScoringService().getScoreSummary`, the same service the person's
     * `/api/trust/score-summary` route calls, always on the grant owner's user id.
     */
    trustScore: {
      getScoreSummary: (userId: number) => createTwoSidedScoringService().getScoreSummary(userId),
    },
    trustScoreEnabled: () => TRUST_SCORING_ENABLED,
    /**
     * D-443 (2), D-760000 (AGENT-ACT-request-readiness-tag): the grant owner's anonymized pre-accept
     * readiness projection through `createTwoSidedScoringService().getPreAcceptReadiness`, the same
     * service and `getUnclaimedCompanyReferralPreview` authorization the person's
     * `/api/company-referrals/:requestId/readiness-tag` route calls, always on the grant owner's own
     * user id.
     */
    readinessTag: {
      load: (userId: number, requestId: number) => createTwoSidedScoringService().getPreAcceptReadiness(userId, requestId),
    },
    /**
     * D-443 (2), D-1007 (AGENT-ACT-best-bets): the grant owner's own deterministic best bets
     * (`getBestBets`), the same ranked list and strict response the person's /api/best-bets route
     * returns, always on the grant owner's user id; the ranking and profile rules stay single-sourced.
     */
    bestBets: {
      enabled: () => BEST_BETS_ENABLED,
      load: (userId: number) => getBestBets(userId),
    },
    /**
     * D-443 (2), AGENT-ACT-company-response-time: the grant owner's own company answer-time line
     * through the same `readCompanyResponseTimeForUser` helper and process source the person's
     * `GET /api/company-response-time` route uses, always on the grant owner's user id; the query
     * schema, listed-company lookup, owned-request check and strict response stay single-sourced.
     */
    companyResponseTime: {
      enabled: () => COMPANY_RESPONSE_TIME_ENABLED,
      read: (userId: number, query: unknown) => readCompanyResponseTimeForUser(userId, query),
    },
    /**
     * D-443 (2), D-1097 (AGENT-ACT-subscription-cancel): the person's own job-seeker plan
     * renewal through the same `getUserSubscription`, `scheduleChargebeeSubscriptionCancellation`
     * and `markSubscriptionNonRenewing` the person's `POST /api/chargebee/subscription-cancel`
     * route calls, always on the grant owner's user id; the active-plan, once-only and Chargebee
     * rules stay single-sourced.
     */
    subscription: {
      get: (userId: number) => getUserSubscription(userId, "job_seeker"),
      cancel: (subscriptionId: string) => {
        const runtime = resolveChargebeeRuntime(undefined);
        return scheduleChargebeeSubscriptionCancellation({ subscriptionId, site: runtime.site, apiKey: runtime.apiKey });
      },
      markNonRenewing: (userId: number, subscriptionId: string, currentTermEnd?: Date) =>
        markSubscriptionNonRenewing(userId, "job_seeker", subscriptionId, currentTermEnd),
    },
    /**
     * D-443 (2), AGENT-ACT-supply-rewards: the person's own referral-reward summary
     * (`getSupplyRewardSummary`) and `SUPPLY_REWARD_V2_ENABLED` switch, the same
     * store and switch the person's `/api/supply-rewards/me` route uses, always on
     * the grant owner's user id; the aggregate-only schema and reward rules stay
     * single-sourced.
     */
    supplyRewards: {
      enabled: () => SUPPLY_REWARD_V2_ENABLED,
      summary: (userId: number) => getSupplyRewardSummary(userId),
    },
    /**
     * D-443 (2), AGENT-ACT-landed-journey (D-885): the person's own landed
     * thank-you store, always on the grant owner's user id; ownership,
     * hired-only, 600-character, wall and deliver-once rules stay single-sourced.
     */
    landedJourney: {
      record: (userId, input) => recordLandedJourney(userId, input),
    },
    /**
     * D-443 (2), D-889 (AGENT-ACT-referral-proof): the person's own referral proof
     * store (`createReferralProofStore`), always on the grant owner's user id; the
     * two-sided consent, 90-day expiry, one-live-link, idempotent replay and
     * immediate-revoke rules stay single-sourced.
     */
    referralProof: {
      list: async input => (await createReferralProofStore(await requireDb())).list(input),
      create: async input => (await createReferralProofStore(await requireDb())).create(input),
      consent: async input => (await createReferralProofStore(await requireDb())).consent(input),
      revoke: async input => (await createReferralProofStore(await requireDb())).revoke(input),
    },
    /**
     * D-443 (2), D-911 (AGENT-ACT-account-preferences): the person's own account
     * preferences (`getAccountPreferences`, `saveAccountPreferences`,
     * `getAccountLanguage`, `saveAccountLanguage`), always on the grant owner's
     * user id; the `parsePreferencesPatch` validation, clear and language rules
     * stay single-sourced.
     */
    preferences: {
      get: (userId: number) => getAccountPreferences(userId),
      save: (userId: number, patch) => saveAccountPreferences(userId, patch),
      getLanguage: (userId: number) => getAccountLanguage(userId),
      saveLanguage: (userId: number, code) => saveAccountLanguage(userId, code),
    },
    /**
     * D-443 (2), D-1379 (AGENT-ACT-push-notifications): the grant owner's own device push
     * settings through the same push store and contracts the person's /api/push/* routes use
     * (`listPushSubscriptionSummaries`, `updatePushPreferences`, `getSafePushPreview`), always on
     * a grant-bound actor resolved from the grant owner's user id and the grant's own id. The
     * canonical-person/suspended checks, `expectedGeneration` concurrency and `operationId`
     * idempotency stay single-sourced; `enabled` follows WEB_PUSH_ENABLED.
     */
    pushNotifications: {
      enabled: () => WEB_PUSH_ENABLED,
      list: async (userId: number, grantId: number) => {
        const db = await requireDb();
        const actor = await resolvePushGrantActor(db, { userId, grantId });
        return listPushSubscriptionSummaries(db, actor);
      },
      updatePreferences: async (userId: number, grantId: number, input) => {
        const db = await requireDb();
        const config = await readPushConfig();
        if (config.state !== "ready") throw new PushStoreError("unavailable", "Notifications are unavailable right now");
        const actor = await resolvePushGrantActor(db, { userId, grantId });
        return updatePushPreferences(db, { actor, input, now: new Date() });
      },
      preview: async (userId: number, grantId: number, input) => {
        const db = await requireDb();
        const config = await readPushConfig();
        const actor = await resolvePushGrantActor(db, { userId, grantId });
        return getSafePushPreview(db, { actor, subscriptionId: input.subscriptionId, generation: input.generation, config, now: new Date() });
      },
      remove: async (userId: number, grantId: number, subscriptionId: string, input) => {
        const db = await requireDb();
        const actor = await resolvePushGrantActor(db, { userId, grantId });
        return deletePushSubscription(db, { actor, subscriptionId, input, now: new Date() });
      },
    },
    /**
     * D-443 (2), D-929 (AGENT-ACT-developer-apps): the person's own developer-app
     * store (`listDeveloperApps`, `createDeveloperApp`, `getDeveloperApp`,
     * `updateDeveloperAppWebhook`, `submitDeveloperAppForReview`), always on the
     * grant owner's user id; the same validation, ownership, plan gate and status
     * rules the person's /developer-console routes apply stay single-sourced.
     */
    developerApps: {
      list: (userId: number) => listDeveloperApps(userId),
      create: (userId, input) => createDeveloperApp(userId, input),
      get: (userId: number, appId: number) => getDeveloperApp(userId, appId),
      updateWebhook: (userId: number, appId: number, input) => updateDeveloperAppWebhook(userId, appId, input),
      submit: (userId: number, appId: number) => submitDeveloperAppForReview(userId, appId),
    },
    /**
     * D-443 (2), D-2311 (AGENT-ACT-connected-assistants): the person's own connected assistants,
     * personal API tokens and assistant activity (`listAssistantConnections`, `disconnectAssistant`,
     * `listAssistantTokens`, `revokeAssistantToken`, `listAssistantActivity`), always on the grant
     * owner's user id; the same owner-scoped 404 sentences and response shapes the person's
     * /assistants routes use stay single-sourced.
     */
    assistants: {
      listConnections: (userId: number) => listAssistantConnections(userId),
      disconnect: (userId: number, connectionId: number) => disconnectAssistant(userId, connectionId),
      listTokens: (userId: number) => listAssistantTokens(userId),
      revokeToken: (userId: number, tokenId: number) => revokeAssistantToken(userId, tokenId),
      listActivity: (userId: number) => listAssistantActivity(userId),
    },
    /**
     * D-443 (2), AGENT-ACT-assistants-access (D-630000): the grant owner's own assistant access
     * readout (`getAssistantAccess`), always on the grant owner's user id; the same store and
     * readout shape the person's GET /api/assistants/access route and /assistants page use.
     */
    assistantsAccess: {
      load: (userId: number) => getAssistantAccess(userId),
    },
    /**
     * D-443 (2), AGENT-ACT-account-sessions: the grant owner's own active hosted
     * sessions (`list` and `revoke` from the shared account-session helpers),
     * always on the grant owner's user id; the ownership check, pending-proof
     * cancellation, provider revoke and `account.session_revoked` audit record
     * stay single-sourced with the person's Settings -> Account routes.
     */
    accountSessions,
    /**
     * SKIPPY-6 / D-060: one in-app notice, and at most one email a day with a
     * direct link to the approval. The daily check reads before this call's own
     * notice is written, so a notice never counts itself.
     */
    notifySendRequest: async (input) => {
      const db = await requireDb();
      const since = new Date(Date.now() - DAY_MS);
      const [recent] = await db.select({ id: notifications.id }).from(notifications)
        .where(and(eq(notifications.userId, input.userId), eq(notifications.kind, "agent_send_request"), gte(notifications.createdAt, since)))
        .limit(1);
      const eventKey = `agent-send-request:${input.approvalId}`;
      await db.insert(notifications).values({
        userId: input.userId,
        category: "status",
        kind: "agent_send_request",
        title: `${input.agentName} asked you to approve a referral`,
        body: `${input.agentName} prepared a referral request for ${input.companyName}. Nothing is sent until you approve it.`,
        eventKey,
        refId: input.approvalId,
      }).onDuplicateKeyUpdate({ set: { eventKey } });
      if (recent) return;
      const [user] = await db.select({ email: users.email }).from(users).where(eq(users.id, input.userId)).limit(1);
      const to = user?.email?.trim();
      if (!to) return;
      const url = `${input.origin}/approve`;
      await sendTransactionalEmail({
        to,
        subject: `${input.agentName} asked you to approve a referral`,
        text: [
          `${input.agentName} prepared a referral request for ${input.companyName}.`,
          "Nothing is sent and no referral is used until you approve it.",
          "",
          `Review and approve: ${url}`,
        ].join("\n"),
      });
    },
  };
}
