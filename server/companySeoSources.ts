// SEO-company-backend (D-430/D-537, D-424, D-431, D-469): the only places company SEO evidence may come from.
// - A directory company: its selected verified catalogue source (the one the company page shows), its unclosed
//   jobs from that exact source id, checked within six hours. Ashby catalogue rows are never trusted: an Ashby
//   source needs a new complete guarded read with no conditional validator, or the answer fails closed.
// - A worldwide company: an exact official-domain match from company discovery names it, then a fresh read of a
//   board that proves it is the company's (server/discoveredCompanyJobs.ts). A caller never supplies the name,
//   the board or the jobs.
// Anything unsupported, unproven, failing or stale is "unavailable", never a healthy empty list. No new crawler,
// provider or host: Workday and the never-read providers stay unread because no reader here reaches them.
import { createHash } from "node:crypto";
import { getDomain } from "tldts";
import { assignJobLevel } from "../shared/jobLevel";
import { classifyJobFunction } from "../shared/jobFunctionClassifier";
import { jobFunctionSchema } from "../shared/jobFunctions";
import { jobCatalogProviderSchema, jobLevelSchema, type JobCatalogProvider } from "../shared/jobCatalog";
import { COMPANY_SEO_SOURCE_FAILURES, type CompanySeoSourceFailure } from "../shared/companySeo";
import { COMPANY_SEO_MAX_AGE_MS, COMPANY_SEO_STALE_MAX_AGE_MS, companySeoJobSchema, companySeoSourceSchema, type CompanySeoJob, type CompanySeoSource } from "../shared/companySeo";
import type { DiscoveredCompany } from "../shared/companies";
import type { DiscoveredJob } from "../shared/discoveredJobs";
import type { HeldBoard } from "./discoveredCompanyJobs";
import type { NormalizedCatalogJob } from "./jobSources/greenhouse";
import type { StoredCatalogJob, StoredJobSource } from "./jobCatalogRoutes";
import { refusedCareerHost, refusedSourceHost, type RefusedCareerHost } from "./jobSources/sourceAdmission";
import { HOSTED_JOB_PLATFORMS } from "../shared/referralUrl";

/** Jobs a public document lists; the rest are counted in `total` and flagged `truncated`. */
export const COMPANY_SEO_JOB_LIMIT = 50;
/** A catalogue read this close to its six-hour ceiling is too old to publish. */
export const COMPANY_SEO_MIN_REMAINING_MS = 5 * 60_000;
/** An on-demand page read joins a board read at most this old (D-452 (8): refresh on open after 15 minutes). */
export const COMPANY_SEO_OPEN_FRESH_MS = 15 * 60_000;

export type CompanySeoEvidence = {
  state: "ready" | "empty";
  name: string;
  officialWebsite: string;
  jobs: CompanySeoJob[];
  sources: CompanySeoSource[];
  /** Epoch ms of the earliest required successful check. */
  checkedAtMs: number;
  total: number;
  truncated: boolean;
};
// The closed set lives in the shared contract so the public document can carry it; re-exported here for the readers.
export { COMPANY_SEO_SOURCE_FAILURES };
export type { CompanySeoSourceFailure };
export type CompanySeoSourceOutcome =
  /**
   * COMPANY-seo-stale-listings (owner, 2 Jan 2027): `staleEvidence` marks evidence built from the catalog's stored jobs
   * because the board could not be re-checked. The copy that comes from it is generated as of the check, so it is served
   * as a marked stale copy - never indexable, never claiming to be current - rather than as fresh listings.
   */
  | { status: "healthy"; evidence: CompanySeoEvidence; staleEvidence?: true }
  // The provider travels on the failure so a captured error names the class that failed, as a closed enum value.
  | { status: "unavailable"; reason: CompanySeoSourceFailure; provider?: JobCatalogProvider }
  /** Worldwide only: discovery answered and no company has this exact official domain. */
  | { status: "unproven" };

export type CompanySeoNameLookup = { status: "found"; name: string } | { status: "absent" } | { status: "degraded" };

