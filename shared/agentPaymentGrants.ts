import { z } from "zod";
import { acceptedAskCostSchema } from "./acceptedAskCost";
import { PLAN_FAMILY_IDS, REFERRAL_LEVELS } from "./planFamily";
import {
  bandedPlanCheckoutRequestSchema,
  bandedReferralCheckoutRequestSchema,
  checkoutResponseSchema,
} from "./subscriptionManagement";

import { runtimeFlag } from "./runtimeFlag";

/** Contract foundation only by default. The deployed Worker overrides it from
 *  AGENT_PAYMENT_GRANTS_ENABLED, so the switch reverses without a rebuild. */
export const AGENT_PAYMENT_GRANTS_ENABLED = runtimeFlag("AGENT_PAYMENT_GRANTS_ENABLED", false);
export const AGENT_PAYMENT_SCOPES = ["spend:referrals", "checkout:prepare"] as const;
export const MAX_AGENT_PAID_REFERRALS_PER_GRANT = 10;
export const agentPaymentScopeSchema = z.enum(AGENT_PAYMENT_SCOPES);
export type AgentPaymentScope = z.infer<typeof agentPaymentScopeSchema>;

/** These settings never extend the parent grant's lifetime or bypass pause/revocation. */
export const agentPaymentGrantSettingsSchema = z.strictObject({
  scopes: z.array(agentPaymentScopeSchema).max(AGENT_PAYMENT_SCOPES.length)
    .refine(values => new Set(values).size === values.length, "List each scope once"),
  allowPaidBalanceSpend: z.boolean(),
  maxReferralsPerGrant: z.number().int().min(0).max(MAX_AGENT_PAID_REFERRALS_PER_GRANT),
  allowedBands: z.array(z.enum(REFERRAL_LEVELS)).max(REFERRAL_LEVELS.length)
    .refine(values => new Set(values).size === values.length, "List each referral level once"),
  allowedPlanIds: z.array(z.enum(PLAN_FAMILY_IDS)).max(PLAN_FAMILY_IDS.length)
    .refine(values => new Set(values).size === values.length, "List each plan once"),
}).superRefine((value, context) => {
  const spend = value.scopes.includes("spend:referrals");
  const checkout = value.scopes.includes("checkout:prepare");
  if (spend !== value.allowPaidBalanceSpend) {
    context.addIssue({ code: "custom", path: ["allowPaidBalanceSpend"], message: "Paid spending needs both explicit consent and its scope" });
  }
  if (value.allowPaidBalanceSpend ? value.maxReferralsPerGrant === 0 : value.maxReferralsPerGrant !== 0) {
    context.addIssue({ code: "custom", path: ["maxReferralsPerGrant"], message: "Use a positive paid-spend cap only when paid spending is enabled" });
  }
  if (spend && value.allowedBands.length === 0) {
    context.addIssue({ code: "custom", path: ["allowedBands"], message: "Choose the referral levels paid spending may use" });
  }
  if (!spend && !checkout && value.allowedBands.length > 0) {
    context.addIssue({ code: "custom", path: ["allowedBands"], message: "Referral levels need an explicit payment capability" });
  }
  if (!checkout && value.allowedPlanIds.length > 0) {
    context.addIssue({ code: "custom", path: ["allowedPlanIds"], message: "Plans need the checkout-preparation scope" });
  }
  if (checkout && value.allowedBands.length === 0 && value.allowedPlanIds.length === 0) {
    context.addIssue({ code: "custom", path: ["allowedPlanIds"], message: "Choose a plan or referral level checkout may prepare" });
  }
});
export type AgentPaymentGrantSettings = z.infer<typeof agentPaymentGrantSettingsSchema>;

const rowIdSchema = z.number().int().positive().max(2_147_483_647);

