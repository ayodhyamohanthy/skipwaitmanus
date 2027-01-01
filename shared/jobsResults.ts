// SEARCH-jobs-results-page (D-432): shared boundary for read-only GET /api/jobs/results.
// This is a catalog projection, never a crawler, request creator or billing path.
import { z } from "zod";
import { companySlugSchema } from "./companies";
import { catalogJobSchema, JOB_CATALOG_MAX_LOCATIONS, JOB_CATALOG_PAGE_SIZE, jobLevelSchema, workModeSchema, type JobLevel } from "./jobCatalog";
import { jobFunctionSchema } from "./jobFunctions";
import {
  JOBS_RESULTS_EMPLOYMENT_TYPES,
  SEARCH_QUERY_MAX,
  jobsResultsEmploymentTypeSchema,
  searchJobHitSchema,
  type JobsResultsEmploymentType,
} from "./search";
export { JOBS_RESULTS_EMPLOYMENT_TYPES, jobsResultsEmploymentTypeSchema };
export type { JobsResultsEmploymentType };

/** Both route and UI read this source switch; off means 404 and the existing /jobs UI. */
export const JOBS_RESULTS_V2 = true;
export const JOBS_RESULTS_PAGE_SIZE = JOB_CATALOG_PAGE_SIZE;
/** Bounds a requested SQL offset, NOT the catalog, total or facet aggregation. */
export const JOBS_RESULTS_MAX_OFFSET = 1_000_000;
/** Maximum selected companies in one multi-select filter query (JOBS-filters-company-sort, D-503). */
export const JOBS_RESULTS_MAX_COMPANIES = 25;
/** Numbered /jobs pages (JOBS-numbered-pages, D-612): 1-based `page=<n>`, 50 roles a page. */
export const JOBS_RESULTS_PAGE_MAX = 999_999_999;
export const jobsResultsPageSchema = z.union([
  z.number().int().min(1).max(JOBS_RESULTS_PAGE_MAX),
  z.string().regex(/^[1-9]\d{0,8}$/).transform(Number).pipe(z.number().int().min(1).max(JOBS_RESULTS_PAGE_MAX)),
]);
export type JobsResultsPage = z.infer<typeof jobsResultsPageSchema>;

/** Rolling UTC windows of 1, 7 and 30 days; null dates match no posted window. */
export const JOBS_RESULTS_POSTED = { day: 1, week: 7, month: 30 } as const;
export const jobsResultsPostedSchema = z.enum(["day", "week", "month"]);
export type JobsResultsPosted = z.infer<typeof jobsResultsPostedSchema>;

/** Sort order on /jobs (JOBS-filters-company-sort, D-503): newest is today's default; relevant ranks title matches first. */
export const jobsResultsSortSchema = z.enum(["newest", "relevant"]);
export type JobsResultsSort = z.infer<typeof jobsResultsSortSchema>;

/**
 * A job post's age from the board's own date, in the visitor's language (D-611).
 * Null when the board states no date or an unreadable one; never estimates or invents one.
 */
export function jobsResultsPostingAge(
  publishedAt: string | null | undefined,
  now: Date = new Date(),
  locale?: string,
): string | null {
  if (!publishedAt) return null;
  const posted = Date.parse(publishedAt);
  const current = now.getTime();
  if (!Number.isFinite(posted) || !Number.isFinite(current)) return null;
  const days = Math.max(0, Math.floor((current - posted) / 86_400_000));
  let relative: Intl.RelativeTimeFormat;
  try {
    relative = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  } catch {
    relative = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
  }
  if (days < 7) return relative.format(-days, "day");
  if (days < 30) return relative.format(-Math.floor(days / 7), "week");
  if (days < 365) return relative.format(-Math.floor(days / 30), "month");
  return relative.format(-Math.floor(days / 365), "year");
}

/** Employment type (JOBS-filters-more, D-501): only the type the posting itself states; unstated or unknown never matches. */

/** "posted" keeps only jobs whose posting states a salary amount; never an estimate (JOBS-filters-more). */
export const jobsResultsPostedSalaryFilterSchema = z.enum(["posted"]);
export type JobsResultsPostedSalaryFilter = z.infer<typeof jobsResultsPostedSalaryFilterSchema>;

/** "verified" keeps jobs at a company with the existing present referrer-presence verdict (JOBS-filters-more). */
export const jobsResultsReferrerFilterSchema = z.enum(["verified"]);
export type JobsResultsReferrerFilter = z.infer<typeof jobsResultsReferrerFilterSchema>;

export const jobsResultsSalaryPeriodSchema = z.enum(["year", "month", "day", "hour"]);
/** Posted salary exactly as the posting states it: never estimated, converted or invented. */
export const jobsResultsPostedSalarySchema = z.strictObject({
  min: z.number().int().nonnegative().max(2_147_483_647).nullable(),
  max: z.number().int().nonnegative().max(2_147_483_647).nullable(),
  currency: z.string().regex(/^[A-Z]{3}$/).nullable(),
  period: jobsResultsSalaryPeriodSchema.nullable(),
}).refine(value => value.min !== null || value.max !== null, "A posted salary states at least one amount");
export type JobsResultsPostedSalary = z.infer<typeof jobsResultsPostedSalarySchema>;

const countSchema = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const offsetSchema = countSchema.max(JOBS_RESULTS_MAX_OFFSET);
const levelKeySchema = z.string().regex(/^(?:[1-9]|10)$/);
const industrySchema = z.string().min(1).max(80);

const companyFilterInputSchema = z.union([
  z.string().max(1_500),
  z.array(z.string().max(48)).max(JOBS_RESULTS_MAX_COMPANIES),
]).transform((raw, ctx) => {
  const parts = (Array.isArray(raw) ? raw : raw.split(","))
    .map(part => part.trim())
    .filter(part => part.length > 0);
  if (parts.length === 0) return undefined;
  const unique = Array.from(new Set(parts));
  if (unique.length > JOBS_RESULTS_MAX_COMPANIES) {
    ctx.addIssue({ code: "custom", message: `Select at most ${JOBS_RESULTS_MAX_COMPANIES} companies` });
    return z.NEVER;
  }
  for (const slug of unique) {
    if (!companySlugSchema.safeParse(slug).success) {
      ctx.addIssue({ code: "custom", message: "Invalid company slug" });
      return z.NEVER;
    }
  }
  return unique;
});

/** Accept decimal HTTP strings or already-numeric values, never broad coercion. */
/**
 * JOBS-tracking-params (owner, 30 Dec 2026): a shared or paid link carries campaign tags, and the query schema is a
 * strictObject so that a typo in a real filter fails loudly instead of being ignored. Those two rules collided: every
 * tag arrived as an unknown key and rejected the whole search with "Invalid job search". A tag is not a filter and not
 * a mistake, so the known ones are dropped at the HTTP boundary before parsing - and only these. An unknown key that
 * is not on this list still fails, which is the property that catches `location` where `loc` was meant.
 */
