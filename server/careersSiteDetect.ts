// SEARCH-careers-site-detect (D-431, D-432): the pure half of finding a company's careers jobs the way
// LinkedIn, Indeed and Google for Jobs do. From pages on the company's own official site: find its
// careers page (homepage link, common paths, sitemap), detect which applicant-tracking system (ATS) the
// page links, embeds or loads, and recognise individual job pages. No I/O here: server/careersSite.ts
// reads the pages, honouring robots.txt, through the shared career reader.
//
// A board found on the company's own official page is proven the company's (D-424 (3)), except on a page
// that links several companies' boards (a portfolio or partner list), where only a board under the
// company's own slug counts. SmartRecruiters, BambooHR and Rippling are detected but never read.
import { getDomain } from "tldts";

export const ATS_PROVIDERS = [
  "greenhouse", "lever", "ashby", "workable", "recruitee", "personio", "bamboohr",
  "teamtailor", "rippling", "workday", "icims", "jazzhr", "breezy", "smartrecruiters",
] as const;
export type AtsProvider = (typeof ATS_PROVIDERS)[number];

/** Why a detected board is never read. A provider not listed here has a permitted, keyless reader. */
export const ATS_NOT_READ: Partial<Record<AtsProvider, string>> = {
  smartrecruiters: "its API's robots.txt disallows every crawler but one (D-424 (4))",
  bamboohr: "its terms restrict automated reading (D-431)",
  rippling: "its terms restrict automated reading (D-431)",
  workday: "no free, permitted reader yet (D-424 (5))",
  icims: "no free, permitted reader yet",
  jazzhr: "no free, permitted reader yet",
  breezy: "no free, permitted reader yet",
};

export type AtsDetection = { provider: AtsProvider; slug: string | null; boardUrl: string; region?: "eu"; count: number };
export type PickedBoard = AtsDetection & { readable: boolean };

/** A board slug, never a URL (the readers' own BOARD_TOKEN). */
const SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/;
const MAX_URLS = 3_000;
const MAX_HTML = 2_000_000;
/** More distinct boards than this on one page reads as a list of other companies' boards. */
const MAX_TRUSTED_BOARDS = 2;
const RESERVED_SUBDOMAINS = new Set(["www", "api", "app", "apply", "jobs", "careers", "help", "support", "status", "blog", "static", "cdn", "assets", "login"]);
/** Recruitee's marketing and tracking infrastructure, not tenant boards, regardless of the URL path. */
const RECRUITEE_NON_TENANT_HOSTS = new Set(["landing.recruitee.com", "tagging-server.recruitee.com"]);
const STATIC_ASSET = /\.(?:[cm]?js|css|map|png|jpe?g|gif|svg|webp|avif|ico|bmp|tiff?|woff2?|ttf|otf|eot|mp4|webm|m4v|mov|avi|mp3|wav|ogg|oga|ogv)$/i;

export const registrable = (host: string): string => getDomain(host.toLowerCase().replace(/\.$/, ""), { allowPrivateDomains: true }) ?? "";

/** An https URL on the company's own registrable domain, with no credentials or port. */
export function isOfficialUrl(url: string, domain: string): boolean {
  try {
    const parsed = new URL(url);
    const official = registrable(domain);
    return parsed.protocol === "https:" && !parsed.username && !parsed.password && !parsed.port && official !== "" && registrable(parsed.hostname) === official;
  } catch { return false; }
}

