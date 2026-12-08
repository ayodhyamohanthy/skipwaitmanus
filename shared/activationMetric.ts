import { z } from "zod";

export const ACTIVATION_WEEK_MS = 7 * 86_400_000;
export const ACTIVATION_EXPORT_MAX_EVENTS = 100_000;
const count = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const source = z.enum(["consented_export", "sandbox"]);
const opaqueKey = z.string().min(1).max(96).regex(/^[a-zA-Z0-9_-]+$/);
export const activationUtcTimestampSchema = z.string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
  .refine(value => Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value, "Use an exact UTC timestamp");

/** Private, transient export only. Never log these rows or put them in a report. */
export const activationMetricEventSchema = z.strictObject({
  eventId: opaqueKey, subjectKey: opaqueKey,
  audience: z.enum(["seeker", "referrer"]),
  kind: z.enum(["first_visit", "request_sent", "referrer_decision"]),
  occurredAt: activationUtcTimestampSchema,
  analyticsConsent: z.boolean(),
  population: z.enum(["external", "operator", "sandbox"]),
}).refine(row => row.kind === "first_visit" || (
  row.audience === "seeker" ? row.kind === "request_sent" : row.kind === "referrer_decision"
), "The activation action must match its audience");
export type ActivationMetricEvent = z.infer<typeof activationMetricEventSchema>;

/** Complete history is required to distinguish a first action from a repeat. */
export const activationMetricExportSchema = z.strictObject({
  version: z.literal(1), source, history: z.enum(["complete", "partial"]),
  observedThrough: activationUtcTimestampSchema,
  events: z.array(activationMetricEventSchema).max(ACTIVATION_EXPORT_MAX_EVENTS),
}).refine(value => value.events.every(event => event.occurredAt <= value.observedThrough), "Events cannot follow the export watermark");
export type ActivationMetricExport = z.infer<typeof activationMetricExportSchema>;

export const activationMetricCohortSchema = z.strictObject({
  visitors: count, activatedVisitors: count,
  activationRate: z.number().min(0).max(1).nullable(),
  medianTimeToActivationMs: z.number().min(0).max(Number.MAX_SAFE_INTEGER).nullable(),
}).refine(value => value.activatedVisitors <= value.visitors &&
  value.activationRate === (value.visitors === 0 ? null : value.activatedVisitors / value.visitors) &&
  (value.activatedVisitors === 0 ? value.medianTimeToActivationMs === null : value.medianTimeToActivationMs !== null),
"Rates and medians must follow the exact cohort counts");
export type ActivationMetricCohort = z.infer<typeof activationMetricCohortSchema>;

export const activationMetricUnavailableReasonSchema = z.enum([
  "source_unavailable", "invalid_source", "incomplete_history", "incomplete_window",
]);
export type ActivationMetricUnavailableReason = z.infer<typeof activationMetricUnavailableReasonSchema>;

/** Aggregate output has no identities, raw events, per-person times or arbitrary metadata. */
export const activationMetricReportSchema = z.strictObject({
  version: z.literal(1), source: source.nullable(),
  history: z.enum(["complete", "partial", "unavailable"]),
  generatedAt: activationUtcTimestampSchema,
  weekStart: activationUtcTimestampSchema,
  weekEndExclusive: activationUtcTimestampSchema,
  status: z.enum(["ok", "unavailable"]), reason: activationMetricUnavailableReasonSchema.nullable(),
  seeker: activationMetricCohortSchema.nullable(), referrer: activationMetricCohortSchema.nullable(),
}).superRefine((value, ctx) => {
  const start = new Date(value.weekStart);
  const end = Date.parse(value.weekEndExclusive);
  if (start.getUTCDay() !== 1 || start.getUTCHours() !== 0 || start.getUTCMinutes() !== 0 ||
      start.getUTCSeconds() !== 0 || start.getUTCMilliseconds() !== 0 ||
      end - start.getTime() !== ACTIVATION_WEEK_MS || end > Date.parse(value.generatedAt)) {
    ctx.addIssue({ code: "custom", message: "Report one completed Monday-to-Monday UTC week", path: ["weekStart"] });
  }
  const valid = value.status === "ok"
    ? value.history === "complete" && value.reason === null && value.source !== null && value.seeker !== null && value.referrer !== null
    : value.reason !== null && value.seeker === null && value.referrer === null && (
      value.reason === "incomplete_history" ? value.history === "partial" && value.source !== null
        : value.reason === "incomplete_window" ? value.history === "complete" && value.source !== null
          : value.history === "unavailable"
    );
  if (!valid) ctx.addIssue({ code: "custom", message: "Unavailable evidence must not look like measured zeros", path: ["status"] });
});
export type ActivationMetricReport = z.infer<typeof activationMetricReportSchema>;

export interface ActivationMetricWeek {
  generatedAt: string;
  weekStart: string;
  weekEndExclusive: string;
}

export function activationCompletedWeek(now: Date): ActivationMetricWeek {
  const generatedAt = activationUtcTimestampSchema.parse(now.toISOString());
  const monday = new Date(generatedAt);
  monday.setUTCHours(0, 0, 0, 0);
  monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay() + 6) % 7);
  return {
    generatedAt, weekStart: new Date(monday.getTime() - ACTIVATION_WEEK_MS).toISOString(),
    weekEndExclusive: monday.toISOString(),
  };
}
