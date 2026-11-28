import { z } from "zod";
import {
  groupPlanComponentStateSchema,
  groupPlanCurrencySchema,
  groupPlanEnvironmentSchema,
  groupPlanFingerprintSchema,
  groupPlanIdSchema,
  groupPlanInstantSchema,
  groupPlanMinorSchema,
  groupPlanQuantitySchema,
  groupPlanSiteSchema,
} from "./groupPlanStates";

const providerReferenceSchema = z.string().trim().min(1).max(255).nullable();

/** Provider-facing component contract. Recipient lists and candidate identity are deliberately absent. */
export const providerComponentSchema = z.strictObject({
  version: z.literal(1),
  id: groupPlanIdSchema,
  orderId: groupPlanIdSchema,
  site: groupPlanSiteSchema,
  environment: groupPlanEnvironmentSchema,
  purpose: z.enum(["plan", "referrals"]),
  kind: z.enum(["recurring", "one_time"]),
  itemPriceId: z.string().trim().min(1).max(128),
  quantity: groupPlanQuantitySchema,
  amount: groupPlanMinorSchema,
  currency: groupPlanCurrencySchema,
  state: groupPlanComponentStateSchema,
  idempotencyKey: groupPlanFingerprintSchema,
  providerCustomerId: providerReferenceSchema,
  providerPageId: providerReferenceSchema,
  providerInvoiceId: providerReferenceSchema,
  providerSubscriptionId: providerReferenceSchema,
  termStart: groupPlanInstantSchema.nullable(),
  termEnd: groupPlanInstantSchema.nullable(),
  paidAt: groupPlanInstantSchema.nullable(),
  createdAt: groupPlanInstantSchema,
  updatedAt: groupPlanInstantSchema,
}).readonly().superRefine((component, context) => {
  if (component.amount <= 0) {
    context.addIssue({ code: "custom", path: ["amount"], message: "A provider component must have a positive amount" });
  }
  if (Date.parse(component.updatedAt) < Date.parse(component.createdAt)) {
    context.addIssue({ code: "custom", path: ["updatedAt"], message: "Component update cannot precede creation" });
  }
  if (component.state === "paid" && (component.providerInvoiceId === null || component.paidAt === null)) {
    context.addIssue({ code: "custom", path: ["providerInvoiceId"], message: "Paid components require provider invoice evidence" });
  }
  if (component.kind === "recurring" && component.state === "paid"
    && (component.providerSubscriptionId === null || component.termStart === null || component.termEnd === null)) {
    context.addIssue({ code: "custom", path: ["providerSubscriptionId"], message: "Paid recurring components require term evidence" });
  }
});
export type ProviderComponent = z.infer<typeof providerComponentSchema>;

/** Provider-confirmed money evidence used by settlement; a browser return is not valid evidence. */
export const groupPlanPaymentEvidenceSchema = z.strictObject({
  version: z.literal(1),
  componentId: groupPlanIdSchema,
  site: groupPlanSiteSchema,
  environment: groupPlanEnvironmentSchema,
  providerCustomerId: z.string().trim().min(1).max(255),
  providerInvoiceId: z.string().trim().min(1).max(255),
  providerSubscriptionId: providerReferenceSchema,
  status: z.literal("paid"),
  amount: groupPlanMinorSchema,
  currency: groupPlanCurrencySchema,
  paidAt: groupPlanInstantSchema,
  termStart: groupPlanInstantSchema.nullable(),
  termEnd: groupPlanInstantSchema.nullable(),
}).readonly().superRefine((payment, context) => {
  if (payment.amount <= 0) {
    context.addIssue({ code: "custom", path: ["amount"], message: "Payment evidence must have a positive amount" });
  }
  const hasTerm = payment.termStart !== null || payment.termEnd !== null;
  if (hasTerm && (payment.termStart === null || payment.termEnd === null || Date.parse(payment.termEnd) <= Date.parse(payment.termStart))) {
    context.addIssue({ code: "custom", path: ["termEnd"], message: "Term evidence must have an ordered start and end" });
  }
});
export type GroupPlanPaymentEvidence = z.infer<typeof groupPlanPaymentEvidenceSchema>;
