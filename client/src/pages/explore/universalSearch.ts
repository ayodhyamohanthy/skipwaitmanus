// SEARCH-universal (D-394): the client side of GET /api/search. One box takes
// a job title, a job link, a company name or a company website; the answer is
// parsed with the route's own strict schema, so a shape the server would not
// send is an error, never a half-rendered result.
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { DiscoveredCompany } from "@shared/companies";
import type { CompanyTypoSuggestion } from "@shared/companyTypos";
import { isBareJobSearchQuery, isRemoteJobsQuery } from "@shared/jobsResults";
import { searchQuerySchema, searchResponseSchema, type SearchJobHit, type SearchJobLink, type SearchResponse } from "@shared/search";
import { searchRequest } from "@/lib/searchRequest";

export const UNIVERSAL_SEARCH_DEBOUNCE_MS = 250;

/** The route answers 400 for invalid input; retrying the same request cannot succeed. */
class UniversalSearchInvalidError extends Error {
  constructor() { super("Invalid search"); this.name = "UniversalSearchInvalidError"; }
}
export const isUniversalSearchInvalid = (error: unknown): boolean => error instanceof UniversalSearchInvalidError;
/** The route's own contract, read client-side so a query it would refuse is never sent (no silent truncation). */
const acceptedByRoute = (q: string) => searchQuerySchema.safeParse({ q }).success;

/**
 * SEARCH-company-typos (D-498): "correct" asks for typo help (typos=1) and "exact" for the typed words only
 * ("Search instead for …"). Only a caller that shows the correction line asks: a correction is never silent.
 */
export type UniversalSearchTypos = "off" | "correct" | "exact";

/**
 * One `q`, trimmed, and the seeker's location when set (D-441); the response is parsed with the route's own strict schema.
 * `locationDefault` (D-514/D-441, BUG-2671) marks `location` as only the connection's country default, so a place
 * typed in `q` still splits from the phrase and wins. Explore also requests the inline-place verdict without
 * a saved place; direct lookups for the composer and catalog keep the original representation.
 */
export async function fetchUniversalSearch(query: string, location: string = "", typos: UniversalSearchTypos = "off", signal?: AbortSignal, locationDefault = false, inlineLocationDetails = false): Promise<SearchResponse> {
  const q = query.trim();
  const loc = location.trim();
  const params: Record<string, string> = loc
    ? { q, loc, locationDetails: "1", ...(locationDefault ? { locDefault: "1" } : {}) }
    : { q, ...(inlineLocationDetails ? { locationDetails: "1" } : {}) };
  if (typos !== "off") params.typos = "1";
  if (typos === "exact") params.exact = "1";
  return searchRequest("/api/search", new URLSearchParams(params), searchResponseSchema, { invalidError: () => new UniversalSearchInvalidError(), signal });
}

function useDebounced(value: string, ms: number): string {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(value), ms);
    return () => window.clearTimeout(timer);
  }, [value, ms]);
  return settled;
}

/**
 * SEARCH-board-job-link (D-763): a pasted job link that matched nothing must not tell the seeker to
 * "Paste a <url> job link"; it carries the link to /ask?jobUrl=... and says so honestly.
 * SEARCH-company-careers-query (D-765): a text query that matched nothing is not a job link either,
 * so the line says "Paste a job link to request a referral" without calling the query a link.
 */
export interface SearchNoMatchLine {
  href: string;
  label: string;
  note?: string;
}
export function searchNoMatchLine(query: string, kind: SearchResponse["kind"] | null): SearchNoMatchLine {
  const text = query.trim();
  if (kind !== "job-link") return { href: "/ask", label: "Paste a job link to request a referral" };
  return {
    href: `/ask?jobUrl=${encodeURIComponent(text)}`,
    label: "Request a referral with this job link",
    note: "We couldn’t match this link to an open job in our catalog.",
  };
}

export type UniversalSearchStatus = "idle" | "loading" | "error" | "invalid" | "ready";
/** "too-long" when the shared schema refuses it (never sent, never truncated); "refused" when the route answered 400 to a query the schema accepts. */
export type UniversalSearchInvalidReason = "too-long" | "refused";

