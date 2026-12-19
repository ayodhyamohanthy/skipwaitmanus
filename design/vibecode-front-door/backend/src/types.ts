// API contracts for the SkipWait front door. The website imports these types;
// the routes shape every upstream answer into them, so the browser never sees
// a field this file does not name.
import { z } from "zod";

/** The live search route refuses anything longer; we refuse it first, never truncate. */
export const SEARCH_QUERY_MAX = 200;
/** The live request form accepts a handed-over job link up to this length. */
export const JOB_LINK_MAX = 2048;

/**
 * The one referrer fact a public answer may carry: whether any verified
 * employee has joined at the company. Never a count, a name or availability.
 */
export const referrerPresenceSchema = z.enum(["present", "none"]);
export type ReferrerPresence = z.infer<typeof referrerPresenceSchema>;

export const searchKindSchema = z.enum(["job-link", "company-website", "company-name", "job-title"]);
export type SearchKind = z.infer<typeof searchKindSchema>;

/** One open job from the catalog, with the careers-site link a request is built on. */
export const searchJobSchema = z.object({
  id: z.number(),
  title: z.string(),
  companyName: z.string(),
  companySlug: z.string(),
  locations: z.array(z.string()),
  applyUrl: z.string(),
  referrerPresence: referrerPresenceSchema,
});
export type SearchJob = z.infer<typeof searchJobSchema>;

/** A company the directory holds. */
export const searchCompanySchema = z.object({
  slug: z.string(),
  name: z.string(),
  initials: z.string(),
  industry: z.string(),
  location: z.string(),
  domain: z.string().nullable(),
  referrerPresence: referrerPresenceSchema,
});
export type SearchCompany = z.infer<typeof searchCompanySchema>;

/** A company found worldwide that the directory does not hold: no jobs are known for it. */
export const discoveredCompanySchema = z.object({
  name: z.string(),
  domain: z.string(),
});
export type DiscoveredCompany = z.infer<typeof discoveredCompanySchema>;

export const searchResultSchema = z.object({
  kind: searchKindSchema,
  query: z.string(),
  jobs: z.array(searchJobSchema),
  companies: z.array(searchCompanySchema),
  discovered: z.array(discoveredCompanySchema),
  /** "unavailable": no job source answered, so an empty list says nothing about the query. */
  catalogState: z.enum(["ok", "unavailable"]),
  /** "degraded": the worldwide company lookup was limited. */
  discoveryState: z.enum(["ok", "degraded"]).nullable(),
});
export type SearchResult = z.infer<typeof searchResultSchema>;

/**
 * What the live site could add to a pasted link. Everything here is optional
 * extra: the link is accepted from its address alone, whether or not the
 * posting could be read.
 */
export const jobLinkDetailsSchema = z.object({
  url: z.string(),
  company: z.object({
    name: z.string().nullable(),
    domain: z.string().nullable(),
  }),
  roleTitle: z.string().nullable(),
  /** True when the posting page itself could be read. */
  readable: z.boolean(),
  referrerPresence: referrerPresenceSchema.nullable(),
});
export type JobLinkDetails = z.infer<typeof jobLinkDetailsSchema>;

/** Every error answer: `{ error: { message, code } }`. */
export const apiErrorCodeSchema = z.enum(["invalid_query", "invalid_link", "rate_limited", "upstream_unavailable"]);
export type ApiErrorCode = z.infer<typeof apiErrorCodeSchema>;
