import { z } from "zod";
import { acceptedAskCostSchema } from "./acceptedAskCost";
import { askJobFunctionInputSchema } from "./jobFunctions";
import { askWorkItemIdsSchema } from "./askWorkItems";
import { COMPANY_SLUG_PATTERN, discoveredCompanyRequestSchema } from "./companies";
import { opportunityAskRuleAnswersSchema, opportunityRulesVersionSchema } from "./opportunityAskRules";
import { VOUCH_MAX_PAST_EMPLOYERS_PER_REQUEST } from "./vouchEvidence";

/**
 * VOUCH-backend (D-572 (7), D-572 §3.7): the optional evidence ticked at send. Unknown keys are
 * refused, at most 3 verified past-employer ids (unique, positive) and the AI-brief consent.
 * The route refuses any evidence while VOUCH_EVIDENCE_ENABLED is off.
 */
export const vouchEvidenceSendSchema = z.strictObject({
  pastEmployerIds: z.array(z.number().int().min(1).max(2147483647)).max(VOUCH_MAX_PAST_EMPLOYERS_PER_REQUEST)
    .refine(ids => new Set(ids).size === ids.length, "Employer ids must be unique").optional(),
  aiBriefConsent: z.boolean().optional(),
});
export type VouchEvidenceSendInput = z.infer<typeof vouchEvidenceSendSchema>;

/**
 * Body schema for POST /api/company-referrals (D-174-ask-from-job, D-193 §5.8).
 * Covers every field the route reads, with optional catalogJobId.
 * Unknown fields are refused.
 */
export const companyReferralRequestBodySchema = z
  .object({
    targetRoleUrl: z.string().trim().max(2048).nullish(),
    catalogJobId: z.number().int().positive().nullish(),
    opportunityId: z.number().int().positive().nullish(),
    attachmentIds: z.array(z.number().int().positive()).nullish(),
    companySlug: z.string().regex(COMPANY_SLUG_PATTERN).or(z.literal("")).nullish(),
    discoveredCompany: discoveredCompanyRequestSchema.optional(),
    confirmedCompanyDomain: z.string().max(255).nullish(),
    compensation: z.string().max(80).nullish(),
    fastTrackCode: z.string().max(64).nullish(),
    fastTrackCompanySlug: z.string().max(48).nullish(),
    fastTrackAlias: z.string().max(30).nullish(),
    expectedCoverage: z.literal("waiting_for_company_coverage").nullish(),
    jobFunction: askJobFunctionInputSchema,
    candidateMessage: z.string().nullish(),
    personalPitch: z.string().nullish(),
    workItemIds: askWorkItemIdsSchema.nullish(),
    expectedCost: acceptedAskCostSchema.nullish(),
    // RULES (D-517): answers and the exact version the seeker read, on a rules post only.
    askRulesVersion: opportunityRulesVersionSchema.nullish(),
    askRuleAnswers: opportunityAskRuleAnswersSchema.nullish(),
    // FIRSTVISIT-packet-contact (§2.8): optional seeker-shared contact details; the route validates and gates them.
    contactEmail: z.string().trim().max(320).nullish(),
    contactPhone: z.string().trim().max(40).nullish(),
    contactLinkedIn: z.string().trim().max(500).nullish(),
    // VOUCH-backend (D-572): optional ticked evidence, snapshotted in the creation transaction.
    evidence: vouchEvidenceSendSchema.optional(),
  })
  .strict();

export type CompanyReferralRequestBody = z.infer<typeof companyReferralRequestBodySchema>;
