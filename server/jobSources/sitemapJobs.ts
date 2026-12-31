// JOBS-sitemap (owner, 22 Dec 2026): HCLTech and Wipro are SuccessFactors Career Site Builder sites whose search
// page renders from /services/recruiting/v1/jobs. Both hosts' robots.txt disallow /services/ outright, so the JSON
// endpoint their own page calls is not ours to read, however easy it would be - measured 22 Dec 2026, and the owner
// ruled that a path a site says not to read is not a technical obstacle to work around.
//
// What both hosts do publish for crawlers is /sitemap.xml, and neither disallows /job/ or the sitemap itself:
//   careers.hcltech.com/sitemap.xml  200, 2.4 MB, 13,518 /job/ URLs
//   careers.wipro.com/sitemap.xml    200, 1.1 MB,  6,216 /job/ URLs, 5,108 of them carrying an India city or IND in
//                                   the slug, e.g. /job/Chennai-TECHNO-FUNCTIONAL-CONSULTANT-L2-IND-600119/1341155655/
// A posting page is server-rendered and carries the title in <title> and the country/location in the SuccessFactors
// header spans (`India` then `| Bangalore, KarnatakaHyderabad, Telangana`), measured on HCLTech's Senior Designer page.
//
// So this reader walks a permitted surface: the sitemap for the URL list, the /job/ page for the facts. It is a crawl,
// not a sweep - 13,518 pages is more than one read - so each read takes a slice of the list and stores the next cursor,
// and the slices rotate until the whole list has been covered. The cursor lives in the source row's `etag` column as
// `cursor:<n>`, which is a string the row already stores and no other provider uses for this reader.
//
// Every URL is checked against the host's own robots.txt before it is requested, and a URL the file disallows is
// dropped rather than read. That guard is the reason this file exists in the shape it does, and it has its own test.
import { BoundedTtlCache } from "../boundedTtlCache";
import { robotsAllows } from "./careerRobots";
import { fetchGuardedText, type GuardedFetchOptions } from "./fetch";
import type { FetchJobBoardResult, NormalizedCatalogJob } from "./greenhouse";
import { refusedCareerHost, sitemapHostAdmitted } from "./sourceAdmission";

export const SITEMAP_MAX_BYTES = 6 * 1024 * 1024;
export const SITEMAP_PAGE_MAX_BYTES = 1024 * 1024;
/** Pages one read may fetch. A sweep is not a crawl; the rest of the list waits for the next read. */
/**
 * JOBS-place-repair (owner, 29 Dec 2026): the most repair reads one pass may add. Small on purpose - this is a repair
 * queue that drains, not a second sweep, and the number is the extra requests a pass can cost a host we already read.
 */
export const SITEMAP_REPAIR_MAX = 50;
export const SITEMAP_DEFAULT_BUDGET = 40;
export const SITEMAP_MAX_BUDGET = 200;
/** The sitemap and a posting page both change slowly, so both are cached: re-crawling 6,000 pages to find two new
 *  ones is waste, and the cache is what makes a rotating slice cheap. */
export const SITEMAP_TTL_MS = 6 * 60 * 60_000;
export const SITEMAP_PAGE_TTL_MS = 7 * 24 * 60 * 60_000;

const sitemapCache = new BoundedTtlCache<string, string[]>(16);
const sitemapTextCache = new BoundedTtlCache<string, string>(8);
const pageTextCache = new BoundedTtlCache<string, string>(400);
const pageCache = new BoundedTtlCache<string, SitemapJobFacts>(4_000);
const robotsCache = new BoundedTtlCache<string, string>(16);

/** Tests only: every cache starts empty so one test cannot pass on another's cached answer. */
export function resetSitemapCachesForTests(): void {
  sitemapCache.clear();
  sitemapTextCache.clear();
  pageCache.clear();
  pageTextCache.clear();
  robotsCache.clear();
}

const HOSTNAME = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/;

/** The host a sitemap source reads, or null when the token is not a host. A path or scheme is refused, not cleaned. */
export function sitemapHost(token: string): string | null {
  const host = String(token ?? "").trim().toLowerCase();
  return HOSTNAME.test(host) ? host : null;
}

export type SitemapEntry = { loc: string; lastmod: string | null };

