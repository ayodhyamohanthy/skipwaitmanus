import { z } from "zod";
import { BAND_LEVELS, PLAN_FAMILY_IDS, REFERRAL_LEVELS } from "./planFamily";
import {
  groupPlanAllocationStateSchema,
  groupPlanEnvironmentSchema,
  groupPlanFingerprintSchema,
  groupPlanIdSchema,
  groupPlanInstantSchema,
  groupPlanMinorSchema,
  groupPlanQuantitySchema,
  groupPlanSiteSchema,
  groupPlanUserIdSchema,
  groupPlanOrderStateSchema,
  groupPlanCurrencySchema,
} from "./groupPlanStates";
import { groupPlanRecipientSelectionSchema } from "./groupPlanQuote";
import { groupPlanPaymentEvidenceSchema } from "./groupPlanPayment";
import type { GroupPlanTransactionDependencies } from "./groupPlanTransactions";

export * from "./groupPlanStates";
export * from "./groupPlanConsent";
export * from "./groupPlanPolicy";
export * from "./groupPlanQuote";
export * from "./groupPlanPayment";
export * from "./groupPlanTransactions";

const groupPlanOrderKindSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("initial") }),
  z.strictObject({ kind: z.literal("addition"), groupId: groupPlanIdSchema }),
]).readonly();

const groupPlanAmountShareSchema = z.strictObject({
  subtotal: groupPlanMinorSchema,
  discount: groupPlanMinorSchema,
  total: groupPlanMinorSchema,
}).readonly().superRefine((share, context) => {
  if (share.discount > share.subtotal) {
    context.addIssue({ code: "custom", path: ["discount"], message: "Discount cannot exceed subtotal" });
  }
  if (share.subtotal - share.discount !== share.total) {
    context.addIssue({ code: "custom", path: ["total"], message: "Total must equal subtotal less discount" });
  }
});

/** Immutable buyer-owned snapshot. It contains normalized selections, never raw input or account lookup data. */
export const groupPlanOrderSchema = z.strictObject({
  version: z.literal(1),
  id: groupPlanIdSchema,
  groupId: groupPlanIdSchema,
  buyerCanonicalPersonId: groupPlanUserIdSchema,
  site: groupPlanSiteSchema,
  environment: groupPlanEnvironmentSchema,
  kind: groupPlanOrderKindSchema,
  state: groupPlanOrderStateSchema,
  recipients: z.array(groupPlanRecipientSelectionSchema).min(1).max(500).readonly(),
  currency: groupPlanCurrencySchema,
  billingRoute: z.literal("chargebee_hosted"),
  policyVersion: z.string().min(1).max(128),
  catalogVersion: z.string().min(1).max(128),
  quoteFingerprint: groupPlanFingerprintSchema.nullable(),
  subtotal: groupPlanMinorSchema,
  discount: groupPlanMinorSchema,
  total: groupPlanMinorSchema,
  idempotencyKey: groupPlanFingerprintSchema,
  createdAt: groupPlanInstantSchema,
  updatedAt: groupPlanInstantSchema,
}).readonly().superRefine((order, context) => {
  if (new Set(order.recipients.map(recipient => recipient.email)).size !== order.recipients.length) {
    context.addIssue({ code: "custom", path: ["recipients"], message: "Order recipients must be unique" });
  }
  if (order.kind.kind === "addition" && order.kind.groupId !== order.groupId) {
    context.addIssue({ code: "custom", path: ["kind", "groupId"], message: "Addition order must match its owned group" });
  }
  if (Date.parse(order.updatedAt) < Date.parse(order.createdAt)) {
    context.addIssue({ code: "custom", path: ["updatedAt"], message: "Order update cannot precede creation" });
  }
  if (order.discount > order.subtotal) {
    context.addIssue({ code: "custom", path: ["discount"], message: "Discount cannot exceed subtotal" });
  }
  if (order.subtotal - order.discount !== order.total) {
    context.addIssue({ code: "custom", path: ["total"], message: "Total must equal subtotal less discount" });
  }
  if (["quoted", "creating_checkout", "pending_payment", "partially_paid", "paid", "activating", "complete"].includes(order.state)
    && order.quoteFingerprint === null) {
    context.addIssue({ code: "custom", path: ["quoteFingerprint"], message: "A priced order requires its quote fingerprint" });
  }
});
export type GroupPlanOrder = z.infer<typeof groupPlanOrderSchema>;

