// JOBS-radancy (owner, 22 Dec 2026): Radancy runs the careers pages of a lot of large employers, and Ford is the
// first one the live data picked - 810 postings, India roles among them, and no challenge in the way. The shape below
// is Radancy's, not Ford's: a host is the only thing a tenant supplies, so the same reader takes the next employer.
//
// What a Radancy career site serves (measured on www.careers.ford.com, 22 Dec 2026):
//
//   GET https://<host>/en/search-jobs?p=<n>         server-rendered, ~15 postings a page
//   -> <a class="search-results-list__job-link" href="/en/job/<city>/<slug>/<employerId>/<jobId>"
//        data-job-id="<jobId>">Senior Manager, Propulsion System Calibration</a>
//      <li class="search-results-list__job-info job-location"> Allen Park, Michigan </li>
//      data-total-results="810" data-total-job-results="810" data-total-pages="54"
//
// So the list carries the title, the location and the posting URL, and the reader never has to fetch 810 posting
// pages to know what the jobs are. The posting page does carry a schema.org JobPosting block (Ford's does), and it is
// the place to read a posted date from when one is wanted; it is not needed for the list.
//
// The page count is DATA, not a constant (owner, 22 Dec 2026): the reader reads the total the site reports, derives
// the pages from it, and then stops on the first page that brings no id it has not already seen. If a site serves
// fewer results than it claims, that degrades to fewer jobs - never to a silent loop - and a site that reports no
// total at all is walked until a page comes back empty.
import { BoundedTtlCache } from "../boundedTtlCache";
import { robotsAllows } from "./careerRobots";
import { fetchGuardedText, type GuardedFetchOptions } from "./fetch";
import type { FetchJobBoardResult, NormalizedCatalogJob } from "./greenhouse";
import { radancyHostAdmitted } from "./sourceAdmission";

/** Search pages one read may fetch. A sweep is not a crawl; the rest of the list waits for the next read. */
export const RADANCY_DEFAULT_PAGE_BUDGET = 6;
export const RADANCY_MAX_PAGE_BUDGET = 120;
/** A board that never ends still ends here. */
export const RADANCY_MAX_PAGES = 400;
export const RADANCY_PAGE_MAX_BYTES = 4 * 1024 * 1024;
export const RADANCY_TTL_MS = 6 * 60 * 60_000;

const robotsCache = new BoundedTtlCache<string, string>(8);
const pageCache = new BoundedTtlCache<string, RadancySearchPage>(64);

/** Tests only. */
export function resetRadancyCachesForTests(): void {
  robotsCache.clear();
  pageCache.clear();
}

const HOSTNAME = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/;
// A title with no letter or digit in any script is a placeholder in the source ("-"), not a posting title. The class is
// built rather than written as a literal because a `u`-flag literal is a compile error at this project's target
// (TS1501), and building it is already how the rest of the server spells a Unicode property class (jobPlaces.ts,
// gazetteer.ts, companyDiscoverySources.ts). Same class, same flag, no literal to trip the target.
const LETTER_OR_DIGIT = new RegExp("[\\p{L}\\p{N}]", "u");

/** The host a radancy source reads, or null when the token is not a host. */
export function radancyHost(token: string): string | null {
  const host = String(token ?? "").trim().toLowerCase();
  return HOSTNAME.test(host) ? host : null;
}

/**
 * Radancy runs more than one careers template, so a host supplies its shape and the parsing stays shared.
 *
 * Ford's template (www.careers.ford.com, measured 22 Dec 2026):
 *   search  /en/search-jobs?p=<n>;  rows  <a class="search-results-list__job-link" href="/en/job/..." data-job-id="48560">
 *   title   the link's own text;  location  <li class="search-results-list__job-info job-location">City, State</li>
 *
 * Intuit's template (jobs.intuit.com, measured 22 Dec 2026 23:02 IST, 599 results over 40 pages):
 *   search  /search-jobs?p=<n>  (no /en segment);  rows  <a class="sr-item" href="/job/mountain-view/sr-staff-software-engineer/27595/102181804480" data-job-id="24581" data-title="...">
 *   title   <h2> inside the link;  location  <span class="job-location">Mountain View, California</span> inside the link
 * On Intuit's template `data-job-id` on the row link is a different, legacy id (24581) from the posting id in the path
 * (102181804480), so the id is read from the path's last segment: it is the id the posting URL itself carries.
 *
 * JOBS-intuit-path-locale (3 Jan 2027): the same board spells its posting paths both ways. Measured on
 * jobs.intuit.com/search-jobs: `/job/<city>/<slug>/<employerId>/<jobId>` at 23:02 IST on 22 Dec 2026 and again at
 * 00:13 IST on 3 Jan 2027 (577 results, 39 pages, 15 rows), and `/en/job/...` for the same rows at 00:09 IST that
 * morning. Pinned to one spelling, the other spelling read as a full page of rows with no postings in it - 577
 * reported, 0 read, which the sync rightly refuses to publish. So a posting path is matched with the locale segment
 * removed as well as as written, and a board that flips between the two cannot empty a page.
 */
