// SEARCH-careers-site-detect (D-431, D-432): find a company's careers page from its official domain,
// detect the applicant-tracking system that page uses, and, where no board can be read, read the
// JobPosting data on its own job pages, the way LinkedIn, Indeed and Google for Jobs gather jobs.
//
// Read-only and keyless. Every read goes through the shared career reader (server/jobSources/careerRead.ts):
// robots.txt honoured (crawl delays over one second refused), one request per second per host, the named
// "skipwait.me job catalog" user agent with its contact URL, at most three guarded same-site redirects,
// byte caps, and a host that answers 429 or 403 is left alone for an hour (D-452 (4)). At most DETECT_PAGE_READS
// pages plus JOB_PAGES_MAX job pages per company, inside CAREERS_SITE_DEADLINE_MS. Detected SmartRecruiters, BambooHR, Rippling, Workday,
// iCIMS, JazzHR and Breezy boards are only linked, never read (D-452 (5), careersSiteDetect.ts ATS_NOT_READ).
//
// Cached per company domain (careers page, provider, slug, when checked), so a later page view reads the
// cache instead of crawling; the hourly "careers-site-refresh" job re-checks recently viewed companies
// before their entry ages out (a JobPosting list hourly). The cache is bounded process memory (no table, no
// migration): a container restart or another instance starts empty and the next lookup checks again. A
// degraded check is never cached. Nothing here runs while CAREERS_SITE_ENABLED is false (its callers check).
import { CAREERS_SITE_ENABLED } from "../shared/careersSite";
import type { DiscoveredCompanyRef } from "../shared/discoveredJobs";
import type { BoardIo } from "./discoveredJobBoards";
import type { GuardedFetchFailure, GuardedFetchResult, GuardedTextResult } from "./jobSources/fetch";
import type { NormalizedCatalogJob } from "./jobSources/greenhouse";
import type { JobRunContext, JobRunOutput } from "./scheduledJobRunner";
import { careerIo, permittedCareerRead } from "./jobSources/careerRead";
import { nothingToReadHere } from "./jobSources/officialCareers";
import { refusedCareerHost, type RefusedCareerHost } from "./jobSources/sourceAdmission";
import {
  careersLinksOf, careersPathCandidates, detectAts, pickDetection, readsAsCareersPage, registrable, robotsSitemaps,
  sitemapCareersPage, sitemapLocs, type AtsDetection, type PickedBoard,
} from "./careersSiteDetect";
import { jobPageCandidates, readJsonLdJobs } from "./careersSiteJsonLd";

export const DETECT_PAGE_READS = 12;
/** Child sitemaps read from a sitemap index; an index with more job sitemaps is not read as a whole list. */
export const SITEMAPS_MAX = 3;
export const CAREERS_SITE_DEADLINE_MS = 40_000;
export const CAREERS_SITE_TTL_MS = 24 * 60 * 60 * 1000;
export const CAREERS_SITE_CACHE_MAX = 1_000;
export const CAREERS_SITE_MAX_CONCURRENT = 4;
/** The refresh re-checks entries this old, at most CAREERS_SITE_REFRESH_BATCH a run, viewed in the last week. */
export const CAREERS_SITE_REFRESH_AFTER_MS = 18 * 60 * 60 * 1000;
export const CAREERS_SITE_REFRESH_BATCH = 10;
/** A list read from the company's own job pages is re-read after an hour, like every proven board (D-452 (8)). */
export const CAREERS_SITE_SCHEMA_REFRESH_AFTER_MS = 60 * 60 * 1000;
export const CAREERS_SITE_KEEP_VIEWED_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * found: a careers page or a board on it is known (jobs may or may not be readable).
 * none: every page answered and the official site names no careers page.
 * degraded: a read failed or ran out of time, so a careers page may exist; never cached.
 */