/**
 * Every <loc> in a sitemap with its <lastmod> when the file carries one, in document order. An unreadable sitemap is
 * an empty list, never a guess. careers.hcltech.com's sitemap does carry it - `<lastmod>2026-12-19</lastmod>` on the
 * first entry, measured 22 Dec 2026 - which is what lets a bounded slice be ordered newest-first instead of by
 * document position, and document position on a 13,518-entry file is not a plan.
 */
export function parseSitemapEntries(xml: string): SitemapEntry[] {
  const text = String(xml ?? "");
  const entries: SitemapEntry[] = [];
  // A loop over exec rather than matchAll: this project compiles without downlevelIteration, so a RegExp string
  // iterator is a type error here even though it is fine at runtime (TS2802).
  const blockPattern = /<url>\s*([\s\S]*?)\s*<\/url>/gi;
  let block: RegExpExecArray | null;
  while ((block = blockPattern.exec(text)) !== null) {
    const body = block[1] ?? "";
    // XML escaping: a <loc> is XML, so "&amp;" in it is a literal "&" in the URL. Leaving it encoded produced apply
    // links with "&amp;" in the path on the served feed (measured 28 Dec 2026, 40 Capgemini jobs), and a job seeker
    // who clicked one landed on a URL the server was never asked to serve.
    const loc = decodeEntities(/<loc>\s*([^<\s][^<]*?)\s*<\/loc>/i.exec(body)?.[1] ?? "").trim();
    if (!loc) continue;
    const lastmod = /<lastmod>\s*([^<\s][^<]*?)\s*<\/lastmod>/i.exec(body)?.[1]?.trim() || null;
    entries.push({ loc, lastmod });
  }
  // A file that lists <loc> outside any <url> block still names postings: fall back to the flat read, not to nothing.
  if (entries.length === 0) {
    const locPattern = /<loc>\s*([^<\s][^<]*?)\s*<\/loc>/gi;
    let match: RegExpExecArray | null;
    while ((match = locPattern.exec(text)) !== null) {
      const value = decodeEntities(match[1] ?? "").trim();
      if (value) entries.push({ loc: value, lastmod: null });
    }
  }
  return entries;
}

/** The locs alone, in document order. */
export function parseSitemapLocs(xml: string): string[] {
  return parseSitemapEntries(xml).map(entry => entry.loc);
}

/** A lastmod as a sortable number, or null when it is absent or not a date. */
function lastmodTime(value: string | null): number | null {
  if (!value) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? time : null;
}

/**
 * A host whose sitemap lists a posting URL form that no longer answers, with the form that does.
 *
 * careers.snap.com's sitemap lists /careers/job?id=<reqId>, which answers 302 to /404, while /job?id=<reqId> answers
 * 200 with the posting's own title in <title> and og:title (measured 22 Dec 2026: /job?id=R0047561, 148 KB,
 * "Manager, Policy Communications & Public Affairs"). The rewrite is one declared path per host, so it can never
 * rewrite another site's URLs, and the page facts still have to come from the page itself.
 */
export const SITEMAP_URL_REWRITES: Readonly<Record<string, { pattern: RegExp; replace: string }>> = {
  "careers.snap.com": { pattern: /^\/careers\/job$/, replace: "/job" },
};

/** The live form of a posting URL, when the host's sitemap names an older one. */
export function rewrittenJobUrl(url: string, host: string): string {
  const rule = SITEMAP_URL_REWRITES[host];
  if (!rule) return url;
  let parsed: URL;
  try { parsed = new URL(url); } catch { return url; }
  if (!rule.pattern.test(parsed.pathname)) return url;
  return `https://${host}${rule.replace}${parsed.search}`;
}

/**
 * The posting URLs on this host. A sitemap may name other hosts and other kinds of page, so only a same-host
 * `/job/...` URL is a posting here; everything else is dropped rather than fetched.
 */
