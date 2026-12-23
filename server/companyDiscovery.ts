// Worldwide company discovery (D-174-worldwide-discovery; frozen spec
// docs/plans/DECISION-SYNC-discovery-oct25.md): automatic company candidates
// from free, keyless sources while the seeker types. Wikidata is primary
// (entity search, official website P856, logo P154); Wikipedia OpenSearch
// repairs the spelling for one second Wikidata pass. Identity is the
// official domain: entities without one are not shown as companies.
// Honest failure: any provider error answers with whatever a fresh or stale
// cache holds, never an invented result and never a "no such company" claim.
import { z } from "zod";
import { getDomain, getDomainWithoutSuffix } from "tldts";
import { workDomainFor } from "./companyWorkDomain";
import { discoveredCompanySchema, type DiscoveredCompany } from "../shared/companies";
import { articleCompanyDomain, COMPANY_DISCOVERY_TIMEOUT_MS, normalizeCompanyName, readDiscoveryEntities, searchCompanyEntityIds, type DiscoveryEntity } from "./companyDiscoverySources";
import {
  displayCompanyName, isCompanyCandidate, isExactCompany, isRelevantCompany, isTypedCompany, logoUrlOf, officialDomainOf,
  operatorDomainOf, parentIdsOf, rankAndProject, sitelinkCount, type DiscoveryCandidate,
} from "./companyDiscoveryRanking";
export { COMPANY_DISCOVERY_TIMEOUT_MS } from "./companyDiscoverySources";
export { isCompanyCandidate } from "./companyDiscoveryRanking";

export const COMPANY_DISCOVERY_ENABLED = true;
export const COMPANY_DISCOVERY_LIMIT = 5;
export const COMPANY_DISCOVERY_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
export const COMPANY_DISCOVERY_CACHE_MAX_KEYS = 500;
const WIKIDATA_API = "https://www.wikidata.org/w/api.php";
const WIKIPEDIA_OPENSEARCH = "https://en.wikipedia.org/w/api.php";
const USER_AGENT = "SkipWait/1.0 (https://skipwait.me; company discovery)";

