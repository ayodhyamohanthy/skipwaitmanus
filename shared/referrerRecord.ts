// RECORD-referrer-home (D-552, packet docs/plans/STICKY-homes.md): the referrer's private record contract.
// One strict shape for the read endpoint, the page and an agent under the person's own grant (D-443).
// No new schema: it composes accepted/Referred requests (D-038), outcome rows when that switch is on,
// sourced bonus facts (D-099) and banded waiting demand (D-086 floor of 3). SkipWait never pays referrers (D-055).
import { z } from "zod";
import { publicDemandSchema, demandCountLine, demandFewLine, type PublicDemand } from "./companyDemand";
import { referralOutcomeValueSchema } from "./referralOutcomes";

/** The one read endpoint. Same session auth as the impact page; the referrer session gate adds the work-email step-up. */
export const REFERRER_RECORD_PATH = "/api/referrer/record";

/** Shown when the sourced bonus fact states no payout period: the employer's own programme is the only source. */
export const REFERRER_RECORD_BONUS_CHECK_LINE = "Check your employer's referral programme";

/** D-055: the tracker shows the employer's programme only and promises nothing. */
export const REFERRER_RECORD_NO_PAY_LINE = "Your employer sets and pays its referral programme. skipwait.me never pays referrers.";

const utcTimestampSchema = z.string().regex(/^[1-9]\d{3}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
  .refine(value => Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value, "Use an exact UTC timestamp");
const utcDaySchema = z.string().length(10).regex(/^[1-9]\d{3}-\d{2}-\d{2}$/)
  .refine(value => utcTimestampSchema.safeParse(`${value}T00:00:00.000Z`).success, "Use a real UTC day");
const signedId = z.number().int().min(1).max(2147483647);

export const referrerRecordStateSchema = z.enum(["referred", "interview", "offer", "hired"]);
export type ReferrerRecordState = z.infer<typeof referrerRecordStateSchema>;

export const referrerRecordOutcomeSchema = z.strictObject({
  value: referralOutcomeValueSchema,
  updatedAt: utcTimestampSchema,
});
export type ReferrerRecordOutcome = z.infer<typeof referrerRecordOutcomeSchema>;

export const referrerRecordBonusSchema = z.strictObject({
  companyName: z.string().trim().min(1).max(160),
  companySlug: z.string().trim().min(1).max(48),
  amountMinor: z.number().int().positive().max(10 ** 12),
  currency: z.string().regex(/^[A-Z]{3}$/),
  upTo: z.boolean(),
  scopeNote: z.string().trim().max(120).nullable(),
  sourceUrl: z.string().url().max(2048),
  sourceHost: z.string().trim().min(1).max(255),
  checkedAt: utcTimestampSchema,
  /** Only when the sourced fact states a payout period; D-099 data carries none today. */
  payoutPeriodDays: z.number().int().positive().max(3650).nullable(),
  payableBy: utcDaySchema.nullable(),
});
export type ReferrerRecordBonus = z.infer<typeof referrerRecordBonusSchema>;

export const referrerRecordPersonSchema = z.strictObject({
  requestId: signedId,
  roleTitle: z.string().trim().min(1).max(180),
  companyDomain: z.string().trim().min(1).max(255),
  companyName: z.string().trim().min(1).max(160).nullable(),
  referredAt: utcTimestampSchema,
  state: referrerRecordStateSchema,
  outcome: referrerRecordOutcomeSchema.nullable(),
  bonus: referrerRecordBonusSchema.nullable(),
});
export type ReferrerRecordPerson = z.infer<typeof referrerRecordPersonSchema>;

export const referrerRecordResponseSchema = z.strictObject({
  generatedAt: utcTimestampSchema,
  company: z.strictObject({
    domain: z.string().trim().min(1).max(255),
    name: z.string().trim().min(1).max(160).nullable(),
    slug: z.string().trim().min(1).max(48).nullable(),
  }),
  waiting: publicDemandSchema,
  people: z.array(referrerRecordPersonSchema).max(100),
  outcomesEnabled: z.boolean(),
  bonusEnabled: z.boolean(),
});
export type ReferrerRecordResponse = z.infer<typeof referrerRecordResponseSchema>;

/** A request's record state from its current status; null when it is not a referred request. */
export function referrerRecordStateOf(status: string): ReferrerRecordState | null {
  if (status === "intro_made" || status === "approved") return "referred";
  if (status === "interview") return "interview";
  if (status === "offer") return "offer";
  if (status === "closed") return "hired";
  return null;
}

export function referrerRecordStateLabel(state: ReferrerRecordState): string {
  return state === "referred" ? "Referred" : state === "interview" ? "Interview" : state === "offer" ? "Offer" : "Hired";
}

export function referrerRecordOutcomeLabel(value: z.infer<typeof referralOutcomeValueSchema>): string {
  if (value === "no_news") return "No news yet";
  return referrerRecordStateLabel(value);
}

/** The day a bonus usually becomes payable, only when the sourced fact states a payout period. */
export function bonusPayableDate(referredAt: string, payoutPeriodDays: number | null): string | null {
  if (payoutPeriodDays === null || !Number.isInteger(payoutPeriodDays) || payoutPeriodDays <= 0) return null;
  const referred = Date.parse(referredAt);
  if (!Number.isFinite(referred)) return null;
  return new Date(referred + payoutPeriodDays * 86_400_000).toISOString().slice(0, 10);
}

/** The one truthful waiting line: banded at the D-086 floor of three, never a total. */
export function referrerRecordWaitingLine(demand: PublicDemand, companyName: string | null): string {
  const name = companyName?.trim() || "your company";
  if (demand.state === "count") return demandCountLine(name, demand.people);
  if (demand.state === "few") return demandFewLine(name);
  return `No one is waiting for a referral at ${name} right now.`;
}