export type CompanySeoCatalog = {
  /** The selected source, exactly as the company page selects it. */
  getSource(companyId: number): Promise<StoredJobSource | null>;
  listJobs(companyId: number): Promise<StoredCatalogJob[]>;
  /** One complete guarded read of the board with no conditional validator; null when it failed. */
  readFresh(source: StoredJobSource): Promise<NormalizedCatalogJob[] | null>;
};

export type CompanySeoSourceDeps = {
  catalog: CompanySeoCatalog;
  /** Company discovery; `clientKey` spends that client's discovery budget (a page open), none for the scheduler. */
  discover: (query: string, clientKey?: string) => Promise<{ companies: Pick<DiscoveredCompany, "name" | "domain">[]; degraded: boolean }>;
  lookupBoard: (company: { name: string; domain: string }, maxAgeMs: number) => Promise<HeldBoard>;
};

const CONTROL = /[\u0000-\u001f\u007f]/g;
const plain = (value: string, max: number): string | null => {
  const text = value.replace(CONTROL, " ").replace(/\s+/g, " ").trim().slice(0, max).trim();
  return text.length > 0 ? text : null;
};
const iso = (ms: number) => new Date(ms).toISOString();
const timeOf = (value: string | null): number | null => {
  if (!value) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
};

/** The company's official website: its own primary domain, never a caller URL. */
export const officialWebsiteOf = (domain: string) => `https://${domain}`;

const SAFE_TOKEN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/;
const SAFE_HOST = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;

/**
 * SEARCH-jobs-workday (owner, 27 Dec 2026): a Workday token is "host/site" - two segments, and the only token that
 * carries a "/". Each segment must pass the same rule a single-segment token does, the host must be a hostname, and
 * nothing may smuggle a path segment: no empty segment, no "..", no leading or trailing slash.
 *
 * This is checked here, not by the single-segment gate below, because that gate rejected every real Workday token
 * before any I/O: four directory companies answered "unavailable"/"unsupported_source" while their jobs read fine.
 */
function workdayBoardOf(token: string): { host: string; site: string } | null {
  if (token.includes("..")) return null;
  const parts = token.split("/");
  if (parts.length !== 2) return null;
  const [host, site] = parts;
  if (!SAFE_TOKEN.test(host) || !SAFE_TOKEN.test(site)) return null;
  if (!SAFE_HOST.test(host)) return null;
  return { host: host.toLowerCase(), site };
}

