import { setRetryAfter } from "./retryAfter";
import { parseSignupAttributionRange, type SignupAttributionSplit } from "../shared/signupAttribution";
import { ASK_RECONFIRM_ENABLED, askReconfirmBodySchema, askReconfirmParamsSchema, askReconfirmResponseSchema } from "../shared/askReconfirm";
import { ASK_RECONFIRM_ERROR } from "../shared/moneyCopy";
import { PASS_REOPENED_EMAIL_LINE } from "../shared/alertCopy";
import { AskReconfirmError, DuplicatePostRequestError, PostRulesAnswersInvalidError, PostRulesAnswersRequiredError, PostRulesChangedError, VouchAnswerConflict, countWaitingPoolRequestsForReferrer as defaultCountWaitingPoolRequestsForReferrer, reconfirmWaitingAsk } from "./db";
import { parseVouchBasis, VOUCH_REQUIRED_ERROR, type VouchBasis } from "../shared/referralVouch";
import { POOL_NUDGES_ENABLED } from "../shared/poolNudges";
import { JOIN_COVERAGE_NOTICE_ENABLED, joinCoverageNotice } from "../shared/joinCoverageNotice";
import { REQUEST_INBOX_LINK_ENABLED, publicScreenName, screenNameInputSchema, screenNameRefusalFor, type PublicReferralLinkPayload } from "../shared/requestInboxLink";
import { ScreenNameRefusedError, screenNameRefusalStatus } from "./referrerScreenName";
import { publicOutboundOrigin } from "./_core/authPostGuard";
import { dispatchReferralReviewDeliveries } from "./referralReviewDispatch";
import type { jobs, User } from "../drizzle/schema";
import { isPrivateReferralJob, omitPrivateReferralFields } from "./privateReferralJob";
import { buildClaimedAskDetailView, claimResponseView } from "./referrerAskView";
import { isOpenAskAttachment, referrerReviewAskSummarySchema, referrerReviewRulesSchema, toLockedAskAttachment, type ReferrerReviewAskSummary, type ReferrerReviewRules } from "../shared/referrerAskView";
import { emailStepsEnabled as defaultEmailStepsEnabled } from "./referrerAskView";
import { captureServerError } from "./sentry";
import { isAskRefusal } from "./askRefusals";
import { openReferralsViewerAvailable as defaultOpenReferralsViewerAvailable } from "./openToReferralsReferrerService";
import { referrerSearchViewerAvailable as defaultReferrerSearchViewerAvailable } from "./referrerSearch";
import { ERASURE_COMPLETION_ENABLED, PrivacyReviewConflictError, SELF_SERVE_DELETE_CONFIRMATION, privacyDeclineRequestSchema, privacyReviewResponseSchema, selfServeDeletionRequestSchema, selfServeErasureResultSchema, type PrivacyReviewRequest } from "../shared/privacyErasure";
import { ErasureRefusedError, completePrivacyErasure, type ErasureRunResult } from "./privacyErasure";
import { selfServeDeleteAccountWithDb, type SelfServeDeletionOutcome } from "./selfServeErasure";
import { isPaymentReviewRefusal } from "./paymentRefundReview";
import { paymentReviewRequestSchema, type PaymentReviewDecision, type PaymentReviewOutcome } from "../shared/paymentReview";
import { normalizeReferenceId, REFERENCE_ID_ERROR } from "../shared/referenceId";
import { OTP_RESEND_COOLDOWN_SECONDS, OtpLockedError } from "./otpPolicy";
import { isPassReasonCode, passReasonSeekerLabel } from "../shared/passReasons";
import { randomUUID } from "node:crypto";
import { resolveTrustedClientIp } from "./_core/trustedClientIp";
import { markTiming, timingMarksFor, type TimingMark } from "./_core/apiTiming";
import { requestIp } from "./_core/passwordLimits";
import { answerCodeLimit } from "./_core/otpCheckAnswer";
import type { OtpVerifyResult } from "./workEmailOtp";
import { createDecipheriv } from "node:crypto";
import express, { type Express, type Request, type Response as ExpressResponse } from "express";
import { DocumentValidationError, preparePrivateDocument, UPLOAD_ACTIVE_CONTENT_CHECK, validatePrivateDocument } from "./documentValidation";
import { getLastReconcileError, getLastReconcileResults, isSchemaReconciled, reconcileSchema } from "./schemaReconcile";
import { publicAskRef } from "./askRef";
import { seekersWithOpenRequestsAtCompany, getOrCreateReferralShareCard, getOwnedResumeAttachmentForPitch, getPrivateReferrerImpactSummary, getPublicReferralShareCard, getReferralShareCardState, listMyPaymentReceipts, listSeekerAlerts, createSeekerAlert, setSeekerAlertPaused, deleteSeekerAlert, revokeReferralShareCard, listCreditLedger, getMyProfile, getReferrerPreferences, getReferrerHome, listReferrerThankYous } from "./db";
import type { CreateCompanyReferralInput, ReferrerImpactSummary } from "./db";
import { draftSmartReferralPitch } from "./ai";
import { sendReferrerReviewEmail } from "./referrerReviewEmail";
import { createReferrerSlackDeliverySender, isValidSlackIncomingWebhookUrl, sendReferrerSlackDelivery } from "./referrerSlackDelivery";
import { sendSlotOpenedAlertEmail } from "./slotOpenedAlertEmail";
import sharp from "sharp";
import { getAskShelfLifeEndsAtMs, isReferralProgressUpdateStatus, REFERRED_DEADLINE_ENABLED, type ReferralProgressUpdateStatus, type ReferralStatus } from "../shared/referral";
import { BlockCheckUnavailableError, getBlockedRequestIds as defaultBlockedRequestIds } from "./blocksRoutes";
import { attachCompanyIdentities, getCompanyDirectoryEntry as defaultCompanyDirectoryEntry, notifySeekerAlertsForCompanyDomain, resolveCompanyIdentities, type CompanyIdentityLookup } from "./companyDirectory";
import { askJobFunctionInputSchema, withParsedJobFunction, type JobFunction } from "../shared/jobFunctions";
import { companyCapReachedSchema, type OpenAskSlots } from "../shared/openAskSlots";
import { askWorkItemIdsSchema, dedupeAskWorkItemIds } from "../shared/askWorkItems";
import { AskPriceChangedError, CompanyCapReachedError, CoverageOpenedUpError, OpenAskSlotCapError, PlanLimitError, ReferralPricingUnavailableError } from "./planGates";
import { InsufficientCreditsError } from "./creditLedger";
import { acceptedAskCostSchema, bandedAskQuoteSchema, type AcceptedAskCost, type BandedAskQuote } from "../shared/acceptedAskCost";
import { companyReferralRequestBodySchema, vouchEvidenceSendSchema } from "../shared/companyReferralRequest";
import { VOUCH_EVIDENCE_ENABLED } from "../shared/vouchEvidence";
import { VouchEvidenceStoreError } from "./vouchEvidenceStore";
import { REFERRAL_PACKET_ENABLED } from "../shared/referralPacket";
import { hasReferralContactInput, referralContactErrors } from "../shared/referrerAskView";
import { DISCOVERED_REQUEST_ENABLED, companySlugFromDomain } from "../shared/companies";
import { addDiscoveredCompany, DiscoveredCompanyAddError } from "./discoveredCompanyAdd";
import { bandedSalesEnabled } from "./billingSettings";
import { previewBandedAskCost as defaultBandedAskQuote, getSupplyRewardSummary as defaultSupplyRewardSummary, getDb, isWorkEmailDomain, resolveAskJobContext } from "./db";
import { readCurrentReferrerEmploymentTx } from "./referrerEmploymentAccess";
import type { ContinuityTx } from "./identityEmailOwnership";
import { REFERRER_EMPLOYMENT_CHANGE_ENABLED } from "../shared/referrerContinuity";
import { SUPPLY_REWARD_V2_ENABLED, supplyRewardSummarySchema, type SupplyRewardSummary } from "../shared/supplyReward";
import { BlockedPersonalLinkError } from "./blockedPairs";
import { OwnEmployerError } from "./ownEmployerGuard";
import { ownEmployerRefusalSchema } from "../shared/ownEmployer";
import { creditLedgerQuerySchema, creditLedgerResponseSchema, type CreditLedgerEntry } from "../shared/creditLedger";
import type { ReferrerAccessResponse } from "../shared/referrerAccess";
import { REFERRER_GATE_IDENTITY_LOCAL, REFERRER_SESSION_LOCAL, REFERRER_SESSION_UNAVAILABLE_LOCAL } from "./referrerSessionGate";
import { resolveAskNote } from "../shared/askNote";
import { landedJourneyRequestSchema, type LandedJourneyRequest, type LandedJourneyState, type ReferrerThankYouWall } from "../shared/landedJourney";
import { isOpportunityExpired, myOpportunitiesResponseSchema, opportunityAskSelectionSchema, OPPORTUNITY_TTL_MS } from "../shared/companyOpportunities";
import { gateUnavailableBody, workEmailCodeRequiredBody } from "../shared/referrerStepUp";
import type { OpportunityAskRules } from "../shared/opportunityAskRules";
import {
  checkOpportunityAskRules,
  lastPosterOpportunityAskRules as storeLastPosterOpportunityAskRules,
  listOpportunityAskRules as storeListOpportunityAskRules,
  savePublishedOpportunityAskRules as storeSavePublishedOpportunityAskRules,
  updatePosterOpportunityAskRules as storeUpdatePosterOpportunityAskRules,
  withOpportunityAskRules,
  type UpdatePosterAskRulesResult,
} from "./opportunityAskRulesStore";
import type { AskInviteMine } from "../shared/askInvites";
import { registerAdminActivityRoutes, type ActivityListInput, type AdminActivityDeps } from "./adminActivity";
import { flagMoneyRequestMessages, isGuardedMoneyRequest } from "./chatMoneyGuard";
import { registerAdminSupportRoutes } from "./adminSupportRoutes";

type Account = Pick<User, "id" | "openId"> & Partial<Pick<User, "role" | "canonicalPersonId">>;
type EmailAddress = { emailAddress: string; verification?: { status?: string } | null };
type Identity = { account: Account; primaryEmail?: EmailAddress | null; emailAddresses?: EmailAddress[] };
type Attachment = { id: number; fileName: string; mimeType: string; fileSize: number; fileKey?: string };
type ResumeUploadSession = {
  id: string; fileName: string; mimeType: string; expectedSize: number; receivedSize: number; nextChunkIndex: number;
  status: "active" | "finalizing" | "completed" | "failed"; attachmentId: number | null;
  chunks: Array<{ chunkIndex: number; storageKey: string; byteSize: number }>;
};
type PrivateNotification = { id: number; category: "referral" | "message" | "status" | "system"; title: string; body: string; readAt: Date | null; createdAt: Date; kind?: string | null; refId?: number | null; requestWithdrawn?: boolean };

export type PrivateReferralRouteDeps = {
  resolveIdentity: (req: Request) => Promise<Identity | undefined>;
  dataUrlToBuffer: (dataUrl: string) => Buffer;
  uploadActiveContentCheck?: boolean;
  sanitizeDocumentName: (fileName: string) => string;
  storagePut: (key: string, data: Buffer, mimeType: string) => Promise<{ key: string }>;
  storageGetSignedUrl: (key: string) => Promise<string>;
  // Direct server-side chunk read for upload reassembly. Preferred over
  // fetching the signed URL: the DB fallback resolves to a relative
  // /api/documents/by-key route that server-side fetch cannot parse (and
  // staging keys are not yet authorized on that route anyway). Optional so
  // existing injected-dependency callers keep working via the fetch fallback.
  storageGetBytes?: (key: string) => Promise<Buffer | Uint8Array | undefined>;
  createReferralAttachment: (ownerId: number, input: { fileName: string; fileKey: string; mimeType: string; fileSize: number }) => Promise<Attachment>;
  getAccessibleReferralAttachment: (userId: number, attachmentId: number) => Promise<(Attachment & { ownerId: number; referrerId?: number | null; referralRequestId?: number | null }) | undefined>;
  createResumeUploadSession?: (ownerId: number, input: { sessionId?: string; fileName: string; mimeType: string; expectedSize: number }) => Promise<{ id: string }>;
  getResumeUploadSession?: (ownerId: number, sessionId: string) => Promise<ResumeUploadSession | undefined>;
  appendResumeUploadChunk?: (ownerId: number, input: { sessionId: string; chunkIndex: number; storageKey: string; byteSize: number }) => Promise<{ nextChunkIndex: number; receivedSize: number; alreadyStored: boolean }>;
  claimResumeUploadFinalization?: (ownerId: number, sessionId: string, finalizationOwner: string) => Promise<{ outcome: "missing" | "claimed" | "finalizing" | "completed"; session?: { attachmentId: number | null } }>;
  clearUnattachedResumeUploads?: (ownerId: number) => Promise<{ cleared: number; fileKeys: string[] }>;
  /** ASK-resume-remove (D-1263): owner-scoped delete of one attachment row; returns its storage key and ask. */
  removeOwnedReferralAttachment?: (ownerId: number, attachmentId: number) => Promise<{ fileKey: string; referralRequestId?: number | null } | undefined>;
  /** ASK-resume-remove (D-1263): removes one stored object; a failure is logged and the row stays removed. */
  storageDelete?: (key: string) => Promise<void>;
  completeResumeUploadSession?: (ownerId: number, sessionId: string, finalizationOwner: string, input: { fileName: string; fileKey: string; mimeType: string; fileSize: number }) => Promise<Attachment>;
  saveVerifiedWorkEmail: (userId: number, email: string) => Promise<{ workEmailDomain?: string | null } | undefined>;
  getVerifiedWorkEmailAccess?: (userId: number) => Promise<{ workEmailDomain: string; reverifyRequired?: boolean } | undefined>;
  /** BUG-3154: whether a verified work-email domain can use Open to referrals; absent means the real check. */
  openReferralsViewerAvailable?: (workEmailDomain: string) => Promise<boolean>;
  /** BUG-3347: whether this signed-in referrer can use candidate search; absent means the real viewer gate. */
  referrerSearchViewerAvailable?: (userId: number) => Promise<boolean>;
  getMyProfile?: typeof getMyProfile;
  getReferrerPreferences?: typeof getReferrerPreferences;
  /** The monthly capacity read model that GET /api/referrer/home serves (FIRSTVISIT-referrer-settings-truth). */
  getReferrerHome?: (userId: number) => ReturnType<typeof getReferrerHome>;
  getPrivateReferrerImpactSummary?: (userId: number) => Promise<{ reviewed: number; approved: number; introductions: number; interviews: number; offers: number }>;
  getReferrerImpactSummary?: (userId: number) => Promise<ReferrerImpactSummary>;
  getOwnedResumeAttachmentForPitch?: (userId: number, attachmentId: number) => Promise<{ id: number; fileKey: string; mimeType: string }>;
  draftSmartReferralPitch?: typeof draftSmartReferralPitch;
  getOrCreateReferralShareCard?: (userId: number, requestId: number) => Promise<{ shareToken: string; companyDomain: string; status: ReferralStatus; isActive: boolean; created?: boolean }>;
  getReferralShareCardState?: (userId: number, requestId: number) => Promise<{ active: boolean; shareToken: string | null }>;
  revokeReferralShareCard?: (userId: number, requestId: number) => Promise<{ revoked: boolean }>;
  getPublicReferralShareCard?: (shareToken: string) => Promise<{ companyDomain: string; status: ReferralStatus; inviteCode?: string | null } | undefined>;
  getCompanyDirectoryEntry?: (slug: string) => Promise<{ name: string; domains: string[] } | undefined>;
  createCompanyReferralRequest: (userId: number, input: CreateCompanyReferralInput) => Promise<{ requestId: number; companyDomain: string; jobFunction?: string | null; notifiedEmployees: number; coverageStatus?: "covered" | "waiting_for_company_coverage"; remainingTokens?: number; coverageInviteCode?: string; creditSummary?: unknown; slots?: OpenAskSlots; fastTrack?: boolean; fromPost?: boolean; firstLook?: boolean; sandbox?: boolean; chargedCost?: AcceptedAskCost; replayed?: boolean; lifetimeRequestCount?: number }>;
  discoveredRequestEnabled?: () => boolean;
  addDiscoveredCompany?: typeof addDiscoveredCompany;
  getOrCreateReferrerFastTrackLink?: (userId: number) => Promise<{ linkCode: string; vanityAlias: string; companyDomain: string; isActive: boolean }>;
  getPublicReferrerFastTrackLink?: (linkCode: string) => Promise<PublicReferralLinkPayload | undefined>;
  getPublicReferrerFastTrackVanityLink?: (companySlug: string, vanityAlias: string) => Promise<PublicReferralLinkPayload | undefined>;
  deactivateReferrerFastTrackLink?: (userId: number) => Promise<{ deactivated: boolean }>;
  /** D-089.server (§4.3): set the link's screen name; refusals throw ScreenNameRefusedError. */
  setReferrerScreenName?: (userId: number, input: { screenName: string }) => Promise<{ vanityAlias: string; renamed: boolean }>;
  /** D-089.server (§4.5): turn a paused link back on with a fresh code and the same alias. */
  resumeReferrerFastTrackLink?: (userId: number) => Promise<{ linkCode: string; vanityAlias: string; companyDomain: string; isActive: boolean; resumed: boolean }>;
  openCompanyReferralAvailability?: (userId: number, input: { slotCount?: number }) => Promise<{ companyDomain: string; requestedSlotCount: number; allocatedRequestIds: number[]; allocatedCount: number }>;
  getSlotOpenedAlertRecipients?: (referrerId: number, requestIds: number[]) => Promise<Array<{ requestId: number; jobSeekerId: number; email: string | null; companyDomain: string }>>;
  sendSlotOpenedAlertEmail?: (input: { to: string; companyDomain: string; requestsUrl: string }) => Promise<{ sent: boolean; reason: string }>;
  getPublicReferralImpact?: () => Promise<{ acceptedReferrals: number }>;
  fulfillCompanyCoverageInvitation?: (joinerUserId: number, input: { inviteCode: string; workEmailDomain: string }) => Promise<{ rewarded: boolean; tokenCount?: number }>;
  listCompanyReferralInbox: (userId: number) => Promise<unknown[]>;
  listCompanyReferralInboxByState?: (userId: number, state: "new" | "saved" | "completed") => Promise<unknown[]>;
  /**
   * Batched block check for referral lists and thread guards. Returns the
   * subset of request ids blocked with the viewer (either direction).
   * Unavailable by contract: a check failure means the decision cannot be
   * established, so the surface answers a truthful unavailable response.
   */
  getBlockedReferralRequestIds?: (userId: number, requestIds: number[]) => Promise<Set<number>>;
  getUnclaimedCompanyReferralPreview?: (userId: number, requestId: number) => Promise<({ attachments: Attachment[] } & Record<string, unknown>) | undefined>;
  listJobSeekerCompanyReferrals?: (userId: number) => Promise<unknown[]>;
  reconfirmWaitingAsk?: typeof reconfirmWaitingAsk;
  /** Safe BYOR status projection only; omitted while the server feature flag is off. */
  listAskInvitesForRequests?: (userId: number, requestIds: number[]) => Promise<Map<number, AskInviteMine>>;
  /** REFER-coverage-invite-sender (D-1004): the caller's own active company-coverage invite codes, keyed by request id. */
  listCoverageInviteCodesForRequests?: (userId: number, requestIds: number[]) => Promise<Map<number, string>>;
  hasEverCreatedReferralRequest?: (userId: number) => Promise<boolean>;
  hasEverReviewedReferral?: (userId: number) => Promise<boolean>;
  listMyPaymentReceipts?: (userId: number, role?: "job_seeker" | "referrer") => Promise<unknown[]>;
  listSeekerAlerts?: (userId: number) => Promise<unknown[]>;
  createSeekerAlert?: (userId: number, input: { companyDomain?: unknown }) => Promise<unknown>;
  setSeekerAlertPaused?: (userId: number, alertId: number, paused: boolean) => Promise<unknown>;
  deleteSeekerAlert?: (userId: number, alertId: number) => Promise<{ deleted: boolean; id: number }>;
  notifySeekerAlertsForCompany?: (companyDomain: string) => Promise<{ notified: number }>;
  /** JOIN-coverage-notice: who has an open request waiting at a company (server/db.ts). */
  seekersWithOpenRequestsAtCompany?: (companyDomain: string, excludeUserId?: number) => Promise<Array<{ userId: number; email: string | null }>>;
  /** Directory name/initials for row company domains (server/companyDirectory.ts). */
  resolveCompanyIdentities?: CompanyIdentityLookup;
  reconcileExpiredPendingReferrals?: (userId: number, nowMs?: number) => Promise<{ expiredRequestIds: number[] }>;
  /** The caller's own open-ask slots against the plan cap (shared/openAskSlots.ts). */
  getOpenAskSlots?: (userId: number, nowMs?: number) => Promise<OpenAskSlots>;
  /** D-174-pool-nudges: requests waiting in the pool at the caller's own verified company (a count only). */
  countWaitingPoolRequestsForReferrer?: (userId: number) => Promise<number>;
  saveCompanyReferralRequest?: (userId: number, requestId: number, saved: boolean) => Promise<{ requestId: number; saved: boolean }>;
  withdrawCompanyReferralRequest?: (userId: number, requestId: number) => Promise<{ withdrawn: boolean; requestId: number; status: string; creditSummary: unknown; creditRefunded?: boolean }>;
  claimCompanyReferralRequest: (userId: number, requestId: number) => Promise<{ requestId: number; claimed: boolean; jobSeekerId?: number; companyDomain?: string; revision?: number; replayed?: boolean }>;
  extendReferredDeadlineTx: (userId: number, requestId: number, nowMs: number) => Promise<{ extended: boolean; replayed?: boolean }>;
  stepBackFromReferral: (userId: number, requestId: number, nowMs: number) => Promise<{ lapsed: boolean; reason?: string }>;
  confirmReferredBySeeker: (userId: number, requestId: number, nowMs: number) => Promise<{ confirmed: boolean; replayed?: boolean }>;
  /** D-038-reconcile R-2: part B's three actions answer 409 until an independent review passes it. */
  referredDeadlineEnabled?: boolean;
  lapseReferredTx: (tx: any, requestId: number, nowMs: number) => Promise<{ lapsed: boolean; reason?: string }>;
  getClaimedCompanyReferralDetail: (userId: number, requestId: number) => Promise<({ attachments: Attachment[] } & Record<string, unknown>) | undefined>;
  /** REFER-claimed-review-passed-state (D-4250): this account's own pass row on a request; only whether it is still open. */
  getReferrerPassedRequestState?: (userId: number, requestId: number) => Promise<{ stillOpen: boolean } | undefined>;
  reviewReferralRequest?: (userId: number, input: { requestId: number; decision: "approved" | "declined"; message?: string; vouchBasis?: VouchBasis; declineRuleIndex?: number | null }) => Promise<{ status: string; revision?: number; replayed?: boolean; vouchBasis?: VouchBasis | null; jobSeekerId?: number; companyDomain?: string; declineMessage?: string; reopened?: boolean }>;
  oneClickReviewReferralRequest?: (userId: number, input: { requestId: number; decision: "approved" | "declined"; declineReason?: "role_not_a_fit" | "cannot_support" | "timing"; passReason?: string | null; reviewLinkToken?: string; vouchBasis?: VouchBasis; declineRuleIndex?: number | null }) => Promise<{ status: string; companyDomain: string; jobSeekerId?: number; declineReason?: string; declineMessage?: string; revision?: number; replayed?: boolean; reopened?: boolean; vouchBasis?: VouchBasis | null }>;
  countRecentMessagesBySender?: (userId: number, since: Date) => Promise<number>;
  listReferralLedger?: () => Promise<Array<{ id: number; ref: string; status: string; company: string; jobTitle: string; jobLocation: string | null; seekerEmail: string | null; referrerEmail: string | null; createdAt: Date | string; updatedAt: Date | string }>>;
  getUserEmailById?: (userId: number) => Promise<string | null>;
  createNotification?: (userId: number, category: "referral" | "message" | "status" | "system", title: string, body: string) => Promise<void>;
  sendEmail?: (input: { to: string; subject: string; html: string }) => Promise<{ sent: boolean; reason?: string }>;
  prepareReferrerReviewEmailNotifications?: (requestId: number) => Promise<Array<{ referrerId: number; email: string; linkToken: string; companyDomain: string; roleTitle?: string }>>;
  claimReferralReviewDelivery?: (requestId:number,referrerId:number,channel:"email"|"slack",leaseOwner:string)=>Promise<{id:number}|undefined>;
  completeReferralReviewDelivery?: (id:number,leaseOwner:string,result:{status:"sent"|"failed"|"unknown"|"suppressed";providerMessageId?:string;error?:string})=>Promise<{recorded:boolean}>;
  resolveReferrerReviewEmailLink?: (userId: number, linkToken: string) => Promise<{ requestId: number; decisionDueAt?: string | null; ask?: ReferrerReviewAskSummary; rules?: ReferrerReviewRules }>;
  /** FIRSTVISIT-seeker-email-steps (packet §2.4): default reads the one shared switch from the environment. */
  emailStepsEnabled?: () => boolean;
  consumeReferrerReviewEmailLink?: (userId: number, linkToken: string) => Promise<void>;
  sendReferrerReviewEmail?: (input: { to: string; companyDomain: string; reviewUrl: string; roleTitle?: string }) => Promise<{ sent: boolean; reason: string }>;
  saveReferrerSlackWebhook?: (userId: number, webhookUrl: string) => Promise<{ connected: boolean }>;
  getReferrerSlackWebhookStatus?: (userId: number) => Promise<{ connected: boolean; active?: boolean; updatedAt?: Date }>;
  deactivateReferrerSlackWebhook?: (userId: number) => Promise<{ deactivated: boolean }>;
  getActiveReferrerSlackWebhooks?: (referrerIds: number[]) => Promise<Array<{ referrerId: number; webhookUrl: string }>>;
  sendReferrerSlackDelivery?: (input: { to: string; companyDomain: string; reviewUrl: string }) => Promise<{ sent: boolean; reason: string }>;
  sendWorkEmailOtp?: (input: { email: string; ip?: string }) => Promise<{ sent: boolean; reason: string; retryAfterSeconds?: number }>;
  /** The typed check (P0-email-code-server, D-491 (3)); a yes/no answer still works and maps to ok or wrong. */
  verifyWorkEmailOtp?: (input: { email: string; code: string; ip?: string }) => Promise<boolean | OtpVerifyResult>;
  registerWorkEmailOtpFailure?: (input: { email: string; code: string }) => Promise<void>;
  issueWorkEmailEnrollmentReceipt?: (input: { email: string; userId: number }) => Promise<{ receipt: string; expiresAt: Date }>;
  completeWorkEmailOtpEnrollment?: (input: { receipt: string; email: string; userId: number; inviteCode?: string }) => Promise<{ workEmailDomain: string; reward: { rewarded: boolean; tokenCount?: number }; replayed: boolean }>;
  /** D-057 enrollment cutover (packet step 4): after activation the old endpoint cannot move a managed referrer. */
  employmentChangeEnabled?: () => boolean;
  readEmploymentChangeGate?: (userId: number) => Promise<{ managed: boolean; currentCompanyDomain: string | null } | undefined>;
  updateReferralProgress?: (userId: number, input: { requestId: number; status: ReferralProgressUpdateStatus; referenceId?: string | null }) => Promise<{ status: ReferralProgressUpdateStatus; changed: boolean; jobSeekerId?: number | null; companyDomain?: string | null; roleTitle?: string | null }>;
  getApprovedReferralProgressStatus?: (userId: number, requestId: number) => Promise<{ status: ReferralStatus; referenceId?: string | null }>;
  listReferralConversation?: (userId: number, requestId: number) => Promise<Array<{ id: number; body: string; createdAt: Date; isMine: boolean }>>;
  sendReferralConversationMessage?: (userId: number, requestId: number, body: string) => Promise<{ id: number }>;
  /** Kit landed journey write (queue row 20 slice C) — server/db.ts recordLandedJourney. */
  recordLandedJourney?: (userId: number, input: LandedJourneyRequest) => Promise<LandedJourneyState>;
  /** A referrer's private thank-you wall (queue row 20 slice D). */
  listReferrerThankYous?: (userId: number, limit?: number) => Promise<ReferrerThankYouWall>;
  listPublicCompanyOpportunities: () => Promise<unknown[]>;
  publishCompanyOpportunity: (userId: number, input: { kind: "hiring_now" | "walk_in"; roleTitle: string; targetRoleUrl?: string; location?: string; compensation?: string; walkInAt?: Date; walkInEndsAt?: Date; showPosterFirstName?: boolean }) => Promise<unknown>;
  /** The poster's own openings: owner list plus the renew/close controls (D-022). */
  listMyCompanyOpportunities?: (userId: number, nowMs?: number) => Promise<unknown[]>;
  renewCompanyOpportunity?: (userId: number, opportunityId: number, nowMs?: number) => Promise<{ id: number; renewed: true; expiresAt: Date } | undefined>;
  closeCompanyOpportunity?: (userId: number, opportunityId: number) => Promise<{ id: number; closed: true } | undefined>;
  /** RULES-referrer-posts (D-517): the poster's rules on a post. */
  savePublishedOpportunityAskRules?: (opportunityId: number, rules: OpportunityAskRules) => Promise<string | null>;
  updatePosterOpportunityAskRules?: (userId: number, opportunityId: number, rules: OpportunityAskRules) => Promise<UpdatePosterAskRulesResult>;
  lastPosterOpportunityAskRules?: (userId: number) => Promise<{ rules: OpportunityAskRules; rulesVersion: string } | null>;
  listOpportunityAskRules?: (opportunityIds: readonly number[]) => Promise<Record<number, { rules: OpportunityAskRules; rulesVersion: string }>>;
  recordActivity?: (input: { actorUserId?: number; action: string; outcome: "success" | "failure" | "denied"; resourceType?: string; resourceId?: string | number; companyDomain?: string; metadata?: Record<string, string | number | boolean | null | undefined> }) => Promise<void>;
  listMyUploadStarts?: (userId: number, since: Date) => Promise<Array<{ sessionId: string | null; clientUploadId: string | null; fileName: string | null; createdAt: Date }>>;
  listOperationalActivity?: (input: ActivityListInput) => Promise<unknown[]>;
  /** ADMIN-activity-log (D-393): the accounts (and sign-in attempts) an admin's person filter names. */
  resolveActivityPerson?: AdminActivityDeps["resolveActivityPerson"];
  listPersonRequestTransitions?: AdminActivityDeps["listPersonRequestTransitions"];
  getReferralFlowHealth?: () => Promise<unknown>;
  /** D-018 aggregate baseline; absent in partial test apps, never faked. */
  getReferralFlowBaseline?: () => Promise<unknown>;
  /** D-1245 signup attribution split; absent in partial test apps, answered 503 rather than zero. */
  getSignupAttributionSplit?: (range: { from: Date; to: Date }) => Promise<SignupAttributionSplit>;
  getCreditLedgerAudit?: (limit?: number) => Promise<unknown>;
  getDomainIntegrity?: (limit?: number) => Promise<unknown>;
  findUsersForTokenRecovery?: (query: string) => Promise<unknown[]>;
  listAdminTokenAdjustments?: (limit?: number) => Promise<unknown[]>;
  grantAdminTokenAdjustment?: (adminUserId: number, input: { recipientUserId: number; role: "job_seeker" | "referrer"; tokenCount: number; caseReference: string; reason: string }) => Promise<{ adjustmentId: number; recipientUserId: number; role: "job_seeker" | "referrer"; tokenCount: number; newBalance: number }>;
  getCreditSummary?: (userId: number, role: "job_seeker" | "referrer") => Promise<unknown>;
  previewBandedAskCost?: (userId: number, input: string | { targetRoleUrl?: string; catalogJobId?: number; opportunityId?: number }) => Promise<BandedAskQuote>;
  /** Legacy quote path (banded sales off): the job level resolved for a catalog job or opening. */
  quoteCatalogJobLevel?: (input: { catalogJobId?: number; opportunityId?: number }) => Promise<JobLevel>;
  /** D-079: provider-truth card-validation re-read on the return path (webhook lag); fail-open, alerts inside. */
  reconcileCardValidation?: (userId: number) => Promise<unknown>;
  listCreditLedger?: (userId: number, role: "job_seeker" | "referrer", limit: number) => Promise<CreditLedgerEntry[]>;
  /** D-473 §8.4: private aggregate supply-reward summary; 404 while SUPPLY_REWARD_V2_ENABLED is false. */
  getSupplyRewardSummary?: (userId: number) => Promise<SupplyRewardSummary>;
  getOrCreatePersonalReferralInvite?: (userId: number) => Promise<{ inviteCode: string }>;
  claimPersonalReferralInvite?: (joinerUserId: number, input: { inviteCode: string; verifiedEmail: string }) => Promise<{ rewarded: boolean; tokenCount?: number; reason?: string }>;
  exportUserData?: (userId: number) => Promise<unknown>;
  requestDataExport?: (userId: number) => Promise<{ kind: "created" | "active" | "cooldown"; id: number; retryAfterSeconds?: number }>;
  getLatestDataExport?: (userId: number) => Promise<{ id: number; status: string; requestedAt: Date; readyAt: Date | null; expiresAt: Date | null; byteSize: number; fileName: string | null } | null>;
  getDataExportFile?: (userId: number, id: number) => Promise<{ data: Buffer; fileName: string } | null>;
  listMyPrivacyRequests?: (userId: number) => Promise<unknown[]>;
  createPrivacyErasureRequest?: (userId: number) => Promise<{ id: number; kind: "erasure"; status: string; createdAt: Date; alreadyRequested: boolean }>;
  listAdminPrivacyRequests?: (limit?: number) => Promise<unknown[]>;
  reviewPrivacyRequest?: (adminUserId: number, requestId: number, input: PrivacyReviewRequest) => Promise<unknown>;
  /** PRIVACY-erasure-workflow (D-436): uses ERASURE_COMPLETION_ENABLED (on: wrangler.jsonc:127; runtime default false) and the database-backed run. */
  erasureCompletionEnabled?: boolean;
  completePrivacyErasure?: (input: { requestId: number; adminUserId: number }) => Promise<ErasureRunResult>;
  /** PRIVACY-self-serve-account-deletion (D-2023): defaults to the database-backed erasure on the same workflow. */
  selfServeDeleteAccount?: (input: { userId: number }) => Promise<SelfServeDeletionOutcome>;
  listNotifications?: (userId: number) => Promise<PrivateNotification[]>;
  markNotificationRead?: (userId: number, notificationId: number) => Promise<{ success: boolean }>;
  listRequiresReviewPayments?: (limit?: number) => Promise<unknown[]>;
  resolveRequiresReviewPayment?: (adminUserId: number, paymentId: number, decision: PaymentReviewDecision, note?: string, credits?: number) => Promise<PaymentReviewOutcome>;
  listRecentPayments?: (limit?: number) => Promise<unknown[]>;
  revokeCreditedPaymentCredits?: (adminUserId: number, paymentId: number, note?: string) => Promise<{ paymentId: number; creditsRevoked: boolean; tokenCount: number; userId: number; role: string; provider: string; amount: number; currency: string }>;
  getRevenueSummary?: () => Promise<{ byProvider: Array<{ provider: string; currency: string; totalAmount: number; count: number }>; totalsByCurrency: Array<{ currency: string; totalAmount: number; count: number }>; refundedTotalByCurrency: Array<{ currency: string; totalAmount: number; count: number }>; banded?: { totalsByCurrency: Array<{ currency: string; totalAmount: number; count: number }>; byKind: Array<{ kind: string; currency: string; totalAmount: number; count: number }>; byPlan: Array<{ planId: string; currency: string; totalAmount: number; count: number }> }; employer?: { totalsByCurrency: Array<{ currency: string; totalAmount: number; count: number }>; byPack: Array<{ pack: string; currency: string; totalAmount: number; count: number }>; refundedTotalByCurrency: Array<{ currency: string; totalAmount: number; count: number }> }; recordedAt: Date }>;
  listAdminApprovalQueue?: (limit?: number) => Promise<unknown[]>;
  resolveAdminApproval?: (adminUserId: number, itemKind: "referral_request" | "referrer_enrollment" | "payment" | "employer_application" | "moderation_appeal", itemId: number, decision: "approved" | "rejected", note?: string) => Promise<unknown>;
  listJobs?: (input: { query?: string; location?: string }) => Promise<Array<Partial<typeof jobs.$inferSelect>>>;
  listSavedRoles?: (userId: number) => Promise<unknown[]>;
  setSavedRole?: (userId: number, jobId: number, saved: boolean) => Promise<{ saved: boolean }>;
  listUsersAdmin?: (limit?: number) => Promise<unknown[]>;
  setUserSuspended?: (userId: number, suspended: boolean, options?: { reason?: string }) => Promise<{ userId: number; suspended: boolean }>;
};

