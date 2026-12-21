import { z } from "zod";

// D-450/D-457/D-473: released by FLYWHEEL-supply-reward (Claude Sonnet 4.5 · b607, 2026-12-17).
// Setting this back to false is the instant rollback: the live 1-credit coverage reward and the
// included/free/purchased allocator run unchanged while it is false.
export const SUPPLY_REWARD_V2_ENABLED = true;
export const SUPPLY_REWARD_RULES = Object.freeze({
  requestsPerCompany: 3,
  monthlyCompaniesCap: 3,
  expiryDays: 90,
  cashValue: 0,
  refundable: false,
  transferable: false,
  convertible: false,
} as const);

const countSchema = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const instantSchema = z.date();
const dayMs = 24 * 60 * 60 * 1000;

export const supplyRewardStatusSchema = z.enum(["pending_first_decision", "unlocked", "capped", "expired"]);
export type SupplyRewardStatus = z.infer<typeof supplyRewardStatusSchema>;

/** Stable public cost identity; creditGrantId belongs only to the backend ledger. */
export const supplyRewardCycleKeySchema = z.string().max(23).regex(/^supply:[1-9][0-9]*$/).refine(key => {
  const grantId = Number(key.slice("supply:".length));
  return Number.isSafeInteger(grantId) && key === `supply:${grantId}`;
}, "Supply rewards require a canonical positive safe grant ID");

/** Private aggregate snapshot only; no invitation, employee or per-grant fields. */
export const supplyRewardSummarySchema = z.strictObject({
  verifiedReferrersBroughtIn: countSchema,
  pendingFirstDecisionCount: countSchema,
  peopleHelpedByThem: countSchema,
  activeRewardRequestsRemaining: countSchema,
  nextExpiresAt: z.iso.datetime().nullable(),
  monthlyCompaniesUnlocked: countSchema.max(SUPPLY_REWARD_RULES.monthlyCompaniesCap),
  monthlyCompaniesCap: z.literal(SUPPLY_REWARD_RULES.monthlyCompaniesCap),
}).superRefine((summary, context) => {
  if ((summary.activeRewardRequestsRemaining === 0) !== (summary.nextExpiresAt === null)) {
    context.addIssue({ code: "custom", path: ["nextExpiresAt"], message: "Expiry is present exactly when active reward requests remain" });
  }
});
export type SupplyRewardSummary = z.infer<typeof supplyRewardSummarySchema>;

/** Month of first-decision unlock, never the verification month or local offset. */
export function supplyRewardMonthKey(at: Date): string {
  return instantSchema.parse(at).toISOString().slice(0, 7);
}

/** The backend must supply a serialized count for this inviter's UTC unlock month. */
export function supplyRewardUnlockStatus(monthlyCompaniesUnlocked: number): "unlocked" | "capped" {
  return countSchema.parse(monthlyCompaniesUnlocked) < SUPPLY_REWARD_RULES.monthlyCompaniesCap ? "unlocked" : "capped";
}

export function supplyRewardExpiresAt(unlockedAt: Date): Date {
  return instantSchema.parse(new Date(instantSchema.parse(unlockedAt).getTime() + SUPPLY_REWARD_RULES.expiryDays * dayMs));
}

/** An expiry equal to now is already unspendable, including before cleanup. */
export function supplyRewardIsExpired(expiresAt: Date, now: Date): boolean {
  return instantSchema.parse(expiresAt).getTime() <= instantSchema.parse(now).getTime();
}

/** Pure non-refund rule; the backend still owes an idempotent zero-unit reversal. */
export function supplyRewardRefundUnits(unitsSpent: number): 0 {
  countSchema.parse(unitsSpent);
  return 0;
}