export type CareersSite = {
  domain: string;
  state: "found" | "none" | "degraded";
  /** The official careers page, or the board the official homepage links directly. */
  careersUrl: string | null;
  board: PickedBoard | null;
  /** A complete list read from the company's own job pages, when no board is readable. */
  schemaJobs: NormalizedCatalogJob[] | null;
  checkedAt: number;
  /**
   * JOBS-careers-page-detail (owner, 22 Dec 2026): why a site produced no jobs, in one sentence.
   * Without it the only thing a caller could say was "http_error", which is how a real careers page
   * (career.spendesk.com, 10 open roles) read as an unreadable board with nothing to diagnose.
   */
  detail?: string;
};
export type CareersSiteDeps = { io?: BoardIo; now?: () => number; deadlineMs?: number };

/** D-452 (4): a host that answers 429 or 403 is left alone this long. */
export const CAREERS_SITE_HOST_BACKOFF_MS = 60 * 60 * 1000;
const HOST_BACKOFF_MAX = 5_000;
const backedOff = new Map<string, { until: number; status: number }>();
/** D-500: origins whose own robots.txt refused our crawler (401/403/410/451 or a refused redirect), held while fresh. */
const robotsRefusedUntil = new Map<string, number>();

/**
 * Backs off a host that throttles (429) or refuses (403) us: for CAREERS_SITE_HOST_BACKOFF_MS its reads answer
 * that same refusal with no request, across lookups. We never retry around a block (D-452 (4)).
 */
export function backoffIo(io: BoardIo, now: () => number = Date.now): BoardIo {
  const refusedNow = (host: string): GuardedFetchFailure | null => {
    const held = backedOff.get(host.toLowerCase());
    if (!held) return null;
    if (held.until > now()) return { ok: false, reason: "http_error", status: held.status };
    backedOff.delete(host.toLowerCase());
    return null;
  };
  const note = <T extends GuardedFetchResult | GuardedTextResult>(host: string, result: T): T => {
    if (!result.ok && result.reason === "http_error" && (result.status === 429 || result.status === 403)) {
      backedOff.delete(host.toLowerCase());
      backedOff.set(host.toLowerCase(), { until: now() + CAREERS_SITE_HOST_BACKOFF_MS, status: result.status });
      while (backedOff.size > HOST_BACKOFF_MAX) {
        const oldest = backedOff.keys().next().value;
        if (oldest === undefined) break;
        backedOff.delete(oldest);
      }
    }
    return result;
  };
  return {
    text: async (url, host) => refusedNow(host) ?? note(host, await io.text(url, host)),
    json: async (url, host) => refusedNow(host) ?? note(host, await io.json(url, host)),
    leverPace: io.leverPace,
  };
}

/** One request per URL for one lookup: the careers-site check and the official-careers probe share reads. */
export function memoIo(io: BoardIo): BoardIo {
  const texts = new Map<string, Promise<GuardedTextResult>>();
  const jsons = new Map<string, Promise<GuardedFetchResult>>();
  const once = <T>(memo: Map<string, Promise<T>>, url: string, read: () => Promise<T>) => {
    const held = memo.get(url);
    if (held) return held;
    const next = read();
    memo.set(url, next);
    return next;
  };
  return { text: (url, host) => once(texts, url, () => io.text(url, host)), json: (url, host) => once(jsons, url, () => io.json(url, host)), leverPace: io.leverPace };
}

// A byte cap or host refusal leaves the page unread, never proof that no careers page exists.
// D-500/D-834: a redirect to another domain is nothing to read here (matching nothingToReadHere), not a failed read.
// D-991: a 403 refusal is nothing to read here too (D-452 (4), matching nothingToReadHere), not a failed read.
const transientRead = (result: GuardedFetchFailure) =>
  result.reason === "network_error" || result.reason === "over_cap"
  || (result.reason === "http_error" && (result.status === undefined || result.status >= 500 || result.status === 429));
const unique = (urls: string[]) => Array.from(new Set(urls));
function mergeDetections(found: AtsDetection[]): AtsDetection[] {
  const merged = new Map<string, AtsDetection>();
  for (const board of found) {
    const key = `${board.provider}|${board.slug ?? ""}|${board.region ?? ""}`;
    const held = merged.get(key);
    if (held) held.count += board.count;
    else merged.set(key, { ...board });
  }
  return Array.from(merged.values()).sort((a, b) => b.count - a.count);
}

