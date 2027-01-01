// Job catalog contracts (D-174-job-catalog, packet
// docs/plans/D-193-journey-foundations.md section 5.5). Shared between the
// server and tests. JOB_CATALOG_ENABLED is on below (D-174-job-catalog; false is
// the one-line rollback). While the switch is off the
// jobs route answers completeness "unavailable" and the sync job does
// nothing.

import { z } from "zod";

/** Launch switch, on: shared/jobCatalog.ts:11, JOB_CATALOG_ENABLED = true (false is the one-line rollback). */
export const JOB_CATALOG_ENABLED = true;

export const JOB_CATALOG_PAGE_SIZE = 50;

/** Maximum places one catalog job carries in the public results contract (jobsResultsJobSchema, D-761). */
export const JOB_CATALOG_MAX_LOCATIONS = 20;

/**
 * A job's places capped to the public contract maximum (D-761). The board's order is kept and the first places
 * win, so a stored row can never carry more places than the results contract accepts.
 */
export function clampCatalogLocations(locations: readonly string[]): string[] {
  return locations.slice(0, JOB_CATALOG_MAX_LOCATIONS);
}

/** Catalog providers supported by the existing, D-465 and D-452 (4) JobTech source readers. */
export const jobCatalogProviderSchema = z.enum([
  "greenhouse",
  "ashby",
  "lever",
  "workable",
  "personio",
  "teamtailor",
  "recruitee",
  // D-1033 (owner, 21 Dec 2026): admitted per tenant, never as a blanket provider - see sourceAdmission.
  "successfactors",
  // SEARCH-jobs-workday (issue #4521): admitted per host+site, never as a blanket provider - see sourceAdmission.
  "workday",
  "jobtech",
  // JOBS-careers-page (owner, 22 Dec 2026): a company's own careers site, read through the same own-domain
  // JobPosting interface that is already admitted as "schema" - the token is the company host.
  "careers_page",
  // JOBS-smartrecruiters (D-1095, owner, 22 Dec 2026): a public, keyless postings API; the token is the
  // company identifier SmartRecruiters uses in its own URLs.
  "smartrecruiters",
  // JOBS-phenom (D-1126, owner, 23 Dec 2026): the career site's own widget endpoint, POST <host>/widgets. The token
  // is the employer's career-site host, admitted per host and never as a blanket provider - see sourceAdmission.
  "phenom",
  // JOBS-sitemap (owner, 22 Dec 2026): a career site whose own JSON endpoint sits on a robots-disallowed path but
  // which publishes its postings in /sitemap.xml; the token is the host. Admitted per host - see sourceAdmission.
  "sitemap",
  // JOBS-radancy (owner, 22 Dec 2026): a Radancy career site - search page pagination, postings on /en/job/ paths -
  // admitted per host; the token is the host. See sourceAdmission.
  "radancy",
]);
export type JobCatalogProvider = z.infer<typeof jobCatalogProviderSchema>;

/**
 * OPS-dead-source-status (owner, 25 Dec 2026): `dead` is a status a person sets, and it is in this enum because this
 * enum is the shape the PUBLIC response serialises, not only the shape the store writes. It was added to the row, the
 * admin route and the migration and left out here, so every company whose board was marked dead answered
 * `GET /api/companies/:slug/jobs` with a 500 - the response failed its own parse after a successful read.
 *
 * An enum that can be written but not served is a trap: when a status value is added, check every schema that
 * serialises it (the row, the admin route, this response, and the coverage reads in server/jobsCoverage*), not just
 * the ones that store it.
 */
export const jobSourceStatusSchema = z.enum(["verified", "unverified", "failing", "dead"]);
export type JobSourceStatus = z.infer<typeof jobSourceStatusSchema>;

/**
 * JOBS-unread-state (owner, 31 Dec 2026): the state a company page serves for a source. It is the stored status
 * except that a verified row with no successful read for twelve hours is served as `stale`
 * (server/jobSources/sourceReadState.ts): a throttle, a refusal and a pass that never reached the board all leave the
 * column `verified`, so the column alone cannot say "we looked recently". A superset of the stored statuses, so every
 * payload that validated before still validates.
 */
export const jobSourceReadStateSchema = z.enum(["verified", "stale", "unverified", "failing", "dead"]);
export type JobSourceReadState = z.infer<typeof jobSourceReadStateSchema>;

export const workModeSchema = z.enum(["onsite", "hybrid", "remote", "unknown"]);
export type WorkMode = z.infer<typeof workModeSchema>;

/**
 * What "complete" means here, because it was read wrong once and a field name is not a definition.
 *
 * JOBS-accumulate (owner, 24 Dec 2026): "complete" answers the question a reader is asking - has this board ever been
 * read in full - not "did the last pass happen to finish". A board read whole once keeps saying "complete" while a
 * later pass runs, and `boardCoverage.resumesAt` carries where that pass has reached, so the two facts stay separate
 * instead of the label alternating every time a walk restarts. `boardReadWholeEver` in server/jobSources/boardCursor.ts
 * is the function that decides it.
 *
 * It is deliberately NOT a statement about the last pass, and it is not a claim about a company's openings as a whole:
 * a verified board that has been read whole says "complete" even when the provider's own board holds more than its
 * published count admits (Workday caps its `total` at 2000), and the page's own copy still says the list covers this
 * source only. "partial" means a pass is in flight and no pass has ever landed; "unavailable" means there is no source
 * to read. A cursor in the response (`nextCursor`) is the public route paginating the rows it has, not a partial read.
 */