export function jobUrlsForHost(entries: readonly (SitemapEntry | string)[], host: string): string[] {
  const seen = new Set<string>();
  const found: { url: string; at: number | null; index: number }[] = [];
  for (const entry of entries) {
    const loc = typeof entry === "string" ? entry : entry.loc;
    const at = typeof entry === "string" ? null : lastmodTime(entry.lastmod);
    let parsed: URL;
    try { parsed = new URL(loc); } catch { continue; }
    if (parsed.protocol !== "https:" || parsed.hostname !== host || parsed.port || parsed.username || parsed.password) continue;
    // The rewrite comes before the path check: a host whose sitemap names an older form must still be recognised.
    const live = new URL(rewrittenJobUrl(`https://${host}${parsed.pathname}${parsed.search}`, host));
    // A posting path is /job/<segment> or a bare /job that carries its id in the query (careers.snap.com/job?id=).
    if (!/^\/job(?:\/[A-Za-z0-9%._~!$&'()*+,;=:@/-]+)?$/.test(live.pathname) || live.pathname.includes("..")) continue;
    const href = `https://${host}${live.pathname}${live.search}`;
    if (seen.has(href)) continue;
    seen.add(href);
    found.push({ url: href, at, index: found.length });
  }
  // Newest first when the file dates its entries, so a bounded slice spends itself on the postings a person would
  // actually apply to. An undated entry keeps its document position after the dated ones rather than jumping the queue.
  const distinctDates = new Set(found.map(entry => entry.at).filter((value): value is number => value !== null));
  if (distinctDates.size >= 2) {
    found.sort((a, b) => {
      if (a.at === null && b.at === null) return a.index - b.index;
      if (a.at === null) return 1;
      if (b.at === null) return -1;
      return b.at - a.at || a.index - b.index;
    });
    return found.map(entry => entry.url);
  }
  // Every entry carries the same lastmod, so the file dates itself but the date orders nothing: careers.hcltech.com's
  // whole 13,519-entry file is dated 2026-12-19 and its <priority> is a constant 0.9 (measured 22 Dec 2026). What is
  // left is the SuccessFactors requisition id at the end of the path, which is issued in sequence, so a higher id is a
  // newer posting. That is a PROXY, not a date: it is used only when the file dates itself uselessly, a file with no
  // dates at all keeps its document order, and the reader never claims a posting date from it.
  if (found.some(entry => entry.at !== null)) {
    const idOf = (url: string): number | null => {
      const match = /\/(\d{6,})\/?$/.exec(new URL(url).pathname);
      const id = match ? Number(match[1]) : NaN;
      return Number.isFinite(id) ? id : null;
    };
    found.sort((a, b) => {
      const left = idOf(a.url);
      const right = idOf(b.url);
      if (left === null && right === null) return a.index - b.index;
      if (left === null) return 1;
      if (right === null) return -1;
      return right - left || a.index - b.index;
    });
  }
  return found.map(entry => entry.url);
}

/** The URLs this host's own robots.txt allows. A disallowed one is dropped here, before any request is made. */
export function allowedSitemapUrls(robotsText: string, urls: readonly string[]): string[] {
  return urls.filter(url => {
    try { return robotsAllows(robotsText, new URL(url).pathname); } catch { return false; }
  });
}

/** The India cities and country tokens a Wipro slug carries, so India is filtered from the sitemap before any page
 *  is read. HCLTech's slugs carry no location at all (0 of 13,518), so its India filter has to come from the page. */
const INDIA_TOKENS = [
  "india", "ind", "bengaluru", "bangalore", "chennai", "hyderabad", "pune", "mumbai", "noida", "gurugram",
  "gurgaon", "kolkata", "kochi", "coimbatore", "ahmedabad", "delhi", "trivandrum", "thiruvananthapuram",
  "bhubaneswar", "vadodara", "jaipur", "indore", "nagpur", "mysore", "mysuru", "chandigarh", "visakhapatnam",
];

/** True when the URL's own path names an India place, which is the only India signal available before a page read. */
export function slugNamesIndia(url: string): boolean {
  const path = (() => { try { return new URL(url).pathname.toLowerCase(); } catch { return ""; } })();
  return INDIA_TOKENS.some(token => path.includes(`-${token}-`) || path.includes(`-${token}/`) || path.endsWith(`-${token}`) || path.includes(`/${token}/`));
}

/**
 * The slice of the list this read takes, and where the next read starts. A cursor past the end wraps to 0, so a
 * rotating cursor eventually covers the whole list without the reader ever claiming one read was the whole board.
 */
export function sitemapSlice(urls: readonly string[], cursor: number, budget: number): { slice: string[]; nextCursor: number; wrapped: boolean } {
  const size = Math.max(1, Math.min(Math.floor(budget) || SITEMAP_DEFAULT_BUDGET, SITEMAP_MAX_BUDGET));
  if (urls.length === 0) return { slice: [], nextCursor: 0, wrapped: false };
  const start = Number.isFinite(cursor) && cursor >= 0 ? Math.floor(cursor) % urls.length : 0;
  const end = start + size;
  const wrapped = end >= urls.length;
  const slice = wrapped ? urls.slice(start) : urls.slice(start, end);
  return { slice, nextCursor: wrapped ? 0 : end, wrapped };
}

/** The cursor a source row's `etag` carries, or 0. Anything else in that column is not a cursor. */
export function cursorOfEtag(etag: string | null | undefined): number {
  const match = /^cursor:(\d+)$/.exec(String(etag ?? "").trim());
  const value = match ? Number(match[1]) : 0;
  return Number.isFinite(value) && value >= 0 ? value : 0;
}

export type SitemapJobFacts = { title: string; country: string | null; location: string | null; postedAt: string | null };

/**
 * The date a posting page states, as `yyyy-mm-dd`, or null when it states none. The page carries it as
 * `<meta itemprop="datePosted" content="Sun Dec 13 02:00:00 UTC 2026">`, and the sitemap itself carries no date, so
 * this is the only place one comes from. Measured on careers.capgemini.com, 27 Dec 2026. A date that cannot be read is
 * null rather than a guess: the page is not required to state one.
 */
function postedDateOf(html: string): string | null {
  const raw = /<meta[^>]+itemprop="datePosted"[^>]+content="([^"]{4,60})"[^>]*>/i.exec(html)?.[1]
    ?? /<meta[^>]+content="([^"]{4,60})"[^>]+itemprop="datePosted"[^>]*>/i.exec(html)?.[1]
    ?? "";
  const text = decodeEntities(raw).trim();
  if (!text) {
    // JOBS-sitemap-jsonld: a TalentBrew/Radancy page (jobs.citi.com, measured 28 Dec 2026) states no itemprop meta and
    // carries the date only in its schema.org JobPosting block as "datePosted":"2026-12-27". Read that rather than
    // publish a posting with no date at all; a page that states neither still returns null.
    const ld = /"datePosted"\s*:\s*"(\d{4})-(\d{2})-(\d{2})/.exec(html);
    return ld ? `${ld[1]}-${ld[2]}-${ld[3]}` : null;
  }
  const iso = /(\d{4})-(\d{2})-(\d{2})/.exec(text);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString().slice(0, 10);
}