/** A database driver message (query text and bound params) must never reach a client. */
/**
 * A state the person is simply in, not a failure: the referral is not accepted yet, or the request is not
 * this account's. These were 500s because the pattern only matched "after approval" while the database
 * throws "after the referral is accepted", so a normal early press looked like a server fault.
 */
const SHARE_CARD_NOT_ELIGIBLE = /only available after (?:approval|the referral is accepted)|not part of this private referral/i;

export function isDriverErrorMessage(message: unknown): boolean {
  return typeof message === "string" && /^Failed query:|\bparams:|\bER_[A-Z_]{3,}\b|\bsql(?:State|Message)\b|You have an error in your SQL syntax/i.test(message);
}
export const GENERIC_SERVER_ERROR = "Something went wrong on our side. Please try again in a moment.";

/** D-057 cutover step 4: the authenticated account's current continuity employment, read without a client claim. */
async function defaultEmploymentChangeGate(userId: number): Promise<{ managed: boolean; currentCompanyDomain: string | null } | undefined> {
  const db = await getDb();
  if (!db) return undefined;
  return db.transaction(async tx => {
    const snapshot = await readCurrentReferrerEmploymentTx(tx as unknown as ContinuityTx, { userId, now: new Date() });
    return { managed: snapshot.authority === "managed", currentCompanyDomain: snapshot.employment === "verified" ? snapshot.companyDomain : null };
  });
}

/**
 * A banded preview that keeps failing is not a retry story, it is a broken allocation read. Failures are counted in
 * one rolling hour and reported to the error tracker on the fifth, then every fifth, so a client retry can never hide
 * a rate that a person needs to see. Exported for the test.
 */
export const BANDED_QUOTE_FAILURE_ALERT_AFTER = 5;
const bandedQuoteFailures: number[] = [];
export function recordBandedQuoteFailure(nowMs: number): { count: number; alert: boolean } {
  bandedQuoteFailures.push(nowMs);
  const hourAgo = nowMs - 60 * 60_000;
  while (bandedQuoteFailures.length > 0 && bandedQuoteFailures[0] < hourAgo) bandedQuoteFailures.shift();
  const count = bandedQuoteFailures.length;
  return { count, alert: count % BANDED_QUOTE_FAILURE_ALERT_AFTER === 0 };
}