export type RadancyShape = {
  /** The search page's path, without the page parameter. */
  searchPath: string;
  /** A posting link's path with any leading locale segment removed: `/en/job/` and `/job/` are the same posting. */
  jobPathPrefix: string;
  /** The class token on a row's own link; the parser splits one row from the next on it. */
  rowClassToken: string;
  /** Where the title lives inside the link. */
  titleFrom: "linkText" | "heading";
  /** Where the posting id lives: the link's data-job-id, or the last segment of its path. */
  idFrom: "dataJobId" | "pathTail";
};

const FORD_SHAPE: RadancyShape = {
  searchPath: "/en/search-jobs",
  jobPathPrefix: "/en/job/",
  rowClassToken: "search-results-list__job-link",
  titleFrom: "linkText",
  idFrom: "dataJobId",
};

const INTUIT_SHAPE: RadancyShape = {
  searchPath: "/search-jobs",
  jobPathPrefix: "/job/",
  rowClassToken: "sr-item",
  titleFrom: "heading",
  idFrom: "pathTail",
};

const SHAPES = new Map<string, RadancyShape>([["jobs.intuit.com", INTUIT_SHAPE]]);

/** The template a host serves. A host not named here is read as Ford's template, which is Radancy's common one. */
export function radancyShape(host: string): RadancyShape {
  return SHAPES.get(String(host ?? "").trim().toLowerCase()) ?? FORD_SHAPE;
}

// JOBS-intuit-robots (owner ruling, 3 Jan 2027): Intuit's robots.txt is a single rule - `User-agent: *` then
// `Disallow:/search-jobs/` - measured on https://jobs.intuit.com/robots.txt that morning (200, 39 bytes). The paths
// this reader asks for are `/search-jobs` and `/search-jobs?p=<n>`, and the disallow names the trailing-slash form, so
// neither of them matches it: robotsAllows returns true for both and false for `/search-jobs/`. The owner ruled on
// 3 Jan 2027 that the reader keeps reading, because the URLs it reads are inside what the file allows.
//
// The same host publishes an unambiguously allowed alternative, and it was measured before deciding: /sitemap.xml
// (200, 366,263 bytes, a flat <urlset>) lists 1,620 <loc>s, exactly 577 of them `/job/...` postings - the same 577 the
// search page reports in data-total-results (both read on 3 Jan 2027). It is not the cheaper path today: a sitemap
// read needs one posting page per job, and Intuit's posting page is 578,853 bytes and the sitemap carries neither a
// title nor a location, while this search page carries both for 15 postings in 2.0 MB. So the search page stays the
// reader, and the sitemap is the surface to reach for if the search page ever stops serving rows.
/** One page of the search. Page 1 is the bare path; later pages carry `?p=<n>`. */
export function radancySearchUrl(host: string, page: number): string {
  const n = Number.isFinite(page) && page > 1 ? Math.floor(page) : 1;
  const path = radancyShape(host).searchPath;
  return n === 1 ? `https://${host}${path}` : `https://${host}${path}?p=${n}`;
}

export type RadancyListJob = { externalId: string; title: string; location: string | null; path: string };
export type RadancySearchPage = { total: number | null; totalPages: number | null; jobs: RadancyListJob[] };

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