/** Every public board path a provider serves this token on, the first one canonical. */
export function boardUrlsFor(provider: JobCatalogProvider, token: string, evidenceUrl?: string | null): string[] {
  // JobTech is an official feed keyed by employer name, not a hosted board. Its hits link to the public
  // Platsbanken annonser path, and employer names may contain spaces or Unicode, so this case precedes the
  // host-token check. The public path, not the API host, is the checked board for the company's job links.
  if (provider === "jobtech") return ["https://arbetsformedlingen.se/platsbanken/annonser"];
  // A token is one path segment for the providers below this switch. The cases here own a different shape - a host,
  // or a host and a site - and check that shape themselves, before the single-segment rule can reject a token that
  // was never a single segment.
  switch (provider) {
    case "workday": {
      const board = workdayBoardOf(token);
      return board ? [`https://${board.host}/${encodeURIComponent(board.site)}`] : [];
    }
    // D-1033: a SuccessFactors tenant is named by its host and its listing is the portal's own search page; there is
    // no per-tenant path template to build, so the only URL is the evidence the admission was proved against.
    case "successfactors": {
      const host = token.toLowerCase();
      if (!SAFE_HOST.test(host)) return [];
      return [`https://${host}/search/?q=&startrow=0`];
    }
    // JOBS-careers-page (D-1094, owner, 22 Dec 2026): the token is the company's own host, so its board is the
    // careers page on that host. The apex is the fallback when the site keeps its roles at /careers.
    case "careers_page": {
      const host = token.toLowerCase().replace(/^www\./, "");
      if (!SAFE_HOST.test(host)) return [];
      return [`https://${host}/careers/`, `https://www.${host}/careers/`];
    }
    // JOBS-phenom (D-1126, owner, 23 Dec 2026): the token is the employer's own career-site host, and its public
    // board is that host's own search page - the same page its /widgets endpoint feeds.
    case "phenom": {
      const host = token.toLowerCase();
      if (!SAFE_HOST.test(host)) return [];
      return [`https://${host}/`];
    }
    // JOBS-sitemap (owner, 22 Dec 2026): the token is the host, and the board a reader proves itself against is that
    // host's own sitemap.
    case "sitemap": {
      const host = token.toLowerCase();
      if (!SAFE_HOST.test(host)) return [];
      return [`https://${host}/sitemap.xml`];
    }
    // JOBS-radancy (owner, 22 Dec 2026): the token is the host, and the board is that host's own search page.
    case "radancy": {
      const host = token.toLowerCase();
      if (!SAFE_HOST.test(host)) return [];
      return [`https://${host}/en/search-jobs`];
    }
  }
  if (!SAFE_TOKEN.test(token)) return [];
  const t = encodeURIComponent(token);
  switch (provider) {
    case "greenhouse": return [`https://job-boards.greenhouse.io/${t}`, `https://boards.greenhouse.io/${t}`];
    case "ashby": return [`https://jobs.ashbyhq.com/${t}`];
    case "lever": {
      const eu = (() => { try { return new URL(evidenceUrl ?? "").hostname === "jobs.eu.lever.co"; } catch { return false; } })();
      return eu ? [`https://jobs.eu.lever.co/${t}`] : [`https://jobs.lever.co/${t}`];
    }
    case "workable": return [`https://apply.workable.com/${t}/`];
    case "personio": return [`https://${t.toLowerCase()}.jobs.personio.de`, `https://${t.toLowerCase()}.jobs.personio.com`];
    case "teamtailor": return [`https://${t.toLowerCase()}.teamtailor.com`];
    case "recruitee": return [`https://${t.toLowerCase()}.recruitee.com`];
    // JOBS-smartrecruiters (D-1095, owner, 22 Dec 2026): the token is the company identifier SmartRecruiters
    // uses in its own URLs, and its public board is that company's page on jobs.smartrecruiters.com.
    case "smartrecruiters": return [`https://jobs.smartrecruiters.com/${t}`];
  }
  return [];
}

const withinDomain = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`);
/** COMPANY-workday-seo-source (D-1291): Workday posting links carry a locale segment (`/en-US/<site>/job/...`). */
const WORKDAY_LOCALE_SEGMENT = /^\/[a-z]{2}-[A-Z]{2}(?=\/)/;
/** COMPANY-greenhouse-apply-host: Greenhouse's own board hosts - canonical, regional (`job-boards.<region>`) and embed. */
const GREENHOUSE_BOARD_HOST = /^(?:boards|job-boards(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)?)\.greenhouse\.io$/i;
const GREENHOUSE_REGIONAL_HOST = /^job-boards\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.greenhouse\.io$/i;

/** The board's token and base path on a Greenhouse board URL (`https://job-boards.greenhouse.io/<token>`). */
function greenhouseBoardPath(board: URL): { token: string; base: string } | null {
  if (!GREENHOUSE_BOARD_HOST.test(board.hostname)) return null;
  const base = board.pathname.replace(/\/$/, "");
  if (!base.startsWith("/") || base.length < 2 || base.slice(1).includes("/")) return null;
  return { token: base.slice(1), base };
}

/**
 * COMPANY-greenhouse-apply-host: a Greenhouse board's postings apply on a regional Greenhouse host under the same
 * `/<token>` path, or through the embed job-app path whose `for` query is the board's own token. A lookalike host,
 * another token's path or another token's embed stays dropped: never a suffix match on an arbitrary host.
 */
