import { z } from "zod";
import { companySlugSchema, discoveredCompanySchema, reachWitnessSchema } from "./companies";
import { reachInviteWeeklyReportSchema, type ReachInviteWeeklyReport } from "./reachInvites";

/** Collection, discovered proof emission and the admin panel release together. */
export const REACH_TELEMETRY_ENABLED = false;
export const REACH_ACTION_MAX_AGE_MS = 10 * 60_000;
export const REACH_ACTION_FUTURE_SKEW_MS = 30_000;
export const REACH_WITNESS_TTL_MS = 60 * 60_000;
export const REACH_WITNESS_PURPOSE = "reach/company-resolution";
export const REACH_SEARCHER_RETENTION_DAYS = 8;
export const REACH_COUNT_RETENTION_DAYS = 90;
export const REACH_RETENTION_BATCH_SIZE = 500;
export const REACH_RETENTION_MAX_BATCHES = 20;
export const REACH_OUTREACH_LIMIT = 25;
const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;
const digestSchema = z.string().regex(/^[a-f0-9]{64}$/);
const actionIdSchema = z.string().uuid().regex(/^[a-f0-9-]{36}$/);
const countSchema = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const ratioSchema = z.number().min(0).max(1).nullable();
const domainSchema = discoveredCompanySchema.shape.domain;
const canonicalDomainSchema = z.string().refine(value => {
  const parsed = domainSchema.safeParse(value);
  return parsed.success && parsed.data === value;
}, "Use a canonical official domain");

export const reachUtcTimestampSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
  .refine(value => Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value, "Use an exact UTC timestamp");
export const reachUtcDaySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine(value => reachUtcTimestampSchema.safeParse(`${value}T00:00:00.000Z`).success, "Use a real UTC day");
const dayTime = (day: string) => Date.parse(`${day}T00:00:00.000Z`);
const mondaySchema = reachUtcDaySchema.refine(day => new Date(dayTime(day)).getUTCDay() === 1, "Use a UTC Monday");
function clockTime(now: Date): number {
  const time = now.getTime();
  if (!Number.isFinite(time)) throw new Error("Reach requires a valid application clock");
  return time;
}

/** Canonical ASCII binary persistence key, not a display name or a pasted URL. */
export const reachCompanyKeySchema = z.string().max(266).refine(key => {
  if (key.startsWith("directory:")) return companySlugSchema.safeParse(key.slice(10)).success;
  if (key.startsWith("discovered:")) return canonicalDomainSchema.safeParse(key.slice(11)).success;
  return false;
}, "Use a canonical company key");
export const reachCompanyReferenceSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("directory"), slug: companySlugSchema }),
  z.strictObject({ kind: z.literal("discovered"), domain: domainSchema, witness: reachWitnessSchema }),
]);
export const reachResolutionInputSchema = z.strictObject({
  version: z.literal(1), actionId: actionIdSchema, actionAt: reachUtcTimestampSchema,
  company: reachCompanyReferenceSchema, distinctAllowed: z.boolean(),
});
export type ReachResolutionInput = z.infer<typeof reachResolutionInputSchema>;
/** Apply on every admission/retry, before looking up or inserting a receipt. */
export function reachResolutionInputSchemaAt(now: Date) {
  const time = clockTime(now);
  return reachResolutionInputSchema.refine(value => {
    const age = time - Date.parse(value.actionAt);
    return age >= -REACH_ACTION_FUTURE_SKEW_MS && age <= REACH_ACTION_MAX_AGE_MS;
  }, { message: "Resolution action is outside its admission window", path: ["actionAt"] });
}
export const reachResolutionResponseSchema = z.strictObject({ ok: z.literal(true) });
export const reachWitnessPayloadSchema = z.strictObject({
  version: z.literal(1), purpose: z.literal(REACH_WITNESS_PURPOSE),
  domain: canonicalDomainSchema, expiresAt: reachUtcTimestampSchema,
});
export type ReachWitnessPayload = z.infer<typeof reachWitnessPayloadSchema>;
/** Shape/lifetime only: the backend must also authenticate the HMAC and exact picked domain. */
export function reachWitnessPayloadSchemaAt(now: Date) {
  const time = clockTime(now);
  return reachWitnessPayloadSchema.refine(value => {
    const remaining = Date.parse(value.expiresAt) - time;
    return remaining > 0 && remaining <= REACH_WITNESS_TTL_MS;
  }, { message: "Discovery proof is expired or outside its lifetime", path: ["expiresAt"] });
}
export const reachEvidenceSchema = z.enum(["reachable", "present_unavailable", "none", "unknown"]);
export type ReachEvidence = z.infer<typeof reachEvidenceSchema>;
const counterFields = {
  resolvedSearches: countSchema, reachableSearches: countSchema,
  presentUnavailableSearches: countSchema, noReferrerSearches: countSchema, unknownSearches: countSchema,
};
export const reachCountsSchema = z.strictObject(counterFields);
type ReachCounts = z.infer<typeof reachCountsSchema>;
function countsMatch(value: ReachCounts): boolean {
  const sum = value.reachableSearches + value.presentUnavailableSearches + value.noReferrerSearches + value.unknownSearches;
  return Number.isSafeInteger(sum) && value.resolvedSearches === sum;
}

