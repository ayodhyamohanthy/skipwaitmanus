import { z } from "zod";
import { jobFunctionFieldSchema, type JobFunction } from "../shared/jobFunctions";
import { opportunityAskRuleAnswersSchema, opportunityAskRulesSchema, type OpportunityAskRuleAnswers, type OpportunityAskRules } from "../shared/opportunityAskRules";
import { isPostApprovalReferralStatus, referralStatuses, type ReferralStatus } from "../shared/referral";
import { referralContactSchema, referrerReviewAskSummarySchema, referrerReviewRulesSchema, toLockedAskAttachment, toOpenAskAttachment, type ReferralContact, type ReferrerAskAttachment, type ReferrerReviewAskSummary, type ReferrerReviewRules } from "../shared/referrerAskView";
import { REFERRAL_PACKET_ENABLED } from "../shared/referralPacket";
import { vouchBasisSchema, type VouchBasis } from "../shared/referralVouch";
import { normalizeReferralRoleTitle } from "../shared/referralTitle";
import { isValidTargetRoleUrl, normalizeTargetRoleUrl } from "../shared/referralUrl";
import type { PrivateReferralRouteDeps } from "./privateReferralRoutes";

/*
 * What a referrer receives about the ask assigned to them (D-019(e); Terms:
 * "Before acceptance, a Referrer sees neither the Job Seeker's name nor
 * resume"). Every view is an explicit allow-list built from a parsed store
 * row, so a column the store adds later never reaches a referrer by accident.
 * - Before acceptance (claimed, still pending): the role, the note and how
 *   many files wait. No seeker name, no file names, ids or links.
 * - After acceptance: the seeker's name, the note, and the files, linked while
 *   the referrer's document access is active.
 * Never the seeker's account id, a storage key or the grant's internals.
 */

const attachmentRowSchema = z.object({
  id: z.number().int().positive(),
  fileName: z.string(),
  mimeType: z.string().nullish(),
  fileSize: z.number().int().nonnegative().nullish(),
});

const detailRowSchema = z.object({
  id: z.number().int().positive(),
  title: z.string().nullish(),
  targetRoleUrl: z.string().nullish(),
  companyDomain: z.string().nullish(),
  jobFunction: jobFunctionFieldSchema,
  candidateMessage: z.string().nullish(),
  // A row without a known status counts as not accepted (fails closed).
  status: z.enum(referralStatuses).optional(),
  referrerId: z.number().int().nullish(),
  revision: z.number().int().nullish(),
  candidateName: z.string().nullish(),
  documentAccessActive: z.boolean().optional(),
  /** SKIPPY-6 (D-142): true only for an ask a seeker's own agent drafted and the seeker approved. */
  sentViaAssistant: z.boolean().optional(),
  /** REFER-honest-vouch: the accepting account's own answer (null = unanswered legacy acceptance). */
  vouchBasis: vouchBasisSchema.nullish(),
  /** FIRSTVISIT-packet-contact: accepted-view-only seeker contact details; omitted unless accepted. */
  candidateContact: referralContactSchema.nullish(),
  /** ASK-resume-remove (D-1263): the seeker removed a resume from this ask; the accepted view says so. */
  resumeRemoved: z.boolean().optional(),
  /** D-038-A / D-4700: the server's 48-hour decision deadline for this referrer's own pending claim or allocation. */
  decisionDueAt: z.string().nullish(),
  /** REFER-claimed-review-rules (D-7100, D-517 (4)): a pending rules request's poster rules and seeker answers. */
  rules: opportunityAskRulesSchema.nullish(),
  ruleAnswers: opportunityAskRuleAnswersSchema.nullish(),
  rulesStillMatch: z.boolean().optional(),
  /** RULES-post-release-truth (D-517 (4), D-71000): input only; the view exposes a boolean, never the rules text. */
  askRulesVersion: z.string().nullish(),
  attachments: z.array(attachmentRowSchema),
});

