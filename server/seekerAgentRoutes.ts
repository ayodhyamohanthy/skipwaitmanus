// Skippy step 5 (D-141), draft-only: a seeker's own AI agents.
//
// Two surfaces, both off unless SKIPPIE_AGENT_ENABLED:
// - /api/seeker/agents*  (seeker's session): grant, list, revoke, pause-all,
//   drafts and the audit log. The key is returned exactly once at grant time.
// - /api/agent/v1/*      (agent key only): look up companies and prices, draft
//   an ask. There is NO send path in this step and no path to any purchase:
//   an agent key is never a session, and checkout routes resolve only sessions.
//
// Anything inside user data (the note, a job page URL) is data, never an
// instruction (D-140). The key is never logged or echoed back.
import { createHash, randomBytes } from "node:crypto";
import express, { type Express, type NextFunction, type Request, type Response } from "express";
import { rateLimit } from "express-rate-limit";
import { captureServerError } from "./sentry";
import { routeTemplateOf } from "./httpErrorCapture";
import type { EmployerUnlockCheckoutAnswer } from "./employerRoutes";
import { z } from "zod";
import { pitchCardPrefillResponseSchema, type PitchCardPrefill } from "../shared/pitchCard";
import { skippyAccessSchema } from "../shared/skippyAccess";
import { fitPacketResponseSchema, type FitPacketResponse } from "../shared/fitPacket";
import type { VerifiedHistoryExpiryDays, VerifiedHistoryMe } from "../shared/verifiedHistory";
import type { GivingCardOwnerResponse, GivingCardPublicResponse, GivingCardSettings } from "../shared/givingCard";
import { impactCardPayloadSchema, type ImpactCardPayload } from "../shared/shareImpactCard";
import { referrerRecordResponseSchema, type ReferrerRecordResponse } from "../shared/referrerRecord";
import {
  REFERRER_CONTINUITY_ENABLED, continuityOperationIdSchema, continuityOperationResponseSchema, continuityStateSchema,
  type ContinuityOperationResponse, type ContinuityState,
} from "../shared/referrerContinuity";
import { bandedAskQuoteSchema, type BandedAskQuote } from "../shared/acceptedAskCost";
import { bandedOfferResponseSchema, type BandedOfferResponse } from "../shared/subscriptionManagement";
import {
  OPEN_REFERRAL_LIMITS,
  OPEN_TO_REFERRALS_ENABLED,
  openReferralConsentInputSchema,
  openReferralDecisionInputSchema,
  openReferralDecisionResultSchema,
  openReferralInterestInputSchema,
  openReferralSeekerInboxSchema,
  type OpenReferralConsentInput,
  type OpenReferralDecisionInput,
  type OpenReferralDecisionResult,
  type OpenReferralInterestInput,
  type OpenReferralSeekerInbox,
} from "../shared/openToReferrals";
import {
  openReferralCardsQuerySchema,
  openReferralInterestReceiptSchema,
  openReferralReferrerCardsSchema,
  openReferralReferrerRolesSchema,
  openReferralRolesQuerySchema,
  type OpenReferralCardsQuery,
  type OpenReferralRolesQuery,
} from "../shared/openReferralReferrer";
import type {
  OpenReferralReferrerCardsResult,
  OpenReferralReferrerInterestResult,
  OpenReferralReferrerRolesResult,
} from "./openToReferralsReferrerService";
import {
  openReferralOptionsQuerySchema,
  openReferralOptionsSchema,
  openReferralPreviewInputSchema,
  openReferralPreviewSchema,
  openReferralSeekerStateSchema,
  type OpenReferralOptions,
  type OpenReferralPreview,
  type OpenReferralPreviewInput,
  type OpenReferralSeekerState,
} from "../shared/openReferralSeeker";
import {
  REFERRER_SEARCH_ENABLED, REFERRER_SEARCH_POLICY_VERSION, referrerSearchSendInputSchema, referrerSearchSenderInterestSchema,
  referrerSearchVisibilityInputSchema, referrerSearchVisibilityResponseSchema, referrerSearchVisibilitySavedSchema, referrerSearchWithdrawInputSchema,
  type ReferrerSearchFilters, type ReferrerSearchSendInput, type ReferrerSearchVisibilityInput,
} from "../shared/referrerSearch";
import type {
  ReferrerSearchAggregateView, ReferrerSearchResult, ReferrerSearchVisibilityView, SeekerVisibilityResult, SendInterestResult, WithdrawInterestResult,
} from "./referrerSearch";
import { parseReferrerSearchQuery } from "./referrerSearchRoutes";
import { OpenReferralInterestError } from "./openToReferralsInterest";
import { ReferrerRecordUnverifiedError } from "./referrerRecordRoutes";
import { isValidSlackIncomingWebhookUrl } from "./referrerSlackDelivery";
import { REFER_HANDOFF_ENABLED, referHandoffErrorCopy, type ReferHandoffRequest, type ReferHandoffResult } from "../shared/referHandoff";
import { ReferHandoffError } from "./referHandoffRoutes";
import { OpenReferralsError, type OpenReferralOptionsQuery } from "./openToReferralsStore";
import { InsiderPrepNoteError, type InsiderPrepNoteStore } from "./insiderPrepNote";
import { insiderPrepNoteReadSchema, insiderPrepNoteRequestSchema, insiderPrepNoteSendSchema } from "../shared/insiderPrepNote";
import { moderationAppealPreviewSchema } from "../shared/appeals";
import type { AppealResolution, SubmitAppealResult } from "./appeals";
import { BlockCheckUnavailableError, getBlockedRequestIds as defaultGetBlockedRequestIds, type BlockEntry, type BlockResult } from "./blocksRoutes";
import { AccountSessionServiceError, LAG_NOTE } from "./accountSessions";
import { noShowBanEnabled } from "./noShowGate";
import type { Result as ReferralCallResult } from "./noShowService";
import type { SkippieSurfaceState, SkippieTurnOutcome } from "./skippieSeekerRoutes";
import { isReferralProgressUpdateStatus, REFERRED_DEADLINE_ENABLED, type ReferralProgressUpdateStatus } from "../shared/referral";
import { isValidTargetRoleUrl, normalizeTargetRoleUrl } from "../shared/referralUrl";
import { normalizeReferenceId, REFERENCE_ID_ERROR } from "../shared/referenceId";
import { BEST_BETS_ENABLED, bestBetsQuerySchema, bestBetsResponseSchema, type BestBetsResponse } from "../shared/bestBets";
import { COMPANY_RESPONSE_TIME_ENABLED, companyResponseTimeQuerySchema } from "../shared/companyResponseTime";
import type { CompanyResponseTimeReadResult } from "./companyResponseTimeRoutes";
import { REASONS_COACH_LIMIT_MESSAGE, reasonsCoachInputSchema, reasonsCoachRequestKeySchema, reasonsCoachResponseSchema, type ReasonsCoachInput } from "../shared/reasonsCoach";
import { RESUME_AUTOFILL_ENABLED, resumeAutofillInputSchema, resumeAutofillResponseSchema } from "../shared/resumeAutofill";
import type { ResumeAutofillRunResult } from "./resumeAutofillRoutes";
import type { ReasonsCoachBudgetAdmission, ReasonsCoachCapability } from "./reasonsCoachBudgetStore";
import type { ReasonsCoachCallResult } from "./reasonsCoachProvider";
import type { JobLinkPreviewRequestOutcome } from "./jobLinkPreviewRoutes";
import {
  AGENT_DAILY_CALL_CAP,
  AGENT_ERROR,
  AGENT_ERROR_CODE,
  AGENT_EXPIRY_DEFAULT_DAYS,
  AGENT_HOURLY_CALL_CAP,
  AGENT_KEY_PATTERN,
  AGENT_KEY_PREFIX,
  AGENT_LIMIT_DEFAULTS,
  agentErrorBody,
  agentErrorCodeOf,
  givingCardOwnerResponseSchema,
  givingCardPublicResponseSchema,
  givingCardWriteSchema,
  type AgentDraftView,
  type AgentEventView,
  type AgentGrantView,
  type AgentLimits,
  type AgentRequestView,
  type AgentScope,
  type AgentSendRequestView,
  type AgentWithdrawResultView,
  type AgentConversationMessageView,
  type AgentConversationView,
  type AgentConversationSendResultView,
  agentConfirmReferredResultSchema,
  agentReferrerStepBackResultSchema,
  agentRequestsResponseSchema,
  type AgentConfirmReferredResultView,
  type AgentReferrerStepBackResultView,
  agentBlockCreateResultSchema,
  agentBlockListSchema,
  agentBlockRemoveResultSchema,
  agentFollowStateSchema,
  agentFollowResultSchema,
  type AgentFollowStateView,
  type AgentFollowResultView,
  agentTalentHideListSchema,
  agentTalentHideAddResultSchema,
  agentTalentHideRemoveResultSchema,
  AGENT_TALENT_CONSENT_UNAVAILABLE,
  agentTalentConsentStateSchema,
  agentTalentAccessHistorySchema,
  agentTalentConsentGrantSchema,
  agentTalentConsentRevokeSchema,
  agentTalentConsentRevokeEmployerSchema,
  agentTalentConsentGrantResultSchema,
  agentTalentConsentRevokeResultSchema,
  agentTalentConsentRevokeEmployerResultSchema,
  agentProgressResultSchema,
  agentWithdrawResultSchema,
  agentConversationViewSchema,
  agentConversationSendResultSchema,
  createAgentGrantInputSchema,
  agentDraftInputSchema,
  agentSmartPitchInputSchema,
  agentSmartPitchResultSchema,
  setAgentAutoSendInputSchema,
  seekerAgentAccessSchema,
  agentProfileUpdateSchema,
  agentWorkItemCreateSchema,
  agentWorkItemUpdateSchema,
  agentWorkItemView,
  agentProfileResponseView,
  agentNotificationView,
  agentDataExportRequestResponseSchema,
  agentDataExportStatusResponseSchema,
  type AgentDataExportSummary,
  agentSavedRoleView,
  agentSavedRolesResponseSchema,
  agentSavedRoleResultSchema,
  agentAskDraftSchema,
  agentAskDraftResponseSchema,
  agentSkippieTurnSchema,
  agentSkippieTurnResponseSchema,
  agentSkippieStateResponseSchema,
  AGENT_RESUME_MIME_TYPES,
  agentResumeSchema,
  agentResumesResponseSchema,
  agentResumeUploadResponseSchema,
  agentResumeClearResponseSchema,
  agentRequestResumesResponseSchema,
  agentResumeRemoveResponseSchema,
  type AgentResume,
  type AgentResumeUploadResponse,
  type AgentResumeClearResponse,
  type AgentRequestResumesResponse,
  type AgentResumeRemoveResponse,
  agentAtsConsentViewSchema,
  agentReferrerAtsSubmitResponseSchema,
  agentReferrerAtsSendResponseSchema,
  agentVerifiedEmployerSchema,
  agentVerifiedEmployersResponseSchema,
  agentVerifiedEmployerCodeResponseSchema,
  agentVerifiedEmployerVerifyResponseSchema,
  agentVerifiedEmployerRemoveResponseSchema,
  type AgentVerifiedEmployer,
  agentDmThreadSummarySchema,
  agentDmThreadsResponseSchema,
  agentDmThreadMessageSchema,
  agentDmThreadResponseSchema,
  agentDmSendResponseSchema,
  type AgentDmThreadSummary,
  type AgentDmThreadsResponse,
  type AgentDmThreadMessage,
  type AgentDmThreadResponse,
  type AgentDmSendResponse,
  agentCompanySuggestionSchema,
  agentCompanySuggestionsResponseSchema,
  agentCompanySuggestionCreateResponseSchema,
  agentCompanySuggestionInputSchema,
  type AgentCompanySuggestion,
  agentCompanyReferralDemandInputSchema,
  agentCompanyClaimSendResponseSchema,
  agentCompanyClaimConfirmResponseSchema,
  agentCompanyClaimDashboardSchema,
  agentPersonalInviteResponseSchema,
  agentPersonalInviteClaimInputSchema,
  agentPersonalInviteClaimResponseSchema,
  type AgentPersonalInviteClaimReward,
  agentRequestShareResolveBodySchema,
  agentAskInviteClaimBodySchema,
  agentAskInviteClaimResponseSchema,
  type AgentAskInviteClaimResponse,
  agentCompanyBonusReportResponseSchema,
  type AgentCompanyBonusReportResponse,
  agentCreditsResponseSchema,
  agentCreditsSummaryView,
  agentBillingReceiptSchema,
  agentBillingReceiptsResponseSchema,
  type AgentBillingReceipt,
  agentEmployerAccountResponseSchema,
  agentEmployerAccountOpenBodySchema,
  type AgentEmployerAccount,
  agentEmployerTalentResponseSchema,
  agentEmployerTalentProfileResponseSchema,
  type AgentEmployerTalentProfile,
  agentEmployerTalentIntroResponseSchema,
  agentEmployerAtsConnectionResponseSchema,
  agentEmployerAtsConnectionsResponseSchema,
  type AgentEmployerAtsConnection,
  agentEmployerTalentUnlockResultSchema,
  agentEmployerTalentUnlockInsufficientSchema,
  agentEmployerUnlockCreditsPurchaseResponseSchema,
  agentEmployerOpportunitiesResponseSchema,
  agentEmployerOpportunityPostSchema,
  agentEmployerOpportunityPostResponseSchema,
  type AgentEmployerOpportunityPostInput,
  type AgentEmployerOpportunityPostResponse,
  agentEmployerSponsorResponseSchema,
  agentEmployerSpendResponseSchema,
  agentPrivacyRequestSchema,
  agentPrivacyRequestsResponseSchema,
  type AgentPrivacyRequest,
  agentAskQuoteResponseSchema,
  type AgentAskQuoteResponse,
  agentTrustScoreResponseSchema,
  agentCompanyResponseTimeResponseSchema,
  agentSubscriptionCancelResponseSchema,
  agentCardValidationResponseSchema,
  agentSupplyRewardsResponseSchema,
  agentVerifiedHistoryResponseSchema,
  verifiedHistoryShareCreateSchema,
  verifiedHistoryRevokeSchema,
  agentSafetyReportCreateSchema,
  agentSafetyReportCreatedSchema,
  agentSafetyReportsResponseSchema,
  agentReferralCallProposeSchema,
  agentReferralCallRespondSchema,
  agentReferralCallAttendanceSchema,
  agentNoShowReportSchema,
  agentReferralCallProposedSchema,
  agentReferralCallAnsweredSchema,
  agentReferralCallAttendanceResultSchema,
  agentNoShowReportedSchema,
  agentReferralCallsResponseSchema,
  agentCompanyAlertSchema,
  agentCompanyAlertListResponseSchema,
  agentCompanyAlertResponseSchema,
  agentCompanyAlertInputSchema,
  agentCompanyAlertPauseInputSchema,
  agentCompanyAlertDeleteResponseSchema,
  type AgentCompanyAlertView,
  agentPushSettingsResponseSchema,
  agentAssistantAccessResponseSchema,
  agentAssistantConnectionsResponseSchema,
  agentAssistantTokensResponseSchema,
  agentAssistantActivityResponseSchema,
  agentAssistantRevokedResponseSchema,
  agentReferralLinkResponseSchema,
  agentReferralLinkScreenNameResponseSchema,
  agentReferralLinkPauseResponseSchema,
  agentReferralLinkResumeResponseSchema,
  type AgentAssistantActivityEvent,
  type AgentReferralLinkResponse,
  agentOpportunityPostSchema,
  agentOpportunityRulesUpdateSchema,
  agentOpportunityLastRulesResponseSchema,
  agentOpportunityPostResponseSchema,
  agentOpportunityRulesResponseSchema,
  agentOpportunityRenewedResponseSchema,
  agentOpportunityClosedResponseSchema,
  agentReferrerPreferencesPatchSchema,
  agentReferrerPreferencesResponseSchema,
  agentReferrerMonthlyHomeResponseSchema,
  agentReferrerAccessResponseSchema,
  agentReferrerSearchAggregateResponseSchema,
  agentReferrerSearchCandidatesResponseSchema,
  agentReferrerSearchInterestsResponseSchema,
  type AgentReferrerSearchSenderInterest,
  agentReferrerImpactMeResponseSchema,
  agentReferrerImpactSummaryResponseSchema,
  agentReferrerInboxResponseSchema,
  agentReferrerSaveRequestSchema,
  agentReferrerSaveResultSchema,
  agentAppealBodySchema,
  agentAppealPreviewBodySchema,
  agentAppealSubmittedSchema,
  agentReferrerAvailabilityRequestSchema,
  agentReferrerAvailabilityResponseSchema,
  agentRequestDetailResponseSchema,
  agentReferrerPreviewResponseSchema,
  agentReferrerClaimResponseSchema,
  agentReferrerHandoffBodySchema,
  agentReferrerHandoffResponseSchema,
  type AgentReferrerPreferencesPatch,
  type AgentReferrerPreferencesStoreView,
  type AgentReferrerMonthlyHome,
  type AgentReferrerAccessResponse,
  type AgentReferrerImpactMeSummary,
  type AgentReferrerImpactSummary,
  type AgentReferrerInboxResponse,
  type AgentRequestDetailResponse,
  type AgentReferrerPreviewRequest,
  agentReferrerSlackWebhookStatusSchema,
  agentReferrerSlackWebhookConnectBodySchema,
  agentReferrerSlackWebhookConnectResponseSchema,
  agentReferrerSlackWebhookDisconnectResponseSchema,
  agentPaymentGrantStateSchema,
  agentAgentEventsResponseSchema,
  agentJobLinkPreviewResponseSchema,
  agentReferrerReviewBodySchema,
  agentReferrerOneClickReviewBodySchema,
  agentReferrerReviewResponseSchema,
  agentReferrerOneClickReviewResponseSchema,
  agentReferrerDecisionConflictSchema,
  agentExtendReferredDeadlineResponseSchema,
  agentExtendReferredDeadlineConflictSchema,
  type AgentReferrerReviewInput,
  type AgentReferrerOneClickReviewInput,
  type AgentReferrerDecisionServiceResult,
} from "../shared/seekerAgents";
import {
  WALL_CAREERS_PICKS_ERROR_CODES as WALL_PICKS_CODE,
  WALL_CAREERS_PICKS_ERROR_MESSAGES as WALL_PICKS_MESSAGE,
  wallCareersPicksQuerySchema,
  wallCareersPicksResponseSchema,
  wallCareersPicksTickRequestSchema,
  wallCareersPicksTickResponseSchema,
  wallCareersPicksUntickResponseSchema,
  type WallCareersPicksQuery,
  type WallCareersPicksResponse,
  type WallCareersPicksTickRequest,
} from "../shared/wallCareersPicks";
import type { WallCareersPicksTickOutcome, WallCareersPicksUntickOutcome } from "./wallCareersPicksRoutes";
import {
  companyReferralDemandDisplayName,
  companyReferralDemandMessage,
  companyReferralDemandResponseSchema,
} from "../shared/companyReferralDemand";
import {
  BOTH_ROLES_PROMPT,
  bothRolesPromptDismissRequestSchema,
  bothRolesPromptDismissResponseSchema,
  bothRolesPromptQuerySchema,
  bothRolesPromptResponseSchema,
} from "../shared/bothRolesPrompt";
import { dismissBothRolesPromptForUser, readBothRolesPrompt, type BothRolesPromptStore } from "./bothRolesPrompt";
import { creditLedgerResponseSchema } from "../shared/creditLedger";
import { wallReferrerLinkManageSchema, wallReferrerLinkUpdateSchema, type WallReferrerLinkManage, type WallReferrerLinkUpdate } from "../shared/wallReferrerLink";
import { publicReferralDriveSchema, publicReferralDrivesResponseSchema, referralDriveCoHostJoinSchema, referralDriveCreateSchema, referralDriveSlugSchema, type PublicReferralDrive, type ReferralDriveCreate } from "../shared/referralDrives";
import type { ReferralDriveCloseResult, ReferralDriveJoinResult, ReferralDrivePublishResult } from "./referralDrivesStore";
import { warmOwnDomainsResponseSchema } from "../shared/warmPathDomains";
import { myOpportunitiesResponseSchema } from "../shared/companyOpportunities";
import type { OpportunityAskRules } from "../shared/opportunityAskRules";
import { checkOpportunityAskRules, type UpdatePosterAskRulesResult } from "./opportunityAskRulesStore";
import {
  pushPreferencesInputSchema,
  pushPreviewInputSchema,
  pushPreviewSchema,
  pushSubscriptionDeleteInputSchema,
  pushSubscriptionDeleteResponseSchema,
  type PushPreferencesInput,
  type PushPreview,
  type PushPreviewInput,
  type PushSubscriptionDeleteInput,
  type PushSubscriptionDeleteResponse,
} from "../shared/pushNotifications";
import { PushStoreError, pushPreferencesResponseSchema, type PushPreferencesResponse, type PushSubscriptionSummary } from "./pushNotificationStore";
import { CompanyClaimError, companyClaimEnabled, confirmCompanyClaim, loadCompanyClaimDashboard, sendCompanyClaimLink } from "./companyClaim";
import { preAcceptReadinessProjectionSchema, TRUST_SCORING_ENABLED } from "../shared/twoSidedScoring";
import type { PreAcceptReadinessResult, TwoSidedScoringSummaryResult } from "./twoSidedScoringService";
import type { SupplyRewardSummary } from "../shared/supplyReward";
import { DM_FOLLOW_REQUIRED, dmSendBlockFor, type DmFollowRequired, type DmSendBlock, type ReferrerDmGate } from "../shared/directMessages";
import { DM_REFUSAL_LIMIT_ERROR, DM_REFUSAL_LIMITED_REASON, DM_REFUSAL_WINDOW_MS, isDmRefusalLimited } from "./dmRefusalLimit";
import {
  landedJourneyRequestSchema,
  landedJourneyStateSchema,
  referrerThankYouWallSchema,
  type LandedJourneyRequest,
  type LandedJourneyState,
  type ReferrerThankYouWall,
} from "../shared/landedJourney";
import { ATS_EMPLOYER_SUBMIT_ENABLED, atsEmployerProviderSchema } from "../shared/atsEmployerSubmit";
import { AtsSubmitError, atsConsentInputSchema, type AtsActor, type AtsConnectionPublicView, type AtsReferrerSubmitView, type AtsSeekerConsentView, type AtsSubmissionReceiptView } from "./atsEmployerSubmit";
import { ATS_RECEIPT_PROOF_ENABLED, atsReferralProofStatusSchema, type AtsReferralProofStatus } from "../shared/atsReferralProof";
import { AtsProofServiceError, MAX_ATS_RECEIPT_BYTES, type AtsProofUploadResult } from "./atsReferralProof";
import { parseJobFunction } from "../shared/jobFunctions";
import { COLLEAGUE_INVITE_ENABLED, colleagueInviteResponseSchema, type ColleagueInvite } from "../shared/colleagueInvite";
import { VOUCH_EVIDENCE_ENABLED, vouchEmployerNameSchema, vouchEvidenceResponseSchema, vouchWorkEmailSchema, type VouchEvidenceResponse } from "../shared/vouchEvidence";
import { VouchEvidenceStoreError, type VouchStoreErrorCode } from "./vouchEvidenceStore";
import {
  ALERTS_CHANNELS_ENABLED,
  alertChannelMutationResponseSchema,
  alertChannelStatusResponseSchema,
  slackChannelPutInputSchema,
  teamsChannelPutInputSchema,
  type AlertChannelDestination,
  type AlertChannelStatusResponse,
} from "../shared/alertChannels";
import { AlertChannelsStoreError, type AlertChannelMutation } from "./alertChannelsStore";
import {
  referralProofConsentInputSchema,
  referralProofConsentResponseSchema,
  referralProofCreateInputSchema,
  referralProofCreateResponseSchema,
  referralProofErrorSchema,
  referralProofListResponseSchema,
  referralProofRevokeInputSchema,
  referralProofRevokeResponseSchema,
  type ReferralProofConsentResponse,
  type ReferralProofCreateResponse,
  type ReferralProofError,
  type ReferralProofListResponse,
  type ReferralProofRevokeResponse,
} from "../shared/referralProof";
import { ReferralProofStoreError } from "./referralProofStore";
import { parsePreferencesPatch } from "./accountPreferences";
import type { AccountPreferences } from "../shared/accountPreferences";
import type { LanguageCode } from "../shared/languages";
import { AskInviteCapReachedError, AskInviteClaimError, AskInviteLinkActiveError, AskInviteNotFoundError, AskInviteNotWaitingError, byorLinkEnabled } from "./askInvites";
import { DocumentValidationError, validatePrivateDocument } from "./documentValidation";
import type { ExportSummary, RequestExportResult } from "./dataExport";
import { seekerSetupPatchSchema } from "../shared/seekerSetup";
import { SeekerSetupResumeError } from "./seekerSetup";
import { AssistantPlanRequiredError, PlanLimitError } from "./planGates";
import type { createDeveloperApp, createWorkItem, deleteWorkItem, getDeveloperApp, getMyProfile, listDeveloperApps, listMyPaymentReceipts, listMyPrivacyRequests, listMyWorkItems, submitDeveloperAppForReview, updateDeveloperAppWebhook, updateMyProfile, updateWorkItem } from "./db";
import type { getSeekerSetup, updateSeekerSetup } from "./seekerSetup";
import { getApprovalExpiresAtMs, type AssistantAccess, type AssistantConnection, type AssistantToken, type DeveloperApp } from "../shared/assistant";
import { publicOutboundOrigin } from "./_core/authPostGuard";
import type { PlanCatalogResponse } from "../shared/billingCatalog";
import type { PublicCompany } from "../shared/companies";
import { companySlugFromDomain, COMPANY_SLUG_PATTERN } from "../shared/companies";
import { REQUEST_INBOX_LINK_ENABLED, publicScreenName, screenNameInputSchema, screenNameRefusalFor } from "../shared/requestInboxLink";
import { ScreenNameRefusedError, screenNameRefusalStatus } from "./referrerScreenName";
import { askDraftInputSchema, type AskDraft, type AskDraftInput } from "../shared/askDraft";
import { BONUS_REPORT_LIMIT_MESSAGE, bonusReportInputSchema, referrerBonusTrackerResponseSchema, type BonusReportInput } from "../shared/referralBonus";
import { bonusPagesEnabled, type ReferrerBonusTrackerLoadResult } from "./referralBonusRoutes";
import {
  GIVE_FEEDBACK_ENABLED, feedbackScreenshotUploadRequestSchema, feedbackScreenshotUploadResultSchema,
  feedbackSubmissionResultSchema, feedbackSubmissionSchema, validateFeedbackScreenshot,
  type FeedbackSubmission, type FeedbackSubmissionResult,
} from "../shared/feedback";
import { FeedbackSessionError } from "./feedbackSession";
import { agentFeedbackActor } from "./feedbackIdentity";
import { FeedbackStoreError, type FeedbackActor } from "./feedbackStoreTypes";
import type { FeedbackScreenshotService } from "./feedbackRouteDeps";
import { AgentSendRefusal, decideAssistantApprovalWithAgentSend, type AgentSendApprovalDeps } from "./agentSendApproval";
import { AGENT_CHECKOUT_CONFIRM_SCOPE_ERROR, agentCheckoutConfirmInputSchema, agentCheckoutIntentInputSchema, agentPaymentGrantSettingsSchema } from "../shared/agentPaymentGrants";
import { AgentPaymentError, agentPaymentGrantState, createAgentPaymentRouteDeps, type AgentPaymentRouteDeps } from "./agentPaymentGrants";
import { flagMoneyRequestMessages, isGuardedMoneyRequest } from "./chatMoneyGuard";
import { retryAfterSecondsUntil, setRetryAfter } from "./retryAfter";
import { AskReconfirmError, DirectMessageConflictError, DirectMessageFollowRequiredError, DirectMessageRateLimitError, getDb, ReferralConversationConflictError, ReferralTransitionConflict, type DmThreadMessage, type DmThreadSummary, type FollowSummary } from "./db";
import { parseVouchBasis } from "../shared/referralVouch";
import { DirectMessageReferrerGateError } from "./dmReferrerGate";
import { askReconfirmResponseSchema, type AskReconfirmResponse } from "../shared/askReconfirm";
import {
  PRE_ACCEPT_QUESTION_ENABLED, PRE_ACCEPT_QUESTION_ERRORS, preAcceptQuestionAskSchema, preAcceptQuestionErrorSchema,
  preAcceptQuestionMutationSchema, preAcceptQuestionReadSchema, preAcceptQuestionReplySchema,
  type PreAcceptQuestionAsk, type PreAcceptQuestionErrorCode, type PreAcceptQuestionReply,
} from "../shared/preAcceptQuestion";
import type { PreAcceptQuestionMutationStoreResult, PreAcceptQuestionReadStoreResult } from "./preAcceptQuestionStore";
import {
  REFERRAL_OUTCOMES_ENABLED, referralOutcomeErrorSchema, referralOutcomeStateSchema,
  referralOutcomeWriteResultSchema, referralOutcomeWriteSchema,
  type ReferralOutcomeError, type ReferralOutcomeWrite,
} from "../shared/referralOutcomes";
import type { ReferralOutcomeReadStoreResult, ReferralOutcomeWriteStoreResult } from "./referralOutcomeStore";
import {
  ALERTS_DIGEST_ENABLED,
  savedJobAlertDeleteResponseSchema,
  savedJobAlertInputSchema,
  savedJobAlertListResponseSchema,
  savedJobAlertPauseInputSchema,
  savedJobAlertResponseSchema,
  type SavedJobAlert,
} from "../shared/seekerJobAlerts";
import { SeekerJobAlertsStoreError } from "./seekerJobAlertsStore";
import {
  REQUEST_SHARING_ENABLED,
  requestShareCreateInputSchema,
  requestShareResolveResponseSchema,
  requestShareRevokeInputSchema,
  type RequestShareCreateResponse,
  type RequestShareOwnerMetadata,
  type RequestSharePreview,
} from "../shared/requestSharing";
import { requestShareFailure } from "./requestSharing";
import type { RequestShareResolveOutcome } from "./requestShareStore";
import {
  REFERRAL_CIRCLES_ENABLED, extractReferralCircleInviteCode, referralCircleCreateInputSchema,
  referralCircleCreateResponseSchema, referralCircleJoinInputSchema, referralCircleJoinResponseSchema,
  referralCircleLeaveInputSchema, referralCircleLeaveResponseSchema, referralCircleRevokeInviteInputSchema,
  referralCircleRevokeInviteResponseSchema, referralCircleSummariesResponseSchema,
} from "../shared/referralCircles";
import { REFERRAL_CIRCLE_ERROR_MESSAGES } from "./referralCirclesRoutes";
import type {
  ReferralCircleCreateResult, ReferralCircleJoinResult, ReferralCircleLeaveResult,
  ReferralCircleRevokeResult, ReferralCircleStoreError, ReferralCircleSummariesResult,
} from "./referralCirclesStore";
import { resolveRadarSince, seekerRadarQuerySchema, seekerRadarSchema, type SeekerRadar } from "../shared/seekerRadar";

export type GrantRow = {
  id: number;
  userId: number;
  name: string;
  keyPrefix: string;
  canLookup: boolean;
  canDraft: boolean;
  canSend: boolean;
  autoSend: boolean;
  maxCreditsPerAsk: number;
  maxCreditsPerDay: number;
  maxCreditsPerWeek: number;
  maxAsksPerDay: number;
  expiresAt: Date;
  revokedAt: Date | null;
  lastUsedAt: Date | null;
  createdAt: Date;
  // AGENT-PAY (D-443): optional on the store row so the list response can carry each agent's payment grant in the
  // same read; the drizzle store fills them from the same seekerAgentGrants row (BUG-7986).
  paymentScopes?: unknown;
  allowPaidBalanceSpend?: boolean;
  maxReferralsPerGrant?: number;
  paidReferralsSpent?: number;
  allowedBands?: unknown;
  allowedPlanIds?: unknown;
};
export type DraftRow = { id: number; grantId: number; userId: number; companySlug: string; targetRoleUrl: string; note: string; jobLevel: number; creditCost: number; status: "draft" | "discarded"; createdAt: Date };
export type EventRow = { id: number; grantId: number | null; agentName: string; action: string; outcome: "success" | "denied" | "failure"; detail: string | null; createdAt: Date };

export type SeekerAgentStore = {
  createGrant: (input: { userId: number; name: string; keyPrefix: string; keyHash: string; canLookup: boolean; canDraft: boolean; canSend: boolean; limits: AgentLimits; expiresAt: Date }) => Promise<GrantRow>;
  listGrants: (userId: number) => Promise<GrantRow[]>;
  getGrantForUser: (userId: number, id: number) => Promise<GrantRow | undefined>;
  findGrantByKeyHash: (keyHash: string) => Promise<GrantRow | undefined>;
  revokeGrant: (userId: number, id: number, now: Date) => Promise<boolean>;
  setAutoSend: (userId: number, id: number, enabled: boolean) => Promise<boolean>;
  touchLastUsed: (id: number, now: Date) => Promise<void>;
  isPaused: (userId: number) => Promise<boolean>;
  setPaused: (userId: number, paused: boolean, now: Date) => Promise<void>;
  createDraft: (input: { grantId: number; userId: number; companySlug: string; targetRoleUrl: string; note: string; jobLevel: number; creditCost: number }) => Promise<DraftRow>;
  listDraftsByGrant: (grantId: number, limit: number) => Promise<DraftRow[]>;
  /** SKIPPY-6: one draft, scoped to its grant, so another agent's draft is invisible. */
  getDraftForGrant: (grantId: number, draftId: number) => Promise<DraftRow | undefined>;
  /** SKIPPY-6: the request row in the existing approvals queue, with `grantId` set. */
  createSendRequest: (input: { userId: number; grantId: number; agentName: string; draft: DraftRow; companyDomain: string | null; expiresAt: Date }) => Promise<{ id: number; expiresAt: Date }>;
  sumDraftCreditsSince: (grantId: number, since: Date) => Promise<number>;
  countDraftsSince: (grantId: number, since: Date) => Promise<number>;
  listEvents: (userId: number, grantId: number, limit: number) => Promise<EventRow[]>;
  recordEvent: (input: { userId: number; grantId: number | null; agentName: string; action: string; outcome: "success" | "denied" | "failure"; detail?: string | null }) => Promise<void>;
};

/** The document row the agent download route serves: the same attachment fields the person route reads. */
export type AgentAccessibleDocument = {
  id: number;
  ownerId: number;
  fileName: string;
  mimeType: string;
  fileKey?: string;
  referralRequestId?: number | null;
};

export type SeekerAgentRouteDeps = {
  enabled: () => boolean;
  /**
   * SKIPPY-7: the auto-send switch. Optional so an unwired or older caller fails safe — a missing
   * switch means off, never a thrown route. `server/_core/index.ts` wires the real environment flag.
   */
  autoSendEnabled?: () => boolean;
  /** D-444: one allow-list predicate for the switch+allow-all convention (never a plan). */
  allowedUser: (userId: number) => boolean;
  resolveIdentity: (req: Request) => Promise<{ account: { id: number } } | undefined>;
  store: SeekerAgentStore;
  /** Live company directory (public view only). */
  listCompanies: () => Promise<PublicCompany[]>;
  /** Live price book for one region; throws when prices cannot be read. */
  prices: (req: Request, region: "IN" | "INTL") => Promise<PlanCatalogResponse>;
  /**
   * D-443 (2), AGENT-ACT-banded-offer (D-4012): the live banded-sale and early-bird offer read the
   * `/plans` page and claim-offer pill use (`GET /api/chargebee/banded/offer`), computed for the
   * grant owner's own membership; `{ onSale: false }` while sales are off. Optional so an older
   * caller answers 503 honestly until wired.
   */
  bandedOffer?: (userId: number) => Promise<BandedOfferResponse>;
  /** The same level/cost the pre-send quote route computes. */
  quoteCost: (targetRoleUrl: string) => { level: number; cost: number };
  /**
   * D-443 (2), AGENT-ACT-quote: the same pre-send quote the person's ask form reads
   * (`GET /api/company-referrals/quote`) — the banded allocation when banded sales is on, the
   * legacy level/cost otherwise, always on the grant owner's own wallet. Optional so an older
   * caller answers 503 honestly until wired.
   */
  askQuote?: (userId: number, input: { url?: string; catalogJobId?: number; opportunityId?: number }) => Promise<AgentAskQuoteResponse>;
  /** Directory entry lookup, for validating a draft's company. */
  getCompanyDirectoryEntry: (slug: string) => Promise<{ name: string; domains: string[] } | undefined>;
  /** SKIPPY-6: the seeker's own unattached resumes, newest first, for the approval card's default. */
  listResumes: (userId: number) => Promise<Array<{ id: number; fileName: string; createdAt: Date }>>;
  /**
   * D-178.read: the seeker's own referral requests, the same rows their
   * /requests page lists (`listJobSeekerCompanyReferrals`). The route whitelists
   * fields and never returns referrer identity (D-019(e)).
   */
  listRequests: (userId: number) => Promise<Array<Record<string, unknown>>>;
  /**
   * D-443 (2), D-620: the person's own withdraw transaction
   * (`withdrawCompanyReferralRequest(userId, requestId)` in server/db.ts), so an
   * agent reverses its send on the exact same ownership, claim, refund and
   * notification rules. Optional so older callers fail honestly (503) until wired.
   */
  withdrawRequest?: (userId: number, requestId: number) => Promise<{ withdrawn: boolean; requestId: number; status: string }>;
  /**
   * D-443 (2), D-634 (AGENT-ACT-conversation): the grant owner's own accepted
   * referral conversation, through the same store functions, block check and
   * 30-per-hour sender limit the person's own routes use. Optional so an older
   * caller answers 503 honestly until wired.
   */
  listReferralConversation?: (userId: number, requestId: number) => Promise<Array<{ id: number; body: string; createdAt: Date; isMine: boolean }>>;
  getApprovedReferralProgressStatus?: (userId: number, requestId: number) => Promise<{ status: string; referenceId?: string | null }>;
  sendReferralConversationMessage?: (userId: number, requestId: number, body: string, idempotencyKey: string) => Promise<{ id: number; createdAt: Date; replayed: boolean }>;
  countRecentMessagesBySender?: (userId: number, since: Date) => Promise<number>;
  getBlockedReferralRequestIds?: (userId: number, requestIds: number[]) => Promise<Set<number>>;
  /**
   * D-443 (2), AGENT-ACT-referrer-decision (D-750000): the grant owner's own accept or decline
   * decision on a referral request through the same verified-work-email check, block check and
   * `reviewReferralRequest` / `oneClickReviewReferralRequest` services the person's own review
   * routes call, always on the grant owner's user id; the employment authority, first look,
   * vouch answer, decline reason, rules line, notifications and replay rules stay single-sourced.
   * Optional so an older caller answers 503 until wired.
   */
  referrerDecision?: {
    access: (userId: number) => Promise<unknown>;
    isBlocked: (userId: number, requestId: number) => Promise<boolean>;
    review: (userId: number, input: AgentReferrerReviewInput) => Promise<AgentReferrerDecisionServiceResult>;
    oneClickReview: (userId: number, input: AgentReferrerOneClickReviewInput) => Promise<AgentReferrerDecisionServiceResult>;
  };
  /**
   * D-443 (2), AGENT-ACT-extend-referred-deadline (D-2600000): the grant owner's own one-time
   * extension of the Referred deadline on an accepted referral through the same
   * `extendReferredDeadlineForUser` transaction the person's
   * POST /api/company-referrals/:requestId/extend-referred-deadline route calls, the same
   * verified-work-email check and the same block lookup the sibling agent routes use, always on
   * the grant owner's own user id; the ownership proof, one-per-acceptance guard, deadline check,
   * transition and replay rules stay single-sourced. Optional so an older caller answers 503.
   */
  referrerExtendDeadline?: {
    access: (userId: number) => Promise<unknown>;
    isBlocked: (userId: number, requestId: number) => Promise<boolean>;
    extend: (userId: number, requestId: number, nowMs: number) => Promise<{ extended: boolean; replayed?: boolean }>;
  };
  /**
   * D-443 (2), D-627: the person's own reconfirm transaction
   * (`reconfirmWaitingAsk(userId, requestId)` in server/db.ts), so an agent
   * confirms its held request on the exact same ownership, awaiting-state,
   * idempotency and delivery rules. Optional so older callers fail honestly (503).
   */
  reconfirmRequest?: (userId: number, requestId: number) => Promise<AskReconfirmResponse>;
  /**
   * D-443 (2), D-630 (AGENT-ACT-confirm-referred): the person's own confirm-referred
   * transaction (`confirmReferredBySeekerForUser(userId, requestId, nowMs)` in
   * server/db.ts), so an agent confirms the referral email on the exact same ownership,
   * accepted-state, idempotency, `intro_made` transition, notification and 5-day
   * Referred clock rules. Optional so older callers answer 503 until wired.
   */
  confirmReferredRequest?: (userId: number, requestId: number) => Promise<{ confirmed: boolean; replayed?: boolean }>;
  /**
   * D-443 (2), D-2700000 (AGENT-ACT-referrer-step-back): the person's own step-back
   * transaction (`stepBackFromReferralForUser(userId, requestId, nowMs)` in
   * server/db.ts), so an agent steps back from the grant owner's own accepted
   * referral on the exact same ownership, accepted-state, `stepped_back` reopen,
   * document-grant revocation, rules refund and seeker notice rules. Optional so
   * older callers answer 503 until wired.
   */
  stepBackRequest?: (userId: number, requestId: number) => Promise<{ lapsed: boolean; reason?: string }>;
  /** D-630: defaults to the live REFERRED_DEADLINE_ENABLED rollback switch. */
  referredDeadlineEnabled?: () => boolean;
  /**
   * D-443 (2), D-627: the person's own clarification read
   * (`readPreAcceptQuestion`), scoped to the grant owner; the store keeps every
   * authority and pair rule. Optional so older callers fail honestly (503).
   * D-443 (2), AGENT-ACT-pre-accept-question-ask: a claiming verified referrer
   * reads `can_ask`/the exchange only when the route passes `referrerSessionFresh: true`
   * after the verified work-email access check below.
   */
  readClarification?: (input: { requestId: number; actorUserId: number; referrerSessionFresh?: boolean }) => Promise<PreAcceptQuestionReadStoreResult>;
  /**
   * D-443 (2), AGENT-ACT-pre-accept-question-ask: the person's own clarification ask
   * (`askPreAcceptQuestion({ requestId, actorUserId, input, referrerSessionFresh })`),
   * the same store the claiming referrer's panel calls; the store keeps every claim,
   * claimEventId, deadline, one-question and idempotency rule. Optional (503).
   */
  askClarification?: (input: { requestId: number; actorUserId: number; input: PreAcceptQuestionAsk; referrerSessionFresh?: boolean }) => Promise<PreAcceptQuestionMutationStoreResult>;
  /**
   * D-443 (2), AGENT-ACT-pre-accept-question-ask: the same verified-work-email
   * access check the sibling referrer routes use (`getVerifiedWorkEmailAccess` +
   * `referrerAccessUnverified`), always on the grant owner's user id. Optional
   * so an older caller keeps the closed read and answers the ask 503.
   */
  clarificationAccess?: (userId: number) => Promise<unknown>;
  /**
   * D-443 (2), D-627: the person's own clarification reply
   * (`replyPreAcceptQuestion({ requestId, actorUserId, input })`); the store
   * keeps the claim deadline, one-reply and idempotency rules. Optional (503).
   */
  replyClarification?: (input: { requestId: number; actorUserId: number; input: PreAcceptQuestionReply }) => Promise<PreAcceptQuestionMutationStoreResult>;
  /** D-627: defaults to the live PRE_ACCEPT_QUESTION_ENABLED rollback switch. */
  clarificationEnabled?: () => boolean;
  /**
   * D-443 (2), D-629 (AGENT-ACT-interests): the same "Interested in you" inbox,
   * banded quote and store `decide` the person's open-referral routes use, always
   * scoped by the grant owner's user id. Optional so an older caller answers 503
   * until wired; `enabled` defaults to OPEN_TO_REFERRALS_ENABLED.
   */
  openReferralInterests?: {
    enabled?: () => boolean;
    inbox: (userId: number) => Promise<OpenReferralSeekerInbox>;
    quote: (userId: number, catalogJobId: number) => Promise<BandedAskQuote>;
    decide: (userId: number, interestRef: string, input: OpenReferralDecisionInput) => Promise<OpenReferralDecisionResult>;
  };
  /**
   * D-443 (2), D-640 (AGENT-ACT-job-alerts): the person's own saved job-search
   * store (`getSeekerJobAlertsStore()`), scoped by the grant owner's user id.
   * Optional so an older caller answers 503 until wired; `enabled` defaults to
   * ALERTS_DIGEST_ENABLED.
   */
  jobAlerts?: {
    enabled?: () => boolean;
    list: (userId: number) => Promise<SavedJobAlert[]>;
    create: (userId: number, input: unknown) => Promise<{ alert: SavedJobAlert; replayed: boolean }>;
    setPaused: (userId: number, alertId: number, input: unknown) => Promise<SavedJobAlert>;
    remove: (userId: number, alertId: number) => Promise<{ deleted: true; id: number }>;
  };
  /**
   * D-443 (2), D-734 (AGENT-ACT-company-alerts): the person's own watched-company
   * alert store (`listSeekerAlerts`, `createSeekerAlert`, `setSeekerAlertPaused`,
   * `deleteSeekerAlert`), scoped by the grant owner's user id. Domain validation,
   * the plan cap, the unique (user, domain) watch and ownership stay in that store.
   * Optional so an older caller answers 503 until wired.
   */
  companyAlerts?: {
    list: (userId: number) => Promise<unknown[]>;
    create: (userId: number, input: { companyDomain?: unknown }) => Promise<unknown>;
    setPaused: (userId: number, alertId: number, paused: boolean) => Promise<unknown>;
    remove: (userId: number, alertId: number) => Promise<{ deleted: true; id: number }>;
  };
  /**
   * D-443 (2), D-61000 (AGENT-ACT-seeker-radar): the grant owner's own composed
   * radar (`loadSeekerRadarFromDb` in server/seekerRadarRoutes.ts), the same loader,
   * query schema, clamp, caps and coverage rules the person's signed-in /radar home
   * uses, always on the grant owner's user id. Optional so an older caller answers 503.
   */
  seekerRadar?: {
    load: (input: { userId: number; since: string; nowMs: number }) => Promise<SeekerRadar>;
  };
  /**
   * D-443 (2), D-836 (AGENT-ACT-saved-roles): the person's own saved-roles store
   * (`listSavedRoles`, `setSavedRole`), always on the grant owner's user id.
   * Optional so an older caller answers 503 until wired.
   */
  savedRoles?: {
    list: (userId: number) => Promise<unknown[]>;
    set: (userId: number, jobId: number, saved: boolean) => Promise<{ saved: boolean }>;
  };
  /**
   * D-443 (2), D-725 (AGENT-ACT-share-link): the person's own waiting-request
   * share-link store (`preview`, `metadata`, `create`, `revoke`), always on the
   * grant owner's user id. Optional so an older caller answers 503 until wired;
   * `enabled` defaults to REQUEST_SHARING_ENABLED.
   */
  shareLinks?: {
    enabled?: () => boolean;
    access?: (userId: number) => Promise<unknown>;
    resolve?: (input: { userId: number; token: string }) => Promise<RequestShareResolveOutcome>;
    preview: (input: { userId: number; requestId: number }) => Promise<RequestSharePreview>;
    metadata: (input: { userId: number; requestId: number }) => Promise<RequestShareOwnerMetadata>;
    create: (input: { userId: number; requestId: number; operationId: string; publicationDigest: string }) => Promise<RequestShareCreateResponse>;
    revoke: (input: { userId: number; requestId: number }) => Promise<{ revoked: boolean }>;
  };
  /**
   * D-443 (2), D-895 (AGENT-ACT-invite-link): the person's own one-time invite-link
   * store (`createAskInvite`, `revokeAskInvite` in server/askInvites.ts), always on
   * the grant owner's user id. Optional so an older caller answers 503 until wired;
   * `enabled` defaults to byorLinkEnabled().
   */
  inviteLinks?: {
    enabled?: () => boolean;
    create: (userId: number, requestId: number) => Promise<{ id: number; token: string; createdAt: Date; expiresAt: Date }>;
    revoke: (userId: number, requestId: number) => Promise<{ revoked: boolean; linkId: number | null }>;
  };
  /**
   * D-443 (2), D-5200000 (AGENT-ACT-ask-invite-claim): claiming a one-time direct referral invite
   * link (`/r/:token`) through the same `claimAskInvite` store the person's
   * `POST /api/ask-invites/:token/claim` route uses, always on the grant owner's user id. Optional
   * so an older caller answers 503 until wired.
   */
  askInviteClaim?: {
    claim: (userId: number, token: string) => Promise<AgentAskInviteClaimResponse>;
  };
  /**
   * D-443 (2), AGENT-ACT-referral-share-card: the person's own referral win
   * share-card store (`getOrCreateReferralShareCard`, `getReferralShareCardState`,
   * `revokeReferralShareCard` in server/db.ts), always on the grant owner's user
   * id. Optional so an older caller answers 503 until wired.
   */
  shareCards?: {
    getOrCreate: (userId: number, requestId: number) => Promise<{ shareToken: string; companyDomain: string; status: string; isActive: boolean; created: boolean }>;
    state: (userId: number, requestId: number) => Promise<{ active: boolean; shareToken: string | null }>;
    revoke: (userId: number, requestId: number) => Promise<{ revoked: boolean }>;
  };
  /**
   * D-443 (2), D-635 (AGENT-ACT-progress): the person's own progress transaction
   * (`updateReferralProgress(userId, { requestId, status, referenceId })` in
   * server/db.ts), so an agent records the same milestone under the same
   * participant, order and idempotency rules. Optional so older callers answer 503.
   */
  recordProgress?: (userId: number, input: { requestId: number; status: ReferralProgressUpdateStatus; referenceId: string | null }) => Promise<{
    status: string;
    revision: number;
    replayed: boolean;
    changed: boolean;
    jobSeekerId?: number | null;
    companyDomain?: string | null;
    roleTitle?: string | null;
  }>;
  /** D-635: the same block lookup the person's progress route uses; defaults to getBlockedRequestIds. */
  getBlockedRequestIds?: (userId: number, requestIds: number[]) => Promise<Set<number>>;
  /**
   * D-443 (2), AGENT-ACT-outcomes: the person's own outcome read
   * (`readReferralOutcomes({ requestId, actorUserId, referrerSessionFresh })`),
   * so an agent reads the same strict state the person's own route returns.
   * Optional so older callers answer 503 until wired.
   */
  readOutcome?: (input: { requestId: number; actorUserId: number; referrerSessionFresh: boolean }) => Promise<ReferralOutcomeReadStoreResult>;
  /**
   * D-443 (2), AGENT-ACT-outcomes: the person's own outcome write
   * (`writeReferralOutcome({ requestId, actorUserId, input, referrerSessionFresh })`),
   * so an agent reports a private outcome on the same operation/revision rules.
   * Optional so older callers answer 503 until wired.
   */
  writeOutcome?: (input: { requestId: number; actorUserId: number; input: ReferralOutcomeWrite; referrerSessionFresh: boolean }) => Promise<ReferralOutcomeWriteStoreResult>;
  /** AGENT-ACT-outcomes: defaults to the live REFERRAL_OUTCOMES_ENABLED rollback switch. */
  outcomesEnabled?: () => boolean;
  /**
   * D-443 (2), D-722 (AGENT-ACT-blocks): the person's own block list, block, ownership delete
   * and conversation counterpart check (`server/blocksRoutes.ts` defaults), always on the grant
   * owner's user id. Optional so an older caller answers 503 until wired.
   */
  blocks?: {
    list: (userId: number) => Promise<BlockEntry[]>;
    block: (blockerUserId: number, blockedUserId: number, reason: string | null) => Promise<BlockResult>;
    unblock: (blockerUserId: number, blockId: number) => Promise<{ unblocked: true }>;
    findCounterpart: (userId: number, referralRequestId: number) => Promise<{ counterpartUserId: number }>;
  };
  /**
   * D-443 (2), D-1058 (AGENT-ACT-safety-reports): the person's own safety-report list and filing
   * (`listMySafetyReports`, `createSafetyReport` in server/db.ts), always on the grant owner's
   * user id. The six reasons, target ownership, details trim and 20-a-day cap stay single-sourced.
   * Optional so an older caller answers 503 until wired.
   */
  safetyReports?: {
    list: (userId: number) => Promise<Array<{ id: number; reason: string; status: string; urgent: boolean; createdAt: Date }>>;
    create: (userId: number, input: { reason: string; details?: string; referralRequestId?: number; reportedUserId?: number; messageId?: number; urgent?: boolean }) => Promise<{ id: number; reference: string; urgent: boolean }>;
  };
  /**
   * D-443 (2), D-1318 (AGENT-ACT-referral-calls): the grant owner's own referral calls through the
   * same no-show service, policy and store the person's /api/referrals/:id/calls routes call
   * (`server/noShowService.ts`, `createNoShowStore`), always on the grant owner's own seeker-side
   * request (an agent never acts as a referrer). Optional so an older caller answers 503 until wired.
   */
  referralCalls?: {
    /** Defaults to the live NO_SHOW_BAN_ENABLED switch when the dep does not answer it. */
    enabled?: () => boolean;
    /** Null when the request is unknown, another person's or one where the grant owner is the referrer. */
    list: (userId: number, requestId: number) => Promise<{ calls: Array<{ id: number; startsAt: string; minutes: number; status: string; proposedByUserId: number; seekerAttendance: string; referrerAttendance: string }> } | null>;
    propose: (userId: number, input: { referralRequestId: number; startsAt: Date; minutes: number }) => Promise<ReferralCallResult<{ callId: number; replayed: boolean }>>;
    respond: (userId: number, input: { callId: number; accept: boolean }) => Promise<ReferralCallResult<{ status: string }>>;
    attendance: (userId: number, input: { callId: number; attended: boolean }) => Promise<ReferralCallResult<{ attendance: string }>>;
    fileNoShow: (userId: number, input: { referralRequestId: number; callId: number; reporterWasThere: boolean; details?: string | null }) => Promise<ReferralCallResult<{ reportId: number; reference: string; suspended: boolean }>>;
  };
  /**
   * D-443 (2), D-930 (AGENT-ACT-talent-hides): the person's own hidden companies for anonymous
   * employer talent discovery (`listSeekerTalentHides`, `addSeekerTalentHide`,
   * `removeSeekerTalentHide` in server/db.ts), always on the grant owner's user id. Directory
   * resolution, duplicate no-op, employer revocation and ownership stay single-sourced.
   * Optional so an older caller answers 503 until wired.
   */
  talentHides?: {
    list: (userId: number) => Promise<Array<{ id: number; companyId: number | null; companyName: string; companyDomain: string | null; createdAt: Date }>>;
    add: (userId: number, input: { companyId?: number | null; companyName?: string | null; companyDomain?: string | null }) => Promise<{ id: number; companyId: number | null; companyName: string; companyDomain: string | null; created: boolean }>;
    remove: (userId: number, hideId: number) => Promise<{ removed: boolean }>;
  };
  /**
   * D-443 (2), D-1953 (AGENT-ACT-talent-consent): the person's own employer talent-discovery
   * consent state, access history, opt-in, opt-out and one-employer revocation
   * (`getTalentConsentState`, `listTalentAccessHistory`, `grantTalentDiscoveryConsent`,
   * `revokeTalentDiscoveryConsent`, `revokeTalentEmployerAccess` in server/db.ts), always on the
   * grant owner's user id. The consent rules, policy version, fields, history and revocations stay
   * single-sourced. Optional so an older caller answers 503 until wired.
   */
  talentConsent?: {
    state: (userId: number) => Promise<{
      policyVersion: string; availableFields: string[]; audience: string; purpose: string; retentionDays: number; contactFlow: string;
      paidUnlockInvolved: boolean; unlockCreditCost: number; unlockDays: number; active: boolean; selectedFields: string[];
      history: Array<{ id: number; policyVersion: string; disclosedFields: string; source: string; grantedAt: Date | null; revokedAt: Date | null; revocationReason: string | null }>;
      hides: Array<{ id: number; companyId: number | null; companyName: string; companyDomain: string | null; createdAt: Date }>;
    }>;
    accessHistory: (userId: number) => Promise<Array<{
      id: number; employerUserId: number; employerCompanyName: string; consentPolicyVersion: string; disclosedFields: string;
      unlockedAt: Date; expiresAt: Date; revokedAt: Date | null; revocationReason: string | null;
    }>>;
    grant: (userId: number, input: { policyVersion: string; disclosedFields: string[]; source: string }) => Promise<{ active: boolean; consentId: number; disclosedFields: string[] }>;
    revoke: (userId: number, reason?: string) => Promise<{ active: boolean }>;
    revokeEmployer: (userId: number, employerUserId: number) => Promise<{ revoked: boolean }>;
  };
  /** SKIPPY-6: one in-app notice, plus at most one email a day with a direct link (D-060). */
  notifySendRequest: (input: { userId: number; agentName: string; approvalId: number; companyName: string; cost: number; origin: string }) => Promise<void>;
  /** Optional override for testing auto-send approval execution. Defaults to decideAssistantApprovalWithAgentSend. */
  decideApproval?: typeof decideAssistantApprovalWithAgentSend;
  /** AGENT-PAY-backend: payment grant settings and checkout-intent preparation. Defaults to the real DB-backed module. */
  agentPayments?: AgentPaymentRouteDeps;
  /**
   * D-443 (2), D-764 (AGENT-ACT-profile): the person's own profile, setup and
   * work-item functions (`server/db.ts`, `server/seekerSetup.ts`), so an agent reads
   * and changes the same rows under the same validation, handle uniqueness,
   * visibility, open-to ceiling, showcase limit and ownership rules. Optional so
   * an older caller answers 503 until wired.
   */
  profile?: {
    get: typeof getMyProfile;
    update: typeof updateMyProfile;
    getSetup: typeof getSeekerSetup;
    updateSetup: typeof updateSeekerSetup;
    listItems: typeof listMyWorkItems;
    createItem: typeof createWorkItem;
    updateItem: typeof updateWorkItem;
    deleteItem: typeof deleteWorkItem;
  };
  /**
   * D-443 (2), D-774 (AGENT-ACT-data-export): the person's own personal-data
   * export store (`server/dataExport.ts`), always on the grant owner's user id;
   * the 24-hour cooldown, active-key single row, 7-day availability, 10 MB cap
   * and owner scope stay single-sourced. Optional so an older caller answers 503.
   */
  dataExport?: {
    latest: (userId: number) => Promise<ExportSummary | null>;
    request: (userId: number) => Promise<RequestExportResult>;
    file: (userId: number, id: number) => Promise<{ data: Buffer; fileName: string } | null>;
  };
  /**
   * D-443 (2), AGENT-ACT-privacy-requests: the person's own privacy-requests list
   * (`listMyPrivacyRequests` in `server/db.ts`), always on the grant owner's user id;
   * the same rows the person's GET /api/privacy/requests answers. Read-only: account
   * deletion stays person-only (D-774). Optional so an older caller answers 503.
   */
  privacyRequests?: {
    list: typeof listMyPrivacyRequests;
  };
  /**
   * D-443 (2), D-846 (AGENT-ACT-resume-upload): the person's own private resume
   * upload pipeline (`preparePrivateDocument` + `storagePut` +
   * `createReferralAttachment`), always on the grant owner's user id; the five
   * allowed types, 10 MB cap, signature/active-content checks and private prefix
   * stay single-sourced. Optional so an older caller answers 503 until wired.
   */
  uploadResume?: (userId: number, input: { fileName: string; mimeType: string; buffer: Buffer }) => Promise<{ id: number; fileName: string; mimeType: string; fileSize: number }>;
  /**
   * D-443 (2), D-995 (AGENT-ACT-resume-clear): the person's own draft-resume cleanup
   * (`clearUnattachedResumeUploads`), always on the grant owner's user id; the same
   * unattached-only delete, saved-profile-resume exclusion and idempotent 0 on replay
   * stay single-sourced. Optional so an older caller answers 503 until wired.
   */
  clearResumes?: (userId: number) => Promise<{ cleared: number }>;
  /**
   * D-443 (2), D-1321 (AGENT-ACT-resume-remove): the owner-scoped resumes attached to the
   * grant owner's own referral request (`listOwnedReferralRequestResumes returns null for a
   * foreign or unknown request`) and the person's own removal semantics
   * (`removeOwnedReferralRequestAttachment` + stored-object delete + `document.removed`
   * activity, ASK-resume-remove D-1263), always on the grant owner's user id. Optional so
   * an older caller answers 503 temporarily_unavailable until wired.
   */
  requestResumes?: {
    list: (userId: number, requestId: number) => Promise<Array<{ id: number; fileName: string; createdAt: Date }> | null>;
    remove: (userId: number, requestId: number, attachmentId: number) => Promise<{ removed: true } | undefined>;
  };
  /**
   * D-443 (2), AGENT-ACT-document-download (D-13000000000000000000): the grant owner's own readable referral document,
   * through the same `getAccessibleReferralAttachment` access check (owner, or accepted referrer while document access
   * is active), block rule, document validation and storage readers the person's GET /api/documents/:attachmentId
   * route uses, always on the grant owner's own user id. Optional so an older caller answers 503.
   */
  documents?: {
    getAccessible: (userId: number, attachmentId: number) => Promise<AgentAccessibleDocument | undefined>;
    blockedRequestIds: (userId: number, requestIds: number[]) => Promise<Set<number>>;
    storageGetBytes?: (key: string) => Promise<Buffer | Uint8Array | undefined>;
    storageGetSignedUrl: (key: string) => Promise<string>;
  };
  /**
   * D-443 (2), AGENT-ACT-resume-autofill: the person's own resume-based profile and
   * reason suggestions (`runResumeAutofill`), always on the grant owner's user id; the
   * same owned-PDF checks, deterministic derive and shared durable 20/hour per-person
   * budget stay single-sourced. Optional so an older caller answers 503 until wired.
   */
  resumeAutofill?: (userId: number, attachmentId: number) => Promise<ResumeAutofillRunResult>;
  /** D-443 (2), AGENT-ACT-resume-autofill: the autofill switch; off answers 404 before key work. */
  resumeAutofillEnabled?: () => boolean;
  /**
   * D-443 (2), AGENT-ACT-smart-pitch: the person's own resume-grounded starting draft
   * (`getOwnedResumeAttachmentForPitch` + signed PDF URL + `draftSmartReferralPitch`),
   * always on the grant owner's user id; the same ownership check, AI path, durable cap
   * and deterministic fallback stay single-sourced. Optional so an older caller answers
   * 503 until wired.
   */
  smartPitch?: (userId: number, input: { attachmentId: number; targetRoleUrl: string; companyDomain?: string }) => Promise<{ draft: string; pdfUsed: boolean }>;
  /** D-49000: the person's own shaped pitch-card prefill, through the same profile loader. */
  pitchCard?: { read: (userId: number) => Promise<PitchCardPrefill> };
  /**
   * D-443 (2), AGENT-ACT-reasons-coach: the person's own reasons coach (`createReasonsCoachService`),
   * always admitted and called with the grant owner's account id, so the same durable free-only
   * budget stop (D-426), per-person and global daily caps, HMAC'd replay keys, one-shot capability
   * and output guard stay single-sourced. `admit` already answers `unavailable` while the coach
   * switch is off. Optional so an older caller answers 503 until wired.
   */
  reasonsCoach?: {
    ready(): boolean;
    admit(attempt: { accountId: number; key: string; input: ReasonsCoachInput }): Promise<ReasonsCoachBudgetAdmission>;
    call(request: { capability: ReasonsCoachCapability; accountId: number; input: ReasonsCoachInput }): Promise<ReasonsCoachCallResult>;
  };
  /**
   * D-443 (2), D-1223 (AGENT-ACT-ask-draft): the person's own saved ask draft store
   * (`getAskDraft`, `saveAskDraft`, `deleteAskDraft` in server/askDrafts.ts), always on the grant
   * owner's user id, so the one-draft-per-account upsert and the idempotent delete stay
   * single-sourced. Optional so an older caller answers 503 until wired.
   */
  askDraft?: {
    get(userId: number): Promise<AskDraft | null>;
    save(userId: number, input: AskDraftInput): Promise<AskDraft>;
    clear(userId: number): Promise<void>;
  };
  /**
   * D-443 (2), D-1346 (AGENT-ACT-skippy): the person's own Skippy assistant surface
   * (`createSkippieSurface` in server/skippieSeekerRoutes.ts), the same session map, daily caps,
   * state machine, audit events and ask-creation path the person's /api/skippie/* routes use,
   * always on the grant owner's user id; `enabled` mirrors SKIPPIE_SEEKER_ENABLED and `allowed`
   * mirrors skippieSeekerAllowed. Optional so an older caller answers 503 until wired.
   */
  skippie?: {
    enabled: () => boolean;
    allowed: (userId: number) => boolean;
    stateOf: (userId: number) => Promise<SkippieSurfaceState>;
    turnOf: (req: Request, userId: number, body: unknown) => Promise<SkippieTurnOutcome>;
  };
  /**
   * D-443 (2), D-847 (AGENT-ACT-circles): the person's own Trusted Referral
   * Circles store (`createReferralCircleStore`), always on the grant owner's user
   * id; ownership, the 500-member cap, idempotent replay, invite rotation and the
   * viewer-scoped k=3 aggregates stay single-sourced. Optional so an older caller
   * answers 503 until wired; `enabled` defaults to REFERRAL_CIRCLES_ENABLED.
   */
  circles?: {
    enabled?: () => boolean;
    summaries: (userId: number) => Promise<ReferralCircleSummariesResult>;
    create: (userId: number, input: unknown) => Promise<ReferralCircleCreateResult>;
    join: (userId: number, input: unknown) => Promise<ReferralCircleJoinResult>;
    revokeInvite: (userId: number, input: unknown) => Promise<ReferralCircleRevokeResult>;
    leave: (userId: number, input: unknown) => Promise<ReferralCircleLeaveResult>;
  };
  /**
   * D-443 (2), D-863 (AGENT-ACT-ats-consent): the person's own ATS submission
   * consent through the same ATS employer submit service the person's
   * /api/company-referrals/:requestId/ats-consent routes call, always on the grant
   * owner's user id; owner scope, field availability, digest idempotency and the
   * consent state machine stay single-sourced. Optional so an older caller answers
   * 503 until wired; `enabled` defaults to ATS_EMPLOYER_SUBMIT_ENABLED.
   */
  atsConsent?: {
    enabled?: () => boolean;
    get: (userId: number, requestId: number) => Promise<AtsSeekerConsentView>;
    approve: (userId: number, requestId: number, input: { approvedFields: string[] }) => Promise<AtsSeekerConsentView>;
    withdraw: (userId: number, requestId: number) => Promise<AtsSeekerConsentView>;
  };
  /**
   * D-443 (2), AGENT-ACT-ats-proof: the person's own ATS receipt proof through
   * the same receipt service the person's /api/company-referrals/:requestId/ats-proof
   * routes call, always on the grant owner's user id; owner scope, block check,
   * accepted-request rule, verifier, digest uniqueness and four-field record stay
   * single-sourced. Optional so an older caller answers 503 until wired;
   * `enabled` defaults to ATS_RECEIPT_PROOF_ENABLED.
   */
  atsProof?: {
    enabled?: () => boolean;
    status: (userId: number, requestId: number) => Promise<AtsReferralProofStatus>;
    upload: (userId: number, requestId: number, bytes: Uint8Array) => Promise<AtsProofUploadResult>;
  };
  /**
   * D-443 (2), D-710000 / AGENT-ACT-referrer-ats-send: the grant owner's own ATS
   * referral submit status and send through the same `getReferrerSubmitState` and
   * `sendReferral` services the person's GET/POST /api/company-referrals/:requestId/ats-submit
   * routes call, always on the grant owner's own user id; owning-referrer scope,
   * suspended account, block pair, verified work-email match, the closed truth label
   * and the send rules, lease and replay stay single-sourced.
   * Optional so an older caller answers 503 until wired; `enabled` defaults to
   * ATS_EMPLOYER_SUBMIT_ENABLED.
   */
  referrerAtsSubmit?: {
    enabled?: () => boolean;
    access: (userId: number) => Promise<unknown>;
    get: (userId: number, requestId: number) => Promise<AtsReferrerSubmitView>;
    send: (userId: number, requestId: number) => Promise<AtsSubmissionReceiptView>;
  };
  /**
   * D-443 (2), D-858 (AGENT-ACT-vouch-evidence): the person's own verified past
   * employers store (`createVouchEvidenceStore`), always on the grant owner's user
   * id; the code TTL, attempt lock, 5-employer cap, domain-only storage and owner
   * scope stay single-sourced. The same deliverable-domain check, three rate limits
   * and code email the person's own Settings -> Verified employers routes use.
   * Optional so an older caller answers 503 until wired; `enabled` defaults to
   * VOUCH_EVIDENCE_ENABLED.
   */
  vouchEvidence?: {
    enabled?: () => boolean;
    list: (userId: number) => Promise<Array<{ id: number; companyName: string; emailDomain: string; verifiedAt: string }>>;
    createCode: (userId: number, input: { companyName: string; email: string }) => Promise<{ verificationId: string }>;
    verifyCode: (userId: number, input: { verificationId: string; code: string }) => Promise<{ id: number; companyName: string; emailDomain: string; verifiedAt: string }>;
    remove: (userId: number, employerId: number) => Promise<void>;
    /**
     * D-443 (2), AGENT-ACT-request-evidence (D-640000): the same `getVouchEvidence` service the person's
     * GET /api/company-referrals/:requestId/evidence route reads, always on the grant owner's own user id;
     * the existing claimed-detail / unclaimed-preview loaders decide whether the grant owner may see the
     * request. Optional so an older caller answers 503.
     */
    evidence?: (userId: number, requestId: number) => Promise<VouchEvidenceResponse | null>;
  };
  /**
   * D-443 (2), AGENT-ACT-verified-history: the grant owner's own verified work history and its
   * share link, through the same `createVerifiedHistoryStore` and `shared/verifiedHistory.ts`
   * contracts the person's `/api/verified-history/*` routes use, always on the grant owner's
   * user id; the entries, share state, expiry, token and owner rules stay single-sourced.
   * `me` answers the owner's `{ entries, share }` view or null when the account is unavailable;
   * `share` creates or keeps the one active link (no verified entries is answered as
   * `no_verified_history`) and `revoke` revokes it at once, both answering the same view or
   * the typed refusal the person's own route answers. Optional so an older caller answers 503.
   */
  verifiedHistory?: {
    me: (userId: number) => Promise<VerifiedHistoryMe | null>;
    share: (userId: number, expiresInDays: VerifiedHistoryExpiryDays) => Promise<VerifiedHistoryShareResult>;
    revoke: (userId: number) => Promise<VerifiedHistoryShareResult>;
  };
  /**
   * D-443 (2), AGENT-ACT-impact-card (D-9400): the grant owner's own aggregate impact card,
   * through the same `loadImpactCard` and `impactCardEnabled()` switch the person's own
   * `/api/referrer/impact-card` route uses, always on the grant owner's user id. Optional so an
   * older caller answers 503.
   */
  impactCard?: {
    load: (userId: number) => Promise<ImpactCardPayload>;
    enabled: () => boolean;
  };
  /**
   * D-443 (2), AGENT-ACT-referrer-record (D-300000): the grant owner's own private referral record,
   * through the same `getReferrerRecord` loader and strict `referrerRecordResponseSchema` the
   * person's own `/api/referrer/record` route and `/referrer/impact` page use, always on the grant
   * owner's own user id. Optional so an older caller answers 503.
   */
  referrerRecord?: {
    load: (userId: number) => Promise<ReferrerRecordResponse>;
  };
  /**
   * D-443 (2), AGENT-ACT-referrer-continuity: the grant owner's own D-057 referral continuity record
   * and one owned continuity operation, through the same `readContinuityState` and strict
   * `continuityStateSchema` / `continuityOperationResponseSchema` the person's
   * `/api/account/referrer-continuity` routes use, always on the grant owner's own user id. Read-only:
   * all writes (personal-login linking, employment change, gap, cancel) stay person-only. Optional
   * so an older caller answers 503.
   */
  referrerContinuity?: {
    enabled?: () => boolean;
    readState: (userId: number) => Promise<ContinuityState>;
    readOperation: (userId: number, operationId: string) => Promise<ContinuityOperationResponse | null>;
  };
  /**
   * D-443 (2), AGENT-ACT-referrer-slack-webhook (D-430000): the grant owner's own referrer Slack
   * review-alert delivery, through the same verified work email check, store functions,
   * `isValidSlackIncomingWebhookUrl` validator and encryption the person's own
   * `/api/referrer/slack-webhook` routes use, always on the grant owner's own id. Optional so an
   * older caller answers 503.
   */
  referrerSlackWebhook?: {
    access: (userId: number) => Promise<unknown>;
    status: (userId: number) => Promise<{ connected: boolean; active: boolean; updatedAt?: Date }>;
    connect: (userId: number, webhookUrl: string) => Promise<{ connected: true }>;
    disconnect: (userId: number) => Promise<{ deactivated: boolean }>;
  };
  /**
   * D-443 (2), AGENT-ACT-referrer-thank-yous (D-410000): the grant owner's own private thank-you
   * wall, through the same verified-work-email check, `listReferrerThankYous` store and
   * `referrerThankYouWallSchema` the person's GET /api/referrer/thank-yous route and
   * `/referrer-home` "Thank-you notes" card use, always on the grant owner's own user id; null
   * when the person has no verified work email. Optional so an older caller answers 503.
   */
  referrerThankYous?: {
    load: (userId: number) => Promise<ReferrerThankYouWall | null>;
  };
  /**
   * D-443 (2), AGENT-ACT-prep-note (D-700000): the grant owner's own optional interview prep
   * note on an accepted referral request, through the same `loadInsiderPrepNoteStore` store,
   * strict `insiderPrepNote*Schema` contracts and `INSIDER_PREP_NOTE_ENABLED` switch the
   * person's GET/POST /api/company-referrals/:requestId/prep-note routes use, always on the
   * grant owner's own user id; the same verified-work-email check as `referrerThankYous`.
   * Any live grant reads; the `send` scope sends. Optional so an older caller answers 503.
   */
  prepNote?: {
    access: (userId: number) => Promise<{ workEmailDomain: string; reverifyRequired: boolean } | undefined>;
    enabled: () => boolean;
    store: () => Promise<InsiderPrepNoteStore | null>;
  };
  /**
   * D-443 (2), AGENT-ACT-referrer-bonus-tracker (D-310000): the grant owner's own private referral
   * tracker and their employer's published referral bonus, through the same `loadReferrerBonusTracker`
   * reader, `BONUS_PAGES_ENABLED` switch and strict `referrerBonusTrackerResponseSchema` the person's
   * own `/api/referrer/bonus-tracker` route uses, always on the grant owner's own user id. Optional so
   * an older caller answers 503.
   */
  referrerBonusTracker?: {
    load: (userId: number) => Promise<ReferrerBonusTrackerLoadResult>;
    enabled: () => boolean;
  };
  /**
   * D-443 (2), D-9965 (AGENT-ACT-both-roles-prompt): the grant owner's own first-request
   * "Where do you work now?" offer and its durable dismissal, through the same
   * `readBothRolesPrompt` / `dismissBothRolesPromptForUser` helpers, `BOTH_ROLES_PROMPT`
   * switch and default store the person's /api/account/both-roles-prompt* routes use,
   * always on the grant owner's user id. Optional so an older caller answers 503 until wired.
   */
  bothRolesPrompt?: {
    enabled: () => boolean;
    store: () => Promise<BothRolesPromptStore | null>;
  };
  /**
   * D-443 (2), AGENT-ACT-wall-link (D-5000): the grant owner's own public referrals link, through
   * the same `createWallReferrerLinkSettings` helper and `shared/wallReferrerLink.ts` contracts the
   * person's `/api/wall/referrer-link*` routes use, always on the grant owner's user id; each
   * method answers null when the person has no verified work email. Optional so an older caller
   * answers 503.
   */
  wallLink?: {
    read: (userId: number) => Promise<WallReferrerLinkManage | null>;
    save: (userId: number, input: WallReferrerLinkUpdate) => Promise<WallReferrerLinkManage | null>;
    revoke: (userId: number) => Promise<WallReferrerLinkManage | null>;
  };
  /**
   * D-443 (2), AGENT-ACT-referral-drives (D-87000): the referral-drive store and
   * REFERRAL_DRIVES_ENABLED switch the person's `/api/drives*` routes use
   * (`server/referralDrivesStore.ts` / `shared/referralDrives.ts`), on the grant owner's user id;
   * the verified work email and company-employee check, attestation, idempotency and close rules
   * stay single-sourced in the store. Optional so an older caller answers 503.
   */
  referralDrives?: {
    enabled: () => boolean;
    listPublic: (now: Date) => Promise<PublicReferralDrive[]>;
    readPublic: (slug: string, now: Date) => Promise<PublicReferralDrive | null>;
    publish: (userId: number, input: ReferralDriveCreate, now: Date) => Promise<ReferralDrivePublishResult>;
    joinCoHost: (userId: number, slug: string, now: Date) => Promise<ReferralDriveJoinResult>;
    close: (userId: number, slug: string, now: Date, role?: string | null) => Promise<ReferralDriveCloseResult>;
  };
  /**
   * D-443 (2), AGENT-ACT-referral-link (D-80001): the grant owner's own personal referral link
   * (`/fast/<code>` and `/refer/<company>/<alias>`), through the same four store functions
   * (`getOrCreateReferrerFastTrackLink`, `setReferrerScreenName`, `deactivateReferrerFastTrackLink`,
   * `resumeReferrerFastTrackLink`), verified-company-email gate, screen-name rules and
   * `REQUEST_INBOX_LINK_ENABLED` switch the person's `/api/referrer-fast-track/me*` routes use,
   * always on the grant owner's user id. The store's verified-company-email check throws its own
   * sentence (the route answers 403 with it). Optional so an older caller answers 503.
   */
  referralLink?: {
    read: (userId: number) => Promise<{ linkCode: string; vanityAlias: string; companyDomain: string; isActive: boolean }>;
    setScreenName: (userId: number, input: { screenName: string }) => Promise<{ vanityAlias: string; renamed: boolean }>;
    pause: (userId: number) => Promise<{ deactivated: boolean }>;
    resume: (userId: number) => Promise<{ linkCode: string; vanityAlias: string; companyDomain: string; isActive: boolean; resumed: boolean }>;
  };
  /**
   * D-443 (2), AGENT-ACT-own-employer-domains (D-121000): the grant owner's own verified employer
   * domains through the same `loadOwnEmployerDomains` loader and `drizzleOwnEmployerStore` reads
   * the person's `/api/account/own-employer-domains` route uses, always on the grant owner's user
   * id. `read` answers null when the store is unavailable and `enabled` is the warm-path switch.
   * Optional so an older caller answers 503.
   */
  ownEmployerDomains?: {
    enabled: () => boolean;
    read: (userId: number) => Promise<string[] | null>;
  };
  /**
   * D-443 (2), AGENT-ACT-giving-card (D-95000): the grant owner's own giving-card settings, card
   * counts and share URL through the same `createGivingCardStore` and `shared/givingCard.ts`
   * contracts the person's `/api/giving-card/me` routes use, always on the grant owner's user id.
   * `owner` and `save` answer `givingCardOwnerResponseSchema`, or null when the person's work
   * email is not verified. AGENT-ACT-giving-card-request (D-675000): `request` answers the
   * referrer's beside-name card (`givingCardPublicResponseSchema`) for the grant owner's own
   * post-approval request when the referrer opted in, or null otherwise. Optional so an older
   * caller answers 503.
   */
  givingCard?: {
    owner: (userId: number, origin: string) => Promise<GivingCardOwnerResponse | null>;
    save: (userId: number, settings: GivingCardSettings, origin: string) => Promise<GivingCardOwnerResponse | null>;
    request?: (viewerUserId: number, requestId: number) => Promise<GivingCardPublicResponse | null>;
  };
  /**
   * D-443 (2), D-867 (AGENT-ACT-dms): the person's own direct-message store and
   * gates (`server/dmRoutes.ts` / `server/db.ts`), always on the grant owner's
   * user id; the referrer gate, mutual-follow gate, refusal limit, 30-per-hour
   * sender limit, idempotent replay and money-request flag stay single-sourced.
   * Optional so an older caller answers 503 until wired.
   */
  dms?: {
    listThreads: (userId: number) => Promise<DmThreadSummary[]>;
    thread: (userId: number, counterpartUserId: number) => Promise<{ counterpartUserId: number; counterpartLabel: string; messages: DmThreadMessage[] } | undefined>;
    send: (userId: number, counterpartUserId: number, body: string, idempotencyKey: string) => Promise<{ id: number; replayed: boolean }>;
    threadExists: (userId: number, counterpartUserId: number) => Promise<boolean>;
    recipientExists: (userId: number) => Promise<boolean>;
    mutualFollow: (userA: number, userB: number) => Promise<boolean>;
    referrerGate: (senderUserId: number, recipientUserId: number) => Promise<ReferrerDmGate>;
    recentRefusals: (senderUserId: number) => Promise<number>;
  };
  /**
   * D-443 (2), D-6501 (AGENT-ACT-follow): the person's own follow graph
   * (`followUser`, `unfollowUser`, `followState` in server/db.ts), always on the
   * grant owner's user id; the idempotent follow/unfollow writes, target
   * existence check and the six-field state the person's own
   * /api/users/:userId/follow-state route returns stay single-sourced. Optional
   * so an older caller answers 503 until wired.
   */
  follow?: {
    userExists: (userId: number) => Promise<boolean>;
    state: (viewerUserId: number, targetUserId: number) => Promise<FollowSummary>;
    follow: (followerUserId: number, targetUserId: number) => Promise<void>;
    unfollow: (followerUserId: number, targetUserId: number) => Promise<void>;
  };
  /**
   * D-443 (2), D-869 (AGENT-ACT-alert-channels): the person's own alert-channel
   * store (`getAlertChannelsStore()`), always on the grant owner's user id; the
   * webhook validation, encryption, one-destination-per-person, destination-taken
   * and masked-hint rules stay single-sourced. Optional so an older caller answers
   * 503 until wired; `enabled` defaults to ALERTS_CHANNELS_ENABLED.
   */
  alertChannels?: {
    enabled?: () => boolean;
    status: (userId: number) => Promise<AlertChannelStatusResponse>;
    connect: (userId: number, channel: "slack" | "teams", input: unknown) => Promise<AlertChannelMutation>;
    disconnect: (userId: number) => Promise<AlertChannelStatusResponse>;
  };
  /**
   * D-443 (2), AGENT-ACT-landed-journey (D-885): the person's own landed
   * thank-you store (`recordLandedJourney`), always on the grant owner's user
   * id; ownership, hired-only, 600-character, wall and deliver-once rules stay
   * single-sourced. Optional so an older caller answers 503 until wired.
   */
  landedJourney?: {
    record: (userId: number, input: LandedJourneyRequest) => Promise<LandedJourneyState>;
  };
  /**
   * D-443 (2), D-874 (AGENT-ACT-company-suggestions): the person's own company-suggestions store
   * (`listMyCompanySuggestions`, `createCompanySuggestion`), always on the grant owner's user id;
   * name, website, role and function validation, repeat replay and the three-a-day cap stay
   * single-sourced. Optional so an older caller answers 503 until wired.
   */
  companySuggestions?: {
    list: (userId: number) => Promise<Array<{
      id: number;
      companyName: string;
      jobFunction: string | null;
      status: string;
      createdAt: Date | string;
    }>>;
    create: (userId: number, input: {
      companyName: string;
      website?: string | null;
      role?: "seeker" | "employee";
      jobFunction?: string | null;
    }) => Promise<{
      id: number;
      companyName: string;
      jobFunction: string | null;
      alreadyRecorded: boolean;
    }>;
  };
  /**
   * D-443 (2), D-900000000 (AGENT-ACT-company-referral-demand): the person's own "Refer me here"
   * company-wish store (`createLazyCompanyReferralDemandStore`), always on the grant owner's user
   * id; the strict input, per-person-and-company idempotent record and the promise sentence stay
   * single-sourced with the person's own /api/company-referral-demand route. Optional so an older
   * caller answers 503 until wired.
   */
  companyReferralDemand?: {
    record: (userId: number, input: { companySlug: string; companyName: string; roleUrl?: string }) => Promise<{ alreadySaved: boolean }>;
  };
  /**
   * D-443 (2), D-1032 (AGENT-ACT-company-claim): the person's own company-claim store and feature
   * gate (`companyClaimEnabled`, `sendCompanyClaimLink`, `confirmCompanyClaim`,
   * `loadCompanyClaimDashboard`), always on the grant owner's user id; the work-email,
   * deliverable-domain, directory, per-user/per-domain/global caps, 10-minute single-use token
   * and aggregate-only projection stay single-sourced with the person's own /api/company-claim
   * routes. Optional so an older caller answers 503 until wired.
   */
  companyClaim?: {
    enabled: () => boolean;
    send: typeof sendCompanyClaimLink;
    confirm: typeof confirmCompanyClaim;
    dashboard: typeof loadCompanyClaimDashboard;
  };
  /**
   * D-443 (2), D-983 (AGENT-ACT-personal-invite): the person's own personal invite link store
   * (`getOrCreatePersonalReferralInvite`), always on the grant owner's user id; the one-time code
   * row, uniqueness and idempotent replay stay single-sourced with the person's own
   * `/api/personal-invites/me` route. Optional so an older caller answers 503 until wired.
   * D-443 (2), D-1580 (AGENT-ACT-personal-invite-claim): `claim` is the same
   * `claimPersonalReferralInvite` store the person's `POST /api/personal-invites/claim` route uses
   * and `verifiedEmail` reads the grant owner's own verified email; optional so an older caller
   * answers 503 until wired.
   */
  personalInvite?: {
    getOrCreate: (userId: number) => Promise<{ inviteCode: string }>;
    claim?: (userId: number, input: { inviteCode: string; verifiedEmail: string }) => Promise<AgentPersonalInviteClaimReward>;
    verifiedEmail?: (userId: number) => Promise<string | null>;
  };
  /**
   * D-443 (2), D-978 (AGENT-ACT-company-bonus-report): the person's own company referral-bonus
   * report store (`defaultReferralBonusStore`), always on the grant owner's user id; the
   * `bonusReportInputSchema`, company-slug rule, unknown/hidden-company 404 and five-a-day cap
   * stay single-sourced. Optional so an older caller answers 503 until wired.
   */
  companyBonusReports?: {
    enabled?: () => boolean;
    report: (userId: number, slug: string, input: BonusReportInput) => Promise<"created" | "limited" | "not_found">;
  };
  /**
   * D-443 (2), D-981 (AGENT-ACT-feedback): the person's own product feedback
   * (`createFeedbackStore().submit` and the screenshot service), always on the
   * grant owner's own account row; the strict submission schema, 20-per-day cap,
   * verified-account vs anonymous choice and idempotent clientRequestId replay
   * stay single-sourced. Optional so an older caller answers 503 until wired;
   * `enabled` defaults to GIVE_FEEDBACK_ENABLED.
   */
  feedback?: {
    enabled?: () => boolean;
    account: (userId: number) => Promise<{ userId: number; canonicalPersonId: number | null; verifiedEmail: string | null } | null>;
    submit: (input: FeedbackSubmission, actor: FeedbackActor, now: Date) => Promise<FeedbackSubmissionResult>;
    screenshots?: FeedbackScreenshotService | null;
  };
  /**
   * D-443 (2), D-904 (AGENT-ACT-credits): the grant owner's own job-seeker referral balance and
   * credit history through the same wallet (`getTokenWallet`, fail-open `getOpenAskSlots`) and
   * ledger (`listCreditLedger`) the person's `/api/credits/summary` and `/api/credits/ledger`
   * routes call, always fixed to `job_seeker` and the grant owner's user id. Optional so an older
   * caller answers 503 until wired.
   */
  credits?: {
    summary: (userId: number) => Promise<{ summary: AgentCreditsSummaryRow; slots?: unknown }>;
    ledger: (userId: number, limit: number) => Promise<unknown[]>;
  };
  /**
   * D-443 (2), AGENT-ACT-card-validation: the grant owner's own free-allowance card validation
   * through the same `createCardValidationPageForUser` helper, `FREE_CREDITS_REQUIRE_CARD_VALIDATION`
   * switch, provider-hosted Chargebee page and fail-open provider reconcile the person's
   * `POST /api/chargebee/card-validation` and `GET /api/credits/summary` routes use, always on the
   * grant owner's own user id, email and name. Optional so an older caller answers 503 for the page
   * and leaves the credits read unchanged.
   */
  cardValidation?: {
    enabled: () => boolean;
    createPage: (input: { userId: number; email: string | null; name: string | null; origin: string }) => Promise<{ url: string }>;
    ownerContact?: (userId: number) => Promise<{ email: string | null; name: string | null }>;
    alertPageError?: (error: unknown) => unknown;
    reconcile?: (userId: number) => Promise<unknown>;
  };
  /**
   * D-443 (2), D-1200 (AGENT-ACT-billing-receipts): the grant owner's own settled job-seeker payment
   * receipts through the same `listMyPaymentReceipts` store the person's `GET /api/billing/receipts`
   * route calls, always fixed to `job_seeker` and the grant owner's user id (never `role=referrer`).
   * Optional so an older caller answers 503 until wired.
   */
  billingReceipts?: {
    list: (userId: number) => Promise<Awaited<ReturnType<typeof listMyPaymentReceipts>>>;
  };
  /**
   * D-443 (2), AGENT-ACT-employer-tools: the grant owner's own employer account, anonymized talent
   * list, opportunities and spend history through the same owner-scoped store functions the
   * person's `/api/employer/*` read routes call (`getEmployerAccount`,
   * `listAnonymizedSeekerProfiles`, `listEmployerOpportunities`, `listEmployerSpendHistory`,
   * `isEmployer`), always on the grant owner's user id. D-45000
   * (AGENT-ACT-employer-post-role) adds `publishOpportunity`, the same `publishEmployerOpportunity`
   * store the person's `POST /api/employer/opportunities` calls. D-85000
   * (AGENT-ACT-employer-talent-profile) adds `talentProfile`, the same `resolveEmployerTalentRef` +
   * `getUnlockedProfile` store the person's `GET /api/employer/talent/:displayRef` calls; reading an
   * already-unlocked profile spends nothing. D-35000000 (AGENT-ACT-employer-talent-intro) adds
   * `talentIntro`, the same `resolveEmployerTalentRef` + `requestEmployerTalentIntro` store and
   * seeker notification the person's `POST /api/employer/talent/:displayRef/intro` calls. D-800000000
   * (AGENT-ACT-employer-account) adds `openAccount`, the same `ensureEmployerAccount` transaction the
   * person's `POST /api/employer/account` calls, and `primaryEmail`, the verified sign-in email it
   * uses as the billing email. D-7000000000 (AGENT-ACT-employer-sponsor) adds `sponsorOpportunity`,
   * the same `sponsorCompanyOpportunity` transaction the person's
   * `POST /api/employer/opportunities/:opportunityId/sponsor` calls, and `sponsorEnabled`, the D-040
   * paid-placement pause switch (nothing is charged while paused). D-100000000
   * (AGENT-ACT-employer-talent-unlock) adds `unlockTalent`, the same
   * `resolveEmployerTalentRef` + `spendEmployerUnlockCredit` transaction and one-time seeker
   * notification the person's `POST /api/employer/talent/:displayRef/unlock` calls. D-2000000000
   * (AGENT-ACT-employer-ats-connections) adds the employer ATS connections below (`employerAts`).
   * D-200000000000 (AGENT-ACT-employer-unlock-credits) adds `purchaseUnlockCredits`, the same
   * unlock-credit checkout helper the person's `POST /api/employer/unlock-credits/purchase` calls
   * (pack catalog, Idempotency-Key intent binding, replay/busy/blocked/reconcile and Razorpay order).
   * Optional so an older caller answers 503 until wired.
   */
  employerTools?: {
    account: (userId: number) => Promise<AgentEmployerAccountSourceRow | undefined>;
    openAccount?: (userId: number, companyName: string, billingEmail: string) => Promise<AgentEmployerAccountSourceRow | undefined>;
    primaryEmail?: (userId: number) => Promise<string | null>;
    talent: (userId: number, input: { query?: string; location?: string }) => Promise<AgentEmployerTalentSourceRow[]>;
    opportunities: (userId: number) => Promise<AgentEmployerOpportunitySourceRow[]>;
    spendHistory: (userId: number) => Promise<AgentEmployerSpendSourceRow[]>;
    isEmployer: (userId: number) => Promise<boolean>;
    publishOpportunity: (userId: number, input: AgentEmployerOpportunityPostInput) => Promise<AgentEmployerOpportunityPostResponse["opportunity"]>;
    sponsorOpportunity?: (userId: number, opportunityId: number, input: { tier: "featured" | "spotlight"; idempotencyKey: string }) => Promise<{
      opportunityId: number;
      tier: "featured" | "spotlight";
      sponsoredUntil: Date | string;
      creditsSpent: number;
      credits: number;
      replayed: boolean;
    }>;
    sponsorEnabled?: () => boolean;
    talentProfile?: (userId: number, displayRef: string) => Promise<AgentEmployerTalentProfileLookup | undefined>;
    talentIntro?: (userId: number, displayRef: string) => Promise<{ status: "created" | "existing" | "requires_unlock" | "not_found" }>;
    unlockTalent?: (userId: number, displayRef: string) => Promise<AgentEmployerTalentUnlockResult>;
    purchaseUnlockCredits?: (userId: number, input: { pack: "starter" | "growth" | "scale"; idempotencyKey: string }) => Promise<EmployerUnlockCheckoutAnswer>;
  };
  /**
   * D-443 (2), D-2000000000 (AGENT-ACT-employer-ats-connections): the grant owner's own employer ATS
   * connections through the same `createAtsEmployerSubmitService()` connection methods the person's
   * `/api/employer/ats/connections` routes call (`listConnections`, `connect`, `disconnect`), always
   * on the grant owner's own user id; the company, approved-account, verified-work-email, scope,
   * consent and vault rules stay single-sourced in the service. Optional so an older caller answers
   * 503 until wired; `enabled` defaults to ATS_EMPLOYER_SUBMIT_ENABLED.
   */
  employerAts?: {
    enabled?: () => boolean;
    listConnections?: (actor: AtsActor) => Promise<AtsConnectionPublicView[]>;
    connect?: (actor: AtsActor, body: unknown) => Promise<AtsConnectionPublicView>;
    disconnect?: (actor: AtsActor, connectionId: number) => Promise<AtsConnectionPublicView>;
  };
  /**
   * D-443 (2), AGENT-ACT-trust-score: the grant owner's own private seeker score summary through
   * the same two-sided scoring service, canonical person, bands and checks the person's own
   * `/api/trust/score-summary` route uses, always on the grant owner's user id. Optional so an
   * older caller answers 503 until wired.
   */
  trustScore?: {
    getScoreSummary: (userId: number) => Promise<TwoSidedScoringSummaryResult>;
  };
  /** D-443 (2), AGENT-ACT-trust-score: defaults to the live TRUST_SCORING_ENABLED rollback switch. */
  trustScoreEnabled?: () => boolean;
  /**
   * D-443 (2), D-760000 (AGENT-ACT-request-readiness-tag): the grant owner's anonymized pre-accept
   * readiness projection through the same createTwoSidedScoringService().getPreAcceptReadiness
   * service and getUnclaimedCompanyReferralPreview authorization the person's
   * GET /api/company-referrals/:requestId/readiness-tag route uses, always on the grant owner's own
   * user id. Optional so an older caller answers 503 until wired.
   */
  readinessTag?: {
    load: (userId: number, requestId: number) => Promise<PreAcceptReadinessResult>;
  };
  /**
   * D-443 (2), D-1007 (AGENT-ACT-best-bets): the grant owner's own deterministic best bets
   * (`getBestBets` in server/bestBets.ts), the same ranked list and strict response the person's
   * `/api/best-bets` route returns, always on the grant owner's user id. Optional so an older
   * caller answers 503 until wired; `enabled` defaults to BEST_BETS_ENABLED.
   */
  bestBets?: {
    enabled: () => boolean;
    load: (userId: number) => Promise<BestBetsResponse>;
  };
  /**
   * D-443 (2), AGENT-ACT-company-response-time: the grant owner's own company answer-time line
   * through the same `readCompanyResponseTimeForUser` helper, listed-company lookup, owned-request
   * check, process source, snapshot and strict response the person's
   * `GET /api/company-response-time` route uses, always on the grant owner's user id. Optional so an
   * older caller answers 503 until wired; `enabled` defaults to COMPANY_RESPONSE_TIME_ENABLED.
   */
  companyResponseTime?: {
    enabled?: () => boolean;
    read: (userId: number, query: unknown) => Promise<CompanyResponseTimeReadResult>;
  };
  /**
   * D-443 (2), D-1097 (AGENT-ACT-subscription-cancel): the grant owner's own job-seeker plan
   * renewal through the same `getUserSubscription`, `scheduleChargebeeSubscriptionCancellation`
   * and `markSubscriptionNonRenewing` the person's `POST /api/chargebee/subscription-cancel`
   * route calls, always fixed to `job_seeker` and the grant owner's user id. Optional so an older
   * caller answers 503 until wired.
   */
  subscription?: {
    get: (userId: number) => Promise<{ subscriptionId: string; status: string; currentTermEnd?: Date } | undefined>;
    cancel: (subscriptionId: string) => Promise<{ status: string; currentTermEnd?: Date }>;
    markNonRenewing: (userId: number, subscriptionId: string, currentTermEnd?: Date) => Promise<unknown>;
  };
  /**
   * D-443 (2), AGENT-ACT-supply-rewards: the grant owner's own referral-reward summary through the
   * same `getSupplyRewardSummary` store and `SUPPLY_REWARD_V2_ENABLED` switch the person's
   * `/api/supply-rewards/me` route uses, always fixed to the grant owner's user id. Optional so an
   * older caller answers 503 until wired.
   */
  supplyRewards?: {
    enabled: () => boolean;
    summary: (userId: number) => Promise<SupplyRewardSummary>;
  };
  /**
   * D-443 (2), D-889 (AGENT-ACT-referral-proof): the person's own referral proof
   * store (`createReferralProofStore`), always on the grant owner's user id; the
   * two-sided consent, 90-day expiry, one-live-link, idempotent replay and
   * immediate-revoke rules stay single-sourced. Optional so an older caller
   * answers 503 until wired.
   */
  referralProof?: {
    list: (input: { userId: number }) => Promise<ReferralProofListResponse>;
    create: (input: { userId: number; requestId: number; operationId: string }) => Promise<ReferralProofCreateResponse>;
    consent: (input: { userId: number; linkId: number }) => Promise<ReferralProofConsentResponse>;
    revoke: (input: { userId: number; linkId: number }) => Promise<ReferralProofRevokeResponse>;
  };
  /**
   * D-443 (2), D-911 (AGENT-ACT-account-preferences): the person's own account
   * preferences (`getAccountPreferences`, `saveAccountPreferences`,
   * `getAccountLanguage`, `saveAccountLanguage`), always on the grant owner's user
   * id; the `parsePreferencesPatch` validation, clear and language rules stay
   * single-sourced. Optional so an older caller answers 503 until wired.
   */
  preferences?: {
    get: (userId: number) => Promise<AccountPreferences>;
    save: (userId: number, patch: Partial<AccountPreferences>) => Promise<AccountPreferences>;
    getLanguage: (userId: number) => Promise<LanguageCode | null>;
    saveLanguage: (userId: number, code: LanguageCode | null) => Promise<void>;
  };
  /**
   * D-443 (2), D-1379 (AGENT-ACT-push-notifications): the grant owner's own device push
   * settings through the same push store the person's /api/push/* routes use
   * (`listPushSubscriptionSummaries`, `updatePushPreferences`, `getSafePushPreview`), on a
   * grant-bound actor with the same canonical-person and suspended checks. `enabled` follows
   * WEB_PUSH_ENABLED; off answers 404 before identity or store work. Optional so an older
   * caller answers 503 until wired.
   */
  pushNotifications?: {
    enabled: () => boolean;
    list: (userId: number, grantId: number) => Promise<PushSubscriptionSummary[]>;
    updatePreferences: (userId: number, grantId: number, input: PushPreferencesInput) => Promise<PushPreferencesResponse>;
    preview: (userId: number, grantId: number, input: PushPreviewInput) => Promise<PushPreview>;
    /** D-443 (2), D-1960 (AGENT-ACT-push-subscription-off): turns off one of the grant owner's own device subscriptions through the shared delete. */
    remove: (userId: number, grantId: number, subscriptionId: string, input: PushSubscriptionDeleteInput) => Promise<PushSubscriptionDeleteResponse>;
  };
  /**
   * D-443 (2), AGENT-ACT-account-sessions: the grant owner's own active hosted
   * sessions (`list` and `revoke` from the shared account-session helpers in
   * server/accountSessions.ts), always on the grant owner's user id; the
   * ownership check, pending-proof cancellation, provider revoke and
   * `account.session_revoked` audit record stay single-sourced. Optional so an
   * older caller answers 503 until wired.
   */
  accountSessions?: {
    available: () => boolean;
    list: (userId: number) => Promise<Array<{ id: string; device: string; lastActive: string | null; signedInAt: string | null }>>;
    revoke: (userId: number, sessionId: string) => Promise<{ revoked: 1; pendingProofsCancelled: number }>;
  };
  /**
   * D-443 (2), D-905 (AGENT-ACT-open-referrals): the person's own Open to
   * referrals consent store (`createOpenReferralStore`), always on the grant
   * owner's user id; the canonical-person scope, idempotent replay, selection
   * validation and immediate revocation stay single-sourced. Optional so an
   * older caller answers 503 until wired; `enabled` defaults to
   * OPEN_TO_REFERRALS_ENABLED.
   */
  openReferrals?: {
    enabled?: () => boolean;
    state: (userId: number) => Promise<OpenReferralSeekerState>;
    options: (input: { userId: number; query: OpenReferralOptionsQuery }) => Promise<OpenReferralOptions>;
    preview: (userId: number, input: OpenReferralPreviewInput) => Promise<OpenReferralPreview>;
    consent: (userId: number, input: OpenReferralConsentInput) => Promise<OpenReferralSeekerState>;
  };
  /**
   * D-443 (2), D-122000 (AGENT-ACT-open-referrals-referrer): the person's own
   * Open to referrals referrer cards, company roles and role-tied interest
   * (`createOpenToReferralsReferrerService`), always on the grant owner's user id
   * with `sessionPassed: true` set inside the dependency wrapper only (never from
   * request input). The verified work-email access, listed-company admission,
   * cohorts, k-anonymity, card grants, weekly quota and expiry stay
   * single-sourced in the same service the person's /api/open-referrals/referrer/*
   * routes call. Optional so an older caller answers 503 until wired; `enabled`
   * defaults to OPEN_TO_REFERRALS_ENABLED.
   */
  openReferralsReferrer?: {
    enabled?: () => boolean;
    access: (userId: number) => Promise<{ workEmailDomain: string; reverifyRequired?: boolean } | undefined>;
    cards: (userId: number, query: OpenReferralCardsQuery) => Promise<OpenReferralReferrerCardsResult>;
    roles: (userId: number, query: OpenReferralRolesQuery) => Promise<OpenReferralReferrerRolesResult>;
    createInterest: (userId: number, input: OpenReferralInterestInput) => Promise<OpenReferralReferrerInterestResult>;
  };
  /**
   * D-443 (2), D-16000 (AGENT-ACT-referrer-search-visibility): the person's own
   * "Let verified employees find me" visibility (`getReferrerSearchVisibility`,
   * `setReferrerSearchVisibility` in server/referrerSearch.ts), always on the grant
   * owner's user id; the strict referrer-search-v1 body, idempotency replay,
   * conflict and exclusion rules stay single-sourced. Optional so an older caller
   * answers 503 until wired; `enabled` defaults to REFERRER_SEARCH_ENABLED.
   */
  referrerSearchVisibility?: {
    enabled?: () => boolean;
    get: (userId: number) => Promise<{ state: "ok"; view: ReferrerSearchVisibilityView } | { state: "unavailable" }>;
    set: (userId: number, input: ReferrerSearchVisibilityInput) => Promise<SeekerVisibilityResult>;
  };
  /**
   * D-443 (2), D-850000 (AGENT-ACT-referrer-search): the grant owner's own candidate
   * search, aggregate and candidate interests (`searchReferrerCandidates`,
   * `referrerSearchAggregate`, `sendReferrerSearchInterest`,
   * `listReferrerSearchSentInterests`, `withdrawReferrerSearchInterest` in
   * server/referrerSearch.ts), always on the grant owner's own user id; consent,
   * visibility, relevance-only ranking (D-006/D-040), quotas, expiry and replay stay
   * single-sourced. Optional so an older caller answers 503 until wired; `enabled`
   * defaults to REFERRER_SEARCH_ENABLED.
   */
  referrerSearch?: {
    enabled?: () => boolean;
    access: (userId: number) => Promise<{ workEmailDomain: string; reverifyRequired?: boolean } | undefined>;
    search: (userId: number, query: { filters: ReferrerSearchFilters; cursor: string | null; limit: number }) => Promise<ReferrerSearchResult>;
    aggregate: (userId: number) => Promise<ReferrerSearchAggregateView>;
    sendInterest: (userId: number, input: ReferrerSearchSendInput) => Promise<SendInterestResult>;
    listInterests: (userId: number) => Promise<{ state: "ok"; interests: readonly AgentReferrerSearchSenderInterest[] } | { state: "denied" } | { state: "unavailable" }>;
    withdrawInterest: (userId: number, interestRef: string, idempotencyKey: string) => Promise<WithdrawInterestResult>;
  };
  /**
   * D-443 (2), D-200000 (AGENT-ACT-referrer-preferences): the person's own referral
   * settings (`getReferrerPreferences`, `updateReferrerPreferences` in server/db.ts),
   * always on the grant owner's user id; defaults, taxonomy filtering and the
   * profiles row write stay single-sourced. Optional so an older caller answers 503
   * until wired; null when the store or database is unavailable.
   */
  referrerPreferences?: {
    read: (userId: number) => Promise<AgentReferrerPreferencesStoreView | null>;
    update: (userId: number, input: AgentReferrerPreferencesPatch) => Promise<AgentReferrerPreferencesStoreView | null>;
  };
  /**
   * D-443 (2), D-420000 (AGENT-ACT-referrer-monthly-home): the person's own monthly
   * capacity read model (`getReferrerHome` in server/db.ts), always on the grant owner's
   * user id; the read model, D-062 allocated slots and routing state stay single-sourced.
   * Optional so an older caller answers 503 until wired.
   */
  referrerHome?: {
    load: (userId: number) => Promise<AgentReferrerMonthlyHome>;
  };
  /**
   * D-443 (2), D-620000 (AGENT-ACT-referrer-access): the person's own work-email access verdict
   * (`verifiedCompanyAccess`, `workEmailDomain`, `companyName`, `companyInitials`, optional
   * `reverifyRequired`), through the same `getVerifiedWorkEmailAccess` + `attachCompanyIdentities`
   * helpers the person's GET /api/company-referrals/access route uses, always on the grant owner's
   * own user id. Optional so an older caller answers 503 until wired.
   */
  referrerAccess?: {
    load: (userId: number) => Promise<AgentReferrerAccessResponse>;
  };
  /**
   * D-443 (2), D-610000 (AGENT-ACT-referrer-impact-me): the grant owner's own private referral
   * impact summary (`getPrivateReferrerImpactSummary` in server/db.ts), through the same
   * verified-work-email access check the person's GET /api/referrer-impact/me route requires,
   * always on the grant owner's user id. `access` answers null when the person has no verified
   * work email; `load` answers the same `{ reviewed, approved, introductions, interviews,
   * offers, repliedWithin3DaysPct }` summary the `/referrer-home` "Your private record" card
   * reads. Optional so an older caller answers 503 until wired.
   */
  referrerImpactMe?: {
    access: (userId: number) => Promise<unknown>;
    load: (userId: number) => Promise<AgentReferrerImpactMeSummary>;
  };
  /**
   * D-443 (2), D-560000 (AGENT-ACT-referrer-impact-summary): the person's own private impact
   * summary (`getReferrerImpactSummary` in server/db.ts), always on the grant owner's user id;
   * the verified-work-email rule and `summarizeReferrerImpact` read model stay single-sourced.
   * Optional so an older caller answers 503 until wired.
   */
  referrerImpactSummary?: {
    access: (userId: number) => Promise<unknown>;
    load: (userId: number) => Promise<AgentReferrerImpactSummary>;
  };
  /**
   * D-443 (2), AGENT-ACT-referrer-inbox (D-680000): the grant owner's own private referral inbox,
   * through the same verified-work-email access check, `listCompanyReferralInboxByState` store and
   * block/company/first-look/rules/sandbox rules the person's GET /api/company-referrals/inbox
   * route uses, always on the grant owner's own user id; `load` answers the strict allow-listed
   * `agentReferrerInboxResponseSchema` shape. Optional so an older caller answers 503.
   */
  referrerInbox?: {
    access: (userId: number) => Promise<unknown>;
    load: (userId: number, scope: "new" | "saved" | "completed") => Promise<AgentReferrerInboxResponse>;
  };
  /**
   * D-443 (2), D-750000000000 (AGENT-ACT-referrer-colleague-invite): the grant owner's own colleague
   * invite (the verified company domain and the count of waiting referral requests) the person's
   * GET /api/referrer/colleague-invite route and the `/referrer-home` "Bring a colleague" card read,
   * through the same verified-work-email access check and `countColleagueWaitingRequests` aggregate,
   * always on the grant owner's own user id; `load` answers the shared strict
   * `colleagueInviteResponseSchema` shape. Optional so an older caller answers 503 until wired;
   * `enabled` defaults to COLLEAGUE_INVITE_ENABLED.
   */
  referrerColleagueInvite?: {
    enabled?: () => boolean;
    access: (userId: number) => Promise<unknown>;
    load: (userId: number) => Promise<ColleagueInvite>;
  };
  /**
   * D-443 (2), AGENT-ACT-referrer-save (D-5100000): the grant owner's own save or unsave on a
   * pending referral request through the same `saveCompanyReferralRequest` store the person's
   * POST /api/company-referrals/:requestId/save route calls, always on the grant owner's own id;
   * answers the store's own `{ requestId, saved }` shape. Optional so an older caller answers 503.
   */
  saveReferralRequest?: (userId: number, requestId: number, saved: boolean) => Promise<{ requestId: number; saved: boolean }>;
  /**
   * D-443 (2), AGENT-ACT-moderation-appeal (D-18000000): the grant owner's own moderation appeal
   * through the same `resolveAppealToken`, `viewerIsDecisionPerson` and `submitModerationAppeal`
   * store functions the person's /appeal/:token routes call, always on the grant owner's own id;
   * another person's decision is answered as `{ status: "invalid" }`. Optional so an older caller
   * answers 503 typed and never calls the store.
   */
  appeal?: {
    preview: (userId: number, token: string) => Promise<AppealResolution>;
    submit: (userId: number, token: string, statement: string) => Promise<SubmitAppealResult>;
  };
  /**
   * D-443 (2), AGENT-ACT-referrer-availability (D-1200000): opening the grant owner's own referral
   * capacity through the same verified-work-email check, `openCompanyReferralAvailability` store,
   * slot-opened alert recipients and alert sender the person's POST
   * /api/company-referrals/availability/open route uses, always on the grant owner's own id.
   * Optional so an older caller answers 503 typed and never calls the store.
   */
  referrerAvailability?: {
    access: (userId: number) => Promise<unknown>;
    open: (userId: number, input: { slotCount?: number }) => Promise<{ companyDomain: string; requestedSlotCount: number; allocatedRequestIds: number[]; allocatedCount: number }>;
    alertRecipients: (userId: number, requestIds: number[]) => Promise<Array<{ email: string; companyDomain: string }>>;
    sendAlert: (input: { to: string; companyDomain: string; requestsUrl: string }) => Promise<{ sent: boolean; reason: string }>;
  };
  /**
   * D-443 (2), D-690000 (AGENT-ACT-request-detail): the grant owner's own claimed referral request
   * detail through the same loaders and `buildClaimedAskDetailView` allow-list the person's
   * GET /api/company-referrals/:requestId route uses, always on the grant owner's own id; null when
   * the request is not assigned to the owner, and the passed-state response for the owner's own pass.
   * Optional so an older caller answers 503 until wired.
   */
  requestDetail?: {
    access: (userId: number) => Promise<unknown>;
    load: (userId: number, requestId: number) => Promise<AgentRequestDetailResponse | null>;
  };
  /**
   * D-443 (2), D-670000 (AGENT-ACT-referrer-preview): the anonymous preview of a pending referral
   * request the grant owner (a verified referrer) can review, through the same verified-work-email
   * access check, block check and `getUnclaimedCompanyReferralPreview` loader the person's
   * GET /api/company-referrals/:requestId/preview route uses, always on the grant owner's own id.
   * `access` answers null when the person has no verified work email; `load` answers the strict
   * allow-listed preview view or null. Optional so an older caller answers 503 until wired.
   */
  referrerPreview?: {
    access: (userId: number) => Promise<unknown>;
    load: (userId: number, requestId: number) => Promise<AgentReferrerPreviewRequest | null>;
  };
  /**
   * D-443 (2), AGENT-ACT-referrer-claim (D-940000): the grant owner's own claim of a pending
   * referral request through the same `claimCompanyReferralRequest` transaction the person's
   * POST /api/company-referrals/:requestId/claim route calls, the same verified-work-email
   * check and the same blocked-pair lookup the sibling agent routes use, always on the grant
   * owner's own user id. `access` answers null when the person has no verified work email;
   * `claim` answers the store's claim result (the route projects it to the strict claim view).
   * Optional so an older caller answers 503 until wired.
   */
  referrerClaim?: {
    access: (userId: number) => Promise<{ workEmailDomain: string; reverifyRequired: boolean } | undefined>;
    isBlocked: (userId: number, requestId: number) => Promise<boolean>;
    claim: (userId: number, requestId: number) => Promise<{ requestId: number; claimed: true; replayed: boolean; revision: number; jobSeekerId?: number; companyDomain: string }>;
  };
  /**
   * D-443 (2), AGENT-ACT-referrer-handoff (D-3100000): the grant owner's own hand-off of a
   * claimed pending referral request to a verified colleague at the same company through the
   * same `ReferHandoffStore.handoff` transaction and `REFER_HANDOFF_ENABLED` gate the person's
   * POST /api/referrer/handoff route calls, the same verified-work-email check the sibling
   * agent routes use, always on the grant owner's own user id. `access` answers null when the
   * person has no verified work email; `handoff` answers the store's strict result. Optional
   * so an older caller answers 503 typed and never calls the store.
   */
  referrerHandoff?: {
    access: (userId: number) => Promise<unknown>;
    handoff: (userId: number, input: ReferHandoffRequest) => Promise<ReferHandoffResult>;
  };
  /**
   * D-443 (2), AGENT-ACT-request-fit-packet (D-660000): the fit packet on one of the grant
   * owner's own claimed referral requests (`getFitPacket` in server/fitPacket.ts), through the
   * same verified-work-email access check and `getClaimedCompanyReferralDetail` authorization the
   * person's GET /api/company-referrals/:requestId/fit-packet route uses, always on the grant
   * owner's own user id; the deterministic `fitPacketResponseSchema` shape stays single-sourced.
   * Optional so an older caller answers 503 until wired.
   */
  fitPacket?: {
    access: (userId: number) => Promise<unknown>;
    load: (userId: number, requestId: number) => Promise<FitPacketResponse | null>;
  };
  /**
   * D-443 (2), D-929 (AGENT-ACT-developer-apps): the person's own developer-app
   * store (`listDeveloperApps`, `createDeveloperApp`, `getDeveloperApp`,
   * `updateDeveloperAppWebhook`, `submitDeveloperAppForReview` in server/db.ts),
   * always on the grant owner's user id; the same validation, ownership, plan
   * gate and status rules the person's /developer-console routes apply stay
   * single-sourced. Optional so an older caller answers 503 until wired.
   */
  developerApps?: {
    list: (userId: number) => Promise<DeveloperApp[]>;
    create: typeof createDeveloperApp;
    get: (userId: number, appId: number) => Promise<DeveloperApp | null>;
    updateWebhook: typeof updateDeveloperAppWebhook;
    submit: typeof submitDeveloperAppForReview;
  };
  /**
   * D-443 (2), D-878 (AGENT-ACT-notifications): the person's own private updates
   * (`listNotifications`, `markNotificationRead` in server/db.ts), always on the
   * grant owner's user id; the same whitelist, own-only rows and idempotent read
   * stay single-sourced. Optional so an older caller answers 503 until wired.
   */
  listNotifications?: (userId: number) => Promise<Array<{
    id: number;
    category: "referral" | "message" | "status" | "system";
    title: string;
    body: string;
    readAt: Date | null;
    createdAt: Date;
    kind?: string | null;
    refId?: number | null;
    requestWithdrawn?: boolean;
  }>>;
  markNotificationRead?: (userId: number, notificationId: number) => Promise<{ success: boolean }>;
  /**
   * D-443 (2), D-2311 (AGENT-ACT-connected-assistants): the person's own connected assistants,
   * personal API tokens and assistant activity (`listAssistantConnections`, `disconnectAssistant`,
   * `listAssistantTokens`, `revokeAssistantToken`, `listAssistantActivity` in server/db.ts), always
   * on the grant owner's user id; the same owner-scoped 404 sentences and response shapes the
   * person's /assistants routes use stay single-sourced. Optional so an older caller answers 503
   * until wired.
   */
  assistants?: {
    listConnections: (userId: number) => Promise<AssistantConnection[]>;
    disconnect: (userId: number, connectionId: number) => Promise<{ revoked: true; id: number }>;
    listTokens: (userId: number) => Promise<AssistantToken[]>;
    revokeToken: (userId: number, tokenId: number) => Promise<{ revoked: true; id: number }>;
    listActivity: (userId: number) => Promise<AgentAssistantActivityEvent[]>;
  };
  /**
   * D-443 (2), AGENT-ACT-assistants-access (D-630000): the grant owner's own assistant access
   * readout through the same `getAssistantAccess` store and strict
   * `agentAssistantAccessResponseSchema` the person's GET /api/assistants/access route and
   * /assistants page use, always on the grant owner's user id. Optional so an older caller
   * answers 503.
   */
  assistantsAccess?: {
    load: (userId: number) => Promise<AssistantAccess>;
  };
  /**
   * D-443 (2), AGENT-ACT-opportunity-wall-manage (D-49500): the grant owner's own Opportunity Wall
   * openings through the same `publishCompanyOpportunity`, `listMyCompanyOpportunities`,
   * `renewCompanyOpportunity`, `closeCompanyOpportunity`, rules stores and `getVerifiedWorkEmailAccess`
   * check the person's `/api/opportunities*` routes use, always on the grant owner's user id.
   * Optional so an older caller answers 503 until wired.
   */
  opportunityWall?: {
    verified: (userId: number) => Promise<{ workEmailDomain?: string | null } | undefined>;
    listMine: (userId: number) => Promise<unknown[]>;
    lastRules: (userId: number) => Promise<{ rules: OpportunityAskRules; rulesVersion: string } | null>;
    publish: (userId: number, input: {
      kind: "hiring_now" | "walk_in";
      roleTitle: string;
      targetRoleUrl?: string;
      location?: string;
      compensation?: string;
      walkInAt?: Date;
      walkInEndsAt?: Date;
      showPosterFirstName?: boolean;
    }) => Promise<unknown>;
    saveRules: (opportunityId: number, rules: OpportunityAskRules) => Promise<string | null>;
    updateRules: (userId: number, opportunityId: number, input: unknown) => Promise<UpdatePosterAskRulesResult>;
    renew: (userId: number, opportunityId: number, nowMs: number) => Promise<{ id: number; renewed: true; expiresAt: Date } | undefined>;
    close: (userId: number, opportunityId: number) => Promise<{ id: number; closed: true } | undefined>;
  };
  /**
   * D-443 (2), AGENT-ACT-wall-careers-picks (D-5000000000000000000000000000000000000000000000000):
   * the grant owner's own verified employer's open careers roles and ticking or unticking one
   * for the Opportunity Wall through the same shared `createWallCareersPicksSurface` the
   * person's `/api/wall/careers-jobs*` routes call, always on the grant owner's user id; the
   * employer-policy answer, one live post per job, 25-open-post cap, closed-job handling,
   * 30-day posts and verified work-email check stay single-sourced. Optional so an older
   * caller answers 503 until wired.
   */
  wallCareersPicks?: {
    verified: (userId: number) => Promise<{ workEmailDomain?: string | null } | undefined>;
    listOf: (userId: number, workEmailDomain: string, query: WallCareersPicksQuery) => Promise<WallCareersPicksResponse>;
    tickOf: (userId: number, workEmailDomain: string, jobId: number, input: WallCareersPicksTickRequest) => Promise<WallCareersPicksTickOutcome>;
    untickOf: (userId: number, workEmailDomain: string, jobId: number) => Promise<WallCareersPicksUntickOutcome>;
  };
  /**
   * D-443 (2), AGENT-ACT-job-link-preview (D-110000000000): a pasted job link's preview through the
   * same `previewJobLinkRequest` pipeline the person's POST /api/job-link/preview route uses (the
   * same URL validation, own-job-page, permitted-board, Workday, SmartRecruiters and SuccessFactors
   * catalog branches, forbidden-host rules, previewJobLink and employer-suggestion defaults), never
   * recording a browser visit funnel count. Optional so an older caller answers 503 typed and never
   * calls the preview.
   */
  jobLinkPreview?: (url: string) => Promise<JobLinkPreviewRequestOutcome>;
  now?: () => number;
};

export type AgentCreditsSummaryRow = {
  plan: string;
  monthlyAllowance: number;
  monthlyCreditsRemaining: number;
  purchasedCreditsRemaining: number;
  promoCreditsRemaining: number;
  promoExpiresAt: Date | string | null;
  promoStatus: string | null;
  promoOfferActive: boolean;
  totalAvailable: number;
  cycleKey: string;
  subscriptionStatus: string | null;
  subscriptionCurrentTermEnd: Date | string | null;
  ledger?: unknown;
  cardValidated: boolean;
  freeCreditsLocked: boolean;
};

/** D-443 (2), AGENT-ACT-employer-tools: the store row shape the employer account read maps. */
export type AgentEmployerAccountSourceRow = {
  id: number;
  companyName: string;
  billingEmail: string;
  credits: number;
  budgetMonthlyUsdCents: number;
  approvalStatus?: AgentEmployerAccount["approvalStatus"];
  decisionNote?: string | null;
};
/** D-443 (2), AGENT-ACT-employer-tools: the anonymized talent row the person's route returns. */
export type AgentEmployerTalentSourceRow = {
  displayRef: string;
  headline: string | null;
  location: string | null;
  skills: string[];
  isUnlocked: boolean;
};
/** D-443 (2), D-85000 (AGENT-ACT-employer-talent-profile): the unlocked snapshot the person's `GET /api/employer/talent/:displayRef` returns — only the disclosed fields plus the unlock timestamps. */
export type AgentEmployerTalentProfileSourceRow = {
  headline?: string | null;
  location?: string | null;
  skills?: string[];
  experience?: string | null;
  expertise?: string[];
  unlockedAt: Date | string;
  expiresAt: Date | string;
};
/** D-443 (2), D-85000 (AGENT-ACT-employer-talent-profile): the store lookup outcome — undefined (unknown/foreign ref), locked (no active consented unlock) or the unlocked profile. */
export type AgentEmployerTalentProfileLookup = { locked: true } | { profile: AgentEmployerTalentProfileSourceRow };
/** D-443 (2), D-100000000 (AGENT-ACT-employer-talent-unlock): the unlock store outcome — unlocked (new or already unlocked, with remaining credits) or a refusal reason (not_found, unavailable_talent, insufficient_credits, no_employer_account, consent_withdrawn, credit_debt). */
export type AgentEmployerTalentUnlockResult =
  | { ok: true; remaining: number; alreadyUnlocked: boolean }
  | { ok: false; reason: string; credits?: number };
/** D-443 (2), AGENT-ACT-employer-tools: the opportunity row shape the employer read maps. */
export type AgentEmployerOpportunitySourceRow = {
  id: number;
  companyDomain: string;
  kind: string;
  roleTitle: string;
  location: string | null;
  compensation: string | null;
  isActive: boolean;
  sponsoredTier: string | null;
  sponsoredUntil: Date | string | null;
  createdAt: Date | string;
  isSponsored: boolean;
};
/** D-443 (2), AGENT-ACT-employer-tools: the spend-history rows `listEmployerSpendHistory` returns. */
export type AgentEmployerSpendSourceRow =
  | { kind: "profile_unlock"; creditsSpent: number; displayRef: string; createdAt: Date | string }
  | { kind: "sponsorship"; creditsSpent: number; opportunityId: number | null; tier: string; createdAt: Date | string }
  | { kind: "credit_purchase"; creditsAdded: number; pack: string | null; createdAt: Date | string };

/**
 * D-443 (2), D-858: a typed refusal from the verified-employers dep (deliverable domain,
 * rate limit or failed send) that the route maps to its own status and plain message.
 */
export class AgentVouchEvidenceError extends Error {
  readonly status: number;
  readonly retryAfterSeconds?: number;
  constructor(status: number, message: string, retryAfterSeconds?: number) {
    super(message);
    this.name = "AgentVouchEvidenceError";
    this.status = status;
    if (retryAfterSeconds !== undefined) this.retryAfterSeconds = retryAfterSeconds;
  }
}

/**
 * D-443 (2), AGENT-ACT-quote: a banded preview failure is a retryable condition, not a server
 * fault (the same rule as the person's quote route). The route answers 503 with Retry-After: 30.
 */
export class AgentAskQuotePreviewError extends Error {
  constructor() {
    super("ask quote preview failed");
    this.name = "AgentAskQuotePreviewError";
  }
}

/**
 * D-443 (2), AGENT-ACT-verified-history: what the verified-history dep answers for share and
 * revoke — the grant owner's own `{ entries, share }` view, or the typed refusal the person's
 * own route answers (403 `account_unavailable`, 409 `no_verified_history`).
 */
export type VerifiedHistoryShareResult =
  | { readonly history: VerifiedHistoryMe }
  | { readonly error: "account_unavailable" | "no_verified_history" };

const grantView = (grant: GrantRow, paused: boolean, nowMs: number, autoSendActive = true): AgentGrantView => ({
  id: grant.id,
  name: grant.name,
  keyPrefix: grant.keyPrefix,
  scopes: [...(grant.canLookup ? ["lookup" as const] : []), ...(grant.canDraft ? ["draft" as const] : []), ...(grant.canSend ? ["send" as const] : [])],
  limits: { creditsPerAsk: grant.maxCreditsPerAsk, creditsPerDay: grant.maxCreditsPerDay, creditsPerWeek: grant.maxCreditsPerWeek, asksPerDay: grant.maxAsksPerDay },
  autoSend: autoSendActive ? Boolean(grant.autoSend) : false,
  status: grant.revokedAt ? "revoked" : grant.expiresAt.getTime() <= nowMs ? "expired" : paused ? "paused" : "active",
  expiresAt: grant.expiresAt.toISOString(),
  lastUsedAt: grant.lastUsedAt ? grant.lastUsedAt.toISOString() : null,
  createdAt: grant.createdAt.toISOString(),
});
const draftView = (row: DraftRow): AgentDraftView => ({ id: row.id, companySlug: row.companySlug, targetRoleUrl: row.targetRoleUrl, note: row.note, jobLevel: row.jobLevel, creditCost: row.creditCost, status: row.status, createdAt: row.createdAt.toISOString() });
const eventView = (row: EventRow): AgentEventView => ({ id: row.id, agentName: row.agentName, action: row.action, outcome: row.outcome, detail: row.detail, createdAt: row.createdAt.toISOString() });

/**
 * BUG-7986: the seeker's agent list carries each agent's payment grant in the same response, so /agents renders every
 * payment panel from this one read instead of firing one GET /api/seeker/agents/:id/payment-grant per agent into the
 * request pool at once. The pool's queue filled on a many-agent account and the refused session reads came back 401.
 * Only the signed-in owner's own grants are read here, exactly the state the person route returns.
 */
const listGrantView = (grant: GrantRow, paused: boolean, nowMs: number, autoSendActive: boolean) => ({
  ...grantView(grant, paused, nowMs, autoSendActive),
  paymentGrant: agentPaymentGrantState({
    paymentScopes: grant.paymentScopes ?? null,
    allowPaidBalanceSpend: grant.allowPaidBalanceSpend === true,
    maxReferralsPerGrant: grant.maxReferralsPerGrant ?? 0,
    paidReferralsSpent: grant.paidReferralsSpent ?? 0,
    allowedBands: grant.allowedBands ?? null,
    allowedPlanIds: grant.allowedPlanIds ?? null,
  }),
});

const isoOf = (value: unknown): string | null => {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
  if (typeof value === "string" && !Number.isNaN(new Date(value).getTime())) return new Date(value).toISOString();
  return null;
};
const textOf = (value: unknown, max: number): string | null => (typeof value === "string" ? value.slice(0, max) : null);
const countOf = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0);

/**
 * D-178.read (D-019(e)): a field whitelist, so a new column never reaches an
 * agent by accident. Referrer id, name and title are deliberately absent: the
 * agent never learns who the referrer is, before or after acceptance.
 */
const requestView = (row: Record<string, unknown>): AgentRequestView => {
  // AGENT-ACT-coverage-invite (D-443 (2), D-1004): the owner's own active company-coverage
  // invitation code on a waiting request; absent when there is none (or it is not a string).
  const coverageInviteCode = textOf(row.coverageInviteCode, 64);
  return {
    id: typeof row.id === "number" ? row.id : 0,
    title: textOf(row.title, 200),
    targetRoleUrl: textOf(row.targetRoleUrl, 2048),
    companyDomain: textOf(row.companyDomain, 255) ?? "",
    compensation: textOf(row.compensation, 200),
    status: textOf(row.status, 40) ?? "pending",
    queueStatus: row.queueStatus === "available_for_review" || row.queueStatus === "waiting_for_coverage" || row.queueStatus === "held_for_credit" ? row.queueStatus : null,
    waitingForCoverage: row.waitingForCoverage === true,
    awaitingReconfirm: row.awaitingReconfirm === true,
    referrerMessage: textOf(row.referrerMessage, 2000),
    unreadMessageCount: countOf(row.unreadMessageCount),
    attachmentCount: countOf(row.attachmentCount),
    createdAt: isoOf(row.createdAt) ?? "",
    updatedAt: isoOf(row.updatedAt) ?? "",
    // D-1157: waiting, under_review or null; omitted on old payloads that never carried it.
    ...(row.reviewState === "waiting" || row.reviewState === "under_review" || row.reviewState === null ? { reviewState: row.reviewState } : {}),
    ...(coverageInviteCode ? { coverageInviteCode } : {}),
  };
};

/** D-443 (2), D-634: field whitelist for one conversation message; never a sender or recipient id. */
const conversationMessageView = (message: { id: number; body: string; createdAt: Date; isMine: boolean; moneyRequest?: true }): AgentConversationMessageView => ({
  id: message.id,
  body: message.body,
  createdAt: isoOf(message.createdAt) ?? "",
  isMine: message.isMine,
  ...(message.moneyRequest === true ? { moneyRequest: true as const } : {}),
});

const conversationRequestId = (value: string | undefined): number | null => {
  if (!value || !/^[1-9]\d*$/.test(value)) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
};

const CLARIFICATION_ERROR_STATUS: Record<PreAcceptQuestionErrorCode, number> = {
  not_available_yet: 404, invalid_input: 400, not_found: 404, claim_changed: 409, claim_ended: 409,
  question_already_sent: 409, reply_already_sent: 409, idempotency_conflict: 409, temporarily_unavailable: 503,
};

const newKey = () => `${AGENT_KEY_PREFIX}${randomBytes(32).toString("hex")}`;
const hashKey = (key: string) => createHash("sha256").update(key).digest("hex");
const DAY_MS = 24 * 60 * 60 * 1000;

/** Per-agent call caps, kept in process memory (durable money/ask limits live in the store). */
const callWindows = new Map<number, { hourStart: number; hourCount: number; dayStart: number; dayCount: number }>();
export function agentCallLimited(grantId: number, nowMs: number): boolean {
  const hour = Math.floor(nowMs / 3_600_000);
  const day = Math.floor(nowMs / DAY_MS);
  const seen = callWindows.get(grantId);
  const state = {
    hourStart: hour,
    hourCount: seen && seen.hourStart === hour ? seen.hourCount : 0,
    dayStart: day,
    dayCount: seen && seen.dayStart === day ? seen.dayCount : 0,
  };
  if (state.hourCount >= AGENT_HOURLY_CALL_CAP || state.dayCount >= AGENT_DAILY_CALL_CAP) return true;
  state.hourCount += 1;
  state.dayCount += 1;
  callWindows.set(grantId, state);
  if (callWindows.size > 10_000) callWindows.clear();
  return false;
}

/** Tests only: drop every in-process rate window. */
export function resetAgentCallWindowsForTest(): void { callWindows.clear(); }

type AgentAuth =
  | { ok: true; grant: GrantRow }
  | { ok: false; status: number; error: string; code: string; grant?: GrantRow };

async function authenticateAgent(req: Request, deps: SeekerAgentRouteDeps, nowMs: number): Promise<AgentAuth> {
  const header = typeof req.get("Authorization") === "string" ? req.get("Authorization")! : "";
  const match = /^Bearer\s+(\S+)$/.exec(header);
  const key = match ? match[1] : "";
  if (!AGENT_KEY_PATTERN.test(key)) return { ok: false, status: 401, error: AGENT_ERROR.badKey, code: AGENT_ERROR_CODE.badKey };
  const grant = await deps.store.findGrantByKeyHash(hashKey(key));
  if (!grant) return { ok: false, status: 401, error: AGENT_ERROR.badKey, code: "unknown_key" };
  if (!deps.allowedUser(grant.userId)) return { ok: false, status: 404, error: "Not found", code: "not_found" };
  if (grant.revokedAt) return { ok: false, status: 401, error: AGENT_ERROR.revoked, code: AGENT_ERROR_CODE.revoked, grant };
  if (grant.expiresAt.getTime() <= nowMs) return { ok: false, status: 401, error: AGENT_ERROR.expired, code: AGENT_ERROR_CODE.expired, grant };
  if (await deps.store.isPaused(grant.userId)) return { ok: false, status: 403, error: AGENT_ERROR.paused, code: AGENT_ERROR_CODE.paused, grant };
  if (agentCallLimited(grant.id, nowMs)) return { ok: false, status: 429, error: AGENT_ERROR.rateLimited, code: AGENT_ERROR_CODE.rateLimited, grant };
  return { ok: true, grant };
}

/**
 * D-494 (REFER-action-freshness): a work-email access verdict that still needs re-verifying is treated as
 * unverified, so the route answers its existing 403 unverified error instead of acting on the grant owner's behalf.
 */
function referrerAccessUnverified(access: unknown): boolean {
  return !access || (typeof access === "object" && access !== null
    && (access as { reverifyRequired?: unknown }).reverifyRequired === true);
}

export function registerSeekerAgentRoutes(app: Express, deps: SeekerAgentRouteDeps) {
  const nowMs = () => (deps.now ? deps.now() : Date.now());
  /** SKIPPY-7: an unwired switch reads as off, so a missing dep can never throw inside a route. */
  const autoSendOn = () => deps.autoSendEnabled?.() === true;
  const noStore = (res: Response) => res.set("Cache-Control", "private, no-store");

  // AGENT-route-error-detail (issue #7608): a dependency failure answered directly by an agent route never
  // reaches sentryErrorMiddleware, so the D-212 finish hook would record only the status line. Report the
  // closed failure - route template and reason, never an id, token, request text, file name or storage key -
  // and mark the response reported so the hook does not send the same 5xx twice. Reporting never changes the
  // answer and never throws.
  const reportAgentFailure = (res: Response, reason: string): void => {
    try {
      captureServerError(new Error("Agent route failed"), { area: "agent_route", route: routeTemplateOf(res.req), reason });
      res.locals.errorReported = true;
    } catch {
      // Leave the safe generic 5xx finish-hook fallback available.
    }
  };
  const payments = deps.agentPayments ?? createAgentPaymentRouteDeps(getDb);
  // Explicit route-level limiters on the new payment handlers (CodeQL sees them on the chain);
  // the agent-key routes also keep the existing per-grant call cap inside authenticateAgent.
  const paymentLimit = (_req: Request, res: Response) => { noStore(res).status(429).json(agentErrorBody(AGENT_ERROR_CODE.rateLimited, AGENT_ERROR.rateLimited)); };
  // CodeQL js/missing-rate-limiting (31 Dec 2026): the base grant routes below answer under a per-route limiter like
  // every other agent read; the per-grant hourly call cap inside agentGuard stays the outer bound.
  const agentBaseLimit = rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit, skip: () => !deps.enabled() });
  const checkoutIntentLimit = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  const paymentGrantLimit = rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  // Explicit route-level limiter on the withdraw handler, beside the per-grant call cap inside agentGuard.
  const withdrawLimit = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  // D-443 (2), D-634: explicit route-level limiters on the conversation handlers, beside the per-grant call cap.
  const conversationLimit = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  // One shared limiter on the reconfirm and clarification handlers, beside the per-grant call cap inside agentGuard.
  const agentActLimit = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  // D-443 (2), AGENT-ACT-smart-pitch: explicit route-level limiter on the starting-draft handler, beside the per-grant cap.
  const smartPitchLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  const pitchCardLimit = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit, skip: () => !deps.enabled() });
  // D-443 (2), AGENT-ACT-reasons-coach: explicit route-level limiter on the coach handler, beside the per-grant cap.
  const reasonsCoachLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  // D-443 (2), AGENT-ACT-skippy: explicit route-level limiter on the Skippy state read and turn handlers.
  const skippieLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  const clarificationOn = () => (deps.clarificationEnabled ? deps.clarificationEnabled() : PRE_ACCEPT_QUESTION_ENABLED);
  const referredActionsOn = () => (deps.referredDeadlineEnabled ? deps.referredDeadlineEnabled() : REFERRED_DEADLINE_ENABLED);
  const clarificationFail = (res: Response, status: number, code: PreAcceptQuestionErrorCode) =>
    noStore(res).status(status).json({ ...preAcceptQuestionErrorSchema.parse({ error: code, message: PRE_ACCEPT_QUESTION_ERRORS[code] }), code });
  const event = (input: Parameters<SeekerAgentStore["recordEvent"]>[0]) => { void deps.store.recordEvent(input).catch(() => undefined); };

  /** Agent-key guard shared by every /api/agent/v1 route. Responds and returns undefined on refusal. */
  const agentGuard = async (req: Request, res: Response, action: string): Promise<GrantRow | undefined> => {
    const auth = await authenticateAgent(req, deps, nowMs());
    if (!auth.ok) {
      if (auth.grant) event({ userId: auth.grant.userId, grantId: auth.grant.id, agentName: auth.grant.name, action, outcome: "denied", detail: auth.error });
      noStore(res).status(auth.status).json(agentErrorBody(auth.code, auth.error));
      return undefined;
    }
    await deps.store.touchLastUsed(auth.grant.id, new Date(nowMs())).catch(() => undefined);
    return auth.grant;
  };

  // ---- Agent surface (key only; never a session) ----

  app.get("/api/agent/v1/me", agentBaseLimit, async (req, res) => {
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.me");
    if (!grant) return;
    event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.me", outcome: "success" });
    noStore(res).json({ agent: grantView(grant, false, nowMs(), autoSendOn()) });
  });

  // ---- AGENT-ACT-agent-events (D-443 (2), D-21000000): the calling grant's own activity events ----
  // Same `store.listEvents(grant.userId, grant.id, 100)` rows and `eventView` shape the person's
  // GET /api/seeker/agents/:id/events route and the /agents Activity panel show, always on the
  // calling grant's own owner id and grant id (query parameters ignored). Read-only, any live grant
  // (no scope); the audit detail carries the outcome only, never an event row's detail, action,
  // request id or company domain.
  const agentEventsLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  app.get("/api/agent/v1/events", agentEventsLimit, async (req, res) => {
    const action = "agent.events_read";
    if (!deps.enabled()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    try {
      const events = await deps.store.listEvents(grant.userId, grant.id, 100);
      const view = agentAgentEventsResponseSchema.parse({ events: events.map(eventView) });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "agentEventsUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.agentEventsUnavailable, AGENT_ERROR.agentEventsUnavailable));
    }
  });

  // ---- AGENT-ACT-agent-payment-grant (D-443 (2), D-770000): the calling grant's own payment grant ----
  // Same payments.readGrantState store and strict { settings, spentReferrals } state the person's
  // GET /api/seeker/agents/:id/payment-grant route answers and the /agents payment controls read,
  // always on the calling grant's own owner id and grant id. Read-only, any live grant; setting the
  // limits stays person-only. The audit detail carries the outcome only, never the settings, scopes,
  // cap, spent count, agent name or key prefix.
  const agentPaymentGrantLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  app.get("/api/agent/v1/payment-grant", agentPaymentGrantLimit, async (req, res) => {
    const action = "agent.payment_grant_read";
    if (!deps.enabled() || !payments.enabled()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    try {
      const state = await payments.readGrantState(grant.userId, grant.id);
      const view = agentPaymentGrantStateSchema.parse(state);
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(view);
    } catch (error) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      if (error instanceof AgentPaymentError) {
        return noStore(res).status(error.status).json({ error: error.message, code: error.code });
      }
      reportAgentFailure(res, "paymentGrantUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.paymentGrantUnavailable, AGENT_ERROR.paymentGrantUnavailable));
    }
  });

  /**
   * D-178.read (D-290 R9 parity): the same list MCP's `list_my_requests` returns,
   * with the fields the seeker's own /requests page shows. Read-only, the token
   * owner's own rows only, and never referrer identity (D-019(e)). Any live
   * grant may read it, as with the MCP tool; no scope is required.
   */
  app.get("/api/agent/v1/requests", agentBaseLimit, async (req, res) => {
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.requests");
    if (!grant) return;
    try {
      const rows = await deps.listRequests(grant.userId);
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.requests", outcome: "success" });
      noStore(res).json(agentRequestsResponseSchema.parse({ requests: rows.map(requestView) }));
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.requests", outcome: "failure" });
      reportAgentFailure(res, "unavailable");
      noStore(res).status(503).json(agentErrorBody("referral_requests_unavailable", "Your referral requests are unavailable right now. Try again in a moment."));
    }
  });

  /**
   * D-443 (2), D-620: an agent holding the `send` scope withdraws the grant
   * owner's own referral request, through the same store transaction as the
   * person's own route (`withdrawCompanyReferralRequest`): the same ownership,
   * claim/closure refusal, credit refund and notifications. The response
   * whitelists the request id and withdrawn status only (no credit summary,
   * referrer, account or payment data), and the audit detail names only the
   * request id. An already-withdrawn retry answers 200 with no second refund.
   */
  app.post("/api/agent/v1/requests/:requestId/withdraw", withdrawLimit, async (req, res) => {
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.withdraw");
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.withdraw", outcome: "denied", detail: AGENT_ERROR.withdrawScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.withdrawScope, AGENT_ERROR.withdrawScope));
    }
    const rawRequestId = req.params.requestId ?? "";
    const requestId = /^[1-9]\d*$/.test(rawRequestId) ? Number(rawRequestId) : NaN;
    if (!Number.isSafeInteger(requestId) || requestId <= 0) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.withdraw", outcome: "denied", detail: "invalid request id" });
      return noStore(res).status(400).json(agentErrorBody("invalid_referral_reference", "Invalid referral reference"));
    }
    const unavailable = () => { reportAgentFailure(res, "unavailable"); return noStore(res).status(503).json(agentErrorBody("withdraw_unavailable", "Withdrawing this referral request is unavailable right now. Try again in a moment.")); }
    if (!deps.withdrawRequest) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.withdraw", outcome: "failure", detail: `request ${requestId}` });
      return unavailable();
    }
    try {
      const result = await deps.withdrawRequest(grant.userId, requestId);
      if (result.withdrawn !== true || result.status !== "withdrawn") {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.withdraw", outcome: "failure", detail: `request ${requestId}` });
        return unavailable();
      }
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.withdraw", outcome: "success", detail: `request ${requestId}` });
      const view: AgentWithdrawResultView = agentWithdrawResultSchema.parse({ requestId, status: "withdrawn" });
      return noStore(res).status(200).json(view);
    } catch (error) {
      const message = error instanceof Error ? error.message : "We could not withdraw this referral request";
      if (/not in your account/i.test(message)) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.withdraw", outcome: "denied", detail: `request ${requestId}` });
        return noStore(res).status(404).json(agentErrorBody("request_not_found", message));
      }
      if (/no longer be withdrawn|conflicts with the current state/i.test(message)) {
        const currentState = typeof error === "object" && error !== null && "currentState" in error ? (error as { currentState: unknown }).currentState : undefined;
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.withdraw", outcome: "denied", detail: `request ${requestId}` });
        return noStore(res).status(409).json({ ...agentErrorBody("request_not_withdrawable", message), ...(currentState === undefined ? {} : { currentState }) });
      }
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.withdraw", outcome: "failure", detail: `request ${requestId}` });
      return unavailable();
    }
  });

  /**
   * D-443 (2), D-634 (AGENT-ACT-conversation): the grant owner's own accepted
   * referral conversation, read on the same participant, block and post-approval
   * rules as the person's conversation route. Any live grant may read; messages
   * are whitelisted with isMine relative to the grant owner, reading marks the
   * recipient's messages read in the store, and the audit event names only the
   * request id and message count, never a message body, name or email.
   */
  app.get("/api/agent/v1/requests/:requestId/conversation", conversationLimit, async (req, res) => {
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.conversation_read");
    if (!grant) return;
    const requestId = conversationRequestId(req.params.requestId);
    if (requestId === null) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.conversation_read", outcome: "denied", detail: "invalid request id" });
      return noStore(res).status(400).json(agentErrorBody("invalid_referral_reference", "Invalid referral reference"));
    }
    const readDetail = `request ${requestId}`;
    const unavailable = () => {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.conversation_read", outcome: "failure", detail: readDetail });
      reportAgentFailure(res, "conversationUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.conversationUnavailable, AGENT_ERROR.conversationUnavailable));
    };
    if (!deps.listReferralConversation || !deps.getApprovedReferralProgressStatus || !deps.getBlockedReferralRequestIds) return unavailable();
    let blocked: boolean;
    try {
      blocked = (await deps.getBlockedReferralRequestIds(grant.userId, [requestId])).has(requestId);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.conversation_read", outcome: "failure", detail: readDetail });
      reportAgentFailure(res, "conversationBlockCheckUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.conversationBlockCheckUnavailable, AGENT_ERROR.conversationBlockCheckUnavailable));
    }
    if (blocked) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.conversation_read", outcome: "denied", detail: readDetail });
      return noStore(res).status(404).json(agentErrorBody(AGENT_ERROR_CODE.conversationBlocked, AGENT_ERROR.conversationBlocked));
    }
    try {
      const messages = await deps.listReferralConversation(grant.userId, requestId);
      const progress = await deps.getApprovedReferralProgressStatus(grant.userId, requestId);
      const view: AgentConversationView = agentConversationViewSchema.parse({
        messages: flagMoneyRequestMessages(messages).map(conversationMessageView),
        progressStatus: progress?.status ?? null,
        referenceId: progress?.referenceId ?? null,
      });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.conversation_read", outcome: "success", detail: `${readDetail}, messages ${view.messages.length}` });
      return noStore(res).json(view);
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (/not available to you/i.test(message)) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.conversation_read", outcome: "denied", detail: readDetail });
        return noStore(res).status(404).json(agentErrorBody("conversation_not_found", message));
      }
      if (/only available after the referral is accepted/i.test(message)) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.conversation_read", outcome: "denied", detail: readDetail });
        return noStore(res).status(409).json(agentErrorBody("conversation_not_open", message));
      }
      return unavailable();
    }
  });

  /**
   * D-443 (2), D-634: reply in the grant owner's accepted conversation. Needs the
   * existing `send` scope, the direct-message Idempotency-Key rule, the person's
   * 1-3,000-character body, block check and 30-per-hour sender limit; the send
   * replays the stored message for the same key and body (200, no second notice)
   * and conflicts for another body or request (409). Audit details name only the
   * request id, body length and replay flag, never message text.
   */
  app.post("/api/agent/v1/requests/:requestId/conversation", conversationLimit, async (req, res) => {
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.conversation_message_sent");
    if (!grant) return;
    const requestId = conversationRequestId(req.params.requestId);
    if (requestId === null) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.conversation_message_sent", outcome: "denied", detail: "invalid request id" });
      return noStore(res).status(400).json(agentErrorBody("invalid_referral_reference", "Invalid referral reference"));
    }
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.conversation_message_sent", outcome: "denied", detail: AGENT_ERROR.conversationScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.conversationScope, AGENT_ERROR.conversationScope));
    }
    const idempotencyKey = typeof req.get("Idempotency-Key") === "string" ? req.get("Idempotency-Key")!.trim() : "";
    if (!/^[\x21-\x7E]{16,64}$/.test(idempotencyKey)) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.conversation_message_sent", outcome: "denied", detail: "invalid idempotency key" });
      return noStore(res).status(428).json(agentErrorBody(AGENT_ERROR_CODE.conversationKey, AGENT_ERROR.conversationKey));
    }
    const body = typeof req.body?.body === "string" ? req.body.body.trim() : "";
    if (!body) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.conversation_message_sent", outcome: "denied", detail: "empty message" });
      return noStore(res).status(400).json(agentErrorBody("message_required", "Write a message before sending"));
    }
    if (body.length > 3000) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.conversation_message_sent", outcome: "denied", detail: "message too long" });
      return noStore(res).status(400).json(agentErrorBody("message_too_long", "Messages can be up to 3,000 characters"));
    }
    const detail = (replayed: boolean) => `request ${requestId}, bodyLength ${body.length}, replayed ${replayed}`;
    const unavailable = () => {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.conversation_message_sent", outcome: "failure", detail: detail(false) });
      reportAgentFailure(res, "conversationUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.conversationUnavailable, AGENT_ERROR.conversationUnavailable));
    };
    if (!deps.getBlockedReferralRequestIds || !deps.countRecentMessagesBySender || !deps.sendReferralConversationMessage) return unavailable();
    let blocked: boolean;
    try {
      blocked = (await deps.getBlockedReferralRequestIds(grant.userId, [requestId])).has(requestId);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.conversation_message_sent", outcome: "failure", detail: detail(false) });
      reportAgentFailure(res, "conversationBlockCheckUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.conversationBlockCheckUnavailable, AGENT_ERROR.conversationBlockCheckUnavailable));
    }
    if (blocked) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.conversation_message_sent", outcome: "denied", detail: detail(false) });
      return noStore(res).status(404).json(agentErrorBody(AGENT_ERROR_CODE.conversationBlocked, AGENT_ERROR.conversationBlocked));
    }
    let recentCount: number;
    try {
      recentCount = await deps.countRecentMessagesBySender(grant.userId, new Date(nowMs() - 60 * 60 * 1000));
    } catch {
      return unavailable();
    }
    if (recentCount >= 30) {
      setRetryAfter(res, 60);
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.conversation_message_sent", outcome: "denied", detail: detail(false) });
      return noStore(res).status(429).json(agentErrorBody(AGENT_ERROR_CODE.conversationRateLimited, AGENT_ERROR.conversationRateLimited));
    }
    try {
      const result = await deps.sendReferralConversationMessage(grant.userId, requestId, body, idempotencyKey);
      const replayed = result.replayed === true;
      const view: AgentConversationSendResultView = agentConversationSendResultSchema.parse({
        message: conversationMessageView({ id: result.id, body, createdAt: result.createdAt, isMine: true }),
        replayed,
      });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.conversation_message_sent", outcome: "success", detail: detail(replayed) });
      if (!replayed && isGuardedMoneyRequest(body)) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "chat.money_request_detected", outcome: "success", detail: `bodyLength ${body.length}` });
      }
      return noStore(res).status(replayed ? 200 : 201).json(view);
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (error instanceof ReferralConversationConflictError || (error instanceof Error && error.name === "ReferralConversationConflictError")) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.conversation_message_sent", outcome: "denied", detail: detail(false) });
        return noStore(res).status(409).json(agentErrorBody(AGENT_ERROR_CODE.conversationConflict, AGENT_ERROR.conversationConflict));
      }
      if (/not available to you/i.test(message)) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.conversation_message_sent", outcome: "denied", detail: detail(false) });
        return noStore(res).status(404).json(agentErrorBody("conversation_not_found", message));
      }
      if (/only available after the referral is accepted/i.test(message)) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.conversation_message_sent", outcome: "denied", detail: detail(false) });
        return noStore(res).status(409).json(agentErrorBody("conversation_not_open", message));
      }
      return unavailable();
    }
  });

  // ---- AGENT-ACT-referrer-claim (D-443 (2), D-940000): the grant owner's own claim of a pending request ----
  // The same `claimCompanyReferralRequest` transaction, blocked-pair check, refusal mapping and
  // strict `agentReferrerClaimResponseSchema` the person's POST /api/company-referrals/:requestId/claim
  // route uses, always on the grant owner's own id. The `send` scope and a verified work email are
  // required; the audit event records the outcome only — never the company domain, seeker id, role
  // or note. An identical repeat replays 200 with `replayed: true` through the service's own
  // `claim:<userId>` operation key and sends no second notice.
  const referrerClaimLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  const referrerClaimRequestId = (req: Request): number | null => {
    const raw = req.params.requestId ?? "";
    if (!/^[1-9]\d{0,9}$/.test(raw)) return null;
    const id = Number(raw);
    return Number.isSafeInteger(id) && id > 0 && id <= 2_147_483_647 ? id : null;
  };

  app.post("/api/agent/v1/requests/:requestId/claim", referrerClaimLimit, async (req, res) => {
    const action = "agent.referrer_request_claimed";
    if (!deps.enabled()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.referrerClaimScope, AGENT_ERROR.referrerClaimScope));
    }
    const requestId = referrerClaimRequestId(req);
    if (requestId === null) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
      return noStore(res).status(404).json(agentErrorBody(AGENT_ERROR_CODE.referrerClaimNotAvailable, AGENT_ERROR.referrerClaimNotAvailable));
    }
    const unavailable = () => {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "referrerClaimUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.referrerClaimUnavailable, AGENT_ERROR.referrerClaimUnavailable));
    };
    const referrerClaim = deps.referrerClaim;
    if (!referrerClaim || typeof referrerClaim.access !== "function" || typeof referrerClaim.isBlocked !== "function" || typeof referrerClaim.claim !== "function") return unavailable();
    let access: Awaited<ReturnType<NonNullable<SeekerAgentRouteDeps["referrerClaim"]>["access"]>>;
    try {
      access = await referrerClaim.access(grant.userId);
    } catch {
      return unavailable();
    }
    if (referrerAccessUnverified(access)) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.referrerClaimUnverified, AGENT_ERROR.referrerClaimUnverified));
    }
    let blocked: boolean;
    try {
      blocked = await referrerClaim.isBlocked(grant.userId, requestId);
    } catch {
      return unavailable();
    }
    if (blocked) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
      return noStore(res).status(404).json(agentErrorBody(AGENT_ERROR_CODE.referrerClaimNotAvailable, AGENT_ERROR.referrerClaimNotAvailable));
    }
    try {
      const result = await referrerClaim.claim(grant.userId, requestId);
      const view = agentReferrerClaimResponseSchema.parse({
        requestId: result.requestId,
        claimed: result.claimed,
        companyDomain: result.companyDomain,
        revision: result.revision,
        replayed: result.replayed,
      });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).status(200).json(view);
    } catch (error) {
      const message = error instanceof Error ? error.message : "This referral request is no longer available";
      const currentState = typeof error === "object" && error !== null && "currentState" in error ? (error as { currentState: unknown }).currentState : undefined;
      const capReached = error instanceof Error && error.name === "ReferralTransitionConflict" && /asks at once/i.test(message);
      const conflict = error instanceof ReferralTransitionConflict || (error instanceof Error && error.name === "ReferralTransitionConflict");
      const status = /verify your (work|company) email/i.test(message) ? 403
        : capReached || conflict || /no longer available|already claimed|already passed|conflicts with the current state|expired/i.test(message) ? 409
        : /not in your account|not found|no longer exists/i.test(message) ? 404
        : null;
      if (status === null) return unavailable();
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
      return noStore(res).status(status).json({ ...agentErrorBody(status === 403 ? "referrer_claim_unverified" : status === 409 ? "referrer_claim_conflict" : "referral_request_not_found", message), currentState });
    }
  });

  // ---- AGENT-ACT-referrer-handoff (D-443 (2), D-3100000): the grant owner's own hand-off of a claimed pending request ----
  // The same `ReferHandoffStore.handoff` transaction, `REFER_HANDOFF_ENABLED` gate, error mapping
  // and strict result schema the person's POST /api/referrer/handoff route uses, always on the
  // grant owner's own id. The `send` scope and a verified work email are required; the audit event
  // records the outcome only — never the colleague email, note text, request id, company domain,
  // seeker id or status. An identical repeat replays 200 with `replayed: true` through the store's
  // own operation key and writes no second notice.
  const referrerHandoffLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  const referrerHandoffRequestId = (req: Request): number | null => {
    const raw = req.params.requestId ?? "";
    if (!/^[1-9]\d{0,9}$/.test(raw)) return null;
    const id = Number(raw);
    return Number.isSafeInteger(id) && id > 0 && id <= 2_147_483_647 ? id : null;
  };

  app.post("/api/agent/v1/requests/:requestId/handoff", referrerHandoffLimit, async (req, res) => {
    const action = "agent.referrer_handoff";
    if (!deps.enabled() || !REFER_HANDOFF_ENABLED) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.referrerHandoffScope, AGENT_ERROR.referrerHandoffScope));
    }
    const requestId = referrerHandoffRequestId(req);
    if (requestId === null) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
      return noStore(res).status(404).json(agentErrorBody(AGENT_ERROR_CODE.referrerHandoffNotAvailable, AGENT_ERROR.referrerHandoffNotAvailable));
    }
    const parsed = agentReferrerHandoffBodySchema.safeParse(req.body);
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
      return noStore(res).status(400).json(agentErrorBody(AGENT_ERROR_CODE.referrerHandoffInvalid, AGENT_ERROR.referrerHandoffInvalid));
    }
    const unavailable = () => {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "referrerHandoffUnavailable");
      return noStore(res).status(503).json({ code: "unavailable", error: AGENT_ERROR.referrerHandoffUnavailable });
    };
    const referrerHandoff = deps.referrerHandoff;
    if (!referrerHandoff || typeof referrerHandoff.access !== "function" || typeof referrerHandoff.handoff !== "function") return unavailable();
    let access: Awaited<ReturnType<NonNullable<SeekerAgentRouteDeps["referrerHandoff"]>["access"]>>;
    try {
      access = await referrerHandoff.access(grant.userId);
    } catch {
      return unavailable();
    }
    if (referrerAccessUnverified(access)) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.referrerHandoffUnverified, AGENT_ERROR.referrerHandoffUnverified));
    }
    try {
      const result = await referrerHandoff.handoff(grant.userId, { requestId, ...parsed.data });
      const view = agentReferrerHandoffResponseSchema.parse(result);
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).status(view.replayed ? 200 : 201).json(view);
    } catch (error) {
      if (error instanceof ReferHandoffError) {
        const status = error.code === "not_available" || error.code === "colleague_not_found" ? 404 : 409;
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
        return noStore(res).status(status).json({ code: error.code, error: referHandoffErrorCopy(error.code) });
      }
      return unavailable();
    }
  });

  // ---- AGENT-ACT-referrer-decision (D-443 (2), D-750000): the grant owner's own accept or decline of a referral request ----
  // The same reviewReferralRequest / oneClickReviewReferralRequest services, verified-work-email check and
  // block check the person's POST /api/company-referrals/:requestId/review and /one-click-review routes call,
  // always on the grant owner's own user id. Both routes need the `send` scope, read an explicit official-process
  // confirmation and vouch answer on accept, and let the service's employment authority, first look, decline
  // reasons, rules lines, seeker notices, transitions and replay rules decide the outcome. The audit event
  // carries the outcome only — never the vouch answer, message, decline text, company domain, seeker id or resume.
  const referrerDecisionLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  const referrerDecisionRequestId = (req: Request): number | null => {
    const raw = req.params.requestId ?? "";
    if (!/^[1-9]\d{0,9}$/.test(raw)) return null;
    const id = Number(raw);
    return Number.isSafeInteger(id) && id > 0 && id <= 2_147_483_647 ? id : null;
  };
  const referrerDecisionConflictBody = (error: unknown): Record<string, unknown> | null => {
    const message = error instanceof Error ? error.message : "";
    const stateOf = (value: unknown) => {
      if (typeof value !== "object" || value === null) return undefined;
      const state = value as { status?: unknown; revision?: unknown };
      return typeof state.status === "string" && typeof state.revision === "number" && Number.isInteger(state.revision)
        ? { status: state.status, revision: state.revision }
        : undefined;
    };
    if (error instanceof ReferralTransitionConflict) {
      const currentState = stateOf(error.currentState);
      const code = (error as { code?: unknown }).code === "vouch_conflict" ? "vouch_conflict" as const : undefined;
      return { error: message || "This referral request can no longer be reviewed", ...(code ? { code } : {}), ...(currentState ? { currentState } : {}) };
    }
    if (/verify your work email|no longer available|another verified employee|conflicts with the current state|already passed on this referral request|Referral Request not found/i.test(message)) {
      const currentState = stateOf(typeof error === "object" && error !== null && "currentState" in error ? (error as { currentState?: unknown }).currentState : undefined);
      return { error: message, ...(currentState ? { currentState } : {}) };
    }
    return null;
  };
  const referrerDecisionApprovedAnswer = (result: AgentReferrerDecisionServiceResult) => ({
    status: "approved" as const,
    vouchBasis: parseVouchBasis(result.vouchBasis),
    replayed: result.replayed === true,
  });
  const referrerReviewAnswer = (result: AgentReferrerDecisionServiceResult) => {
    if (result.status === "approved") return referrerDecisionApprovedAnswer(result);
    const line = typeof result.line === "string" ? result.line.trim() : "";
    return {
      status: result.status === "declined" ? "declined" as const : "passed" as const,
      ...(line ? { declineMessage: line } : {}),
    };
  };
  const referrerOneClickAnswer = (result: AgentReferrerDecisionServiceResult) => {
    if (result.status === "approved") return referrerDecisionApprovedAnswer(result);
    const message = typeof result.declineMessage === "string" ? result.declineMessage.trim() : "";
    return {
      status: result.status === "declined" ? "declined" as const : "passed" as const,
      declineReason: result.declineReason,
      ...(message ? { declineMessage: message } : {}),
    };
  };

  app.post("/api/agent/v1/requests/:requestId/review", referrerDecisionLimit, async (req, res) => {
    const action = "agent.referrer_review_decided";
    if (!deps.enabled()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.referrerDecisionScope, AGENT_ERROR.referrerDecisionScope));
    }
    const requestId = referrerDecisionRequestId(req);
    if (requestId === null) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
      return noStore(res).status(404).json(agentErrorBody(AGENT_ERROR_CODE.referrerDecisionNotAvailable, AGENT_ERROR.referrerDecisionNotAvailable));
    }
    const parsed = agentReferrerReviewBodySchema.safeParse(req.body);
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
      return noStore(res).status(400).json(agentErrorBody(AGENT_ERROR_CODE.referrerDecisionInvalid, AGENT_ERROR.referrerDecisionInvalid));
    }
    const unavailable = () => {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "referrerDecisionUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.referrerDecisionUnavailable, AGENT_ERROR.referrerDecisionUnavailable));
    };
    if (!deps.referrerDecision) return unavailable();
    try {
      const access = await deps.referrerDecision.access(grant.userId);
      if (referrerAccessUnverified(access)) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
        return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.referrerDecisionUnverified, AGENT_ERROR.referrerDecisionUnverified));
      }
      if (await deps.referrerDecision.isBlocked(grant.userId, requestId)) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
        return noStore(res).status(404).json(agentErrorBody(AGENT_ERROR_CODE.referrerDecisionBlocked, AGENT_ERROR.referrerDecisionBlocked));
      }
      const input = parsed.data;
      const result = await deps.referrerDecision.review(grant.userId, {
        requestId,
        decision: input.decision,
        ...(input.message !== undefined ? { message: input.message } : {}),
        ...(input.declineRuleIndex !== undefined && input.decision === "declined" ? { declineRuleIndex: input.declineRuleIndex } : {}),
        ...(input.decision === "approved" && input.vouchBasis ? { vouchBasis: input.vouchBasis } : {}),
      });
      const view = agentReferrerReviewResponseSchema.parse(referrerReviewAnswer(result));
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(view);
    } catch (error) {
      const conflict = referrerDecisionConflictBody(error);
      if (conflict) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
        return noStore(res).status(409).json(agentReferrerDecisionConflictSchema.parse(conflict));
      }
      return unavailable();
    }
  });

  app.post("/api/agent/v1/requests/:requestId/one-click-review", referrerDecisionLimit, async (req, res) => {
    const action = "agent.referrer_review_decided";
    if (!deps.enabled()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.referrerDecisionScope, AGENT_ERROR.referrerDecisionScope));
    }
    const requestId = referrerDecisionRequestId(req);
    if (requestId === null) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
      return noStore(res).status(404).json(agentErrorBody(AGENT_ERROR_CODE.referrerDecisionNotAvailable, AGENT_ERROR.referrerDecisionNotAvailable));
    }
    const parsed = agentReferrerOneClickReviewBodySchema.safeParse(req.body);
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
      return noStore(res).status(400).json(agentErrorBody(AGENT_ERROR_CODE.referrerDecisionInvalid, AGENT_ERROR.referrerDecisionInvalid));
    }
    const unavailable = () => {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "referrerDecisionUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.referrerDecisionUnavailable, AGENT_ERROR.referrerDecisionUnavailable));
    };
    if (!deps.referrerDecision) return unavailable();
    try {
      const access = await deps.referrerDecision.access(grant.userId);
      if (referrerAccessUnverified(access)) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
        return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.referrerDecisionUnverified, AGENT_ERROR.referrerDecisionUnverified));
      }
      if (await deps.referrerDecision.isBlocked(grant.userId, requestId)) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
        return noStore(res).status(404).json(agentErrorBody(AGENT_ERROR_CODE.referrerDecisionBlocked, AGENT_ERROR.referrerDecisionBlocked));
      }
      const input = parsed.data;
      const result = await deps.referrerDecision.oneClickReview(grant.userId, {
        requestId,
        decision: input.decision,
        declineReason: input.decision === "declined" ? input.declineReason : undefined,
        passReason: input.decision === "declined" ? (input.passReason ?? null) : null,
        ...(input.declineRuleIndex !== undefined && input.decision === "declined" ? { declineRuleIndex: input.declineRuleIndex } : {}),
        ...(input.decision === "approved" && input.vouchBasis ? { vouchBasis: input.vouchBasis } : {}),
      });
      const view = agentReferrerOneClickReviewResponseSchema.parse(referrerOneClickAnswer(result));
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(view);
    } catch (error) {
      const conflict = referrerDecisionConflictBody(error);
      if (conflict) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
        return noStore(res).status(409).json(agentReferrerDecisionConflictSchema.parse(conflict));
      }
      return unavailable();
    }
  });

  // ---- AGENT-ACT-prep-note (D-443 (2), D-700000): the grant owner's own optional interview prep note ----
  // The same `loadInsiderPrepNoteStore` store, strict `insiderPrepNote*Schema` contracts and
  // `INSIDER_PREP_NOTE_ENABLED` switch the person's GET/POST /api/company-referrals/:requestId/prep-note
  // routes use, always on the grant owner's own id; a verified work email and the block check run
  // before any store read or send. Any live grant reads; sending needs the `send` scope. The audit
  // event carries only the outcome (and the POST replay flag) — never the note text, prompt
  // answers, resource URL, message id or seeker identity.
  const prepNoteLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  const prepNoteOn = () => deps.enabled() && deps.prepNote?.enabled?.() !== false;
  const prepNoteRequestId = (value: string | undefined): number | null => {
    if (!value || !/^[1-9]\d{0,9}$/.test(value)) return null;
    const id = Number(value);
    return Number.isSafeInteger(id) && id > 0 && id <= 2_147_483_647 ? id : null;
  };
  const prepNoteNotAvailable = (res: Response) => noStore(res).status(404).json(agentErrorBody(AGENT_ERROR_CODE.prepNoteNotAvailable, AGENT_ERROR.prepNoteNotAvailable));

  app.get("/api/agent/v1/requests/:requestId/prep-note", prepNoteLimit, async (req, res) => {
    const action = "agent.prep_note_read";
    if (!prepNoteOn()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    const requestId = prepNoteRequestId(req.params.requestId);
    if (requestId === null) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
      return prepNoteNotAvailable(res);
    }
    const unavailable = () => {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "prepNoteUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.prepNoteUnavailable, AGENT_ERROR.prepNoteUnavailable));
    };
    const prepNote = deps.prepNote;
    if (!prepNote || typeof prepNote.access !== "function" || typeof prepNote.store !== "function" || !deps.getBlockedReferralRequestIds) return unavailable();
    let access: Awaited<ReturnType<NonNullable<SeekerAgentRouteDeps["prepNote"]>["access"]>>;
    try {
      access = await prepNote.access(grant.userId);
    } catch {
      return unavailable();
    }
    if (referrerAccessUnverified(access)) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.prepNoteUnverified, AGENT_ERROR.prepNoteUnverified));
    }
    let blocked: boolean;
    try {
      blocked = (await deps.getBlockedReferralRequestIds(grant.userId, [requestId])).has(requestId);
    } catch {
      return unavailable();
    }
    if (blocked) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
      return prepNoteNotAvailable(res);
    }
    try {
      const store = await prepNote.store();
      if (!store || typeof store.read !== "function") return unavailable();
      const note = insiderPrepNoteReadSchema.parse(await store.read(grant.userId, requestId));
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(note);
    } catch (error) {
      if (error instanceof InsiderPrepNoteError && error.code === "not_available") {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
        return prepNoteNotAvailable(res);
      }
      return unavailable();
    }
  });

  app.post("/api/agent/v1/requests/:requestId/prep-note", prepNoteLimit, async (req, res) => {
    const action = "agent.prep_note_sent";
    if (!prepNoteOn()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.prepNoteScope, AGENT_ERROR.prepNoteScope));
    }
    const requestId = prepNoteRequestId(req.params.requestId);
    if (requestId === null) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
      return prepNoteNotAvailable(res);
    }
    const parsed = insiderPrepNoteRequestSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
      return noStore(res).status(400).json(agentErrorBody(AGENT_ERROR_CODE.prepNoteInvalid, AGENT_ERROR.prepNoteInvalid));
    }
    const unavailable = () => {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "prepNoteUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.prepNoteUnavailable, AGENT_ERROR.prepNoteUnavailable));
    };
    const prepNote = deps.prepNote;
    if (!prepNote || typeof prepNote.access !== "function" || typeof prepNote.store !== "function" || !deps.getBlockedReferralRequestIds) return unavailable();
    let access: Awaited<ReturnType<NonNullable<SeekerAgentRouteDeps["prepNote"]>["access"]>>;
    try {
      access = await prepNote.access(grant.userId);
    } catch {
      return unavailable();
    }
    if (referrerAccessUnverified(access)) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.prepNoteUnverified, AGENT_ERROR.prepNoteUnverified));
    }
    let blocked: boolean;
    try {
      blocked = (await deps.getBlockedReferralRequestIds(grant.userId, [requestId])).has(requestId);
    } catch {
      return unavailable();
    }
    if (blocked) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
      return prepNoteNotAvailable(res);
    }
    try {
      const store = await prepNote.store();
      if (!store || typeof store.send !== "function") return unavailable();
      const sent = insiderPrepNoteSendSchema.parse(await store.send(grant.userId, requestId, parsed.data));
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success", detail: `replayed ${sent.replayed}` });
      return noStore(res).status(sent.replayed ? 200 : 201).json(sent);
    } catch (error) {
      if (error instanceof InsiderPrepNoteError) {
        if (error.code === "not_available") {
          event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
          return prepNoteNotAvailable(res);
        }
        if (error.code === "already_sent") {
          event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
          return noStore(res).status(409).json(agentErrorBody(AGENT_ERROR_CODE.prepNoteAlreadySent, AGENT_ERROR.prepNoteAlreadySent));
        }
        if (error.code === "rate_limited") {
          setRetryAfter(res, 3600);
          event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
          return noStore(res).status(429).json(agentErrorBody(AGENT_ERROR_CODE.prepNoteRateLimited, AGENT_ERROR.prepNoteRateLimited));
        }
      }
      return unavailable();
    }
  });

  /**
   * D-443 (2), AGENT-ACT-landed-journey (D-885): the grant owner's own landed
   * thank-you, wall choice and pay-it-forward answer, through the same
   * `recordLandedJourney` store the person's `/api/landed/journey` route uses.
   * Needs the existing `send` scope; ownership, hired-only, 600-character, wall
   * and deliver-once rules stay single-sourced. Audit details name only the
   * request id, never the note or any referrer/person data.
   */
  const landedJourneyLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  const LANDED_JOURNEY_UNAVAILABLE = "We could not send your thank-you right now. Try again.";
  const landedRequestId = (value: string | undefined): number | null => {
    if (!value || !/^\d+$/.test(value)) return null;
    const id = Number(value);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
  };
  app.post("/api/agent/v1/requests/:requestId/landed-journey", landedJourneyLimit, async (req, res) => {
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.landed_journey");
    if (!grant) return;
    const requestId = landedRequestId(req.params.requestId);
    if (requestId === null) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.landed_journey", outcome: "denied", detail: "invalid request id" });
      return noStore(res).status(404).json(agentErrorBody("invalid_referral_reference", "Invalid referral reference"));
    }
    const detail = `request ${requestId}`;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.landed_journey", outcome: "denied", detail });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.landedJourneyScope, AGENT_ERROR.landedJourneyScope));
    }
    const rawBody = req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body as Record<string, unknown> : {};
    const suppliedId = rawBody.referralRequestId;
    if (suppliedId !== undefined && suppliedId !== requestId) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.landed_journey", outcome: "denied", detail });
      return noStore(res).status(400).json(agentErrorBody("invalid_referral_reference", "Invalid referral reference"));
    }
    const parsed = landedJourneyRequestSchema.safeParse(suppliedId === requestId ? rawBody : { ...rawBody, referralRequestId: requestId });
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.landed_journey", outcome: "denied", detail });
      return noStore(res).status(400).json(agentErrorBody("invalid_referral_reference", parsed.error.issues[0]?.message ?? "Invalid referral reference"));
    }
    const unavailable = () => {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.landed_journey", outcome: "failure", detail });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("landed_journey_unavailable", LANDED_JOURNEY_UNAVAILABLE));
    };
    if (!deps.landedJourney || !deps.getBlockedReferralRequestIds) return unavailable();
    let blocked: boolean;
    try {
      blocked = (await deps.getBlockedReferralRequestIds(grant.userId, [requestId])).has(requestId);
    } catch {
      return unavailable();
    }
    if (blocked) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.landed_journey", outcome: "denied", detail });
      return noStore(res).status(404).json(agentErrorBody("request_not_available", "This private request is not available"));
    }
    try {
      const state = landedJourneyStateSchema.parse(await deps.landedJourney.record(grant.userId, parsed.data));
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.landed_journey", outcome: "success", detail });
      return noStore(res).status(200).json(state);
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (/not available to you/i.test(message)) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.landed_journey", outcome: "denied", detail });
        return noStore(res).status(404).json(agentErrorBody("thank_you_not_available", "This thank-you is not available to you"));
      }
      if (/marks the referral request as hired/i.test(message)) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.landed_journey", outcome: "denied", detail });
        return noStore(res).status(409).json(agentErrorBody("thank_you_not_open", "A thank-you opens once your referrer marks the referral request as hired"));
      }
      return unavailable();
    }
  });

  /**
   * D-443 (2), D-635 (AGENT-ACT-progress): an agent holding the `send` scope records
   * a factual milestone on the grant owner's own accepted request through the same
   * `updateReferralProgress` transaction the person's conversation route calls. The
   * strict progress view keeps only status, revision and replay flags; the audit
   * detail names the request id and status only.
   */
  const progressLimit = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  app.post("/api/agent/v1/requests/:requestId/progress", progressLimit, async (req, res) => {
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.progress");
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.progress", outcome: "denied", detail: AGENT_ERROR.progressScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.progressScope, AGENT_ERROR.progressScope));
    }
    const rawId = req.params.requestId ?? "";
    const requestId = /^[1-9]\d*$/.test(rawId) ? Number(rawId) : NaN;
    const statusInput: unknown = req.body?.status;
    const badInput = (detail: string, message: string) => {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.progress", outcome: "denied", detail });
      return noStore(res).status(400).json(agentErrorBody("invalid_progress_input", message));
    };
    if (!Number.isSafeInteger(requestId) || requestId <= 0 || !isReferralProgressUpdateStatus(statusInput)) {
      return badInput("invalid progress input", "Choose a real referral progress milestone");
    }
    const status = statusInput;
    const referenceId = normalizeReferenceId(req.body?.referenceId);
    if (referenceId === undefined || (referenceId !== null && status !== "intro_made")) {
      return badInput(`request ${requestId} ${status}`, REFERENCE_ID_ERROR);
    }
    const detail = `request ${requestId} ${status}`;
    const unavailable = () => { reportAgentFailure(res, "unavailable"); return noStore(res).status(503).json(agentErrorBody("progress_unavailable", "Referral progress updates are unavailable right now")); }
    try {
      const blocked = await (deps.getBlockedRequestIds ?? defaultGetBlockedRequestIds)(grant.userId, [requestId]);
      if (blocked.has(requestId)) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.progress", outcome: "denied", detail });
        return noStore(res).status(404).json(agentErrorBody("request_not_available", "This private request is not available"));
      }
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.progress", outcome: "failure", detail });
      return unavailable();
    }
    if (!deps.recordProgress) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.progress", outcome: "failure", detail });
      return unavailable();
    }
    try {
      const result = await deps.recordProgress(grant.userId, { requestId, status, referenceId });
      const progress = agentProgressResultSchema.parse({ status: result.status, revision: result.revision, replayed: result.replayed, changed: result.changed });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.progress", outcome: "success", detail });
      return noStore(res).status(200).json({ progress });
    } catch (error) {
      const message = error instanceof Error ? error.message : "We could not record this referral progress";
      if (/Database unavailable/i.test(message)) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.progress", outcome: "failure", detail });
        return unavailable();
      }
      if (/only available after the referral is accepted|not available to you/i.test(message)) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.progress", outcome: "denied", detail });
        return noStore(res).status(403).json(agentErrorBody("request_not_available", message));
      }
      const currentState = typeof error === "object" && error !== null && "currentState" in error ? (error as { currentState: unknown }).currentState : undefined;
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.progress", outcome: "denied", detail });
      return noStore(res).status(409).json({ ...agentErrorBody("progress_conflict", message), ...(currentState === undefined ? {} : { currentState }) });
    }
  });

  // ---- D-443 (2), AGENT-ACT-outcomes: the person's own referral outcome state ----
  // Same strict state and write receipt the person's own outcome routes return, through
  // the same store functions scoped by the grant owner's user id. Sharing an outcome with
  // the referrer or company counts stays in the person's own signed-in session; an agent
  // never proves a referrer's work-email session and never gets more access than the person.
  const outcomesOn = () => (deps.outcomesEnabled ? deps.outcomesEnabled() : REFERRAL_OUTCOMES_ENABLED);
  const outcomeLimit = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  const outcomeFail = (res: Response, status: number, body: ReferralOutcomeError) =>
    noStore(res).status(status).json(referralOutcomeErrorSchema.parse(body));
  const outcomeRequestId = (req: Request): number => {
    const raw = req.params.requestId ?? "";
    return /^[1-9]\d*$/.test(raw) ? Number(raw) : NaN;
  };

  app.get("/api/agent/v1/requests/:requestId/outcomes", outcomeLimit, async (req, res) => {
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    if (!outcomesOn()) return outcomeFail(res, 404, { error: "not_available" });
    const grant = await agentGuard(req, res, "agent.outcome");
    if (!grant) return;
    const requestId = outcomeRequestId(req);
    if (!Number.isSafeInteger(requestId) || requestId <= 0) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.outcome", outcome: "denied", detail: "invalid request id" });
      return outcomeFail(res, 400, { error: "invalid_input" });
    }
    const detail = `request ${requestId}`;
    const unavailable = () => {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.outcome", outcome: "failure", detail });
      return outcomeFail(res, 503, { error: "temporarily_unavailable" });
    };
    if (!deps.readOutcome) return unavailable();
    let result: ReferralOutcomeReadStoreResult;
    try {
      result = await deps.readOutcome({ requestId, actorUserId: grant.userId, referrerSessionFresh: false });
    } catch {
      return unavailable();
    }
    if (!result.ok) {
      const status = result.error === "not_available" ? 404 : result.error === "work_email_code_required" ? 403 : result.error === "invalid_input" ? 400 : 503;
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.outcome", outcome: result.error === "temporarily_unavailable" ? "failure" : "denied", detail });
      return outcomeFail(res, status, { error: result.error });
    }
    const state = referralOutcomeStateSchema.safeParse(result.state);
    if (!state.success) return unavailable();
    event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.outcome", outcome: "success", detail });
    return noStore(res).status(200).json(state.data);
  });

  app.put("/api/agent/v1/requests/:requestId/outcomes", outcomeLimit, async (req, res) => {
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    if (!outcomesOn()) return outcomeFail(res, 404, { error: "not_available" });
    const grant = await agentGuard(req, res, "agent.outcome");
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.outcome", outcome: "denied", detail: AGENT_ERROR.outcomeScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.outcomeScope, AGENT_ERROR.outcomeScope));
    }
    const requestId = outcomeRequestId(req);
    if (!Number.isSafeInteger(requestId) || requestId <= 0) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.outcome", outcome: "denied", detail: "invalid request id" });
      return outcomeFail(res, 400, { error: "invalid_input" });
    }
    const parsed = referralOutcomeWriteSchema.safeParse(req.body === undefined ? {} : req.body);
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.outcome", outcome: "denied", detail: `request ${requestId} invalid input` });
      return outcomeFail(res, 400, { error: "invalid_input" });
    }
    const input = parsed.data;
    const detail = `request ${requestId} ${input.value ?? "cleared"}`;
    if (input.shareWithPartner || input.includeInCompanyCounts) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.outcome", outcome: "denied", detail: `${detail} sharing refused` });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.outcomeSharing, AGENT_ERROR.outcomeSharing));
    }
    const unavailable = () => {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.outcome", outcome: "failure", detail });
      return outcomeFail(res, 503, { error: "temporarily_unavailable" });
    };
    if (!deps.writeOutcome) return unavailable();
    let result: ReferralOutcomeWriteStoreResult;
    try {
      result = await deps.writeOutcome({ requestId, actorUserId: grant.userId, input, referrerSessionFresh: false });
    } catch {
      return unavailable();
    }
    if (!result.ok) {
      if (result.error === "revision_conflict") {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.outcome", outcome: "denied", detail: `${detail} revision conflict ${result.revision}` });
        return outcomeFail(res, 409, { error: "revision_conflict", revision: result.revision });
      }
      const status = result.error === "not_available" ? 404 : result.error === "work_email_code_required" ? 403 : result.error === "invalid_input" ? 400 : result.error === "temporarily_unavailable" ? 503 : 409;
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.outcome", outcome: result.error === "temporarily_unavailable" ? "failure" : "denied", detail });
      return outcomeFail(res, status, { error: result.error });
    }
    const receipt = referralOutcomeWriteResultSchema.safeParse(result.result);
    if (!receipt.success) return unavailable();
    event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.outcome", outcome: "success", detail: `${detail} revision ${receipt.data.revision} replayed ${receipt.data.replayed}` });
    return noStore(res).status(200).json(receipt.data);
  });

  /**
   * D-443 (2), D-627: an agent holding the `send` scope confirms the grant
   * owner's waiting request through the same person-owned transaction as the
   * person's own Confirm control (`reconfirmWaitingAsk`): the same ownership,
   * awaiting-state, idempotency, notification and delivery rules. Answers 200
   * `{ requestId, confirmed: true }` on success and on the store's idempotent
   * retry (no second delivery or spend); a missing request is 404 and a
   * not-awaiting/disabled refusal is 409 with the store's own message. Audit
   * detail names only the request id.
   */
  app.post("/api/agent/v1/requests/:requestId/reconfirm", agentActLimit, async (req, res) => {
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.reconfirm");
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.reconfirm", outcome: "denied", detail: AGENT_ERROR.confirmScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.confirmScope, AGENT_ERROR.confirmScope));
    }
    const rawRequestId = req.params.requestId ?? "";
    const requestId = /^[1-9]\d*$/.test(rawRequestId) ? Number(rawRequestId) : NaN;
    if (!Number.isSafeInteger(requestId) || requestId <= 0) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.reconfirm", outcome: "denied", detail: "invalid request id" });
      return noStore(res).status(400).json(agentErrorBody("invalid_referral_reference", "Invalid referral reference"));
    }
    const unavailable = () => { reportAgentFailure(res, "unavailable"); return noStore(res).status(503).json(agentErrorBody("confirm_referred_unavailable", "Confirming this referral request is unavailable right now. Try again in a moment.")); }
    if (!deps.reconfirmRequest) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.reconfirm", outcome: "failure", detail: `request ${requestId}` });
      return unavailable();
    }
    try {
      const result = await deps.reconfirmRequest(grant.userId, requestId);
      if (result?.confirmed !== true || result.requestId !== requestId) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.reconfirm", outcome: "failure", detail: `request ${requestId}` });
        return unavailable();
      }
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.reconfirm", outcome: "success", detail: `request ${requestId}` });
      const view: AskReconfirmResponse = askReconfirmResponseSchema.parse({ requestId, confirmed: true });
      return noStore(res).status(200).json(view);
    } catch (error) {
      if (error instanceof AskReconfirmError) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.reconfirm", outcome: "denied", detail: `request ${requestId}` });
        return noStore(res).status(error.reason === "missing" ? 404 : 409).json(agentErrorBody(error.reason === "missing" ? "request_not_found" : error.reason === "disabled" ? "reconfirm_not_available" : "reconfirm_conflict", error.message));
      }
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.reconfirm", outcome: "failure", detail: `request ${requestId}` });
      return unavailable();
    }
  });

  /**
   * D-443 (2), D-630 (AGENT-ACT-confirm-referred): an agent holding the `send`
   * scope confirms the grant owner's referral email through the same person-owned
   * transaction as the person's own Confirm control (`confirmReferredBySeekerForUser`):
   * the same ownership, accepted-state, idempotency, `intro_made` transition,
   * notification and 5-day Referred clock rules. Answers 200 `{ confirmed, replayed }`
   * on success and on the store's idempotent replay; a missing request is 404 and a
   * not-accepted/state conflict is 409 with the store's own message and currentState.
   * Audit detail names only the request id and the confirmed/replayed booleans.
   */
  app.post("/api/agent/v1/requests/:requestId/confirm-referred", agentActLimit, async (req, res) => {
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.confirm_referred");
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.confirm_referred", outcome: "denied", detail: AGENT_ERROR.confirmReferredScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.confirmReferredScope, AGENT_ERROR.confirmReferredScope));
    }
    const rawRequestId = req.params.requestId ?? "";
    const requestId = /^[1-9]\d*$/.test(rawRequestId) ? Number(rawRequestId) : NaN;
    if (!Number.isSafeInteger(requestId) || requestId <= 0) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.confirm_referred", outcome: "denied", detail: "invalid request id" });
      return noStore(res).status(400).json(agentErrorBody("invalid_referral_reference", "Invalid referral reference"));
    }
    if (!referredActionsOn()) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.confirm_referred", outcome: "denied", detail: `request ${requestId}` });
      return noStore(res).status(409).json({ code: "not_available_yet", error: "This option is not available yet. Nothing has changed." });
    }
    const unavailable = () => { reportAgentFailure(res, "unavailable"); return noStore(res).status(503).json(agentErrorBody("confirm_referred_email_unavailable", "Confirming this referral email is unavailable right now. Try again in a moment.")); }
    if (!deps.confirmReferredRequest) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.confirm_referred", outcome: "failure", detail: `request ${requestId}` });
      return unavailable();
    }
    try {
      const result = await deps.confirmReferredRequest(grant.userId, requestId);
      const view: AgentConfirmReferredResultView = agentConfirmReferredResultSchema.parse({ confirmed: result.confirmed === true, replayed: result.replayed === true });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.confirm_referred", outcome: "success", detail: `request ${requestId} confirmed=${view.confirmed} replayed=${view.replayed}` });
      return noStore(res).status(200).json(view);
    } catch (error) {
      const message = error instanceof Error ? error.message : "We could not confirm this referral email";
      if (/Database unavailable/i.test(message)) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.confirm_referred", outcome: "failure", detail: `request ${requestId}` });
        return unavailable();
      }
      if (/not in your account|not found|no longer exists/i.test(message)) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.confirm_referred", outcome: "denied", detail: `request ${requestId}` });
        return noStore(res).status(404).json(agentErrorBody("request_not_found", message));
      }
      const currentState = typeof error === "object" && error !== null && "currentState" in error ? (error as { currentState: unknown }).currentState : undefined;
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.confirm_referred", outcome: "denied", detail: `request ${requestId}` });
      return noStore(res).status(409).json({ ...agentErrorBody("confirm_referred_conflict", message), ...(currentState === undefined ? {} : { currentState }) });
    }
  });

  // ---- AGENT-ACT-extend-referred-deadline (D-443 (2), D-2600000): the grant owner's own Referred deadline extension ----
  // The same `extendReferredDeadlineForUser` transaction, verified-work-email check and block check the
  // person's POST /api/company-referrals/:requestId/extend-referred-deadline route calls, always on the
  // grant owner's own user id: once per acceptance, only before the deadline, and a repeat replays the
  // service's own `{ extended: false, replayed: true }` with no second transition. Needs the `send` scope.
  // The audit event carries the outcome only — never company domain, seeker id, role, note or deadline value.
  const extendDeadlineLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  app.post("/api/agent/v1/requests/:requestId/extend-referred-deadline", extendDeadlineLimit, async (req, res) => {
    const action = "agent.referrer_request_deadline_extended";
    if (!deps.enabled()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.extendDeadlineScope, AGENT_ERROR.extendDeadlineScope));
    }
    const rawRequestId = req.params.requestId ?? "";
    const requestId = /^[1-9]\d{0,9}$/.test(rawRequestId) ? Number(rawRequestId) : NaN;
    if (!Number.isSafeInteger(requestId) || requestId <= 0 || requestId > 2_147_483_647) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
      return noStore(res).status(404).json(agentErrorBody(AGENT_ERROR_CODE.extendDeadlineNotAvailable, AGENT_ERROR.extendDeadlineNotAvailable));
    }
    if (!referredActionsOn()) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
      return noStore(res).status(409).json({ code: "not_available_yet", error: "This option is not available yet. Nothing has changed." });
    }
    const unavailable = () => {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "extendDeadlineUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.extendDeadlineUnavailable, AGENT_ERROR.extendDeadlineUnavailable));
    };
    const dep = deps.referrerExtendDeadline;
    if (!dep) return unavailable();
    try {
      const access = await dep.access(grant.userId);
      if (!access) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
        return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.extendDeadlineUnverified, AGENT_ERROR.extendDeadlineUnverified));
      }
      if (await dep.isBlocked(grant.userId, requestId)) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
        return noStore(res).status(404).json(agentErrorBody(AGENT_ERROR_CODE.extendDeadlineNotAvailable, AGENT_ERROR.extendDeadlineNotAvailable));
      }
      const result = await dep.extend(grant.userId, requestId, nowMs());
      const view = agentExtendReferredDeadlineResponseSchema.parse({ extended: result.extended === true, replayed: result.replayed === true });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(view);
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (/not in your account|not found|no longer exists/i.test(message)) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
        return noStore(res).status(404).json(agentErrorBody(AGENT_ERROR_CODE.extendDeadlineNotAvailable, AGENT_ERROR.extendDeadlineNotAvailable));
      }
      const stateOf = (value: unknown) => {
        if (typeof value !== "object" || value === null) return undefined;
        const state = value as { status?: unknown; revision?: unknown };
        return typeof state.status === "string" && typeof state.revision === "number" && Number.isInteger(state.revision)
          ? { status: state.status, revision: state.revision }
          : undefined;
      };
      const currentState = stateOf((error as { currentState?: unknown } | null)?.currentState);
      if (error instanceof ReferralTransitionConflict || (typeof error === "object" && error !== null && "currentState" in error)) {
        const body = agentExtendReferredDeadlineConflictSchema.parse({
          error: message || "This referral request is no longer available",
          ...(currentState ? { currentState } : {}),
        });
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
        return noStore(res).status(409).json(body);
      }
      return unavailable();
    }
  });

  /**
   * D-443 (2), D-2700000 (AGENT-ACT-referrer-step-back): an agent holding the `send`
   * scope steps back from the grant owner's own accepted referral through the same
   * person-owned transaction as the referrer's own Step back (`stepBackFromReferralForUser`):
   * the same ownership, accepted-state, `stepped_back` reopen, document-grant revocation,
   * rules refund, slot release and seeker notice rules. Answers 200 `{ steppedBack, reason }`
   * on success (a repeat on an already-reopened request answers `{ steppedBack: false,
   * reason: null }` with no second transition); a missing or foreign request is 404 with the
   * service's message and a state conflict is 409 with the service's own message and
   * currentState when present. Audit detail names only the request id and the
   * steppedBack/reason values.
   */
  app.post("/api/agent/v1/requests/:requestId/step-back", agentActLimit, async (req, res) => {
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.referrer_step_back");
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.referrer_step_back", outcome: "denied", detail: AGENT_ERROR.referrerStepBackScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.referrerStepBackScope, AGENT_ERROR.referrerStepBackScope));
    }
    const rawRequestId = req.params.requestId ?? "";
    const requestId = /^[1-9]\d*$/.test(rawRequestId) ? Number(rawRequestId) : NaN;
    if (!Number.isSafeInteger(requestId) || requestId <= 0) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.referrer_step_back", outcome: "denied", detail: "invalid request id" });
      return noStore(res).status(400).json(agentErrorBody("invalid_referral_reference", "Invalid referral reference"));
    }
    if (!referredActionsOn()) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.referrer_step_back", outcome: "denied", detail: `request ${requestId}` });
      return noStore(res).status(409).json({ code: "not_available_yet", error: "This option is not available yet. Nothing has changed." });
    }
    const unavailable = () => { reportAgentFailure(res, "referrerStepBackUnavailable"); return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.referrerStepBackUnavailable, AGENT_ERROR.referrerStepBackUnavailable)); }
    if (!deps.stepBackRequest) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.referrer_step_back", outcome: "failure", detail: `request ${requestId}` });
      return unavailable();
    }
    try {
      const result = await deps.stepBackRequest(grant.userId, requestId);
      const view: AgentReferrerStepBackResultView = agentReferrerStepBackResultSchema.parse({ steppedBack: result.lapsed === true, reason: result.reason ?? null });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.referrer_step_back", outcome: "success", detail: `request ${requestId} steppedBack=${view.steppedBack} reason=${view.reason ?? "null"}` });
      return noStore(res).status(200).json(view);
    } catch (error) {
      const message = error instanceof Error ? error.message : "We could not step back from this referral";
      if (/Database unavailable/i.test(message)) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.referrer_step_back", outcome: "failure", detail: `request ${requestId}` });
        return unavailable();
      }
      if (/not in your account|not found|no longer exists/i.test(message)) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.referrer_step_back", outcome: "denied", detail: `request ${requestId}` });
        return noStore(res).status(404).json(agentErrorBody("request_not_found", message));
      }
      const hasCurrentState = typeof error === "object" && error !== null && "currentState" in error;
      if (hasCurrentState) {
        const currentState = (error as { currentState: unknown }).currentState;
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.referrer_step_back", outcome: "denied", detail: `request ${requestId}` });
        return noStore(res).status(409).json({ ...agentErrorBody("referrer_step_back_conflict", message), ...(currentState === undefined ? {} : { currentState }) });
      }
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.referrer_step_back", outcome: "failure", detail: `request ${requestId}` });
      return unavailable();
    }
  });

  /**
   * D-443 (2), D-627: the grant owner's live pre-accept clarification exchange
   * (CLARIFY, D-475) through the person's own store read (`readPreAcceptQuestion`).
   * Any live grant may read it, as with `GET /requests`; the store limits a
   * seeker to their own claim's exchange and returns `unavailable` otherwise.
   * D-443 (2), AGENT-ACT-pre-accept-question-ask: after the same verified
   * work-email access check the sibling referrer routes use, a claiming
   * verified referrer reads the same `can_ask` state or exchange a fresh
   * work-email session gets; an unverified owner or non-claimant keeps the
   * closed `unavailable` state.
   * The one-line rollback (`PRE_ACCEPT_QUESTION_ENABLED = false`) answers plain
   * 404 like the other switched-off agent routes. Audit detail is the request id only.
   */
  app.get("/api/agent/v1/requests/:requestId/pre-accept-question", agentActLimit, async (req, res) => {
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    if (!clarificationOn()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.clarify_read");
    if (!grant) return;
    const rawRequestId = req.params.requestId ?? "";
    const requestId = /^[1-9]\d*$/.test(rawRequestId) ? Number(rawRequestId) : NaN;
    if (!Number.isSafeInteger(requestId) || requestId <= 0) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.clarify_read", outcome: "denied", detail: "invalid request id" });
      return clarificationFail(res, 400, "invalid_input");
    }
    const unavailable = () => {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.clarify_read", outcome: "failure", detail: `request ${requestId}` });
      return clarificationFail(res, 503, "temporarily_unavailable");
    };
    let referrerSessionFresh = false;
    if (deps.clarificationAccess) {
      try {
        referrerSessionFresh = !referrerAccessUnverified(await deps.clarificationAccess(grant.userId));
      } catch {
        return unavailable();
      }
    }
    if (!deps.readClarification) return unavailable();
    let result: PreAcceptQuestionReadStoreResult;
    try {
      result = await deps.readClarification({ requestId, actorUserId: grant.userId, referrerSessionFresh });
    } catch {
      return unavailable();
    }
    if (!result.ok) {
      // A referrer work-code step is never an agent path: answer the closed unavailable state.
      if (result.error === "work_email_code_required") {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.clarify_read", outcome: "success", detail: `request ${requestId}` });
        return noStore(res).status(200).json(preAcceptQuestionReadSchema.parse({ state: "unavailable" }));
      }
      if (result.error === "invalid_input") {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.clarify_read", outcome: "denied", detail: `request ${requestId}` });
        return clarificationFail(res, 400, "invalid_input");
      }
      return unavailable();
    }
    const parsed = preAcceptQuestionReadSchema.safeParse(result.state);
    if (!parsed.success) return unavailable();
    event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.clarify_read", outcome: "success", detail: `request ${requestId}` });
    return noStore(res).status(200).json(parsed.data);
  });

  /**
   * D-443 (2), AGENT-ACT-pre-accept-question-ask: the claiming verified referrer's
   * one anonymous pre-accept question (CLARIFY, D-475) through the person's own
   * store ask (`askPreAcceptQuestion`), beside the reply route. Needs the existing
   * `send` scope and the grant owner's verified work email (the same
   * `getVerifiedWorkEmailAccess` check the sibling referrer routes use); the
   * agent has no browser work-code step-up, so that verified access is the
   * authority and the store runs with `referrerSessionFresh: true`. The store
   * keeps every rule (ownership, live claim, `claimEventId` match, pair, blocks,
   * own-employer guard, sandbox, deadline, one question per claim, idempotent
   * replay, notification and outbox). Refusals carry the person route's closed
   * codes and fixed messages; the audit event records the outcome and the
   * request id only, never the question text, a name, an email or a document.
   */
  app.post("/api/agent/v1/requests/:requestId/pre-accept-question", agentActLimit, async (req, res) => {
    const action = "agent.clarify_ask";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    if (!clarificationOn()) return clarificationFail(res, 404, "not_available_yet");
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: AGENT_ERROR.clarifyAskScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.clarifyAskScope, AGENT_ERROR.clarifyAskScope));
    }
    const rawRequestId = req.params.requestId ?? "";
    const requestId = /^[1-9]\d*$/.test(rawRequestId) ? Number(rawRequestId) : NaN;
    if (!Number.isSafeInteger(requestId) || requestId <= 0) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid request id" });
      return clarificationFail(res, 400, "invalid_input");
    }
    const parsedBody = preAcceptQuestionAskSchema.safeParse(req.body === undefined ? {} : req.body);
    if (!parsedBody.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid input" });
      return clarificationFail(res, 400, "invalid_input");
    }
    const unavailable = (): Response => {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure", detail: `request ${requestId}` });
      reportAgentFailure(res, "clarifyAskUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.clarifyAskUnavailable, AGENT_ERROR.clarifyAskUnavailable));
    };
    const storeUnavailable = (): Response => {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure", detail: `request ${requestId}` });
      return clarificationFail(res, 503, "temporarily_unavailable");
    };
    if (!deps.askClarification || !deps.clarificationAccess) return unavailable();
    let access: unknown;
    try {
      access = await deps.clarificationAccess(grant.userId);
    } catch {
      return unavailable();
    }
    if (referrerAccessUnverified(access)) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: `request ${requestId}` });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.clarifyAskUnverified, AGENT_ERROR.clarifyAskUnverified));
    }
    let result: PreAcceptQuestionMutationStoreResult;
    try {
      result = await deps.askClarification({ requestId, actorUserId: grant.userId, input: parsedBody.data, referrerSessionFresh: true });
    } catch {
      return storeUnavailable();
    }
    if (!result.ok) {
      if (result.error === "work_email_code_required") {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: `request ${requestId}` });
        return clarificationFail(res, 404, "not_found");
      }
      const outcome = result.error === "temporarily_unavailable" ? "failure" : "denied";
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome, detail: `request ${requestId}` });
      return clarificationFail(res, CLARIFICATION_ERROR_STATUS[result.error], result.error);
    }
    const parsed = preAcceptQuestionMutationSchema.safeParse(result.result);
    if (!parsed.success) return storeUnavailable();
    event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success", detail: `request ${requestId}` });
    return noStore(res).status(200).json(parsed.data);
  });

  /**
   * D-443 (2), D-627: the grant owner's one reply to the claiming employee's
   * anonymous pre-accept question, through the person's own store reply
   * (`replyPreAcceptQuestion`): the store keeps the claim deadline, one-reply,
   * idempotency and pair rules. Needs the existing `send` scope; body parsed by
   * the shared strict `preAcceptQuestionReplySchema`; refusals carry the
   * person route's closed codes and fixed messages. Audit detail is the
   * request id only and never the reply or question text.
   */
  app.post("/api/agent/v1/requests/:requestId/pre-accept-question/reply", agentActLimit, async (req, res) => {
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    if (!clarificationOn()) return clarificationFail(res, 404, "not_available_yet");
    const grant = await agentGuard(req, res, "agent.clarify_reply");
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.clarify_reply", outcome: "denied", detail: AGENT_ERROR.confirmScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.confirmScope, AGENT_ERROR.confirmScope));
    }
    const rawRequestId = req.params.requestId ?? "";
    const requestId = /^[1-9]\d*$/.test(rawRequestId) ? Number(rawRequestId) : NaN;
    if (!Number.isSafeInteger(requestId) || requestId <= 0) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.clarify_reply", outcome: "denied", detail: "invalid request id" });
      return clarificationFail(res, 400, "invalid_input");
    }
    const parsedBody = preAcceptQuestionReplySchema.safeParse(req.body === undefined ? {} : req.body);
    if (!parsedBody.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.clarify_reply", outcome: "denied", detail: "invalid input" });
      return clarificationFail(res, 400, "invalid_input");
    }
    const unavailable = () => {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.clarify_reply", outcome: "failure", detail: `request ${requestId}` });
      return clarificationFail(res, 503, "temporarily_unavailable");
    };
    if (!deps.replyClarification) return unavailable();
    let result: PreAcceptQuestionMutationStoreResult;
    try {
      result = await deps.replyClarification({ requestId, actorUserId: grant.userId, input: parsedBody.data });
    } catch {
      return unavailable();
    }
    if (!result.ok) {
      if (result.error === "work_email_code_required") {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.clarify_reply", outcome: "denied", detail: `request ${requestId}` });
        return clarificationFail(res, 404, "not_found");
      }
      const outcome = result.error === "temporarily_unavailable" ? "failure" : "denied";
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.clarify_reply", outcome, detail: `request ${requestId}` });
      return clarificationFail(res, CLARIFICATION_ERROR_STATUS[result.error], result.error);
    }
    const parsed = preAcceptQuestionMutationSchema.safeParse(result.result);
    if (!parsed.success) return unavailable();
    event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.clarify_reply", outcome: "success", detail: `request ${requestId}` });
    return noStore(res).status(200).json(parsed.data);
  });

  // ---- D-443 (2), D-629 (AGENT-ACT-interests): the "Interested in you" inbox ----
  // Same strict inbox, banded quote and `decide` store the person's own routes call,
  // always scoped by the grant owner's user id. No referrer identity, no foreign
  // interests, no second creator; accept needs `send` + the grant's auto-send opt-in
  // and stays inside the grant's existing limits. Off means 404 before identity.
  const openReferralsOn = () => deps.openReferralInterests?.enabled?.() ?? OPEN_TO_REFERRALS_ENABLED;
  const interestLimit = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  const interestRefOf = (req: Request): string | null => {
    const parsed = z.uuid().safeParse(req.params.interestRef);
    return parsed.success ? parsed.data : null;
  };
  const interestError = (res: Response, error: unknown): Response => {
    if (error instanceof OpenReferralInterestError) {
      if (error.code === "not_found") return noStore(res).status(404).json({ code: error.code, error: error.message });
      if (error.code === "insufficient_credits") return noStore(res).status(402).json({ code: error.code, error: error.message });
      if (error.code === "identity_unavailable") return noStore(res).status(403).json({ code: error.code, error: error.message });
      if (error.code === "storage_unavailable") {
        reportAgentFailure(res, "interestUnavailable");
        return noStore(res).status(503).json({ code: error.code, error: error.message || AGENT_ERROR.interestUnavailable });
      }
      return noStore(res).status(409).json({ code: error.code, error: error.message, ...(error.currentCost ? { currentCost: error.currentCost } : {}) });
    }
    reportAgentFailure(res, "interestUnavailable");
    return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.interestUnavailable, AGENT_ERROR.interestUnavailable));
  };

  app.get("/api/agent/v1/interests", interestLimit, async (req, res) => {
    if (!deps.enabled() || !openReferralsOn()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.interests");
    if (!grant) return;
    if (!deps.openReferralInterests) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.interests", outcome: "failure" });
      reportAgentFailure(res, "interestUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.interestUnavailable, AGENT_ERROR.interestUnavailable));
    }
    try {
      const inbox = openReferralSeekerInboxSchema.parse(await deps.openReferralInterests.inbox(grant.userId));
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.interests", outcome: "success" });
      return noStore(res).json(inbox);
    } catch (error) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.interests", outcome: "failure" });
      return interestError(res, error);
    }
  });

  app.get("/api/agent/v1/interests/:interestRef/quote", interestLimit, async (req, res) => {
    if (!deps.enabled() || !openReferralsOn()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.interest_quote");
    if (!grant) return;
    const ref = interestRefOf(req);
    if (!ref) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.interest_quote", outcome: "denied", detail: "invalid interest reference" });
      return noStore(res).status(404).json(agentErrorBody(AGENT_ERROR_CODE.interestNotFound, AGENT_ERROR.interestNotFound));
    }
    if (!deps.openReferralInterests) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.interest_quote", outcome: "failure", detail: `interest ${ref}` });
      reportAgentFailure(res, "interestUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.interestUnavailable, AGENT_ERROR.interestUnavailable));
    }
    try {
      const inbox = openReferralSeekerInboxSchema.parse(await deps.openReferralInterests.inbox(grant.userId));
      const interest = inbox.interests.find(item => item.interestRef === ref);
      if (!interest) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.interest_quote", outcome: "denied", detail: `interest ${ref}` });
        return noStore(res).status(404).json(agentErrorBody(AGENT_ERROR_CODE.interestNotFound, AGENT_ERROR.interestNotFound));
      }
      if (interest.state !== "open") {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.interest_quote", outcome: "denied", detail: `interest ${ref}` });
        return noStore(res).status(409).json({ code: "interest_closed", error: AGENT_ERROR.interestClosed });
      }
      const quote = bandedAskQuoteSchema.parse(await deps.openReferralInterests.quote(grant.userId, interest.targetRole.catalogJobId));
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.interest_quote", outcome: "success", detail: `interest ${ref}` });
      return noStore(res).json(quote);
    } catch (error) {
      if (error instanceof OpenReferralInterestError) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.interest_quote", outcome: error.code === "storage_unavailable" ? "failure" : "denied", detail: `interest ${ref}` });
        return interestError(res, error);
      }
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.interest_quote", outcome: "failure", detail: `interest ${ref}` });
      reportAgentFailure(res, "interestUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.interestUnavailable, AGENT_ERROR.interestUnavailable));
    }
  });

  app.post("/api/agent/v1/interests/:interestRef/decision", interestLimit, async (req, res) => {
    if (!deps.enabled() || !openReferralsOn()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.interest_decision");
    if (!grant) return;
    const ref = interestRefOf(req);
    if (!ref) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.interest_decision", outcome: "denied", detail: "invalid interest reference" });
      return noStore(res).status(404).json(agentErrorBody(AGENT_ERROR_CODE.interestNotFound, AGENT_ERROR.interestNotFound));
    }
    const parsed = openReferralDecisionInputSchema.safeParse(req.body);
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.interest_decision", outcome: "denied", detail: "invalid decision" });
      return noStore(res).status(400).json(agentErrorBody("invalid_interest_decision", parsed.error.issues[0]?.message ?? "Check your choices and try again."));
    }
    const input = parsed.data;
    const action = input.decision === "accept" ? "agent.interest_accepted" : "agent.interest_declined";
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: AGENT_ERROR.interestScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.interestScope, AGENT_ERROR.interestScope));
    }
    if (!deps.openReferralInterests) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure", detail: `interest ${ref}` });
      reportAgentFailure(res, "interestUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.interestUnavailable, AGENT_ERROR.interestUnavailable));
    }
    const interests = deps.openReferralInterests;
    if (input.decision === "accept") {
      // Accepting spends a referral: only inside an opted-in auto-send grant and the
      // grant's existing per-ask, day/week credit and daily request limits.
      if (!(grant.autoSend && autoSendOn())) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: AGENT_ERROR.interestAutoSend });
        return noStore(res).status(403).json({ error: AGENT_ERROR.interestAutoSend, code: "auto_send_required" });
      }
      try {
        const inbox = openReferralSeekerInboxSchema.parse(await interests.inbox(grant.userId));
        const interest = inbox.interests.find(item => item.interestRef === ref);
        if (!interest) {
          event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: `interest ${ref}` });
          return noStore(res).status(404).json(agentErrorBody(AGENT_ERROR_CODE.interestNotFound, AGENT_ERROR.interestNotFound));
        }
        if (interest.state !== "open") {
          event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: `interest ${ref}` });
          return noStore(res).status(409).json({ code: "interest_closed", error: AGENT_ERROR.interestClosed });
        }
        const quote = await interests.quote(grant.userId, interest.targetRole.catalogJobId);
        const cost = Number(quote.cost ?? 0);
        if (cost > grant.maxCreditsPerAsk) {
          event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: `cost ${cost} > per-ask limit ${grant.maxCreditsPerAsk}` });
          return noStore(res).status(400).json({ ...agentErrorBody(AGENT_ERROR_CODE.creditLimit, AGENT_ERROR.creditLimit), cost, limit: grant.maxCreditsPerAsk });
        }
        const [asksToday, creditsDay, creditsWeek] = await Promise.all([
          deps.store.countDraftsSince(grant.id, new Date(nowMs() - DAY_MS)),
          deps.store.sumDraftCreditsSince(grant.id, new Date(nowMs() - DAY_MS)),
          deps.store.sumDraftCreditsSince(grant.id, new Date(nowMs() - 7 * DAY_MS)),
        ]);
        if (asksToday >= grant.maxAsksPerDay) {
          event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: AGENT_ERROR.askLimit });
          return noStore(res).status(429).json({ ...agentErrorBody(AGENT_ERROR_CODE.askLimit, AGENT_ERROR.askLimit), limit: grant.maxAsksPerDay });
        }
        if (creditsDay + cost > grant.maxCreditsPerDay || creditsWeek + cost > grant.maxCreditsPerWeek) {
          event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "over daily/weekly credit limit" });
          return noStore(res).status(429).json(agentErrorBody(AGENT_ERROR_CODE.creditLimit, AGENT_ERROR.creditLimit));
        }
      } catch (error) {
        if (error instanceof OpenReferralInterestError) {
          event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: error.code === "storage_unavailable" ? "failure" : "denied", detail: `interest ${ref}` });
          return interestError(res, error);
        }
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure", detail: `interest ${ref}` });
        reportAgentFailure(res, "interestUnavailable");
        return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.interestUnavailable, AGENT_ERROR.interestUnavailable));
      }
    }
    try {
      // The same store `decide` the person's own route calls: creator, quote,
      // price-change, expiry, shortfall, conflict and replay rules stay single-sourced.
      const result = openReferralDecisionResultSchema.parse(await interests.decide(grant.userId, ref, input));
      const detail = result.state === "accepted" ? `interest ${ref} request ${result.requestId}` : `interest ${ref}`;
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success", detail });
      return noStore(res).status(200).json(result);
    } catch (error) {
      const denied = error instanceof OpenReferralInterestError && error.code !== "storage_unavailable";
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: denied ? "denied" : "failure", detail: `interest ${ref}` });
      return interestError(res, error);
    }
  });

  // ---- D-443 (2), D-905 (AGENT-ACT-open-referrals): the grant owner's own Open to referrals consent ----
  // Same store the person's /api/open-referrals/seeker/* routes call: canonical-person scope,
  // idempotent replay on idempotencyKey, own-employer and selection validation, and immediate
  // revocation stay single-sourced. Any live grant reads state, options and the exact ceiling
  // preview; granting or revoking needs the `send` scope and the `settings` source only (an
  // agent-requested change is the person's settings decision, never the post-request prompt).
  // Off (either switch) answers 404 before identity, body or store work. The audit detail names
  // only the consent boolean, company and role-pair counts or the error code.
  const openReferralsConsentOn = () => deps.openReferrals?.enabled?.() ?? OPEN_TO_REFERRALS_ENABLED;
  const openReferralsLimit = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  const OPEN_REFERRALS_INVALID = { code: "invalid_request", error: "Check your choices and try again." } as const;
  const openReferralsRolePairs = (targets: readonly { roleIds: readonly number[] }[]) =>
    targets.reduce((total, target) => total + target.roleIds.length, 0);
  const openReferralsError = (res: Response, error: unknown): Response => {
    if (error instanceof OpenReferralsError) {
      if (error.code === "storage_unavailable") {
        reportAgentFailure(res, "interestUnavailable");
        return noStore(res).status(503).json({ code: error.code, error: AGENT_ERROR.interestUnavailable });
      }
      if (error.code === "identity_unavailable") return noStore(res).status(403).json({ code: error.code, error: error.message });
      if (error.code === "consent_conflict" || error.code === "selection_unavailable" || error.code === "own_employer") {
        return noStore(res).status(409).json({ code: error.code, error: error.message });
      }
      if (error.code === "company_unavailable") return noStore(res).status(404).json({ code: error.code, error: error.message });
    }
    reportAgentFailure(res, "interestUnavailable");
    return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.interestUnavailable, AGENT_ERROR.interestUnavailable));
  };
  const openReferralsFailureDetail = (error: unknown) => (error instanceof OpenReferralsError ? error.code : "storage_unavailable");

  app.get("/api/agent/v1/open-referrals", openReferralsLimit, async (req, res) => {
    if (!deps.enabled() || !openReferralsConsentOn()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.open_referrals_state");
    if (!grant) return;
    if (!deps.openReferrals) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.open_referrals_state", outcome: "failure", detail: "storage_unavailable" });
      reportAgentFailure(res, "interestUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.interestUnavailable, AGENT_ERROR.interestUnavailable));
    }
    try {
      const state = openReferralSeekerStateSchema.parse(await deps.openReferrals.state(grant.userId));
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.open_referrals_state", outcome: "success", detail: `consent ${state.consent}` });
      return noStore(res).json(state);
    } catch (error) {
      const denied = error instanceof OpenReferralsError && error.code !== "storage_unavailable";
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.open_referrals_state", outcome: denied ? "denied" : "failure", detail: openReferralsFailureDetail(error) });
      return openReferralsError(res, error);
    }
  });

  app.get("/api/agent/v1/open-referrals/options", openReferralsLimit, async (req, res) => {
    if (!deps.enabled() || !openReferralsConsentOn()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.open_referrals_options");
    if (!grant) return;
    const parsed = openReferralOptionsQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.open_referrals_options", outcome: "denied", detail: "invalid input" });
      return noStore(res).status(400).json(OPEN_REFERRALS_INVALID);
    }
    if (!deps.openReferrals) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.open_referrals_options", outcome: "failure", detail: "storage_unavailable" });
      reportAgentFailure(res, "interestUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.interestUnavailable, AGENT_ERROR.interestUnavailable));
    }
    try {
      const options = openReferralOptionsSchema.parse(await deps.openReferrals.options({ userId: grant.userId, query: parsed.data }));
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.open_referrals_options", outcome: "success", detail: `companies ${options.companies.length} roles ${options.roles.length}` });
      return noStore(res).json(options);
    } catch (error) {
      const denied = error instanceof OpenReferralsError && error.code !== "storage_unavailable";
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.open_referrals_options", outcome: denied ? "denied" : "failure", detail: openReferralsFailureDetail(error) });
      return openReferralsError(res, error);
    }
  });

  app.post("/api/agent/v1/open-referrals/preview", openReferralsLimit, async (req, res) => {
    if (!deps.enabled() || !openReferralsConsentOn()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.open_referrals_preview");
    if (!grant) return;
    const parsed = openReferralPreviewInputSchema.safeParse(req.body);
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.open_referrals_preview", outcome: "denied", detail: "invalid input" });
      return noStore(res).status(400).json(OPEN_REFERRALS_INVALID);
    }
    if (!deps.openReferrals) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.open_referrals_preview", outcome: "failure", detail: "storage_unavailable" });
      reportAgentFailure(res, "interestUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.interestUnavailable, AGENT_ERROR.interestUnavailable));
    }
    try {
      const preview = openReferralPreviewSchema.parse(await deps.openReferrals.preview(grant.userId, parsed.data));
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.open_referrals_preview", outcome: "success", detail: `companies ${parsed.data.targets.length} roles ${openReferralsRolePairs(parsed.data.targets)}` });
      return noStore(res).json(preview);
    } catch (error) {
      const denied = error instanceof OpenReferralsError && error.code !== "storage_unavailable";
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.open_referrals_preview", outcome: denied ? "denied" : "failure", detail: openReferralsFailureDetail(error) });
      return openReferralsError(res, error);
    }
  });

  app.post("/api/agent/v1/open-referrals/consent", openReferralsLimit, async (req, res) => {
    if (!deps.enabled() || !openReferralsConsentOn()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.open_referrals_consent");
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.open_referrals_consent", outcome: "denied", detail: AGENT_ERROR.openReferralsScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.openReferralsScope, AGENT_ERROR.openReferralsScope));
    }
    const parsed = openReferralConsentInputSchema.safeParse(req.body);
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.open_referrals_consent", outcome: "denied", detail: "invalid input" });
      return noStore(res).status(400).json(OPEN_REFERRALS_INVALID);
    }
    const input = parsed.data;
    if (input.source !== "settings") {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.open_referrals_consent", outcome: "denied", detail: "after_request source" });
      return noStore(res).status(400).json({ code: "invalid_request", error: "An agent can change Open to referrals only from your settings." });
    }
    const counts = input.consent
      ? `companies ${input.targets.length} roles ${openReferralsRolePairs(input.targets)}`
      : "companies 0 roles 0";
    if (!deps.openReferrals) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.open_referrals_consent", outcome: "failure", detail: "storage_unavailable" });
      reportAgentFailure(res, "interestUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.interestUnavailable, AGENT_ERROR.interestUnavailable));
    }
    try {
      const state = openReferralSeekerStateSchema.parse(await deps.openReferrals.consent(grant.userId, input));
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.open_referrals_consent", outcome: "success", detail: `consent ${input.consent} ${counts}` });
      return noStore(res).json(state);
    } catch (error) {
      const denied = error instanceof OpenReferralsError && error.code !== "storage_unavailable";
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.open_referrals_consent", outcome: denied ? "denied" : "failure", detail: openReferralsFailureDetail(error) });
      return openReferralsError(res, error);
    }
  });

  // ---- D-443 (2), D-122000 (AGENT-ACT-open-referrals-referrer): the grant owner's own Open to referrals referrer cards, roles and role-tied interest ----
  // Same service the person's /api/open-referrals/referrer/* routes call: verified work-email access, listed-company
  // admission, cohorts, k-anonymity, card grants, the weekly quota and the 14-day expiry stay single-sourced. Any live
  // grant reads the owner's own cards and roles; sending an interest needs the `send` scope. `sessionPassed: true` is
  // set inside the dependency wrapper only (never from request input), so the browser-only step-up flag is bypassed
  // while every authority rule stays enforced. Off (either switch) returns 404 before identity or store work. The audit
  // detail names only the outcome and at most a page or result code, never a card reference, idempotency key, role
  // title, company label or candidate.
  const openReferralsReferrerOn = () => deps.openReferralsReferrer?.enabled?.() ?? OPEN_TO_REFERRALS_ENABLED;
  const openReferralsReferrerLimit = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  const OPEN_REFERRALS_REFERRER_VERIFY = "Verify your work email to see open referrals.";
  const openReferralsReferrerUnavailable = (res: Response) => { reportAgentFailure(res, "openReferralsReferrerUnavailable"); return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.openReferralsReferrerUnavailable, AGENT_ERROR.openReferralsReferrerUnavailable)); }
  /** The grant owner's own verified work email, checked before any card, role or interest read. False means the response is sent. */
  const openReferralsReferrerAllowed = async (grant: GrantRow, res: Response, action: string): Promise<boolean> => {
    if (!deps.openReferralsReferrer) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure", detail: "storage_unavailable" });
      openReferralsReferrerUnavailable(res);
      return false;
    }
    try {
      const access = await deps.openReferralsReferrer.access(grant.userId);
      if (!access) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "verify_work_email" });
        noStore(res).status(403).json(agentErrorBody("open_referrals_referrer_verify", OPEN_REFERRALS_REFERRER_VERIFY));
        return false;
      }
      return true;
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure", detail: "storage_unavailable" });
      openReferralsReferrerUnavailable(res);
      return false;
    }
  };

  app.get("/api/agent/v1/open-referrals/referrer/cards", openReferralsReferrerLimit, async (req, res) => {
    const action = "agent.open_referrals_referrer_cards";
    if (!deps.enabled() || !openReferralsReferrerOn()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!await openReferralsReferrerAllowed(grant, res, action)) return;
    const parsed = openReferralCardsQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid input" });
      return noStore(res).status(400).json(agentErrorBody("card_list_link_required", "Use the card list link from this page."));
    }
    try {
      const result = await deps.openReferralsReferrer!.cards(grant.userId, parsed.data);
      if (result.state === "denied") {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "denied" });
        return noStore(res).status(403).json(agentErrorBody("open_referrals_referrer_verify", OPEN_REFERRALS_REFERRER_VERIFY));
      }
      if (result.state === "invalid_cursor") {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid_cursor" });
        return noStore(res).status(400).json(agentErrorBody("candidate_list_changed", "This list changed. Refresh it to see candidates."));
      }
      const body = openReferralReferrerCardsSchema.parse(result.response);
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success", detail: `cards ${body.cards.length}` });
      return noStore(res).json(body);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure", detail: "storage_unavailable" });
      return openReferralsReferrerUnavailable(res);
    }
  });

  app.get("/api/agent/v1/open-referrals/referrer/roles", openReferralsReferrerLimit, async (req, res) => {
    const action = "agent.open_referrals_referrer_roles";
    if (!deps.enabled() || !openReferralsReferrerOn()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!await openReferralsReferrerAllowed(grant, res, action)) return;
    const parsed = openReferralRolesQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid input" });
      return noStore(res).status(400).json(agentErrorBody("search_term_too_long", "Search open roles with a shorter term."));
    }
    try {
      const result = await deps.openReferralsReferrer!.roles(grant.userId, parsed.data);
      if (result.state === "denied") {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "denied" });
        return noStore(res).status(403).json(agentErrorBody("open_referrals_referrer_verify", OPEN_REFERRALS_REFERRER_VERIFY));
      }
      const body = openReferralReferrerRolesSchema.parse(result.response);
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success", detail: `roles ${body.roles.length} page ${body.page}` });
      return noStore(res).json(body);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure", detail: "storage_unavailable" });
      return openReferralsReferrerUnavailable(res);
    }
  });

  app.post("/api/agent/v1/open-referrals/referrer/interests", openReferralsReferrerLimit, async (req, res) => {
    const action = "agent.open_referrals_referrer_interest";
    if (!deps.enabled() || !openReferralsReferrerOn()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: AGENT_ERROR.openReferralsReferrerScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.openReferralsReferrerScope, AGENT_ERROR.openReferralsReferrerScope));
    }
    if (!await openReferralsReferrerAllowed(grant, res, action)) return;
    const parsed = openReferralInterestInputSchema.safeParse(req.body);
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid input" });
      return noStore(res).status(400).json(agentErrorBody("role_required", "Choose one open role and try again."));
    }
    try {
      const result = await deps.openReferralsReferrer!.createInterest(grant.userId, parsed.data);
      switch (result.state) {
        case "created":
        case "replayed": {
          const receipt = openReferralInterestReceiptSchema.parse(result.receipt);
          event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success", detail: result.state });
          return noStore(res).status(result.state === "created" ? 201 : 200).json(receipt);
        }
        case "denied":
          event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: result.state });
          return noStore(res).status(409).json(agentErrorBody("card_not_available", "This card is no longer available. Refresh the list."));
        case "idempotency_conflict":
          event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: result.state });
          return noStore(res).status(409).json(agentErrorBody("action_conflict", "This action conflicts with an earlier one. Refresh and try again."));
        case "quota_exhausted":
          event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: result.state });
          return noStore(res).status(429).json(agentErrorBody("open_referrals_weekly_limit", `You reached this week's limit of ${OPEN_REFERRAL_LIMITS.interestsPerWeek} interests. Try again next week.`));
        case "pair_exists":
          event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: result.state });
          return noStore(res).status(409).json(agentErrorBody("interest_already_open", "You already have an open interest with this candidate."));
        case "role_unavailable":
          event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: result.state });
          return noStore(res).status(409).json(agentErrorBody("role_not_open", "This role is no longer open at your company. Pick another role."));
      }
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure", detail: "storage_unavailable" });
      return openReferralsReferrerUnavailable(res);
    }
  });

  // ---- AGENT-ACT-referrer-search-visibility (D-443 (2), D-16000): the grant owner's own "Let verified employees find me" visibility ----
  // Same store the person's /api/referrer-search/visibility routes call: the strict referrer-search-v1
  // body, idempotency replay, conflict and exclusion rules stay single-sourced. Any live grant reads the
  // grant owner's own view; changing it needs the `send` scope. Off (either switch) answers 404 before
  // identity, body or store work. The audit detail names only the outcome and the consent boolean, never
  // the profile snapshot, excluded company slugs or note text.
  const referrerSearchVisibilityOn = () => deps.referrerSearchVisibility?.enabled?.() ?? REFERRER_SEARCH_ENABLED;
  const referrerSearchVisibilityLimit = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  const referrerSearchVisibilityUnavailable = (res: Response) => { reportAgentFailure(res, "referrerSearchVisibilityUnavailable"); return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.referrerSearchVisibilityUnavailable, AGENT_ERROR.referrerSearchVisibilityUnavailable)); }

  app.get("/api/agent/v1/referrer-search/visibility", referrerSearchVisibilityLimit, async (req, res) => {
    const action = "agent.referrer_search_visibility_read";
    if (!deps.enabled() || !referrerSearchVisibilityOn()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!deps.referrerSearchVisibility) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure", detail: "storage_unavailable" });
      return referrerSearchVisibilityUnavailable(res);
    }
    try {
      const result = await deps.referrerSearchVisibility.get(grant.userId);
      if (result.state === "unavailable") {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure", detail: "storage_unavailable" });
        return referrerSearchVisibilityUnavailable(res);
      }
      const body = referrerSearchVisibilityResponseSchema.parse({ visibility: result.view, policyVersion: REFERRER_SEARCH_POLICY_VERSION });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success", detail: `consent ${body.visibility.consent}` });
      return noStore(res).json(body);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure", detail: "storage_unavailable" });
      return referrerSearchVisibilityUnavailable(res);
    }
  });

  app.put("/api/agent/v1/referrer-search/visibility", referrerSearchVisibilityLimit, async (req, res) => {
    const action = "agent.referrer_search_visibility_update";
    if (!deps.enabled() || !referrerSearchVisibilityOn()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: AGENT_ERROR.referrerSearchVisibilityScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.referrerSearchVisibilityScope, AGENT_ERROR.referrerSearchVisibilityScope));
    }
    const parsed = referrerSearchVisibilityInputSchema.safeParse(req.body);
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid input" });
      return noStore(res).status(400).json(agentErrorBody("invalid_referrer_search_visibility", parsed.error.issues[0]?.message ?? "Check what is shown and try again."));
    }
    if (!deps.referrerSearchVisibility) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure", detail: "storage_unavailable" });
      return referrerSearchVisibilityUnavailable(res);
    }
    try {
      const result = await deps.referrerSearchVisibility.set(grant.userId, parsed.data);
      switch (result.state) {
        case "updated":
        case "replayed": {
          const body = referrerSearchVisibilitySavedSchema.parse(result.response);
          event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success", detail: `consent ${body.consent}` });
          return noStore(res).status(200).json(body);
        }
        case "conflict":
          event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "conflict" });
          return noStore(res).status(409).json(agentErrorBody(AGENT_ERROR_CODE.referrerSearchVisibilityConflict, AGENT_ERROR.referrerSearchVisibilityConflict));
        case "invalid":
          event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid input" });
          return noStore(res).status(400).json(agentErrorBody("invalid_referrer_search_visibility", result.error));
        default: {
          event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure", detail: "storage_unavailable" });
          return referrerSearchVisibilityUnavailable(res);
        }
      }
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure", detail: "storage_unavailable" });
      return referrerSearchVisibilityUnavailable(res);
    }
  });

  // ---- AGENT-ACT-referrer-search (D-443 (2), D-850000): the grant owner's own candidate search and candidate interests ----
  // Same services and service options the person's /api/referrer-search/* routes call
  // (searchReferrerCandidates, referrerSearchAggregate, sendReferrerSearchInterest,
  // listReferrerSearchSentInterests, withdrawReferrerSearchInterest), always on the grant owner's own id.
  // Consent, visibility, relevance-only ranking (D-006/D-040), quotas, card grants and idempotent replay
  // stay single-sourced. Any live grant reads; sending or withdrawing an interest needs the `send` scope.
  // Off (either switch) answers 404 before identity, body or store work. The audit event carries only the
  // outcome — never card facts, card refs, candidate ids, notes, jobs, company or interest refs.
  const referrerSearchOn = () => deps.referrerSearch?.enabled?.() ?? REFERRER_SEARCH_ENABLED;
  const referrerSearchReadLimit = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  const referrerSearchWriteLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  const referrerSearchUnavailable = (res: Response) => { reportAgentFailure(res, "referrerSearchUnavailable"); return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.referrerSearchUnavailable, AGENT_ERROR.referrerSearchUnavailable)); }

  app.get("/api/agent/v1/referrer-search/candidates", referrerSearchReadLimit, async (req, res) => {
    const action = "agent.referrer_search_candidates";
    if (!deps.enabled() || !referrerSearchOn()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!deps.referrerSearch) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      return referrerSearchUnavailable(res);
    }
    const parsed = parseReferrerSearchQuery(req.query);
    if (!parsed) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
      return noStore(res).status(400).json(agentErrorBody(AGENT_ERROR_CODE.referrerSearchInvalid, AGENT_ERROR.referrerSearchInvalid));
    }
    try {
      const access = await deps.referrerSearch.access(grant.userId);
      if (!access) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
        return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.referrerSearchUnverified, AGENT_ERROR.referrerSearchUnverified));
      }
      const result = await deps.referrerSearch.search(grant.userId, parsed);
      if (result.state === "denied") {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
        return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.referrerSearchNotEligible, AGENT_ERROR.referrerSearchNotEligible));
      }
      if (result.state === "invalid_cursor") {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
        return noStore(res).status(400).json(agentErrorBody(AGENT_ERROR_CODE.referrerSearchInvalid, AGENT_ERROR.referrerSearchInvalid));
      }
      if (result.state === "unavailable") {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
        return referrerSearchUnavailable(res);
      }
      const body = agentReferrerSearchCandidatesResponseSchema.parse({ ...result.response, aggregate: result.aggregate });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(body);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      return referrerSearchUnavailable(res);
    }
  });

  app.get("/api/agent/v1/referrer-search/aggregate", referrerSearchReadLimit, async (req, res) => {
    const action = "agent.referrer_search_aggregate";
    if (!deps.enabled() || !referrerSearchOn()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!deps.referrerSearch) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      return referrerSearchUnavailable(res);
    }
    try {
      const access = await deps.referrerSearch.access(grant.userId);
      if (!access) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
        return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.referrerSearchUnverified, AGENT_ERROR.referrerSearchUnverified));
      }
      const result = await deps.referrerSearch.aggregate(grant.userId);
      if (result.state === "denied") {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
        return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.referrerSearchNotEligible, AGENT_ERROR.referrerSearchNotEligible));
      }
      if (result.state === "unavailable") {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
        return referrerSearchUnavailable(res);
      }
      const body = agentReferrerSearchAggregateResponseSchema.parse({ aggregate: result.aggregate });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(body);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      return referrerSearchUnavailable(res);
    }
  });

  app.get("/api/agent/v1/referrer-search/interests", referrerSearchReadLimit, async (req, res) => {
    const action = "agent.referrer_search_interests";
    if (!deps.enabled() || !referrerSearchOn()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!deps.referrerSearch) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      return referrerSearchUnavailable(res);
    }
    try {
      const access = await deps.referrerSearch.access(grant.userId);
      if (!access) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
        return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.referrerSearchUnverified, AGENT_ERROR.referrerSearchUnverified));
      }
      const result = await deps.referrerSearch.listInterests(grant.userId);
      if (result.state === "denied") {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
        return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.referrerSearchNotEligible, AGENT_ERROR.referrerSearchNotEligible));
      }
      if (result.state === "unavailable") {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
        return referrerSearchUnavailable(res);
      }
      const body = agentReferrerSearchInterestsResponseSchema.parse({ interests: result.interests });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(body);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      return referrerSearchUnavailable(res);
    }
  });

  app.post("/api/agent/v1/referrer-search/interests", referrerSearchWriteLimit, async (req, res) => {
    const action = "agent.referrer_search_interest_sent";
    if (!deps.enabled() || !referrerSearchOn()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: AGENT_ERROR.referrerSearchScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.referrerSearchScope, AGENT_ERROR.referrerSearchScope));
    }
    const parsed = referrerSearchSendInputSchema.safeParse(req.body);
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid input" });
      return noStore(res).status(400).json(agentErrorBody("invalid_referrer_search_interest", parsed.error.issues[0]?.message ?? "Choose one job and add a short note."));
    }
    if (!deps.referrerSearch) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      return referrerSearchUnavailable(res);
    }
    try {
      const access = await deps.referrerSearch.access(grant.userId);
      if (!access) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
        return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.referrerSearchUnverified, AGENT_ERROR.referrerSearchUnverified));
      }
      const result = await deps.referrerSearch.sendInterest(grant.userId, parsed.data);
      switch (result.state) {
        case "created":
        case "replayed": {
          const body = referrerSearchSenderInterestSchema.parse(result.response);
          event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success", detail: result.state });
          return noStore(res).status(result.state === "created" ? 201 : 200).json(body);
        }
        case "conflict":
          event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: result.state });
          return noStore(res).status(409).json(agentErrorBody("action_conflict", "This action conflicts with an earlier one. Refresh and try again."));
        case "pair_exists":
          event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: result.state });
          return noStore(res).status(409).json(agentErrorBody("interest_already_live", "You already have a live interest with this candidate."));
        case "declined_recently":
          event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: result.state });
          return noStore(res).status(409).json(agentErrorBody("candidate_previously_declined", "This candidate declined your interest before. Try someone else."));
        case "job_unavailable":
          event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: result.state });
          return noStore(res).status(409).json(agentErrorBody("job_not_open", "That job is not open at your company. Pick another role."));
        case "quota_exhausted":
          event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: result.state });
          return noStore(res).set("Retry-After", "3600").status(429).json(agentErrorBody(AGENT_ERROR_CODE.referrerSearchRateLimited, AGENT_ERROR.referrerSearchRateLimited));
        case "denied":
          event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: result.state });
          return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.referrerSearchNotEligible, AGENT_ERROR.referrerSearchNotEligible));
        case "unavailable":
          event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure", detail: result.state });
          return referrerSearchUnavailable(res);
      }
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      return referrerSearchUnavailable(res);
    }
  });

  app.post("/api/agent/v1/referrer-search/interests/:interestRef/withdraw", referrerSearchWriteLimit, async (req, res) => {
    const action = "agent.referrer_search_interest_withdrawn";
    if (!deps.enabled() || !referrerSearchOn()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: AGENT_ERROR.referrerSearchScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.referrerSearchScope, AGENT_ERROR.referrerSearchScope));
    }
    const parsed = referrerSearchWithdrawInputSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid input" });
      return noStore(res).status(400).json(agentErrorBody("withdrawal_link_invalid", "This withdrawal link is invalid. Refresh and try again."));
    }
    const interestRef = z.uuid().safeParse(req.params.interestRef);
    if (!interestRef.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid interest reference" });
      return noStore(res).status(404).json(agentErrorBody("interest_not_found", "This interest was not found."));
    }
    if (!deps.referrerSearch) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      return referrerSearchUnavailable(res);
    }
    try {
      const access = await deps.referrerSearch.access(grant.userId);
      if (!access) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
        return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.referrerSearchUnverified, AGENT_ERROR.referrerSearchUnverified));
      }
      const result = await deps.referrerSearch.withdrawInterest(grant.userId, interestRef.data, parsed.data.idempotencyKey);
      switch (result.state) {
        case "withdrawn":
        case "replayed": {
          const body = referrerSearchSenderInterestSchema.parse(result.response);
          event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success", detail: result.state });
          return noStore(res).status(200).json(body);
        }
        case "conflict":
          event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: result.state });
          return noStore(res).status(409).json(agentErrorBody("interest_not_withdrawable", "This interest cannot be withdrawn now."));
        case "not_found":
          event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: result.state });
          return noStore(res).status(404).json(agentErrorBody("interest_not_found", "This interest was not found."));
        case "denied":
          event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: result.state });
          return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.referrerSearchNotEligible, AGENT_ERROR.referrerSearchNotEligible));
        case "unavailable":
          event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure", detail: result.state });
          return referrerSearchUnavailable(res);
      }
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      return referrerSearchUnavailable(res);
    }
  });

  // ---- AGENT-ACT-referrer-preferences (D-443 (2), D-200000): the grant owner's own referral settings ----
  // Same store the person's /api/referrer-preferences routes call: defaults, taxonomy filtering and the
  // profiles row write stay single-sourced (getReferrerPreferences / updateReferrerPreferences). Any live
  // grant reads the grant owner's own settings; changing them needs the `send` scope. Off answers 404
  // before identity, body or store work. The audit detail names only the outcome and the changed setting
  // keys, never a value.
  const referrerPreferencesLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  const referrerPreferencesUnavailable = (res: Response) => { reportAgentFailure(res, "referrerPreferencesUnavailable"); return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.referrerPreferencesUnavailable, AGENT_ERROR.referrerPreferencesUnavailable)); }
  const REFERRER_PREFERENCE_KEYS = ["referralCapacity", "preferAreas", "preferLevels", "referrerVisibility", "notifyNewAsk", "notifyDigest", "paused"] as const;

  app.get("/api/agent/v1/referrer-preferences", referrerPreferencesLimit, async (req, res) => {
    const action = "agent.referrer_preferences_read";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!deps.referrerPreferences) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure", detail: "storage_unavailable" });
      return referrerPreferencesUnavailable(res);
    }
    try {
      const stored = await deps.referrerPreferences.read(grant.userId);
      if (!stored) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure", detail: "storage_unavailable" });
        return referrerPreferencesUnavailable(res);
      }
      const body = agentReferrerPreferencesResponseSchema.parse({ preferences: stored });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(body);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure", detail: "storage_unavailable" });
      return referrerPreferencesUnavailable(res);
    }
  });

  app.put("/api/agent/v1/referrer-preferences", referrerPreferencesLimit, async (req, res) => {
    const action = "agent.referrer_preferences_update";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: AGENT_ERROR.referrerPreferencesScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.referrerPreferencesScope, AGENT_ERROR.referrerPreferencesScope));
    }
    const parsed = agentReferrerPreferencesPatchSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid input" });
      return noStore(res).status(400).json(agentErrorBody("invalid_referrer_preferences", parsed.error.issues[0]?.message ?? "Check your referral settings and try again."));
    }
    if (!deps.referrerPreferences) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure", detail: "storage_unavailable" });
      return referrerPreferencesUnavailable(res);
    }
    const changed = REFERRER_PREFERENCE_KEYS.filter(key => parsed.data[key] !== undefined).join(",");
    try {
      const stored = await deps.referrerPreferences.update(grant.userId, parsed.data);
      if (!stored) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure", detail: "storage_unavailable" });
        return referrerPreferencesUnavailable(res);
      }
      const body = agentReferrerPreferencesResponseSchema.parse({ preferences: stored });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success", detail: changed });
      return noStore(res).status(200).json(body);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure", detail: "storage_unavailable" });
      return referrerPreferencesUnavailable(res);
    }
  });

  // ---- AGENT-ACT-referrer-monthly-home (D-443 (2), D-420000): the grant owner's own monthly capacity read model ----
  // Same `getReferrerHome` / `buildReferrerHome` read model the person's GET /api/referrer/home route
  // uses, always on the grant owner's own id. Read-only: any live grant reads; no scope is needed and
  // nothing changes routing, state or credits. The audit event carries only the outcome — never the
  // capacity counts, routing state, waiting/expiring counts, company domain or another account's row.
  const referrerHomeLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });

  app.get("/api/agent/v1/referrer/home", referrerHomeLimit, async (req, res) => {
    const action = "agent.referrer_home_read";
    if (!deps.enabled()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!deps.referrerHome) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "referrerHomeUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.referrerHomeUnavailable, AGENT_ERROR.referrerHomeUnavailable));
    }
    try {
      const home = await deps.referrerHome.load(grant.userId);
      const view = agentReferrerMonthlyHomeResponseSchema.parse({ home });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "referrerHomeUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.referrerHomeUnavailable, AGENT_ERROR.referrerHomeUnavailable));
    }
  });

  // ---- AGENT-ACT-referrer-access (D-443 (2), D-620000): the grant owner's own work-email access verdict ----
  // Same `getVerifiedWorkEmailAccess` + `attachCompanyIdentities` helpers the person's
  // GET /api/company-referrals/access route uses, always on the grant owner's own id. Read-only: any
  // live grant reads; no scope is needed. An unverified person gets the honest 200 with
  // `verifiedCompanyAccess: false` and null fields, never a 403; no query extras are accepted.
  // The audit event carries only the outcome — never the domain, company, initials, verified boolean
  // or reverifyRequired.
  const referrerAccessLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });

  app.get("/api/agent/v1/referrer/access", referrerAccessLimit, async (req, res) => {
    const action = "agent.referrer_access_read";
    if (!deps.enabled()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!deps.referrerAccess) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "referrerAccessUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.referrerAccessUnavailable, AGENT_ERROR.referrerAccessUnavailable));
    }
    try {
      const verdict = agentReferrerAccessResponseSchema.parse(await deps.referrerAccess.load(grant.userId));
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(verdict);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "referrerAccessUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.referrerAccessUnavailable, AGENT_ERROR.referrerAccessUnavailable));
    }
  });

  // ---- AGENT-ACT-referrer-impact-me (D-443 (2), D-610000): the grant owner's own private referral impact summary ----
  // The same verified-work-email check and `getPrivateReferrerImpactSummary` read model the
  // person's GET /api/referrer-impact/me route and the `/referrer-home` "Your private record" card
  // use, always on the grant owner's own id. Read-only: any live grant reads; no scope is needed and
  // there is no write or share action. The audit event carries only the outcome — never reviewed,
  // approved, introductions, interviews, offers, repliedWithin3DaysPct, company or another
  // account's row.
  const referrerImpactMeLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });

  app.get("/api/agent/v1/referrer-impact/me", referrerImpactMeLimit, async (req, res) => {
    const action = "agent.referrer_impact_me_read";
    if (!deps.enabled()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!deps.referrerImpactMe) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "referrerImpactMeUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.referrerImpactMeUnavailable, AGENT_ERROR.referrerImpactMeUnavailable));
    }
    try {
      const access = await deps.referrerImpactMe.access(grant.userId);
      if (referrerAccessUnverified(access)) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
        return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.referrerImpactMeUnverified, AGENT_ERROR.referrerImpactMeUnverified));
      }
      const summary = await deps.referrerImpactMe.load(grant.userId);
      const view = agentReferrerImpactMeResponseSchema.parse({ summary });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "referrerImpactMeUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.referrerImpactMeUnavailable, AGENT_ERROR.referrerImpactMeUnavailable));
    }
  });

  // ---- AGENT-ACT-referrer-impact-summary (D-443 (2), D-560000): the grant owner's own private impact summary ----
  // Same verified-work-email rule and `getReferrerImpactSummary` / `summarizeReferrerImpact` read
  // model the person's GET /api/referrer/impact-summary route and `/referrer/impact` page use, always
  // on the grant owner's own id. Read-only: any live grant reads; no scope is needed and there is no
  // write, share or money action. The audit event carries only the outcome — never the counts, unread
  // messages, credits remaining or recent accepted ids, company domains or dates.
  const referrerImpactSummaryLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });

  app.get("/api/agent/v1/referrer/impact-summary", referrerImpactSummaryLimit, async (req, res) => {
    const action = "agent.referrer_impact_summary_read";
    if (!deps.enabled()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!deps.referrerImpactSummary) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "referrerImpactUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.referrerImpactUnavailable, AGENT_ERROR.referrerImpactUnavailable));
    }
    try {
      const access = await deps.referrerImpactSummary.access(grant.userId);
      if (referrerAccessUnverified(access)) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
        return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.referrerImpactUnverified, AGENT_ERROR.referrerImpactUnverified));
      }
      const summary = agentReferrerImpactSummaryResponseSchema.parse(await deps.referrerImpactSummary.load(grant.userId));
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(summary);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "referrerImpactUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.referrerImpactUnavailable, AGENT_ERROR.referrerImpactUnavailable));
    }
  });

  // ---- AGENT-ACT-referrer-inbox (D-443 (2), D-680000): the grant owner's own private referral inbox ----
  // The same verified-work-email check, `listCompanyReferralInboxByState` store and
  // block/company/first-look/rules/sandbox rules the person's GET /api/company-referrals/inbox
  // route uses, always on the grant owner's own id and through the strict allow-list
  // `agentReferrerInboxResponseSchema`. Read-only: any live grant reads; no scope is needed and
  // there is no write route on this path (write actions have their own routes beside it). The
  // audit event carries only the outcome — never count,
  // scope, title, company, seeker identity, status or another account's row.
  const referrerInboxLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  const referrerInboxScopeSchema = z.enum(["new", "saved", "completed"]);

  app.get("/api/agent/v1/referrer/inbox", referrerInboxLimit, async (req, res) => {
    const action = "agent.referrer_inbox_read";
    if (!deps.enabled()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    const rawScope = req.query.scope;
    const parsedScope = referrerInboxScopeSchema.safeParse(rawScope === undefined ? "new" : rawScope);
    if (!parsedScope.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
      return noStore(res).status(400).json(agentErrorBody(AGENT_ERROR_CODE.referrerInboxScope, AGENT_ERROR.referrerInboxScope));
    }
    if (!deps.referrerInbox) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "referrerInboxUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.referrerInboxUnavailable, AGENT_ERROR.referrerInboxUnavailable));
    }
    try {
      const access = await deps.referrerInbox.access(grant.userId);
      if (referrerAccessUnverified(access)) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
        return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.referrerInboxUnverified, AGENT_ERROR.referrerInboxUnverified));
      }
      const inbox = agentReferrerInboxResponseSchema.parse(await deps.referrerInbox.load(grant.userId, parsedScope.data));
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(inbox);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "referrerInboxUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.referrerInboxUnavailable, AGENT_ERROR.referrerInboxUnavailable));
    }
  });

  // ---- AGENT-ACT-referrer-colleague-invite (D-443 (2), D-750000000000): the grant owner's own colleague invite ----
  // The same verified-work-email check and `countColleagueWaitingRequests` aggregate the person's
  // GET /api/referrer/colleague-invite route and the `/referrer-home` "Bring a colleague" card use,
  // always on the grant owner's own id and through the shared strict `colleagueInviteResponseSchema`
  // `{ companyDomain, waitingCount }`. Read-only: any live grant reads; no scope is needed. Off
  // (either switch) answers 404 before identity or store work. The audit event carries only the
  // outcome — never the company domain or the count.
  const referrerColleagueInviteLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  const referrerColleagueInviteOn = () => (deps.referrerColleagueInvite?.enabled ? deps.referrerColleagueInvite.enabled() : COLLEAGUE_INVITE_ENABLED);

  app.get("/api/agent/v1/referrer/colleague-invite", referrerColleagueInviteLimit, async (req, res) => {
    const action = "agent.referrer_colleague_invite_read";
    if (!deps.enabled() || !referrerColleagueInviteOn()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!deps.referrerColleagueInvite) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.referrerColleagueInviteUnavailable, AGENT_ERROR.referrerColleagueInviteUnavailable));
    }
    try {
      const access = await deps.referrerColleagueInvite.access(grant.userId);
      if (!access) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
        return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.referrerColleagueInviteUnverified, AGENT_ERROR.referrerColleagueInviteUnverified));
      }
      const invite = colleagueInviteResponseSchema.parse(await deps.referrerColleagueInvite.load(grant.userId));
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(invite);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.referrerColleagueInviteUnavailable, AGENT_ERROR.referrerColleagueInviteUnavailable));
    }
  });

  // ---- AGENT-ACT-referrer-save (D-443 (2), D-5100000): the grant owner's own save or unsave on a pending ask ----
  // The same `saveCompanyReferralRequest` store, verified-work-email check, company listed-domain
  // family, D-393 sandbox pair, block, first-look and pending-state rules the person's
  // POST /api/company-referrals/:requestId/save route uses, always on the grant owner's own id.
  // Needs the existing `draft` scope (a personal bookmark like saved roles and job alerts). The
  // answer is the store's own strict `{ requestId, saved }`; the audit event carries only the
  // outcome and `request <id> saved=<bool>` — never the company domain, seeker, referrer identity,
  // note or another account's row.
  const referrerSaveRequestId = (value: string | undefined): number | null => {
    if (!value || !/^[1-9]\d{0,9}$/.test(value)) return null;
    const id = Number(value);
    return Number.isSafeInteger(id) && id > 0 && id <= 2_147_483_647 ? id : null;
  };

  app.post("/api/agent/v1/requests/:requestId/save", agentActLimit, async (req, res) => {
    const action = "agent.request_saved";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!grant.canDraft) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: AGENT_ERROR.referrerSaveScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.referrerSaveScope, AGENT_ERROR.referrerSaveScope));
    }
    const requestId = referrerSaveRequestId(req.params.requestId);
    if (requestId === null) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid request id" });
      return noStore(res).status(400).json(agentErrorBody(AGENT_ERROR_CODE.referrerSaveInvalid, AGENT_ERROR.referrerSaveInvalid));
    }
    const parsed = agentReferrerSaveRequestSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: `request ${requestId} invalid body` });
      return noStore(res).status(400).json(agentErrorBody(AGENT_ERROR_CODE.referrerSaveInvalid, AGENT_ERROR.referrerSaveInvalid));
    }
    const saved = parsed.data.saved;
    const detail = `request ${requestId} saved=${saved}`;
    const unavailable = () => {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure", detail });
      reportAgentFailure(res, "referrerSaveUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.referrerSaveUnavailable, AGENT_ERROR.referrerSaveUnavailable));
    };
    if (!deps.saveReferralRequest || !deps.getBlockedReferralRequestIds) return unavailable();
    let blocked: boolean;
    try {
      blocked = (await deps.getBlockedReferralRequestIds(grant.userId, [requestId])).has(requestId);
    } catch {
      return unavailable();
    }
    if (blocked) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail });
      return noStore(res).status(404).json(agentErrorBody(AGENT_ERROR_CODE.referrerSaveNotAvailable, AGENT_ERROR.referrerSaveNotAvailable));
    }
    try {
      const result = agentReferrerSaveResultSchema.parse(await deps.saveReferralRequest(grant.userId, requestId, saved));
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success", detail });
      return noStore(res).json(result);
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (/verify your work email before saving referrals/i.test(message)) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail });
        return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.referrerSaveUnverified, AGENT_ERROR.referrerSaveUnverified));
      }
      if (/no longer available to save/i.test(message)) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail });
        return noStore(res).status(409).json(agentErrorBody(AGENT_ERROR_CODE.referrerSaveNotAvailable, AGENT_ERROR.referrerSaveNotAvailable));
      }
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure", detail });
      reportAgentFailure(res, "referrerSaveUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.referrerSaveUnavailable, AGENT_ERROR.referrerSaveUnavailable));
    }
  });

  // ---- D-443 (2), AGENT-ACT-referrer-availability (D-1200000): opening the grant owner's own referral capacity ----
  // Same verified-work-email check, `openCompanyReferralAvailability` store, 1-3 slot rule,
  // oldest-first hand-over, D-034 charge at first visibility and slot-opened alert as the person's
  // POST /api/company-referrals/availability/open route, always on the grant owner's own id.
  // Needs the `send` scope; every refusal is typed; the audit log records only the outcome.
  const referrerAvailabilityLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });

  app.post("/api/agent/v1/referrer/availability/open", referrerAvailabilityLimit, async (req, res) => {
    const action = "agent.referrer_availability_opened";
    if (!deps.enabled()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: AGENT_ERROR.referrerAvailabilityScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.referrerAvailabilityScope, AGENT_ERROR.referrerAvailabilityScope));
    }
    const parsed = agentReferrerAvailabilityRequestSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid slot count" });
      return noStore(res).status(400).json(agentErrorBody(AGENT_ERROR_CODE.referrerAvailabilitySlots, AGENT_ERROR.referrerAvailabilitySlots));
    }
    const availabilityDep = deps.referrerAvailability;
    if (!availabilityDep) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "referrerAvailabilityUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.referrerAvailabilityUnavailable, AGENT_ERROR.referrerAvailabilityUnavailable));
    }
    try {
      const access = await availabilityDep.access(grant.userId);
      if (referrerAccessUnverified(access)) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
        return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.referrerAvailabilityUnverified, AGENT_ERROR.referrerAvailabilityUnverified));
      }
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "referrerAvailabilityUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.referrerAvailabilityUnavailable, AGENT_ERROR.referrerAvailabilityUnavailable));
    }
    try {
      const result = await availabilityDep.open(grant.userId, parsed.data.slotCount === undefined ? {} : { slotCount: parsed.data.slotCount });
      if (result.allocatedRequestIds.length > 0) {
        let alertFailed = false;
        try {
          const recipients = await availabilityDep.alertRecipients(grant.userId, result.allocatedRequestIds);
          const origin = publicOutboundOrigin(req);
          const deliveries = await Promise.all(recipients.map(recipient => availabilityDep.sendAlert({
            to: recipient.email, companyDomain: recipient.companyDomain, requestsUrl: `${origin}/requests`,
          })));
          if (deliveries.some(delivery => !delivery.sent)) alertFailed = true;
        } catch {
          alertFailed = true;
        }
        if (alertFailed) event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.referrer_availability_alert_failed", outcome: "failure" });
      }
      const body = agentReferrerAvailabilityResponseSchema.parse({ availability: result });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(body);
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (/verify your company email/i.test(message)) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
        return noStore(res).status(403).json(agentErrorBody("referrer_availability_unverified", message));
      }
      if (!message || /database|unavailable|timed? ?out|econn|connection|network/i.test(message)) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
        reportAgentFailure(res, "referrerAvailabilityUnavailable");
        return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.referrerAvailabilityUnavailable, AGENT_ERROR.referrerAvailabilityUnavailable));
      }
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
      return noStore(res).status(409).json(agentErrorBody("referrer_availability_conflict", message));
    }
  });

  // ---- AGENT-ACT-job-alerts (D-443 (2), D-640): the person's own saved job searches ----
  // Same store the person's /api/seeker-job-alerts routes call: canonical-person scope, idempotency
  // replay, duplicate search, saved-search cap and pause/delete ownership stay single-sourced.
  const jobAlertsLimit = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  const jobAlertsOn = () => (deps.jobAlerts?.enabled ? deps.jobAlerts.enabled() : ALERTS_DIGEST_ENABLED);
  const alertIdOf = (req: Request): number | undefined => {
    const raw = req.params.alertId ?? "";
    if (!/^[1-9]\d{0,9}$/.test(raw)) return undefined;
    const id = Number(raw);
    return Number.isSafeInteger(id) && id <= 2_147_483_647 ? id : undefined;
  };
  const jobAlertsError = (res: Response, error: unknown, fallback: string): Response => {
    if (error instanceof SeekerJobAlertsStoreError) return noStore(res).status(error.status).json(agentErrorBody("job_alert_error", error.message));
    reportAgentFailure(res, "unavailable");
    return noStore(res).status(503).json(agentErrorBody("job_alerts_unavailable", fallback));
  };

  app.get("/api/agent/v1/job-alerts", jobAlertsLimit, async (req, res) => {
    if (!deps.enabled() || !jobAlertsOn()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.job_alerts_list");
    if (!grant) return;
    if (!deps.jobAlerts) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.job_alerts_list", outcome: "failure" });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("saved_searches_unavailable", "We could not load your saved job searches."));
    }
    try {
      const alerts = await deps.jobAlerts.list(grant.userId);
      const view = savedJobAlertListResponseSchema.parse({ alerts });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.job_alerts_list", outcome: "success" });
      return noStore(res).json(view);
    } catch (error) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.job_alerts_list", outcome: "failure" });
      return jobAlertsError(res, error, "We could not load your saved job searches.");
    }
  });

  app.post("/api/agent/v1/job-alerts", jobAlertsLimit, async (req, res) => {
    if (!deps.enabled() || !jobAlertsOn()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.job_alert_create");
    if (!grant) return;
    if (!grant.canDraft) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.job_alert_create", outcome: "denied", detail: AGENT_ERROR.alertsScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.alertsScope, AGENT_ERROR.alertsScope));
    }
    const parsed = savedJobAlertInputSchema.safeParse(req.body);
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.job_alert_create", outcome: "denied", detail: "invalid input" });
      return noStore(res).status(400).json(agentErrorBody("invalid_job_search", "Check the job search and try again."));
    }
    if (!deps.jobAlerts) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.job_alert_create", outcome: "failure" });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("alert_save_unavailable", "We could not save this alert."));
    }
    try {
      const result = await deps.jobAlerts.create(grant.userId, parsed.data);
      const view = savedJobAlertResponseSchema.parse({ alert: result.alert });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.job_alert_create", outcome: "success", detail: `alert ${result.alert.id}${result.replayed ? " replayed" : ""}` });
      return noStore(res).status(result.replayed ? 200 : 201).json(view);
    } catch (error) {
      const denied = error instanceof SeekerJobAlertsStoreError && error.status < 500;
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.job_alert_create", outcome: denied ? "denied" : "failure", detail: error instanceof SeekerJobAlertsStoreError ? error.code : undefined });
      return jobAlertsError(res, error, "We could not save this alert.");
    }
  });

  app.patch("/api/agent/v1/job-alerts/:alertId", jobAlertsLimit, async (req, res) => {
    if (!deps.enabled() || !jobAlertsOn()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.job_alert_update");
    if (!grant) return;
    if (!grant.canDraft) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.job_alert_update", outcome: "denied", detail: AGENT_ERROR.alertsScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.alertsScope, AGENT_ERROR.alertsScope));
    }
    const alertId = alertIdOf(req);
    if (alertId === undefined) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.job_alert_update", outcome: "denied", detail: "invalid saved search" });
      return noStore(res).status(400).json(agentErrorBody("invalid_saved_search", "Invalid saved search."));
    }
    const body = savedJobAlertPauseInputSchema.safeParse(req.body);
    if (!body.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.job_alert_update", outcome: "denied", detail: `alert ${alertId} invalid pause` });
      return noStore(res).status(400).json(agentErrorBody("saved_search_action_required", "Choose pause or resume for this saved search."));
    }
    if (!deps.jobAlerts) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.job_alert_update", outcome: "failure", detail: `alert ${alertId}` });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("alert_update_unavailable", "We could not update this alert."));
    }
    try {
      const alert = await deps.jobAlerts.setPaused(grant.userId, alertId, body.data);
      const view = savedJobAlertResponseSchema.parse({ alert });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.job_alert_update", outcome: "success", detail: `alert ${alertId} paused ${alert.paused}` });
      return noStore(res).json(view);
    } catch (error) {
      const denied = error instanceof SeekerJobAlertsStoreError && error.status < 500;
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.job_alert_update", outcome: denied ? "denied" : "failure", detail: `alert ${alertId}` });
      return jobAlertsError(res, error, "We could not update this alert.");
    }
  });

  app.delete("/api/agent/v1/job-alerts/:alertId", jobAlertsLimit, async (req, res) => {
    if (!deps.enabled() || !jobAlertsOn()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.job_alert_delete");
    if (!grant) return;
    if (!grant.canDraft) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.job_alert_delete", outcome: "denied", detail: AGENT_ERROR.alertsScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.alertsScope, AGENT_ERROR.alertsScope));
    }
    const alertId = alertIdOf(req);
    if (alertId === undefined) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.job_alert_delete", outcome: "denied", detail: "invalid saved search" });
      return noStore(res).status(400).json(agentErrorBody("invalid_saved_search", "Invalid saved search."));
    }
    if (!deps.jobAlerts) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.job_alert_delete", outcome: "failure", detail: `alert ${alertId}` });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("alert_remove_unavailable", "We could not remove this alert."));
    }
    try {
      const result = await deps.jobAlerts.remove(grant.userId, alertId);
      const view = savedJobAlertDeleteResponseSchema.parse(result);
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.job_alert_delete", outcome: "success", detail: `alert ${alertId}` });
      return noStore(res).json(view);
    } catch (error) {
      const denied = error instanceof SeekerJobAlertsStoreError && error.status < 500;
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.job_alert_delete", outcome: denied ? "denied" : "failure", detail: `alert ${alertId}` });
      return jobAlertsError(res, error, "We could not remove this alert.");
    }
  });

  // ---- AGENT-ACT-seeker-radar (D-443 (2), D-61000): the person's own composed /radar payload ----
  // Same loader, query schema, clamp, caps and coverage rules the signed-in /radar home uses, always
  // on the grant owner's own user id. Any live grant may read; the audit event carries the outcome only.
  const seekerRadarLimit = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit, skip: () => !deps.enabled() });

  app.get("/api/agent/v1/radar", seekerRadarLimit, async (req, res) => {
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.seeker_radar_read");
    if (!grant) return;
    const parsed = seekerRadarQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.seeker_radar_read", outcome: "denied" });
      return noStore(res).status(400).json(agentErrorBody(AGENT_ERROR_CODE.seekerRadarQuery, AGENT_ERROR.seekerRadarQuery));
    }
    if (!deps.seekerRadar) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.seeker_radar_read", outcome: "failure" });
      reportAgentFailure(res, "seekerRadarUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.seekerRadarUnavailable, AGENT_ERROR.seekerRadarUnavailable));
    }
    const now = nowMs();
    const since = resolveRadarSince(parsed.data.since, now);
    try {
      const radar = await deps.seekerRadar.load({ userId: grant.userId, since, nowMs: now });
      const view = seekerRadarSchema.parse(radar);
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.seeker_radar_read", outcome: "success" });
      return noStore(res).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.seeker_radar_read", outcome: "failure" });
      reportAgentFailure(res, "seekerRadarUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.seekerRadarUnavailable, AGENT_ERROR.seekerRadarUnavailable));
    }
  });

  // ---- AGENT-ACT-company-alerts (D-443 (2), D-734): the person's own watched-company alerts ----
  // Same store the person's /api/seeker-alerts routes call: domain validation, the plan's alert cap,
  // the unique (person, domain) watch, ownership and the notify-once sweep stay single-sourced. Any
  // live grant reads; adding, pausing/resuming and removing need the existing `draft` scope.
  const companyAlertsLimit = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  const companyAlertView = (row: unknown): AgentCompanyAlertView => {
    const record = (row ?? {}) as { id?: unknown; companyDomain?: unknown; paused?: unknown; notifiedAt?: unknown; createdAt?: unknown };
    return agentCompanyAlertSchema.parse({
      id: record.id,
      companyDomain: record.companyDomain,
      paused: record.paused,
      notifiedAt: isoOf(record.notifiedAt),
      createdAt: isoOf(record.createdAt),
    });
  };
  const companyAlertDenied = (message: string): boolean => /valid company domain|alerts|already watch/i.test(message);
  const companyAlertsError = (res: Response, error: unknown, fallback: string): Response => {
    const message = error instanceof Error ? error.message : "";
    if (/not in your account/i.test(message)) return noStore(res).status(404).json(agentErrorBody("company_alert_not_found", message));
    if (companyAlertDenied(message)) return noStore(res).status(400).json(agentErrorBody("invalid_company_alert", message));
    reportAgentFailure(res, "unavailable");
    return noStore(res).status(503).json(agentErrorBody("company_alerts_unavailable", fallback));
  };

  app.get("/api/agent/v1/company-alerts", companyAlertsLimit, async (req, res) => {
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.company_alert_list");
    if (!grant) return;
    if (!deps.companyAlerts) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.company_alert_list", outcome: "failure" });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("company_alerts_unavailable", "We could not load your company alerts."));
    }
    try {
      const alerts = (await deps.companyAlerts.list(grant.userId)).map(companyAlertView);
      const view = agentCompanyAlertListResponseSchema.parse({ alerts });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.company_alert_list", outcome: "success" });
      return noStore(res).json(view);
    } catch (error) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.company_alert_list", outcome: "failure" });
      return companyAlertsError(res, error, "We could not load your company alerts.");
    }
  });

  app.post("/api/agent/v1/company-alerts", companyAlertsLimit, async (req, res) => {
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.company_alert_create");
    if (!grant) return;
    if (!grant.canDraft) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.company_alert_create", outcome: "denied", detail: AGENT_ERROR.companyAlertsScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.companyAlertsScope, AGENT_ERROR.companyAlertsScope));
    }
    const parsed = agentCompanyAlertInputSchema.safeParse(req.body);
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.company_alert_create", outcome: "denied", detail: "invalid input" });
      return noStore(res).status(400).json(agentErrorBody("invalid_company_domain", "Check the company domain and try again."));
    }
    if (!deps.companyAlerts) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.company_alert_create", outcome: "failure" });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("company_alert_save_unavailable", "We could not save this company alert."));
    }
    try {
      const alert = companyAlertView(await deps.companyAlerts.create(grant.userId, parsed.data));
      const view = agentCompanyAlertResponseSchema.parse({ alert });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.company_alert_create", outcome: "success", detail: `alert ${alert.id}` });
      return noStore(res).status(201).json(view);
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.company_alert_create", outcome: companyAlertDenied(message) ? "denied" : "failure" });
      return companyAlertsError(res, error, "We could not save this company alert.");
    }
  });

  app.patch("/api/agent/v1/company-alerts/:alertId", companyAlertsLimit, async (req, res) => {
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.company_alert_update");
    if (!grant) return;
    if (!grant.canDraft) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.company_alert_update", outcome: "denied", detail: AGENT_ERROR.companyAlertsScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.companyAlertsScope, AGENT_ERROR.companyAlertsScope));
    }
    const alertId = alertIdOf(req);
    if (alertId === undefined) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.company_alert_update", outcome: "denied", detail: "invalid alert id" });
      return noStore(res).status(400).json(agentErrorBody("invalid_alert", "Invalid alert"));
    }
    const body = agentCompanyAlertPauseInputSchema.safeParse(req.body);
    if (!body.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.company_alert_update", outcome: "denied", detail: `alert ${alertId} invalid pause` });
      return noStore(res).status(400).json(agentErrorBody("company_alert_action_required", "Choose pause or resume for this alert."));
    }
    if (!deps.companyAlerts) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.company_alert_update", outcome: "failure", detail: `alert ${alertId}` });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("company_alert_update_unavailable", "We could not update this company alert."));
    }
    try {
      const alert = companyAlertView(await deps.companyAlerts.setPaused(grant.userId, alertId, body.data.paused));
      const view = agentCompanyAlertResponseSchema.parse({ alert });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.company_alert_update", outcome: "success", detail: `alert ${alertId} paused ${alert.paused}` });
      return noStore(res).json(view);
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      const denied = /not in your account/i.test(message) || companyAlertDenied(message);
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.company_alert_update", outcome: denied ? "denied" : "failure", detail: `alert ${alertId}` });
      return companyAlertsError(res, error, "We could not update this company alert.");
    }
  });

  app.delete("/api/agent/v1/company-alerts/:alertId", companyAlertsLimit, async (req, res) => {
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.company_alert_delete");
    if (!grant) return;
    if (!grant.canDraft) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.company_alert_delete", outcome: "denied", detail: AGENT_ERROR.companyAlertsScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.companyAlertsScope, AGENT_ERROR.companyAlertsScope));
    }
    const alertId = alertIdOf(req);
    if (alertId === undefined) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.company_alert_delete", outcome: "denied", detail: "invalid alert id" });
      return noStore(res).status(400).json(agentErrorBody("invalid_alert", "Invalid alert"));
    }
    if (!deps.companyAlerts) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.company_alert_delete", outcome: "failure", detail: `alert ${alertId}` });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("company_alert_remove_unavailable", "We could not remove this company alert."));
    }
    try {
      const result = await deps.companyAlerts.remove(grant.userId, alertId);
      const view = agentCompanyAlertDeleteResponseSchema.parse(result);
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.company_alert_delete", outcome: "success", detail: `alert ${alertId}` });
      return noStore(res).json(view);
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      const denied = /not in your account/i.test(message) || companyAlertDenied(message);
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.company_alert_delete", outcome: denied ? "denied" : "failure", detail: `alert ${alertId}` });
      return companyAlertsError(res, error, "We could not remove this company alert.");
    }
  });

  // ---- AGENT-ACT-saved-roles (D-443 (2), D-836): the person's own saved roles ----
  // Same store the person's /api/saved-roles routes call: canonical-person scope, job availability,
  // private-referral exclusion and unique-row idempotency stay single-sourced. Any live grant reads;
  // saving or unsaving needs the existing `draft` scope. Audit detail names only the job id and the
  // resulting saved flag — never the role title, company or any personal data.
  const savedRolesLimit = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  const savedRoleJobIdOf = (req: Request): number | undefined => {
    const raw = req.params.jobId ?? "";
    if (!/^[1-9]\d{0,9}$/.test(raw)) return undefined;
    const id = Number(raw);
    return Number.isSafeInteger(id) && id <= 2_147_483_647 ? id : undefined;
  };
  app.get("/api/agent/v1/saved-roles", savedRolesLimit, async (req, res) => {
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.saved_roles_list");
    if (!grant) return;
    if (!deps.savedRoles) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.saved_roles_list", outcome: "failure" });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("saved_roles_unavailable", "Saved roles are unavailable right now"));
    }
    try {
      const rows = await deps.savedRoles.list(grant.userId);
      const view = agentSavedRolesResponseSchema.parse({ saved: rows.map(agentSavedRoleView) });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.saved_roles_list", outcome: "success" });
      return noStore(res).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.saved_roles_list", outcome: "failure" });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("saved_roles_load_unavailable", "We could not load your saved roles"));
    }
  });

  const setSavedRoleRoute = (saved: boolean) => async (req: Request, res: Response) => {
    const action = saved ? "agent.saved_role_save" : "agent.saved_role_remove";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!grant.canDraft) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: AGENT_ERROR.savedRolesScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.savedRolesScope, AGENT_ERROR.savedRolesScope));
    }
    const jobId = savedRoleJobIdOf(req);
    if (jobId === undefined) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid job id" });
      return noStore(res).status(400).json(agentErrorBody("invalid_job_reference", "Invalid job reference"));
    }
    if (!deps.savedRoles) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure", detail: `job ${jobId}` });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("saved_roles_unavailable", "Saved roles are unavailable right now"));
    }
    try {
      const result = await deps.savedRoles.set(grant.userId, jobId, saved);
      const view = agentSavedRoleResultSchema.parse({ saved: result.saved });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success", detail: `job ${jobId} saved ${view.saved}` });
      return noStore(res).json(view);
    } catch (error) {
      const unavailable = error instanceof Error && error.message === "This role is unavailable";
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: unavailable ? "denied" : "failure", detail: `job ${jobId}` });
      if (unavailable) return noStore(res).status(404).json(agentErrorBody("role_unavailable", "This role is unavailable"));
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("saved_roles_update_unavailable", "We could not update your saved roles"));
    }
  };
  app.put("/api/agent/v1/saved-roles/:jobId", savedRolesLimit, setSavedRoleRoute(true));
  app.delete("/api/agent/v1/saved-roles/:jobId", savedRolesLimit, setSavedRoleRoute(false));

  // ---- AGENT-ACT-ask-draft (D-443 (2), D-1223): the person's own saved ask draft ----
  // The same one-row-per-account store the person's /api/ask-drafts routes and the /ask composer use.
  // Any live grant reads; saving or discarding needs the existing `draft` scope. The write body is the
  // person's own strict schema and sentence. A draft is never sent and never moves credits. Audit detail
  // never names the company slug, job link, note text or updated-at.
  const askDraftLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  const askDraftView = (draft: AskDraft | null) => agentAskDraftResponseSchema.parse({
    draft: draft ? agentAskDraftSchema.parse({ companySlug: draft.companySlug, targetRoleUrl: draft.targetRoleUrl, note: draft.note, updatedAt: draft.updatedAt }) : null,
  });

  app.get("/api/agent/v1/ask-draft", askDraftLimit, async (req, res) => {
    const action = "agent.ask_draft_read";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    try {
      if (!deps.askDraft) throw new Error("ask draft store not wired");
      const view = askDraftView(await deps.askDraft.get(grant.userId));
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "askDraftUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.askDraftUnavailable, AGENT_ERROR.askDraftUnavailable));
    }
  });

  app.put("/api/agent/v1/ask-draft", askDraftLimit, async (req, res) => {
    const action = "agent.ask_draft_save";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!grant.canDraft) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: AGENT_ERROR.askDraftScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.askDraftScope, AGENT_ERROR.askDraftScope));
    }
    const parsed = askDraftInputSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid body" });
      return noStore(res).status(400).json(agentErrorBody("invalid_job_link_or_note", "Check the job link and note, then try again"));
    }
    try {
      if (!deps.askDraft) throw new Error("ask draft store not wired");
      const view = askDraftView(await deps.askDraft.save(grant.userId, parsed.data));
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "askDraftUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.askDraftUnavailable, AGENT_ERROR.askDraftUnavailable));
    }
  });

  app.delete("/api/agent/v1/ask-draft", askDraftLimit, async (req, res) => {
    const action = "agent.ask_draft_discard";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!grant.canDraft) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: AGENT_ERROR.askDraftScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.askDraftScope, AGENT_ERROR.askDraftScope));
    }
    try {
      if (!deps.askDraft) throw new Error("ask draft store not wired");
      await deps.askDraft.clear(grant.userId);
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(agentAskDraftResponseSchema.parse({ draft: null }));
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "askDraftUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.askDraftUnavailable, AGENT_ERROR.askDraftUnavailable));
    }
  });

  // ---- AGENT-ACT-skippy (D-443 (2), D-1346): the person's own live Skippy assistant ----
  // The same shared surface, session map, daily caps, state machine, consent/confirmation rules and
  // audit events as the person's /api/skippie/* routes. Any live grant reads the state or sends a
  // turn; the Skippy flag/allow-list gate answers 404, and the audit detail carries only the turn kind.
  const skippieUnavailable = (res: Response) => { reportAgentFailure(res, "skippieUnavailable"); return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.skippieUnavailable, AGENT_ERROR.skippieUnavailable)); }

  app.get("/api/agent/v1/skippie", skippieLimit, async (req, res) => {
    const action = "agent.skippie_state";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    const skippie = deps.skippie;
    if (!skippie) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure", detail: "skippie not wired" });
      return skippieUnavailable(res);
    }
    if (!skippie.enabled() || !skippie.allowed(grant.userId)) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "skippie off or not allowed" });
      return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    }
    try {
      const state = await skippie.stateOf(grant.userId);
      const view = agentSkippieStateResponseSchema.parse({
        session: state.session,
        resumes: state.resumes.map(resume => ({ id: resume.id, fileName: resume.fileName, ...(resume.mimeType ? { mimeType: resume.mimeType } : {}) })),
        dailyCap: state.dailyCap,
      });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      return skippieUnavailable(res);
    }
  });

  app.post("/api/agent/v1/skippie/turn", skippieLimit, async (req, res) => {
    const action = "agent.skippie_turn";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    const skippie = deps.skippie;
    if (!skippie) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure", detail: "skippie not wired" });
      return skippieUnavailable(res);
    }
    if (!skippie.enabled() || !skippie.allowed(grant.userId)) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "skippie off or not allowed" });
      return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    }
    const parsed = agentSkippieTurnSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid body" });
      return noStore(res).status(400).json(agentErrorBody(AGENT_ERROR_CODE.skippieTurnInvalid, AGENT_ERROR.skippieTurnInvalid));
    }
    const kind = parsed.data.kind;
    const sending = kind === "confirm_send" && parsed.data.send === true;
    let priorRequestId: number | undefined;
    if (sending) {
      // D-443 (2), D-4003 (AGENT-ACT-skippy-send-scope): a sending turn spends a referral, so it
      // needs the grant's `send` scope, its auto-send opt-in and the same per-ask/day/week limits
      // every sibling agent send path enforces. Non-sending turns keep any-live-grant behaviour.
      if (!grant.canSend) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "confirm_send scope" });
        return noStore(res).status(403).json({ error: AGENT_ERROR.skippieSendScope, code: "skippie_send_scope" });
      }
      if (!(grant.autoSend && autoSendOn())) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "confirm_send auto-send" });
        return noStore(res).status(403).json({ error: AGENT_ERROR.skippieAutoSend, code: "auto_send_required" });
      }
      let cost: number;
      try {
        const before = await skippie.stateOf(grant.userId);
        priorRequestId = before.session.createdRequestId;
        cost = Number(before.session.quote?.cost ?? 0);
      } catch {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure", detail: "confirm_send quote failed" });
        return skippieUnavailable(res);
      }
      if (cost > grant.maxCreditsPerAsk) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: `cost ${cost} > per-ask limit ${grant.maxCreditsPerAsk}` });
        return noStore(res).status(400).json({ ...agentErrorBody(AGENT_ERROR_CODE.creditLimit, AGENT_ERROR.creditLimit), cost, limit: grant.maxCreditsPerAsk });
      }
      try {
        const [asksToday, creditsDay, creditsWeek] = await Promise.all([
          deps.store.countDraftsSince(grant.id, new Date(nowMs() - DAY_MS)),
          deps.store.sumDraftCreditsSince(grant.id, new Date(nowMs() - DAY_MS)),
          deps.store.sumDraftCreditsSince(grant.id, new Date(nowMs() - 7 * DAY_MS)),
        ]);
        if (asksToday >= grant.maxAsksPerDay) {
          event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: AGENT_ERROR.askLimit });
          return noStore(res).status(429).json({ ...agentErrorBody(AGENT_ERROR_CODE.askLimit, AGENT_ERROR.askLimit), limit: grant.maxAsksPerDay });
        }
        if (creditsDay + cost > grant.maxCreditsPerDay || creditsWeek + cost > grant.maxCreditsPerWeek) {
          event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "over daily/weekly credit limit" });
          return noStore(res).status(429).json(agentErrorBody(AGENT_ERROR_CODE.creditLimit, AGENT_ERROR.creditLimit));
        }
      } catch {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure", detail: "confirm_send limits failed" });
        return skippieUnavailable(res);
      }
    }
    try {
      const out = await skippie.turnOf(req, grant.userId, parsed.data);
      if (out.status === "invalid") {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: `${kind} invalid` });
        return noStore(res).status(400).json(agentErrorBody(AGENT_ERROR_CODE.skippieTurnInvalid, AGENT_ERROR.skippieTurnInvalid));
      }
      if (out.status === "capped") {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: `${kind} daily cap` });
        return noStore(res).status(429).json(agentErrorBody(AGENT_ERROR_CODE.skippieCapped, AGENT_ERROR.skippieCapped));
      }
      if (out.status === "failed") {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure", detail: `${kind} failed` });
        return skippieUnavailable(res);
      }
      const view = agentSkippieTurnResponseSchema.parse({ replies: out.replies, session: out.session });
      if (sending && typeof out.session.createdRequestId === "number" && out.session.createdRequestId !== priorRequestId) {
        // One send audit event per created request, request id only — never the note, company,
        // resume or quote; the counter reads this event for the grant's day/week limits.
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.skippie_send_request", outcome: "success", detail: `request ${out.session.createdRequestId}` });
      } else {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success", detail: kind });
      }
      return noStore(res).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure", detail: `${kind} failed` });
      return skippieUnavailable(res);
    }
  });

  // ---- AGENT-ACT-skippie-access (D-443 (2), D-740000): the grant owner's own Skippy availability ----
  // Same SKIPPIE_SEEKER_ENABLED and skippieSeekerAllowed verdict the person's GET /api/skippie/access
  // route and the account menu, /explore Skippy entry and /requests prefetch read, always on the grant
  // owner's own user id. Any live grant reads; the audit detail carries the outcome only, never
  // allow-list ids, user id, session, resumes or another account's verdict.
  app.get("/api/agent/v1/skippie/access", skippieLimit, async (req, res) => {
    const action = "agent.skippie_access_read";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    const skippie = deps.skippie;
    if (!skippie) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "skippieAccessUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.skippieAccessUnavailable, AGENT_ERROR.skippieAccessUnavailable));
    }
    try {
      const available = skippie.enabled() && skippie.allowed(grant.userId);
      const view = skippyAccessSchema.parse({ available });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "skippieAccessUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.skippieAccessUnavailable, AGENT_ERROR.skippieAccessUnavailable));
    }
  });

  // ---- AGENT-ACT-share-link (D-443 (2), D-725): the waiting request's public share link ----
  // Same request-share store and rules as the person's own /api/company-referrals/:id/share-link
  // routes: any live grant may preview and read the owner metadata, while creating or revoking the
  // link needs the `send` scope. Responses are the store's own schemas; audit detail names only the
  // request id — never the token, URL, company name, role title, note or any person data.
  const shareLinksOn = () => (deps.shareLinks?.enabled ? deps.shareLinks.enabled() : REQUEST_SHARING_ENABLED);
  const shareRequestIdOf = (value: string | undefined): number | null => {
    if (!value || !/^[1-9]\d{0,9}$/.test(value)) return null;
    const id = Number(value);
    return Number.isSafeInteger(id) && id <= 2_147_483_647 ? id : null;
  };
  const shareTrack = (grant: GrantRow, action: string, outcome: "success" | "denied" | "failure", detail: string) =>
    event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome, detail });
  const shareFailure = (res: Response, error: unknown): Response => {
    const failure = requestShareFailure(error);
    if (failure.body.error === "weekly_link_cap") {
      const seconds = Math.ceil((Date.parse(failure.body.nextSlotAt) - nowMs()) / 1_000);
      if (Number.isFinite(seconds) && seconds > 0) res.set("Retry-After", String(seconds));
    }
    return noStore(res).status(failure.status).json({ ...failure.body, code: failure.body.error });
  };

  app.get("/api/agent/v1/requests/:requestId/share-link/preview", agentActLimit, async (req, res) => {
    if (!deps.enabled() || !shareLinksOn()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.share_link_preview");
    if (!grant) return;
    const requestId = shareRequestIdOf(req.params.requestId);
    if (requestId === null) {
      shareTrack(grant, "agent.share_link_preview", "denied", "invalid request id");
      return noStore(res).status(400).json(agentErrorBody("invalid_referral_reference", "Invalid referral reference"));
    }
    if (!deps.shareLinks) {
      shareTrack(grant, "agent.share_link_preview", "failure", `request ${requestId}`);
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("temporarily_unavailable", "temporarily_unavailable"));
    }
    try {
      const preview = await deps.shareLinks.preview({ userId: grant.userId, requestId });
      shareTrack(grant, "agent.share_link_preview", "success", `request ${requestId}`);
      return noStore(res).status(200).json(preview);
    } catch (error) {
      const failure = requestShareFailure(error);
      shareTrack(grant, "agent.share_link_preview", failure.status < 500 ? "denied" : "failure", `request ${requestId}`);
      return shareFailure(res, error);
    }
  });

  app.get("/api/agent/v1/requests/:requestId/share-link", agentActLimit, async (req, res) => {
    if (!deps.enabled() || !shareLinksOn()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.share_link_read");
    if (!grant) return;
    const requestId = shareRequestIdOf(req.params.requestId);
    if (requestId === null) {
      shareTrack(grant, "agent.share_link_read", "denied", "invalid request id");
      return noStore(res).status(400).json(agentErrorBody("invalid_referral_reference", "Invalid referral reference"));
    }
    if (!deps.shareLinks) {
      shareTrack(grant, "agent.share_link_read", "failure", `request ${requestId}`);
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("temporarily_unavailable", "temporarily_unavailable"));
    }
    try {
      const metadata = await deps.shareLinks.metadata({ userId: grant.userId, requestId });
      shareTrack(grant, "agent.share_link_read", "success", `request ${requestId}`);
      return noStore(res).status(200).json(metadata);
    } catch (error) {
      const failure = requestShareFailure(error);
      shareTrack(grant, "agent.share_link_read", failure.status < 500 ? "denied" : "failure", `request ${requestId}`);
      return shareFailure(res, error);
    }
  });

  app.post("/api/agent/v1/requests/:requestId/share-link", agentActLimit, async (req, res) => {
    if (!deps.enabled() || !shareLinksOn()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.share_link_create");
    if (!grant) return;
    if (!grant.canSend) {
      shareTrack(grant, "agent.share_link_create", "denied", AGENT_ERROR.shareLinkScope);
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.shareLinkScope, AGENT_ERROR.shareLinkScope));
    }
    const requestId = shareRequestIdOf(req.params.requestId);
    if (requestId === null) {
      shareTrack(grant, "agent.share_link_create", "denied", "invalid request id");
      return noStore(res).status(400).json(agentErrorBody("invalid_referral_reference", "Invalid referral reference"));
    }
    const body = requestShareCreateInputSchema.safeParse(req.body === undefined ? {} : req.body);
    if (!body.success) {
      shareTrack(grant, "agent.share_link_create", "denied", `request ${requestId}`);
      return noStore(res).status(400).json(agentErrorBody("invalid_input", "invalid_input"));
    }
    if (!deps.shareLinks) {
      shareTrack(grant, "agent.share_link_create", "failure", `request ${requestId}`);
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("temporarily_unavailable", "temporarily_unavailable"));
    }
    try {
      const result = await deps.shareLinks.create({ userId: grant.userId, requestId, ...body.data });
      shareTrack(grant, "agent.share_link_create", "success", `request ${requestId}`);
      return noStore(res).status(result.state === "created" ? 201 : 200).json(result);
    } catch (error) {
      const failure = requestShareFailure(error);
      shareTrack(grant, "agent.share_link_create", failure.status < 500 ? "denied" : "failure", `request ${requestId}`);
      return shareFailure(res, error);
    }
  });

  app.post("/api/agent/v1/requests/:requestId/share-link/revoke", agentActLimit, async (req, res) => {
    if (!deps.enabled() || !shareLinksOn()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.share_link_revoke");
    if (!grant) return;
    if (!grant.canSend) {
      shareTrack(grant, "agent.share_link_revoke", "denied", AGENT_ERROR.shareLinkScope);
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.shareLinkScope, AGENT_ERROR.shareLinkScope));
    }
    const requestId = shareRequestIdOf(req.params.requestId);
    if (requestId === null) {
      shareTrack(grant, "agent.share_link_revoke", "denied", "invalid request id");
      return noStore(res).status(400).json(agentErrorBody("invalid_referral_reference", "Invalid referral reference"));
    }
    const body = requestShareRevokeInputSchema.safeParse(req.body === undefined ? {} : req.body);
    if (!body.success) {
      shareTrack(grant, "agent.share_link_revoke", "denied", `request ${requestId}`);
      return noStore(res).status(400).json(agentErrorBody("invalid_input", "invalid_input"));
    }
    if (!deps.shareLinks) {
      shareTrack(grant, "agent.share_link_revoke", "failure", `request ${requestId}`);
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("temporarily_unavailable", "temporarily_unavailable"));
    }
    try {
      const result = await deps.shareLinks.revoke({ userId: grant.userId, requestId });
      shareTrack(grant, "agent.share_link_revoke", "success", `request ${requestId}`);
      return noStore(res).status(200).json(result);
    } catch (error) {
      const failure = requestShareFailure(error);
      shareTrack(grant, "agent.share_link_revoke", failure.status < 500 ? "denied" : "failure", `request ${requestId}`);
      return shareFailure(res, error);
    }
  });

  // ---- AGENT-ACT-request-share-resolve (D-443 (2), D-17000000): resolve a shared waiting request link ----
  // Same request-share store `resolve` read-only eligibility check, `REQUEST_SHARING_ENABLED` gate
  // and `requestShareResolveResponseSchema` answer the person's POST /api/request-shares/:token/resolve
  // route uses, always on the grant owner's own id. Any live grant may call it and a verified work
  // email is required. The token travels only in the strict body and never enters the audit event,
  // error or log; the audit records the outcome only.
  const shareResolveLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  app.post("/api/agent/v1/request-shares/resolve", shareResolveLimit, async (req, res) => {
    const action = "agent.request_share_resolved";
    if (!deps.enabled() || !shareLinksOn()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    const parsed = agentRequestShareResolveBodySchema.safeParse(req.body);
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
      return noStore(res).status(400).json(agentErrorBody(AGENT_ERROR_CODE.shareResolveInvalid, AGENT_ERROR.shareResolveInvalid));
    }
    const unavailable = () => {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "shareResolveUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.shareResolveUnavailable, AGENT_ERROR.shareResolveUnavailable));
    };
    const shareLinks = deps.shareLinks;
    if (!shareLinks || typeof shareLinks.access !== "function" || typeof shareLinks.resolve !== "function") return unavailable();
    let access: unknown;
    try {
      access = await shareLinks.access(grant.userId);
    } catch {
      return unavailable();
    }
    if (!access) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.shareResolveUnverified, AGENT_ERROR.shareResolveUnverified));
    }
    try {
      const result = await shareLinks.resolve({ userId: grant.userId, token: parsed.data.token });
      const view = requestShareResolveResponseSchema.parse(result.response);
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).status(200).json(view);
    } catch {
      return unavailable();
    }
  });

  // ---- AGENT-ACT-referral-share-card (D-443 (2), D-1250): the accepted request's win share card ----
  // Same three server/db.ts functions as the person's own /api/referral-share-cards/:requestId
  // routes: any live grant may read the owner's own state, while creating or revoking the link
  // needs the `send` scope. Responses are the person's own shapes; audit detail names only the
  // request id — never the token, URL, company, role, status or any person data.
  const SHARE_CARD_ELIGIBILITY = /only available after (?:approval|the referral is accepted)|not part of this private referral/i;
  const shareCardTrack = (grant: GrantRow, action: string, outcome: "success" | "denied" | "failure", detail: string) =>
    event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome, detail });
  const shareCardFailure = (res: Response, error: unknown, grant: GrantRow, action: string, detail: string): Response => {
    const message = error instanceof Error ? error.message : "";
    if (/not available to you/i.test(message)) {
      shareCardTrack(grant, action, "denied", detail);
      return noStore(res).status(404).json(agentErrorBody("not_available", "not_available"));
    }
    if (SHARE_CARD_ELIGIBILITY.test(message)) {
      shareCardTrack(grant, action, "denied", detail);
      return noStore(res).status(403).json(agentErrorBody("share_card_not_available", message));
    }
    shareCardTrack(grant, action, "failure", detail);
    if (/Database unavailable|temporarily_unavailable/i.test(message)) {
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("temporarily_unavailable", "temporarily_unavailable"));
    }
    reportAgentFailure(res, "failed");
    return noStore(res).status(500).json(agentErrorBody("win_share_link_unavailable", "We could not manage your win share link right now. Try again in a moment."));
  };

  app.get("/api/agent/v1/requests/:requestId/share-card", agentActLimit, async (req, res) => {
    const action = "agent.share_card_read";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    const requestId = shareRequestIdOf(req.params.requestId);
    if (requestId === null) {
      shareCardTrack(grant, action, "denied", "invalid request id");
      return noStore(res).status(400).json(agentErrorBody("invalid_referral_reference", "Invalid referral reference"));
    }
    const detail = `request ${requestId}`;
    if (!deps.shareCards) {
      shareCardTrack(grant, action, "failure", detail);
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("temporarily_unavailable", "temporarily_unavailable"));
    }
    try {
      const state = await deps.shareCards.state(grant.userId, requestId);
      const active = Boolean(state.active && state.shareToken);
      const shareUrl = active ? `${publicOutboundOrigin(req)}/share-card/${encodeURIComponent(state.shareToken as string)}` : null;
      shareCardTrack(grant, action, "success", detail);
      return noStore(res).status(200).json({ active, shareUrl });
    } catch (error) {
      return shareCardFailure(res, error, grant, action, detail);
    }
  });

  app.post("/api/agent/v1/requests/:requestId/share-card", agentActLimit, async (req, res) => {
    const action = "agent.share_card_create";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!grant.canSend) {
      shareCardTrack(grant, action, "denied", AGENT_ERROR.shareCardScope);
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.shareCardScope, AGENT_ERROR.shareCardScope));
    }
    const requestId = shareRequestIdOf(req.params.requestId);
    if (requestId === null) {
      shareCardTrack(grant, action, "denied", "invalid request id");
      return noStore(res).status(400).json(agentErrorBody("invalid_referral_reference", "Invalid referral reference"));
    }
    const detail = `request ${requestId}`;
    if (!deps.shareCards) {
      shareCardTrack(grant, action, "failure", detail);
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("temporarily_unavailable", "temporarily_unavailable"));
    }
    try {
      const card = await deps.shareCards.getOrCreate(grant.userId, requestId);
      const shareUrl = `${publicOutboundOrigin(req)}/share-card/${encodeURIComponent(card.shareToken)}`;
      shareCardTrack(grant, action, "success", detail);
      return noStore(res).status(card.created === false ? 200 : 201).json({ shareToken: card.shareToken, shareUrl, companyDomain: card.companyDomain, status: "accepted" });
    } catch (error) {
      return shareCardFailure(res, error, grant, action, detail);
    }
  });

  app.delete("/api/agent/v1/requests/:requestId/share-card", agentActLimit, async (req, res) => {
    const action = "agent.share_card_revoke";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!grant.canSend) {
      shareCardTrack(grant, action, "denied", AGENT_ERROR.shareCardScope);
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.shareCardScope, AGENT_ERROR.shareCardScope));
    }
    const requestId = shareRequestIdOf(req.params.requestId);
    if (requestId === null) {
      shareCardTrack(grant, action, "denied", "invalid request id");
      return noStore(res).status(400).json(agentErrorBody("invalid_referral_reference", "Invalid referral reference"));
    }
    const detail = `request ${requestId}`;
    if (!deps.shareCards) {
      shareCardTrack(grant, action, "failure", detail);
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("temporarily_unavailable", "temporarily_unavailable"));
    }
    try {
      const result = await deps.shareCards.revoke(grant.userId, requestId);
      shareCardTrack(grant, action, "success", detail);
      return noStore(res).status(200).json({ revoked: result.revoked });
    } catch (error) {
      return shareCardFailure(res, error, grant, action, detail);
    }
  });

  // ---- AGENT-ACT-invite-link (D-443 (2), D-895): the waiting request's one-time invite link ----
  // Same askInvites store and rules as the person's own /api/company-referrals/:id/invite-link
  // routes: owner-only, waiting-only, one live link per ask, five links per rolling seven days,
  // seven-day expiry and idempotent revoke. Creating or revoking needs the `send` scope. Audit
  // detail names only the request id and link id — never the token, URL, company name or role.
  const inviteLinksOn = () => (deps.inviteLinks?.enabled ? deps.inviteLinks.enabled() : byorLinkEnabled());
  const inviteLinkLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  const inviteLinkBody = z.strictObject({});
  const inviteTrack = (grant: GrantRow, action: string, outcome: "success" | "denied" | "failure", detail: string) =>
    event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome, detail });
  const inviteFailure = (res: Response, error: unknown): Response => {
    if (error instanceof AskInviteNotFoundError) return noStore(res).status(404).json(agentErrorBody("link_not_available", "This link is not available"));
    if (error instanceof AskInviteNotWaitingError) return noStore(res).status(409).json(agentErrorBody("ask_not_waiting", "ask_not_waiting"));
    if (error instanceof AskInviteLinkActiveError) return noStore(res).status(409).json(agentErrorBody("link_active", "link_active"));
    if (error instanceof AskInviteCapReachedError) {
      const seconds = Math.ceil((error.nextSlotAt.getTime() - nowMs()) / 1_000);
      if (Number.isFinite(seconds) && seconds > 0) res.set("Retry-After", String(seconds));
      return noStore(res).status(429).json({ ...agentErrorBody("weekly_link_cap", "weekly_link_cap"), nextSlotAt: error.nextSlotAt.toISOString() });
    }
    reportAgentFailure(res, "unavailable");
    return noStore(res).status(503).json(agentErrorBody("temporarily_unavailable", "temporarily_unavailable"));
  };

  app.post("/api/agent/v1/requests/:requestId/invite-link", inviteLinkLimit, async (req, res) => {
    if (!deps.enabled() || !inviteLinksOn()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.invite_link_create");
    if (!grant) return;
    if (!grant.canSend) {
      inviteTrack(grant, "agent.invite_link_create", "denied", AGENT_ERROR.inviteLinkScope);
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.inviteLinkScope, AGENT_ERROR.inviteLinkScope));
    }
    const requestId = shareRequestIdOf(req.params.requestId);
    if (requestId === null) {
      inviteTrack(grant, "agent.invite_link_create", "denied", "invalid request id");
      return noStore(res).status(400).json(agentErrorBody("invalid_referral_reference", "Invalid referral reference"));
    }
    const body = inviteLinkBody.safeParse(req.body === undefined ? {} : req.body);
    if (!body.success) {
      inviteTrack(grant, "agent.invite_link_create", "denied", `request ${requestId}`);
      return noStore(res).status(400).json(agentErrorBody("invalid_input", "invalid_input"));
    }
    if (!deps.inviteLinks) {
      inviteTrack(grant, "agent.invite_link_create", "failure", `request ${requestId}`);
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("temporarily_unavailable", "temporarily_unavailable"));
    }
    try {
      const created = await deps.inviteLinks.create(grant.userId, requestId);
      inviteTrack(grant, "agent.invite_link_create", "success", `request ${requestId} link ${created.id}`);
      const url = new URL(`/r/${encodeURIComponent(created.token)}`, publicOutboundOrigin(req)).toString();
      return noStore(res).status(201).json({ token: created.token, url, expiresAt: created.expiresAt.toISOString() });
    } catch (error) {
      const denied = error instanceof AskInviteNotFoundError || error instanceof AskInviteNotWaitingError || error instanceof AskInviteLinkActiveError || error instanceof AskInviteCapReachedError;
      inviteTrack(grant, "agent.invite_link_create", denied ? "denied" : "failure", `request ${requestId}`);
      return inviteFailure(res, error);
    }
  });

  app.post("/api/agent/v1/requests/:requestId/invite-link/revoke", inviteLinkLimit, async (req, res) => {
    if (!deps.enabled() || !inviteLinksOn()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.invite_link_revoke");
    if (!grant) return;
    if (!grant.canSend) {
      inviteTrack(grant, "agent.invite_link_revoke", "denied", AGENT_ERROR.inviteLinkScope);
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.inviteLinkScope, AGENT_ERROR.inviteLinkScope));
    }
    const requestId = shareRequestIdOf(req.params.requestId);
    if (requestId === null) {
      inviteTrack(grant, "agent.invite_link_revoke", "denied", "invalid request id");
      return noStore(res).status(400).json(agentErrorBody("invalid_referral_reference", "Invalid referral reference"));
    }
    const body = inviteLinkBody.safeParse(req.body === undefined ? {} : req.body);
    if (!body.success) {
      inviteTrack(grant, "agent.invite_link_revoke", "denied", `request ${requestId}`);
      return noStore(res).status(400).json(agentErrorBody("invalid_input", "invalid_input"));
    }
    if (!deps.inviteLinks) {
      inviteTrack(grant, "agent.invite_link_revoke", "failure", `request ${requestId}`);
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("temporarily_unavailable", "temporarily_unavailable"));
    }
    try {
      const result = await deps.inviteLinks.revoke(grant.userId, requestId);
      inviteTrack(grant, "agent.invite_link_revoke", "success", result.linkId === null ? `request ${requestId}` : `request ${requestId} link ${result.linkId}`);
      return noStore(res).status(200).json({ revoked: result.revoked });
    } catch (error) {
      const denied = error instanceof AskInviteNotFoundError;
      inviteTrack(grant, "agent.invite_link_revoke", denied ? "denied" : "failure", `request ${requestId}`);
      return inviteFailure(res, error);
    }
  });

  // ---- AGENT-ACT-ask-invite-claim (D-443 (2), D-5200000): claiming a one-time direct referral invite ----
  // The invite link (/r/:token) the grant owner was sent, claimed through the same `claimAskInvite`
  // store, BYOR_LINK_ENABLED gate, link state, block, verified-employer and pause/suspension rules
  // and single D-034 delivery the person's POST /api/ask-invites/:token/claim route uses. Claiming
  // needs the `send` scope. The token stays in the strict { token } JSON body and never enters the
  // URL, audit event, a log or an error; the audit names only the outcome.
  const askInviteClaimLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });

  app.post("/api/agent/v1/ask-invites/claim", askInviteClaimLimit, async (req, res) => {
    const action = "agent.ask_invite_claimed";
    if (!deps.enabled()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    if (!byorLinkEnabled()) return noStore(res).status(404).json(agentErrorBody("link_not_available", "This link is not available"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: AGENT_ERROR.askInviteClaimScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.askInviteClaimScope, AGENT_ERROR.askInviteClaimScope));
    }
    const parsed = agentAskInviteClaimBodySchema.safeParse(req.body);
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid input" });
      return noStore(res).status(400).json(agentErrorBody(AGENT_ERROR_CODE.askInviteClaimInvalid, AGENT_ERROR.askInviteClaimInvalid));
    }
    const claimInvite = deps.askInviteClaim?.claim;
    if (!claimInvite) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "askInviteClaimUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.askInviteClaimUnavailable, AGENT_ERROR.askInviteClaimUnavailable));
    }
    try {
      const result = await claimInvite(grant.userId, parsed.data.token);
      const view = agentAskInviteClaimResponseSchema.parse({ outcome: result.outcome });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success", detail: view.outcome });
      return noStore(res).json(view);
    } catch (error) {
      const code = error instanceof AskInviteClaimError ? error.code : error && typeof error === "object" && "code" in error ? String((error as { code?: unknown }).code) : undefined;
      if (code === "not_available") {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
        return noStore(res).status(404).json(agentErrorBody("link_not_available", "This link is not available"));
      }
      if (code === "company_email_required" || code === "referrer_unavailable") {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
        return noStore(res).status(403).json(agentErrorBody(code, code));
      }
      if (code === "link_used" || code === "link_expired" || code === "link_revoked" || code === "ask_unavailable") {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
        return noStore(res).status(409).json(agentErrorBody(code, code));
      }
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "askInviteClaimUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.askInviteClaimUnavailable, AGENT_ERROR.askInviteClaimUnavailable));
    }
  });

  // ---- AGENT-ACT-blocks (D-443 (2), D-722): the person's own block list, add and remove ----
  // Same block store the person's /api/blocks routes call: canonical pair row, ownership delete,
  // list ordering and the conversation counterpart check stay single-sourced. The agent never
  // learns the other account id, name or email; reason text never enters the audit detail.
  const blockLimit = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  const blockIdOf = (req: Request): number | undefined => {
    const raw = req.params.blockId ?? "";
    if (!/^[1-9]\d{0,9}$/.test(raw)) return undefined;
    const id = Number(raw);
    return Number.isSafeInteger(id) && id <= 2_147_483_647 ? id : undefined;
  };
  const blockUnavailable = (res: Response) => { reportAgentFailure(res, "unavailable"); return noStore(res).status(503).json(agentErrorBody("blocking_unavailable", "Blocking is temporarily unavailable")); }
  const parseBlockBody = (body: unknown): { ok: true; referralRequestId: number; reason: string | null } | { ok: false; error: string } => {
    if (body === null || typeof body !== "object" || Array.isArray(body)) return { ok: false, error: "Choose who to block" };
    const record = body as Record<string, unknown>;
    // Strict: a member id is never accepted; the agent blocks through the person's own conversation.
    if (Object.keys(record).some(key => key !== "referralRequestId" && key !== "reason")) return { ok: false, error: "Choose who to block" };
    if (record.referralRequestId === undefined || record.referralRequestId === null) return { ok: false, error: "Choose who to block" };
    const referralRequestId = typeof record.referralRequestId === "number" && Number.isSafeInteger(record.referralRequestId) && record.referralRequestId > 0 && record.referralRequestId <= 2_147_483_647
      ? record.referralRequestId : undefined;
    if (referralRequestId === undefined) return { ok: false, error: "Invalid conversation reference" };
    if (record.reason === undefined || record.reason === null) return { ok: true, referralRequestId, reason: null };
    if (typeof record.reason !== "string") return { ok: false, error: "Keep the reason under 255 characters" };
    const reason = record.reason.trim();
    if (reason.length > 255) return { ok: false, error: "Keep the reason under 255 characters" };
    return { ok: true, referralRequestId, reason: reason.length ? reason : null };
  };
  const blockRefusal = (error: unknown): { status: number; message: string } => {
    if (error instanceof BlockCheckUnavailableError) return { status: 503, message: "Blocking is temporarily unavailable" };
    const message = error instanceof Error ? error.message : "Blocking is temporarily unavailable";
    if (/cannot block yourself|another participant/i.test(message)) return { status: 400, message };
    if (/not available|could not be found/i.test(message)) return { status: 404, message };
    return { status: 503, message: "Blocking is temporarily unavailable" };
  };

  /**
   * D-443 (2), D-722: the grant owner's own blocks, newest first, through the person's own list.
   * Any live grant may read it; the response whitelists `{ id, reason, createdAt }` only and never
   * carries the other account id, name or email. Audit detail names only the count.
   */
  app.get("/api/agent/v1/blocks", blockLimit, async (req, res) => {
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.blocks_list");
    if (!grant) return;
    if (!deps.blocks) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.blocks_list", outcome: "failure" });
      return blockUnavailable(res);
    }
    try {
      const rows = await deps.blocks.list(grant.userId);
      const view = agentBlockListSchema.parse({
        blocks: rows.map(row => ({
          id: row.id,
          reason: typeof row.reason === "string" ? row.reason.slice(0, 255) : null,
          createdAt: isoOf(row.createdAt) ?? "",
        })),
      });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.blocks_list", outcome: "success" });
      return noStore(res).json(view);
    } catch (error) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.blocks_list", outcome: "failure" });
      if (error instanceof BlockCheckUnavailableError) return blockUnavailable(res);
      return blockUnavailable(res);
    }
  });

  /**
   * D-443 (2), D-722: blocks the other participant of the grant owner's own referral request
   * through the person's own counterpart check and block transaction (canonical pair row,
   * idempotent re-block). Needs the existing `send` scope; the body is strict
   * `{ referralRequestId, reason? }` and never accepts a member id. Answers 201 for a new block
   * and 200 with `created: false` for an existing one. Audit detail names the request id and
   * `created` only.
   */
  app.post("/api/agent/v1/blocks", blockLimit, async (req, res) => {
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.block_create");
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.block_create", outcome: "denied", detail: AGENT_ERROR.blocksScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.blocksScope, AGENT_ERROR.blocksScope));
    }
    const parsed = parseBlockBody(req.body);
    if (!parsed.ok) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.block_create", outcome: "denied", detail: "invalid body" });
      return noStore(res).status(400).json(agentErrorBody("invalid_block_input", parsed.error));
    }
    if (!deps.blocks) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.block_create", outcome: "failure", detail: `request ${parsed.referralRequestId}` });
      return blockUnavailable(res);
    }
    try {
      const counterpart = await deps.blocks.findCounterpart(grant.userId, parsed.referralRequestId);
      const result = await deps.blocks.block(grant.userId, counterpart.counterpartUserId, parsed.reason);
      const created = result.created === true;
      const view = agentBlockCreateResultSchema.parse({ blocked: true, created, id: result.id });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.block_create", outcome: "success", detail: `request ${parsed.referralRequestId} created ${created}` });
      return noStore(res).status(created ? 201 : 200).json(view);
    } catch (error) {
      const refusal = blockRefusal(error);
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.block_create", outcome: refusal.status < 500 ? "denied" : "failure", detail: `request ${parsed.referralRequestId}` });
      if (refusal.status === 503) return blockUnavailable(res);
      return noStore(res).status(refusal.status).json(agentErrorBody(refusal.status === 404 ? "conversation_not_found" : "block_refused", refusal.message));
    }
  });

  /**
   * D-443 (2), D-722: removes a block owned by the grant owner through the person's own ownership
   * delete. Needs the existing `send` scope; another account's or missing block answers 404 with
   * the store's plain message. Audit detail names only the block id.
   */
  app.delete("/api/agent/v1/blocks/:blockId", blockLimit, async (req, res) => {
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.block_remove");
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.block_remove", outcome: "denied", detail: AGENT_ERROR.blocksScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.blocksScope, AGENT_ERROR.blocksScope));
    }
    const blockId = blockIdOf(req);
    if (blockId === undefined) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.block_remove", outcome: "denied", detail: "invalid block id" });
      return noStore(res).status(400).json(agentErrorBody("invalid_block_reference", "Invalid block reference"));
    }
    if (!deps.blocks) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.block_remove", outcome: "failure", detail: `block ${blockId}` });
      return blockUnavailable(res);
    }
    try {
      const result = await deps.blocks.unblock(grant.userId, blockId);
      const view = agentBlockRemoveResultSchema.parse({ unblocked: result.unblocked === true });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.block_remove", outcome: "success", detail: `block ${blockId}` });
      return noStore(res).json(view);
    } catch (error) {
      const refusal = blockRefusal(error);
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.block_remove", outcome: refusal.status < 500 ? "denied" : "failure", detail: `block ${blockId}` });
      if (refusal.status === 503) return blockUnavailable(res);
      return noStore(res).status(refusal.status).json(agentErrorBody(refusal.status === 404 ? "block_not_found" : "block_refused", refusal.message));
    }
  });

  // ---- AGENT-ACT-safety-reports (D-443 (2), D-1058): the person's own safety reports ----
  // Same safety-report store the person's /api/safety-reports routes call: the six reasons, target
  // ownership, details trim, 20-a-day cap and references stay single-sourced. Any live grant may
  // read the owner's own reports; filing one needs `send` and is not idempotent. Audit detail names
  // only the report id; a store refusal detail is a fixed word, never the store's sentence.
  const safetyReportLimit = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  const safetyReportsUnavailable = (res: Response) => { reportAgentFailure(res, "safetyReportsUnavailable"); return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.safetyReportsUnavailable, AGENT_ERROR.safetyReportsUnavailable)); }
  const safetyReportRefusal = (error: unknown): { status: number; message: string } => {
    const message = error instanceof Error ? error.message : "";
    return /choose|invalid|yourself|only report|several reports|up to/i.test(message)
      ? { status: 400, message }
      : { status: 503, message: AGENT_ERROR.safetyReportsUnavailable };
  };

  /**
   * D-443 (2), D-1058: the grant owner's own safety reports, newest first, in the same five fields
   * the person's own `/api/safety-reports/mine` answers. No details, reporter id, reported user,
   * message, request or admin note. Any live grant may read; audit detail is outcome only.
   */
  app.get("/api/agent/v1/safety-reports", safetyReportLimit, async (req, res) => {
    const action = "agent.safety_reports_read";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!deps.safetyReports) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      return safetyReportsUnavailable(res);
    }
    try {
      const rows = await deps.safetyReports.list(grant.userId);
      const view = agentSafetyReportsResponseSchema.parse({
        reports: rows.map(row => ({
          id: row.id,
          reason: row.reason,
          status: row.status,
          urgent: row.urgent,
          createdAt: isoOf(row.createdAt) ?? "",
        })),
      });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      return safetyReportsUnavailable(res);
    }
  });

  /**
   * D-443 (2), D-1058: file a safety report on the grant owner's own account through the person's
   * own store. The strict body never accepts a reporter id, status or decision; the store keeps the
   * six reasons, target ownership, details trim, 20-a-day cap and reference. Filing needs `send`.
   */
  app.post("/api/agent/v1/safety-reports", safetyReportLimit, async (req, res) => {
    const action = "agent.safety_report_create";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: AGENT_ERROR.safetyReportsScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.safetyReportsScope, AGENT_ERROR.safetyReportsScope));
    }
    const parsed = agentSafetyReportCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid body" });
      return noStore(res).status(400).json(agentErrorBody(AGENT_ERROR_CODE.safetyReportsInvalid, AGENT_ERROR.safetyReportsInvalid));
    }
    if (!deps.safetyReports) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      return safetyReportsUnavailable(res);
    }
    try {
      const report = await deps.safetyReports.create(grant.userId, parsed.data);
      const view = agentSafetyReportCreatedSchema.parse({ report });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success", detail: `report ${view.report.id}` });
      return noStore(res).status(201).json(view);
    } catch (error) {
      const refusal = safetyReportRefusal(error);
      if (refusal.status === 503) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
        return safetyReportsUnavailable(res);
      }
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "store refusal" });
      return noStore(res).status(400).json(agentErrorBody("invalid_safety_report", refusal.message));
    }
  });

  // ---- AGENT-ACT-referral-calls (D-443 (2), D-1318): the grant owner's own referral calls ----
  // Same no-show service, policy and store the person's /api/referrals/:id/calls routes call. The
  // ladder switch is read the way those routes were registered: a 404 before identity, body or
  // store work while NO_SHOW_BAN_ENABLED is off (the person's routes do not exist then either).
  // Any live grant may read; the four writes need `send`; an agent never acts as the referrer.
  // Audit detail names only the call or report id and state — never details text, name or email.
  const referralCallsLimit = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  const referralCallsOn = () => deps.referralCalls?.enabled?.() ?? noShowBanEnabled();
  const referralCallsUnavailable = (res: Response) => { reportAgentFailure(res, "referralCallsUnavailable"); return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.referralCallsUnavailable, AGENT_ERROR.referralCallsUnavailable)); }
  const positiveIdOf = (raw: string | undefined): number | null => {
    if (!raw || !/^[1-9]\d*$/.test(raw)) return null;
    const id = Number(raw);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
  };

  /**
   * D-443 (2), D-1318: the grant owner's own calls on their own seeker-side request, in the same
   * fields the person's GET /api/referrals/:id/calls answers, with `proposedBy` relative to the
   * grant owner. No user id, name or email. Any live grant may read; audit names outcome only.
   */
  app.get("/api/agent/v1/requests/:requestId/calls", referralCallsLimit, async (req, res) => {
    const action = "agent.referral_calls_read";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    if (!referralCallsOn()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    const requestId = positiveIdOf(req.params.requestId);
    if (requestId === null) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid request id" });
      return noStore(res).status(404).json(agentErrorBody("referral_not_found", "That referral could not be found."));
    }
    if (!deps.referralCalls) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      return referralCallsUnavailable(res);
    }
    try {
      const result = await deps.referralCalls.list(grant.userId, requestId);
      if (!result) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "not found" });
        return noStore(res).status(404).json(agentErrorBody("referral_not_found", "That referral could not be found."));
      }
      const view = agentReferralCallsResponseSchema.parse({
        calls: result.calls.map(call => ({
          id: call.id,
          startsAt: call.startsAt,
          minutes: call.minutes,
          status: call.status,
          proposedBy: call.proposedByUserId === grant.userId ? "seeker" : "referrer",
          seekerAttendance: call.seekerAttendance,
          referrerAttendance: call.referrerAttendance,
        })),
      });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      return referralCallsUnavailable(res);
    }
  });

  /**
   * D-443 (2), D-1318: propose a call on the grant owner's own accepted referral. Needs `send`.
   * The service's own proposals rule (accepted request, future time, 10-120 minutes) stays in
   * shared/noShowPolicy.ts. A retried propose of the same time and length returns the existing
   * call with 200 { callId, replayed: true }; a first proposal answers 201 { callId, replayed: false }.
   */
  app.post("/api/agent/v1/requests/:requestId/calls", referralCallsLimit, async (req, res) => {
    const action = "agent.referral_call_propose";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    if (!referralCallsOn()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: AGENT_ERROR.referralCallsScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.referralCallsScope, AGENT_ERROR.referralCallsScope));
    }
    const requestId = positiveIdOf(req.params.requestId);
    if (requestId === null) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid request id" });
      return noStore(res).status(404).json(agentErrorBody("referral_not_found", "That referral could not be found."));
    }
    const parsed = agentReferralCallProposeSchema.safeParse(req.body);
    const startsAt = parsed.success ? new Date(parsed.data.startsAt) : new Date(Number.NaN);
    if (!parsed.success || Number.isNaN(startsAt.getTime())) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid body" });
      return noStore(res).status(400).json(agentErrorBody(AGENT_ERROR_CODE.referralCallsInvalid, AGENT_ERROR.referralCallsInvalid));
    }
    if (!deps.referralCalls) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      return referralCallsUnavailable(res);
    }
    try {
      const result = await deps.referralCalls.propose(grant.userId, { referralRequestId: requestId, startsAt, minutes: parsed.data.minutes ?? 15 });
      if (!result.ok) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "refused" });
        const status = /could not be found/i.test(result.error) ? 404 : 400;
        return noStore(res).status(status).json(agentErrorBody(status === 404 ? "call_not_found" : "invalid_call_request", result.error));
      }
      const view = agentReferralCallProposedSchema.parse({ callId: result.value.callId, replayed: result.value.replayed });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success", detail: `call ${view.callId} ${view.replayed ? "replayed" : "proposed"}` });
      return noStore(res).status(view.replayed ? 200 : 201).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      return referralCallsUnavailable(res);
    }
  });

  /**
   * D-443 (2), D-1318: confirm or decline the other side's proposal on the grant owner's own call.
   * Needs `send`; replaying the same answer on a call already in that state answers 200 { status }.
   */
  app.post("/api/agent/v1/referral-calls/:callId/respond", referralCallsLimit, async (req, res) => {
    const action = "agent.referral_call_respond";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    if (!referralCallsOn()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: AGENT_ERROR.referralCallsScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.referralCallsScope, AGENT_ERROR.referralCallsScope));
    }
    const callId = positiveIdOf(req.params.callId);
    if (callId === null) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid call id" });
      return noStore(res).status(404).json(agentErrorBody("call_not_found", "That call could not be found."));
    }
    const parsed = agentReferralCallRespondSchema.safeParse(req.body);
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid body" });
      return noStore(res).status(400).json(agentErrorBody(AGENT_ERROR_CODE.referralCallsInvalid, AGENT_ERROR.referralCallsInvalid));
    }
    if (!deps.referralCalls) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      return referralCallsUnavailable(res);
    }
    try {
      const result = await deps.referralCalls.respond(grant.userId, { callId, accept: parsed.data.accept });
      if (!result.ok) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "refused" });
        const status = /could not be found|only answer a call you were part of/i.test(result.error) ? 404 : 400;
        return noStore(res).status(status).json(agentErrorBody(status === 404 ? "call_not_found" : "invalid_call_response", result.error));
      }
      const view = agentReferralCallAnsweredSchema.parse({ status: result.value.status });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success", detail: `call ${callId} ${view.status}` });
      return noStore(res).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      return referralCallsUnavailable(res);
    }
  });

  /**
   * D-443 (2), D-1318: mark the grant owner's own attendance after a confirmed call has started.
   * Needs `send`; repeating the same answer stays 200 { attendance }.
   */
  app.post("/api/agent/v1/referral-calls/:callId/attendance", referralCallsLimit, async (req, res) => {
    const action = "agent.referral_call_attendance";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    if (!referralCallsOn()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: AGENT_ERROR.referralCallsScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.referralCallsScope, AGENT_ERROR.referralCallsScope));
    }
    const callId = positiveIdOf(req.params.callId);
    if (callId === null) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid call id" });
      return noStore(res).status(404).json(agentErrorBody("call_not_found", "That call could not be found."));
    }
    const parsed = agentReferralCallAttendanceSchema.safeParse(req.body);
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid body" });
      return noStore(res).status(400).json(agentErrorBody(AGENT_ERROR_CODE.referralCallsInvalid, AGENT_ERROR.referralCallsInvalid));
    }
    if (!deps.referralCalls) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      return referralCallsUnavailable(res);
    }
    try {
      const result = await deps.referralCalls.attendance(grant.userId, { callId, attended: parsed.data.attended });
      if (!result.ok) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "refused" });
        const status = /could not be found|only answer for a call you were part of/i.test(result.error) ? 404 : 400;
        return noStore(res).status(status).json(agentErrorBody(status === 404 ? "call_not_found" : "invalid_call_attendance", result.error));
      }
      const view = agentReferralCallAttendanceResultSchema.parse({ attendance: result.value.attendance });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success", detail: `call ${callId} ${view.attendance}` });
      return noStore(res).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      return referralCallsUnavailable(res);
    }
  });

  /**
   * D-443 (2), D-1318: file the grant owner's own no-show report through the person's policy and
   * service (confirmed call, 15-minute grace, 14-day window, one report per call per reporter).
   * Needs `send`; a repeat is 409 AGENT_ERROR.noShowAlreadyReported and creates nothing. The
   * details text never reaches the audit.
   */
  app.post("/api/agent/v1/safety-reports/no-show", referralCallsLimit, async (req, res) => {
    const action = "agent.no_show_report";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    if (!referralCallsOn()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: AGENT_ERROR.referralCallsScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.referralCallsScope, AGENT_ERROR.referralCallsScope));
    }
    const parsed = agentNoShowReportSchema.safeParse(req.body);
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid body" });
      return noStore(res).status(400).json(agentErrorBody(AGENT_ERROR_CODE.referralCallsInvalid, AGENT_ERROR.referralCallsInvalid));
    }
    if (!deps.referralCalls) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      return referralCallsUnavailable(res);
    }
    try {
      const result = await deps.referralCalls.fileNoShow(grant.userId, {
        referralRequestId: parsed.data.referralRequestId,
        callId: parsed.data.callId,
        reporterWasThere: parsed.data.reporterWasThere,
        details: parsed.data.details ?? null,
      });
      if (!result.ok) {
        if (/already reported this call/i.test(result.error)) {
          event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: `call ${parsed.data.callId} already reported` });
          return noStore(res).status(409).json(agentErrorBody(AGENT_ERROR_CODE.noShowAlreadyReported, AGENT_ERROR.noShowAlreadyReported));
        }
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "refused" });
        const status = /could not be found|does not belong to this referral|only report a call you were part of/i.test(result.error) ? 404 : 400;
        return noStore(res).status(status).json(agentErrorBody(status === 404 ? "call_not_found" : "invalid_no_show_report", result.error));
      }
      const view = agentNoShowReportedSchema.parse(result.value);
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success", detail: `report ${view.reportId}` });
      return noStore(res).status(201).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      return referralCallsUnavailable(res);
    }
  });

  // ---- AGENT-ACT-talent-hides (D-443 (2), D-930): the person's own hidden companies ----
  // Same hide store the person's /api/talent/hides routes call: directory resolution, duplicate
  // no-op, ownership delete and the immediate employer unlock/reference revocation stay
  // single-sourced. The audit detail names only the hide id and the created/removed flag, never
  // the hidden company's name or domain. Any live grant may list; adding or removing needs `send`.
  const talentHidesLimit = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  const TALENT_HIDE_MESSAGES = {
    list: "We could not load your hidden companies. Try again in a moment.",
    add: "We could not add this company. Try again in a moment.",
    remove: "We could not remove this company. Try again in a moment.",
  };
  const talentHideInputSchema = z.object({
    companyId: z.number().int().positive().optional(),
    companyName: z.string().trim().min(1).max(160).optional(),
    companyDomain: z.string().trim().min(3).max(255).optional(),
  }).strict();
  const talentHideIdOf = (req: Request): number | undefined => {
    const raw = req.params.hideId ?? "";
    if (!/^[1-9]\d{0,9}$/.test(raw)) return undefined;
    const id = Number(raw);
    return Number.isSafeInteger(id) && id <= 2_147_483_647 ? id : undefined;
  };

  /**
   * D-443 (2), D-930: the grant owner's own hidden companies, newest first, through the person's
   * own list. Any live grant may read it; the response carries only the hide's own fields.
   */
  app.get("/api/agent/v1/talent-hides", talentHidesLimit, async (req, res) => {
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.talent_hides_list");
    if (!grant) return;
    if (!deps.talentHides) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.talent_hides_list", outcome: "failure" });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("talent_hides_unavailable", TALENT_HIDE_MESSAGES.list));
    }
    try {
      const rows = await deps.talentHides.list(grant.userId);
      const view = agentTalentHideListSchema.parse({
        hides: rows.map(row => ({
          id: row.id,
          companyId: row.companyId,
          companyName: row.companyName,
          companyDomain: row.companyDomain,
          createdAt: isoOf(row.createdAt) ?? "",
        })),
      });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.talent_hides_list", outcome: "success" });
      return noStore(res).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.talent_hides_list", outcome: "failure" });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("talent_hides_unavailable", TALENT_HIDE_MESSAGES.list));
    }
  });

  /**
   * D-443 (2), D-930: adds one hidden company through the person's own store, so directory
   * resolution, duplicate no-op and employer unlock/reference revocation stay single-sourced.
   * Needs the `send` scope; answers 201 with `created: true` for a new hide and 200 with
   * `created: false` for a duplicate. Never returns `revokedEmployers`.
   */
  app.post("/api/agent/v1/talent-hides", talentHidesLimit, async (req, res) => {
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.talent_hide_added");
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.talent_hide_added", outcome: "denied", detail: AGENT_ERROR.talentHidesScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.talentHidesScope, AGENT_ERROR.talentHidesScope));
    }
    const parsed = talentHideInputSchema.safeParse(req.body ?? {});
    if (!parsed.success || (parsed.data.companyId === undefined && !parsed.data.companyName && !parsed.data.companyDomain)) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.talent_hide_added", outcome: "denied", detail: "invalid body" });
      return noStore(res).status(400).json(agentErrorBody("hidden_company_required", "Choose a company to hide from"));
    }
    if (!deps.talentHides) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.talent_hide_added", outcome: "failure" });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("talent_hide_add_unavailable", TALENT_HIDE_MESSAGES.add));
    }
    try {
      const result = await deps.talentHides.add(grant.userId, parsed.data);
      const created = result.created === true;
      const view = agentTalentHideAddResultSchema.parse({
        hide: { id: result.id, companyId: result.companyId, companyName: result.companyName, companyDomain: result.companyDomain, created },
      });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.talent_hide_added", outcome: "success", detail: `hide ${view.hide.id} created ${created}` });
      return noStore(res).status(created ? 201 : 200).json(view);
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      const denied = message === "This company could not be found" || message === "Choose a company to hide from";
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.talent_hide_added", outcome: denied ? "denied" : "failure" });
      if (message === "This company could not be found") return noStore(res).status(404).json(agentErrorBody("company_not_found", message));
      if (message === "Choose a company to hide from") return noStore(res).status(400).json(agentErrorBody("hidden_company_required", message));
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("talent_hide_add_unavailable", TALENT_HIDE_MESSAGES.add));
    }
  });

  /**
   * D-443 (2), D-930: removes a hidden company owned by the grant owner through the person's own
   * ownership delete. Needs the `send` scope; another person's or unknown hide answers 404.
   */
  app.delete("/api/agent/v1/talent-hides/:hideId", talentHidesLimit, async (req, res) => {
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.talent_hide_removed");
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.talent_hide_removed", outcome: "denied", detail: AGENT_ERROR.talentHidesScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.talentHidesScope, AGENT_ERROR.talentHidesScope));
    }
    const hideId = talentHideIdOf(req);
    if (hideId === undefined) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.talent_hide_removed", outcome: "denied", detail: "invalid hide id" });
      return noStore(res).status(400).json(agentErrorBody("invalid_company_reference", "Invalid company reference"));
    }
    if (!deps.talentHides) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.talent_hide_removed", outcome: "failure", detail: `hide ${hideId}` });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("talent_hide_remove_unavailable", TALENT_HIDE_MESSAGES.remove));
    }
    try {
      const result = await deps.talentHides.remove(grant.userId, hideId);
      if (!result.removed) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.talent_hide_removed", outcome: "denied", detail: `hide ${hideId}` });
        return noStore(res).status(404).json(agentErrorBody("hidden_company_not_found", "That hidden company could not be found"));
      }
      const view = agentTalentHideRemoveResultSchema.parse({ removed: true });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.talent_hide_removed", outcome: "success", detail: `hide ${hideId} removed true` });
      return noStore(res).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.talent_hide_removed", outcome: "failure", detail: `hide ${hideId}` });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("talent_hide_remove_unavailable", TALENT_HIDE_MESSAGES.remove));
    }
  });

  // ---- AGENT-ACT-talent-consent (D-443 (2), D-1953): the person's own employer talent-discovery consent ----
  // Same store functions the person's tRPC talentConsent procedures call: the policy version, fields,
  // active-job-seeker gate, access history and immediate revocations stay single-sourced. Any live grant
  // may read the grant owner's own state and access history; opting in, opting out or revoking one
  // employer needs `send`. The audit carries only counts and flags: never a field value, employer name,
  // employer id, policy text or reason text.
  const talentConsentLimit = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  const TALENT_CONSENT_INVALID = "Check your talent-discovery consent settings and try again";
  const consentFieldsOf = (raw: unknown): string[] => {
    if (Array.isArray(raw)) return raw.map(String);
    if (typeof raw === "string") {
      try {
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed.map(String) : [];
      } catch {
        return [];
      }
    }
    return [];
  };

  /**
   * D-443 (2), D-1953: the grant owner's own talent-discovery consent state through the person's
   * own store. Any live grant may read it; the response carries only the person's own consent,
   * history and hide rows with dates as ISO and field lists parsed.
   */
  app.get("/api/agent/v1/talent-consent", talentConsentLimit, async (req, res) => {
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.talent_consent_read");
    if (!grant) return;
    if (!deps.talentConsent) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.talent_consent_read", outcome: "failure" });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("talent_consent_unavailable", AGENT_TALENT_CONSENT_UNAVAILABLE));
    }
    try {
      const state = await deps.talentConsent.state(grant.userId);
      const view = agentTalentConsentStateSchema.parse({
        policyVersion: state.policyVersion,
        availableFields: state.availableFields,
        audience: state.audience,
        purpose: state.purpose,
        retentionDays: state.retentionDays,
        contactFlow: state.contactFlow,
        paidUnlockInvolved: state.paidUnlockInvolved,
        unlockCreditCost: state.unlockCreditCost,
        unlockDays: state.unlockDays,
        active: state.active,
        selectedFields: state.selectedFields,
        history: state.history.map(row => ({
          id: row.id,
          policyVersion: row.policyVersion,
          disclosedFields: consentFieldsOf(row.disclosedFields),
          source: row.source,
          grantedAt: isoOf(row.grantedAt),
          revokedAt: isoOf(row.revokedAt),
          revocationReason: row.revocationReason,
        })),
        hides: state.hides.map(row => ({
          id: row.id,
          companyId: row.companyId,
          companyName: row.companyName,
          companyDomain: row.companyDomain,
          createdAt: isoOf(row.createdAt) ?? "",
        })),
      });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.talent_consent_read", outcome: "success" });
      return noStore(res).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.talent_consent_read", outcome: "failure" });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("talent_consent_unavailable", AGENT_TALENT_CONSENT_UNAVAILABLE));
    }
  });

  /**
   * D-443 (2), D-1953: the grant owner's own employer access history, newest first, through the
   * person's own list. Any live grant may read it; the rows carry only the person's own unlocks.
   */
  app.get("/api/agent/v1/talent-consent/access-history", talentConsentLimit, async (req, res) => {
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.talent_access_history_read");
    if (!grant) return;
    if (!deps.talentConsent) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.talent_access_history_read", outcome: "failure" });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("talent_consent_unavailable", AGENT_TALENT_CONSENT_UNAVAILABLE));
    }
    try {
      const rows = await deps.talentConsent.accessHistory(grant.userId);
      const view = agentTalentAccessHistorySchema.parse({
        history: rows.map(row => ({
          id: row.id,
          employerUserId: row.employerUserId,
          employerCompanyName: row.employerCompanyName,
          consentPolicyVersion: row.consentPolicyVersion,
          disclosedFields: consentFieldsOf(row.disclosedFields),
          unlockedAt: isoOf(row.unlockedAt) ?? "",
          expiresAt: isoOf(row.expiresAt) ?? "",
          revokedAt: isoOf(row.revokedAt),
          revocationReason: row.revocationReason,
        })),
      });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.talent_access_history_read", outcome: "success" });
      return noStore(res).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.talent_access_history_read", outcome: "failure" });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("talent_consent_unavailable", AGENT_TALENT_CONSENT_UNAVAILABLE));
    }
  });

  /**
   * D-443 (2), D-1953: opts the grant owner in through the person's own store with `source: "agent"`
   * fixed server-side. Needs the `send` scope; the store's policy, field, profile and account gates
   * answer themselves.
   */
  app.post("/api/agent/v1/talent-consent/grant", talentConsentLimit, async (req, res) => {
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.talent_consent_granted");
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.talent_consent_granted", outcome: "denied", detail: AGENT_ERROR.talentConsentScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.talentConsentScope, AGENT_ERROR.talentConsentScope));
    }
    const parsed = agentTalentConsentGrantSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.talent_consent_granted", outcome: "denied", detail: "invalid body" });
      return noStore(res).status(400).json(agentErrorBody("invalid_talent_consent", TALENT_CONSENT_INVALID));
    }
    if (!deps.talentConsent) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.talent_consent_granted", outcome: "failure" });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("talent_consent_unavailable", AGENT_TALENT_CONSENT_UNAVAILABLE));
    }
    try {
      const result = await deps.talentConsent.grant(grant.userId, {
        policyVersion: parsed.data.policyVersion,
        disclosedFields: parsed.data.disclosedFields,
        source: "agent",
      });
      const view = agentTalentConsentGrantResultSchema.parse({
        consent: { active: result.active === true, consentId: result.consentId, disclosedFields: result.disclosedFields },
      });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.talent_consent_granted", outcome: "success", detail: `active true fields ${view.consent.disclosedFields.length}` });
      return noStore(res).json(view);
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (message === "Review the current talent-discovery consent before opting in") {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.talent_consent_granted", outcome: "denied", detail: "policy mismatch" });
        return noStore(res).status(400).json(agentErrorBody("talent_consent_policy_changed", message));
      }
      if (message === "Choose at least one field to share") {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.talent_consent_granted", outcome: "denied", detail: "no valid field" });
        return noStore(res).status(400).json(agentErrorBody("talent_consent_fields_required", message));
      }
      if (message === "Complete an active Job Seeker profile before opting in") {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.talent_consent_granted", outcome: "denied", detail: "not an active job seeker" });
        return noStore(res).status(409).json(agentErrorBody("talent_consent_profile_required", message));
      }
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.talent_consent_granted", outcome: "failure" });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("talent_consent_unavailable", AGENT_TALENT_CONSENT_UNAVAILABLE));
    }
  });

  /**
   * D-443 (2), D-1953: opts the grant owner out immediately through the person's own store; an
   * empty body defaults the reason to `seeker_opt_out`. Needs the `send` scope; the audit never
   * records the reason text.
   */
  app.post("/api/agent/v1/talent-consent/revoke", talentConsentLimit, async (req, res) => {
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.talent_consent_revoked");
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.talent_consent_revoked", outcome: "denied", detail: AGENT_ERROR.talentConsentScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.talentConsentScope, AGENT_ERROR.talentConsentScope));
    }
    const contentType = String(req.headers["content-type"] ?? "").toLowerCase();
    const nonJsonBody = contentType !== "" && !contentType.includes("application/json");
    const parsed = agentTalentConsentRevokeSchema.safeParse(nonJsonBody ? null : req.body ?? {});
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.talent_consent_revoked", outcome: "denied", detail: "invalid body" });
      return noStore(res).status(400).json(agentErrorBody("invalid_talent_consent", TALENT_CONSENT_INVALID));
    }
    if (!deps.talentConsent) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.talent_consent_revoked", outcome: "failure" });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("talent_consent_unavailable", AGENT_TALENT_CONSENT_UNAVAILABLE));
    }
    try {
      const result = await deps.talentConsent.revoke(grant.userId, parsed.data.reason ?? "seeker_opt_out");
      const view = agentTalentConsentRevokeResultSchema.parse({ active: result.active });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.talent_consent_revoked", outcome: "success", detail: `active ${view.active}` });
      return noStore(res).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.talent_consent_revoked", outcome: "failure" });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("talent_consent_unavailable", AGENT_TALENT_CONSENT_UNAVAILABLE));
    }
  });

  /**
   * D-443 (2), D-1953: revokes one employer's access for the grant owner through the person's own
   * store. Needs the `send` scope; the audit never names the employer or its id.
   */
  app.post("/api/agent/v1/talent-consent/revoke-employer", talentConsentLimit, async (req, res) => {
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.talent_employer_revoked");
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.talent_employer_revoked", outcome: "denied", detail: AGENT_ERROR.talentConsentScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.talentConsentScope, AGENT_ERROR.talentConsentScope));
    }
    const parsed = agentTalentConsentRevokeEmployerSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.talent_employer_revoked", outcome: "denied", detail: "invalid body" });
      return noStore(res).status(400).json(agentErrorBody("invalid_talent_consent", TALENT_CONSENT_INVALID));
    }
    if (!deps.talentConsent) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.talent_employer_revoked", outcome: "failure" });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("talent_consent_unavailable", AGENT_TALENT_CONSENT_UNAVAILABLE));
    }
    try {
      const result = await deps.talentConsent.revokeEmployer(grant.userId, parsed.data.employerUserId);
      const view = agentTalentConsentRevokeEmployerResultSchema.parse({ revoked: result.revoked });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.talent_employer_revoked", outcome: "success", detail: `revoked ${view.revoked}` });
      return noStore(res).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.talent_employer_revoked", outcome: "failure" });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("talent_consent_unavailable", AGENT_TALENT_CONSENT_UNAVAILABLE));
    }
  });

  app.get("/api/agent/v1/companies", agentBaseLimit, async (req, res) => {
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.companies");
    if (!grant) return;
    if (!grant.canLookup) { event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.companies", outcome: "denied", detail: AGENT_ERROR.scope }); return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.scope, AGENT_ERROR.scope)); }
    try {
      const q = (typeof req.query.q === "string" ? req.query.q : "").trim().toLowerCase();
      let companies = await deps.listCompanies();
      if (q) companies = companies.filter(c => c.name.toLowerCase().includes(q) || c.slug.includes(q));
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.companies", outcome: "success", detail: q ? `q=${q.slice(0, 80)}` : null });
      noStore(res).json({ companies: companies.slice(0, 50) });
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.companies", outcome: "failure" });
      reportAgentFailure(res, "failed");
      noStore(res).status(500).json(agentErrorBody("companies_unavailable", "Companies are unavailable right now"));
    }
  });

  app.get("/api/agent/v1/prices", agentBaseLimit, async (req, res) => {
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.prices");
    if (!grant) return;
    if (!grant.canLookup) { event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.prices", outcome: "denied", detail: AGENT_ERROR.scope }); return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.scope, AGENT_ERROR.scope)); }
    try {
      const region = req.query.region === "IN" ? "IN" : "INTL";
      const catalog = await deps.prices(req, region);
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.prices", outcome: "success", detail: `region=${region}` });
      noStore(res).json(catalog);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.prices", outcome: "failure" });
      reportAgentFailure(res, "unavailable");
      noStore(res).status(503).json(agentErrorBody("prices_unavailable", "Prices are unavailable right now. Try again in a moment."));
    }
  });

  // ---- AGENT-ACT-banded-offer (D-443 (2), D-4012): the grant owner's own live banded offer ----
  // The same `readBandedOffer` helper and `bandedOfferResponseSchema` body the person's
  // GET /api/chargebee/banded/offer answers (`onSale`, the live foundingPlacesLeft count per plan
  // and the owner's own `memberPlan`; `{ onSale: false }` while sales are off, never an estimate),
  // computed for the calling grant's own owner id. Read-only, any live grant (no scope). Every
  // answer is `private, no-store`; a missing dep, provider failure or invalid body answers 503
  // typed `offerUnavailable` (never a false "not on sale"); the audit event carries only the
  // outcome — never a plan id, amount or member.
  const bandedOfferLimit = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  app.get("/api/agent/v1/offer", bandedOfferLimit, async (req, res) => {
    const action = "agent.offer_read";
    if (!deps.enabled()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    const unavailable = () => {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "offerUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.offerUnavailable, AGENT_ERROR.offerUnavailable));
    };
    if (typeof deps.bandedOffer !== "function") return unavailable();
    try {
      const offer = bandedOfferResponseSchema.parse(await deps.bandedOffer(grant.userId));
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).status(200).json(offer);
    } catch {
      return unavailable();
    }
  });

  // ---- AGENT-ACT-job-link-preview (D-443 (2), D-110000000000): a pasted job link's preview ----
  // The same `previewJobLinkRequest` pipeline the person's POST /api/job-link/preview route uses
  // (URL validation, own-job-page/permitted-board/Workday/SmartRecruiters/SuccessFactors catalog
  // branches, forbidden-host rules, previewJobLink and employer suggestion), always read-only. Any
  // live grant may call it (no scope needed); the strict `{ url }` body refuses missing, non-string
  // or telemetry fields, an invalid link answers the person route's own 400 sentence, and a missing
  // dep or failure answers 503 typed. Every answer is `private, no-store`; the audit event carries
  // only the outcome — never the URL, company domain/name, role title, suggestion or status detail —
  // and no browser visit funnel count is recorded.
  const jobLinkPreviewLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  const jobLinkPreviewBody = z.strictObject({ url: z.string() });
  app.post("/api/agent/v1/job-link/preview", jobLinkPreviewLimit, async (req, res) => {
    const action = "agent.job_link_previewed";
    if (!deps.enabled()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    const parsed = jobLinkPreviewBody.safeParse(req.body);
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
      return noStore(res).status(400).json(agentErrorBody(AGENT_ERROR_CODE.jobLinkPreviewInvalid, AGENT_ERROR.jobLinkPreviewInvalid));
    }
    const unavailable = () => {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "jobLinkPreviewUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.jobLinkPreviewUnavailable, AGENT_ERROR.jobLinkPreviewUnavailable));
    };
    if (typeof deps.jobLinkPreview !== "function") return unavailable();
    let outcome: JobLinkPreviewRequestOutcome | undefined;
    try {
      outcome = await deps.jobLinkPreview(parsed.data.url);
    } catch {
      outcome = undefined;
    }
    if (!outcome) return unavailable();
    if (!outcome.ok) {
      if (outcome.kind === "invalid_url") {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
        return noStore(res).status(400).json(agentErrorBody(AGENT_ERROR_CODE.jobLinkPreviewInvalid, AGENT_ERROR.jobLinkPreviewInvalid));
      }
      return unavailable();
    }
    try {
      const view = agentJobLinkPreviewResponseSchema.parse(outcome.result);
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).status(200).json(view);
    } catch {
      return unavailable();
    }
  });

  // ---- D-443 (2), AGENT-ACT-quote: the pre-send quote the person's ask form shows ----
  // Same strict quote, pricing and balance functions the person's /api/company-referrals/quote
  // route calls, always on the grant owner's own wallet. Needs the `lookup` scope; read-only —
  // sending and spending stay on the existing draft/send routes.
  const quoteLimit = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  app.get("/api/agent/v1/quote", quoteLimit, async (req, res) => {
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.quote");
    if (!grant) return;
    if (!grant.canLookup) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.quote", outcome: "denied", detail: AGENT_ERROR.scope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.scope, AGENT_ERROR.scope));
    }
    const url = typeof req.query.url === "string" ? req.query.url.trim() : "";
    const catalogJobId = req.query.catalogJobId ? Number(req.query.catalogJobId) : undefined;
    const opportunityId = req.query.opportunityId ? Number(req.query.opportunityId) : undefined;
    const invalidTarget = () => {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.quote", outcome: "denied", detail: "invalid target" });
      return noStore(res).status(400).json(agentErrorBody(AGENT_ERROR_CODE.quoteTarget, AGENT_ERROR.quoteTarget));
    };
    if (!url && !catalogJobId && !opportunityId) return invalidTarget();
    if (url && !isValidTargetRoleUrl(url)) return invalidTarget();
    if (catalogJobId !== undefined && (!Number.isInteger(catalogJobId) || catalogJobId <= 0)) return invalidTarget();
    if (opportunityId !== undefined && (!Number.isInteger(opportunityId) || opportunityId <= 0)) return invalidTarget();
    if (!deps.askQuote) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.quote", outcome: "failure" });
      reportAgentFailure(res, "quoteUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.quoteUnavailable, AGENT_ERROR.quoteUnavailable));
    }
    try {
      const quote = agentAskQuoteResponseSchema.parse(await deps.askQuote(grant.userId, {
        ...(url ? { url: normalizeTargetRoleUrl(url) } : {}),
        ...(catalogJobId !== undefined ? { catalogJobId } : {}),
        ...(opportunityId !== undefined ? { opportunityId } : {}),
      }));
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.quote", outcome: "success" });
      return noStore(res).json(quote);
    } catch (error) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.quote", outcome: "failure" });
      if (error instanceof AgentAskQuotePreviewError) res.set("Retry-After", "30");
      reportAgentFailure(res, "quoteUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.quoteUnavailable, AGENT_ERROR.quoteUnavailable));
    }
  });

  app.post("/api/agent/v1/drafts", agentBaseLimit, async (req, res) => {
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.draft_create");
    if (!grant) return;
    if (!grant.canDraft) { event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.draft_create", outcome: "denied", detail: AGENT_ERROR.scope }); return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.scope, AGENT_ERROR.scope)); }
    const parsed = agentDraftInputSchema.safeParse(req.body);
    if (!parsed.success) return noStore(res).status(400).json(agentErrorBody("invalid_draft_input", parsed.error.issues[0]?.message ?? "Check the draft and try again"));
    const input = parsed.data;
    try {
      const company = await deps.getCompanyDirectoryEntry(input.companySlug);
      if (!company) return noStore(res).status(400).json(agentErrorBody("company_required", "Choose a company from the list"));
      const { level, cost } = deps.quoteCost(input.targetRoleUrl);
      if (cost > grant.maxCreditsPerAsk) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.draft_create", outcome: "denied", detail: `cost ${cost} > per-ask limit ${grant.maxCreditsPerAsk}` });
        return noStore(res).status(400).json({ ...agentErrorBody(AGENT_ERROR_CODE.creditLimit, AGENT_ERROR.creditLimit), cost, limit: grant.maxCreditsPerAsk });
      }
      const [draftsToday, creditsDay, creditsWeek] = await Promise.all([
        deps.store.countDraftsSince(grant.id, new Date(nowMs() - DAY_MS)),
        deps.store.sumDraftCreditsSince(grant.id, new Date(nowMs() - DAY_MS)),
        deps.store.sumDraftCreditsSince(grant.id, new Date(nowMs() - 7 * DAY_MS)),
      ]);
      if (draftsToday >= grant.maxAsksPerDay) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.draft_create", outcome: "denied", detail: AGENT_ERROR.askLimit });
        return noStore(res).status(429).json({ ...agentErrorBody(AGENT_ERROR_CODE.askLimit, AGENT_ERROR.askLimit), limit: grant.maxAsksPerDay });
      }
      if (creditsDay + cost > grant.maxCreditsPerDay || creditsWeek + cost > grant.maxCreditsPerWeek) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.draft_create", outcome: "denied", detail: "over daily/weekly credit limit" });
        return noStore(res).status(429).json(agentErrorBody(AGENT_ERROR_CODE.creditLimit, AGENT_ERROR.creditLimit));
      }
      const draft = await deps.store.createDraft({ grantId: grant.id, userId: grant.userId, companySlug: input.companySlug, targetRoleUrl: input.targetRoleUrl, note: input.note?.trim() ?? "", jobLevel: level, creditCost: cost });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.draft_create", outcome: "success", detail: `draft ${draft.id} for ${input.companySlug}, ${cost} credit(s)` });
      noStore(res).status(201).json({ draft: draftView(draft), company: { name: company.name } });
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.draft_create", outcome: "failure" });
      reportAgentFailure(res, "failed");
      noStore(res).status(500).json(agentErrorBody("draft_save_unavailable", "The draft could not be saved"));
    }
  });

  // D-49000: any live grant reads only its owner's existing profile facts. The card stays
  // on the person's device; neither successful nor failed reads log those facts.
  app.get("/api/agent/v1/pitch-card", pitchCardLimit, async (req, res) => {
    noStore(res);
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const action = "agent.pitch_card_read";
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!deps.pitchCard) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "pitchCardUnavailable");
      return res.status(503).json(agentErrorBody(AGENT_ERROR_CODE.pitchCardUnavailable, AGENT_ERROR.pitchCardUnavailable));
    }
    try {
      const prefill = await deps.pitchCard.read(grant.userId);
      const view = pitchCardPrefillResponseSchema.parse({ prefill });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return res.json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "pitchCardUnavailable");
      return res.status(503).json(agentErrorBody(AGENT_ERROR_CODE.pitchCardUnavailable, AGENT_ERROR.pitchCardUnavailable));
    }
  });

  /**
   * D-443 (2), AGENT-ACT-smart-pitch: the same resume-grounded starting draft the ask composer's
   * "Generate a starting draft" button produces, on the grant owner's own resume and job link.
   * Needs the existing `draft` scope; the audit detail names only the attachment id and pdfUsed.
   */
  app.post("/api/agent/v1/smart-pitch", smartPitchLimit, async (req, res) => {
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.smart_pitch");
    if (!grant) return;
    if (!grant.canDraft) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.smart_pitch", outcome: "denied", detail: AGENT_ERROR.smartPitchScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.smartPitchScope, AGENT_ERROR.smartPitchScope));
    }
    const parsed = agentSmartPitchInputSchema.safeParse(req.body);
    if (!parsed.success) return noStore(res).status(400).json(agentErrorBody("invalid_smart_pitch_input", parsed.error.issues[0]?.message ?? "Check the starting draft request and try again"));
    const input = parsed.data;
    if (!isValidTargetRoleUrl(input.targetRoleUrl)) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.smart_pitch", outcome: "denied", detail: "invalid target role URL" });
      return noStore(res).status(400).json(agentErrorBody("draft_target_and_resume_required", "Add a valid Target Role URL and uploaded resume first"));
    }
    if (!deps.smartPitch) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.smart_pitch", outcome: "failure", detail: "smart pitch unavailable" });
      reportAgentFailure(res, "smartPitchUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.smartPitchUnavailable, AGENT_ERROR.smartPitchUnavailable));
    }
    try {
      const result = await deps.smartPitch(grant.userId, {
        attachmentId: input.attachmentId,
        targetRoleUrl: input.targetRoleUrl,
        ...(input.companyDomain ? { companyDomain: input.companyDomain } : {}),
      });
      const view = agentSmartPitchResultSchema.parse({ draft: result.draft });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.smart_pitch", outcome: "success", detail: `attachment ${input.attachmentId}, pdfUsed ${result.pdfUsed === true}` });
      return noStore(res).json(view);
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (/private resume is unavailable/i.test(message)) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.smart_pitch", outcome: "denied", detail: "resume unavailable" });
        return noStore(res).status(403).json(agentErrorBody("private_resume_unavailable", "Your private resume is unavailable"));
      }
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.smart_pitch", outcome: "failure", detail: "smart pitch failed" });
      reportAgentFailure(res, "smartPitchUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.smartPitchUnavailable, AGENT_ERROR.smartPitchUnavailable));
    }
  });

  /**
   * D-443 (2), AGENT-ACT-reasons-coach: the same questions the ask composer's "Sharpen this" asks,
   * from the grant owner's own three reasons, through the person's own reasons-coach service and
   * budget. Needs the existing `draft` scope; the answers, limits and sentences match
   * `/api/ask/reasons-coach`. One audit event per call; its detail never names the reasons, role
   * title, company name, questions, receipt or key.
   */
  app.post("/api/agent/v1/reasons-coach", reasonsCoachLimit, async (req, res) => {
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const action = "agent.reasons_coach";
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    const record = (outcome: "success" | "denied" | "failure", detail: string) =>
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome, detail });
    const unavailable = (detail: string) => {
      record("failure", detail);
      reportAgentFailure(res, "reasonsCoachUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.reasonsCoachUnavailable, AGENT_ERROR.reasonsCoachUnavailable));
    };
    if (!grant.canDraft) {
      record("denied", AGENT_ERROR.reasonsCoachScope);
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.reasonsCoachScope, AGENT_ERROR.reasonsCoachScope));
    }
    // The person's route caps the body at 4096 bytes; the app-wide JSON parser runs first here.
    if (Buffer.byteLength(JSON.stringify(req.body ?? {})) > 4096) {
      record("denied", "body too large");
      return noStore(res).status(413).json(agentErrorBody("request_too_large", "Request body is too large"));
    }
    const parsed = reasonsCoachInputSchema.safeParse(req.body);
    if (!parsed.success) {
      record("denied", "invalid input");
      return noStore(res).status(400).json(agentErrorBody("invalid_reasons", "Send three reasons of up to 140 characters each, with only an optional role and company."));
    }
    const rawKey = req.headers["idempotency-key"];
    const key = typeof rawKey === "string" || rawKey === undefined ? reasonsCoachRequestKeySchema.safeParse(rawKey) : null;
    if (!key || !key.success) {
      record("denied", "invalid key");
      return noStore(res).status(400).json(agentErrorBody("idempotency_key_required", "Send a valid Idempotency-Key header."));
    }
    // No key: help-only, with no admission, storage or provider call (as the person's route).
    if (key.data.state === "legacy") {
      record("success", "help only");
      return noStore(res).json({ questions: [] });
    }
    const coach = deps.reasonsCoach;
    if (!coach) return unavailable("coach not wired");
    try {
      if (!coach.ready()) return unavailable("coach not ready");
      const admission = await coach.admit({ accountId: grant.userId, key: key.data.key, input: parsed.data });
      if (admission.state === "replay") {
        record("success", "replay");
        return noStore(res).json({ questions: [] });
      }
      if (admission.state === "key_conflict") {
        record("denied", "key conflict");
        return noStore(res).status(409).json(agentErrorBody("coaching_conflict", "This request conflicts with an earlier coaching attempt."));
      }
      if (admission.state === "exhausted") {
        record("denied", "daily limit");
        setRetryAfter(res, admission.retryAfterSeconds);
        return noStore(res).status(429).json(agentErrorBody("reasons_coach_limit", REASONS_COACH_LIMIT_MESSAGE));
      }
      if (admission.state !== "admitted") return unavailable("coach unavailable");
      const result = await coach.call({ capability: admission.capability, accountId: grant.userId, input: parsed.data });
      if (result.state !== "completed" || result.outcome !== "succeeded") return unavailable("coach call failed");
      const view = reasonsCoachResponseSchema.parse({ questions: result.questions });
      record("success", `questions ${view.questions.length}`);
      return noStore(res).json(view);
    } catch {
      return unavailable("coach call failed");
    }
  });

  app.get("/api/agent/v1/drafts", agentBaseLimit, async (req, res) => {
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.draft_list");
    if (!grant) return;
    if (!grant.canDraft) { event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.draft_list", outcome: "denied", detail: AGENT_ERROR.scope }); return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.scope, AGENT_ERROR.scope)); }
    const drafts = await deps.store.listDraftsByGrant(grant.id, 100);
    event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.draft_list", outcome: "success" });
    noStore(res).json({ drafts: drafts.map(draftView) });
  });

  /**
   * SKIPPY-6 (D-290 (1)): the agent asks the seeker to approve a send. This
   * writes one row in the existing approvals queue and nothing else: the draft
   * keeps its status, no credit moves and no ask exists until the seeker
   * approves in their own session.
   */
  app.post("/api/agent/v1/drafts/:id/send-request", agentBaseLimit, async (req, res) => {
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.send_request");
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.send_request", outcome: "denied", detail: AGENT_ERROR.sendScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.sendScope, AGENT_ERROR.sendScope));
    }
    const draftId = Number(req.params.id);
    if (!Number.isInteger(draftId) || draftId <= 0) return noStore(res).status(400).json(agentErrorBody(AGENT_ERROR_CODE.draftUnknown, AGENT_ERROR.draftUnknown));
    try {
      const draft = await deps.store.getDraftForGrant(grant.id, draftId);
      if (!draft) return noStore(res).status(404).json(agentErrorBody(AGENT_ERROR_CODE.draftUnknown, AGENT_ERROR.draftUnknown));
      if (draft.status !== "draft") return noStore(res).status(409).json(agentErrorBody("draft_discarded", "This draft was discarded"));
      const company = await deps.getCompanyDirectoryEntry(draft.companySlug);
      if (!company) return noStore(res).status(400).json(agentErrorBody("company_required", "Choose a company from the list"));
      const created = await deps.store.createSendRequest({
        userId: grant.userId,
        grantId: grant.id,
        agentName: grant.name,
        draft,
        companyDomain: company.domains[0] ?? null,
        expiresAt: new Date(getApprovalExpiresAtMs(nowMs())),
      });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.send_request", outcome: "success", detail: `approval ${created.id} for draft ${draft.id}` });

      // SKIPPY-7 (D-201 (4), D-141): opt-in auto-send runs through the exact SKIPPY-6 approve path.
      if (autoSendOn() && grant.autoSend) {
        try {
          const decide = deps.decideApproval ?? decideAssistantApprovalWithAgentSend;
          const result = await decide(grant.userId, created.id, "approved", { actor: "agent_auto" }) as { id: number; status: "approved"; requestId: number };
          event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.auto_send", outcome: "success", detail: `request ${result.requestId}` });
          const view: AgentSendRequestView = {
            approvalId: created.id,
            status: "approved",
            creditCost: draft.creditCost,
            expiresAt: created.expiresAt.toISOString(),
            requestId: result.requestId,
          };
          return noStore(res).status(201).json({ request: view });
        } catch (err) {
          if (err instanceof AgentSendRefusal) {
            event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.auto_send", outcome: "denied", detail: err.code });
            const view: AgentSendRequestView = {
              approvalId: created.id,
              status: "pending",
              creditCost: draft.creditCost,
              expiresAt: created.expiresAt.toISOString(),
              note: err.message,
            };
            return noStore(res).status(201).json({ request: view });
          }
          event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.auto_send", outcome: "failure", detail: err instanceof Error ? err.message.slice(0, 500) : "unexpected error" });
          const view: AgentSendRequestView = {
            approvalId: created.id,
            status: "pending",
            creditCost: draft.creditCost,
            expiresAt: created.expiresAt.toISOString(),
            note: "An error occurred during auto-send",
          };
          return noStore(res).status(201).json({ request: view });
        }
      }

      // D-060: one in-app notice, and at most one email a day with a direct link.
      await deps.notifySendRequest({ userId: grant.userId, agentName: grant.name, approvalId: created.id, companyName: company.name, cost: draft.creditCost, origin: publicOutboundOrigin(req) }).catch(() => undefined);
      const view: AgentSendRequestView = { approvalId: created.id, status: "pending", creditCost: draft.creditCost, expiresAt: created.expiresAt.toISOString() };
      noStore(res).status(201).json({ request: view });
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.send_request", outcome: "failure" });
      reportAgentFailure(res, "failed");
      noStore(res).status(500).json(agentErrorBody("send_request_save_failed", "The send request could not be saved"));
    }
  });

  /**
   * AGENT-PAY-backend (D-443, D-475): checkout-link preparation on the existing
   * banded checkout. Returns only a hosted page for the person to complete with
   * 3-D Secure; nothing is charged off-session and no card data reaches here.
   */
  app.post("/api/agent/v1/checkout-intent", checkoutIntentLimit, async (req, res) => {
    if (!deps.enabled() || !payments.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.checkout_intent");
    if (!grant) return;
    const parsed = agentCheckoutIntentInputSchema.safeParse(req.body);
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.checkout_intent", outcome: "denied", detail: "invalid request" });
      return noStore(res).status(400).json(agentErrorBody("invalid_checkout_input", parsed.error.issues[0]?.message ?? "Check the checkout and try again."));
    }
    try {
      const result = await payments.prepareCheckoutIntent({
        userId: grant.userId,
        grantId: grant.id,
        agentName: grant.name,
        request: parsed.data,
        origin: publicOutboundOrigin(req),
        nowMs: nowMs(),
      });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.checkout_intent", outcome: "success", detail: `approval ${result.approvalId}` });
      return noStore(res).json(result);
    } catch (error) {
      if (error instanceof AgentPaymentError) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.checkout_intent", outcome: "denied", detail: error.code });
        return noStore(res).status(error.status).json({ ...error.extra, error: error.message, code: error.code });
      }
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.checkout_intent", outcome: "failure" });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("checkout_unavailable", "Checkout is not available right now. Nothing has been charged."));
    }
  });

  /**
   * AGENT-ACT-checkout-recovery (D-443, D-475): after the person completes the hosted
   * page the agent prepared, the agent confirms it and reads the provider page's typed
   * outcome (activated / credited / pending / cancelled / requires_review) through the
   * same owner-scoped recovery the person's return routes run
   * (server/checkoutRecovery.ts). Needs the send scope; only the calling grant's own
   * proposal is ever read; another grant's approvalId or hostedPageId answers 404.
   */
  const checkoutConfirmLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  app.post("/api/agent/v1/checkout-intent/confirm", checkoutConfirmLimit, async (req, res) => {
    const action = "agent.checkout_intent_confirm";
    if (!deps.enabled() || !payments.enabled()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "missing send scope" });
      return noStore(res).status(403).json(agentErrorBody("checkout_confirm_scope", AGENT_CHECKOUT_CONFIRM_SCOPE_ERROR));
    }
    const parsed = agentCheckoutConfirmInputSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid confirm" });
      return noStore(res).status(400).json(agentErrorBody("invalid_checkout_confirm", parsed.error.issues[0]?.message ?? "Send the approvalId or the hostedPageId from your checkout-intent result."));
    }
    if (!payments.confirmCheckoutIntent) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("payment_confirm_unavailable", "Payment confirmation is temporarily unavailable. Try again in a moment."));
    }
    try {
      const result = await payments.confirmCheckoutIntent({
        userId: grant.userId,
        grantId: grant.id,
        agentName: grant.name,
        approvalId: parsed.data.approvalId,
        hostedPageId: parsed.data.hostedPageId,
        hostname: req.hostname,
        nowMs: nowMs(),
      });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success", detail: `${result.status} approval ${result.approvalId}` });
      return noStore(res).json(result);
    } catch (error) {
      if (error instanceof AgentPaymentError) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: error.code });
        return noStore(res).status(error.status).json({ ...error.extra, error: error.message, code: error.code });
      }
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("checkout_confirm_unavailable", "We could not confirm this checkout right now. Try again in a moment."));
    }
  });

  /** The calling grant's own checkout proposal (approval, kind, prepare status, hosted page); any live grant reads, no scope. */
  app.get("/api/agent/v1/checkout-intent/:approvalId", checkoutIntentLimit, async (req, res) => {
    const action = "agent.checkout_intent_read";
    if (!deps.enabled() || !payments.enabled()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    const approvalId = /^[1-9]\d{0,9}$/.test(req.params.approvalId ?? "") ? Number(req.params.approvalId) : NaN;
    if (!Number.isSafeInteger(approvalId) || approvalId <= 0 || approvalId > 2_147_483_647 || !payments.readCheckoutIntent) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "not found" });
      return noStore(res).status(404).json(agentErrorBody("checkout_not_found", "We could not find this checkout for your agent."));
    }
    try {
      const view = await payments.readCheckoutIntent({ userId: grant.userId, grantId: grant.id, approvalId });
      if (!view) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "not found" });
        return noStore(res).status(404).json(agentErrorBody("checkout_not_found", "We could not find this checkout for your agent."));
      }
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("checkout_read_unavailable", "We could not read this checkout right now. Try again in a moment."));
    }
  });

  // ---- Seeker surface (signed-in session) ----

  // ---- AGENT-ACT-profile (D-443 (2), D-764): the grant owner's own profile, setup and work items ----
  // The same functions the person's own /api/profile/* and /api/work-items routes call, always with
  // `grant.userId`. Any live grant may read; a change needs the grant's `send` scope. A work item is
  // only ever the grant owner's own row. The audit detail names only the action and a work item id.
  const profileLimit = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  const profileItemIdOf = (raw: string | undefined): number | null => {
    if (!raw || !/^[1-9]\d{0,9}$/.test(raw)) return null;
    const id = Number(raw);
    return Number.isSafeInteger(id) && id <= 2_147_483_647 ? id : null;
  };
  /** The store's own validation refusals (handle, visibility, text type), never a store outage. */
  const profileInvalid = (error: unknown): boolean =>
    error instanceof Error && /^(Profile text|Choose public|List the roles|List up to 5 roles|Handles use|That handle is already taken)/.test(error.message);
  const profileFailure = (res: Response, error: unknown, fallback: string, action: string, grant: GrantRow, itemId?: number): Response => {
    if (error instanceof PlanLimitError) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: itemId === undefined ? "work item limit" : `work item ${itemId}` });
      return noStore(res).status(409).json({ error: error.message, code: error.code, limit: error.limit, cap: error.cap });
    }
    if (profileInvalid(error)) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: itemId === undefined ? "invalid input" : `work item ${itemId}` });
      return noStore(res).status(400).json(agentErrorBody(itemId === undefined ? "invalid_profile_input" : "invalid_work_item", (error as Error).message));
    }
    event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure", detail: itemId === undefined ? null : `work item ${itemId}` });
    reportAgentFailure(res, "unavailable");
    return noStore(res).status(503).json(agentErrorBody(action === "agent.profile" ? "profile_unavailable" : action === "agent.profile_update" ? "profile_save_unavailable" : "work_item_unavailable", fallback));
  };

  app.get("/api/agent/v1/profile", profileLimit, async (req, res) => {
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.profile");
    if (!grant) return;
    if (!deps.profile) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.profile", outcome: "failure" });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("profile_unavailable", "Your profile is unavailable right now. Try again in a moment."));
    }
    try {
      const [mine, setup] = await Promise.all([deps.profile.get(grant.userId), deps.profile.getSetup(grant.userId)]);
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.profile", outcome: "success" });
      return noStore(res).json(agentProfileResponseView({ displayName: mine.displayName, profile: mine.profile, workItems: mine.workItems, setup }));
    } catch (error) {
      return profileFailure(res, error, "Your profile is unavailable right now. Try again in a moment.", "agent.profile", grant);
    }
  });

  app.put("/api/agent/v1/profile", profileLimit, async (req, res) => {
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.profile_update");
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.profile_update", outcome: "denied", detail: AGENT_ERROR.profileScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.profileScope, AGENT_ERROR.profileScope));
    }
    const parsed = agentProfileUpdateSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.profile_update", outcome: "denied", detail: "invalid input" });
      return noStore(res).status(400).json(agentErrorBody("invalid_profile", "Check your profile and try again."));
    }
    if (!deps.profile) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.profile_update", outcome: "failure" });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("profile_save_unavailable", "We could not save your profile right now. Try again in a moment."));
    }
    try {
      const result = await deps.profile.update(grant.userId, parsed.data);
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.profile_update", outcome: "success" });
      return noStore(res).json({ displayName: result.displayName, profile: result.profile, workItems: result.workItems.map(agentWorkItemView) });
    } catch (error) {
      return profileFailure(res, error, "We could not save your profile right now. Try again in a moment.", "agent.profile_update", grant);
    }
  });

  app.patch("/api/agent/v1/profile/setup", profileLimit, async (req, res) => {
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.profile_setup_update");
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.profile_setup_update", outcome: "denied", detail: AGENT_ERROR.profileScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.profileScope, AGENT_ERROR.profileScope));
    }
    const parsed = seekerSetupPatchSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.profile_setup_update", outcome: "denied", detail: "invalid input" });
      return noStore(res).status(400).json(agentErrorBody("invalid_setup_answers", "Check your setup answers and try again."));
    }
    if (!deps.profile) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.profile_setup_update", outcome: "failure" });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("setup_save_unavailable", "We could not save your setup right now. Try again in a moment."));
    }
    try {
      const setup = await deps.profile.updateSetup(grant.userId, parsed.data);
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.profile_setup_update", outcome: "success" });
      return noStore(res).json(setup);
    } catch (error) {
      if (error instanceof SeekerSetupResumeError) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.profile_setup_update", outcome: "denied", detail: "resume unavailable" });
        return noStore(res).status(400).json(agentErrorBody("invalid_profile_setup", error.message));
      }
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.profile_setup_update", outcome: "failure" });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("setup_save_unavailable", "We could not save your setup right now. Try again in a moment."));
    }
  });

  app.get("/api/agent/v1/work-items", profileLimit, async (req, res) => {
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.work_items");
    if (!grant) return;
    if (!deps.profile) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.work_items", outcome: "failure" });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("work_load_unavailable", "We could not load your work right now. Try again in a moment."));
    }
    try {
      const items = await deps.profile.listItems(grant.userId);
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.work_items", outcome: "success" });
      return noStore(res).json({ items: items.map(agentWorkItemView) });
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.work_items", outcome: "failure" });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("work_load_unavailable", "We could not load your work right now. Try again in a moment."));
    }
  });

  app.post("/api/agent/v1/work-items", profileLimit, async (req, res) => {
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.work_item_create");
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.work_item_create", outcome: "denied", detail: AGENT_ERROR.profileScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.profileScope, AGENT_ERROR.profileScope));
    }
    const parsed = agentWorkItemCreateSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.work_item_create", outcome: "denied", detail: "invalid input" });
      return noStore(res).status(400).json(agentErrorBody("invalid_work_item", "Check the work item and try again."));
    }
    if (!deps.profile) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.work_item_create", outcome: "failure" });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("work_add_unavailable", "We could not add this work right now. Try again in a moment."));
    }
    try {
      const item = await deps.profile.createItem(grant.userId, parsed.data);
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.work_item_create", outcome: "success", detail: `work item ${item.id}` });
      return noStore(res).status(201).json({ item: agentWorkItemView(item) });
    } catch (error) {
      return profileFailure(res, error, "We could not add this work right now. Try again in a moment.", "agent.work_item_create", grant);
    }
  });

  app.patch("/api/agent/v1/work-items/:itemId", profileLimit, async (req, res) => {
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.work_item_update");
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.work_item_update", outcome: "denied", detail: AGENT_ERROR.profileScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.profileScope, AGENT_ERROR.profileScope));
    }
    const itemId = profileItemIdOf(req.params.itemId);
    if (itemId === null) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.work_item_update", outcome: "denied", detail: "invalid work item" });
      return noStore(res).status(400).json(agentErrorBody("invalid_work_item", "Invalid work item"));
    }
    const parsed = agentWorkItemUpdateSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.work_item_update", outcome: "denied", detail: `work item ${itemId}` });
      return noStore(res).status(400).json(agentErrorBody("invalid_work_item", "Check the work item and try again."));
    }
    if (!deps.profile) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.work_item_update", outcome: "failure", detail: `work item ${itemId}` });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("work_update_unavailable", "We could not update this work right now. Try again in a moment."));
    }
    try {
      const item = await deps.profile.updateItem(grant.userId, itemId, parsed.data);
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.work_item_update", outcome: "success", detail: `work item ${itemId}` });
      return noStore(res).json({ item: agentWorkItemView(item) });
    } catch (error) {
      if (error instanceof Error && /not in your account/i.test(error.message)) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.work_item_update", outcome: "denied", detail: `work item ${itemId}` });
        return noStore(res).status(404).json(agentErrorBody("work_item_not_found", error.message));
      }
      return profileFailure(res, error, "We could not update this work right now. Try again in a moment.", "agent.work_item_update", grant, itemId);
    }
  });

  app.delete("/api/agent/v1/work-items/:itemId", profileLimit, async (req, res) => {
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.work_item_delete");
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.work_item_delete", outcome: "denied", detail: AGENT_ERROR.profileScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.profileScope, AGENT_ERROR.profileScope));
    }
    const itemId = profileItemIdOf(req.params.itemId);
    if (itemId === null) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.work_item_delete", outcome: "denied", detail: "invalid work item" });
      return noStore(res).status(400).json(agentErrorBody("invalid_work_item", "Invalid work item"));
    }
    if (!deps.profile) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.work_item_delete", outcome: "failure", detail: `work item ${itemId}` });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("work_remove_unavailable", "We could not remove this work right now. Try again in a moment."));
    }
    try {
      const result = await deps.profile.deleteItem(grant.userId, itemId);
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.work_item_delete", outcome: "success", detail: `work item ${itemId}` });
      return noStore(res).json({ deleted: true, id: result.id });
    } catch (error) {
      if (error instanceof Error && /not in your account/i.test(error.message)) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.work_item_delete", outcome: "denied", detail: `work item ${itemId}` });
        return noStore(res).status(404).json(agentErrorBody("work_item_not_found", error.message));
      }
      return profileFailure(res, error, "We could not remove this work right now. Try again in a moment.", "agent.work_item_delete", grant, itemId);
    }
  });

  // ---- AGENT-ACT-data-export (D-443 (2), D-774): the person's own personal-data export ----
  // Same owner-scoped store the person's /settings Privacy export calls: the 24-hour cooldown,
  // active-key single row, 7-day availability and 10 MB cap stay single-sourced. Any live grant
  // reads the latest status; requesting and downloading need the `send` scope. Audit detail
  // names only the export id and status/kind — never ZIP bytes, file contents or personal data.
  const dataExportLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  const exportIdOf = (raw: string | undefined): number | null => {
    if (!raw || !/^[1-9]\d{0,9}$/.test(raw)) return null;
    const id = Number(raw);
    return Number.isSafeInteger(id) && id <= 2_147_483_647 ? id : null;
  };
  const exportSummaryView = (row: ExportSummary): AgentDataExportSummary => ({
    id: row.id,
    status: row.status,
    requestedAt: isoOf(row.requestedAt) ?? "",
    readyAt: row.readyAt === null ? null : isoOf(row.readyAt),
    expiresAt: row.expiresAt === null ? null : isoOf(row.expiresAt),
    byteSize: row.byteSize,
    fileName: row.fileName ?? null,
  });

  app.get("/api/agent/v1/data-export", dataExportLimit, async (req, res) => {
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.data_export_status");
    if (!grant) return;
    if (!deps.dataExport) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.data_export_status", outcome: "failure" });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("data_export_unavailable", "Data export is unavailable right now"));
    }
    try {
      const latest = await deps.dataExport.latest(grant.userId);
      const view = agentDataExportStatusResponseSchema.parse({ export: latest ? exportSummaryView(latest) : null });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.data_export_status", outcome: "success" });
      return noStore(res).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.data_export_status", outcome: "failure" });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("data_export_load_unavailable", "We could not load your data export"));
    }
  });

  app.post("/api/agent/v1/data-export", dataExportLimit, async (req, res) => {
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.data_export_request");
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.data_export_request", outcome: "denied", detail: AGENT_ERROR.dataExportScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.dataExportScope, AGENT_ERROR.dataExportScope));
    }
    if (!deps.dataExport) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.data_export_request", outcome: "failure" });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("data_export_unavailable", "Data export is unavailable right now"));
    }
    try {
      const result = await deps.dataExport.request(grant.userId);
      if (result.kind === "cooldown") {
        const wait = setRetryAfter(res, result.retryAfterSeconds ?? 60);
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.data_export_request", outcome: "denied", detail: `export ${result.id} cooldown` });
        return noStore(res).status(429).json({
          ...agentErrorBody("data_export_rate_limited", "You can request one export every 24 hours. Your last one is below."),
          retryAfterSeconds: wait,
          id: result.id,
        });
      }
      const view = agentDataExportRequestResponseSchema.parse({ id: result.id, alreadyRequested: result.kind === "active" });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.data_export_request", outcome: "success", detail: `export ${result.id} ${result.kind}` });
      return noStore(res).status(result.kind === "created" ? 201 : 200).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.data_export_request", outcome: "failure" });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("data_export_create_failed", "We could not create your export request"));
    }
  });

  app.get("/api/agent/v1/data-export/:exportId/download", dataExportLimit, async (req, res) => {
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.data_export_download");
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.data_export_download", outcome: "denied", detail: AGENT_ERROR.dataExportScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.dataExportScope, AGENT_ERROR.dataExportScope));
    }
    const exportId = exportIdOf(req.params.exportId);
    if (exportId === null) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.data_export_download", outcome: "denied", detail: "invalid export" });
      return noStore(res).status(400).json(agentErrorBody("invalid_export_reference", "Invalid export reference"));
    }
    if (!deps.dataExport) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.data_export_download", outcome: "failure", detail: `export ${exportId}` });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("data_export_unavailable", "Data export is unavailable right now"));
    }
    try {
      const file = await deps.dataExport.file(grant.userId, exportId);
      if (!file) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.data_export_download", outcome: "denied", detail: `export ${exportId} unavailable` });
        return noStore(res).status(404).json(agentErrorBody("export_not_available", "This export is not available. It may have expired, so request a new one."));
      }
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.data_export_download", outcome: "success", detail: `export ${exportId}` });
      noStore(res);
      res.set("Content-Type", "application/zip");
      res.attachment(file.fileName);
      return res.status(200).send(file.data);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.data_export_download", outcome: "failure", detail: `export ${exportId}` });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("data_export_download_failed", "We could not download your data export"));
    }
  });

  // ---- AGENT-ACT-privacy-requests (D-443 (2), D-774): the person's own privacy requests ----
  // Same owner-scoped store the person's GET /api/privacy/requests calls: the rows, statuses and
  // resolution stay single-sourced. Read-only, any live grant; account deletion stays person-only
  // (D-774). Audit detail carries only the outcome — never a request id, kind, status or resolution.
  const privacyRequestsGate = (_req: Request, res: Response, next: NextFunction) => {
    if (!deps.enabled()) { noStore(res).status(404).json(agentErrorBody("not_found", "Not found")); return; }
    next();
  };
  const privacyRequestsLimit = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  const privacyRequestView = (row: Awaited<ReturnType<typeof listMyPrivacyRequests>>[number]): AgentPrivacyRequest => agentPrivacyRequestSchema.parse({
    id: row.id,
    kind: row.kind,
    status: row.status,
    resolution: row.resolution ?? null,
    createdAt: isoOf(row.createdAt) ?? "",
    updatedAt: isoOf(row.updatedAt) ?? "",
  });

  app.get("/api/agent/v1/privacy-requests", privacyRequestsGate, privacyRequestsLimit, async (req, res) => {
    const grant = await agentGuard(req, res, "agent.privacy_requests_read");
    if (!grant) return;
    if (!deps.privacyRequests) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.privacy_requests_read", outcome: "failure" });
      reportAgentFailure(res, "privacyRequestsUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.privacyRequestsUnavailable, AGENT_ERROR.privacyRequestsUnavailable));
    }
    try {
      const rows = await deps.privacyRequests.list(grant.userId);
      const view = agentPrivacyRequestsResponseSchema.parse({ requests: rows.map(privacyRequestView) });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.privacy_requests_read", outcome: "success" });
      return noStore(res).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.privacy_requests_read", outcome: "failure" });
      reportAgentFailure(res, "privacyRequestsUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.privacyRequestsUnavailable, AGENT_ERROR.privacyRequestsUnavailable));
    }
  });

  // ---- AGENT-ACT-resume-upload (D-443 (2), D-846): the grant owner's own resumes ----
  // Same private document pipeline as the person's own upload routes: the five allowed types,
  // the 10 MB cap, the signature and active-content checks and the owner's private prefix.
  // Any live grant may list the grant owner's resumes; uploading needs the `send` scope.
  // The raw body shape matches the person's POST /api/documents/raw (Content-Type = the file's
  // type, X-Resume-Filename = the URL-encoded name); the global 256 KB JSON parser skips these
  // content types, so the route's own 10 MB parser is the only body limit.
  const resumeLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  const resumeUploadBody = express.raw({ type: [...AGENT_RESUME_MIME_TYPES], limit: "10mb" });
  const resumeUploadGate = (_req: Request, res: Response, next: NextFunction) => {
    if (!deps.enabled()) { res.status(404).json(agentErrorBody("not_found", "Not found")); return; }
    next();
  };
  const resumeUploadParser = (req: Request, res: Response, next: NextFunction) => {
    resumeUploadBody(req, res, error => error ? res.status(413).json(agentErrorBody("document_too_large", "Documents must be 10 MB or smaller")) : next());
  };
  const resumeView = (row: { id: number; fileName: string; createdAt: Date }): AgentResume => agentResumeSchema.parse({
    id: row.id,
    fileName: row.fileName,
    createdAt: isoOf(row.createdAt) ?? "",
  });

  app.get("/api/agent/v1/resumes", resumeLimit, async (req, res) => {
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.resumes_list");
    if (!grant) return;
    try {
      const rows = await deps.listResumes(grant.userId);
      const view = agentResumesResponseSchema.parse({ resumes: rows.map(resumeView) });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.resumes_list", outcome: "success" });
      return noStore(res).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.resumes_list", outcome: "failure" });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("resumes_unavailable", "Your resumes are unavailable right now. Try again in a moment."));
    }
  });

  app.post("/api/agent/v1/resumes", resumeLimit, resumeUploadGate, resumeUploadParser, async (req, res) => {
    const grant = await agentGuard(req, res, "agent.resume_upload");
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.resume_upload", outcome: "denied", detail: AGENT_ERROR.resumeScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.resumeScope, AGENT_ERROR.resumeScope));
    }
    const encodedName = String(req.header("x-resume-filename") ?? "");
    let fileName = "";
    try { fileName = decodeURIComponent(encodedName).trim(); } catch { fileName = ""; }
    const mimeType = String(req.header("content-type") ?? "").split(";", 1)[0]?.trim().toLowerCase() || "";
    const allowedMime = (AGENT_RESUME_MIME_TYPES as readonly string[]).includes(mimeType);
    if (!fileName || fileName.length > 200 || !allowedMime || !Buffer.isBuffer(req.body) || req.body.length === 0) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.resume_upload", outcome: "denied", detail: "invalid resume upload" });
      return noStore(res).status(400).json(agentErrorBody("resume_type_invalid", "Use a PDF, Word document, PNG, or JPEG resume"));
    }
    if (!deps.uploadResume) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.resume_upload", outcome: "failure", detail: "resume upload unavailable" });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("resume_upload_unavailable", "Resume upload is unavailable right now"));
    }
    try {
      const uploaded = await deps.uploadResume(grant.userId, { fileName, mimeType, buffer: req.body });
      const view: AgentResumeUploadResponse = agentResumeUploadResponseSchema.parse({
        resume: { id: uploaded.id, fileName: uploaded.fileName, mimeType: uploaded.mimeType, fileSize: uploaded.fileSize },
      });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.resume_upload", outcome: "success", detail: `${uploaded.mimeType} ${uploaded.fileSize} bytes` });
      return noStore(res).status(201).json(view);
    } catch (error) {
      if (error instanceof DocumentValidationError) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.resume_upload", outcome: "denied", detail: "resume upload rejected" });
        return noStore(res).status(error.status).json(agentErrorBody("invalid_resume_upload", error.message));
      }
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.resume_upload", outcome: "failure", detail: "resume upload failed" });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("document_upload_failed", "We could not upload that document. Please try again."));
    }
  });

  // ---- AGENT-ACT-resume-clear (D-443 (2), D-995): the grant owner's own saved draft resumes ----
  // Same clearUnattachedResumeUploads call the person's DELETE /api/documents/draft route uses:
  // only the grant owner's unattached uploads and upload sessions, never the saved profile resume
  // or a request-attached resume, and a replay clears 0. Needs the `send` scope; the audit detail
  // carries only the outcome and the cleared count, never a file name, file key or storage path.
  app.delete("/api/agent/v1/resumes", resumeLimit, async (req, res) => {
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.resumes_clear");
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.resumes_clear", outcome: "denied", detail: AGENT_ERROR.resumeClearScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.resumeClearScope, AGENT_ERROR.resumeClearScope));
    }
    if (!deps.clearResumes) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.resumes_clear", outcome: "failure", detail: "resume clear unavailable" });
      reportAgentFailure(res, "resumeClearUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.resumeClearUnavailable, AGENT_ERROR.resumeClearUnavailable));
    }
    try {
      const result = await deps.clearResumes(grant.userId);
      const view: AgentResumeClearResponse = agentResumeClearResponseSchema.parse({ cleared: result.cleared });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.resumes_clear", outcome: "success", detail: `cleared ${view.cleared}` });
      return noStore(res).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.resumes_clear", outcome: "failure", detail: "resume clear failed" });
      reportAgentFailure(res, "resumeClearUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.resumeClearUnavailable, AGENT_ERROR.resumeClearUnavailable));
    }
  });

  // ---- AGENT-ACT-resume-remove (D-443 (2), D-1321): resumes attached to the grant owner's request ----
  // Same owner-scoped view and removal the person's DELETE /api/documents/:attachmentId route
  // gives (ASK-resume-remove, D-1263): any live grant may list the grant owner's own
  // request-attached resumes; removing one needs the `send` scope and leaves the request open.
  // Responses carry only the resume id, file name and upload time, never a file key, signed URL,
  // MIME type or size; audit detail names only the request and attachment ids.
  const requestResumeIdOf = (value: string | undefined): number | null => {
    if (!value || !/^[1-9]\d*$/.test(value)) return null;
    const id = Number(value);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
  };

  app.get("/api/agent/v1/requests/:requestId/resumes", agentActLimit, async (req, res) => {
    const action = "agent.request_resumes_list";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    const requestId = requestResumeIdOf(req.params.requestId);
    if (requestId === null) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid request id" });
      return noStore(res).status(400).json(agentErrorBody("invalid_referral_reference", "Invalid referral reference"));
    }
    const detail = `request ${requestId}`;
    if (!deps.requestResumes) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure", detail });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("temporarily_unavailable", "temporarily_unavailable"));
    }
    try {
      const rows = await deps.requestResumes.list(grant.userId, requestId);
      if (rows === null) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail });
        return noStore(res).status(404).json(agentErrorBody("not_available", "not_available"));
      }
      const view: AgentRequestResumesResponse = agentRequestResumesResponseSchema.parse({ resumes: rows.map(resumeView) });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success", detail });
      return noStore(res).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure", detail });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("temporarily_unavailable", "temporarily_unavailable"));
    }
  });

  app.delete("/api/agent/v1/requests/:requestId/resumes/:attachmentId", agentActLimit, async (req, res) => {
    const action = "agent.request_resume_remove";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: AGENT_ERROR.resumeRemoveScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.resumeRemoveScope, AGENT_ERROR.resumeRemoveScope));
    }
    const requestId = requestResumeIdOf(req.params.requestId);
    if (requestId === null) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid request id" });
      return noStore(res).status(400).json(agentErrorBody("invalid_referral_reference", "Invalid referral reference"));
    }
    const attachmentId = requestResumeIdOf(req.params.attachmentId);
    if (attachmentId === null) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: `request ${requestId} invalid attachment id` });
      return noStore(res).status(400).json(agentErrorBody("invalid_document_reference", "Invalid document reference"));
    }
    const detail = `request ${requestId} attachment ${attachmentId}`;
    if (!deps.requestResumes) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure", detail });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("temporarily_unavailable", "temporarily_unavailable"));
    }
    try {
      const result = await deps.requestResumes.remove(grant.userId, requestId, attachmentId);
      if (!result) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail });
        return noStore(res).status(404).json(agentErrorBody("not_available", "not_available"));
      }
      const view: AgentResumeRemoveResponse = agentResumeRemoveResponseSchema.parse(result);
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success", detail });
      return noStore(res).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure", detail });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("temporarily_unavailable", "temporarily_unavailable"));
    }
  });

  // ---- AGENT-ACT-document-download (D-443 (2), D-13000000000000000000): the grant owner's own readable document ----
  // Same `getAccessibleReferralAttachment` access check, block rule, document validation and storage readers the
  // person's GET /api/documents/:attachmentId route uses, always on the grant owner's own id. Any live grant may
  // read (read-only, no scope): it is the exact document the person can already open. The audit detail carries only
  // the attachment id - never the file name, file key, MIME type, company, request id or storage URL.
  const documentDownloadLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  const documentAccessIdOf = (value: string | undefined): number | null => {
    if (!value || !/^[1-9]\d{0,9}$/.test(value)) return null;
    const id = Number(value);
    return Number.isSafeInteger(id) && id > 0 && id <= 2_147_483_647 ? id : null;
  };

  app.get("/api/agent/v1/documents/:attachmentId", documentDownloadLimit, async (req, res) => {
    const action = "agent.document_read";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    const attachmentId = documentAccessIdOf(req.params.attachmentId);
    if (attachmentId === null) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid attachment id" });
      return noStore(res).status(400).json(agentErrorBody("invalid_document_reference", "Invalid document reference"));
    }
    const detail = `attachment ${attachmentId}`;
    if (!deps.documents) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure", detail });
      reportAgentFailure(res, "documentUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.documentUnavailable, AGENT_ERROR.documentUnavailable));
    }
    try {
      const attachment = await deps.documents.getAccessible(grant.userId, attachmentId);
      if (!attachment) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail });
        return noStore(res).status(404).json(agentErrorBody(AGENT_ERROR_CODE.documentNotAvailable, AGENT_ERROR.documentNotAvailable));
      }
      // A referrer blocked with the seeker, either way, gets the same 404 as no access (blocks stay unenumerable);
      // the seeker always keeps their own file - the person route's own rule.
      const askId = attachment.ownerId === grant.userId ? null : attachment.referralRequestId ?? null;
      if (askId !== null) {
        const blocked = await deps.documents.blockedRequestIds(grant.userId, [askId]);
        if (blocked.has(askId)) {
          event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail });
          return noStore(res).status(404).json(agentErrorBody(AGENT_ERROR_CODE.documentNotAvailable, AGENT_ERROR.documentNotAvailable));
        }
      }
      const inline = req.query.view === "inline";
      if (inline && attachment.mimeType !== "application/pdf") {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail });
        return noStore(res).status(415).json(agentErrorBody("pdf_only", "Only PDFs can be opened here. Use Download for this file."));
      }
      if (inline && !deps.documents.storageGetBytes) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure", detail });
        reportAgentFailure(res, "documentUnavailable");
        return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.documentUnavailable, AGENT_ERROR.documentUnavailable));
      }
      noStore(res);
      res.set("X-Content-Type-Options", "nosniff");
      const safeName = String(attachment.fileName || "document").replace(/[\r\n"\\]/g, "_");
      const disposition = `${inline ? "inline" : "attachment"}; filename="${safeName}"; filename*=UTF-8''${encodeURIComponent(safeName)}`;
      if (deps.documents.storageGetBytes) {
        const bytes = await deps.documents.storageGetBytes(attachment.fileKey || "").catch(() => undefined);
        if (!bytes) {
          event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail });
          return noStore(res).status(404).json(agentErrorBody(AGENT_ERROR_CODE.documentNotAvailable, AGENT_ERROR.documentNotAvailable));
        }
        const buffer = Buffer.from(bytes);
        if (inline) {
          // Only a validated PDF may be opened inline; a signed storage URL is never handed out for preview.
          try { validatePrivateDocument({ fileName: safeName, mimeType: "application/pdf", buffer }); }
          catch {
            event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail });
            return noStore(res).status(415).json(agentErrorBody("pdf_open_failed", "We could not open this PDF. Use Download for this file."));
          }
        }
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success", detail });
        res.set("Content-Disposition", disposition);
        res.set("Content-Type", attachment.mimeType || "application/octet-stream");
        return res.send(buffer);
      }
      const url = await deps.documents.storageGetSignedUrl(attachment.fileKey || "");
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success", detail });
      res.set("Content-Disposition", disposition);
      return res.redirect(307, url);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure", detail });
      reportAgentFailure(res, "documentUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.documentUnavailable, AGENT_ERROR.documentUnavailable));
    }
  });

  // ---- AGENT-ACT-resume-autofill (D-443 (2)): the grant owner's own resume-based suggestions ----
  // Same owned-PDF flow, deterministic derive and shared per-person 20/hour `resume-autofill-user:<id>`
  // budget as the person's POST /api/profile/resume-autofill; needs the existing `draft` scope. The
  // audit detail carries only the attachment id, never a file name, file key, resume text or suggestion text.
  const resumeAutofillOn = () => (deps.resumeAutofillEnabled ? deps.resumeAutofillEnabled() : RESUME_AUTOFILL_ENABLED);
  app.post("/api/agent/v1/resume-autofill", resumeLimit, async (req, res) => {
    if (!deps.enabled() || !resumeAutofillOn()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const action = "agent.resume_autofill";
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!grant.canDraft) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.resumeAutofillScope, AGENT_ERROR.resumeAutofillScope));
    }
    const parsed = resumeAutofillInputSchema.safeParse(req.body);
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
      return noStore(res).status(400).json(agentErrorBody(AGENT_ERROR_CODE.resumeAutofillInvalidInput, AGENT_ERROR.resumeAutofillInvalidInput));
    }
    const detail = `attachment ${parsed.data.attachmentId}`;
    if (!deps.resumeAutofill) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure", detail });
      reportAgentFailure(res, "resumeAutofillUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.resumeAutofillUnavailable, AGENT_ERROR.resumeAutofillUnavailable));
    }
    try {
      const result = await deps.resumeAutofill(grant.userId, parsed.data.attachmentId);
      if (result.ok) {
        const view = resumeAutofillResponseSchema.parse(result.suggestions);
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success", detail });
        return noStore(res).json(view);
      }
      if (result.retryAfterSeconds !== undefined) res.set("Retry-After", String(result.retryAfterSeconds));
      switch (result.code) {
        case "attachment_not_found":
          event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail });
          return noStore(res).status(404).json(agentErrorBody(AGENT_ERROR_CODE.resumeAutofillNotFound, AGENT_ERROR.resumeAutofillNotFound));
        case "pdf_required":
          event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail });
          return noStore(res).status(415).json(agentErrorBody(AGENT_ERROR_CODE.resumeAutofillPdfRequired, AGENT_ERROR.resumeAutofillPdfRequired));
        case "pdf_limit":
          event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail });
          return noStore(res).status(413).json(agentErrorBody(AGENT_ERROR_CODE.resumeAutofillPdfLimit, AGENT_ERROR.resumeAutofillPdfLimit));
        case "invalid_pdf":
          event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail });
          return noStore(res).status(422).json(agentErrorBody(AGENT_ERROR_CODE.resumeAutofillInvalidPdf, AGENT_ERROR.resumeAutofillInvalidPdf));
        case "rate_limited":
          event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail });
          return noStore(res).status(429).json(agentErrorBody(AGENT_ERROR_CODE.resumeAutofillRateLimited, AGENT_ERROR.resumeAutofillRateLimited));
        default:
          event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure", detail });
          reportAgentFailure(res, "resumeAutofillUnavailable");
          return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.resumeAutofillUnavailable, AGENT_ERROR.resumeAutofillUnavailable));
      }
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure", detail });
      reportAgentFailure(res, "resumeAutofillUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.resumeAutofillUnavailable, AGENT_ERROR.resumeAutofillUnavailable));
    }
  });

  // ---- AGENT-ACT-circles (D-443 (2), D-847): the grant owner's own Trusted Referral Circles ----
  // Same store the person's /api/circles routes call: ownership, the 500-member cap, idempotent
  // replay, invite rotation and the k=3 aggregate exclusion stay single-sourced. Invite links are
  // bearer secrets: returned only to the grant owner and never written to audit detail, logs or errors.
  const circleLimit = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  const circlesOn = () => (deps.circles?.enabled ? deps.circles.enabled() : REFERRAL_CIRCLES_ENABLED);
  const circleStatus: Readonly<Record<ReferralCircleStoreError, number>> = {
    invalid_input: 400, not_available: 404, operation_conflict: 409, circle_full: 409,
    owner_required: 403, owner_cannot_leave: 409, temporarily_unavailable: 503,
  };
  const circleUnavailable = (res: Response) => { reportAgentFailure(res, "temporarily_unavailable"); return noStore(res).status(503).json(agentErrorBody("temporarily_unavailable", REFERRAL_CIRCLE_ERROR_MESSAGES.temporarily_unavailable)); }
  const circleFailure = (res: Response, error: ReferralCircleStoreError) =>
    noStore(res).status(circleStatus[error] ?? 503).json(agentErrorBody(error, REFERRAL_CIRCLE_ERROR_MESSAGES[error] ?? REFERRAL_CIRCLE_ERROR_MESSAGES.temporarily_unavailable));
  const circleIdOf = (req: Request): number | undefined => {
    const raw = req.params.circleId ?? "";
    if (!/^[1-9]\d{0,9}$/.test(raw)) return undefined;
    const id = Number(raw);
    return Number.isSafeInteger(id) && id <= 2_147_483_647 ? id : undefined;
  };
  const circleDetail = (circle: { circleId: number; kind: string; role: string }) => `circle ${circle.circleId} ${circle.kind} ${circle.role}`;

  /**
   * D-443 (2), D-847: the grant owner's own circle summaries through the person's own store:
   * aggregate-only counts (k=3 floor, viewer-scoped), no member identity and no `invitePath`.
   * Any live grant may read it; no scope is required.
   */
  app.get("/api/agent/v1/circles", circleLimit, async (req, res) => {
    if (!deps.enabled() || !circlesOn()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.circles_list");
    if (!grant) return;
    if (!deps.circles) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.circles_list", outcome: "failure" });
      return circleUnavailable(res);
    }
    try {
      const result = await deps.circles.summaries(grant.userId);
      if (!result.ok) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.circles_list", outcome: "failure", detail: result.error });
        return circleFailure(res, result.error);
      }
      const view = referralCircleSummariesResponseSchema.parse({ circles: result.circles });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.circles_list", outcome: "success", detail: `circles ${view.circles.length}` });
      return noStore(res).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.circles_list", outcome: "failure" });
      return circleUnavailable(res);
    }
  });

  /**
   * D-443 (2), D-847: creates a circle for the grant owner through the person's own store.
   * Needs the existing `send` scope. Answers 201 for a new circle (with its bearer `invitePath`)
   * and 200 for an idempotent replay; the audit detail names the circle id, kind and role only.
   */
  app.post("/api/agent/v1/circles", circleLimit, async (req, res) => {
    if (!deps.enabled() || !circlesOn()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.circle_create");
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.circle_create", outcome: "denied", detail: AGENT_ERROR.circlesScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.circlesScope, AGENT_ERROR.circlesScope));
    }
    const body = referralCircleCreateInputSchema.safeParse(req.body === undefined ? {} : req.body);
    if (!body.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.circle_create", outcome: "denied", detail: "invalid body" });
      return noStore(res).status(400).json(agentErrorBody("invalid_input", REFERRAL_CIRCLE_ERROR_MESSAGES.invalid_input));
    }
    if (!deps.circles) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.circle_create", outcome: "failure", detail: body.data.kind });
      return circleUnavailable(res);
    }
    try {
      const result = await deps.circles.create(grant.userId, body.data);
      if (!result.ok) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.circle_create", outcome: result.error === "temporarily_unavailable" ? "failure" : "denied", detail: `${body.data.kind} ${result.error}` });
        return circleFailure(res, result.error);
      }
      const view = referralCircleCreateResponseSchema.parse({ circle: result.circle, invitePath: result.invitePath });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.circle_create", outcome: "success", detail: circleDetail(view.circle) });
      return noStore(res).status(result.replayed ? 200 : 201).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.circle_create", outcome: "failure", detail: body.data.kind });
      return circleUnavailable(res);
    }
  });

  /**
   * D-443 (2), D-847: joins a circle from an invite code, join path or canonical link. Needs the
   * `send` scope; the shared extractor reduces a path or link to its code before the strict
   * schema, and an invalid value answers 400 without ever logging the raw value. Answers 201 for a
   * new member and 200 when the person is already a member.
   */
  app.post("/api/agent/v1/circles/join", circleLimit, async (req, res) => {
    if (!deps.enabled() || !circlesOn()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.circle_join");
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.circle_join", outcome: "denied", detail: AGENT_ERROR.circlesScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.circlesScope, AGENT_ERROR.circlesScope));
    }
    const raw = req.body !== null && typeof req.body === "object" && !Array.isArray(req.body) ? req.body as Record<string, unknown> : {};
    const inviteCode = typeof raw.inviteCode === "string" ? extractReferralCircleInviteCode(raw.inviteCode) : null;
    const body = inviteCode === null ? null : referralCircleJoinInputSchema.safeParse({ ...raw, inviteCode });
    if (!body || !body.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.circle_join", outcome: "denied", detail: "invalid body" });
      return noStore(res).status(400).json(agentErrorBody("invalid_input", REFERRAL_CIRCLE_ERROR_MESSAGES.invalid_input));
    }
    if (!deps.circles) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.circle_join", outcome: "failure" });
      return circleUnavailable(res);
    }
    try {
      const result = await deps.circles.join(grant.userId, body.data);
      if (!result.ok) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.circle_join", outcome: result.error === "temporarily_unavailable" ? "failure" : "denied", detail: result.error });
        return circleFailure(res, result.error);
      }
      const view = referralCircleJoinResponseSchema.parse({ circle: result.circle });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.circle_join", outcome: "success", detail: circleDetail(view.circle) });
      return noStore(res).status(result.already ? 200 : 201).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.circle_join", outcome: "failure" });
      return circleUnavailable(res);
    }
  });

  /**
   * D-443 (2), D-847: rotates or disables the invite link of a circle the grant owner owns.
   * Needs the `send` scope; the path id must be a positive 32-bit integer and the strict body
   * must name the same circle id (else 400). Answers `{ circleId, invitePath }` (null when
   * disabled) only to the owner; a non-owner is refused 403 `owner_required` by the store.
   */
  app.post("/api/agent/v1/circles/:circleId/invite/revoke", circleLimit, async (req, res) => {
    if (!deps.enabled() || !circlesOn()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.circle_invite_revoke");
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.circle_invite_revoke", outcome: "denied", detail: AGENT_ERROR.circlesScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.circlesScope, AGENT_ERROR.circlesScope));
    }
    const circleId = circleIdOf(req);
    const body = referralCircleRevokeInviteInputSchema.safeParse(req.body === undefined ? {} : req.body);
    if (circleId === undefined || !body.success || body.data.circleId !== circleId) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.circle_invite_revoke", outcome: "denied", detail: circleId === undefined ? "invalid circle id" : `circle ${circleId}` });
      return noStore(res).status(400).json(agentErrorBody("invalid_input", REFERRAL_CIRCLE_ERROR_MESSAGES.invalid_input));
    }
    if (!deps.circles) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.circle_invite_revoke", outcome: "failure", detail: `circle ${circleId}` });
      return circleUnavailable(res);
    }
    try {
      const result = await deps.circles.revokeInvite(grant.userId, body.data);
      if (!result.ok) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.circle_invite_revoke", outcome: result.error === "temporarily_unavailable" ? "failure" : "denied", detail: `circle ${circleId} ${result.error}` });
        return circleFailure(res, result.error);
      }
      const view = referralCircleRevokeInviteResponseSchema.parse({ circleId: result.circleId, invitePath: result.invitePath });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.circle_invite_revoke", outcome: "success", detail: `circle ${circleId}` });
      return noStore(res).status(200).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.circle_invite_revoke", outcome: "failure", detail: `circle ${circleId}` });
      return circleUnavailable(res);
    }
  });

  /**
   * D-443 (2), D-847: leaves a circle the grant owner is a member of. Needs the `send` scope;
   * the path id and the strict body must name the same circle (else 400). Answers `{ circleId,
   * left: true }`; the owner's own leave is refused 409 `owner_cannot_leave` by the store.
   */
  app.post("/api/agent/v1/circles/:circleId/leave", circleLimit, async (req, res) => {
    if (!deps.enabled() || !circlesOn()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.circle_leave");
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.circle_leave", outcome: "denied", detail: AGENT_ERROR.circlesScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.circlesScope, AGENT_ERROR.circlesScope));
    }
    const circleId = circleIdOf(req);
    const body = referralCircleLeaveInputSchema.safeParse(req.body === undefined ? {} : req.body);
    if (circleId === undefined || !body.success || body.data.circleId !== circleId) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.circle_leave", outcome: "denied", detail: circleId === undefined ? "invalid circle id" : `circle ${circleId}` });
      return noStore(res).status(400).json(agentErrorBody("invalid_input", REFERRAL_CIRCLE_ERROR_MESSAGES.invalid_input));
    }
    if (!deps.circles) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.circle_leave", outcome: "failure", detail: `circle ${circleId}` });
      return circleUnavailable(res);
    }
    try {
      const result = await deps.circles.leave(grant.userId, body.data);
      if (!result.ok) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.circle_leave", outcome: result.error === "temporarily_unavailable" ? "failure" : "denied", detail: `circle ${circleId} ${result.error}` });
        return circleFailure(res, result.error);
      }
      const view = referralCircleLeaveResponseSchema.parse({ circleId: result.circleId, left: true });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.circle_leave", outcome: "success", detail: `circle ${circleId}` });
      return noStore(res).status(200).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.circle_leave", outcome: "failure", detail: `circle ${circleId}` });
      return circleUnavailable(res);
    }
  });

  // ---- D-443 (2), D-863 (AGENT-ACT-ats-consent): the seeker's own ATS submission consent ----
  // The same ATS employer submit service the person's /api/company-referrals/:requestId/ats-consent
  // routes call, always on the grant owner's user id. Any live grant may read the consent view;
  // allowing the exact fields or withdrawing needs the existing `send` scope. Off (either switch)
  // answers 404 before identity or service work. Audit detail is the request id only.
  const atsConsentOn = () => (deps.atsConsent?.enabled ? deps.atsConsent.enabled() : ATS_EMPLOYER_SUBMIT_ENABLED);
  const atsConsentLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  const atsConsentRequestId = (req: Request): number | null => {
    const raw = req.params.requestId ?? "";
    if (!/^[1-9]\d{0,9}$/.test(raw)) return null;
    const id = Number(raw);
    return Number.isSafeInteger(id) && id > 0 && id <= 2_147_483_647 ? id : null;
  };
  const atsConsentFail = (res: Response, status: number, error: string, code = "unavailable") =>
    noStore(res).status(status).json(agentErrorBody(code, error));
  const atsConsentError = (res: Response, error: unknown): Response => {
    if (error instanceof AtsSubmitError) return atsConsentFail(res, error.status, error.message, error.code);
    return atsConsentFail(res, 503, "This is unavailable right now. Try again shortly.");
  };
  const atsConsentView = (view: AtsSeekerConsentView) => agentAtsConsentViewSchema.parse(view);

  app.get("/api/agent/v1/requests/:requestId/ats-consent", atsConsentLimit, async (req, res) => {
    if (!deps.enabled() || !atsConsentOn()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.ats_consent_read");
    if (!grant) return;
    const requestId = atsConsentRequestId(req);
    if (requestId === null) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.ats_consent_read", outcome: "denied", detail: "invalid request id" });
      return atsConsentFail(res, 404, "This referral request is not available.", "not_found");
    }
    if (!deps.atsConsent) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.ats_consent_read", outcome: "failure", detail: `request ${requestId}` });
      return atsConsentFail(res, 503, "This is unavailable right now. Try again shortly.");
    }
    try {
      const view = atsConsentView(await deps.atsConsent.get(grant.userId, requestId));
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.ats_consent_read", outcome: "success", detail: `request ${requestId}` });
      return noStore(res).status(200).json({ consent: view });
    } catch (error) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.ats_consent_read", outcome: error instanceof AtsSubmitError && error.code !== "temporarily_unavailable" ? "denied" : "failure", detail: `request ${requestId}` });
      return atsConsentError(res, error);
    }
  });

  app.post("/api/agent/v1/requests/:requestId/ats-consent", atsConsentLimit, async (req, res) => {
    if (!deps.enabled() || !atsConsentOn()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.ats_consent_approve");
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.ats_consent_approve", outcome: "denied", detail: AGENT_ERROR.atsConsentScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.atsConsentScope, AGENT_ERROR.atsConsentScope));
    }
    const requestId = atsConsentRequestId(req);
    if (requestId === null) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.ats_consent_approve", outcome: "denied", detail: "invalid request id" });
      return atsConsentFail(res, 404, "This referral request is not available.", "not_found");
    }
    const body = atsConsentInputSchema.safeParse(req.body === undefined ? {} : req.body);
    if (!body.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.ats_consent_approve", outcome: "denied", detail: "invalid body" });
      return atsConsentFail(res, 400, "Check the request and try again.", "invalid_input");
    }
    if (!deps.atsConsent) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.ats_consent_approve", outcome: "failure", detail: `request ${requestId}` });
      return atsConsentFail(res, 503, "This is unavailable right now. Try again shortly.");
    }
    try {
      const view = atsConsentView(await deps.atsConsent.approve(grant.userId, requestId, body.data));
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.ats_consent_approve", outcome: "success", detail: `request ${requestId}` });
      return noStore(res).status(200).json({ consent: view });
    } catch (error) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.ats_consent_approve", outcome: error instanceof AtsSubmitError && error.code !== "temporarily_unavailable" ? "denied" : "failure", detail: `request ${requestId}` });
      return atsConsentError(res, error);
    }
  });

  app.post("/api/agent/v1/requests/:requestId/ats-consent/withdraw", atsConsentLimit, async (req, res) => {
    if (!deps.enabled() || !atsConsentOn()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.ats_consent_withdraw");
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.ats_consent_withdraw", outcome: "denied", detail: AGENT_ERROR.atsConsentScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.atsConsentScope, AGENT_ERROR.atsConsentScope));
    }
    const requestId = atsConsentRequestId(req);
    if (requestId === null) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.ats_consent_withdraw", outcome: "denied", detail: "invalid request id" });
      return atsConsentFail(res, 404, "This referral request is not available.", "not_found");
    }
    if (!deps.atsConsent) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.ats_consent_withdraw", outcome: "failure", detail: `request ${requestId}` });
      return atsConsentFail(res, 503, "This is unavailable right now. Try again shortly.");
    }
    try {
      const view = atsConsentView(await deps.atsConsent.withdraw(grant.userId, requestId));
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.ats_consent_withdraw", outcome: "success", detail: `request ${requestId}` });
      return noStore(res).status(200).json({ consent: view });
    } catch (error) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.ats_consent_withdraw", outcome: error instanceof AtsSubmitError && error.code !== "temporarily_unavailable" ? "denied" : "failure", detail: `request ${requestId}` });
      return atsConsentError(res, error);
    }
  });

  // ---- D-443 (2), AGENT-ACT-ats-proof: the seeker's own ATS receipt proof ----
  // The same receipt service the person's /api/company-referrals/:requestId/ats-proof routes call,
  // always on the grant owner's user id. Any live grant may read the status view; uploading the
  // original .eml needs the existing `send` scope. Off (either switch) answers 404 before identity,
  // parse or service work. Audit detail names only the request id and outcome/state or refusal
  // reason — never the raw email bytes, addresses, URLs, headers or signatures.
  const atsProofOn = () => (deps.atsProof?.enabled ? deps.atsProof.enabled() : ATS_RECEIPT_PROOF_ENABLED);
  const atsProofLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  const atsProofUnavailable = "This is unavailable right now. Try again shortly.";
  const atsProofRequestId = (req: Request): number | null => {
    const raw = req.params.requestId ?? "";
    if (!/^[1-9]\d{0,9}$/.test(raw)) return null;
    const id = Number(raw);
    return Number.isSafeInteger(id) && id > 0 && id <= 2_147_483_647 ? id : null;
  };
  const atsProofGate = (_req: Request, res: Response, next: NextFunction) => {
    if (!deps.enabled() || !atsProofOn()) { noStore(res).status(404).json(agentErrorBody("not_found", "Not found")); return; }
    next();
  };
  const atsProofParser = (req: Request, res: Response, next: NextFunction) => {
    const parser = express.raw({ type: () => true, limit: MAX_ATS_RECEIPT_BYTES });
    parser(req, res, error => {
      if (!error) return next();
      const tooLarge = typeof error === "object" && error !== null && "type" in error && (error as { type?: unknown }).type === "entity.too.large";
      return noStore(res).status(tooLarge ? 413 : 400).json(agentErrorBody(tooLarge ? "email_too_large" : "ats_receipt_required", tooLarge ? "That email is too large" : "Upload an ATS email receipt (.eml)"));
    });
  };

  app.get("/api/agent/v1/requests/:requestId/ats-proof", atsProofLimit, async (req, res) => {
    const action = "agent.ats_proof_status";
    if (!deps.enabled() || !atsProofOn()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    const requestId = atsProofRequestId(req);
    if (requestId === null) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid request id" });
      return noStore(res).status(400).json(agentErrorBody("invalid_referral_request", "Invalid referral request"));
    }
    if (!deps.atsProof) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure", detail: `request ${requestId}` });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("ats_proof_unavailable", atsProofUnavailable));
    }
    try {
      const status = atsReferralProofStatusSchema.parse(await deps.atsProof.status(grant.userId, requestId));
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success", detail: `request ${requestId} ${status.state}` });
      return noStore(res).status(200).json(status);
    } catch (error) {
      if (error instanceof AtsProofServiceError && error.status < 500) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: `request ${requestId}` });
        return noStore(res).status(error.status).json(agentErrorBody(error.status === 404 ? "request_not_found" : "ats_proof_unavailable", error.message));
      }
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure", detail: `request ${requestId}` });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("ats_proof_unavailable", atsProofUnavailable));
    }
  });

  app.post("/api/agent/v1/requests/:requestId/ats-proof", atsProofLimit, atsProofGate, atsProofParser, async (req, res) => {
    const action = "agent.ats_proof_upload";
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: AGENT_ERROR.atsProofScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.atsProofScope, AGENT_ERROR.atsProofScope));
    }
    const requestId = atsProofRequestId(req);
    if (requestId === null) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid request id" });
      return noStore(res).status(400).json(agentErrorBody("invalid_referral_request", "Invalid referral request"));
    }
    const body: Buffer | null = Buffer.isBuffer(req.body) ? req.body : null;
    if (!body || body.byteLength === 0) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid email" });
      return noStore(res).status(400).json(agentErrorBody("ats_receipt_required", "Upload an ATS email receipt (.eml)"));
    }
    if (body.byteLength > MAX_ATS_RECEIPT_BYTES) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "email too large" });
      return noStore(res).status(413).json(agentErrorBody("email_too_large", "That email is too large"));
    }
    if (!deps.atsProof) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure", detail: `request ${requestId}` });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("ats_proof_unavailable", atsProofUnavailable));
    }
    try {
      const result = await deps.atsProof.upload(grant.userId, requestId, body);
      if (result.outcome === "verified") {
        const status = atsReferralProofStatusSchema.parse(result.status);
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success", detail: `request ${requestId} ${status.state}` });
        return noStore(res).status(200).json(status);
      }
      if (result.outcome === "refusal") {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: result.status === 503 ? "failure" : "denied", detail: `request ${requestId} ${result.reason}` });
        return noStore(res).status(result.status).json({ verified: false, reason: result.reason });
      }
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: result.status >= 500 ? "failure" : "denied", detail: `request ${requestId}` });
      return noStore(res).status(result.status).json(agentErrorBody(result.status === 404 ? "request_not_found" : result.status === 409 ? "ats_receipt_conflict" : result.status === 413 ? "email_too_large" : result.status === 503 ? "ats_proof_unavailable" : "invalid_ats_receipt", result.error));
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure", detail: `request ${requestId}` });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("ats_proof_unavailable", atsProofUnavailable));
    }
  });

  // ---- D-443 (2), D-710000 / AGENT-ACT-referrer-ats-send: the grant owner's own ATS referral submit status and send ----
  // The same `getReferrerSubmitState` and `sendReferral` services, truth-label contract and
  // owning-referrer / suspended / block-pair / verified-work-email authorization the person's
  // GET/POST /api/company-referrals/:requestId/ats-submit routes call, always on the grant owner's
  // own user id. The GET route is read-only: any live grant reads and no scope is needed. The POST
  // route sends through the same service and needs the `send` scope; the service owns the send
  // rules, lease and replay. Off (either switch) answers 404 before identity or store work; a
  // malformed or zero request answers the person route's own neutral 404. The audit event carries
  // the outcome and the request id only — never the label, company, provider, copy, preview fields,
  // receipt, error code, sentAt or providerReference.
  const referrerAtsSubmitLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  const referrerAtsSubmitOn = () => (deps.referrerAtsSubmit?.enabled ? deps.referrerAtsSubmit.enabled() : ATS_EMPLOYER_SUBMIT_ENABLED);
  const referrerAtsSubmitId = (req: Request): number | null => {
    const raw = req.params.requestId ?? "";
    if (!/^[1-9]\d{0,9}$/.test(raw)) return null;
    const id = Number(raw);
    return Number.isSafeInteger(id) && id > 0 && id <= 2_147_483_647 ? id : null;
  };

  app.get("/api/agent/v1/requests/:requestId/ats-submit", referrerAtsSubmitLimit, async (req, res) => {
    const action = "agent.referrer_ats_submit_read";
    if (!deps.enabled() || !referrerAtsSubmitOn()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    const requestId = referrerAtsSubmitId(req);
    if (requestId === null) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid request id" });
      return noStore(res).status(404).json({ error: AGENT_ERROR.referrerAtsSubmitNotAvailable, code: "not_found" });
    }
    if (!deps.referrerAtsSubmit) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure", detail: `request ${requestId}` });
      reportAgentFailure(res, "referrerAtsSubmitUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.referrerAtsSubmitUnavailable, AGENT_ERROR.referrerAtsSubmitUnavailable));
    }
    try {
      const access = await deps.referrerAtsSubmit.access(grant.userId);
      if (!access) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: `request ${requestId}` });
        return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.referrerAtsSubmitUnverified, AGENT_ERROR.referrerAtsSubmitUnverified));
      }
      const view = agentReferrerAtsSubmitResponseSchema.parse({ submit: await deps.referrerAtsSubmit.get(grant.userId, requestId) });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success", detail: `request ${requestId}` });
      return noStore(res).json(view);
    } catch (error) {
      if (error instanceof AtsSubmitError) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: error.code !== "temporarily_unavailable" ? "denied" : "failure", detail: `request ${requestId}` });
        return noStore(res).status(error.status).json({ error: error.message, code: error.code });
      }
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure", detail: `request ${requestId}` });
      reportAgentFailure(res, "referrerAtsSubmitUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.referrerAtsSubmitUnavailable, AGENT_ERROR.referrerAtsSubmitUnavailable));
    }
  });

  app.post("/api/agent/v1/requests/:requestId/ats-submit", referrerAtsSubmitLimit, async (req, res) => {
    const action = "agent.referrer_ats_submit_sent";
    if (!deps.enabled() || !referrerAtsSubmitOn()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    const requestId = referrerAtsSubmitId(req);
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: requestId === null ? "invalid request id" : `request ${requestId}` });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.referrerAtsSendScope, AGENT_ERROR.referrerAtsSendScope));
    }
    if (requestId === null) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid request id" });
      return noStore(res).status(404).json({ error: AGENT_ERROR.referrerAtsSubmitNotAvailable, code: "not_found" });
    }
    const send = deps.referrerAtsSubmit?.send;
    if (!deps.referrerAtsSubmit || typeof send !== "function") {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure", detail: `request ${requestId}` });
      reportAgentFailure(res, "referrerAtsSubmitUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.referrerAtsSubmitUnavailable, AGENT_ERROR.referrerAtsSubmitUnavailable));
    }
    try {
      const access = await deps.referrerAtsSubmit.access(grant.userId);
      if (!access) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: `request ${requestId}` });
        return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.referrerAtsSubmitUnverified, AGENT_ERROR.referrerAtsSubmitUnverified));
      }
      const receipt = await send(grant.userId, requestId);
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success", detail: `request ${requestId}` });
      return noStore(res).json(agentReferrerAtsSendResponseSchema.parse({ receipt }));
    } catch (error) {
      if (error instanceof AtsSubmitError) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: error.code !== "temporarily_unavailable" ? "denied" : "failure", detail: `request ${requestId}` });
        return noStore(res).status(error.status).json({ error: error.message, code: error.code });
      }
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure", detail: `request ${requestId}` });
      reportAgentFailure(res, "referrerAtsSubmitUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.referrerAtsSubmitUnavailable, AGENT_ERROR.referrerAtsSubmitUnavailable));
    }
  });

  // ---- AGENT-ACT-request-fit-packet (D-443 (2), D-660000): an agent's read of a claimed request's fit packet ----
  // Same verified-work-email check and `getFitPacket` service the person's
  // GET /api/company-referrals/:requestId/fit-packet route uses, always on the grant owner's own
  // user id; `getClaimedCompanyReferralDetail` decides whether that person is the assigned referrer.
  // Any live grant reads; no scope is needed, read-only, and every answer is private, no-store.
  // The audit event carries only the outcome — never the role title, company domain, verified or
  // claimed facts, match label/detail, profile functions or another account's request.
  const fitPacketLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  const fitPacketRequestId = (req: Request): number | null => {
    const raw = req.params.requestId ?? "";
    if (!/^[1-9]\d{0,9}$/.test(raw)) return null;
    const id = Number(raw);
    return Number.isSafeInteger(id) && id > 0 && id <= 2_147_483_647 ? id : null;
  };


  // ---- AGENT-ACT-referrer-preview (D-443 (2), D-670000): the anonymous preview of a pending referral request ----
  // The same `getUnclaimedCompanyReferralPreview` loader, block check, D-022 first look, D-517 rules
  // and locked-attachment projection the person's GET /api/company-referrals/:requestId/preview
  // route uses, always on the grant owner's own id. Read-only: any live grant reads; no scope is
  // needed and there is no write, claim, accept, decline or review action. The grant owner's verified
  // work email is required (403 typed); malformed, blocked, foreign or unavailable requests answer the
  // person route's neutral 404. The audit event carries only the outcome — never the title, company,
  // seeker note, work items, attachments, rules or another account's request.
  const referrerPreviewLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  const referrerPreviewRequestId = (req: Request): number | null => {
    const raw = req.params.requestId ?? "";
    if (!/^[1-9]\d{0,9}$/.test(raw)) return null;
    const id = Number(raw);
    return Number.isSafeInteger(id) && id > 0 && id <= 2_147_483_647 ? id : null;
  };

  app.get("/api/agent/v1/requests/:requestId/preview", referrerPreviewLimit, async (req, res) => {
    const action = "agent.request_preview_read";
    if (!deps.enabled()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    const requestId = referrerPreviewRequestId(req);
    if (requestId === null) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid request id" });
      return noStore(res).status(404).json(agentErrorBody(AGENT_ERROR_CODE.referrerPreviewNotAvailable, AGENT_ERROR.referrerPreviewNotAvailable));
    }
    if (!deps.referrerPreview || typeof deps.referrerPreview.access !== "function" || typeof deps.referrerPreview.load !== "function" || !deps.getBlockedReferralRequestIds) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure", detail: `request ${requestId}` });
      reportAgentFailure(res, "referrerPreviewUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.referrerPreviewUnavailable, AGENT_ERROR.referrerPreviewUnavailable));
    }
    try {
      const access = await deps.referrerPreview.access(grant.userId);
      if (referrerAccessUnverified(access)) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: `request ${requestId} unverified` });
        return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.referrerPreviewUnverified, AGENT_ERROR.referrerPreviewUnverified));
      }
      const blocked = (await deps.getBlockedReferralRequestIds(grant.userId, [requestId])).has(requestId);
      if (blocked) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: `request ${requestId}` });
        return noStore(res).status(404).json(agentErrorBody(AGENT_ERROR_CODE.referrerPreviewNotAvailable, AGENT_ERROR.referrerPreviewNotAvailable));
      }
      const request = await deps.referrerPreview.load(grant.userId, requestId);
      if (!request) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: `request ${requestId}` });
        return noStore(res).status(404).json(agentErrorBody(AGENT_ERROR_CODE.referrerPreviewNotAvailable, AGENT_ERROR.referrerPreviewNotAvailable));
      }
      const view = agentReferrerPreviewResponseSchema.parse({ request });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success", detail: `request ${requestId}` });
      return noStore(res).status(200).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure", detail: `request ${requestId}` });
      reportAgentFailure(res, "referrerPreviewUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.referrerPreviewUnavailable, AGENT_ERROR.referrerPreviewUnavailable));
    }
  });

  // ---- D-443 (2), AGENT-ACT-request-evidence (D-640000): the grant owner's own request vouch evidence ----
  // The same `getVouchEvidence` service, strict `vouchEvidenceResponseSchema` and existing claimed-detail /
  // unclaimed-preview authorization the person's GET /api/company-referrals/:requestId/evidence route reads,
  // always on the grant owner's own user id. Read-only: any live grant reads; no scope is needed and there
  // is no write or send path (attaching evidence at send stays person-only). Off (either switch) answers
  // 404 before identity, parse or service work. A malformed, zero, foreign or unavailable request answers
  // the person route's own neutral 404. The audit event carries only the outcome — never pinned work, a
  // past employer name/domain/date, the AI brief text or another account's request.
  const requestEvidenceLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  const requestEvidenceOn = () => (deps.vouchEvidence?.enabled ? deps.vouchEvidence.enabled() : VOUCH_EVIDENCE_ENABLED);
  const requestEvidenceId = (req: Request): number | null => {
    const raw = req.params.requestId ?? "";
    if (!/^[1-9]\d{0,9}$/.test(raw)) return null;
    const id = Number(raw);
    return Number.isSafeInteger(id) && id > 0 && id <= 2_147_483_647 ? id : null;
  };

  app.get("/api/agent/v1/requests/:requestId/fit-packet", fitPacketLimit, async (req, res) => {
    const action = "agent.request_fit_packet_read";
    if (!deps.enabled()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    const requestId = fitPacketRequestId(req);
    if (requestId === null) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
      return noStore(res).status(404).json(agentErrorBody(AGENT_ERROR_CODE.fitPacketNotAvailable, AGENT_ERROR.fitPacketNotAvailable));
    }
    if (!deps.fitPacket) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "fitPacketUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.fitPacketUnavailable, AGENT_ERROR.fitPacketUnavailable));
    }
    try {
      const access = await deps.fitPacket.access(grant.userId);
      if (referrerAccessUnverified(access)) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
        return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.fitPacketUnverified, AGENT_ERROR.fitPacketUnverified));
      }
      const packet = await deps.fitPacket.load(grant.userId, requestId);
      if (!packet) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
        return noStore(res).status(404).json(agentErrorBody(AGENT_ERROR_CODE.fitPacketNotAvailable, AGENT_ERROR.fitPacketNotAvailable));
      }
      const view = fitPacketResponseSchema.parse(packet);
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "fitPacketUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.fitPacketUnavailable, AGENT_ERROR.fitPacketUnavailable));
    }
  });

  app.get("/api/agent/v1/requests/:requestId/evidence", requestEvidenceLimit, async (req, res) => {
    const action = "agent.request_evidence_read";
    if (!deps.enabled() || !requestEvidenceOn()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    const requestId = requestEvidenceId(req);
    if (requestId === null) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
      return noStore(res).status(404).json(agentErrorBody(AGENT_ERROR_CODE.requestEvidenceNotAvailable, AGENT_ERROR.requestEvidenceNotAvailable));
    }
    if (!deps.vouchEvidence?.evidence) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "requestEvidenceUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.requestEvidenceUnavailable, AGENT_ERROR.requestEvidenceUnavailable));
    }
    try {
      const evidence = await deps.vouchEvidence.evidence(grant.userId, requestId);
      if (evidence === null) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
        return noStore(res).status(404).json(agentErrorBody(AGENT_ERROR_CODE.requestEvidenceNotAvailable, AGENT_ERROR.requestEvidenceNotAvailable));
      }
      const parsed = vouchEvidenceResponseSchema.parse(evidence);
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).status(200).json(parsed);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "requestEvidenceUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.requestEvidenceUnavailable, AGENT_ERROR.requestEvidenceUnavailable));
    }
  });

  // ---- AGENT-ACT-request-detail (D-443 (2), D-690000): the grant owner's own claimed referral request detail ----
  // The same `getClaimedCompanyReferralDetail` / `getReferrerPassedRequestState` loaders and
  // `buildClaimedAskDetailView` allow-list the person's GET /api/company-referrals/:requestId route
  // reads, always on the grant owner's own id. Read-only: any live grant reads; no scope is needed and
  // there is no write or send path on this route (write actions have their own routes beside it). The
  // audit event carries only the outcome — never candidate name, note, contact, attachments, status,
  // company, vouch answer or another account's request.
  const requestDetailLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  const requestDetailId = (req: Request): number | null => {
    const raw = req.params.requestId ?? "";
    if (!/^[1-9]\d{0,9}$/.test(raw)) return null;
    const id = Number(raw);
    return Number.isSafeInteger(id) && id > 0 && id <= 2_147_483_647 ? id : null;
  };

  app.get("/api/agent/v1/requests/:requestId", requestDetailLimit, async (req, res) => {
    const action = "agent.request_detail_read";
    if (!deps.enabled()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    const requestId = requestDetailId(req);
    if (requestId === null) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
      return noStore(res).status(404).json(agentErrorBody(AGENT_ERROR_CODE.requestDetailNotAvailable, AGENT_ERROR.requestDetailNotAvailable));
    }
    if (!deps.requestDetail || typeof deps.requestDetail.access !== "function" || typeof deps.requestDetail.load !== "function" || !deps.getBlockedReferralRequestIds) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "requestDetailUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.requestDetailUnavailable, AGENT_ERROR.requestDetailUnavailable));
    }
    try {
      const access = await deps.requestDetail.access(grant.userId);
      if (referrerAccessUnverified(access)) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
        return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.requestDetailUnverified, AGENT_ERROR.requestDetailUnverified));
      }
      const blocked = (await deps.getBlockedReferralRequestIds(grant.userId, [requestId])).has(requestId);
      if (blocked) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
        return noStore(res).status(404).json(agentErrorBody(AGENT_ERROR_CODE.requestDetailNotAvailable, AGENT_ERROR.requestDetailNotAvailable));
      }
      const result = await deps.requestDetail.load(grant.userId, requestId);
      if (result === null) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
        return noStore(res).status(404).json(agentErrorBody(AGENT_ERROR_CODE.requestDetailNotAvailable, AGENT_ERROR.requestDetailNotAvailable));
      }
      const parsed = agentRequestDetailResponseSchema.parse(result);
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(parsed);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "requestDetailUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.requestDetailUnavailable, AGENT_ERROR.requestDetailUnavailable));
    }
  });

  // ---- AGENT-ACT-vouch-evidence (D-443 (2), D-858): the grant owner's own verified past employers ----
  // Same store, code TTL, attempt lock, 5-employer cap, domain-only storage and owner scope as the
  // person's own Settings -> Verified employers routes. Any live grant may list; starting a code,
  // verifying it and removing one need the `send` scope. The raw work email is never returned or audited.
  const vouchLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  const vouchOn = () => (deps.vouchEvidence?.enabled ? deps.vouchEvidence.enabled() : VOUCH_EVIDENCE_ENABLED);
  const vouchCopy: Readonly<Record<VouchStoreErrorCode, string>> = {
    invalid_input: "Check the details and try again.",
    code_invalid: "That code is not correct. Check the 6 digits and try again.",
    code_expired: "That code has expired. Send a new code.",
    code_locked: "Too many wrong codes. Send a new code.",
    employer_limit: "You can verify up to 5 employers. Remove one before adding another.",
    employer_not_found: "That verified employer was not found.",
    employer_invalid: "Choose up to 3 verified past employers.",
    temporarily_unavailable: "We could not save this right now. Try again.",
  };
  const vouchError = (res: Response, error: unknown, fallback: string) => {
    if (error instanceof VouchEvidenceStoreError) return noStore(res).status(error.status).json(agentErrorBody(error.code, vouchCopy[error.code]));
    if (error instanceof AgentVouchEvidenceError) {
      if (error.retryAfterSeconds !== undefined) {
        const seconds = setRetryAfter(res, error.retryAfterSeconds);
        return noStore(res).status(error.status).json({ ...agentErrorBody(error.status === 429 ? "vouch_code_rate_limited" : error.status >= 500 ? "vouch_code_send_unavailable" : "invalid_vouch_email", error.message), retryAfterSeconds: seconds });
      }
      return noStore(res).status(error.status).json(agentErrorBody(error.status === 429 ? "vouch_code_rate_limited" : error.status >= 500 ? "vouch_code_send_unavailable" : "invalid_vouch_email", error.message));
    }
    reportAgentFailure(res, "unavailable");
    return noStore(res).status(503).json(agentErrorBody("verified_employers_unavailable", fallback));
  };
  const vouchFieldMessage = (error: z.ZodError, fallback: string): string => {
    const message = error.issues[0]?.message ?? "";
    if (!message || /^(Invalid input|Too small|Too big|Invalid string)/i.test(message)) return fallback;
    return message;
  };
  const vouchEmployerView = (row: { id: number; companyName: string; emailDomain: string; verifiedAt: string }): AgentVerifiedEmployer => agentVerifiedEmployerSchema.parse({
    id: row.id, companyName: row.companyName, emailDomain: row.emailDomain, verifiedAt: row.verifiedAt,
  });
  const vouchEmployerIdOf = (req: Request): number | undefined => {
    const raw = req.params.employerId ?? "";
    if (!/^[1-9]\d{0,9}$/.test(raw)) return undefined;
    const id = Number(raw);
    return Number.isSafeInteger(id) && id <= 2_147_483_647 ? id : undefined;
  };
  const vouchCodeBody = z.strictObject({ companyName: vouchEmployerNameSchema, email: vouchWorkEmailSchema });
  const vouchVerifyBody = z.strictObject({
    verificationId: z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/),
    code: z.string().regex(/^\d{6}$/),
  });

  app.get("/api/agent/v1/verified-employers", vouchLimit, async (req, res) => {
    if (!deps.enabled() || !vouchOn()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.verified_employers_list");
    if (!grant) return;
    if (!deps.vouchEvidence) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.verified_employers_list", outcome: "failure" });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("verified_employers_unavailable", "Your verified employers are unavailable right now. Try again in a moment."));
    }
    try {
      const rows = await deps.vouchEvidence.list(grant.userId);
      const view = agentVerifiedEmployersResponseSchema.parse({ employers: rows.map(vouchEmployerView) });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.verified_employers_list", outcome: "success" });
      return noStore(res).json(view);
    } catch (error) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.verified_employers_list", outcome: "failure" });
      return vouchError(res, error, "We could not load your verified employers");
    }
  });

  app.post("/api/agent/v1/verified-employers/code", vouchLimit, async (req, res) => {
    if (!deps.enabled() || !vouchOn()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.verified_employer_code");
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.verified_employer_code", outcome: "denied", detail: AGENT_ERROR.vouchScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.vouchScope, AGENT_ERROR.vouchScope));
    }
    const parsed = vouchCodeBody.safeParse(req.body);
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.verified_employer_code", outcome: "denied", detail: "invalid input" });
      return noStore(res).status(400).json(agentErrorBody("invalid_verified_employer_input", vouchFieldMessage(parsed.error, "Enter the company name and your work email at that company.")));
    }
    if (!deps.vouchEvidence) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.verified_employer_code", outcome: "failure" });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("vouch_code_send_unavailable", "We could not send a code right now. Try again."));
    }
    try {
      const created = await deps.vouchEvidence.createCode(grant.userId, parsed.data);
      const view = agentVerifiedEmployerCodeResponseSchema.parse({ verificationId: created.verificationId });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.verified_employer_code", outcome: "success", detail: `verification ${created.verificationId}` });
      return noStore(res).json(view);
    } catch (error) {
      const denied = (error instanceof VouchEvidenceStoreError || error instanceof AgentVouchEvidenceError) && error.status < 500;
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.verified_employer_code", outcome: denied ? "denied" : "failure", detail: error instanceof VouchEvidenceStoreError ? error.code : error instanceof AgentVouchEvidenceError ? `status ${error.status}` : undefined });
      return vouchError(res, error, "We could not send a code right now. Try again.");
    }
  });

  app.post("/api/agent/v1/verified-employers/verify", vouchLimit, async (req, res) => {
    if (!deps.enabled() || !vouchOn()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.verified_employer_verify");
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.verified_employer_verify", outcome: "denied", detail: AGENT_ERROR.vouchScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.vouchScope, AGENT_ERROR.vouchScope));
    }
    const parsed = vouchVerifyBody.safeParse(req.body);
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.verified_employer_verify", outcome: "denied", detail: "invalid input" });
      return noStore(res).status(400).json(agentErrorBody("vouch_code_required", "Enter the 6-digit code we emailed you."));
    }
    if (!deps.vouchEvidence) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.verified_employer_verify", outcome: "failure", detail: "verification unavailable" });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("vouch_verify_unavailable", "We could not verify that code right now. Try again."));
    }
    try {
      const employer = await deps.vouchEvidence.verifyCode(grant.userId, parsed.data);
      const view = agentVerifiedEmployerVerifyResponseSchema.parse({ employer: vouchEmployerView(employer) });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.verified_employer_verify", outcome: "success", detail: `employer ${employer.id}` });
      return noStore(res).json(view);
    } catch (error) {
      const denied = error instanceof VouchEvidenceStoreError && error.status < 500;
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.verified_employer_verify", outcome: denied ? "denied" : "failure", detail: error instanceof VouchEvidenceStoreError ? error.code : "verification failed" });
      return vouchError(res, error, "We could not verify that code right now. Try again.");
    }
  });

  app.delete("/api/agent/v1/verified-employers/:employerId", vouchLimit, async (req, res) => {
    if (!deps.enabled() || !vouchOn()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.verified_employer_remove");
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.verified_employer_remove", outcome: "denied", detail: AGENT_ERROR.vouchScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.vouchScope, AGENT_ERROR.vouchScope));
    }
    const employerId = vouchEmployerIdOf(req);
    if (employerId === undefined) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.verified_employer_remove", outcome: "denied", detail: "invalid employer" });
      return noStore(res).status(404).json(agentErrorBody("employer_not_found", vouchCopy.employer_not_found));
    }
    if (!deps.vouchEvidence) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.verified_employer_remove", outcome: "failure", detail: `employer ${employerId}` });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("verified_employer_remove_unavailable", "We could not remove that verified employer right now. Try again."));
    }
    try {
      await deps.vouchEvidence.remove(grant.userId, employerId);
      const view = agentVerifiedEmployerRemoveResponseSchema.parse({ removed: true, id: employerId });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.verified_employer_remove", outcome: "success", detail: `employer ${employerId}` });
      return noStore(res).json(view);
    } catch (error) {
      const denied = error instanceof VouchEvidenceStoreError && error.status < 500;
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.verified_employer_remove", outcome: denied ? "denied" : "failure", detail: error instanceof VouchEvidenceStoreError ? error.code : `employer ${employerId}` });
      return vouchError(res, error, "We could not remove that verified employer right now. Try again.");
    }
  });

  // ---- AGENT-ACT-verified-history (D-443 (2), D-1074): the grant owner's own verified work history ----
  // Same verified-history store and `shared/verifiedHistory.ts` contracts as the person's own
  // `/api/verified-history/*` routes. Any live grant reads the owner's own entries and share state;
  // creating or revoking the share link needs the `send` scope. Audit detail names only the outcome
  // — never an employer name, verified date, share URL or token.
  const verifiedHistoryLimit = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });

  app.get("/api/agent/v1/verified-history", verifiedHistoryLimit, async (req, res) => {
    const action = "agent.verified_history_read";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!deps.verifiedHistory) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "verifiedHistoryUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.verifiedHistoryUnavailable, AGENT_ERROR.verifiedHistoryUnavailable));
    }
    try {
      const history = await deps.verifiedHistory.me(grant.userId);
      if (history === null) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "account unavailable" });
        return noStore(res).status(403).json(agentErrorBody("account_unavailable", "account_unavailable"));
      }
      const view = agentVerifiedHistoryResponseSchema.parse({ history });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "verifiedHistoryUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.verifiedHistoryUnavailable, AGENT_ERROR.verifiedHistoryUnavailable));
    }
  });

  app.post("/api/agent/v1/verified-history/share", verifiedHistoryLimit, async (req, res) => {
    const action = "agent.verified_history_share";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: AGENT_ERROR.verifiedHistoryScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.verifiedHistoryScope, AGENT_ERROR.verifiedHistoryScope));
    }
    const parsed = verifiedHistoryShareCreateSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid input" });
      return noStore(res).status(400).json(agentErrorBody("invalid_input", "invalid_input"));
    }
    if (!deps.verifiedHistory) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "verifiedHistoryUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.verifiedHistoryUnavailable, AGENT_ERROR.verifiedHistoryUnavailable));
    }
    try {
      const outcome = await deps.verifiedHistory.share(grant.userId, parsed.data.expiresInDays);
      if ("error" in outcome) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: outcome.error });
        return noStore(res).status(outcome.error === "no_verified_history" ? 409 : 403).json(agentErrorBody(outcome.error, outcome.error));
      }
      const view = agentVerifiedHistoryResponseSchema.parse({ history: outcome.history });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "verifiedHistoryUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.verifiedHistoryUnavailable, AGENT_ERROR.verifiedHistoryUnavailable));
    }
  });

  app.post("/api/agent/v1/verified-history/share/revoke", verifiedHistoryLimit, async (req, res) => {
    const action = "agent.verified_history_revoke";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: AGENT_ERROR.verifiedHistoryScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.verifiedHistoryScope, AGENT_ERROR.verifiedHistoryScope));
    }
    const parsed = verifiedHistoryRevokeSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid input" });
      return noStore(res).status(400).json(agentErrorBody("invalid_input", "invalid_input"));
    }
    if (!deps.verifiedHistory) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "verifiedHistoryUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.verifiedHistoryUnavailable, AGENT_ERROR.verifiedHistoryUnavailable));
    }
    try {
      const outcome = await deps.verifiedHistory.revoke(grant.userId);
      if ("error" in outcome) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: outcome.error });
        return noStore(res).status(outcome.error === "no_verified_history" ? 409 : 403).json(agentErrorBody(outcome.error, outcome.error));
      }
      const view = agentVerifiedHistoryResponseSchema.parse({ history: outcome.history });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "verifiedHistoryUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.verifiedHistoryUnavailable, AGENT_ERROR.verifiedHistoryUnavailable));
    }
  });

  // ---- AGENT-ACT-impact-card (D-443 (2), D-9400): the grant owner's own aggregate impact card ----
  // The same `loadImpactCard`, `SHARE_IMPACT_CARD_ENABLED` switch and strict
  // `impactCardPayloadSchema` the person's own GET /api/referrer/impact-card route uses, always
  // on the grant owner's own id. Read-only: any live grant reads; no scope is needed and there is
  // no share action. The audit event carries only the outcome — never the screen name, company,
  // link path, counts or stats.
  const impactCardLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });

  app.get("/api/agent/v1/impact-card", impactCardLimit, async (req, res) => {
    const action = "agent.impact_card_read";
    if (!deps.enabled() || (deps.impactCard && !deps.impactCard.enabled())) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!deps.impactCard) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "impactCardUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.impactCardUnavailable, AGENT_ERROR.impactCardUnavailable));
    }
    try {
      const card = impactCardPayloadSchema.parse(await deps.impactCard.load(grant.userId));
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(card);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "impactCardUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.impactCardUnavailable, AGENT_ERROR.impactCardUnavailable));
    }
  });

  // ---- AGENT-ACT-referrer-record (D-443 (2), D-300000): the grant owner's own private referral record ----
  // The same `getReferrerRecord` loader and strict `referrerRecordResponseSchema` the person's own
  // GET /api/referrer/record route and `/referrer/impact` page use, always on the grant owner's own
  // id. Read-only: any live grant reads; no scope is needed and there is no write or share action.
  // The audit event carries only the outcome — never a request id, role title, company, state,
  // outcome, bonus, company name or waiting demand.
  const referrerRecordLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });

  app.get("/api/agent/v1/referrer-record", referrerRecordLimit, async (req, res) => {
    const action = "agent.referrer_record_read";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!deps.referrerRecord) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "referrerRecordUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.referrerRecordUnavailable, AGENT_ERROR.referrerRecordUnavailable));
    }
    try {
      const record = referrerRecordResponseSchema.parse(await deps.referrerRecord.load(grant.userId));
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(record);
    } catch (error) {
      if (error instanceof ReferrerRecordUnverifiedError) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
        return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.referrerRecordUnverified, AGENT_ERROR.referrerRecordUnverified));
      }
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "referrerRecordUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.referrerRecordUnavailable, AGENT_ERROR.referrerRecordUnavailable));
    }
  });

  // ---- AGENT-ACT-referrer-continuity (D-443 (2)): the grant owner's own referral continuity record ----
  // The same `readContinuityState` and strict `continuityStateSchema` the person's own
  // GET /api/account/referrer-continuity route and Settings panel read, always on the grant owner's
  // own id, and the owner's own continuity operation in `continuityOperationResponseSchema`. Read-only:
  // any live grant reads; no scope is needed; linking a personal login, changing employment, recording
  // a gap and cancelling need the person's own email or Google proof and stay person-only. Off (agent
  // switch or REFERRER_CONTINUITY_ENABLED) answers 404 before identity or store work. The audit events
  // carry only the outcome — never an email, company, proof or operation detail.
  const referrerContinuityLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  const referrerContinuityOn = () => (deps.referrerContinuity?.enabled ? deps.referrerContinuity.enabled() : REFERRER_CONTINUITY_ENABLED);

  app.get("/api/agent/v1/referrer-continuity", referrerContinuityLimit, async (req, res) => {
    const action = "agent.referrer_continuity_read";
    if (!deps.enabled() || !referrerContinuityOn()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!deps.referrerContinuity) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "continuityUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.continuityUnavailable, AGENT_ERROR.continuityUnavailable));
    }
    try {
      const state = continuityStateSchema.parse(await deps.referrerContinuity.readState(grant.userId));
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(state);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "continuityUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.continuityUnavailable, AGENT_ERROR.continuityUnavailable));
    }
  });

  app.get("/api/agent/v1/referrer-continuity/operations/:operationId", referrerContinuityLimit, async (req, res) => {
    const action = "agent.referrer_continuity_operation_read";
    if (!deps.enabled() || !referrerContinuityOn()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    const operationId = continuityOperationIdSchema.safeParse(req.params.operationId);
    if (!operationId.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid operation id" });
      return noStore(res).status(404).json(agentErrorBody("not_available", "not_available"));
    }
    if (!deps.referrerContinuity) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "continuityUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.continuityUnavailable, AGENT_ERROR.continuityUnavailable));
    }
    try {
      const operation = await deps.referrerContinuity.readOperation(grant.userId, operationId.data);
      if (!operation) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
        return noStore(res).status(404).json(agentErrorBody("not_available", "not_available"));
      }
      const answer = continuityOperationResponseSchema.parse(operation);
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(answer);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "continuityUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.continuityUnavailable, AGENT_ERROR.continuityUnavailable));
    }
  });

  // ---- AGENT-ACT-referrer-thank-yous (D-443 (2), D-410000): the grant owner's own private thank-you wall ----
  // The same verified-work-email check, `listReferrerThankYous` store and `referrerThankYouWallSchema`
  // the person's GET /api/referrer/thank-yous route and `/referrer-home` "Thank-you notes" card use,
  // always on the grant owner's own id. Read-only: any live grant reads; no scope is needed and there
  // is no write or share action. The audit event carries only the outcome — never the note text,
  // seeker name, role title, note id, count or total.
  const referrerThankYousLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });

  app.get("/api/agent/v1/referrer/thank-yous", referrerThankYousLimit, async (req, res) => {
    const action = "agent.referrer_thank_yous_read";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!deps.referrerThankYous) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "referrerThankYousUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.referrerThankYousUnavailable, AGENT_ERROR.referrerThankYousUnavailable));
    }
    try {
      const wall = await deps.referrerThankYous.load(grant.userId);
      if (wall === null) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
        return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.referrerThankYousUnverified, AGENT_ERROR.referrerThankYousUnverified));
      }
      const parsed = referrerThankYouWallSchema.parse(wall);
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(parsed);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "referrerThankYousUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.referrerThankYousUnavailable, AGENT_ERROR.referrerThankYousUnavailable));
    }
  });

  // ---- AGENT-ACT-referrer-bonus-tracker (D-443 (2), D-310000): the grant owner's own private referral tracker ----
  // The same `loadReferrerBonusTracker` reader, `BONUS_PAGES_ENABLED` switch and strict
  // `referrerBonusTrackerResponseSchema` the person's own GET /api/referrer/bonus-tracker route uses,
  // always on the grant owner's own id. Read-only: any live grant reads; no scope is needed and there
  // is no write or share action. The audit event carries only the outcome — never the tracker counts,
  // company domain, bonus amount, currency, scope, source or checked date.
  const referrerBonusTrackerLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });

  app.get("/api/agent/v1/referrer/bonus-tracker", referrerBonusTrackerLimit, async (req, res) => {
    const action = "agent.referrer_bonus_tracker_read";
    if (!deps.enabled() || (deps.referrerBonusTracker && !deps.referrerBonusTracker.enabled())) {
      return res.status(404).set("Cache-Control", "no-store").json(agentErrorBody("not_found", "Not found"));
    }
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!deps.referrerBonusTracker) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "referrerBonusTrackerUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.referrerBonusTrackerUnavailable, AGENT_ERROR.referrerBonusTrackerUnavailable));
    }
    try {
      const result = await deps.referrerBonusTracker.load(grant.userId);
      if (!result.ok) {
        if (result.reason === "unverified") {
          event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
          return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.referrerBonusTrackerUnverified, AGENT_ERROR.referrerBonusTrackerUnverified));
        }
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
        reportAgentFailure(res, "referrerBonusTrackerUnavailable");
        return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.referrerBonusTrackerUnavailable, AGENT_ERROR.referrerBonusTrackerUnavailable));
      }
      const tracker = referrerBonusTrackerResponseSchema.parse(result.response);
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(tracker);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "referrerBonusTrackerUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.referrerBonusTrackerUnavailable, AGENT_ERROR.referrerBonusTrackerUnavailable));
    }
  });

  // ---- AGENT-ACT-referrer-slack-webhook (D-443 (2), D-430000): the grant owner's own referrer Slack review-alert delivery ----
  // The same verified work email check, store functions, `isValidSlackIncomingWebhookUrl` validator,
  // encryption and strict `{ connected, active }` shape the person's own `/api/referrer/slack-webhook`
  // routes use, always on the grant owner's own id. Any live grant reads the connection status;
  // connecting or disconnecting needs the `send` scope; a verified work email is required on all
  // three. The webhook URL, hint and updatedAt are never returned or audited.
  const referrerSlackWebhookLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  /** The dep and the grant owner's own verified work email; undefined means the response was already sent. */
  const referrerSlackWebhookAllowed = async (grant: GrantRow, res: Response, action: string): Promise<NonNullable<SeekerAgentRouteDeps["referrerSlackWebhook"]> | undefined> => {
    const dep = deps.referrerSlackWebhook;
    if (!dep) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "referrerSlackWebhookUnavailable");
      noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.referrerSlackWebhookUnavailable, AGENT_ERROR.referrerSlackWebhookUnavailable));
      return undefined;
    }
    try {
      const access = await dep.access(grant.userId);
      if (!access) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
        noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.referrerSlackWebhookUnverified, AGENT_ERROR.referrerSlackWebhookUnverified));
        return undefined;
      }
      return dep;
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "referrerSlackWebhookUnavailable");
      noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.referrerSlackWebhookUnavailable, AGENT_ERROR.referrerSlackWebhookUnavailable));
      return undefined;
    }
  };

  app.get("/api/agent/v1/referrer/slack-webhook", referrerSlackWebhookLimit, async (req, res) => {
    const action = "agent.referrer_slack_webhook_read";
    if (!deps.enabled()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    const dep = await referrerSlackWebhookAllowed(grant, res, action);
    if (!dep) return;
    try {
      const status = await dep.status(grant.userId);
      const view = agentReferrerSlackWebhookStatusSchema.parse({ connected: status.connected, active: status.connected ? status.active !== false : false });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "referrerSlackWebhookUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.referrerSlackWebhookUnavailable, AGENT_ERROR.referrerSlackWebhookUnavailable));
    }
  });

  app.put("/api/agent/v1/referrer/slack-webhook", referrerSlackWebhookLimit, async (req, res) => {
    const action = "agent.referrer_slack_webhook_connect";
    if (!deps.enabled()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    const dep = await referrerSlackWebhookAllowed(grant, res, action);
    if (!dep) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.referrerSlackWebhookScope, AGENT_ERROR.referrerSlackWebhookScope));
    }
    const parsed = agentReferrerSlackWebhookConnectBodySchema.safeParse(req.body);
    if (!parsed.success || !isValidSlackIncomingWebhookUrl(parsed.data.webhookUrl)) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
      return noStore(res).status(400).json(agentErrorBody("invalid_slack_webhook", "Use a valid Slack incoming-webhook URL (https://hooks.slack.com/...)"));
    }
    try {
      await dep.connect(grant.userId, parsed.data.webhookUrl);
      const view = agentReferrerSlackWebhookConnectResponseSchema.parse({ connected: true });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "referrerSlackWebhookUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.referrerSlackWebhookUnavailable, AGENT_ERROR.referrerSlackWebhookUnavailable));
    }
  });

  app.delete("/api/agent/v1/referrer/slack-webhook", referrerSlackWebhookLimit, async (req, res) => {
    const action = "agent.referrer_slack_webhook_disconnect";
    if (!deps.enabled()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    const dep = await referrerSlackWebhookAllowed(grant, res, action);
    if (!dep) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.referrerSlackWebhookScope, AGENT_ERROR.referrerSlackWebhookScope));
    }
    try {
      await dep.disconnect(grant.userId);
      const view = agentReferrerSlackWebhookDisconnectResponseSchema.parse({ connected: false });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "referrerSlackWebhookUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.referrerSlackWebhookUnavailable, AGENT_ERROR.referrerSlackWebhookUnavailable));
    }
  });

  // ---- AGENT-ACT-wall-link (D-443 (2), D-5000): the grant owner's own public referrals link ----
  // Same public-link store, verified work email check, token rule and `shared/wallReferrerLink.ts`
  // contracts as the person's own `/api/wall/referrer-link*` routes. Any live grant reads the
  // owner's settings; turning the link on, editing, disabling or revoking it needs the `send`
  // scope. Audit detail names only the outcome — never the share line, token, URL or company.
  const wallLinkLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  const wallLinkRevokeBodySchema = z.object({}).strict();

  app.get("/api/agent/v1/wall-link", wallLinkLimit, async (req, res) => {
    const action = "agent.wall_link_read";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!deps.wallLink) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "wallLinkUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.wallLinkUnavailable, AGENT_ERROR.wallLinkUnavailable));
    }
    try {
      const view = await deps.wallLink.read(grant.userId);
      if (view === null) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
        return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.wallLinkVerifiedOnly, AGENT_ERROR.wallLinkVerifiedOnly));
      }
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(wallReferrerLinkManageSchema.parse(view));
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "wallLinkUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.wallLinkUnavailable, AGENT_ERROR.wallLinkUnavailable));
    }
  });

  app.put("/api/agent/v1/wall-link", wallLinkLimit, async (req, res) => {
    const action = "agent.wall_link_update";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: AGENT_ERROR.wallLinkScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.wallLinkScope, AGENT_ERROR.wallLinkScope));
    }
    const parsed = wallReferrerLinkUpdateSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid input" });
      return noStore(res).status(400).json(agentErrorBody(AGENT_ERROR_CODE.wallLinkInvalid, AGENT_ERROR.wallLinkInvalid));
    }
    if (!deps.wallLink) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "wallLinkUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.wallLinkUnavailable, AGENT_ERROR.wallLinkUnavailable));
    }
    try {
      const view = await deps.wallLink.save(grant.userId, parsed.data);
      if (view === null) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
        return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.wallLinkVerifiedOnly, AGENT_ERROR.wallLinkVerifiedOnly));
      }
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(wallReferrerLinkManageSchema.parse(view));
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "wallLinkUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.wallLinkUnavailable, AGENT_ERROR.wallLinkUnavailable));
    }
  });

  app.post("/api/agent/v1/wall-link/revoke", wallLinkLimit, async (req, res) => {
    const action = "agent.wall_link_revoke";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: AGENT_ERROR.wallLinkScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.wallLinkScope, AGENT_ERROR.wallLinkScope));
    }
    const parsed = wallLinkRevokeBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid input" });
      return noStore(res).status(400).json(agentErrorBody(AGENT_ERROR_CODE.wallLinkInvalid, AGENT_ERROR.wallLinkInvalid));
    }
    if (!deps.wallLink) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "wallLinkUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.wallLinkUnavailable, AGENT_ERROR.wallLinkUnavailable));
    }
    try {
      const view = await deps.wallLink.revoke(grant.userId);
      if (view === null) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
        return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.wallLinkVerifiedOnly, AGENT_ERROR.wallLinkVerifiedOnly));
      }
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(wallReferrerLinkManageSchema.parse(view));
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "wallLinkUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.wallLinkUnavailable, AGENT_ERROR.wallLinkUnavailable));
    }
  });

  // ---- AGENT-ACT-referral-drives (D-443 (2), D-87000): the grant owner's own 30-day referral drives ----
  // Same `createReferralDriveStore` methods, `shared/referralDrives.ts` contracts and
  // REFERRAL_DRIVES_ENABLED switch the person's own `/api/drives*` routes use: any live grant lists
  // and reads the public drives; publishing, co-hosting and closing need the `send` scope. The
  // verified-work-email and company-employee check, attestation, idempotency and close rules stay
  // single-sourced in the store. Audit detail names only the outcome — never the title, summary,
  // roles, person, email, token or URL.
  const referralDriveLimit = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  const referralDriveCoHostReceiptSchema = z.strictObject({ slug: referralDriveSlugSchema, coHost: z.literal(true) });
  const referralDriveCloseReceiptSchema = z.strictObject({ slug: referralDriveSlugSchema, state: z.literal("closed") });
  const referralDriveOff = () => !deps.enabled() || (deps.referralDrives !== undefined && !deps.referralDrives.enabled());
  const referralDriveRefuse = (res: Response, grant: GrantRow, action: string, status: number, error: string) => {
    event({
      userId: grant.userId, grantId: grant.id, agentName: grant.name, action,
      outcome: status >= 500 ? "failure" : "denied", ...(status >= 500 ? {} : { detail: error }),
    });
    return noStore(res).status(status).json(agentErrorBody(agentErrorCodeOf(error) ?? "referral_drive_unavailable", error));
  };

  app.get("/api/agent/v1/drives", referralDriveLimit, async (req, res) => {
    const action = "agent.referral_drive_list";
    if (referralDriveOff()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    const drives = deps.referralDrives;
    if (!drives) return referralDriveRefuse(res, grant, action, 503, AGENT_ERROR.referralDriveUnavailable);
    try {
      const parsed = publicReferralDrivesResponseSchema.parse({ drives: await drives.listPublic(new Date(nowMs())) });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(parsed);
    } catch {
      return referralDriveRefuse(res, grant, action, 503, AGENT_ERROR.referralDriveUnavailable);
    }
  });

  app.get("/api/agent/v1/drives/:slug", referralDriveLimit, async (req, res) => {
    const action = "agent.referral_drive_read";
    if (referralDriveOff()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    const drives = deps.referralDrives;
    if (!drives) return referralDriveRefuse(res, grant, action, 503, AGENT_ERROR.referralDriveUnavailable);
    const params = referralDriveSlugSchema.safeParse(req.params.slug);
    if (!params.success) return referralDriveRefuse(res, grant, action, 404, AGENT_ERROR.referralDriveNotFound);
    try {
      const drive = await drives.readPublic(params.data, new Date(nowMs()));
      if (drive === null) return referralDriveRefuse(res, grant, action, 404, AGENT_ERROR.referralDriveNotFound);
      const parsed = publicReferralDriveSchema.parse(drive);
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(parsed);
    } catch {
      return referralDriveRefuse(res, grant, action, 503, AGENT_ERROR.referralDriveUnavailable);
    }
  });

  app.post("/api/agent/v1/drives", referralDriveLimit, async (req, res) => {
    const action = "agent.referral_drive_publish";
    if (referralDriveOff()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!grant.canSend) return referralDriveRefuse(res, grant, action, 403, AGENT_ERROR.referralDriveScope);
    const parsed = referralDriveCreateSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid input" });
      return noStore(res).status(400).json(agentErrorBody(AGENT_ERROR_CODE.referralDriveInvalid, AGENT_ERROR.referralDriveInvalid));
    }
    const drives = deps.referralDrives;
    if (!drives) return referralDriveRefuse(res, grant, action, 503, AGENT_ERROR.referralDriveUnavailable);
    try {
      const result = await drives.publish(grant.userId, parsed.data, new Date(nowMs()));
      if (!result.ok) {
        if (result.error === "operation_conflict") return referralDriveRefuse(res, grant, action, 409, AGENT_ERROR.referralDriveConflict);
        if (result.error === "not_verified_employee") return referralDriveRefuse(res, grant, action, 403, AGENT_ERROR.referralDriveVerifiedOnly);
        if (result.error === "invalid_input") return referralDriveRefuse(res, grant, action, 400, AGENT_ERROR.referralDriveInvalid);
        if (result.error === "not_available") return referralDriveRefuse(res, grant, action, 404, AGENT_ERROR.referralDriveNotFound);
        return referralDriveRefuse(res, grant, action, 503, AGENT_ERROR.referralDriveUnavailable);
      }
      const drive = publicReferralDriveSchema.parse(result.drive);
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).status(result.replayed ? 200 : 201).json(drive);
    } catch {
      return referralDriveRefuse(res, grant, action, 503, AGENT_ERROR.referralDriveUnavailable);
    }
  });

  app.post("/api/agent/v1/drives/co-host", referralDriveLimit, async (req, res) => {
    const action = "agent.referral_drive_co_host";
    if (referralDriveOff()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!grant.canSend) return referralDriveRefuse(res, grant, action, 403, AGENT_ERROR.referralDriveScope);
    const parsed = referralDriveCoHostJoinSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid input" });
      return noStore(res).status(400).json(agentErrorBody(AGENT_ERROR_CODE.referralDriveInvalid, AGENT_ERROR.referralDriveInvalid));
    }
    const drives = deps.referralDrives;
    if (!drives) return referralDriveRefuse(res, grant, action, 503, AGENT_ERROR.referralDriveUnavailable);
    try {
      const result = await drives.joinCoHost(grant.userId, parsed.data.slug, new Date(nowMs()));
      if (!result.ok) {
        if (result.error === "invalid_input") return referralDriveRefuse(res, grant, action, 400, AGENT_ERROR.referralDriveInvalid);
        if (result.error === "not_verified_employee") return referralDriveRefuse(res, grant, action, 403, AGENT_ERROR.referralDriveVerifiedOnly);
        if (result.error === "not_available") return referralDriveRefuse(res, grant, action, 404, AGENT_ERROR.referralDriveNotFound);
        return referralDriveRefuse(res, grant, action, 503, AGENT_ERROR.referralDriveUnavailable);
      }
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).status(result.already ? 200 : 201).json(referralDriveCoHostReceiptSchema.parse({ slug: parsed.data.slug, coHost: true }));
    } catch {
      return referralDriveRefuse(res, grant, action, 503, AGENT_ERROR.referralDriveUnavailable);
    }
  });

  app.post("/api/agent/v1/drives/:slug/close", referralDriveLimit, async (req, res) => {
    const action = "agent.referral_drive_close";
    if (referralDriveOff()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!grant.canSend) return referralDriveRefuse(res, grant, action, 403, AGENT_ERROR.referralDriveScope);
    const params = referralDriveSlugSchema.safeParse(req.params.slug);
    if (!params.success) return referralDriveRefuse(res, grant, action, 404, AGENT_ERROR.referralDriveNotFound);
    const drives = deps.referralDrives;
    if (!drives) return referralDriveRefuse(res, grant, action, 503, AGENT_ERROR.referralDriveUnavailable);
    try {
      const result = await drives.close(grant.userId, params.data, new Date(nowMs()), null);
      if (!result.ok) {
        if (result.error === "invalid_input") return referralDriveRefuse(res, grant, action, 400, AGENT_ERROR.referralDriveInvalid);
        if (result.error === "not_available") return referralDriveRefuse(res, grant, action, 404, AGENT_ERROR.referralDriveNotFound);
        return referralDriveRefuse(res, grant, action, 503, AGENT_ERROR.referralDriveUnavailable);
      }
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(referralDriveCloseReceiptSchema.parse({ slug: params.data, state: "closed" }));
    } catch {
      return referralDriveRefuse(res, grant, action, 503, AGENT_ERROR.referralDriveUnavailable);
    }
  });

  // ---- AGENT-ACT-referral-link (D-443 (2), D-80001): the grant owner's own personal referral link ----
  // Same four store calls, verified-company-email gate, screen-name rules and
  // `REQUEST_INBOX_LINK_ENABLED` switch as the person's own `/api/referrer-fast-track/me*` routes,
  // always on the grant owner's user id. Any live grant reads; naming the screen name, pausing and
  // resuming need the `send` scope. Audit detail carries only the outcome and the renamed/resumed/
  // isActive/deactivated flag — never the link code, alias, screen name, company domain or URL.
  const referralLinkLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  const referralLinkEmptyBodySchema = z.object({}).strict();
  const referralLinkView = (req: Request, link: { linkCode: string; vanityAlias: string; companyDomain: string; isActive: boolean }): AgentReferralLinkResponse => {
    const origin = publicOutboundOrigin(req);
    const url = `${origin}/fast/${encodeURIComponent(link.linkCode)}`;
    const vanityUrl = `${origin}/refer/${encodeURIComponent(companySlugFromDomain(link.companyDomain))}/${encodeURIComponent(link.vanityAlias)}`;
    const screenName = REQUEST_INBOX_LINK_ENABLED ? { screenName: publicScreenName(link.vanityAlias) } : {};
    return agentReferralLinkResponseSchema.parse({
      link: { ...link, url, vanityUrl, suggestedBioCopy: `Private referral requests at ${link.companyDomain} via skipwait.me.`, ...screenName },
    });
  };

  app.get("/api/agent/v1/referral-link", referralLinkLimit, async (req, res) => {
    const action = "agent.referral_link_read";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!deps.referralLink) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "referralLinkUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.referralLinkUnavailable, AGENT_ERROR.referralLinkUnavailable));
    }
    try {
      const link = await deps.referralLink.read(grant.userId);
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(referralLinkView(req, link));
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (/verify your company email/i.test(message)) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
        return noStore(res).status(403).json(agentErrorBody("referral_link_verified_only", message));
      }
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "referralLinkUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.referralLinkUnavailable, AGENT_ERROR.referralLinkUnavailable));
    }
  });

  app.put("/api/agent/v1/referral-link/screen-name", referralLinkLimit, async (req, res) => {
    const action = "agent.referral_link_screen_name_set";
    if (!deps.enabled() || !REQUEST_INBOX_LINK_ENABLED) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: AGENT_ERROR.referralLinkScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.referralLinkScope, AGENT_ERROR.referralLinkScope));
    }
    const parsed = screenNameInputSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid input" });
      return noStore(res).status(422).json(screenNameRefusalFor("screen_name_invalid"));
    }
    if (!deps.referralLink) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "referralLinkUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.referralLinkUnavailable, AGENT_ERROR.referralLinkUnavailable));
    }
    try {
      const result = await deps.referralLink.setScreenName(grant.userId, parsed.data);
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success", detail: `renamed ${result.renamed}` });
      return noStore(res).json(agentReferralLinkScreenNameResponseSchema.parse({ screenName: publicScreenName(result.vanityAlias), renamed: result.renamed }));
    } catch (error) {
      if (error instanceof ScreenNameRefusedError) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: error.code });
        return noStore(res).status(screenNameRefusalStatus(error.code)).json(screenNameRefusalFor(error.code));
      }
      if (error instanceof Error && /verify your company email/i.test(error.message)) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
        return noStore(res).status(403).json(agentErrorBody("verify_company_email_to_name_link", "Verify your company email before naming your link"));
      }
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "referralLinkUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.referralLinkUnavailable, AGENT_ERROR.referralLinkUnavailable));
    }
  });

  app.post("/api/agent/v1/referral-link/pause", referralLinkLimit, async (req, res) => {
    const action = "agent.referral_link_paused";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: AGENT_ERROR.referralLinkScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.referralLinkScope, AGENT_ERROR.referralLinkScope));
    }
    const parsed = referralLinkEmptyBodySchema.safeParse(req.body === undefined ? {} : req.body);
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid input" });
      return noStore(res).status(400).json(agentErrorBody(AGENT_ERROR_CODE.referralLinkInvalid, AGENT_ERROR.referralLinkInvalid));
    }
    if (!deps.referralLink) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "referralLinkUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.referralLinkUnavailable, AGENT_ERROR.referralLinkUnavailable));
    }
    try {
      const result = await deps.referralLink.pause(grant.userId);
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success", detail: `deactivated ${result.deactivated}` });
      return noStore(res).json(agentReferralLinkPauseResponseSchema.parse({ deactivated: result.deactivated }));
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "referralLinkUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.referralLinkUnavailable, AGENT_ERROR.referralLinkUnavailable));
    }
  });

  app.post("/api/agent/v1/referral-link/resume", referralLinkLimit, async (req, res) => {
    const action = "agent.referral_link_resumed";
    if (!deps.enabled() || !REQUEST_INBOX_LINK_ENABLED) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: AGENT_ERROR.referralLinkScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.referralLinkScope, AGENT_ERROR.referralLinkScope));
    }
    const parsed = referralLinkEmptyBodySchema.safeParse(req.body === undefined ? {} : req.body);
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid input" });
      return noStore(res).status(400).json(agentErrorBody(AGENT_ERROR_CODE.referralLinkInvalid, AGENT_ERROR.referralLinkInvalid));
    }
    if (!deps.referralLink) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "referralLinkUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.referralLinkUnavailable, AGENT_ERROR.referralLinkUnavailable));
    }
    try {
      const result = await deps.referralLink.resume(grant.userId);
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success", detail: `resumed ${result.resumed} isActive ${result.isActive}` });
      return noStore(res).json(agentReferralLinkResumeResponseSchema.parse({ resumed: result.resumed, isActive: result.isActive }));
    } catch (error) {
      if (error instanceof Error && /verify your company email/i.test(error.message)) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
        return noStore(res).status(403).json(agentErrorBody("verify_company_email_to_resume_link", "Verify your company email before turning your link back on"));
      }
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "referralLinkUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.referralLinkUnavailable, AGENT_ERROR.referralLinkUnavailable));
    }
  });

  // ---- AGENT-ACT-own-employer-domains (D-443 (2), D-121000): the grant owner's own verified employer domains ----
  // Same `loadOwnEmployerDomains` helper and `drizzleOwnEmployerStore` reads the person's
  // GET /api/account/own-employer-domains route uses, always on the grant owner's own id; domains
  // only, never an address. Any live grant reads; no scope is needed and there is no write path.
  // 404 when the agent switch or the warm-path switch is off; 503 `ownEmployerDomainsUnavailable`
  // when the dep or store is unavailable. The audit event carries only the outcome — never a domain.
  const ownEmployerDomainsLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });

  app.get("/api/agent/v1/account/own-employer-domains", ownEmployerDomainsLimit, async (req, res) => {
    const action = "agent.own_employer_domains_read";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (deps.ownEmployerDomains && !deps.ownEmployerDomains.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    if (!deps.ownEmployerDomains) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "ownEmployerDomainsUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.ownEmployerDomainsUnavailable, AGENT_ERROR.ownEmployerDomainsUnavailable));
    }
    try {
      const domains = await deps.ownEmployerDomains.read(grant.userId);
      if (domains === null) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
        reportAgentFailure(res, "ownEmployerDomainsUnavailable");
        return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.ownEmployerDomainsUnavailable, AGENT_ERROR.ownEmployerDomainsUnavailable));
      }
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(warmOwnDomainsResponseSchema.parse({ domains }));
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "ownEmployerDomainsUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.ownEmployerDomainsUnavailable, AGENT_ERROR.ownEmployerDomainsUnavailable));
    }
  });

  // ---- AGENT-ACT-giving-card (D-443 (2), D-95000): the grant owner's own giving card ----
  // Same giving-card store, verified work email check and `shared/givingCard.ts` contracts the
  // person's `/api/giving-card/me` routes use. Any live grant reads the owner's settings, card
  // counts and share URL; replacing the same strict four-boolean settings needs the `send`
  // scope. Audit detail names only the outcome — never card counts, the share URL or another
  // person's card.
  const givingCardLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });

  app.get("/api/agent/v1/giving-card", givingCardLimit, async (req, res) => {
    const action = "agent.giving_card_read";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!deps.givingCard) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "givingCardUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.givingCardUnavailable, AGENT_ERROR.givingCardUnavailable));
    }
    try {
      const view = await deps.givingCard.owner(grant.userId, publicOutboundOrigin(req));
      if (view === null) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
        return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.givingCardVerifiedOnly, AGENT_ERROR.givingCardVerifiedOnly));
      }
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(givingCardOwnerResponseSchema.parse(view));
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "givingCardUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.givingCardUnavailable, AGENT_ERROR.givingCardUnavailable));
    }
  });

  app.put("/api/agent/v1/giving-card", givingCardLimit, async (req, res) => {
    const action = "agent.giving_card_update";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: AGENT_ERROR.givingCardScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.givingCardScope, AGENT_ERROR.givingCardScope));
    }
    const parsed = givingCardWriteSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid input" });
      return noStore(res).status(400).json(agentErrorBody(AGENT_ERROR_CODE.givingCardInvalid, AGENT_ERROR.givingCardInvalid));
    }
    if (!deps.givingCard) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "givingCardUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.givingCardUnavailable, AGENT_ERROR.givingCardUnavailable));
    }
    try {
      const view = await deps.givingCard.save(grant.userId, parsed.data, publicOutboundOrigin(req));
      if (view === null) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
        return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.givingCardVerifiedOnly, AGENT_ERROR.givingCardVerifiedOnly));
      }
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(givingCardOwnerResponseSchema.parse(view));
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "givingCardUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.givingCardUnavailable, AGENT_ERROR.givingCardUnavailable));
    }
  });

  // ---- AGENT-ACT-giving-card-request (D-443 (2), D-675000): the giving card beside the accepted referrer ----
  app.get("/api/agent/v1/requests/:requestId/giving-card", agentActLimit, async (req, res) => {
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.giving_card_request_read");
    if (!grant) return;
    const requestId = shareRequestIdOf(req.params.requestId);
    if (requestId === null) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.giving_card_request_read", outcome: "denied", detail: "invalid request id" });
      return noStore(res).status(400).json(agentErrorBody("invalid_referral_reference", "Invalid referral reference"));
    }
    const detail = `request ${requestId}`;
    if (!deps.givingCard?.request) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.giving_card_request_read", outcome: "failure", detail });
      reportAgentFailure(res, "givingCardUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.givingCardUnavailable, AGENT_ERROR.givingCardUnavailable));
    }
    try {
      const view = await deps.givingCard.request(grant.userId, requestId);
      if (view === null) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.giving_card_request_read", outcome: "denied", detail });
        return noStore(res).status(404).json(agentErrorBody(AGENT_ERROR_CODE.givingCardNotAvailable, AGENT_ERROR.givingCardNotAvailable));
      }
      const parsed = givingCardPublicResponseSchema.parse(view);
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.giving_card_request_read", outcome: "success", detail });
      return noStore(res).json(parsed);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.giving_card_request_read", outcome: "failure", detail });
      reportAgentFailure(res, "givingCardUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.givingCardUnavailable, AGENT_ERROR.givingCardUnavailable));
    }
  });

  // ---- AGENT-ACT-opportunity-wall-manage (D-443 (2), D-49500): the grant owner's own Opportunity Wall openings ----
  // Same store functions, rules check, owner-only 404 and verified work-email check as the person's
  // /api/opportunities* routes (`server/privateReferralRoutes.ts`), always on the grant owner's user id.
  // Any live grant reads the owner's own openings and last rules; sharing a role, editing rules,
  // renewing or closing needs the `send` scope and a verified work email. Audit events name only the
  // action and outcome — never the role title, link, location, pay or company.
  const opportunityWallLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  const opportunityIdOf = (raw: string | undefined): number | null => {
    if (!raw || !/^[1-9]\d{0,9}$/.test(raw)) return null;
    const id = Number(raw);
    return Number.isSafeInteger(id) && id <= 2_147_483_647 ? id : null;
  };
  const opportunityWallWrite = async (res: Response, grant: GrantRow, action: string): Promise<NonNullable<SeekerAgentRouteDeps["opportunityWall"]> | null> => {
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: AGENT_ERROR.opportunityWallScope });
      noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.opportunityWallScope, AGENT_ERROR.opportunityWallScope));
      return null;
    }
    const wall = deps.opportunityWall;
    if (!wall) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "opportunityWallUnavailable");
      noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.opportunityWallUnavailable, AGENT_ERROR.opportunityWallUnavailable));
      return null;
    }
    try {
      const access = await wall.verified(grant.userId);
      if (!access?.workEmailDomain) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: AGENT_ERROR.opportunityWallVerifiedOnly });
        noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.opportunityWallVerifiedOnly, AGENT_ERROR.opportunityWallVerifiedOnly));
        return null;
      }
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "opportunityWallUnavailable");
      noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.opportunityWallUnavailable, AGENT_ERROR.opportunityWallUnavailable));
      return null;
    }
    return wall;
  };

  app.get("/api/agent/v1/opportunities/mine", opportunityWallLimit, async (req, res) => {
    const action = "agent.opportunities_read";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!deps.opportunityWall) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "opportunityWallUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.opportunityWallUnavailable, AGENT_ERROR.opportunityWallUnavailable));
    }
    try {
      const opportunities = await deps.opportunityWall.listMine(grant.userId);
      const view = myOpportunitiesResponseSchema.parse({ opportunities });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "opportunityWallUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.opportunityWallUnavailable, AGENT_ERROR.opportunityWallUnavailable));
    }
  });

  app.get("/api/agent/v1/opportunities/last-rules", opportunityWallLimit, async (req, res) => {
    const action = "agent.opportunities_last_rules_read";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!deps.opportunityWall) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "opportunityWallUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.opportunityWallUnavailable, AGENT_ERROR.opportunityWallUnavailable));
    }
    try {
      const last = await deps.opportunityWall.lastRules(grant.userId);
      const view = agentOpportunityLastRulesResponseSchema.parse(last ? { rules: last.rules, rulesVersion: last.rulesVersion } : { rules: [], rulesVersion: null });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "opportunityWallUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.opportunityWallUnavailable, AGENT_ERROR.opportunityWallUnavailable));
    }
  });

  app.post("/api/agent/v1/opportunities", opportunityWallLimit, async (req, res) => {
    const action = "agent.opportunity_post";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    const wall = await opportunityWallWrite(res, grant, action);
    if (!wall) return;
    const parsed = agentOpportunityPostSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid input" });
      return noStore(res).status(400).json(agentErrorBody(AGENT_ERROR_CODE.opportunityWallInvalid, AGENT_ERROR.opportunityWallInvalid));
    }
    const checked = checkOpportunityAskRules(parsed.data.rules);
    if (!checked.ok) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid rules" });
      return noStore(res).status(400).json({ ...agentErrorBody("invalid_opening_rules", checked.message), ruleIndex: checked.ruleIndex });
    }
    const parseDate = (value: string | undefined): Date | undefined | null => {
      if (!value) return undefined;
      const date = new Date(value);
      return Number.isNaN(date.getTime()) ? null : date;
    };
    const walkInAt = parseDate(parsed.data.walkInAt);
    const walkInEndsAt = parseDate(parsed.data.walkInEndsAt);
    if (walkInAt === null || walkInEndsAt === null) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid walk-in dates" });
      return noStore(res).status(400).json(agentErrorBody("invalid_walk_in_dates", "Use valid walk-in dates"));
    }
    let opportunity: unknown;
    try {
      opportunity = await wall.publish(grant.userId, {
        kind: parsed.data.kind,
        roleTitle: parsed.data.roleTitle,
        targetRoleUrl: parsed.data.targetRoleUrl,
        location: parsed.data.location,
        compensation: parsed.data.compensation,
        walkInAt,
        walkInEndsAt,
        showPosterFirstName: parsed.data.showPosterFirstName === true,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (!message || message === "Database unavailable") {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
        reportAgentFailure(res, "opportunityWallUnavailable");
        return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.opportunityWallUnavailable, AGENT_ERROR.opportunityWallUnavailable));
      }
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "store refusal" });
      return noStore(res).status(400).json(agentErrorBody("invalid_opening_input", message));
    }
    let posted = opportunity as Record<string, unknown>;
    if (checked.rules.length > 0 && typeof posted.id === "number") {
      try {
        const rulesVersion = await wall.saveRules(posted.id, checked.rules);
        posted = { ...posted, rules: checked.rules, rulesVersion };
      } catch {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
        reportAgentFailure(res, "failed");
        return noStore(res).status(500).json(agentErrorBody("opening_rules_not_saved", "Your opening is live, but its rules could not be saved. Add them from Your openings."));
      }
    }
    try {
      const view = agentOpportunityPostResponseSchema.parse({ opportunity: posted });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).status(201).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "opportunityWallUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.opportunityWallUnavailable, AGENT_ERROR.opportunityWallUnavailable));
    }
  });

  app.put("/api/agent/v1/opportunities/:id/rules", opportunityWallLimit, async (req, res) => {
    const action = "agent.opportunity_rules_update";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    const wall = await opportunityWallWrite(res, grant, action);
    if (!wall) return;
    const opportunityId = opportunityIdOf(req.params.id);
    if (opportunityId === null) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid input" });
      return noStore(res).status(400).json(agentErrorBody(AGENT_ERROR_CODE.opportunityWallInvalid, AGENT_ERROR.opportunityWallInvalid));
    }
    const parsed = agentOpportunityRulesUpdateSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid input" });
      return noStore(res).status(400).json(agentErrorBody(AGENT_ERROR_CODE.opportunityWallInvalid, AGENT_ERROR.opportunityWallInvalid));
    }
    const checked = checkOpportunityAskRules(parsed.data.rules);
    if (!checked.ok) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid rules" });
      return noStore(res).status(400).json({ ...agentErrorBody("invalid_opening_rules", checked.message), ruleIndex: checked.ruleIndex });
    }
    try {
      const result = await wall.updateRules(grant.userId, opportunityId, checked.rules);
      if (result.status === "invalid") {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid rules" });
        return noStore(res).status(400).json({ ...agentErrorBody("invalid_opening_rules", result.message), ruleIndex: result.ruleIndex });
      }
      if (result.status === "not_found") {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "not found" });
        return noStore(res).status(404).json(agentErrorBody(AGENT_ERROR_CODE.opportunityWallNotFound, AGENT_ERROR.opportunityWallNotFound));
      }
      if (result.status === "unavailable") {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
        reportAgentFailure(res, "opportunityWallUnavailable");
        return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.opportunityWallUnavailable, AGENT_ERROR.opportunityWallUnavailable));
      }
      const view = agentOpportunityRulesResponseSchema.parse({ rules: result.rules, rulesVersion: result.rulesVersion });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "opportunityWallUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.opportunityWallUnavailable, AGENT_ERROR.opportunityWallUnavailable));
    }
  });

  app.post("/api/agent/v1/opportunities/:id/renew", opportunityWallLimit, async (req, res) => {
    const action = "agent.opportunity_renew";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    const wall = await opportunityWallWrite(res, grant, action);
    if (!wall) return;
    const opportunityId = opportunityIdOf(req.params.id);
    if (opportunityId === null) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid input" });
      return noStore(res).status(400).json(agentErrorBody(AGENT_ERROR_CODE.opportunityWallInvalid, AGENT_ERROR.opportunityWallInvalid));
    }
    try {
      const renewed = await wall.renew(grant.userId, opportunityId, nowMs());
      if (!renewed) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "not found" });
        return noStore(res).status(404).json(agentErrorBody(AGENT_ERROR_CODE.opportunityWallNotFound, AGENT_ERROR.opportunityWallNotFound));
      }
      const view = agentOpportunityRenewedResponseSchema.parse({
        renewed: true,
        id: renewed.id,
        expiresAt: renewed.expiresAt instanceof Date ? renewed.expiresAt.toISOString() : String(renewed.expiresAt),
      });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "opportunityWallUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.opportunityWallUnavailable, AGENT_ERROR.opportunityWallUnavailable));
    }
  });

  app.post("/api/agent/v1/opportunities/:id/close", opportunityWallLimit, async (req, res) => {
    const action = "agent.opportunity_close";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    const wall = await opportunityWallWrite(res, grant, action);
    if (!wall) return;
    const opportunityId = opportunityIdOf(req.params.id);
    if (opportunityId === null) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid input" });
      return noStore(res).status(400).json(agentErrorBody(AGENT_ERROR_CODE.opportunityWallInvalid, AGENT_ERROR.opportunityWallInvalid));
    }
    try {
      const closed = await wall.close(grant.userId, opportunityId);
      if (!closed) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "not found" });
        return noStore(res).status(404).json(agentErrorBody(AGENT_ERROR_CODE.opportunityWallNotFound, AGENT_ERROR.opportunityWallNotFound));
      }
      const view = agentOpportunityClosedResponseSchema.parse({ closed: true, id: closed.id });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "opportunityWallUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.opportunityWallUnavailable, AGENT_ERROR.opportunityWallUnavailable));
    }
  });

  // ---- AGENT-ACT-wall-careers-picks (D-443 (2), D-5000000000000000000000000000000000000000000000000):
  // the grant owner's own verified employer's open careers roles and ticking one for the wall ----
  // Same shared surface (`createWallCareersPicksSurface`) the person's /api/wall/careers-jobs* routes
  // call, always on the grant owner's user id: the verified work-email check, employer-policy
  // answer, one live post per job, 25-open-post cap, closed-job handling, 30-day posts and strict
  // contracts stay single-sourced. Any live grant reads; ticking or unticking needs the `send`
  // scope. Audit events carry the outcome only — never the role title, job id, company or count.
  const wallCareersPicksLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  const wallCareersPicksFail = (res: Response, status: number, code: string, error: string) => noStore(res).status(status).json({ code, error });
  const wallCareersPicksAccess = async (
    res: Response, grant: GrantRow, action: string, needSend: boolean,
  ): Promise<{ dep: NonNullable<SeekerAgentRouteDeps["wallCareersPicks"]>; workEmailDomain: string } | null> => {
    if (needSend && !grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: AGENT_ERROR.wallCareersPicksScope });
      noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.wallCareersPicksScope, AGENT_ERROR.wallCareersPicksScope));
      return null;
    }
    const dep = deps.wallCareersPicks;
    if (!dep) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "wallCareersPicksUnavailable");
      noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.wallCareersPicksUnavailable, AGENT_ERROR.wallCareersPicksUnavailable));
      return null;
    }
    try {
      const access = await dep.verified(grant.userId);
      if (!access?.workEmailDomain) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: AGENT_ERROR.wallCareersPicksVerifiedOnly });
        noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.wallCareersPicksVerifiedOnly, AGENT_ERROR.wallCareersPicksVerifiedOnly));
        return null;
      }
      return { dep, workEmailDomain: access.workEmailDomain.trim().toLowerCase() };
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "wallCareersPicksUnavailable");
      noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.wallCareersPicksUnavailable, AGENT_ERROR.wallCareersPicksUnavailable));
      return null;
    }
  };

  app.get("/api/agent/v1/wall/careers-jobs", wallCareersPicksLimit, async (req, res) => {
    const action = "agent.wall_careers_jobs_read";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    const ctx = await wallCareersPicksAccess(res, grant, action, false);
    if (!ctx) return;
    const parsedQuery = wallCareersPicksQuerySchema.safeParse(req.query);
    if (!parsedQuery.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid input" });
      return wallCareersPicksFail(res, 400, WALL_PICKS_CODE.invalidRequest, WALL_PICKS_MESSAGE.invalidRequest);
    }
    try {
      const view = wallCareersPicksResponseSchema.parse(await ctx.dep.listOf(grant.userId, ctx.workEmailDomain, parsedQuery.data));
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "wallCareersPicksUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.wallCareersPicksUnavailable, AGENT_ERROR.wallCareersPicksUnavailable));
    }
  });

  app.post("/api/agent/v1/wall/careers-jobs/:jobId/tick", wallCareersPicksLimit, async (req, res) => {
    const action = "agent.wall_careers_jobs_tick";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    const ctx = await wallCareersPicksAccess(res, grant, action, true);
    if (!ctx) return;
    const jobId = opportunityIdOf(req.params.jobId);
    if (jobId === null) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid input" });
      return wallCareersPicksFail(res, 400, WALL_PICKS_CODE.invalidJob, WALL_PICKS_MESSAGE.invalidJob);
    }
    const parsed = wallCareersPicksTickRequestSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid input" });
      return noStore(res).status(400).json(agentErrorBody(AGENT_ERROR_CODE.wallCareersPicksInvalid, AGENT_ERROR.wallCareersPicksInvalid));
    }
    try {
      const outcome = await ctx.dep.tickOf(grant.userId, ctx.workEmailDomain, jobId, parsed.data);
      if (outcome.kind === "employer_policy_no") {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: WALL_PICKS_CODE.employerPolicyNo });
        return wallCareersPicksFail(res, 403, WALL_PICKS_CODE.employerPolicyNo, WALL_PICKS_MESSAGE.employerPolicyNo);
      }
      if (outcome.kind === "invalid_rules") {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid rules" });
        return wallCareersPicksFail(res, 400, WALL_PICKS_CODE.invalidRequest, outcome.message);
      }
      if (outcome.kind === "job_not_found") {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: WALL_PICKS_CODE.jobNotFound });
        return wallCareersPicksFail(res, 404, WALL_PICKS_CODE.jobNotFound, WALL_PICKS_MESSAGE.jobNotFound);
      }
      if (outcome.kind === "not_your_company_job") {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: WALL_PICKS_CODE.notYourCompanyJob });
        return wallCareersPicksFail(res, 403, WALL_PICKS_CODE.notYourCompanyJob, WALL_PICKS_MESSAGE.notYourCompanyJob);
      }
      if (outcome.kind === "job_closed") {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: WALL_PICKS_CODE.jobClosed });
        return wallCareersPicksFail(res, 409, WALL_PICKS_CODE.jobClosed, WALL_PICKS_MESSAGE.jobClosed);
      }
      if (outcome.kind === "job_unavailable") {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: WALL_PICKS_CODE.jobUnavailable });
        return wallCareersPicksFail(res, 409, WALL_PICKS_CODE.jobUnavailable, WALL_PICKS_MESSAGE.jobUnavailable);
      }
      if (outcome.kind === "cap_reached") {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: WALL_PICKS_CODE.openPostCap });
        return wallCareersPicksFail(res, 409, WALL_PICKS_CODE.openPostCap, WALL_PICKS_MESSAGE.openPostCap);
      }
      const view = wallCareersPicksTickResponseSchema.parse(outcome.body);
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).status(outcome.created ? 201 : 200).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "wallCareersPicksUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.wallCareersPicksUnavailable, AGENT_ERROR.wallCareersPicksUnavailable));
    }
  });

  app.post("/api/agent/v1/wall/careers-jobs/:jobId/untick", wallCareersPicksLimit, async (req, res) => {
    const action = "agent.wall_careers_jobs_untick";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    const ctx = await wallCareersPicksAccess(res, grant, action, true);
    if (!ctx) return;
    const jobId = opportunityIdOf(req.params.jobId);
    if (jobId === null) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid input" });
      return wallCareersPicksFail(res, 400, WALL_PICKS_CODE.invalidJob, WALL_PICKS_MESSAGE.invalidJob);
    }
    try {
      const outcome = await ctx.dep.untickOf(grant.userId, ctx.workEmailDomain, jobId);
      if (outcome.kind === "job_not_found") {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: WALL_PICKS_CODE.jobNotFound });
        return wallCareersPicksFail(res, 404, WALL_PICKS_CODE.jobNotFound, WALL_PICKS_MESSAGE.jobNotFound);
      }
      if (outcome.kind === "not_your_company_job") {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: WALL_PICKS_CODE.notYourCompanyJob });
        return wallCareersPicksFail(res, 403, WALL_PICKS_CODE.notYourCompanyJob, WALL_PICKS_MESSAGE.notYourCompanyJobUntick);
      }
      const view = wallCareersPicksUntickResponseSchema.parse(outcome.body);
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "wallCareersPicksUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.wallCareersPicksUnavailable, AGENT_ERROR.wallCareersPicksUnavailable));
    }
  });

  // ---- AGENT-ACT-dms (D-443 (2), D-867): the grant owner's own direct messages ----
  // Same DM store and gates as the person's own /api/dms routes: the referrer gate, the
  // mutual-follow gate, the hourly refusal limit, the 30-per-hour sender limit, the
  // Idempotency-Key replay and the money-request flag stay single-sourced. Any live grant
  // may list the grant owner's threads and read one thread; sending needs the `send` scope.
  const dmsLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  const dmUserIdOf = (raw: string | undefined): number | null => {
    if (!raw || !/^[1-9]\d{0,9}$/.test(raw)) return null;
    const id = Number(raw);
    return Number.isSafeInteger(id) && id <= 2_147_483_647 ? id : null;
  };
  const dmThreadSummaryView = (row: DmThreadSummary): AgentDmThreadSummary => agentDmThreadSummarySchema.parse({
    counterpartUserId: row.counterpartUserId,
    counterpartLabel: row.counterpartLabel,
    lastMessageBody: row.lastMessageBody,
    lastMessageIsMine: row.lastMessageIsMine,
    lastMessageAt: isoOf(row.lastMessageAt) ?? "",
    unreadCount: row.unreadCount,
  });
  const dmThreadMessageView = (message: DmThreadMessage & { moneyRequest?: true }): AgentDmThreadMessage => agentDmThreadMessageSchema.parse({
    id: message.id,
    body: message.body,
    createdAt: isoOf(message.createdAt) ?? "",
    isMine: message.isMine,
    ...(message.moneyRequest === true ? { moneyRequest: true as const } : {}),
  });

  app.get("/api/agent/v1/dms/threads", dmsLimit, async (req, res) => {
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.dms_threads");
    if (!grant) return;
    if (!deps.dms) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.dms_threads", outcome: "failure" });
      reportAgentFailure(res, "dmsUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.dmsUnavailable, AGENT_ERROR.dmsUnavailable));
    }
    try {
      const rows = await deps.dms.listThreads(grant.userId);
      const view: AgentDmThreadsResponse = agentDmThreadsResponseSchema.parse({ threads: rows.map(dmThreadSummaryView) });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.dms_threads", outcome: "success", detail: `threads ${view.threads.length}` });
      return noStore(res).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.dms_threads", outcome: "failure" });
      reportAgentFailure(res, "dmsUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.dmsUnavailable, AGENT_ERROR.dmsUnavailable));
    }
  });

  app.get("/api/agent/v1/dms/threads/:userId", dmsLimit, async (req, res) => {
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.dm_thread");
    if (!grant) return;
    const counterpartUserId = dmUserIdOf(req.params.userId);
    if (counterpartUserId === null) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.dm_thread", outcome: "denied", detail: "invalid member" });
      return noStore(res).status(400).json(agentErrorBody("invalid_member", "Invalid member"));
    }
    if (counterpartUserId === grant.userId) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.dm_thread", outcome: "denied", detail: "self" });
      return noStore(res).status(400).json(agentErrorBody("cannot_message_self", "You cannot message yourself"));
    }
    if (!deps.dms) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.dm_thread", outcome: "failure", detail: `member ${counterpartUserId}` });
      reportAgentFailure(res, "dmsUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.dmsUnavailable, AGENT_ERROR.dmsUnavailable));
    }
    try {
      const thread = await deps.dms.thread(grant.userId, counterpartUserId);
      if (!thread) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.dm_thread", outcome: "denied", detail: `member ${counterpartUserId}` });
        return noStore(res).status(404).json(agentErrorBody("no_direct_messages_yet", "No direct messages with this member yet"));
      }
      const gate = await deps.dms.referrerGate(grant.userId, counterpartUserId);
      const view: AgentDmThreadResponse = agentDmThreadResponseSchema.parse({
        thread: {
          counterpartUserId: thread.counterpartUserId,
          counterpartLabel: thread.counterpartLabel,
          messages: flagMoneyRequestMessages(thread.messages).map(dmThreadMessageView),
        },
        sendBlock: dmSendBlockFor(gate),
      });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.dm_thread", outcome: "success", detail: `member ${counterpartUserId}, messages ${view.thread.messages.length}` });
      return noStore(res).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.dm_thread", outcome: "failure", detail: `member ${counterpartUserId}` });
      reportAgentFailure(res, "dmsUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.dmsUnavailable, AGENT_ERROR.dmsUnavailable));
    }
  });

  app.post("/api/agent/v1/dms/threads/:userId", dmsLimit, async (req, res) => {
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.dm_send");
    if (!grant) return;
    const counterpartUserId = dmUserIdOf(req.params.userId);
    if (counterpartUserId === null) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.dm_send", outcome: "denied", detail: "invalid member" });
      return noStore(res).status(400).json(agentErrorBody("invalid_member", "Invalid member"));
    }
    if (counterpartUserId === grant.userId) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.dm_send", outcome: "denied", detail: "self" });
      return noStore(res).status(400).json(agentErrorBody("cannot_message_self", "You cannot message yourself"));
    }
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.dm_send", outcome: "denied", detail: AGENT_ERROR.dmsScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.dmsScope, AGENT_ERROR.dmsScope));
    }
    const idempotencyKey = typeof req.get("Idempotency-Key") === "string" ? req.get("Idempotency-Key")!.trim() : "";
    if (!/^[\x21-\x7E]{16,64}$/.test(idempotencyKey)) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.dm_send", outcome: "denied", detail: "invalid idempotency key" });
      return noStore(res).status(428).json(agentErrorBody(AGENT_ERROR_CODE.dmsKey, AGENT_ERROR.dmsKey));
    }
    const body = typeof req.body?.body === "string" ? req.body.body.trim() : "";
    if (!body) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.dm_send", outcome: "denied", detail: "empty message" });
      return noStore(res).status(400).json(agentErrorBody("message_required", "Write a message before sending"));
    }
    if (body.length > 3000) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.dm_send", outcome: "denied", detail: "message too long" });
      return noStore(res).status(400).json(agentErrorBody("message_too_long", "Messages can be up to 3,000 characters"));
    }
    const detail = (replayed: boolean) => `member ${counterpartUserId}, bodyLength ${body.length}, replayed ${replayed}`;
    const unavailable = () => {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.dm_send", outcome: "failure", detail: detail(false) });
      reportAgentFailure(res, "dmsUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.dmsUnavailable, AGENT_ERROR.dmsUnavailable));
    };
    const dms = deps.dms;
    if (!dms) return unavailable();
    try {
      if (!(await dms.recipientExists(counterpartUserId))) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.dm_send", outcome: "denied", detail: `member ${counterpartUserId}` });
        return noStore(res).status(404).json(agentErrorBody("member_not_available", "This member is not available"));
      }
      const refuse = async (refusal: DmSendBlock | DmFollowRequired) => {
        if (isDmRefusalLimited(await dms.recentRefusals(grant.userId))) {
          event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.dm_send", outcome: "denied", detail: `${detail(false)}, ${DM_REFUSAL_LIMITED_REASON}` });
          const retryAt = new Date(nowMs() + DM_REFUSAL_WINDOW_MS);
          setRetryAfter(res, retryAfterSecondsUntil(retryAt.getTime(), nowMs()));
          return noStore(res).status(429).json({ ...agentErrorBody("dm_refusal_limit", DM_REFUSAL_LIMIT_ERROR), retryAt });
        }
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.dm_send", outcome: "denied", detail: `${detail(false)}, ${refusal.reason}` });
        return noStore(res).status(403).json({ ...refusal, code: refusal.reason });
      };
      const gate = await dms.referrerGate(grant.userId, counterpartUserId);
      const block = dmSendBlockFor(gate);
      if (block) return await refuse(block);
      const existing = await dms.threadExists(grant.userId, counterpartUserId);
      if (gate.kind === "not_referrer_pair" && !existing && !(await dms.mutualFollow(grant.userId, counterpartUserId))) return await refuse(DM_FOLLOW_REQUIRED);
      if (deps.countRecentMessagesBySender) {
        const recentCount = await deps.countRecentMessagesBySender(grant.userId, new Date(nowMs() - 60 * 60 * 1000));
        if (recentCount >= 30) {
          setRetryAfter(res, 60);
          event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.dm_send", outcome: "denied", detail: detail(false) });
          return noStore(res).status(429).json(agentErrorBody("message_rate_limited", "You're sending messages too quickly. Try again in a few minutes."));
        }
      }
      const message = await dms.send(grant.userId, counterpartUserId, body, idempotencyKey);
      const replayed = message.replayed === true;
      const view: AgentDmSendResponse = agentDmSendResponseSchema.parse({ message: { id: message.id, replayed } });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.dm_send", outcome: "success", detail: detail(replayed) });
      if (!replayed && isGuardedMoneyRequest(body)) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "chat.money_request_detected", outcome: "success", detail: `bodyLength ${body.length}` });
      }
      return noStore(res).status(replayed ? 200 : 201).json(view);
    } catch (error) {
      if (error instanceof DirectMessageReferrerGateError || error instanceof DirectMessageFollowRequiredError) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.dm_send", outcome: "denied", detail: `${detail(false)}, ${error.block.reason}` });
        return noStore(res).status(403).json({ ...error.block, code: error.block.reason });
      }
      if (error instanceof DirectMessageConflictError || (error instanceof Error && error.name === "DirectMessageConflictError")) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.dm_send", outcome: "denied", detail: detail(false) });
        return noStore(res).status(409).json(agentErrorBody("message_key_conflict", "This message key was already used for different content"));
      }
      if (error instanceof DirectMessageRateLimitError || (error instanceof Error && error.name === "DirectMessageRateLimitError")) {
        const retryAt = error instanceof DirectMessageRateLimitError ? error.retryAt : undefined;
        if (retryAt instanceof Date) setRetryAfter(res, retryAfterSecondsUntil(retryAt.getTime(), nowMs()));
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.dm_send", outcome: "denied", detail: detail(false) });
        return noStore(res).status(429).json({ ...agentErrorBody("message_rate_limited", error instanceof Error ? error.message : "You're sending messages too quickly. Try again later."), ...(retryAt ? { retryAt } : {}) });
      }
      const message = error instanceof Error ? error.message : "";
      if (/not available/i.test(message)) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.dm_send", outcome: "denied", detail: `member ${counterpartUserId}` });
        return noStore(res).status(404).json(agentErrorBody("member_not_available", "This member is not available"));
      }
      return unavailable();
    }
  });

  // ---- AGENT-ACT-follow (D-443 (2), D-6501): the grant owner's own follow graph ----
  // Same follow store the person's /api/users/:userId/follow routes call: the idempotent
  // follow/unfollow writes, target existence check and the six-field state stay single-sourced.
  // Any live grant may read the follow state; following and unfollowing need the `send` scope.
  // The response carries only the person route's counts and booleans, never a follower identity.
  const followLimit = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  const followUserIdOf = (raw: string | undefined): number | null => {
    if (!raw || !/^[1-9]\d{0,9}$/.test(raw)) return null;
    const id = Number(raw);
    return Number.isSafeInteger(id) && id <= 2_147_483_647 ? id : null;
  };
  const followUnavailable = (res: Response) => { reportAgentFailure(res, "followUnavailable"); return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.followUnavailable, AGENT_ERROR.followUnavailable)); }
  const followStateView = (state: FollowSummary): AgentFollowStateView => agentFollowStateSchema.parse({
    followers: state.followers,
    followingCount: state.followingCount,
    isFollowingViewer: state.isFollowingViewer,
    isFollowingTarget: state.isFollowingTarget,
    isMutual: state.isMutual,
    joinedMonthYear: state.joinedMonthYear,
  });
  const followResultView = (following: boolean, state: FollowSummary): AgentFollowResultView => agentFollowResultSchema.parse({
    following,
    ...followStateView(state),
  });

  app.get("/api/agent/v1/users/:userId/follow-state", followLimit, async (req, res) => {
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.follow_state_read");
    if (!grant) return;
    const targetUserId = followUserIdOf(req.params.userId);
    if (targetUserId === null) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.follow_state_read", outcome: "denied", detail: "invalid member" });
      return noStore(res).status(404).json(agentErrorBody("member_not_available", "This member is not available"));
    }
    if (!deps.follow) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.follow_state_read", outcome: "failure", detail: `member ${targetUserId}` });
      return followUnavailable(res);
    }
    try {
      if (!(await deps.follow.userExists(targetUserId))) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.follow_state_read", outcome: "denied", detail: `member ${targetUserId}` });
        return noStore(res).status(404).json(agentErrorBody("member_not_available", "This member is not available"));
      }
      const state = await deps.follow.state(grant.userId, targetUserId);
      const view = followStateView(state);
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.follow_state_read", outcome: "success", detail: `member ${targetUserId}` });
      return noStore(res).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.follow_state_read", outcome: "failure", detail: `member ${targetUserId}` });
      return followUnavailable(res);
    }
  });

  app.post("/api/agent/v1/users/:userId/follow", followLimit, async (req, res) => {
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.follow_created");
    if (!grant) return;
    const targetUserId = followUserIdOf(req.params.userId);
    if (targetUserId === null) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.follow_created", outcome: "denied", detail: "invalid member" });
      return noStore(res).status(400).json(agentErrorBody("invalid_member", "Invalid member"));
    }
    if (targetUserId === grant.userId) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.follow_created", outcome: "denied", detail: "self" });
      return noStore(res).status(400).json(agentErrorBody("cannot_follow_self", "You cannot follow yourself"));
    }
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.follow_created", outcome: "denied", detail: AGENT_ERROR.followScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.followScope, AGENT_ERROR.followScope));
    }
    if (!deps.follow) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.follow_created", outcome: "failure", detail: `member ${targetUserId}` });
      return followUnavailable(res);
    }
    try {
      if (!(await deps.follow.userExists(targetUserId))) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.follow_created", outcome: "denied", detail: `member ${targetUserId}` });
        return noStore(res).status(404).json(agentErrorBody("member_not_available", "This member is not available"));
      }
      await deps.follow.follow(grant.userId, targetUserId);
      const state = await deps.follow.state(grant.userId, targetUserId);
      const view = followResultView(true, state);
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.follow_created", outcome: "success", detail: `member ${targetUserId}` });
      return noStore(res).status(201).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.follow_created", outcome: "failure", detail: `member ${targetUserId}` });
      return followUnavailable(res);
    }
  });

  app.delete("/api/agent/v1/users/:userId/follow", followLimit, async (req, res) => {
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.follow_removed");
    if (!grant) return;
    const targetUserId = followUserIdOf(req.params.userId);
    if (targetUserId === null) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.follow_removed", outcome: "denied", detail: "invalid member" });
      return noStore(res).status(400).json(agentErrorBody("invalid_member", "Invalid member"));
    }
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.follow_removed", outcome: "denied", detail: AGENT_ERROR.followScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.followScope, AGENT_ERROR.followScope));
    }
    if (!deps.follow) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.follow_removed", outcome: "failure", detail: `member ${targetUserId}` });
      return followUnavailable(res);
    }
    try {
      await deps.follow.unfollow(grant.userId, targetUserId);
      const state = await deps.follow.state(grant.userId, targetUserId);
      const view = followResultView(false, state);
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.follow_removed", outcome: "success", detail: `member ${targetUserId}` });
      return noStore(res).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.follow_removed", outcome: "failure", detail: `member ${targetUserId}` });
      return followUnavailable(res);
    }
  });

  // ---- AGENT-ACT-alert-channels (D-443 (2), D-869): the grant owner's own Slack/Teams alert channel ----
  // Same alert-channels store, webhook validators, one-destination-per-person, destination-taken
  // and masked-hint rules as the person's own Settings -> Notifications routes. Any live grant may
  // read the masked status; connecting or disconnecting needs the `send` scope. The stored webhook
  // URL is never returned or audited; the audit detail names only the channel.
  const alertChannelLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  const alertChannelsOn = () => (deps.alertChannels?.enabled ? deps.alertChannels.enabled() : ALERTS_CHANNELS_ENABLED);
  const alertChannelDestinationView = (destination: AlertChannelDestination | null): AlertChannelDestination | null => destination
    ? { channel: destination.channel, status: destination.status, hint: destination.hint }
    : null;
  const alertChannelFieldMessage = (error: z.ZodError, fallback: string): string => {
    const message = error.issues[0]?.message ?? "";
    if (!message || /^(Invalid input|Too small|Too big|Invalid string|Unrecognized key)/i.test(message)) return fallback;
    return message;
  };
  const alertChannelError = (res: Response, error: unknown, fallback: string) => {
    if (error instanceof AlertChannelsStoreError) return noStore(res).status(error.status).json(agentErrorBody(error.code, error.message));
    reportAgentFailure(res, "unavailable");
    return noStore(res).status(503).json(agentErrorBody("alert_channel_unavailable", fallback));
  };

  app.get("/api/agent/v1/alert-channels", alertChannelLimit, async (req, res) => {
    if (!deps.enabled() || !alertChannelsOn()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.alert_channel_status");
    if (!grant) return;
    if (!deps.alertChannels) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.alert_channel_status", outcome: "failure" });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("alert_channel_unavailable", "Your alert channel is unavailable right now. Try again in a moment."));
    }
    try {
      const status = await deps.alertChannels.status(grant.userId);
      const view = alertChannelStatusResponseSchema.parse({ destination: alertChannelDestinationView(status.destination) });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.alert_channel_status", outcome: "success" });
      return noStore(res).json(view);
    } catch (error) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.alert_channel_status", outcome: "failure" });
      return alertChannelError(res, error, "Your alert channel is unavailable right now. Try again in a moment.");
    }
  });

  const connectAlertChannel = (channel: "slack" | "teams") => async (req: Request, res: Response) => {
    if (!deps.enabled() || !alertChannelsOn()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.alert_channel_connect");
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.alert_channel_connect", outcome: "denied", detail: channel });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.alertChannelScope, AGENT_ERROR.alertChannelScope));
    }
    const parsed = (channel === "slack" ? slackChannelPutInputSchema : teamsChannelPutInputSchema).safeParse(req.body);
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.alert_channel_connect", outcome: "denied", detail: channel });
      return noStore(res).status(400).json(agentErrorBody("invalid_alert_channel", alertChannelFieldMessage(parsed.error, channel === "slack"
          ? "Paste a Slack incoming webhook URL that starts with https://hooks.slack.com/."
          : "Paste a Microsoft Teams webhook URL from webhook.office.com or logic.azure.com.")));
    }
    const unavailableMessage = channel === "slack"
      ? "We could not connect Slack alerts right now. Try again."
      : "We could not connect Microsoft Teams alerts right now. Try again.";
    if (!deps.alertChannels) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.alert_channel_connect", outcome: "failure", detail: channel });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("alert_channel_unavailable", unavailableMessage));
    }
    try {
      const saved = await deps.alertChannels.connect(grant.userId, channel, parsed.data);
      const destination = alertChannelDestinationView(saved.destination);
      if (!destination) throw new Error("Alert channel destination missing");
      const view = alertChannelMutationResponseSchema.parse({ destination });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.alert_channel_connect", outcome: "success", detail: channel });
      return noStore(res).json(view);
    } catch (error) {
      const denied = error instanceof AlertChannelsStoreError && error.status < 500;
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.alert_channel_connect", outcome: denied ? "denied" : "failure", detail: channel });
      return alertChannelError(res, error, unavailableMessage);
    }
  };
  app.put("/api/agent/v1/alert-channels/slack", alertChannelLimit, connectAlertChannel("slack"));
  app.put("/api/agent/v1/alert-channels/teams", alertChannelLimit, connectAlertChannel("teams"));

  app.delete("/api/agent/v1/alert-channels", alertChannelLimit, async (req, res) => {
    if (!deps.enabled() || !alertChannelsOn()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.alert_channel_disconnect");
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.alert_channel_disconnect", outcome: "denied" });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.alertChannelScope, AGENT_ERROR.alertChannelScope));
    }
    if (!deps.alertChannels) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.alert_channel_disconnect", outcome: "failure" });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("alert_channel_disconnect_failed", "We could not disconnect your alert channel right now. Try again."));
    }
    try {
      const status = await deps.alertChannels.disconnect(grant.userId);
      const view = alertChannelStatusResponseSchema.parse({ destination: alertChannelDestinationView(status.destination) });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.alert_channel_disconnect", outcome: "success" });
      return noStore(res).json(view);
    } catch (error) {
      const denied = error instanceof AlertChannelsStoreError && error.status < 500;
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.alert_channel_disconnect", outcome: denied ? "denied" : "failure" });
      return alertChannelError(res, error, "We could not disconnect your alert channel right now. Try again.");
    }
  });

  // ---- AGENT-ACT-company-suggestions (D-443 (2), D-874): the person's own company suggestions ----
  // Same company-suggestions store, validation, repeat replay and three-a-day cap as the person's
  // own /suggest-company form. Any live grant lists the grant owner's own suggestions; suggesting a
  // company needs the existing `send` scope. Audit detail names only the suggestion id and
  // `alreadyRecorded` — never the company name, website or job function.
  const companySuggestionLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  const COMPANY_SUGGESTION_ROLE_MESSAGE = "Choose whether you are looking to join or already work there";
  const COMPANY_SUGGESTION_FALLBACK = "Check the details and try again";
  const COMPANY_SUGGESTION_MESSAGES = {
    list: "We could not load your suggestions. Try again in a moment.",
    create: "We could not save this suggestion. Try again in a moment.",
  };
  const COMPANY_SUGGESTION_STORE_MESSAGES = new Set([
    "Name the company you want to see",
    "Company websites must start with http:// or https://",
    "Choose a work function from the list",
    "You can suggest up to 3 companies a day",
  ]);
  const companySuggestionInputMessage = (error: z.ZodError): string => {
    const field = error.issues[0]?.path[0];
    if (field === "companyName") return "Name the company you want to see";
    if (field === "website") return "Company websites must start with http:// or https://";
    if (field === "role") return COMPANY_SUGGESTION_ROLE_MESSAGE;
    if (field === "jobFunction") return "Choose a work function from the list";
    return COMPANY_SUGGESTION_FALLBACK;
  };
  const companySuggestionView = (row: {
    id: number;
    companyName: string;
    jobFunction: string | null;
    status: string;
    createdAt: Date | string;
  }): AgentCompanySuggestion => agentCompanySuggestionSchema.parse({
    id: row.id,
    companyName: row.companyName,
    jobFunction: parseJobFunction(row.jobFunction),
    status: row.status,
    createdAt: isoOf(row.createdAt),
  });

  app.get("/api/agent/v1/company-suggestions", companySuggestionLimit, async (req, res) => {
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.company_suggestions_list");
    if (!grant) return;
    if (!deps.companySuggestions) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.company_suggestions_list", outcome: "failure" });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("company_suggestions_unavailable", COMPANY_SUGGESTION_MESSAGES.list));
    }
    try {
      const rows = await deps.companySuggestions.list(grant.userId);
      const view = agentCompanySuggestionsResponseSchema.parse({ suggestions: rows.map(companySuggestionView) });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.company_suggestions_list", outcome: "success" });
      return noStore(res).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.company_suggestions_list", outcome: "failure" });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("company_suggestions_unavailable", COMPANY_SUGGESTION_MESSAGES.list));
    }
  });

  app.post("/api/agent/v1/company-suggestions", companySuggestionLimit, async (req, res) => {
    const action = "agent.company_suggestion_create";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: AGENT_ERROR.companySuggestionScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.companySuggestionScope, AGENT_ERROR.companySuggestionScope));
    }
    const parsed = agentCompanySuggestionInputSchema.safeParse(req.body);
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid input" });
      return noStore(res).status(400).json(agentErrorBody("invalid_company_suggestion", companySuggestionInputMessage(parsed.error)));
    }
    if (!deps.companySuggestions) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("company_suggestion_create_unavailable", COMPANY_SUGGESTION_MESSAGES.create));
    }
    try {
      const created = await deps.companySuggestions.create(grant.userId, parsed.data);
      const view = agentCompanySuggestionCreateResponseSchema.parse({
        suggestion: {
          id: created.id,
          companyName: created.companyName,
          jobFunction: parseJobFunction(created.jobFunction),
          alreadyRecorded: created.alreadyRecorded,
        },
      });
      event({
        userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success",
        detail: `suggestion ${view.suggestion.id} alreadyRecorded ${view.suggestion.alreadyRecorded}`,
      });
      return noStore(res).status(201).json(view);
    } catch (error) {
      if (error instanceof Error && COMPANY_SUGGESTION_STORE_MESSAGES.has(error.message)) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "rejected" });
        return noStore(res).status(400).json(agentErrorBody("invalid_company_suggestion", error.message));
      }
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("company_suggestion_create_unavailable", COMPANY_SUGGESTION_MESSAGES.create));
    }
  });

  // ---- AGENT-ACT-company-referral-demand (D-443 (2), D-900000000): the person's own "Refer me here" wish ----
  // Same idempotent company-wish store, strict input, display-name rule and promise sentence as the
  // person's own POST /api/company-referral-demand route, always on the grant owner's user id; saving
  // needs the `send` scope. One audit event records only `alreadySaved` (or "invalid input"), never the
  // company name, slug or role link.
  const companyReferralDemandLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  const COMPANY_REFERRAL_DEMAND_UNAVAILABLE = "We could not save that right now. Please try again.";
  app.post("/api/agent/v1/company-referral-demand", companyReferralDemandLimit, async (req, res) => {
    const action = "agent.company_referral_demand_saved";
    if (!deps.enabled()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: AGENT_ERROR.companyReferralDemandScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.companyReferralDemandScope, AGENT_ERROR.companyReferralDemandScope));
    }
    const parsed = agentCompanyReferralDemandInputSchema.safeParse(req.body);
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid input" });
      return noStore(res).status(400).json(agentErrorBody("company_required", "Pick a company first."));
    }
    if (!deps.companyReferralDemand) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("company_referral_demand_unavailable", COMPANY_REFERRAL_DEMAND_UNAVAILABLE));
    }
    try {
      const companyName = companyReferralDemandDisplayName(parsed.data.companySlug, parsed.data.companyName);
      const { alreadySaved } = await deps.companyReferralDemand.record(grant.userId, {
        companySlug: parsed.data.companySlug,
        companyName,
        roleUrl: parsed.data.roleUrl,
      });
      const view = companyReferralDemandResponseSchema.parse({
        companySlug: parsed.data.companySlug,
        alreadySaved,
        message: companyReferralDemandMessage(companyName),
      });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success", detail: `alreadySaved ${alreadySaved}` });
      return noStore(res).status(200).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("company_referral_demand_unavailable", COMPANY_REFERRAL_DEMAND_UNAVAILABLE));
    }
  });

  // ---- AGENT-ACT-company-claim (D-443 (2), D-1032): the person's own company claim and dashboard ----
  // Same company-claim store, validation, caps, 10-minute single-use token and aggregate-only
  // dashboard projection as the person's own /api/company-claim/* routes. Sending and confirming
  // need the `send` scope; reading the claimed aggregate dashboard takes any live grant. Audit
  // detail never includes the email, token, domain or slug.
  const companyClaimLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  const companyClaimFlagOn = () => (deps.companyClaim ? deps.companyClaim.enabled() : true);
  const COMPANY_CLAIM_DETAIL_MESSAGE = "Check the verification details and try again";
  const companyClaimEmailBody = z.object({ email: z.string().email().max(320) }).strict();
  const companyClaimTokenBody = z.object({ token: z.string().regex(/^[a-f0-9]{64}$/) }).strict();
  const companyClaimSlugSchema = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(100);
  const companyClaimUnavailable = (res: Response) => { reportAgentFailure(res, "companyClaimUnavailable"); return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.companyClaimUnavailable, AGENT_ERROR.companyClaimUnavailable)); }

  app.post("/api/agent/v1/company-claim/send", companyClaimLimit, async (req, res) => {
    const action = "agent.company_claim_send";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    if (!companyClaimFlagOn()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: AGENT_ERROR.companyClaimScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.companyClaimScope, AGENT_ERROR.companyClaimScope));
    }
    const parsed = companyClaimEmailBody.safeParse(req.body);
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid input" });
      return noStore(res).status(400).json(agentErrorBody("invalid_company_claim", COMPANY_CLAIM_DETAIL_MESSAGE));
    }
    if (!deps.companyClaim) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      return companyClaimUnavailable(res);
    }
    try {
      const result = await deps.companyClaim.send(grant.userId, parsed.data.email);
      const view = agentCompanyClaimSendResponseSchema.parse(result);
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(view);
    } catch (error) {
      if (error instanceof CompanyClaimError) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: error.status >= 500 ? "failure" : "denied" });
        return noStore(res).status(error.status).json(agentErrorBody(error.status >= 500 ? "company_claim_unavailable" : "company_claim_refused", error.message));
      }
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      return companyClaimUnavailable(res);
    }
  });

  app.post("/api/agent/v1/company-claim/confirm", companyClaimLimit, async (req, res) => {
    const action = "agent.company_claim_confirm";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    if (!companyClaimFlagOn()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: AGENT_ERROR.companyClaimScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.companyClaimScope, AGENT_ERROR.companyClaimScope));
    }
    const parsed = companyClaimTokenBody.safeParse(req.body);
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid input" });
      return noStore(res).status(400).json(agentErrorBody("invalid_company_claim", COMPANY_CLAIM_DETAIL_MESSAGE));
    }
    if (!deps.companyClaim) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      return companyClaimUnavailable(res);
    }
    try {
      const result = await deps.companyClaim.confirm(grant.userId, parsed.data.token);
      const view = agentCompanyClaimConfirmResponseSchema.parse(result);
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(view);
    } catch (error) {
      if (error instanceof CompanyClaimError) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: error.status >= 500 ? "failure" : "denied" });
        return noStore(res).status(error.status).json(agentErrorBody(error.status >= 500 ? "company_claim_unavailable" : "company_claim_refused", error.message));
      }
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      return companyClaimUnavailable(res);
    }
  });

  app.get("/api/agent/v1/company-claim/dashboard/:slug", companyClaimLimit, async (req, res) => {
    const action = "agent.company_claim_dashboard_read";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    if (!companyClaimFlagOn()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    const parsed = companyClaimSlugSchema.safeParse(req.params.slug ?? "");
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid input" });
      return noStore(res).status(400).json(agentErrorBody("invalid_company_claim", COMPANY_CLAIM_DETAIL_MESSAGE));
    }
    if (!deps.companyClaim) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      return companyClaimUnavailable(res);
    }
    try {
      const result = await deps.companyClaim.dashboard(grant.userId, parsed.data);
      const view = agentCompanyClaimDashboardSchema.parse(result);
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(view);
    } catch (error) {
      if (error instanceof CompanyClaimError) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: error.status >= 500 ? "failure" : "denied" });
        return noStore(res).status(error.status).json(agentErrorBody(error.status >= 500 ? "company_claim_unavailable" : "company_claim_refused", error.message));
      }
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      return companyClaimUnavailable(res);
    }
  });

  // ---- AGENT-ACT-personal-invite (D-443 (2), D-983): the grant owner's own personal invite link ----
  // Same idempotent get-or-create store the person's /api/personal-invites/me route uses: the code
  // is the grant owner's own shareable link (`https://skipwait.me/start?invite=<inviteCode>`), any
  // live grant may read it, and nothing is sent, spent or changed beyond the same one-time code row
  // opening /share creates. The audit detail never records the invite code.
  const personalInviteLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });

  app.get("/api/agent/v1/personal-invite", personalInviteLimit, async (req, res) => {
    const action = "agent.personal_invite_read";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!deps.personalInvite) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "personalInviteUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.personalInviteUnavailable, AGENT_ERROR.personalInviteUnavailable));
    }
    try {
      const invite = await deps.personalInvite.getOrCreate(grant.userId);
      const view = agentPersonalInviteResponseSchema.parse({ invite: { inviteCode: invite.inviteCode } });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "personalInviteUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.personalInviteUnavailable, AGENT_ERROR.personalInviteUnavailable));
    }
  });

  // D-443 (2), D-1580 (AGENT-ACT-personal-invite-claim): claiming an invite code shared with the
  // grant owner uses the same claimPersonalReferralInvite store, verified-email rule and reward
  // result as the person's POST /api/personal-invites/claim. Claiming needs the existing `send`
  // scope; the audit event names only the outcome and the store's own reason — never the code,
  // the inviter's id, the email or a token value.
  const personalInviteClaimLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });

  app.post("/api/agent/v1/personal-invite/claim", personalInviteClaimLimit, async (req, res) => {
    const action = "agent.personal_invite_claimed";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: AGENT_ERROR.personalInviteClaimScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.personalInviteClaimScope, AGENT_ERROR.personalInviteClaimScope));
    }
    const parsed = agentPersonalInviteClaimInputSchema.safeParse(req.body);
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid input" });
      return noStore(res).status(400).json(agentErrorBody(AGENT_ERROR_CODE.personalInviteClaimCode, AGENT_ERROR.personalInviteClaimCode));
    }
    const inviteDep = deps.personalInvite;
    const claimInvite = inviteDep?.claim;
    const readVerifiedEmail = inviteDep?.verifiedEmail;
    if (!claimInvite || !readVerifiedEmail) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "personalInviteUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.personalInviteUnavailable, AGENT_ERROR.personalInviteUnavailable));
    }
    try {
      const verifiedEmail = (await readVerifiedEmail(grant.userId))?.trim().toLowerCase() ?? "";
      if (!verifiedEmail) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: AGENT_ERROR.personalInviteClaimVerify });
        return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.personalInviteClaimVerify, AGENT_ERROR.personalInviteClaimVerify));
      }
      const reward = await claimInvite(grant.userId, { inviteCode: parsed.data.inviteCode, verifiedEmail });
      const view = agentPersonalInviteClaimResponseSchema.parse({ reward });
      event({
        userId: grant.userId, grantId: grant.id, agentName: grant.name, action,
        outcome: view.reward.rewarded ? "success" : "denied",
        detail: view.reward.rewarded ? "rewarded true" : `rewarded false ${view.reward.reason ?? "unknown"}`,
      });
      return noStore(res).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "personalInviteUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.personalInviteUnavailable, AGENT_ERROR.personalInviteUnavailable));
    }
  });

  // ---- AGENT-ACT-company-bonus-report (D-443 (2), D-978): the grant owner's own bonus-figure reports ----
  // Same referral-bonus report store, `bonusReportInputSchema`, company-slug rule, unknown/hidden
  // 404 and five-a-day cap as the person's own POST /api/company-bonuses/:slug/reports. Reporting
  // needs the existing `send` scope. The audit detail names only the outcome — never the note, the
  // suggested source link or the company name.
  const companyBonusReportLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  const companyBonusReportsOn = () => (deps.companyBonusReports?.enabled ? deps.companyBonusReports.enabled() : bonusPagesEnabled());
  const COMPANY_BONUS_REPORT_UNAVAILABLE = "We could not record the report";

  app.post("/api/agent/v1/company-bonuses/:slug/reports", companyBonusReportLimit, async (req, res) => {
    const action = "agent.company_bonus_report_create";
    if (!deps.enabled() || !companyBonusReportsOn()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: AGENT_ERROR.companyBonusReportScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.companyBonusReportScope, AGENT_ERROR.companyBonusReportScope));
    }
    const parsed = bonusReportInputSchema.safeParse(req.body);
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid input" });
      return noStore(res).status(400).json(agentErrorBody("invalid_report", "Check the report and try again"));
    }
    const slug = req.params.slug ?? "";
    if (!COMPANY_SLUG_PATTERN.test(slug)) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid slug" });
      return noStore(res).status(400).json(agentErrorBody("invalid_company_link", "Invalid company link"));
    }
    if (!deps.companyBonusReports) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("company_bonus_report_unavailable", COMPANY_BONUS_REPORT_UNAVAILABLE));
    }
    try {
      const outcome = await deps.companyBonusReports.report(grant.userId, slug, parsed.data);
      if (outcome === "not_found") {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "not_found" });
        return noStore(res).status(404).json(agentErrorBody("door_not_found", "This door doesn't lead anywhere"));
      }
      if (outcome === "limited") {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "limited" });
        return noStore(res).status(429).json(agentErrorBody("bonus_report_limit", BONUS_REPORT_LIMIT_MESSAGE));
      }
      const view: AgentCompanyBonusReportResponse = agentCompanyBonusReportResponseSchema.parse({ ok: true });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success", detail: "created" });
      return noStore(res).status(201).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("company_bonus_report_unavailable", COMPANY_BONUS_REPORT_UNAVAILABLE));
    }
  });

  // ---- AGENT-ACT-feedback (D-443 (2), D-981): the grant owner's own product feedback ----
  // Same feedback store, strict submission schema, 20-per-day cap, verified-account vs anonymous
  // choice and idempotent clientRequestId replay as the person's own Give Feedback modal. Sending
  // needs the existing `send` scope. The audit detail names only the public reference (submit) and
  // never the description, steps, diagnostics, contact email or screenshot.
  const feedbackLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  const feedbackOn = () => (deps.feedback?.enabled ? deps.feedback.enabled() : GIVE_FEEDBACK_ENABLED);
  const FEEDBACK_STORE_STATUS: Readonly<Record<string, number>> = {
    invalid_submission: 400, identity_required: 401, account_unavailable: 403,
    conflict: 409, rate_limited: 429, invalid_screenshot: 400, storage_unavailable: 503,
  };
  const FEEDBACK_STORE_ERROR: Readonly<Record<string, string>> = {
    invalid_submission: "Check your feedback and try again.",
    identity_required: "Sign in with a verified email to send feedback as your account, or untick that option.",
    account_unavailable: "Your account is not available for feedback right now.",
    conflict: "That feedback request was already used for different content. Start a new submission.",
    rate_limited: "You have sent a lot of feedback today. Try again later.",
    invalid_screenshot: "That screenshot could not be used. Remove it and submit again.",
    storage_unavailable: "Feedback is unavailable right now. Please try again.",
  };
  const FEEDBACK_UNAVAILABLE = "Feedback is unavailable right now. Please try again.";
  const FEEDBACK_SCREENSHOT_UNAVAILABLE = "Screenshot upload is temporarily unavailable. Remove the screenshot to submit now, or try again later.";
  const FEEDBACK_SCREENSHOT_BAD = "That screenshot could not be verified as a PNG, JPEG, or WebP image.";
  const FEEDBACK_SCREENSHOT_SIZE = "Upload a PNG, JPEG or WebP screenshot up to 5 MB.";
  const FEEDBACK_SCREENSHOT_NO_REQUEST = "Start a feedback submission before uploading a screenshot.";
  const FEEDBACK_SCREENSHOT_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);
  const FEEDBACK_SCREENSHOT_MAX_BYTES = 5_242_880;
  const feedbackStoreFailure = (res: Response, error: unknown, action: string, grant: GrantRow): void => {
    if (error instanceof FeedbackStoreError) {
      if (error.code === "rate_limited") setRetryAfter(res, 60);
      const status = FEEDBACK_STORE_STATUS[error.code] ?? 503;
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: status < 500 ? "denied" : "failure", detail: error.code });
      noStore(res).status(status).json(agentErrorBody(error.code, FEEDBACK_STORE_ERROR[error.code] ?? FEEDBACK_UNAVAILABLE));
      return;
    }
    if (error instanceof FeedbackSessionError) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure", detail: error.code });
      noStore(res).status(error.status).json(agentErrorBody("feedback_unavailable", FEEDBACK_UNAVAILABLE));
      return;
    }
    event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
    reportAgentFailure(res, "unavailable");
    noStore(res).status(503).json(agentErrorBody("feedback_unavailable", FEEDBACK_UNAVAILABLE));
  };

  app.post("/api/agent/v1/feedback", feedbackLimit, async (req, res) => {
    const action = "agent.feedback_submit";
    if (!deps.enabled() || !feedbackOn()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: AGENT_ERROR.feedbackScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.feedbackScope, AGENT_ERROR.feedbackScope));
    }
    const parsed = feedbackSubmissionSchema.safeParse(req.body);
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid input" });
      return noStore(res).status(400).json(agentErrorBody("invalid_feedback", parsed.error.issues[0]?.message ?? "Check your feedback and try again."));
    }
    if (parsed.data.contactEmail != null) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid input" });
      return noStore(res).status(400).json(agentErrorBody("contact_from_session", "Account contact comes from the verified session"));
    }
    if (!deps.feedback) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("feedback_unavailable", FEEDBACK_UNAVAILABLE));
    }
    try {
      const account = await deps.feedback.account(grant.userId);
      const actor = agentFeedbackActor(grant.id, parsed.data.clientRequestId, account);
      const result = await deps.feedback.submit(parsed.data, actor, new Date(nowMs()));
      const view = feedbackSubmissionResultSchema.parse(result);
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success", detail: `feedback ${view.publicRef}` });
      return noStore(res).status(201).json(view);
    } catch (error) {
      feedbackStoreFailure(res, error, action, grant);
    }
  });

  const feedbackScreenshotGate = (_req: Request, res: Response, next: NextFunction) => {
    if (!deps.enabled() || !feedbackOn()) { noStore(res).status(404).json(agentErrorBody("not_found", "Not found")); return; }
    next();
  };
  app.post("/api/agent/v1/feedback/screenshot", feedbackScreenshotGate, feedbackLimit, express.raw({ type: () => true, limit: FEEDBACK_SCREENSHOT_MAX_BYTES }), (error: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (error) { noStore(res).status(413).json(agentErrorBody("feedback_screenshot_size", FEEDBACK_SCREENSHOT_SIZE)); return; }
    next();
  }, async (req: Request, res: Response) => {
    const action = "agent.feedback_screenshot";
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: AGENT_ERROR.feedbackScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.feedbackScope, AGENT_ERROR.feedbackScope));
    }
    const rawRequestId = req.headers["x-feedback-request-id"];
    const rawSendAsUser = req.headers["x-feedback-send-as-user"];
    const requestId = feedbackScreenshotUploadRequestSchema.shape.clientRequestId.safeParse(typeof rawRequestId === "string" ? rawRequestId : "");
    const sendAsUser = (typeof rawSendAsUser === "string" ? rawSendAsUser : "") === "true";
    if (!requestId.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid request id" });
      return noStore(res).status(400).json(agentErrorBody("feedback_screenshot_request_required", FEEDBACK_SCREENSHOT_NO_REQUEST));
    }
    const metaParsed = feedbackScreenshotUploadRequestSchema.safeParse({ clientRequestId: requestId.data, sendAsUser });
    if (!metaParsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid input" });
      return noStore(res).status(400).json(agentErrorBody("invalid_screenshot_upload", "Check the screenshot upload details and try again."));
    }
    const rawContentType = req.headers["content-type"];
    const contentType = (typeof rawContentType === "string" ? rawContentType : "").split(";")[0]?.trim().toLowerCase() ?? "";
    const rawBody = req.body;
    if (!FEEDBACK_SCREENSHOT_TYPES.has(contentType) || Array.isArray(rawBody) || typeof rawBody === "string" || !Buffer.isBuffer(rawBody) || rawBody.length === 0 || rawBody.length > FEEDBACK_SCREENSHOT_MAX_BYTES) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid screenshot" });
      return noStore(res).status(413).json(agentErrorBody("feedback_screenshot_size", FEEDBACK_SCREENSHOT_SIZE));
    }
    const bytes = new Uint8Array(rawBody);
    const validation = validateFeedbackScreenshot(bytes, contentType);
    if (!validation.ok) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid screenshot" });
      return noStore(res).status(400).json(agentErrorBody("feedback_screenshot_invalid", FEEDBACK_SCREENSHOT_BAD));
    }
    if (!deps.feedback?.screenshots) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("feedback_screenshot_unavailable", FEEDBACK_SCREENSHOT_UNAVAILABLE));
    }
    try {
      const account = await deps.feedback.account(grant.userId);
      const actor = agentFeedbackActor(grant.id, metaParsed.data.clientRequestId, account);
      const result = await deps.feedback.screenshots.upload(metaParsed.data, bytes, contentType, actor, new Date(nowMs()));
      if (!result.ok) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: result.status < 500 ? "denied" : "failure", detail: `upload ${result.status}` });
        return noStore(res).status(result.status).json(agentErrorBody("feedback_screenshot_upload_failed", result.error));
      }
      const view = feedbackScreenshotUploadResultSchema.parse({ uploadId: result.uploadId });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).status(201).json(view);
    } catch (error) {
      feedbackStoreFailure(res, error, action, grant);
    }
  });

  // ---- AGENT-ACT-referral-proof (D-443 (2), D-889): the grant owner's own referral proof links ----
  // Same referral-proof store, two-sided consent, 90-day expiry, one-live-link, idempotent replay
  // and immediate-revoke rules as the person's own /referral-proof page. Any live grant may read
  // the grant owner's own seeker-side proof list; creating, consenting or revoking needs the `send`
  // scope. The agent acts only on the grant owner's own seeker-side items (the referrer's own
  // consent stays in the referrer's own signed-in session, D-030). The token and URL are never
  // audited; the audit detail names only the request id or link id.
  const referralProofLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  const referralProofFail = (res: Response, status: number, error: ReferralProofError["error"]) =>
    noStore(res).status(status).json({ ...referralProofErrorSchema.parse({ error }), code: error });
  const referralProofError = (res: Response, error: unknown) => {
    if (error instanceof ReferralProofStoreError) {
      const body = referralProofErrorSchema.parse(error.response);
      return noStore(res).status(error.status).json({ ...body, code: body.error });
    }
    reportAgentFailure(res, "unavailable");
    const body = referralProofErrorSchema.parse({ error: "temporarily_unavailable" });
    return noStore(res).status(503).json({ ...body, code: body.error });
  };
  const referralProofLinkId = (value: string | undefined): number | null => {
    if (!value || !/^[1-9]\d{0,9}$/.test(value)) return null;
    const id = Number(value);
    return Number.isSafeInteger(id) && id <= 2_147_483_647 ? id : null;
  };
  /** The grant owner's own seeker-side item from the same list store; a referrer-side or other person's item is invisible. */
  const seekerProofItem = async (grant: GrantRow, match: (item: ReferralProofListResponse["items"][number]) => boolean) => {
    const listing = await deps.referralProof!.list({ userId: grant.userId });
    return listing.items.find(item => item.yourRole === "seeker" && match(item)) ?? null;
  };

  app.get("/api/agent/v1/referral-proof", referralProofLimit, async (req, res) => {
    if (!deps.enabled()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.referral_proof_list");
    if (!grant) return;
    if (!deps.referralProof) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.referral_proof_list", outcome: "failure" });
      return referralProofFail(res, 503, "temporarily_unavailable");
    }
    try {
      const listing = await deps.referralProof.list({ userId: grant.userId });
      const view = referralProofListResponseSchema.parse({ items: listing.items.filter(item => item.yourRole === "seeker") });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.referral_proof_list", outcome: "success" });
      return noStore(res).json(view);
    } catch (error) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.referral_proof_list", outcome: "failure" });
      return referralProofError(res, error);
    }
  });

  app.post("/api/agent/v1/referral-proof", referralProofLimit, async (req, res) => {
    if (!deps.enabled()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.referral_proof_create");
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.referral_proof_create", outcome: "denied", detail: AGENT_ERROR.referralProofScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.referralProofScope, AGENT_ERROR.referralProofScope));
    }
    const parsed = referralProofCreateInputSchema.safeParse(req.body === undefined ? {} : req.body);
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.referral_proof_create", outcome: "denied", detail: "invalid input" });
      return referralProofFail(res, 400, "invalid_input");
    }
    const { requestId, operationId } = parsed.data;
    const detail = `request ${requestId}`;
    if (!deps.referralProof) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.referral_proof_create", outcome: "failure", detail });
      return referralProofFail(res, 503, "temporarily_unavailable");
    }
    try {
      const item = await seekerProofItem(grant, candidate => candidate.requestId === requestId);
      if (!item) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.referral_proof_create", outcome: "denied", detail });
        return referralProofFail(res, 404, "not_available");
      }
      const result = await deps.referralProof.create({ userId: grant.userId, requestId, operationId });
      const view = referralProofCreateResponseSchema.parse(result);
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.referral_proof_create", outcome: "success", detail: `${detail} ${view.state}` });
      return noStore(res).status(view.state === "created" ? 201 : 200).json(view);
    } catch (error) {
      const denied = error instanceof ReferralProofStoreError && error.status < 500;
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.referral_proof_create", outcome: denied ? "denied" : "failure", detail });
      return referralProofError(res, error);
    }
  });

  const referralProofAction = (action: "consent" | "revoke") => async (req: Request, res: Response) => {
    const actionName = action === "consent" ? "agent.referral_proof_consent" : "agent.referral_proof_revoke";
    if (!deps.enabled()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, actionName);
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: actionName, outcome: "denied", detail: AGENT_ERROR.referralProofScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.referralProofScope, AGENT_ERROR.referralProofScope));
    }
    const linkId = referralProofLinkId(req.params.id);
    if (linkId === null) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: actionName, outcome: "denied", detail: "invalid link id" });
      return referralProofFail(res, 404, "not_available");
    }
    const parsed = (action === "consent" ? referralProofConsentInputSchema : referralProofRevokeInputSchema).safeParse(req.body === undefined ? {} : req.body);
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: actionName, outcome: "denied", detail: `link ${linkId} invalid input` });
      return referralProofFail(res, 400, "invalid_input");
    }
    const detail = `link ${linkId}`;
    if (!deps.referralProof) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: actionName, outcome: "failure", detail });
      return referralProofFail(res, 503, "temporarily_unavailable");
    }
    try {
      const item = await seekerProofItem(grant, candidate => candidate.link?.id === linkId);
      if (!item) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: actionName, outcome: "denied", detail });
        return referralProofFail(res, 404, "not_available");
      }
      if (action === "consent") {
        const result = await deps.referralProof.consent({ userId: grant.userId, linkId });
        const view = referralProofConsentResponseSchema.parse(result);
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: actionName, outcome: "success", detail });
        return noStore(res).json(view);
      }
      const result = await deps.referralProof.revoke({ userId: grant.userId, linkId });
      const view = referralProofRevokeResponseSchema.parse(result);
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: actionName, outcome: "success", detail });
      return noStore(res).json(view);
    } catch (error) {
      const denied = error instanceof ReferralProofStoreError && error.status < 500;
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: actionName, outcome: denied ? "denied" : "failure", detail });
      return referralProofError(res, error);
    }
  };
  app.post("/api/agent/v1/referral-proof/:id/consent", referralProofLimit, referralProofAction("consent"));
  app.post("/api/agent/v1/referral-proof/:id/revoke", referralProofLimit, referralProofAction("revoke"));

  // ---- AGENT-ACT-card-validation (D-443 (2)): the grant owner's own free-allowance card validation ----
  // Same provider-hosted Chargebee page (`createCardValidationPageForUser`), `FREE_CREDITS_REQUIRE_CARD_VALIDATION`
  // switch, `send` scope and no-card-data rule the person's `POST /api/chargebee/card-validation` route
  // uses, always on the grant owner's own user id, email and name. The audit event records the outcome
  // only — never the URL, customer id, email, name, card or provider payload — and every answer is no-store.
  const cardValidationLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  app.post("/api/agent/v1/card-validation", cardValidationLimit, async (req, res) => {
    const action = "agent.card_validation";
    if (!deps.enabled()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: AGENT_ERROR.cardValidationScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.cardValidationScope, AGENT_ERROR.cardValidationScope));
    }
    const cardValidation = deps.cardValidation;
    if (!cardValidation || !cardValidation.enabled()) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.cardValidationNotAvailable, AGENT_ERROR.cardValidationNotAvailable));
    }
    try {
      const contact = cardValidation.ownerContact ? await cardValidation.ownerContact(grant.userId).catch(() => null) : null;
      const page = await cardValidation.createPage({
        userId: grant.userId,
        email: contact?.email ?? null,
        name: contact?.name ?? null,
        origin: publicOutboundOrigin(req),
      });
      const view = agentCardValidationResponseSchema.parse(page);
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(view);
    } catch (error) {
      console.error("[Chargebee] agent card-validation page failed", error);
      await Promise.resolve(cardValidation.alertPageError?.(error)).catch(() => undefined);
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      return noStore(res).status(502).json(agentErrorBody(AGENT_ERROR_CODE.cardValidationUnavailable, AGENT_ERROR.cardValidationUnavailable));
    }
  });

  // ---- AGENT-ACT-credits (D-443 (2), D-904): the person's own referral balance and credit history ----
  // Same job-seeker wallet and ledger the person's /api/credits/summary and /api/credits/ledger routes
  // read: any live grant reads the grant owner's own rows; no role query, no credit movement; the
  // job-seeker summary reconciles the person's card-validation provider truth first (fail-open,
  // AGENT-ACT-card-validation). Audit detail names only the ledger limit, never balances, amounts or references.
  const creditsLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  const CREDITS_MESSAGES = {
    summary: "We could not load your referral credits",
    ledger: "We could not load your credit history",
    ledgerLimit: "Choose a page size of 1 to 100",
  };
  const creditsLedgerLimit = (query: Request["query"]): number | undefined => {
    for (const key of Object.keys(query)) if (key !== "limit") return undefined;
    if (query.limit === undefined) return 50;
    if (typeof query.limit !== "string" || !/^[1-9]\d{0,2}$/.test(query.limit)) return undefined;
    const limit = Number(query.limit);
    return limit >= 1 && limit <= 100 ? limit : undefined;
  };

  app.get("/api/agent/v1/credits", creditsLimit, async (req, res) => {
    const action = "agent.credits_summary";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    // D-443 (2), AGENT-ACT-card-validation: after the person returns from the hosted card-validation
    // page the webhook may lag; re-read provider truth first (fail-open: the alert fired inside).
    if (deps.cardValidation?.reconcile) {
      try { await deps.cardValidation.reconcile(grant.userId); } catch { /* the summary still loads; the alert fired inside */ }
    }
    if (!deps.credits) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("credits_unavailable", CREDITS_MESSAGES.summary));
    }
    try {
      const { summary, slots } = await deps.credits.summary(grant.userId);
      const view = agentCreditsResponseSchema.parse({ summary: agentCreditsSummaryView(summary, slots) });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("credits_unavailable", CREDITS_MESSAGES.summary));
    }
  });

  app.get("/api/agent/v1/credits/ledger", creditsLimit, async (req, res) => {
    const action = "agent.credits_ledger";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    const limit = creditsLedgerLimit(req.query);
    if (limit === undefined) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
      return noStore(res).status(400).json(agentErrorBody("invalid_credit_ledger_limit", CREDITS_MESSAGES.ledgerLimit));
    }
    if (!deps.credits) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("credit_history_unavailable", CREDITS_MESSAGES.ledger));
    }
    try {
      const entries = await deps.credits.ledger(grant.userId, limit);
      const view = creditLedgerResponseSchema.parse({ entries });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success", detail: `limit ${limit}` });
      return noStore(res).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("credit_history_unavailable", CREDITS_MESSAGES.ledger));
    }
  });

  // ---- AGENT-ACT-billing-receipts (D-443 (2), D-1200): the grant owner's own payment receipts ----
  // Same owner-scoped store the person's GET /api/billing/receipts?role=job_seeker route calls,
  // always fixed to the grant owner's user id and job_seeker (never role=referrer): the settled
  // rows (credited or refunded), newest first. Read-only, any live grant; buying, checkout and
  // refunds stay person-only (D-141). The audit detail carries only the outcome — never a receipt
  // id, amount, currency, provider, invoice id or count.
  const billingReceiptsGate = (_req: Request, res: Response, next: NextFunction) => {
    if (!deps.enabled()) { noStore(res).status(404).json(agentErrorBody("not_found", "Not found")); return; }
    next();
  };
  const billingReceiptsLimit = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  const billingReceiptView = (row: Awaited<ReturnType<typeof listMyPaymentReceipts>>[number]): AgentBillingReceipt => agentBillingReceiptSchema.parse({
    id: row.id,
    provider: row.provider,
    amount: row.amount,
    currency: row.currency,
    tokenCount: row.tokenCount,
    status: row.status,
    providerInvoiceId: row.providerInvoiceId ?? null,
    createdAt: isoOf(row.createdAt) ?? "",
  });

  app.get("/api/agent/v1/billing/receipts", billingReceiptsGate, billingReceiptsLimit, async (req, res) => {
    const action = "agent.billing_receipts_read";
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!deps.billingReceipts) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "billingReceiptsUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.billingReceiptsUnavailable, AGENT_ERROR.billingReceiptsUnavailable));
    }
    try {
      const rows = await deps.billingReceipts.list(grant.userId);
      const view = agentBillingReceiptsResponseSchema.parse({ receipts: rows.map(billingReceiptView) });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "billingReceiptsUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.billingReceiptsUnavailable, AGENT_ERROR.billingReceiptsUnavailable));
    }
  });

  // ---- AGENT-ACT-employer-tools (D-443 (2)): the grant owner's own employer account, anonymized ----
  // talent list, opportunities and spend history — the same owner-scoped store functions the person's
  // /api/employer/* read routes call. Read-only, any live grant; talent, opportunities and spend
  // history are employer-only (403 Employer access is required for a non-employer), the account read
  // answers { account: null } when the person has no employer account. D-85000 adds the unlocked
  // talent profile detail (GET /api/agent/v1/employer/talent/:displayRef): any live grant, approved
  // employer only, the same resolveEmployerTalentRef + getUnlockedProfile store, spending nothing;
  // 404 Talent profile not found for an unknown or foreign ref, 402 Unlock this profile with credits
  // before viewing it when no active consented unlock exists. D-35000000 adds the grant owner's own
  // intro request to an unlocked talent profile (`POST /api/agent/v1/employer/talent/:displayRef/intro`):
  // the `send` scope, approved employer only, the same resolveEmployerTalentRef + requestEmployerTalentIntro
  // store and seeker notification the person's button calls, debiting no credits. D-800000000
  // (AGENT-ACT-employer-account) adds opening or updating the grant owner's own employer account
  // (`POST /api/agent/v1/employer/account`): the `send` scope, the person route's own company-name and
  // verified-email validation, the same `ensureEmployerAccount` transaction (a changed company
  // re-opens approval and revokes active unlocks), and an outcome-only audit event. D-7000000000
  // (AGENT-ACT-employer-sponsor) adds sponsoring the grant owner's own role
  // (`POST /api/agent/v1/employer/opportunities/:opportunityId/sponsor`): the `send` scope, the
  // person route's own Idempotency-Key, tier and D-040 pause rules, the same `sponsorCompanyOpportunity`
  // store, and an outcome-and-tier-only audit event. D-100000000 (AGENT-ACT-employer-talent-unlock)
  // adds unlocking an anonymized talent profile (`POST /api/agent/v1/employer/talent/:displayRef/unlock`):
  // the `send` scope, approved employer only, the same `resolveEmployerTalentRef` +
  // `spendEmployerUnlockCredit` transaction and one-time seeker notification the person's route
  // calls, and the person route's own refusal mapping. D-2000000000 (AGENT-ACT-employer-ats-connections)
  // adds the employer ATS connections below. D-200000000000 (AGENT-ACT-employer-unlock-credits) adds preparing an unlock-credit Razorpay order below. The audit
  // detail carries only the outcome — never a company name, billing email, talent row, profile
  // field, unlock date, opportunity title or spend amount — plus the remaining credit count on an
  // unlock, the tier on a sponsorship and the provider on an ATS connect.
  const employerToolsLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  const employerToolsQueryOf = (query: Request["query"]): { query?: string; location?: string } | undefined => {
    const out: { query?: string; location?: string } = {};
    for (const key of Object.keys(query)) {
      if (key !== "query" && key !== "location") return undefined;
      const value = query[key];
      if (typeof value !== "string") return undefined;
      if (key === "query") out.query = value.slice(0, 120);
      else out.location = value.slice(0, 120);
    }
    return out;
  };
  const employerAccountView = (row: AgentEmployerAccountSourceRow): AgentEmployerAccount => ({
    id: row.id,
    companyName: row.companyName,
    billingEmail: row.billingEmail,
    credits: row.credits,
    budgetMonthlyUsdCents: row.budgetMonthlyUsdCents,
    ...(row.approvalStatus !== undefined ? { approvalStatus: row.approvalStatus } : {}),
    ...(row.decisionNote !== undefined ? { decisionNote: row.decisionNote } : {}),
  });
  const employerOpportunityView = (row: AgentEmployerOpportunitySourceRow) => ({
    id: row.id,
    companyDomain: row.companyDomain,
    kind: row.kind,
    roleTitle: row.roleTitle,
    location: row.location,
    compensation: row.compensation,
    isActive: row.isActive,
    sponsoredTier: row.sponsoredTier,
    sponsoredUntil: isoOf(row.sponsoredUntil),
    createdAt: isoOf(row.createdAt) ?? "",
    isSponsored: row.isSponsored,
  });
  const employerSpendView = (row: AgentEmployerSpendSourceRow) => {
    if (row.kind === "profile_unlock") {
      return { kind: row.kind, creditsSpent: row.creditsSpent, displayRef: row.displayRef, createdAt: isoOf(row.createdAt) ?? "" };
    }
    if (row.kind === "sponsorship") {
      return { kind: row.kind, creditsSpent: row.creditsSpent, opportunityId: row.opportunityId, tier: row.tier, createdAt: isoOf(row.createdAt) ?? "" };
    }
    return { kind: row.kind, creditsAdded: row.creditsAdded, pack: row.pack, createdAt: isoOf(row.createdAt) ?? "" };
  };
  // D-85000: whitelists only the five disclosed fields (each present only when the seeker shared
  // it) plus the unlock timestamps, so an unexpected key in the stored snapshot never leaves.
  const employerTalentProfileView = (row: AgentEmployerTalentProfileSourceRow): AgentEmployerTalentProfile => {
    const view: AgentEmployerTalentProfile = {
      unlockedAt: isoOf(row.unlockedAt) ?? "",
      expiresAt: isoOf(row.expiresAt) ?? "",
    };
    if (row.headline !== undefined) view.headline = row.headline;
    if (row.location !== undefined) view.location = row.location;
    if (row.skills !== undefined) view.skills = row.skills;
    if (row.experience !== undefined) view.experience = row.experience;
    if (row.expertise !== undefined) view.expertise = row.expertise;
    return view;
  };
  // The store's own posting refusals (`readEmployerPosting`, `employerPostingDomain`,
  // `validateOpportunityTargetUrl`, `checkPostingAllowance`) are plain sentences a person can act
  // on. Only those answer 400 with the store's own words; any other throw (a missing database, a
  // query or DNS failure) answers the typed 503 so internal error text never reaches the caller.
  const employerPostingRefusal = (message: string): boolean =>
    /^(?:Add the (?:role you are hiring for|link to the role you are hiring for)$|Keep the (?:role title|pay line) under \d+ characters$|Your employer account is not linked to a company domain yet\b|Use a public HTTPS job link under 2,048 characters$|Paste the public link to the job posting$|Opportunity links (?:must use HTTPS|cannot include credentials|cannot use a custom port|must use a public internet host)$|The job link (?:must belong to your verified company|redirected outside your verified company)$|This hosted job link could not be matched exactly to your verified company$|You can keep \d+ openings live at once\. Let one close before adding another\.$|You have reached today's posting limit of \d+\. Try again tomorrow\.$)/.test(message);

  app.get("/api/agent/v1/employer/account", employerToolsLimit, async (req, res) => {
    const action = "agent.employer_account_read";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!deps.employerTools) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "employerToolsUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.employerToolsUnavailable, AGENT_ERROR.employerToolsUnavailable));
    }
    try {
      const account = await deps.employerTools.account(grant.userId);
      const view = agentEmployerAccountResponseSchema.parse({ account: account ? employerAccountView(account) : null });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "employerToolsUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.employerToolsUnavailable, AGENT_ERROR.employerToolsUnavailable));
    }
  });

  // D-800000000 (AGENT-ACT-employer-account): open or update the grant owner's own employer account
  // through the same `ensureEmployerAccount` transaction and validation the person's
  // `POST /api/employer/account` route calls, always on the grant's own user id and verified sign-in
  // email. Needs the `send` scope; the body is `{ companyName, billingEmail? }` (a supplied billing
  // email must equal the verified sign-in email). A new account starts pending admin approval and a
  // changed company name or billing email re-opens approval and revokes active unlocks through the
  // same transaction. The audit detail carries only the outcome — never a company name, billing
  // email, account id, application version or unlock row.
  app.post("/api/agent/v1/employer/account", employerToolsLimit, async (req, res) => {
    const action = "agent.employer_account_opened";
    if (!deps.enabled()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: AGENT_ERROR.employerAccountScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.employerAccountScope, AGENT_ERROR.employerAccountScope));
    }
    const parsed = agentEmployerAccountOpenBodySchema.safeParse(req.body);
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid input" });
      return noStore(res).status(400).json(agentErrorBody(AGENT_ERROR_CODE.employerAccountInvalid, AGENT_ERROR.employerAccountInvalid));
    }
    const companyName = parsed.data.companyName.trim();
    if (companyName.length < 2) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid company name" });
      return noStore(res).status(400).json(agentErrorBody("employer_name_required", "Add your company name for employer review"));
    }
    if (!deps.employerTools?.openAccount || !deps.employerTools.primaryEmail) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "employerAccountUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.employerAccountUnavailable, AGENT_ERROR.employerAccountUnavailable));
    }
    try {
      const rawEmail = await deps.employerTools.primaryEmail(grant.userId);
      const verifiedEmail = typeof rawEmail === "string" ? rawEmail.trim().toLowerCase() : "";
      const billingEmail = parsed.data.billingEmail === undefined ? verifiedEmail : parsed.data.billingEmail.trim().toLowerCase();
      if (!verifiedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(verifiedEmail) || billingEmail !== verifiedEmail) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid billing email" });
        return noStore(res).status(400).json(agentErrorBody("employer_email_required", "Use your verified sign-in email for employer review"));
      }
      const row = await deps.employerTools.openAccount(grant.userId, companyName, billingEmail);
      if (!row) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
        reportAgentFailure(res, "employerAccountUnavailable");
        return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.employerAccountUnavailable, AGENT_ERROR.employerAccountUnavailable));
      }
      const view = agentEmployerAccountResponseSchema.parse({ account: employerAccountView(row) });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).status(201).json(view);
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (message === "Add your company name to open an employer account" || message === "Add a billing email for your employer account") {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: message });
        return noStore(res).status(400).json(agentErrorBody("invalid_employer_account", message));
      }
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "employerAccountUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.employerAccountUnavailable, AGENT_ERROR.employerAccountUnavailable));
    }
  });

  app.get("/api/agent/v1/employer/talent", employerToolsLimit, async (req, res) => {
    const action = "agent.employer_talent_read";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    const filters = employerToolsQueryOf(req.query);
    if (!filters) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
      return noStore(res).status(400).json(agentErrorBody(AGENT_ERROR_CODE.employerToolsQuery, AGENT_ERROR.employerToolsQuery));
    }
    if (!deps.employerTools) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "employerToolsUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.employerToolsUnavailable, AGENT_ERROR.employerToolsUnavailable));
    }
    try {
      if (!(await deps.employerTools.isEmployer(grant.userId))) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
        return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.employerAccessRequired, AGENT_ERROR.employerAccessRequired));
      }
      const talent = await deps.employerTools.talent(grant.userId, filters);
      const view = agentEmployerTalentResponseSchema.parse({ talent });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "employerToolsUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.employerToolsUnavailable, AGENT_ERROR.employerToolsUnavailable));
    }
  });

  // D-85000 (AGENT-ACT-employer-talent-profile): the grant owner's own unlocked talent profile —
  // the same `resolveEmployerTalentRef` + `getUnlockedProfile` store the person's
  // `GET /api/employer/talent/:displayRef` route calls. Any live grant reads, read-only; reading an
  // already-unlocked profile spends nothing (the credits were spent at unlock). A non-employer or
  // unapproved account answers 403, an unknown or foreign ref 404 with the person route's sentence,
  // no active consented unlock 402 with the person route's sentence. Only the five disclosed fields
  // and the unlock's unlockedAt/expiresAt leave; the audit event names only the outcome.
  app.get("/api/agent/v1/employer/talent/:displayRef", employerToolsLimit, async (req, res) => {
    const action = "agent.employer_talent_profile_read";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    const employerTools = deps.employerTools;
    if (!employerTools?.talentProfile) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "employerToolsUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.employerToolsUnavailable, AGENT_ERROR.employerToolsUnavailable));
    }
    try {
      if (!(await employerTools.isEmployer(grant.userId))) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
        return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.employerAccessRequired, AGENT_ERROR.employerAccessRequired));
      }
      const displayRef = typeof req.params.displayRef === "string" ? req.params.displayRef : "";
      const found = await employerTools.talentProfile(grant.userId, displayRef);
      if (!found) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
        return noStore(res).status(404).json(agentErrorBody(AGENT_ERROR_CODE.talentProfileNotFound, AGENT_ERROR.talentProfileNotFound));
      }
      if ("locked" in found) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
        return noStore(res).status(402).json(agentErrorBody(AGENT_ERROR_CODE.talentProfileLocked, AGENT_ERROR.talentProfileLocked));
      }
      const view = agentEmployerTalentProfileResponseSchema.parse({ profile: employerTalentProfileView(found.profile) });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "employerToolsUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.employerToolsUnavailable, AGENT_ERROR.employerToolsUnavailable));
    }
  });

  // D-35000000 (AGENT-ACT-employer-talent-intro): the grant owner's own intro request to an unlocked
  // talent profile through the same `resolveEmployerTalentRef` + `requestEmployerTalentIntro` store and
  // the same seeker notification the person's `POST /api/employer/talent/:displayRef/intro` calls — the
  // platform re-pings the seeker with an explicit intro request; never a direct email, debits no credits
  // (the credit was spent at unlock). Needs the `send` scope; the body is not read. The audit event names
  // only the outcome, never the displayRef, seeker id, company or profile field.
  app.post("/api/agent/v1/employer/talent/:displayRef/intro", employerToolsLimit, async (req, res) => {
    const action = "agent.employer_talent_intro";
    if (!deps.enabled()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.employerIntroScope, AGENT_ERROR.employerIntroScope));
    }
    const employerTools = deps.employerTools;
    if (!employerTools?.talentIntro) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "employerIntroUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.employerIntroUnavailable, AGENT_ERROR.employerIntroUnavailable));
    }
    try {
      if (!(await employerTools.isEmployer(grant.userId))) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
        return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.employerAccessRequired, AGENT_ERROR.employerAccessRequired));
      }
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "employerIntroUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.employerIntroUnavailable, AGENT_ERROR.employerIntroUnavailable));
    }
    const displayRef = typeof req.params.displayRef === "string" ? req.params.displayRef : "";
    if (!/^tal_[A-Za-z0-9_-]{20,60}$/.test(displayRef)) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
      return noStore(res).status(404).json(agentErrorBody(AGENT_ERROR_CODE.talentProfileNotFound, AGENT_ERROR.talentProfileNotFound));
    }
    try {
      const result = await employerTools.talentIntro(grant.userId, displayRef);
      if (result.status === "not_found") {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
        return noStore(res).status(404).json(agentErrorBody(AGENT_ERROR_CODE.talentProfileNotFound, AGENT_ERROR.talentProfileNotFound));
      }
      if (result.status === "requires_unlock") {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
        return noStore(res).status(409).json(agentErrorBody(AGENT_ERROR_CODE.employerIntroRequiresUnlock, AGENT_ERROR.employerIntroRequiresUnlock));
      }
      const view = agentEmployerTalentIntroResponseSchema.parse({ requested: true });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).status(result.status === "created" ? 201 : 200).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "employerIntroUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.employerIntroUnavailable, AGENT_ERROR.employerIntroUnavailable));
    }
  });

  // D-100000000 (AGENT-ACT-employer-talent-unlock): the grant owner's own unlock of an anonymized
  // talent profile through the same `resolveEmployerTalentRef` + `spendEmployerUnlockCredit`
  // transaction and the same one-time seeker notification the person's
  // `POST /api/employer/talent/:displayRef/unlock` calls. Needs the `send` scope and an approved
  // employer account; the body is not read and query parameters are ignored. Refusals match the
  // person route (402 insufficient credits with the count, 404 unknown/foreign or unavailable ref,
  // 409 any other refusal), a repeat answers 200 without spending or notifying again, and the audit
  // event names only the outcome and the remaining credit count — never the displayRef, seeker id,
  // snapshot field, consent id or company domain.
  app.post("/api/agent/v1/employer/talent/:displayRef/unlock", employerToolsLimit, async (req, res) => {
    const action = "agent.employer_talent_unlocked";
    if (!deps.enabled()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: AGENT_ERROR.employerTalentUnlockScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.employerTalentUnlockScope, AGENT_ERROR.employerTalentUnlockScope));
    }
    const employerTools = deps.employerTools;
    if (!employerTools?.unlockTalent) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "employerTalentUnlockUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.employerTalentUnlockUnavailable, AGENT_ERROR.employerTalentUnlockUnavailable));
    }
    try {
      if (!(await employerTools.isEmployer(grant.userId))) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
        return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.employerAccessRequired, AGENT_ERROR.employerAccessRequired));
      }
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "employerTalentUnlockUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.employerTalentUnlockUnavailable, AGENT_ERROR.employerTalentUnlockUnavailable));
    }
    const displayRef = typeof req.params.displayRef === "string" ? req.params.displayRef : "";
    if (!/^tal_[A-Za-z0-9_-]{20,60}$/.test(displayRef)) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
      return noStore(res).status(404).json(agentErrorBody(AGENT_ERROR_CODE.talentProfileNotFound, AGENT_ERROR.talentProfileNotFound));
    }
    try {
      const result = await employerTools.unlockTalent(grant.userId, displayRef);
      if (!result.ok) {
        if (result.reason === "insufficient_credits") {
          const body = agentEmployerTalentUnlockInsufficientSchema.parse({ error: "Not enough unlock credits", credits: result.credits ?? 0 });
          event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
          return noStore(res).status(402).json(body);
        }
        if (result.reason === "not_found" || result.reason === "unavailable_talent") {
          event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
          return noStore(res).status(404).json(agentErrorBody(AGENT_ERROR_CODE.talentProfileNotFound, AGENT_ERROR.talentProfileNotFound));
        }
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
        return noStore(res).status(409).json(agentErrorBody("employer_account_required", "Open an employer account before unlocking talent"));
      }
      const view = agentEmployerTalentUnlockResultSchema.parse({ unlocked: true, remaining: result.remaining });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success", detail: `remainingCredits=${result.remaining}` });
      return noStore(res).status(result.alreadyUnlocked ? 200 : 201).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "employerTalentUnlockUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.employerTalentUnlockUnavailable, AGENT_ERROR.employerTalentUnlockUnavailable));
    }
  });

  app.get("/api/agent/v1/employer/opportunities", employerToolsLimit, async (req, res) => {
    const action = "agent.employer_opportunities_read";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!deps.employerTools) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "employerToolsUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.employerToolsUnavailable, AGENT_ERROR.employerToolsUnavailable));
    }
    try {
      if (!(await deps.employerTools.isEmployer(grant.userId))) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
        return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.employerAccessRequired, AGENT_ERROR.employerAccessRequired));
      }
      const opportunities = await deps.employerTools.opportunities(grant.userId);
      const view = agentEmployerOpportunitiesResponseSchema.parse({ opportunities: opportunities.map(employerOpportunityView) });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "employerToolsUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.employerToolsUnavailable, AGENT_ERROR.employerToolsUnavailable));
    }
  });

  // D-45000 (AGENT-ACT-employer-post-role): the grant owner's own urgent (hiring_now) role through
  // the same `publishEmployerOpportunity` store the person's `POST /api/employer/opportunities`
  // calls — the approved employer account names the company, the link must sit on its domains and
  // the D-022 posting allowance and expiry clock apply. Posting debits no credits. Needs the
  // `send` scope; the audit event names only the outcome, never a role title, link, location,
  // compensation or company domain.
  app.post("/api/agent/v1/employer/opportunities", employerToolsLimit, async (req, res) => {
    const action = "agent.employer_opportunity_posted";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: AGENT_ERROR.employerPostScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.employerPostScope, AGENT_ERROR.employerPostScope));
    }
    const parsed = agentEmployerOpportunityPostSchema.safeParse(req.body);
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid input" });
      return noStore(res).status(400).json(agentErrorBody(AGENT_ERROR_CODE.employerPostInvalid, AGENT_ERROR.employerPostInvalid));
    }
    if (!deps.employerTools?.publishOpportunity) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "employerPostUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.employerPostUnavailable, AGENT_ERROR.employerPostUnavailable));
    }
    try {
      if (!(await deps.employerTools.isEmployer(grant.userId))) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
        return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.employerAccessRequired, AGENT_ERROR.employerAccessRequired));
      }
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "employerPostUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.employerPostUnavailable, AGENT_ERROR.employerPostUnavailable));
    }
    try {
      const opportunity = await deps.employerTools.publishOpportunity(grant.userId, parsed.data);
      const view = agentEmployerOpportunityPostResponseSchema.parse({ opportunity });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).status(201).json(view);
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (message === AGENT_ERROR.employerAccessRequired) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
        return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.employerAccessRequired, AGENT_ERROR.employerAccessRequired));
      }
      if (employerPostingRefusal(message)) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
        return noStore(res).status(400).json(agentErrorBody("invalid_employer_opportunity", message));
      }
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "employerPostUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.employerPostUnavailable, AGENT_ERROR.employerPostUnavailable));
    }
  });

  // D-7000000000 (AGENT-ACT-employer-sponsor): the grant owner's own urgent role sponsorship through
  // the same `sponsorCompanyOpportunity` transaction the person's
  // `POST /api/employer/opportunities/:opportunityId/sponsor` calls — the same Idempotency-Key
  // replay, owner-wallet, credit-debt, allowance, expiry and D-040 labeled-placement rules.
  // Sponsoring spends prepaid unlock credits, so it needs the `send` scope and an approved employer
  // account; nothing is charged while the D-040 pause switch is off (503), and the person route's
  // own validation and closed refusal sentences are kept. The audit event carries only the outcome
  // and the tier — never the opportunity id, title, company domain, credits, owner id or
  // idempotency key.
  const employerSponsorRefusalSentence = /^(?:This opportunity is not active and publishable|Sponsoring costs \d+ unlock credits; you have \d+|Refunded credit debt must be resolved before further spending|Not enough unlock credits for this sponsorship|The opportunity owner wallet must fund this sponsorship|Idempotency-Key is already bound to a different sponsorship|A valid Idempotency-Key header is required|This opportunity changed while sponsorship was being purchased)$/;
  app.post("/api/agent/v1/employer/opportunities/:opportunityId/sponsor", employerToolsLimit, async (req, res) => {
    const action = "agent.employer_opportunity_sponsored";
    if (!deps.enabled()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.employerSponsorScope, AGENT_ERROR.employerSponsorScope));
    }
    const employerTools = deps.employerTools;
    if (!employerTools?.sponsorEnabled) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "employerSponsorUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.employerSponsorUnavailable, AGENT_ERROR.employerSponsorUnavailable));
    }
    if (!employerTools.sponsorEnabled()) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
      reportAgentFailure(res, "employerSponsorPaused");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.employerSponsorPaused, AGENT_ERROR.employerSponsorPaused));
    }
    const opportunityId = Number(req.params.opportunityId);
    if (!Number.isInteger(opportunityId) || opportunityId <= 0) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
      return noStore(res).status(400).json(agentErrorBody(AGENT_ERROR_CODE.employerSponsorInvalidReference, AGENT_ERROR.employerSponsorInvalidReference));
    }
    const rawTier = req.body?.tier;
    if (rawTier !== "featured" && rawTier !== "spotlight") {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
      return noStore(res).status(400).json(agentErrorBody(AGENT_ERROR_CODE.employerSponsorInvalid, AGENT_ERROR.employerSponsorInvalid));
    }
    const tier: "featured" | "spotlight" = rawTier;
    const idempotencyKey = req.get("Idempotency-Key")?.trim() ?? "";
    if (!/^[\x21-\x7E]{16,64}$/.test(idempotencyKey)) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
      return noStore(res).status(428).json(agentErrorBody("idempotency_key_required", "A valid Idempotency-Key header is required"));
    }
    if (!employerTools.sponsorOpportunity) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "employerSponsorUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.employerSponsorUnavailable, AGENT_ERROR.employerSponsorUnavailable));
    }
    try {
      if (!(await employerTools.isEmployer(grant.userId))) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
        return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.employerAccessRequired, AGENT_ERROR.employerAccessRequired));
      }
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "employerSponsorUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.employerSponsorUnavailable, AGENT_ERROR.employerSponsorUnavailable));
    }
    try {
      const result = await employerTools.sponsorOpportunity(grant.userId, opportunityId, { tier, idempotencyKey });
      const view = agentEmployerSponsorResponseSchema.parse({
        sponsorship: {
          opportunityId: result.opportunityId,
          tier: result.tier,
          sponsoredUntil: isoOf(result.sponsoredUntil) ?? String(result.sponsoredUntil),
          creditsSpent: result.creditsSpent,
          credits: result.credits,
          replayed: result.replayed,
        },
      });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success", detail: tier });
      return noStore(res).status(view.sponsorship.replayed ? 200 : 201).json(view);
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (message === "Database unavailable") {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
        reportAgentFailure(res, "employerSponsorUnavailable");
        return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.employerSponsorUnavailable, AGENT_ERROR.employerSponsorUnavailable));
      }
      if (/owner or an administrator|employer account|not currently|could not be found|tier/i.test(message)) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
        return noStore(res).status(400).json(agentErrorBody("invalid_employer_sponsor", message));
      }
      if (employerSponsorRefusalSentence.test(message)) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
        return noStore(res).status(402).json(agentErrorBody("employer_sponsor_payment_required", message));
      }
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "employerSponsorUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.employerSponsorUnavailable, AGENT_ERROR.employerSponsorUnavailable));
    }
  });

  app.get("/api/agent/v1/employer/spend-history", employerToolsLimit, async (req, res) => {
    const action = "agent.employer_spend_read";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!deps.employerTools) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "employerToolsUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.employerToolsUnavailable, AGENT_ERROR.employerToolsUnavailable));
    }
    try {
      if (!(await deps.employerTools.isEmployer(grant.userId))) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
        return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.employerAccessRequired, AGENT_ERROR.employerAccessRequired));
      }
      const spend = await deps.employerTools.spendHistory(grant.userId);
      const view = agentEmployerSpendResponseSchema.parse({ spend: spend.map(employerSpendView) });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "employerToolsUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.employerToolsUnavailable, AGENT_ERROR.employerToolsUnavailable));
    }
  });

  // ---- D-443 (2), D-2000000000 (AGENT-ACT-employer-ats-connections): the grant owner's own employer ----
  // ATS connections — the same createAtsEmployerSubmitService() connection methods the person's
  // /api/employer/ats/connections routes call, always on the grant owner's own user id; the company,
  // approved-account, verified-work-email, scope, consent and vault rules stay single-sourced in the
  // service. Any live grant lists; connecting and disconnecting need the `send` scope. Off (either
  // switch) answers 404 before identity or store work. The response is the strict public connection
  // view (never credentialRef, companyId or the credential), and the audit detail records only the
  // outcome and, for a connect, the provider — never the credential, workspace id, company domain,
  // consent email or connection id.
  const employerAtsOn = () => (deps.employerAts?.enabled ? deps.employerAts.enabled() : ATS_EMPLOYER_SUBMIT_ENABLED);
  const employerAtsConnectionId = (req: Request): number | null => {
    const raw = req.params.connectionId ?? "";
    if (!/^[1-9]\d{0,9}$/.test(raw)) return null;
    const id = Number(raw);
    return Number.isSafeInteger(id) && id > 0 && id <= 2_147_483_647 ? id : null;
  };
  const employerAtsProviderOf = (body: unknown): string | undefined => {
    if (typeof body !== "object" || body === null || !("provider" in body)) return undefined;
    const parsed = atsEmployerProviderSchema.safeParse((body as { provider?: unknown }).provider);
    return parsed.success ? parsed.data : undefined;
  };
  const employerAtsConnectionView = (connection: AtsConnectionPublicView): AgentEmployerAtsConnection => ({
    id: connection.id,
    provider: connection.provider,
    workspaceId: connection.workspaceId,
    companyDomain: connection.companyDomain,
    scopes: connection.scopes,
    consent: {
      connectedByEmail: connection.consent.connectedByEmail,
      agreedAt: connection.consent.agreedAt,
      agreementVersion: connection.consent.agreementVersion,
    },
    status: connection.status,
    lastVerifiedAt: connection.lastVerifiedAt,
    createdAt: connection.createdAt,
    updatedAt: connection.updatedAt,
    capability: connection.capability,
    missingScopes: connection.missingScopes,
  });
  const employerAtsFail = (res: Response, error: unknown): Response => {
    if (error instanceof AtsSubmitError) return noStore(res).status(error.status).json({ error: error.message, code: error.code });
    reportAgentFailure(res, "employerAtsUnavailable");
    return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.employerAtsUnavailable, AGENT_ERROR.employerAtsUnavailable));
  };

  app.get("/api/agent/v1/employer/ats/connections", employerToolsLimit, async (req, res) => {
    const action = "agent.employer_ats_connections_read";
    if (!deps.enabled() || !employerAtsOn()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    const employerAts = deps.employerAts;
    if (!employerAts?.listConnections) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "employerAtsUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.employerAtsUnavailable, AGENT_ERROR.employerAtsUnavailable));
    }
    try {
      const connections = await employerAts.listConnections({ userId: grant.userId, role: "user" });
      const view = agentEmployerAtsConnectionsResponseSchema.parse({ connections: connections.map(employerAtsConnectionView) });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(view);
    } catch (error) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: error instanceof AtsSubmitError && error.code !== "temporarily_unavailable" ? "denied" : "failure" });
      return employerAtsFail(res, error);
    }
  });

  app.post("/api/agent/v1/employer/ats/connections", employerToolsLimit, async (req, res) => {
    const action = "agent.employer_ats_connection_connected";
    if (!deps.enabled() || !employerAtsOn()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: AGENT_ERROR.employerAtsScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.employerAtsScope, AGENT_ERROR.employerAtsScope));
    }
    const provider = employerAtsProviderOf(req.body);
    if (!deps.employerAts?.connect) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure", ...(provider ? { detail: `provider ${provider}` } : {}) });
      reportAgentFailure(res, "employerAtsUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.employerAtsUnavailable, AGENT_ERROR.employerAtsUnavailable));
    }
    try {
      const connection = await deps.employerAts.connect({ userId: grant.userId, role: "user" }, req.body);
      const view = agentEmployerAtsConnectionResponseSchema.parse({ connection: employerAtsConnectionView(connection) });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success", detail: `provider ${view.connection.provider}` });
      return noStore(res).status(201).json(view);
    } catch (error) {
      const denied = error instanceof AtsSubmitError && error.code !== "temporarily_unavailable";
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: denied ? "denied" : "failure", ...(provider ? { detail: `provider ${provider}` } : {}) });
      return employerAtsFail(res, error);
    }
  });

  app.post("/api/agent/v1/employer/ats/connections/:connectionId/disconnect", employerToolsLimit, async (req, res) => {
    const action = "agent.employer_ats_connection_disconnected";
    if (!deps.enabled() || !employerAtsOn()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: AGENT_ERROR.employerAtsScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.employerAtsScope, AGENT_ERROR.employerAtsScope));
    }
    const connectionId = employerAtsConnectionId(req);
    if (connectionId === null) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
      return noStore(res).status(400).json(agentErrorBody(AGENT_ERROR_CODE.employerAtsInvalid, AGENT_ERROR.employerAtsInvalid));
    }
    if (!deps.employerAts?.disconnect) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "employerAtsUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.employerAtsUnavailable, AGENT_ERROR.employerAtsUnavailable));
    }
    try {
      const connection = await deps.employerAts.disconnect({ userId: grant.userId, role: "user" }, connectionId);
      const view = agentEmployerAtsConnectionResponseSchema.parse({ connection: employerAtsConnectionView(connection) });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(view);
    } catch (error) {
      const denied = error instanceof AtsSubmitError && error.code !== "temporarily_unavailable";
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: denied ? "denied" : "failure" });
      return employerAtsFail(res, error);
    }
  });

  // D-200000000000 (AGENT-ACT-employer-unlock-credits): the grant owner's own prepaid
  // unlock-credit Razorpay order through the same `startEmployerUnlockCreditCheckout` helper the
  // person's `POST /api/employer/unlock-credits/purchase` calls — same pack catalog (`starter`,
  // `growth`, `scale`), Idempotency-Key intent binding, replay/busy/blocked/reconcile rules and
  // Razorpay order call, always on the grant owner's approved employer account. Needs the `send`
  // scope; the body is only `{ pack }` and every other field and query parameter is ignored. The
  // route only prepares the order: the person completes payment on Razorpay's hosted page, no card
  // data reaches the route or the agent, and the audit event carries only the outcome and pack —
  // never the order id, key id, amount, credits, owner id or idempotency key.
  app.post("/api/agent/v1/employer/unlock-credits/purchase", employerToolsLimit, async (req, res) => {
    const action = "agent.employer_unlock_credits_purchase";
    if (!deps.enabled()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: AGENT_ERROR.employerUnlockCreditsScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.employerUnlockCreditsScope, AGENT_ERROR.employerUnlockCreditsScope));
    }
    const employerTools = deps.employerTools;
    if (!employerTools?.purchaseUnlockCredits) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "employerUnlockCreditsUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.employerUnlockCreditsUnavailable, AGENT_ERROR.employerUnlockCreditsUnavailable));
    }
    try {
      if (!(await employerTools.isEmployer(grant.userId))) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
        return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.employerAccessRequired, AGENT_ERROR.employerAccessRequired));
      }
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "employerUnlockCreditsUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.employerUnlockCreditsUnavailable, AGENT_ERROR.employerUnlockCreditsUnavailable));
    }
    const pack = req.body?.pack;
    if (pack !== "starter" && pack !== "growth" && pack !== "scale") {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid input" });
      return noStore(res).status(400).json(agentErrorBody("credit_pack_required", "Choose the starter, growth, or scale credit pack"));
    }
    const idempotencyKey = req.get("Idempotency-Key")?.trim() ?? "";
    if (!/^[\x21-\x7E]{16,64}$/.test(idempotencyKey)) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: `pack ${pack}` });
      return noStore(res).status(428).json(agentErrorBody("idempotency_key_required", "A valid Idempotency-Key header is required"));
    }
    try {
      const answer = await employerTools.purchaseUnlockCredits(grant.userId, { pack, idempotencyKey });
      if (answer.status === 200) {
        const view = agentEmployerUnlockCreditsPurchaseResponseSchema.parse(answer.body);
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success", detail: `pack ${pack}` });
        return noStore(res).status(200).json(view);
      }
      if (answer.status === 202) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: `pack ${pack}` });
        return noStore(res).status(202).json(answer.body);
      }
      if (answer.status === 409 || answer.status === 502 || answer.status === 503) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: answer.status === 409 ? "denied" : "failure", detail: `pack ${pack}` });
        const message = typeof answer.body.error === "string" ? answer.body.error : "";
        const code = answer.status === 409
          ? (/reconciliation/i.test(message) ? "checkout_reconciliation_required" : "checkout_review_required")
          : answer.status === 502 ? "checkout_start_failed" : "checkout_unavailable";
        return noStore(res).status(answer.status).json(agentErrorBody(code, message));
      }
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure", detail: `pack ${pack}` });
      reportAgentFailure(res, "employerUnlockCreditsUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.employerUnlockCreditsUnavailable, AGENT_ERROR.employerUnlockCreditsUnavailable));
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure", detail: `pack ${pack}` });
      reportAgentFailure(res, "employerUnlockCreditsUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.employerUnlockCreditsUnavailable, AGENT_ERROR.employerUnlockCreditsUnavailable));
    }
  });

  // ---- AGENT-ACT-trust-score (D-443 (2)): the grant owner's own private referral score ----
  // Same two-sided scoring service, canonical person, bands and checks as the person's
  // /api/trust/score-summary route. Any live grant reads the grant owner's own seeker block only;
  // the referrer block stays in the person's signed-in session; nothing is sent, spent or
  // recomputed; the audit detail never records a score, ratio, check or summary.
  const trustScoreLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  const trustScoreOn = () => (deps.trustScoreEnabled ? deps.trustScoreEnabled() : TRUST_SCORING_ENABLED);

  app.get("/api/agent/v1/trust-score", trustScoreLimit, async (req, res) => {
    const action = "agent.trust_score_read";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    if (!trustScoreOn()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!deps.trustScore) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      setRetryAfter(res, 60);
      reportAgentFailure(res, "trustScoreUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.trustScoreUnavailable, AGENT_ERROR.trustScoreUnavailable));
    }
    try {
      const result = await deps.trustScore.getScoreSummary(grant.userId);
      if (!result.ok) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "not available" });
        return noStore(res).status(404).json(agentErrorBody(AGENT_ERROR_CODE.trustScoreNotAvailable, AGENT_ERROR.trustScoreNotAvailable));
      }
      const view = agentTrustScoreResponseSchema.parse({ enabled: true, seeker: result.summary.seeker });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      setRetryAfter(res, 60);
      reportAgentFailure(res, "trustScoreUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.trustScoreUnavailable, AGENT_ERROR.trustScoreUnavailable));
    }
  });

  // ---- AGENT-ACT-request-readiness-tag (D-443 (2), D-760000): the grant owner's pre-accept readiness projection ----
  // The same createTwoSidedScoringService().getPreAcceptReadiness service, getUnclaimedCompanyReferralPreview
  // authorization and strict preAcceptReadinessProjectionSchema the person's
  // GET /api/company-referrals/:requestId/readiness-tag route reads, always on the grant owner's own id.
  // Read-only: any live grant reads; no scope is needed and there is no write or send path. Off (the agent
  // switch or TRUST_SCORING_ENABLED) answers 404 before identity, parse or service work. A malformed, zero,
  // foreign or unavailable request answers the person route's own neutral 404. The audit event carries only
  // the outcome — never the tag, label, score, ratio, seeker identity or another account's request.
  const readinessTagLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  const readinessTagId = (req: Request): number | null => {
    const raw = req.params.requestId ?? "";
    if (!/^[1-9]\d{0,9}$/.test(raw)) return null;
    const id = Number(raw);
    return Number.isSafeInteger(id) && id > 0 && id <= 2_147_483_647 ? id : null;
  };

  app.get("/api/agent/v1/requests/:requestId/readiness-tag", readinessTagLimit, async (req, res) => {
    const action = "agent.request_readiness_read";
    if (!deps.enabled() || !(deps.trustScoreEnabled ? deps.trustScoreEnabled() : TRUST_SCORING_ENABLED)) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    const requestId = readinessTagId(req);
    if (requestId === null) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
      return noStore(res).status(404).json(agentErrorBody(AGENT_ERROR_CODE.readinessTagNotAvailable, AGENT_ERROR.readinessTagNotAvailable));
    }
    if (!deps.readinessTag || typeof deps.readinessTag.load !== "function") {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      setRetryAfter(res, 60);
      reportAgentFailure(res, "readinessTagUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.readinessTagUnavailable, AGENT_ERROR.readinessTagUnavailable));
    }
    try {
      const result = await deps.readinessTag.load(grant.userId, requestId);
      if (!result.ok) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
        return noStore(res).status(404).json(agentErrorBody(AGENT_ERROR_CODE.readinessTagNotAvailable, AGENT_ERROR.readinessTagNotAvailable));
      }
      const view = preAcceptReadinessProjectionSchema.parse(result.readiness);
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      setRetryAfter(res, 60);
      reportAgentFailure(res, "readinessTagUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.readinessTagUnavailable, AGENT_ERROR.readinessTagUnavailable));
    }
  });

  // ---- AGENT-ACT-best-bets (D-443 (2), D-1007): the grant owner's own deterministic best bets ----
  // Same getBestBets ranking and strict response the person's /api/best-bets route returns: any live
  // grant reads the grant owner's own list; no filters, no charge, no credit movement. The audit
  // detail names at most the bet count, never a title, company, location, URL, reason or profile field.
  const bestBetsLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });

  app.get("/api/agent/v1/best-bets", bestBetsLimit, async (req, res) => {
    const action = "agent.best_bets_read";
    if (!deps.enabled() || !(deps.bestBets?.enabled?.() ?? BEST_BETS_ENABLED)) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!bestBetsQuerySchema.safeParse(req.query).success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied" });
      return noStore(res).status(400).json(agentErrorBody(AGENT_ERROR_CODE.bestBetsQuery, AGENT_ERROR.bestBetsQuery));
    }
    if (!deps.bestBets) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "bestBetsUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.bestBetsUnavailable, AGENT_ERROR.bestBetsUnavailable));
    }
    try {
      const view = bestBetsResponseSchema.parse(await deps.bestBets.load(grant.userId));
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success", detail: `bets ${view.bets.length}` });
      return noStore(res).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "bestBetsUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.bestBetsUnavailable, AGENT_ERROR.bestBetsUnavailable));
    }
  });

  // ---- AGENT-ACT-company-response-time (D-443 (2)): the grant owner's own company answer-time line ----
  // Same `readCompanyResponseTimeForUser` helper, listed-company lookup, owned-request check, process
  // source, snapshot and strict response the person's GET /api/company-response-time route uses; any
  // live grant reads it for a listed company slug or one of the grant owner's own requests, read-only.
  // The response carries no counts, request state, referrer id, company identity or activity, and the
  // audit detail names only the selector kind, never the slug, id, company or number.
  const companyResponseTimeLimit = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  const companyResponseTimeOn = () => (deps.companyResponseTime?.enabled ? deps.companyResponseTime.enabled() : COMPANY_RESPONSE_TIME_ENABLED);

  app.get("/api/agent/v1/company-response-time", companyResponseTimeLimit, async (req, res) => {
    const action = "agent.company_response_time";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    if (!companyResponseTimeOn()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    const parsed = companyResponseTimeQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid selector" });
      return noStore(res).status(400).json(agentErrorBody(AGENT_ERROR_CODE.companyResponseTimeTarget, AGENT_ERROR.companyResponseTimeTarget));
    }
    const selector = "companySlug" in parsed.data ? "company" : "request";
    const detail = `selector ${selector}`;
    if (!deps.companyResponseTime) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure", detail });
      setRetryAfter(res, 60);
      reportAgentFailure(res, "companyResponseTimeUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.companyResponseTimeUnavailable, AGENT_ERROR.companyResponseTimeUnavailable));
    }
    try {
      const outcome = await deps.companyResponseTime.read(grant.userId, req.query);
      if (outcome.ok) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success", detail });
        return noStore(res).json(agentCompanyResponseTimeResponseSchema.parse(outcome.body));
      }
      if (outcome.kind === "invalid_query") {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid selector" });
        return noStore(res).status(400).json(agentErrorBody(AGENT_ERROR_CODE.companyResponseTimeTarget, AGENT_ERROR.companyResponseTimeTarget));
      }
      if (outcome.kind === "company_not_found") {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail });
        return noStore(res).status(404).json(agentErrorBody("not_available", "not_available"));
      }
      if (outcome.kind === "request_not_found") {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail });
        return noStore(res).status(404).json(agentErrorBody("request_not_available", "request_not_available"));
      }
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure", detail });
      setRetryAfter(res, 60);
      reportAgentFailure(res, "companyResponseTimeUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.companyResponseTimeUnavailable, AGENT_ERROR.companyResponseTimeUnavailable));
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure", detail });
      setRetryAfter(res, 60);
      reportAgentFailure(res, "companyResponseTimeUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.companyResponseTimeUnavailable, AGENT_ERROR.companyResponseTimeUnavailable));
    }
  });

  // ---- AGENT-ACT-subscription-cancel (D-443 (2), D-1097): the grant owner's own plan renewal ----
  // Same job-seeker wallet (`getUserSubscription`), Chargebee cancel and `markSubscriptionNonRenewing`
  // the person's POST /api/chargebee/subscription-cancel route calls, always on the grant owner's own
  // user id. Cancelling a renewal is a money-changing step for the person, so it needs the `send`
  // scope. A retry on an already non-renewing plan answers the current state with no provider call;
  // the audit detail names only the resulting status, never a card, price, term amount or provider id.
  const subscriptionCancelLimit = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });

  app.post("/api/agent/v1/subscription-cancel", subscriptionCancelLimit, async (req, res) => {
    const action = "agent.subscription_cancel";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: AGENT_ERROR.subscriptionCancelScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.subscriptionCancelScope, AGENT_ERROR.subscriptionCancelScope));
    }
    if (!deps.subscription) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "subscriptionCancelUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.subscriptionCancelUnavailable, AGENT_ERROR.subscriptionCancelUnavailable));
    }
    try {
      const subscription = await deps.subscription.get(grant.userId);
      if (!subscription) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "no active subscription" });
        return noStore(res).status(404).json(agentErrorBody("subscription_not_found", "No active subscription was found for this account"));
      }
      if (subscription.status === "non_renewing") {
        const view = agentSubscriptionCancelResponseSchema.parse({ status: "non_renewing", currentTermEnd: isoOf(subscription.currentTermEnd) });
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success", detail: view.status });
        return noStore(res).json(view);
      }
      const result = await deps.subscription.cancel(subscription.subscriptionId);
      await deps.subscription.markNonRenewing(grant.userId, subscription.subscriptionId, result.currentTermEnd);
      const view = agentSubscriptionCancelResponseSchema.parse({ status: "non_renewing", currentTermEnd: isoOf(result.currentTermEnd) });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success", detail: view.status });
      return noStore(res).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "subscriptionCancelUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.subscriptionCancelUnavailable, AGENT_ERROR.subscriptionCancelUnavailable));
    }
  });

  // ---- AGENT-ACT-supply-rewards (D-443 (2)): the person's own referral-reward summary ----
  // Same aggregate-only summary, store and switch as /api/supply-rewards/me: any live grant reads
  // the grant owner's own rows; read-only, no credit or reward movement. The audit event carries an
  // outcome only, never a count, invitation, employee or per-grant detail.
  const supplyRewardsLimit = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  app.get("/api/agent/v1/supply-rewards", supplyRewardsLimit, async (req, res) => {
    const action = "agent.supply_rewards_read";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    if (deps.supplyRewards && !deps.supplyRewards.enabled()) {
      return noStore(res).status(404).json(agentErrorBody("supply_rewards_unavailable", "Supply rewards are not available yet"));
    }
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!deps.supplyRewards) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "supplyRewardsUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.supplyRewardsUnavailable, AGENT_ERROR.supplyRewardsUnavailable));
    }
    try {
      const summary = await deps.supplyRewards.summary(grant.userId);
      const view = agentSupplyRewardsResponseSchema.parse({ summary });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "supplyRewardsUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.supplyRewardsUnavailable, AGENT_ERROR.supplyRewardsUnavailable));
    }
  });

  // ---- AGENT-ACT-account-preferences (D-443 (2), D-911): the grant owner's own account preferences ----
  // Same parsePreferencesPatch validation, clear and language rules and the same preferences store
  // as the person's own Settings -> Region routes. Any live grant reads the grant owner's own
  // language, time zone and date format; changing them needs the `send` scope. The write-once
  // signupLanguage is never returned or written; the audit detail names only the changed setting
  // keys, never the values.
  const preferencesLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  const preferencesView = (preferences: AccountPreferences, language: LanguageCode | null) => ({
    preferences: { timeZone: preferences.timeZone, dateFormat: preferences.dateFormat, language },
  });

  app.get("/api/agent/v1/preferences", preferencesLimit, async (req, res) => {
    if (!deps.enabled()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.preferences_read");
    if (!grant) return;
    if (!deps.preferences) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.preferences_read", outcome: "failure" });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("settings_unavailable", "Your settings are unavailable right now. Try again in a moment."));
    }
    try {
      const [preferences, language] = await Promise.all([deps.preferences.get(grant.userId), deps.preferences.getLanguage(grant.userId)]);
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.preferences_read", outcome: "success" });
      return noStore(res).json(preferencesView(preferences, language));
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.preferences_read", outcome: "failure" });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("settings_unavailable", "Your settings are unavailable right now. Try again in a moment."));
    }
  });

  app.put("/api/agent/v1/preferences", preferencesLimit, async (req, res) => {
    if (!deps.enabled()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.preferences_update");
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.preferences_update", outcome: "denied", detail: AGENT_ERROR.preferencesScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.preferencesScope, AGENT_ERROR.preferencesScope));
    }
    const parsed = parsePreferencesPatch(req.body === undefined ? {} : req.body);
    if ("error" in parsed) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.preferences_update", outcome: "denied", detail: "invalid input" });
      return noStore(res).status(400).json(agentErrorBody("invalid_preferences", parsed.error));
    }
    const hasLanguage = "language" in parsed;
    const changed = [...Object.keys(parsed.patch), ...(hasLanguage ? ["language"] : [])];
    if (!deps.preferences) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.preferences_update", outcome: "failure", detail: changed.join(",") });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("settings_save_unavailable", "We could not save your settings right now. Try again in a moment."));
    }
    try {
      // Never send an empty preferences patch to savePreferences.
      const preferences = Object.keys(parsed.patch).length
        ? await deps.preferences.save(grant.userId, parsed.patch)
        : await deps.preferences.get(grant.userId);
      let language: LanguageCode | null;
      if (hasLanguage) {
        language = parsed.language;
        await deps.preferences.saveLanguage(grant.userId, language);
      } else {
        language = await deps.preferences.getLanguage(grant.userId);
      }
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.preferences_update", outcome: "success", detail: changed.join(",") });
      return noStore(res).json(preferencesView(preferences, language));
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.preferences_update", outcome: "failure", detail: changed.join(",") });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("settings_save_unavailable", "We could not save your settings right now. Try again in a moment."));
    }
  });

  // ---- AGENT-ACT-both-roles-prompt (D-443 (2), D-9965): the grant owner's own first-request offer ----
  // Same bothRolesPromptFor eligibility helper, store.dismiss and BOTH_ROLES_PROMPT switch the
  // person's /api/account/both-roles-prompt* routes use, always on the grant owner's user id.
  // Any live grant may read whether the offer still shows; recording the person's "Not now"
  // dismissal needs the `send` scope. Each audit event carries the outcome only, never the
  // request id, employer or work-email state. Verifying a work email stays person-only.
  const bothRolesPromptLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  const bothRolesPromptOn = () => (deps.bothRolesPrompt?.enabled ? deps.bothRolesPrompt.enabled() : BOTH_ROLES_PROMPT);
  const bothRolesPromptUnavailable = (res: Response) => { reportAgentFailure(res, "bothRolesPromptUnavailable"); return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.bothRolesPromptUnavailable, AGENT_ERROR.bothRolesPromptUnavailable)); }
  const bothRolesPromptAccess = () => ({ enabled: bothRolesPromptOn, store: deps.bothRolesPrompt!.store });

  app.get("/api/agent/v1/both-roles-prompt", bothRolesPromptLimit, async (req, res) => {
    if (!deps.enabled() || !bothRolesPromptOn()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.both_roles_prompt_read");
    if (!grant) return;
    const query = bothRolesPromptQuerySchema.safeParse(req.query);
    if (!query.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.both_roles_prompt_read", outcome: "denied" });
      return noStore(res).status(400).json(agentErrorBody("recent_request_required", "Send the request you just sent"));
    }
    if (!deps.bothRolesPrompt) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.both_roles_prompt_read", outcome: "failure" });
      return bothRolesPromptUnavailable(res);
    }
    try {
      const result = await readBothRolesPrompt(grant.userId, query.data.requestId, bothRolesPromptAccess());
      if (result.outcome === "off") {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.both_roles_prompt_read", outcome: "denied" });
        return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
      }
      if (result.outcome === "unavailable") {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.both_roles_prompt_read", outcome: "failure" });
        return bothRolesPromptUnavailable(res);
      }
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.both_roles_prompt_read", outcome: "success" });
      return noStore(res).json(bothRolesPromptResponseSchema.parse({ show: result.show }));
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.both_roles_prompt_read", outcome: "failure" });
      return bothRolesPromptUnavailable(res);
    }
  });

  app.post("/api/agent/v1/both-roles-prompt/dismiss", bothRolesPromptLimit, async (req, res) => {
    if (!deps.enabled() || !bothRolesPromptOn()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.both_roles_prompt_dismissed");
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.both_roles_prompt_dismissed", outcome: "denied" });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.bothRolesPromptScope, AGENT_ERROR.bothRolesPromptScope));
    }
    const body = bothRolesPromptDismissRequestSchema.safeParse(req.body);
    if (!body.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.both_roles_prompt_dismissed", outcome: "denied" });
      return noStore(res).status(400).json(agentErrorBody("recent_request_choice_required", "Choose the request you just sent"));
    }
    if (!deps.bothRolesPrompt) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.both_roles_prompt_dismissed", outcome: "failure" });
      return bothRolesPromptUnavailable(res);
    }
    try {
      const result = await dismissBothRolesPromptForUser(grant.userId, body.data.requestId, bothRolesPromptAccess());
      if (result.outcome === "off") {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.both_roles_prompt_dismissed", outcome: "denied" });
        return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
      }
      if (result.outcome === "unavailable") {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.both_roles_prompt_dismissed", outcome: "failure" });
        return bothRolesPromptUnavailable(res);
      }
      if (result.outcome === "not_eligible") {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.both_roles_prompt_dismissed", outcome: "denied" });
        return noStore(res).status(404).json(agentErrorBody("offer_not_available", "This offer is no longer available"));
      }
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.both_roles_prompt_dismissed", outcome: "success" });
      return noStore(res).json(bothRolesPromptDismissResponseSchema.parse({ dismissed: true }));
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.both_roles_prompt_dismissed", outcome: "failure" });
      return bothRolesPromptUnavailable(res);
    }
  });

  // ---- AGENT-ACT-account-sessions (D-443 (2)): the grant owner's own signed-in devices ----
  // The same active hosted sessions the person's Settings -> Account page lists, through the
  // shared account-session helpers. Any live grant may list them; signing one out needs the
  // `send` scope. The agent never gets a `current` flag (a grant is not a hosted device session)
  // and "Sign out everywhere else" stays in the person's own signed-in session.
  const accountSessionsLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  const accountSessionsUnavailable = (res: Response) => { reportAgentFailure(res, "sessionManagementUnavailable"); return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.sessionManagementUnavailable, AGENT_ERROR.sessionManagementUnavailable)); }

  app.get("/api/agent/v1/account/sessions", accountSessionsLimit, async (req, res) => {
    if (!deps.enabled()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.account_sessions_list");
    if (!grant) return;
    if (!deps.accountSessions || !deps.accountSessions.available()) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.account_sessions_list", outcome: "failure" });
      return accountSessionsUnavailable(res);
    }
    try {
      const sessions = await deps.accountSessions.list(grant.userId);
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.account_sessions_list", outcome: "success" });
      return noStore(res).json({ sessions, note: LAG_NOTE });
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.account_sessions_list", outcome: "failure" });
      return accountSessionsUnavailable(res);
    }
  });

  app.post("/api/agent/v1/account/sessions/:sessionId/revoke", accountSessionsLimit, async (req, res) => {
    if (!deps.enabled()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.account_session_revoke");
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.account_session_revoke", outcome: "denied", detail: AGENT_ERROR.sessionsScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.sessionsScope, AGENT_ERROR.sessionsScope));
    }
    if (!deps.accountSessions || !deps.accountSessions.available()) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.account_session_revoke", outcome: "failure" });
      return accountSessionsUnavailable(res);
    }
    const sessionId = String(req.params.sessionId ?? "").trim();
    if (!sessionId || sessionId.length > 255) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.account_session_revoke", outcome: "denied", detail: AGENT_ERROR.sessionNotAvailable });
      return noStore(res).status(404).json(agentErrorBody(AGENT_ERROR_CODE.sessionNotAvailable, AGENT_ERROR.sessionNotAvailable));
    }
    try {
      const result = await deps.accountSessions.revoke(grant.userId, sessionId);
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.account_session_revoke", outcome: "success", detail: `pendingProofsCancelled:${result.pendingProofsCancelled}` });
      return noStore(res).json({ revoked: 1, pendingProofsCancelled: result.pendingProofsCancelled, note: LAG_NOTE });
    } catch (error) {
      if (error instanceof AccountSessionServiceError && error.code === "not_found") {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.account_session_revoke", outcome: "denied", detail: AGENT_ERROR.sessionNotAvailable });
        return noStore(res).status(404).json(agentErrorBody(AGENT_ERROR_CODE.sessionNotAvailable, AGENT_ERROR.sessionNotAvailable));
      }
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.account_session_revoke", outcome: "failure" });
      return accountSessionsUnavailable(res);
    }
  });

  // ---- AGENT-ACT-developer-apps (D-443 (2), D-929): the grant owner's own developer apps ----
  // Same developer-app store, validation, ownership, plan gate and status rules the person's
  // /developer-console routes apply. Any live grant lists and reads the grant owner's own apps;
  // registering, changing the webhook and submitting need the `send` scope. The client secret is
  // never issued or returned, and every audit detail names only the app id, never the name,
  // description, website, redirect URLs, webhook URL or client id.
  const developerAppsLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  const DEVELOPER_APP_MESSAGES = {
    list: "We could not load your apps",
    create: "We could not register this app",
    read: "We could not load this app",
    webhook: "We could not save that webhook",
    submit: "We could not submit this app",
  };
  const developerAppIdOf = (value: string | undefined): number | null => {
    if (!value || !/^[1-9]\d{0,9}$/.test(value)) return null;
    const id = Number(value);
    return Number.isSafeInteger(id) && id <= 2_147_483_647 ? id : null;
  };
  /** Same 4xx status and plain message the person's /developer-console route returns; unexpected failures answer 503. */
  const developerAppError = (error: unknown, fallback: string): { status: number; message: string; denied: boolean } => {
    const message = error instanceof Error ? error.message : "We could not complete that";
    if (error instanceof AssistantPlanRequiredError) return { status: 402, message, denied: true };
    if (/not available yet/i.test(message)) return { status: 503, message, denied: false };
    if (/not in your account|not connected|already handled|not in your console|expired/i.test(message)) return { status: 404, message, denied: true };
    if (/Enter|Choose|Agree|Describe|valid|name|permissions|URL|urls|note|kind|spend|cover|submit/i.test(message)) return { status: 400, message, denied: true };
    if (/plan|Upgrade|Max/i.test(message)) return { status: 402, message, denied: true };
    return { status: 503, message: fallback, denied: false };
  };

  app.get("/api/agent/v1/developer-apps", developerAppsLimit, async (req, res) => {
    const action = "agent.developer_app_list";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!deps.developerApps) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("developer_apps_unavailable", DEVELOPER_APP_MESSAGES.list));
    }
    try {
      const apps = await deps.developerApps.list(grant.userId);
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json({ apps });
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("developer_apps_unavailable", DEVELOPER_APP_MESSAGES.list));
    }
  });

  app.post("/api/agent/v1/developer-apps", developerAppsLimit, async (req, res) => {
    const action = "agent.developer_app_create";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: AGENT_ERROR.developerAppsScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.developerAppsScope, AGENT_ERROR.developerAppsScope));
    }
    if (!deps.developerApps) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("developer_app_create_unavailable", DEVELOPER_APP_MESSAGES.create));
    }
    try {
      const app = await deps.developerApps.create(grant.userId, {
        name: req.body?.name, kind: req.body?.kind, description: req.body?.description,
        website: req.body?.website, redirectUrls: req.body?.redirectUrls, scopes: req.body?.scopes,
        agreeToTerms: req.body?.agreeToTerms === true,
      });
      if (!app) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
        reportAgentFailure(res, "unavailable");
        return noStore(res).status(503).json(agentErrorBody("developer_app_create_unavailable", DEVELOPER_APP_MESSAGES.create));
      }
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success", detail: `app ${app.id}` });
      return noStore(res).status(201).json({ app });
    } catch (error) {
      const mapped = developerAppError(error, DEVELOPER_APP_MESSAGES.create);
      const detail = mapped.status === 400 ? "invalid input" : mapped.status === 402 ? "plan required" : undefined;
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: mapped.denied ? "denied" : "failure", detail });
      return noStore(res).status(mapped.status).json(agentErrorBody("developer_app_create_refused", mapped.message));
    }
  });

  app.get("/api/agent/v1/developer-apps/:appId", developerAppsLimit, async (req, res) => {
    const action = "agent.developer_app_read";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    const appId = developerAppIdOf(req.params.appId);
    if (appId === null) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid app id" });
      return noStore(res).status(404).json(agentErrorBody("app_not_in_console", "This app is not in your console"));
    }
    const detail = `app ${appId}`;
    if (!deps.developerApps) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure", detail });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("developer_app_unavailable", DEVELOPER_APP_MESSAGES.read));
    }
    try {
      const app = await deps.developerApps.get(grant.userId, appId);
      if (!app) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail });
        return noStore(res).status(404).json(agentErrorBody("app_not_in_console", "This app is not in your console"));
      }
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success", detail });
      return noStore(res).json({ app });
    } catch (error) {
      const mapped = developerAppError(error, DEVELOPER_APP_MESSAGES.read);
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: mapped.denied ? "denied" : "failure", detail });
      return noStore(res).status(mapped.status).json(agentErrorBody("developer_app_refused", mapped.message));
    }
  });

  app.put("/api/agent/v1/developer-apps/:appId/webhook", developerAppsLimit, async (req, res) => {
    const action = "agent.developer_app_webhook";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: AGENT_ERROR.developerAppsScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.developerAppsScope, AGENT_ERROR.developerAppsScope));
    }
    const appId = developerAppIdOf(req.params.appId);
    if (appId === null) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid app id" });
      return noStore(res).status(404).json(agentErrorBody("app_not_in_console", "This app is not in your console"));
    }
    const detail = `app ${appId}`;
    if (!deps.developerApps) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure", detail });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("developer_app_webhook_unavailable", DEVELOPER_APP_MESSAGES.webhook));
    }
    try {
      const app = await deps.developerApps.updateWebhook(grant.userId, appId, { webhookUrl: req.body?.webhookUrl });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success", detail });
      return noStore(res).json({ app });
    } catch (error) {
      const mapped = developerAppError(error, DEVELOPER_APP_MESSAGES.webhook);
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: mapped.denied ? "denied" : "failure", detail });
      return noStore(res).status(mapped.status).json(agentErrorBody("developer_app_webhook_refused", mapped.message));
    }
  });

  app.post("/api/agent/v1/developer-apps/:appId/submit", developerAppsLimit, async (req, res) => {
    const action = "agent.developer_app_submit";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: AGENT_ERROR.developerAppsScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.developerAppsScope, AGENT_ERROR.developerAppsScope));
    }
    const appId = developerAppIdOf(req.params.appId);
    if (appId === null) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid app id" });
      return noStore(res).status(404).json(agentErrorBody("app_not_in_console", "This app is not in your console"));
    }
    const detail = `app ${appId}`;
    if (!deps.developerApps) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure", detail });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("developer_app_submit_unavailable", DEVELOPER_APP_MESSAGES.submit));
    }
    try {
      const app = await deps.developerApps.submit(grant.userId, appId);
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success", detail });
      return noStore(res).json({ app });
    } catch (error) {
      const mapped = developerAppError(error, DEVELOPER_APP_MESSAGES.submit);
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: mapped.denied ? "denied" : "failure", detail });
      return noStore(res).status(mapped.status).json(agentErrorBody("developer_app_submit_refused", mapped.message));
    }
  });

  // ---- AGENT-ACT-notifications (D-443 (2), D-878): the person's own private updates ----
  // Same list and own-only mark-read the person's /api/notifications routes call. Any live grant
  // lists the grant owner's own updates with the person's whitelist; marking one read needs the
  // `draft` scope. The audit never carries a notification title or body.
  const notificationsLimit = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  const NOTIFICATION_MESSAGES = {
    list: "We could not load your private updates. Try again in a moment.",
    read: "We could not update that notification. Try again in a moment.",
  };
  const notificationIdOf = (req: Request): number | undefined => {
    const raw = req.params.notificationId ?? "";
    if (!/^[1-9]\d{0,9}$/.test(raw)) return undefined;
    const id = Number(raw);
    return Number.isSafeInteger(id) && id <= 2_147_483_647 ? id : undefined;
  };

  app.get("/api/agent/v1/notifications", notificationsLimit, async (req, res) => {
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.notifications_list");
    if (!grant) return;
    if (!deps.listNotifications) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.notifications_list", outcome: "failure" });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("notifications_unavailable", NOTIFICATION_MESSAGES.list));
    }
    try {
      const notifications = await deps.listNotifications(grant.userId);
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.notifications_list", outcome: "success" });
      return noStore(res).json({ notifications: notifications.map(agentNotificationView) });
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.notifications_list", outcome: "failure" });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("notifications_unavailable", NOTIFICATION_MESSAGES.list));
    }
  });

  app.post("/api/agent/v1/notifications/:notificationId/read", notificationsLimit, async (req, res) => {
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.notification_read");
    if (!grant) return;
    if (!grant.canDraft) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.notification_read", outcome: "denied", detail: AGENT_ERROR.notificationsScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.notificationsScope, AGENT_ERROR.notificationsScope));
    }
    const notificationId = notificationIdOf(req);
    if (notificationId === undefined) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.notification_read", outcome: "denied", detail: "invalid notification id" });
      return noStore(res).status(400).json(agentErrorBody("invalid_notification_reference", "Invalid notification reference"));
    }
    if (!deps.markNotificationRead) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.notification_read", outcome: "failure", detail: `notification ${notificationId}` });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("notification_update_unavailable", NOTIFICATION_MESSAGES.read));
    }
    try {
      await deps.markNotificationRead(grant.userId, notificationId);
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.notification_read", outcome: "success", detail: `notification ${notificationId}` });
      return noStore(res).json({ success: true });
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.notification_read", outcome: "failure", detail: `notification ${notificationId}` });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("notification_update_unavailable", NOTIFICATION_MESSAGES.read));
    }
  });

  // ---- AGENT-ACT-push-notifications (D-443 (2), D-1379): the grant owner's own device push settings ----
  // Same push store, quiet-hour update and safe preview the person's /api/push/* routes use, on a
  // grant-bound actor: the grant acts for its owner (same canonical-person and suspended checks),
  // never sees an endpoint, key or another account's device. Any live grant may call them; the audit
  // detail never carries an endpoint, key, subscription id or company label.
  const pushLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  const pushFlagOn = () => deps.pushNotifications?.enabled() ?? false;
  const pushUnavailable = (res: Response) => { reportAgentFailure(res, "pushUnavailable"); return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.pushUnavailable, AGENT_ERROR.pushUnavailable)); }
  const pushRefusal = (res: Response, error: unknown): boolean => {
    if (!(error instanceof PushStoreError)) return false;
    if (error.code === "invalid_input") { res.status(400).json(agentErrorBody(AGENT_ERROR_CODE.pushPreferencesInvalid, AGENT_ERROR.pushPreferencesInvalid)); return true; }
    if (error.code === "not_found") { res.status(404).json(agentErrorBody(AGENT_ERROR_CODE.pushSubscriptionNotFound, AGENT_ERROR.pushSubscriptionNotFound)); return true; }
    if (error.code === "stale_generation") { res.status(409).json(agentErrorBody(AGENT_ERROR_CODE.pushStaleGeneration, AGENT_ERROR.pushStaleGeneration)); return true; }
    if (error.code === "conflict") { res.status(409).json(agentErrorBody(AGENT_ERROR_CODE.pushOperationConflict, AGENT_ERROR.pushOperationConflict)); return true; }
    reportAgentFailure(res, "pushUnavailable");
    res.status(503).json(agentErrorBody(AGENT_ERROR_CODE.pushUnavailable, AGENT_ERROR.pushUnavailable));
    return true;
  };

  app.get("/api/agent/v1/push", pushLimit, async (req, res) => {
    if (!deps.enabled()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    if (deps.pushNotifications && !pushFlagOn()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, "agent.push_read");
    if (!grant) return;
    if (!deps.pushNotifications) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.push_read", outcome: "failure" });
      return pushUnavailable(res);
    }
    try {
      const subscriptions = await deps.pushNotifications.list(grant.userId, grant.id);
      const view = agentPushSettingsResponseSchema.parse({ version: 1, subscriptions });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.push_read", outcome: "success" });
      return noStore(res).json(view);
    } catch (error) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action: "agent.push_read", outcome: "failure" });
      if (!pushRefusal(res, error)) return pushUnavailable(res);
    }
  });

  app.post("/api/agent/v1/push/preferences", pushLimit, async (req, res) => {
    const action = "agent.push_preferences";
    if (!deps.enabled()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    if (deps.pushNotifications && !pushFlagOn()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    const parsed = pushPreferencesInputSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid input" });
      return noStore(res).status(400).json(agentErrorBody(AGENT_ERROR_CODE.pushPreferencesInvalid, AGENT_ERROR.pushPreferencesInvalid));
    }
    if (!deps.pushNotifications) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      return pushUnavailable(res);
    }
    try {
      const result = await deps.pushNotifications.updatePreferences(grant.userId, grant.id, parsed.data);
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(pushPreferencesResponseSchema.parse(result));
    } catch (error) {
      const denied = error instanceof PushStoreError && error.code === "not_found";
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: denied ? "denied" : "failure" });
      if (!pushRefusal(res, error)) return pushUnavailable(res);
    }
  });

  app.post("/api/agent/v1/push/preview", pushLimit, async (req, res) => {
    const action = "agent.push_preview";
    if (!deps.enabled()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    if (deps.pushNotifications && !pushFlagOn()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    const parsed = pushPreviewInputSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid input" });
      return noStore(res).status(400).json(agentErrorBody("invalid_notification_preview", "Invalid notification preview"));
    }
    if (!deps.pushNotifications) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      return pushUnavailable(res);
    }
    try {
      const preview = await deps.pushNotifications.preview(grant.userId, grant.id, parsed.data);
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(pushPreviewSchema.parse(preview));
    } catch {
      // A preview failure never invents a request or status, matching the person's own preview route.
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      return noStore(res).json(pushPreviewSchema.parse({ version: 1, kind: "generic" }));
    }
  });

  // ---- AGENT-ACT-connected-assistants (D-443 (2), D-2311): the grant owner's own connected assistants ----
  // Same assistant store, owner-scoped 404 sentences and response shapes the person's /assistants
  // routes use. Any live grant lists the grant owner's own connections, personal API tokens (prefix
  // only, never the plaintext) and assistant activity; disconnecting a connection or revoking a
  // token needs the existing `send` scope. The audit detail names only the connection or token id.
  const assistantsLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });
  const assistantIdOf = (value: string | undefined): number | null => {
    if (!value || !/^[1-9]\d{0,9}$/.test(value)) return null;
    const id = Number(value);
    return Number.isSafeInteger(id) && id <= 2_147_483_647 ? id : null;
  };

  app.get("/api/agent/v1/assistants/connections", assistantsLimit, async (req, res) => {
    const action = "agent.assistant_connections_read";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!deps.assistants) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "assistantsUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.assistantsUnavailable, AGENT_ERROR.assistantsUnavailable));
    }
    try {
      const connections = await deps.assistants.listConnections(grant.userId);
      const view = agentAssistantConnectionsResponseSchema.parse({ connections });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "assistantsUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.assistantsUnavailable, AGENT_ERROR.assistantsUnavailable));
    }
  });

  app.delete("/api/agent/v1/assistants/connections/:connectionId", assistantsLimit, async (req, res) => {
    const action = "agent.assistant_disconnected";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: AGENT_ERROR.assistantScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.assistantScope, AGENT_ERROR.assistantScope));
    }
    const connectionId = assistantIdOf(req.params.connectionId);
    if (connectionId === null) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid connection id" });
      return noStore(res).status(404).json(agentErrorBody(AGENT_ERROR_CODE.assistantConnectionNotFound, AGENT_ERROR.assistantConnectionNotFound));
    }
    const detail = `connection ${connectionId}`;
    if (!deps.assistants) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure", detail });
      reportAgentFailure(res, "assistantsUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.assistantsUnavailable, AGENT_ERROR.assistantsUnavailable));
    }
    try {
      const result = await deps.assistants.disconnect(grant.userId, connectionId);
      const view = agentAssistantRevokedResponseSchema.parse(result);
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success", detail });
      return noStore(res).json(view);
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (/not connected to your account/i.test(message)) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "not found" });
        return noStore(res).status(404).json(agentErrorBody(AGENT_ERROR_CODE.assistantConnectionNotFound, AGENT_ERROR.assistantConnectionNotFound));
      }
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure", detail });
      reportAgentFailure(res, "assistantsUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.assistantsUnavailable, AGENT_ERROR.assistantsUnavailable));
    }
  });

  app.get("/api/agent/v1/assistants/tokens", assistantsLimit, async (req, res) => {
    const action = "agent.assistant_tokens_read";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!deps.assistants) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "assistantsUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.assistantsUnavailable, AGENT_ERROR.assistantsUnavailable));
    }
    try {
      const tokens = await deps.assistants.listTokens(grant.userId);
      const view = agentAssistantTokensResponseSchema.parse({ tokens });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "assistantsUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.assistantsUnavailable, AGENT_ERROR.assistantsUnavailable));
    }
  });

  app.delete("/api/agent/v1/assistants/tokens/:tokenId", assistantsLimit, async (req, res) => {
    const action = "agent.assistant_token_revoked";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: AGENT_ERROR.assistantScope });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.assistantScope, AGENT_ERROR.assistantScope));
    }
    const tokenId = assistantIdOf(req.params.tokenId);
    if (tokenId === null) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid token id" });
      return noStore(res).status(404).json(agentErrorBody(AGENT_ERROR_CODE.assistantTokenNotFound, AGENT_ERROR.assistantTokenNotFound));
    }
    const detail = `token ${tokenId}`;
    if (!deps.assistants) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure", detail });
      reportAgentFailure(res, "assistantsUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.assistantsUnavailable, AGENT_ERROR.assistantsUnavailable));
    }
    try {
      const result = await deps.assistants.revokeToken(grant.userId, tokenId);
      const view = agentAssistantRevokedResponseSchema.parse(result);
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success", detail });
      return noStore(res).json(view);
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (/not in your account/i.test(message)) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "not found" });
        return noStore(res).status(404).json(agentErrorBody(AGENT_ERROR_CODE.assistantTokenNotFound, AGENT_ERROR.assistantTokenNotFound));
      }
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure", detail });
      reportAgentFailure(res, "assistantsUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.assistantsUnavailable, AGENT_ERROR.assistantsUnavailable));
    }
  });

  app.get("/api/agent/v1/assistants/activity", assistantsLimit, async (req, res) => {
    const action = "agent.assistant_activity_read";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!deps.assistants) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "assistantsUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.assistantsUnavailable, AGENT_ERROR.assistantsUnavailable));
    }
    try {
      const activity = await deps.assistants.listActivity(grant.userId);
      const view = agentAssistantActivityResponseSchema.parse({ activity });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "assistantsUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.assistantsUnavailable, AGENT_ERROR.assistantsUnavailable));
    }
  });

  // ---- AGENT-ACT-assistants-access (D-443 (2), D-630000): the grant owner's own assistant access ----
  // Same getAssistantAccess readout the person's GET /api/assistants/access route and /assistants
  // page read, always on the grant owner's own user id. Any live grant reads; the audit detail
  // carries the outcome only, never the plan, planLabel, tier or hasAccess.
  app.get("/api/agent/v1/assistants/access", assistantsLimit, async (req, res) => {
    const action = "agent.assistant_access_read";
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!deps.assistantsAccess) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "assistantAccessUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.assistantAccessUnavailable, AGENT_ERROR.assistantAccessUnavailable));
    }
    try {
      const access = await deps.assistantsAccess.load(grant.userId);
      const view = agentAssistantAccessResponseSchema.parse(access);
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(view);
    } catch {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "assistantAccessUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.assistantAccessUnavailable, AGENT_ERROR.assistantAccessUnavailable));
    }
  });

  // ---- AGENT-ACT-push-subscription-off (D-443 (2), D-1960): turn off one of the grant owner's own device subscriptions ----
  // Same push store delete the person's own Turn off notifications route uses, on a grant-bound actor
  // with the same canonical-person and suspended checks. The neutral off answer covers an absent,
  // revoked or another person's id; the audit event names no endpoint, key, subscription id or operation id.
  app.delete("/api/agent/v1/push/subscriptions/:subscriptionId", pushLimit, async (req, res) => {
    const action = "agent.push_subscription_off";
    if (!deps.enabled()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    if (deps.pushNotifications && !pushFlagOn()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    const parsed = pushSubscriptionDeleteInputSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid input" });
      return noStore(res).status(400).json(agentErrorBody(AGENT_ERROR_CODE.pushSubscriptionOffInvalid, AGENT_ERROR.pushSubscriptionOffInvalid));
    }
    if (!deps.pushNotifications) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      return pushUnavailable(res);
    }
    try {
      const result = await deps.pushNotifications.remove(grant.userId, grant.id, String(req.params.subscriptionId), parsed.data);
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(pushSubscriptionDeleteResponseSchema.parse(result));
    } catch (error) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      if (!pushRefusal(res, error)) return pushUnavailable(res);
    }
  });

  app.get("/api/seeker/agents/access", async (req, res) => {
    const identity = await deps.resolveIdentity(req);
    if (!identity) return noStore(res).status(401).json(agentErrorBody("sign_in_required", "Sign in to continue"));
    return noStore(res).json(seekerAgentAccessSchema.parse({
      available: deps.enabled() && deps.allowedUser(identity.account.id),
    }));
  });

  const seekerGuard = async (req: Request, res: Response): Promise<number | undefined> => {
    const identity = await deps.resolveIdentity(req);
    if (!identity) { noStore(res).status(401).json(agentErrorBody("sign_in_required", "Sign in to continue")); return undefined; }
    if (!deps.allowedUser(identity.account.id)) { noStore(res).status(404).json(agentErrorBody("not_found", "Not found")); return undefined; }
    return identity.account.id;
  };

  app.get("/api/seeker/agents", async (req, res) => {
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const userId = await seekerGuard(req, res);
    if (userId === undefined) return;
    const [grants, paused] = await Promise.all([deps.store.listGrants(userId), deps.store.isPaused(userId)]);
    noStore(res).json({
      agents: grants.map(g => listGrantView(g, paused, nowMs(), autoSendOn())),
      paused,
      autoSendAvailable: autoSendOn(),
    });
  });

  /** SKIPPY-6: the resumes the approval card can offer, newest first (the card's default). */
  app.get("/api/seeker/agents/resumes", async (req, res) => {
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const userId = await seekerGuard(req, res);
    if (userId === undefined) return;
    const resumes = await deps.listResumes(userId);
    noStore(res).json({ resumes: resumes.map(row => ({ id: row.id, fileName: row.fileName, createdAt: row.createdAt.toISOString() })) });
  });

  app.post("/api/seeker/agents", async (req, res) => {    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const userId = await seekerGuard(req, res);
    if (userId === undefined) return;
    const parsed = createAgentGrantInputSchema.safeParse(req.body);
    if (!parsed.success) return noStore(res).status(400).json(agentErrorBody("invalid_agent_input", parsed.error.issues[0]?.message ?? "Check the details and try again"));
    const input = parsed.data;
    const scopes = new Set<AgentScope>(input.scopes ?? ["lookup", "draft"]);
    const limits: AgentLimits = { ...AGENT_LIMIT_DEFAULTS, ...(input.limits ?? {}) };
    const days = input.expiresInDays ?? AGENT_EXPIRY_DEFAULT_DAYS;
    const key = newKey();
    try {
      const grant = await deps.store.createGrant({
        userId,
        name: input.name,
        keyPrefix: key.slice(0, 12),
        keyHash: hashKey(key),
        canLookup: scopes.has("lookup"),
        canDraft: scopes.has("draft"),
        canSend: scopes.has("send"),
        limits,
        expiresAt: new Date(nowMs() + days * DAY_MS),
      });
      event({ userId, grantId: grant.id, agentName: grant.name, action: "grant.create", outcome: "success", detail: `expires in ${days} day(s)` });
      // The one and only time the key is shown.
      noStore(res).status(201).json({ agent: grantView(grant, false, nowMs(), autoSendOn()), key });
    } catch {
      event({ userId, grantId: null, agentName: input.name.slice(0, 120), action: "grant.create", outcome: "failure" });
      reportAgentFailure(res, "failed");
      noStore(res).status(500).json(agentErrorBody("agent_create_failed", "The agent could not be created"));
    }
  });

  app.post("/api/seeker/agents/:id/revoke", async (req, res) => {
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const userId = await seekerGuard(req, res);
    if (userId === undefined) return;
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return noStore(res).status(400).json(agentErrorBody("unknown_agent", "Unknown agent"));
    const grant = await deps.store.getGrantForUser(userId, id); // ownership check: another seeker's agent is invisible
    if (!grant) return noStore(res).status(404).json(agentErrorBody("unknown_agent", "Unknown agent"));
    await deps.store.revokeGrant(userId, id, new Date(nowMs()));
    event({ userId, grantId: id, agentName: grant.name, action: "grant.revoke", outcome: "success" });
    noStore(res).json({ ok: true });
  });

  /**
   * SKIPPY-7 (D-201 (4), D-141): opt-in auto-send within the grant's limits.
   * Turned on only by the seeker in their session; requires the `send` scope.
   * Turning off is always allowed, including on a revoked or expired grant.
   */
  app.post("/api/seeker/agents/:id/auto-send", async (req, res) => {
    if (!deps.enabled() || !autoSendOn()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const userId = await seekerGuard(req, res);
    if (userId === undefined) return;
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return noStore(res).status(400).json(agentErrorBody("unknown_agent", "Unknown agent"));
    const grant = await deps.store.getGrantForUser(userId, id);
    if (!grant) return noStore(res).status(404).json(agentErrorBody("unknown_agent", "Unknown agent"));

    const parsed = setAgentAutoSendInputSchema.safeParse(req.body);
    if (!parsed.success) return noStore(res).status(400).json(agentErrorBody("invalid_auto_send_input", parsed.error.issues[0]?.message ?? "Check the details and try again"));
    const { enabled } = parsed.data;

    if (enabled && !grant.canSend) {
      return noStore(res).status(400).json(agentErrorBody(AGENT_ERROR_CODE.autoSendScope, AGENT_ERROR.autoSendScope));
    }

    await deps.store.setAutoSend(userId, id, enabled);
    event({ userId, grantId: id, agentName: grant.name, action: "grant.auto_send", outcome: "success", detail: enabled ? "on" : "off" });
    noStore(res).json({ ok: true, autoSend: enabled });
  });

  app.post("/api/seeker/agents/pause-all", async (req, res) => {
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const userId = await seekerGuard(req, res);
    if (userId === undefined) return;
    await deps.store.setPaused(userId, true, new Date(nowMs()));
    event({ userId, grantId: null, agentName: "(all agents)", action: "agents.pause_all", outcome: "success" });
    noStore(res).json({ ok: true, paused: true });
  });

  app.post("/api/seeker/agents/resume-all", async (req, res) => {
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const userId = await seekerGuard(req, res);
    if (userId === undefined) return;
    await deps.store.setPaused(userId, false, new Date(nowMs()));
    event({ userId, grantId: null, agentName: "(all agents)", action: "agents.resume_all", outcome: "success" });
    noStore(res).json({ ok: true, paused: false });
  });

  app.get("/api/seeker/agents/:id/drafts", async (req, res) => {
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const userId = await seekerGuard(req, res);
    if (userId === undefined) return;
    const id = Number(req.params.id);
    const grant = Number.isInteger(id) && id > 0 ? await deps.store.getGrantForUser(userId, id) : undefined;
    if (!grant) return noStore(res).status(404).json(agentErrorBody("unknown_agent", "Unknown agent"));
    const drafts = await deps.store.listDraftsByGrant(grant.id, 100);
    noStore(res).json({ drafts: drafts.map(draftView) });
  });

  app.get("/api/seeker/agents/:id/events", async (req, res) => {
    if (!deps.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const userId = await seekerGuard(req, res);
    if (userId === undefined) return;
    const id = Number(req.params.id);
    const grant = Number.isInteger(id) && id > 0 ? await deps.store.getGrantForUser(userId, id) : undefined;
    if (!grant) return noStore(res).status(404).json(agentErrorBody("unknown_agent", "Unknown agent"));
    const events = await deps.store.listEvents(userId, grant.id, 100);
    noStore(res).json({ events: events.map(eventView) });
  });

  // AGENT-PAY-backend (D-443, D-475): explicit per-agent payment settings.
  // AGENT_PAYMENT_GRANTS_ENABLED is "true" in wrangler.jsonc:128 and
  // VITE_AGENT_PAYMENT_GRANTS_ENABLED is "true" in deploy-pages.yml:184; the runtime
  // flag default false (shared/agentPaymentGrants.ts:14) is the rollback; AGENT-PAY-release
  // (row 0192, owner) is the remaining sandbox release proof. The lifetime spend
  // counter is read-only here and never reset.
  app.get("/api/seeker/agents/:id/payment-grant", paymentGrantLimit, async (req, res) => {
    if (!deps.enabled() || !payments.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const userId = await seekerGuard(req, res);
    if (userId === undefined) return;
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return noStore(res).status(400).json(agentErrorBody("unknown_agent", "Unknown agent"));
    try {
      return noStore(res).json(await payments.readGrantState(userId, id));
    } catch (error) {
      if (error instanceof AgentPaymentError) return noStore(res).status(error.status).json({ error: error.message, code: error.code });
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("payment_grant_unavailable", "Your agent payment settings are unavailable right now. Try again in a moment."));
    }
  });

  app.post("/api/seeker/agents/:id/payment-grant", paymentGrantLimit, async (req, res) => {
    if (!deps.enabled() || !payments.enabled()) return res.status(404).json(agentErrorBody("not_found", "Not found"));
    const userId = await seekerGuard(req, res);
    if (userId === undefined) return;
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return noStore(res).status(400).json(agentErrorBody("unknown_agent", "Unknown agent"));
    const body = req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body as Record<string, unknown> : null;
    if (!body || Object.keys(body).some(key => key !== "settings")) return noStore(res).status(400).json(agentErrorBody("payment_settings_only", "Send only the payment settings."));
    const parsed = agentPaymentGrantSettingsSchema.safeParse(body.settings);
    if (!parsed.success) {
      event({ userId, grantId: id, agentName: "(payment settings)", action: "grant.payment_settings", outcome: "denied", detail: "invalid_settings" });
      return noStore(res).status(400).json({ error: parsed.error.issues[0]?.message ?? "Check these payment limits and try again.", code: "invalid_settings" });
    }
    try {
      const state = await payments.saveGrantState(userId, id, parsed.data);
      event({ userId, grantId: id, agentName: "(payment settings)", action: "grant.payment_settings", outcome: "success", detail: state.settings.scopes.length ? `scopes=${state.settings.scopes.join(",")} cap=${state.settings.maxReferralsPerGrant}` : "off" });
      return noStore(res).json(state);
    } catch (error) {
      if (error instanceof AgentPaymentError) {
        if (error.code === "invalid_settings") event({ userId, grantId: id, agentName: "(payment settings)", action: "grant.payment_settings", outcome: "denied", detail: error.code });
        return noStore(res).status(error.status).json({ error: error.message, code: error.code });
      }
      reportAgentFailure(res, "unavailable");
      return noStore(res).status(503).json(agentErrorBody("payment_limits_save_failed", "Those payment limits did not save. Try again in a moment."));
    }
  });

  // ---- AGENT-ACT-moderation-appeal (D-443 (2), D-18000000): the grant owner's own moderation appeal ----
  // The same notice token, 14-day window, one-appeal-per-decision and decision-person rules the
  // person's /appeal/:token routes use, always on the grant owner's own id. The token and statement
  // travel only in the strict JSON body (never a URL path or query), so they cannot reach an access
  // log; the audit event carries the outcome only — never the token, its hash, the statement, the
  // decision kind/id, appeal id or reason.
  const appealLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: paymentLimit });

  app.post("/api/agent/v1/appeals", appealLimit, async (req, res) => {
    const action = "agent.appeal_submitted";
    if (!deps.enabled()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "missing send scope" });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.appealScope, AGENT_ERROR.appealScope));
    }
    const parsed = agentAppealBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid appeal body" });
      return noStore(res).status(400).json(agentErrorBody(AGENT_ERROR_CODE.appealStatement, AGENT_ERROR.appealStatement));
    }
    const unavailable = () => {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "appealUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.appealUnavailable, AGENT_ERROR.appealUnavailable));
    };
    if (!deps.appeal) return unavailable();
    try {
      const result = await deps.appeal.submit(grant.userId, parsed.data.token, parsed.data.statement);
      if (result.status === "invalid") {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid appeal" });
        return noStore(res).status(404).json(agentErrorBody(AGENT_ERROR_CODE.appealInvalid, AGENT_ERROR.appealInvalid));
      }
      if (result.status === "expired") {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "appeal window closed" });
        return noStore(res).status(409).json(agentErrorBody(AGENT_ERROR_CODE.appealExpired, AGENT_ERROR.appealExpired));
      }
      if (result.status === "already_submitted") {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "already submitted" });
        return noStore(res).status(409).json(agentErrorBody(AGENT_ERROR_CODE.appealSubmitted, AGENT_ERROR.appealSubmitted));
      }
      const view = agentAppealSubmittedSchema.parse({ appeal: { status: "submitted", submittedAt: result.submittedAt.toISOString() } });
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).status(201).json(view);
    } catch {
      return unavailable();
    }
  });

  app.post("/api/agent/v1/appeals/preview", appealLimit, async (req, res) => {
    const action = "agent.appeal_previewed";
    if (!deps.enabled()) return noStore(res).status(404).json(agentErrorBody("not_found", "Not found"));
    const grant = await agentGuard(req, res, action);
    if (!grant) return;
    if (!grant.canSend) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "missing send scope" });
      return noStore(res).status(403).json(agentErrorBody(AGENT_ERROR_CODE.appealScope, AGENT_ERROR.appealScope));
    }
    const parsed = agentAppealPreviewBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid appeal body" });
      return noStore(res).status(400).json(agentErrorBody(AGENT_ERROR_CODE.appealStatement, AGENT_ERROR.appealStatement));
    }
    const unavailable = () => {
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "failure" });
      reportAgentFailure(res, "appealUnavailable");
      return noStore(res).status(503).json(agentErrorBody(AGENT_ERROR_CODE.appealUnavailable, AGENT_ERROR.appealUnavailable));
    };
    if (!deps.appeal) return unavailable();
    try {
      const resolved = await deps.appeal.preview(grant.userId, parsed.data.token);
      if (resolved.status === "invalid" || !resolved.preview) {
        event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "denied", detail: "invalid appeal" });
        return noStore(res).status(404).json(agentErrorBody(AGENT_ERROR_CODE.appealInvalid, AGENT_ERROR.appealInvalid));
      }
      const view = moderationAppealPreviewSchema.parse(resolved.preview);
      event({ userId: grant.userId, grantId: grant.id, agentName: grant.name, action, outcome: "success" });
      return noStore(res).json(view);
    } catch {
      return unavailable();
    }
  });
}
