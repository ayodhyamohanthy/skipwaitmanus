import { z } from "zod";
import { assistantAccessSchema } from "./assistant";
import { acceptedAskCostSchema, bandedAskQuoteSchema, type BandedAskQuote } from "./acceptedAskCost";
import { ASK_DRAFT_NOTE_LIMIT } from "./askDraft";
import { APPEAL_STATEMENT_MAX, APPEAL_STATEMENT_MIN, APPEAL_TOKEN_PATTERN } from "./appeals";
import { ASK_INVITE_CLAIM_OUTCOMES, ASK_INVITE_TOKEN_PATTERN } from "./askInvites";
import { COMPANY_SLUG_PATTERN, companyIdentityFieldsSchema } from "./companies";
import { companyResponseTimeResponseSchema, type CompanyResponseTimeResponse } from "./companyResponseTime";
import { ASK_WORK_ITEM_KINDS, askWorkItemSchema, MAX_ASK_WORK_ITEMS } from "./askWorkItems";
import { dmSendBlockSchema } from "./directMessages";
import { atsEmployerCapabilitySchema, atsEmployerConnectionStatusSchema, atsEmployerConsentFieldSchema, atsEmployerProviderSchema, atsEmployerSubmissionStateSchema, atsEmployerSubmitErrorCodeSchema, atsEmployerTruthLabelSchema } from "./atsEmployerSubmit";
import { agentPaymentGrantSettingsSchema } from "./agentPaymentGrants";
import { WALLET_PLAN_IDS } from "./billingCatalog";
import { creditsLedgerSchema } from "./creditLedger";
import { jobFunctionFieldSchema, jobFunctionSchema, jobLevelSchema, referrerAreaSchema, referrerAreasInputSchema, referrerLevelsInputSchema } from "./jobFunctions";
import { openAskSlotsSchema } from "./openAskSlots";
import { supplyRewardSummarySchema } from "./supplyReward";
import type { OpenReferralDecisionInput, OpenReferralDecisionResult, OpenReferralSeekerInbox } from "./openToReferrals";
import { referralProgressUpdateStatuses, referralStatuses } from "./referral";
import {
  referHandoffColleagueEmailSchema, referHandoffErrorCopy, referHandoffResultSchema, referrerHandoffNoteSchema,
} from "./referHandoff";
import { inboxDirectFlagSchema } from "./requestInboxLink";
import { requestShareTokenSchema } from "./requestSharing";
import type { ReferralOutcomeState, ReferralOutcomeWriteResult } from "./referralOutcomes";
import { vouchPastEmployerSchema } from "./vouchEvidence";
import { vouchBasisSchema, type VouchBasis } from "./referralVouch";
import { referrerSearchAggregateSchema, referrerSearchResultsSchema, referrerSearchSenderInterestSchema } from "./referrerSearch";
import { isPassReasonCode, type PassReasonCode } from "./passReasons";
import { givingCardOwnerResponseSchema, givingCardPublicResponseSchema, givingCardWriteSchema } from "./givingCard";
import { CITY_MAX, COUNTRIES_MAX, GOAL_NAMES, LEVELS, LINK_KINDS, MAX_ROLES, ROLES, VISA_OPTIONS } from "./seekerSetup";
import { savedJobAlertSchema } from "./seekerJobAlerts";
import { opportunityAskRuleAnswersSchema, opportunityAskRulesSchema, opportunityRulesVersionSchema } from "./opportunityAskRules";
import { lockedAskAttachmentSchema, referralContactSchema, referrerAskAttachmentSchema } from "./referrerAskView";
import { seekerSignalResultSchema } from "./twoSidedScoring";
import {
  verifiedHistoryMeSchema, verifiedHistoryRevokeSchema, verifiedHistoryShareCreateSchema,
} from "@shared/verifiedHistory";

/*
 * Skippy step 5 (D-141): a seeker's own AI agents, granted by the seeker in
 * their signed-in session. Draft-only in this step: an agent may look up
 * companies and prices and draft an ask. Sending is NOT in this step and
 * agents can never buy credits or plans. The key is shown once and stored
 * hashed; every call is in an audit log the seeker can read.
 */

/** Agent key format: "swa_" + 64 hex chars (32 random bytes). Shown once at grant time. */
export const AGENT_KEY_PREFIX = "swa_";
export const AGENT_KEY_PATTERN = /^swa_[0-9a-f]{64}$/;

/** Signed-in account availability only; reveals no grants, keys or allowlist entries. */
export const seekerAgentAccessSchema = z.strictObject({ available: z.boolean() });
export type SeekerAgentAccess = z.infer<typeof seekerAgentAccessSchema>;

/**
 * Scopes. `send` (SKIPPY-6, D-290 (1)) is off by default and only lets an agent
 * *request* a send: the seeker approves every one in their own session.
 */
export const AGENT_SCOPES = ["lookup", "draft", "send"] as const;
export type AgentScope = (typeof AGENT_SCOPES)[number];

/** Per-agent call caps, lower than a person's (a person can send 30 messages an hour). */
export const AGENT_HOURLY_CALL_CAP = 20;
export const AGENT_DAILY_CALL_CAP = 60;

/**
 * D-290 (3) send caps, counted per grant at approve time under the grant row
 * lock so concurrent approvals cannot pass them. They replace MCP's 120 a
 * minute for sends only; the call caps above still bound every agent call.
 */
export const AGENT_SEND_HOURLY_CAP = 20;
export const AGENT_SEND_DAILY_CAP = 60;

/**
 * D-290 (3): one referral per request until the D-219 band mapping is settled.
 * The approve path refuses a request whose fresh quote costs more.
 */
export const AGENT_SEND_PER_REQUEST_CEILING = 1;

/**
 * D-178.mcp-grant: the approvals-queue `provider` an MCP `propose_ask` writes
 * when the caller holds a D-141 grant. Such a row was proposed under the
 * grant's draft scope (D-290 A5: an OAuth grant is look up and draft, and the
 * consent page promises an unverified client read and draft only), so its
 * approve needs `canDraft`; a REST send request (provider "agent") needs `canSend`.
 */
export const MCP_GRANT_PROVIDER = "mcp";

export const AGENT_EXPIRY_DEFAULT_DAYS = 7;
export const AGENT_EXPIRY_MAX_DAYS = 30;

/** Changeable defaults the grant screen starts from (D-141 names the knobs, not the numbers). */
export const AGENT_LIMIT_DEFAULTS = { creditsPerAsk: 10, creditsPerDay: 20, creditsPerWeek: 50, asksPerDay: 3 } as const;
export const AGENT_LIMIT_MAX = { creditsPerAsk: 200, creditsPerDay: 500, creditsPerWeek: 1000, asksPerDay: 10 } as const;

const limitSchema = (max: number) => z.number().int().min(1).max(max);

export const agentLimitsSchema = z.strictObject({
  creditsPerAsk: limitSchema(AGENT_LIMIT_MAX.creditsPerAsk),
  creditsPerDay: limitSchema(AGENT_LIMIT_MAX.creditsPerDay),
  creditsPerWeek: limitSchema(AGENT_LIMIT_MAX.creditsPerWeek),
  asksPerDay: limitSchema(AGENT_LIMIT_MAX.asksPerDay),
});
export type AgentLimits = z.infer<typeof agentLimitsSchema>;

export const createAgentGrantInputSchema = z.strictObject({
  name: z.string().trim().min(1, "Name the agent").max(120),
  scopes: z.array(z.enum(AGENT_SCOPES)).min(1, "Pick at least one permission").max(AGENT_SCOPES.length).optional(),
  limits: agentLimitsSchema.partial().optional(),
  expiresInDays: z.number().int().min(1).max(AGENT_EXPIRY_MAX_DAYS).optional(),
});
export type CreateAgentGrantInput = z.infer<typeof createAgentGrantInputSchema>;

export const agentDraftInputSchema = z.strictObject({
  companySlug: z.string().trim().regex(/^[a-z0-9-]{1,48}$/, "Choose a company from the list"),
  targetRoleUrl: z.string().trim().min(1).max(2048),
  note: z.string().max(2000).optional(),
});
export type AgentDraftInput = z.infer<typeof agentDraftInputSchema>;

/** D-443 (2), AGENT-ACT-smart-pitch: the same resume-grounded starting draft the ask composer offers. */
export const agentSmartPitchInputSchema = z.strictObject({
  attachmentId: z.number().int().positive(),
  targetRoleUrl: z.string().trim().min(1).max(2048),
  companyDomain: z.string().trim().regex(/^[a-z0-9][a-z0-9.-]{1,251}[a-z0-9]$/i).optional(),
});
export type AgentSmartPitchInput = z.infer<typeof agentSmartPitchInputSchema>;
export const agentSmartPitchResultSchema = z.strictObject({ draft: z.string().min(1).max(4000) });
export type AgentSmartPitchResult = z.infer<typeof agentSmartPitchResultSchema>;

export const setAgentAutoSendInputSchema = z.strictObject({
  enabled: z.boolean(),
});
export type SetAgentAutoSendInput = z.infer<typeof setAgentAutoSendInputSchema>;

export type AgentDraftStatus = "draft" | "discarded";

/** What the seeker's screen and the agent itself may know about a grant. Never the key. */
export type AgentGrantView = {
  id: number;
  name: string;
  keyPrefix: string;
  scopes: AgentScope[];
  limits: AgentLimits;
  autoSend: boolean;
  status: "active" | "paused" | "expired" | "revoked";
  expiresAt: string;
  lastUsedAt: string | null;
  createdAt: string;
};

export type AgentDraftView = {
  id: number;
  companySlug: string;
  targetRoleUrl: string;
  note: string;
  jobLevel: number;
  creditCost: number;
  status: AgentDraftStatus;
  createdAt: string;
};

/**
 * SKIPPY-6: what an agent gets back when it asks the seeker to approve a send.
 * In SKIPPY-7, if autoSend is enabled and approved by server, status is "approved"
 * with requestId; if parked, status is "pending" with note.
 */
export type AgentSendRequestView = {
  approvalId: number;
  status: "pending" | "approved";
  creditCost: number;
  expiresAt: string;
  requestId?: number;
  note?: string;
};

/**
 * D-1157 (AGENT-ACT-request-review-state): whether a pending request is waiting
 * or picked up for review. `under_review` needs a current, unexpired D-038 claim
 * by the current assignee; `null` means non-pending, legacy or unproven. It never
 * names the employee and promises neither acceptance nor a referral (D-153).
 */
export const agentReviewStateSchema = z.enum(["waiting", "under_review"]);
export type AgentReviewState = z.infer<typeof agentReviewStateSchema>;

/**
 * D-178.read (D-290 R9 parity): what an agent may know about the seeker's own
 * referral requests. These are the fields the seeker's own /requests page
 * shows, minus every referrer identity field (D-019(e)): no referrer id, name
 * or title, before or after acceptance. Another account's request is never
 * listed, and the route only ever reads the token owner's own rows.
 * D-1157 adds the optional reviewState; old payloads without it still validate.
 */
export const agentRequestViewSchema = z.strictObject({
  id: z.number().int().nonnegative(),
  title: z.string().max(200).nullable(),
  targetRoleUrl: z.string().max(2048).nullable(),
  companyDomain: z.string().max(255),
  compensation: z.string().max(200).nullable(),
  status: z.string().max(40),
  queueStatus: z.enum(["available_for_review", "waiting_for_coverage", "held_for_credit"]).nullable(),
  waitingForCoverage: z.boolean(),
  /** D-443 (2), D-627: the request waits for its owner's one-tap reconfirm (D-193/D-411); boolean only, no identity. */
  awaitingReconfirm: z.boolean(),
  referrerMessage: z.string().max(2000).nullable(),
  unreadMessageCount: z.number().int().nonnegative(),
  attachmentCount: z.number().int().nonnegative(),
  createdAt: z.string(),
  updatedAt: z.string(),
  reviewState: agentReviewStateSchema.nullable().optional(),
  /**
   * AGENT-ACT-coverage-invite (D-443 (2), D-1004): the grant owner's own active
   * company-coverage invitation code on their waiting request, the same code
   * GET /api/company-referrals/mine returns. Absent means no active code
   * (covered, non-waiting, expired or another account's row).
   */
  coverageInviteCode: z.string().max(64).optional(),
});
export type AgentRequestView = z.infer<typeof agentRequestViewSchema>;
export const agentRequestsResponseSchema = z.strictObject({ requests: z.array(agentRequestViewSchema) });
export type AgentRequestsResponse = z.infer<typeof agentRequestsResponseSchema>;

/**
 * D-1157: the private MCP `list_my_requests` projection for a grant-backed call.
 * Same whitelisted fields as before plus the optional reviewState; legacy `sw_`
 * payloads without it still validate.
 */
export const agentMcpRequestSchema = z.strictObject({
  id: z.number().int().positive().nullable(),
  jobTitle: z.string().max(200).nullable(),
  company: z.string().max(200).nullable(),
  status: z.string().max(40).nullable(),
  createdAt: z.iso.datetime().nullable(),
  updatedAt: z.iso.datetime().nullable(),
  reviewState: agentReviewStateSchema.nullable().optional(),
});
export type AgentMcpRequest = z.infer<typeof agentMcpRequestSchema>;
export const agentMcpRequestsResponseSchema = z.strictObject({
  requests: z.array(agentMcpRequestSchema),
  truncated: z.boolean(),
});
export type AgentMcpRequestsResponse = z.infer<typeof agentMcpRequestsResponseSchema>;

/**
 * D-443 (2), D-620: what `POST /api/agent/v1/requests/<id>/withdraw` answers. A
 * field whitelist: the request id and the withdrawn state only, never a credit
 * summary, referrer, account or payment field.
 */
export const agentWithdrawResultSchema = z.strictObject({
  requestId: z.number().int().positive(),
  status: z.literal("withdrawn"),
});
export type AgentWithdrawResultView = z.infer<typeof agentWithdrawResultSchema>;

/**
 * D-443 (2), D-634: the accepted referral conversation view an agent may read.
 * A field whitelist matching the person's own route: message id, body, time,
 * `isMine` relative to the grant owner and the read-time money-request flag;
 * never a sender or recipient id, name or email.
 */
export const agentConversationMessageSchema = z.strictObject({
  id: z.number().int().positive(),
  body: z.string(),
  createdAt: z.string(),
  isMine: z.boolean(),
  moneyRequest: z.literal(true).optional(),
});
export type AgentConversationMessageView = z.infer<typeof agentConversationMessageSchema>;

export const agentConversationViewSchema = z.strictObject({
  messages: z.array(agentConversationMessageSchema),
  progressStatus: z.string().nullable(),
  referenceId: z.string().nullable(),
});
export type AgentConversationView = z.infer<typeof agentConversationViewSchema>;

/**
 * D-443 (2), D-634: what `POST /api/agent/v1/requests/<id>/conversation`
 * answers. `replayed` is true when an Idempotency-Key retry returned the same
 * stored message without sending or notifying again.
 */
export const agentConversationSendResultSchema = z.strictObject({
  message: agentConversationMessageSchema,
  replayed: z.boolean(),
});
export type AgentConversationSendResultView = z.infer<typeof agentConversationSendResultSchema>;

/**
 * D-443 (2), D-867 (AGENT-ACT-dms): the agent's view of the grant owner's own
 * direct-message threads — the same fields the person's own /api/dms routes
 * return, never another account's threads.
 */
export const agentDmThreadSummarySchema = z.strictObject({
  counterpartUserId: z.number().int().positive().max(2_147_483_647),
  counterpartLabel: z.string().max(120),
  lastMessageBody: z.string().max(3000),
  lastMessageIsMine: z.boolean(),
  lastMessageAt: z.iso.datetime(),
  unreadCount: z.number().int().nonnegative(),
});
export type AgentDmThreadSummary = z.infer<typeof agentDmThreadSummarySchema>;
export const agentDmThreadsResponseSchema = z.strictObject({ threads: z.array(agentDmThreadSummarySchema) });
export type AgentDmThreadsResponse = z.infer<typeof agentDmThreadsResponseSchema>;
export const agentDmThreadMessageSchema = z.strictObject({
  id: z.number().int().positive().max(2_147_483_647),
  body: z.string().max(3000),
  createdAt: z.iso.datetime(),
  isMine: z.boolean(),
  moneyRequest: z.literal(true).optional(),
});
export type AgentDmThreadMessage = z.infer<typeof agentDmThreadMessageSchema>;
export const agentDmThreadResponseSchema = z.strictObject({
  thread: z.strictObject({
    counterpartUserId: z.number().int().positive().max(2_147_483_647),
    counterpartLabel: z.string().max(120),
    messages: z.array(agentDmThreadMessageSchema),
  }),
  sendBlock: dmSendBlockSchema.nullable(),
});
export type AgentDmThreadResponse = z.infer<typeof agentDmThreadResponseSchema>;
export const agentDmSendResponseSchema = z.strictObject({
  message: z.strictObject({
    id: z.number().int().positive().max(2_147_483_647),
    replayed: z.boolean(),
  }),
});
export type AgentDmSendResponse = z.infer<typeof agentDmSendResponseSchema>;

/**
 * D-443 (2), D-629: the agent interest routes speak the person's own strict
 * "Interested in you" schemas unchanged (shared/openToReferrals.ts, the banded
 * quote schema) so an assistant sees the same inbox, quote and result fields.
 */
export type AgentInterestInboxView = OpenReferralSeekerInbox;
export type AgentInterestQuoteView = BandedAskQuote;
export type AgentInterestDecisionInput = OpenReferralDecisionInput;
export type AgentInterestDecisionResult = OpenReferralDecisionResult;

/**
 * D-443 (2), D-635 (AGENT-ACT-progress): what `POST /api/agent/v1/requests/<id>/progress`
 * answers. A strict view of the store's progress fields only — no internal job-seeker id,
 * company domain or role title leaks to the agent.
 */
export const agentProgressResultSchema = z.strictObject({
  status: z.enum(referralProgressUpdateStatuses),
  revision: z.number().int(),
  replayed: z.boolean(),
  changed: z.boolean(),
});
export type AgentProgressResultView = z.infer<typeof agentProgressResultSchema>;

/**
 * D-443 (2), AGENT-ACT-outcomes: the agent outcome routes speak the person's own
 * strict outcome schemas unchanged (shared/referralOutcomes.ts), so an assistant
 * sees the same state and write receipt fields the person's own routes return.
 */
export type AgentOutcomeStateView = ReferralOutcomeState;
export type AgentOutcomeWriteResultView = ReferralOutcomeWriteResult;

/**
 * D-443 (2), D-630 (AGENT-ACT-confirm-referred): what
 * `POST /api/agent/v1/requests/<id>/confirm-referred` answers. The store's own
 * `{ confirmed, replayed }` only: a first confirm is `{ confirmed: true, replayed: false }`
 * and an idempotent retry is `{ confirmed: false, replayed: true }`.
 */
export const agentConfirmReferredResultSchema = z.strictObject({
  confirmed: z.boolean(),
  replayed: z.boolean(),
});
export type AgentConfirmReferredResultView = z.infer<typeof agentConfirmReferredResultSchema>;

/**
 * D-443 (2), D-2700000 (AGENT-ACT-referrer-step-back): what
 * `POST /api/agent/v1/requests/<id>/step-back` answers — the person route's own
 * `{ steppedBack, reason }` shape: a first step-back is `{ steppedBack: true,
 * reason: "stepped_back" }`, and a request that is already reopened or not in an
 * accepted state answers `{ steppedBack: false, reason: null }`.
 */
export const agentReferrerStepBackResultSchema = z.strictObject({
  steppedBack: z.boolean(),
  reason: z.string().nullable(),
});
export type AgentReferrerStepBackResultView = z.infer<typeof agentReferrerStepBackResultSchema>;
/**
 * D-443 (2), D-2600000 (AGENT-ACT-extend-referred-deadline): what
 * `POST /api/agent/v1/requests/<id>/extend-referred-deadline` answers. The store's own
 * `{ extended, replayed }` only: a first extension is `{ extended: true, replayed: false }`
 * and a repeat on the same acceptance is `{ extended: false, replayed: true }`. Never a
 * `jobSeekerId` or a deadline timestamp.
 */
export const agentExtendReferredDeadlineResponseSchema = z.strictObject({
  extended: z.boolean(),
  replayed: z.boolean(),
});
export type AgentExtendReferredDeadlineResponse = z.infer<typeof agentExtendReferredDeadlineResponseSchema>;
/**
 * D-443 (2), D-2600000 (AGENT-ACT-extend-referred-deadline): the 409 body for a passed deadline
 * or a state conflict — the service's own message and its sanitized `{ status, revision }` state,
 * never a deadline timestamp or another person's state.
 */
export const agentExtendReferredDeadlineConflictSchema = z.strictObject({
  error: z.string().trim().min(1).max(500),
  currentState: z.strictObject({ status: z.string(), revision: z.number().int() }).optional(),
});
export type AgentExtendReferredDeadlineConflict = z.infer<typeof agentExtendReferredDeadlineConflictSchema>;

/**
 * D-443 (2), D-722 (AGENT-ACT-blocks): what the agent block routes answer. The list entry is a
 * strict whitelist (id, reason, createdAt only): the agent never learns the other account id,
 * name or email. Create reports the store's own `created` flag; remove answers `{ unblocked: true }`.
 */
export const agentBlockEntrySchema = z.strictObject({
  id: z.number().int().positive(),
  reason: z.string().max(255).nullable(),
  createdAt: z.iso.datetime(),
});
export type AgentBlockEntryView = z.infer<typeof agentBlockEntrySchema>;

export const agentBlockListSchema = z.strictObject({
  blocks: z.array(agentBlockEntrySchema),
});
export type AgentBlockListView = z.infer<typeof agentBlockListSchema>;

export const agentBlockCreateResultSchema = z.strictObject({
  blocked: z.literal(true),
  created: z.boolean(),
  id: z.number().int().positive(),
});
export type AgentBlockCreateResultView = z.infer<typeof agentBlockCreateResultSchema>;

export const agentBlockRemoveResultSchema = z.strictObject({
  unblocked: z.literal(true),
});
export type AgentBlockRemoveResultView = z.infer<typeof agentBlockRemoveResultSchema>;

/**
 * D-443 (2), D-6501 (AGENT-ACT-follow): the grant owner's follow state for another member,
 * the same six fields the person's own /api/users/:userId/follow-state route returns
 * (`followers`, `followingCount`, `isFollowingViewer`, `isFollowingTarget`, `isMutual`,
 * `joinedMonthYear`). Follow and unfollow add `following`; no follower identity is exposed.
 */
export const agentFollowStateSchema = z.strictObject({
  followers: z.number().int().nonnegative(),
  followingCount: z.number().int().nonnegative(),
  isFollowingViewer: z.boolean(),
  isFollowingTarget: z.boolean(),
  isMutual: z.boolean(),
  joinedMonthYear: z.string().max(40),
});
export type AgentFollowStateView = z.infer<typeof agentFollowStateSchema>;

export const agentFollowResultSchema = z.strictObject({
  following: z.boolean(),
  followers: z.number().int().nonnegative(),
  followingCount: z.number().int().nonnegative(),
  isFollowingViewer: z.boolean(),
  isFollowingTarget: z.boolean(),
  isMutual: z.boolean(),
  joinedMonthYear: z.string().max(40),
});
export type AgentFollowResultView = z.infer<typeof agentFollowResultSchema>;

/**
 * D-443 (2), D-930 (AGENT-ACT-talent-hides): the grant owner's own companies hidden from employer
 * talent discovery. The list entry is the same `SeekerTalentHide` shape the person's own
 * `/api/talent/hides` returns (`id`, `companyId`, `companyName`, `companyDomain`, `createdAt`);
 * adding answers the resolved hide with its `created` flag (never `revokedEmployers`); removing
 * answers `{ removed: true }`.
 */
export const agentTalentHideSchema = z.strictObject({
  id: z.number().int().positive().max(2_147_483_647),
  companyId: z.number().int().positive().max(2_147_483_647).nullable(),
  companyName: z.string().min(1).max(160),
  companyDomain: z.string().min(1).max(255).nullable(),
  createdAt: z.iso.datetime(),
});
export type AgentTalentHideView = z.infer<typeof agentTalentHideSchema>;

export const agentTalentHideListSchema = z.strictObject({
  hides: z.array(agentTalentHideSchema),
});
export type AgentTalentHideListView = z.infer<typeof agentTalentHideListSchema>;

export const agentTalentHideAddResultSchema = z.strictObject({
  hide: z.strictObject({
    id: z.number().int().positive().max(2_147_483_647),
    companyId: z.number().int().positive().max(2_147_483_647).nullable(),
    companyName: z.string().min(1).max(160),
    companyDomain: z.string().min(1).max(255).nullable(),
    created: z.boolean(),
  }),
});
export type AgentTalentHideAddResultView = z.infer<typeof agentTalentHideAddResultSchema>;

export const agentTalentHideRemoveResultSchema = z.strictObject({
  removed: z.literal(true),
});
export type AgentTalentHideRemoveResultView = z.infer<typeof agentTalentHideRemoveResultSchema>;

/**
 * D-443 (2), D-1953 (AGENT-ACT-talent-consent): the grant owner's own employer talent-discovery
 * consent and access history through the same server/db.ts store the person's tRPC
 * `talentConsent` procedures call. The state is the store's own preview fields plus `active`,
 * `selectedFields`, `history` rows (fields parsed, dates ISO) and the hide list; access history is
 * the person's own unlock rows. Grant, revoke and revoke-employer need the `send` scope; reads need
 * no scope. The response never carries another person's rows, a policy text body or a field value
 * beyond the stored field names.
 */
export const AGENT_TALENT_CONSENT_UNAVAILABLE = "Your talent-discovery consent is unavailable right now. Try again in a moment.";
const agentTalentFieldSchema = z.enum(["headline", "location", "skills", "experience", "expertise"]);

export const agentTalentConsentHistoryRowSchema = z.strictObject({
  id: z.number().int().positive().max(2_147_483_647),
  policyVersion: z.string().min(1).max(32),
  disclosedFields: z.array(agentTalentFieldSchema),
  source: z.string().min(1).max(80),
  grantedAt: z.iso.datetime().nullable(),
  revokedAt: z.iso.datetime().nullable(),
  revocationReason: z.string().max(255).nullable(),
});
export type AgentTalentConsentHistoryRow = z.infer<typeof agentTalentConsentHistoryRowSchema>;

export const agentTalentConsentStateSchema = z.strictObject({
  policyVersion: z.string().min(1).max(32),
  availableFields: z.array(agentTalentFieldSchema),
  audience: z.string().min(1).max(160),
  purpose: z.string().min(1).max(255),
  retentionDays: z.number().int().positive(),
  contactFlow: z.string().min(1).max(255),
  paidUnlockInvolved: z.boolean(),
  unlockCreditCost: z.number().int().nonnegative(),
  unlockDays: z.number().int().positive(),
  active: z.boolean(),
  selectedFields: z.array(agentTalentFieldSchema),
  history: z.array(agentTalentConsentHistoryRowSchema),
  hides: z.array(agentTalentHideSchema),
});
export type AgentTalentConsentStateView = z.infer<typeof agentTalentConsentStateSchema>;

