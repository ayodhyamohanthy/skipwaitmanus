// JOBS-careers-page (owner, 22 Dec 2026): a company that keeps its jobs on its own site rather than on a
// readable board can be registered as a catalog source. Deel, Freshworks and KPMG are three of the five
// biggest empty company pages, and none of them can be wired until this exists: on 22 Dec 2026
// POST /api/admin/job-sources with provider careers_page answered 400 "Invalid job source" for
// www.deel.com, deel.com and the posting URL alike, because the provider was not in the catalog enum and
// fetchJobBoard had no branch for it.
//
// This is not a new interface and it does not widen what may be read. It composes the own-domain reader the
// discovered-jobs pipeline already uses under the same admission ("schema" in sourceAdmission.ts): the
// careers-site probe (server/careersSite.ts) walks the company's own pages under robots.txt and the terms
// rules (D-452 (4), D-465), and server/careersSiteJsonLd.ts parses schema.org JobPosting into catalog jobs.
// What was missing was only the reach: a provider an administrator can name.
import type { DiscoveredCompanyRef } from "../../shared/discoveredJobs";
import type { BoardIo } from "../discoveredJobBoards";
import { detectCareersSite } from "../careersSite";
import type { FetchJobBoardResult } from "./greenhouse";

/** A hostname, not a URL: the source's token is the company's own host. */
const HOSTNAME = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/;

/**
 * The host a careers_page source reads, or null when the token is not a host.
 * `www.deel.com`, `deel.com` and `https://www.deel.com/careers` are one source, not three: the leading
 * `www.` is dropped and any path, query or fragment is ignored, so an administrator cannot register the
 * same site twice under two tokens.
 */
export function careersPageHost(token: string): string | null {
  const bare = String(token ?? "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/[/?#].*$/, "");
  const host = bare.replace(/^www\./, "");
  return HOSTNAME.test(host) ? host : null;
}

/**
 * Read a company's own site as a catalog board.
 *
 * `schemaJobs` is a complete list read from the company's own job pages, so a site that answers with no
 * postings is a real empty answer (`state: "none"`), never an error; a site we could not finish reading is
 * `http_error`, so a partial read can never be published as the whole board. `bytes` is 0 because these
 * reads go through the shared careers-site cache, which does not report its byte count here; it is not a
 * measurement of the page.
 */
export async function fetchCareersPageJobBoard(
  source: { provider: string; boardToken: string; evidenceUrl?: string },
  opts: { io?: BoardIo } = {},
): Promise<FetchJobBoardResult> {
  const host = careersPageHost(source.boardToken);
  if (!host) return { ok: false, reason: "invalid_input" };
  const company: DiscoveredCompanyRef = { name: host, domain: host };
  const site = await detectCareersSite(company, opts.io ? { io: opts.io } : {});
  if (site.schemaJobs) return { ok: true, notModified: false, jobs: site.schemaJobs, bytes: 0, etag: null };
  if (site.state === "none") return { ok: true, notModified: false, jobs: [], bytes: 0, etag: null };
  // The reader's own line travels with the refusal: "http_error" alone told an administrator nothing about why a
  // real careers page (career.spendesk.com, 10 open roles) produced no jobs.
  return { ok: false, reason: "http_error", ...(site.detail ? { detail: site.detail } : {}) };
}