/**
 * The entities a posting title carries, decoded in ONE replace.
 *
 * Some templates encode twice ("Category &amp;amp; Brand Planner", measured on Capgemini 22 Dec 2026), so the pattern
 * names the double-encoded form explicitly: an entity may carry one `amp;` prefix inside it, and that whole shape
 * becomes the character in a single pass. Nothing here unescapes its own output - there is no second pass and no loop -
 * which is what CodeQL's js/double-escaping rule objected to in both earlier shapes, and it was right to: a function
 * that unescapes its own result owns a conversion it should not own.
 *
 * The wider rule this is an instance of: text that came out of HTML should be decoded where it is rendered, by the one
 * place that owns "this came from HTML", not by every reader that stores it. This function is the narrow, measured case
 * - a single replace that fixes the double encoding one host actually emits - and not a general unescape.
 *
 * A page that states a plain `&` keeps it, and a single-encoded entity decodes once.
 */
const ENTITY_NAMES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", "#39": "'", nbsp: " " };
const ENTITY = /&(amp;)?(amp|lt|gt|quot|apos|#39|nbsp);/g;
export function decodeEntities(value: string): string {
  return String(value ?? "")
    .replace(ENTITY, (_match, _ampPrefix: string | undefined, name: string) => ENTITY_NAMES[name] ?? _match)
    .trim();
}

/**
 * Title, country and location out of a SuccessFactors posting page, which is server-rendered. The title is the
 * document title with its " Job Details | Employer" suffix removed; the country and the location are the header's
 * own spans, the first naming the country and the next the city list after a pipe. Nothing is invented: a page that
 * states neither returns nulls.
 */
/**
 * The place a posting page states in its own schema.org markup: `<meta itemprop="streetAddress" content="Navi Mumbai, IN">`.
 * Read from the tag that carries the itemprop, so attribute order does not matter, and decoded like every other value
 * from this page. Null when the page states none.
 */
function streetAddressOf(html: string): string | null {
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    if (!/itemprop=["']streetAddress["']/i.test(tag)) continue;
    const place = decodeEntities(/content=["']([^"']{1,120})["']/i.exec(tag)?.[1] ?? "").trim();
    if (place) return place;
  }
  // JOBS-sitemap-jsonld: the same TalentBrew/Radancy pages put the place in the JobPosting block instead of a meta tag
  // - "addressLocality":"Mumbai" with an optional "addressRegion" - so the city is read from there. An empty
  // streetAddress is what jobs.citi.com serves, so the meta rule above finds nothing on those pages.
  const locality = /"addressLocality"\s*:\s*"([^"]{1,80})"/.exec(html)?.[1];
  if (locality) {
    const region = /"addressRegion"\s*:\s*"([^"]{1,80})"/.exec(html)?.[1];
    const place = decodeEntities(region ? `${locality}, ${region}` : locality).trim();
    if (place) return place;
  }
  return null;
}