export type ClaimedAskDetailView = {
  id: number;
  title: string | null;
  targetRoleUrl: string | null;
  companyDomain: string | null;
  jobFunction: JobFunction | null;
  candidateMessage: string | null;
  status: ReferralStatus | null;
  referrerId: number | null;
  revision: number | null;
  /** Present only once the referrer has accepted. */
  candidateName?: string | null;
  /** SKIPPY-6 (D-142): present and true only for an agent ask, so /queue can say so. */
  sentViaAssistant?: boolean;
  /** Present only once accepted: this referrer's own answer to "How do you know this person?" (null = unanswered). */
  vouchBasis?: VouchBasis | null;
  /** Present only once accepted with the packet switch on: seeker-chosen email/phone/LinkedIn. */
  candidateContact?: ReferralContact | null;
  /** Present and true only once accepted when the seeker removed a resume from this ask (ASK-resume-remove). */
  resumeRemoved?: boolean;
  /** D-038-A / D-4700: present only for a pending request this referrer holds, when the store computed a deadline. */
  decisionDueAt?: string | null;
  /** REFER-claimed-review-rules (D-7100, D-517 (4)): a pending rules request's rules, seeker answers and whether they still match; a plain request carries none. */
  rules?: OpportunityAskRules | null;
  ruleAnswers?: OpportunityAskRuleAnswers | null;
  rulesStillMatch?: boolean;
  /** RULES-post-release-truth (D-517 (4), D-71000): present and true only on an accepted rules request, so the
   * accepted referrer's step-back copy says it closes with its poster alone. Never the rules text. */
  rulesPost?: boolean;
  attachments: ReferrerAskAttachment[];
};

export type AskViewResult<T> = { ok: true; view: T } | { ok: false; error: z.ZodError };

/** GET /api/company-referrals/:id — the ask assigned to this referrer, before or after acceptance. */
export function buildClaimedAskDetailView(row: object): AskViewResult<ClaimedAskDetailView> {
  const parsed = detailRowSchema.safeParse(row);
  if (!parsed.success) return { ok: false, error: parsed.error };
  const data = parsed.data;
  const accepted = data.status !== undefined && isPostApprovalReferralStatus(data.status);
  const linked = accepted && data.documentAccessActive === true;
  const view: ClaimedAskDetailView = {
    id: data.id,
    title: data.title ?? null,
    targetRoleUrl: data.targetRoleUrl ?? null,
    companyDomain: data.companyDomain ?? null,
    jobFunction: data.jobFunction,
    candidateMessage: data.candidateMessage ?? null,
    status: data.status ?? null,
    referrerId: data.referrerId ?? null,
    revision: data.revision ?? null,
    attachments: data.attachments.map(attachment => (accepted ? toOpenAskAttachment(attachment, linked) : toLockedAskAttachment(attachment))),
  };
  if (accepted) view.candidateName = data.candidateName ?? null;
  // RULES-post-release-truth (D-517 (4), D-71000): an accepted rules request tells the accepted referrer the
  // request stays with its poster alone; only a boolean rides along, never the rules text or its version.
  if (accepted && typeof data.askRulesVersion === "string" && data.askRulesVersion.trim().length > 0) view.rulesPost = true;
  // D-038-A / D-4700: the 48-hour decision deadline belongs to the referrer's own pending claim or allocation only;
  // an accepted request carries no decision deadline, and an absent value is omitted rather than invented.
  if (!accepted && data.status === "pending" && data.decisionDueAt) view.decisionDueAt = data.decisionDueAt;
  // REFER-honest-vouch (D-511): the answer stays private to the accepting referrer's accepted view; the store sends it
  // only for this account's own acceptance, and nothing before acceptance reads it.
  if (accepted) view.vouchBasis = data.vouchBasis ?? null;
  // REFER-claimed-review-rules (D-7100, D-517 (4)): a pending rules request carries the poster's rules beside the
  // seeker's answers, as the queue, conversation and email review show them; a plain request carries none, and
  // an accepted view never carries them. Strict parse so nothing beyond the three allow-listed fields rides along.
  if (!accepted && data.status === "pending" && data.rulesStillMatch !== undefined) {
    const rules = referrerReviewRulesSchema.safeParse({ rules: data.rules ?? null, ruleAnswers: data.ruleAnswers ?? null, rulesStillMatch: data.rulesStillMatch });
    if (!rules.success) return { ok: false, error: rules.error };
    view.rules = rules.data.rules;
    view.ruleAnswers = rules.data.ruleAnswers;
    view.rulesStillMatch = rules.data.rulesStillMatch;
  }
  // ASK-resume-remove (D-1263): only the accepted view says the seeker removed a resume.
  if (accepted && data.resumeRemoved === true) view.resumeRemoved = true;
  if (accepted && REFERRAL_PACKET_ENABLED && data.candidateContact) view.candidateContact = data.candidateContact;
  // Only an agent ask carries the label; a page or Skippy ask sends the same
  // payload it always did.
  if (data.sentViaAssistant === true) view.sentViaAssistant = true;
  return { ok: true, view };
}