export const JOBS_RESULTS_TRACKING_KEYS = ["fbclid", "gclid", "msclkid", "dclid", "ref", "ref_src", "mc_cid", "mc_eid"] as const;

/** The query without its campaign tags. A key is a tag when it is listed above or starts with `utm_`. */
export function withoutTrackingParams<T extends Record<string, unknown>>(query: T): T {
  const kept: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(query)) {
    const lowered = key.toLowerCase();
    if (lowered.startsWith("utm_") || (JOBS_RESULTS_TRACKING_KEYS as readonly string[]).includes(lowered)) continue;
    kept[key] = value;
  }
  return kept as T;
}

export const jobsResultsQuerySchema = z.strictObject({
  q: z.string().trim().max(SEARCH_QUERY_MAX).default(""),
  location: z.string().trim().max(200).optional().transform(value => value || undefined),
  /** D-441: rank jobs in this place first without filtering the rest out (the /explore search box). */
  loc: z.string().trim().max(200).transform(value => value || undefined).optional(),
  company: companyFilterInputSchema.optional(),
  workMode: workModeSchema.optional(),
  level: z.union([jobLevelSchema, levelKeySchema.transform(Number).pipe(jobLevelSchema)]).optional(),
  function: jobFunctionSchema.optional(),
  posted: jobsResultsPostedSchema.optional(),
  employmentType: jobsResultsEmploymentTypeSchema.optional(),
  postedSalary: jobsResultsPostedSalaryFilterSchema.optional(),
  referrer: jobsResultsReferrerFilterSchema.optional(),
  industry: z.string().trim().max(80).optional().transform(value => value || undefined),
  sort: jobsResultsSortSchema.optional(),
  /** D-514/D-772: `location` is only the connection's country default, never a place the seeker chose. */
  locDefault: z.literal("1").optional(),
  /** D-773: "Search instead for …" — the typed words exactly, no company-name typo correction (like /api/search). */
  exact: z.literal("1").optional(),
  /** ANALYTICS-search-executed-route (D-1393): the Explore paged list continues a one-box search already counted by /api/search; never read from or emitted into a public /jobs URL. */
  explore: z.literal("1").optional(),
  offset: z.union([
    offsetSchema,
    z.string().regex(/^(?:0|[1-9]\d{0,6})$/).transform(Number).pipe(offsetSchema),
  ]).default(0),
});
export type JobsResultsQuery = z.infer<typeof jobsResultsQuerySchema>;
export type JobsResultsFilters = Omit<JobsResultsQuery, "offset">;

/** D-772: the job-search words a seeker adds after a leading "remote" ("remote jobs data analyst"). */
const REMOTE_PREFIX_WORDS: ReadonlySet<string> = new Set(["jobs", "roles", "openings", "careers", "hiring", "vacancies", "positions"]);

/** D-777: the words that, right after "remote" and nothing else, mean the Remote work mode with no title words. */
const REMOTE_JOBS_WORDS: ReadonlySet<string> = new Set([...Array.from(REMOTE_PREFIX_WORDS), "work"]);

/** D-796: the everyday remote-work phrases that mean the Remote work mode. */
const REMOTE_WORK_PHRASES: readonly (readonly string[])[] = [
  ["work", "from", "home"],
  ["work", "from", "anywhere"],
  ["wfh"],
];

/**
 * D-796: the remaining role words of a query holding a remote-work phrase ("work from home", "wfh",
 * "work from anywhere"), after dropping the phrase, any "remote" word and the job-search words
 * ("work from home jobs" -> []; "work from home engineer" -> ["engineer"]). Null when the query holds
 * no remote-work phrase.
 */
function readRemoteWorkPhrase(query: string): string[] | null {
  const tokens = query.trim().split(/\s+/).filter(Boolean);
  for (let at = 0; at < tokens.length; at++) {
    for (const phrase of REMOTE_WORK_PHRASES) {
      if (!phrase.every((word, offset) => tokens[at + offset]?.toLowerCase() === word)) continue;
      return [...tokens.slice(0, at), ...tokens.slice(at + phrase.length)]
        .filter(token => token.toLowerCase() !== "remote" && !JOB_SEARCH_QUERY_WORDS.has(token.toLowerCase()));
    }
  }
  return null;
}

/** D-811: the everyday hybrid and onsite phrases that mean the Hybrid and On-site work modes. */
const WORK_MODE_PHRASES: readonly { mode: "hybrid" | "onsite"; words: readonly string[]; bareAlone: boolean }[] = [
  { mode: "hybrid", words: ["hybrid"], bareAlone: false },
  { mode: "onsite", words: ["onsite"], bareAlone: false },
  { mode: "onsite", words: ["on-site"], bareAlone: false },
  { mode: "onsite", words: ["on", "site"], bareAlone: false },
  { mode: "onsite", words: ["work", "from", "office"], bareAlone: true },
  { mode: "onsite", words: ["in", "office"], bareAlone: true },
  { mode: "onsite", words: ["in-office"], bareAlone: true },
];

/**
 * D-811: the remaining role words of a query holding a hybrid or onsite phrase ("hybrid jobs",
 * "hybrid engineer", "onsite jobs", "on-site engineer", "work from office", "in office jobs"), after
 * dropping the phrase, the job-search words and (for hybrid) "work". Null when the query holds no such
 * phrase, and for "hybrid" alone and "onsite"/"on-site"/"on site" alone (today's title search, like
 * "remote" alone, D-777).
 */
function readWorkModePhrase(query: string): { mode: "hybrid" | "onsite"; remaining: string[] } | null {
  const tokens = query.trim().split(/\s+/).filter(Boolean);
  for (const phrase of WORK_MODE_PHRASES) {
    for (let at = 0; at < tokens.length; at++) {
      if (!phrase.words.every((word, offset) => tokens[at + offset]?.toLowerCase() === word)) continue;
      const rest = [...tokens.slice(0, at), ...tokens.slice(at + phrase.words.length)];
      if (!phrase.bareAlone && rest.length === 0) return null;
      const remaining = rest.filter(token => {
        const lower = token.toLowerCase();
        if (JOB_SEARCH_QUERY_WORDS.has(lower)) return false;
        if (phrase.mode === "hybrid" && lower === "work") return false;
        return true;
      });
      return { mode: phrase.mode, remaining };
    }
  }
  return null;
}

/** D-811: the hybrid/onsite work mode and the remaining words of a query holding the phrase, or null. */
export function splitWorkModePhrase(query: string): { mode: "hybrid" | "onsite"; query: string } | null {
  const workMode = readWorkModePhrase(query);
  if (!workMode) return null;
  return { mode: workMode.mode, query: workMode.remaining.join(" ") };
}

/**
 * D-811: the work mode of a bare hybrid or onsite phrase ("hybrid jobs", "onsite roles",
 * "work from office", "in office jobs"), or null for any other query. Used by the store's D-798 place
 * reading ("hybrid jobs india") and by the one search box.
 */
export function isBareWorkModePhrase(query: string): "remote" | "hybrid" | "onsite" | null {
  if (isBareRemotePhrase(query)) return "remote";
  const workMode = readWorkModePhrase(query);
  return workMode && workMode.remaining.length === 0 ? workMode.mode : null;
}