/**
 * JOBS-embedded-record (owner, 29 Dec 2026): a growing class of boards publishes no schema.org markup and no ATS header
 * spans - it serializes the posting as a record inside the page and renders it with script. Measured 29 Dec 2026:
 *   careers.snap.com      /job?id=R0047877: itemprop 0, streetAddress 0, addressLocality 0, application/ld+json 0,
 *                         datePosted 0; the record carries "offices":[{"location":"Los Angeles, California",...}]
 *                         and "primary_location":"Los Angeles".
 *   careers.walmart.com   /us/en/jobs/R-1075582: same absences, record carries
 *                         "primaryLocation":{"city":"DAYTON","stateCode":"TX","country":"United States",...}.
 * Both state the place; neither states it where the generic parser looks. This reads the place from either shape, in the
 * page's own words, and returns null when neither is present - a place is never inferred from the apply URL, because a
 * plausible-but-wrong city is worse than no city at all. The reader is shape-based rather than host-based so that a host
 * joining this class is a dispatch line, not a second parser.
 */
export const SNAP_CAREER_HOST = "careers.snap.com";

/** "DAYTON" -> "Dayton": Walmart's record uppercases its city. */
function titleCasePlace(text: string): string {
  return text.toLowerCase().replace(/(^|[\s-])([a-z])/g, (_match, lead: string, letter: string) => `${lead}${letter.toUpperCase()}`);
}

export function embeddedPlaceOf(html: string): { location: string | null; country: string | null } {
  const text = String(html ?? "");
  // Shape 1: a primaryLocation object with a city (usually with a state code and a country).
  const primary = /"primaryLocation"\s*:\s*\{([^{}]{0,800})\}/.exec(text)?.[1] ?? "";
  if (primary) {
    const city = /"city"\s*:\s*"([^"]{1,80})"/.exec(primary)?.[1]?.trim() ?? "";
    const stateCode = /"stateCode"\s*:\s*(?:"([^"]{1,10})"|null)/.exec(primary)?.[1]?.trim() ?? "";
    const country = /"country"\s*:\s*"([^"]{1,80})"/.exec(primary)?.[1]?.trim() ?? "";
    if (city) return { location: `${titleCasePlace(city)}${stateCode ? `, ${stateCode}` : ""}`, country: country || null };
  }
  // Shape 2: an offices array whose first entry names the place, with primary_location as the fallback.
  const office = /"offices"\s*:\s*\[\s*\{[^{}]{0,400}"location"\s*:\s*"([^"]{1,120})"/.exec(text)?.[1]?.trim() ?? "";
  const primaryLocation = /"primary_location"\s*:\s*"([^"]{1,120})"/.exec(text)?.[1]?.trim() ?? "";
  const place = office || primaryLocation;
  if (place) {
    const country = /"country"\s*:\s*"([^"]{1,80})"/.exec(text)?.[1]?.trim() ?? "";
    return { location: decodeEntities(place), country: country || null };
  }
  return { location: null, country: null };
}