const reviewSummaryRowSchema = z.object({
  id: z.number().int().positive().optional(),
  title: z.string().nullish(),
  companyDomain: z.string().nullish(),
  candidateMessage: z.string().nullish(),
  targetRoleUrl: z.string().nullish(),
  attachments: z.array(z.object({ id: z.number().int().positive().optional(), fileName: z.string().optional(), mimeType: z.string().nullish(), fileSize: z.number().int().nonnegative().nullish() }).passthrough()),
});

/**
 * FIRSTVISIT-seeker-email-steps (packet §2.4): the pre-acceptance review page summary. Only the
 * allow-listed role, company, note, locked file count and safe job posting URL leave the store;
 * name, file names and ids are never read into the view (D-019(e); REFER-email-review-job-link D-5700).
 */
export function buildReferrerReviewAskSummary(row: object): AskViewResult<ReferrerReviewAskSummary> {
  const parsed = reviewSummaryRowSchema.safeParse(row);
  if (!parsed.success) return { ok: false, error: parsed.error };
  const data = parsed.data;
  const roleTitle = normalizeReferralRoleTitle(data.title ?? null);
  const companyDomain = typeof data.companyDomain === "string" && data.companyDomain.trim() ? data.companyDomain.trim() : null;
  const rawNote = typeof data.candidateMessage === "string" ? data.candidateMessage.trim() : "";
  const note = rawNote ? rawNote : null;
  // REFER-email-review-job-link (D-5700): only a safe http(s) URL leaves the store; anything else is null.
  const rawTargetRoleUrl = typeof data.targetRoleUrl === "string" ? data.targetRoleUrl.trim() : "";
  const normalizedTargetRoleUrl = rawTargetRoleUrl && isValidTargetRoleUrl(rawTargetRoleUrl) ? normalizeTargetRoleUrl(rawTargetRoleUrl) : "";
  const targetRoleUrl = normalizedTargetRoleUrl && normalizedTargetRoleUrl.length <= 2048 ? normalizedTargetRoleUrl : null;
  const view = referrerReviewAskSummarySchema.safeParse({ roleTitle, companyDomain, note, lockedFileCount: data.attachments.length, targetRoleUrl });
  return view.success ? { ok: true, view: view.data } : { ok: false, error: view.error };
}

/**
 * REFER-email-review-rules (D-893, D-517 (4)): the poster's rules and the seeker's answers for the
 * review-link payload. Null for a plain request (no rules facts); strict parse so nothing else rides along.
 */
export function buildReferrerReviewRulesView(facts: { rules: unknown; ruleAnswers: unknown; rulesStillMatch: boolean } | null | undefined): AskViewResult<ReferrerReviewRules> | null {
  if (!facts) return null;
  const view = referrerReviewRulesSchema.safeParse({ rules: facts.rules, ruleAnswers: facts.ruleAnswers, rulesStillMatch: facts.rulesStillMatch });
  return view.success ? { ok: true, view: view.data } : { ok: false, error: view.error };
}

/** The store's claim outcome, as the route deps declare it (one definition, no copy to drift). */
export type ClaimResult = Awaited<ReturnType<PrivateReferralRouteDeps["claimCompanyReferralRequest"]>>;

/** POST /api/company-referrals/:id/claim — the claim outcome without the seeker's account id. */
export function claimResponseView(result: ClaimResult) {
  return { requestId: result.requestId, claimed: result.claimed, companyDomain: result.companyDomain, revision: result.revision, replayed: result.replayed };
}

/**
 * FIRSTVISIT-seeker-email-steps (packet §2.4): one switch (FIRSTVISIT_EMAIL_STEPS_ENABLED = "true" in wrangler.jsonc:152; the local .env.example false is the rollback) enables all three step emails.
 * Only the exact value "true" enables the referred email, the DM digest and the review summary.
 */
export function emailStepsEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.FIRSTVISIT_EMAIL_STEPS_ENABLED === "true";
}