/** Dedicated persistence rows; no actor foreign key, arbitrary metadata or raw query field. */
export const reachCompanyDaySchema = z.strictObject({
  dayUtc: reachUtcDaySchema, companyKey: reachCompanyKeySchema, ...counterFields,
}).refine(countsMatch, "Evidence categories must sum exactly to resolved searches");
export type ReachCompanyDay = z.infer<typeof reachCompanyDaySchema>;
export const reachResolutionReceiptSchema = z.strictObject({
  actionId: actionIdSchema, dayUtc: reachUtcDaySchema, companyKey: reachCompanyKeySchema,
  evidence: reachEvidenceSchema, expiresAt: reachUtcTimestampSchema,
}).refine(row => {
  const actionTime = Date.parse(row.expiresAt) - REACH_ACTION_MAX_AGE_MS;
  const start = dayTime(row.dayUtc);
  return actionTime >= start && actionTime < start + DAY_MS;
}, "Receipt expiry must belong to its original action day");
export type ReachResolutionReceipt = z.infer<typeof reachResolutionReceiptSchema>;
export const reachDailySearcherSchema = z.strictObject({
  dayUtc: reachUtcDaySchema, companyKey: reachCompanyKeySchema, searcherHash: digestSchema, hashKeyEpoch: digestSchema,
});
export type ReachDailySearcher = z.infer<typeof reachDailySearcherSchema>;
export const reachCollectionDaySchema = z.strictObject({
  dayUtc: reachUtcDaySchema, hashKeyEpoch: digestSchema.nullable(),
  distinctState: z.enum(["ok", "unavailable"]), startedAt: reachUtcTimestampSchema,
}).refine(row => row.startedAt.slice(0, 10) === row.dayUtc, "Collection start must belong to its UTC day");
export type ReachCollectionDay = z.infer<typeof reachCollectionDaySchema>;