export const agentTalentAccessHistoryRowSchema = z.strictObject({
  id: z.number().int().positive().max(2_147_483_647),
  employerUserId: z.number().int().positive().max(2_147_483_647),
  employerCompanyName: z.string().min(1).max(160),
  consentPolicyVersion: z.string().min(1).max(32),
  disclosedFields: z.array(agentTalentFieldSchema),
  unlockedAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
  revokedAt: z.iso.datetime().nullable(),
  revocationReason: z.string().max(255).nullable(),
});
export type AgentTalentAccessHistoryRow = z.infer<typeof agentTalentAccessHistoryRowSchema>;

export const agentTalentAccessHistorySchema = z.strictObject({
  history: z.array(agentTalentAccessHistoryRowSchema),
});
export type AgentTalentAccessHistoryView = z.infer<typeof agentTalentAccessHistorySchema>;

export const agentTalentConsentGrantSchema = z.strictObject({
  policyVersion: z.string().max(32),
  disclosedFields: z.array(agentTalentFieldSchema).min(1),
});
export type AgentTalentConsentGrantInput = z.infer<typeof agentTalentConsentGrantSchema>;

export const agentTalentConsentRevokeSchema = z.strictObject({
  reason: z.string().max(255).optional(),
});
export type AgentTalentConsentRevokeInput = z.infer<typeof agentTalentConsentRevokeSchema>;

export const agentTalentConsentRevokeEmployerSchema = z.strictObject({
  employerUserId: z.number().int().positive(),
});
export type AgentTalentConsentRevokeEmployerInput = z.infer<typeof agentTalentConsentRevokeEmployerSchema>;

export const agentTalentConsentGrantResultSchema = z.strictObject({
  consent: z.strictObject({
    active: z.literal(true),
    consentId: z.number().int().positive().max(2_147_483_647),
    disclosedFields: z.array(agentTalentFieldSchema),
  }),
});
export type AgentTalentConsentGrantResultView = z.infer<typeof agentTalentConsentGrantResultSchema>;

export const agentTalentConsentRevokeResultSchema = z.strictObject({
  active: z.literal(false),
});
export type AgentTalentConsentRevokeResultView = z.infer<typeof agentTalentConsentRevokeResultSchema>;

export const agentTalentConsentRevokeEmployerResultSchema = z.strictObject({
  revoked: z.literal(true),
});
export type AgentTalentConsentRevokeEmployerResultView = z.infer<typeof agentTalentConsentRevokeEmployerResultSchema>;

/**
 * D-443 (2), D-734 (AGENT-ACT-company-alerts): the grant owner's own watched-company alerts,
 * through the same store the person's own `/api/seeker-alerts` routes use. The view is a strict
 * whitelist — `id`, `companyDomain`, `paused`, `notifiedAt`, `createdAt` only, never `userId`;
 * saving answers `{ alert }`, and removing answers `{ deleted: true, id }`.
 */
const agentCompanyAlertIdSchema = z.number().int().positive().max(2_147_483_647);
export const agentCompanyAlertSchema = z.strictObject({
  id: agentCompanyAlertIdSchema,
  companyDomain: z.string().trim().min(1).max(253),
  paused: z.boolean(),
  notifiedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
});
export type AgentCompanyAlertView = z.infer<typeof agentCompanyAlertSchema>;

export const agentCompanyAlertListResponseSchema = z.strictObject({
  alerts: z.array(agentCompanyAlertSchema),
});
export type AgentCompanyAlertListResponse = z.infer<typeof agentCompanyAlertListResponseSchema>;

export const agentCompanyAlertInputSchema = z.strictObject({
  companyDomain: z.string().trim().min(1).max(253),
});
export type AgentCompanyAlertInput = z.infer<typeof agentCompanyAlertInputSchema>;

export const agentCompanyAlertPauseInputSchema = z.strictObject({
  paused: z.boolean(),
});
export type AgentCompanyAlertPauseInput = z.infer<typeof agentCompanyAlertPauseInputSchema>;

export const agentCompanyAlertResponseSchema = z.strictObject({
  alert: agentCompanyAlertSchema,
});
export type AgentCompanyAlertResponse = z.infer<typeof agentCompanyAlertResponseSchema>;

export const agentCompanyAlertDeleteResponseSchema = z.strictObject({
  deleted: z.literal(true),
  id: agentCompanyAlertIdSchema,
});
export type AgentCompanyAlertDeleteResponse = z.infer<typeof agentCompanyAlertDeleteResponseSchema>;

export type AgentEventView = {
  id: number;
  agentName: string;
  action: string;
  outcome: "success" | "denied" | "failure";
  detail: string | null;
  createdAt: string;
};

/**
 * D-443 (2), AGENT-ACT-agent-events (D-21000000): one row of the calling grant's own activity
 * events on the grant surface — the same fields `AgentEventView` and `eventView` map for the
 * person's GET /api/seeker/agents/:id/events route and the /agents Activity panel.
 */
export const agentAgentEventSchema = z.strictObject({
  id: z.number().int().positive(),
  agentName: z.string(),
  action: z.string(),
  outcome: z.enum(["success", "denied", "failure"]),
  detail: z.string().nullable(),
  createdAt: z.string(),
});
export type AgentAgentEvent = z.infer<typeof agentAgentEventSchema>;

/** GET /api/agent/v1/events: the calling grant's own activity events, the same { events } the person route answers. */
export const agentAgentEventsResponseSchema = z.strictObject({
  events: z.array(agentAgentEventSchema),
});
export type AgentAgentEventsResponse = z.infer<typeof agentAgentEventsResponseSchema>;

/**
 * D-443 (2), D-764 (AGENT-ACT-profile): strict body for `PUT /api/agent/v1/profile`.
 * Every field is optional and bounded to what `updateMyProfile` accepts; handle
 * uniqueness, the reserved words, the open-to ceiling, visibility and trimming stay
 * single-sourced in `updateMyProfile`, so an agent changes the same rows the person does.
 */
export const agentProfileUpdateSchema = z.strictObject({
  headline: z.string().max(180).optional(),
  currentTitle: z.string().max(180).optional(),
  location: z.string().max(180).optional(),
  bio: z.string().max(2000).optional(),
  skills: z.string().max(1000).optional(),
  openTo: z.array(z.string().trim().min(1).max(60)).max(5).optional(),
  handle: z.string().max(64).nullable().optional(),
  profileVisibility: z.enum(["public", "link", "private"]).optional(),
});
export type AgentProfileUpdate = z.infer<typeof agentProfileUpdateSchema>;

/**
 * D-443 (2), D-764: strict body for `POST /api/agent/v1/work-items`, and for
 * `PATCH /api/agent/v1/work-items/<itemId>` with every field optional. The same
 * fields and bounds `validateWorkItemInput` in server/db.ts accepts; the plan's
 * showcase cap and every ownership rule stay in `createWorkItem`/`updateWorkItem`.
 */