/**
 * D-830: a leading "remote work" or "work remote" phrase ("remote work engineer", "work remote
 * engineer", "remote work jobs") — the Remote work mode, with the words after the phrase as the
 * title search. Returns the remaining words and the typed "remote" token; null when the query does
 * not start with the phrase.
 */
function splitRemoteWorkPrefix(query: string): { rest: string[]; location: string } | null {
  const tokens = query.trim().split(/\s+/).filter(Boolean);
  const first = tokens[0]?.toLowerCase() ?? "";
  const second = tokens[1]?.toLowerCase() ?? "";
  if (first === "remote" && second === "work") return { rest: tokens.slice(2), location: tokens[0]! };
  if (first === "work" && second === "remote") return { rest: tokens.slice(2), location: tokens[1]! };
  return null;
}

/**
 * D-777: "remote jobs", "remote roles", "remote openings", "remote careers", "remote hiring", "remote
 * vacancies", "remote positions" or "remote work" — only a leading "remote" plus a job-search word — is
 * the Remote work mode with no title words. D-796: the everyday remote-work phrases ("work from home",
 * "wfh", "work from anywhere", with optional job-search words or a "remote" word around them) are the
 * same bare Remote work mode. D-830: "remote work jobs", "remote work roles", "work remote jobs" and
 * "work remote" are the same bare Remote work mode. Returns the typed place token (or "remote" for the
 * phrases); null for every other query ("remote" alone stays the company Remote; "remote data analyst"
 * keeps its D-772 reading).
 */
export function isRemoteJobsQuery(query: string): { location: string } | null {
  const tokens = query.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 2 && tokens[0]?.toLowerCase() === "remote" && REMOTE_JOBS_WORDS.has(tokens[1]!.toLowerCase())) {
    return { location: tokens[0]! };
  }
  const prefix = splitRemoteWorkPrefix(query);
  if (prefix && (prefix.rest.length === 0 || (prefix.rest.length === 1 && REMOTE_PREFIX_WORDS.has(prefix.rest[0]!.toLowerCase())))) {
    return { location: prefix.location };
  }
  const phrase = readRemoteWorkPhrase(query);
  if (phrase && phrase.length === 0) return { location: "remote" };
  return null;
}

/**
 * D-772: "remote data analyst", "remote jobs data analyst", "Remote software engineer" — a leading
 * "remote" is the place Remote, not a required title word. Returns the remaining words and the typed
 * place; null when the query does not start with "remote" followed by a role ("remote" alone and the
 * bare D-777 phrases answered by isRemoteJobsQuery stay unchanged). D-796: "work from home engineer",
 * "wfh engineer", "engineer work from home" — a remote-work phrase is the place Remote and the other
 * words are the title search; a bare phrase stays for isRemoteJobsQuery. D-830: "remote work engineer",
 * "work remote engineer", "remote work jobs engineer" — a leading "remote work" or "work remote" is the
 * place Remote and the remaining words (after an optional job-search word) are the title search.
 * SEARCH-for-connector-query (D-964): a leading connector "for" after the remote phrase is dropped from
 * the title reading ("remote jobs for software engineer" -> "software engineer"), while a lone "for"
 * stays ("remote jobs for").
 */
function dropLeadingFor(tokens: readonly string[]): string[] {
  let start = 0;
  while (start < tokens.length - 1 && tokens[start]?.toLowerCase() === "for") start += 1;
  return tokens.slice(start);
}

export function splitLeadingRemote(query: string): { query: string; location: string } | null {
  const phrase = readRemoteWorkPhrase(query);
  if (phrase) {
    const remaining = dropLeadingFor(phrase);
    return remaining.length > 0 ? { query: remaining.join(" "), location: "remote" } : null;
  }
  const prefix = splitRemoteWorkPrefix(query);
  if (prefix) {
    let rest = prefix.rest;
    if (rest.length === 0) return null;
    if (REMOTE_PREFIX_WORDS.has(rest[0]!.toLowerCase())) rest = rest.slice(1);
    rest = dropLeadingFor(rest);
    if (rest.length === 0) return null;
    return { query: rest.join(" "), location: prefix.location };
  }
  const tokens = query.trim().split(/\s+/).filter(Boolean);
  if (tokens.length < 2 || tokens[0]?.toLowerCase() !== "remote") return null;
  let rest = tokens.slice(1);
  if (REMOTE_PREFIX_WORDS.has(rest[0]!.toLowerCase())) rest = rest.slice(1);
  rest = dropLeadingFor(rest);
  if (rest.length === 0) return null;
  return { query: rest.join(" "), location: tokens[0]! };
}

/**
 * D-783 (SEARCH-role-jobs-query): the job-search words a seeker adds around a role ("engineer jobs",
 * "data analyst roles", "nurse job"). One shared reviewed list for the one search box and /jobs.
 */
export const JOB_SEARCH_QUERY_WORDS: ReadonlySet<string> = new Set([
  "job", "jobs", "role", "roles", "opening", "openings", "position", "positions",
  "vacancy", "vacancies", "hiring", "career", "careers",
]);

/**
 * D-833: a place-first remote phrase ("bengaluru remote jobs", "bengaluru remote engineer",
 * "new york remote openings") — the place words before "remote" and the role words read from the
 * remote phrase after it ("" for a bare remote-jobs phrase). Null when "remote" is not preceded by
 * place words, a job-search or "in" word is part of the place ("bengaluru jobs remote", "in remote
 * jobs"), or the words from "remote" on are not a remote reading. The caller confirms the place
 * with the gazetteer.
 */
export function placeFirstRemoteQuery(query: string): { place: string; query: string } | null {
  const tokens = query.trim().split(/\s+/).filter(Boolean);
  const at = tokens.findIndex(token => token.toLowerCase() === "remote");
  if (at <= 0 || at > 4) return null;
  const place = tokens.slice(0, at).join(" ");
  if (!place || place.split(" ").some(word => word.toLowerCase() === "in" || JOB_SEARCH_QUERY_WORDS.has(word.toLowerCase()))) return null;
  const remote = tokens.slice(at).join(" ");
  if (isRemoteJobsQuery(remote)) return { place, query: "" };
  const leading = splitLeadingRemote(remote);
  if (!leading || /^in(\s|$)/i.test(leading.query)) return null;
  return { place, query: leading.query };
}

/**
 * D-971 (SEARCH-company-remote-role-query): "<company> remote <role>" — the words before "remote"
 * and the role words after it ("stripe remote software engineer" -> company "stripe", query
 * "stripe software engineer"). The caller confirms the company against its own listed-company
 * check; this helper never treats every word before "remote" as a company. Null when "remote" has
 * no words before it, no role word follows it (a bare "stripe remote jobs" phrase is answered by
 * the job-search-word path), or the leading words contain "in" or a job-search word.
 */
