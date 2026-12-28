import { z } from "zod";
import { bandedCatalogPriceSchema } from "./bandedCatalog";
import { groupPlanPolicySchema, groupPlanVersionLabelSchema } from "./groupPlanPolicy";
import { GROUP_RECIPIENT_LIMIT, parseRecipientList, recipientListResultSchema } from "./groupPlanRecipients";
import {
  groupPlanCurrencySchema, groupPlanEnvironmentSchema, groupPlanFingerprintSchema,
  groupPlanIdSchema, groupPlanInstantSchema, groupPlanMinorSchema, groupPlanQuantitySchema,
  groupPlanSiteSchema,
} from "./groupPlanStates";
import { BAND_LEVELS, PLAN_FAMILY_IDS, REFERRAL_LEVELS } from "./planFamily";

const normalizedEmailSchema = recipientListResultSchema.unwrap().shape.valid.unwrap().element;
// One purchased source lot maps to one signed-INT tokenTransactions grant row.
const grantQuantitySchema = groupPlanQuantitySchema.max(2_147_483_647);
const extraSelectionSchema = z.strictObject({
  level: z.enum(REFERRAL_LEVELS),
  quantity: grantQuantitySchema,
}).readonly();

export const groupPlanRecipientSelectionSchema = z.strictObject({
  email: normalizedEmailSchema,
  plan: z.enum(PLAN_FAMILY_IDS),
  extras: z.array(extraSelectionSchema).max(REFERRAL_LEVELS.length).readonly(),
}).superRefine((recipient, context) => {
  if (new Set(recipient.extras.map(extra => extra.level)).size !== recipient.extras.length) {
    context.addIssue({ code: "custom", path: ["extras"], message: "Select each extra level once" });
  }
  recipient.extras.forEach((extra, index) => {
    if (!BAND_LEVELS[recipient.plan].includes(extra.level)) {
      context.addIssue({ code: "custom", path: ["extras", index, "level"], message: "Extras must stay within the selected band" });
    }
  });
}).readonly();
export type GroupPlanRecipientSelection = z.infer<typeof groupPlanRecipientSelectionSchema>;

const recipientsSchema = z.array(groupPlanRecipientSelectionSchema).min(1).max(GROUP_RECIPIENT_LIMIT)
  .refine(recipients => new Set(recipients.map(recipient => recipient.email)).size === recipients.length,
    "Select each normalized recipient once").readonly();
const requestFields = {
  recipientInput: z.string().min(1).max(200_000),
  diagnosticsReviewed: z.boolean(),
  recipients: recipientsSchema,
  currency: groupPlanCurrencySchema,
};

/** Only selections are untrusted input; identity, eligibility and prices come from the server. */
export const groupPlanQuoteRequestSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("initial"), ...requestFields }),
  z.strictObject({ kind: z.literal("addition"), groupId: groupPlanIdSchema, ...requestFields }),
]).superRefine((request, context) => {
  // Diagnostic DTOs are presentation only. Reparse the exact bounded paste at this boundary.
  if (request.recipientInput.length > 200_000) return;
  const parsed = parseRecipientList(request.recipientInput);
  if (parsed.overLimit) {
    context.addIssue({ code: "custom", path: ["recipientInput"], message: "Recipient list exceeds the purchase limit" });
  }
  if ((parsed.invalid.length > 0 || parsed.duplicates.length > 0) && !request.diagnosticsReviewed) {
    context.addIssue({ code: "custom", path: ["diagnosticsReviewed"], message: "Review invalid and duplicate entries explicitly" });
  }
  if (parsed.valid.length !== request.recipients.length
    || parsed.valid.some((email, index) => email !== request.recipients[index]?.email)) {
    context.addIssue({ code: "custom", path: ["recipients"], message: "Selections must match every parsed recipient in first-occurrence order" });
  }
}).readonly();
export type GroupPlanQuoteRequest = z.infer<typeof groupPlanQuoteRequestSchema>;

export const groupPlanQuoteConfirmationInputSchema = z.strictObject({
  quoteId: groupPlanIdSchema,
  fingerprint: groupPlanFingerprintSchema,
}).readonly();
export type GroupPlanQuoteConfirmationInput = z.infer<typeof groupPlanQuoteConfirmationInputSchema>;

const priceSnapshotSchema = bandedCatalogPriceSchema.refine(price =>
  Number.isSafeInteger(price.amount) && price.itemPriceId.length <= 128,
"Catalog prices must have bounded identifiers and safe minor-unit amounts").readonly();

export const groupPlanQuoteLineSchema = z.strictObject({
  email: normalizedEmailSchema,
  price: priceSnapshotSchema,
  quantity: grantQuantitySchema,
  subtotal: groupPlanMinorSchema,
  discount: groupPlanMinorSchema,
  total: groupPlanMinorSchema,
}).superRefine((line, context) => {
  if (![line.price.amount, line.quantity, line.subtotal, line.discount, line.total].every(Number.isSafeInteger)) return;
  if (BigInt(line.price.amount) * BigInt(line.quantity) !== BigInt(line.subtotal)) {
    context.addIssue({ code: "custom", path: ["subtotal"], message: "Line subtotal must equal unit price times quantity" });
  }
  if (line.discount > line.subtotal) {
    context.addIssue({ code: "custom", path: ["discount"], message: "Discount cannot exceed the line subtotal" });
  }
  if (BigInt(line.subtotal) - BigInt(line.discount) !== BigInt(line.total)) {
    context.addIssue({ code: "custom", path: ["total"], message: "Line total must equal subtotal less discount" });
  }
}).readonly();
export type GroupPlanQuoteLine = z.infer<typeof groupPlanQuoteLineSchema>;

const intentSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("initial"), orderId: groupPlanIdSchema }),
  z.strictObject({ kind: z.literal("addition"), orderId: groupPlanIdSchema, groupId: groupPlanIdSchema }),
]).readonly();

/** Exact bytes-to-be-hashed snapshot. No candidate eligibility evidence belongs in this DTO. */
export const groupPlanQuoteFingerprintInputSchema = z.strictObject({
  version: z.literal(1),
  quoteId: groupPlanIdSchema,
  intent: intentSchema,
  site: groupPlanSiteSchema,
  environment: groupPlanEnvironmentSchema,
  catalog: z.strictObject({ version: groupPlanVersionLabelSchema, fingerprint: groupPlanFingerprintSchema }).readonly(),
  policy: groupPlanPolicySchema,
  recipients: recipientsSchema,
  currency: groupPlanCurrencySchema,
  billingRoute: z.literal("chargebee_hosted"),
  lines: z.array(groupPlanQuoteLineSchema).min(1).max(GROUP_RECIPIENT_LIMIT * (1 + REFERRAL_LEVELS.length)).readonly(),
  subtotal: groupPlanMinorSchema,
  discount: groupPlanMinorSchema,
  total: groupPlanMinorSchema,
  issuedAt: groupPlanInstantSchema,
  expiresAt: groupPlanInstantSchema,
  /**
   * GROUP-quote-pooling (owner, 20 Dec): present only when the quote was priced without a decided
   * pooling basis, because the order costs the same under both open readings. It carries both computed
   * totals and says plainly that the basis is still open, so a later reader cannot mistake a derived
   * price for one the owner approved.
   */
  volumePoolingBasisOpen: z.strictObject({
    status: z.literal("not_decided_priced_identically_either_way"),
    orderTotal: groupPlanMinorSchema,
    perSeatTotal: groupPlanMinorSchema,
    note: z.string().min(1).max(400),
  }).readonly().optional(),
}).superRefine((snapshot, context) => {
  if (Date.parse(snapshot.expiresAt) <= Date.parse(snapshot.issuedAt)) {
    context.addIssue({ code: "custom", path: ["expiresAt"], message: "Quote must expire after issue" });
  }
  // Lines follow the confirmed recipient order: one plan, then extras in selected order.
  let index = 0;
  for (const recipient of snapshot.recipients) {
    const planLine = snapshot.lines[index];
    if (!planLine || planLine.email !== recipient.email || planLine.price.kind !== "banded_plan"
      || planLine.price.plan !== recipient.plan || planLine.quantity !== 1) {
      context.addIssue({ code: "custom", path: ["lines", index], message: "Plan line must match the confirmed recipient and plan" });
    }
    index += 1;
    for (const extra of recipient.extras) {
      const extraLine = snapshot.lines[index];
      if (!extraLine || extraLine.email !== recipient.email || extraLine.price.kind !== "banded_referral"
        || extraLine.price.level !== extra.level || extraLine.quantity !== extra.quantity) {
        context.addIssue({ code: "custom", path: ["lines", index], message: "Extra line must match the confirmed level and quantity" });
      }
      index += 1;
    }
  }
  if (index !== snapshot.lines.length) {
    context.addIssue({ code: "custom", path: ["lines"], message: "Quote must contain exactly the selected lines" });
  }
  snapshot.lines.forEach((line, lineIndex) => {
    if (line.price.currency !== snapshot.currency) {
      context.addIssue({ code: "custom", path: ["lines", lineIndex, "price", "currency"], message: "Every line must use the quote currency" });
    }
  });
  for (const field of ["subtotal", "discount", "total"] as const) {
    if (!Number.isSafeInteger(snapshot[field]) || !snapshot.lines.every(line => Number.isSafeInteger(line[field]))) continue;
    const sum = snapshot.lines.reduce((amount, line) => amount + BigInt(line[field]), BigInt(0));
    if (sum > BigInt(Number.MAX_SAFE_INTEGER) || sum !== BigInt(snapshot[field])) {
      context.addIssue({ code: "custom", path: [field], message: "Quote amounts must reconcile to safe exact line sums" });
    }
  }
  if (snapshot.discount > snapshot.subtotal) {
    context.addIssue({ code: "custom", path: ["discount"], message: "Discount cannot exceed the quote subtotal" });
  }
  if ([snapshot.subtotal, snapshot.discount, snapshot.total].every(Number.isSafeInteger)
    && BigInt(snapshot.subtotal) - BigInt(snapshot.discount) !== BigInt(snapshot.total)) {
    context.addIssue({ code: "custom", path: ["total"], message: "Quote total must equal subtotal less discount" });
  }
}).readonly();
export type GroupPlanQuoteFingerprintInput = z.infer<typeof groupPlanQuoteFingerprintInputSchema>;

/** Parsing is not proof of eligibility, payment, a current catalog or a verified server hash. */
export const groupPlanQuoteSchema = z.strictObject({
  version: z.literal(1),
  fingerprintInput: groupPlanQuoteFingerprintInputSchema,
  fingerprint: groupPlanFingerprintSchema,
}).readonly();
export type GroupPlanQuote = z.infer<typeof groupPlanQuoteSchema>;

/** Fixed schema key order, preserving confirmed array order. Server computes/verifies the digest. */
export function serializeGroupPlanQuoteFingerprintInput(input: GroupPlanQuoteFingerprintInput): string {
  return JSON.stringify(groupPlanQuoteFingerprintInputSchema.parse(input));
}