/**
 * The sentence per refusal basis. `ambiguous` is its own line because "the terms forbid it" is not true of it: those
 * clauses do not clearly reach a careers host, so the only claim we can support is that we do not read it.
 */
const REFUSAL_BASIS = {
  terms: "its own terms forbid it",
  ambiguous: "its terms do not clearly permit automated reading, so we do not read it",
  bot_challenge: "its pages challenge our client",
} as const;

/** D-1211: the sentence that names why a refused host is not read, with its evidence, for administrators. */
const refusalSentence = (entry: RefusedCareerHost) =>
  `${entry.host} is not read (${REFUSAL_BASIS[entry.kind]}, measured ${entry.measured}, ${entry.evidenceUrl}, D-1211)`;

/**
 * JOBS-careers-probe-terms-refusal (D-1211, D-1224): every read of the probe asks this first, so a host whose own terms
 * forbid automated reading, or whose pages challenge our client, gets no request at all: not its robots.txt, not a page
 * a permitted site links, not the target of a same-site redirect, not a job page its sitemap lists. Each refusal is
 * remembered so the result can say why there is nothing to read.
 */
function refuseListedHosts(io: BoardIo, refused: Map<string, RefusedCareerHost>): BoardIo {
  const refusal = (host: string): GuardedFetchFailure | null => {
    const entry = refusedCareerHost(host);
    if (!entry) return null;
    refused.set(entry.host, entry);
    return { ok: false, reason: "refused_host", detail: refusalSentence(entry) };
  };
  // A permitted read returns the inner read's own promise, adding no await: the probe's background reads keep the
  // order they had before this guard, so a lookup's answer still finds the careers-site check where it was.
  return {
    text: (url, host) => { const refused = refusal(host); return refused ? Promise.resolve(refused) : io.text(url, host); },
    json: (url, host) => { const refused = refusal(host); return refused ? Promise.resolve(refused) : io.json(url, host); },
    leverPace: io.leverPace,
  };
}

