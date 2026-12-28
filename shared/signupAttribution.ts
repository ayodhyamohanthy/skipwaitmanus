// D-1245 (GROWTH-signup-attribution): the closed experiment/channel labels a signup carries to
// its account, and the aggregate split the admin flow-health page reads. One definition of a
// label: `normalizeLabel` and `NO_LABEL` from `shared/journeyDimensions.ts` (D-715). No raw query
// string, referrer URL, user agent or free text ever enters this contract.
import { z } from "zod";
import { NO_LABEL, normalizeLabel } from "./journeyDimensions";

/** A stored label is lowercase ASCII, at most 40 characters (the normalizeLabel cap). */
export const SIGNUP_ATTRIBUTION_LABEL_MAX = 40;
/** The capture is write-once inside the first 24 hours of the account, like signupLanguage. */
export const SIGNUP_ATTRIBUTION_WINDOW_MS = 24 * 60 * 60 * 1000;
/** The route refuses a longer input before normalisation; the capture answers 204 regardless. */
export const SIGNUP_ATTRIBUTION_INPUT_MAX = 200;
/** The admin split defaults to the last 30 days, `to` exclusive. */
export const SIGNUP_ATTRIBUTION_DEFAULT_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

export const signupAttributionInputSchema = z.object({
  experiment: z.string().max(SIGNUP_ATTRIBUTION_INPUT_MAX).optional(),
  channel: z.string().max(SIGNUP_ATTRIBUTION_INPUT_MAX).optional(),
}).strict();
export type SignupAttributionInput = z.infer<typeof signupAttributionInputSchema>;

export const signupAttributionRowSchema = z.object({
  label: z.string(),
  signups: z.number().int().nonnegative(),
});
export type SignupAttributionRow = z.infer<typeof signupAttributionRowSchema>;

export const signupAttributionSplitSchema = z.object({
  from: z.string(),
  to: z.string(),
  total: z.number().int().nonnegative(),
  experiments: z.array(signupAttributionRowSchema),
  channels: z.array(signupAttributionRowSchema),
});
export type SignupAttributionSplit = z.infer<typeof signupAttributionSplitSchema>;

/** Normalise one capture body to the closed labels; absent or unusable becomes the none bucket. */
export function normalizeSignupAttribution(input: SignupAttributionInput | null | undefined): { experiment: string; channel: string } {
  return {
    experiment: normalizeLabel(input?.experiment),
    channel: normalizeLabel(input?.channel),
  };
}

/** A UTC calendar day as YYYY-MM-DD. */
export function ymdUtc(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Parses a strict YYYY-MM-DD UTC day; null for anything else (including impossible days). */
export function parseYmdUtc(value: unknown): Date | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || ymdUtc(date) !== value) return null;
  return date;
}

/** The last 30 days ending after today (UTC), `to` exclusive. */
export function defaultSignupAttributionRange(now: Date): { from: Date; to: Date } {
  const to = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
  return { from: new Date(to.getTime() - SIGNUP_ATTRIBUTION_DEFAULT_DAYS * DAY_MS), to };
}

/**
 * `from`/`to` are YYYY-MM-DD UTC days, `to` exclusive; both absent means the last 30 days.
 * Null when only one is given, either is malformed, or the range is empty or inverted.
 */
export function parseSignupAttributionRange(fromRaw: unknown, toRaw: unknown, now: Date): { from: Date; to: Date } | null {
  const hasFrom = fromRaw !== undefined && fromRaw !== null && fromRaw !== "";
  const hasTo = toRaw !== undefined && toRaw !== null && toRaw !== "";
  if (!hasFrom && !hasTo) return defaultSignupAttributionRange(now);
  if (!hasFrom || !hasTo) return null;
  const from = parseYmdUtc(fromRaw);
  const to = parseYmdUtc(toRaw);
  if (!from || !to || from.getTime() >= to.getTime()) return null;
  return { from, to };
}

/** The zero split: the none row is always present so the report never hides unattributed signups. */
export function emptySignupAttributionSplit(range: { from: Date; to: Date }): SignupAttributionSplit {
  return {
    from: ymdUtc(range.from),
    to: ymdUtc(range.to),
    total: 0,
    experiments: [{ label: NO_LABEL, signups: 0 }],
    channels: [{ label: NO_LABEL, signups: 0 }],
  };
}