export function companyFirstRemoteQuery(query: string): { company: string; query: string } | null {
  const tokens = query.trim().split(/\s+/).filter(Boolean);
  const at = tokens.findIndex(token => token.toLowerCase() === "remote");
  if (at <= 0) return null;
  const company = tokens.slice(0, at);
  if (company.some(word => word.toLowerCase() === "in" || JOB_SEARCH_QUERY_WORDS.has(word.toLowerCase()))) return null;
  let rest = tokens.slice(at + 1);
  if (rest[0]?.toLowerCase() === "work") rest = rest.slice(1);
  const role = rest.filter(word => !JOB_SEARCH_QUERY_WORDS.has(word.toLowerCase()));
  if (role.length === 0) return null;
  return { company: company.join(" "), query: [...company, ...role].join(" ") };
}

/**
 * D-915 (SEARCH-in-place-remote-query): an "in <place> remote" phrase ("jobs in india remote",
 * "engineer in india remote", "engineer in india remote jobs") — the words before "in" are the role
 * search, the words between "in" and the trailing remote phrase are the place, and the trailing remote
 * phrase is the Remote work mode. Returns { place, query } (query "" for a bare job-search phrase like
 * "jobs in india remote"); null when there is no "in <place>" before the trailing remote phrase or the
 * words are not a remote phrase. The caller confirms the place with the gazetteer.
 */
export function inPlaceRemoteQuery(query: string): { place: string; query: string } | null {
  // CodeQL js/polynomial-redos alert 315: bound the query before the split so the guarantee travels
  // with the function, and use a single-character class so the regex cannot backtrack. Queries at or
  // under the cap keep the same tokens; anything longer has no in-place phrase.
  const trimmed = query.trim();
  if (trimmed.length > SEARCH_QUERY_MAX) return null;
  const tokens = trimmed.split(/\s/).filter(Boolean);
  if (tokens.length < 3) return null;
  // The trailing remote phrase: "remote", "remote <job-search word>" or "remote work".
  let remoteAt = tokens.length - 1;
  const last = tokens[remoteAt]!.toLowerCase();
  if (last !== "remote") {
    const prev = tokens[remoteAt - 1]?.toLowerCase() ?? "";
    if (prev !== "remote") return null;
    if (!JOB_SEARCH_QUERY_WORDS.has(last) && last !== "work") return null;
    remoteAt -= 1;
  }
  const before = tokens.slice(0, remoteAt);
  // The last "in" before the remote phrase starts the place; "in the <place>" is one connector.
  let inAt = -1;
  for (let at = before.length - 1; at >= 0; at -= 1) {
    if (before[at]!.toLowerCase() === "in") { inAt = at; break; }
  }
  if (inAt < 0) return null;
  let placeTokens = before.slice(inAt + 1);
  if (placeTokens[0]?.toLowerCase() === "the") placeTokens = placeTokens.slice(1);
  const place = placeTokens.join(" ");
  if (!place) return null;
  const role = before.slice(0, inAt).filter(token => !JOB_SEARCH_QUERY_WORDS.has(token.toLowerCase()));
  return { place, query: role.join(" ") };
}

/**
 * D-957 (SEARCH-role-remote-place-query): the words before a trailing place in the role-before-remote order
 * ("engineer remote", "engineer remote jobs", "software engineer remote jobs", "data analyst remote") — the
 * role words, with "remote" as the Remote work mode and any job-search words dropped. Null for a leading
 * remote phrase ("remote engineer", "remote jobs"), a remote-work phrase, a missing role or a role that
 * holds "remote" or "in". The caller confirms the place with the gazetteer.
 */
export function roleRemotePlaceQuery(query: string): { query: string } | null {
  const tokens = query.trim().split(/\s+/).filter(Boolean);
  let end = tokens.length;
  while (end > 0 && JOB_SEARCH_QUERY_WORDS.has(tokens[end - 1]!.toLowerCase())) end -= 1;
  if (end < 2 || tokens[end - 1]!.toLowerCase() !== "remote") return null;
  const role = tokens.slice(0, end - 1).filter(token => !JOB_SEARCH_QUERY_WORDS.has(token.toLowerCase()));
  if (role.length === 0) return null;
  if (role.some(token => {
    const lower = token.toLowerCase();
    return lower === "remote" || lower === "in";
  })) return null;
  return { query: role.join(" ") };
}

/**
 * D-957: the place in a trailing "remote in <place>" location ("remote in india" -> "india") for the
 * role-before-remote phrase. Equivalent to /^remote\s+in\s+(.+)$/i, but linear where CodeQL
 * js/polynomial-redos alert 315 flagged the quantified \s+ next to .+ as quadratic on a long run of
 * whitespace ending in a newline. A whitespace-only tail is null (the old regex returned one space,
 * which is never a known place). The caller confirms the place with the gazetteer.
 */
export function remoteInPlace(location: string): string | null {
  if (location.slice(0, 6).toLowerCase() !== "remote") return null;
  let at = 6;
  while (at < location.length && /\s/.test(location[at]!)) at += 1;
  if (at === 6 || location.slice(at, at + 2).toLowerCase() !== "in") return null;
  at += 2;
  const afterIn = at;
  while (at < location.length && /\s/.test(location[at]!)) at += 1;
  if (at === afterIn) return null;
  const rest = location.slice(at);
  if (!rest || /[\r\n\u2028\u2029]/.test(rest)) return null;
  return rest;
}

/**
 * D-857: a place-first hybrid or onsite phrase — the place words before the phrase, when the phrase
 * leaves no role words ("bengaluru hybrid jobs", "new york onsite roles", "bengaluru hybrid openings",
 * "bengaluru in office jobs"). Null when the phrase carries role words ("bengaluru hybrid engineer",
 * which already answers as that work mode with the role words), when "hybrid"/"onsite" stand alone, when
 * a job-search or "in" word is part of the place, or when no hybrid/onsite phrase ends the words. The
 * caller confirms the place with the gazetteer.
 */
export function placeFirstWorkModeQuery(query: string): { place: string; mode: "hybrid" | "onsite" } | null {
  const tokens = query.trim().split(/\s+/).filter(Boolean);
  for (let at = 1; at <= 4 && at < tokens.length; at += 1) {
    const mode = isBareWorkModePhrase(tokens.slice(at).join(" "));
    if (mode !== "hybrid" && mode !== "onsite") continue;
    const place = tokens.slice(0, at).join(" ");
    if (!place || place.split(" ").some(word => word.toLowerCase() === "in" || JOB_SEARCH_QUERY_WORDS.has(word.toLowerCase()))) return null;
    return { place, mode };
  }
  return null;
}

/**
 * D-783: the query with its job-search word(s) removed. Drops a leading "jobs at"/"careers at"/"jobs for"
 * pair and every whole word from JOB_SEARCH_QUERY_WORDS, and returns the kept words beside the removed ones.
 * Returns null when no word was removed or no word remains ("jobs" and "careers" alone stay as today).
 * Callers keep a word that is part of a company's own name.
 */