/** One check of a company's official site. Never throws. */
export async function detectCareersSite(company: DiscoveredCompanyRef, deps: CareersSiteDeps = {}): Promise<CareersSite> {
  const nowMs = (deps.now ?? Date.now)();
  // D-1211: a refused official domain is "nothing to read here" before any request, robots.txt included.
  const refusedDomain = refusedCareerHost(company.domain);
  if (refusedDomain) {
    return { domain: registrable(company.domain) || company.domain, state: "none", careersUrl: null, board: null, schemaJobs: null, checkedAt: nowMs, detail: refusalSentence(refusedDomain) };
  }
  const refused = new Map<string, RefusedCareerHost>();
  const robotsFailures = new WeakSet<object>();
  const definitiveRobotsFailure = (result: { reason: string; status?: number }) =>
    nothingToReadHere(result) && !(result.reason === "http_error" && result.status === 404);
  const robotsRefused = (origin: string) => {
    const until = robotsRefusedUntil.get(origin);
    if (until === undefined) return false;
    if (until > nowMs) return true;
    robotsRefusedUntil.delete(origin);
    return false;
  };
  const observeRobots = (base: BoardIo): BoardIo => ({
    text: async (url, host) => {
      const result = await base.text(url, host);
      const parsed = new URL(url);
      if (!result.ok && parsed.pathname === "/robots.txt" && definitiveRobotsFailure(result)) {
        robotsFailures.add(result);
        robotsRefusedUntil.delete(parsed.origin);
        robotsRefusedUntil.set(parsed.origin, nowMs + CAREERS_SITE_HOST_BACKOFF_MS);
        while (robotsRefusedUntil.size > HOST_BACKOFF_MAX) {
          const oldest = robotsRefusedUntil.keys().next().value;
          if (oldest === undefined) break;
          robotsRefusedUntil.delete(oldest);
        }
      }
      return result;
    },
    json: (url, host) => base.json(url, host),
    leverPace: base.leverPace,
  });
  const io = memoIo(backoffIo(observeRobots(refuseListedHosts(deps.io ?? careerIo, refused)), deps.now ?? Date.now));
  const deadlineAt = Date.now() + (deps.deadlineMs ?? CAREERS_SITE_DEADLINE_MS);
  const domain = registrable(company.domain) || company.domain;
  let reads = 0;
  let transient = false;
  const read = async (url: string): Promise<{ text: string; url: string } | null> => {
    if (reads >= DETECT_PAGE_READS) return null;
    if (Date.now() >= deadlineAt) { transient = true; return null; }
    reads += 1;
    try {
      const page = await permittedCareerRead(io, url, "text", entry => refused.set(entry.host, entry));
      if (page.ok) {
        if (!("text" in page)) return null;
        const finalUrl = "finalUrl" in page && typeof page.finalUrl === "string" ? page.finalUrl : url;
        return { text: page.text, url: finalUrl };
      }
      // D-500: robots.txt refusing our crawler or redirecting away is nothing to read here, not a failed read.
      if (robotsFailures.has(page) || (definitiveRobotsFailure(page) && robotsRefused(new URL(url).origin))) return null;
      if (transientRead(page)) transient = true;
    } catch { transient = true; }
    return null;
  };

  // 1. The homepage (apex, then www), for its own Careers link and any board it links directly.
  let homeUrl: string | null = null;
  let home: string | null = null;
  for (const url of unique([`https://${company.domain}/`, `https://www.${company.domain.replace(/^www\./, "")}/`])) {
    const page = await read(url);
    if (page !== null) { home = page.text; homeUrl = page.url; break; }
  }
  const detections: AtsDetection[] = home && homeUrl ? detectAts(home, homeUrl) : [];
  const board = () => pickDetection(mergeDetections(detections), company);

  // 2. The first careers page that answers: the homepage's link first, then the common paths; one level deeper
  //    (its own "open roles" page) when it names no readable board.
  //    A guessed path counts only when it names a board or reads as a careers page (no soft "not found" page).
  let careersUrl: string | null = null;
  const take = (html: string, url: string) => { detections.push(...detectAts(html, url)); };
  const linked = home && homeUrl ? careersLinksOf(home, homeUrl, domain) : [];
  for (const url of unique([...linked, ...careersPathCandidates(company.domain.replace(/^www\./, ""))])) {
    const page = await read(url);
    if (page === null) continue;
    if (!linked.includes(url) && !detectAts(page.text, page.url).length && !readsAsCareersPage(page.text)) continue;
    careersUrl = page.url;
    take(page.text, page.url);
    if (!board()?.readable) {
      const deeper = careersLinksOf(page.text, page.url, domain).find(link => link !== page.url && link !== homeUrl);
      const more = deeper ? await read(deeper) : null;
      if (more !== null) take(more.text, more.url);
    }
    break;
  }

  // 3. The site's own sitemap: its careers page when no link named one, and its job pages when no board is readable.
  //    Job pages count only from a sitemap read in full (a single list, or every job sitemap of an index).
  let sitemapUrls: string[] = [];
  let sitemapWhole = false;
  if (!careersUrl || !board()?.readable) {
    const origin = new URL(homeUrl ?? `https://${company.domain}/`).origin;
    let robots: GuardedTextResult | null = null;
    try { robots = await io.text(`${origin}/robots.txt`, new URL(origin).hostname); } catch { transient = true; }
    const listed = robots?.ok ? robotsSitemaps(robots.text, domain) : [];
    const first = await read(listed[0] ?? `${origin}/sitemap.xml`);
    if (first !== null) {
      const top = sitemapLocs(first.text, domain);
      if (top.kind === "urls") { sitemapUrls = top.urls; sitemapWhole = true; }
      else {
        const jobMaps = top.urls.filter(url => /career|job|vacanc|position|stellen/i.test(url));
        const nested = (jobMaps.length ? jobMaps : top.urls).slice(0, SITEMAPS_MAX);
        let readAll = (jobMaps.length || top.urls.length) <= SITEMAPS_MAX;
        for (const url of nested) {
          const xml = await read(url);
          const inner = xml === null ? null : sitemapLocs(xml.text, domain);
          if (!inner || inner.kind === "index") { readAll = false; continue; }
          sitemapUrls.push(...inner.urls.slice(0, 50_000 - sitemapUrls.length));
        }
        sitemapWhole = readAll;
      }
    }
    const root = careersUrl ? null : sitemapCareersPage(sitemapUrls);
    const page = root ? await read(root) : null;
    if (page !== null) { careersUrl = page.url; take(page.text, page.url); }
  }

  // 4. The board the official pages prove; a homepage that links its board directly makes that board its careers page.
  const picked = board();
  careersUrl ??= picked?.boardUrl ?? null;

  // 5. No readable board: the JobPosting data on its own job pages, as listed by its sitemap read in full. Links on a
  //    careers page are not a whole list (pages, "load more"), so they never stand in for it; JobPosting data on the
  //    careers page itself is read by the official-careers probe (server/jobSources/officialCareers.ts).
  let schemaJobs: NormalizedCatalogJob[] | null = null;
  let harvestUnsure = false;
  let detail: string | undefined;
  if (careersUrl && !picked?.readable && sitemapWhole) {
    const candidates = jobPageCandidates(sitemapUrls, domain);
    const harvest = await readJsonLdJobs(io, candidates, company, { nowMs, deadlineAt });
    if (harvest.status === "complete" && harvest.jobs.length) schemaJobs = harvest.jobs;
    // A job page that could not be read now (not refused, not malformed) may list jobs: check again later.
    harvestUnsure = harvest.status === "incomplete" && !["robots", "invalid_page", "over_cap"].includes(harvest.reason);
    if (!schemaJobs) {
      if (!candidates.length) detail = `the careers page at ${careersUrl} was found and its sitemap read in full, but the sitemap lists no job pages, so there was no JobPosting data to read and no board to read instead`;
      else if (harvest.status === "incomplete") detail = `the careers page at ${careersUrl} was found, but its job pages could not all be read now (${harvest.reason}), so a partial list cannot be published`;
      else detail = `the careers page at ${careersUrl} was found and ${candidates.length} job page(s) were read, but none carried schema.org JobPosting data and the site has no readable board`;
    }
  } else if (careersUrl && !picked?.readable) {
    detail = `the careers page at ${careersUrl} was found, but the site's sitemap could not be read in full, so its job pages are not a whole list`;
  } else if (!careersUrl) {
    detail = transient
      ? `no careers page was named by ${domain} and a read failed, so this is a retry rather than an empty site`
      : `${domain} names no careers page on its own site and has no board on it`;
  }

  // D-1211: when the jobs or the careers page sit on a refused host, that refusal is the honest reason, not "no page".
  if (refused.size && !schemaJobs && !picked?.readable) {
    const named = Array.from(refused.values()).map(refusalSentence).join("; ");
    detail = careersUrl ? `the careers page at ${careersUrl} was found, but ${named}` : `${domain} names no careers page we may read: ${named}`;
  }
  const found = careersUrl !== null || picked !== null;
  const state = found ? (harvestUnsure ? "degraded" : "found") : transient ? "degraded" : "none";
  return { domain, state, careersUrl, board: picked, schemaJobs, checkedAt: nowMs, ...(detail ? { detail } : {}) };
}

