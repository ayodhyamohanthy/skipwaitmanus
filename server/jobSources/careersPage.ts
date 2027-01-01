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
import { careerIo, perOrgCareerIo, permittedCareerRead } from "./careerRead";
import { parseJobPage } from "../careersSiteJsonLd";
import { refusedCareerHost } from "./sourceAdmission";
import type { NormalizedCatalogJob } from "./greenhouse";
import type { FetchJobBoardResult } from "./greenhouse";

/**
 * JOBS-careers-page-per-org (D-1127, owner, 24 Dec 2026): a board host that serves one sitemap per employer, such as
 * jobs.deel.com/deel/sitemap.xml, names no careers page on the apex domain, so the careers-site probe correctly
 * answers "none" for it. Its job pages are still public, robots-permitted and carry schema.org JobPosting, so this
 * reader enumerates them from that sitemap and reads them through the same parser the probe uses.
 *
 * 250 pages is the cap: above it the read is refused with the real count, never truncated, because a truncated list
 * would silently close real openings. A page that cannot be read refuses the whole read for the same reason - the
 * refusal names how many were reached so an administrator can see why.
 */
export const PER_ORG_SITEMAP_JOB_MAX = 250;
/**
 * How long a per-org read may take before it is refused rather than published short (owner, 24 Dec 2026).
 *
 * Ten minutes, and this path is slower than every other by design: it reads one page per posting at the per-org
 * pace of two a second, so Deel's 218 postings measured 219 s end to end. Ninety seconds would have cut a board
 * that reads perfectly well. Ten minutes covers the 250-page cap at that pace (125 s) with room for a slow host,
 * and stays under the sweep's own fifteen-minute lease. A read that passes the deadline is refused with the number
 * of pages it reached, never truncated: a partial list published as the whole board would close real openings.
 */
export const PER_ORG_SITEMAP_DEADLINE_MS = 10 * 60_000;

/** The sitemap paths a per-org board host publishes, from its own robots.txt convention (`/<orgSlug>/sitemap.xml`). */
export function perOrgSitemapCandidates(host: string): string[] {
  if (!host.startsWith("jobs.")) return [];
  const apexLabel = host.slice("jobs.".length).split(".")[0];
  if (!apexLabel) return [];
  return Array.from(new Set([apexLabel])).map(label => `https://${host}/${label}/sitemap.xml`);
}

function sitemapLocs(xml: string): string[] {
  const out: string[] = [];
  for (const match of Array.from(xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi))) out.push(match[1]);
  return out;
}

/** How many pages this path reads at once: four, because the fetch is the cost and the interval already paces them. */
export const PER_ORG_READ_CONCURRENCY = 4;

/**
 * Read a list of job pages with bounded overlap. A 404/410 is a closed posting and is skipped; any other failure
 * counts as a failure, so a partial list is refused rather than published short.
 */
async function readPagesInFlight(
  io: BoardIo, pages: string[], company: DiscoveredCompanyRef, concurrency: number, onRefused: () => void,
  deadlineAt: number = Date.now() + PER_ORG_SITEMAP_DEADLINE_MS,
): Promise<{ jobs: NormalizedCatalogJob[]; read: number; failed: number; timedOut: boolean }> {
  const jobs = new Map<string, NormalizedCatalogJob>();
  let cursor = 0, read = 0, failed = 0, timedOut = false;
  const worker = async () => {
    for (;;) {
      // PER_ORG_SITEMAP_DEADLINE_MS: no new page starts past the deadline, and a read that reaches it is refused.
      if (Date.now() >= deadlineAt) { timedOut = true; return; }
      const index = cursor++;
      if (index >= pages.length) return;
      const url = pages[index];
      const page = await permittedCareerRead(io, url, "text");
      if (!page.ok) {
        if (page.reason === "http_error" && (page.status === 404 || page.status === 410)) { read += 1; continue; }
        if (page.reason === "http_error" && (page.status === 429 || page.status === 403)) onRefused();
        failed += 1;
        continue;
      }
      if (!("text" in page)) { failed += 1; continue; }
      try {
        const found = parseJobPage(page.text, url, Date.now(), company);
        read += 1;
        for (const job of found) if (!jobs.has(job.applyUrl)) jobs.set(job.applyUrl, job);
      } catch { failed += 1; }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, concurrency) }, worker));
  return { jobs: Array.from(jobs.values()), read, failed, timedOut };
}