/**
 * JOBS-embedded-record (owner, 29 Dec 2026): Snap's posting page, read from the record it serializes. The posted date
 * stays null: the record carries "startDate" and "lastUpdateDateTime", neither of which is a posting date, and a crawl
 * time dressed as one would be a claim about freshness we cannot support.
 */
export function snapJobPageFacts(html: string): SitemapJobFacts | null {
  const text = String(html ?? "");
  const rawTitle = /<title[^>]*>([^<]{1,300})<\/title>/i.exec(text)?.[1]?.trim() ?? "";
  const recordTitle = /"title"\s*:\s*"([^"]{1,200})"/.exec(text)?.[1]?.trim() ?? "";
  const title = decodeEntities((rawTitle || recordTitle).replace(/\s+-\s+[^-]{1,60}Careers\s*$/i, "").trim());
  if (!title) return null;
  const place = embeddedPlaceOf(text);
  return { title, country: place.country, location: place.location, postedAt: null };
}

/**
 * @param host the board host the page was read from. A host in the serialized-record class is parsed by its own
 * extractor; every other host takes the generic rules below, unchanged.
 */
export function parseSitemapJobPage(html: string, host?: string): SitemapJobFacts | null {
  // JOBS-embedded-record (owner, 29 Dec 2026): Snap is the first caller of the shared reader. Walmart's record shape is
  // supported by `embeddedPlaceOf` and covered by a test, but no host branch is added for it: that board is parked on a
  // geographic-priority decision, and a live board should not depend on a held patch.
  if (host && host.toLowerCase() === SNAP_CAREER_HOST) return snapJobPageFacts(html);
  const text = String(html ?? "");
  // A host with no " Job Details | Employer" suffix carries the posting's name in og:title too, so that is the
  // fallback when <title> names the site rather than the role.
  // og:title on a posting page is the posting own name; <title> may name the site instead ("Life at Snap"), so the
  // posting name is preferred and <title> is the fallback.
  const rawTitle = /<meta[^>]+property="og:title"[^>]+content="([^"]{1,300})"/i.exec(text)?.[1]?.trim()
    || /<title>([^<]{1,300})<\/title>/i.exec(text)?.[1]?.trim()
    || "";
  const title = decodeEntities(rawTitle.replace(/\s+(?:Job Details|Jobs?|Careers?)\s*\|.*$/i, "").replace(/\s*\|\s*.*$/, "")).trim();
  if (!title) return null;
  const spans = Array.from(text.matchAll(/<span[^>]*class="[^"]*rtltextaligneligible[^"]*"[^>]*>([^<]{1,120})<\/span>/gi)).map(match => decodeEntities(match[1])).filter(Boolean);
  const country = spans[0] ?? null;
  const second = spans[1] ? spans[1].replace(/^\|\s*/, "").trim() : "";
  // A second span that is only digits is a postal code, not a place: Capgemini's header gives "India" then "600148".
  // Storing that as a location would put a number where a city belongs, so it is dropped and the country is kept.
  // The place is stated in the page's own schema.org markup, which both sampled pages carry and which the header spans
  // do not: "Navi Mumbai, IN" and "Diegem, BE" (measured 27 Dec 2026). The span rule stays as the fallback for a page
  // that states no address, and a bare postal code is still refused as a place.
  const location = streetAddressOf(text) ?? (second && !/^\d[\d\s-]*$/.test(second) ? second : null);
  return { title, country, location, postedAt: postedDateOf(text) };
}

/**
 * One posting as a catalog job. The sitemap itself carries no date and no work mode: the date comes from the posting
 * page's own `datePosted` when it states one, and neither is invented when it does not.
 */
export function sitemapJobOf(url: string, facts: SitemapJobFacts): NormalizedCatalogJob | null {
  const title = facts.title.trim();
  if (!title) return null;
  let parsed: URL;
  try { parsed = new URL(url); } catch { return null; }
  const segments = parsed.pathname.split("/").filter(Boolean);
  // The requisition id is the path's trailing number, or the `id` query parameter on a host that carries it there
  // (careers.snap.com/job?id=R0047561), which is what makes a duplicate check stable.
  const reqId = parsed.searchParams.get("id")?.trim()
    || [...segments].reverse().find(segment => /^\d{5,}$/.test(segment))
    || segments[segments.length - 1]
    || url;
  const location = facts.location?.trim() || null;
  return {
    externalId: reqId,
    title,
    rawLocation: location,
    locations: location ? [location] : [],
    workMode: "unknown",
    department: null,
    applyUrl: `https://${parsed.hostname}${parsed.pathname}${parsed.search}`,
    snippet: "",
    publishedAt: facts.postedAt,
  };
}