type Entry = { site: CareersSite; company: DiscoveredCompanyRef; viewedAt: number };
const cache = new Map<string, Entry>();
const inflight = new Map<string, Promise<CareersSite>>();
let active = 0;

/** Test hook: forget every cached check. */
export function resetCareersSiteCache(): void { cache.clear(); inflight.clear(); active = 0; backedOff.clear(); robotsRefusedUntil.clear(); }

const keyOf = (company: DiscoveredCompanyRef) => registrable(company.domain) || company.domain.toLowerCase();
function remember(company: DiscoveredCompanyRef, site: CareersSite, viewedAt: number): void {
  const key = keyOf(company);
  cache.delete(key);
  cache.set(key, { site, company: { name: company.name, domain: company.domain }, viewedAt });
  while (cache.size > CAREERS_SITE_CACHE_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

/** The cached check, when fresh; a view keeps the entry in the refresh set. No reads. */
export function cachedCareersSite(company: DiscoveredCompanyRef, nowMs: number): CareersSite | null {
  const entry = cache.get(keyOf(company));
  if (!entry || nowMs - entry.site.checkedAt >= CAREERS_SITE_TTL_MS) return null;
  entry.viewedAt = nowMs;
  return entry.site;
}

const degraded = (company: DiscoveredCompanyRef, nowMs: number): CareersSite =>
  ({ domain: keyOf(company), state: "degraded", careersUrl: null, board: null, schemaJobs: null, checkedAt: nowMs });

/** Bound a check by its deadline even when a read never settles. */
function withinDeadline(check: Promise<CareersSite>, company: DiscoveredCompanyRef, nowMs: number, ms: number): Promise<CareersSite> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<CareersSite>(resolve => { timer = setTimeout(() => resolve(degraded(company, nowMs)), ms + Math.min(ms, 1_000)); });
  return Promise.race([check, late]).finally(() => clearTimeout(timer));
}

/** The company's careers site: cached, the check already running, or a new bounded check. Never rejects. */
export function careersSiteFor(company: DiscoveredCompanyRef, deps: CareersSiteDeps = {}): Promise<CareersSite> {
  const nowMs = (deps.now ?? Date.now)();
  const held = cachedCareersSite(company, nowMs);
  if (held) return Promise.resolve(held);
  const key = keyOf(company);
  const pending = inflight.get(key);
  if (pending) return pending;
  if (active >= CAREERS_SITE_MAX_CONCURRENT) return Promise.resolve(degraded(company, nowMs));
  active += 1;
  const run = withinDeadline(detectCareersSite(company, deps), company, nowMs, deps.deadlineMs ?? CAREERS_SITE_DEADLINE_MS)
    .catch(() => degraded(company, nowMs))
    .then(site => { if (site.state !== "degraded") remember(company, site, nowMs); return site; })
    .finally(() => { active -= 1; inflight.delete(key); });
  inflight.set(key, run);
  return run;
}

/** How old an entry gets before the refresh re-checks it; a JobPosting list is re-read hourly (D-452 (8)). */
const refreshAfter = (site: CareersSite) => (site.schemaJobs ? CAREERS_SITE_SCHEMA_REFRESH_AFTER_MS : CAREERS_SITE_REFRESH_AFTER_MS);

/**
 * The hourly refresh: re-check recently viewed companies before their entry ages out; forget the rest.
 * Nothing runs while CAREERS_SITE_ENABLED is false.
 */
export function createCareersSiteRefresh(deps: CareersSiteDeps & { enabled?: () => boolean } = {}): (context: JobRunContext) => Promise<JobRunOutput> {
  const enabled = deps.enabled ?? (() => CAREERS_SITE_ENABLED);
  return async ({ nowMs }) => {
    if (!enabled()) return { processed: 0, failed: 0, skipped: "flag_off" };
    for (const [key, entry] of Array.from(cache)) {
      if (nowMs - entry.viewedAt > CAREERS_SITE_KEEP_VIEWED_MS && nowMs - entry.site.checkedAt >= CAREERS_SITE_TTL_MS) cache.delete(key);
    }
    const due = Array.from(cache.values())
      .filter(entry => nowMs - entry.site.checkedAt >= refreshAfter(entry.site) && nowMs - entry.viewedAt <= CAREERS_SITE_KEEP_VIEWED_MS)
      .sort((a, b) => a.site.checkedAt - b.site.checkedAt)
      .slice(0, CAREERS_SITE_REFRESH_BATCH);
    let processed = 0;
    let failed = 0;
    for (const entry of due) {
      const site = await withinDeadline(detectCareersSite(entry.company, { ...deps, now: () => nowMs }), entry.company, nowMs, deps.deadlineMs ?? CAREERS_SITE_DEADLINE_MS);
      if (site.state === "degraded") { failed += 1; continue; }
      remember(entry.company, site, entry.viewedAt);
      processed += 1;
    }
    return { processed, failed };
  };
}