export interface UniversalSearchState {
  status: UniversalSearchStatus;
  /** The trimmed query the state answers (empty while idle). */
  query: string;
  /** D-441: the location the answer ranked first ("" for none). */
  location?: string;
  /** D-514/D-441 (BUG-2671): the place the answer actually ranked first when it differs from `location`,
   * because a place typed in the one box won over the connection's country default. */
  rankedLocation?: string;
  /** SEARCH-universal (D-463, D-441): the server's own verdict for the effective location - "none" means a
   * successful catalog search found no jobs in that place. Never inferred from a zero result count here. */
  locationState?: "matched" | "none" | "unavailable";
  /** D-759: the words the server actually searched when it split an inline place from the query; absent when no split. */
  rankedQuery?: string;
  /** D-777: a bare remote-job phrase ("remote jobs", "remote roles", "remote work") answered the Remote work-mode list. */
  remoteJobs?: boolean;
  /** D-811/D-813: the work mode a phrase set ("hybrid jobs", "onsite jobs", "work from office", "remote in india"); absent when none. */
  splitWorkMode?: "remote" | "hybrid" | "onsite";
  /** D-811: the role words the server searched when a hybrid/onsite phrase set the work mode; absent for a bare phrase. */
  splitQuery?: string;
  /** D-795: the whole query was job-search words plus a place ("jobs in Bengaluru") and the server answered that place's jobs with no title words. */
  splitPlaceOnly?: boolean;
  /** D-812: the employment-type filter a bare employment-type phrase ("full-time", "contract jobs") set. */
  splitEmploymentType?: SearchResponse["splitEmploymentType"];
  /** D-892: the job-level filter a career-stage phrase ("fresher engineer", "mid level engineer") set. */
  splitLevel?: SearchResponse["splitLevel"];
  /** D-813: the place the Remote work mode was read in ("remote in india" -> "india"); absent when no split. */
  splitLocation?: string;
  /** What the server decided the input is; null until an answer arrives. */
  kind: SearchResponse["kind"] | null;
  /** Directory companies (the typeahead's suggestions), presence included. */
  suggestions: SearchResponse["companies"];
  /** Worldwide candidates the directory does not hold. */
  discovered: DiscoveredCompany[];
  /** "degraded" means worldwide search was limited, so an empty `discovered` is not "no such company". */
  discoveryState?: "ok" | "degraded";
  /** The posting URL's resolution when the input was a job link. */
  jobLink: SearchJobLink | null;
  /** Open catalog jobs for a title or keyword, newest first. */
  jobs: SearchJobHit[];
  /** "unavailable" when no job source is live: an empty `jobs` then says nothing about the query. */
  catalogState: "ok" | "unavailable";
  /** D-755/D-452 (8): the newest catalog source fetch time behind the job hits, ISO datetime; absent when none. */
  updatedAt?: string;
  /** D-498: the company the results are for when the server corrected a clear typo; null or absent otherwise. */
  correctedQuery?: string | null;
  /** D-498: up to three companies the seeker may have meant, when no one was clearly meant; absent means none. */
  didYouMean?: readonly CompanyTypoSuggestion[];
  /** SEARCH-company-alias-abbreviations: the shorthand resolved to this company, when it did. */
  aliasFor?: { query: string; slug: string; name: string } | null;
  /** The settled query got an answer with no company, no job and no resolved link. */
  noMatch: boolean;
  /** Set only while status is "invalid". */
  invalidReason?: UniversalSearchInvalidReason;
  /** Truthful recovery copy, set only after a terminal request failure. */
  errorMessage?: string;
  /** Re-runs the settled query (the error state's retry line). */
  retry(): void;
}

/**
 * Debounced 250 ms, at least one non-space character; a failed request is the error state, never a fake empty answer.
 * `typos` (D-498): `exactQuery` is the query the seeker chose to search exactly; only that query skips correction.
 * `locationDefault` (D-514/D-441, BUG-2671): `preferredLocation` is only the connection's country default.
 */