type FetchResponse = { ok: boolean; status?: number; json(): Promise<unknown> };
export type DiscoveryFetch = (url: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<FetchResponse>;
export type DiscoveryDeps = { fetchImpl?: DiscoveryFetch; nowMs?: number; clientKey?: string };

const searchSchema = z.object({
  search: z.array(z.object({ id: z.string().regex(/^Q\d+$/), label: z.string().optional() })).catch([]),
});
// The real OpenSearch answer is a 4-element array [term, titles, descriptions, urls];
// an exact-length tuple would throw on it, and the throw surfaced every true no-match
// query as degraded/unavailable instead of a clean empty answer. Extra items are
// allowed and only the titles element is read.
const openSearchSchema = z.tuple([z.string(), z.array(z.string()).catch([])]).rest(z.unknown());
const wikipediaLinksSchema = z.object({
  continue: z.object({ elcontinue: z.string() }).optional(),
  query: z.object({ pages: z.array(z.object({
    title: z.string(),
    extlinks: z.array(z.object({ url: z.string().max(2_000) })).max(500).optional(),
  })).max(1) }),
});
const LEGAL_NAME_SUFFIXES = new Set([
  "inc", "incorporated", "corp", "corporation", "co", "company", "ltd", "limited", "llc", "llp",
  "plc", "gmbh", "ag", "sa", "sas", "srl", "spa", "bv", "nv", "pvt", "private", "holdings", "group", "international",
]);

const cache = new Map<string, { at: number; results: DiscoveredCompany[] }>();

/** Host of an official-website URL, lowercase, no leading www.; undefined when the value is not a usable URL. */
export function domainFromOfficialUrl(value: string): string | undefined {
  try {
    const host = new URL(value).hostname.toLowerCase().replace(/^www\./, "");
    return host.includes(".") ? host : undefined;
  } catch {
    return undefined;
  }
}

async function wikidataSearchIds(fetchImpl: DiscoveryFetch, term: string): Promise<{ id: string; label?: string }[]> {
  const url = `${WIKIDATA_API}?action=wbsearchentities&search=${encodeURIComponent(term)}&language=en&format=json&limit=8&type=item`;
  const response = await fetchImpl(url, { headers: { "User-Agent": USER_AGENT, Accept: "application/json" }, signal: AbortSignal.timeout(COMPANY_DISCOVERY_TIMEOUT_MS) });
  // 429/5xx is a provider failure, not an empty answer: throw so nothing caches it.
  if (!response.ok) throw httpFailure("wikidata search", response.status);
  return searchSchema.parse(await response.json()).search;
}

/** One Wikipedia OpenSearch suggestion when it differs from the typed term (spelling repair), else undefined. */
async function wikipediaSuggestion(fetchImpl: DiscoveryFetch, term: string): Promise<string | undefined> {
  const url = `${WIKIPEDIA_OPENSEARCH}?action=opensearch&search=${encodeURIComponent(term)}&limit=1&namespace=0&format=json`;
  const response = await fetchImpl(url, { headers: { "User-Agent": USER_AGENT, Accept: "application/json" }, signal: AbortSignal.timeout(COMPANY_DISCOVERY_TIMEOUT_MS) });
  if (!response.ok) return undefined;
  const suggestion = openSearchSchema.parse(await response.json())[1][0]?.trim();
  return suggestion && suggestion.toLowerCase() !== term.trim().toLowerCase() ? suggestion : undefined;
}

// D-609: when Wikidata fails or throttles, Wikipedia's own search and article links are the second route.
// The same timeout and crawler identity apply; a failed or incomplete Wikipedia read stays a failure.
async function wikipediaSource(fetchImpl: DiscoveryFetch, url: string, what: string): Promise<unknown> {
  const response = await fetchImpl(url, { headers: { "User-Agent": USER_AGENT, Accept: "application/json" }, signal: AbortSignal.timeout(COMPANY_DISCOVERY_TIMEOUT_MS) });
  if (!response.ok) throw httpFailure(what, response.status);
  return response.json();
}

const wikipediaArticleName = (title: string): string => title.replace(/\s*\([^)]*\)\s*$/, "").trim();

function wikipediaNameRelevant(name: string, query: string): boolean {
  const candidate = normalizeCompanyName(name);
  const typed = normalizeCompanyName(query);
  if (!candidate || !typed) return false;
  if (candidate === typed || candidate.startsWith(typed) || typed.startsWith(`${candidate} `)) return true;
  const cWords = candidate.split(" ").filter(word => word.length >= 2);
  const qWords = typed.split(" ").filter(word => word.length >= 2);
  if (qWords.some(left => cWords.some(right => left === right || left.startsWith(right) || right.startsWith(left)))) return true;
  const compactCandidate = candidate.replace(/ /g, "");
  const compactTyped = typed.replace(/ /g, "");
  return compactCandidate.length >= 3 && compactTyped.length >= 3 && compactCandidate.slice(0, 3) === compactTyped.slice(0, 3);
}

async function wikipediaCompanyDomain(fetchImpl: DiscoveryFetch, name: string, title: string): Promise<string | undefined> {
  const query = new URLSearchParams({ action: "query", prop: "extlinks", titles: title, ellimit: "500", formatversion: "2", format: "json" });
  const answer = wikipediaLinksSchema.parse(await wikipediaSource(fetchImpl, `${WIKIPEDIA_OPENSEARCH}?${query}`, "wikipedia article"));
  if (answer.continue) return undefined;
  const page = answer.query.pages.find(candidate => candidate.title === title);
  if (!page) return undefined;
  const core = name.split(/\s+/).filter(word => !LEGAL_NAME_SUFFIXES.has(word.toLowerCase().replace(/[^a-z0-9]/g, ""))).join(" ");
  const keys = new Set([
    normalizeCompanyName(name).replace(/ /g, ""),
    normalizeCompanyName(core).replace(/ /g, ""),
  ].filter(Boolean));
  const domains = new Set<string>();
  for (const link of page.extlinks ?? []) {
    let url: URL;
    try { url = new URL(link.url); } catch { continue; }
    if (url.protocol !== "https:" && url.protocol !== "http:") continue;
    const host = url.hostname.toLowerCase().replace(/\.$/, "").replace(/^www\./, "");
    const domain = getDomain(host, { allowPrivateDomains: true });
    if (!domain || host !== domain || getDomain(host) !== domain) continue;
    const label = normalizeCompanyName(getDomainWithoutSuffix(domain) ?? "").replace(/ /g, "");
    if (keys.has(label)) domains.add(domain);
  }
  if (domains.size !== 1) return undefined;
  const [domain] = Array.from(domains);
  if (!domain) return undefined;
  const workDomain = workDomainFor(domain);
  return discoveredCompanySchema.safeParse({ name: "Candidate", domain: workDomain, source: "wikidata" }).success ? workDomain : undefined;
}