function withinGreenhouseBoard(apply: URL, board: URL): boolean {
  const greenhouse = greenhouseBoardPath(board);
  if (!greenhouse) return false;
  const onBoardPath = (pathname: string) => pathname === greenhouse.base || pathname.startsWith(`${greenhouse.base}/`);
  if (GREENHOUSE_REGIONAL_HOST.test(apply.hostname) && onBoardPath(apply.pathname)) return true;
  return apply.hostname === "boards.greenhouse.io"
    && apply.pathname === "/embed/job_app"
    && apply.searchParams.get("for") === greenhouse.token;
}
function withinBoard(apply: URL, board: URL, provider: JobCatalogProvider): boolean {
  if (provider === "greenhouse" && withinGreenhouseBoard(apply, board)) return true;
  if (apply.origin !== board.origin) return false;
  const base = board.pathname.replace(/\/$/, "");
  const onBoardPath = (pathname: string) => pathname === base || pathname.startsWith(`${base}/`);
  if (onBoardPath(apply.pathname)) return true;
  // COMPANY-ashby-apply-path-case (D-15000): an Ashby apply URL carries the org in its display case
  // (jobs.ashbyhq.com/ElevenLabs/<uuid>) while the board token is lowercase (/elevenlabs). Same host, same
  // org segment, compared case-insensitively; every other provider keeps the exact path.
  if (provider === "ashby") {
    const lowerPath = apply.pathname.toLowerCase();
    const lowerBase = base.toLowerCase();
    if (lowerPath === lowerBase || lowerPath.startsWith(`${lowerBase}/`)) return true;
  }
  if (provider !== "workday") return false;
  // Same Workday host, same site only: an optional `/xx-YY` locale segment before the board path, never `/en-US/Other_Site`.
  const locale = apply.pathname.match(WORKDAY_LOCALE_SEGMENT)?.[0];
  return locale !== undefined && onBoardPath(apply.pathname.slice(locale.length));
}

type RawJob = { externalId: string; title: string; locations: readonly string[]; level: number; jobFunction: string | null; publishedAt: string | null; applyUrl: string };

/**
 * COMPANY-phenom-jobs-empty (D-1277): a phenom board is the employer's own careers host (careers.cisco.com), and
 * its own postings apply on the employer's ATS host (cisco.wd5.myworkdayjobs.com), which is neither the company
 * domain nor the board path. The employer's apply host is the host the board's own payload carries: the host most
 * of its postings apply on. Never a suffix match (myworkdayjobs.com is shared by every Workday employer) and never
 * a caller link: a posting on any other host is still dropped.
 * COMPANY-greenhouse-apply-host: the same rule covers a Greenhouse board whose postings apply on the employer's own
 * careers host (www.pinterestcareers.com). A Greenhouse host is shared by every employer, so it never counts as the
 * employer's own host; the board-path rules accept only the board's own token there.
 */
function payloadApplyHost(jobs: readonly RawJob[]): string | null {
  const counts = new Map<string, number>();
  for (const raw of jobs) {
    let host: string;
    try { host = new URL(raw.applyUrl).hostname.toLowerCase(); } catch { continue; }
    counts.set(host, (counts.get(host) ?? 0) + 1);
  }
  let best: string | null = null;
  let bestCount = 0;
  counts.forEach((count, host) => {
    if (count > bestCount) { best = host; bestCount = count; }
  });
  return best;
}

const hostedPlatformHost = (host: string) => HOSTED_JOB_PLATFORMS.some(platform => host === platform || host.endsWith(`.${platform}`));

/**
 * COMPANY-greenhouse-apply-host: a Greenhouse board's employer apply host is the host most of its payload applies
 * on (www.pinterestcareers.com), the same D-1277 rule phenom uses. It must be a real Greenhouse board and never a
 * shared job platform (Greenhouse's own regional hosts, Workday, etc.) - those are shared by every employer - so the
 * board's own token path and embed rules handle them.
 */
