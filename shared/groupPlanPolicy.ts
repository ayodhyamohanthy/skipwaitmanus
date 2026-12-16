import { z } from "zod";

export const groupPlanVersionLabelSchema = z.string().min(1).max(128)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/);

/** Server-owned D-413 snapshot, not buyer entitlement, sales permission or a live default. */
export const groupPlanPolicySchema = z.strictObject({
  version: z.literal(1),
  policyVersion: groupPlanVersionLabelSchema,
  decision: z.literal("D-413"),
  institutionDiscount: z.strictObject({
    eligibility: z.literal("admin_approved_institution_only"),
    percent: z.literal(10),
    combination: z.literal("larger_applicable_no_stacking"),
    additions: z.literal("same_rule"),
  }).readonly(),
  payer: z.literal("buyer"),
  renewer: z.literal("buyer"),
  minimumCandidates: z.literal(1),
  term: z.strictObject({
    interval: z.literal("monthly"),
    startsAt: z.literal("candidate_claim"),
    duration: z.literal("full"),
    evidence: z.literal("provider_confirmed"),
    proration: z.literal("none"),
    additions: z.literal("independent_existing_seats_unchanged"),
  }).readonly(),
  unclaimed: z.literal("claimable_for_paid_term_existing_refund_policy_only"),
  activePaidPlan: z.literal("exclude_before_payment_without_buyer_account_disclosure"),
  founding: z.strictObject({
    count: z.literal("each_issued_membership_once"),
    recycle: z.literal(false),
    priceLock: z.literal("continuously_active"),
  }).readonly(),
}).readonly();

export type GroupPlanPolicy = z.infer<typeof groupPlanPolicySchema>;