export const agentWorkItemCreateSchema = z.strictObject({
  title: z.string().trim().min(1).max(160),
  kind: z.enum(ASK_WORK_ITEM_KINDS).optional(),
  source: z.string().max(80).optional(),
  url: z.string().trim().max(2048).regex(/^https?:\/\/[^\s/$.?#].[^\s]*$/i).nullable().optional(),
  pinned: z.boolean().optional(),
  visibleOnProfile: z.boolean().optional(),
});
export type AgentWorkItemCreate = z.infer<typeof agentWorkItemCreateSchema>;
export const agentWorkItemUpdateSchema = agentWorkItemCreateSchema.partial();
export type AgentWorkItemUpdate = z.infer<typeof agentWorkItemUpdateSchema>;

/** D-443 (2), D-764: one work item as an agent reads it; no user id, so another account's row never leaks. */
export const agentWorkItemSchema = z.strictObject({
  id: z.number().int().positive(),
  title: z.string().max(160),
  kind: z.enum(ASK_WORK_ITEM_KINDS),
  source: z.string().max(80).nullable(),
  url: z.string().max(2048).nullable(),
  pinned: z.boolean(),
  visibleOnProfile: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type AgentWorkItemView = z.infer<typeof agentWorkItemSchema>;

/** D-443 (2), AGENT-MCP-read-tools: the member's own setup answers, the same strict shape the person's /api/profile/setup returns. */
export const agentSeekerSetupSchema = z.strictObject({
  goal: z.enum(GOAL_NAMES),
  roles: z.array(z.enum(ROLES)).max(MAX_ROLES),
  level: z.union([z.enum(LEVELS), z.literal("")]),
  links: z.array(z.enum(LINK_KINDS)),
  city: z.string().max(CITY_MAX),
  countries: z.string().max(COUNTRIES_MAX),
  remote: z.boolean(),
  visa: z.enum(VISA_OPTIONS),
  resume: z.strictObject({ id: z.number().int().positive().max(2_147_483_647), fileName: z.string().max(255) }).nullable(),
});
export type AgentSeekerSetup = z.infer<typeof agentSeekerSetupSchema>;

/** D-443 (2), AGENT-MCP-read-tools: the safe profile fields only — never the internal id, userId, work email domain/verification or resume URL. */
export const agentProfileSchema = z.strictObject({
  headline: z.string().max(180).nullable(),
  currentTitle: z.string().max(180).nullable(),
  location: z.string().max(120).nullable(),
  bio: z.string().max(2000).nullable(),
  skills: z.string().max(1000).nullable(),
  openTo: z.string().max(1000).nullable(),
  handle: z.string().max(40).nullable(),
  profileVisibility: z.enum(["public", "link", "private"]),
  updatedAt: z.iso.datetime().nullable(),
});
export type AgentProfile = z.infer<typeof agentProfileSchema>;

/** D-443 (2), AGENT-MCP-read-tools: GET /api/agent/v1/profile's answer, strict and free of internal fields. */
export const agentProfileResponseSchema = z.strictObject({
  displayName: z.string().max(200).nullable(),
  profile: agentProfileSchema.nullable(),
  workItems: z.array(agentWorkItemSchema),
  setup: agentSeekerSetupSchema,
});
export type AgentProfileResponse = z.infer<typeof agentProfileResponseSchema>;

export const agentNotificationSchema = z.strictObject({
  id: z.number().int().positive().max(2_147_483_647),
  category: z.enum(["referral", "message", "status", "system"]),
  title: z.string(),
  body: z.string(),
  readAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  kind: z.string().max(32).nullable(),
  refId: z.number().int().nullable(),
  requestWithdrawn: z.literal(true).optional(),
});
export type AgentNotification = z.infer<typeof agentNotificationSchema>;
export const agentNotificationListResponseSchema = z.strictObject({
  notifications: z.array(agentNotificationSchema),
  truncated: z.boolean(),
});
export type AgentNotificationListResponse = z.infer<typeof agentNotificationListResponseSchema>;

export const agentJobAlertsListResponseSchema = z.strictObject({
  alerts: z.array(savedJobAlertSchema),
  truncated: z.boolean(),
});
export type AgentJobAlertsListResponse = z.infer<typeof agentJobAlertsListResponseSchema>;

const agentIso = (value: unknown): string | null => {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
  if (typeof value === "string" && !Number.isNaN(new Date(value).getTime())) return new Date(value).toISOString();
  return null;
};
const agentText = (value: unknown, max: number): string | null => (typeof value === "string" ? value.slice(0, max) : null);

export type AgentCreditsSummaryInput = {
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

/** D-443 (2), AGENT-MCP-read-tools: pure mappers shared by the REST handlers and the MCP tools. */
export function agentCreditsSummaryView(row: AgentCreditsSummaryInput, slots?: unknown): AgentCreditsSummary {
  return agentCreditsSummarySchema.parse({
    plan: row.plan,
    monthlyAllowance: row.monthlyAllowance,
    monthlyCreditsRemaining: row.monthlyCreditsRemaining,
    purchasedCreditsRemaining: row.purchasedCreditsRemaining,
    promoCreditsRemaining: row.promoCreditsRemaining,
    promoExpiresAt: agentIso(row.promoExpiresAt),
    promoStatus: row.promoStatus,
    promoOfferActive: row.promoOfferActive,
    totalAvailable: row.totalAvailable,
    cycleKey: row.cycleKey,
    subscriptionStatus: row.subscriptionStatus,
    subscriptionCurrentTermEnd: agentIso(row.subscriptionCurrentTermEnd),
    ...(row.ledger !== undefined ? { ledger: row.ledger } : {}),
    cardValidated: row.cardValidated,
    freeCreditsLocked: row.freeCreditsLocked,
    ...(slots !== undefined ? { slots } : {}),
  });
}

export function agentSavedRoleView(row: unknown): AgentSavedRole {
  const record = row && typeof row === "object" ? row as Record<string, unknown> : {};
  return agentSavedRoleSchema.parse({
    savedId: record.savedId,
    createdAt: agentIso(record.createdAt) ?? "",
    jobId: record.jobId,
    title: record.title,
    company: record.company,
    location: record.location,
    seniority: record.seniority,
    workMode: record.workMode,
  });
}

export function agentWorkItemView(row: unknown): AgentWorkItemView {
  const record = row && typeof row === "object" ? row as Record<string, unknown> : {};
  return agentWorkItemSchema.parse({
    id: record.id, title: record.title, kind: record.kind, source: record.source ?? null, url: record.url ?? null,
    pinned: Boolean(record.pinned), visibleOnProfile: Boolean(record.visibleOnProfile),
    createdAt: agentIso(record.createdAt) ?? "", updatedAt: agentIso(record.updatedAt) ?? "",
  });
}

export function agentNotificationView(row: unknown): AgentNotification {
  const record = row && typeof row === "object" ? row as Record<string, unknown> : {};
  return agentNotificationSchema.parse({
    id: record.id,
    category: record.category,
    title: record.title,
    body: record.body,
    readAt: agentIso(record.readAt),
    createdAt: agentIso(record.createdAt) ?? "",
    kind: typeof record.kind === "string" ? record.kind : null,
    refId: typeof record.refId === "number" ? record.refId : null,
    ...(record.requestWithdrawn === true ? { requestWithdrawn: true as const } : {}),
  });
}

export function agentProfileView(row: unknown): AgentProfile | null {
  if (row === null || row === undefined) return null;
  const record = typeof row === "object" && !Array.isArray(row) ? row as Record<string, unknown> : {};
  const visibility = record.profileVisibility === "public" || record.profileVisibility === "link" || record.profileVisibility === "private"
    ? record.profileVisibility : "private";
  return agentProfileSchema.parse({
    headline: agentText(record.headline, 180),
    currentTitle: agentText(record.currentTitle, 180),
    location: agentText(record.location, 120),
    bio: agentText(record.bio, 2000),
    skills: agentText(record.skills, 1000),
    openTo: agentText(record.openTo, 1000),
    handle: agentText(record.handle, 40),
    profileVisibility: visibility,
    updatedAt: agentIso(record.updatedAt),
  });
}

export function agentProfileResponseView(mine: { displayName: unknown; profile: unknown; workItems: unknown[]; setup: unknown }): AgentProfileResponse {
  return agentProfileResponseSchema.parse({
    displayName: agentText(mine.displayName, 200),
    profile: agentProfileView(mine.profile),
    workItems: mine.workItems.map(agentWorkItemView),
    setup: mine.setup,
  });
}

/**
 * D-443 (2), D-774 (AGENT-ACT-data-export): the person's own data-export summary as
 * the agent routes return it, matching the fields the Privacy section reads
 * (`id`, `status`, timestamps, byte size and file name). Never carries file bytes,
 * storage keys or another person's export.
 */
export const agentDataExportStatusSchema = z.enum(["requested", "ready", "failed", "expired"]);
export const agentDataExportSummarySchema = z.strictObject({
  id: z.number().int().positive().max(2_147_483_647),
  status: agentDataExportStatusSchema,
  requestedAt: z.string().datetime(),
  readyAt: z.string().datetime().nullable(),
  expiresAt: z.string().datetime().nullable(),
  byteSize: z.number().int().nonnegative(),
  fileName: z.string().min(1).max(255).nullable(),
});
export type AgentDataExportSummary = z.infer<typeof agentDataExportSummarySchema>;
export const agentDataExportStatusResponseSchema = z.strictObject({
  export: agentDataExportSummarySchema.nullable(),
});
export type AgentDataExportStatusResponse = z.infer<typeof agentDataExportStatusResponseSchema>;
export const agentDataExportRequestResponseSchema = z.strictObject({
  id: z.number().int().positive().max(2_147_483_647),
  alreadyRequested: z.boolean(),
});
export type AgentDataExportRequestResponse = z.infer<typeof agentDataExportRequestResponseSchema>;

/**
 * D-443 (2), D-836 (AGENT-ACT-saved-roles): one saved role as the agent sees it — the same fields
 * the person's own /api/saved-roles route returns, never description or isPrivateReferral.
 */
export const agentSavedRoleSchema = z.strictObject({
  savedId: z.number().int().positive().max(2_147_483_647),
  createdAt: z.iso.datetime(),
  jobId: z.number().int().positive().max(2_147_483_647),
  title: z.string().max(180),
  company: z.string().max(160),
  location: z.string().max(120),
  seniority: z.string().max(80),
  workMode: z.string().max(80),
});
export type AgentSavedRole = z.infer<typeof agentSavedRoleSchema>;
export const agentSavedRolesResponseSchema = z.strictObject({ saved: z.array(agentSavedRoleSchema) });
export type AgentSavedRolesResponse = z.infer<typeof agentSavedRolesResponseSchema>;
export const agentSavedRolesListResponseSchema = z.strictObject({
  saved: z.array(agentSavedRoleSchema),
  truncated: z.boolean(),
});
export type AgentSavedRolesListResponse = z.infer<typeof agentSavedRolesListResponseSchema>;
export const agentSavedRoleResultSchema = z.strictObject({ saved: z.boolean() });
export type AgentSavedRoleResult = z.infer<typeof agentSavedRoleResultSchema>;

/**
 * D-443 (2), D-1223 (AGENT-ACT-ask-draft): the person's one saved ask draft as the agent sees it — the
 * same four fields the person's own GET /api/ask-drafts returns, never the user id. The write body is the
 * person's own strict `askDraftInputSchema` (shared/askDraft.ts), not a copy.
 */
export const agentAskDraftSchema = z.strictObject({
  companySlug: z.string().regex(COMPANY_SLUG_PATTERN),
  targetRoleUrl: z.string().max(2048),
  note: z.string().max(ASK_DRAFT_NOTE_LIMIT),
  updatedAt: z.iso.datetime(),
});
export type AgentAskDraft = z.infer<typeof agentAskDraftSchema>;
export const agentAskDraftResponseSchema = z.strictObject({ draft: agentAskDraftSchema.nullable() });
export type AgentAskDraftResponse = z.infer<typeof agentAskDraftResponseSchema>;

/**
 * D-443 (2), D-1346 (AGENT-ACT-skippy): the grant owner's own Skippy assistant state — the same
 * `publicSession`, owned resumes and daily cap the person's GET /api/skippie/state returns, never
 * the raw resume/job text, the idempotency key, a file key or another account's rows.
 */
export const agentSkippieResumeSchema = z.strictObject({
  id: z.number().int().positive().max(2_147_483_647),
  fileName: z.string().max(255),
  mimeType: z.string().max(120).optional(),
});
export type AgentSkippieResume = z.infer<typeof agentSkippieResumeSchema>;
export const agentSkippieMoneyCardSchema = z.strictObject({
  id: z.string().min(1).max(64),
  level: z.number().int().min(1).max(10),
  levelName: z.string().max(80),
  quantity: z.number().int().min(0),
  currency: z.enum(["INR", "USD"]),
  unitAmount: z.number().int().min(0),
  subtotal: z.number().int().min(0),
  discountPct: z.number().min(0),
  discount: z.number().int().min(0),
  total: z.number().int().min(0),
  expiresAt: z.iso.datetime(),
});
export const agentSkippieSessionSchema = z.strictObject({
  step: z.enum(["job_link", "job_text", "resume", "consent", "fit", "tailor_skills", "tailor_review", "quote", "done"]),
  targetRoleUrl: z.string().optional(),
  submittedUrl: z.string().optional(),
  jobSource: z.enum(["link", "pasted"]).optional(),
  requirements: z.array(z.string()).optional(),
  attachmentId: z.number().int().positive().optional(),
  attachmentName: z.string().optional(),
  resumeUnreadable: z.boolean().optional(),
  consentToAi: z.boolean().optional(),
  facts: z.array(z.strictObject({ id: z.string(), text: z.string(), source: z.string() })).optional(),
  matches: z.array(z.strictObject({ requirement: z.string(), factId: z.string() })).optional(),
  gaps: z.array(z.string()).optional(),
  suggestedNote: z.string().optional(),
  note: z.string().optional(),
  noteSha256: z.string().optional(),
  noteFlags: z.array(z.string()).optional(),
  quote: z.strictObject({
    level: z.number().int().min(1).max(10),
    cost: z.number().int().min(0),
    totalAvailable: z.number().int().min(0),
    shortfall: z.number().int().min(0),
    coverageStatus: z.enum(["covered", "waiting_for_company_coverage"]).optional(),
    acceptedCost: acceptedAskCostSchema.nullable().optional(),
  }).optional(),
  moneyCard: agentSkippieMoneyCardSchema.optional(),
  tailor: z.strictObject({
    additions: z.array(z.strictObject({ skill: z.string(), confirmed: z.boolean().nullable() })),
    generatedText: z.string().optional(),
  }).optional(),
  createdRequestId: z.number().int().positive().optional(),
  companyDomain: z.string().optional(),
  coverageStatus: z.enum(["covered", "waiting_for_company_coverage"]).optional(),
  replayed: z.boolean().optional(),
  notifiedEmployees: z.number().int().min(0).optional(),
});
export type AgentSkippieSession = z.infer<typeof agentSkippieSessionSchema>;
/** GET /api/agent/v1/skippie: the same state shape the person's GET /api/skippie/state returns. */
export const agentSkippieStateResponseSchema = z.strictObject({
  session: agentSkippieSessionSchema,
  resumes: z.array(agentSkippieResumeSchema),
  dailyCap: z.number().int().positive(),
});
export type AgentSkippieStateResponse = z.infer<typeof agentSkippieStateResponseSchema>;
/**
 * POST /api/agent/v1/skippie/turn body: the same SkippieTurn kinds and limits as the person's own
 * turnSchema (server/skippieSeekerRoutes.ts), validated strictly so unknown keys are refused.
 */
export const agentSkippieTurnSchema = z.strictObject({
  kind: z.enum(["text", "choose_resume", "consent", "submit_note", "confirm_suggested_note", "tailor_start", "tailor_skip", "tailor_skill", "tailor_build", "tailor_approve", "confirm_send", "buy_referrals", "confirm_referrals", "restart"]),
  text: z.string().max(4000).optional(),
  attachmentId: z.number().int().positive().optional(),
  allow: z.boolean().optional(),
  skill: z.string().max(300).optional(),
  knows: z.boolean().optional(),
  approve: z.boolean().optional(),
  send: z.boolean().optional(),
  outcome: z.enum(["pending", "cancelled"]).optional(),
});
export type AgentSkippieTurn = z.infer<typeof agentSkippieTurnSchema>;
/** POST /api/agent/v1/skippie/turn answer: the same replies and public session the person's route returns. */
export const agentSkippieTurnResponseSchema = z.strictObject({
  replies: z.array(z.string()),
  session: agentSkippieSessionSchema,
});
export type AgentSkippieTurnResponse = z.infer<typeof agentSkippieTurnResponseSchema>;

/**
 * D-443 (2), D-846 (AGENT-ACT-resume-upload): the five resume types the person's own upload routes
 * accept, and the agent's view of one resume — the same fields the person's resume list returns,
 * never the file bytes or another account's rows.
 */
export const AGENT_RESUME_MIME_TYPES = [
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "image/png",
  "image/jpeg",
] as const;
export type AgentResumeMimeType = (typeof AGENT_RESUME_MIME_TYPES)[number];
export const agentResumeSchema = z.strictObject({
  id: z.number().int().positive().max(2_147_483_647),
  fileName: z.string().max(200),
  createdAt: z.iso.datetime(),
});
export type AgentResume = z.infer<typeof agentResumeSchema>;
export const agentResumesResponseSchema = z.strictObject({ resumes: z.array(agentResumeSchema) });
export type AgentResumesResponse = z.infer<typeof agentResumesResponseSchema>;
/**
 * D-443 (2), D-1321 (AGENT-ACT-resume-remove): the resumes attached to the grant owner's own
 * referral request, the same `{ id, fileName, createdAt }` view as the person's request page,
 * never a file key, signed URL, MIME type or size.
 */
export const agentRequestResumesResponseSchema = z.strictObject({ resumes: z.array(agentResumeSchema) });
export type AgentRequestResumesResponse = z.infer<typeof agentRequestResumesResponseSchema>;
/** D-443 (2), D-1321: removing one request-attached resume answers only `{ removed: true }`. */
export const agentResumeRemoveResponseSchema = z.strictObject({ removed: z.literal(true) });
export type AgentResumeRemoveResponse = z.infer<typeof agentResumeRemoveResponseSchema>;
export const agentResumeUploadResponseSchema = z.strictObject({
  resume: z.strictObject({
    id: z.number().int().positive().max(2_147_483_647),
    fileName: z.string().max(200),
    mimeType: z.enum(AGENT_RESUME_MIME_TYPES),
    fileSize: z.number().int().positive().max(10 * 1024 * 1024),
  }),
});
export type AgentResumeUploadResponse = z.infer<typeof agentResumeUploadResponseSchema>;
/**
 * D-443 (2), D-995 (AGENT-ACT-resume-clear): clearing the grant owner's own saved draft resumes
 * answers only the count of cleared unattached uploads — never a file name, file key or path.
 */
export const agentResumeClearResponseSchema = z.strictObject({ cleared: z.number().int().min(0).max(10_000) });
export type AgentResumeClearResponse = z.infer<typeof agentResumeClearResponseSchema>;

/**
 * D-443 (2), D-863 (AGENT-ACT-ats-consent): the grant owner's own ATS submission consent view,
 * the same shape the person's /api/company-referrals/:requestId/ats-consent route returns.
 */
export const agentAtsConsentStateSchema = z.enum([
  "not_connected", "unsupported_provider", "awaiting_seeker_consent", "consented",
  "withdrawn", "sending", "sent_to_ats", "failed", "reconcile_pending",
]);
export const agentAtsConsentViewSchema = z.strictObject({
  state: agentAtsConsentStateSchema,
  companyName: z.string().min(1).max(200),
  provider: atsEmployerProviderSchema.nullable(),
  fields: z.array(z.strictObject({ key: atsEmployerConsentFieldSchema, available: z.boolean() })).max(5),
  approvedFields: z.array(atsEmployerConsentFieldSchema).max(5),
  seekerApprovedAt: z.string().nullable(),
  seekerWithdrawnAt: z.string().nullable(),
  sentAt: z.string().nullable(),
  errorCode: atsEmployerSubmitErrorCodeSchema.nullable(),
});
export type AgentAtsConsentView = z.infer<typeof agentAtsConsentViewSchema>;

/**
 * D-443 (2), D-710000 (AGENT-ACT-referrer-ats-submit): the grant owner's own ATS referral submit status
 * on an accepted referral, the same shape the person's GET /api/company-referrals/:requestId/ats-submit
 * route returns (`AtsReferrerSubmitView`). The preview is present only when the truthful label is
 * `ready_to_send` — the exact fields the seeker approved for that employer's ATS; every other state
 * carries null, and the strict schema rejects a preview beside any other label. Read-only: the send
 * stays person-only.
 */
export const agentReferrerAtsSubmitViewSchema = z.strictObject({
  label: atsEmployerTruthLabelSchema,
  copy: z.strictObject({ referrer: z.string().nullable(), seeker: z.string().nullable() }),
  provider: atsEmployerProviderSchema.nullable(),
  preview: z.strictObject({
    fullName: z.string().min(1),
    email: z.string().min(1),
    phone: z.string().nullable(),
    resumeFileName: z.string().nullable(),
    note: z.string().nullable(),
  }).nullable(),
  receipt: z.strictObject({
    state: z.string(),
    sentAt: z.string().nullable(),
    providerReference: z.string().nullable(),
  }).nullable(),
}).superRefine((view, ctx) => {
  if (view.preview !== null && view.label.state !== "ready_to_send") {
    ctx.addIssue({ code: "custom", message: "preview is only present when ready_to_send", path: ["preview"] });
  }
});
export const agentReferrerAtsSubmitResponseSchema = z.strictObject({ submit: agentReferrerAtsSubmitViewSchema });
export type AgentReferrerAtsSubmitResponse = z.infer<typeof agentReferrerAtsSubmitResponseSchema>;

/**
 * D-443 (2), AGENT-ACT-referrer-ats-send: the closed receipt the person's
 * POST /api/company-referrals/:requestId/ats-submit send answers (`AtsSubmissionReceiptView`),
 * the same five fields the `sendReferral` service stores and returns on replay.
 */
export const agentReferrerAtsSendReceiptSchema = z.strictObject({
  state: atsEmployerSubmissionStateSchema,
  errorCode: atsEmployerSubmitErrorCodeSchema.nullable(),
  sentAt: z.string().nullable(),
  provider: atsEmployerProviderSchema,
  providerReference: z.string().nullable(),
});
export const agentReferrerAtsSendResponseSchema = z.strictObject({ receipt: agentReferrerAtsSendReceiptSchema });
export type AgentReferrerAtsSendResponse = z.infer<typeof agentReferrerAtsSendResponseSchema>;

/**
 * D-443 (2), D-858 (AGENT-ACT-vouch-evidence): the agent's view of one verified past employer —
 * the same fields the person's own Settings -> Verified employers list returns (id, company name,
 * work-email domain and verification date), never the raw work email or another account's rows.
 */
export const agentVerifiedEmployerSchema = z.strictObject({
  id: z.number().int().positive().max(2_147_483_647),
  ...vouchPastEmployerSchema.shape,
});
export type AgentVerifiedEmployer = z.infer<typeof agentVerifiedEmployerSchema>;
export const agentVerifiedEmployersResponseSchema = z.strictObject({ employers: z.array(agentVerifiedEmployerSchema) });
export type AgentVerifiedEmployersResponse = z.infer<typeof agentVerifiedEmployersResponseSchema>;
export const agentVerifiedEmployerCodeResponseSchema = z.strictObject({ verificationId: z.string().min(1).max(128) });
export type AgentVerifiedEmployerCodeResponse = z.infer<typeof agentVerifiedEmployerCodeResponseSchema>;
export const agentVerifiedEmployerVerifyResponseSchema = z.strictObject({ employer: agentVerifiedEmployerSchema });
export type AgentVerifiedEmployerVerifyResponse = z.infer<typeof agentVerifiedEmployerVerifyResponseSchema>;
export const agentVerifiedEmployerRemoveResponseSchema = z.strictObject({
  removed: z.literal(true),
  id: z.number().int().positive().max(2_147_483_647),
});
export type AgentVerifiedEmployerRemoveResponse = z.infer<typeof agentVerifiedEmployerRemoveResponseSchema>;

/**
 * D-443 (2), D-874 (AGENT-ACT-company-suggestions): the person's own company suggestions as the
 * agent routes speak them — the same rows and plain validation the person's /suggest-company form
 * uses, never the submitter id, website or role.
 */
export const agentCompanySuggestionStatusSchema = z.enum(["open", "under_review", "approved", "dismissed"]);
export const agentCompanySuggestionSchema = z.strictObject({
  id: z.number().int().positive().max(2_147_483_647),
  companyName: z.string().min(1).max(160),
  jobFunction: jobFunctionSchema.nullable(),
  status: agentCompanySuggestionStatusSchema,
  createdAt: z.iso.datetime(),
});
export type AgentCompanySuggestion = z.infer<typeof agentCompanySuggestionSchema>;
export const agentCompanySuggestionsResponseSchema = z.strictObject({
  suggestions: z.array(agentCompanySuggestionSchema),
});
export type AgentCompanySuggestionsResponse = z.infer<typeof agentCompanySuggestionsResponseSchema>;
export const agentCompanySuggestionCreateResponseSchema = z.strictObject({
  suggestion: z.strictObject({
    id: z.number().int().positive().max(2_147_483_647),
    companyName: z.string().min(1).max(160),
    jobFunction: jobFunctionSchema.nullable(),
    alreadyRecorded: z.boolean(),
  }),
});
export type AgentCompanySuggestionCreateResponse = z.infer<typeof agentCompanySuggestionCreateResponseSchema>;

/** D-443 (2), D-874: strict body for `POST /api/agent/v1/company-suggestions`. */
export const agentCompanySuggestionInputSchema = z.strictObject({
  companyName: z.string().trim().min(2).max(160),
  website: z.preprocess(
    value => (typeof value === "string" && value.trim() === "" ? undefined : value),
    z.string().trim().max(512).regex(/^https?:\/\/[^\s/$.?#].[^\s]*$/i).nullish(),
  ),
  role: z.enum(["seeker", "employee"]).optional(),
  jobFunction: jobFunctionSchema.nullish(),
});
export type AgentCompanySuggestionInput = z.infer<typeof agentCompanySuggestionInputSchema>;

/** D-443 (2), AGENT-ACT-company-referral-demand (D-900000000): strict body for `POST /api/agent/v1/company-referral-demand`; no `source` key, the route records "agent". */
export const agentCompanyReferralDemandInputSchema = z.strictObject({
  companySlug: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9-]{0,63}$/),
  companyName: z.string().trim().min(1).max(120).optional(),
  roleUrl: z.string().url().max(2_048).optional(),
});
export type AgentCompanyReferralDemandInput = z.infer<typeof agentCompanyReferralDemandInputSchema>;

/**
 * D-443 (2), D-17000000 (AGENT-ACT-request-share-resolve): strict body for
 * `POST /api/agent/v1/request-shares/resolve`. The token travels only in this body, never a URL,
 * log or audit; the answer reuses the person route's `requestShareResolveResponseSchema`.
 */
export const agentRequestShareResolveBodySchema = z.strictObject({
  token: requestShareTokenSchema,
});
export type AgentRequestShareResolveBody = z.infer<typeof agentRequestShareResolveBodySchema>;

/**
 * D-443 (2), D-983 (AGENT-ACT-personal-invite): the grant owner's own personal invite link as the
 * agent route answers it — the same `invite.inviteCode` field the person's `/api/personal-invites/me`
 * route carries, without the legacy `locked` boolean. The code is the person's own shareable link
 * (`https://skipwait.me/start?invite=<inviteCode>`); it never enters an error or audit detail.
 */
export const agentPersonalInviteResponseSchema = z.strictObject({
  invite: z.strictObject({
    inviteCode: z.string().trim().min(1).max(64),
  }),
});
export type AgentPersonalInviteResponse = z.infer<typeof agentPersonalInviteResponseSchema>;

/**
 * D-443 (2), D-1580 (AGENT-ACT-personal-invite-claim): an agent acting for a signed-in person claims
 * an invite code someone shared with that person through the same `claimPersonalReferralInvite` store
 * the person's `POST /api/personal-invites/claim` route uses. The body carries only the code and the
 * response mirrors the store's own result (`rewarded`, `tokenCount`, `reason`) — never a different
 * reason; the code never enters an error, log or audit detail.
 */
export const agentPersonalInviteClaimInputSchema = z.strictObject({
  inviteCode: z.string().trim().min(1).max(64),
});
export type AgentPersonalInviteClaimInput = z.infer<typeof agentPersonalInviteClaimInputSchema>;
export const agentPersonalInviteClaimResponseSchema = z.strictObject({
  reward: z.strictObject({
    rewarded: z.boolean(),
    tokenCount: z.number().int().positive().optional(),
    reason: z.enum(["missing", "unavailable", "self_invite", "ineligible", "duplicate_account"]).optional(),
  }),
});
export type AgentPersonalInviteClaimReward = z.infer<typeof agentPersonalInviteClaimResponseSchema>["reward"];

/**
 * D-443 (2), D-5200000 (AGENT-ACT-ask-invite-claim): an agent acting for a verified referrer claims
 * a one-time direct referral invite link (`/r/:token`) through the same `claimAskInvite` store,
 * BYOR_LINK_ENABLED gate, link state, block, verified-employer and pause/suspension rules and single
 * D-034 delivery the person's `POST /api/ask-invites/:token/claim` route uses. The token travels only
 * in the strict `{ token }` body and the response is the person route's own `{ outcome }`; the token
 * never enters a URL, log, audit event or error text.
 */
export const agentAskInviteClaimBodySchema = z.strictObject({
  token: z.string().regex(ASK_INVITE_TOKEN_PATTERN),
});
export type AgentAskInviteClaimBody = z.infer<typeof agentAskInviteClaimBodySchema>;
export const agentAskInviteClaimResponseSchema = z.strictObject({
  outcome: z.enum(ASK_INVITE_CLAIM_OUTCOMES),
});
export type AgentAskInviteClaimResponse = z.infer<typeof agentAskInviteClaimResponseSchema>;

/**
 * D-443 (2), D-1032 (AGENT-ACT-company-claim): an agent acting for a signed-in person sends the
 * company-claim verification email, confirms its one-time token and reads the claimed
 * aggregate-only company dashboard through the same store the person's /company/claim routes use.
 * The email and one-time token are never logged; the dashboard carries only the same aggregate
 * `{ company, signal }` projection (no user ids, emails, asks or conversations) and the claim
 * grants no employee management or company ownership rights.
 */
export const agentCompanyClaimSendResponseSchema = z.strictObject({ sent: z.literal(true) });
export type AgentCompanyClaimSendResponse = z.infer<typeof agentCompanyClaimSendResponseSchema>;
export const agentCompanyClaimConfirmResponseSchema = z.strictObject({
  slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(100),
});
export type AgentCompanyClaimConfirmResponse = z.infer<typeof agentCompanyClaimConfirmResponseSchema>;
export const agentCompanyClaimDashboardSchema = z.strictObject({
  company: z.strictObject({
    name: z.string().min(1).max(255),
    slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(100),
    domain: z.string().min(1).max(255),
    openToReferrals: z.boolean(),
  }),
  signal: z.discriminatedUnion("state", [
    z.strictObject({ state: z.literal("insufficient") }),
    z.strictObject({
      state: z.literal("shown"),
      answeredThisMonth: z.number().int().min(0),
      usualFirstReplyDays: z.number().int().min(0),
      referrersInside: z.number().int().min(0),
    }),
  ]),
});
export type AgentCompanyClaimDashboard = z.infer<typeof agentCompanyClaimDashboardSchema>;

/**
 * D-443 (2), D-978 (AGENT-ACT-company-bonus-report): the person's own report of a wrong company
 * referral-bonus figure as the agent route answers it — the same `bonusReportInputSchema`
 * (`@shared/referralBonus`) the person's form posts, and only `{ ok: true }` back.
 */
export const agentCompanyBonusReportResponseSchema = z.strictObject({ ok: z.literal(true) });
export type AgentCompanyBonusReportResponse = z.infer<typeof agentCompanyBonusReportResponseSchema>;

/**
 * D-443 (2), D-904 (AGENT-ACT-credits): the grant owner's own job-seeker credit summary as the
 * agent route returns it — the same `CreditSummary` fields the person's `/api/credits/summary`
 * answers (dates ISO strings), plus the optional fail-open open-ask `slots`; never a user id,
 * payment receipt, provider id, card or referrer wallet.
 */
export const agentCreditsSummarySchema = z.strictObject({
  plan: z.enum(WALLET_PLAN_IDS),
  monthlyAllowance: z.number().int().min(0),
  monthlyCreditsRemaining: z.number().int().min(0),
  purchasedCreditsRemaining: z.number().int().min(0),
  promoCreditsRemaining: z.number().int().min(0),
  promoExpiresAt: z.iso.datetime().nullable(),
  promoStatus: z.enum(["active", "exhausted", "expired", "revoked"]).nullable(),
  promoOfferActive: z.boolean(),
  totalAvailable: z.number().int().min(0),
  cycleKey: z.string().min(1).max(16),
  subscriptionStatus: z.string().max(64).nullable(),
  subscriptionCurrentTermEnd: z.iso.datetime().nullable(),
  ledger: creditsLedgerSchema.optional(),
  cardValidated: z.boolean(),
  freeCreditsLocked: z.boolean(),
  slots: openAskSlotsSchema.optional(),
});
export type AgentCreditsSummary = z.infer<typeof agentCreditsSummarySchema>;
export const agentCreditsResponseSchema = z.strictObject({ summary: agentCreditsSummarySchema });
export type AgentCreditsResponse = z.infer<typeof agentCreditsResponseSchema>;

/**
 * D-443 (2), D-1200 (AGENT-ACT-billing-receipts): the grant owner's own settled job-seeker payment
 * receipts as the agent route returns them — the same rows the person's `GET /api/billing/receipts`
 * answers for `role=job_seeker` (newest first, `credited` or `refunded` only, `amount` in minor
 * units, dates ISO strings), never another account's receipt, a referrer receipt or a card detail.
 */
export const agentBillingReceiptSchema = z.strictObject({
  id: z.number().int().positive(),
  provider: z.string().min(1).max(32),
  amount: z.number().int().min(0),
  currency: z.string().regex(/^[A-Za-z]{3}$/),
  tokenCount: z.number().int().min(0),
  status: z.enum(["credited", "refunded"]),
  providerInvoiceId: z.string().max(255).nullable(),
  createdAt: z.iso.datetime(),
});
export type AgentBillingReceipt = z.infer<typeof agentBillingReceiptSchema>;
export const agentBillingReceiptsResponseSchema = z.strictObject({ receipts: z.array(agentBillingReceiptSchema) });
export type AgentBillingReceiptsResponse = z.infer<typeof agentBillingReceiptsResponseSchema>;

/**
 * D-443 (2), AGENT-ACT-employer-tools: the grant owner's own employer account as the agent route
 * returns it — the same account the person's `GET /api/employer/account` answers (id, company name,
 * billing email, unlock credits, monthly budget, approval status and decision note), never another
 * account's row, the internal debt, user id or review fields.
 */
export const AGENT_EMPLOYER_APPROVAL_STATUSES = ["pending", "approved", "rejected", "suspended", "revoked"] as const;
export const agentEmployerAccountSchema = z.strictObject({
  id: z.number().int().positive(),
  companyName: z.string().min(1).max(160),
  billingEmail: z.string().min(1).max(320),
  credits: z.number().int().min(0),
  budgetMonthlyUsdCents: z.number().int().min(0),
  approvalStatus: z.enum(AGENT_EMPLOYER_APPROVAL_STATUSES).optional(),
  decisionNote: z.string().max(500).nullable().optional(),
});
export type AgentEmployerAccount = z.infer<typeof agentEmployerAccountSchema>;
export const agentEmployerAccountResponseSchema = z.strictObject({ account: agentEmployerAccountSchema.nullable() });
export type AgentEmployerAccountResponse = z.infer<typeof agentEmployerAccountResponseSchema>;

/**
 * D-443 (2), D-800000000 (AGENT-ACT-employer-account): the body the agent route accepts to open or
 * update the grant owner's own employer account — `companyName` (trimmed by the route, at least 2
 * characters) and an optional `billingEmail` that is accepted only when it equals the verified
 * sign-in email (the person route's own rule). Unknown fields are refused like the sibling agent
 * write bodies.
 */
export const agentEmployerAccountOpenBodySchema = z.strictObject({
  companyName: z.string(),
  billingEmail: z.string().optional(),
});
export type AgentEmployerAccountOpenBody = z.infer<typeof agentEmployerAccountOpenBodySchema>;

/**
 * D-443 (2), AGENT-ACT-employer-tools: the grant owner's own anonymized talent list as the agent
 * route returns it — the same rows the person's `GET /api/employer/talent` answers (displayRef,
 * headline, location, skills, isUnlocked), never a seeker user id, name, email, resume or consent row.
 */
export const agentEmployerTalentRowSchema = z.strictObject({
  displayRef: z.string().min(1),
  headline: z.string().nullable(),
  location: z.string().nullable(),
  skills: z.array(z.string()),
  isUnlocked: z.boolean(),
});
export type AgentEmployerTalentRow = z.infer<typeof agentEmployerTalentRowSchema>;
export const agentEmployerTalentResponseSchema = z.strictObject({ talent: z.array(agentEmployerTalentRowSchema) });
export type AgentEmployerTalentResponse = z.infer<typeof agentEmployerTalentResponseSchema>;

/**
 * D-443 (2), D-85000 (AGENT-ACT-employer-talent-profile): the grant owner's own unlocked talent
 * profile as the agent route returns it — the same consented snapshot the person's
 * `GET /api/employer/talent/:displayRef` route answers: the five disclosed fields, each present only
 * when the seeker chose to disclose it, plus the unlock's `unlockedAt` and `expiresAt`. Never a
 * name, email, contact, displayRef or seeker user id.
 */
export const agentEmployerTalentProfileSchema = z.strictObject({
  headline: z.string().nullable().optional(),
  location: z.string().nullable().optional(),
  skills: z.array(z.string()).optional(),
  experience: z.string().nullable().optional(),
  expertise: z.array(z.string()).optional(),
  unlockedAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
});
export type AgentEmployerTalentProfile = z.infer<typeof agentEmployerTalentProfileSchema>;
export const agentEmployerTalentProfileResponseSchema = z.strictObject({ profile: agentEmployerTalentProfileSchema });
export type AgentEmployerTalentProfileResponse = z.infer<typeof agentEmployerTalentProfileResponseSchema>;
/**
 * D-443 (2), D-35000000 (AGENT-ACT-employer-talent-intro): what
 * `POST /api/agent/v1/employer/talent/<displayRef>/intro` answers — the person route's own
 * `{ requested: true }` only (201 on a new intro request, 200 when already on record).
 */
export const agentEmployerTalentIntroResponseSchema = z.strictObject({ requested: z.literal(true) });
export type AgentEmployerTalentIntroResponse = z.infer<typeof agentEmployerTalentIntroResponseSchema>;
/**
 * D-443 (2), D-100000000 (AGENT-ACT-employer-talent-unlock): what
 * `POST /api/agent/v1/employer/talent/<displayRef>/unlock` answers on success — the person route's
 * own `{ unlocked: true, remaining }` only (201 on a new unlock, 200 when already unlocked). Never
 * a displayRef, seeker id, snapshot field or consent id.
 */
export const agentEmployerTalentUnlockResultSchema = z.strictObject({
  unlocked: z.literal(true),
  remaining: z.number().int().nonnegative(),
});
export type AgentEmployerTalentUnlockResponse = z.infer<typeof agentEmployerTalentUnlockResultSchema>;
/** D-443 (2), D-100000000 (AGENT-ACT-employer-talent-unlock): the person route's 402 body — the typed sentence and the available credit count. */
export const agentEmployerTalentUnlockInsufficientSchema = z.strictObject({
  error: z.string(),
  credits: z.number().int().nonnegative(),
});
export type AgentEmployerTalentUnlockInsufficient = z.infer<typeof agentEmployerTalentUnlockInsufficientSchema>;
/**
 * D-443 (2), D-200000000000 (AGENT-ACT-employer-unlock-credits): what
 * `POST /api/agent/v1/employer/unlock-credits/purchase` answers on success — the person route's own
 * Razorpay order body (`orderId`, `amount` in paise, `currency: "INR"`, optional `keyId`, `pack`,
 * `credits`), plus `replayed: true` for an already-bound intent and `reconciled: true` for one bound
 * from a single provider order. Never a user id, email, card or intent field.
 */
export const agentEmployerUnlockCreditsPurchaseResponseSchema = z.strictObject({
  orderId: z.string().min(1),
  amount: z.number().int().positive(),
  currency: z.literal("INR"),
  keyId: z.string().optional(),
  pack: z.enum(["starter", "growth", "scale"]),
  credits: z.number().int().positive(),
  replayed: z.boolean().optional(),
  reconciled: z.boolean().optional(),
});
export type AgentEmployerUnlockCreditsPurchaseResponse = z.infer<typeof agentEmployerUnlockCreditsPurchaseResponseSchema>;

/**
 * D-443 (2), D-2000000000 (AGENT-ACT-employer-ats-connections): the grant owner's own employer ATS
 * connection as the agent routes return it — the public connection view the person's
 * `/api/employer/ats/connections` routes answer (id, provider, workspaceId, companyDomain, scopes,
 * consent, status, lastVerifiedAt, createdAt, updatedAt, capability and missingScopes), never
 * `credentialRef`, `companyId` or the credential itself.
 */
export const agentEmployerAtsConnectionSchema = z.strictObject({
  id: z.number().int().positive().max(2_147_483_647),
  provider: atsEmployerProviderSchema,
  workspaceId: z.string().min(1).max(200),
  companyDomain: z.string().min(1).max(253),
  scopes: z.array(z.string().min(1).max(80)).max(20),
  consent: z.strictObject({
    connectedByEmail: z.string().min(1).max(254),
    agreedAt: z.iso.datetime({ offset: false }),
    agreementVersion: z.string().min(1).max(80),
  }),
  status: atsEmployerConnectionStatusSchema,
  lastVerifiedAt: z.iso.datetime({ offset: false }),
  createdAt: z.iso.datetime({ offset: false }),
  updatedAt: z.iso.datetime({ offset: false }),
  capability: atsEmployerCapabilitySchema,
  missingScopes: z.array(z.string().min(1).max(80)).max(20),
});
export type AgentEmployerAtsConnection = z.infer<typeof agentEmployerAtsConnectionSchema>;
export const agentEmployerAtsConnectionPublicSchema = agentEmployerAtsConnectionSchema;
export type AgentEmployerAtsConnectionPublic = AgentEmployerAtsConnection;
export const agentEmployerAtsConnectionsResponseSchema = z.strictObject({ connections: z.array(agentEmployerAtsConnectionPublicSchema) });
export type AgentEmployerAtsConnectionsResponse = z.infer<typeof agentEmployerAtsConnectionsResponseSchema>;
export const agentEmployerAtsConnectionResponseSchema = z.strictObject({ connection: agentEmployerAtsConnectionPublicSchema });
export type AgentEmployerAtsConnectionResponse = z.infer<typeof agentEmployerAtsConnectionResponseSchema>;

/**
 * D-443 (2), AGENT-ACT-employer-tools: the grant owner's own opportunities as the agent route
 * returns them — the same rows the person's `GET /api/employer/opportunities` answers (dates ISO
 * strings), never another owner's rows.
 */
export const agentEmployerOpportunitySchema = z.strictObject({
  id: z.number().int().positive(),
  companyDomain: z.string().min(1),
  kind: z.string().min(1),
  roleTitle: z.string().min(1),
  location: z.string().nullable(),
  compensation: z.string().nullable(),
  isActive: z.boolean(),
  sponsoredTier: z.string().nullable(),
  sponsoredUntil: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  isSponsored: z.boolean(),
});
export type AgentEmployerOpportunity = z.infer<typeof agentEmployerOpportunitySchema>;
export const agentEmployerOpportunitiesResponseSchema = z.strictObject({ opportunities: z.array(agentEmployerOpportunitySchema) });
export type AgentEmployerOpportunitiesResponse = z.infer<typeof agentEmployerOpportunitiesResponseSchema>;

/**
 * D-443 (2), D-45000 (AGENT-ACT-employer-post-role): the body an agent sends to post the grant
 * owner's own urgent (hiring_now) role — only the four fields the person's /employer/opportunities
 * form sends. Every semantic rule (company domain, link ownership, approval, the D-022 posting
 * allowance and the expiry clock) stays single-sourced in `readEmployerPosting` and
 * `publishEmployerOpportunity`.
 */
export const agentEmployerOpportunityPostSchema = z.strictObject({
  roleTitle: z.string().trim().min(1).max(180),
  targetRoleUrl: z.string().trim().min(1).max(2048),
  location: z.string().trim().max(180).optional(),
  compensation: z.string().trim().max(80).optional(),
});
export type AgentEmployerOpportunityPostInput = z.infer<typeof agentEmployerOpportunityPostSchema>;

/**
 * D-443 (2), D-45000 (AGENT-ACT-employer-post-role): the posted opportunity the agent route
 * returns — the same `{ opportunity }` shape the person's `POST /api/employer/opportunities`
 * answers (public row fields only, never an owner id, link or review field).
 */
export const agentEmployerOpportunityPostResponseSchema = z.strictObject({
  opportunity: z.strictObject({
    id: z.number().int().positive(),
    companyDomain: z.string(),
    kind: z.literal("hiring_now"),
    roleTitle: z.string(),
    location: z.string().nullable(),
    compensation: z.string().nullable(),
  }),
});
export type AgentEmployerOpportunityPostResponse = z.infer<typeof agentEmployerOpportunityPostResponseSchema>;

/**
 * D-443 (2), D-7000000000 (AGENT-ACT-employer-sponsor): the sponsorship the agent route answers —
 * the same `{ sponsorship }` shape the person's `POST /api/employer/opportunities/:opportunityId/sponsor`
 * returns (public fields only, never a company domain, owner id, role title or link).
 */
export const agentEmployerSponsorResponseSchema = z.strictObject({
  sponsorship: z.strictObject({
    opportunityId: z.number().int().positive(),
    tier: z.enum(["featured", "spotlight"]),
    sponsoredUntil: z.string(),
    creditsSpent: z.number().int().nonnegative(),
    credits: z.number().int().nonnegative(),
    replayed: z.boolean(),
  }),
});
export type AgentEmployerSponsorResponse = z.infer<typeof agentEmployerSponsorResponseSchema>;

/**
 * D-443 (2), AGENT-ACT-employer-tools: the grant owner's own employer spend history as the agent
 * route returns it — the same rows `listEmployerSpendHistory` returns for the person's
 * `GET /api/employer/spend-history` (kind-specific fields and ISO dates), never another account's rows.
 */
export const agentEmployerSpendRowSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("profile_unlock"),
    creditsSpent: z.number().int().min(0),
    displayRef: z.string().min(1),
    createdAt: z.iso.datetime(),
  }),
  z.strictObject({
    kind: z.literal("sponsorship"),
    creditsSpent: z.number().int().min(0),
    opportunityId: z.number().int().positive().nullable(),
    tier: z.string().min(1),
    createdAt: z.iso.datetime(),
  }),
  z.strictObject({
    kind: z.literal("credit_purchase"),
    creditsAdded: z.number().int().min(0),
    pack: z.string().nullable(),
    createdAt: z.iso.datetime(),
  }),
]);
export type AgentEmployerSpendRow = z.infer<typeof agentEmployerSpendRowSchema>;
export const agentEmployerSpendResponseSchema = z.strictObject({ spend: z.array(agentEmployerSpendRowSchema) });
export type AgentEmployerSpendResponse = z.infer<typeof agentEmployerSpendResponseSchema>;

/**
 * D-443 (2), AGENT-ACT-privacy-requests: the grant owner's own privacy requests as the agent route
 * lists them — the same rows the person's GET /api/privacy/requests answers (dates ISO strings),
 * never another account's request, requester name, email or reviewer id.
 */
export const agentPrivacyRequestSchema = z.strictObject({
  id: z.number().int().positive(),
  kind: z.literal("erasure"),
  status: z.enum(["requested", "in_review", "completed", "declined"]),
  resolution: z.string().max(500).nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type AgentPrivacyRequest = z.infer<typeof agentPrivacyRequestSchema>;
export const agentPrivacyRequestsResponseSchema = z.strictObject({ requests: z.array(agentPrivacyRequestSchema) });
export type AgentPrivacyRequestsResponse = z.infer<typeof agentPrivacyRequestsResponseSchema>;

/**
 * D-443 (2), AGENT-ACT-quote: the pre-send quote an agent reads for a job link, catalog job or
 * opportunity — the same strict `bandedAskQuoteSchema` the person's ask form shows when banded
 * sales is on, and the legacy `{ level, cost, totalAvailable, shortfall }` shape otherwise.
 */
export const agentLegacyAskQuoteSchema = z.strictObject({
  level: z.number().int().min(1).max(10),
  cost: z.number().int().min(1),
  totalAvailable: z.number().int().min(0).nullable(),
  shortfall: z.number().int().min(0).nullable(),
});
export type AgentLegacyAskQuote = z.infer<typeof agentLegacyAskQuoteSchema>;
export const agentAskQuoteResponseSchema = z.union([bandedAskQuoteSchema, agentLegacyAskQuoteSchema]);
export type AgentAskQuoteResponse = z.infer<typeof agentAskQuoteResponseSchema>;

/**
 * D-443 (2), AGENT-ACT-trust-score: the grant owner's own private seeker score block as the agent
 * route answers it — the same `seekerSignalResultSchema` the person's own `/api/trust/score-summary`
 * carries, with `enabled`; never the referrer block.
 */
export const agentTrustScoreResponseSchema = z.strictObject({
  enabled: z.boolean(),
  seeker: seekerSignalResultSchema.nullable(),
});
export type AgentTrustScoreResponse = z.infer<typeof agentTrustScoreResponseSchema>;
/**
 * D-443 (2), AGENT-ACT-company-response-time: the grant owner's own company answer-time read as the
 * agent route answers it — the same strict `companyResponseTimeResponseSchema` the person's
 * `GET /api/company-response-time` returns (`insufficient`, or `shown` with the rounded median).
 * No second response type exists and nothing carries a count, id, person, company or activity.
 */
export const agentCompanyResponseTimeResponseSchema = companyResponseTimeResponseSchema;
export type AgentCompanyResponseTimeResponse = CompanyResponseTimeResponse;
/**
 * D-443 (2), D-1097 (AGENT-ACT-subscription-cancel): the grant owner's own plan renewal state
 * after the agent cancels it — the same `{ status: "non_renewing", currentTermEnd }` the person's
 * `POST /api/chargebee/subscription-cancel` answers, with the term end as an ISO string or null;
 * never a card, price, term amount, subscription id or provider id.
 */
export const agentSubscriptionCancelResponseSchema = z.strictObject({
  status: z.literal("non_renewing"),
  currentTermEnd: z.iso.datetime().nullable(),
});
export type AgentSubscriptionCancelResponse = z.infer<typeof agentSubscriptionCancelResponseSchema>;

/**
 * D-443 (2), AGENT-ACT-card-validation: the provider-hosted Chargebee page URL the agent
 * card-validation route prepares for the grant owner's free-allowance card check — the same
 * strict `{ url }` shape the person's `POST /api/chargebee/card-validation` route answers, with
 * a length bound; no card data reaches SkipWait or the agent.
 */
export const agentCardValidationResponseSchema = z.strictObject({ url: z.string().url().max(2048) });
export type AgentCardValidationResponse = z.infer<typeof agentCardValidationResponseSchema>;

/**
 * D-443 (2), AGENT-ACT-supply-rewards: the grant owner's own referral-reward summary as the agent
 * route returns it — the same strict `supplyRewardSummarySchema` the person's `/api/supply-rewards/me`
 * route returns, wrapped like credits. Aggregate counts only; never an invitation, employee or
 * per-grant field.
 */
export const agentSupplyRewardsResponseSchema = z.strictObject({ summary: supplyRewardSummarySchema });
export type AgentSupplyRewardsResponse = z.infer<typeof agentSupplyRewardsResponseSchema>;

/**
 * D-443 (2), AGENT-ACT-verified-history: the grant owner's own verified work history and its
 * share state as the agent routes answer it — the person's own strict `{ entries, share }`
 * contract (`verifiedHistoryMeSchema`), wrapped as `{ history }` like `/api/agent/v1/credits`
 * answers `{ summary }`; never another account's entries, email, domain, colleague, request or
 * outcome. The share and revoke bodies are the person's own strict schemas, re-exported here so
 * the agent routes parse with them and never copy their fields.
 */
export const agentVerifiedHistoryResponseSchema = z.strictObject({ history: verifiedHistoryMeSchema });
export type AgentVerifiedHistoryResponse = z.infer<typeof agentVerifiedHistoryResponseSchema>;
export { verifiedHistoryShareCreateSchema, verifiedHistoryRevokeSchema };

/**
 * D-443 (2), AGENT-ACT-giving-card (D-95000): the grant owner's own giving-card settings, card
 * counts and share URL — the person's own strict `givingCardOwnerResponseSchema`, and the
 * person's own strict four-boolean `givingCardWriteSchema` body, re-exported here so the agent
 * routes parse with them and never copy their fields. AGENT-ACT-giving-card-request (D-675000)
 * re-exports the person's strict public-card `givingCardPublicResponseSchema` for the accepted
 * request's beside-name card the same way.
 */
export { givingCardOwnerResponseSchema, givingCardPublicResponseSchema, givingCardWriteSchema };

/**
 * D-443 (2), AGENT-ACT-account-sessions: the grant owner's own active hosted sessions as the agent
 * route lists them — the same device label and timestamps the Settings page shows, never a
 * `current` flag (an agent grant is not a hosted device session), raw user-agent, IP, email or
 * WorkOS subject id.
 */
export const agentAccountSessionSchema = z.strictObject({
  id: z.string().min(1).max(255),
  device: z.string().min(1).max(120),
  lastActive: z.iso.datetime().nullable(),
  signedInAt: z.iso.datetime().nullable(),
});
export type AgentAccountSession = z.infer<typeof agentAccountSessionSchema>;
export const agentAccountSessionsResponseSchema = z.strictObject({
  sessions: z.array(agentAccountSessionSchema),
  note: z.string().min(1).max(200),
});
export type AgentAccountSessionsResponse = z.infer<typeof agentAccountSessionsResponseSchema>;
export const agentAccountSessionRevokeResponseSchema = z.strictObject({
  revoked: z.literal(1),
  pendingProofsCancelled: z.number().int().min(0),
  note: z.string().min(1).max(200),
});
export type AgentAccountSessionRevokeResponse = z.infer<typeof agentAccountSessionRevokeResponseSchema>;

/**
 * D-443 (2), D-1058 (AGENT-ACT-safety-reports): the strict body an agent may file on the grant
 * owner's own safety report. The optional targets are the same the person's own form sends. The
 * six reasons, target ownership, details trim and 20-a-day cap stay single-sourced in server/db.ts.
 */
export const agentSafetyReportCreateSchema = z.strictObject({
  reason: z.string().trim().min(1).max(80),
  details: z.string().trim().max(2000).optional(),
  referralRequestId: z.number().int().positive().optional(),
  reportedUserId: z.number().int().positive().optional(),
  messageId: z.number().int().positive().optional(),
  urgent: z.boolean().optional(),
});
export type AgentSafetyReportCreate = z.infer<typeof agentSafetyReportCreateSchema>;

/**
 * D-443 (2), D-1058: the new report's public handle only — never its details, reported user,
 * message or referral request.
 */
export const agentSafetyReportCreatedSchema = z.strictObject({
  report: z.strictObject({
    id: z.number().int().positive(),
    reference: z.string().min(1),
    urgent: z.boolean(),
  }),
});
export type AgentSafetyReportCreated = z.infer<typeof agentSafetyReportCreatedSchema>;

/**
 * D-443 (2), D-1058: the grant owner's own safety reports, newest first, in the same five fields
 * the person's `/api/safety-reports/mine` route answers. No reporter id, details text, reported
 * user, message, request or admin note.
 */
export const agentSafetyReportsResponseSchema = z.strictObject({
  reports: z.array(z.strictObject({
    id: z.number().int().positive(),
    reason: z.string(),
    status: z.string(),
    urgent: z.boolean(),
    createdAt: z.iso.datetime(),
  })),
});
export type AgentSafetyReportsResponse = z.infer<typeof agentSafetyReportsResponseSchema>;

/**
 * D-443 (2), D-1318 (AGENT-ACT-referral-calls): the grant owner's own referral calls, in the same
 * status and attendance words the person's `/api/referrals/:id/calls` route answers. `proposedBy`
 * is relative to the grant owner ("seeker" or "referrer"); never a user id, name or email.
 */
export const agentReferralCallSchema = z.strictObject({
  id: z.number().int().positive(),
  startsAt: z.iso.datetime(),
  minutes: z.number().int().positive(),
  status: z.enum(["proposed", "confirmed", "declined", "cancelled"]),
  proposedBy: z.enum(["seeker", "referrer"]),
  seekerAttendance: z.enum(["pending", "attended", "missed"]),
  referrerAttendance: z.enum(["pending", "attended", "missed"]),
});
export type AgentReferralCall = z.infer<typeof agentReferralCallSchema>;
export const agentReferralCallsResponseSchema = z.strictObject({
  calls: z.array(agentReferralCallSchema),
});
export type AgentReferralCallsResponse = z.infer<typeof agentReferralCallsResponseSchema>;

/**
 * D-443 (2), D-1318: a propose body — an ISO 8601 timestamp (offset accepted; the policy checks it
 * is in the future) and 10-120 minutes, default 15. No user id or request id in the body.
 */
export const agentReferralCallProposeSchema = z.strictObject({
  startsAt: z.iso.datetime({ offset: true }),
  minutes: z.number().int().min(10).max(120).optional(),
});
export type AgentReferralCallPropose = z.infer<typeof agentReferralCallProposeSchema>;

/** D-443 (2), D-1318: the answering side's strict confirm or decline body. */
export const agentReferralCallRespondSchema = z.strictObject({ accept: z.boolean() });
export type AgentReferralCallRespond = z.infer<typeof agentReferralCallRespondSchema>;

/** D-443 (2), D-1318: the grant owner's own strict attendance body. */
export const agentReferralCallAttendanceSchema = z.strictObject({ attended: z.boolean() });
export type AgentReferralCallAttendance = z.infer<typeof agentReferralCallAttendanceSchema>;

/**
 * D-443 (2), D-1318: a no-show report body. `reporterWasThere: false` is passed through so the
 * policy itself answers it with its own sentence; `details` is optional and at most 2,000 characters.
 */
export const agentNoShowReportSchema = z.strictObject({
  referralRequestId: z.number().int().positive(),
  callId: z.number().int().positive(),
  reporterWasThere: z.boolean(),
  details: z.string().max(2000).optional(),
});
export type AgentNoShowReport = z.infer<typeof agentNoShowReportSchema>;

/** D-443 (2), D-1318: a propose answer — the call id and whether this was a replay of the same proposal. */
export const agentReferralCallProposedSchema = z.strictObject({
  callId: z.number().int().positive(),
  replayed: z.boolean(),
});
export type AgentReferralCallProposed = z.infer<typeof agentReferralCallProposedSchema>;

/** D-443 (2), D-1318: the call's state after confirming or declining. */
export const agentReferralCallAnsweredSchema = z.strictObject({
  status: z.enum(["proposed", "confirmed", "declined", "cancelled"]),
});
export type AgentReferralCallAnswered = z.infer<typeof agentReferralCallAnsweredSchema>;

/** D-443 (2), D-1318: the grant owner's own attendance after marking it. */
export const agentReferralCallAttendanceResultSchema = z.strictObject({
  attendance: z.enum(["pending", "attended", "missed"]),
});
export type AgentReferralCallAttendanceResult = z.infer<typeof agentReferralCallAttendanceResultSchema>;

/** D-443 (2), D-1318: the filed no-show report's public handle only — never its details text or reported user. */
export const agentNoShowReportedSchema = z.strictObject({
  reportId: z.number().int().positive(),
  reference: z.string().min(1),
  suspended: z.boolean(),
});
export type AgentNoShowReported = z.infer<typeof agentNoShowReportedSchema>;

export const AGENT_ERROR = {
  badKey: "This agent key is not valid",
  revoked: "This agent's access was revoked",
  expired: "This agent's access expired. Ask your seeker for a new key.",
  paused: "Your seeker paused all agents",
  scope: "This agent does not have that permission",
  rateLimited: "This agent is calling too quickly. Wait before trying again.",
  askLimit: "This agent reached its daily draft limit",
  creditLimit: "That ask would cost more credits than this agent's per-ask limit",
  /** SKIPPY-6: the grant has no `send` scope, so it may not even ask. */
  sendScope: "This agent cannot request sends",
  /** D-443 (2), D-620: withdrawing needs the same `send` scope that allowed the send. */
  withdrawScope: "This agent cannot withdraw requests",
  /** D-443 (2), D-627: confirming a held request and answering its one clarification need the same `send` scope. */
  confirmScope: "This agent cannot confirm or answer requests",
  /** SKIPPY-7: the grant has no `send` scope, so it cannot turn on auto-send. */
  autoSendScope: "This agent cannot send on its own",
  sendLimit: "This agent reached its send limit. Your seeker can approve more later.",
  needsReferrals: "This request needs referrals. Your seeker can add them on /plans.",
  draftUnknown: "This draft is not in your account",
  /** D-443 (2), D-629: answering an interest needs the same `send` scope that allows a send. */
  interestScope: "This agent cannot answer interests",
  /** D-443 (2), D-629: accepting an interest spends a referral, so it needs the grant's auto-send opt-in. */
  interestAutoSend: "Accepting an interest needs auto-send. Your seeker can accept it in their own signed-in session.",
  interestNotFound: "This interest was not found.",
  interestClosed: "This interest is no longer open.",
  interestUnavailable: "Open to referrals is unavailable right now. Try again in a moment.",
  /** D-443 (2), D-634: replying in the accepted referral conversation needs the `send` scope. */
  conversationScope: "This agent cannot send messages",
  /** D-443 (2), D-634: a replay-safe conversation send requires the direct-message Idempotency-Key rule. */
  conversationKey: "A valid Idempotency-Key header is required",
  /** D-443 (2), D-634: the same 30-messages-per-hour sender limit as the person's own conversation. */
  conversationRateLimited: "You're sending messages too quickly. Try again in a few minutes.",
  /** D-443 (2), D-634: the same Idempotency-Key was already used for another body or request. */
  conversationConflict: "This message key was already used for different content",
  conversationUnavailable: "Private conversations are not available yet",
  conversationBlocked: "This private conversation isn't available",
  conversationBlockCheckUnavailable: "This private request is unavailable right now",
  /** D-443 (2), AGENT-ACT-prep-note (D-700000): sending the optional interview prep note needs the `send` scope. */
  prepNoteScope: "This agent cannot send messages",
  /** D-443 (2), AGENT-ACT-prep-note (D-700000): the grant owner has no verified work email. */
  prepNoteUnverified: "Verify your work email to use an interview prep note",
  /** D-443 (2), AGENT-ACT-prep-note (D-700000): the neutral 404 for a malformed, blocked or unavailable request. */
  prepNoteNotAvailable: "This private prep note is not available.",
  /** D-443 (2), AGENT-ACT-prep-note (D-700000): a body that fails the strict prep-note schema. */
  prepNoteInvalid: "Check the prep note and confirm it contains no confidential material.",
  /** D-443 (2), AGENT-ACT-prep-note (D-700000): a different note was already sent for this acceptance. */
  prepNoteAlreadySent: "A prep note was already sent. Open the private conversation to read it.",
  /** D-443 (2), AGENT-ACT-prep-note (D-700000): the shared 30-messages-per-hour sender cap as the person's card. */
  prepNoteRateLimited: "You're sending messages too quickly. Try again later.",
  /** D-443 (2), AGENT-ACT-prep-note (D-700000): the prep-note store or its dependency is unavailable. */
  prepNoteUnavailable: "We could not confirm this prep note. Retry the same note; it will not be sent twice.",
  /** D-443 (2), D-640: saving, pausing or removing job-search alerts needs the grant's `draft` scope. */
  alertsScope: "This agent cannot manage job alerts",
  /** D-443 (2), D-734 (AGENT-ACT-company-alerts): adding, pausing or removing watched-company alerts needs the grant's `draft` scope. */
  companyAlertsScope: "This agent cannot manage company alerts",
  /** D-443 (2), D-836: saving or unsaving a role needs the grant's `draft` scope. */
  savedRolesScope: "This agent cannot change saved roles",
  /** D-443 (2), D-878 (AGENT-ACT-notifications): marking a private update read needs the `draft` scope. */
  notificationsScope: "This agent cannot update your notifications",
  /** D-443 (2), D-635: recording a referral milestone needs the same `send` scope a send needs. */
  progressScope: "This agent cannot record referral progress",
  /** D-443 (2), AGENT-ACT-outcomes: reporting a referral outcome needs the same `send` scope a send needs. */
  outcomeScope: "This agent cannot report referral outcomes",
  /** D-443 (2), AGENT-ACT-outcomes: sharing an outcome is the person's own signed-in choice, never an agent's. */
  outcomeSharing: "Sharing an outcome with the referrer or company counts must be changed in the person's own signed-in account.",
  /** D-443 (2), D-630: confirming the referral email needs the same `send` scope a send needs. */
  confirmReferredScope: "This agent cannot confirm referrals",
  /** D-443 (2), D-2700000 (AGENT-ACT-referrer-step-back): stepping back from an accepted referral needs the same `send` scope a send needs. */
  referrerStepBackScope: "This agent cannot step back from referrals",
  /** D-443 (2), D-2700000 (AGENT-ACT-referrer-step-back): the step-back could not be read or written right now. */
  referrerStepBackUnavailable: "Stepping back from this referral is unavailable right now. Try again in a moment.",
  /** D-443 (2), D-725 (AGENT-ACT-share-link): creating or revoking a waiting request's share link needs the `send` scope. */
  shareLinkScope: "This agent cannot share referral requests",
  /** D-443 (2), AGENT-ACT-request-share-resolve (D-17000000): the body is not the strict share-token shape. */
  shareResolveInvalid: "A share link token is required",
  /** D-443 (2), AGENT-ACT-request-share-resolve (D-17000000): the grant owner has no verified work email, so a shared request link cannot be resolved for them. */
  shareResolveUnverified: "Verify your work email to check this shared request",
  /** D-443 (2), AGENT-ACT-request-share-resolve (D-17000000): the request-share store is unavailable right now. */
  shareResolveUnavailable: "Checking this shared request is unavailable right now. Try again in a moment.",
  /** D-443 (2), AGENT-ACT-referral-share-card: creating or revoking the seeker's win share card needs the `send` scope. */
  shareCardScope: "This agent cannot manage your win share link",
  /** D-443 (2), AGENT-ACT-wall-link (D-5000): changing the person's public referrals link needs the `send` scope. */
  wallLinkScope: "This agent cannot change your public link",
  /** D-443 (2), AGENT-ACT-wall-link (D-5000): the body is not the strict public-link settings shape. */
  wallLinkInvalid: "Check your public link settings and try again",
  /** D-443 (2), AGENT-ACT-wall-link (D-5000): the person has no verified work email, so there is no public link to manage. */
  wallLinkVerifiedOnly: "Verify your work email before sharing your public link",
  /** D-443 (2), AGENT-ACT-wall-link (D-5000): the public-link store is unavailable right now. */
  wallLinkUnavailable: "Your public link is unavailable right now. Try again in a moment.",
  /** D-443 (2), AGENT-ACT-referral-drives (D-87000): publishing, co-hosting or closing a referral drive needs the `send` scope. */
  referralDriveScope: "This agent cannot manage referral drives",
  /** D-443 (2), AGENT-ACT-referral-drives (D-87000): the body does not match the strict referral-drive contract. */
  referralDriveInvalid: "Check the referral drive details and try again",
  /** D-443 (2), AGENT-ACT-referral-drives (D-87000): the person is not a verified employee at the drive's company. */
  referralDriveVerifiedOnly: "Verify your work email at this company before publishing or co-hosting a referral drive",
  /** D-443 (2), AGENT-ACT-referral-drives (D-87000): the idempotency key was already used with different drive facts. */
  referralDriveConflict: "This idempotency key was already used for a different referral drive",
  /** D-443 (2), AGENT-ACT-referral-drives (D-87000): the referral drive was not found or is no longer open. */
  referralDriveNotFound: "That referral drive is not available",
  /** D-443 (2), AGENT-ACT-referral-drives (D-87000): the referral-drive store is unavailable right now. */
  referralDriveUnavailable: "Referral drives are unavailable right now. Try again in a moment.",
  /** D-443 (2), AGENT-ACT-referral-link: naming, pausing or resuming the person's personal referral link needs the `send` scope. */
  referralLinkScope: "This agent cannot change your referral link",
  /** D-443 (2), AGENT-ACT-referral-link: the pause or resume body is not the strict empty shape. */
  referralLinkInvalid: "Check your referral link settings and try again",
  /** D-443 (2), AGENT-ACT-referral-link: the referral-link store is unavailable right now. */
  referralLinkUnavailable: "Your referral link is unavailable right now. Try again in a moment.",
  /** D-443 (2), AGENT-ACT-own-employer-domains (D-121000): the verified-employer-domains read is unavailable right now. */
  ownEmployerDomainsUnavailable: "We could not check your employer right now. Try again.",
  /** D-443 (2), AGENT-ACT-opportunity-wall-manage (D-49500): sharing or managing the person's own Opportunity Wall openings needs the `send` scope. */
  opportunityWallScope: "This agent cannot change your openings",
  /** D-443 (2), AGENT-ACT-opportunity-wall-manage (D-49500): the person has no verified work email, so they cannot post or manage an opening. */
  opportunityWallVerifiedOnly: "Verify your work email before sharing or managing openings",
  /** D-443 (2), AGENT-ACT-opportunity-wall-manage (D-49500): the body or opening id is not the strict opening shape. */
  opportunityWallInvalid: "Check the opening details and try again",
  /** D-443 (2), AGENT-ACT-opportunity-wall-manage (D-49500): a foreign or missing opening id answers this 404; ids stay unenumerable. */
  opportunityWallNotFound: "This opening is not available",
  /** D-443 (2), AGENT-ACT-opportunity-wall-manage (D-49500): the openings store is unavailable right now. */
  opportunityWallUnavailable: "Your openings are unavailable right now",
  /** D-443 (2), AGENT-ACT-wall-careers-picks: ticking or unticking a role for the person's Opportunity Wall needs the `send` scope. */
  wallCareersPicksScope: "This agent cannot choose roles for your wall",
  /** D-443 (2), AGENT-ACT-wall-careers-picks: the person has no verified work email, so there are no employer roles to read or tick. */
  wallCareersPicksVerifiedOnly: "Verify your work email before choosing roles for your wall",
  /** D-443 (2), AGENT-ACT-wall-careers-picks: the tick body is not the strict employer-policy request shape. */
  wallCareersPicksInvalid: "Check your employer-policy answer and the role choice and try again",
  /** D-443 (2), AGENT-ACT-wall-careers-picks: the employer-roles surface is unavailable right now. */
  wallCareersPicksUnavailable: "Your company's roles are unavailable right now",
  /** D-443 (2), D-722: adding or removing a block needs the same `send` scope a send needs. */
  blocksScope: "This agent cannot manage blocks",
  /** D-443 (2), D-930 (AGENT-ACT-talent-hides): adding or removing a hidden company needs the `send` scope. */
  talentHidesScope: "This agent cannot manage your hidden companies",
  /** D-443 (2), AGENT-ACT-talent-consent: opting in, opting out or revoking an employer needs the `send` scope. */
  talentConsentScope: "This agent cannot change your talent-discovery consent",
  /** D-443 (2), D-764 (AGENT-ACT-profile): changing the profile, setup answers or work items needs the same `send` scope a send needs. */
  profileScope: "This agent cannot change your profile or work",
  /** D-443 (2), D-774 (AGENT-ACT-data-export): requesting or downloading the personal data export needs the `send` scope. */
  dataExportScope: "This agent cannot request or download your data export",
  /** D-443 (2), D-846 (AGENT-ACT-resume-upload): uploading a resume needs the `send` scope. */
  resumeScope: "This agent cannot upload a resume",
  /** D-443 (2), D-995 (AGENT-ACT-resume-clear): clearing the person's saved draft resumes needs the `send` scope. */
  resumeClearScope: "This agent cannot clear saved resumes",
  /** D-443 (2), D-1321 (AGENT-ACT-resume-remove): removing a resume attached to a referral request needs the `send` scope. */
  resumeRemoveScope: "This agent cannot remove a resume from a request",
  /** D-443 (2), AGENT-ACT-document-download (D-13000000000000000000): the neutral 404 the person route answers for an unknown, foreign, passed or blocked document. */
  documentNotAvailable: "Document not found",
  /** D-443 (2), AGENT-ACT-document-download (D-13000000000000000000): the document could not be retrieved right now. */
  documentUnavailable: "We could not retrieve that document. Please try again.",
  /** D-443 (2), D-995 (AGENT-ACT-resume-clear): the resume clear store is unavailable right now. */
  resumeClearUnavailable: "Saved resumes could not be cleared right now. Try again in a moment.",
  /** D-443 (2), AGENT-ACT-resume-autofill: generating resume-based suggestions needs the `draft` scope. */
  resumeAutofillScope: "This agent cannot check a resume for suggestions",
  /** D-443 (2), AGENT-ACT-resume-autofill: the body is not the strict { attachmentId } shape. */
  resumeAutofillInvalidInput: "Choose one of your uploaded PDF resumes.",
  /** D-443 (2), AGENT-ACT-resume-autofill: missing or another person's attachment. */
  resumeAutofillNotFound: "That resume is not available in your account.",
  /** D-443 (2), AGENT-ACT-resume-autofill: the attachment is not a PDF. */
  resumeAutofillPdfRequired: "Choose a PDF resume, or enter your details yourself.",
  /** D-443 (2), AGENT-ACT-resume-autofill: the PDF is over 5 MB or 10 pages. */
  resumeAutofillPdfLimit: "Choose a PDF up to 5 MB and 10 pages.",
  /** D-443 (2), AGENT-ACT-resume-autofill: the PDF could not be parsed. */
  resumeAutofillInvalidPdf: "We couldn't read that PDF. Try another PDF, or enter your details yourself.",
  /** D-443 (2), AGENT-ACT-resume-autofill: the shared per-person 20/hour resume-check budget is spent. */
  resumeAutofillRateLimited: "You've used 20 resume checks this hour. Try again next hour, or enter your details yourself.",
  /** D-443 (2), AGENT-ACT-resume-autofill: the autofill flow is unavailable right now. */
  resumeAutofillUnavailable: "Resume suggestions are unavailable right now. You can still enter your details yourself.",
  /** D-443 (2), AGENT-ACT-smart-pitch: generating the resume-based starting draft needs the `draft` scope. */
  smartPitchScope: "This agent cannot draft a starting pitch",
  /** D-443 (2), AGENT-ACT-smart-pitch: the starting draft is unavailable right now. */
  smartPitchUnavailable: "A starting draft is unavailable right now. Try again in a moment.",
  /** D-49000: the person's shaped pitch-card profile read is unavailable. */
  pitchCardUnavailable: "Your pitch-card details are unavailable right now. Try again in a moment.",
  /** D-443 (2), AGENT-ACT-reasons-coach: sharpening the person's own three reasons needs the `draft` scope. */
  reasonsCoachScope: "This agent cannot use the reasons coach",
  /** D-443 (2), AGENT-ACT-reasons-coach: the same sentence the person's own "Sharpen this" shows when coaching is unavailable. */
  reasonsCoachUnavailable: "Coaching is unavailable right now. Your reasons have not changed.",
  /** D-443 (2), D-1223 (AGENT-ACT-ask-draft): saving or discarding the person's saved ask draft needs the `draft` scope. */
  askDraftScope: "This agent cannot change your saved draft",
  /** D-443 (2), D-1223 (AGENT-ACT-ask-draft): the person's saved ask draft store is unavailable right now. */
  askDraftUnavailable: "Your saved draft is unavailable right now. Try again in a moment.",
  /** D-443 (2), D-61000 (AGENT-ACT-seeker-radar): the composed radar read is unavailable right now. */
  seekerRadarUnavailable: "Your radar is unavailable right now. Try again in a moment.",
  /** D-443 (2), D-61000 (AGENT-ACT-seeker-radar): only an optional `since` date inside the past 30 days is accepted. */
  seekerRadarQuery: "Use only a since date in the past 30 days.",
  /** D-443 (2), D-847 (AGENT-ACT-circles): creating, joining, rotating an invite or leaving a Trusted Referral Circle needs the `send` scope. */
  circlesScope: "This agent cannot change your circles",
  /** D-443 (2), D-863 (AGENT-ACT-ats-consent): allowing the exact fields or withdrawing ATS sharing needs the `send` scope. */
  atsConsentScope: "This agent cannot change ATS sharing",
  /** D-443 (2), AGENT-ACT-ats-proof: uploading the ATS email receipt needs the `send` scope. */
  atsProofScope: "This agent cannot upload ATS receipts",
  /** D-443 (2), D-710000 (AGENT-ACT-referrer-ats-submit): the grant owner has no verified work email for the ATS referral status read. */
  referrerAtsSubmitUnverified: "Verify your work email to see this ATS referral.",
  /** D-443 (2), D-710000 (AGENT-ACT-referrer-ats-submit): a malformed, foreign or blocked referral request. */
  referrerAtsSubmitNotAvailable: "This referral request is not available.",
  /** D-443 (2), D-710000 (AGENT-ACT-referrer-ats-submit): the ATS referral status is unavailable right now. */
  referrerAtsSubmitUnavailable: "This is unavailable right now. Try again shortly.",
  /** D-443 (2), AGENT-ACT-referrer-ats-send: sending the grant owner's own accepted referral to the employer's ATS needs the `send` scope. */
  referrerAtsSendScope: "This agent cannot send referrals to the ATS",
  /** D-443 (2), D-858 (AGENT-ACT-vouch-evidence): starting a code, verifying it or removing a verified past employer needs the `send` scope. */
  vouchScope: "This agent cannot manage verified employers",
  /** D-443 (2), D-867 (AGENT-ACT-dms): sending a direct message needs the `send` scope. */
  dmsScope: "This agent cannot send direct messages",
  /** D-443 (2), D-867 (AGENT-ACT-dms): a direct-message send needs the person's Idempotency-Key rule. */
  dmsKey: "A valid Idempotency-Key header is required",
  /** D-443 (2), D-867 (AGENT-ACT-dms): the direct-message store is unavailable right now. */
  dmsUnavailable: "Direct messages are unavailable right now. Try again in a moment.",
  /** D-443 (2), D-6501 (AGENT-ACT-follow): following or unfollowing a member needs the `send` scope. */
  followScope: "This agent cannot follow or unfollow members",
  /** D-443 (2), D-6501 (AGENT-ACT-follow): the follow store is unavailable right now. */
  followUnavailable: "Follows are unavailable right now. Try again in a moment.",
  /** D-443 (2), D-869 (AGENT-ACT-alert-channels): connecting or disconnecting the person's Slack/Teams alert channel needs the `send` scope. */
  alertChannelScope: "This agent cannot change your alert channel",
  /** D-443 (2), D-874 (AGENT-ACT-company-suggestions): suggesting a company needs the `send` scope. */
  companySuggestionScope: "This agent cannot suggest companies",
  /** D-443 (2), D-900000000 (AGENT-ACT-company-referral-demand): saving a "Refer me here" company wish needs the `send` scope. */
  companyReferralDemandScope: "This agent cannot save referral wishes",
  /** D-443 (2), D-1032 (AGENT-ACT-company-claim): sending or confirming a company claim needs the `send` scope. */
  companyClaimScope: "This agent cannot manage a company claim",
  /** D-443 (2), D-1032 (AGENT-ACT-company-claim): the company-claim store is unavailable right now. */
  companyClaimUnavailable: "Company verification is unavailable right now. Try again in a moment.",
  /** D-443 (2), D-978 (AGENT-ACT-company-bonus-report): reporting a wrong company referral-bonus figure needs the `send` scope. */
  companyBonusReportScope: "This agent cannot report company bonus figures",
  /** D-443 (2), AGENT-ACT-landed-journey (D-885): sending the person's own landed thank-you needs the `send` scope. */
  landedJourneyScope: "This agent cannot send your thank-you",
  /** D-443 (2), D-889 (AGENT-ACT-referral-proof): creating, consenting to or revoking a referral proof link needs the `send` scope. */
  referralProofScope: "This agent cannot manage your referral proof links",
  /** D-443 (2), D-895 (AGENT-ACT-invite-link): creating or revoking a waiting request's one-time invite link needs the `send` scope. */
  inviteLinkScope: "This agent cannot create or revoke invite links",
  /** D-443 (2), D-5200000 (AGENT-ACT-ask-invite-claim): claiming a one-time direct referral invite link needs the `send` scope. */
  askInviteClaimScope: "This agent cannot claim referral invites",
  /** D-443 (2), D-5200000 (AGENT-ACT-ask-invite-claim): the claim body must carry a well-formed token. */
  askInviteClaimInvalid: "A referral invite token is required",
  /** D-443 (2), D-5200000 (AGENT-ACT-ask-invite-claim): the ask-invite claim store is unavailable right now. */
  askInviteClaimUnavailable: "We could not claim that referral request right now. Try again in a moment.",
  /** D-443 (2), D-983 (AGENT-ACT-personal-invite): the personal invite store is unavailable right now. */
  personalInviteUnavailable: "Personal invite links are unavailable right now. Try again in a moment.",
  /** D-443 (2), D-1580 (AGENT-ACT-personal-invite-claim): claiming a shared invite code needs a non-empty code (the person route's own 400 sentence). */
  personalInviteClaimCode: "An invite code is required",
  /** D-443 (2), D-1580 (AGENT-ACT-personal-invite-claim): claiming a shared invite code needs the grant owner's verified email (the person route's own 403 sentence). */
  personalInviteClaimVerify: "Verify your email before claiming an invite",
  /** D-443 (2), D-1580 (AGENT-ACT-personal-invite-claim): claiming a shared invite code needs the `send` scope. */
  personalInviteClaimScope: "This agent cannot claim personal invites for you",
  /** D-443 (2), D-911 (AGENT-ACT-account-preferences): changing the person's language, time zone or date format needs the `send` scope. */
  preferencesScope: "This agent cannot change your settings",
  /** D-443 (2), D-905 (AGENT-ACT-open-referrals): granting or revoking Open to referrals consent needs the `send` scope. */
  openReferralsScope: "This agent cannot change your Open to referrals consent",
  /** D-443 (2), D-122000 (AGENT-ACT-open-referrals-referrer): sending one Open to referrals referrer interest needs the `send` scope. */
  openReferralsReferrerScope: "This agent cannot send Open to referrals interests",
  /** D-443 (2), D-122000 (AGENT-ACT-open-referrals-referrer): the referrer open-referrals service is unavailable right now. */
  openReferralsReferrerUnavailable: "We could not load open referrals. Try again.",
  /** D-443 (2), D-16000 (AGENT-ACT-referrer-search-visibility): changing the person's "Let verified employees find me" visibility needs the `send` scope. */
  referrerSearchVisibilityScope: "This agent cannot change who can find you",
  /** D-443 (2), D-16000 (AGENT-ACT-referrer-search-visibility): the same idempotency key was already used for different visibility settings. */
  referrerSearchVisibilityConflict: "This visibility key was already used for different settings",
  /** D-443 (2), D-16000 (AGENT-ACT-referrer-search-visibility): the visibility store is unavailable right now. */
  referrerSearchVisibilityUnavailable: "Your find-me visibility is unavailable right now. Try again in a moment.",
  /** D-443 (2), D-850000 (AGENT-ACT-referrer-search): the grant owner has no verified work email, so candidate search is not available. */
  referrerSearchUnverified: "Verify your work email to see candidates.",
  /** D-443 (2), D-850000 (AGENT-ACT-referrer-search): the viewer is not a verified employee of a listed company, so candidate search is not available. */
  referrerSearchNotEligible: "Verify your work email to see candidates.",
  /** D-443 (2), D-850000 (AGENT-ACT-referrer-search): sending or withdrawing a candidate interest needs the `send` scope. */
  referrerSearchScope: "This agent cannot send referral interests",
  /** D-443 (2), D-850000 (AGENT-ACT-referrer-search): the candidate search query or interest body is invalid. */
  referrerSearchInvalid: "Use the job filters and page link from this page.",
  /** D-443 (2), D-850000 (AGENT-ACT-referrer-search): the viewer reached today's candidate-interest quota. */
  referrerSearchRateLimited: "You reached today's limit of 5 interests. Try again tomorrow.",
  /** D-443 (2), D-850000 (AGENT-ACT-referrer-search): the candidate search service is unavailable right now. */
  referrerSearchUnavailable: "Referrer candidate search is unavailable right now. Try again in a moment.",
  /** D-443 (2), D-200000 (AGENT-ACT-referrer-preferences): changing the person's referral settings (capacity, areas, levels, visibility, notifications, paused) needs the `send` scope. */
  referrerPreferencesScope: "This agent cannot change your referral settings",
  /** D-443 (2), D-200000 (AGENT-ACT-referrer-preferences): the referral-settings store is unavailable right now. */
  referrerPreferencesUnavailable: "We could not load your referrer settings right now. Try again in a moment.",
  /** D-443 (2), D-929 (AGENT-ACT-developer-apps): registering an app, changing its webhook or submitting it for review needs the `send` scope. */
  developerAppsScope: "This agent cannot manage your developer apps",
  /** D-443 (2), D-981 (AGENT-ACT-feedback): sending the person's own product feedback needs the `send` scope. */
  feedbackScope: "This agent cannot send feedback",
  /** D-443 (2), AGENT-ACT-trust-score: the grant owner has no private score summary to read. */
  trustScoreNotAvailable: "Your private referral score is not available.",
  /** D-443 (2), AGENT-ACT-trust-score: the scoring store is unavailable right now. */
  trustScoreUnavailable: "Your private referral score is unavailable right now. Try again in a minute.",
  /** D-443 (2), D-760000 (AGENT-ACT-request-readiness-tag): the grant owner cannot preview this pending request, or it is not a pending request. */
  readinessTagNotAvailable: "This private request is not available to your verified company account",
  /** D-443 (2), D-760000 (AGENT-ACT-request-readiness-tag): the readiness service is unavailable right now. */
  readinessTagUnavailable: "This readiness signal is unavailable right now. Try again in a minute.",
  /** D-443 (2), D-1007 (AGENT-ACT-best-bets): best bets takes no filters. */
  bestBetsQuery: "Best bets takes no filters.",
  /** D-443 (2), D-1007 (AGENT-ACT-best-bets): the best-bets store is unavailable right now. */
  bestBetsUnavailable: "We could not load your best bets. Try again.",
  /** D-443 (2), AGENT-ACT-company-response-time: the read takes exactly one listed company slug or one of the grant owner's own requests. */
  companyResponseTimeTarget: "Give one company slug or one of your own requests",
  /** D-443 (2), AGENT-ACT-company-response-time: the answer-time source is unavailable right now. */
  companyResponseTimeUnavailable: "Answer-time information is unavailable right now. Try again in a moment.",
  /** D-443 (2), AGENT-ACT-supply-rewards: the referral-reward summary store is unavailable right now. */
  supplyRewardsUnavailable: "We could not load your referral rewards right now. Try again in a moment.",
  /** D-443 (2), AGENT-ACT-account-sessions: signing out one of the person's devices needs the `send` scope. */
  sessionsScope: "This agent cannot sign out your devices",
  /** D-443 (2), AGENT-ACT-account-sessions: the id is not one of the grant owner's own active sessions. */
  sessionNotAvailable: "That session is not available",
  /** D-443 (2), AGENT-ACT-account-sessions: the session service is unavailable right now. */
  sessionManagementUnavailable: "Session management is unavailable right now",
  /** D-443 (2), AGENT-ACT-verified-history: creating or revoking the verified work history share link needs the `send` scope. */
  verifiedHistoryScope: "This agent cannot share your verified work history",
  /** D-443 (2), AGENT-ACT-verified-history: the verified work history is unavailable right now. */
  verifiedHistoryUnavailable: "Your verified work history is unavailable right now. Try again in a moment.",
  /** D-443 (2), AGENT-ACT-giving-card (D-95000): changing the person's giving-card settings needs the `send` scope. */
  givingCardScope: "This agent cannot change your giving card",
  /** D-443 (2), AGENT-ACT-giving-card (D-95000): the body is not the strict four-boolean giving-card settings shape. */
  givingCardInvalid: "Choose whether and where to show your giving card.",
  /** D-443 (2), AGENT-ACT-giving-card (D-95000): the person has no verified work email, so there is no giving card to manage. */
  givingCardVerifiedOnly: "Verify your company email to share your giving card.",
  /** D-443 (2), AGENT-ACT-giving-card (D-95000): the giving-card store is unavailable right now. */
  givingCardUnavailable: "Your giving card is unavailable right now. Try again in a moment.",
  /** D-443 (2), AGENT-ACT-giving-card-request (D-675000): the beside-name card is not available for the request. */
  givingCardNotAvailable: "This giving card is not available.",
  /** D-443 (2), AGENT-ACT-impact-card (D-9400): the aggregate impact card is unavailable right now. */
  impactCardUnavailable: "Your impact card is unavailable right now. Try again in a moment.",
  /** D-443 (2), AGENT-ACT-referrer-record (D-300000): the person has no verified work email, so there is no referral record to read. */
  referrerRecordUnverified: "Verify your work email to see your referral record",
  /** D-443 (2), AGENT-ACT-referrer-record (D-300000): the private referral record is unavailable right now. */
  referrerRecordUnavailable: "Your referral record is unavailable right now. Try again in a moment.",
  /** D-443 (2), AGENT-ACT-referrer-continuity: the referral continuity record or owned operation is unavailable right now. */
  continuityUnavailable: "Your referral continuity record is unavailable right now. Try again in a moment.",
  /** D-443 (2), AGENT-ACT-referrer-thank-yous (D-410000): the person has no verified work email, so there is no thank-you wall to read. */
  referrerThankYousUnverified: "Verify your work email to see your thank-yous",
  /** D-443 (2), AGENT-ACT-referrer-thank-yous (D-410000): the private thank-you wall is unavailable right now. */
  referrerThankYousUnavailable: "Your thank-you notes are unavailable right now. Try again in a moment.",
  /** D-443 (2), AGENT-ACT-referrer-slack-webhook (D-430000): the person has no verified work email, so there are no Slack review alerts to manage. */
  referrerSlackWebhookUnverified: "Verify your work email to manage your Slack review alerts",
  /** D-443 (2), AGENT-ACT-referrer-slack-webhook (D-430000): connecting or disconnecting the person's Slack review alerts needs the `send` scope. */
  referrerSlackWebhookScope: "This agent cannot change your Slack review alerts",
  /** D-443 (2), AGENT-ACT-referrer-slack-webhook (D-430000): the Slack review-alert store is unavailable right now. */
  referrerSlackWebhookUnavailable: "Slack review alerts are unavailable right now. Try again in a moment.",
  /** D-443 (2), D-420000 (AGENT-ACT-referrer-monthly-home): the monthly capacity read model is unavailable right now. */
  referrerHomeUnavailable: "Your referral capacity is unavailable right now. Try again in a moment.",
  /** D-443 (2), AGENT-ACT-referrer-access (D-620000): the work-email access verdict is unavailable right now. */
  referrerAccessUnavailable: "Your company-email access is unavailable right now. Try again in a moment.",
  /** D-443 (2), AGENT-ACT-referrer-impact-me (D-610000): the person has no verified work email, so there is no private impact summary to read. */
  referrerImpactMeUnverified: "Verify your company email to view your private impact",
  /** D-443 (2), AGENT-ACT-referrer-impact-me (D-610000): the private impact summary is unavailable right now. */
  referrerImpactMeUnavailable: "Your private referral impact is unavailable right now. Try again in a moment.",
  /** D-443 (2), AGENT-ACT-referrer-impact-summary (D-560000): the person has no verified work email, so there is no private impact summary to read. */
  referrerImpactUnverified: "Verify your company email to view your private impact",
  /** D-443 (2), AGENT-ACT-referrer-impact-summary (D-560000): the private impact summary is unavailable right now. */
  referrerImpactUnavailable: "Your referral impact is unavailable right now. Try again in a moment.",
  /** D-443 (2), AGENT-ACT-referrer-preview (D-670000): the person has no verified work email, so there is no pending request preview to read. */
  referrerPreviewUnverified: "Verify your work email to preview this request.",
  /** D-443 (2), AGENT-ACT-referrer-preview (D-670000): the person route's neutral 404 sentence for a malformed, blocked, foreign or unavailable request. */
  referrerPreviewNotAvailable: "This private request is not available to your verified company account",
  /** D-443 (2), AGENT-ACT-referrer-preview (D-670000): the preview loader, block check or access check is unavailable right now. */
  referrerPreviewUnavailable: "This private candidate preview is unavailable right now. Try again in a moment.",
  /** D-443 (2), AGENT-ACT-referrer-claim (D-940000): claiming a pending referral request needs the `send` scope. */
  referrerClaimScope: "This agent cannot claim referral requests",
  /** D-443 (2), AGENT-ACT-referrer-claim (D-940000): the person has no verified work email, so there is no request to claim. */
  referrerClaimUnverified: "Verify your work email to claim referral requests",
  /** D-443 (2), AGENT-ACT-referrer-claim (D-940000): the person route's neutral 404 sentence for a malformed, blocked or unavailable request. */
  referrerClaimNotAvailable: "This private request is not available",
  /** D-443 (2), AGENT-ACT-referrer-claim (D-940000): the claim service, access check or block check is unavailable right now. */
  referrerClaimUnavailable: "Claiming this referral request is unavailable right now. Try again in a moment.",
  /** D-443 (2), AGENT-ACT-referrer-handoff (D-3100000): handing a claimed referral request to a verified colleague needs the `send` scope. */
  referrerHandoffScope: "This agent cannot hand off referral requests",
  /** D-443 (2), AGENT-ACT-referrer-handoff (D-3100000): the grant owner has no verified work email, so there is no request to hand off. */
  referrerHandoffUnverified: "Verify your work email to hand off referral requests",
  /** D-443 (2), AGENT-ACT-referrer-handoff (D-3100000): the hand-off body failed the strict colleague-email, note and operation-id schema. */
  referrerHandoffInvalid: referHandoffErrorCopy("invalid_input"),
  /** D-443 (2), AGENT-ACT-referrer-handoff (D-3100000): the request is malformed, foreign or no longer held by the grant owner. */
  referrerHandoffNotAvailable: referHandoffErrorCopy("not_available"),
  /** D-443 (2), AGENT-ACT-referrer-handoff (D-3100000): the hand-off store or access check is unavailable right now. */
  referrerHandoffUnavailable: referHandoffErrorCopy("unavailable"),
  /** D-443 (2), AGENT-ACT-request-fit-packet (D-660000): the grant owner has no verified work email, so there is no claimed-request fit packet to read. */
  fitPacketUnverified: "Verify your work email to review this request.",
  /** D-443 (2), AGENT-ACT-request-fit-packet (D-660000): the request is malformed, not the grant owner's claimed request, or unavailable. */
  fitPacketNotAvailable: "This private request is not available to your verified employee account.",
  /** D-443 (2), AGENT-ACT-request-fit-packet (D-660000): the fit packet is unavailable right now. */
  fitPacketUnavailable: "This request's fit packet is unavailable right now. Try again in a moment.",
  /** D-443 (2), AGENT-ACT-referrer-decision (D-750000): accepting or declining a referral request needs the `send` scope. */
  referrerDecisionScope: "This agent cannot accept or decline referral requests",
  /** D-443 (2), AGENT-ACT-referrer-decision (D-750000): the grant owner has no verified work email, so they cannot review referrals. */
  referrerDecisionUnverified: "Verify your work email to review referral requests",
  /** D-443 (2), AGENT-ACT-referrer-decision (D-750000): the review decision body is not the strict accept or decline shape. */
  referrerDecisionInvalid: "Choose accept or a concise decline reason",
  /** D-443 (2), AGENT-ACT-referrer-decision (D-750000): the request is malformed, foreign or no longer available. */
  referrerDecisionNotAvailable: "This private request is no longer available",
  /** D-443 (2), AGENT-ACT-referrer-decision (D-750000): the pair is blocked; the neutral blocked sentence the conversation routes use. */
  referrerDecisionBlocked: "This private conversation isn't available",
  /** D-443 (2), AGENT-ACT-referrer-decision (D-750000): the review decision service is unavailable right now. */
  referrerDecisionUnavailable: "Your referral decision is unavailable right now. Try again in a moment.",
  /** D-443 (2), AGENT-ACT-referrer-bonus-tracker (D-310000): the person has no verified work email, so there is no referral progress to read. */
  referrerBonusTrackerUnverified: "Verify your work email to view your referral progress",
  /** D-443 (2), AGENT-ACT-referrer-bonus-tracker (D-310000): the private referral tracker is unavailable right now. */
  referrerBonusTrackerUnavailable: "Your referral progress is unavailable right now. Try again in a moment.",
  /** D-443 (2), AGENT-ACT-referrer-inbox (D-680000): the person has no verified work email, so there is no referral inbox to read. */
  referrerInboxUnverified: "Verify your work email to view your referral inbox.",
  /** D-443 (2), AGENT-ACT-referrer-inbox (D-680000): the scope query is not new, saved or completed. */
  referrerInboxScope: "Choose new, saved or completed.",
  /** D-443 (2), AGENT-ACT-referrer-inbox (D-680000): the referral inbox is unavailable right now. */
  referrerInboxUnavailable: "We could not load your referral inbox right now. Try again in a moment.",
  /** D-443 (2), AGENT-ACT-referrer-colleague-invite (D-750000000000): the person has no verified work email, so there is no colleague invite to read. */
  referrerColleagueInviteUnverified: "Verify your work email to see your colleague invite.",
  /** D-443 (2), AGENT-ACT-referrer-colleague-invite (D-750000000000): the colleague invite is unavailable right now. */
  referrerColleagueInviteUnavailable: "We could not load the colleague invite right now. Try again in a moment.",
  /** D-443 (2), AGENT-ACT-referrer-availability (D-1200000): opening referral capacity needs the `send` scope. */
  referrerAvailabilityScope: "This agent cannot open referral capacity",
  /** D-443 (2), AGENT-ACT-referrer-availability (D-1200000): the grant owner has no verified work email. */
  referrerAvailabilityUnverified: "Verify your work email to open referral capacity",
  /** D-443 (2), AGENT-ACT-referrer-availability (D-1200000): the requested slot count is not 1, 2 or 3. */
  referrerAvailabilitySlots: "Open between one and three real referral slots",
  /** D-443 (2), AGENT-ACT-referrer-availability (D-1200000): the availability store is unavailable right now. */
  referrerAvailabilityUnavailable: "Opening referral capacity is unavailable right now. Try again in a moment.",
  /** D-443 (2), AGENT-ACT-referrer-save (D-5100000): saving or unsaving a pending referral request needs the `draft` scope. */
  referrerSaveScope: "This agent cannot change saved requests",
  /** D-443 (2), AGENT-ACT-referrer-save (D-5100000): the grant owner has no verified work email, so they cannot save referral requests. */
  referrerSaveUnverified: "Verify your work email to save referral requests",
  /** D-443 (2), AGENT-ACT-referrer-save (D-5100000): the request is malformed, blocked or no longer available to save. */
  referrerSaveNotAvailable: "This private referral request is no longer available to save",
  /** D-443 (2), AGENT-ACT-referrer-save (D-5100000): the request id or body is not the strict save shape. */
  referrerSaveInvalid: "Send { saved: true } or { saved: false }.",
  /** D-443 (2), AGENT-ACT-referrer-save (D-5100000): the save store is unavailable right now. */
  referrerSaveUnavailable: "Saving this referral request is unavailable right now. Try again in a moment.",
  /** D-443 (2), D-9965 (AGENT-ACT-both-roles-prompt): dismissing the first-request "Where do you work now?" offer needs the `send` scope. */
  bothRolesPromptScope: "Saving this choice needs your agent's send permission.",
  /** D-443 (2), D-9965 (AGENT-ACT-both-roles-prompt): the both-roles prompt store is unavailable right now. */
  bothRolesPromptUnavailable: "Your workspace prompt is unavailable right now. Try again in a moment.",
  /** D-443 (2), D-1058 (AGENT-ACT-safety-reports): filing a report needs the `send` scope. */
  safetyReportsScope: "This agent cannot file safety reports",
  /** D-443 (2), D-1058 (AGENT-ACT-safety-reports): the safety-report store is unavailable right now. */
  safetyReportsUnavailable: "Safety reports are unavailable right now. Try again in a moment.",
  /** D-443 (2), D-1058 (AGENT-ACT-safety-reports): the report body failed the strict schema. */
  safetyReportsInvalid: "Check your report and try again.",
  /** D-443 (2), D-1318 (AGENT-ACT-referral-calls): proposing, answering, marking attendance or filing a no-show for the person's own call needs the `send` scope. */
  referralCallsScope: "This agent cannot change your referral calls",
  /** D-443 (2), D-1318 (AGENT-ACT-referral-calls): the no-show service or store is unavailable right now. */
  referralCallsUnavailable: "Your referral calls are unavailable right now. Try again in a moment.",
  /** D-443 (2), D-1318 (AGENT-ACT-referral-calls): the call or no-show body failed the strict schema. */
  referralCallsInvalid: "Check the call details and try again.",
  /** D-443 (2), D-1318 (AGENT-ACT-referral-calls): this reporter already filed a no-show report for this call. */
  noShowAlreadyReported: "You have already reported this missed call.",
  /** D-443 (2), AGENT-ACT-privacy-requests: the privacy-requests store is unavailable right now. */
  privacyRequestsUnavailable: "Your privacy requests are unavailable right now. Try again in a moment.",
  /** D-443 (2), AGENT-ACT-quote: the quote needs a job link, a catalog job or an opportunity. */
  quoteTarget: "Give a job link, a catalog job or an opportunity to quote",
  /** D-443 (2), AGENT-ACT-quote: the same retryable sentence the person's quote route answers. */
  quoteUnavailable: "We could not price this referral request just now. Try again in a moment.",
  /** D-443 (2), D-1097 (AGENT-ACT-subscription-cancel): cancelling the plan renewal needs the `send` scope. */
  subscriptionCancelScope: "This agent cannot cancel your plan",
  /** D-443 (2), D-1097 (AGENT-ACT-subscription-cancel): plan cancellation is unavailable right now. */
  subscriptionCancelUnavailable: "Plan cancellation is unavailable right now. Try again in a moment.",
  /** D-443 (2), D-1200 (AGENT-ACT-billing-receipts): the payment-receipts store is unavailable right now. */
  billingReceiptsUnavailable: "Your payment receipts are unavailable right now. Try again in a moment.",
  /** D-443 (2), D-1346 (AGENT-ACT-skippy): the Skippy assistant state or turn is unavailable right now. */
  skippieUnavailable: "Skippy is unavailable right now. Try again in a moment.",
  /** D-443 (2), AGENT-ACT-skippie-access (D-740000): the Skippy availability verdict is unavailable right now. */
  skippieAccessUnavailable: "Skippy access is unavailable right now. Try again in a moment.",
  /** D-443 (2), D-1346 (AGENT-ACT-skippy): the same sentence the person's own turn route answers for a malformed turn. */
  skippieTurnInvalid: "That did not come through. Try again.",
  /** D-443 (2), D-1346 (AGENT-ACT-skippy): the person's own daily-limit sentence (SKIPPIE_SEEKER_DAILY_CAP = 20). */
  skippieCapped: "You've reached today's Skippy limit (20 messages). It resets tomorrow.",
  /** D-443 (2), D-4003 (AGENT-ACT-skippy-send-scope): a Skippy turn that sends a referral request needs the grant's `send` scope. */
  skippieSendScope: "This agent cannot send referral requests",
  /** D-443 (2), D-4003 (AGENT-ACT-skippy-send-scope): a Skippy send spends a referral, so it needs the grant's auto-send opt-in. */
  skippieAutoSend: "Sending a request through Skippy needs auto-send. Your seeker can send it in their own signed-in session.",
  /** D-443 (2), D-1379 (AGENT-ACT-push-notifications): the grant owner's device push settings are unavailable right now. */
  pushUnavailable: "Your notification settings are unavailable right now. Try again in a moment.",
  /** D-443 (2), D-1379 (AGENT-ACT-push-notifications): the quiet-hour body is not the strict push-preferences shape. */
  pushPreferencesInvalid: "Check your quiet hours and try again",
  /** D-443 (2), D-1379 (AGENT-ACT-push-notifications): the subscription is not one of the grant owner's own devices. */
  pushSubscriptionNotFound: "That notification setting is not available",
  /** D-443 (2), D-1379 (AGENT-ACT-push-notifications): the subscription generation changed since it was read. */
  pushStaleGeneration: "These notification settings changed. Read them again and retry.",
  /** D-443 (2), D-1379 (AGENT-ACT-push-notifications): the same operationId was already used for different settings. */
  pushOperationConflict: "This operation was already used for different settings",
  /** D-443 (2), D-2311 (AGENT-ACT-connected-assistants): the connection is not one of the grant owner's own connected assistants (the person route's own 404 sentence). */
  assistantConnectionNotFound: "This assistant is not connected to your account",
  /** D-443 (2), D-2311 (AGENT-ACT-connected-assistants): the token is not one of the grant owner's own personal API tokens (the person route's own 404 sentence). */
  assistantTokenNotFound: "This token is not in your account",
  /** D-443 (2), D-2311 (AGENT-ACT-connected-assistants): disconnecting an assistant or revoking a personal API token needs the `send` scope. */
  assistantScope: "This agent cannot manage your connected assistants",
  /** D-443 (2), D-2311 (AGENT-ACT-connected-assistants): the assistant store is unavailable right now. */
  assistantsUnavailable: "Your connected assistants are unavailable right now. Try again in a moment.",
  /** D-443 (2), AGENT-ACT-assistants-access (D-630000): the assistant access readout is unavailable right now. */
  assistantAccessUnavailable: "Your assistant access is unavailable right now. Try again in a moment.",
  /** D-443 (2), D-1960 (AGENT-ACT-push-subscription-off): the body is not the strict subscription-delete shape. */
  pushSubscriptionOffInvalid: "Check the notification settings and try again",
  /** D-443 (2), AGENT-ACT-employer-tools: reading the talent list, opportunities or spend history needs an approved employer account. */
  employerAccessRequired: "Employer access is required",
  /** D-443 (2), AGENT-ACT-employer-tools: the employer read store is unavailable right now. */
  employerToolsUnavailable: "Your employer tools are unavailable right now. Try again in a moment.",
  /** D-443 (2), AGENT-ACT-employer-tools: the talent list accepts only query and location strings. */
  employerToolsQuery: "Use only a query and location, up to 120 characters each.",
  /** D-443 (2), D-800000000 (AGENT-ACT-employer-account): opening or updating the grant owner's own employer account needs the `send` scope. */
  employerAccountScope: "Opening an employer account needs the send scope.",
  /** D-443 (2), D-800000000 (AGENT-ACT-employer-account): the account body is not the strict shape (missing or non-string companyName, extra field). */
  employerAccountInvalid: "Add your company name and use your verified sign-in email for employer review.",
  /** D-443 (2), D-800000000 (AGENT-ACT-employer-account): the employer account store is unavailable right now. */
  employerAccountUnavailable: "Opening your employer account is unavailable right now. Try again in a moment.",
  /** D-443 (2), D-85000 (AGENT-ACT-employer-talent-profile): the person's route's own 404 sentence for an unknown or foreign talent ref. */
  talentProfileNotFound: "Talent profile not found",
  /** D-443 (2), D-85000 (AGENT-ACT-employer-talent-profile): the person's route's own 402 sentence when no active consented unlock exists. */
  talentProfileLocked: "Unlock this profile with credits before viewing it",
  /** D-443 (2), D-45000 (AGENT-ACT-employer-post-role): posting the grant owner's own urgent role needs the `send` scope. */
  employerPostScope: "Posting a role needs the send scope.",
  /** D-443 (2), D-45000 (AGENT-ACT-employer-post-role): the role body is not the strict four-field shape. */
  employerPostInvalid: "Check the role title and role link and try again.",
  /** D-443 (2), D-45000 (AGENT-ACT-employer-post-role): the employer posting store is unavailable right now. */
  employerPostUnavailable: "Posting a role is unavailable right now. Nothing was changed.",
  /** D-443 (2), D-7000000000 (AGENT-ACT-employer-sponsor): sponsoring the grant owner's own role needs the `send` scope. */
  employerSponsorScope: "Sponsoring a role needs the send scope.",
  /** D-443 (2), D-7000000000 (AGENT-ACT-employer-sponsor): the person route's own 503 sentence while paid placement is paused (nothing charged). */
  employerSponsorPaused: "Paid placement is paused right now. Nothing was charged — please try again later.",
  /** D-443 (2), D-7000000000 (AGENT-ACT-employer-sponsor): the person route's own 400 sentence for a tier other than featured or spotlight. */
  employerSponsorInvalid: "Choose a featured or spotlight sponsorship tier",
  /** D-443 (2), D-7000000000 (AGENT-ACT-employer-sponsor): the person route's own 400 sentence for a malformed opportunity reference. */
  employerSponsorInvalidReference: "Invalid opportunity reference",
  /** D-443 (2), D-7000000000 (AGENT-ACT-employer-sponsor): the employer sponsorship store is unavailable right now. */
  employerSponsorUnavailable: "Sponsoring this role is unavailable right now. Try again in a moment.",
  /** D-443 (2), D-2000000000 (AGENT-ACT-employer-ats-connections): connecting or disconnecting the grant owner's own employer ATS connections needs the `send` scope. */
  employerAtsScope: "Managing ATS connections needs the send scope.",
  /** D-443 (2), D-2000000000 (AGENT-ACT-employer-ats-connections): the connection id in the path is not a positive integer. */
  employerAtsInvalid: "Check the ATS connection and try again.",
  /** D-443 (2), D-2000000000 (AGENT-ACT-employer-ats-connections): the employer ATS connection service is unavailable right now. */
  employerAtsUnavailable: "The ATS connections are unavailable right now. Try again in a moment.",
  /** D-443 (2), D-35000000 (AGENT-ACT-employer-talent-intro): requesting an intro needs the `send` scope. */
  employerIntroScope: "Requesting an intro needs the send scope.",
  /** D-443 (2), D-35000000 (AGENT-ACT-employer-talent-intro): the person route's own 409 sentence when no active consented unlock exists. */
  employerIntroRequiresUnlock: "Unlock this profile before requesting an intro",
  /** D-443 (2), D-35000000 (AGENT-ACT-employer-talent-intro): the intro notification store is unavailable right now. */
  employerIntroUnavailable: "We could not send the intro request. Try again in a moment.",
  /** D-443 (2), D-100000000 (AGENT-ACT-employer-talent-unlock): unlocking a talent profile needs the `send` scope. */
  employerTalentUnlockScope: "This agent cannot unlock talent profiles",
  /** D-443 (2), D-100000000 (AGENT-ACT-employer-talent-unlock): the unlock store is unavailable right now. */
  employerTalentUnlockUnavailable: "Unlocking this talent profile is unavailable right now. Try again in a moment.",
  /** D-443 (2), D-200000000000 (AGENT-ACT-employer-unlock-credits): buying unlock-credit packs needs the `send` scope. */
  employerUnlockCreditsScope: "Buying unlock credits needs the send scope.",
  /** D-443 (2), D-200000000000 (AGENT-ACT-employer-unlock-credits): the unlock-credit checkout is unavailable right now. */
  employerUnlockCreditsUnavailable: "Buying unlock credits is unavailable right now. Try again in a moment.",
  /** D-443 (2), AGENT-ACT-request-evidence (D-640000): the person route's own neutral 404 sentence for a malformed, foreign or unavailable request. */
  requestEvidenceNotAvailable: "This private request is not available to your verified employee account.",
  /** D-443 (2), AGENT-ACT-request-evidence (D-640000): the request's vouch evidence is unavailable right now. */
  requestEvidenceUnavailable: "This request's evidence is unavailable right now. Try again in a moment.",
  /** D-443 (2), AGENT-ACT-request-detail (D-690000): the person has no verified work email, so they cannot view this request. */
  requestDetailUnverified: "Verify your work email to view this request.",
  /** D-443 (2), AGENT-ACT-request-detail (D-690000): the person route's own neutral 404 sentence for a malformed, blocked, foreign or unavailable request. */
  requestDetailNotAvailable: "This private request is not assigned to your verified employee account",
  /** D-443 (2), AGENT-ACT-request-detail (D-690000): the claimed request detail is unavailable right now. */
  requestDetailUnavailable: "We could not load this private referral request right now. Try again in a moment.",
  /** D-443 (2), AGENT-ACT-agent-payment-grant (D-770000): the agent payment-grant store is unavailable right now. */
  paymentGrantUnavailable: "Your agent payment settings are unavailable right now. Try again in a moment.",
  /** D-443 (2), AGENT-ACT-agent-events (D-21000000): the agent activity-events read is unavailable right now. */
  agentEventsUnavailable: "Your agent activity is unavailable right now. Try again in a moment.",
  /** D-443 (2), AGENT-ACT-extend-referred-deadline (D-2600000): extending a referral deadline needs the `send` scope. */
  extendDeadlineScope: "This agent cannot extend a referral deadline",
  /** D-443 (2), AGENT-ACT-extend-referred-deadline (D-2600000): the grant owner has no verified work email. */
  extendDeadlineUnverified: "Verify your work email to extend a referral deadline",
  /** D-443 (2), AGENT-ACT-extend-referred-deadline (D-2600000): the person route's own neutral 404 sentence for a malformed, blocked, unknown or not-owned request. */
  extendDeadlineNotAvailable: "This private request is not available",
  /** D-443 (2), AGENT-ACT-extend-referred-deadline (D-2600000): the deadline extension is unavailable right now. */
  extendDeadlineUnavailable: "Extending this referral deadline is unavailable right now. Try again in a moment.",
  /** D-443 (2), AGENT-ACT-moderation-appeal (D-18000000): submitting or previewing a moderation appeal needs the `send` scope. */
  appealScope: "This agent cannot submit an appeal",
  /** D-443 (2), AGENT-ACT-moderation-appeal (D-18000000): the notice token is malformed, unknown or belongs to another person's decision. */
  appealInvalid: "This appeal notice is not valid for this account.",
  /** D-443 (2), AGENT-ACT-moderation-appeal (D-18000000): the strict appeal body failed (bad token or statement length). */
  appealStatement: "Write your appeal between 10 and 2,000 characters.",
  /** D-443 (2), AGENT-ACT-moderation-appeal (D-18000000): the 14-day appeal window has closed. */
  appealExpired: "The 14-day appeal window has closed.",
  /** D-443 (2), AGENT-ACT-moderation-appeal (D-18000000): one appeal per decision is already on record. */
  appealSubmitted: "Your appeal was already submitted.",
  /** D-443 (2), AGENT-ACT-moderation-appeal (D-18000000): the appeal store or dependency is unavailable right now. */
  appealUnavailable: "We could not submit this appeal right now. Try again in a moment.",
  /** D-443 (2), AGENT-ACT-job-link-preview (D-110000000000): the pasted job link is missing, malformed or too long. */
  jobLinkPreviewInvalid: "Paste a complete public HTTP(S) job link.",
  /** D-443 (2), AGENT-ACT-job-link-preview (D-110000000000): the preview pipeline is unavailable right now. */
  jobLinkPreviewUnavailable: "We could not preview this job link right now. Try again in a moment.",
  /** D-443 (2), AGENT-ACT-card-validation: starting the free-allowance card validation needs the `send` scope. */
  cardValidationScope: "This agent cannot set up card validation",
  /** D-443 (2), AGENT-ACT-card-validation: the switch is off or the hosted-page dependency is not wired (the person route's 503 sentence). */
  cardValidationNotAvailable: "Card validation is not available. Nothing has been charged.",
  /** D-443 (2), AGENT-ACT-card-validation: Chargebee's hosted page could not be created right now (the person route's 502 sentence). */
  cardValidationUnavailable: "Card validation is unavailable right now. Nothing has been charged.",
  /** D-443 (2), AGENT-ACT-pre-accept-question-ask: asking the one anonymous pre-accept question needs the `send` scope. */
  clarifyAskScope: "This agent cannot ask pre-accept questions",
  /** D-443 (2), AGENT-ACT-pre-accept-question-ask: the grant owner has no verified work email, so they cannot ask a pre-accept question. */
  clarifyAskUnverified: "Verify your work email to ask a pre-accept question",
  /** D-443 (2), AGENT-ACT-pre-accept-question-ask: the clarification store or work-email check is unavailable right now. */
  clarifyAskUnavailable: "Asking a pre-accept question is unavailable right now. Try again in a moment.",
  /** D-443 (2), AGENT-ACT-banded-offer: the live banded offer read failed or is unwired (never a false "not on sale"). */
  offerUnavailable: "Offer details are unavailable right now. Try again in a moment.",
} as const;

/**
 * D-443 (2), AGENT-CODE: one stable machine-readable code for every AGENT_ERROR sentence.
 * Callers branch on `code`; `error` stays the human sentence for logs and people. The first
 * seven are the agreed entrance codes; every later key derives one lower-snake code from its
 * AGENT_ERROR key (unique across the table).
 */
export const AGENT_ERROR_CODE = {
  badKey: "bad_key",
  revoked: "revoked",
  expired: "expired",
  paused: "paused",
  scope: "scope",
  rateLimited: "rate_limited",
  askLimit: "agent_request_limit",
  creditLimit: "credit_limit",
  sendScope: "send_scope",
  withdrawScope: "withdraw_scope",
  confirmScope: "confirm_scope",
  autoSendScope: "auto_send_scope",
  sendLimit: "send_limit",
  needsReferrals: "needs_referrals",
  draftUnknown: "draft_unknown",
  interestScope: "interest_scope",
  interestAutoSend: "interest_auto_send",
  interestNotFound: "interest_not_found",
  interestClosed: "interest_closed",
  interestUnavailable: "interest_unavailable",
  conversationScope: "conversation_scope",
  conversationKey: "conversation_key",
  conversationRateLimited: "conversation_rate_limited",
  conversationConflict: "conversation_conflict",
  conversationUnavailable: "conversation_unavailable",
  conversationBlocked: "conversation_blocked",
  conversationBlockCheckUnavailable: "conversation_block_check_unavailable",
  prepNoteScope: "prep_note_scope",
  prepNoteUnverified: "prep_note_unverified",
  prepNoteNotAvailable: "prep_note_not_available",
  prepNoteInvalid: "prep_note_invalid",
  prepNoteAlreadySent: "prep_note_already_sent",
  prepNoteRateLimited: "prep_note_rate_limited",
  prepNoteUnavailable: "prep_note_unavailable",
  alertsScope: "alerts_scope",
  companyAlertsScope: "company_alerts_scope",
  savedRolesScope: "saved_roles_scope",
  notificationsScope: "notifications_scope",
  progressScope: "progress_scope",
  outcomeScope: "outcome_scope",
  outcomeSharing: "outcome_sharing",
  confirmReferredScope: "confirm_referred_scope",
  referrerStepBackScope: "referrer_step_back_scope",
  referrerStepBackUnavailable: "referrer_step_back_unavailable",
  shareLinkScope: "share_link_scope",
  shareResolveInvalid: "share_resolve_invalid",
  shareResolveUnverified: "share_resolve_unverified",
  shareResolveUnavailable: "share_resolve_unavailable",
  shareCardScope: "share_card_scope",
  wallLinkScope: "wall_link_scope",
  wallLinkInvalid: "wall_link_invalid",
  wallLinkVerifiedOnly: "wall_link_verified_only",
  wallLinkUnavailable: "wall_link_unavailable",
  referralDriveScope: "referral_drive_scope",
  referralDriveInvalid: "referral_drive_invalid",
  referralDriveVerifiedOnly: "referral_drive_verified_only",
  referralDriveConflict: "referral_drive_conflict",
  referralDriveNotFound: "referral_drive_not_found",
  referralDriveUnavailable: "referral_drive_unavailable",
  referralLinkScope: "referral_link_scope",
  referralLinkInvalid: "referral_link_invalid",
  referralLinkUnavailable: "referral_link_unavailable",
  ownEmployerDomainsUnavailable: "own_employer_domains_unavailable",
  opportunityWallScope: "opportunity_wall_scope",
  opportunityWallVerifiedOnly: "opportunity_wall_verified_only",
  opportunityWallInvalid: "opportunity_wall_invalid",
  opportunityWallNotFound: "opportunity_wall_not_found",
  opportunityWallUnavailable: "opportunity_wall_unavailable",
  wallCareersPicksScope: "wall_careers_picks_scope",
  wallCareersPicksVerifiedOnly: "wall_careers_picks_verified_only",
  wallCareersPicksInvalid: "wall_careers_picks_invalid",
  wallCareersPicksUnavailable: "wall_careers_picks_unavailable",
  blocksScope: "blocks_scope",
  talentHidesScope: "talent_hides_scope",
  talentConsentScope: "talent_consent_scope",
  profileScope: "profile_scope",
  dataExportScope: "data_export_scope",
  resumeScope: "resume_scope",
  resumeClearScope: "resume_clear_scope",
  resumeRemoveScope: "resume_remove_scope",
  documentNotAvailable: "document_not_available",
  documentUnavailable: "document_unavailable",
  resumeClearUnavailable: "resume_clear_unavailable",
  resumeAutofillScope: "resume_autofill_scope",
  resumeAutofillInvalidInput: "resume_autofill_invalid_input",
  resumeAutofillNotFound: "resume_autofill_not_found",
  resumeAutofillPdfRequired: "resume_autofill_pdf_required",
  resumeAutofillPdfLimit: "resume_autofill_pdf_limit",
  resumeAutofillInvalidPdf: "resume_autofill_invalid_pdf",
  resumeAutofillRateLimited: "resume_autofill_rate_limited",
  resumeAutofillUnavailable: "resume_autofill_unavailable",
  smartPitchScope: "smart_pitch_scope",
  smartPitchUnavailable: "smart_pitch_unavailable",
  pitchCardUnavailable: "pitch_card_unavailable",
  reasonsCoachScope: "reasons_coach_scope",
  reasonsCoachUnavailable: "reasons_coach_unavailable",
  askDraftScope: "ask_draft_scope",
  askDraftUnavailable: "ask_draft_unavailable",
  seekerRadarUnavailable: "seeker_radar_unavailable",
  seekerRadarQuery: "seeker_radar_query",
  circlesScope: "circles_scope",
  atsConsentScope: "ats_consent_scope",
  atsProofScope: "ats_proof_scope",
  referrerAtsSubmitUnverified: "referrer_ats_submit_unverified",
  referrerAtsSubmitNotAvailable: "referrer_ats_submit_not_available",
  referrerAtsSubmitUnavailable: "referrer_ats_submit_unavailable",
  referrerAtsSendScope: "referrer_ats_send_scope",
  vouchScope: "vouch_scope",
  dmsScope: "dms_scope",
  dmsKey: "dms_key",
  dmsUnavailable: "dms_unavailable",
  followScope: "follow_scope",
  followUnavailable: "follow_unavailable",
  alertChannelScope: "alert_channel_scope",
  companySuggestionScope: "company_suggestion_scope",
  companyReferralDemandScope: "company_referral_demand_scope",
  companyClaimScope: "company_claim_scope",
  companyClaimUnavailable: "company_claim_unavailable",
  companyBonusReportScope: "company_bonus_report_scope",
  landedJourneyScope: "landed_journey_scope",
  referralProofScope: "referral_proof_scope",
  inviteLinkScope: "invite_link_scope",
  askInviteClaimScope: "ask_invite_claim_scope",
  askInviteClaimInvalid: "ask_invite_claim_invalid",
  askInviteClaimUnavailable: "ask_invite_claim_unavailable",
  personalInviteUnavailable: "personal_invite_unavailable",
  personalInviteClaimCode: "personal_invite_claim_code",
  personalInviteClaimVerify: "personal_invite_claim_verify",
  personalInviteClaimScope: "personal_invite_claim_scope",
  preferencesScope: "preferences_scope",
  openReferralsScope: "open_referrals_scope",
  openReferralsReferrerScope: "open_referrals_referrer_scope",
  openReferralsReferrerUnavailable: "open_referrals_referrer_unavailable",
  referrerSearchVisibilityScope: "referrer_search_visibility_scope",
  referrerSearchVisibilityConflict: "referrer_search_visibility_conflict",
  referrerSearchVisibilityUnavailable: "referrer_search_visibility_unavailable",
  referrerSearchUnverified: "referrer_search_unverified",
  referrerSearchNotEligible: "referrer_search_not_eligible",
  referrerSearchScope: "referrer_search_scope",
  referrerSearchInvalid: "referrer_search_invalid",
  referrerSearchRateLimited: "referrer_search_rate_limited",
  referrerSearchUnavailable: "referrer_search_unavailable",
  referrerPreferencesScope: "referrer_preferences_scope",
  referrerPreferencesUnavailable: "referrer_preferences_unavailable",
  developerAppsScope: "developer_apps_scope",
  feedbackScope: "feedback_scope",
  trustScoreNotAvailable: "trust_score_not_available",
  trustScoreUnavailable: "trust_score_unavailable",
  readinessTagNotAvailable: "readiness_tag_not_available",
  readinessTagUnavailable: "readiness_tag_unavailable",
  bestBetsQuery: "best_bets_query",
  bestBetsUnavailable: "best_bets_unavailable",
  companyResponseTimeTarget: "company_response_time_target",
  companyResponseTimeUnavailable: "company_response_time_unavailable",
  supplyRewardsUnavailable: "supply_rewards_unavailable",
  sessionsScope: "sessions_scope",
  sessionNotAvailable: "session_not_available",
  sessionManagementUnavailable: "session_management_unavailable",
  verifiedHistoryScope: "verified_history_scope",
  verifiedHistoryUnavailable: "verified_history_unavailable",
  givingCardScope: "giving_card_scope",
  givingCardInvalid: "giving_card_invalid",
  givingCardVerifiedOnly: "giving_card_verified_only",
  givingCardUnavailable: "giving_card_unavailable",
  givingCardNotAvailable: "giving_card_not_available",
  impactCardUnavailable: "impact_card_unavailable",
  referrerRecordUnverified: "referrer_record_unverified",
  referrerRecordUnavailable: "referrer_record_unavailable",
  continuityUnavailable: "continuity_unavailable",
  referrerThankYousUnverified: "referrer_thank_yous_unverified",
  referrerThankYousUnavailable: "referrer_thank_yous_unavailable",
  referrerSlackWebhookUnverified: "referrer_slack_webhook_unverified",
  referrerSlackWebhookScope: "referrer_slack_webhook_scope",
  referrerSlackWebhookUnavailable: "referrer_slack_webhook_unavailable",
  referrerHomeUnavailable: "referrer_home_unavailable",
  referrerAccessUnavailable: "referrer_access_unavailable",
  referrerImpactMeUnverified: "referrer_impact_me_unverified",
  referrerImpactMeUnavailable: "referrer_impact_me_unavailable",
  referrerImpactUnverified: "referrer_impact_unverified",
  referrerImpactUnavailable: "referrer_impact_unavailable",
  referrerPreviewUnverified: "referrer_preview_unverified",
  referrerPreviewNotAvailable: "referrer_preview_not_available",
  referrerPreviewUnavailable: "referrer_preview_unavailable",
  referrerClaimScope: "referrer_claim_scope",
  referrerClaimUnverified: "referrer_claim_unverified",
  referrerClaimNotAvailable: "referrer_claim_not_available",
  referrerClaimUnavailable: "referrer_claim_unavailable",
  referrerHandoffScope: "referrer_handoff_scope",
  referrerHandoffUnverified: "referrer_handoff_unverified",
  referrerHandoffInvalid: "referrer_handoff_invalid",
  referrerHandoffNotAvailable: "referrer_handoff_not_available",
  referrerHandoffUnavailable: "referrer_handoff_unavailable",
  fitPacketUnverified: "fit_packet_unverified",
  fitPacketNotAvailable: "fit_packet_not_available",
  fitPacketUnavailable: "fit_packet_unavailable",
  referrerDecisionScope: "referrer_decision_scope",
  referrerDecisionUnverified: "referrer_decision_unverified",
  referrerDecisionInvalid: "referrer_decision_invalid",
  referrerDecisionNotAvailable: "referrer_decision_not_available",
  referrerDecisionBlocked: "referrer_decision_blocked",
  referrerDecisionUnavailable: "referrer_decision_unavailable",
  referrerBonusTrackerUnverified: "referrer_bonus_tracker_unverified",
  referrerBonusTrackerUnavailable: "referrer_bonus_tracker_unavailable",
  referrerInboxUnverified: "referrer_inbox_unverified",
  referrerInboxScope: "referrer_inbox_scope",
  referrerInboxUnavailable: "referrer_inbox_unavailable",
  referrerColleagueInviteUnverified: "referrer_colleague_invite_unverified",
  referrerColleagueInviteUnavailable: "referrer_colleague_invite_unavailable",
  referrerAvailabilityScope: "referrer_availability_scope",
  referrerAvailabilityUnverified: "referrer_availability_unverified",
  referrerAvailabilitySlots: "referrer_availability_slots",
  referrerAvailabilityUnavailable: "referrer_availability_unavailable",
  referrerSaveScope: "referrer_save_scope",
  referrerSaveUnverified: "referrer_save_unverified",
  referrerSaveNotAvailable: "referrer_save_not_available",
  referrerSaveInvalid: "referrer_save_invalid",
  referrerSaveUnavailable: "referrer_save_unavailable",
  bothRolesPromptScope: "both_roles_prompt_scope",
  bothRolesPromptUnavailable: "both_roles_prompt_unavailable",
  safetyReportsScope: "safety_reports_scope",
  safetyReportsUnavailable: "safety_reports_unavailable",
  safetyReportsInvalid: "safety_reports_invalid",
  referralCallsScope: "referral_calls_scope",
  referralCallsUnavailable: "referral_calls_unavailable",
  referralCallsInvalid: "referral_calls_invalid",
  noShowAlreadyReported: "no_show_already_reported",
  privacyRequestsUnavailable: "privacy_requests_unavailable",
  quoteTarget: "quote_target",
  quoteUnavailable: "quote_unavailable",
  subscriptionCancelScope: "subscription_cancel_scope",
  subscriptionCancelUnavailable: "subscription_cancel_unavailable",
  billingReceiptsUnavailable: "billing_receipts_unavailable",
  skippieUnavailable: "skippie_unavailable",
  skippieAccessUnavailable: "skippie_access_unavailable",
  skippieTurnInvalid: "skippie_turn_invalid",
  skippieCapped: "skippie_capped",
  skippieSendScope: "skippie_send_scope",
  skippieAutoSend: "skippie_auto_send",
  pushUnavailable: "push_unavailable",
  pushPreferencesInvalid: "push_preferences_invalid",
  pushSubscriptionNotFound: "push_subscription_not_found",
  pushStaleGeneration: "push_stale_generation",
  pushOperationConflict: "push_operation_conflict",
  assistantConnectionNotFound: "assistant_connection_not_found",
  assistantTokenNotFound: "assistant_token_not_found",
  assistantScope: "assistant_scope",
  assistantsUnavailable: "assistants_unavailable",
  assistantAccessUnavailable: "assistant_access_unavailable",
  pushSubscriptionOffInvalid: "push_subscription_off_invalid",
  employerAccessRequired: "employer_access_required",
  employerToolsUnavailable: "employer_tools_unavailable",
  employerToolsQuery: "employer_tools_query",
  employerAccountScope: "employer_account_scope",
  employerAccountInvalid: "employer_account_invalid",
  employerAccountUnavailable: "employer_account_unavailable",
  talentProfileNotFound: "talent_profile_not_found",
  talentProfileLocked: "talent_profile_locked",
  employerPostScope: "employer_post_scope",
  employerPostInvalid: "employer_post_invalid",
  employerPostUnavailable: "employer_post_unavailable",
  employerSponsorScope: "employer_sponsor_scope",
  employerSponsorPaused: "employer_sponsor_paused",
  employerSponsorInvalid: "employer_sponsor_invalid",
  employerSponsorInvalidReference: "employer_sponsor_invalid_reference",
  employerSponsorUnavailable: "employer_sponsor_unavailable",
  employerAtsScope: "employer_ats_scope",
  employerAtsInvalid: "employer_ats_invalid",
  employerAtsUnavailable: "employer_ats_unavailable",
  employerIntroScope: "employer_intro_scope",
  employerIntroRequiresUnlock: "employer_intro_requires_unlock",
  employerIntroUnavailable: "employer_intro_unavailable",
  employerTalentUnlockScope: "employer_talent_unlock_scope",
  employerTalentUnlockUnavailable: "employer_talent_unlock_unavailable",
  employerUnlockCreditsScope: "employer_unlock_credits_scope",
  employerUnlockCreditsUnavailable: "employer_unlock_credits_unavailable",
  requestEvidenceNotAvailable: "request_evidence_not_available",
  requestEvidenceUnavailable: "request_evidence_unavailable",
  requestDetailUnverified: "request_detail_unverified",
  requestDetailNotAvailable: "request_detail_not_available",
  requestDetailUnavailable: "request_detail_unavailable",
  paymentGrantUnavailable: "payment_grant_unavailable",
  agentEventsUnavailable: "agent_events_unavailable",
  extendDeadlineScope: "extend_deadline_scope",
  extendDeadlineUnverified: "extend_deadline_unverified",
  extendDeadlineNotAvailable: "extend_deadline_not_available",
  extendDeadlineUnavailable: "extend_deadline_unavailable",
  appealScope: "appeal_scope",
  appealInvalid: "appeal_invalid",
  appealStatement: "appeal_statement",
  appealExpired: "appeal_expired",
  appealSubmitted: "appeal_submitted",
  appealUnavailable: "appeal_unavailable",
  jobLinkPreviewInvalid: "job_link_preview_invalid",
  jobLinkPreviewUnavailable: "job_link_preview_unavailable",
  cardValidationScope: "card_validation_scope",
  cardValidationNotAvailable: "card_validation_not_available",
  cardValidationUnavailable: "card_validation_unavailable",
  clarifyAskScope: "clarify_ask_scope",
  clarifyAskUnverified: "clarify_ask_unverified",
  clarifyAskUnavailable: "clarify_ask_unavailable",
  offerUnavailable: "offer_unavailable",
} as const satisfies Record<keyof typeof AGENT_ERROR, string>;
export type AgentErrorKey = keyof typeof AGENT_ERROR;
export type AgentErrorCode = (typeof AGENT_ERROR_CODE)[AgentErrorKey];

/**
 * D-443 (2), AGENT-CODE: stable codes for agent API refusals whose sentence is not one of
 * AGENT_ERROR — route validation, missing resources, per-route limits, and the existing
 * ad-hoc code families (pre-accept question, referrer handoff, Open to referrals, ATS submit,
 * AgentSendRefusal, AgentPaymentError, checkout, circles, vouch, feedback, alerts, proof),
 * kept at their existing values so no caller that already reads one sees it renamed.
 */
export const AGENT_ROUTE_ERROR_CODES = [
  "access_lost",
  "account_not_ready",
  "account_unavailable",
  "action_conflict",
  "agent_create_failed",
  "alert_channel_disconnect_failed",
  "alert_channel_unavailable",
  "alert_remove_unavailable",
  "alert_save_unavailable",
  "alert_update_unavailable",
  "already_handed",
  "already_sent",
  "app_not_in_console",
  "ask_not_waiting",
  "ask_unavailable",
  "ats_proof_unavailable",
  "ats_receipt_conflict",
  "ats_receipt_required",
  "auth_expired",
  "auto_send_required",
  "band_not_allowed",
  "block_not_found",
  "block_refused",
  "blocking_unavailable",
  "bonus_report_limit",
  "budget_conflict",
  "budget_exhausted",
  "call_not_found",
  "candidate_list_changed",
  "candidate_previously_declined",
  "cannot_follow_self",
  "cannot_message_self",
  "card_list_link_required",
  "card_not_available",
  "checkout_confirm_scope",
  "checkout_confirm_unavailable",
  "checkout_failed",
  "checkout_in_progress",
  "checkout_not_found",
  "checkout_read_unavailable",
  "checkout_unavailable",
  "circle_full",
  "claim_changed",
  "claim_ended",
  "coaching_conflict",
  "code_expired",
  "code_invalid",
  "code_locked",
  "colleague_at_capacity",
  "colleague_not_found",
  "colleague_unavailable",
  "companies_unavailable",
  "company",
  "company_alert_action_required",
  "company_alert_not_found",
  "company_alert_remove_unavailable",
  "company_alert_save_unavailable",
  "company_alert_update_unavailable",
  "company_alerts_unavailable",
  "company_bonus_report_unavailable",
  "company_claim_refused",
  "company_claim_unavailable",
  "company_email_required",
  "company_not_found",
  "company_referral_demand_unavailable",
  "company_required",
  "company_suggestion_create_unavailable",
  "company_suggestions_unavailable",
  "company_unavailable",
  "confirm_referred_conflict",
  "confirm_referred_email_unavailable",
  "confirm_referred_unavailable",
  "conflict",
  "connection_busy",
  "connection_not_active",
  "connection_not_found",
  "consent_conflict",
  "consent_revoked",
  "contact_from_session",
  "conversation_not_found",
  "conversation_not_open",
  "cost",
  "cost_changed",
  "credit_history_unavailable",
  "credit_pack_required",
  "credits_unavailable",
  "daily_send_limit",
  "data_export_create_failed",
  "data_export_download_failed",
  "data_export_load_unavailable",
  "data_export_rate_limited",
  "data_export_unavailable",
  "destination_taken",
  "developer_app_create_refused",
  "developer_app_create_unavailable",
  "developer_app_refused",
  "developer_app_submit_refused",
  "developer_app_submit_unavailable",
  "developer_app_unavailable",
  "developer_app_webhook_refused",
  "developer_app_webhook_unavailable",
  "developer_apps_unavailable",
  "disabled",
  "dm_refusal_limit",
  "document_too_large",
  "document_upload_failed",
  "door_not_found",
  "draft_discarded",
  "draft_save_unavailable",
  "draft_target_and_resume_required",
  "duplicate_application",
  "email_too_large",
  "employer_account_required",
  "employer_email_required",
  "employer_invalid",
  "employer_limit",
  "employer_name_required",
  "employer_not_found",
  "employer_sponsor_payment_required",
  "export_not_available",
  "feedback_screenshot_invalid",
  "feedback_screenshot_request_required",
  "feedback_screenshot_size",
  "feedback_screenshot_unavailable",
  "feedback_screenshot_upload_failed",
  "feedback_unavailable",
  "forbidden",
  "forbidden_origin",
  "form_field_missing",
  "grant",
  "grant_unavailable",
  "hidden_company_not_found",
  "hidden_company_required",
  "idempotency_conflict",
  "idempotency_key_required",
  "identity_required",
  "identity_unavailable",
  "insufficient_credits",
  "interest_already_live",
  "interest_already_open",
  "interest_closed",
  "interest_not_found",
  "interest_not_withdrawable",
  "invalid_agent_input",
  "invalid_alert",
  "invalid_alert_channel",
  "invalid_ats_receipt",
  "invalid_attachment",
  "invalid_auto_send_input",
  "invalid_block_input",
  "invalid_block_reference",
  "invalid_call_attendance",
  "invalid_call_request",
  "invalid_call_response",
  "invalid_checkout",
  "invalid_checkout_confirm",
  "invalid_checkout_input",
  "invalid_code",
  "invalid_company_alert",
  "invalid_company_claim",
  "invalid_company_domain",
  "invalid_company_link",
  "invalid_company_reference",
  "invalid_company_suggestion",
  "invalid_confirm",
  "invalid_credit_ledger_limit",
  "invalid_document_reference",
  "invalid_draft_input",
  "invalid_employer_account",
  "invalid_employer_opportunity",
  "invalid_employer_sponsor",
  "invalid_export_reference",
  "invalid_feedback",
  "invalid_input",
  "invalid_interest_decision",
  "invalid_job_link_or_note",
  "invalid_job_reference",
  "invalid_job_search",
  "invalid_member",
  "invalid_no_show_report",
  "invalid_notification_preview",
  "invalid_notification_reference",
  "invalid_opening_input",
  "invalid_opening_rules",
  "invalid_preferences",
  "invalid_profile",
  "invalid_profile_input",
  "invalid_profile_setup",
  "invalid_progress_input",
  "invalid_reasons",
  "invalid_referral_reference",
  "invalid_referral_request",
  "invalid_referrer_preferences",
  "invalid_referrer_search_interest",
  "invalid_referrer_search_visibility",
  "invalid_report",
  "invalid_request",
  "invalid_resume_upload",
  "invalid_safety_report",
  "invalid_saved_search",
  "invalid_screenshot",
  "invalid_screenshot_upload",
  "invalid_settings",
  "invalid_setup_answers",
  "invalid_slack_webhook",
  "invalid_smart_pitch_input",
  "invalid_spend",
  "invalid_submission",
  "invalid_talent_consent",
  "invalid_verified_employer_input",
  "invalid_vouch_email",
  "invalid_walk_in_dates",
  "invalid_work_item",
  "job_alert_error",
  "job_alerts_unavailable",
  "job_closed",
  "job_company_mismatch",
  "job_not_found",
  "job_not_open",
  "landed_journey_unavailable",
  "limit",
  "link_active",
  "link_expired",
  "link_inactive",
  "link_not_available",
  "link_revoked",
  "link_used",
  "member_not_available",
  "message_key_conflict",
  "message_rate_limited",
  "message_required",
  "message_too_long",
  "missing",
  "needs_referrals",
  "no_direct_messages_yet",
  "no_pending_verification",
  "no_verified_history",
  "not_available",
  "not_available_yet",
  "not_found",
  "notification_update_unavailable",
  "notifications_unavailable",
  "offer_not_available",
  "open_referrals_referrer_verify",
  "open_referrals_weekly_limit",
  "opening_rules_not_saved",
  "operation_conflict",
  "own_employer",
  "owner_cannot_leave",
  "owner_required",
  "payment",
  "payment_confirm_unavailable",
  "payment_grant_unavailable",
  "payment_limits_save_failed",
  "payment_scope",
  "payment_settings_only",
  "pdf_only",
  "pdf_open_failed",
  "permission_denied",
  "plan_limit",
  "price_changed",
  "prices_unavailable",
  "private_resume_unavailable",
  "profile_save_unavailable",
  "profile_unavailable",
  "progress_conflict",
  "progress_unavailable",
  "provider_failed",
  "provider_unavailable",
  "provider_unsupported",
  "question_already_sent",
  "rate_limited",
  "reasons_coach_limit",
  "recent_request_choice_required",
  "recent_request_required",
  "reconfirm_conflict",
  "reconfirm_not_available",
  "referral_link_verified_only",
  "referral_not_found",
  "referral_request_not_found",
  "referral_requests_unavailable",
  "referrer_availability_conflict",
  "referrer_availability_unverified",
  "referrer_claim_conflict",
  "referrer_claim_unverified",
  "referrer_not_matched",
  "referrer_step_back_conflict",
  "referrer_unavailable",
  "reply_already_sent",
  "request_conflict",
  "request_not_accepted",
  "request_not_available",
  "request_not_found",
  "request_not_withdrawable",
  "request_refused",
  "request_too_large",
  "resend_too_soon",
  "resume",
  "resume_type_invalid",
  "resume_upload_unavailable",
  "resumes_unavailable",
  "role_closed",
  "role_not_open",
  "role_required",
  "role_unavailable",
  "saved_roles_load_unavailable",
  "saved_roles_unavailable",
  "saved_roles_update_unavailable",
  "saved_search_action_required",
  "saved_searches_unavailable",
  "scope_missing",
  "search_term_too_long",
  "seeker_consent_missing",
  "selection_unavailable",
  "send_request_save_failed",
  "settings_save_unavailable",
  "settings_unavailable",
  "setup_save_unavailable",
  "share_card_not_available",
  "sign_in_required",
  "spend_conflict",
  "spend_unavailable",
  "storage_unavailable",
  "subscription_not_found",
  "supply_rewards_unavailable",
  "talent_consent_fields_required",
  "talent_consent_policy_changed",
  "talent_consent_profile_required",
  "talent_consent_unavailable",
  "talent_hide_add_unavailable",
  "talent_hide_remove_unavailable",
  "talent_hides_unavailable",
  "temporarily_unavailable",
  "thank_you_not_available",
  "thank_you_not_open",
  "too_many_attempts",
  "unavailable",
  "unknown_agent",
  "validation_failed",
  "verified_employer_remove_unavailable",
  "verified_employers_unavailable",
  "verify_company_email_to_name_link",
  "verify_company_email_to_resume_link",
  "vouch_code_rate_limited",
  "vouch_code_required",
  "vouch_code_send_unavailable",
  "vouch_conflict",
  "vouch_verify_unavailable",
  "weekly_link_cap",
  "win_share_link_unavailable",
  "withdraw_unavailable",
  "withdrawal_link_invalid",
  "work_add_unavailable",
  "work_email_code_required",
  "work_item_not_found",
  "work_item_unavailable",
  "work_load_unavailable",
  "work_remove_unavailable",
  "work_update_unavailable",
  "referrer_acceptance_required",
  "mutual_follow_required",
  "not_shareable",
  "preview_changed",
  "checkout_review_required",
  "checkout_reconciliation_required",
  "checkout_start_failed",
  "screen_name_identifying",
  "screen_name_taken",
  "screen_name_invalid",
  "screen_name_locked",
  "unknown_key",
  "bad_token",
] as const;
export type AgentRouteErrorCode = (typeof AGENT_ROUTE_ERROR_CODES)[number];

/**
 * D-443 (2), AGENT-CODE: one error envelope for every agent API refusal — a stable code
 * beside the existing plain sentence. Status codes, sentences and headers are unchanged.
 */
export function agentErrorBody<C extends string>(code: C, error: string): { code: C; error: string } {
  return { code, error };
}

const AGENT_ERROR_KEY_BY_SENTENCE = new Map<string, AgentErrorKey>(
  (Object.keys(AGENT_ERROR) as AgentErrorKey[]).map((key) => [AGENT_ERROR[key], key]),
);

/** Resolves an AGENT_ERROR sentence back to its stable code; undefined for a route-specific sentence. */
export function agentErrorCodeOf(error: string): AgentErrorCode | undefined {
  const key = AGENT_ERROR_KEY_BY_SENTENCE.get(error);
  return key ? AGENT_ERROR_CODE[key] : undefined;
}

/**
 * D-443 (2), D-1379 (AGENT-ACT-push-notifications): one device subscription summary the agent
 * read returns: ids, generation, enabled state and quiet hours only. Never an endpoint or key.
 */
export const agentPushSubscriptionSummarySchema = z.strictObject({
  subscriptionId: z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i),
  generation: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  enabled: z.boolean(),
  timeZone: z.string().min(1).max(100),
  quietStartMinute: z.number().int().min(0).max(1439),
  quietEndMinute: z.number().int().min(0).max(1439),
});
export type AgentPushSubscriptionSummary = z.infer<typeof agentPushSubscriptionSummarySchema>;

/** GET /api/agent/v1/push: the grant owner's own device push settings, ids and quiet hours only. */
export const agentPushSettingsResponseSchema = z.strictObject({
  version: z.literal(1),
  subscriptions: z.array(agentPushSubscriptionSummarySchema),
});
export type AgentPushSettingsResponse = z.infer<typeof agentPushSettingsResponseSchema>;

/**
 * D-443 (2), AGENT-ACT-assistants-access (D-630000): the grant owner's own assistant access readout
 * as the agent route answers it — the same { plan, planLabel, tier, hasAccess } fields the person's
 * GET /api/assistants/access route and /assistants page read, parsed by the same field schemas.
 */
export const agentAssistantAccessResponseSchema = z.strictObject(assistantAccessSchema.shape);
export type AgentAssistantAccessResponse = z.infer<typeof agentAssistantAccessResponseSchema>;

/**
 * D-443 (2), AGENT-ACT-agent-payment-grant (D-770000): the calling grant's own payment-grant state
 * as the agent route answers it — the same strict { settings, spentReferrals } the person's
 * GET /api/seeker/agents/:id/payment-grant route answers and the /agents payment controls read.
 * The settings reuse `agentPaymentGrantSettingsSchema` from @shared/agentPaymentGrants (no duplicate
 * shape); `spentReferrals` is the lifetime count against the person's cap.
 */
export const agentPaymentGrantStateSchema = z.strictObject({
  settings: agentPaymentGrantSettingsSchema,
  spentReferrals: z.number().int().min(0),
});
export type AgentPaymentGrantStateView = z.infer<typeof agentPaymentGrantStateSchema>;

/**
 * D-443 (2), D-2311 (AGENT-ACT-connected-assistants): the grant owner's own connected assistants as
 * the agent route answers them — the same fields the person's /assistants page shows (id, provider,
 * appName, scopes, status, lastUsedAt, connectedAt). Never another account's row.
 */
export const agentAssistantConnectionSchema = z.strictObject({
  id: z.number().int().positive(),
  provider: z.enum(["chatgpt", "claude", "custom"]),
  appName: z.string(),
  scopes: z.array(z.string()),
  status: z.enum(["connected", "declined", "expired", "revoked"]),
  lastUsedAt: z.string().nullable(),
  connectedAt: z.string(),
});
export type AgentAssistantConnection = z.infer<typeof agentAssistantConnectionSchema>;
export const agentAssistantConnectionsResponseSchema = z.strictObject({
  connections: z.array(agentAssistantConnectionSchema),
});
export type AgentAssistantConnectionsResponse = z.infer<typeof agentAssistantConnectionsResponseSchema>;

/**
 * D-443 (2), D-2311 (AGENT-ACT-connected-assistants): the grant owner's own personal API tokens as
 * the agent route answers them — id, name, prefix, lastUsedAt and createdAt only. The plaintext
 * token is shown once when created in the person's own session and never appears in a read.
 */
export const agentAssistantTokenSchema = z.strictObject({
  id: z.number().int().positive(),
  name: z.string(),
  prefix: z.string(),
  lastUsedAt: z.string().nullable(),
  createdAt: z.string(),
});
export type AgentAssistantToken = z.infer<typeof agentAssistantTokenSchema>;
export const agentAssistantTokensResponseSchema = z.strictObject({
  tokens: z.array(agentAssistantTokenSchema),
});
export type AgentAssistantTokensResponse = z.infer<typeof agentAssistantTokensResponseSchema>;

/**
 * D-443 (2), D-2311 (AGENT-ACT-connected-assistants): the grant owner's own assistant activity as
 * the agent route answers it — the same whitelist the person's /api/assistants/activity route
 * returns (action, outcome, resourceType, metadata, createdAt), newest first, own rows only.
 */
export const agentAssistantActivityEventSchema = z.strictObject({
  action: z.string(),
  outcome: z.enum(["success", "failure", "denied"]),
  resourceType: z.string().nullable(),
  metadata: z.record(z.string(), z.unknown()),
  createdAt: z.string(),
});
export type AgentAssistantActivityEvent = z.infer<typeof agentAssistantActivityEventSchema>;
export const agentAssistantActivityResponseSchema = z.strictObject({
  activity: z.array(agentAssistantActivityEventSchema),
});
export type AgentAssistantActivityResponse = z.infer<typeof agentAssistantActivityResponseSchema>;

/** D-443 (2), D-2311 (AGENT-ACT-connected-assistants): the person route's own disconnect/revoke result. */
export const agentAssistantRevokedResponseSchema = z.strictObject({
  revoked: z.literal(true),
  id: z.number().int().positive(),
});
export type AgentAssistantRevokedResponse = z.infer<typeof agentAssistantRevokedResponseSchema>;

/**
 * D-443 (2), AGENT-ACT-referral-link: the grant owner's own personal referral link as the agent
 * route answers it — the same link fields (`linkCode`, `vanityAlias`, `companyDomain`, `isActive`)
 * and the computed `url`, `vanityUrl`, `suggestedBioCopy` and `screenName` the person's own
 * `GET /api/referrer-fast-track/me` route returns. `screenName` is present only while
 * `REQUEST_INBOX_LINK_ENABLED` is on, as on the person route.
 */
export const agentReferralLinkSchema = z.strictObject({
  linkCode: z.string().min(1),
  vanityAlias: z.string().min(1),
  companyDomain: z.string().min(1),
  isActive: z.boolean(),
  url: z.string().min(1),
  vanityUrl: z.string().min(1),
  suggestedBioCopy: z.string().min(1),
  screenName: z.string().nullable().optional(),
});
export type AgentReferralLink = z.infer<typeof agentReferralLinkSchema>;
export const agentReferralLinkResponseSchema = z.strictObject({ link: agentReferralLinkSchema });
export type AgentReferralLinkResponse = z.infer<typeof agentReferralLinkResponseSchema>;

/** D-443 (2), AGENT-ACT-referral-link: the person route's own screen-name answer (`{ screenName, renamed }`). */
export const agentReferralLinkScreenNameResponseSchema = z.strictObject({
  screenName: z.string().nullable(),
  renamed: z.boolean(),
});
export type AgentReferralLinkScreenNameResponse = z.infer<typeof agentReferralLinkScreenNameResponseSchema>;

/** D-443 (2), AGENT-ACT-referral-link: the person route's own pause answer. */
export const agentReferralLinkPauseResponseSchema = z.strictObject({ deactivated: z.boolean() });
export type AgentReferralLinkPauseResponse = z.infer<typeof agentReferralLinkPauseResponseSchema>;

/** D-443 (2), AGENT-ACT-referral-link: the person route's own resume answer. */
export const agentReferralLinkResumeResponseSchema = z.strictObject({
  resumed: z.boolean(),
  isActive: z.boolean(),
});
export type AgentReferralLinkResumeResponse = z.infer<typeof agentReferralLinkResumeResponseSchema>;

/**
 * D-443 (2), AGENT-ACT-opportunity-wall-manage (D-49500): the strict body for sharing the
 * person's own role on the Opportunity Wall — only the fields their `/post-opportunity` form
 * sends. `rules` is raw here so the shared `checkOpportunityAskRules` keeps its own message
 * and rule index; `showPosterFirstName` accepts only literal true (anything else stays anonymous).
 */
export const agentOpportunityPostSchema = z.strictObject({
  kind: z.enum(["hiring_now", "walk_in"]),
  roleTitle: z.string().trim().min(1).max(180),
  targetRoleUrl: z.string().trim().min(1).max(2048).optional(),
  location: z.string().trim().max(180).optional(),
  compensation: z.string().trim().max(80).optional(),
  walkInAt: z.string().trim().min(1).max(64).optional(),
  walkInEndsAt: z.string().trim().min(1).max(64).optional(),
  showPosterFirstName: z.literal(true).optional(),
  rules: z.unknown().optional(),
});
export type AgentOpportunityPostInput = z.infer<typeof agentOpportunityPostSchema>;

/** D-443 (2), AGENT-ACT-opportunity-wall-manage (D-49500): the strict body for PUT /api/agent/v1/opportunities/:id/rules. */
export const agentOpportunityRulesUpdateSchema = z.strictObject({ rules: z.unknown() });

/** GET /api/agent/v1/opportunities/last-rules: the person's own previous rules, or the empty shape. */
export const agentOpportunityLastRulesResponseSchema = z.strictObject({
  rules: opportunityAskRulesSchema,
  rulesVersion: opportunityRulesVersionSchema.nullable(),
});
export type AgentOpportunityLastRulesResponse = z.infer<typeof agentOpportunityLastRulesResponseSchema>;

/** POST /api/agent/v1/opportunities: the same opportunity object the person's route returns. */
export const agentOpportunityPublishedSchema = z.strictObject({
  id: z.number().int().positive(),
  companyDomain: z.string().trim().min(1).max(255),
  kind: z.enum(["hiring_now", "walk_in"]),
  roleTitle: z.string(),
  compensation: z.string().nullable(),
  rules: opportunityAskRulesSchema.optional(),
  rulesVersion: opportunityRulesVersionSchema.optional(),
});
export const agentOpportunityPostResponseSchema = z.strictObject({ opportunity: agentOpportunityPublishedSchema });
export type AgentOpportunityPostResponse = z.infer<typeof agentOpportunityPostResponseSchema>;

/** PUT /api/agent/v1/opportunities/:id/rules success: the saved list and version (null for zero rules). */
export const agentOpportunityRulesResponseSchema = z.strictObject({
  rules: opportunityAskRulesSchema,
  rulesVersion: opportunityRulesVersionSchema.nullable(),
});
export type AgentOpportunityRulesResponse = z.infer<typeof agentOpportunityRulesResponseSchema>;

/** POST /api/agent/v1/opportunities/:id/renew success. */
export const agentOpportunityRenewedResponseSchema = z.strictObject({
  renewed: z.literal(true),
  id: z.number().int().positive(),
  expiresAt: z.string(),
});
export type AgentOpportunityRenewedResponse = z.infer<typeof agentOpportunityRenewedResponseSchema>;

/** POST /api/agent/v1/opportunities/:id/close success. */
export const agentOpportunityClosedResponseSchema = z.strictObject({
  closed: z.literal(true),
  id: z.number().int().positive(),
});
export type AgentOpportunityClosedResponse = z.infer<typeof agentOpportunityClosedResponseSchema>;

/**
 * D-443 (2), D-200000 (AGENT-ACT-referrer-preferences): the grant owner's own referral settings,
 * the same object the person's GET/PUT /api/referrer-preferences returns (defaults: capacity 3,
 * anonymous visibility, new-request email on, digest and paused off).
 */
export const agentReferrerPreferencesSchema = z.strictObject({
  referralCapacity: z.number().int().min(1).max(15),
  preferAreas: z.array(referrerAreaSchema),
  preferLevels: z.array(jobLevelSchema),
  referrerVisibility: z.enum(["anon", "named"]),
  notifyNewAsk: z.boolean(),
  notifyDigest: z.boolean(),
  paused: z.boolean(),
});
export const agentReferrerPreferencesResponseSchema = z.strictObject({ preferences: agentReferrerPreferencesSchema });
export type AgentReferrerPreferences = z.infer<typeof agentReferrerPreferencesSchema>;
/** The store's own view before the strict taxonomy parse; list values are already filtered by the store. */
export type AgentReferrerPreferencesStoreView = {
  referralCapacity: number;
  preferAreas: string[];
  preferLevels: string[];
  referrerVisibility: "anon" | "named";
  notifyNewAsk: boolean;
  notifyDigest: boolean;
  paused: boolean;
};
/** PUT /api/agent/v1/referrer-preferences: a strict partial patch of the seven settings, no caller user id. */
export const agentReferrerPreferencesPatchSchema = z.strictObject({
  referralCapacity: z.number({ error: "Capacity is 1 to 15 asks" }).int("Capacity is 1 to 15 asks").min(1, "Capacity is 1 to 15 asks").max(15, "Capacity is 1 to 15 asks").optional(),
  preferAreas: referrerAreasInputSchema.optional(),
  preferLevels: referrerLevelsInputSchema.optional(),
  referrerVisibility: z.enum(["anon", "named"], { error: "Choose anonymous or named visibility" }).optional(),
  notifyNewAsk: z.boolean({ error: "Choose whether to get an email when a new referral request arrives" }).optional(),
  notifyDigest: z.boolean({ error: "Choose whether to get the digest email" }).optional(),
  paused: z.boolean({ error: "Choose whether to pause new referral requests" }).optional(),
});
export type AgentReferrerPreferencesPatch = z.infer<typeof agentReferrerPreferencesPatchSchema>;

/**
 * D-443 (2), D-420000 (AGENT-ACT-referrer-monthly-home): the grant owner's own monthly referral
 * capacity read model, the same shape the person's GET /api/referrer/home returns inside `{ home }`
 * (capacity total/allocated/usedThisMonth/left, routing state, waiting and expiringSoon counts).
 */
export const agentReferrerMonthlyHomeResponseSchema = z.strictObject({
  home: z.strictObject({
    capacity: z.strictObject({
      total: z.number().int().positive(),
      allocated: z.number().int().nonnegative(),
      usedThisMonth: z.number().int().nonnegative(),
      left: z.number().int().nonnegative(),
    }),
    routing: z.strictObject({ state: z.enum(["unverified", "paused", "at_capacity", "active"]) }),
    waiting: z.number().int().nonnegative(),
    expiringSoon: z.number().int().nonnegative(),
  }),
});
export type AgentReferrerMonthlyHomeResponse = z.infer<typeof agentReferrerMonthlyHomeResponseSchema>;
export type AgentReferrerMonthlyHome = AgentReferrerMonthlyHomeResponse["home"];

/**
 * D-443 (2), AGENT-ACT-referrer-access (D-620000): the grant owner's own work-email access verdict,
 * the same base fields the person's GET /api/company-referrals/access route returns (no query extras:
 * `codeRequired`, `openReferralsAvailable`, `referrerSearchAvailable` and inbox lists stay out).
 */
export const agentReferrerAccessResponseSchema = z.strictObject({
  verifiedCompanyAccess: z.boolean(),
  workEmailDomain: z.string().nullable(),
  companyName: z.string().nullable(),
  companyInitials: z.string().nullable(),
  reverifyRequired: z.boolean().optional(),
});
export type AgentReferrerAccessResponse = z.infer<typeof agentReferrerAccessResponseSchema>;

/**
 * D-443 (2), D-610000 (AGENT-ACT-referrer-impact-me): the grant owner's own private referral
 * impact summary, the same `{ summary }` shape the person's GET /api/referrer-impact/me route
 * answers and the `/referrer-home` "Your private record" card reads (reviewed, approved,
 * introductions, interviews, offers and the replied-within-3-days percentage; null when
 * nothing has been decided yet). No extra fields and no seeker identity.
 */
export const agentReferrerImpactMeResponseSchema = z.strictObject({
  summary: z.strictObject({
    reviewed: z.number().int().nonnegative(),
    approved: z.number().int().nonnegative(),
    introductions: z.number().int().nonnegative(),
    interviews: z.number().int().nonnegative(),
    offers: z.number().int().nonnegative(),
    repliedWithin3DaysPct: z.number().min(0).max(100).nullable(),
  }),
});
export type AgentReferrerImpactMeResponse = z.infer<typeof agentReferrerImpactMeResponseSchema>;
export type AgentReferrerImpactMeSummary = AgentReferrerImpactMeResponse["summary"];

/**
 * D-443 (2), AGENT-ACT-referrer-impact-summary (D-560000): the grant owner's own private impact
 * summary, the same shape the person's GET /api/referrer/impact-summary route and `/referrer/impact`
 * page read (`summarizeReferrerImpact`): the eight non-negative counts and at most five recent
 * accepted asks (id, company domain, accepted date). No seeker identity, resume or document.
 */
export const agentReferrerImpactSummaryResponseSchema = z.strictObject({
  acceptedReferrals: z.number().int().nonnegative(),
  introductions: z.number().int().nonnegative(),
  activeConversations: z.number().int().nonnegative(),
  outcomesShared: z.number().int().nonnegative(),
  pendingRequests: z.number().int().nonnegative(),
  declinedRequests: z.number().int().nonnegative(),
  unreadMessages: z.number().int().nonnegative(),
  creditsRemaining: z.number().int().nonnegative(),
  recentAccepted: z.array(z.strictObject({
    id: z.number().int().positive(),
    companyDomain: z.string(),
    acceptedAt: z.string(),
  })).max(5),
});
export type AgentReferrerImpactSummary = z.infer<typeof agentReferrerImpactSummaryResponseSchema>;

/**
 * D-443 (2), AGENT-ACT-request-detail (D-690000): the grant owner's own claimed referral request
 * detail, mirroring the person route's `ClaimedAskDetailView` allow-list (locked attachments and
 * no seeker name before acceptance; open attachments, candidate name, contact, vouch basis,
 * resume-removed and rulesPost after). Strict: no internal field, storage key or seeker account id.
 */
export const agentRequestDetailViewSchema = z.strictObject({
  id: z.number().int().positive(),
  title: z.string().nullable(),
  targetRoleUrl: z.string().nullable(),
  companyDomain: z.string().nullable(),
  ...companyIdentityFieldsSchema.shape,
  jobFunction: jobFunctionFieldSchema,
  candidateMessage: z.string().nullable(),
  status: z.enum(referralStatuses).nullable(),
  referrerId: z.number().int().nullable(),
  revision: z.number().int().nullable(),
  attachments: z.array(referrerAskAttachmentSchema),
  candidateName: z.string().nullable().optional(),
  sentViaAssistant: z.boolean().optional(),
  vouchBasis: vouchBasisSchema.nullable().optional(),
  candidateContact: referralContactSchema.nullable().optional(),
  resumeRemoved: z.boolean().optional(),
  decisionDueAt: z.string().nullable().optional(),
  rules: opportunityAskRulesSchema.nullable().optional(),
  ruleAnswers: opportunityAskRuleAnswersSchema.nullable().optional(),
  rulesStillMatch: z.boolean().optional(),
  rulesPost: z.boolean().optional(),
});
export type AgentRequestDetailView = z.infer<typeof agentRequestDetailViewSchema>;
export const agentRequestDetailResponseSchema = z.union([
  z.strictObject({ request: agentRequestDetailViewSchema }),
  z.strictObject({ request: z.null(), passedByYou: z.literal(true), stillOpen: z.boolean() }),
]);
export type AgentRequestDetailResponse = z.infer<typeof agentRequestDetailResponseSchema>;
/**
 * D-443 (2), AGENT-ACT-referrer-preview (D-670000): the anonymous preview of a pending referral
 * request the grant owner (a verified referrer) can review, the same allow-listed fields the
 * person's GET /api/company-referrals/:requestId/preview route serves to the queue detail and the
 * referrer-pending conversation: role, company identity, job function, the seeker's note, locked
 * attachment type/size only, pinned work, optional decision deadline and optional poster rules
 * facts. Strict: no seeker name, file name, file id, storage URL, ask channel or other account's
 * row. Job function is parsed to a listed function or null.
 */
export const agentReferrerPreviewResponseSchema = z.strictObject({
  request: z.strictObject({
    id: z.number().int().positive(),
    publicRef: z.string().regex(/^R-[0-9A-HJKMNP-TV-Z]{5}$/),
    title: z.string().nullable(),
    targetRoleUrl: z.string().nullable(),
    companyDomain: z.string().min(1),
    companyName: z.string().nullable(),
    companyInitials: z.string().nullable(),
    jobFunction: jobFunctionFieldSchema,
    candidateMessage: z.string().nullable(),
    sentViaAssistant: z.boolean(),
    attachments: z.array(lockedAskAttachmentSchema),
    workItems: z.array(askWorkItemSchema).max(MAX_ASK_WORK_ITEMS),
    decisionDueAt: z.string().optional(),
    rules: opportunityAskRulesSchema.nullable().optional(),
    ruleAnswers: opportunityAskRuleAnswersSchema.nullable().optional(),
    rulesVersion: z.string().optional(),
    rulesStillMatch: z.boolean().optional(),
  }),
});
export type AgentReferrerPreviewResponse = z.infer<typeof agentReferrerPreviewResponseSchema>;
export type AgentReferrerPreviewRequest = AgentReferrerPreviewResponse["request"];

/**
 * D-443 (2), AGENT-ACT-referrer-slack-webhook (D-430000): the grant owner's own referrer Slack
 * review-alert delivery as the agent routes answer it — the same `{ connected, active }` booleans
 * the person's own GET /api/referrer/slack-webhook route returns; never the webhook URL, hint or
 * updatedAt. The connect body is the strict `{ webhookUrl }` shape the person's PUT route reads,
 * trimmed and at most 512 characters; `isValidSlackIncomingWebhookUrl` stays single-sourced in
 * server/referrerSlackDelivery.ts and is applied by the route.
 */
export const agentReferrerSlackWebhookStatusSchema = z.strictObject({
  connected: z.boolean(),
  active: z.boolean(),
});
export type AgentReferrerSlackWebhookStatus = z.infer<typeof agentReferrerSlackWebhookStatusSchema>;
export const agentReferrerSlackWebhookConnectBodySchema = z.strictObject({
  webhookUrl: z.string().trim().min(1).max(512),
});
export type AgentReferrerSlackWebhookConnectBody = z.infer<typeof agentReferrerSlackWebhookConnectBodySchema>;
export const agentReferrerSlackWebhookConnectResponseSchema = z.strictObject({ connected: z.literal(true) });
export type AgentReferrerSlackWebhookConnectResponse = z.infer<typeof agentReferrerSlackWebhookConnectResponseSchema>;
export const agentReferrerSlackWebhookDisconnectResponseSchema = z.strictObject({ connected: z.literal(false) });
export type AgentReferrerSlackWebhookDisconnectResponse = z.infer<typeof agentReferrerSlackWebhookDisconnectResponseSchema>;

/**
 * D-443 (2), AGENT-ACT-referrer-inbox (D-680000): the grant owner's own private referral inbox,
 * the same `{ requests, scope, hasEverReviewed, waitingCount? }` shape the person's
 * GET /api/company-referrals/inbox route answers and `/queue` and `/referrer-home` read,
 * through an explicit allow-list of the fields the client `inboxRowSchema` shows plus the
 * company identity and `decisionDueAt`. Never seeker identity, resume, internal ids,
 * compensation or raw job fields.
 */
export const agentReferrerInboxRowSchema = z.strictObject({
  id: z.number().int().positive(),
  publicRef: z.string().regex(/^R-[0-9A-HJKMNP-TV-Z]{5}$/),
  companyDomain: z.string().min(1),
  companyName: z.string().nullable(),
  companyInitials: z.string().nullable(),
  jobFunction: jobFunctionFieldSchema,
  status: z.enum(referralStatuses),
  createdAt: z.string(),
  targetRoleUrl: z.string().nullable(),
  isClaimedByYou: z.boolean(),
  unreadMessageCount: z.number().int().nonnegative(),
  attachmentCount: z.number().int().nonnegative().nullable(),
  expiresAt: z.string().nullable(),
  waitingForCoverage: z.boolean().nullable(),
  coverageVisibleAt: z.string().nullable(),
  decisionDueAt: z.string().nullable(),
  jobTitle: z.string().nullable(),
  askStrength: z.enum(["strong", "good", "basic"]).nullable(),
  differentField: z.boolean().nullable(),
  askedYouDirectly: inboxDirectFlagSchema.shape.askedYouDirectly.optional(),
});
export type AgentReferrerInboxRow = z.infer<typeof agentReferrerInboxRowSchema>;
export const agentReferrerInboxResponseSchema = z.strictObject({
  requests: z.array(agentReferrerInboxRowSchema),
  scope: z.enum(["new", "saved", "completed"]),
  hasEverReviewed: z.boolean(),
  waitingCount: z.number().int().nonnegative().optional(),
});
export type AgentReferrerInboxResponse = z.infer<typeof agentReferrerInboxResponseSchema>;

/**
 * D-443 (2), AGENT-ACT-referrer-save (D-5100000): the strict body for saving or unsaving the
 * grant owner's own pending referral request — the person route's own `{ saved?: boolean }` shape
 * with the default `saved: true`, and nothing else. The strict result mirrors the person route's
 * own `{ requestId, saved }` answer — never a note, company domain, seeker or referrer identity.
 */
export const agentReferrerSaveRequestSchema = z.strictObject({ saved: z.boolean().default(true) });
export type AgentReferrerSaveRequest = z.infer<typeof agentReferrerSaveRequestSchema>;
export const agentReferrerSaveResultSchema = z.strictObject({
  requestId: z.number().int().positive(),
  saved: z.boolean(),
});
export type AgentReferrerSaveResult = z.infer<typeof agentReferrerSaveResultSchema>;

/**
 * D-443 (2), AGENT-ACT-moderation-appeal (D-18000000): the strict bodies and answer for the
 * grant owner's own moderation appeal — the notice token stays in the JSON body (never a URL),
 * the statement uses the person schema's own bounds, and the answer mirrors the person route's
 * own 201 `{ appeal: { status: "submitted", submittedAt } }` shape only.
 */
export const agentAppealBodySchema = z.strictObject({
  token: z.string().regex(APPEAL_TOKEN_PATTERN),
  statement: z.string().trim().min(APPEAL_STATEMENT_MIN).max(APPEAL_STATEMENT_MAX),
});
export type AgentAppealBody = z.infer<typeof agentAppealBodySchema>;
export const agentAppealPreviewBodySchema = z.strictObject({ token: z.string().regex(APPEAL_TOKEN_PATTERN) });
export type AgentAppealPreviewBody = z.infer<typeof agentAppealPreviewBodySchema>;
export const agentAppealSubmittedSchema = z.strictObject({
  appeal: z.strictObject({ status: z.literal("submitted"), submittedAt: z.iso.datetime() }),
});
export type AgentAppealSubmitted = z.infer<typeof agentAppealSubmittedSchema>;

/**
 * D-443 (2), AGENT-ACT-referrer-claim (D-940000): the claim outcome the person's
 * POST /api/company-referrals/:requestId/claim route answers through `claimResponseView`
 * (`{ requestId, claimed, companyDomain, revision, replayed }`), strict so nothing beyond
 * the allow-list — never the seeker's account id — reaches the agent.
 */
export const agentReferrerClaimResponseSchema = z.strictObject({
  requestId: z.number().int().positive(),
  claimed: z.literal(true),
  companyDomain: z.string(),
  revision: z.number().int(),
  replayed: z.boolean(),
});
export type AgentReferrerClaimResponse = z.infer<typeof agentReferrerClaimResponseSchema>;
/**
 * D-443 (2), AGENT-ACT-referrer-handoff (D-3100000): the grant owner's own hand-off of a claimed
 * pending referral request to a verified colleague at the same company — the person body without
 * the path `requestId` and the person route's own strict result, with the field schemas and error
 * copy single-sourced from shared/referHandoff.ts.
 */
export const agentReferrerHandoffBodySchema = z.strictObject({
  colleagueWorkEmail: referHandoffColleagueEmailSchema,
  note: referrerHandoffNoteSchema,
  operationId: z.uuid(),
});
export type AgentReferrerHandoffBody = z.infer<typeof agentReferrerHandoffBodySchema>;
export const agentReferrerHandoffResponseSchema = referHandoffResultSchema;
export type AgentReferrerHandoffResponse = z.infer<typeof agentReferrerHandoffResponseSchema>;
/**
 * D-443 (2), AGENT-ACT-referrer-availability (D-1200000): opening the grant owner's own referral
 * capacity at their verified company — the same strict body and `{ availability }` answer the
 * person's POST /api/company-referrals/availability/open route uses. `slotCount` is 1-3 and
 * optional (the service defaults it to 1); the answer never carries seeker ids, names or emails.
 */
export const agentReferrerAvailabilityRequestSchema = z.strictObject({
  slotCount: z.number().int().min(1).max(3).optional(),
});
export type AgentReferrerAvailabilityRequest = z.infer<typeof agentReferrerAvailabilityRequestSchema>;
export const agentReferrerAvailabilityResponseSchema = z.strictObject({
  availability: z.strictObject({
    companyDomain: z.string().min(1).max(255),
    requestedSlotCount: z.number().int().min(1).max(3),
    allocatedRequestIds: z.array(z.number().int().positive().max(2_147_483_647)).max(3),
    allocatedCount: z.number().int().min(0).max(3),
  }),
});
export type AgentReferrerAvailabilityResponse = z.infer<typeof agentReferrerAvailabilityResponseSchema>;
/**
 * D-443 (2), AGENT-ACT-referrer-decision (D-750000): the grant owner's own accept or decline decision
 * on a referral request — the same two bodies the person's POST /api/company-referrals/:requestId/review
 * and /one-click-review routes read. An accept needs the explicit official-process confirmation (D-970)
 * and a parsed vouch answer (REFER-honest-vouch); a one-click decline needs one of the three existing
 * decline reasons and a valid or null pass reason (shared/passReasons.ts). The strict response schemas
 * are the person routes' own answers: approve `{ status, vouchBasis, replayed }`, decline
 * `{ status, declineReason?, declineMessage? }` without the service's internal fields.
 */
const agentReferrerOneClickDeclineReasonSchema = z.enum(["role_not_a_fit", "cannot_support", "timing"]);
export type AgentReferrerOneClickDeclineReason = z.infer<typeof agentReferrerOneClickDeclineReasonSchema>;
const agentReferrerPassReasonSchema = z.custom<PassReasonCode>(value => isPassReasonCode(value));

export const agentReferrerReviewBodySchema = z.strictObject({
  decision: z.enum(["approved", "declined"]),
  ethicsConfirmed: z.literal(true).optional(),
  vouchBasis: vouchBasisSchema.optional(),
  declineRuleIndex: z.number().int().min(0).nullable().optional(),
  message: z.string().max(3000).optional(),
}).superRefine((value, context) => {
  if (value.decision !== "approved") return;
  if (value.ethicsConfirmed !== true) context.addIssue({ code: z.ZodIssueCode.custom, message: "Confirm you will refer only through the company's official process before accepting", path: ["ethicsConfirmed"] });
  if (!value.vouchBasis) context.addIssue({ code: z.ZodIssueCode.custom, message: "Choose how you know this person before accepting", path: ["vouchBasis"] });
});
export type AgentReferrerReviewBody = z.infer<typeof agentReferrerReviewBodySchema>;

export const agentReferrerOneClickReviewBodySchema = z.strictObject({
  decision: z.enum(["approved", "declined"]),
  ethicsConfirmed: z.literal(true).optional(),
  vouchBasis: vouchBasisSchema.optional(),
  declineReason: agentReferrerOneClickDeclineReasonSchema.optional(),
  passReason: agentReferrerPassReasonSchema.nullable().optional(),
  declineRuleIndex: z.number().int().min(0).nullable().optional(),
}).superRefine((value, context) => {
  if (value.decision === "approved") {
    if (value.ethicsConfirmed !== true) context.addIssue({ code: z.ZodIssueCode.custom, message: "Confirm you will refer only through the company's official process before accepting", path: ["ethicsConfirmed"] });
    if (!value.vouchBasis) context.addIssue({ code: z.ZodIssueCode.custom, message: "Choose how you know this person before accepting", path: ["vouchBasis"] });
    return;
  }
  if (!value.declineReason) context.addIssue({ code: z.ZodIssueCode.custom, message: "Choose a concise decline reason", path: ["declineReason"] });
});
export type AgentReferrerOneClickReviewBody = z.infer<typeof agentReferrerOneClickReviewBodySchema>;

/** The review and one-click services' shared input shapes, always on the grant owner's own user id. */
export type AgentReferrerReviewInput = {
  requestId: number;
  decision: "approved" | "declined";
  message?: string;
  vouchBasis?: VouchBasis;
  declineRuleIndex?: number | null;
};
export type AgentReferrerOneClickReviewInput = {
  requestId: number;
  decision: "approved" | "declined";
  declineReason?: AgentReferrerOneClickDeclineReason;
  passReason?: string | null;
  vouchBasis?: VouchBasis;
  declineRuleIndex?: number | null;
};
/** What the route reads from the service result; the strict response schema keeps only the public fields. */
export type AgentReferrerDecisionServiceResult = {
  status?: unknown;
  vouchBasis?: unknown;
  replayed?: unknown;
  line?: unknown;
  declineReason?: unknown;
  declineMessage?: unknown;
  currentState?: unknown;
};

const agentReferrerDecisionApprovedResponseSchema = z.strictObject({
  status: z.literal("approved"),
  vouchBasis: vouchBasisSchema.nullable(),
  replayed: z.boolean(),
});
export const agentReferrerReviewResponseSchema = z.union([
  agentReferrerDecisionApprovedResponseSchema,
  z.strictObject({
    status: z.enum(["passed", "declined"]),
    declineMessage: z.string().trim().min(1).max(3000).optional(),
  }),
]);
export type AgentReferrerReviewResponse = z.infer<typeof agentReferrerReviewResponseSchema>;
export const agentReferrerOneClickReviewResponseSchema = z.union([
  agentReferrerDecisionApprovedResponseSchema,
  z.strictObject({
    status: z.enum(["passed", "declined"]),
    declineReason: agentReferrerOneClickDeclineReasonSchema,
    declineMessage: z.string().trim().min(1).max(3000).optional(),
  }),
]);
export type AgentReferrerOneClickReviewResponse = z.infer<typeof agentReferrerOneClickReviewResponseSchema>;
export const agentReferrerDecisionConflictSchema = z.strictObject({
  error: z.string().trim().min(1).max(500),
  code: z.literal("vouch_conflict").optional(),
  currentState: z.strictObject({ status: z.string(), revision: z.number().int() }).optional(),
});
export type AgentReferrerDecisionConflict = z.infer<typeof agentReferrerDecisionConflictSchema>;

/**
 * D-443 (2), D-850000 (AGENT-ACT-referrer-search): the grant owner's own candidate search
 * answers, the same strict shapes the person's /api/referrer-search/* routes answer — the
 * consent-visible cards with their `cardRef`, the signed `nextCursor` and the aggregate; the
 * aggregate envelope alone; and the grant owner's own sent sender-view interests. No extra
 * fields, no candidate identity and no other company's candidates.
 */
export const agentReferrerSearchCandidatesResponseSchema = referrerSearchResultsSchema.extend({
  aggregate: referrerSearchAggregateSchema,
}).strict();
export type AgentReferrerSearchCandidatesResponse = z.infer<typeof agentReferrerSearchCandidatesResponseSchema>;
export const agentReferrerSearchAggregateResponseSchema = z.strictObject({
  aggregate: referrerSearchAggregateSchema,
});
export type AgentReferrerSearchAggregateResponse = z.infer<typeof agentReferrerSearchAggregateResponseSchema>;
export const agentReferrerSearchInterestsResponseSchema = z.strictObject({
  interests: z.array(referrerSearchSenderInterestSchema),
});
export type AgentReferrerSearchInterestsResponse = z.infer<typeof agentReferrerSearchInterestsResponseSchema>;
export type AgentReferrerSearchSenderInterest = z.infer<typeof referrerSearchSenderInterestSchema>;

/**
 * D-443 (2), AGENT-ACT-job-link-preview (D-110000000000): the pasted job link's preview as the
 * agent route answers it — the same strict public preview fields the person's
 * POST /api/job-link/preview route returns (canonical URL, status, employer confidence, optional
 * company domain/name, role title, fetched, catalog-listed flag, employer suggestion, reason and
 * recovery action), never a URL token, user id or other account data.
 */
export const agentJobLinkPreviewResponseSchema = z.strictObject({
  canonicalUrl: z.string().min(1),
  status: z.enum(["fresh", "unreachable"]),
  employerConfidence: z.enum(["verified", "direct-domain", "ambiguous", "unreachable"]),
  companyDomain: z.string().min(1).optional(),
  companyName: z.string().min(1).optional(),
  roleTitle: z.string().min(1).optional(),
  fetched: z.boolean().optional(),
  catalogListed: z.boolean().optional(),
  companySuggestion: z.strictObject({
    name: z.string().min(1),
    domain: z.string().min(1),
  }).optional(),
  reason: z.string().min(1),
  recoveryAction: z.string().min(1),
});
export type AgentJobLinkPreviewResponse = z.infer<typeof agentJobLinkPreviewResponseSchema>;