export const reachReportQuerySchema = z.strictObject({ weekStart: mondaySchema.optional() });
export function reachReportQuerySchemaAt(now: Date) {
  const time = clockTime(now);
  const today = Math.floor(time / DAY_MS) * DAY_MS;
  return reachReportQuerySchema.refine(value => value.weekStart === undefined || (
    dayTime(value.weekStart) <= time && dayTime(value.weekStart) >= today - REACH_COUNT_RETENTION_DAYS * DAY_MS
  ), { message: "Choose a retained UTC week", path: ["weekStart"] });
}
export const reachOutreachCompanySchema = z.strictObject({
  companyKey: reachCompanyKeySchema, companyName: z.string().trim().min(1).max(160),
  companySlug: companySlugSchema.nullable(), domain: canonicalDomainSchema.nullable(),
  resolvedSearches: countSchema, noReferrerSearches: countSchema,
}).refine(row => row.resolvedSearches > 0 && row.noReferrerSearches <= row.resolvedSearches && (
  row.companyKey.startsWith("directory:") ? row.companyKey === `directory:${row.companySlug}` :
    row.companySlug === null && row.companyKey === `discovered:${row.domain}`
), "Outreach identity and subset counts must match their canonical group");
export type ReachOutreachCompany = z.infer<typeof reachOutreachCompanySchema>;
export const reachReportSchema = z.strictObject({
  version: z.literal(1), generatedAt: reachUtcTimestampSchema, weekStart: mondaySchema,
  weekEndExclusive: reachUtcTimestampSchema, collectionStartedAt: reachUtcTimestampSchema.nullable(),
  ...counterFields, reach: ratioSchema, reachLowerBound: ratioSchema, reachUpperBound: ratioSchema,
  dailySignedInSearchers: z.array(z.strictObject({ dayUtc: reachUtcDaySchema, count: countSchema.nullable() })).max(7),
  outreachState: z.enum(["ok", "unavailable"]),
  topCompaniesWithoutReferrers: z.array(reachOutreachCompanySchema).max(REACH_OUTREACH_LIMIT),
  /** D-450 (5) additive weekly invitation arrivals; absent from older stored fixtures, always placed by the route. */
  invitationArrivals: reachInviteWeeklyReportSchema.optional(),
}).superRefine((value, ctx) => {
  const fail = (path: string, message: string) => ctx.addIssue({ code: "custom", path: [path], message });
  if (!countsMatch(value)) fail("resolvedSearches", "Evidence categories must sum exactly to resolved searches");
  const generated = Date.parse(value.generatedAt);
  const start = dayTime(value.weekStart);
  const end = Date.parse(value.weekEndExclusive);
  if (start > generated || end !== Math.min(start + WEEK_MS, generated)) fail("weekEndExclusive", "Use the exact half-open UTC week, ending at generation time when current");
  if (value.collectionStartedAt === null ? value.resolvedSearches !== 0 : Date.parse(value.collectionStartedAt) > generated) {
    fail("collectionStartedAt", "Counts require an actual collection start, never a future baseline");
  }
  const lower = value.resolvedSearches === 0 ? null : value.reachableSearches / value.resolvedSearches;
  const upper = value.resolvedSearches === 0 ? null : (value.reachableSearches + value.unknownSearches) / value.resolvedSearches;
  if (value.reachLowerBound !== lower || value.reachUpperBound !== upper || value.reach !== (value.unknownSearches > 0 ? null : lower)) {
    fail("reach", "Reach and uncertainty bounds must follow the exact integer counts");
  }
  let previousDay = "";
  let distinctTotal = 0;
  for (const day of value.dailySignedInSearchers) {
    const time = dayTime(day.dayUtc);
    if (time < start || time >= end || day.dayUtc <= previousDay) fail("dailySignedInSearchers", "List unique UTC days in order inside the reported interval");
    if (day.count !== null) {
      distinctTotal += day.count;
      if (value.collectionStartedAt === null || day.dayUtc < value.collectionStartedAt.slice(0, 10) ||
          time < Math.floor(generated / DAY_MS) * DAY_MS - REACH_SEARCHER_RETENTION_DAYS * DAY_MS) {
        fail("dailySignedInSearchers", "Uncollected or unretained days have unavailable distinct counts");
      }
    }
    previousDay = day.dayUtc;
  }
  if (!Number.isSafeInteger(distinctTotal) || distinctTotal > value.resolvedSearches) fail("dailySignedInSearchers", "Distinct searchers cannot exceed recorded resolutions");
  if (value.outreachState === "unavailable" && value.topCompaniesWithoutReferrers.length !== 0) fail("topCompaniesWithoutReferrers", "Unavailable outreach has no purported results");
  let outreachTotal = 0;
  const seen = new Set<string>();
  let previous: ReachOutreachCompany | undefined;
  for (const company of value.topCompaniesWithoutReferrers) {
    outreachTotal += company.resolvedSearches;
    if (seen.has(company.companyKey) || (previous !== undefined && (
      company.resolvedSearches > previous.resolvedSearches ||
      (company.resolvedSearches === previous.resolvedSearches && company.companyKey < previous.companyKey)
    ))) fail("topCompaniesWithoutReferrers", "Outreach groups must be unique and ranked by count then canonical key");
    seen.add(company.companyKey);
    previous = company;
  }
  if (!Number.isSafeInteger(outreachTotal) || outreachTotal > value.resolvedSearches) fail("topCompaniesWithoutReferrers", "Outreach groups cannot exceed all recorded resolutions");
  if (value.invitationArrivals !== undefined && (value.invitationArrivals.weekStart !== value.weekStart ||
      value.invitationArrivals.weekEndExclusive !== value.weekEndExclusive)) {
    fail("invitationArrivals", "Invitation arrivals must describe the same reported week");
  }
});
export type ReachReport = z.infer<typeof reachReportSchema>;
export type ReachReportInvitationArrivals = ReachInviteWeeklyReport;
