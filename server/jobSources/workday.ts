// Workday career-site adapter (issue #4521, SEARCH-jobs-workday). Workday serves a career site through an
// unauthenticated JSON search endpoint:
//
//   POST https://<tenant>.wd<N>.myworkdayjobs.com/wday/cxs/<tenant>/<site>/jobs
//   {"appliedFacets":{},"limit":20,"offset":N,"searchText":"<term>"}
//   -> {"total":<int>,"jobPostings":[{"title","externalPath","postedOn","bulletFields":["<reqId>","<location>"]}]}
//
// Two traps, both measured on Accenture on 22 Dec 2026:
//   1. `total` is not the match count. An empty search and a search for "designer" both report 2000, which is a cap on
//      the whole board rather than the size of the result set.
//   2. `total` is unreliable after the first page: with an empty search at offset 20 the API reported 0 while still
//      returning 20 postings.
// So the reader pages until a page comes back SHORT and never stops on `total`. Trusting a portal's own total is the
// failure the SuccessFactors reader was fixed for on the same night; this provider repeats the trap in a different shape.
//
// The token is the host the postings live on plus one path segment, because one Workday tenant hosts several career
// sites (Accenture runs AccentureCareers, AccentureLeadershipCareers, AvanadeCareers and AvanadeLeadershipCareers on one
// host). A bare host is still a valid token shape for every provider that only needs a host, so this widens the token
// shape additively rather than changing it: `workdayTargetOf` accepts both and reports which it read.
import type { NormalizedCatalogJob, FetchJobBoardResult } from "./greenhouse";
import { fetchGuardedWorkdayJobs, type GuardedFetchOptions } from "./fetch";
import { isSourceAdmitted, workdayTargetAdmitted } from "./sourceAdmission";

export const WORKDAY_PAGE_SIZE = 20;
/** A page cap, not a total: the reader stops on a short page, so this only bounds a board that never ends. */
export const WORKDAY_MAX_PAGES = 200;

const HOST = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const SITE = /^[A-Za-z0-9._-]{1,64}$/;

export type WorkdayTarget = {
  /** The host the postings live on, lowercased: `accenture.wd103.myworkdayjobs.com`. */
  host: string;
  /** The career site on that host: `AccentureCareers`. Null when the token carried only a host. */
  site: string | null;
  /** The tenant the CXS path needs: the host's first label, `accenture`. */
  tenant: string;
};

/**
 * The target a Workday source names. Two shapes are accepted, and only these:
 *   `host`                  - the bare host, which every provider that needs only a host still uses (D-1025);
 *   `host/site`             - one path segment, which is what Workday needs.
 * Anything else (a scheme, a deeper path, a trailing slash, a port, a query) is refused rather than cleaned up.
 */
export function workdayTargetOf(token: string): WorkdayTarget | null {
  const raw = (token ?? "").trim();
  if (!raw || raw.includes("://") || raw.includes("?") || raw.includes("#") || raw.includes(":")) return null;
  const parts = raw.split("/");
  if (parts.length > 2) return null;
  const host = parts[0].toLowerCase();
  if (!HOST.test(host)) return null;
  const site = parts.length === 2 ? parts[1] : null;
  if (parts.length === 2 && !SITE.test(site as string)) return null;
  const tenant = host.split(".")[0];
  return { host, site, tenant };
}

/** The search endpoint for one page. Refuses a target with no site: the site cannot be guessed from the host. */
export function workdaySearchUrl(target: WorkdayTarget): string | null {
  if (!target.site) return null;
  return `https://${target.host}/wday/cxs/${target.tenant}/${target.site}/jobs`;
}

/** The public page of one posting, which is where the JSON-LD JobPosting block lives. */
export function workdayPostingUrl(target: WorkdayTarget, externalPath: string): string | null {
  if (!target.site) return null;
  const path = (externalPath ?? "").trim();
  if (!path.startsWith("/job/") || path.includes("..")) return null;
  return `https://${target.host}/en-US/${target.site}${path}`;
}

