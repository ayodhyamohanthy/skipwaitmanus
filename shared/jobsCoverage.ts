import { z } from "zod";
import { jobCatalogProviderSchema } from "./jobCatalog";
import { reachUtcDaySchema, reachUtcTimestampSchema } from "./reach";

/** Reusable provenance copy; these are stored-read measurements, never a claim to all global jobs. */
export const JOBS_COVERAGE_PROVENANCE = {
  catalog: "Open catalog jobs at listed companies with a verified source belonging to the same company.",
  freshness: "Freshness is judged against each source's own sweep interval - 50 minutes for the hourly boards, six hours for a per-org careers page read a posting at a time - not one global hour. A fresh match means read within its own interval and its current open-job count equals the count its last stored normalized read reported; a count mismatch means the catalog and that read disagree, not that the board is stale. A source between one and two intervals old is due and waiting its turn in the sweep, which is normal for most companies at any moment. Past two whole intervals it has missed a sweep it should have had, and that count is the only fault here. None of this proves every registered source or the employer's full careers site is complete, and normalization may omit malformed postings.",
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
    /** Read within its own sweep interval but the stored open rows disagree with the last read's count. */
    countMismatchCompanies: count,
    /** Past its own sweep interval and not read: the one fault. A company is never in both this and freshMatching. */
    dueNotSweptCompanies: count,
    oldestReadAt: reachUtcTimestampSchema.nullable(), newestReadAt: reachUtcTimestampSchema.nullable(),
    countries: z.array(countrySchema), jobsWithoutCountry: count, providers: z.array(providerSchema),
    failureHistory: z.literal("unavailable"),
  }).refine(value => {
    const covered = value.openJobs - value.jobsWithoutCountry;
    const countryTotal = value.countries.reduce((sum, row) => sum + row.openJobs, 0);
    const sourceTotal = value.providers.reduce((sum, row) => sum + row.sources, 0);
    const nonFailing = value.providers.reduce((sum, row) => sum + row.sources - row.currentlyFailingSources, 0);
    return value.freshMatchingCompanies <= value.readableCompanies && value.readableCompanies <= nonFailing
      && value.countMismatchCompanies <= value.readableCompanies && value.dueNotSweptCompanies <= value.readableCompanies
      && value.freshMatchingCompanies + value.countMismatchCompanies + value.dueNotSweptCompanies <= value.readableCompanies &&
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