async function wikipediaCompanies(fetchImpl: DiscoveryFetch, query: string): Promise<DiscoveredCompany[]> {
  const url = `${WIKIPEDIA_OPENSEARCH}?action=opensearch&search=${encodeURIComponent(query)}&limit=5&namespace=0&format=json`;
  const titles = openSearchSchema.parse(await wikipediaSource(fetchImpl, url, "wikipedia search"))[1]
    .map(title => title.trim()).filter(Boolean).slice(0, 5);
  const candidates: DiscoveryCandidate[] = [];
  for (const title of titles) {
    const name = wikipediaArticleName(title);
    if (!name || !wikipediaNameRelevant(name, query)) continue;
    const domain = await wikipediaCompanyDomain(fetchImpl, name, title);
    if (!domain || candidates.some(candidate => candidate.company.domain === domain)) continue;
    const company = discoveredCompanySchema.safeParse({ name, domain, source: "wikidata" });
    if (!company.success) continue;
    candidates.push({
      entityId: `wikipedia:${title}`, company: company.data,
      exact: normalizeCompanyName(name) === normalizeCompanyName(query),
      parentIds: [], sitelinks: 0, order: candidates.length,
    });
  }
  return rankAndProject(candidates, COMPANY_DISCOVERY_LIMIT);
}

const inflight = new Map<string, Promise<DiscoveryOutcome>>();

/** Minimum query length: single characters never reach the sources. */
export const COMPANY_DISCOVERY_MIN_QUERY = 2;
/** At most this many upstream rounds run at once; the rest degrade to cache-or-nothing. */
export const DISCOVERY_MAX_CONCURRENT_UPSTREAM = 4;
/** After a source 429, all discovery upstream calls pause for this long. Directory answers are unaffected. */
export const DISCOVERY_RATE_LIMIT_COOLDOWN_MS = 60_000;
/** After this many consecutive upstream failures (5xx, timeout, network), a short breaker pauses all discovery upstream calls. */
export const DISCOVERY_BREAKER_FAILURES = 3;
export const DISCOVERY_BREAKER_OPEN_MS = 30_000;
/** Per-client upstream budget: distinct name chains per window. A chain is one bounded typing run: a free
 * transition must extend or shorten the MOST RECENT name this client asked, within a typing gap, and only a
 * few times - so ordinary typing never exhausts the budget, but many distinct names sharing a short prefix
 * ("goaa", "goab", ...) are distinct chains and do. */
export const DISCOVERY_CLIENT_BUDGET = 20;
export const DISCOVERY_CLIENT_WINDOW_MS = 10 * 60 * 1000;
export const DISCOVERY_CHAIN_GAP_MS = 30_000;
export const DISCOVERY_CHAIN_MAX_FREE = 8;
const DISCOVERY_CLIENT_BUDGET_MAX_KEYS = 1_000;

export type DiscoveryDegradedReason = "rate_limited" | "budget" | "saturated" | "upstream";
/** The discovery answer plus its health: degraded means the candidates are incomplete (limits or an upstream
 * failure) and the route must say so and never let the answer be publicly cached. */
export type DiscoveryOutcome = { companies: DiscoveredCompany[]; degraded: boolean; reason?: DiscoveryDegradedReason };

let rateLimitedUntil = 0;
let breakerUntil = 0;
let consecutiveFailures = 0;
let activeUpstream = 0;
const clientBudget = new Map<string, { start: number; used: number; lastName: string; lastAt: number; freeUsed: number }>();