async function readCached(url: string, host: string, ttlMs: number, maxBytes: number, fetchImpl: GuardedFetchOptions["fetchImpl"], cache: BoundedTtlCache<string, string>): Promise<string | null> {
  const hit = cache.get(url);
  if (hit !== undefined) return hit;
  const read = await fetchGuardedText(url, { allowedHost: [host], maxBytes, fetchImpl });
  if (!read.ok) return null;
  cache.set(url, read.text, ttlMs);
  return read.text;
}

/**
 * The canonical URL a posting redirects to, or null. A sitemap's URL can be stale: careers.wipro.com's entry
 * /job/Chennai-TECHNO-FUNCTIONAL-CONSULTANT-L2-IND-600119/1341155655/ answers 302 to the same posting at
 * /job/Chennai-TECHNO-FUNCTIONAL-CONSULTANT-L2-IND-600119/135284-en_US/. One hop is followed when the target is the
 * same host and still a /job/ page, and the canonical URL becomes the job's apply URL; anything else is refused.
 */
export function canonicalJobUrl(location: string, host: string): string | null {
  let parsed: URL;
  try { parsed = new URL(location, `https://${host}`); } catch { return null; }
  if (parsed.protocol !== "https:" || parsed.hostname !== host || parsed.port || parsed.username || parsed.password) return null;
  if (!parsed.pathname.startsWith("/job/") || parsed.pathname.includes("..")) return null;
  return `https://${host}${parsed.pathname}`;
}

/** One posting page's text and the URL it was actually read from, following the single canonical hop described above. */
async function readJobPage(
  url: string,
  host: string,
  fetchImpl: GuardedFetchOptions["fetchImpl"],
): Promise<{ text: string; url: string } | null> {
  const cached = pageTextCache.get(url);
  if (cached !== undefined) return { text: cached, url };
  const read = await fetchGuardedText(url, { allowedHost: [host], maxBytes: SITEMAP_PAGE_MAX_BYTES, fetchImpl });
  if (read.ok) {
    pageTextCache.set(url, read.text, SITEMAP_PAGE_TTL_MS);
    return { text: read.text, url };
  }
  if (read.reason !== "redirect_refused" || !read.location) return null;
  const canonical = canonicalJobUrl(read.location, host);
  if (!canonical || canonical === url) return null;
  const hop = await fetchGuardedText(canonical, { allowedHost: [host], maxBytes: SITEMAP_PAGE_MAX_BYTES, fetchImpl });
  if (!hop.ok) return null;
  pageTextCache.set(url, hop.text, SITEMAP_PAGE_TTL_MS);
  pageTextCache.set(canonical, hop.text, SITEMAP_PAGE_TTL_MS);
  return { text: hop.text, url: canonical };
}

/**
 * Reads one slice of a host's sitemap and the posting pages in it, and returns the jobs plus the cursor for the next
 * read. A URL the host's robots.txt disallows is never requested; a page that fails to read is skipped rather than
 * ending the slice, so one bad page cannot hide the rest.
 */