export function stripJobSearchWord(query: string): { query: string; words: readonly string[] } | null {
  let tokens = query.trim().split(/\s+/).filter(Boolean);
  if (tokens.length < 2) return null;
  const words: string[] = [];
  const first = tokens[0]?.toLowerCase() ?? "";
  const second = tokens[1]?.toLowerCase() ?? "";
  const leadingPair = ((first === "jobs" || first === "careers") && second === "at") || (first === "jobs" && second === "for");
  if (tokens.length >= 3 && leadingPair) {
    words.push(first);
    tokens = tokens.slice(2);
  }
  const kept = tokens.filter(token => {
    if (JOB_SEARCH_QUERY_WORDS.has(token.toLowerCase())) { words.push(token.toLowerCase()); return false; }
    return true;
  });
  if (words.length === 0 || kept.length === 0) return null;
  return { query: kept.join(" "), words };
}

/**
 * D-955 (SEARCH-bare-jobs-query): a query made only of job-search words ("jobs", "vacancies",
 * "job openings", "open positions", "job vacancies") — one word or a short phrase, with an optional
 * leading "open" before a job-search word. Returns the typed words lowercased; null for every other
 * query (a role query, a place, a company name, "open" alone). Callers keep a listed company whose
 * own name is the query whole.
 */
export function isBareJobSearchQuery(query: string): readonly string[] | null {
  const tokens = query.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0 || tokens.length > 3) return null;
  const words = tokens.map(token => token.toLowerCase());
  const allJobWords = words.every(word => JOB_SEARCH_QUERY_WORDS.has(word));
  const openPhrase = words.length >= 2 && words[0] === "open" && words.slice(1).every(word => JOB_SEARCH_QUERY_WORDS.has(word));
  return allJobWords || openPhrase ? words : null;
}

/** D-795: the typed words before trailing job-search words ("bengaluru jobs" -> "bengaluru"), else null. */
export function leadingPlaceCandidate(query: string): string | null {
  const tokens = query.trim().split(/\s+/).filter(Boolean);
  if (tokens.length < 2) return null;
  let end = tokens.length;
  while (end > 0 && JOB_SEARCH_QUERY_WORDS.has(tokens[end - 1]!.toLowerCase())) end -= 1;
  if (end === 0 || end === tokens.length) return null;
  return tokens.slice(0, end).join(" ");
}

/**
 * D-795 (SEARCH-jobs-in-place-query): a query that is only job-search words plus a known place, in either
 * order ("jobs in bengaluru", "jobs bengaluru", "bengaluru jobs", "<place> openings", "roles in remote").
 * `place` is the place the caller's gazetteer split found; null/missing or any other leftover word
 * ("engineer in bengaluru", "jobs" alone) stays unchanged. Returns the typed place and the Remote flag.
 */
export function placeOnlyJobQuery(query: string, place: string | null | undefined): { place: string; remote: boolean } | null {
  const placeText = typeof place === "string" ? place.trim() : "";
  const foldedPlace = placeText.toLowerCase().replace(/\s+/g, " ");
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!foldedPlace || tokens.length < 2) return null;
  const placeTokens = foldedPlace.split(" ");
  let jobWords = 0;
  const kept: string[] = [];
  let placeMatched = false;
  for (let index = 0; index < tokens.length;) {
    if (!placeMatched && placeTokens.every((word, offset) => tokens[index + offset] === word)) {
      placeMatched = true;
      index += placeTokens.length;
      continue;
    }
    const word = tokens[index]!;
    if (JOB_SEARCH_QUERY_WORDS.has(word)) { jobWords += 1; index += 1; continue; }
    if (word === "in") { index += 1; continue; }
    if (word === "the" && !placeMatched && placeTokens.every((placeWord, offset) => tokens[index + 1 + offset] === placeWord)) {
      index += 1;
      continue;
    }
    kept.push(word);
    index += 1;
  }
  if (!placeMatched || jobWords === 0 || kept.length > 0) return null;
  return { place: placeText, remote: foldedPlace === "remote" };
}

/**
 * D-798: "remote", "remote jobs", "remote roles", "remote work" — a leading remote phrase with no role
 * words. Used by the store to decide whether a trailing place after a leading "remote" is the Location
 * filter ("remote india", "remote jobs india") rather than a role search ("remote engineer").
 * D-830: "remote work jobs", "work remote jobs" and "work remote" are the same bare remote phrase.
 */
export function isBareRemotePhrase(query: string): boolean {
  const tokens = query.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return false;
  const lower = tokens.map(token => token.toLowerCase());
  if (lower[0] === "remote") {
    if (lower.length === 1) return true;
    if (lower.length === 2 && REMOTE_JOBS_WORDS.has(lower[1]!)) return true;
    if (lower.length === 3 && lower[1] === "work" && REMOTE_PREFIX_WORDS.has(lower[2]!)) return true;
    return false;
  }
  const prefix = splitRemoteWorkPrefix(query);
  if (prefix) return prefix.rest.length === 0 || (prefix.rest.length === 1 && REMOTE_PREFIX_WORDS.has(prefix.rest[0]!.toLowerCase()));
  return false;
}

/** D-798: "in <place>" after a leading remote phrase ("remote in india", "remote jobs in bengaluru"). */
function leadingRemotePlace(remaining: string): string | null {
  const tokens = remaining.trim().split(/\s+/).filter(Boolean);
  if (tokens.length < 2 || tokens[0]?.toLowerCase() !== "in") return null;
  // D-837: "in the uk" and "in the united states" use the same "in the" connector as the trailing splitter.
  // The store still confirms the place against the trailing split, so a name that starts with "The"
  // ("the netherlands", "the hague") is kept as the gazetteer spells it.
  const place = tokens[1]?.toLowerCase() === "the" ? tokens.slice(2) : tokens.slice(1);
  const text = place.join(" ");
  return text.length > 0 ? text : null;
}

/**
 * D-772: the effective /jobs query for a leading "remote". Only when the seeker chose no work mode and
 * no explicit place (a connection default, `locDefault=1`, does not count as a chosen place, D-514):
 * the leading "remote" becomes the Remote work mode and the rest of the words the title search.
 * D-777: a bare remote-job phrase ("remote jobs", "remote roles", "remote work") is the Remote work
 * mode with no title words, so no `splitQuery` is returned. D-796: the same for "work from home",
 * "wfh" and "work from anywhere" (with optional job-search words or a "remote" word around them).
 * D-798: a leading remote phrase followed only by "in <place>" ("remote in india", "remote jobs in
 * india") is the Remote work mode in that place, with no title words: `location` and `splitLocation`
 * carry the typed place and no `splitQuery` is returned. The store confirms the place with the gazetteer.
 * D-837: "in the uk" and "in the united states" use the trailing splitter's one "in the" connector; the
 * store still restores a gazetteer name that begins with "The" ("the netherlands", "the hague").
 */