/** The search body for one page. The term is the caller's; the rest is fixed. */
export function workdaySearchBody(searchText: string, offset: number): string {
  const start = Number.isFinite(offset) && offset > 0 ? Math.floor(offset) : 0;
  return JSON.stringify({ appliedFacets: {}, limit: WORKDAY_PAGE_SIZE, offset: start, searchText: searchText ?? "" });
}

type WorkdayPosting = { title?: unknown; externalPath?: unknown; postedOn?: unknown; bulletFields?: unknown };

/** The postings on one page, or null when the payload is not a Workday search response at all. */
export function workdayPagePostings(payload: unknown): WorkdayPosting[] | null {
  if (!payload || typeof payload !== "object") return null;
  const postings = (payload as { jobPostings?: unknown }).jobPostings;
  return Array.isArray(postings) ? (postings as WorkdayPosting[]) : null;
}

/** One posting as a catalog job. The list carries no description, no real date and no work mode, so none is invented. */
export function workdayJobOf(target: WorkdayTarget, posting: WorkdayPosting): NormalizedCatalogJob | null {
  const title = typeof posting.title === "string" ? posting.title.trim() : "";
  const externalPath = typeof posting.externalPath === "string" ? posting.externalPath.trim() : "";
  if (!title || !externalPath) return null;
  const applyUrl = workdayPostingUrl(target, externalPath);
  if (!applyUrl) return null;
  const fields = Array.isArray(posting.bulletFields) ? posting.bulletFields.filter((value): value is string => typeof value === "string") : [];
  const reqId = fields[0]?.trim();
  const location = fields[1]?.trim();
  const externalId = reqId || externalPath.split("/").filter(Boolean).pop() || externalPath;
  return {
    externalId,
    title,
    rawLocation: location ?? null,
    locations: location ? [location] : [],
    workMode: "unknown",
    department: null,
    applyUrl,
    snippet: "",
    // "Posted 18 Days Ago" is not a date. The posting page's JSON-LD carries the real one, and that is the verified read.
    publishedAt: null,
  };
}

/**
 * Reads a Workday career site: page after page until a page comes back with fewer rows than asked for, or the page cap
 * is reached. `total` is read for nothing and never ends the read.
 */
export async function fetchWorkdayJobBoard(
  source: { provider: string; boardToken: string; evidenceUrl?: string },
  opts: { fetchImpl?: GuardedFetchOptions["fetchImpl"]; maxPages?: number; searchText?: string } = {}
): Promise<FetchJobBoardResult> {
  const target = workdayTargetOf(source.boardToken);
  const url = target ? workdaySearchUrl(target) : null;
  if (!target || !url) return { ok: false, reason: "invalid_input" };
  if (!workdayTargetAdmitted(target) || !isSourceAdmitted("workday", `${target.host}/${target.site}`)) return { ok: false, reason: "invalid_input" };
  const pages = Math.max(1, Math.min(opts.maxPages ?? WORKDAY_MAX_PAGES, WORKDAY_MAX_PAGES));
  const searchText = opts.searchText ?? "";
  const jobs: NormalizedCatalogJob[] = [];
  const seen = new Set<string>();
  let bytes = 0;
  for (let page = 0; page < pages; page += 1) {
    const read = await fetchGuardedWorkdayJobs(url, workdaySearchBody(searchText, page * WORKDAY_PAGE_SIZE), {
      allowedHost: [target.host], fetchImpl: opts.fetchImpl,
    });
    if (!read.ok) return page === 0 ? { ok: false, reason: read.reason } : { ok: true, notModified: false, jobs, bytes, etag: null };
    bytes += read.bytes;
    const postings = workdayPagePostings(read.payload);
    if (!postings) return page === 0 ? { ok: false, reason: "invalid_payload" } : { ok: true, notModified: false, jobs, bytes, etag: null };
    for (const posting of postings) {
      const job = workdayJobOf(target, posting);
      if (job && !seen.has(job.externalId)) { seen.add(job.externalId); jobs.push(job); }
    }
    // The only stop that means anything: a page shorter than the page size. `total` is ignored on purpose.
    if (postings.length < WORKDAY_PAGE_SIZE) break;
  }
  return { ok: true, notModified: false, jobs, bytes, etag: null };
}