/** One pass, so an escaped entity ("&amp;#47;") is never unescaped twice. */
const decode = (value: string) => value.replace(/&amp;|&#x2F;|&#47;|\\\//gi, match => (match.toLowerCase() === "&amp;" ? "&" : "/"));

/** Every absolute or attribute URL a page names: links, iframes, scripts, styles, forms and JSON strings. */
function urlsOf(html: string, pageUrl: string): URL[] {
  const text = decode(html.slice(0, MAX_HTML));
  const found: URL[] = [];
  const add = (raw: string) => {
    if (found.length >= MAX_URLS) return;
    try { found.push(new URL(raw, pageUrl)); } catch { /* not a destination */ }
  };
  // Absolute URLs once each (attributes and JSON strings alike); protocol-relative attributes resolved.
  for (const match of Array.from(text.matchAll(/\b(?:href|src|action|data-src|data-url)\s*=\s*["'](\/\/[^"']{1,2000})["']/gi))) add(match[1]);
  for (const match of Array.from(text.matchAll(/https?:\/\/[a-z0-9.-]{1,253}(?::\d{1,5})?(?:\/[^\s"'<>\\)`]{0,1000})?/gi))) add(match[0]);
  return found;
}

const segments = (url: URL) => url.pathname.split("/").filter(Boolean);
const slugOf = (value: string | undefined | null): string | null => {
  const slug = (value ?? "").toLowerCase();
  return SLUG.test(slug) ? slug : null;
};
const subdomainSlug = (host: string, suffix: string): string | null => {
  if (!host.endsWith(suffix)) return null;
  const label = host.slice(0, -suffix.length);
  return label.includes(".") || RESERVED_SUBDOMAINS.has(label) ? null : slugOf(label);
};

/** One URL's board, if it is a board link, embed or API on a known ATS host.
 * Detection normalizes slugs; catalog routing may supply its case-preserving path-token validator. */
export function boardOf(url: URL, pageUrl: string, pathTokenOf: (value: string | undefined | null) => string | null = slugOf): Omit<AtsDetection, "count"> | null {
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const host = url.hostname.toLowerCase();
  if (RECRUITEE_NON_TENANT_HOSTS.has(host)) return null;
  // Custom-domain careers sites are identified by these providers' CDN assets, not a tenant host.
  const origin = new URL(pageUrl).origin;
  if (/(^|\.)recruiteecdn\.com$/.test(host)) return { provider: "recruitee", slug: null, boardUrl: origin };
  if (/(^|\.)teamtailor-cdn\.com$/.test(host)) return { provider: "teamtailor", slug: null, boardUrl: origin };
  // An unrelated tenant asset is not a board; BambooHR's documented embed script is board evidence.
  if (STATIC_ASSET.test(url.pathname) && !(host.endsWith(".bamboohr.com") && url.pathname === "/js/embed.js")) return null;
  const parts = segments(url);
  if (host === "boards.greenhouse.io" || host === "job-boards.greenhouse.io" || host === "boards.eu.greenhouse.io" || host === "job-boards.eu.greenhouse.io") {
    const eu = host.includes(".eu.");
    const slug = parts[0] === "embed" ? pathTokenOf(url.searchParams.get("for")) : pathTokenOf(parts[0]);
    if (!slug || slug === "embed") return null;
    return { provider: "greenhouse", slug, boardUrl: `https://job-boards.${eu ? "eu." : ""}greenhouse.io/${slug}`, ...(eu ? { region: "eu" as const } : {}) };
  }
  if (host === "boards-api.greenhouse.io" && parts[0] === "v1" && parts[1] === "boards") {
    const slug = pathTokenOf(parts[2]);
    return slug ? { provider: "greenhouse", slug, boardUrl: `https://job-boards.greenhouse.io/${slug}` } : null;
  }
  if (host === "jobs.lever.co" || host === "jobs.eu.lever.co" || ((host === "api.lever.co" || host === "api.eu.lever.co") && parts[0] === "v0" && parts[1] === "postings")) {
    const eu = host.includes(".eu.");
    const slug = pathTokenOf(host.startsWith("api.") ? parts[2] : parts[0]);
    return slug ? { provider: "lever", slug, boardUrl: `https://jobs.${eu ? "eu." : ""}lever.co/${slug}`, ...(eu ? { region: "eu" as const } : {}) } : null;
  }
  if (host === "jobs.ashbyhq.com" || (host === "api.ashbyhq.com" && parts[0] === "posting-api" && parts[1] === "job-board")) {
    const slug = pathTokenOf(host === "jobs.ashbyhq.com" ? parts[0] : parts[2]);
    return slug ? { provider: "ashby", slug, boardUrl: `https://jobs.ashbyhq.com/${slug}` } : null;
  }
  if (host === "apply.workable.com") {
    const slug = parts[0] === "j" || parts[0] === "api" ? null : pathTokenOf(parts[0]);
    return slug ? { provider: "workable", slug, boardUrl: `https://apply.workable.com/${slug}/` } : null;
  }
  const tenant = (provider: AtsProvider, suffix: string, board: (slug: string) => string): Omit<AtsDetection, "count"> | null => {
    const slug = subdomainSlug(host, suffix);
    return slug ? { provider, slug, boardUrl: board(slug) } : null;
  };
  if (host.endsWith(".workable.com")) return tenant("workable", ".workable.com", slug => `https://apply.workable.com/${slug}/`);
  if (host.endsWith(".recruitee.com")) return tenant("recruitee", ".recruitee.com", slug => `https://${slug}.recruitee.com`);
  if (host.endsWith(".jobs.personio.de")) return tenant("personio", ".jobs.personio.de", slug => `https://${slug}.jobs.personio.de`);
  if (host.endsWith(".jobs.personio.com")) return tenant("personio", ".jobs.personio.com", slug => `https://${slug}.jobs.personio.com`);
  if (host.endsWith(".bamboohr.com")) return tenant("bamboohr", ".bamboohr.com", slug => `https://${slug}.bamboohr.com/careers`);
  if (host.endsWith(".teamtailor.com")) return tenant("teamtailor", ".teamtailor.com", slug => `https://${slug}.teamtailor.com`);
  if (host === "ats.rippling.com") {
    const slug = slugOf(parts[0]);
    return slug && slug !== "api" ? { provider: "rippling", slug, boardUrl: `https://ats.rippling.com/${slug}/jobs` } : null;
  }
  const workday = /^([a-z0-9][a-z0-9-]{0,62})\.(wd\d{1,3})\.myworkday(?:jobs|site)\.com$/.exec(host);
  if (workday) {
    const site = (/^[a-z]{2}(?:-[a-z]{2})?$/i.test(parts[0] ?? "") ? parts[1] : parts[0]) ?? "";
    if (!/^[A-Za-z0-9_-]{1,100}$/.test(site) || site === "recruiting") return null;
    return { provider: "workday", slug: workday[1], boardUrl: `https://${host}/${site}` };
  }
  if (host.endsWith(".icims.com")) return tenant("icims", ".icims.com", slug => `https://${slug}.icims.com/jobs`);
  if (host.endsWith(".applytojob.com")) return tenant("jazzhr", ".applytojob.com", slug => `https://${slug}.applytojob.com/apply`);
  if (host === "app.jazz.co" && parts[0] === "widgets") {
    const slug = slugOf(parts[parts.length - 1]);
    return slug ? { provider: "jazzhr", slug, boardUrl: `https://${slug}.applytojob.com/apply` } : null;
  }
  if (host.endsWith(".breezy.hr")) return tenant("breezy", ".breezy.hr", slug => `https://${slug}.breezy.hr`);
  if (host === "jobs.smartrecruiters.com" || host === "careers.smartrecruiters.com" || (host === "api.smartrecruiters.com" && parts[0] === "v1" && parts[1] === "companies")) {
    const slug = pathTokenOf(host.startsWith("api.") ? parts[2] : parts[0]);
    return slug ? { provider: "smartrecruiters", slug, boardUrl: `https://jobs.smartrecruiters.com/${slug}` } : null;
  }
  return null;
}

/** Every ATS board one official page links, embeds or loads, most-named first. */
export function detectAts(html: string, pageUrl: string): AtsDetection[] {
  const boards = new Map<string, AtsDetection>();
  for (const url of urlsOf(html, pageUrl)) {
    const board = boardOf(url, pageUrl);
    if (!board) continue;
    const key = `${board.provider}|${board.slug ?? ""}|${board.region ?? ""}`;
    const seen = boards.get(key);
    if (seen) seen.count += 1;
    else boards.set(key, { ...board, count: 1 });
  }
  return Array.from(boards.values()).sort((a, b) => b.count - a.count);
}

const readable = (board: AtsDetection): boolean =>
  !ATS_NOT_READ[board.provider] && !(board.provider === "greenhouse" && board.region === "eu") && (board.slug !== null || board.provider === "recruitee" || board.provider === "teamtailor");

/** The company's own slugs: its domain label and its name as one word or hyphenated. */
export function ownSlugs(company: { name: string; domain: string }): Set<string> {
  const words = company.name.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  return new Set([registrable(company.domain).split(".")[0] ?? "", words.join(""), words.join("-")].filter(Boolean));
}

/**
 * The board the official pages prove: a readable one first, then the most-named. On a page naming more
 * than two boards only the company's own slug counts; with none of those, nothing is proven.
 */
export function pickDetection(found: AtsDetection[], company: { name: string; domain: string }): PickedBoard | null {
  const own = ownSlugs(company);
  const trusted = found.length > MAX_TRUSTED_BOARDS ? found.filter(board => board.slug !== null && own.has(board.slug)) : found;
  const ranked = trusted.map(board => ({ ...board, readable: readable(board) }));
  return ranked.find(board => board.readable) ?? ranked[0] ?? null;
}

// Link text and paths that name a careers page, in the languages SkipWait's users read most.
const CAREERS_TEXT = /\b(?:careers?|jobs|job openings|open (?:positions|roles)|join (?:us|our team)|work with us|we['’]re hiring|vacancies|karriere|stellenangebote|jobs? (?:&|und|and) karriere|carri[eè]res?|rejoignez[- ]nous|emplois?|empleos?|trabaja con nosotros|trabalhe conosco|carreiras|vacatures|werken bij|lavora con noi|carriere|kariera|kariyer)\b|採用|채용|招聘|加入我们/i;
// Products for building or distributing careers pages are not the employer's own careers page.
const CAREERS_PRODUCT = /\b(?:careers?[-\s/]+pages?|job[-\s/]+boards?)[-\s/]+(?:build(?:er|ing)|software|tools?|templates?|multi[-\s]?posting)\b|\bcareers?[-\s]+software\b/i;
const CAREERS_SEGMENT = /^(?:careers?|jobs|join(?:-us)?|work-with-us|open-(?:positions|roles)|karriere|stellenangebote|carrieres?|rejoignez-nous|empleo|empleos|trabaja-con-nosotros|carreiras|vacatures|werken-bij|lavora-con-noi|carriere|kariera|kariyer)$/i;
const LOCALE = /^[a-z]{2}(?:[-_][a-z]{2})?$/i;
const httpsOf = (url: URL) => { if (url.protocol === "http:") url.protocol = "https:"; url.hash = ""; return url.href; };

/** A careers root path: /careers, /en/jobs, /de-de/karriere (a locale may come first). */
function careersRootSegments(parts: string[]): number {
  const start = parts[0] && LOCALE.test(parts[0]) ? 1 : 0;
  return parts[start] && CAREERS_SEGMENT.test(parts[start]) ? start + 1 : -1;
}

/**
 * Whether a page names itself a careers page in its title, main heading or og:title. A guessed path (/careers,
 * careers.<domain>) must, because some servers answer any path with their homepage or a soft "not found" page.
 */
export function readsAsCareersPage(html: string): boolean {
  const head = html.slice(0, MAX_HTML);
  const named = [
    /<title\b[^>]*>([\s\S]{0,500}?)<\/title\s*>/i.exec(head)?.[1],
    /<h1\b[^>]*>([\s\S]{0,500}?)<\/h1\s*>/i.exec(head)?.[1],
    /<meta\b[^>]*\bproperty\s*=\s*["']og:title["'][^>]*\bcontent\s*=\s*["']([^"']{1,500})["']/i.exec(head)?.[1],
  ];
  return named.some(value => {
    if (value === undefined) return false;
    const text = decode(value.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ");
    return CAREERS_TEXT.test(text) && !CAREERS_PRODUCT.test(text);
  });
}

/** The homepage's links to a careers page on the company's own site, the strongest first (at most 3). */
export function careersLinksOf(html: string, pageUrl: string, domain: string): string[] {
  const scored: { url: string; score: number; index: number }[] = [];
  const anchors = Array.from(html.slice(0, MAX_HTML).matchAll(/<a\b([^>]{0,4000})>([\s\S]{0,2000}?)<\/a\s*>/gi));
  anchors.forEach((anchor, index) => {
    const href = /\bhref\s*=\s*["']([^"']{1,2000})["']/i.exec(anchor[1])?.[1];
    if (!href) return;
    let url: URL;
    try { url = new URL(decode(href), pageUrl); } catch { return; }
    if (url.protocol !== "https:" && url.protocol !== "http:") return;
    const text = anchor[2].replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
    const label = `${text} ${/\baria-label\s*=\s*["']([^"']{1,200})["']/i.exec(anchor[1])?.[1] ?? ""}`;
    if (CAREERS_PRODUCT.test(`${label} ${url.pathname}`)) return;
    const parts = segments(url);
    const byPath = parts.some(part => CAREERS_SEGMENT.test(part)) || /^(?:careers?|jobs)\./i.test(url.hostname);
    const byText = CAREERS_TEXT.test(label);
    const href2 = httpsOf(url);
    if ((!byPath && !byText) || !isOfficialUrl(href2, domain)) return;
    scored.push({ url: href2, score: (byText ? 2 : 0) + (byPath ? 1 : 0), index });
  });
  const ranked = scored.sort((a, b) => b.score - a.score || a.index - b.index).map(entry => entry.url);
  return Array.from(new Set(ranked)).slice(0, 3);
}

/** Where a careers page usually lives when the homepage does not link it. */
export function careersPathCandidates(domain: string): string[] {
  return [`https://${domain}/careers`, `https://www.${domain}/careers`, `https://${domain}/jobs`, `https://www.${domain}/jobs`, `https://careers.${domain}/`, `https://jobs.${domain}/`];
}

/** The site's own sitemaps named in its robots.txt, on its own domain only. */
export function robotsSitemaps(robots: string, domain: string): string[] {
  const found = Array.from(robots.matchAll(/^\s*sitemap\s*:\s*(\S{1,2000})\s*$/gim)).map(match => match[1]);
  return Array.from(new Set(found.filter(url => isOfficialUrl(url, domain)))).slice(0, 5);
}

/** A sitemap's own-domain locations: nested sitemaps (an index) or pages. */
export function sitemapLocs(xml: string, domain: string): { kind: "index" | "urls"; urls: string[] } {
  const kind = /<sitemapindex\b/i.test(xml) ? "index" : "urls";
  const urls: string[] = [];
  for (const match of Array.from(xml.matchAll(/<loc>\s*(?:<!\[CDATA\[)?\s*([^<\]\s]{1,2000})\s*(?:\]\]>)?\s*<\/loc>/gi))) {
    const url = decode(match[1]);
    if (isOfficialUrl(url, domain)) urls.push(url);
    if (urls.length >= 50_000) break;
  }
  return { kind, urls };
}

/** The sitemap's careers root, shortest first: /careers over /careers/engineering. */
export function sitemapCareersPage(urls: string[]): string | null {
  const roots = urls.filter(url => {
    const parsed = new URL(url);
    const parts = segments(parsed);
    return careersRootSegments(parts) === parts.length || (parts.length <= 1 && /^(?:careers?|jobs)\./i.test(parsed.hostname) && (parts.length === 0 || LOCALE.test(parts[0])));
  });
  return roots.sort((a, b) => a.length - b.length)[0] ?? null;
}

const SECTION_WORDS = /^(?:benefits|culture|teams?|locations?|students?|graduates?|interns?|internships|faq|how-we-hire|life|values|diversity|search|apply|all|open-positions|open-roles|jobs|positions|departments?|events?|blog|stories)$/i;

/** An individual job page: under a careers section, ending in an id or a long title slug. */
export function isJobPageUrl(url: string): boolean {
  let parsed: URL;
  try { parsed = new URL(url); } catch { return false; }
  const parts = segments(parsed);
  const root = careersRootSegments(parts);
  const onCareersHost = /^(?:careers?|jobs)\./i.test(parsed.hostname);
  if (root < 0 && !onCareersHost) return false;
  const rest = parts.slice(Math.max(root, 0));
  const last = rest[rest.length - 1];
  if (!last || SECTION_WORDS.test(last) || (root >= 0 && rest.length === 0)) return false;
  return /\d/.test(last) || last.split(/[-_]/).filter(Boolean).length >= 3;
}