export function splitLeadingRemoteQuery(query: JobsResultsQuery): {
  query: JobsResultsQuery;
  splitQuery?: string;
  splitWorkMode?: "remote" | "hybrid" | "onsite";
  splitLocation?: string;
} {
  if (query.workMode !== undefined) return { query };
  if ((query.location !== undefined || query.loc !== undefined) && query.locDefault !== "1") return { query };
  const remoteJobs = isRemoteJobsQuery(query.q);
  if (remoteJobs) {
    const { locDefault: _locDefault, location: _location, loc: _loc, ...rest } = query;
    return {
      query: { ...rest, location: undefined, q: "", workMode: "remote" },
      splitWorkMode: "remote",
    };
  }
  const leading = splitLeadingRemote(query.q);
  if (leading) {
    const { locDefault: _locDefault, location: _location, loc: _loc, ...rest } = query;
    const place = leadingRemotePlace(leading.query);
    if (place) {
      return {
        query: { ...rest, location: place, q: "", workMode: "remote" },
        splitWorkMode: "remote",
        splitLocation: place,
      };
    }
    return {
      query: { ...rest, location: undefined, q: leading.query, workMode: "remote" },
      splitQuery: leading.query,
      splitWorkMode: "remote",
    };
  }
  // D-811: "hybrid jobs", "hybrid engineer", "onsite jobs", "on-site engineer", "work from office",
  // "in office jobs" — the phrase sets the Hybrid or On-site work mode; the remaining words are the
  // title search, and "in <place>" after a bare phrase is the D-798 place form.
  const workMode = readWorkModePhrase(query.q);
  if (!workMode) return { query };
  const { locDefault: _locDefault, location: _location, loc: _loc, ...rest } = query;
  if (workMode.remaining.length === 0) {
    return {
      query: { ...rest, location: undefined, q: "", workMode: workMode.mode },
      splitWorkMode: workMode.mode,
    };
  }
  const remaining = workMode.remaining.join(" ");
  const place = leadingRemotePlace(remaining);
  if (place) {
    return {
      query: { ...rest, location: place, q: "", workMode: workMode.mode },
      splitWorkMode: workMode.mode,
      splitLocation: place,
    };
  }
  return {
    query: { ...rest, location: undefined, q: remaining, workMode: workMode.mode },
    splitQuery: remaining,
    splitWorkMode: workMode.mode,
  };
}

const EMPLOYMENT_TYPE_QUERY_FILLERS: ReadonlySet<string> = new Set([
  "job", "jobs", "role", "roles", "opening", "openings", "career", "careers",
  "position", "positions", "vacancy", "vacancies", "hiring", "work",
]);

const EMPLOYMENT_TYPE_QUERY_PHRASES: readonly (readonly [readonly string[], JobsResultsEmploymentType])[] = [
  [["full", "time"], "full_time"],
  [["part", "time"], "part_time"],
  [["contract"], "contract"],
  [["temporary"], "temporary"],
  [["temp"], "temporary"],
  [["internship"], "internship"],
  [["internships"], "internship"],
];

/** D-812: lowercase words with hyphens folded to spaces and the concatenated spellings split ("fulltime" -> "full time"). */
function employmentTypeWords(query: string): string[] {
  return query.trim().toLowerCase().replace(/-/g, " ").split(/\s+/).filter(Boolean)
    .flatMap(token => token === "fulltime" ? ["full", "time"] : token === "parttime" ? ["part", "time"] : [token]);
}

/**
 * D-812 (SEARCH-employment-type-jobs-query): a bare employment-type phrase ("full time", "full-time",
 * "fulltime", "part time", "part-time", "parttime", "contract", "temporary", "temp", "internship",
 * "internships"), optionally followed by one job-search word ("contract jobs", "full time roles",
 * "temporary work"), is the employment-type filter with no title words. A phrase followed by role words
 * ("contract manager", "temporary assistant", "internship coordinator") is not a filter phrase. Work-mode
 * and remote phrases stay with D-772/D-777/D-796/D-811; callers keep an explicit filter and `exact=1`
 * ahead of this helper.
 */
export function splitEmploymentTypeQuery(query: string): { employmentType: JobsResultsEmploymentType } | null {
  const words = employmentTypeWords(query);
  if (words.length === 0) return null;
  for (const [phrase, employmentType] of EMPLOYMENT_TYPE_QUERY_PHRASES) {
    if (!phrase.every((word, offset) => words[offset] === word)) continue;
    const rest = words.slice(phrase.length);
    if (rest.length === 0 || (rest.length === 1 && EMPLOYMENT_TYPE_QUERY_FILLERS.has(rest[0]!))) return { employmentType };
  }
  return null;
}

// SEARCH-career-stage-level-query (D-892): common career-stage phrases are the job-level filter
// (Level 2 "Entry / junior", Level 4 "Mid-level") with the remaining words as the title search.
const CAREER_STAGE_QUERY_PHRASES: readonly (readonly [readonly string[], JobLevel])[] = [
  [["entry", "level"], 2],
  [["fresher"], 2],
  [["freshers"], 2],
  [["junior"], 2],
  [["mid", "level"], 4],
];

/** D-892: lowercase words with hyphens folded to spaces and the concatenated spellings split ("entrylevel" -> "entry level"). */
function careerStageTokenWords(token: string): readonly string[] {
  const folded = token.toLowerCase().replace(/-/g, " ");
  if (folded === "entrylevel") return ["entry", "level"];
  if (folded === "midlevel") return ["mid", "level"];
  return folded.split(" ").filter(Boolean);
}

/**
 * D-892 (SEARCH-career-stage-level-query): a query that names a career stage ("fresher engineer",
 * "entry level jobs", "junior engineer", "mid level engineer") is that job-level filter with the
 * remaining words, in their typed spelling, as the title search. Bare "entry" (Data Entry), "grad",
 * "graduate", "mid" alone, "senior", "intern", "internship" and "jr" stay as typed. When every
 * remaining word is a job-search filler ("fresher jobs", "entry level"), the query is empty. Returns
 * null when the query has no career-stage phrase; callers keep an explicit level filter and `exact=1`
 * ahead of this helper.
 */
export function splitCareerStageQuery(query: string): { query: string; level: JobLevel } | null {
  const tokens = query.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return null;
  const kept: string[] = [];
  let level: JobLevel | undefined;
  for (let index = 0; index < tokens.length;) {
    const token = tokens[index]!;
    const folded = token.toLowerCase();
    const next = tokens[index + 1]?.toLowerCase();
    const words = careerStageTokenWords(token);
    if (folded === "fresher" || folded === "freshers" || folded === "junior") {
      level ??= 2;
      index += 1;
      continue;
    }
    if (words.length === 2 && ((words[0] === "entry" && words[1] === "level") || (words[0] === "mid" && words[1] === "level"))) {
      level ??= words[0] === "entry" ? 2 : 4;
      index += 1;
      continue;
    }
    if (folded === "entry" && next === "level") {
      level ??= 2;
      index += 2;
      continue;
    }
    if (folded === "mid" && next === "level") {
      level ??= 4;
      index += 2;
      continue;
    }
    kept.push(token);
    index += 1;
  }
  if (level === undefined) return null;
  const remaining = kept.every(word => EMPLOYMENT_TYPE_QUERY_FILLERS.has(word.toLowerCase())) ? [] : kept;
  return { query: remaining.join(" "), level };
}