export function registerPrivateReferralRoutes(app: Express, deps: PrivateReferralRouteDeps) {
  app.use("/api", (_req, res, next) => {
    const sendJson = res.json.bind(res);
    res.json = (body?: unknown) => {
      const error = body && typeof body === "object" ? (body as { error?: unknown }).error : undefined;
      if (isDriverErrorMessage(error)) {
        console.error("[api] driver error withheld from client:", String(error).slice(0, 600));
        return sendJson({ ...(body as object), error: GENERIC_SERVER_ERROR });
      }
      return sendJson(body);
    };
    next();
  });
  app.use("/api/admin", (req, res, next) => { if (req.method === "GET") res.set("Cache-Control", "private, no-store"); next(); });
  // D-038-reconcile R-2: part B's actions touched money and privacy before their own review. While
  // switched off they refuse first — before identity, the block check, or any read or write.
  const referredActionsEnabled = deps.referredDeadlineEnabled ?? REFERRED_DEADLINE_ENABLED;
  const refuseReferredAction = (res: ExpressResponse) => res.status(409).json({ code: "not_available_yet", error: "This option is not available yet. Nothing has changed." });
  const emailStepsOn = deps.emailStepsEnabled ?? defaultEmailStepsEnabled;
  const record = (input: Parameters<NonNullable<typeof deps.recordActivity>>[0]) => { void deps.recordActivity?.(input).catch(() => undefined); };
  // Authorization unavailability (P0-referral-access-availability): a block check
  // that cannot be established never reads as "not blocked". The surface answers
  // a truthful unavailable response with private no-store; the denial deny path
  // stays a neutral 404.
  const referralUnavailable = (res: ExpressResponse) => {
    res.set("Cache-Control", "private, no-store");
    return res.status(503).json({ error: "This private request is unavailable right now" });
  };
  const noteBlockUnavailable = (actorUserId: number | undefined, requestId: number | undefined): BlockCheckUnavailableError => {
    record({ actorUserId, action: "company_referral.block_check_unavailable", outcome: "failure", resourceType: "referral_request", resourceId: requestId });
    captureServerError(new Error("Block availability check failed"), { area: "referral_block_check" });
    return new BlockCheckUnavailableError();
  };
  // Additive companyName/companyInitials from the company directory on every
  // row that carries a companyDomain; non-object rows pass through untouched.
  const lookupCompanies = deps.resolveCompanyIdentities ?? resolveCompanyIdentities;
  const isRecordRow = (row: unknown): row is Record<string, unknown> => typeof row === "object" && row !== null;
  const withCompanyIdentities = async (rows: readonly unknown[]) => {
    const objects = rows.filter(isRecordRow);
    const enriched = await attachCompanyIdentities(objects, row => row.companyDomain, lookupCompanies);
    const byRow = new Map<unknown, unknown>(objects.map((row, index) => [row, enriched[index]]));
    return rows.map(row => byRow.get(row) ?? row);
  };
  const notifyInApp = (userId: number | undefined, title: string, body: string) => { if (!userId) return; void deps.createNotification?.(userId, "status", title, body).catch(() => undefined); };
  // JOIN-coverage-notice: a verified employee joining is its own event, and the seeker waiting at that company hears the
  // fact and nothing more (the copy rule lives beside the sentences in shared/joinCoverageNotice.ts). Same two legs as
  // the claim handler - the in-app notice and the best-effort email - so the two events behave alike. Fail-soft: a join
  // notice never breaks enrollment.
  const notifyJoinCoverage = async (companyDomain: string | undefined, joiningUserId: number) => {
    if (!JOIN_COVERAGE_NOTICE_ENABLED || !companyDomain) return;
    try {
      const seekers = await (deps.seekersWithOpenRequestsAtCompany ?? seekersWithOpenRequestsAtCompany)(companyDomain, joiningUserId);
      const notice = joinCoverageNotice(companyDomain);
      for (const seeker of seekers) {
        notifyInApp(seeker.userId, notice.title, notice.body);
        if (seeker.email) notifyEmail(seeker.userId, notice.subject, notice.html);
      }
    } catch { /* a join notice never breaks enrollment */ }
  };
  const notifyEmail = (userId: number | undefined, subject: string, html: string) => { void (async () => { if (!userId) return; const email = await deps.getUserEmailById?.(userId); if (!email) return; await deps.sendEmail?.({ to: email, subject, html }); })().catch(() => undefined); };
  // Block enforcement is availability-safe: if the check itself fails (e.g. the
  // userBlocks table is absent in an environment), private access stays
  // unavailable (truthful 503) instead of an unsupported not-blocked result.
  // Denials are neutral 404s so blocks are not enumerable.
  const getBlockedIds = deps.getBlockedReferralRequestIds ?? defaultBlockedRequestIds;
  const blockedRequestIds = async (userId: number, rows: unknown[]): Promise<Set<number>> => {
    const ids = rows
      .map(row => (typeof row === "object" && row !== null ? Number((row as Record<string, unknown>).id) : NaN))
      .filter(id => Number.isInteger(id) && id > 0);
    try { return await getBlockedIds(userId, ids); }
    catch { throw noteBlockUnavailable(userId, undefined); }
  };
  const isRequestBlocked = async (userId: number, requestId: number): Promise<boolean> => {
    try { return (await getBlockedIds(userId, [requestId])).has(requestId); }
    catch { throw noteBlockUnavailable(userId, requestId); }
  };
  const blockedThreadDeny = (actorUserId: number | undefined, resourceId: number, res: ExpressResponse) => {
    record({ actorUserId, action: "company_referral.blocked_denied", outcome: "denied", resourceType: "referral_request", resourceId });
    return res.status(404).json({ error: "This private request is not available" });
  };
  const privateDocumentMimeTypes = ["application/pdf", "application/msword", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "image/png", "image/jpeg"];
  const parseRawPrivateDocument = express.raw({ type: privateDocumentMimeTypes, limit: "10mb" });
  const parseLegacyDocumentJson = express.json({ limit: "14mb" });
  const legacyDocumentBody = async (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const identity = await deps.resolveIdentity(req).catch(() => undefined);
    if (!identity) return res.status(401).json({ error: "Sign in to upload documents securely" });
    const declared = Number(req.header("content-length") || 0);
    if (Number.isFinite(declared) && declared > 14 * 1024 * 1024) return res.status(413).json({ error: "Documents must be 10 MB or smaller" });
    parseLegacyDocumentJson(req, res, error => error ? res.status(413).json({ error: "Documents must be 10 MB or smaller" }) : next());
  };
  const rawDocumentBody = async (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const identity = await deps.resolveIdentity(req).catch(() => undefined);
    if (!identity) return res.status(401).json({ error: "Sign in to upload documents securely" });
    const declared = Number(req.header("content-length") || 0);
    if (Number.isFinite(declared) && declared > 10 * 1024 * 1024) return res.status(413).json({ error: "Documents must be 10 MB or smaller" });
    parseRawPrivateDocument(req, res, error => error ? res.status(413).json({ error: "Documents must be 10 MB or smaller" }) : next());
  };
  const privateDocumentPrefix = (identity: Identity) => `skipwait/private-referrals/${identity.account.openId}/`;
  const opaqueDocumentBuffer = (input: { encryptedContent?: string; encryptionKey?: string; initializationVector?: string }) => {
    if (!input.encryptedContent || !input.encryptionKey || !input.initializationVector) throw new Error("Resume upload data is incomplete");
    const encrypted = Buffer.from(input.encryptedContent, "base64"); const key = Buffer.from(input.encryptionKey, "base64"); const iv = Buffer.from(input.initializationVector, "base64");
    if (key.length !== 32 || iv.length !== 12 || encrypted.length <= 16) throw new Error("Resume upload data is invalid");
    const decipher = createDecipheriv("aes-256-gcm", key, iv); decipher.setAuthTag(encrypted.subarray(-16));
    return Buffer.concat([decipher.update(encrypted.subarray(0, -16)), decipher.final()]);
  };
  const escapeHtml = (value: string) => value.replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character] || character);
  const isOpaqueShareToken = (value: string) => /^[a-zA-Z0-9-]{16,64}$/.test(value);
  const isOpaqueReviewLinkToken = (value: string) => /^[a-zA-Z0-9]{32,64}$/.test(value);
  const passReasonOf = (body: unknown): string | null | undefined => { const value = (body as { passReason?: unknown } | undefined)?.passReason; return value === undefined || value === null ? null : isPassReasonCode(value) ? value : undefined; };
  const isOneClickDeclineReason = (value: unknown): value is "role_not_a_fit" | "cannot_support" | "timing" => value === "role_not_a_fit" || value === "cannot_support" || value === "timing";
  const uploadedDocument = ({ id, fileName, mimeType, fileSize }: Attachment) =>
    ({ id, fileName, mimeType, fileSize, url: `/api/documents/${id}` });
  const persistPrivateDocument = async (identity: Identity, fileName: string, mimeType: string, buffer: Buffer) => {
    const prepared = await preparePrivateDocument({ fileName, mimeType, buffer }, deps.uploadActiveContentCheck);
    const path = `${privateDocumentPrefix(identity)}${Date.now()}-${deps.sanitizeDocumentName(prepared.fileName)}`;
    const { key } = await deps.storagePut(path, prepared.buffer, prepared.mimeType);
    const file = { fileName: prepared.fileName, mimeType: prepared.mimeType, fileSize: prepared.fileSize };
    const { id } = await deps.createReferralAttachment(identity.account.id, { ...file, fileKey: key });
    record({ actorUserId: identity.account.id, action: "document.uploaded", outcome: "success", resourceType: "attachment", resourceId: id, metadata: { mimeType: file.mimeType, fileSize: file.fileSize } });
    return uploadedDocument({ id, ...file });
  };
  const uploadError = (res: ExpressResponse, error: unknown) => {
    if (error instanceof DocumentValidationError) return res.status(error.status).json({ error: error.message });
    if (error instanceof Error && /^Resume upload data is (incomplete|invalid)$/.test(error.message)) {
      return res.status(400).json({ error: error.message });
    }
    return res.status(500).json({ error: "We could not upload that document. Please try again." });
  };
  const workflowPrefixes = ["/api/company-referrals", "/api/documents", "/api/opportunities", "/api/personal-invites", "/api/referrer-fast-track", "/api/referral-share-cards", "/api/smart-pitch", "/api/credits", "/api/notifications", "/api/privacy", "/api/admin", "/api/chargebee"];
  const normalizedWorkflowRoute = (path: string) => path.replace(/\/\d+(?=\/|$)/g, "/:id").slice(0, 160);
  app.use(async (req, res, next) => {
    if (!workflowPrefixes.some(prefix => req.path === prefix || req.path.startsWith(`${prefix}/`))) return next();
    const startedAt = Date.now();
    // The session gate runs before this router and already resolved the identity for a route it guards; reuse it.
    const gated = res.locals[REFERRER_GATE_IDENTITY_LOCAL] as Awaited<ReturnType<typeof deps.resolveIdentity>> | undefined;
    const identity = gated ?? await deps.resolveIdentity(req).catch(() => undefined);
    if (!identity) return next();
    const route = normalizedWorkflowRoute(req.path);
    res.once("finish", () => {
      const outcome = res.statusCode < 400 ? "success" : res.statusCode === 401 || res.statusCode === 403 ? "denied" : "failure";
      record({ actorUserId: identity.account.id, action: "workflow.request_completed", outcome, resourceType: "http_route", resourceId: route, metadata: { method: req.method, route, statusCode: res.statusCode, durationMs: Math.max(0, Date.now() - startedAt) } });
    });
    next();
  });
  // The wall's wired projection carries `createdAt` and may omit `expiresAt`
  // (the sponsored-capable select). Judge every row by the one clock migration
  // 0094 backfills — the row's own expiry — and fall back to createdAt + 30 days
  // only when a drifted projection omits the expiry; never hide a row whose age
  // cannot be established (drift stays visible, like every other read).
  const wallRowExpiresAt = (row: unknown): Date | string | null => {
    if (!row || typeof row !== "object") return null;
    const { expiresAt, createdAt } = row as { expiresAt?: unknown; createdAt?: unknown };
    if (expiresAt instanceof Date || typeof expiresAt === "string") return expiresAt;
    const createdMs = createdAt instanceof Date ? createdAt.getTime() : typeof createdAt === "string" ? Date.parse(createdAt) : NaN;
    return Number.isFinite(createdMs) ? new Date(createdMs + OPPORTUNITY_TTL_MS) : null;
  };
  app.get("/api/opportunities", async (_req, res) => {
    try {
      const opportunities = await deps.listPublicCompanyOpportunities();
      const nowMs = Date.now();
      const open = opportunities.filter(row => !isOpportunityExpired(wallRowExpiresAt(row), nowMs));
      // RULES-referrer-posts (D-517): the public wall JSON carries a post's rules and
      // their version, readable without JavaScript (D-443). A rules read failure never
      // hides the wall, and a post with no rules reads exactly as before.
      const listRules = deps.listOpportunityAskRules ?? storeListOpportunityAskRules;
      const openIds = open.flatMap(row => { const id = (row as { id?: unknown } | null)?.id; return typeof id === "number" ? [id] : []; });
      const rulesById: Record<number, { rules: OpportunityAskRules; rulesVersion: string }> = openIds.length ? await listRules(openIds).catch((): Record<number, { rules: OpportunityAskRules; rulesVersion: string }> => ({})) : {};
      const live = open
        // The wall is a public read: map to the explicit card shape so owner
        // name/email/flag columns can never ride along, however the store row
        // was shaped. The poster projection arrives already opt-in-gated.
        .map(row => {
          const source = row as Record<string, unknown>;
          const storedRules = typeof source.id === "number" ? rulesById[source.id] : undefined;
          return {
            id: source.id, companyDomain: source.companyDomain, kind: source.kind, roleTitle: source.roleTitle,
            targetRoleUrl: source.targetRoleUrl ?? null, location: source.location ?? null, compensation: source.compensation ?? null,
            walkInAt: source.walkInAt ?? null, walkInEndsAt: source.walkInEndsAt ?? null, createdAt: source.createdAt,
            expiresAt: source.expiresAt ?? null, isSponsored: source.isSponsored === true,
            ...(storedRules ? { rules: storedRules.rules, rulesVersion: storedRules.rulesVersion } : {}),
            poster: (source.poster as { kind: string; firstName?: string } | undefined)?.kind === "firstName" && typeof (source.poster as { firstName?: unknown }).firstName === "string"
              ? { kind: "firstName" as const, firstName: (source.poster as { firstName: string }).firstName }
              : { kind: "anonymous" as const },
          };
        });
      // The repair loop's only signal for lapsed posts the wall is hiding.
      if (live.length < opportunities.length) record({ action: "opportunity.expired_hidden", outcome: "success", resourceType: "opportunity", metadata: { hiddenCount: opportunities.length - live.length } });
      res.json({ opportunities: live });
    } catch { res.status(500).json({ error: "We could not load opportunities right now" }); }
  });
  // The poster's own openings (kit /post-opportunity list): owner only, never cached.
  app.get("/api/opportunities/mine", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to see your openings" });
      if (!deps.listMyCompanyOpportunities) return res.status(503).json({ error: "Your openings are unavailable right now" });
      const opportunities = await deps.listMyCompanyOpportunities(identity.account.id, Date.now());
      // RULES-referrer-posts (D-517): an own post carries its stored rules when it has any,
      // so MyOpenings shows them and can edit them. A rules read failure never hides the list.
      const listRules = deps.listOpportunityAskRules ?? storeListOpportunityAskRules;
      const ids = (opportunities as ReadonlyArray<{ id?: unknown } | null>).flatMap(post => (post && typeof post.id === "number" ? [post.id] : []));
      const rulesById: Record<number, { rules: OpportunityAskRules; rulesVersion: string }> = ids.length ? await listRules(ids).catch((): Record<number, { rules: OpportunityAskRules; rulesVersion: string }> => ({})) : {};
      res.set("Cache-Control", "private, no-store");
      res.json(myOpportunitiesResponseSchema.parse({ opportunities: withOpportunityAskRules(opportunities as ReadonlyArray<{ id?: unknown }>, rulesById) }));
    } catch { res.status(500).json({ error: "We could not load your openings" }); }
  });
  app.get("/api/jobs", async (req, res) => {
    try {
      const query = typeof req.query.query === "string" ? req.query.query.slice(0, 120) : undefined;
      const location = typeof req.query.location === "string" ? req.query.location.slice(0, 120) : undefined;
      const jobs = await deps.listJobs?.({ query, location }) ?? [];
      // Defense in depth: the public route must never expose private referral
      // targets even if an alternate listJobs dependency regresses.
      const publicJobs = jobs.filter(job => !isPrivateReferralJob(job))
        .map(omitPrivateReferralFields);
      res.set("Cache-Control", "public, max-age=60");
      res.json({ jobs: publicJobs.slice(0, 50) });
    } catch { res.status(500).json({ error: "We could not load the job list right now" }); }
  });
  app.get("/api/saved-roles", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to see your saved roles" });
      if (!deps.listSavedRoles) return res.status(503).json({ error: "Saved roles are unavailable right now" });
      res.set("Cache-Control", "private, no-store");
      res.json({ saved: await deps.listSavedRoles(identity.account.id) });
    } catch { res.status(500).json({ error: "We could not load your saved roles" }); }
  });
  const setSavedRoleHandler=(saved:boolean)=>async(req:Request,res:ExpressResponse)=>{try{const identity=await deps.resolveIdentity(req);const jobId=Number(req.params.jobId);if(!identity)return res.status(401).json({error:"Sign in to save a role"});if(!Number.isInteger(jobId)||jobId<=0)return res.status(400).json({error:"Invalid job reference"});if(!deps.setSavedRole)return res.status(503).json({error:"Saved roles are unavailable right now"});const result=await deps.setSavedRole(identity.account.id,jobId,saved);record({actorUserId:identity.account.id,action:result.saved?"saved_role.saved":"saved_role.removed",outcome:"success",resourceType:"saved_role",resourceId:jobId});res.set("Cache-Control","private, no-store");res.json({saved:result.saved});}catch(error){const message=error instanceof Error?error.message:"We could not update your saved roles";res.status(/unavailable/i.test(message)?404:500).json({error:/unavailable/i.test(message)?"This role is unavailable":"We could not update your saved roles"});}};
  app.put("/api/saved-roles/:jobId",setSavedRoleHandler(true));
  app.delete("/api/saved-roles/:jobId",setSavedRoleHandler(false));

  app.get("/api/notifications", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to view your private updates" });
      if (!deps.listNotifications) return res.status(503).json({ error: "Your updates are unavailable right now" });
      res.set("Cache-Control", "private, no-store");
      const notifications = await deps.listNotifications(identity.account.id);
      res.json({ notifications: notifications.map(({ id, category, title, body, readAt, createdAt, kind, refId, requestWithdrawn }) => ({ id, category, title, body, readAt, createdAt, kind: kind ?? null, refId: refId ?? null, ...(requestWithdrawn ? { requestWithdrawn: true } : {}) })) });
    } catch { res.status(500).json({ error: "We could not load your private updates" }); }
  });
  app.put("/api/referrer/slack-webhook", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to manage your private triage delivery" });
      if (!deps.saveReferrerSlackWebhook) return res.status(503).json({ error: "Slack triage delivery is unavailable right now" });
      const webhookUrl = typeof req.body?.webhookUrl === "string" ? req.body.webhookUrl.trim() : "";
      if (!isValidSlackIncomingWebhookUrl(webhookUrl)) return res.status(400).json({ error: "Use a valid Slack incoming-webhook URL (https://hooks.slack.com/...)" });
      await deps.saveReferrerSlackWebhook(identity.account.id, webhookUrl);
      record({ actorUserId: identity.account.id, action: "slack_webhook.saved", outcome: "success", resourceType: "slack_webhook", metadata: { active: true } });
      res.json({ connected: true });
    } catch { res.status(500).json({ error: "We could not connect your Slack triage channel" }); }
  });
  app.get("/api/referrer/slack-webhook", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to manage your private triage delivery" });
      if (!deps.getReferrerSlackWebhookStatus) return res.status(503).json({ error: "Slack triage delivery is unavailable right now" });
      res.set("Cache-Control", "private, no-store");
      const status = await deps.getReferrerSlackWebhookStatus(identity.account.id);
      res.json({ connected: status.connected, active: status.connected ? status.active !== false : false });
    } catch { res.status(500).json({ error: "We could not load your Slack triage delivery status" }); }
  });
  app.delete("/api/referrer/slack-webhook", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to manage your private triage delivery" });
      if (!deps.deactivateReferrerSlackWebhook) return res.status(503).json({ error: "Slack triage delivery is unavailable right now" });
      const result = await deps.deactivateReferrerSlackWebhook(identity.account.id);
      record({ actorUserId: identity.account.id, action: "slack_webhook.disconnected", outcome: "success", resourceType: "slack_webhook", metadata: { wasConnected: result.deactivated } });
      res.json({ connected: false });
    } catch { res.status(500).json({ error: "We could not disconnect your Slack triage channel" }); }
  });
  app.post("/api/notifications/:notificationId/read", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      const notificationId = Number(req.params.notificationId);
      if (!identity) return res.status(401).json({ error: "Sign in to update your private notifications" });
      if (!Number.isInteger(notificationId) || notificationId <= 0) return res.status(400).json({ error: "Invalid notification reference" });
      if (!deps.markNotificationRead) return res.status(503).json({ error: "Notifications are unavailable right now" });
      await deps.markNotificationRead(identity.account.id, notificationId);
      record({ actorUserId: identity.account.id, action: "notification.read", outcome: "success", resourceType: "notification", resourceId: notificationId });
      res.set("Cache-Control", "private, no-store");
      res.json({ success: true });
    } catch { res.status(500).json({ error: "We could not update that notification" }); }
  });
  app.post("/api/opportunities", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to publish an opportunity" });
      // D-022: the gate is the server's own work-email verdict (the shared
      // verified-referrer rule), never a sign-in email presented on the session.
      const access = await deps.getVerifiedWorkEmailAccess?.(identity.account.id);
      if (!access?.workEmailDomain) return res.status(403).json({ error: "Verify your work email before publishing" });
      const { kind, roleTitle, targetRoleUrl, location, compensation, walkInAt, walkInEndsAt, showPosterFirstName, rules } = req.body as { kind?: string; roleTitle?: string; targetRoleUrl?: string; location?: string; compensation?: string; walkInAt?: string; walkInEndsAt?: string; showPosterFirstName?: unknown; rules?: unknown };
      if ((kind !== "hiring_now" && kind !== "walk_in") || !roleTitle?.trim()) return res.status(400).json({ error: "Choose Hiring now or Walk-in and add the role" });
      // RULES-referrer-posts (D-517): the poster's rules are checked with the same shared
      // validator a field shows, before anything is published or written.
      const rulesCheck = checkOpportunityAskRules(rules);
      if (!rulesCheck.ok) return res.status(400).json({ error: rulesCheck.message, ruleIndex: rulesCheck.ruleIndex });
      const safeCompensation = typeof compensation === "string" && compensation.trim() ? compensation.trim().slice(0, 80) : undefined;
      const parseDate = (value?: string) => { if (!value) return undefined; const date = new Date(value); return Number.isNaN(date.getTime()) ? undefined : date; };
      if ((walkInAt && !parseDate(walkInAt)) || (walkInEndsAt && !parseDate(walkInEndsAt))) return res.status(400).json({ error: "Use valid walk-in dates" });
      // Only the exact boolean true shows a first name; every other value stays anonymous.
      const opportunity = await deps.publishCompanyOpportunity(identity.account.id, { kind, roleTitle, targetRoleUrl, location, compensation: safeCompensation, walkInAt: parseDate(walkInAt), walkInEndsAt: parseDate(walkInEndsAt), showPosterFirstName: showPosterFirstName === true });
      const logged = opportunity as { id?: number; companyDomain?: string };
      let posted: unknown = opportunity;
      if (rulesCheck.rules.length > 0 && typeof logged.id === "number") {
        try {
          const saveRules = deps.savePublishedOpportunityAskRules ?? storeSavePublishedOpportunityAskRules;
          const rulesVersion = await saveRules(logged.id, rulesCheck.rules);
          posted = { ...logged, rules: rulesCheck.rules, rulesVersion };
        } catch (error) {
          captureServerError(error instanceof Error ? error : new Error("Opportunity rules could not be saved"), { area: "opportunity_rules_save", opportunityId: logged.id });
          record({ actorUserId: identity.account.id, action: "opportunity.rules_save_failed", outcome: "failure", resourceType: "opportunity", resourceId: logged.id, companyDomain: logged.companyDomain, metadata: { ruleCount: rulesCheck.rules.length } });
          return res.status(500).json({ error: "Your opening is live, but its rules could not be saved. Add them from Your openings." });
        }
      }
      record({ actorUserId: identity.account.id, action: "opportunity.published", outcome: "success", resourceType: "opportunity", resourceId: logged.id, companyDomain: logged.companyDomain, metadata: { kind, posterNamed: showPosterFirstName === true, ruleCount: rulesCheck.rules.length } });
      res.status(201).json({ opportunity: posted });
    } catch (error) { res.status(400).json({ error: error instanceof Error ? error.message : "We could not publish that opportunity" }); }
  });
  // RULES-referrer-posts (D-517): the poster's previous rules, to prefill the next post's rules.
  app.get("/api/opportunities/last-rules", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to reuse your rules" });
      const last = await (deps.lastPosterOpportunityAskRules ?? storeLastPosterOpportunityAskRules)(identity.account.id);
      res.set("Cache-Control", "private, no-store");
      res.json(last ? { rules: last.rules, rulesVersion: last.rulesVersion } : { rules: [], rulesVersion: null });
    } catch { res.status(500).json({ error: "We could not load your last rules right now" }); }
  });
  // RULES-referrer-posts (D-517): edit one owned post's rules. The same shared check runs here,
  // the session needs the work-email proof, and editing never changes a request already sent.
  app.put("/api/opportunities/:id/rules", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      const opportunityId = Number(req.params.id);
      if (!identity) return res.status(401).json({ error: "Sign in to update your opening's rules" });
      if (!Number.isInteger(opportunityId) || opportunityId <= 0) return res.status(400).json({ error: "Invalid opening reference" });
      // A guard that could not be read is retryable, never "confirm your work email".
      if (res.locals[REFERRER_SESSION_UNAVAILABLE_LOCAL] === true) return res.status(503).json(gateUnavailableBody());
      if (res.locals[REFERRER_SESSION_LOCAL] === false) return res.status(403).json(workEmailCodeRequiredBody());
      const access = await deps.getVerifiedWorkEmailAccess?.(identity.account.id);
      if (!access?.workEmailDomain) return res.status(403).json({ error: "Verify your work email before updating rules" });
      const checked = checkOpportunityAskRules((req.body as { rules?: unknown } | undefined)?.rules);
      if (!checked.ok) return res.status(400).json({ error: checked.message, ruleIndex: checked.ruleIndex });
      const updateRules = deps.updatePosterOpportunityAskRules ?? storeUpdatePosterOpportunityAskRules;
      const result = await updateRules(identity.account.id, opportunityId, checked.rules);
      if (result.status === "invalid") return res.status(400).json({ error: result.message, ruleIndex: result.ruleIndex });
      if (result.status === "not_found") return res.status(404).json({ error: "This opening is not available" });
      if (result.status === "unavailable") return res.status(503).json({ error: "Your openings are unavailable right now" });
      record({ actorUserId: identity.account.id, action: "opportunity.rules_updated", outcome: "success", resourceType: "opportunity", resourceId: opportunityId, metadata: { ruleCount: result.rules.length } });
      res.set("Cache-Control", "private, no-store");
      res.json({ rules: result.rules, rulesVersion: result.rulesVersion });
    } catch { res.status(500).json({ error: "We could not save those rules right now" }); }
  });
  // One-tap renew/close for the poster's own openings; a foreign or missing id
  // answers 404 so post ids are not enumerable, and only success is recorded.
  app.post("/api/opportunities/:id/renew", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      const opportunityId = Number(req.params.id);
      if (!identity) return res.status(401).json({ error: "Sign in to renew your opening" });
      if (!Number.isInteger(opportunityId) || opportunityId <= 0) return res.status(400).json({ error: "Invalid opening reference" });
      if (!deps.renewCompanyOpportunity) return res.status(503).json({ error: "Your openings are unavailable right now" });
      const renewed = await deps.renewCompanyOpportunity(identity.account.id, opportunityId, Date.now());
      if (!renewed) return res.status(404).json({ error: "This opening is not available" });
      record({ actorUserId: identity.account.id, action: "opportunity.renewed", outcome: "success", resourceType: "opportunity", resourceId: opportunityId });
      res.set("Cache-Control", "private, no-store");
      res.json({ renewed: true, id: opportunityId, expiresAt: renewed.expiresAt });
    } catch { res.status(500).json({ error: "We could not renew this opening" }); }
  });
  app.post("/api/opportunities/:id/close", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      const opportunityId = Number(req.params.id);
      if (!identity) return res.status(401).json({ error: "Sign in to close your opening" });
      if (!Number.isInteger(opportunityId) || opportunityId <= 0) return res.status(400).json({ error: "Invalid opening reference" });
      if (!deps.closeCompanyOpportunity) return res.status(503).json({ error: "Your openings are unavailable right now" });
      const closed = await deps.closeCompanyOpportunity(identity.account.id, opportunityId);
      if (!closed) return res.status(404).json({ error: "This opening is not available" });
      record({ actorUserId: identity.account.id, action: "opportunity.closed", outcome: "success", resourceType: "opportunity", resourceId: opportunityId });
      res.set("Cache-Control", "private, no-store");
      res.json({ closed: true, id: opportunityId });
    } catch { res.status(500).json({ error: "We could not close this opening" }); }
  });
  app.post("/api/documents", legacyDocumentBody, async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req); if (!identity) return res.status(401).json({ error: "Sign in to upload documents securely" });
      const { fileName, mimeType, dataUrl } = req.body as { fileName?: string; mimeType?: string; dataUrl?: string };
      if (!fileName || !mimeType || !dataUrl) return res.status(400).json({ error: "Document details are required" });
      const buffer = deps.dataUrlToBuffer(dataUrl);
      res.status(201).json(await persistPrivateDocument(identity, fileName, mimeType, buffer));
    } catch (error) { uploadError(res, error); }
  });
  app.post("/api/documents/raw", rawDocumentBody, async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req); if (!identity) return res.status(401).json({ error: "Sign in to upload documents securely" });
      const encodedName = req.header("x-resume-filename") || "";
      let fileName = ""; try { fileName = decodeURIComponent(encodedName); } catch { fileName = ""; }
      const mimeType = (req.header("content-type") || "").split(";", 1)[0]?.trim() || "";
      if (!fileName || !privateDocumentMimeTypes.includes(mimeType) || !Buffer.isBuffer(req.body)) return res.status(400).json({ error: "Use a PDF, Word document, PNG, or JPEG resume" });
      res.status(201).json(await persistPrivateDocument(identity, fileName, mimeType, req.body));
    } catch (error) { uploadError(res, error); }
  });
  app.post("/api/documents/opaque", legacyDocumentBody, async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req); if (!identity) return res.status(401).json({ error: "Sign in to upload documents securely" });
      const { fileName, mimeType, encryptedContent, encryptionKey, initializationVector } = req.body as { fileName?: string; mimeType?: string; encryptedContent?: string; encryptionKey?: string; initializationVector?: string };
      if (!fileName || !mimeType || !privateDocumentMimeTypes.includes(mimeType)) return res.status(400).json({ error: "Use a PDF, Word document, PNG, or JPEG resume" });
      res.status(201).json(await persistPrivateDocument(identity, fileName, mimeType, opaqueDocumentBuffer({ encryptedContent, encryptionKey, initializationVector })));
    } catch (error) { uploadError(res, error); }
  });
  app.get("/api/documents/debug/upload-starts", async (req, res) => { try { const identity = await deps.resolveIdentity(req); if (!identity) return res.status(401).json({ error: "Sign in to inspect your upload attempts" }); const starts = await deps.listMyUploadStarts?.(identity.account.id, new Date(Date.now() - 15 * 60 * 1000)) ?? []; res.set("Cache-Control", "private, no-store"); res.json({ starts }); } catch { res.status(500).json({ error: "Upload diagnostics are unavailable" }); } });
  app.post("/api/documents/uploads", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req); if (!identity) return res.status(401).json({ error: "Sign in to upload documents securely" });
      const { fileName, mimeType, fileSize, clientUploadId } = req.body as { fileName?: string; mimeType?: string; fileSize?: number; clientUploadId?: string };
      const safeFileSize = typeof fileSize === "number" && Number.isInteger(fileSize) && fileSize > 0 && fileSize <= 10 * 1024 * 1024 ? fileSize : null;
      if (!fileName || !mimeType || !privateDocumentMimeTypes.includes(mimeType) || safeFileSize === null) return res.status(400).json({ error: "Use a PDF, Word document, PNG, or JPEG resume smaller than 10 MB" });
      if (!deps.createResumeUploadSession) return res.status(503).json({ error: "Private uploads are temporarily unavailable" });
      const safeClientUploadId = typeof clientUploadId === "string" && /^[a-f0-9-]{20,64}$/i.test(clientUploadId) ? clientUploadId : undefined;
      const session = await deps.createResumeUploadSession(identity.account.id, { sessionId: safeClientUploadId, fileName: deps.sanitizeDocumentName(fileName), mimeType, expectedSize: safeFileSize });
      record({ actorUserId: identity.account.id, action: "document.upload_started", outcome: "success", resourceType: "upload_session", resourceId: session.id, metadata: { clientUploadId: safeClientUploadId || null, fileName: deps.sanitizeDocumentName(fileName) } });
      res.set("Cache-Control", "private, no-store"); res.status(201).json({ sessionId: session.id, chunkBytes: 48 * 1024 });
    } catch { res.status(500).json({ error: "We could not prepare your private resume upload. Please try again." }); }
  });
  app.post("/api/documents/uploads/:sessionId/chunks", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req); if (!identity) return res.status(401).json({ error: "Sign in to upload documents securely" });
      const { chunkIndex, encryptedContent, encryptionKey, initializationVector } = req.body as { chunkIndex?: number; encryptedContent?: string; encryptionKey?: string; initializationVector?: string };
      const safeChunkIndex = typeof chunkIndex === "number" && Number.isInteger(chunkIndex) && chunkIndex >= 0 ? chunkIndex : null;
      if (!deps.getResumeUploadSession || !deps.appendResumeUploadChunk || safeChunkIndex === null) return res.status(400).json({ error: "This resume chunk could not be verified" });
      const session = await deps.getResumeUploadSession(identity.account.id, req.params.sessionId); if (!session || session.status !== "active") return res.status(404).json({ error: "This private upload is no longer available" });
      const chunk = opaqueDocumentBuffer({ encryptedContent, encryptionKey, initializationVector }); if (chunk.length > 48 * 1024) return res.status(413).json({ error: "Resume upload chunk is too large" });
      const { key } = await deps.storagePut(`${privateDocumentPrefix(identity)}staging/${session.id}/${safeChunkIndex}`, chunk, "application/octet-stream");
      const progress = await deps.appendResumeUploadChunk(identity.account.id, { sessionId: session.id, chunkIndex: safeChunkIndex, storageKey: key, byteSize: chunk.length });
      res.set("Cache-Control", "private, no-store"); res.json(progress);
    } catch (error) { const message = error instanceof Error ? error.message : "We could not save this resume fragment"; res.status(/invalid|incomplete|out of order|too large/i.test(message) ? 400 : 500).json({ error: message }); }
  });
  const prepareChunks = async (session: ResumeUploadSession) => {
    const pieces = await Promise.all(session.chunks.map(async (chunk, index) => {
      if (chunk.chunkIndex !== index) throw new Error("Resume upload chunks are incomplete");
      if (deps.storageGetBytes) {
        const bytes = await deps.storageGetBytes(chunk.storageKey).catch(() => undefined);
        if (!bytes) throw new Error("Resume upload fragment was not found");
        return Buffer.from(bytes);
      }
      const signedUrl = await deps.storageGetSignedUrl(chunk.storageKey);
      const response = await fetch(signedUrl).catch(() => undefined);
      if (!response?.ok) throw new Error("Resume upload fragment was not found");
      return Buffer.from(await response.arrayBuffer());
    }));
    const buffer = Buffer.concat(pieces);
    if (buffer.length !== session.expectedSize) throw new Error("Resume upload size could not be verified");
    return preparePrivateDocument({ fileName: session.fileName, mimeType: session.mimeType, buffer }, deps.uploadActiveContentCheck);
  };
  const replayUpload = async (res: ExpressResponse, ownerId: number, session: ResumeUploadSession) => {
    const { attachmentId: id, fileName, mimeType, expectedSize } = session;
    if (!id) return res.status(404).json({ error: "This private upload is no longer available" });
    // An image may have been normalized before a rollback. Its transport size is not authoritative.
    if (mimeType === "image/png" || mimeType === "image/jpeg") {
      const attachment = await deps.getAccessibleReferralAttachment(ownerId, id);
      if (attachment?.ownerId !== ownerId || attachment.id !== id) return res.status(404).json({ error: "This private upload is no longer available" });
      return res.status(201).json(uploadedDocument(attachment));
    }
    return res.status(201).json(uploadedDocument({ id, fileName, mimeType, fileSize: expectedSize }));
  };
  app.post("/api/documents/uploads/:sessionId/complete", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req); if (!identity) return res.status(401).json({ error: "Sign in to upload documents securely" });
      if (!deps.getResumeUploadSession || !deps.claimResumeUploadFinalization || !deps.completeResumeUploadSession) return res.status(503).json({ error: "Private uploads are temporarily unavailable" });
      const ownerId = identity.account.id;
      const session = await deps.getResumeUploadSession(ownerId, req.params.sessionId);
      if (!session) return res.status(404).json({ error: "This private upload is no longer available" });
      if (session.status === "completed") return await replayUpload(res, ownerId, session);
      if ((session.status !== "active" && session.status !== "finalizing") || session.receivedSize !== session.expectedSize || session.chunks.length !== session.nextChunkIndex) return res.status(400).json({ error: "Your resume upload is incomplete. Please retry it." });
      // Reject an active upload before taking its lease. A concurrent finalizer keeps its lease first.
      const checkFirst = session.status === "active" && (deps.uploadActiveContentCheck ?? UPLOAD_ACTIVE_CONTENT_CHECK);
      const prepared = checkFirst ? await prepareChunks(session) : undefined;
      const finalizationOwner = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const claim = await deps.claimResumeUploadFinalization(ownerId, session.id, finalizationOwner);
      if (claim.outcome === "missing") return res.status(404).json({ error: "This private upload is no longer available" });
      if (claim.outcome === "completed") {
        const completed = await deps.getResumeUploadSession(ownerId, session.id);
        if (!completed) return res.status(404).json({ error: "This private upload is no longer available" });
        return await replayUpload(res, ownerId, completed);
      }
      if (claim.outcome === "finalizing") {
        for (let attempt = 0; attempt < 40; attempt += 1) {
          await new Promise(resolve => setTimeout(resolve, 50));
          const current = await deps.getResumeUploadSession(ownerId, session.id);
          if (current?.status === "completed") return await replayUpload(res, ownerId, current);
        }
        return res.status(409).json({ error: "Your resume is still finishing. Retry completion." });
      }
      const { fileName, mimeType, fileSize, buffer } = prepared ?? await prepareChunks(session);
      const permanentKey = `${privateDocumentPrefix(identity)}uploads/${session.id}/${deps.sanitizeDocumentName(fileName)}`;
      const stored = await deps.storagePut(permanentKey, buffer, mimeType);
      const attachment = await deps.completeResumeUploadSession(ownerId, session.id, finalizationOwner, { fileName, fileKey: stored.key, mimeType, fileSize });
      res.status(201).json(uploadedDocument(attachment));
    } catch (error) {
      if (error instanceof DocumentValidationError) return res.status(error.status).json({ error: error.message });
      const message = error instanceof Error ? error.message : "";
      if (message === "Resume upload chunks are incomplete" || message === "Resume upload size could not be verified") return res.status(400).json({ error: message });
      if (/still finishing|lease changed/i.test(message)) return res.status(409).json({ error: "Your resume is still finishing. Retry completion." });
      res.status(500).json({ error: message === "Resume upload fragment was not found" ? message : "We could not finish your resume upload" });
    }
  });
  app.delete("/api/documents/draft", async (req, res) => {
    try { const identity = await deps.resolveIdentity(req); if (!identity) return res.status(401).json({ error: "Sign in to clear your private draft" }); if (!deps.clearUnattachedResumeUploads) return res.status(503).json({ error: "Draft cleanup is temporarily unavailable" }); const result = await deps.clearUnattachedResumeUploads(identity.account.id); record({ actorUserId: identity.account.id, action: "document.draft_cleared", outcome: "success", resourceType: "attachment", metadata: { cleared: result.cleared } }); res.json({ cleared: result.cleared }); }
    catch { res.status(500).json({ error: "We could not clear your private draft" }); }
  });
  // ASK-resume-remove (D-1263): the owner removes one of their own resumes; the ask stays in its state.
  // Owner-scoped and never an oracle: another person's document and a missing id both answer 404.
  app.delete("/api/documents/:attachmentId", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to remove your document" });
      const attachmentId = Number(req.params.attachmentId);
      if (!Number.isInteger(attachmentId) || attachmentId <= 0) return res.status(400).json({ error: "Invalid document reference" });
      if (!deps.removeOwnedReferralAttachment) return res.status(503).json({ error: "Document removal is temporarily unavailable" });
      const removed = await deps.removeOwnedReferralAttachment(identity.account.id, attachmentId);
      if (!removed) return res.status(404).json({ error: "Document not found" });
      let objectDeleted = false;
      if (deps.storageDelete) {
        try { await deps.storageDelete(removed.fileKey); objectDeleted = true; }
        catch (error) {
          console.error("[documents] stored object delete failed after removing the attachment row", { attachmentId, error: error instanceof Error ? error.message : String(error) });
          captureServerError(error instanceof Error ? error : new Error("Stored document delete failed"), { area: "document_remove", attachmentId });
        }
      } else {
        console.error("[documents] no storage delete adapter is configured; the attachment row was removed", { attachmentId });
      }
      const requestId = removed.referralRequestId ?? null;
      try {
        await deps.recordActivity?.({
          actorUserId: identity.account.id,
          action: "document.removed",
          outcome: "success",
          resourceType: requestId !== null ? "referral_request" : "attachment",
          resourceId: requestId ?? attachmentId,
          metadata: { attachmentId, objectDeleted },
        });
      } catch (error) {
        console.error("[documents] document.removed activity record failed", { attachmentId, error: error instanceof Error ? error.message : String(error) });
        captureServerError(error instanceof Error ? error : new Error("Document removal activity record failed"), { area: "document_remove_activity", attachmentId });
      }
      res.json({ removed: true });
    } catch { res.status(500).json({ error: "We could not remove this document" }); }
  });
  app.get("/api/documents/:attachmentId", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req); const attachmentId = Number(req.params.attachmentId);
      if (!identity) return res.status(401).send("Sign in to view this document"); if (!Number.isInteger(attachmentId) || attachmentId <= 0) return res.status(400).send("Invalid document reference");
      const attachment = await deps.getAccessibleReferralAttachment(identity.account.id, attachmentId); if (!attachment) return res.status(404).send("Document not found");
      // A referrer blocked with the seeker, either way, gets the same 404 as no access (blocks stay unenumerable); the seeker
      // always keeps their own file. Unavailable-on-failure like every referral surface: a failed check never grants a file.
      const askId = attachment.ownerId === identity.account.id ? null : attachment.referralRequestId ?? null;
      if (askId !== null && await isRequestBlocked(identity.account.id, askId)) {
        record({ actorUserId: identity.account.id, action: "company_referral.blocked_denied", outcome: "denied", resourceType: "referral_request", resourceId: askId, metadata: { surface: "document" } });
        return res.status(404).send("Document not found");
      }
      record({ actorUserId: identity.account.id, action: "document.accessed", outcome: "success", resourceType: "attachment", resourceId: attachmentId, metadata: { access: "authorized" } });
      res.set("Cache-Control", "private, no-store");
      res.set("X-Content-Type-Options", "nosniff");
      const inline = req.query.view === "inline";
      if (inline && attachment.mimeType !== "application/pdf") return res.status(415).send("Only PDFs can be opened here. Use Download for this file.");
      if (inline && !deps.storageGetBytes) return res.status(503).send("We could not open this PDF. Use Download or try again.");
      const safeName = String(attachment.fileName || "document").replace(/[\r\n"\\]/g, "_");
      const disposition = `${inline ? "inline" : "attachment"}; filename="${safeName}"; filename*=UTF-8''${encodeURIComponent(safeName)}`;
      if (deps.storageGetBytes) {
        const bytes = await deps.storageGetBytes(attachment.fileKey || "").catch(() => undefined);
        if (!bytes) return res.status(404).send("Document not found");
        const buffer = Buffer.from(bytes);
        if (inline) {
          // Only a validated PDF may be served inline. Never hand a preview off to a signed storage URL.
          try { validatePrivateDocument({ fileName: safeName, mimeType: "application/pdf", buffer }); }
          catch { return res.status(415).send("We could not open this PDF. Use Download for this file."); }
        }
        res.set("Content-Disposition", disposition);
        res.set("Content-Type", attachment.mimeType || "application/octet-stream");
        return res.send(buffer);
      }
      const url = await deps.storageGetSignedUrl(attachment.fileKey || "");
      res.set("Content-Disposition", disposition);
      return res.redirect(307, url);
    } catch (error) { if (error instanceof BlockCheckUnavailableError) return referralUnavailable(res); res.status(502).send("We could not retrieve that document. Please try again."); }
  });
  app.get("/api/privacy/export", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req); if (!identity) return res.status(401).json({ error: "Sign in to export your data" });
      const exportData = await deps.exportUserData?.(identity.account.id); if (!exportData) return res.status(503).json({ error: "Your data export is unavailable right now" });
      record({ actorUserId: identity.account.id, action: "privacy.data_exported", outcome: "success", resourceType: "privacy_export" });
      res.set("Cache-Control", "private, no-store"); res.attachment(`skipwait-personal-data-${new Date().toISOString().slice(0, 10)}.json`); res.json(exportData);
    } catch { res.status(500).json({ error: "We could not prepare your data export" }); }
  });
  app.post("/api/privacy/export-requests", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req); if (!identity) return res.status(401).json({ error: "Sign in to request your data export" });
      if (!deps.requestDataExport) return res.status(503).json({ error: "Data export is unavailable right now" });
      const result = await deps.requestDataExport(identity.account.id);
      record({ actorUserId: identity.account.id, action: "privacy.export_requested", outcome: result.kind === "cooldown" ? "denied" : "success", resourceType: "data_export", resourceId: result.id, metadata: { kind: result.kind } });
      res.set("Cache-Control", "private, no-store");
      if (result.kind === "cooldown") { const wait = setRetryAfter(res, result.retryAfterSeconds ?? 60); return res.status(429).json({ error: "You can request one export every 24 hours. Your last one is below.", retryAfterSeconds: wait, id: result.id }); }
      return res.status(result.kind === "created" ? 201 : 200).json({ id: result.id, alreadyRequested: result.kind === "active" });
    } catch { res.status(500).json({ error: "We could not create your export request" }); }
  });
  app.get("/api/privacy/export-requests/latest", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req); if (!identity) return res.status(401).json({ error: "Sign in to view your data export" });
      res.set("Cache-Control", "private, no-store");
      res.json({ export: await deps.getLatestDataExport?.(identity.account.id) ?? null });
    } catch { res.status(500).json({ error: "We could not load your data export" }); }
  });
  app.get("/api/privacy/export-requests/:id/download", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req); if (!identity) return res.status(401).json({ error: "Sign in to download your data export" });
      const id = Number(req.params.id); if (!Number.isInteger(id) || id <= 0) return res.status(404).json({ error: "This export is not available" });
      const file = await deps.getDataExportFile?.(identity.account.id, id); if (!file) return res.status(404).json({ error: "This export is not available. It may have expired, so request a new one." });
      record({ actorUserId: identity.account.id, action: "privacy.data_exported", outcome: "success", resourceType: "data_export", resourceId: id });
      res.set("Cache-Control", "private, no-store"); res.set("Content-Type", "application/zip"); res.attachment(file.fileName); res.send(file.data);
    } catch { res.status(500).json({ error: "We could not download your data export" }); }
  });
  app.get("/api/privacy/requests", async (req, res) => {
    try { const identity = await deps.resolveIdentity(req); if (!identity) return res.status(401).json({ error: "Sign in to view privacy requests" }); res.set("Cache-Control", "private, no-store"); res.json({ requests: await deps.listMyPrivacyRequests?.(identity.account.id) ?? [] }); } catch { res.status(500).json({ error: "We could not load your privacy requests" }); }
  });
  app.post("/api/privacy/requests/erasure", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req); if (!identity) return res.status(401).json({ error: "Sign in to request account deletion" });
      const privacyRequest = await deps.createPrivacyErasureRequest?.(identity.account.id); if (!privacyRequest) return res.status(503).json({ error: "Privacy requests are unavailable right now" });
      record({ actorUserId: identity.account.id, action: "privacy.erasure_requested", outcome: "success", resourceType: "privacy_request", resourceId: privacyRequest.id, metadata: { alreadyRequested: privacyRequest.alreadyRequested } });
      res.status(privacyRequest.alreadyRequested ? 200 : 201).json({ request: privacyRequest });
    } catch { res.status(500).json({ error: "We could not create your account deletion request" }); }
  });
  app.post("/api/privacy/account/delete", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to delete your account" });
      const parsed = selfServeDeletionRequestSchema.safeParse(req.body ?? {});
      if (!parsed.success) return res.status(400).json({ error: `Type ${SELF_SERVE_DELETE_CONFIRMATION} to confirm account deletion.` });
      const outcome = deps.selfServeDeleteAccount
        ? await deps.selfServeDeleteAccount({ userId: identity.account.id })
        : await selfServeDeleteAccountWithDb({ userId: identity.account.id }, { sendEmail: deps.sendEmail, record: entry => record(entry) });
      if (outcome.outcome === "deleted") {
        record({ actorUserId: identity.account.id, action: "privacy.self_erasure_completed", outcome: "success", resourceType: "privacy_request", metadata: {} });
        return res.set("Cache-Control", "private, no-store").json(selfServeErasureResultSchema.parse({ deleted: true }));
      }
      if (outcome.outcome === "blocked") {
        record({ actorUserId: identity.account.id, action: "privacy.self_erasure_paused", outcome: "failure", resourceType: "privacy_request", metadata: { block: outcome.block } });
        return res.status(409).json({ code: "deletion_paused", error: outcome.message });
      }
      if (outcome.outcome === "founder_refused") {
        record({ actorUserId: identity.account.id, action: "privacy.self_erasure_refused", outcome: "failure", resourceType: "privacy_request", metadata: { reason: "founder" } });
        return res.status(403).json({ error: "This account cannot be deleted here. Contact support@skipwait.me." });
      }
      record({ actorUserId: identity.account.id, action: "privacy.self_erasure_incomplete", outcome: "failure", resourceType: "privacy_request", metadata: { failedStep: outcome.failedStep ?? "none", reason: outcome.reason ?? "none" } });
      captureServerError(new Error("Self-serve account deletion incomplete"), { route: "POST /api/privacy/account/delete", failedStep: outcome.failedStep, reason: outcome.reason });
      return res.status(500).json({ code: "deletion_incomplete", error: "We could not finish deleting your account. Your request is saved for our team to complete. Contact support@skipwait.me." });
    } catch (error) {
      captureServerError(error, { route: "POST /api/privacy/account/delete" });
      return res.status(500).json({ error: "We could not delete your account. Try again, or contact support@skipwait.me." });
    }
  });
  app.post("/api/work-email/otp/send", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in before verifying a work email" });
      const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
      if (!deps.sendWorkEmailOtp) return res.status(503).json({ error: "Work-email verification is unavailable right now" });
      // P0-email-code-server (D-491 (2)): the visitor's own address, never the container's.
      const result = await deps.sendWorkEmailOtp({ email, ip: requestIp(req) });
      if (result.sent) { record({ actorUserId: identity.account.id, action: "work_email.otp_sent", outcome: "success", resourceType: "work_email_otp", metadata: { domain: email.split("@")[1] ?? "" } }); return res.json({ sent: true }); }
      if (result.reason === "rate_limited") { const retryAfterSeconds = result.retryAfterSeconds ?? 600; res.set("Retry-After", String(retryAfterSeconds)); return res.status(429).json({ error: retryAfterSeconds <= OTP_RESEND_COOLDOWN_SECONDS ? "Wait a moment before requesting another code." : "Too many code requests. Wait before trying again.", retryAfterSeconds }); }
      if (result.reason === "invalid_email") return res.status(400).json({ error: "Enter a valid work email address" });
      if (result.reason === "invalid_domain") return res.status(400).json({ error: "Enter a deliverable work email address" });
      if (result.reason === "not_configured") return res.status(503).json({ error: "Work-email verification is unavailable right now" });
      return res.status(502).json({ error: "We could not deliver the code. Try again shortly." });
    } catch { res.status(500).json({ error: "We could not send the verification code" }); }
  });
  app.post("/api/work-email/otp/verify", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in before verifying a work email" });
      const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
      const code = typeof req.body?.code === "string" ? req.body.code.trim() : "";
      if (!deps.verifyWorkEmailOtp) return res.status(503).json({ error: "Work-email verification is unavailable right now" });
      const answer = await deps.verifyWorkEmailOtp({ email, code, ip: requestIp(req) });
      const checked: OtpVerifyResult = typeof answer === "boolean" ? (answer ? { status: "ok" } : { status: "wrong" }) : answer;
      if (checked.status === "rate_limited" || checked.status === "locked") {
        record({ actorUserId: identity.account.id, action: "work_email.otp_verified", outcome: "denied", resourceType: "work_email_otp", metadata: { domain: email.split("@")[1] ?? "", reason: checked.status } });
        answerCodeLimit(res, checked);
        return;
      }
      if (checked.status === "ok") {
        const issued = await deps.issueWorkEmailEnrollmentReceipt?.({ email, userId: identity.account.id });
        if (!issued) return res.status(503).json({ error: "Work-email verification is unavailable right now" });
        record({ actorUserId: identity.account.id, action: "work_email.otp_verified", outcome: "success", resourceType: "work_email_otp", metadata: { domain: email.split("@")[1] ?? "" } });
        return res.json({ verified: true, receipt: issued.receipt, expiresAt: issued.expiresAt });
      }
      record({ actorUserId: identity.account.id, action: "work_email.otp_verified", outcome: "denied", resourceType: "work_email_otp", metadata: { domain: email.split("@")[1] ?? "" } });
      res.status(400).json({ error: "That code could not be verified. Check the latest code and try again." });
    } catch (error) {
      if (error instanceof OtpLockedError) { res.set("Retry-After", String(error.retryAfterSeconds)); return res.status(429).json({ error: "Too many tries. Try again later.", retryAfterSeconds: error.retryAfterSeconds, lockedUntil: error.lockedUntil.toISOString() }); }
      res.status(500).json({ error: "We could not verify the code" });
    }
  });
  app.post("/api/company-referrals/verify-work-email", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
      if (!identity) return res.status(401).json({ error: "Sign in to verify a work email" });
      if (!email) return res.status(400).json({ error: "Enter the work email address that received your code" });
      // D-057 enrollment cutover (step 4): while the employment-change switch is off this endpoint behaves as
      // today; once on, a managed referrer cannot change employer or leave a gap through this older path —
      // only the intent-bound, versioned employment flow commits a move. Rechecking the same current employer
      // stays authorized here (not a move or an account merge).
      const requestedDomain = email.split("@")[1] ?? "";
      const changeEnabled = deps.employmentChangeEnabled?.() ?? REFERRER_EMPLOYMENT_CHANGE_ENABLED;
      if (changeEnabled && isWorkEmailDomain(requestedDomain)) {
        const gate = await (deps.readEmploymentChangeGate ?? defaultEmploymentChangeGate)(identity.account.id);
        if (gate === undefined) return res.status(503).json({ error: "Work-email verification is unavailable right now" });
        if (gate.managed && gate.currentCompanyDomain !== requestedDomain) {
          res.set("Cache-Control", "private, no-store");
          return res.status(409).json({
            error: "Your work email is already linked to your current company. To change your company, use the work email change option in Settings.",
            code: "employment_change_required",
          });
        }
      }
      // OTP proof is a single-use bearer receipt scoped to this authenticated
      // account, canonical email, and enrollment purpose. Login OTP challenges
      // never mint this receipt and therefore cannot cross into this flow.
      const receipt = typeof req.body?.receipt === "string" ? req.body.receipt : "";
      const verifiedEmail = identity.emailAddresses?.find(address => address.emailAddress.trim().toLowerCase() === email && address.verification?.status === "verified");
      if (!verifiedEmail) {
        const inviteCodeOtp = typeof req.body?.inviteCode === "string" ? req.body.inviteCode.slice(0, 64) : undefined;
        const completed = receipt ? await deps.completeWorkEmailOtpEnrollment?.({ receipt, email, userId: identity.account.id, inviteCode: inviteCodeOtp }) : undefined;
        if (!completed) return res.status(403).json({ error: "Enter the one-time code sent to this work email before continuing" });
        record({ actorUserId: identity.account.id, action: "work_email.enrolled", outcome: "success", resourceType: "profile", companyDomain: completed.workEmailDomain, metadata: { verification: "server_otp_receipt", replayed: completed.replayed } });
        if (completed.reward.rewarded) record({ actorUserId: identity.account.id, action: "company_coverage.rewarded", outcome: "success", resourceType: "coverage_invitation", companyDomain: completed.workEmailDomain, metadata: { tokenCount: completed.reward.tokenCount ?? 0 } });
        try { await (deps.notifySeekerAlertsForCompany ?? notifySeekerAlertsForCompanyDomain)(completed.workEmailDomain); } catch { /* alerts never break enrollment */ }
        await notifyJoinCoverage(completed.workEmailDomain, identity.account.id);
        return res.json({ verified: true, workEmailDomain: completed.workEmailDomain, reward: completed.reward });
      }
      const profile = await deps.saveVerifiedWorkEmail(identity.account.id, verifiedEmail.emailAddress);
      const inviteCode = typeof req.body?.inviteCode === "string" ? req.body.inviteCode.slice(0, 64) : "";
      const reward = inviteCode && profile?.workEmailDomain && deps.fulfillCompanyCoverageInvitation ? await deps.fulfillCompanyCoverageInvitation(identity.account.id, { inviteCode, workEmailDomain: profile.workEmailDomain }) : { rewarded: false };
      record({ actorUserId: identity.account.id, action: "work_email.enrolled", outcome: "success", resourceType: "profile", companyDomain: profile?.workEmailDomain ?? undefined, metadata: { verification: "email_code" } });
      if (reward.rewarded) record({ actorUserId: identity.account.id, action: "company_coverage.rewarded", outcome: "success", resourceType: "coverage_invitation", companyDomain: profile?.workEmailDomain ?? undefined, metadata: { tokenCount: reward.tokenCount ?? 0 } });
      if (profile?.workEmailDomain) { try { await (deps.notifySeekerAlertsForCompany ?? notifySeekerAlertsForCompanyDomain)(profile.workEmailDomain); } catch { /* alerts never break enrollment */ } }
      await notifyJoinCoverage(profile?.workEmailDomain ?? undefined, identity.account.id);
      res.json({ verified: true, workEmailDomain: profile?.workEmailDomain, reward });
    } catch (error) {
      const message = error instanceof Error ? error.message : "We could not verify your work email";
      const isValidationError = /personal email domain|work email address|required/i.test(message);
      if (/^OTP_RECEIPT_/.test(message)) return res.status(403).json({ error: "Enter the one-time code sent to this work email before continuing" });
      res.status(isValidationError ? 400 : 500).json({ error: message });
    }
  });

  // D-132/D-110 (flag ASK_LEVEL_COST): the pre-send cost quote for the compose
  // screen - "This ask costs N credits. You have M. Add K more." The link is
  // normalized exactly as at creation, so the quote always matches the charge.
  app.get("/api/company-referrals/quote", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to see what this referral request costs" });
      const url = typeof req.query.url === "string" ? req.query.url.trim() : "";
      const catalogJobId = req.query.catalogJobId ? Number(req.query.catalogJobId) : undefined;
      const opportunityId = req.query.opportunityId ? Number(req.query.opportunityId) : undefined;
      if (!url && !catalogJobId && !opportunityId) return res.status(400).json({ error: TARGET_ROLE_URL_ERROR });
      if (url && !isValidTargetRoleUrl(url)) return res.status(400).json({ error: TARGET_ROLE_URL_ERROR });
      if (catalogJobId !== undefined && (!Number.isInteger(catalogJobId) || catalogJobId <= 0)) {
        return res.status(400).json({ error: "Invalid catalog job" });
      }
      if (opportunityId !== undefined && (!Number.isInteger(opportunityId) || opportunityId <= 0)) {
        return res.status(400).json({ error: "Invalid opportunity" });
      }
      if (bandedSalesEnabled()) {
        const quoteInput = catalogJobId || opportunityId
          ? { catalogJobId, opportunityId, targetRoleUrl: url ? normalizeTargetRoleUrl(url) : undefined }
          : normalizeTargetRoleUrl(url);
        // BUG-quote-500: a preview that fails is a retryable condition, not a server fault. The accepted cost this
        // preview returns is the charge itself, so a degraded price here would be an invented money figure. It is
        // deliberately NOT retried inside this request: the preview opens a for-update transaction that can create and
        // reconcile the caller's wallet, and retrying a failed locking transaction inside one request is where a lock
        // or a duplicate hold would come from. The client's own retry is a fresh request, which is the safe place.
        let previewed: unknown;
        try {
          previewed = await (deps.previewBandedAskCost ?? defaultBandedAskQuote)(identity.account.id, quoteInput);
        } catch (error) {
          // ASK-refusal-status: the employer guard is a refusal about the LINK, not a failed price check. It must not be
          // counted as a preview failure, must not carry Retry-After, and must not be retried by the client.
          if (isAskRefusal(error)) throw error;
          const { count, alert } = recordBandedQuoteFailure(Date.now());
          // QUOTE-failure-visible (30 Dec 2026): a failed price check had no witness that fires reliably. Sentry held
          // no banded_preview_failed events for a failure QA reproduced three times, so the next occurrence answers
          // for itself: one console line and a `reason` in the body, the same code in both, so a network capture or a
          // log alone says which branch failed. No message, no identity, no amount - the shape and the count only.
          const shape = alert ? "banded_preview_failing" : "banded_preview_failed";
          console.warn("[referral-quote] banded preview failed", { area: "referral_quote", shape, reason: "banded_preview_failed", count });
          captureServerError(error, { area: "referral_quote", shape: "banded_preview_failed", count });
          if (alert) captureServerError(new Error("Banded quote preview is failing repeatedly"), { area: "referral_quote", shape: "banded_preview_failing", count });
          res.set("Retry-After", "30");
          return res.status(503).json({ error: "We could not price this referral request just now. Try again in a moment.", reason: "banded_preview_failed" });
        }
        const quote = bandedAskQuoteSchema.parse(previewed);
        res.set("Cache-Control", "private, no-store");
        return res.json(quote);
      }
      const level: JobLevel = catalogJobId || opportunityId
        ? await (deps.quoteCatalogJobLevel ?? (async input => {
            const database = await getDb();
            if (!database) throw new Error("Database unavailable");
            return (await resolveAskJobContext(database, input)).level as JobLevel;
          }))({ ...(catalogJobId ? { catalogJobId } : {}), ...(opportunityId ? { opportunityId } : {}) })
        : assignJobLevel({ url: normalizeTargetRoleUrl(url) }).level;
      const cost = askLevelCostEnabled() ? creditsForLevel(level) : 1;
      // BUG-quote-500: the price comes from the target role, never from the wallet. A balance we could not read
      // costs the user the balance line, not the price, so the quote still answers with a numeric cost and a null
      // balance. A blank balance would read as zero on a money page, so the client says it could not load it.
      // One second read, and only after a read that came back without a number: a throw is never retried here,
      // because the summary call opens the same kind of locking transaction the banded preview does.
      const readSummary = async (): Promise<{ ok: boolean; summary?: { totalAvailable?: unknown } }> => {
        try {
          return { ok: true, summary: (await deps.getCreditSummary?.(identity.account.id, "job_seeker")) as { totalAvailable?: unknown } | undefined };
        } catch { return { ok: false }; }
      };
      const first = await readSummary();
      const summary = first.ok && typeof first.summary?.totalAvailable !== "number" ? (await readSummary()).summary : first.summary;
      const totalAvailable = typeof summary?.totalAvailable === "number" ? summary.totalAvailable : null;
      if (totalAvailable === null) captureServerError(new Error("Ask quote answered without a balance"), { area: "referral_quote", shape: "balance_unknown" });
      res.set("Cache-Control", "private, no-store");
      res.json({ level, cost, totalAvailable, shortfall: totalAvailable === null ? null : Math.max(0, cost - totalAvailable) });
    } catch (error) {
      if (isAskRefusal(error)) return res.status(error.status).json({ error: error.message, code: error.code });
      captureServerError(error, { area: "referral_quote" });
      res.status(500).json({ error: "We could not load the referral cost. Try again." });
    }
  });
  app.post("/api/company-referrals", async (req, res) => {
    let actorUserId: number | undefined;
    let discoveredCompanySlug: string | undefined;
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in before sending a private company request" });
      actorUserId = identity.account.id;
      // VOUCH-backend (D-572 §3.7): any provided evidence is refused while the switch is off, before any side effect.
      if (req.body?.evidence !== undefined && !VOUCH_EVIDENCE_ENABLED) {
        return res.status(400).json({ error: "Evidence is not available yet.", code: "evidence_unavailable" });
      }
      // The note is read from candidateMessage (the app) or personalPitch; any other key is ignored.
      const note = resolveAskNote(req.body);
      if (!note.ok) return res.status(400).json({ error: note.error });
      const personalPitch = note.personalPitch;
      const parsedBody = companyReferralRequestBodySchema.safeParse(req.body);
      if (!parsedBody.success) {
        if (req.body?.expectedCost !== undefined && !acceptedAskCostSchema.safeParse(req.body.expectedCost).success) {
          return res.status(400).json({ error: "Review the referral cost and try again" });
        }
        if (req.body?.jobFunction !== undefined && !askJobFunctionInputSchema.safeParse(req.body.jobFunction).success) {
          return res.status(400).json({ error: "Choose a function from the list" });
        }
        if (req.body?.opportunityId !== undefined && !opportunityAskSelectionSchema.safeParse({ opportunityId: req.body.opportunityId }).success) {
          return res.status(400).json({ error: "That opening is no longer available. Refresh the company page and choose again." });
        }
        if (req.body?.workItemIds !== undefined && !askWorkItemIdsSchema.safeParse(req.body.workItemIds).success) {
          return res.status(400).json({ error: "Pin work from your showcase, or send the referral request without it." });
        }
        if (req.body?.evidence !== undefined && !vouchEvidenceSendSchema.safeParse(req.body.evidence).success) {
          return res.status(400).json({ error: "Choose up to 3 verified past employers.", code: "evidence_invalid" });
        }
        return res.status(400).json({ error: "Invalid referral request" });
      }
      const body = parsedBody.data;
      const evidenceInput = body.evidence
        ? { pastEmployerIds: body.evidence.pastEmployerIds ?? [], aiBriefConsent: body.evidence.aiBriefConsent === true }
        : undefined;
      const contactInput = { contactEmail: body.contactEmail, contactPhone: body.contactPhone, contactLinkedIn: body.contactLinkedIn };
      const contactProvided = hasReferralContactInput(contactInput);
      if (contactProvided && !REFERRAL_PACKET_ENABLED) return res.status(400).json({ error: "Contact details are not available yet." });
      const contactErrors = referralContactErrors(contactInput);
      const contactError = contactErrors.email ?? contactErrors.phone ?? contactErrors.linkedin;
      if (contactError) return res.status(400).json({ error: contactError });
      if (body.discoveredCompany) {
        if (!(deps.discoveredRequestEnabled ?? (() => DISCOVERED_REQUEST_ENABLED))()) return res.status(404).json({ error: "Not found" });
        if (body.companySlug || body.catalogJobId || body.opportunityId || body.fastTrackCode || body.fastTrackCompanySlug || body.fastTrackAlias || body.confirmedCompanyDomain) {
          return res.status(400).json({ error: "Choose one company for this referral request" });
        }
      }
      const idempotencyKey = typeof req.get("Idempotency-Key") === "string" ? req.get("Idempotency-Key")!.trim() : "";
      if (!/^[\x21-\x7E]{16,64}$/.test(idempotencyKey)) return res.status(428).json({ error: "A valid Idempotency-Key header is required" });
      const attachmentIds = body.attachmentIds ?? [];
      if ((!body.targetRoleUrl && !body.catalogJobId && !body.opportunityId && !body.discoveredCompany) || attachmentIds.length === 0) {
        return res.status(400).json({ error: "A Target Role URL and at least one resume document are required" });
      }
      if (body.targetRoleUrl && !isValidTargetRoleUrl(body.targetRoleUrl)) {
        return res.status(400).json({ error: TARGET_ROLE_URL_ERROR });
      }
      const safeCompensation = typeof body.compensation === "string" && body.compensation.trim() ? body.compensation.trim().slice(0, 80) : undefined;
      const safeFastTrackCode = typeof body.fastTrackCode === "string" && /^[a-zA-Z0-9-]{16,64}$/.test(body.fastTrackCode) ? body.fastTrackCode : undefined;
      const safeFastTrackCompanySlug = typeof body.fastTrackCompanySlug === "string" && /^[a-z0-9-]{1,48}$/.test(body.fastTrackCompanySlug) ? body.fastTrackCompanySlug : undefined;
      const safeFastTrackAlias = typeof body.fastTrackAlias === "string" && /^[a-z0-9][a-z0-9-]{1,28}[a-z0-9]$/.test(body.fastTrackAlias) ? body.fastTrackAlias : undefined;
      if ((body.fastTrackCompanySlug || body.fastTrackAlias) && (!safeFastTrackCompanySlug || !safeFastTrackAlias)) return res.status(400).json({ error: "This private referral alias is invalid" });
      if (body.fastTrackCode && !safeFastTrackCode) return res.status(400).json({ error: "This private referral link is invalid" });
      // A request made from a company's page (/explore/:slug) must use a job link
      // that belongs to that company; the directory owns the allowed domains.
      let selectedCompany: { name: string; domains: string[] } | undefined;
      if (body.companySlug !== undefined && body.companySlug !== null && body.companySlug !== "") {
        if (typeof body.companySlug !== "string" || !/^[a-z0-9-]{1,48}$/.test(body.companySlug)) return res.status(400).json({ error: "Choose a company from the list" });
        selectedCompany = await (deps.getCompanyDirectoryEntry ?? defaultCompanyDirectoryEntry)(body.companySlug);
        if (!selectedCompany) return res.status(400).json({ error: "Choose a company from the list" });
      } else if (body.discoveredCompany) {
        // Admission is a send-side effect, never a search/pick. Refuse a forged file before adding a company;
        // the creator still locks and rechecks these documents in its existing transaction.
        const checkedAttachments = new Set<number>();
        for (const id of attachmentIds) {
          if (checkedAttachments.has(id)) continue;
          checkedAttachments.add(id);
          const attachment = await deps.getAccessibleReferralAttachment(identity.account.id, id);
          if (!attachment || attachment.ownerId !== identity.account.id) return res.status(400).json({ error: "Add a resume from your own account before sending" });
        }
        const admitted = await (deps.addDiscoveredCompany ?? addDiscoveredCompany)(identity.account.id, body.discoveredCompany, resolveTrustedClientIp(req));
        selectedCompany = { name: admitted.name, domains: admitted.domains };
        discoveredCompanySlug = admitted.slug;
      }
      const pinnedWorkIds = dedupeAskWorkItemIds(body.workItemIds ?? []);
      const result = await deps.createCompanyReferralRequest(identity.account.id, {
        ...(body.expectedCost ? { expectedCost: body.expectedCost } : {}),
        ...(selectedCompany ? { selectedCompany: { name: selectedCompany.name, domains: selectedCompany.domains } } : {}),
        ...(body.discoveredCompany ? { openCompanyRequest: true } : {}),
        ...(body.opportunityId ? { opportunityId: body.opportunityId } : {}),
        ...(body.catalogJobId ? { catalogJobId: body.catalogJobId } : {}),
        targetRoleUrl: body.targetRoleUrl ? normalizeTargetRoleUrl(body.targetRoleUrl) : undefined,
        attachmentIds,
        personalPitch,
        idempotencyKey,
        confirmedCompanyDomain: typeof body.confirmedCompanyDomain === "string" ? body.confirmedCompanyDomain : undefined,
        compensation: safeCompensation,
        fastTrackCode: safeFastTrackCode,
        fastTrackCompanySlug: safeFastTrackCompanySlug,
        fastTrackAlias: safeFastTrackAlias,
        submittedTargetRoleUrl: body.targetRoleUrl ? body.targetRoleUrl.trim() : undefined,
        ...(body.jobFunction ? { jobFunction: body.jobFunction } : {}),
        ...(pinnedWorkIds.length ? { workItemIds: pinnedWorkIds } : {}),
        ...(body.discoveredCompany || body.expectedCoverage === "waiting_for_company_coverage" ? { expectedCoverage: "waiting_for_company_coverage" } : {}),
        // RULES (D-517 (3)): carry the seeker's answers and the exact rules version they read, on a rules post only.
        ...(body.askRulesVersion !== undefined && body.askRulesVersion !== null ? { askRulesVersion: body.askRulesVersion } : {}),
        ...(body.askRuleAnswers !== undefined && body.askRuleAnswers !== null ? { askRuleAnswers: body.askRuleAnswers } : {}),
        ...(contactProvided ? { contact: contactInput } : {}),
        ...(evidenceInput ? { evidence: evidenceInput } : {}),
      });
      // Referrer email + Slack delivery runs after the response (shared dispatcher, D-137):
      // the ask is already committed, each send has a durable claim/lease row, and every
      // outcome (with elapsedMs) goes to the audit log, so a slow or dead send never holds
      // the seeker on "Sending your ask...".
      dispatchReferralReviewDeliveries({ deps, record, origin: publicOutboundOrigin(req), result, actorUserId: identity.account.id });
      // ASK-response-after-commit (owner, 31 Dec 2026): the request is committed at this point, so nothing after it may
      // turn the answer into a failure. A `await deps.listJobSeekerCompanyReferrals(...)` stood here to count the
      // seeker's requests for the "Your Nth referral request is now active" line; it is a full inbox read (db.ts:4506,
      // an inner join to jobs with a grouped attachment count) running after the write, and when it threw, the catch
      // below answered 500 for a request that existed and was already visible to referrers - which is how 832 of 856
      // requests ever created came to be withdrawn by their own seekers. The response is the created row itself, which
      // this handler already holds. The milestone line needs that number back from inside the create transaction if it
      // is wanted again; it must never be read here.
      record({ actorUserId: identity.account.id, action: "company_referral.created", outcome: "success", resourceType: "referral_request", resourceId: result.requestId, companyDomain: result.companyDomain, metadata: { attachmentCount: attachmentIds.length, pinnedWorkCount: pinnedWorkIds.length, notifiedEmployees: result.notifiedEmployees, creditReserved: result.coverageStatus !== "waiting_for_company_coverage", coverageStatus: result.coverageStatus ?? "covered", fastTrack: Boolean(result.fastTrack), fromPost: Boolean(result.fromPost), firstLook: Boolean(result.firstLook), jobFunctionChosen: Boolean(body.jobFunction) } });
      if (result.coverageStatus === "waiting_for_company_coverage") {
        record({ actorUserId: identity.account.id, action: "company_referral.manual_follow_up_queued", outcome: "success", resourceType: "referral_request", resourceId: result.requestId, companyDomain: result.companyDomain, metadata: { notifiedEmployees: 0, creditReserved: false } });
      }
      res.status(result.replayed ? 200 : 201).json(withParsedJobFunction(result));
    } catch (error) {
      // VOUCH-backend (D-572 §3.7): foreign/duplicate evidence refused inside the creation transaction
      // rolls that transaction back, so nothing was created, charged or snapshotted.
      if (error instanceof VouchEvidenceStoreError) {
        if (error.code === "employer_invalid" || error.code === "invalid_input") {
          record({ actorUserId, action: "company_referral.evidence_refused", outcome: "denied", resourceType: "referral_request", metadata: { reason: error.code } });
          return res.status(400).json({ error: "Choose up to 3 verified past employers.", code: "evidence_invalid" });
        }
        return res.status(503).json({ error: "We could not save your request right now. Try again." });
      }
      if (error instanceof DiscoveredCompanyAddError) {
        if (error.retryAfterSeconds !== undefined) setRetryAfter(res, error.retryAfterSeconds);
        record({ actorUserId, action: "company_referral.company_discovery_refused", outcome: error.status === 503 ? "failure" : "denied", resourceType: "company", metadata: { reason: error.code } });
        if (error.status === 503) captureServerError(error, { area: "discovered_company_request" });
        return res.status(error.status).json({ error: error.message, code: error.code });
      }
      // Plan open-ask cap: refused before any side effect, with the slots payload the kit nudge reads.
      if (error instanceof ReferralPricingUnavailableError) return res.status(409).json({ code: error.code, error: error.message });
      if (error instanceof InsufficientCreditsError) return res.status(402).json({ code: error.code, error: "Your balance has no referral requests available at this level. Review Plans before sending." });
      if (error instanceof OpenAskSlotCapError) {
        record({ actorUserId, action: "company_referral.slot_cap_reached", outcome: "denied", resourceType: "referral_request", metadata: { open: error.slots.open, cap: error.slots.cap, plan: error.slots.plan } });
        return res.status(409).json({ error: error.message, code: error.code, slots: error.slots });
      }
      // D-006 per-company fairness cap: refused before any side effect, same body shape on every plan.
      if (error instanceof CompanyCapReachedError) {
        record({ actorUserId, action: "company_referral.company_cap_reached", outcome: "denied", resourceType: "referral_request", companyDomain: error.companyDomain, metadata: { open: error.open, cap: error.cap } });
        return res.status(409).json(companyCapReachedSchema.parse({ error: error.message, code: error.code, companyDomain: error.companyDomain, open: error.open, cap: error.cap }));
      }
      // D-132 item 3: composed as free-waiting but coverage opened up - nothing
      // was created or charged; the composer re-prices and the seeker re-sends.
      if (error instanceof AskPriceChangedError) {
        record({ actorUserId, action: "company_referral.price_changed", outcome: "denied", resourceType: "referral_request", metadata: { units: error.currentCost.units, band: error.currentCost.band, source: error.currentCost.source[0]?.bucket ?? "none" } });
        return res.status(409).json({ code: error.code, error: error.message, currentCost: error.currentCost });
      }
      if (error instanceof CoverageOpenedUpError) {
        record({ actorUserId, action: "company_referral.coverage_changed", outcome: "denied", resourceType: "referral_request", companyDomain: error.companyDomain });
        return res.status(409).json({ error: error.message, code: error.code, companyDomain: error.companyDomain, ...(discoveredCompanySlug ? { companySlug: discoveredCompanySlug } : {}) });
      }
      // PRIVACY-own-employer-guard (D-414 (3), D-415 (2)): refused before any read of the wallet or any write; the
      // composer reads this typed body (shared/ownEmployer.ts). The audit row names only the company domain.
      if (error instanceof OwnEmployerError) {
        record({ actorUserId, action: "company_referral.own_employer_denied", outcome: "denied", resourceType: "referral_request", companyDomain: error.companyDomain });
        return res.status(409).json(ownEmployerRefusalSchema.parse({ code: error.code, error: error.message, companyDomain: error.companyDomain, companyName: error.companyName }));
      }
      // P0-block-delivery: a personal link whose owner is blocked with the seeker answers exactly like an inactive link
      // (same 400 and words, so the block is not revealed); the denial is recorded like every other blocked request.
      if (error instanceof BlockedPersonalLinkError) {
        record({ actorUserId, action: "company_referral.blocked_denied", outcome: "denied", resourceType: "referral_request", metadata: { path: "personal_link_create" } });
        return res.status(400).json({ error: error.message });
      }
      // Task 13: more pinned work than the plan puts in front of a referrer. The
      // same typed 409 the showcase routes answer, thrown before the ask exists.
      if (error instanceof PlanLimitError) {
        record({ actorUserId, action: "company_referral.pinned_work_limit_reached", outcome: "denied", resourceType: "referral_request", metadata: { limit: error.limit, cap: error.cap } });
        return res.status(409).json({ error: error.message, code: error.code, limit: error.limit, cap: error.cap });
      }
      // A piece that stopped being the caller's own while the ask was written, or company link mismatch.
      if (error instanceof Error && (error.name === "CompanyLinkMismatchError" || error.name === "AskWorkItemNotInShowcaseError")) return res.status(400).json({ error: error.message });
      // RULES-referrer-posts (D-517 (3)): the post's rules changed, an answer is missing or invalid, or a second
      // request for the same post came in. Each refusal is typed so the composer can act on it.
      if (error instanceof PostRulesChangedError) return res.status(409).json({ error: error.message, code: "rules_changed" });
      if (error instanceof PostRulesAnswersRequiredError) return res.status(400).json({ error: error.message, code: "rules_answers_required" });
      if (error instanceof PostRulesAnswersInvalidError) return res.status(400).json({ error: error.message, code: "invalid_rule_answers" });
      if (error instanceof DuplicatePostRequestError) return res.status(409).json({ error: error.message, code: "one_request_per_post" });
      // ASK-concurrent-send-deadlock (D-1261, #5463): a database driver failure is a server fault, never a 400
      // that blames the request, whatever SQL words (document, credit, link, ...) its message happens to hold.
      if (error instanceof Error && isDriverErrorMessage(error.message)) return res.status(503).json({ error: error.message });
      // ASK-refusal-status (3 Jan 2027): a deliberate refusal answers with the status written where it was raised, and
      // is never captured - it is the person's next step, not a fault. Before this, the status was chosen by matching
      // English in the message, so the second-request refusal (a sentence written for a person) answered 500.
      if (isAskRefusal(error)) return res.status(error.status).json({ error: error.message, code: error.code });
      const status = error instanceof Error && error.name === "ReferralIdempotencyConflictError" ? 409 : /credit|document|link|company domain|employer behind|submission key|opening/i.test(error instanceof Error ? error.message : "") ? 400 : 500;
      // A route that catches its own errors and answers is invisible to sentryErrorMiddleware, which only sees errors
      // passed to next(). So a genuine 500 is reported here or nowhere: a refusal-as-500 could not be seen at all.
      if (status === 500) captureServerError(error, { area: "company_referral_request" });
      return res.status(status).json({ error: error instanceof Error ? error.message : "We could not send this private referral request" }); }
  });
  app.get("/api/credits/summary", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to view your referral credits" });
      const role = req.query.role === "referrer" ? "referrer" : "job_seeker";
      // D-079: after the hosted page redirects back, the webhook may lag; re-read provider truth first (fail-open).
      if (role === "job_seeker" && deps.reconcileCardValidation) { try { await deps.reconcileCardValidation(identity.account.id); } catch { /* the summary still loads; the alert fired inside */ } }
      const summary = await deps.getCreditSummary?.(identity.account.id, role);
      if (!summary) return res.status(500).json({ error: "We could not load your referral credits" });
      // Seeker open-ask slots ride on the summary; fail-open: a count failure omits them, never the credits.
      let slots: OpenAskSlots | undefined;
      if (role === "job_seeker" && deps.getOpenAskSlots) {
        try { slots = await deps.getOpenAskSlots(identity.account.id, Date.now()); } catch { slots = undefined; }
      }
      res.set("Cache-Control", "private, no-store");
      res.json({ summary: slots && typeof summary === "object" ? { ...summary, slots } : summary });
    } catch { res.status(500).json({ error: "We could not load your referral credits" }); }
  });
  // D-473 §8.4: the seeker's private supply-reward summary (aggregate counts only). While the release
  // switch is off it answers 404 before identity or any read; every response is strict-schema checked.
  app.get("/api/supply-rewards/me", async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    if (!SUPPLY_REWARD_V2_ENABLED) return res.status(404).json({ error: "Supply rewards are not available yet" });
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to view your referral rewards" });
      const summary = await (deps.getSupplyRewardSummary ?? defaultSupplyRewardSummary)(identity.account.id);
      res.json(supplyRewardSummarySchema.parse(summary));
    } catch { res.status(500).json({ error: "We could not load your referral rewards" }); }
  });
  // The caller's own credit ledger rows (kit credits panel): owner only, newest first, never cached.
  app.get("/api/credits/ledger", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to view your credit history" });
      const query = creditLedgerQuerySchema.safeParse(req.query);
      if (!query.success) return res.status(400).json({ error: "Choose a role and a page size of 1 to 100" });
      const entries = await (deps.listCreditLedger ?? listCreditLedger)(identity.account.id, query.data.role, query.data.limit);
      res.set("Cache-Control", "private, no-store");
      res.json(creditLedgerResponseSchema.parse({ entries }));
    } catch { res.status(500).json({ error: "We could not load your credit history" }); }
  });
  app.get("/api/billing/receipts", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to view your receipts" });
      const role = req.query.role === "referrer" ? "referrer" : "job_seeker";
      const receipts = await (deps.listMyPaymentReceipts ?? listMyPaymentReceipts)(identity.account.id, role);
      res.set("Cache-Control", "private, no-store");
      res.json({ receipts });
    } catch { res.status(500).json({ error: "We could not load your receipts" }); }
  });
  app.get("/api/seeker-alerts", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to view your alerts" });
      const alerts = await (deps.listSeekerAlerts ?? listSeekerAlerts)(identity.account.id);
      res.set("Cache-Control", "private, no-store");
      res.json({ alerts });
    } catch { res.status(500).json({ error: "We could not load your alerts" }); }
  });
  app.post("/api/seeker-alerts", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to watch a company" });
      const alert = await (deps.createSeekerAlert ?? createSeekerAlert)(identity.account.id, { companyDomain: req.body?.companyDomain });
      record({ actorUserId: identity.account.id, action: "seeker_alert.created", outcome: "success", resourceType: "seeker_alert", resourceId: (alert as { id?: number }).id });
      res.status(201).json({ alert });
    } catch (error) {
      const message = error instanceof Error ? error.message : "We could not save this alert";
      res.status(/valid company domain|alerts|already watch/i.test(message) ? 400 : 500).json({ error: message });
    }
  });
  app.patch("/api/seeker-alerts/:alertId", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      const alertId = Number(req.params.alertId);
      if (!identity) return res.status(401).json({ error: "Sign in to change your alerts" });
      if (!Number.isInteger(alertId) || alertId <= 0) return res.status(400).json({ error: "Invalid alert" });
      const alert = await (deps.setSeekerAlertPaused ?? setSeekerAlertPaused)(identity.account.id, alertId, req.body?.paused !== false);
      res.json({ alert });
    } catch (error) {
      const message = error instanceof Error ? error.message : "We could not update this alert";
      res.status(/not in your account/i.test(message) ? 404 : 500).json({ error: message });
    }
  });
  app.delete("/api/seeker-alerts/:alertId", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      const alertId = Number(req.params.alertId);
      if (!identity) return res.status(401).json({ error: "Sign in to remove your alerts" });
      if (!Number.isInteger(alertId) || alertId <= 0) return res.status(400).json({ error: "Invalid alert" });
      const result = await (deps.deleteSeekerAlert ?? deleteSeekerAlert)(identity.account.id, alertId);
      record({ actorUserId: identity.account.id, action: "seeker_alert.deleted", outcome: "success", resourceType: "seeker_alert", resourceId: alertId });
      res.json(result);
    } catch (error) {
      const message = error instanceof Error ? error.message : "We could not remove this alert";
      res.status(/not in your account/i.test(message) ? 404 : 500).json({ error: message });
    }
  });
  const loadAccess = async (userId: number, mark?: TimingMark): Promise<ReferrerAccessResponse> => {
    const profileStarted = performance.now();
    const access = await deps.getVerifiedWorkEmailAccess?.(userId);
    mark?.("profile", performance.now() - profileStarted);
    const directoryStarted = performance.now();
    const [named] = access ? await attachCompanyIdentities([access], row => row.workEmailDomain, lookupCompanies) : [];
    if (access) mark?.("directory", performance.now() - directoryStarted);
    return {
      verifiedCompanyAccess: Boolean(access), workEmailDomain: access?.workEmailDomain ?? null, companyName: named?.companyName ?? null, companyInitials: named?.companyInitials ?? null,
      // D-31000: the server's freshness verdict rides both /access and the home bundle only when the access answer carries it.
      ...(access?.reverifyRequired === undefined ? {} : { reverifyRequired: access.reverifyRequired === true }),
    } satisfies ReferrerAccessResponse;
  };
  /** BUG-3154: Open to referrals availability for a verified referrer's work domain; fail closed. */
  const openReferralsAvailableFor = async (access: ReferrerAccessResponse): Promise<boolean> => {
    if (!access.verifiedCompanyAccess || !access.workEmailDomain || access.reverifyRequired === true) return false;
    try { return await (deps.openReferralsViewerAvailable ?? defaultOpenReferralsViewerAvailable)(access.workEmailDomain); }
    catch { return false; }
  };
  /** BUG-3347: candidate-search availability for a verified referrer; fail closed. */
  const referrerSearchAvailableFor = async (userId: number, access: ReferrerAccessResponse): Promise<boolean> => {
    if (!access.verifiedCompanyAccess || !access.workEmailDomain) return false;
    try { return await (deps.referrerSearchViewerAvailable ?? defaultReferrerSearchViewerAvailable)(userId); }
    catch (error) {
      // Fail closed, but not silently: a failed read and a real "not eligible" both used to leave the home
      // telling the referrer candidate search was not available for them, with nothing written down.
      console.error("[ReferrerHome] referrer search availability read failed", { reason: "viewer_unavailable" });
      captureServerError(error instanceof Error ? error : new Error("Referrer search availability read failed"), { area: "referrer_home", reason: "viewer_unavailable" });
      return false;
    }
  };
  app.get("/api/company-referrals/access", async (req, res) => {
    try {
      // The session gate resolved this identity for the same request; resolving it again cost a second session and
      // user read per access check (Sentry names both). Fall back to resolving only when no gate ran.
      const gated = res.locals[REFERRER_GATE_IDENTITY_LOCAL] as Awaited<ReturnType<typeof deps.resolveIdentity>> | undefined;
      const identity = gated ?? await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in with your company email to continue" });
      // PERF-company-access-2s: the steps below answer on the Server-Timing header (app;dur + one entry each) so a
      // device run says which one holds the 2.2 s. Timing only: the reads and their order are unchanged.
      const accessStarted = performance.now();
      const body = await loadAccess(identity.account.id, timingMarksFor(res));
      markTiming(res, "access-total", performance.now() - accessStarted);
      // BUG-3154/BUG-3347: only the home's separate-endpoint fallback asks for the availability verdicts.
      const availabilityStarted = performance.now();
      const [openReferralsAvailable, referrerSearchAvailable] = await Promise.all([
        req.query.openReferrals === "1" && body.verifiedCompanyAccess ? openReferralsAvailableFor(body) : Promise.resolve(undefined),
        req.query.referrerSearch === "1" && body.verifiedCompanyAccess ? referrerSearchAvailableFor(identity.account.id, body) : Promise.resolve(undefined),
      ]);
      if (req.query.openReferrals === "1" || req.query.referrerSearch === "1") markTiming(res, "availability", performance.now() - availabilityStarted);
      // D-057 §0b.5: the session gate (installed before this router) leaves its answer for this request.
      const sessionPasses: unknown = res.locals[REFERRER_SESSION_LOCAL];
      const extras = {
        ...(openReferralsAvailable === undefined ? {} : { openReferralsAvailable }),
        ...(referrerSearchAvailable === undefined ? {} : { referrerSearchAvailable: referrerSearchAvailable && sessionPasses !== false }),
      };
      // PERF-phone-budget-2500-next (BUG-5926, BUG-2089): the inbox may ask for its two employee lists in the same
      // call as the verdict (`inbox=1`). This route is ungated so a seeker's browser no longer asks the
      // referrer-only inbox endpoint and reads 403; the lists themselves are read only when the session gate
      // passed as a verified referrer, the same rule /api/company-referrals/inbox enforces. A list that cannot
      // be read is null here and the inbox asks for it again through the gated reads.
      const inboxWanted = req.query.inbox === "1";
      const readInboxList = async (scope: "new" | "completed") => {
        try { return await loadInbox(identity.account.id, scope); } catch { return null; }
      };
      const inboxStarted = performance.now();
      const [inboxNew, inboxCompleted] = inboxWanted && body.verifiedCompanyAccess && sessionPasses === true
        ? await Promise.all([readInboxList("new"), readInboxList("completed")])
        : [null, null];
      if (inboxWanted) markTiming(res, "inbox", performance.now() - inboxStarted);
      res.set("Cache-Control", "private, no-store");
      res.json({
        ...body, ...extras,
        ...(typeof sessionPasses === "boolean" ? { codeRequired: body.verifiedCompanyAccess && !sessionPasses } : {}),
        ...(inboxWanted ? { inboxNew, inboxCompleted } : {}),
      });
    } catch (error) {
      // OBS-referrals-access-500 (owner, 2 Jan 2027): this catch used to swallow the error, so seven 500s in one
      // night left no stack anywhere - the alert mail carries status, route and duration only, and the [slow-api]
      // line carries no error at all. Bind it, log it, and send it to Sentry; the response body is unchanged,
      // because this route is access control and a message on the wire would be a leak.
      console.error("[referrals-access] 500", {
        route: `${req.method} ${req.baseUrl}${req.path}`,
        message: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      });
      captureServerError(error instanceof Error ? error : new Error("Company-email access check failed"), { area: "referrals_access" });
      res.status(500).json({ error: "We could not check your company-email access" });
    }
  });
  app.get("/api/referrer-impact/me", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in with your company email to view private impact" });
      const summary = await (deps.getPrivateReferrerImpactSummary ?? getPrivateReferrerImpactSummary)(identity.account.id);
      res.set("Cache-Control", "private, no-store");
      res.json({ summary });
    } catch (error) { res.status(/verify your company email/i.test(error instanceof Error ? error.message : "") ? 403 : 500).json({ error: error instanceof Error ? error.message : "We could not load private impact" }); }
  });
  app.get("/api/referral-impact", async (_req, res) => {
    try {
      const impact = await deps.getPublicReferralImpact?.() ?? { acceptedReferrals: 0 };
      res.set("Cache-Control", "public, max-age=120");
      res.json({ acceptedReferrals: Math.max(0, Math.floor(impact.acceptedReferrals)) });
    } catch { res.status(503).json({ error: "Referral impact is unavailable right now" }); }
  });
  app.get("/api/referrer/impact-summary", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in with your work email to see your referral impact" });
      if (!deps.getReferrerImpactSummary) return res.status(503).json({ error: "Your referral impact is unavailable right now" });
      const summary = await deps.getReferrerImpactSummary(identity.account.id);
      record({ actorUserId: identity.account.id, action: "referrer_impact.viewed", outcome: "success", resourceType: "referrer_impact", metadata: { acceptedReferrals: summary.acceptedReferrals, introductions: summary.introductions, activeConversations: summary.activeConversations, outcomesShared: summary.outcomesShared, pendingRequests: summary.pendingRequests } });
      res.set("Cache-Control", "private, no-store");
      res.json(summary);
    } catch (error) { res.status(500).json({ error: error instanceof Error ? error.message : "We could not load your referral impact" }); }
  });
  app.get("/api/referrer-fast-track/me", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in with your verified company email to create your link" });
      if (!deps.getOrCreateReferrerFastTrackLink) return res.status(503).json({ error: "Your link is unavailable right now" });
      const link = await deps.getOrCreateReferrerFastTrackLink(identity.account.id);
      const origin = publicOutboundOrigin(req);
      const url = `${origin}/fast/${encodeURIComponent(link.linkCode)}`;
      const vanityUrl = `${origin}/refer/${encodeURIComponent(companySlugFromDomain(link.companyDomain))}/${encodeURIComponent(link.vanityAlias)}`;
      record({ actorUserId: identity.account.id, action: "referrer_fast_track.link_accessed", outcome: "success", resourceType: "referrer_fast_track", companyDomain: link.companyDomain, metadata: { active: link.isActive } });
      res.set("Cache-Control", "private, no-store");
      // D-089.server (§4.6): the screen name the referrer chose, only while the switch is on.
      const screenName = REQUEST_INBOX_LINK_ENABLED ? { screenName: publicScreenName(link.vanityAlias) } : {};
      res.json({ link: { ...link, url, vanityUrl, suggestedBioCopy: `Private referral requests at ${link.companyDomain} via skipwait.me.`, ...screenName } });
    } catch (error) { res.status(/verify your company email/i.test(error instanceof Error ? error.message : "") ? 403 : 500).json({ error: error instanceof Error ? error.message : "We could not create your link" }); }
  });
  // D-089.server (§4.3, D-398): choose the link's screen name. 404 while REQUEST_INBOX_LINK_ENABLED is off.
  app.put("/api/referrer-fast-track/me/screen-name", async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    if (!REQUEST_INBOX_LINK_ENABLED) return res.status(404).json({ error: "Not found" });
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in with your verified company email to name your link" });
      if (!deps.setReferrerScreenName) return res.status(503).json({ error: "Your link is unavailable right now" });
      const parsed = screenNameInputSchema.safeParse(req.body);
      if (!parsed.success) return res.status(422).json(screenNameRefusalFor("screen_name_invalid"));
      const result = await deps.setReferrerScreenName(identity.account.id, parsed.data);
      // §7: no name or alias in the metadata.
      record({ actorUserId: identity.account.id, action: "referrer_fast_track.screen_name_set", outcome: "success", resourceType: "referrer_fast_track", metadata: { renamed: result.renamed } });
      res.json({ screenName: publicScreenName(result.vanityAlias), renamed: result.renamed });
    } catch (error) {
      if (error instanceof ScreenNameRefusedError) return res.status(screenNameRefusalStatus(error.code)).json(screenNameRefusalFor(error.code));
      if (/verify your company email/i.test(error instanceof Error ? error.message : "")) return res.status(403).json({ error: "Verify your company email before naming your link" });
      res.status(500).json({ error: "We could not save your screen name" });
    }
  });
  // D-089.server (§4.5): turn a paused link back on. 404 while REQUEST_INBOX_LINK_ENABLED is off.
  app.post("/api/referrer-fast-track/me/resume", async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    if (!REQUEST_INBOX_LINK_ENABLED) return res.status(404).json({ error: "Not found" });
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to turn your link back on" });
      if (!deps.resumeReferrerFastTrackLink) return res.status(503).json({ error: "Your link is unavailable right now" });
      const result = await deps.resumeReferrerFastTrackLink(identity.account.id);
      record({ actorUserId: identity.account.id, action: "referrer_fast_track.link_resumed", outcome: "success", resourceType: "referrer_fast_track", companyDomain: result.companyDomain, metadata: { resumed: result.resumed } });
      res.json({ resumed: result.resumed, isActive: result.isActive });
    } catch (error) {
      if (/verify your company email/i.test(error instanceof Error ? error.message : "")) return res.status(403).json({ error: "Verify your company email before turning your link back on" });
      res.status(500).json({ error: "We could not turn your link back on" });
    }
  });
  app.post("/api/referrer-fast-track/me/deactivate", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to pause your link" });
      if (!deps.deactivateReferrerFastTrackLink) return res.status(503).json({ error: "Your link is unavailable right now" });
      const result = await deps.deactivateReferrerFastTrackLink(identity.account.id);
      record({ actorUserId: identity.account.id, action: "referrer_fast_track.link_paused", outcome: "success", resourceType: "referrer_fast_track", metadata: { deactivated: result.deactivated } });
      res.set("Cache-Control", "private, no-store");
      res.json(result);
    } catch { res.status(500).json({ error: "We could not pause your link" }); }
  });
  app.get("/api/referrer-fast-track/:linkCode", async (req, res) => {
    try {
      if (!deps.getPublicReferrerFastTrackLink) return res.status(503).json({ error: "Your link is unavailable right now" });
      const link = await deps.getPublicReferrerFastTrackLink(req.params.linkCode);
      if (!link) return res.status(404).json({ error: "This private referral link is no longer active" });
      record({ action: "referrer_fast_track.link_resolved", outcome: "success", resourceType: "referrer_fast_track", companyDomain: link.companyDomain, metadata: { public: true, ...("screenName" in link ? { named: link.screenName !== null } : {}) } });
      res.set("Cache-Control", "no-store");
      res.json({ link });
    } catch { res.status(500).json({ error: "We could not open this private referral link" }); }
  });
  app.get("/api/referrer-fast-track/vanity/:companySlug/:vanityAlias", async (req, res) => {
    try {
      if (!deps.getPublicReferrerFastTrackVanityLink) return res.status(503).json({ error: "Your link is unavailable right now" });
      const link = await deps.getPublicReferrerFastTrackVanityLink(req.params.companySlug, req.params.vanityAlias);
      if (!link) return res.status(404).json({ error: "This private referral link is no longer active" });
      record({ action: "referrer_fast_track.vanity_resolved", outcome: "success", resourceType: "referrer_fast_track", companyDomain: link.companyDomain, metadata: { public: true, ...("screenName" in link ? { named: link.screenName !== null } : {}) } });
      res.set("Cache-Control", "no-store");
      res.json({ link });
    } catch { res.status(500).json({ error: "We could not open this private referral link" }); }
  });
  app.post("/api/smart-pitch", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to create a private starting draft" });
      const { attachmentId, targetRoleUrl, companyDomain } = req.body as { attachmentId?: number; targetRoleUrl?: string; companyDomain?: string };
      if (!Number.isInteger(attachmentId) || !targetRoleUrl || !isValidTargetRoleUrl(targetRoleUrl)) return res.status(400).json({ error: "Add a valid Target Role URL and uploaded resume first" });
      const attachment = await (deps.getOwnedResumeAttachmentForPitch ?? getOwnedResumeAttachmentForPitch)(identity.account.id, Number(attachmentId));
      const requestedCompany = typeof companyDomain === "string" && /^[a-z0-9][a-z0-9.-]{1,251}[a-z0-9]$/i.test(companyDomain.trim()) ? companyDomain.trim().toLowerCase() : new URL(targetRoleUrl).hostname.replace(/^www\./, "").toLowerCase();
      let resumeUrl: string | undefined;
      if (attachment.mimeType === "application/pdf") { try { resumeUrl = await deps.storageGetSignedUrl(attachment.fileKey); } catch { resumeUrl = undefined; } }
      const draft = await (deps.draftSmartReferralPitch ?? draftSmartReferralPitch)({ canonicalPersonId: identity.account.canonicalPersonId, companyDomain: requestedCompany, targetRoleUrl: normalizeTargetRoleUrl(targetRoleUrl), resumeUrl, resumeMimeType: attachment.mimeType });
      record({ actorUserId: identity.account.id, action: "smart_pitch.drafted", outcome: "success", resourceType: "attachment", resourceId: attachment.id, companyDomain: requestedCompany, metadata: { pdfUsed: Boolean(resumeUrl) } });
      res.set("Cache-Control", "private, no-store");
      res.json({ draft });
    } catch (error) { const message = error instanceof Error ? error.message : "We could not create a starting draft"; const status = /private resume is unavailable/i.test(message) ? 403 : 500; const safeMessage = status === 403 || /resume|draft|upload|document|PDF|Word|PNG|JPEG/i.test(message) ? message : "We could not create a starting draft"; res.status(status).json({ error: safeMessage }); }
  });
  app.post("/api/referral-share-cards/:requestId", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req); const requestId = Number(req.params.requestId);
      if (!identity) return res.status(401).json({ error: "Sign in to create a share card" });
      if (!Number.isInteger(requestId) || requestId <= 0) return res.status(400).json({ error: "Invalid referral reference" });
      const card = await (deps.getOrCreateReferralShareCard ?? getOrCreateReferralShareCard)(identity.account.id, requestId);
      const shareUrl = `${publicOutboundOrigin(req)}/share-card/${encodeURIComponent(card.shareToken)}`;
      record({ actorUserId: identity.account.id, action: "referral_share_card.created", outcome: "success", resourceType: "referral_share_card", resourceId: requestId, companyDomain: card.companyDomain, metadata: { status: card.status } });
      // D-1250 (2)(b): 201 for a new link, 200 when the active link was reused (the client accepts both).
      res.set("Cache-Control", "private, no-store"); res.status(card.created === false ? 200 : 201).json({ shareToken: card.shareToken, shareUrl, companyDomain: card.companyDomain, status: "accepted" });
    } catch (error) { const message = error instanceof Error ? error.message : "We could not create a share card"; res.status(SHARE_CARD_NOT_ELIGIBLE.test(message) ? 403 : 500).json({ error: message }); }
  });
  app.get("/api/referral-share-cards/:requestId", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req); const requestId = Number(req.params.requestId);
      if (!identity) return res.status(401).json({ error: "Sign in to view your share link" });
      if (!Number.isInteger(requestId) || requestId <= 0) return res.status(400).json({ error: "Invalid referral reference" });
      const state = await (deps.getReferralShareCardState ?? getReferralShareCardState)(identity.account.id, requestId);
      const active = Boolean(state.active && state.shareToken);
      const shareUrl = active ? `${publicOutboundOrigin(req)}/share-card/${encodeURIComponent(state.shareToken as string)}` : null;
      res.set("Cache-Control", "private, no-store"); res.json({ active, shareUrl });
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (SHARE_CARD_NOT_ELIGIBLE.test(message)) return res.status(403).json({ error: message });
      res.status(500).json({ error: "We could not check your share link" });
    }
  });
  app.delete("/api/referral-share-cards/:requestId", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req); const requestId = Number(req.params.requestId);
      if (!identity) return res.status(401).json({ error: "Sign in to remove a share card" });
      if (!Number.isInteger(requestId) || requestId <= 0) return res.status(400).json({ error: "Invalid referral reference" });
      const result = await (deps.revokeReferralShareCard ?? revokeReferralShareCard)(identity.account.id, requestId);
      record({ actorUserId: identity.account.id, action: "referral_share_card.revoked", outcome: "success", resourceType: "referral_share_card", resourceId: requestId, metadata: { revoked: result.revoked } });
      res.set("Cache-Control", "private, no-store"); res.json(result);
    } catch (error) { const message = error instanceof Error ? error.message : "We could not remove that share card"; res.status(SHARE_CARD_NOT_ELIGIBLE.test(message) ? 403 : 500).json({ error: message }); }
  });
  app.get("/api/referral-share-cards/public/:shareToken", async (req, res) => {
    try {
      if (!/^[a-zA-Z0-9-]{16,64}$/.test(req.params.shareToken)) return res.status(404).json({ error: "This share card is unavailable" });
      const card = await (deps.getPublicReferralShareCard ?? getPublicReferralShareCard)(req.params.shareToken);
      if (!card) return res.status(404).json({ error: "This share card is unavailable" });
      record({ action: "referral_share_card.resolved", outcome: "success", resourceType: "referral_share_card", companyDomain: card.companyDomain, metadata: { public: true } });
      res.set("Cache-Control", "no-store"); res.json({ card: { companyDomain: card.companyDomain, status: "accepted", ...(card.inviteCode ? { inviteCode: card.inviteCode } : {}) } });
    } catch { res.status(500).json({ error: "We could not open this share card" }); }
  });
  app.get("/api/referral-share-cards/public/:shareToken/image.png", async (req, res) => {
    try {
      if (!isOpaqueShareToken(req.params.shareToken)) return res.status(404).end();
      const card = await (deps.getPublicReferralShareCard ?? getPublicReferralShareCard)(req.params.shareToken);
      if (!card) return res.status(404).end();
      const companyDomain = escapeHtml(card.companyDomain);
      const svg = `<svg width="1200" height="630" viewBox="0 0 1200 630" xmlns="http://www.w3.org/2000/svg"><rect width="1200" height="630" fill="#131311"/><rect x="48" y="48" width="1104" height="534" rx="6" fill="#f4f4f1" stroke="#f0b4a8" stroke-width="3"/><rect x="94" y="100" width="74" height="74" rx="3" fill="#e8442e"/><path d="M112 137h38M131 118v38" stroke="#fff" stroke-width="7" stroke-linecap="round"/><text x="94" y="232" fill="#000" font-family="Arial, sans-serif" font-size="28" font-weight="700" letter-spacing="4">SKIPWAIT.ME · PRIVATE REFERRAL</text><text x="94" y="332" fill="#000" font-family="Arial, sans-serif" font-size="64" font-weight="700">Accepted at ${companyDomain}</text><text x="94" y="405" fill="#505050" font-family="Arial, sans-serif" font-size="34">Shared voluntarily. No hiring outcome is implied.</text><line x1="94" y1="478" x2="1106" y2="478" stroke="#dcdcd4" stroke-width="3"/><text x="94" y="532" fill="#c2351f" font-family="Arial, sans-serif" font-size="28">A factual company-level milestone</text></svg>`;
      const image = await sharp(Buffer.from(svg)).png().toBuffer();
      res.set("Cache-Control", "public, max-age=300"); res.type("png").send(image);
    } catch { res.status(500).end(); }
  });
  app.get("/share-card/:shareToken", async (req, res) => {
    try {
      if (!isOpaqueShareToken(req.params.shareToken)) return res.status(404).type("html").send("<!doctype html><title>Share card unavailable</title><meta name=\"robots\" content=\"noindex\"><body style=\"margin:0;background:#f4f4f1;color:#131311;font-family:Barlow,'Helvetica Neue',Arial,sans-serif\"><main style=\"min-height:100dvh;display:grid;place-items:center;padding:24px;box-sizing:border-box\"><section style=\"max-width:420px;border:1px solid #dcdcd4;border-radius:3px;background:#fbfbf8;padding:28px;text-align:center\"><h1 style=\"margin:0;font-size:26px\">Share card unavailable</h1><p style=\"margin:12px 0 0;color:#5f5f58;line-height:1.5\">This voluntary milestone card may have been removed.</p></section></main></body>");
      const card = await (deps.getPublicReferralShareCard ?? getPublicReferralShareCard)(req.params.shareToken);
      if (!card) return res.status(404).type("html").send("<!doctype html><title>Share card unavailable</title><meta name=\"robots\" content=\"noindex\"><body style=\"margin:0;background:#f4f4f1;color:#131311;font-family:Barlow,'Helvetica Neue',Arial,sans-serif\"><main style=\"min-height:100dvh;display:grid;place-items:center;padding:24px;box-sizing:border-box\"><section style=\"max-width:420px;border:1px solid #dcdcd4;border-radius:3px;background:#fbfbf8;padding:28px;text-align:center\"><h1 style=\"margin:0;font-size:26px\">Share card unavailable</h1><p style=\"margin:12px 0 0;color:#5f5f58;line-height:1.5\">This voluntary milestone card may have been removed.</p></section></main></body>");
      const origin = publicOutboundOrigin(req); const canonicalUrl = `${origin}/share-card/${encodeURIComponent(req.params.shareToken)}`; const imageUrl = `${origin}/api/referral-share-cards/public/${encodeURIComponent(req.params.shareToken)}/image.png`; const companyDomain = escapeHtml(card.companyDomain);
      record({ action: "referral_share_card.viewed", outcome: "success", resourceType: "referral_share_card", companyDomain: card.companyDomain, metadata: { public: true } });
      const joinHref = card.inviteCode ? `${origin}/start?invite=${encodeURIComponent(card.inviteCode)}` : `${origin}/start`;
      res.set("Cache-Control", "no-store"); res.type("html").send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Accepted referral at ${companyDomain} | skipwait.me</title><meta name="description" content="A voluntarily shared referral acceptance milestone at ${companyDomain}. No hiring outcome is implied."><link rel="canonical" href="${canonicalUrl}"><meta property="og:type" content="website"><meta property="og:site_name" content="skipwait.me"><meta property="og:title" content="Accepted at ${companyDomain}"><meta property="og:description" content="Shared voluntarily. No hiring outcome is implied."><meta property="og:url" content="${canonicalUrl}"><meta property="og:image" content="${imageUrl}"><meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="Accepted at ${companyDomain}"><meta name="twitter:description" content="Shared voluntarily. No hiring outcome is implied."><meta name="twitter:image" content="${imageUrl}"><style>body{margin:0;background:#f4f4f1;color:#131311;font-family:Barlow,'Helvetica Neue',Arial,sans-serif}.card{box-sizing:border-box;min-height:100dvh;display:flex;align-items:center;justify-content:center;padding:24px}.panel{width:min(100%,520px);border:1px solid #dcdcd4;border-radius:3px;background:#fbfbf8;padding:32px}.mark{display:grid;place-items:center;width:48px;height:48px;border-radius:2px;background:#e8442e;color:#131311;font-weight:800;font-size:24px}.eyebrow{margin:24px 0 0;color:#131311;font-size:12px;font-weight:800;letter-spacing:.14em}.title{margin:12px 0 0;font-size:38px;font-weight:700;line-height:.95;text-transform:uppercase;letter-spacing:.005em}.copy{margin:20px 0 0;color:#505050;font-size:16px;line-height:1.55}.note{margin:20px 0 0;border-radius:2px;background:#fbe0da;padding:14px;color:#131311;font-size:14px;line-height:1.45}.cta{display:block;margin:24px 0 0;border-radius:2px;background:#131311;color:#f4f4f1;text-align:center;text-decoration:none;font-weight:800;font-size:16px;padding:16px}</style></head><body><main class="card"><section class="panel" aria-label="Referral acceptance milestone"><div class="mark">✓</div><p class="eyebrow">SKIPWAIT.ME · PRIVATE REFERRAL</p><h1 class="title">Accepted at ${companyDomain}</h1><p class="copy">A private referral request was accepted at ${companyDomain}.</p><p class="note">Shared voluntarily. No hiring outcome is implied.</p><a class="cta" href="${joinHref}">Get your own referral</a></section></main></body></html>`);
    } catch { res.status(500).type("html").send("<!doctype html><title>Share card unavailable</title>"); }
  });
  app.get("/api/personal-invites/me", async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to create your personal invite link" });
      // FIRSTVISIT-invite-links (D-561): every signed-in account gets its attributed personal link.
      // The D-194 paid-invoice issuance lock is gone; claim and reward rules are unchanged.
      if (!deps.getOrCreatePersonalReferralInvite) return res.status(503).json({ error: "Personal invites are not available yet" });
      const invite = await deps.getOrCreatePersonalReferralInvite(identity.account.id);
      res.json({ invite, locked: false });
    } catch { res.status(500).json({ error: "We could not create your personal invite link" }); }
  });
  app.post("/api/personal-invites/claim", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      const inviteCode = typeof req.body?.inviteCode === "string" ? req.body.inviteCode.slice(0, 64) : "";
      const verifiedEmail = identity?.primaryEmail?.emailAddress?.trim().toLowerCase() ?? "";
      if (!identity) return res.status(401).json({ error: "Sign in before claiming an invite" });
      if (!inviteCode) return res.status(400).json({ error: "An invite code is required" });
      if (!verifiedEmail || identity.primaryEmail?.verification?.status !== "verified") return res.status(403).json({ error: "Verify your email before claiming an invite" });
      if (!deps.claimPersonalReferralInvite) return res.status(503).json({ error: "Personal invites are not available yet" });
      const reward = await deps.claimPersonalReferralInvite(identity.account.id, { inviteCode, verifiedEmail });
      record({ actorUserId: identity.account.id, action: "personal_invite.claimed", outcome: reward.rewarded ? "success" : "denied", resourceType: "personal_invite", metadata: { rewarded: reward.rewarded, reason: reward.reason ?? null, tokenCount: reward.tokenCount ?? 0 } });
      res.json({ reward });
    } catch { res.status(500).json({ error: "We could not apply that invite" }); }
  });
  app.get("/api/company-referrals/mine", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to view your referral requests" });
      // Reconcile-on-read: stale unclaimed asks close with their credit
      // refunded. Fail-open — a reconcile failure never blocks listing.
      let expiredRequestIds: number[] = [];
      try {
        if (deps.reconcileExpiredPendingReferrals) expiredRequestIds = (await deps.reconcileExpiredPendingReferrals(identity.account.id, Date.now())).expiredRequestIds ?? [];
      } catch { expiredRequestIds = []; }
      // These reads all depend on expiry reconciliation, but not on each other. Start the
      // independent slot/history reads while the list and its private projections are loading.
      const listedRead = deps.listJobSeekerCompanyReferrals?.(identity.account.id);
      const slotsRead = (async () => {
        try { return await deps.getOpenAskSlots?.(identity.account.id, Date.now()); } catch { return undefined; }
      })();
      const historyRead = (async () => {
        // Fail closed: a payload doubt must never show first-timer sample rows.
        try { return await deps.hasEverCreatedReferralRequest?.(identity.account.id) ?? true; } catch { return true; }
      })();
      const listed = await listedRead ?? [];
      const toExpiresAt = (row: Record<string, unknown>): string | null => {
        const createdAt = row.createdAt;
        if (typeof createdAt !== "string" && !(createdAt instanceof Date)) return null;
        const coverageVisibleAt = row.coverageVisibleAt;
        // D-061: waiting asks count down 90 days from creation; everything else 7 days from first visibility (creation for pre-0095 rows).
        const expiresAt = getAskShelfLifeEndsAtMs({
          createdAt,
          waitingForCoverage: row.waitingForCoverage === true || row.waitingForCoverage === 1,
          coverageVisibleAt: coverageVisibleAt instanceof Date || typeof coverageVisibleAt === "string" || typeof coverageVisibleAt === "number" ? coverageVisibleAt : null,
        });
        return expiresAt === null ? null : new Date(expiresAt).toISOString();
      };
      const blockedMine = await blockedRequestIds(identity.account.id, listed);
      let requests: Array<Record<string, unknown>> = await attachCompanyIdentities((listed as Array<Record<string, unknown>>).filter(row => !blockedMine.has(Number(row.id))).map((row): Record<string, unknown> => ({ ...withParsedJobFunction(row), expiresAt: toExpiresAt(row) })), row => row.companyDomain, lookupCompanies);
      if (process.env.BYOR_LINK_ENABLED === "true") {
        const waitingForInvite = (row: Record<string, unknown>) => row.status === "pending" && (row.waitingForCoverage === true || row.waitingForCoverage === 1) && row.referrerId == null;
        // Item 12/27: the insider already took the ask, so the row is no longer waiting but still shows its delivered line.
        const takenByReferrer = (row: Record<string, unknown>) => row.status === "pending" && row.referrerId != null;
        const inviteIds = requests.filter(row => waitingForInvite(row) || takenByReferrer(row)).map(row => Number(row.id)).filter(id => Number.isInteger(id) && id > 0);
        if (inviteIds.length) {
          try {
            const listInvites = deps.listAskInvitesForRequests ?? (await import("./askInvites")).listAskInvitesForRequests;
            const invites = await listInvites(identity.account.id, inviteIds);
            requests = requests.map(row => {
              const requestId = Number(row.id);
              if (!Number.isInteger(requestId)) return row;
              const invite = invites.get(requestId);
              if (!invite) return row;
              // A non-waiting row only ever projects the delivered state; an active or claimed link cannot describe it.
              if (!waitingForInvite(row) && !(takenByReferrer(row) && invite.state === "delivered")) return row;
              return { ...row, askInvite: { state: invite.state, createdAt: invite.createdAt, expiresAt: invite.expiresAt } };
            });
          } catch (error) { captureServerError(error, { area: "ask_invite_mine_projection" }); }
        }
      }
      // REFER-coverage-invite-sender (D-1004): the waiting request already holds an active company-coverage
      // invitation; project its code to its owner only, never to a covered, non-waiting or other user's row.
      const coverageEligible = (row: Record<string, unknown>) => row.status === "pending" && (row.waitingForCoverage === true || row.waitingForCoverage === 1) && row.referrerId == null;
      const coverageIds = requests.filter(coverageEligible).map(row => Number(row.id)).filter(id => Number.isInteger(id) && id > 0);
      if (coverageIds.length) {
        try {
          const listCodes = deps.listCoverageInviteCodesForRequests ?? (await import("./db")).listActiveCoverageInviteCodesForRequests;
          const codes = await listCodes(identity.account.id, coverageIds);
          requests = requests.map(row => {
            if (!coverageEligible(row)) return row;
            const code = codes.get(Number(row.id));
            return typeof code === "string" && code ? { ...row, coverageInviteCode: code } : row;
          });
        } catch (error) { captureServerError(error, { area: "coverage_invite_mine_projection" }); }
      }
      record({ actorUserId: identity.account.id, action: "company_referral.seeker_home_viewed", outcome: "success", resourceType: "request_home", metadata: { requestCount: requests.length, expiredCount: expiredRequestIds.length } });
      const [slots, hasEverAsked] = await Promise.all([slotsRead, historyRead]);
      res.json({ requests, expiredRequestIds, hasEverAsked, ...(slots ? { slots } : {}) });
    } catch (error) { if (error instanceof BlockCheckUnavailableError) return referralUnavailable(res); res.status(500).json({ error: "We could not load your referral requests" }); }
  });
  const loadInbox = async (userId: number, requestedScope: string) => {
    const scope = requestedScope === "saved" || requestedScope === "completed" ? requestedScope : "new";
    const requests = deps.listCompanyReferralInboxByState ? await deps.listCompanyReferralInboxByState(userId, scope) : await deps.listCompanyReferralInbox(userId);
    const blockedInbox = await blockedRequestIds(userId, requests);
    const visible = requests.filter(row => typeof row !== "object" || row === null || !blockedInbox.has(Number((row as Record<string, unknown>).id)));
    record({ actorUserId: userId, action: "company_referral.inbox_viewed", outcome: "success", resourceType: "inbox", metadata: { requestCount: visible.length, scope } });
    // Sample-filled empty states: durable first-timer flag (claimed OR passed ever).
    // Fails CLOSED (true) so sample rows never show on doubt.
    let hasEverReviewed = true;
    try { hasEverReviewed = deps.hasEverReviewedReferral ? await deps.hasEverReviewedReferral(userId) : true; } catch { hasEverReviewed = true; }
    const withRefs = visible.map(row => {
      const parsed = isRecordRow(row) ? withParsedJobFunction(row) : row;
      const id = Number((parsed as Record<string, unknown>).id);
      // W1: referrers quote the HMAC public ref, never the sequential id.
      return Number.isInteger(id) && id > 0 ? { ...(parsed as Record<string, unknown>), publicRef: publicAskRef(id) } : parsed;
    });
    // D-174-pool-nudges part 1: a count only, at the caller's own verified company, and only while the switch is on.
    // Fail-soft: a count that cannot be read never hides the inbox.
    let waitingCount: number | undefined;
    if (POOL_NUDGES_ENABLED) {
      try { waitingCount = await (deps.countWaitingPoolRequestsForReferrer ?? defaultCountWaitingPoolRequestsForReferrer)(userId); }
      catch (error) { captureServerError(error, { area: "referrer_inbox_waiting_count" }); }
    }
    return { requests: await withCompanyIdentities(withRefs), scope, hasEverReviewed, ...(waitingCount === undefined ? {} : { waitingCount }) };
  };
  app.get("/api/company-referrals/inbox", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to view employee requests" });
      res.json(await loadInbox(identity.account.id, typeof req.query.scope === "string" ? req.query.scope : "new"));
    } catch (error) { if (error instanceof BlockCheckUnavailableError) return referralUnavailable(res); res.status(500).json({ error: "We could not load private company requests" }); }
  });
  // One call for the referrer home page: same helpers as the separate endpoints, one sign-in check, sections in parallel.
  // Unverified accounts get no inbox/impact data. A failing section is reported in `failed` and does not hide the others.
  app.get("/api/referrer/home-bundle", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in with your company email to continue" });
      const userId = identity.account.id;
      res.set("Cache-Control", "private, no-store");
      const access = await loadAccess(userId);
      const failed: string[] = [];
      // F2: a section whose block decision cannot be established is not a generic failure — it is unavailable, and
      // the body says so, so no consumer can read a missing inbox as an empty one.
      const unavailable: string[] = [];
      const section = async <T>(name: string, run: () => Promise<T>, skip = false): Promise<T | null> => {
        if (skip) return null;
        try { return await run(); } catch (error) { if (error instanceof BlockCheckUnavailableError) unavailable.push(name); else failed.push(name); return null; }
      };
      const verified = access.verifiedCompanyAccess;
      // BUG-2077: the inbox asks with ?parts=inbox for the verdict and its two lists only, in one call that never reads an
      // inbox for an unverified account, so its referring side no longer waits for a separate access check.
      const skipHomeSections = !verified || req.query.parts === "inbox";
      // BUG-3154: the home learns whether Open to referrals is available for this referrer in the same
      // one request, in parallel with the other sections, so an ineligible viewer never requests cards.
      const openReferrals = verified && !skipHomeSections
        ? openReferralsAvailableFor(access) : Promise.resolve(null);
      // BUG-3347: the same one request carries the candidate-search viewer verdict, so an ineligible
      // (demo/sandbox, operator, unlisted) referrer never mounts the entry and never requests its 403 route.
      // D-057 §0b.5: /access ANDs the session-gate verdict into this same field. This route is gated too, but
      // it must answer the same way for the same session, so the two can never disagree about mounting the entry.
      const sessionPassed = res.locals[REFERRER_SESSION_LOCAL] !== false;
      const referrerSearch = verified && !skipHomeSections
        ? referrerSearchAvailableFor(userId, access).then(available => available && sessionPassed) : Promise.resolve(null);
      const [preferences, fresh, saved, completed, profile, impact, thankYous, home, openReferralsAvailable, referrerSearchAvailable] = await Promise.all([
        section("preferences", () => (deps.getReferrerPreferences ?? getReferrerPreferences)(userId), skipHomeSections),
        section("inboxNew", () => loadInbox(userId, "new"), !verified),
        // REFERRER-home-waiting-truth: the asks this referrer opened and has not decided. scope=new drops them, so a
        // home without this section calls the queue clear while /queue still lists the ask. Same helper as inboxNew.
        section("inboxSaved", () => loadInbox(userId, "saved"), !verified),
        section("inboxCompleted", () => loadInbox(userId, "completed"), !verified),
        section("profile", () => (deps.getMyProfile ?? getMyProfile)(userId), skipHomeSections),
        section("impact", () => (deps.getPrivateReferrerImpactSummary ?? getPrivateReferrerImpactSummary)(userId), skipHomeSections),
        section("thankYous", () => (deps.listReferrerThankYous ?? listReferrerThankYous)(userId), skipHomeSections),
        // FIRSTVISIT-referrer-settings-truth: the home shows this month's capacity from the same read model as
        // GET /api/referrer/home, inside the page's one request.
        section("home", () => (deps.getReferrerHome ?? getReferrerHome)(userId), skipHomeSections),
        openReferrals,
        referrerSearch,
      ]);
      res.json({
        access: openReferralsAvailable === null && referrerSearchAvailable === null ? access : {
          ...access,
          ...(openReferralsAvailable === null ? {} : { openReferralsAvailable }),
          ...(referrerSearchAvailable === null ? {} : { referrerSearchAvailable }),
        },
        preferences, inboxNew: fresh, inboxSaved: saved, inboxCompleted: completed, profile, impact, thankYous, home, failed, unavailable,
      });
    } catch { res.status(500).json({ error: "We could not load your referrer home" }); }
  });
  app.post("/api/company-referrals/availability/open", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in with your verified company email to open referral capacity" });
      if (!deps.openCompanyReferralAvailability) return res.status(503).json({ error: "Referral availability is unavailable right now" });
      const requestedSlotCount = typeof req.body?.slotCount === "number" ? req.body.slotCount : 1;
      if (!Number.isInteger(requestedSlotCount) || requestedSlotCount < 1 || requestedSlotCount > 3) return res.status(400).json({ error: "Open between one and three real referral slots" });
      const result = await deps.openCompanyReferralAvailability(identity.account.id, { slotCount: requestedSlotCount });
      if (result.allocatedCount && deps.getSlotOpenedAlertRecipients) {
        try {
          const recipients = await deps.getSlotOpenedAlertRecipients(identity.account.id, result.allocatedRequestIds);
          const sender = deps.sendSlotOpenedAlertEmail ?? sendSlotOpenedAlertEmail;
          const origin = publicOutboundOrigin(req);
          const deliveries = await Promise.all(recipients.map(recipient => sender({ to: recipient.email ?? "", companyDomain: recipient.companyDomain, requestsUrl: `${origin}/requests` })));
          record({ actorUserId: identity.account.id, action: "company_referral.slot_open_alert_dispatched", outcome: deliveries.some(delivery => delivery.sent) ? "success" : "failure", resourceType: "referral_availability", companyDomain: result.companyDomain, metadata: { allocatedCount: result.allocatedCount, alertRecipientCount: recipients.length, deliveredCount: deliveries.filter(delivery => delivery.sent).length } });
        } catch {
          record({ actorUserId: identity.account.id, action: "company_referral.slot_open_alert_dispatched", outcome: "failure", resourceType: "referral_availability", companyDomain: result.companyDomain, metadata: { allocatedCount: result.allocatedCount } });
        }
      }
      record({ actorUserId: identity.account.id, action: "company_referral.queue_opened", outcome: "success", resourceType: "referral_availability", companyDomain: result.companyDomain, metadata: { requestedSlotCount: result.requestedSlotCount, allocatedCount: result.allocatedCount } });
      res.set("Cache-Control", "private, no-store");
      res.json({ availability: result });
    } catch (error) {
      const message = error instanceof Error ? error.message : "We could not open referral capacity";
      res.status(/verify your company email/i.test(message) ? 403 : 409).json({ error: message });
    }
  });
  app.post("/api/company-referrals/:requestId/save", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req); const requestId = Number(req.params.requestId);
      const saved = req.body?.saved !== false;
      if (!identity) return res.status(401).json({ error: "Sign in to save a private request" });
      if (!Number.isInteger(requestId) || requestId <= 0) return res.status(400).json({ error: "Invalid referral request" });
      if (await isRequestBlocked(identity.account.id, requestId)) return blockedThreadDeny(identity.account.id, requestId, res);
      if (!deps.saveCompanyReferralRequest) return res.status(501).json({ error: "Saving requests is not available yet" });
      const result = await deps.saveCompanyReferralRequest(identity.account.id, requestId, saved);
      record({ actorUserId: identity.account.id, action: saved ? "company_referral.saved" : "company_referral.unsaved", outcome: "success", resourceType: "referral_request", resourceId: requestId });
      res.json(result);
    } catch (error) { if (error instanceof BlockCheckUnavailableError) return referralUnavailable(res); res.status(409).json({ error: error instanceof Error ? error.message : "This referral request is no longer available" }); }
  });
  app.post("/api/company-referrals/:requestId/reconfirm", async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    if (!ASK_RECONFIRM_ENABLED) return res.status(409).json({ code: "not_available_yet", error: "Request confirmation is not available yet. Nothing has changed." });
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to confirm your referral request" });
      const params = askReconfirmParamsSchema.safeParse(req.params);
      if (!params.success || !askReconfirmBodySchema.safeParse(req.body ?? {}).success) return res.status(400).json({ error: "Use the Confirm control on your referral request" });
      const result = await (deps.reconfirmWaitingAsk ?? reconfirmWaitingAsk)(identity.account.id, params.data.requestId);
      return res.json(askReconfirmResponseSchema.parse(result));
    } catch (error) {
      if (error instanceof AskReconfirmError) return res.status(error.reason === "missing" ? 404 : 409).json({ error: error.message });
      captureServerError(error, { area: "ask_reconfirm" });
      return res.status(500).json({ error: ASK_RECONFIRM_ERROR });
    }
  });

  app.post("/api/company-referrals/:requestId/withdraw", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req); const requestId = Number(req.params.requestId);
      if (!identity) return res.status(401).json({ error: "Sign in to withdraw a referral request" });
      if (!Number.isInteger(requestId) || requestId <= 0) return res.status(400).json({ error: "Invalid referral reference" });
      if (!deps.withdrawCompanyReferralRequest) return res.status(501).json({ error: "Withdrawing requests is not available yet" });
      // Internal operation metadata must not expand the public withdrawal response.
      const { creditRefunded, ...result } = await deps.withdrawCompanyReferralRequest(identity.account.id, requestId);
      record({ actorUserId: identity.account.id, action: "referral_request.withdrawn", outcome: "success", resourceType: "referral_request", resourceId: requestId, metadata: typeof creditRefunded === "boolean" ? { creditRefunded } : undefined });
      res.set("Cache-Control", "private, no-store"); res.json(result);
    } catch (error) {
      const message = error instanceof Error ? error.message : "We could not withdraw this referral request";
      const currentState = typeof error === "object" && error !== null && "currentState" in error ? (error as { currentState: unknown }).currentState : undefined;
      res.status(/not in your account/i.test(message) ? 404 : /no longer be withdrawn|conflicts with the current state/i.test(message) ? 409 : 500).json({ error: message, currentState });
    }
  });
  // REFER-honest-vouch (D-511): every new acceptance names how the referrer knows the seeker; a retry naming a
  // different answer than the stored one is a 409 that changed nothing, so the client rereads before saying "saved".
  const vouchConflict = (error: unknown, res: ExpressResponse): boolean => {
    if (!(error instanceof VouchAnswerConflict)) return false;
    res.status(409).json({ error: error.message, code: error.code, currentState: error.currentState });
    return true;
  };
  /** An acceptance's answer for the response: the stored one (null for a legacy acceptance) and whether it was new. */
  const acceptanceAnswer = (result: { vouchBasis?: VouchBasis | null; replayed?: boolean }) => ({ vouchBasis: result.vouchBasis ?? null, replayed: result.replayed === true });
  app.post("/api/company-referrals/:requestId/review", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req); const requestId = Number(req.params.requestId);
      const decision = req.body?.decision;
      const message = typeof req.body?.message === "string" ? req.body.message.slice(0, 3000) : undefined;
      if (!identity) return res.status(401).json({ error: "Sign in to review a private request" });
      if (!Number.isInteger(requestId) || requestId <= 0 || (decision !== "approved" && decision !== "declined")) return res.status(400).json({ error: "Choose approve or decline for this referral request" });
      // D-970 (D-480, D-511, D-019(e)): an accept reveals names both ways and the resume, so it needs the
      // same explicit official-process confirmation as one-click and email review, refused before any state change.
      if (decision === "approved" && req.body?.ethicsConfirmed !== true) return res.status(400).json({ error: "Confirm you will refer only through the company's official process before accepting" });
      const vouchBasis = decision === "approved" ? parseVouchBasis(req.body?.vouchBasis) : null;
      if (decision === "approved" && !vouchBasis) return res.status(400).json({ error: VOUCH_REQUIRED_ERROR });
      if (await isRequestBlocked(identity.account.id, requestId)) return blockedThreadDeny(identity.account.id, requestId, res);
      if (!deps.reviewReferralRequest) return res.status(501).json({ error: "Reviewing requests is not available yet" });
      const result = await deps.reviewReferralRequest(identity.account.id, { requestId, decision, message, ...(vouchBasis ? { vouchBasis } : {}), ...(decision === "declined" && req.body?.declineRuleIndex !== undefined ? { declineRuleIndex: req.body.declineRuleIndex } : {}) });
      record({ actorUserId: identity.account.id, action: `company_referral.${decision}`, outcome: "success", resourceType: "referral_request", resourceId: requestId });
      // REFER-claimed-review-seeker-email: the claimed-review page (/referrer?request=<id>) sends the seeker the
      // same notice the one-click and email-link paths send (D-060). The facts the notice needs stay internal and
      // are stripped from the response below, so the client contract and D-019(e) are unchanged.
      const companyDomain = result.companyDomain ?? "";
      const rulesDeclined = decision === "declined" && result.declineMessage !== undefined;
      if (result.revision === undefined && result.jobSeekerId) notifyInApp(result.jobSeekerId, decision === "approved" ? `Your referral request was accepted at ${companyDomain}` : `Update on your referral request — ${companyDomain}`, decision === "approved" ? "A verified employee accepted your private request." : rulesDeclined ? `The poster declined your request. ${result.declineMessage}` : `The employee can't help right now${passReasonSeekerLabel(passReasonOf(req.body)) ? ` (${passReasonSeekerLabel(passReasonOf(req.body))})` : ""}. Your request stays active for other employees.`);
      if (!result.replayed && result.jobSeekerId) notifyEmail(result.jobSeekerId, decision === "approved" ? `Your referral was accepted — ${companyDomain}` : `Update on your referral request — ${companyDomain}`, decision === "approved" ? `<p>A verified employee at <strong>${escapeHtml(companyDomain)}</strong> accepted your private referral request.</p>` : rulesDeclined ? `<p>The poster declined your request at <strong>${escapeHtml(companyDomain)}</strong>. ${escapeHtml(result.declineMessage ?? "")}</p>` : result.reopened ? `<p>The employee who was reviewing your request at <strong>${escapeHtml(companyDomain)}</strong> can't take it on right now. ${PASS_REOPENED_EMAIL_LINE}</p>` : `<p>Your request at <strong>${escapeHtml(companyDomain)}</strong> remains visible to other verified employees.</p>`);
      const { jobSeekerId: _jobSeekerId, companyDomain: _companyDomain, declineMessage: _declineMessage, reopened: _reopened, ...publicResult } = result;
      res.json(publicResult);
    } catch (error) { if (error instanceof BlockCheckUnavailableError) return referralUnavailable(res); if (vouchConflict(error, res)) return; const currentState = typeof error === "object" && error !== null && "currentState" in error ? (error as { currentState: unknown }).currentState : undefined; res.status(409).json({ error: error instanceof Error ? error.message : "This referral request can no longer be reviewed", currentState }); }
  });
  app.post("/api/company-referrals/:requestId/one-click-review", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req); const requestId = Number(req.params.requestId); const decision = req.body?.decision; const declineReason = req.body?.declineReason;
      if (!identity) return res.status(401).json({ error: "Sign in with your verified company email to review this private request" });
      if (!Number.isInteger(requestId) || requestId <= 0 || (decision !== "approved" && decision !== "declined") || (decision === "declined" && !isOneClickDeclineReason(declineReason)) || passReasonOf(req.body) === undefined) return res.status(400).json({ error: "Choose accept or a concise decline reason" });
      // An accept reveals names both ways and the resume, so it must be an explicit confirmed act (the kit
      // checkbox the thread and queue both show); a bare approve call is refused before any state change.
      if (decision === "approved" && req.body?.ethicsConfirmed !== true) return res.status(400).json({ error: "Confirm you will refer only through the company's official process before accepting" });
      const vouchBasis = decision === "approved" ? parseVouchBasis(req.body?.vouchBasis) : null;
      if (decision === "approved" && !vouchBasis) return res.status(400).json({ error: VOUCH_REQUIRED_ERROR });
      if (await isRequestBlocked(identity.account.id, requestId)) return blockedThreadDeny(identity.account.id, requestId, res);
      if (!deps.oneClickReviewReferralRequest) return res.status(503).json({ error: "One-click review is unavailable right now" });
      const rulesDeclineInput = decision === "declined" && req.body?.declineRuleIndex !== undefined ? { declineRuleIndex: req.body.declineRuleIndex } : {};
      const result = await deps.oneClickReviewReferralRequest(identity.account.id, { requestId, decision, declineReason: decision === "declined" ? declineReason : undefined, passReason: decision === "declined" ? passReasonOf(req.body) : null, ...rulesDeclineInput, ...(vouchBasis ? { vouchBasis } : {}) });
      record({ actorUserId: identity.account.id, action: `company_referral.one_click_${decision}`, outcome: "success", resourceType: "referral_request", resourceId: requestId, companyDomain: result.companyDomain, metadata: { declineReason: result.declineReason ?? null } });
      // D-517 (4): a rules decline ends the request for the seeker and names the poster's rule line.
      const rulesDeclined = decision === "declined" && result.declineMessage !== undefined;
      if (result.revision === undefined && result.jobSeekerId) notifyInApp(result.jobSeekerId, decision === "approved" ? `Your referral request was accepted at ${result.companyDomain}` : `Update on your referral request — ${result.companyDomain}`, decision === "approved" ? "A verified employee accepted your private request." : rulesDeclined ? `The poster declined your request. ${result.declineMessage}` : `The employee can't help right now${passReasonSeekerLabel(passReasonOf(req.body)) ? ` (${passReasonSeekerLabel(passReasonOf(req.body))})` : ""}. Your request stays active for other employees.`);
      if (!result.replayed && result.jobSeekerId) notifyEmail(result.jobSeekerId, decision === "approved" ? `Your referral was accepted — ${result.companyDomain}` : `Update on your referral request — ${result.companyDomain}`, decision === "approved" ? `<p>A verified employee at <strong>${escapeHtml(result.companyDomain)}</strong> accepted your private referral request.</p>` : rulesDeclined ? `<p>The poster declined your request at <strong>${escapeHtml(result.companyDomain)}</strong>. ${escapeHtml(result.declineMessage ?? "")}</p>` : result.reopened ? `<p>The employee who was reviewing your request at <strong>${escapeHtml(result.companyDomain)}</strong> can't take it on right now. ${PASS_REOPENED_EMAIL_LINE}</p>` : `<p>Your request at <strong>${escapeHtml(result.companyDomain)}</strong> remains visible to other verified employees.</p>`);
      res.set("Cache-Control", "private, no-store"); res.json(decision === "approved" ? { status: result.status, ...acceptanceAnswer(result) } : { status: result.status, declineReason: result.declineReason, ...(result.declineMessage !== undefined ? { declineMessage: result.declineMessage } : {}) });
    } catch (error) { if (error instanceof BlockCheckUnavailableError) return referralUnavailable(res); if (vouchConflict(error, res)) return; const message = error instanceof Error ? error.message : "This referral request can no longer be reviewed"; const currentState = typeof error === "object" && error !== null && "currentState" in error ? (error as { currentState: unknown }).currentState : undefined; res.status(/verify your work email|no longer available|another verified employee|conflicts with the current state/i.test(message) ? 409 : 500).json({ error: message, currentState }); }
  });
  app.get("/api/referrer-review-links/:linkToken", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      const linkToken = req.params.linkToken;
      if (!identity) return res.status(401).json({ error: "Sign in with your verified company email to use this private review link" });
      if (!isOpaqueReviewLinkToken(linkToken)) return res.status(400).json({ error: "This private review link is invalid" });
      if (!deps.resolveReferrerReviewEmailLink) return res.status(503).json({ error: "Email review is unavailable right now" });
      const link = await deps.resolveReferrerReviewEmailLink(identity.account.id, linkToken);
      if (await isRequestBlocked(identity.account.id, link.requestId)) return blockedThreadDeny(identity.account.id, link.requestId, res);
      // FIRSTVISIT-seeker-email-steps (§2.4): expose only the parsed allow-listed summary and only while on.
      const ask = emailStepsOn() && link.ask ? referrerReviewAskSummarySchema.safeParse(link.ask) : null;
      // REFER-email-review-rules (D-893, D-517 (4)): the poster's rules and the seeker's answers, strict-parsed.
      const rules = link.rules ? referrerReviewRulesSchema.safeParse(link.rules) : null;
      res.set("Cache-Control", "private, no-store");
      // REFER-email-review-evidence (D-908, D-572): the numeric request id lets the review page mount
      // the shared VouchEvidence section; it is never displayed and only reaches the authorized link holder.
      res.json({ review: { ready: true, requestId: link.requestId, decisions: ["approved", "role_not_a_fit", "cannot_support", "timing"], ...(link.decisionDueAt ? { decisionDueAt: link.decisionDueAt } : {}), ...(ask?.success ? { ask: ask.data } : {}), ...(rules?.success ? { rules: rules.data } : {}) } });
    } catch (error) {
      if (error instanceof BlockCheckUnavailableError) return referralUnavailable(res);
      const message = error instanceof Error ? error.message : "This private review link is unavailable";
      res.status(409).json({ error: message });
    }
  });
  app.post("/api/referrer-review-links/:linkToken/decision", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req); const linkToken = req.params.linkToken; const decision = req.body?.decision; const declineReason = req.body?.declineReason;
      if (!identity) return res.status(401).json({ error: "Sign in with your verified company email to use this private review link" });
      if (!isOpaqueReviewLinkToken(linkToken) || (decision !== "approved" && decision !== "declined") || (decision === "declined" && !isOneClickDeclineReason(declineReason)) || passReasonOf(req.body) === undefined) return res.status(400).json({ error: "This private review action is invalid" });
      if (!deps.resolveReferrerReviewEmailLink || !deps.oneClickReviewReferralRequest) return res.status(503).json({ error: "Email review is unavailable right now" });
      const link = await deps.resolveReferrerReviewEmailLink(identity.account.id, linkToken);
      // The same two-way block check as dashboard review, once the link is proven to be this
      // referrer's and before any decision, link use or notice.
      if (await isRequestBlocked(identity.account.id, link.requestId)) return blockedThreadDeny(identity.account.id, link.requestId, res);
      // Same confirmed-accept rule as the dashboard route: names and the resume are revealed on accept.
      // Checked after the link is proven to be this referrer's, so a foreign link keeps its neutral answer.
      if (decision === "approved" && req.body?.ethicsConfirmed !== true) return res.status(400).json({ error: "Confirm you will refer only through the company's official process before accepting" });
      const vouchBasis = decision === "approved" ? parseVouchBasis(req.body?.vouchBasis) : null;
      if (decision === "approved" && !vouchBasis) return res.status(400).json({ error: VOUCH_REQUIRED_ERROR });
      const result = await deps.oneClickReviewReferralRequest(identity.account.id, { requestId: link.requestId, decision, declineReason: decision === "declined" ? declineReason : undefined, passReason: decision === "declined" ? passReasonOf(req.body) : null, reviewLinkToken: linkToken, ...(decision === "declined" && req.body?.declineRuleIndex !== undefined ? { declineRuleIndex: req.body.declineRuleIndex } : {}), ...(vouchBasis ? { vouchBasis } : {}) });
      if (result.revision === undefined && deps.consumeReferrerReviewEmailLink) await deps.consumeReferrerReviewEmailLink(identity.account.id, linkToken);
      // D-517 (4), D-10000: a rules decline ends the request for the seeker and names the poster's rule line.
      const rulesDeclined = decision === "declined" && result.declineMessage !== undefined;
      record({ actorUserId: identity.account.id, action: `company_referral.email_one_click_${decision}`, outcome: "success", resourceType: "referral_request", resourceId: link.requestId, companyDomain: result.companyDomain, metadata: { declineReason: result.declineReason ?? null } });
      if (result.revision === undefined && result.jobSeekerId) notifyInApp(result.jobSeekerId, decision === "approved" ? `Your referral request was accepted at ${result.companyDomain}` : `Update on your referral request — ${result.companyDomain}`, decision === "approved" ? "A verified employee accepted your private request." : rulesDeclined ? `The poster declined your request. ${result.declineMessage}` : `The employee can't help right now${passReasonSeekerLabel(passReasonOf(req.body)) ? ` (${passReasonSeekerLabel(passReasonOf(req.body))})` : ""}. Your request stays active for other employees.`);
      if (!result.replayed && result.jobSeekerId) notifyEmail(result.jobSeekerId, decision === "approved" ? `Your referral was accepted — ${result.companyDomain}` : `Update on your referral request — ${result.companyDomain}`, decision === "approved" ? `<p>A verified employee at <strong>${escapeHtml(result.companyDomain)}</strong> accepted your private referral request.</p>` : rulesDeclined ? `<p>The poster declined your request at <strong>${escapeHtml(result.companyDomain)}</strong>. ${escapeHtml(result.declineMessage ?? "")}</p>` : result.reopened ? `<p>The employee who was reviewing your request at <strong>${escapeHtml(result.companyDomain)}</strong> can't take it on right now. ${PASS_REOPENED_EMAIL_LINE}</p>` : `<p>Your request at <strong>${escapeHtml(result.companyDomain)}</strong> remains visible to other verified employees.</p>`);
      res.set("Cache-Control", "private, no-store"); res.json(decision === "approved" ? { status: result.status, ...acceptanceAnswer(result) } : { status: result.status, declineReason: result.declineReason });
    } catch (error) { if (error instanceof BlockCheckUnavailableError) return referralUnavailable(res); if (vouchConflict(error, res)) return; const message = error instanceof Error ? error.message : "This private review link is unavailable"; const currentState = typeof error === "object" && error !== null && "currentState" in error ? (error as { currentState: unknown }).currentState : undefined; res.status(/private review link|no longer available|another verified employee|conflicts with the current state/i.test(message) ? 409 : 500).json({ error: message, currentState }); }
  });
  app.post("/api/company-referrals/:requestId/progress", async (req, res) => {
    const requestId = Number(req.params.requestId);
    let actorUserId: number | undefined;
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to record private referral progress" });
      actorUserId = identity.account.id;
      const status = req.body?.status;
      if (!Number.isInteger(requestId) || requestId <= 0 || !isReferralProgressUpdateStatus(status)) return res.status(400).json({ error: "Choose a real referral progress milestone" });
      if (await isRequestBlocked(actorUserId, requestId)) return blockedThreadDeny(actorUserId, requestId, res);
      if (!deps.updateReferralProgress) return res.status(503).json({ error: "Referral progress updates are unavailable right now" });
      const referenceId = normalizeReferenceId(req.body?.referenceId);
      if (referenceId === undefined || (referenceId !== null && status !== "intro_made")) return res.status(400).json({ error: REFERENCE_ID_ERROR });
      const result = await deps.updateReferralProgress(actorUserId, { requestId, status, referenceId });
      record({ actorUserId, action: "company_referral.progress_updated", outcome: "success", resourceType: "referral_request", resourceId: requestId, metadata: { status: result.status } });
      const { jobSeekerId: referredSeekerId, companyDomain: referredCompanyDomain, roleTitle: referredRoleTitle, ...progress } = result;
      // FIRSTVISIT-seeker-email-steps (§2.4): one email when a referrer records Referred, with the direct
      // conversation link (D-060). Switch off, replay, another milestone or the seeker's own update sends nothing.
      if (emailStepsOn() && result.status === "intro_made" && result.changed === true && referredSeekerId && actorUserId !== referredSeekerId) {
        try {
          const origin = publicOutboundOrigin(req);
          const companyLabel = escapeHtml(referredCompanyDomain ?? "your target company");
          const roleLine = referredRoleTitle ? `<p>Role: ${escapeHtml(referredRoleTitle)}</p>` : "";
          const link = `${origin}/conversation/${requestId}`;
          notifyEmail(referredSeekerId, `You've been referred at ${referredCompanyDomain ?? "your target company"}`, `<p>A verified employee at <strong>${companyLabel}</strong> marked your referral as Referred.</p>${roleLine}<p>Open your private conversation to see the update.</p><p><a href="${escapeHtml(link)}">Open your referral conversation</a></p>`);
        } catch (error) {
          captureServerError(error, { area: "referral_referred_email", requestId });
        }
      }
      res.json({ progress });
    } catch (error) {
      if (error instanceof BlockCheckUnavailableError) return referralUnavailable(res);
      const message = error instanceof Error ? error.message : "We could not record this referral progress";
      record({ actorUserId, action: "company_referral.progress_updated", outcome: "denied", resourceType: "referral_request", resourceId: Number.isInteger(requestId) ? requestId : undefined });
      const currentState = typeof error === "object" && error !== null && "currentState" in error ? (error as { currentState: unknown }).currentState : undefined;
      res.status(/only available after the referral is accepted|not available to you/i.test(message) ? 403 : 409).json({ error: message, currentState });
    }
  });
  app.get("/api/company-referrals/:requestId/conversation", async (req, res) => {
    const requestId = Number(req.params.requestId);
    let actorUserId: number | undefined;
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to open this private conversation" });
      actorUserId = identity.account.id;
      if (!Number.isInteger(requestId) || requestId <= 0) return res.status(400).json({ error: "Invalid referral request" });
      if (!deps.listReferralConversation) return res.status(503).json({ error: "Private conversations are not available yet" });
      if (await isRequestBlocked(actorUserId, requestId)) {
        record({ actorUserId, action: "company_referral.conversation_viewed", outcome: "denied", resourceType: "referral_conversation", resourceId: requestId });
        return res.status(404).json({ error: "This private conversation isn't available" });
      }
      const messages = await deps.listReferralConversation(actorUserId, requestId);
      const progress = await deps.getApprovedReferralProgressStatus?.(actorUserId, requestId);
      // FIRSTVISIT-chat-live: the open page refreshes with ?poll=1 every few seconds. It is the same authorised read
      // with the same answer; only this "viewed" row is skipped, so an open thread does not write one per refresh.
      // Refusals above and below are always recorded.
      if (req.query.poll !== "1") record({ actorUserId, action: "company_referral.conversation_viewed", outcome: "success", resourceType: "referral_conversation", resourceId: requestId, metadata: { messageCount: messages.length } });
      res.set("Cache-Control", "private, no-store");
      res.json({ messages: flagMoneyRequestMessages(messages), progressStatus: progress?.status, referenceId: progress?.referenceId ?? null });
    } catch (error) {
      if (error instanceof BlockCheckUnavailableError) return referralUnavailable(res);
      const message = error instanceof Error ? error.message : "We could not open this private conversation";
      record({ actorUserId, action: "company_referral.conversation_viewed", outcome: "denied", resourceType: "referral_conversation", resourceId: Number.isInteger(requestId) ? requestId : undefined });
      res.status(/only available after the referral is accepted/i.test(message) ? 409 : 403).json({ error: message });
    }
  });
  app.post("/api/company-referrals/:requestId/conversation", async (req, res) => {
    const requestId = Number(req.params.requestId);
    let actorUserId: number | undefined;
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to send a private message" });
      actorUserId = identity.account.id;
      const recentCount = deps.countRecentMessagesBySender ? await deps.countRecentMessagesBySender(identity.account.id, new Date(Date.now() - 60 * 60 * 1000)) : 0;
      if (recentCount >= 30) { record({ actorUserId: identity.account.id, action: "company_referral.conversation_rate_limited", outcome: "denied", resourceType: "referral_conversation", resourceId: Number.isInteger(requestId) ? requestId : undefined }); return res.status(429).json({ error: "You're sending messages too quickly. Try again in a few minutes." }); }
      const body = typeof req.body?.body === "string" ? req.body.body.trim() : "";
      if (!Number.isInteger(requestId) || requestId <= 0) return res.status(400).json({ error: "Invalid referral request" });
      if (!body) return res.status(400).json({ error: "Write a message before sending" });
      if (body.length > 3000) return res.status(400).json({ error: "Messages can be up to 3,000 characters" });
      if (await isRequestBlocked(actorUserId, requestId)) {
        record({ actorUserId, action: "company_referral.conversation_message_sent", outcome: "denied", resourceType: "referral_conversation", resourceId: requestId });
        return res.status(404).json({ error: "This private conversation isn't available" });
      }
      if (!deps.sendReferralConversationMessage) return res.status(503).json({ error: "Private conversations are not available yet" });
      const message = await deps.sendReferralConversationMessage(actorUserId, requestId, body);
      record({ actorUserId, action: "company_referral.conversation_message_sent", outcome: "success", resourceType: "referral_conversation", resourceId: requestId, metadata: { bodyLength: body.length } });
      if (isGuardedMoneyRequest(body)) record({ actorUserId, action: "chat.money_request_detected", outcome: "success", resourceType: "referral_conversation", resourceId: requestId, metadata: { bodyLength: body.length } });
      res.status(201).json({ message });
    } catch (error) {
      if (error instanceof BlockCheckUnavailableError) return referralUnavailable(res);
      const message = error instanceof Error ? error.message : "We could not send this private message";
      record({ actorUserId, action: "company_referral.conversation_message_sent", outcome: "denied", resourceType: "referral_conversation", resourceId: Number.isInteger(requestId) ? requestId : undefined });
      res.status(/only available after the referral is accepted/i.test(message) ? 409 : 403).json({ error: message });
    }
  });
  // Kit landed journey (queue row 20 slice C): the seeker whose ask ended with a hire
  // records their thank-you, their wall choice and their pay-it-forward answer. The note
  // reaches the referrer's conversation at most once (server/db.ts claims delivery before
  // it sends), and `state.delivered` tells the page the truth when a send failed, so it
  // can offer a retry instead of claiming "thanks sent".
  app.post("/api/landed/journey", async (req, res) => {
    let actorUserId: number | undefined;
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to send your thank-you" });
      actorUserId = identity.account.id;
      const parsed = landedJourneyRequestSchema.safeParse(req.body ?? {});
      if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Check your thank-you" });
      const requestId = parsed.data.referralRequestId;
      if (await isRequestBlocked(actorUserId, requestId)) return blockedThreadDeny(actorUserId, requestId, res);
      if (!deps.recordLandedJourney) return res.status(503).json({ error: "Thank-yous are not available yet" });
      const state = await deps.recordLandedJourney(actorUserId, parsed.data);
      record({ actorUserId, action: "landed.thanks_recorded", outcome: "success", resourceType: "landed_journey", resourceId: state.referralRequestId, metadata: { delivered: state.delivered, shareOnWall: state.shareOnWall, messageLength: state.thankYouMessage?.length ?? 0 } });
      if (parsed.data.payForward) record({ actorUserId, action: "landed.pay_forward_chosen", outcome: "success", resourceType: "landed_journey", resourceId: state.referralRequestId, metadata: { choice: parsed.data.payForward } });
      res.json({ state });
    } catch (error) {
      if (error instanceof BlockCheckUnavailableError) return referralUnavailable(res);
      const message = error instanceof Error ? error.message : "We could not send your thank-you";
      const isKnownClientError = /not available to you/i.test(message) || /marks the referral request as hired/i.test(message) || /database unavailable/i.test(message);
      if (isKnownClientError) {
        record({ actorUserId, action: "landed.thanks_recorded", outcome: "denied", resourceType: "landed_journey" });
        res.status(/not available to you/i.test(message) ? 404 : /database unavailable/i.test(message) ? 503 : 409).json({ error: message });
      } else {
        record({ actorUserId, action: "landed.thanks_recorded", outcome: "failure", resourceType: "landed_journey" });
        captureServerError(error, { route: "POST /api/landed/journey", actorUserId });
        res.status(500).json({ error: "We could not send your thank-you" });
      }
    }
  });
  // The referrer's private thank-you wall (queue row 20 slice D). Only the notes a seeker
  // let this referrer keep show on the wall; the total counts every one they received.
  app.get("/api/referrer/thank-yous", async (req, res) => {
    let actorUserId: number | undefined;
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in with your company email to continue" });
      actorUserId = identity.account.id;
      res.set("Cache-Control", "private, no-store");
      if (!deps.getVerifiedWorkEmailAccess) return res.status(503).json({ error: "Referrer access is not available yet" });
      const access = await loadAccess(identity.account.id);
      if (!access.verifiedCompanyAccess) { record({ actorUserId: identity.account.id, action: "landed.wall_viewed", outcome: "denied", resourceType: "thank_you_wall" }); return res.status(403).json({ error: "Verify your work email to see your thank-yous" }); }
      const wall = await (deps.listReferrerThankYous ?? listReferrerThankYous)(identity.account.id);
      record({ actorUserId: identity.account.id, action: "landed.wall_viewed", outcome: "success", resourceType: "thank_you_wall", metadata: { noteCount: wall.thankYous.length, total: wall.total } });
      res.json(wall);
    } catch (error) {
      if (actorUserId) record({ actorUserId, action: "landed.wall_viewed", outcome: "failure", resourceType: "thank_you_wall" });
      captureServerError(error, { route: "GET /api/referrer/thank-yous", actorUserId });
      res.status(500).json({ error: "We could not load your thank-yous" });
    }
  });
  app.get("/api/company-referrals/:requestId/preview", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req); const requestId = Number(req.params.requestId);
      if (!identity) return res.status(401).json({ error: "Sign in to review this request" });
      if (!Number.isInteger(requestId) || requestId <= 0) return res.status(400).json({ error: "Invalid referral request" });
      if (!deps.getUnclaimedCompanyReferralPreview) return res.status(501).json({ error: "Candidate preview is not available yet" });
      if (await isRequestBlocked(identity.account.id, requestId)) return blockedThreadDeny(identity.account.id, requestId, res);
      const request = await deps.getUnclaimedCompanyReferralPreview(identity.account.id, requestId);
      if (!request) return res.status(404).json({ error: "This private request is not available to your verified company account" });
      const attachments = request.attachments.map(toLockedAskAttachment);
      // Privacy: the seeker's name is never part of the unclaimed preview (revealed only after accept).
      const { candidateName: _withheld, ...anonymousRequest } = request as typeof request & { candidateName?: unknown }; void _withheld;
      const [named] = await attachCompanyIdentities([anonymousRequest], row => row.companyDomain, lookupCompanies);
      const pinnedWorkCount = Array.isArray(request.workItems) ? request.workItems.length : 0;
      record({ actorUserId: identity.account.id, action: "company_referral.preview_viewed", outcome: "success", resourceType: "referral_request", resourceId: requestId, companyDomain: typeof request.companyDomain === "string" ? request.companyDomain : undefined, metadata: { attachmentCount: attachments.length, resumeAccess: "metadata_only", pinnedWorkCount } });
      res.set("Cache-Control", "private, no-store");
      res.json({ request: { ...withParsedJobFunction(anonymousRequest), publicRef: publicAskRef(requestId), companyName: named?.companyName ?? null, companyInitials: named?.companyInitials ?? null, attachments } });
    } catch (error) { if (error instanceof BlockCheckUnavailableError) return referralUnavailable(res); res.status(500).json({ error: "We could not load this private candidate preview" }); }
  });
  app.get("/api/company-referrals/:requestId", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      const requestId = Number(req.params.requestId);
      if (!identity) return res.status(401).json({ error: "Sign in to view this request" });
      if (!Number.isInteger(requestId) || requestId <= 0) return res.status(400).json({ error: "Invalid referral request" });
      if (await isRequestBlocked(identity.account.id, requestId)) return blockedThreadDeny(identity.account.id, requestId, res);
      const request = await deps.getClaimedCompanyReferralDetail(identity.account.id, requestId);
      if (!request) {
        // REFER-claimed-review-passed-state (D-4250): only the account whose own pass row names this request
        // gets its passed state back; every other missing, other-account, blocked or unverified case stays 404.
        const passed = await deps.getReferrerPassedRequestState?.(identity.account.id, requestId);
        if (passed) { res.set("Cache-Control", "private, no-store"); return res.json({ request: null, passedByYou: true, stillOpen: passed.stillOpen }); }
        return res.status(404).json({ error: "This private request is not assigned to your verified employee account" });
      }
      // D-019(e): an explicit allow-list; before acceptance no seeker name and no file names, ids or links.
      const built = buildClaimedAskDetailView(request);
      if (!built.ok) { captureServerError(built.error, { route: "GET /api/company-referrals/:requestId", requestId }); return res.status(500).json({ error: "We could not load this private referral request" }); }
      const view = built.view;
      const [named] = await attachCompanyIdentities([view], row => row.companyDomain, lookupCompanies);
      const documentLinks = view.attachments.filter(file => isOpenAskAttachment(file) && Boolean(file.url)).length;
      record({ actorUserId: identity.account.id, action: "company_referral.claimed_detail_viewed", outcome: "success", resourceType: "referral_request", resourceId: requestId, companyDomain: view.companyDomain ?? undefined, metadata: { attachmentCount: view.attachments.length, accepted: view.candidateName !== undefined, documentLinks } });
      res.set("Cache-Control", "private, no-store");
      res.json({ request: { ...view, companyName: named?.companyName ?? null, companyInitials: named?.companyInitials ?? null } });
    } catch (error) {
      if (error instanceof BlockCheckUnavailableError) return referralUnavailable(res);
      res.status(500).json({ error: "We could not load this private referral request" });
    }
  });
  app.post("/api/company-referrals/:requestId/claim", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req); const requestId = Number(req.params.requestId);
      if (!identity) return res.status(401).json({ error: "Sign in to claim a referral request" });
      if (!Number.isInteger(requestId) || requestId <= 0) return res.status(400).json({ error: "Invalid referral request" });
      if (await isRequestBlocked(identity.account.id, requestId)) return blockedThreadDeny(identity.account.id, requestId, res);
      const result = await deps.claimCompanyReferralRequest(identity.account.id, requestId);
      record({ actorUserId: identity.account.id, action: "company_referral.claimed", outcome: "success", resourceType: "referral_request", resourceId: requestId, companyDomain: result.companyDomain });
      if (result.revision === undefined && result.jobSeekerId) notifyInApp(result.jobSeekerId, "Your referral request was claimed", `A verified employee at ${result.companyDomain ?? "the company"} claimed your private request.`);
      if (!result.replayed && result.jobSeekerId) notifyEmail(result.jobSeekerId, `Your referral request was claimed — ${result.companyDomain ?? "your target company"}`, `<p>A verified employee at <strong>${escapeHtml(result.companyDomain ?? "the company")}</strong> claimed your private referral request.</p>`);
      res.json(claimResponseView(result));
    } catch (error) {
      if (error instanceof BlockCheckUnavailableError) return referralUnavailable(res);
      const message = error instanceof Error ? error.message : "This referral request is no longer available";
      const currentState = typeof error === "object" && error !== null && "currentState" in error ? (error as { currentState: unknown }).currentState : undefined;
      // D-038-A: the 5-claim cap is a state conflict (the referrer must accept or pass one first), never a server fault.
      const capReached = error instanceof Error && error.name === "ReferralTransitionConflict" && /asks at once/i.test(message);
      res.status(/verify your (work|company) email/i.test(message) ? 403 : capReached || /no longer available|already claimed|already passed|conflicts with the current state|expired/i.test(message) ? 409 : /not in your account|not found|no longer exists/i.test(message) ? 404 : 500).json({ error: message, currentState });
    }
  });
  app.post("/api/company-referrals/:requestId/extend-referred-deadline", async (req, res) => {
    if (!referredActionsEnabled) return refuseReferredAction(res);
    try {
      const identity = await deps.resolveIdentity(req); const requestId = Number(req.params.requestId);
      if (!identity) return res.status(401).json({ error: "Sign in to extend this referral deadline" });
      if (!Number.isInteger(requestId) || requestId <= 0) return res.status(400).json({ error: "Invalid referral request" });
      if (await isRequestBlocked(identity.account.id, requestId)) return blockedThreadDeny(identity.account.id, requestId, res);
      const result = await deps.extendReferredDeadlineTx(identity.account.id, requestId, Date.now());
      record({ actorUserId: identity.account.id, action: "company_referral.extend_referred_deadline", outcome: "success", resourceType: "referral_request", resourceId: requestId, metadata: { extended: result.extended, replayed: result.replayed } });
      res.json({ extended: result.extended, replayed: result.replayed ?? false });
    } catch (error) {
      if (error instanceof BlockCheckUnavailableError) return referralUnavailable(res);
      const message = error instanceof Error ? error.message : "This referral request is no longer available";
      const currentState = typeof error === "object" && error !== null && "currentState" in error ? (error as { currentState: unknown }).currentState : undefined;
      res.status(/not in your account|not found|no longer exists/i.test(message) ? 404 : 409).json({ error: message, currentState });
    }
  });
  app.post("/api/company-referrals/:requestId/step-back", async (req, res) => {
    if (!referredActionsEnabled) return refuseReferredAction(res);
    try {
      const identity = await deps.resolveIdentity(req); const requestId = Number(req.params.requestId);
      if (!identity) return res.status(401).json({ error: "Sign in to step back from this referral" });
      if (!Number.isInteger(requestId) || requestId <= 0) return res.status(400).json({ error: "Invalid referral request" });
      if (await isRequestBlocked(identity.account.id, requestId)) return blockedThreadDeny(identity.account.id, requestId, res);
      const result = await deps.stepBackFromReferral(identity.account.id, requestId, Date.now());
      record({ actorUserId: identity.account.id, action: "company_referral.step_back", outcome: "success", resourceType: "referral_request", resourceId: requestId, metadata: { steppedBack: result.lapsed, reason: result.reason } });
      res.json({ steppedBack: result.lapsed, reason: result.reason ?? null });
    } catch (error) {
      if (error instanceof BlockCheckUnavailableError) return referralUnavailable(res);
      const message = error instanceof Error ? error.message : "This referral request is no longer available";
      const currentState = typeof error === "object" && error !== null && "currentState" in error ? (error as { currentState: unknown }).currentState : undefined;
      res.status(/not in your account|not found|no longer exists/i.test(message) ? 404 : 409).json({ error: message, currentState });
    }
  });
  app.post("/api/company-referrals/:requestId/confirm-referred", async (req, res) => {
    if (!referredActionsEnabled) return refuseReferredAction(res);
    try {
      const identity = await deps.resolveIdentity(req); const requestId = Number(req.params.requestId);
      if (!identity) return res.status(401).json({ error: "Sign in to confirm this referral" });
      if (!Number.isInteger(requestId) || requestId <= 0) return res.status(400).json({ error: "Invalid referral request" });
      if (await isRequestBlocked(identity.account.id, requestId)) return blockedThreadDeny(identity.account.id, requestId, res);
      const result = await deps.confirmReferredBySeeker(identity.account.id, requestId, Date.now());
      record({ actorUserId: identity.account.id, action: "company_referral.seeker_confirmed_referred", outcome: "success", resourceType: "referral_request", resourceId: requestId, metadata: { confirmed: result.confirmed, replayed: result.replayed } });
      res.json({ confirmed: result.confirmed, replayed: result.replayed ?? false });
    } catch (error) {
      if (error instanceof BlockCheckUnavailableError) return referralUnavailable(res);
      const message = error instanceof Error ? error.message : "This referral request is no longer available";
      const currentState = typeof error === "object" && error !== null && "currentState" in error ? (error as { currentState: unknown }).currentState : undefined;
      res.status(/not in your account|not found|no longer exists/i.test(message) ? 404 : 409).json({ error: message, currentState });
    }
  });
  app.get("/api/admin/referrals/export.csv", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity || identity.account.role !== "admin") return res.status(403).json({ error: "Administrator access is required" });
      const rows = await (deps.listReferralLedger?.() ?? []);
      const escape = (value: unknown) => `"${String(value ?? "").replace(/"/g, '""')}"`;
      const header = ["Ref", "Status", "Company", "Job title", "Location", "Seeker email", "Referrer email", "Created", "Updated"];
      const lines = rows.map(row => [row.ref, row.status, row.company, row.jobTitle, row.jobLocation, row.seekerEmail, row.referrerEmail, row.createdAt instanceof Date ? row.createdAt.toISOString() : row.createdAt, row.updatedAt instanceof Date ? row.updatedAt.toISOString() : row.updatedAt].map(escape).join(","));
      const csv = [header.map(escape).join(","), ...lines].join("\n");
      record({ actorUserId: identity.account.id, action: "admin.referral_ledger_exported", outcome: "success", resourceType: "referral_ledger", metadata: { rowCount: rows.length } });
      res.set("Content-Type", "text/csv; charset=utf-8");
      res.set("Content-Disposition", `attachment; filename="skipwait-referral-ledger-${new Date().toISOString().slice(0, 10)}.csv"`);
      res.set("Cache-Control", "private, no-store");
      res.send(csv);
    } catch { res.status(500).json({ error: "We could not export the referral ledger" }); }
  });
  registerAdminActivityRoutes(app, { resolveIdentity: deps.resolveIdentity, listOperationalActivity: deps.listOperationalActivity, resolveActivityPerson: deps.resolveActivityPerson, listPersonRequestTransitions: deps.listPersonRequestTransitions, record });
  // ADMIN-support-view (D-393): one person's whole state on one admin page. Read-only and admin-gated.
  registerAdminSupportRoutes(app, { resolveIdentity: deps.resolveIdentity, record });
  app.get("/api/admin/approval-queue", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity || identity.account.role !== "admin") return res.status(403).json({ error: "Administrator access is required" });
      const limit = Math.min(250, Math.max(1, Number(req.query.limit) || 100));
      const items = await deps.listAdminApprovalQueue?.(limit) ?? [];
      record({ actorUserId: identity.account.id, action: "admin.approval_queue_viewed", outcome: "success", resourceType: "approval_queue", metadata: { limit, queueCount: items.length } });
      res.json({ items });
    } catch { res.status(500).json({ error: "We could not load the approval queue" }); }
  });
  app.post("/api/admin/approval-queue/:kind/:id/decision", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      const kind = req.params.kind;
      const itemId = Number(req.params.id);
      if (!identity || identity.account.role !== "admin") return res.status(403).json({ error: "Administrator access is required" });
      if (kind !== "referral_request" && kind !== "referrer_enrollment" && kind !== "payment" && kind !== "employer_application") return res.status(400).json({ error: "Invalid record type" });
      if (!Number.isInteger(itemId) || itemId <= 0) return res.status(400).json({ error: "Invalid record reference" });
      const decision = req.body?.decision;
      if (decision !== "approved" && decision !== "rejected") return res.status(400).json({ error: "Choose approve or reject for this record" });
      if (!deps.resolveAdminApproval) return res.status(501).json({ error: "Approval decisions are not available yet" });
      const note = typeof req.body?.note === "string" ? req.body.note.trim().slice(0, 500) : undefined;
      const result = await deps.resolveAdminApproval(identity.account.id, kind, itemId, decision, note);
      record({ actorUserId: identity.account.id, action: `admin.approval_${decision}`, outcome: "success", resourceType: kind, resourceId: itemId, metadata: { decision, note: typeof note === "string" ? note : null } });
      res.json({ ok: true, status: (result as { status?: string })?.status ?? (decision === "approved" ? "approved" : "declined"), decision });
    } catch (error) {
      const message = error instanceof Error ? error.message : "We could not record this approval decision";
      const claimedByEmployee = error instanceof Error && error.name === "AdminCannotAcceptClaimedReferralError";
      // A payment the webhook already credited and the provider refunded is never credited again (P0-refund-review).
      res.status(claimedByEmployee || isPaymentReviewRefusal(error) || /already resolved|already reviewed|already been reviewed/i.test(message) ? 409 : /could not be found|does not exist/i.test(message) ? 404 : 500).json({ error: message });
    }
  });
  app.get("/api/admin/users", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity || identity.account.role !== "admin") return res.status(403).json({ error: "Administrator access is required" });
      const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 100));
      const users = await deps.listUsersAdmin?.(limit) ?? [];
      record({ actorUserId: identity.account.id, action: "admin.users_viewed", outcome: "success", resourceType: "user_directory", metadata: { limit, userCount: users.length } });
      res.set("Cache-Control", "private, no-store");
      res.json({ users });
    } catch { res.status(500).json({ error: "We could not load the users directory" }); }
  });
  app.post("/api/admin/users/:userId/suspend", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req); const userId = Number(req.params.userId);
      if (!identity || identity.account.role !== "admin") return res.status(403).json({ error: "Administrator access is required" });
      if (!Number.isInteger(userId) || userId <= 0) return res.status(400).json({ error: "Invalid user reference" });
      if (typeof req.body?.suspended !== "boolean") return res.status(400).json({ error: "State whether the account should be suspended" });
      if (userId === identity.account.id && req.body.suspended) return res.status(400).json({ error: "You cannot suspend your own administrator account" });
      if (!deps.setUserSuspended) return res.status(503).json({ error: "User suspension is unavailable right now" });
      const note = typeof req.body?.note === "string" ? req.body.note.trim().slice(0, 500) || undefined : undefined;
      const user = await deps.setUserSuspended(userId, req.body.suspended, note ? { reason: note } : undefined);
      record({ actorUserId: identity.account.id, action: req.body.suspended ? "admin.user_suspended" : "admin.user_unsuspended", outcome: "success", resourceType: "user", resourceId: userId, metadata: { note: typeof note === "string" ? note : null } });
      res.set("Cache-Control", "private, no-store");
      res.json({ user });
    } catch (error) {
      // D-400: the founder's account is protected; say so plainly instead of a generic failure.
      if (error instanceof Error && error.name === "FounderProtectedError") return res.status(403).json({ error: "The founder's account cannot be suspended" });
      res.status(500).json({ error: "We could not update this user account" });
    }
  });
  app.get("/api/admin/payments/review", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity || identity.account.role !== "admin") return res.status(403).json({ error: "Administrator access is required" });
      const limit = Math.min(250, Math.max(1, Number(req.query.limit) || 100));
      const scope = req.query.scope === "credited" ? "credited" : "review";
      const payments = scope === "credited" ? await deps.listRecentPayments?.(limit) ?? [] : await deps.listRequiresReviewPayments?.(limit) ?? [];
      record({ actorUserId: identity.account.id, action: "admin.payment_reviews_viewed", outcome: "success", resourceType: "payment_fulfillment", metadata: { limit, queueCount: payments.length, scope } });
      res.json({ payments });
    } catch { res.status(500).json({ error: "We could not load the payment review queue" }); }
  });
  app.post("/api/admin/payments/review/:paymentId/refund", async (_req, res) => res.status(410).json({ error: "This legacy action did not refund provider money and is disabled. Use the separate credit-revocation action or a provider-confirmed refund workflow." }));
  app.post("/api/admin/payments/review/:paymentId/revoke-credits", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req); const paymentId = Number(req.params.paymentId);
      if (!identity || identity.account.role !== "admin") return res.status(403).json({ error: "Administrator access is required" });
      if (!Number.isInteger(paymentId) || paymentId <= 0) return res.status(400).json({ error: "Invalid payment reference" });
      if (!deps.revokeCreditedPaymentCredits) return res.status(501).json({ error: "Credit revocation is unavailable" });
      const note = typeof req.body?.note === "string" ? req.body.note.slice(0, 500) : undefined;
      const result = await deps.revokeCreditedPaymentCredits(identity.account.id, paymentId, note);
      record({ actorUserId: identity.account.id, action: "payment.credits_revoked", outcome: "success", resourceType: "payment_fulfillment", resourceId: paymentId, metadata: { provider: result.provider, amount: result.amount, currency: result.currency, tokenCount: result.tokenCount, note: note || null } });
      res.json({ creditsRevoked: true, paymentId });
    } catch (error) { const message = error instanceof Error ? error.message : "We could not revoke these credits"; res.status(409).json({ error: message }); }
  });
  app.post("/api/admin/payments/review/:paymentId", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req); const paymentId = Number(req.params.paymentId);
      if (!identity || identity.account.role !== "admin") return res.status(403).json({ error: "Administrator access is required" });
      if (!Number.isInteger(paymentId) || paymentId <= 0) return res.status(400).json({ error: "Invalid payment reference" });
      // The shared contract (shared/paymentReview.ts) is checked before anything runs; only a take-back may carry a credit cap.
      const body = paymentReviewRequestSchema.safeParse(req.body ?? {});
      if (!body.success) return res.status(400).json({ error: body.error.issues.some(issue => issue.path[0] === "credits") ? "Enter the credits to take back as a whole number of at least 1" : "Choose a valid decision for this payment" });
      if (!deps.resolveRequiresReviewPayment) return res.status(501).json({ error: "Payment review is not available yet" });
      const { decision, note } = body.data;
      const credits = body.data.decision === "revoke_unused" ? body.data.credits : undefined;
      let payment: PaymentReviewOutcome;
      try {
        payment = await deps.resolveRequiresReviewPayment(identity.account.id, paymentId, decision, note, credits);
      } catch (error) {
        // Why the payment is parked forbids this decision (a refunded pack cannot be credited again): nothing was written.
        if (!isPaymentReviewRefusal(error)) throw error;
        record({ actorUserId: identity.account.id, action: "payment.review_refused", outcome: "denied", resourceType: "payment_fulfillment", resourceId: paymentId, metadata: { decision, reason: error.message } });
        return res.status(409).json({ error: error.message });
      }
      const takeBack = payment.decision === "revoke_unused" ? { requested: payment.requested, revoked: payment.revoked, unrecovered: payment.unrecovered } : {};
      record({ actorUserId: identity.account.id, action: `payment.review_${decision}`, outcome: "success", resourceType: "payment_fulfillment", resourceId: paymentId, metadata: { decision, note: note ?? null, ...takeBack } });
      res.json({ payment });
    } catch (error) {
      // The resolver's own plain messages; a driver error (its text can quote a note) is never one of them.
      const message = error instanceof Error && !isDriverErrorMessage(error.message) ? error.message : "";
      if (/already resolved/i.test(message)) return res.status(409).json({ error: message });
      if (/does not exist/i.test(message)) return res.status(404).json({ error: message });
      // Anything else is unexpected on a money path: report it, and give the page plain words, never the database's.
      const paymentId = Number(req.params.paymentId);
      const decision = typeof req.body?.decision === "string" ? req.body.decision.slice(0, 40) : null;
      console.error("[AdminPaymentReview] decision failed", { paymentId, decision, error });
      captureServerError(error, { route: "POST /api/admin/payments/review/:paymentId", paymentId, decision });
      res.status(500).json({ error: "We could not record this payment decision. Reload this page to check the payment before you try again." });
    }
  });
  app.get("/api/admin/privacy-requests", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req); if (!identity || identity.account.role !== "admin") return res.status(403).json({ error: "Administrator access is required" });
      const limit = Math.min(250, Math.max(1, Number(req.query.limit) || 100)); const requests = await deps.listAdminPrivacyRequests?.(limit) ?? [];
      record({ actorUserId: identity.account.id, action: "admin.privacy_requests_viewed", outcome: "success", resourceType: "privacy_request", metadata: { limit } });
      res.json({ requests });
    } catch { res.status(500).json({ error: "We could not load privacy requests" }); }
  });
  const erasureCompletionEnabled = deps.erasureCompletionEnabled ?? ERASURE_COMPLETION_ENABLED;
  const runErasure = deps.completePrivacyErasure ?? (input => completePrivacyErasure(input, { sendEmail: deps.sendEmail, record: entry => record(entry) }));
  const completeErasure = async (res: ExpressResponse, adminUserId: number, requestId: number) => {
    try {
      const result = await runErasure({ requestId, adminUserId });
      record({ actorUserId: adminUserId, action: "admin.privacy_request_reviewed", outcome: result.erasure.outcome === "completed" ? "success" : "failure", resourceType: "privacy_request", resourceId: requestId, metadata: { status: "completed", outcome: result.erasure.outcome, failedStep: result.erasure.failedStep, reason: result.erasure.reason } });
      return res.json(result);
    } catch (error) {
      if (error instanceof Error && error.name === "FounderProtectedError") return res.status(403).json({ error: "The founder's account cannot be erased" });
      if (error instanceof ErasureRefusedError) {
        if (error.code === "not_found") return res.status(404).json({ error: "Privacy request not found" });
        if (error.code === "not_in_review") return res.status(409).json({ error: "Start the review before completing this request" });
        if (error.code === "identity_review") return res.status(409).json({ error: "This account is held for an identity review. Resolve that review before completing the erasure." });
        if (error.code === "invalid_state") return res.status(409).json({ error: "This request's saved erasure progress is inconsistent. No step was run; inspect it before retrying." });
        if (error.code === "clock_untrusted") return res.status(409).json({ error: "The server clock is behind this request's saved progress. No step was run; check the clock before retrying." });
        if (error.code === "key_unavailable") return res.status(503).json({ error: "Erasure recovery is not configured safely. No notice was sent; check the recovery key ring." });
        return res.status(409).json({ error: "This erasure is already running. Reload the request in a moment." });
      }
      captureServerError(error, { route: "POST /api/admin/privacy-requests/:requestId/review", requestId, status: "completed" });
      return res.status(500).json({ error: "We could not run this erasure. Nothing was marked complete; reload the request to see which steps finished." });
    }
  };
  app.post("/api/admin/privacy-requests/:requestId/review", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req); const requestId = Number(req.params.requestId);
      if (!identity || identity.account.role !== "admin") return res.status(403).json({ error: "Administrator access is required" });
      if (!Number.isInteger(requestId) || requestId <= 0) return res.status(400).json({ error: "Invalid privacy request" });
      const status = req.body?.status; const resolution = typeof req.body?.resolution === "string" ? req.body.resolution.slice(0, 500) : undefined;
      // D-436: completion runs only with its switch on; while off, the earlier refusal stays exactly as it was.
      if (status === "completed" && erasureCompletionEnabled) return await completeErasure(res, identity.account.id, requestId);
      if (status === "declined") {
        // D-534: an administrator can decline a requested or in-review request with a required note.
        const parsed = privacyDeclineRequestSchema.safeParse(req.body ?? {});
        if (!parsed.success) {
          const noteIssue = parsed.error.issues.some(issue => issue.path[0] === "resolution");
          return res.status(400).json({ error: noteIssue ? "Add a resolution note before declining this request." : "This request could not be declined as sent." });
        }
        let request: unknown;
        try { request = await deps.reviewPrivacyRequest?.(identity.account.id, requestId, parsed.data); }
        catch (error) { if (error instanceof PrivacyReviewConflictError) return res.status(409).json({ error: error.message }); throw error; }
        if (!request) return res.status(404).json({ error: "Privacy request not found" });
        record({ actorUserId: identity.account.id, action: "admin.privacy_request_reviewed", outcome: "success", resourceType: "privacy_request", resourceId: requestId, metadata: { status: "declined" } });
        return res.json(privacyReviewResponseSchema.parse({ request }));
      }
      if (status !== "in_review") return res.status(409).json({ error: "Completion is blocked until a verified erasure workflow records every resource step and retained-data exception. This endpoint can only start review." });
      let request: unknown;
      try { request = await deps.reviewPrivacyRequest?.(identity.account.id, requestId, { status, resolution }); }
      catch (error) { if (error instanceof PrivacyReviewConflictError) return res.status(409).json({ error: error.message }); throw error; }
      if (!request) return res.status(404).json({ error: "Privacy request not found" });
      record({ actorUserId: identity.account.id, action: "admin.privacy_request_reviewed", outcome: "success", resourceType: "privacy_request", resourceId: requestId, metadata: { status } });
      res.json(privacyReviewResponseSchema.parse({ request }));
    } catch { res.status(500).json({ error: "We could not update this privacy request" }); }
  });
  app.get("/api/admin/domain-integrity", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity || identity.account.role !== "admin") return res.status(403).json({ error: "Administrator access is required" });
      const limit = Math.max(1, Math.min(Number(req.query.limit) || 100, 200));
      const diagnostic = await deps.getDomainIntegrity?.(limit) ?? { affectedCount: 0, aggregates: {}, affectedRows: [], evidence: { affectedCount: 0, aggregates: {}, affectedRows: [] } };
      record({ actorUserId: identity.account.id, action: "admin.domain_integrity_viewed", outcome: "success", resourceType: "domain_integrity" });
      res.json({ diagnostic });
    } catch { res.status(500).json({ error: "We could not load domain integrity" }); }
  });
  app.get("/api/admin/credit-ledger-audit", async (req,res)=>{try{const identity=await deps.resolveIdentity(req);if(!identity||identity.account.role!=="admin")return res.status(403).json({error:"Administrator access required"});const audit=await deps.getCreditLedgerAudit?.(Math.min(Number(req.query.limit)||200,500));res.set("Cache-Control","private, no-store");res.json(audit??{checkedWallets:0,mismatches:[],integrity:[],readOnly:true});}catch(error){res.status(500).json({error:error instanceof Error?error.message:"Credit ledger audit failed"});}});
  app.get("/api/admin/flow-health", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity || identity.account.role !== "admin") return res.status(403).json({ error: "Administrator access is required" });
      // The baseline block is deliberately separate from the live funnel: it is the
      // measurement D-018 asks for (D-064 counts need it), and null when unwired so the
      // panel shows nothing rather than invented numbers.
      const [health, baseline] = await Promise.all([
        deps.getReferralFlowHealth?.() ?? { funnel: { requestsCreated: 0, requestsClaimed: 0, decisionsRecorded: 0, waitingForCoverage: 0 }, coverageGaps: [], instrumentation: { uploadedDocuments: 0, recordedFailures: 0, moneyRequestsDetected: 0 }, activationFunnel: null },
        deps.getReferralFlowBaseline ? deps.getReferralFlowBaseline() : Promise.resolve(null),
      ]);
      record({ actorUserId: identity.account.id, action: "admin.flow_health_viewed", outcome: "success", resourceType: "flow_health" });
      res.set("Cache-Control", "private, no-store");
      res.json({ health, baseline });
    } catch { res.status(500).json({ error: "We could not load referral flow health" }); }
  });
  // D-1245: signups per experiment and per channel over users.createdAt in [from, to); admin only,
  // no-store, counts only. The view event carries no label text.
  app.get("/api/admin/signup-attribution", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity || identity.account.role !== "admin") return res.status(403).json({ error: "Administrator access is required" });
      const range = parseSignupAttributionRange(req.query.from, req.query.to, new Date());
      if (!range) return res.status(400).json({ error: "Choose a valid date range" });
      if (!deps.getSignupAttributionSplit) return res.status(503).json({ error: "Signup attribution is unavailable right now" });
      const split = await deps.getSignupAttributionSplit(range);
      record({ actorUserId: identity.account.id, action: "admin.signup_attribution_viewed", outcome: "success", resourceType: "signup_attribution" });
      res.set("Cache-Control", "private, no-store");
      res.json({ split });
    } catch { res.status(500).json({ error: "We could not load signup attribution" }); }
  });
  app.get("/api/admin/revenue", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity || identity.account.role !== "admin") return res.status(403).json({ error: "Administrator access is required" });
      // ADMIN-revenue-banded (D-604): additive banded block (fulfilled plan and extra-referral
      // purchases) beside the legacy credit-pack totals; an older summary shape still answers the
      // existing fields with an empty banded block. ADMIN-revenue-employer: the same additive pass-through
      // for the live Razorpay employer unlock-credit payments block.
      const summary = await deps.getRevenueSummary?.();
      const revenue = summary
        ? { ...summary, banded: summary.banded ?? { totalsByCurrency: [], byKind: [], byPlan: [] }, employer: summary.employer ?? { totalsByCurrency: [], byPack: [], refundedTotalByCurrency: [] } }
        : { byProvider: [], totalsByCurrency: [], refundedTotalByCurrency: [], banded: { totalsByCurrency: [], byKind: [], byPlan: [] }, employer: { totalsByCurrency: [], byPack: [], refundedTotalByCurrency: [] }, recordedAt: new Date() };
      record({ actorUserId: identity.account.id, action: "admin.revenue_viewed", outcome: "success", resourceType: "revenue" });
      res.json({ revenue });
    } catch { res.status(500).json({ error: "We could not load revenue" }); }
  });
  app.get("/api/admin/token-recovery/users", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity || identity.account.role !== "admin") return res.status(403).json({ error: "Administrator access is required" });
      const query = typeof req.query.query === "string" ? req.query.query.trim() : "";
      if (query.length < 2) return res.status(400).json({ error: "Enter at least two characters to find a user" });
      const users = await deps.findUsersForTokenRecovery?.(query) ?? [];
      record({ actorUserId: identity.account.id, action: "admin.token_recovery_search", outcome: "success", resourceType: "user_lookup", metadata: { resultCount: users.length } });
      res.json({ users });
    } catch { res.status(500).json({ error: "We could not find user accounts" }); }
  });
  app.get("/api/admin/token-recovery/adjustments", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity || identity.account.role !== "admin") return res.status(403).json({ error: "Administrator access is required" });
      const adjustments = await deps.listAdminTokenAdjustments?.(Number(req.query.limit) || 20) ?? [];
      res.json({ adjustments });
    } catch { res.status(500).json({ error: "We could not load token recovery history" }); }
  });
  app.post("/api/admin/token-recovery/grants", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity || identity.account.role !== "admin") return res.status(403).json({ error: "Administrator access is required" });
      if (req.body?.confirmed !== true) return res.status(400).json({ error: "Confirm that you reviewed the payment or support issue before granting tokens" });
      const recipientUserId = Number(req.body?.recipientUserId); const role = req.body?.role; const tokenCount = Number(req.body?.tokenCount);
      const caseReference = typeof req.body?.caseReference === "string" ? req.body.caseReference : ""; const reason = typeof req.body?.reason === "string" ? req.body.reason : "";
      if ((role !== "job_seeker" && role !== "referrer") || !Number.isInteger(recipientUserId) || !Number.isInteger(tokenCount)) return res.status(400).json({ error: "Choose a user, role, and whole token amount" });
      if (!deps.grantAdminTokenAdjustment) return res.status(501).json({ error: "Token recovery is not available yet" });
      const grant = await deps.grantAdminTokenAdjustment(identity.account.id, { recipientUserId, role, tokenCount, caseReference, reason });
      record({ actorUserId: identity.account.id, action: "admin.token_recovery_granted", outcome: "success", resourceType: "token_adjustment", resourceId: grant.adjustmentId, metadata: { recipientUserId, role, tokenCount } });
      res.status(201).json({ grant });
    } catch (error) { res.status(409).json({ error: error instanceof Error ? error.message : "We could not create this token recovery grant" }); }
  });
  // Admin schema-migrate trigger: runs the reconciler's FIXED allowlist (the
  // DESIRED_COLUMNS/DESIRED_TABLES DDL in schemaReconcile.ts) against the live
  // DB on demand. No request input reaches the SQL layer, so there is no
  // arbitrary-SQL surface; the admin guard is the only gate. Statement-level
  // results come back so a partial run (e.g. one metadata-lock timeout) is
  // diagnosable without shell access. GET is the no-run inspection snapshot.
  const schemaSnapshot = () => ({ reconciled: isSchemaReconciled(), results: getLastReconcileResults(), firstError: getLastReconcileError() });
  app.get("/api/admin/schema/reconcile", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity || identity.account.role !== "admin") return res.status(403).json({ error: "Administrator access is required" });
      res.set("Cache-Control", "private, no-store");
      res.json(schemaSnapshot());
    } catch { res.status(500).json({ error: "We could not load the schema reconcile status" }); }
  });
  app.post("/api/admin/schema/reconcile", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity || identity.account.role !== "admin") return res.status(403).json({ error: "Administrator access is required" });
      await reconcileSchema();
      record({ actorUserId: identity.account.id, action: "admin.schema_reconcile_run", outcome: isSchemaReconciled() ? "success" : "failure", resourceType: "schema_reconcile", metadata: { statementCount: getLastReconcileResults().length, reconciled: isSchemaReconciled() } });
      res.set("Cache-Control", "private, no-store");
      res.json(schemaSnapshot());
    } catch { res.status(500).json({ error: "We could not run the schema reconcile" }); }
  });
}
import { isValidTargetRoleUrl, normalizeTargetRoleUrl, TARGET_ROLE_URL_ERROR } from "@shared/referralUrl";
import { assignJobLevel, creditsForLevel, type JobLevel } from "../shared/jobLevel";
import { askLevelCostEnabled } from "./db";
