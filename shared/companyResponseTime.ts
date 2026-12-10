import { z } from "zod";
import { companySlugSchema } from "./companies";

/** D-438: routes and optional client context release together, separately from D-104. */
export const COMPANY_RESPONSE_TIME_ENABLED = false;
export const COMPANY_RESPONSE_TIME_WINDOW_DAYS = 90;
export const COMPANY_RESPONSE_TIME_MIN_ANSWERED = 3;
/** Distinct canonical first-deciding people, never current profiles or account aliases. */
export const COMPANY_RESPONSE_TIME_MIN_REFERRERS = 3;
export const COMPANY_RESPONSE_TIME_MATURED_HOURS = 72;
const HOUR_MS = 3_600_000;
const countSchema = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const positiveSafeIntegerSchema = countSchema.positive();
const requestIdSchema = z.union([
  positiveSafeIntegerSchema,
  z.string().max(16).regex(/^[0-9]+$/).transform(Number).pipe(positiveSafeIntegerSchema),
]);

/** Exactly one selector; normalize bounded decimal GET ids without general coercion. */
export const companyResponseTimeQuerySchema = z.union([
  z.strictObject({ companySlug: companySlugSchema }),
  z.strictObject({ requestId: requestIdSchema }),
]);
export type CompanyResponseTimeQuery = z.infer<typeof companyResponseTimeQuerySchema>;
export const companyResponseTimeAdminQuerySchema = z.strictObject({});
export type CompanyResponseTimeAdminQuery = z.infer<typeof companyResponseTimeAdminQuerySchema>;

const envelope = { version: z.literal(1), windowDays: z.literal(COMPANY_RESPONSE_TIME_WINDOW_DAYS) };
/** Company identity stays in the input; neither state carries counts, clocks or activity. */
export const companyResponseTimeResponseSchema = z.discriminatedUnion("state", [
  z.strictObject({ ...envelope, state: z.literal("insufficient") }),
  z.strictObject({ ...envelope, state: z.literal("shown"), medianHoursRoundedUp: positiveSafeIntegerSchema }),
]);
export type CompanyResponseTimeResponse = z.infer<typeof companyResponseTimeResponseSchema>;

const answeredSchema = z.strictObject({
  sampleSize: countSchema,
  medianHours: z.number().finite().nonnegative().max(Number.MAX_SAFE_INTEGER).nullable(),
}).refine(value => (value.sampleSize === 0) === (value.medianHours === null), {
  path: ["medianHours"], message: "Only an empty answered cohort has a null median",
});
const maturedSchema = z.strictObject({
  visibleRequests: countSchema,
  answeredWithin72Hours: countSchema,
  shareWithin72Hours: z.number().finite().min(0).max(1).nullable(),
}).superRefine((value, ctx) => {
  if (value.answeredWithin72Hours > value.visibleRequests) {
    ctx.addIssue({ code: "custom", path: ["answeredWithin72Hours"], message: "Answered requests cannot exceed visible requests" });
  }
  const share = value.visibleRequests === 0 ? null : value.answeredWithin72Hours / value.visibleRequests;
  if (value.shareWithin72Hours !== share) {
    ctx.addIssue({ code: "custom", path: ["shareWithin72Hours"], message: "Use the exact matured-cohort ratio, or null for no visible requests" });
  }
});

/** Private global answered cohort and a distinct visibility-matured denominator. */
export const companyResponseTimeAdminResponseSchema = z.strictObject({
  ...envelope,
  generatedAt: z.iso.datetime(),
  answered: answeredSchema,
  matured: maturedSchema,
  excluded: z.strictObject({ missingVisibility: countSchema, invalidClock: countSchema, unresolvedActor: countSchema }),
}).superRefine((value, ctx) => {
  const fastAnswers = value.matured.answeredWithin72Hours;
  if (fastAnswers > value.answered.sampleSize) {
    ctx.addIssue({ code: "custom", path: ["matured", "answeredWithin72Hours"], message: "Matured fast answers also belong to the global answered cohort" });
  }
  // More than half at <=72 h puts both central values (or the odd middle) there.
  if (fastAnswers > value.answered.sampleSize / 2 && value.answered.medianHours !== null &&
      value.answered.medianHours > COMPANY_RESPONSE_TIME_MATURED_HOURS) {
    ctx.addIssue({ code: "custom", path: ["answered", "medianHours"], message: "A majority of fast answers requires a median at most 72 hours" });
  }
});
export type CompanyResponseTimeAdminResponse = z.infer<typeof companyResponseTimeAdminResponseSchema>;

/** Finite nonnegative milliseconds within the safe range; an even median may be fractional. */
const medianMillisecondsSchema = z.number().finite().nonnegative().max(Number.MAX_SAFE_INTEGER);
/** Round a validated median duration upward to whole hours, with a minimum of one. */
export function roundCompanyResponseTimeHours(medianMs: number): number {
  return Math.max(1, Math.ceil(medianMillisecondsSchema.parse(medianMs) / HOUR_MS));
}

export type CompanyResponseTimeDuration = Readonly<{ value: number; unit: "hour" | "day" }>;
/** Validate coarse hours: below 48 use hours; otherwise round upward to whole days. */
export function companyResponseTimeDuration(medianHoursRoundedUp: number): CompanyResponseTimeDuration {
  const hours = positiveSafeIntegerSchema.parse(medianHoursRoundedUp);
  return hours < 48 ? { value: hours, unit: "hour" } : { value: Math.ceil(hours / 24), unit: "day" };
}

/** Format only the duration in the caller's locale; sentence copy belongs to i18n. */
export function formatCompanyResponseTimeDuration(medianHoursRoundedUp: number, locale: string): string {
  const { value, unit } = companyResponseTimeDuration(medianHoursRoundedUp);
  return new Intl.NumberFormat(locale, { style: "unit", unit, unitDisplay: "long", maximumFractionDigits: 0 }).format(value);
}