function employerApplyHostFor(provider: JobCatalogProvider, jobs: readonly RawJob[], boards: readonly URL[]): string | null {
  if (provider === "phenom") return payloadApplyHost(jobs);
  if (provider !== "greenhouse" || !boards.some(board => GREENHOUSE_BOARD_HOST.test(board.hostname))) return null;
  const host = payloadApplyHost(jobs);
  return host !== null && !hostedPlatformHost(host) ? host : null;
}

function sortNewestFirst(jobs: CompanySeoJob[]): CompanySeoJob[] {
  return jobs.sort((a, b) => {
    const at = timeOf(a.publishedAt), bt = timeOf(b.publishedAt);
    if (at !== null && bt !== null && at !== bt) return bt - at;
    if (at === null && bt !== null) return 1;
    if (at !== null && bt === null) return -1;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

/**
 * Turn one checked board's jobs into public evidence. A job is listed only when its link stays on the company's
 * domain or on the checked board's own path; a posted date after the check is dropped, never trusted.
 */
export function evidenceFromBoard(input: {
  domain: string; name: string; provider: JobCatalogProvider; boardUrls: readonly string[]; checkedAtMs: number;
  jobs: readonly RawJob[]; extraTotal?: number;
}): CompanySeoEvidence | null {
  const name = plain(input.name, 160);
  const boardUrls = input.boardUrls.filter(url => companySeoSourceSchema.shape.boardUrl.safeParse(url).success);
  if (!name || boardUrls.length === 0) return null;
  const boards = boardUrls.map(url => new URL(url));
  const sourceKeys = boards.map((_, index) => `${input.provider}-${index + 1}`);
  const employerApplyHost = employerApplyHostFor(input.provider, input.jobs, boards);
  const used = new Set<number>();
  const seen = new Set<string>();
  const jobs: CompanySeoJob[] = [];
  for (const raw of input.jobs) {
    let apply: URL;
    try { apply = new URL(raw.applyUrl); } catch { continue; }
    const onDomain = withinDomain(apply.hostname, input.domain);
    const boardIndex = boards.findIndex(board => withinBoard(apply, board, input.provider));
    const onEmployerApplyHost = employerApplyHost !== null && apply.hostname === employerApplyHost;
    if (!onDomain && boardIndex < 0 && !onEmployerApplyHost) continue;
    const index = boardIndex >= 0 ? boardIndex : 0;
    const title = plain(raw.title, 300);
    if (!title) continue;
    const posted = timeOf(raw.publishedAt);
    const fn = jobFunctionSchema.safeParse(raw.jobFunction);
    const id = `j${createHash("sha256").update(`${input.provider}:${raw.externalId}`, "utf8").digest("hex").slice(0, 40)}`;
    if (seen.has(id)) continue;
    const job = companySeoJobSchema.safeParse({
      id, sourceKey: sourceKeys[index], title,
      locations: Array.from(new Set(raw.locations.map(place => plain(place, 200)).filter((place): place is string => place !== null))).slice(0, 20),
      level: jobLevelSchema.safeParse(raw.level).success ? raw.level : 1,
      jobFunction: fn.success ? fn.data : null,
      publishedAt: posted !== null && posted <= input.checkedAtMs ? iso(posted) : null,
      applyUrl: raw.applyUrl,
    });
    if (!job.success) continue;
    seen.add(id);
    used.add(index);
    jobs.push(job.data);
  }
  sortNewestFirst(jobs);
  if (jobs.length === 0) used.add(0);
  const sources: CompanySeoSource[] = [];
  for (const index of Array.from(used).sort((a, b) => a - b)) {
    const source = companySeoSourceSchema.safeParse({ key: sourceKeys[index], provider: input.provider, boardUrl: boardUrls[index], checkedAt: iso(input.checkedAtMs) });
    if (!source.success) return null;
    sources.push(source.data);
  }
  const total = jobs.length + Math.max(0, input.extraTotal ?? 0);
  const listed = jobs.slice(0, COMPANY_SEO_JOB_LIMIT);
  // Keep only sources a listed job references (an empty board keeps its one checked source).
  const referenced = new Set(listed.map(job => job.sourceKey));
  const kept = listed.length ? sources.filter(source => referenced.has(source.key)) : sources.slice(0, 1);
  return {
    state: listed.length ? "ready" : "empty", name, officialWebsite: officialWebsiteOf(input.domain), jobs: listed, sources: kept,
    checkedAtMs: input.checkedAtMs, total: listed.length ? total : 0, truncated: listed.length ? total > listed.length : false,
  };
}

/** A successful check that found no readable board: healthy, empty, no source. */
/**
 * JOBS-refused-snapshot (owner, 28 Dec 2026): a stored copy is a publication. The refusal that covers a snapshot's
 * own source URLs, or null when every source it names is admissible. A copy written before the refusal is still a
 * copy, and the page and the crawler read it long after the writer stopped producing new ones.
 */
export function refusedSnapshotSource(payload: { sources: readonly { boardUrl: string }[] }): RefusedCareerHost | null {
  for (const source of payload.sources) {
    let host: string;
    try { host = new URL(source.boardUrl).hostname; } catch { continue; }
    const refusal = refusedCareerHost(host);
    if (refusal) return refusal;
  }
  return null;
}

function noBoard(domain: string, rawName: string, checkedAtMs: number): CompanySeoSourceOutcome {
  const name = plain(rawName, 160);
  if (!name) return { status: "unavailable", reason: "invalid_name" };
  return { status: "healthy", evidence: { state: "empty", name, officialWebsite: officialWebsiteOf(domain), jobs: [], sources: [], checkedAtMs, total: 0, truncated: false } };
}

const fromNormalized = (job: NormalizedCatalogJob): RawJob => ({
  externalId: job.externalId, title: job.title, locations: job.locations, applyUrl: job.applyUrl, publishedAt: job.publishedAt,
  level: assignJobLevel({ title: job.title, description: job.snippet, url: job.applyUrl }).level,
  jobFunction: classifyJobFunction(`${job.title} ${job.department ?? ""}`),
});
const fromCatalog = (job: StoredCatalogJob): RawJob => ({
  externalId: job.externalId, title: job.title, locations: job.locations, level: job.level, jobFunction: job.jobFunction,
  publishedAt: job.publishedAt, applyUrl: job.applyUrl,
});
const fromDiscovered = (job: DiscoveredJob): RawJob => ({
  externalId: job.id, title: job.title, locations: job.locations, level: job.level, jobFunction: job.jobFunction,
  publishedAt: job.publishedAt, applyUrl: job.applyUrl,
});

/** The registrable domain's first label as a search query (stripe.com -> "stripe"), the way the jobs index asks. */
export function discoveryQueryOf(domain: string): string {
  const registrable = getDomain(domain, { allowPrivateDomains: true }) ?? domain;
  return (registrable.split(".")[0] ?? "").replace(/-/g, " ");
}

export function createCompanySeoSources(deps: CompanySeoSourceDeps) {
  /** Discovery must name exactly this official domain; a degraded answer proves nothing either way. */
  async function nameOf(domain: string, clientKey?: string): Promise<CompanySeoNameLookup> {
    const query = discoveryQueryOf(domain);
    if (query.trim().length < 2) return { status: "absent" };
    const outcome = await deps.discover(query, clientKey);
    const match = outcome.companies.find(company => company.domain.trim().toLowerCase() === domain);
    if (match) return { status: "found", name: match.name };
    return outcome.degraded ? { status: "degraded" } : { status: "absent" };
  }

  return {
    nameOf,

    async readDirectory(company: { id: number; name: string; primaryDomain: string }, nowMs: number): Promise<CompanySeoSourceOutcome> {
      if (!plain(company.name, 160)) return { status: "unavailable", reason: "invalid_name" };
      const source = await deps.catalog.getSource(company.id);
      // No proven board for this company: the check succeeded and there is nothing to list.
      if (!source || source.status === "unverified") return noBoard(company.primaryDomain, company.name, nowMs);
      const provider = jobCatalogProviderSchema.safeParse(source.provider);
      // JOBS-refused-beats-allowlist (owner, 27 Dec 2026): a board whose host is refused on its own terms is not
      // published here either. The company page states its jobs in plain HTML, so a refusal that only stopped the
      // catalog route would leave the same rows readable to anyone who opened the company page or a crawler.
      // COMPANY-seo-refused-reason (owner, 30 Dec 2026): the refusal carries its own reason. "We can't read this job
      // list yet" was untrue of it - the board is readable and we declined - and it left the page offering a retry
      // that could only repeat a decision already made.
      if (refusedSourceHost(source.boardToken)) {
        return provider.success
          ? { status: "unavailable", reason: "source_refused", provider: provider.data }
          : { status: "unavailable", reason: "source_refused" };
      }
      if (!provider.success) return { status: "unavailable", reason: "unsupported_source" };
      const boardUrls = boardUrlsFor(provider.data, source.boardToken, source.evidenceUrl);
      if (boardUrls.length === 0) return { status: "unavailable", reason: "unsupported_source", provider: provider.data };
      // One guarded on-open read with no conditional validator; a failed read still fails closed.
      const readFreshOnce = async (): Promise<NormalizedCatalogJob[] | null> => {
        try {
          return await deps.catalog.readFresh(source);
        } catch {
          return null;
        }
      };
      // COMPANY-seo-dead-source (owner, 30 Dec 2026): a dead row is a catalogue judgement, not a fact about the board.
      // The page's own read decides what it says: a board that answers is listed, and a board that does not says it is
      // gone rather than "no listed jobs were found in the latest careers-source check", a sentence that claimed a
      // check a 404 had refused. No retry: the catalogue does not sweep a dead row, so pressing it changes nothing.
      if (source.status === "dead") {
        const fresh = await readFreshOnce();
        if (!fresh) return { status: "unavailable", reason: "source_dead", provider: provider.data };
        const evidence = evidenceFromBoard({ domain: company.primaryDomain, name: company.name, provider: provider.data, boardUrls, checkedAtMs: nowMs, jobs: fresh.map(fromNormalized) });
        return evidence ? { status: "healthy", evidence } : { status: "unavailable", reason: "source_dead", provider: provider.data };
      }
      if (source.status === "failing") {
        // Issue #2912: the sync marked this board failing and only retries it hours later, so a page open
        // heals it with the same single guarded read the stale-copy path uses. A failed read stays unavailable.
        const fresh = await readFreshOnce();
        if (!fresh) return { status: "unavailable", reason: "source_failing", provider: provider.data };
        const evidence = evidenceFromBoard({ domain: company.primaryDomain, name: company.name, provider: provider.data, boardUrls, checkedAtMs: nowMs, jobs: fresh.map(fromNormalized) });
        return evidence ? { status: "healthy", evidence } : { status: "unavailable", reason: "unsupported_source", provider: provider.data };
      }
      if (provider.data === "ashby") {
        const fresh = await deps.catalog.readFresh(source);
        if (!fresh) return { status: "unavailable", reason: "read_failed", provider: provider.data };
        const evidence = evidenceFromBoard({ domain: company.primaryDomain, name: company.name, provider: "ashby", boardUrls, checkedAtMs: nowMs, jobs: fresh.map(fromNormalized) });
        return evidence ? { status: "healthy", evidence } : { status: "unavailable", reason: "unsupported_source", provider: provider.data };
      }
      const fetchedAt = source.lastFetchedAt?.getTime();
      const publishable = fetchedAt !== undefined && Number.isFinite(fetchedAt) && fetchedAt <= nowMs
        && nowMs - fetchedAt <= COMPANY_SEO_MAX_AGE_MS - COMPANY_SEO_MIN_REMAINING_MS;
      if (!publishable) {
        // D-452 (8): a page open re-reads that one board when the stored copy is too old to publish, so a sync
        // rotation running behind the six-hour ceiling never turns a real company page into a 503. One guarded
        // read with no conditional validator; a failed read still fails closed.
        const fresh = await readFreshOnce();
        if (!fresh) {
          // COMPANY-seo-stale-listings (owner, 2 Jan 2027): a board that cannot be reached right now does not erase the
          // jobs we already hold. When the last successful check is still inside COMPANY_SEO_STALE_MAX_AGE_MS, serve
          // those stored jobs and let the document carry the date they were checked; the copy is served as stale, so it
          // is never indexable and never claims to be current. Only this branch does it: `failing` and `read_failed`
          // above keep answering unavailable, because there the stored copy is not known to be good.
          const withinStaleBound = fetchedAt !== undefined && Number.isFinite(fetchedAt)
            && nowMs - fetchedAt <= COMPANY_SEO_STALE_MAX_AGE_MS;
          const storedJobs = withinStaleBound
            ? (await deps.catalog.listJobs(company.id)).filter(job => job.sourceId === source.id && job.companyId === company.id && !job.closedAt)
            : [];
          const storedEvidence = storedJobs.length > 0
            ? evidenceFromBoard({
              domain: company.primaryDomain, name: company.name, provider: provider.data, boardUrls,
              checkedAtMs: fetchedAt ?? nowMs, jobs: storedJobs.map(fromCatalog),
            })
            : null;
          if (storedEvidence) return { status: "healthy", evidence: storedEvidence, staleEvidence: true };
          return { status: "unavailable", reason: "stale_source", provider: provider.data };
        }
        const freshEvidence = evidenceFromBoard({ domain: company.primaryDomain, name: company.name, provider: provider.data, boardUrls, checkedAtMs: nowMs, jobs: fresh.map(fromNormalized) });
        return freshEvidence ? { status: "healthy", evidence: freshEvidence } : { status: "unavailable", reason: "unsupported_source", provider: provider.data };
      }
      const jobs = (await deps.catalog.listJobs(company.id)).filter(job => job.sourceId === source.id && job.companyId === company.id && !job.closedAt);
      const evidence = evidenceFromBoard({ domain: company.primaryDomain, name: company.name, provider: provider.data, boardUrls, checkedAtMs: fetchedAt, jobs: jobs.map(fromCatalog) });
      return evidence ? { status: "healthy", evidence } : { status: "unavailable", reason: "unsupported_source", provider: provider.data };
    },

    /** The owned-board read for a worldwide company whose name `nameOf` just proved from its official domain. */
    async readWorldwide(domain: string, provenName: string, maxAgeMs: number): Promise<CompanySeoSourceOutcome> {
      const named = { name: provenName };
      if (!plain(named.name, 160)) return { status: "unavailable", reason: "invalid_name" };
      const held = await deps.lookupBoard({ name: named.name, domain }, maxAgeMs);
      const checkedAtMs = timeOf(held.checkedAt);
      if (held.state === "degraded" || checkedAtMs === null) return { status: "unavailable", reason: "read_failed" };
      if (held.state === "none" || !held.source) return noBoard(domain, named.name, checkedAtMs);
      const provider = jobCatalogProviderSchema.safeParse(held.source.provider);
      if (!provider.success) return { status: "unavailable", reason: "unsupported_source" };
      const boardUrls = [held.source.boardUrl, ...(provider.data === "greenhouse" && held.source.boardUrl.startsWith("https://job-boards.greenhouse.io/")
        ? [held.source.boardUrl.replace("https://job-boards.greenhouse.io/", "https://boards.greenhouse.io/")] : [])];
      const evidence = evidenceFromBoard({
        domain, name: named.name, provider: provider.data, boardUrls, checkedAtMs, jobs: held.jobs.map(fromDiscovered),
        extraTotal: Math.max(0, held.total - held.jobs.length),
      });
      return evidence ? { status: "healthy", evidence } : { status: "unavailable", reason: "unsupported_source", provider: provider.data };
    },
  };
}
export type CompanySeoSources = ReturnType<typeof createCompanySeoSources>;