export function useUniversalSearch(input: string, enabled: boolean, preferredLocation: string = "", typos?: { exactQuery: string | null }, locationDefault = false): UniversalSearchState {
  const typed = input.trim();
  const query = useDebounced(typed, UNIVERSAL_SEARCH_DEBOUNCE_MS);
  const location = preferredLocation.trim();
  const defaulted = locationDefault && location.length > 0;
  const mode: UniversalSearchTypos = !typos ? "off" : typos.exactQuery !== null && typos.exactQuery.trim() === query ? "exact" : "correct";
  const result = useQuery({
    // The key gains the mode and the default marker only when a caller asks for them, so every other cache is unchanged.
    queryKey: [
      "universal-search", query, location,
      ...(mode === "off" ? [] : [mode]),
      ...(defaulted ? ["default"] : []),
    ] as readonly string[],
    queryFn: ({ signal }) => fetchUniversalSearch(query, location, mode, signal, defaulted, true),
    enabled: enabled && query.length >= 1 && acceptedByRoute(query),
    staleTime: 60_000,
    retry: false,
    networkMode: "always",
  });
  const retry = () => { void result.refetch(); };
  const empty = {
    location,
    kind: null, suggestions: [] as SearchResponse["companies"], discovered: [] as DiscoveredCompany[],
    jobLink: null, jobs: [] as SearchJobHit[], catalogState: "unavailable" as const,
    correctedQuery: null, didYouMean: [] as CompanyTypoSuggestion[], aliasFor: null, noMatch: false, retry,
  };
  if (!enabled || typed.length === 0) return { status: "idle", query: "", ...empty };
  if (query === typed && !acceptedByRoute(query)) return { status: "invalid", invalidReason: "too-long", query, ...empty };
  if (query !== typed || result.isFetching || result.isPending) return { status: "loading", query: typed, ...empty };
  if (result.isError && isUniversalSearchInvalid(result.error)) return { status: "invalid", invalidReason: "refused", query, ...empty };
  if (result.isError) return { status: "error", errorMessage: result.error.message, query, ...empty };
  const data = result.data;
  // A degraded discovery or unavailable catalog says nothing about whether the query matches.
  const noMatch = data.companies.length === 0 && data.discovered.length === 0 && data.jobs.length === 0 && data.jobLink === null && data.discoveryState !== "degraded" && data.catalogState === "ok";
  return {
    status: "ready", query, location, rankedLocation: data.locationResult?.location, locationState: data.locationResult?.state, rankedQuery: data.splitPlaceOnly || data.splitEmploymentType || (data.splitLevel !== undefined && data.splitQuery === undefined) ? "" : data.splitQuery ?? data.locationResult?.query, remoteJobs: Boolean(data.kind === "job-title" && isRemoteJobsQuery(query) && data.locationResult), splitWorkMode: data.splitWorkMode, splitQuery: data.splitQuery, splitPlaceOnly: data.splitPlaceOnly === true || undefined, splitLocation: data.splitLocation, splitEmploymentType: data.splitEmploymentType, splitLevel: data.splitLevel, kind: data.kind, suggestions: data.companies, discovered: data.discovered,
    discoveryState: data.discoveryState, jobLink: data.jobLink, jobs: data.jobs, catalogState: data.catalogState,
    updatedAt: data.updatedAt,
    correctedQuery: data.correctedQuery ?? null, didYouMean: data.suggestions ?? [], aliasFor: data.aliasFor ?? null, noMatch, retry,
  };
}

/** The server answers places lowercased ("bengaluru"); a person reads this sentence, so each word is capitalised. */
function displayPlace(value: string | undefined): string {
  const place = (value ?? "").trim();
  if (!place) return "";
  return place.replace(new RegExp("(^|[\\s-])(\\p{L})", "gu"), (_all: string, lead: string, letter: string) => lead + letter.toUpperCase());
}

/**
 * SEARCH-universal (D-463, D-441): the city-empty line above the list, built only from the server's own
 * verdict (`locationResult.state === "none"`). A zero-length list never produces it on its own, so a
 * degraded or unavailable catalog can never be reported as "no jobs in this city".
 */
export function cityEmptyNotice(state: Pick<UniversalSearchState, "kind" | "locationState" | "rankedLocation" | "rankedQuery" | "query" | "jobs" | "splitPlaceOnly" | "remoteJobs" | "splitWorkMode">): string | null {
  if (state.kind !== "job-title" || state.locationState !== "none") return null;
  if (state.splitPlaceOnly || state.remoteJobs || state.rankedQuery === "" || (state.splitWorkMode && !state.rankedQuery)) return null;
  const place = displayPlace(state.rankedLocation);
  const words = (state.rankedQuery ?? state.query).trim() || "matching";
  if (!place || isBareJobSearchQuery(words) || /https?:\/\/|^www\./i.test(words)) return null;
  // "Showing other cities" is only said when another city's jobs are actually on the page: with nothing to
  // show, the no-match line already speaks and a promise of alternatives would be untrue.
  return state.jobs.length > 0
    ? `No ${words} jobs in ${place} yet. Showing other cities.`
    : `No ${words} jobs in ${place} yet.`;
}
