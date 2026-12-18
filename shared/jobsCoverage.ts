import { z } from "zod";
import { jobCatalogProviderSchema } from "./jobCatalog";
import { reachUtcDaySchema, reachUtcTimestampSchema } from "./reach";

/** Reusable provenance copy; these are stored-read measurements, never a claim to all global jobs. */
export const JOBS_COVERAGE_PROVENANCE = {
  catalog: "Open catalog jobs at listed companies with a verified source belonging to the same company.",
  freshness: "A company matches when any verified source was successfully read within one hour and its current open-job count agrees with its last stored normalized read. This does not prove every registered source or the employer's full careers site is complete; normalization may omit malformed postings.",
  countries: "Countries resolved from job locations, with each job counted once per country. Multi-country jobs can appear in several countries; unresolved locations have no country guess.",
  reach: "Up to 1,000 most-searched companies in the previous full UTC week, merging current directory aliases before ranking. Companies outside the readable catalog stay in the denominator.",
  failures: "Currently failing registered sources by provider. Historical read attempts and failure rates are unavailable.",
};

const count = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const label = z.string().trim().min(1).max(160).regex(/^[^\u0000-\u001f\u007f-\u009f]+$/);
const DAY_MS = 86_400_000;
const ordered = (keys: string[]) => keys.every((key, index) => index === 0 || key > (keys[index - 1] ?? key));
const windowSchema = z.strictObject({
  weekStart: reachUtcDaySchema,
  weekEndExclusive: reachUtcTimestampSchema,
}).refine(value => {
  const start = Date.parse(`${value.weekStart}T00:00:00.000Z`);
  return new Date(start).getUTCDay() === 1 && Date.parse(value.weekEndExclusive) === start + 7 * DAY_MS;
}, "Use one full Monday-to-Monday UTC week");

const countrySchema = z.strictObject({ code: z.string().regex(/^[A-Z]{2}$/), name: label, openJobs: count.min(1) });
const providerSchema = z.strictObject({
  provider: jobCatalogProviderSchema, sources: count.min(1), currentlyFailingSources: count,
}).refine(value => value.currentlyFailingSources <= value.sources, "Failures are a subset of registered sources");
const catalogSchema = z.discriminatedUnion("state", [
  z.strictObject({ state: z.literal("unavailable") }),
  z.strictObject({
    state: z.literal("ok"), openJobs: count, readableCompanies: count,
    /** ANY qualifying source agrees with its stored normalized read, not all sources/full employer-site equality. */
    freshMatchingCompanies: count,
    oldestReadAt: reachUtcTimestampSchema.nullable(), newestReadAt: reachUtcTimestampSchema.nullable(),
    countries: z.array(countrySchema), jobsWithoutCountry: count, providers: z.array(providerSchema),
    failureHistory: z.literal("unavailable"),
  }).refine(value => {
    const covered = value.openJobs - value.jobsWithoutCountry;
    const countryTotal = value.countries.reduce((sum, row) => sum + row.openJobs, 0);
    const sourceTotal = value.providers.reduce((sum, row) => sum + row.sources, 0);
    const nonFailing = value.providers.reduce((sum, row) => sum + row.sources - row.currentlyFailingSources, 0);
    return value.freshMatchingCompanies <= value.readableCompanies && value.readableCompanies <= nonFailing &&
      Number.isSafeInteger(sourceTotal) && value.jobsWithoutCountry <= value.openJobs &&
      Number.isSafeInteger(countryTotal) && countryTotal >= covered && value.countries.every(row => row.openJobs <= covered) &&
      ordered(value.countries.map(row => row.code)) && ordered(value.providers.map(row => row.provider)) &&
      (value.openJobs === 0 || sourceTotal > 0) && (value.readableCompanies === 0
        ? value.oldestReadAt === null && value.newestReadAt === null
        : value.oldestReadAt !== null && value.newestReadAt !== null && value.oldestReadAt <= value.newestReadAt);
  }, "Catalog subsets, unique sorted groups and read evidence must agree"),
]);
const topSearchedSchema = z.discriminatedUnion("state", [
  z.strictObject({ state: z.literal("disabled") }), z.strictObject({ state: z.literal("unavailable") }),
  z.strictObject({ state: z.literal("collecting") }), z.strictObject({ state: z.literal("empty") }),
  z.strictObject({ state: z.literal("ok"), sampleSize: count.min(1).max(1000), matchingCompanies: count, share: z.number().min(0).max(1) })
    .refine(value => value.matchingCompanies <= value.sampleSize && value.share === value.matchingCompanies / value.sampleSize,
      "Use the actual cohort size and exact matching-company share"),
]);

/** Aggregate-only administrator/email contract: no company, search, identity or private record fields. */
export const jobsCoverageReportSchema = z.strictObject({
  version: z.literal(1), generatedAt: reachUtcTimestampSchema, window: windowSchema,
  catalog: catalogSchema, topSearched: topSearchedSchema,
}).refine(value => (value.catalog.state !== "ok" || value.catalog.newestReadAt === null || value.catalog.newestReadAt <= value.generatedAt) &&
  (value.topSearched.state !== "ok" || (value.catalog.state === "ok" && value.topSearched.matchingCompanies <= value.catalog.freshMatchingCompanies)),
"A completed-week cohort and its matching subset require current catalog evidence");
export type JobsCoverageReport = z.infer<typeof jobsCoverageReportSchema>;