const applyUrlSchema = z.string().max(2_048).url().refine(value => {
  try {
    const url = new URL(value);
    return value === value.trim() && (url.protocol === "https:" || url.protocol === "http:")
      && !url.username && !url.password;
  } catch {
    return false;
  }
}, "Expected an HTTP(S) careers link without credentials");

/** Stored 400-character snippet only: no full-description, availability or private referrer fields. */
export const jobsResultsJobSchema = catalogJobSchema.omit({
  companyId: true, sourceId: true, externalId: true, rawLocation: true,
}).extend({
  id: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  companySlug: searchJobHitSchema.shape.companySlug,
  companyName: searchJobHitSchema.shape.companyName,
  referrerPresence: searchJobHitSchema.shape.referrerPresence,
  locations: catalogJobSchema.shape.locations.max(JOB_CATALOG_MAX_LOCATIONS).transform(values => Array.from(new Set(values))),
  jobFunction: jobFunctionSchema.nullable(),
  applyUrl: applyUrlSchema,
  /** Stated by the posting itself; null/absent when it states none (JOBS-filters-more, D-501). */
  employmentType: jobsResultsEmploymentTypeSchema.nullable().optional(),
  postedSalary: jobsResultsPostedSalarySchema.nullable().optional(),
  /**
   * JOBS-full-read (owner, 25 Dec 2026): the last full read that returned this posting; the job page derives
   * validThrough from it and emits none when it is null. Optional and additive, so an older payload still parses.
   */
  lastFullReadAt: z.string().datetime().nullable().optional(),
  /**
   * D-441/D-728: present only when `loc` was sent; true when the job matches that place under the
   * server's place hierarchy. The page still lists every match (loc ranks, never filters).
   */
  locationMatch: z.boolean().optional(),
}).strict();
export type JobsResultsJob = z.infer<typeof jobsResultsJobSchema>;

/**
 * Disjunctive facets: count q + every active filter EXCEPT that dimension's own filter.
 * Read the FULL eligible open catalog, never /api/search's 20 hits or 200 candidates,
 * and aggregate before pagination. A job contributes once per distinct location.
 * Posted counts overlap (day is inside week is inside month); unknown dates are excluded.
 * Sparse counts may exceed the filtered total; none are referrer or availability counts.
 */
export const jobsResultsCompanyFacetSchema = z.strictObject({
  slug: companySlugSchema,
  name: searchJobHitSchema.shape.companyName,
  count: countSchema,
});
export type JobsResultsCompanyFacet = z.infer<typeof jobsResultsCompanyFacetSchema>;

export const jobsResultsFacetsSchema = z.strictObject({
  locations: z.record(z.string().min(1).max(120), countSchema),
  companies: z.array(jobsResultsCompanyFacetSchema).optional(),
  workModes: z.partialRecord(workModeSchema, countSchema),
  levels: z.record(levelKeySchema, countSchema),
  functions: z.partialRecord(jobFunctionSchema, countSchema),
  posted: z.partialRecord(jobsResultsPostedSchema, countSchema),
  // Added by JOBS-filters-more (D-501); optional so an older recorded response or client still parses.
  employmentTypes: z.partialRecord(jobsResultsEmploymentTypeSchema, countSchema).optional(),
  postedSalary: z.partialRecord(jobsResultsPostedSalaryFilterSchema, countSchema).optional(),
  referrer: z.partialRecord(jobsResultsReferrerFilterSchema, countSchema).optional(),
  industries: z.record(industrySchema, countSchema).optional(),
});
export type JobsResultsFacets = z.infer<typeof jobsResultsFacetsSchema>;
export const EMPTY_JOBS_RESULTS_FACETS: JobsResultsFacets = {
  locations: {}, companies: [], workModes: {}, levels: {}, functions: {}, posted: {},
  employmentTypes: {}, postedSalary: {}, referrer: {}, industries: {},
};

/**
 * Full filtered total, then one page ordered publishedAt DESC NULL LAST, id DESC.
 * nextOffset = requested offset + page length when more matches exist and the offset
 * remains within JOBS_RESULTS_MAX_OFFSET; otherwise null. No universal-search cap.
 * Facets and total use the same eligible catalog snapshot, not this response's page.
 */
export const jobsResultsResponseSchema = z.strictObject({
  jobs: z.array(jobsResultsJobSchema).max(JOBS_RESULTS_PAGE_SIZE),
  total: countSchema,
  /** D-441/D-728: matches in the `loc` place (only when `loc` was sent); never larger than total. */
  locationTotal: countSchema.optional(),
  /** D-755/D-452 (8): the newest catalog source fetch time behind this list, ISO datetime; absent when none. */
  updatedAt: z.string().datetime().optional(),
  /** D-772/D-783: the words actually searched when a leading "remote" became the Remote work mode, an inline place was split, or a job-search word ("jobs", "roles") was stripped from a role query. */
  splitQuery: z.string().min(1).max(SEARCH_QUERY_MAX).optional(),
  /** D-772/D-811: the work mode a leading "remote", hybrid or onsite phrase set; absent when no split. */
  splitWorkMode: z.enum(["remote", "hybrid", "onsite"]).optional(),
  /** D-770: the place split from the trailing words of q, as the seeker typed it; absent when no split. */
  splitLocation: z.string().trim().min(1).max(200).optional(),
  /** D-812: the employment-type filter a bare employment-type phrase ("full-time", "contract jobs") set; absent when no split. */
  splitEmploymentType: jobsResultsEmploymentTypeSchema.optional(),
  /** D-892: the job-level filter a career-stage phrase ("fresher engineer", "mid level engineer", "entry level jobs") set; absent when no split. */
  splitLevel: jobLevelSchema.optional(),
  /** D-795: true when the whole query was job-search words plus a place ("jobs in Bengaluru"), answered as that place's jobs with no title words; absent when none. */
  splitPlaceOnly: z.literal(true).optional(),
  /** D-955: true when the whole query was a bare job-search phrase ("jobs", "vacancies", "open positions"), answered as the unfiltered jobs list; absent when none. */
  splitBareJobQuery: z.literal(true).optional(),
  /** D-773: the company name the results are for when a clear company-name typo was forgiven; absent when none. */
  correctedQuery: z.string().trim().min(1).max(160).optional(),
  facets: jobsResultsFacetsSchema,
  nextOffset: offsetSchema.refine(value => value > 0).nullable(),
}).superRefine((value, ctx) => {
  if (value.jobs.length > value.total) {
    ctx.addIssue({ code: "custom", path: ["total"], message: "Total includes every job on this page" });
  }
  if (value.locationTotal !== undefined && value.locationTotal > value.total) {
    ctx.addIssue({ code: "custom", path: ["locationTotal"], message: "Location total stays inside the matches" });
  }
  if (value.splitPlaceOnly === true && value.splitQuery !== undefined) {
    ctx.addIssue({ code: "custom", path: ["splitQuery"], message: "A place-only split has no title words to search" });
  }
  if (value.nextOffset !== null && (value.jobs.length !== JOBS_RESULTS_PAGE_SIZE
    || value.nextOffset < value.jobs.length || value.nextOffset >= value.total)) {
    ctx.addIssue({ code: "custom", path: ["nextOffset"], message: "A next offset follows a full page and stays inside the matches" });
  }
});
export type JobsResultsResponse = z.infer<typeof jobsResultsResponseSchema>;

