// Wire contracts for the /plans and /billing screens, parsed at the edge with Zod.
// Shapes mirror server/privateReferralRoutes.ts (credits summary, receipts).
// Unknown fields are ignored; a payload that does not parse is treated as a
// failed load, never as an empty account.
import { z } from "zod";
import { creditLedgerResponseSchema, creditsLedgerSchema, type CreditLedgerEntry } from "@shared/creditLedger";
import { openAskSlotsSchema } from "@shared/openAskSlots";

export const NETWORK_ERROR = "We couldn’t reach skipwait.me. Check your connection and try again.";

const nullableString = z.string().nullish().transform(value => value ?? null);

export const creditSummarySchema = z.object({
  plan: z.string(),
  monthlyAllowance: z.number(),
  monthlyCreditsRemaining: z.number(),
  purchasedCreditsRemaining: z.number().optional(),
  totalAvailable: z.number(),
  subscriptionStatus: nullableString,
  subscriptionCurrentTermEnd: nullableString,
  // D-079: lock state for the free-credits card check. Absent on older payloads reads as unlocked.
  cycleKey: z.string().optional(),
  cardValidated: z.boolean().optional(),
  freeCreditsLocked: z.boolean().optional(),
  // Kit ledger block (shared/creditLedger.ts): balance by bucket, cycle usage, expiries.
  // Missing or malformed reads as "not loaded" (null), never as invented numbers.
  ledger: creditsLedgerSchema.nullish().catch(null).transform(value => value ?? null),
  // Seeker open-ask slots (shared/openAskSlots.ts); the server omits them when the count fails.
  slots: openAskSlotsSchema.nullish().catch(null).transform(value => value ?? null),
});
export type CreditSummary = z.infer<typeof creditSummarySchema>;

export const receiptSchema = z.object({
  id: z.number(),
  provider: z.string(),
  amount: z.number(),
  currency: z.string(),
  tokenCount: z.number(),
  status: z.string(),
  providerInvoiceId: nullableString,
  createdAt: z.string(),
});
export type Receipt = z.infer<typeof receiptSchema>;

export function parseSummary(payload: unknown): CreditSummary | null {
  const parsed = z.object({ summary: creditSummarySchema }).safeParse(payload);
  return parsed.success ? parsed.data.summary : null;
}

export function parseReceipts(payload: unknown): Receipt[] | null {
  const parsed = z.object({ receipts: z.array(receiptSchema) }).safeParse(payload);
  return parsed.success ? parsed.data.receipts : null;
}

/** GET /api/credits/ledger (shared/creditLedger.ts): the caller's own rows, newest first. */
export function parseLedger(payload: unknown): CreditLedgerEntry[] | null {
  const parsed = creditLedgerResponseSchema.safeParse(payload);
  return parsed.success ? parsed.data.entries : null;
}

/** A thrown fetch (offline, DNS, CORS) becomes the shared network copy; server errors keep their message. */
export function failureMessage(reason: unknown, fallback: string): string {
  if (reason instanceof TypeError) return NETWORK_ERROR;
  return reason instanceof Error && reason.message ? reason.message : fallback;
}
