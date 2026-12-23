// SEARCH-universal (D-394): one search box takes a job title, a job link, a
// company name or a company website and answers with careers job links,
// (each job's applyUrl, the original posting), referrer presence and "Ask for a referral".
// These contracts are shared by GET /api/search and every client reader;
// nothing else defines these shapes.
//
// Presence is the one referrer fact a public answer may carry (D-360 (5),
// D-363): whether any verified referrer has joined at the company. It is never
// a count, an id or a name, and it is never availability (D-176).
import { z } from "zod";
import { discoveredCompanySchema, publicCompanySchema } from "./companies";
import { companyTypoFields } from "./companyTypos";
import { jobLevelSchema } from "./jobCatalog";
import { preferredLocationSchema } from "./jobLocation";

/** Only a pasted HTTPS posting gets the longer limit (D-506); never truncate either input. */
export const SEARCH_QUERY_MAX = 200;
export const SEARCH_JOB_LINK_MAX = 2048;
const invalidLinkCharacter = new RegExp(String.raw`[\s\p{Cc}\\]`, "u");
const searchTermSchema = z.string().min(1).refine(value => {
  if (value.length <= SEARCH_QUERY_MAX) return true;
  if (value.length > SEARCH_JOB_LINK_MAX || invalidLinkCharacter.test(value)) return false;
  // Require an explicit authority without userinfo, before URL can repair a malformed paste.
  if (!/^https:\/\/[^/?#@]+\//i.test(value)) return false;
  try {
    // Like classifySearchInput, exclude root paths. Parse only to check; echo the original string.
    return /[^/]/.test(new URL(value).pathname);
  } catch {
    return false;
  }
});

/** Employment type (JOBS-filters-more, D-501): only the type the posting itself states; unstated or unknown never matches. */
export const JOBS_RESULTS_EMPLOYMENT_TYPES = ["full_time", "part_time", "contract", "temporary", "internship"] as const;
export const jobsResultsEmploymentTypeSchema = z.enum(JOBS_RESULTS_EMPLOYMENT_TYPES);
export type JobsResultsEmploymentType = z.infer<typeof jobsResultsEmploymentTypeSchema>;
/** At most this many companies in one answer (the typeahead's own limit). */
export const SEARCH_COMPANY_LIMIT = 10;
/** At most this many catalog jobs in one answer. */
export const SEARCH_JOB_LIMIT = 20;
/** One client's requests per minute; a person typing stays far below it. */
export const SEARCH_RATE_LIMIT = 60;
/** SEARCH-api-paging: the `/api/jobs/results` offset bounds (0 to 1,000,000), never a catalog size. */
export const SEARCH_MAX_OFFSET = 1_000_000;
/** A requested job offset: an integer or a decimal HTTP string, never broad coercion. */
export const searchOffsetSchema = z.union([
  z.number().int().min(0).max(SEARCH_MAX_OFFSET),
  z.string().regex(/^(?:0|[1-9]\d{0,6})$/).transform(Number).pipe(z.number().int().min(0).max(SEARCH_MAX_OFFSET)),
]);
export type SearchOffset = z.infer<typeof searchOffsetSchema>;

/** Public query, optional preferred location, and explicit hierarchy-verdict representation. */
export const searchQuerySchema = z.strictObject({
  q: z.string().trim().pipe(searchTermSchema), loc: preferredLocationSchema.optional(),
  /** Opt-in representation: older strict clients must not receive new job fields. */
  locationDetails: z.literal("1").optional(),
  /**
   * D-514/D-441 (BUG-2671): `loc` is only the connection's country default, never a place the seeker chose,
   * so a place typed in `q` still splits from the phrase and wins (an explicit location keeps precedence).
   */
  locDefault: z.literal("1").optional(),
  /** SEARCH-company-typos (D-498), opt-in for the same reason: forgive a company-name typo (correctedQuery, suggestions). */
  typos: z.literal("1").optional(),
  /** "Search instead for …": the typed words exactly, no correction. */
  exact: z.literal("1").optional(),
  /** SEARCH-api-paging: opt-in paging; a plain answer keeps today's 7 keys and 20 jobs. */
  offset: searchOffsetSchema.optional(),
});

/** What the server decided the input is. */
export const searchInputKindSchema = z.enum(["job-link", "company-website", "company-name", "job-title"]);
export type SearchInputKind = z.infer<typeof searchInputKindSchema>;

/** One directory company in a search answer: the public shape plus the one presence fact. */
export const searchCompanyHitSchema = publicCompanySchema
  .omit({ openToReferrals: true })
  .extend({ referrerPresence: z.enum(["present", "none"]) })
  .strict();
export type SearchCompanyHit = z.infer<typeof searchCompanyHitSchema>;

/** One open catalog job: the careers-site link, its company and the same presence fact. */
export const searchJobHitSchema = z
  .object({
    id: z.number().int().positive(),
    companySlug: z.string().min(1).max(48),
    companyName: z.string().min(1).max(160),
    title: z.string().min(1).max(300),
    locations: z.array(z.string().min(1).max(120)).max(20),
    applyUrl: z.string().url(),
    publishedAt: z.string().datetime().nullable(),
    level: z.number().int().min(1).max(10),
    referrerPresence: z.enum(["present", "none"]),
    /** Present only when locationDetails=1 requested the server's hierarchy verdict. */
    locationMatch: z.boolean().optional(),
  })
  .strict();
export type SearchJobHit = z.infer<typeof searchJobHitSchema>;

/** A posting URL the preview resolved: the company (when the directory holds it) and the role. */
export const searchJobLinkSchema = z
  .object({
    url: z.string().url(),
    companySlug: z.string().min(1).max(48).nullable(),
    companyName: z.string().min(1).max(160).nullable(),
    roleTitle: z.string().min(1).max(300).nullable(),
    employerConfidence: z.enum(["verified", "direct-domain", "ambiguous", "unreachable"]),
    status: z.enum(["fresh", "unreachable"]),
  })
  .strict();
export type SearchJobLink = z.infer<typeof searchJobLinkSchema>;

/** The catalog's verdict for an effective text-search location, only when locationDetails=1. */
export const searchLocationResultSchema = z.strictObject({
  location: preferredLocationSchema,
  state: z.enum(["matched", "none", "unavailable"]),
  /** D-759: the words the server actually searched when it split an inline place from the query; absent when no split. */
  query: z.string().trim().min(1).max(SEARCH_QUERY_MAX).optional(),
});
export type SearchLocationResult = z.infer<typeof searchLocationResultSchema>;

export const searchResponseSchema = z
  .object({
    kind: searchInputKindSchema,
    query: searchTermSchema,
    companies: z.array(searchCompanyHitSchema).max(SEARCH_COMPANY_LIMIT),
    /** Worldwide candidates the directory does not hold (deduped by domain). */
    discovered: z.array(discoveredCompanySchema).max(SEARCH_COMPANY_LIMIT),
    /** Present whenever discovery ran: "degraded" means the discovery portion is incomplete. */
    discoveryState: z.enum(["ok", "degraded"]).optional(),
    jobLink: searchJobLinkSchema.nullable(),
    jobs: z.array(searchJobHitSchema).max(SEARCH_JOB_LIMIT),
    /** "unavailable" when no job source is live: an empty jobs list then says nothing about the query. */
    catalogState: z.enum(["ok", "unavailable"]),
    /** Opt-in location verdict; absent for searches without a location and URL inputs. */
    locationResult: searchLocationResultSchema.optional(),
    /** D-783: the words actually searched when a job-search word ("jobs", "roles") was stripped from a role query; absent when no split. */
    splitQuery: z.string().trim().min(1).max(SEARCH_QUERY_MAX).optional(),
    /** D-811/D-813: the work mode a phrase set ("hybrid jobs", "onsite jobs", "work from office", "remote in india"); absent when none. */
    splitWorkMode: z.enum(["remote", "hybrid", "onsite"]).optional(),
    /** D-795: true when the query was job-search words plus a place ("jobs in Bengaluru") and answered that place's jobs with no title words; absent when none. */
    splitPlaceOnly: z.literal(true).optional(),
    /** D-955: true when the query was a bare job-search phrase ("jobs", "vacancies", "open positions") and answered the unfiltered jobs list; absent when none. */
    splitBareJobQuery: z.literal(true).optional(),
    /** D-813: the place the Remote work mode was read in ("remote in india" -> "india"); absent when no split. */
    splitLocation: z.string().trim().min(1).max(160).optional(),
    /** D-812: the employment-type filter a bare employment-type phrase ("full-time", "contract jobs") set; absent when no split. */
    splitEmploymentType: jobsResultsEmploymentTypeSchema.optional(),
    /** D-892: the job-level filter a career-stage phrase ("fresher engineer", "mid level engineer", "entry level jobs") set; absent when no split. */
    splitLevel: jobLevelSchema.optional(),
    /** Only with typos=1 (D-498): the company the results are for, or up to three "Did you mean" names. */
    ...companyTypoFields,
    /** SEARCH-company-alias-abbreviations: the shorthand the query resolved through, so the page can say so. */
    aliasFor: z.object({ query: z.string().max(SEARCH_QUERY_MAX), slug: z.string(), name: z.string() }).optional(),
    /** SEARCH-api-paging: the full count of matching open jobs; present only when `offset` was sent. */
    total: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),
    /** SEARCH-location-total (D-788): the count of matching open jobs in the ranked location; present only when `offset` was sent with a location. */
    locationTotal: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),
    /** SEARCH-api-paging: the next page's offset, or null on the last page; present only when `offset` was sent. */
    nextOffset: z.number().int().min(0).max(SEARCH_MAX_OFFSET).nullable().optional(),
    /** D-755/D-452 (8): the newest catalog source fetch time behind the job hits, ISO datetime; absent when none. */
    updatedAt: z.string().datetime().optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.total !== undefined && value.jobs.length > value.total) {
      ctx.addIssue({ code: "custom", path: ["total"], message: "Total includes every job on this page" });
    }
    if (value.locationTotal !== undefined && value.total === undefined) {
      ctx.addIssue({ code: "custom", path: ["locationTotal"], message: "A location total needs the total" });
    }
    if (value.locationTotal !== undefined && value.total !== undefined && value.locationTotal > value.total) {
      ctx.addIssue({ code: "custom", path: ["locationTotal"], message: "A location total stays inside the total" });
    }
    if (value.nextOffset !== undefined && value.total === undefined) {
      ctx.addIssue({ code: "custom", path: ["nextOffset"], message: "A next offset needs the total" });
    }
    if (value.nextOffset !== undefined && value.nextOffset !== null
      && (value.nextOffset <= 0 || (value.total !== undefined && value.nextOffset >= value.total))) {
      ctx.addIssue({ code: "custom", path: ["nextOffset"], message: "A next offset stays inside the matches" });
    }
    if (value.splitPlaceOnly === true && value.splitQuery !== undefined) {
      ctx.addIssue({ code: "custom", path: ["splitQuery"], message: "A place-only split has no title words to search" });
    }
  });