/**
 * Numbered pages for /jobs (JOBS-numbered-pages, D-612): 1-based page=<n>, 50 roles a page.
 * The window shows the first page, the two pages either side of the current one, an ellipsis and the last page;
 * every page for small totals (seven pages or fewer). A page past the last one clamps to the last page.
 */
export type JobsResultsPageItem = { kind: "page"; page: number } | { kind: "ellipsis"; key: string };
export interface JobsResultsPagination {
  page: number;
  lastPage: number;
  previous: number | null;
  next: number | null;
  items: JobsResultsPageItem[];
}

export function jobsResultsPageCount(total: number): number {
  return Math.max(1, Math.ceil(Math.max(0, total) / JOBS_RESULTS_PAGE_SIZE));
}

/** Offset for a 1-based page, bounded to the API's maximum offset for absurd page numbers. */
export function jobsResultsPageOffset(page: number): number {
  return Math.min((Math.max(1, Math.trunc(page)) - 1) * JOBS_RESULTS_PAGE_SIZE, JOBS_RESULTS_MAX_OFFSET);
}

export function jobsResultsPagination(page: number, total: number): JobsResultsPagination {
  const lastPage = jobsResultsPageCount(total);
  const current = Math.min(Math.max(1, Math.trunc(page) || 1), lastPage);
  const pages = lastPage <= 7
    ? Array.from({ length: lastPage }, (_, index) => index + 1)
    : Array.from(new Set([1, lastPage, ...[current - 2, current - 1, current, current + 1, current + 2]
      .filter(number => number >= 1 && number <= lastPage)])).sort((a, b) => a - b);
  const items: JobsResultsPageItem[] = [];
  let previousPage = 0;
  for (const number of pages) {
    if (previousPage > 0 && number - previousPage > 1) items.push({ kind: "ellipsis", key: `ellipsis-${previousPage}-${number}` });
    items.push({ kind: "page", page: number });
    previousPage = number;
  }
  return {
    page: current,
    lastPage,
    previous: current > 1 ? current - 1 : null,
    next: current < lastPage ? current + 1 : null,
    items,
  };
}

export const JOBS_RESULTS_URL_ERROR = "This search link has an invalid filter or job selection. Reset the search to continue.";
const SINGLE_FILTER_KEYS = ["location", "loc", "workMode", "level", "function", "posted", "employmentType", "postedSalary", "referrer", "industry", "sort", "exact"] as const;

export interface ParsedJobsResultsUrl {
  filters: JobsResultsFilters;
  selectedId: number | null;
  page: number;
  error: string | null;
}

/** Reads /jobs URL state once for both the browser page and the server-rendered HTML (JOBS-numbered-pages, D-612). */
export function readJobsResultsUrl(search: string): ParsedJobsResultsUrl {
  const params = new URLSearchParams(search);
  const q = params.get("q") ?? params.get("query") ?? "";
  const companies = params.getAll("company");
  const parsed = jobsResultsQuerySchema.safeParse({
    q,
    ...(companies.length > 0 ? { company: companies } : {}),
    ...Object.fromEntries(SINGLE_FILTER_KEYS.filter(key => params.has(key)).map(key => [key, params.get(key)])),
  });
  const rawPage = params.get("page");
  const page = rawPage === null ? { success: true as const, data: 1 } : jobsResultsPageSchema.safeParse(rawPage);
  const rawId = params.get("job");
  const selectedId = rawId === null ? null : Number(rawId);
  const invalidId = rawId !== null && (!/^[1-9]\d*$/.test(rawId) || !Number.isSafeInteger(selectedId));
  const repeated = ["q", "query", "job", "page", ...SINGLE_FILTER_KEYS].some(key => params.getAll(key).length > 1);
  if (!parsed.success || !page.success || invalidId || repeated) {
    return { filters: { q, location: undefined, industry: undefined }, selectedId: null, page: 1, error: JOBS_RESULTS_URL_ERROR };
  }
  const { offset: _offset, loc, ...rest } = parsed.data;
  // D-1029: location (the strict filter) wins when both arrive; a ranked place never doubles a filter.
  const filters = rest.location !== undefined || loc === undefined ? rest : { ...rest, loc };
  return { filters, selectedId, page: page.data, error: null };
}

/**
 * D-1029: the one located-jobs no-match sentence shared by the /explore paged list and /jobs:
 * an empty in-place section says whether other places hold jobs on this page, never implying the place is empty.
 */
export function locatedJobsNoMatchSentence(location: string, locationTotal: number | undefined, hasElsewhere: boolean): string {
  const suffix = hasElsewhere ? " Here are jobs in other locations." : "";
  return locationTotal !== undefined && locationTotal > 0
    ? `No more jobs in ${location} on this page.${suffix}`
    : `No matching jobs in ${location} right now.${suffix}`;
}

/** Canonical /jobs query string: page 1 and the default sort are omitted, so a filter change resets to page 1. */
export function buildJobsResultsSearch(filters: JobsResultsFilters, selectedId: number | null = null, page = 1): string {
  const parsed = jobsResultsQuerySchema.parse(filters);
  const parsedPage = jobsResultsPageSchema.parse(page);
  const params = new URLSearchParams();
  if (parsed.q) params.set("q", parsed.q);
  // ANALYTICS-search-executed-route: only the Explore paged read passes explore=1 through fetchJobsResultsPage;
  // readJobsResultsUrl never reads it, so a public /jobs URL never carries it.
  if (parsed.explore === "1") params.set("explore", "1");
  for (const slug of parsed.company ?? []) params.append("company", slug);
  for (const key of SINGLE_FILTER_KEYS) {
    const value = parsed[key];
    // D-1029: location and loc are mutually exclusive in a /jobs URL; the strict filter wins.
    if (key === "loc" && parsed.location !== undefined) continue;
    if (value !== undefined && !(key === "sort" && value === "newest")) params.set(key, String(value));
  }
  if (parsedPage > 1) params.set("page", String(parsedPage));
  if (selectedId !== null) {
    if (!Number.isSafeInteger(selectedId) || selectedId <= 0) throw new Error(JOBS_RESULTS_URL_ERROR);
    params.set("job", String(selectedId));
  }
  return params.size ? `?${params.toString()}` : "";
}

/** Real /jobs link for a numbered page (used by the page links and the server-rendered HTML). */
export function jobsResultsPageHref(filters: JobsResultsFilters, page: number, selectedId: number | null = null): string {
  return `/jobs${buildJobsResultsSearch(filters, selectedId, page)}`;
}
