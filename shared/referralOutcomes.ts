import { z } from "zod";

/** Released by OUTCOME-tracking (D-426/D-497); rollback is false (routes 404, client renders nothing). */
export const REFERRAL_OUTCOMES_ENABLED = true;
const signedIdSchema = z.number().int().min(1).max(2147483647);
const revisionSchema = z.number().int().min(0).max(2147483647);
const operationIdSchema = z.string().uuid().regex(/^[a-f0-9-]{36}$/);
const utcTimestampSchema = z.string().regex(/^[1-9]\d{3}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
  .refine(value => Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value, "Use an exact UTC timestamp");
const utcDaySchema = z.string().length(10).regex(/^[1-9]\d{3}-\d{2}-\d{2}$/)
  .refine(value => utcTimestampSchema.safeParse(`${value}T00:00:00.000Z`).success, "Use a real UTC day");
export const referralOutcomeValueSchema = z.enum(["referred", "interview", "offer", "hired", "no_news"]);
const publicValueSchema = referralOutcomeValueSchema.exclude(["no_news"]);
const sharingFields = { shareWithPartner: z.boolean(), includeInCompanyCounts: z.boolean() };
type Sharing = { value: z.infer<typeof referralOutcomeValueSchema> | null; shareWithPartner: boolean; includeInCompanyCounts: boolean };
const validSharing = (value: Sharing) => (value.value !== null || (!value.shareWithPartner && !value.includeInCompanyCounts))
  && (value.value !== "no_news" || !value.includeInCompanyCounts);

export const referralOutcomeWriteSchema = z.strictObject({
  operationId: operationIdSchema, expectedRevision: revisionSchema,
  value: referralOutcomeValueSchema.nullable(), ...sharingFields,
}).refine(validSharing, "Removal clears sharing; no news cannot be public");
export type ReferralOutcomeWrite = z.infer<typeof referralOutcomeWriteSchema>;
export const referralOutcomeReportSchema = z.strictObject({
  value: referralOutcomeValueSchema, revision: signedIdSchema, updatedAt: utcTimestampSchema, ...sharingFields,
}).refine(validSharing, "No news cannot be public");
export type ReferralOutcomeReport = z.infer<typeof referralOutcomeReportSchema>;
export const sharedReferralOutcomeSchema = z.strictObject({ value: referralOutcomeValueSchema, updatedAt: utcTimestampSchema });
export type SharedReferralOutcome = z.infer<typeof sharedReferralOutcomeSchema>;
export const referralOutcomeStateSchema = z.strictObject({
  own: referralOutcomeReportSchema.nullable(), partner: sharedReferralOutcomeSchema.nullable(),
  revision: revisionSchema, canReport: z.boolean(),
}).refine(state => state.own === null || state.own.revision === state.revision, "Own revision must match state");
export type ReferralOutcomeState = z.infer<typeof referralOutcomeStateSchema>;
export const referralOutcomeWriteResultSchema = z.strictObject({
  report: referralOutcomeReportSchema.nullable(), revision: signedIdSchema, replayed: z.boolean(),
}).refine(result => result.report === null || result.report.revision === result.revision, "Report revision must match receipt");
export type ReferralOutcomeWriteResult = z.infer<typeof referralOutcomeWriteResultSchema>;
export const referralOutcomeErrorSchema = z.discriminatedUnion("error", [
  z.strictObject({ error: z.enum([
    "operation_conflict", "not_referred", "not_available", "invalid_input", "sign_in_required",
    "work_email_code_required", "temporarily_unavailable", "rate_limited",
  ]) }),
  z.strictObject({ error: z.literal("revision_conflict"), revision: revisionSchema }),
]);
export type ReferralOutcomeError = z.infer<typeof referralOutcomeErrorSchema>;
export const companyOutcomesSchema = z.strictObject({
  counts: z.array(z.strictObject({ value: publicValueSchema, count: signedIdSchema.min(3) })).max(4)
    .refine(rows => new Set(rows.map(row => row.value)).size === rows.length, "Use distinct outcome buckets"),
  asOf: utcDaySchema,
});
export type CompanyOutcomes = z.infer<typeof companyOutcomesSchema>;

/** Row shape only: foreign keys, locks, current authorization and replay are storage obligations. */
export const referralOutcomeRecordSchema = z.strictObject({
  id: signedIdSchema, requestId: signedIdSchema, acceptEventId: signedIdSchema,
  reporterPersonId: signedIdSchema, actorUserId: signedIdSchema, reporterRole: z.enum(["seeker", "referrer"]),
  operationId: operationIdSchema, bodyHash: z.string().length(64).regex(/^[a-f0-9]{64}$/),
  revision: signedIdSchema, value: referralOutcomeValueSchema.nullable(), ...sharingFields, createdAt: utcTimestampSchema,
}).refine(validSharing, "Invalid sharing on removal or no news")
  .refine(row => row.reporterRole === "seeker" || !row.includeInCompanyCounts, "Only seekers consent to company counts");
export type ReferralOutcomeRecord = z.infer<typeof referralOutcomeRecordSchema>;
const bindingSchema = z.strictObject({
  requestId: signedIdSchema, acceptEventId: signedIdSchema, reporterPersonId: signedIdSchema,
  actorUserId: signedIdSchema, reporterRole: z.enum(["seeker", "referrer"]), input: referralOutcomeWriteSchema,
}).refine(binding => binding.reporterRole === "seeker" || !binding.input.includeInCompanyCounts, "Only seekers consent to company counts");
export type ReferralOutcomeBinding = z.infer<typeof bindingSchema>;

/** UTF-8 bytes for server SHA-256, with explicit order; never a browser crypto or permission check. */
export function canonicalReferralOutcomeBody(input: ReferralOutcomeBinding): string {
  const b = bindingSchema.parse(input);
  return JSON.stringify({
    requestId: b.requestId, acceptEventId: b.acceptEventId, reporterPersonId: b.reporterPersonId,
    actorUserId: b.actorUserId, reporterRole: b.reporterRole, input: {
      operationId: b.input.operationId, expectedRevision: b.input.expectedRevision, value: b.input.value,
      shareWithPartner: b.input.shareWithPartner, includeInCompanyCounts: b.input.includeInCompanyCounts,
    },
  });
}

export const referralOutcomeParamsSchema = z.strictObject({
  id: z.string().regex(/^[1-9]\d*$/).transform(Number).pipe(signedIdSchema),
});
export const referralOutcomeQuerySchema = z.strictObject({});
const privateContextSchema = z.strictObject({
  requestId: signedIdSchema, acceptEventId: signedIdSchema, reporterPersonId: signedIdSchema,
  partnerPersonId: signedIdSchema, canReport: z.boolean(),
}).refine(value => value.reporterPersonId !== value.partnerPersonId, "Participants must be distinct");
export type ReferralOutcomeContext = z.infer<typeof privateContextSchema>;

/** A contradictory duplicate is unavailable, never an input-order-dependent disclosure. */
function assertConsistentIds<T extends { report: ReferralOutcomeRecord }>(rows: readonly T[]): void {
  const seen = new Map<number, string>();
  for (const row of rows) {
    const bytes = JSON.stringify(row);
    const prior = seen.get(row.report.id);
    if (prior !== undefined && prior !== bytes) throw new Error("outcome_projection_conflict");
    seen.set(row.report.id, bytes);
  }
}
function visibleReport(row: ReferralOutcomeRecord | undefined): ReferralOutcomeReport | null {
  if (!row || row.value === null) return null;
  return { value: row.value, revision: row.revision, updatedAt: row.createdAt,
    shareWithPartner: row.shareWithPartner, includeInCompanyCounts: row.includeInCompanyCounts };
}

/** Call only after current participant/epoch authorization; context is not an access grant. */
export function projectReferralOutcomes(records: readonly ReferralOutcomeRecord[], input: ReferralOutcomeContext): ReferralOutcomeState {
  const context = privateContextSchema.parse(input);
  const rows = z.array(referralOutcomeRecordSchema).parse(records);
  assertConsistentIds(rows.map(report => ({ report })));
  let own: ReferralOutcomeRecord | undefined;
  let partner: ReferralOutcomeRecord | undefined;
  for (const row of rows) {
    if (row.requestId !== context.requestId || row.acceptEventId !== context.acceptEventId) continue;
    if (row.reporterPersonId === context.reporterPersonId && (!own || row.id > own.id)) own = row;
    if (row.reporterPersonId === context.partnerPersonId && (!partner || row.id > partner.id)) partner = row;
  }
  return referralOutcomeStateSchema.parse({
    own: visibleReport(own), revision: own?.revision ?? 0, canReport: context.canReport,
    partner: partner?.shareWithPartner && partner.value !== null
      ? { value: partner.value, updatedAt: partner.createdAt } : null,
  });
}

/** Authoritative facts are refreshed by storage, including every exclusion in packet §3.4. */
export const companyOutcomeCandidateSchema = z.strictObject({
  report: referralOutcomeRecordSchema, companyId: signedIdSchema.nullable(),
  acceptedReferrerPersonId: signedIdSchema.nullable(), currentAcceptEventId: signedIdSchema.nullable(), eligible: z.boolean(),
});
export type CompanyOutcomeCandidate = z.infer<typeof companyOutcomeCandidateSchema>;
const companyContextSchema = z.strictObject({ companyId: signedIdSchema, asOf: utcDaySchema });
export type CompanyOutcomeContext = z.infer<typeof companyContextSchema>;

/** Latest records precede consent AND eligibility filtering, preventing resurrection across requests. */
export function projectCompanyOutcomes(candidates: readonly CompanyOutcomeCandidate[], input: CompanyOutcomeContext): CompanyOutcomes {
  const context = companyContextSchema.parse(input);
  const rows = z.array(companyOutcomeCandidateSchema).parse(candidates);
  assertConsistentIds(rows);
  const perRequest = new Map<string, CompanyOutcomeCandidate>();
  for (const row of rows) {
    if (row.companyId !== context.companyId || row.report.reporterRole !== "seeker") continue;
    const key = `${row.report.requestId}:${row.report.acceptEventId}:${row.report.reporterPersonId}`;
    const prior = perRequest.get(key);
    if (!prior || row.report.id > prior.report.id) perRequest.set(key, row);
  }
  const perSeeker = new Map<number, CompanyOutcomeCandidate>();
  for (const row of Array.from(perRequest.values())) {
    const prior = perSeeker.get(row.report.reporterPersonId);
    if (!prior || row.report.id > prior.report.id) perSeeker.set(row.report.reporterPersonId, row);
  }
  const buckets = publicValueSchema.options.map(value => ({ value, seekers: new Set<number>(), referrers: new Set<number>() }));
  for (const row of Array.from(perSeeker.values())) {
    const report = row.report;
    if (!row.eligible || report.acceptEventId !== row.currentAcceptEventId || row.acceptedReferrerPersonId === null
      || report.reporterPersonId === row.acceptedReferrerPersonId || !report.includeInCompanyCounts) continue;
    const bucket = buckets.find(candidate => candidate.value === report.value);
    if (bucket) {
      bucket.seekers.add(report.reporterPersonId);
      bucket.referrers.add(row.acceptedReferrerPersonId);
    }
  }
  return companyOutcomesSchema.parse({
    counts: buckets.filter(bucket => bucket.seekers.size >= 3 && bucket.referrers.size >= 3)
      .map(bucket => ({ value: bucket.value, count: bucket.seekers.size })),
    asOf: context.asOf,
  });
}