const httpFailure = (what: string, status?: number) => Object.assign(new Error(`${what} HTTP failure`), { status: status ?? 0 });

/** One client's budget for new upstream rounds. A free transition is bounded real typing: it extends or
 * shortens the client's most recent name, within DISCOVERY_CHAIN_GAP_MS, at most DISCOVERY_CHAIN_MAX_FREE
 * times in a row. Anything else is a new chain and spends. true when this round may proceed. */
function spendClientBudget(clientKey: string, name: string, now: number): boolean {
  let entry = clientBudget.get(clientKey);
  if (!entry || now - entry.start >= DISCOVERY_CLIENT_WINDOW_MS) {
    entry = { start: now, used: 0, lastName: "", lastAt: 0, freeUsed: 0 };
    clientBudget.delete(clientKey);
    clientBudget.set(clientKey, entry);
    while (clientBudget.size > DISCOVERY_CLIENT_BUDGET_MAX_KEYS) {
      const oldest = clientBudget.keys().next().value;
      if (oldest === undefined) break;
      clientBudget.delete(oldest);
    }
  }
  const continues = entry.lastName.length > 0
    && (name.startsWith(entry.lastName) || entry.lastName.startsWith(name))
    && now - entry.lastAt <= DISCOVERY_CHAIN_GAP_MS
    && entry.freeUsed < DISCOVERY_CHAIN_MAX_FREE;
  if (continues) {
    entry.lastName = name;
    entry.lastAt = now;
    entry.freeUsed += 1;
    return true;
  }
  if (entry.used >= DISCOVERY_CLIENT_BUDGET) return false;
  entry.used += 1;
  entry.lastName = name;
  entry.lastAt = now;
  entry.freeUsed = 0;
  return true;
}

/** Resolve the typed name to worldwide candidates: name + official domain + optional logo, in source rank order. */
export function discoverCompanies(query: string, deps: DiscoveryDeps = {}): Promise<DiscoveryOutcome> {
  const q = query.trim();
  if (q.length < COMPANY_DISCOVERY_MIN_QUERY) return Promise.resolve({ companies: [], degraded: false });
  const now = deps.nowMs ?? Date.now();
  const key = q.toLowerCase();
  const fresh = cache.get(key);
  if (fresh && now - fresh.at < COMPANY_DISCOVERY_CACHE_TTL_MS) return Promise.resolve({ companies: fresh.results, degraded: false });
  const stale = () => ({ companies: fresh?.results ?? [] });
  // Aggregate bounds, checked before any budget is spent: a source rate-limit or an open failure breaker pauses
  // all upstream calls; the directory answer never depends on any of this. Every degraded answer is marked so
  // the route can say so and keep it out of shared caches.
  if (now < rateLimitedUntil) return Promise.resolve({ ...stale(), degraded: true, reason: "rate_limited" });
  if (now < breakerUntil) return Promise.resolve({ ...stale(), degraded: true, reason: "upstream" });
  // One upstream round per typed name: concurrent asks share the in-flight promise and never double-spend.
  const pending = inflight.get(key);
  if (pending) return pending;
  if (activeUpstream >= DISCOVERY_MAX_CONCURRENT_UPSTREAM) return Promise.resolve({ ...stale(), degraded: true, reason: "saturated" });
  if (deps.clientKey && !spendClientBudget(deps.clientKey, key, now)) return Promise.resolve({ ...stale(), degraded: true, reason: "budget" });
  activeUpstream += 1;
  const run = discoverUncached(q, key, now, deps.fetchImpl ?? (fetch as unknown as DiscoveryFetch))
    .finally(() => { activeUpstream -= 1; inflight.delete(key); });
  inflight.set(key, run);
  return run;
}