/** Text out of a markup fragment: tags dropped, named and numeric entities decoded, whitespace collapsed. */
function cleanText(value: string): string {
  return String(value ?? "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&([a-z]+);/gi, (match, name) => ENTITIES[name.toLowerCase()] ?? match)
    .replace(/\s+/g, " ")
    .trim();
}

const intAttr = (html: string, name: string): number | null => {
  const match = new RegExp(`${name}="(\\d{1,7})"`).exec(html);
  const value = match ? Number(match[1]) : NaN;
  return Number.isFinite(value) && value >= 0 ? value : null;
};

/**
 * Whether a link is a posting path. The locale segment is optional in this template: Ford serves `/en/job/...` and
 * Intuit has served both `/job/...` and `/en/job/...` for the same rows within a week (see the note on the shape).
 * Compared both as written and with a leading two-letter locale removed, so neither spelling empties a page. A path
 * that is not a posting (`/search-jobs`, `/category/...`, `/saved-jobs`) matches neither and is still dropped.
 */
function isJobPath(shape: RadancyShape, path: string): boolean {
  if (path.startsWith(shape.jobPathPrefix)) return true;
  const withoutLocale = path.replace(/^\/[a-z]{2}(?:-[a-z]{2})?(?=\/)/i, "");
  return withoutLocale !== path && withoutLocale.startsWith(shape.jobPathPrefix);
}

/**
 * One search page: the totals it reports and the postings it lists. A row is read from the job link (id, path, title)
 * and the location list item that follows it; a row without a link or a title is dropped rather than guessed.
 */
export function parseRadancySearchPage(html: string, shape: RadancyShape = FORD_SHAPE): RadancySearchPage {
  const text = String(html ?? "");
  const total = intAttr(text, "data-total-results") ?? intAttr(text, "data-total-job-results");
  const totalPages = intAttr(text, "data-total-pages");
  const jobs: RadancyListJob[] = [];
  const seen = new Set<string>();
  // Split on the row link's own class attribute rather than on a match index: every chunk after the first is one
  // posting row, so the id, the path, the title and the location are all read from the same chunk and no offset has
  // to be trusted.
  // Split on every anchor opening rather than on the row class itself: the two templates order `class` and `href`
  // differently (Ford puts the class first, Intuit puts it after href), so the class is checked on the anchor's own
  // tag and the attributes are read from that same tag.
  const rowClass = new RegExp(`class="[^"]*${shape.rowClassToken}[^"]*"`, "i");
  const chunks = text.split(/<a\s/i);
  for (const chunk of chunks.slice(1)) {
    const tagEnd = chunk.indexOf(">");
    if (tagEnd < 0) continue;
    const head = chunk.slice(0, tagEnd);
    if (!rowClass.test(head)) continue;
    const path = /href="([^"]+)"/i.exec(head)?.[1]?.trim() ?? "";
    const externalId = shape.idFrom === "dataJobId"
      ? /data-job-id="([^"]*)"/i.exec(head)?.[1]?.trim() ?? ""
      : path.split("?")[0].split("/").filter(Boolean).pop() ?? "";
    const title = shape.titleFrom === "heading"
      ? cleanText(/<h2[^>]*>([\s\S]{0,400}?)<\/h2>/i.exec(chunk.slice(0, 1_200))?.[1] ?? "")
      : cleanText(/>([\s\S]{0,400}?)<\/a>/i.exec(chunk.slice(0, 1_200))?.[1] ?? "");
    // A title with no letter or digit is a placeholder in the source ("-"), not a posting title: dropped, not guessed.
    if (!isJobPath(shape, path) || path.includes("..") || !externalId || !LETTER_OR_DIGIT.test(title)) continue;
    if (seen.has(externalId)) continue;
    seen.add(externalId);
    const locationMatch = /class="[^"]*job-location[^"]*"[^>]*>([\s\S]{0,300}?)<\/(?:li|span|div)>/i.exec(chunk);
    const location = locationMatch ? cleanText(locationMatch[1]) || null : null;
    jobs.push({ externalId, title, location, path });
  }
  return { total, totalPages, jobs };
}

/** One listing row as a catalog job. The list carries no date and no work mode, so none is invented. */
export function radancyJobOf(host: string, job: RadancyListJob): NormalizedCatalogJob | null {
  const title = job.title.trim();
  if (!title || !isJobPath(radancyShape(host), job.path)) return null;
  return {
    externalId: job.externalId,
    title,
    rawLocation: job.location,
    locations: job.location ? [job.location] : [],
    workMode: "unknown",
    department: null,
    applyUrl: `https://${host}${job.path}`,
    snippet: "",
    publishedAt: null,
  };
}

/** The page a source row's `etag` carries as `page:<n>`, or 1. Anything else in that column is not a page. */
export function pageOfEtag(etag: string | null | undefined): number {
  const match = /^page:(\d+)$/.exec(String(etag ?? "").trim());
  const value = match ? Number(match[1]) : 1;
  return Number.isFinite(value) && value >= 1 ? value : 1;
}