async function readPerOrgSitemapJobs(
  host: string, fallbackIo: BoardIo, deadlineMs: number = PER_ORG_SITEMAP_DEADLINE_MS, injectedIo?: BoardIo,
): Promise<FetchJobBoardResult | null> {
  const candidates = perOrgSitemapCandidates(host);
  if (!candidates.length) return null;
  // D-1127: two requests a second is asked for only here. The first 429 or 403 drops the rest of the read back to the
  // default one per second rather than pushing through a refusal.
  // A caller that injects an io gets that io, primary and fallback alike; production injects nothing and reads on the
  // per-org pace.
  let io = injectedIo ?? perOrgCareerIo;
  const slowed = () => { io = fallbackIo; };
  // The org slug names the employer on its own board ("deel" for jobs.deel.com), which is what a posting's
  // hiringOrganization has to match; the host alone would never match a company name.
  const orgSlug = host.slice("jobs.".length).split(".")[0];
  const company: DiscoveredCompanyRef = { name: orgSlug, domain: host };
  for (const sitemapUrl of candidates) {
    const page = await permittedCareerRead(io, sitemapUrl, "text");
    if (!page.ok) { if (page.reason === "http_error" && (page.status === 429 || page.status === 403)) slowed(); continue; }
    if (!("text" in page)) continue;
    // A per-org board sitemap lists job pages by definition, and its paths ("/deel/job-details/<id>/overview") are
    // not the /jobs/ shapes jobPageCandidates looks for, so the same host plus a "job" path is the test here.
    const jobPages = sitemapLocs(page.text).filter(loc => {
      try { const url = new URL(loc); return url.hostname === host && /job/i.test(url.pathname); } catch { return false; }
    }).slice(0, PER_ORG_SITEMAP_JOB_MAX * 2);
    if (!jobPages.length) continue;
    // D-1127: four pages in flight, not 218 in series. The interval stays as it is; only the overlap changes, and the
    // first 429 or 403 drops the rest of the read back to the serial default (slowed()).
    const harvest = await readPagesInFlight(io, jobPages, company, PER_ORG_READ_CONCURRENCY, () => slowed(), Date.now() + deadlineMs);
    if (harvest.timedOut) {
      return { ok: false, reason: "http_error", detail: `the sitemap at ${sitemapUrl} lists ${jobPages.length} job pages; the read reached ${harvest.read} of them within the ${Math.round(deadlineMs / 60_000)}-minute per-org deadline, so a partial list is not published` };
    }
    if (harvest.jobs.length && !harvest.failed) {
      return { ok: true, notModified: false, jobs: harvest.jobs, bytes: 0, etag: null };
    }
    if (harvest.failed) {
      return { ok: false, reason: "http_error", detail: `the sitemap at ${sitemapUrl} lists ${jobPages.length} job pages; ${harvest.read} were read, ${harvest.failed} could not be, so a partial list is not published` };
    }
    return { ok: false, reason: "http_error", detail: `the sitemap at ${sitemapUrl} lists ${jobPages.length} job page(s) and none carried schema.org JobPosting data` };
  }
  return null;
}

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
  opts: { io?: BoardIo; perOrgDeadlineMs?: number } = {},
): Promise<FetchJobBoardResult> {
  const host = careersPageHost(source.boardToken);
  if (!host) return { ok: false, reason: "invalid_input" };
  // D-1211: a site whose own terms forbid automated reading, or whose pages challenge our client, is refused before
  // any request, robots.txt included. The detail names the entry and its evidence so an administrator sees why.
  const refused = refusedCareerHost(host);
  if (refused) {
    return { ok: false, reason: "refused_host",
      detail: `${refused.host} is not read (${refused.kind === "terms" ? "its own terms forbid it" : "its pages challenge our client"}, measured ${refused.measured}, ${refused.evidenceUrl}, D-1211)` };
  }
  const company: DiscoveredCompanyRef = { name: host, domain: host };
  const site = await detectCareersSite(company, opts.io ? { io: opts.io } : {});
  if (site.schemaJobs) return { ok: true, notModified: false, jobs: site.schemaJobs, bytes: 0, etag: null };
  if (site.state === "none") {
    // D-1127: the apex names no careers page, so try the board host's own per-org sitemap before calling it empty.
    const perOrg = await readPerOrgSitemapJobs(host, opts.io ?? careerIo, opts.perOrgDeadlineMs ?? PER_ORG_SITEMAP_DEADLINE_MS, opts.io);
    if (perOrg) return perOrg;
    return { ok: true, notModified: false, jobs: [], bytes: 0, etag: null };
  }
  // The reader's own line travels with the refusal: "http_error" alone told an administrator nothing about why a
  // real careers page (career.spendesk.com, 10 open roles) produced no jobs.
  return { ok: false, reason: "http_error", ...(site.detail ? { detail: site.detail } : {}) };
}