export const catalogCompletenessSchema = z.enum(["complete", "partial", "unavailable"]);
export type CatalogCompleteness = z.infer<typeof catalogCompletenessSchema>;

/** Job level 1-10 per packet section 4.3 (assignJobLevel). */
export const jobLevelSchema = z.number().int().min(1).max(10);
export type JobLevel = z.infer<typeof jobLevelSchema>;

/** A company's registered job board source. Verification is a human step. */
export const companyJobSourceSchema = z
  .object({
    companyId: z.number().int().positive(),
    provider: jobCatalogProviderSchema,
    boardToken: z.string().min(1).max(120),
    evidenceUrl: z.string().url(),
    status: jobSourceReadStateSchema,
    /** JOBS-unread-state (owner, 31 Dec 2026): the row's own status, present only when `status` differs from it - i.e.
     *  on a stale row, where the column still says verified and the page must not. Absent everywhere else, so every
     *  payload an older client already reads is byte-identical. */
    storedStatus: jobSourceStatusSchema.optional(),
    /** How long since this row's last successful read, in milliseconds; null when it has never carried one. Served
     *  beside a stale state so the page can say how long rather than only that it is old. */
    unreadForMs: z.number().int().nonnegative().nullable().optional(),
    /** JOBS-refused-beats-allowlist (owner, 27 Dec 2026): true when the stored row's host is on
     *  REFUSED_CAREER_HOSTS. The row keeps its stored status - a refusal is not a status the sweep writes - and the
     *  page serves no postings from it. Absent on every admitted source, so an older client reads exactly what it did. */
    refused: z.boolean().optional(),
  })
  .strict();
export type CompanyJobSource = z.infer<typeof companyJobSourceSchema>;

/** One catalog job row as served by the API. `id` is the stable catalogJobs
 *  handle D-174-ask-from-job takes as `catalogJobId` (D-193 §5.8). */
export const catalogJobSchema = z
  .object({
    id: z.number().int().positive(),
    companyId: z.number().int().positive(),
    sourceId: z.number().int().positive(),
    externalId: z.string().min(1).max(190),
    title: z.string().min(1).max(300),
    rawLocation: z.string().max(300).nullable(),
    locations: z.array(z.string().min(1).max(120)),
    workMode: workModeSchema,
    department: z.string().max(200).nullable(),
    jobFunction: z.string().max(60).nullable(),
    level: jobLevelSchema,
    applyUrl: z.string().url(),
    snippet: z.string().max(400),
    publishedAt: z.string().datetime().nullable(),
    /**
     * SEO-job-posting-required-fields (owner, 24 Dec 2026): when the sweep last saw this posting still on
     * its board. Optional and additive, so an older recorded response still parses. JOBS-full-read (25 Dec 2026):
     * the job page derives `validThrough` from `lastFullReadAt` (jobsResultsJobSchema), never from this timestamp,
     * which a 304 moves.
     */
    lastSeenAt: z.string().datetime().nullable().optional(),
  })
  .strict();
export type CatalogJob = z.infer<typeof catalogJobSchema>;

/** Facet counts for the filters the jobs route supports. */
export const catalogFacetsSchema = z
  .object({
    locations: z.record(z.string(), z.number().int().nonnegative()),
    levels: z.record(z.string(), z.number().int().nonnegative()),
    functions: z.record(z.string(), z.number().int().nonnegative()),
  })
  .strict();
export type CatalogFacets = z.infer<typeof catalogFacetsSchema>;

/** Output of GET /api/companies/:slug/jobs. source is null when unverified;
 *  completeness carries the honesty rules (D-175): an unverified source is
 *  never "complete". */
export const companyJobsResponseSchema = z
  .object({
    jobs: z.array(catalogJobSchema).max(JOB_CATALOG_PAGE_SIZE),
    nextCursor: z.string().nullable().optional(),
    /** D-872: present only when the caller sent `cursor`; the number of open jobs matching the same filters. */
    total: z.number().int().nonnegative().optional(),
    facets: catalogFacetsSchema,
    source: companyJobSourceSchema.nullable(),
    syncedAt: z.string().datetime().nullable(),
    completeness: catalogCompletenessSchema,
    /** JOBS-workday-count-unobservable (owner, 26 Dec 2026, D-1283): our reader stops a pass at its own posting cap
     *  (`WORKDAY_TOTAL_CAP` = 2000), so a board of exactly 2,000 cannot be told from a truncated one. Present as
     *  `"cap"` when the last pass over this source ended at that cap, absent when it was read whole. Additive and
     *  opt-in like `total`: the number in `total`/the jobs list stays what the catalog holds, and this field only
     *  says whether that number is the board's size or our boundary. */
    passEndedAt: z.literal("cap").optional(),
    /** JOBS-accumulate (owner, 23 Dec 2026): a board the sweep has only partly read says how much of it this page
     *  holds, so "partial" is a number a seeker can read rather than a shrug. `published` is the open postings the page
     *  has for the company now; `resumesAt` is the offset the next sweep continues from. Absent on a whole read, and
     *  it never claims a board total: Workday caps its own `total` at 2000, so a fraction out of it would be a lie. */
    boardCoverage: z
      .object({ published: z.number().int().nonnegative(), resumesAt: z.number().int().positive() })
      .strict()
      .optional(),
    /** D-753: the place the server applied for a `preferLocation` request, and how many other matching places exist. */
    preferredLocation: z.object({ place: z.string().min(1).nullable(), others: z.number().int().nonnegative() }).strict().optional(),
  })
  .strict();
export type CompanyJobsResponse = z.infer<typeof companyJobsResponseSchema>;
