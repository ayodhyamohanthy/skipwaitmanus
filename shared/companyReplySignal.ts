// COMPANY-reply-signal (D-556, packet docs/plans/FEATURE-map-gaps.md): the company page's
// own reply signal. It is company-level and banded, dated in UTC and shown only at 3 or
// more decisions in the last 90 days (D-086 floor). Never a per-referrer value, name,
// order or rank (D-176, D-454); no person, request or email field exists in a response.
// One strict contract for the server read and the page. Setting COMPANY_REPLY_SIGNAL_ENABLED
// to false is the one-line rollback: the route answers 404 and the page renders nothing.
import { z } from "zod";

/** Rollback: false hides the signal everywhere and changes nothing else. */
export const COMPANY_REPLY_SIGNAL_ENABLED = true;
/** D-086 floor: no signal below 3 decisions. */
export const COMPANY_REPLY_SIGNAL_MIN_DECISIONS = 3;
/** First decisions made in the last 90 days, the same window as the seeker answer time (D-438). */
export const COMPANY_REPLY_SIGNAL_WINDOW_DAYS = 90;
/** Coarse day bands: the median snaps up to one of these, never an exact duration. */
export const COMPANY_REPLY_SIGNAL_BAND_DAYS = [1, 3, 7, 14, 30, 60, 90] as const;
/** "longer": the median reply takes more than the whole 90-day window. */
export type CompanyReplySignalBand = (typeof COMPANY_REPLY_SIGNAL_BAND_DAYS)[number] | "longer";

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const countSchema = z.number().int().min(COMPANY_REPLY_SIGNAL_MIN_DECISIONS).max(Number.MAX_SAFE_INTEGER);
const utcDaySchema = z.string().length(10).regex(/^[1-9]\d{3}-\d{2}-\d{2}$/).refine(
  value => Number.isFinite(Date.parse(`${value}T00:00:00.000Z`))
    && new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) === value,
  "Use a real UTC day",
);
const bandSchema = z.union([...COMPANY_REPLY_SIGNAL_BAND_DAYS.map(days => z.literal(days)), z.literal("longer")]);

/** Company identity stays in the request; neither state carries a referrer, a name or a rank. */
export const companyReplySignalSchema = z.discriminatedUnion("state", [
  z.strictObject({ state: z.literal("insufficient"), asOf: utcDaySchema }),
  z.strictObject({ state: z.literal("shown"), band: bandSchema, decisions: countSchema, asOf: utcDaySchema }),
]);
export type CompanyReplySignal = z.infer<typeof companyReplySignalSchema>;
export const companyReplySignalResponseSchema = z.strictObject({ signal: companyReplySignalSchema });
export type CompanyReplySignalResponse = z.infer<typeof companyReplySignalResponseSchema>;

/** One request's first decision, plain for the pure maths: no id and no person. */
export type CompanyReplyDecision = {
  /** When a verified employee could first see the ask (D-034). Null when unknown: no creation-time fallback. */
  visibleAt: Date | null;
  /** The request's first approve or pass. */
  decidedAt: Date;
};

const validDate = (value: unknown): value is Date => value instanceof Date && Number.isFinite(value.getTime());
const millisecondsSchema = z.number().finite().nonnegative().max(Number.MAX_SAFE_INTEGER);

/** Snap a median reply duration up to its coarse day band; never an exact duration. */
export function companyReplySignalBand(medianMs: number): CompanyReplySignalBand {
  const ms = millisecondsSchema.parse(medianMs);
  for (const days of COMPANY_REPLY_SIGNAL_BAND_DAYS) {
    if (ms <= days * DAY_MS) return days;
  }
  return "longer";
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

/**
 * Pure: the company-level band from requests whose first decision fell inside the last 90 days.
 * An unknown visibility clock, an impossible clock (decided before visible) or an out-of-window
 * decision contributes nothing: never a creation-time fallback and never a negative clamp.
 */
export function computeCompanyReplySignal(decisions: readonly CompanyReplyDecision[], now: Date = new Date()): CompanyReplySignal {
  if (!validDate(now)) throw new Error("company_reply_signal_invalid_clock");
  const nowMs = now.getTime();
  const asOf = now.toISOString().slice(0, 10);
  const cutoff = nowMs - COMPANY_REPLY_SIGNAL_WINDOW_DAYS * DAY_MS;
  const durations: number[] = [];
  for (const decision of decisions) {
    if (!validDate(decision.decidedAt) || !(decision.visibleAt === null || validDate(decision.visibleAt))) {
      throw new Error("company_reply_signal_invalid_facts");
    }
    const decidedMs = decision.decidedAt.getTime();
    if (decidedMs > nowMs || decidedMs < cutoff) continue;
    if (decision.visibleAt === null) continue;
    const visibleMs = decision.visibleAt.getTime();
    if (visibleMs > decidedMs) continue;
    durations.push(decidedMs - visibleMs);
  }
  if (durations.length < COMPANY_REPLY_SIGNAL_MIN_DECISIONS) return { state: "insufficient", asOf };
  return { state: "shown", band: companyReplySignalBand(median(durations)), decisions: durations.length, asOf };
}

/** The one banded sentence, the decision note and the dated source line; never a name or rank. */
export const COMPANY_REPLY_SIGNAL_COPY = {
  within: (days: number) => `Insiders here usually reply within ${days === 1 ? "1 day" : `${days} days`}.`,
  longer: "Insiders here usually take more than 90 days to reply.",
  basis: (decisions: number) =>
    `Based on ${decisions} decisions in the last ${COMPANY_REPLY_SIGNAL_WINDOW_DAYS} days. A reply can be an acceptance or a pass.`,
  source: (asOf: string) => `SkipWait referral decisions · as of ${asOf}`,
} as const;