/** Authority comes from the authenticated grant, never an account or grant ID in this body. */
export const agentPaymentSpendInputSchema = z.strictObject({
  draftId: rowIdSchema,
  idempotencyKey: z.string().uuid(),
  acceptedCost: acceptedAskCostSchema,
});
export type AgentPaymentSpendInput = z.infer<typeof agentPaymentSpendInputSchema>;

/** Existing checkout bodies stay authoritative: callers never set a price, currency or card. */
export const agentCheckoutIntentInputSchema = z.discriminatedUnion("kind", [
  bandedPlanCheckoutRequestSchema.extend({ kind: z.literal("plan") }),
  bandedReferralCheckoutRequestSchema.extend({ kind: z.literal("referrals") }),
]);
export type AgentCheckoutIntentInput = z.infer<typeof agentCheckoutIntentInputSchema>;

const hostedCheckoutUrlSchema = z.string().max(2_048).url().refine(value => {
  try {
    const url = new URL(value);
    return url.protocol === "https:"
      && /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.chargebee\.com$/i.test(url.hostname)
      && url.username === "" && url.password === "" && url.port === "" && url.hash === "";
  } catch {
    return false;
  }
}, "Use an HTTPS Chargebee hosted checkout URL");

/** Preparing a page is not payment or approval to charge; the person completes hosted checkout. */
export const agentCheckoutIntentResultSchema = checkoutResponseSchema.extend({
  status: z.literal("awaiting_human_checkout"),
  approvalId: rowIdSchema,
  checkoutUrl: hostedCheckoutUrlSchema,
});
export type AgentCheckoutIntentResult = z.infer<typeof agentCheckoutIntentResultSchema>;

/**
 * AGENT-ACT-checkout-recovery (D-443, D-475): after the person completes the hosted page an agent
 * prepared, the agent confirms it through the same provider-page recovery the person's own return
 * runs: a plan answers activated, extra referrals answer credited, and the provider page's state
 * answers pending / cancelled / requires_review. Never "paid" from an unpaid page.
 */
export const AGENT_CHECKOUT_CONFIRM_STATUSES = ["activated", "credited", "pending", "cancelled", "requires_review"] as const;
export const agentCheckoutConfirmStatusSchema = z.enum(AGENT_CHECKOUT_CONFIRM_STATUSES);
export type AgentCheckoutConfirmStatus = z.infer<typeof agentCheckoutConfirmStatusSchema>;

/** A confirmation names exactly one of the two references the checkout-intent result carried. */
export const agentCheckoutConfirmInputSchema = z.strictObject({
  approvalId: rowIdSchema.optional(),
  hostedPageId: z.string().min(1).max(255).optional(),
}).superRefine((value, context) => {
  if ((value.approvalId === undefined) === (value.hostedPageId === undefined)) {
    context.addIssue({ code: "custom", message: "Send the approvalId or the hostedPageId from the checkout-intent result" });
  }
});
export type AgentCheckoutConfirmInput = z.infer<typeof agentCheckoutConfirmInputSchema>;

export const agentCheckoutConfirmResultSchema = z.strictObject({
  status: agentCheckoutConfirmStatusSchema,
  approvalId: rowIdSchema,
  hostedPageId: z.string().min(1).max(128),
});
export type AgentCheckoutConfirmResult = z.infer<typeof agentCheckoutConfirmResultSchema>;

/** The calling grant's own checkout proposal as the agent prepared it; never card data. */
export const agentCheckoutProposalViewSchema = z.strictObject({
  approvalId: rowIdSchema,
  kind: z.enum(["plan", "referral"]),
  status: z.enum(["creating", "awaiting_human_checkout", "failed"]),
  hostedPageId: z.string().max(128).nullable(),
  checkoutUrl: hostedCheckoutUrlSchema.nullable(),
});
export type AgentCheckoutProposalView = z.infer<typeof agentCheckoutProposalViewSchema>;

/** D-443 (2): confirming a checkout an agent prepared needs the same send scope a send needs. */
export const AGENT_CHECKOUT_CONFIRM_SCOPE_ERROR = "Confirming a checkout needs this agent's send permission";