async function readPage(host: string, page: number, fetchImpl: GuardedFetchOptions["fetchImpl"]): Promise<RadancySearchPage | null> {
  const url = radancySearchUrl(host, page);
  const cached = pageCache.get(url);
  if (cached) return cached;
  const read = await fetchGuardedText(url, { allowedHost: [host], maxBytes: RADANCY_PAGE_MAX_BYTES, fetchImpl });
  if (!read.ok) return null;
  // JOBS-intuit-template (31 Dec 2026): the host's own template has to reach the parser. This call used the default
  // Ford shape for every host, so Intuit's rows (class "sr-item") never matched and every page parsed as its total
  // with no postings - 585 reported, none read, and the sync correctly refused to publish the empty list for two
  // days. The shape was already written and already tested; the reader simply never asked for it.
  const parsed = parseRadancySearchPage(read.text, radancyShape(host));
  pageCache.set(url, parsed, RADANCY_TTL_MS);
  return parsed;
}

/**
 * Reads the search pages a tenant's board lists, from the cursor page on, and returns the postings. The total the site
 * reports decides how many pages are worth reading, the first page that brings nothing new ends the read, and a page
 * that fails to read ends it too rather than pretending the rest of the board is empty.
 */
export async function fetchRadancyJobBoard(
  source: { provider: string; boardToken: string; etag?: string | null },
  opts: { fetchImpl?: GuardedFetchOptions["fetchImpl"]; pageBudget?: number; now?: () => number } = {},
): Promise<FetchJobBoardResult> {
  const host = radancyHost(source.boardToken);
  if (!host || !radancyHostAdmitted(host)) return { ok: false, reason: "invalid_input" };
  const robots = robotsCache.get(`https://${host}/robots.txt`) ?? await (async () => {
    const read = await fetchGuardedText(`https://${host}/robots.txt`, { allowedHost: [host], maxBytes: 64 * 1024, fetchImpl: opts.fetchImpl });
    if (!read.ok) return null;
    robotsCache.set(`https://${host}/robots.txt`, read.text, RADANCY_TTL_MS);
    return read.text;
  })();
  if (robots === null) return { ok: false, reason: "http_error", status: 403 };
  if (!robotsAllows(robots, radancyShape(host).searchPath)) return { ok: false, reason: "invalid_input" };
  const budget = Math.max(1, Math.min(opts.pageBudget ?? RADANCY_DEFAULT_PAGE_BUDGET, RADANCY_MAX_PAGE_BUDGET));
  const first = pageOfEtag(source.etag);
  const jobs: NormalizedCatalogJob[] = [];
  const seen = new Set<string>();
  let total: number | null = null;
  let page = first;
  let read = 0;
  let bytes = 0;
  while (read < budget && page <= RADANCY_MAX_PAGES) {
    const parsed = await readPage(host, page, opts.fetchImpl);
    // JOBS-empty-vs-total (owner, 30 Dec 2026): every return here states the board's own total and whether this read
    // reached the board's end. A stop partway is `whole: false`, because a publication must never close a posting this
    // read could not have seen; before this, all four returns read as whole and an empty first page closed the board.
    if (!parsed) return read === 0 ? { ok: false, reason: "invalid_payload" } : { ok: true, notModified: false, jobs, bytes, etag: "page:1", whole: false, total };
    if (total === null) total = parsed.total;
    read += 1;
    let added = 0;
    for (const row of parsed.jobs) {
      if (seen.has(row.externalId)) continue;
      seen.add(row.externalId);
      const job = radancyJobOf(host, row);
      if (job) { jobs.push(job); added += 1; }
    }
    // The only stop that means anything: a page that brought nothing this read has not already seen.
    if (added === 0) return { ok: true, notModified: false, jobs, bytes, etag: "page:1", whole: false, total };
    const lastPage = parsed.totalPages ?? (total !== null ? Math.ceil(total / Math.max(1, parsed.jobs.length)) : null);
    if (lastPage !== null && page >= lastPage) return { ok: true, notModified: false, jobs, bytes, etag: "page:1", total };
    page += 1;
  }
  // The page budget ran out before the board's end: part of the board, never a whole read.
  return { ok: true, notModified: false, jobs, bytes, etag: `page:${page}`, whole: false, total };
}