export async function fetchSitemapJobBoard(
  source: { provider: string; boardToken: string; etag?: string | null },
  opts: {
    fetchImpl?: GuardedFetchOptions["fetchImpl"];
    budget?: number;
    /** Read every page in the list instead of one slice. Tests only: a sweep must never do this. */
    wholeList?: boolean;
    /** Skip the India prefilter, for a host whose slugs carry no location. */
    indiaOnly?: boolean;
    /**
     * JOBS-place-repair (owner, 29 Dec 2026): posting URLs whose stored row carries no place yet. They are read first,
     * outside the slice and outside the cursor, so a row stored before place-reading landed is repaired on the next
     * pass instead of waiting for a full rotation - Capgemini holds 6,144 posting URLs at 200 a pass on a six-hour
     * cadence, about a week for one revolution, which is why 12 of its 50 published rows still have no place.
     *
     * Capped by SITEMAP_REPAIR_MAX and never taken out of the slice's budget: the rotation and its nextCursor are
     * untouched, so a board with a long repair queue still covers new postings at the same rate, and a row leaves the
     * list by construction once it has a place. The store builds the list; the reader only bounds the work.
     */
    repairUrls?: readonly string[];
    now?: () => number;
  } = {},
): Promise<FetchJobBoardResult> {
  const host = sitemapHost(source.boardToken);
  if (!host) return { ok: false, reason: "invalid_input" };
  // JOBS-refused-beats-allowlist (owner, 27 Dec 2026): a host whose own terms forbid automated reading is refused
  // before any request, robots.txt included - the same rule careersPage.ts already applies. A robots.txt that permits
  // the path answers a different question from whether the employer permits the read at all. Checked before the
  // allowlist so the refusal, not a bare invalid_input, is what an administrator reads.
  const refused = refusedCareerHost(host);
  if (refused) {
    return { ok: false, reason: "refused_host",
      detail: `${refused.host} is not read (${refused.kind === "terms" ? "its own terms forbid it" : "its pages challenge our client"}, measured ${refused.measured}, ${refused.evidenceUrl})` };
  }
  if (!sitemapHostAdmitted(host)) return { ok: false, reason: "invalid_input" };
  const robots = await readCached(`https://${host}/robots.txt`, host, SITEMAP_TTL_MS, 64 * 1024, opts.fetchImpl, robotsCache);
  if (robots === null) return { ok: false, reason: "http_error", status: 403 };
  if (!robotsAllows(robots, "/sitemap.xml")) return { ok: false, reason: "invalid_input" };
  let urls = sitemapCache.get(host);
  if (!urls) {
    const xml = await readCached(`https://${host}/sitemap.xml`, host, SITEMAP_TTL_MS, SITEMAP_MAX_BYTES, opts.fetchImpl, sitemapTextCache);
    if (xml === null) return { ok: false, reason: "invalid_payload" };
    urls = allowedSitemapUrls(robots, jobUrlsForHost(parseSitemapEntries(xml), host));
    sitemapCache.set(host, urls, SITEMAP_TTL_MS);
  }
  if (urls.length === 0) return { ok: false, reason: "invalid_payload" };
  // India first, not India only: the slug prefilter decides the order, so the roles the catalog wants most are read
  // first, and the rest of the list still gets covered as the cursor rotates instead of being dropped for good.
  const list = opts.indiaOnly === false ? urls : [...urls.filter(slugNamesIndia), ...urls.filter(url => !slugNamesIndia(url))];
  const { slice, nextCursor } = opts.wholeList
    ? { slice: list, nextCursor: 0 }
    : sitemapSlice(list, cursorOfEtag(source.etag), opts.budget ?? SITEMAP_DEFAULT_BUDGET);
  // JOBS-place-repair (owner, 29 Dec 2026): the repair reads come first and are extra. They are filtered to this host,
  // so a stored URL on another host is never fetched through this board, and deduplicated against the slice so a URL
  // that is both due for rotation and due for repair costs one request.
  const repair = (opts.repairUrls ?? [])
    .filter(url => {
      try { return new URL(url).hostname.toLowerCase() === host; } catch { return false; }
    })
    .slice(0, SITEMAP_REPAIR_MAX);
  const jobs: NormalizedCatalogJob[] = [];
  const seen = new Set<string>();
  let bytes = 0;
  // Array spread, not a Set: this project's target will not iterate a Set in a for...of (TS2802).
  const repairOnly = repair.filter(url => !slice.includes(url));
  for (const url of [...repairOnly, ...slice]) {
    if (!robotsAllows(robots, new URL(url).pathname)) continue;
    let facts = pageCache.get(url);
    let readFrom = url;
    if (!facts) {
      const page = await readJobPage(url, host, opts.fetchImpl);
      if (page === null) continue;
      const parsed = parseSitemapJobPage(page.text, host);
      if (!parsed) continue;
      facts = parsed;
      readFrom = page.url;
      pageCache.set(url, facts, SITEMAP_PAGE_TTL_MS);
    }
    const job = sitemapJobOf(readFrom, facts);
    if (job && !seen.has(job.externalId)) { seen.add(job.externalId); jobs.push(job); }
  }
  return { ok: true, notModified: false, jobs, bytes, etag: `cursor:${nextCursor}` };
}