/** Allocation-level money and candidate binding; no allocation is an entitlement until payment is verified. */
export const groupPlanAllocationSchema = z.strictObject({
  version: z.literal(1),
  id: groupPlanIdSchema,
  groupId: groupPlanIdSchema,
  orderId: groupPlanIdSchema,
  recipientIndex: z.number().int().nonnegative().max(499),
  normalizedEmail: z.email().max(254).refine(email => email === email.toLowerCase()),
  buyerCanonicalPersonId: groupPlanUserIdSchema,
  candidateId: groupPlanUserIdSchema.nullable(),
  verifiedAliasId: groupPlanUserIdSchema.nullable(),
  plan: z.enum(PLAN_FAMILY_IDS),
  extras: z.array(z.strictObject({
    level: z.enum(REFERRAL_LEVELS),
    quantity: groupPlanQuantitySchema,
  }).readonly()).max(4).readonly(),
  currency: z.enum(["INR", "USD"]),
  amountShare: groupPlanAmountShareSchema,
  state: groupPlanAllocationStateSchema,
  paymentComponentId: groupPlanIdSchema.nullable(),
  paidAt: groupPlanInstantSchema.nullable(),
  claimedAt: groupPlanInstantSchema.nullable(),
  activatedAt: groupPlanInstantSchema.nullable(),
  refundedAt: groupPlanInstantSchema.nullable(),
  createdAt: groupPlanInstantSchema,
  updatedAt: groupPlanInstantSchema,
}).readonly().superRefine((allocation, context) => {
  if (new Set(allocation.extras.map(extra => extra.level)).size !== allocation.extras.length) {
    context.addIssue({ code: "custom", path: ["extras"], message: "An allocation may contain each referral level once" });
  }
  for (let index = 0; index < allocation.extras.length; index += 1) {
    const extra = allocation.extras[index];
    if (extra === undefined) continue;
    if (!BAND_LEVELS[allocation.plan].includes(extra.level)) {
      context.addIssue({ code: "custom", path: ["extras", index, "level"], message: "Allocation extras must remain in the selected band" });
    }
  }
  if (Date.parse(allocation.updatedAt) < Date.parse(allocation.createdAt)) {
    context.addIssue({ code: "custom", path: ["updatedAt"], message: "Allocation update cannot precede creation" });
  }
  const hasCandidate = allocation.candidateId !== null || allocation.verifiedAliasId !== null || allocation.claimedAt !== null;
  if (hasCandidate && (allocation.candidateId === null || allocation.verifiedAliasId === null || allocation.claimedAt === null)) {
    context.addIssue({ code: "custom", path: ["claimedAt"], message: "Candidate binding requires candidate, verified alias and claim evidence" });
  }
  if (allocation.candidateId === null && allocation.claimedAt !== null) {
    context.addIssue({ code: "custom", path: ["claimedAt"], message: "An unbound allocation cannot be claimed" });
  }
  if (["claimed", "activating", "active"].includes(allocation.state)
    && (allocation.candidateId === null || allocation.verifiedAliasId === null || allocation.claimedAt === null)) {
    context.addIssue({ code: "custom", path: ["claimedAt"], message: "Claimed allocations require verified candidate proof" });
  }
  if (allocation.state === "active" && (allocation.candidateId === null || allocation.activatedAt === null)) {
    context.addIssue({ code: "custom", path: ["activatedAt"], message: "An active allocation requires candidate activation evidence" });
  }
  if (["paid", "claimed", "activating", "active"].includes(allocation.state) && allocation.paidAt === null) {
    context.addIssue({ code: "custom", path: ["paidAt"], message: "A paid allocation requires provider payment evidence" });
  }
  if (["paid", "claimed", "activating", "active"].includes(allocation.state) && allocation.paymentComponentId === null) {
    context.addIssue({ code: "custom", path: ["paymentComponentId"], message: "A paid allocation requires a payment component binding" });
  }
  if (allocation.state === "refunded" && allocation.refundedAt === null) {
    context.addIssue({ code: "custom", path: ["refundedAt"], message: "A refunded allocation requires a refund receipt" });
  }
});
export type GroupPlanAllocation = z.infer<typeof groupPlanAllocationSchema>;

/** A delegation's effective state at one instant. Payment, claim, identity and documents never appear. */
export const groupPlanDelegationStatusSchema = z.enum(["active", "revoked", "expired"]);
export type GroupPlanDelegationStatus = z.infer<typeof groupPlanDelegationStatusSchema>;

/**
 * Buyer-visible delegation DTO (packet §4.5): the buyer's own ability to prepare proposals only.
 * It carries no candidate/buyer identity, address, document, resume, wallet or reply fields.
 */
export const groupPlanBuyerDelegationSchema = z.strictObject({
  id: groupPlanIdSchema,
  groupId: groupPlanIdSchema,
  allocationId: groupPlanIdSchema,
  revision: groupPlanUserIdSchema,
  scope: z.literal("draft_and_propose"),
  status: groupPlanDelegationStatusSchema,
  expiresAt: groupPlanInstantSchema,
}).readonly();
export type GroupPlanBuyerDelegation = z.infer<typeof groupPlanBuyerDelegationSchema>;

export type ProviderComponent = import("./groupPlanPayment").ProviderComponent;
export type GroupPlanPaymentEvidence = z.infer<typeof groupPlanPaymentEvidenceSchema>;
/** Compile-time service boundary; implementations supply real atomic storage. */
export type GroupPlanTransactionBoundary = GroupPlanTransactionDependencies;

export const groupPlanContractVersion = "group-contracts-v1" as const;