async function discoverUncached(q: string, key: string, now: number, fetchImpl: DiscoveryFetch): Promise<DiscoveryOutcome> {
  const fresh = cache.get(key);
  let results: DiscoveredCompany[] = [];
  const candidates: DiscoveryCandidate[] = [];
  const evidence: Record<string, DiscoveryEntity> = {};
  let articleReads = 0;
  const addEntities = async (hits: { id: string; label?: string }[], exactOnly: boolean) => {
    const boundedHits = hits.slice(0, 8);
    if (!boundedHits.length) return;
    const entities = await readDiscoveryEntities(fetchImpl, boundedHits.map(hit => hit.id));
    Object.assign(evidence, entities);
    for (const hit of boundedHits) {
      const entity: DiscoveryEntity | undefined = entities[hit.id];
      if (!entity || !isCompanyCandidate(entity)) continue;
      const name = displayCompanyName(entity, hit.label);
      if (!name) continue;
      const exact = isExactCompany(entity, name, q);
      if (exactOnly && !exact) continue;
      if (!isRelevantCompany(entity, name, q)) continue;
      let host = operatorDomainOf(hit.id, evidence) ?? officialDomainOf(entity);
      const title = entity.sitelinks?.enwiki?.title;
      if (!host && exact && isTypedCompany(entity) && title && articleReads < 1) {
        articleReads += 1;
        const domain = await articleCompanyDomain(fetchImpl, name, title);
        host = domain ? workDomainFor(domain) : undefined;
      }
      if (!host) continue;
      const logo = logoUrlOf(entity);
      const candidate = discoveredCompanySchema.safeParse({ name, domain: host, ...(logo ? { logoUrl: logo } : {}), source: "wikidata" });
      if (!candidate.success) continue;
      if (candidates.some(held => held.entityId === hit.id)) continue;
      candidates.push({
        entityId: hit.id, company: candidate.data, exact,
        parentIds: parentIdsOf(entity), sitelinks: sitelinkCount(entity), order: candidates.length,
      });
    }
    results = rankAndProject(candidates, COMPANY_DISCOVERY_LIMIT);
  };
  try {
    let hits = await wikidataSearchIds(fetchImpl, q);
    if (hits.length === 0) {
      const repaired = await wikipediaSuggestion(fetchImpl, q);
      if (repaired) hits = await wikidataSearchIds(fetchImpl, repaired);
    }
    await addEntities(hits, false);
    if (!results.some(candidate => normalizeCompanyName(candidate.name) === normalizeCompanyName(q))) {
      await addEntities(await searchCompanyEntityIds(fetchImpl, q), true);
    }
    // Only real answers are cached; failures and empty reads are never remembered (no 6h poison).
    if (results.length > 0) remember(key, now, results);
    consecutiveFailures = 0;
    return { companies: results, degraded: false };
  } catch (error) {
    // D-609: try Wikipedia's own search and article links when Wikidata fails or throttles.
    try {
      const wiki = await wikipediaCompanies(fetchImpl, q);
      if (wiki.length > 0) {
        if (results.length > 0) {
          for (const company of wiki) if (!results.some(held => held.domain === company.domain)) results.push(company);
          results = results.slice(0, COMPANY_DISCOVERY_LIMIT);
        } else results = wiki;
        remember(key, now, results);
        consecutiveFailures = 0;
        return { companies: results, degraded: false };
      }
    } catch { /* both routes failed: the degraded answer below keeps the existing cooldown/breaker behavior */ }
    // A source 429 pauses every discovery upstream call for the cooldown; other failures (5xx, timeout,
    // network) count toward a short breaker. Directory answers stand either way.
    const status = (error as { status?: number })?.status;
    if (status === 429) {
      rateLimitedUntil = now + DISCOVERY_RATE_LIMIT_COOLDOWN_MS;
    } else {
      consecutiveFailures += 1;
      if (consecutiveFailures >= DISCOVERY_BREAKER_FAILURES) {
        breakerUntil = now + DISCOVERY_BREAKER_OPEN_MS;
        consecutiveFailures = 0;
      }
    }
    // Provider failure answers the stale cache when we have one, else nothing - and says so: degraded,
    // never publicly cached, never indistinguishable from "no such company".
    return { companies: results.length ? results : fresh?.results ?? [], degraded: true, reason: status === 429 ? "rate_limited" : "upstream" };
  }
}

function remember(key: string, at: number, results: DiscoveredCompany[]): void {
  cache.delete(key);
  cache.set(key, { at, results });
  while (cache.size > COMPANY_DISCOVERY_CACHE_MAX_KEYS) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}