export type SearchResponse = z.infer<typeof searchResponseSchema>;

/**
 * SEARCH-api-paging: the next page's offset when more matches exist, else null. It is the requested offset
 * plus the jobs actually returned, so a page never skips a job the answer did not return, and it stays
 * inside the offset bound the route accepts.
 */
export function searchNextOffset(offset: number, returned: number, total: number): number | null {
  const next = offset + returned;
  return returned > 0 && next < total && next <= SEARCH_MAX_OFFSET ? next : null;
}

/**
 * D-452 (8) / D-755: "Updated 12 min ago" for a result list's newest source fetch time. Null when the time
 * is absent or unreadable; never guesses a fresher copy than the value says.
 */
export function searchListUpdatedLabel(updatedAt: string | null | undefined, now: Date = new Date()): string | null {
  if (!updatedAt) return null;
  const time = Date.parse(updatedAt);
  const current = now.getTime();
  if (!Number.isFinite(time) || !Number.isFinite(current)) return null;
  const minutes = Math.max(0, Math.floor((current - time) / 60_000));
  if (minutes < 1) return "Updated just now";
  if (minutes < 60) return `Updated ${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `Updated ${hours} ${hours === 1 ? "hour" : "hours"} ago`;
  const days = Math.floor(hours / 24);
  return `Updated ${days} ${days === 1 ? "day" : "days"} ago`;
}
