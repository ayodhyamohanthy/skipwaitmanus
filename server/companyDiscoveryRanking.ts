// Source-backed ranking for worldwide company discovery (FIRSTVISIT-discovery-ranking, D-501).
// Pure evidence handling: qualification, official domain selection, same-brand operator website
// transfer, relevance to the typed query, then ranking, domain deduplication and the result cap.
import { getDomain } from "tldts";
import { discoveredCompanySchema, type DiscoveredCompany } from "../shared/companies";
import { workDomainFor } from "./companyWorkDomain";
import { normalizeCompanyName, type DiscoveryEntity } from "./companyDiscoverySources";

/** PERF-explore-company-logos (D-1220, #4992): logos are served by our own Pages middleware, never hotlinked. */
const COMPANY_LOGO_PATH = "/company-logo/";

/** Wikidata instance-of (P31) classes that make an entity a company/business in its own right. */
const COMPANY_TYPE_QIDS = new Set([
  "Q783794", // company
  "Q4830453", // business
  "Q6881511", // enterprise
  "Q43229", // organization
  "Q891723", // public company
  "Q1589009", // privately held company
  "Q658255", // subsidiary
  "Q169196", // holding company
  "Q161726", // multinational corporation
  "Q163740", // nonprofit organization
  "Q7248095", // professional services network
]);
const NON_COMPANY_TYPE_QIDS = new Set([
  "Q532", // village
  "Q15284", // municipality
  "Q6784672", // municipality of Slovakia
  "Q3305213", // knowledge graph
  "Q7397", // software
  "Q506240", // office suite
  "Q620615", // mobile application
  "Q35127", // website
  "Q2424752", // product
  "Q215380", // musical group
  "Q11424", // film
  "Q7889", // video game
  "Q5398426", // television series
]);
const COMPANY_DESCRIPTION = /\b(compan(?:y|ies)|corporat\w*|business|enterprise|firm|startup|conglomerate|manufactur\w*|retailer|airline|bank)\b/i;

type ClaimList = { rank?: "preferred" | "normal" | "deprecated"; mainsnak: { datavalue?: { value?: unknown } } }[];

const currentClaims = (entity: DiscoveryEntity, ...props: string[]): ClaimList =>
  props.flatMap(prop => (entity.claims as Record<string, ClaimList | undefined> | undefined)?.[prop] ?? [])
    .filter(claim => claim.rank !== "deprecated");

const currentItemIds = (entity: DiscoveryEntity, prop: string): string[] =>
  currentClaims(entity, prop)
    .map(claim => (claim.mainsnak.datavalue?.value as { id?: unknown } | undefined)?.id)
    .filter((id): id is string => typeof id === "string" && /^Q\d+$/.test(id));

const currentTexts = (entity: DiscoveryEntity, prop: string): string[] =>
  currentClaims(entity, prop)
    .map(claim => claim.mainsnak.datavalue?.value)
    .filter((value): value is string => typeof value === "string");

/** A candidate is suggested only with source-backed company evidence (existing D-174 rule). */
export function isCompanyCandidate(entity: DiscoveryEntity): boolean {
  const types = currentClaims(entity, "P31")
    .map(claim => (claim.mainsnak.datavalue?.value as { id?: unknown } | undefined)?.id)
    .filter((id): id is string => typeof id === "string");
  if (types.some(id => COMPANY_TYPE_QIDS.has(id))) return true;
  if (types.some(id => NON_COMPANY_TYPE_QIDS.has(id))) return false;
  const description = entity.descriptions?.en?.value ?? "";
  if (COMPANY_DESCRIPTION.test(description)) return true;
  return types.length === 0 && !description;
}

/** A typed company (one of the company classes), for the article-recovery arm only. */
export const isTypedCompany = (entity: DiscoveryEntity): boolean =>
  currentItemIds(entity, "P31").some(id => COMPANY_TYPE_QIDS.has(id));

/** Display name: English label, multilingual label, then the search hit's own label. */
export function displayCompanyName(entity: DiscoveryEntity, fallback?: string): string {
  return entity.labels?.en?.value ?? entity.labels?.mul?.value ?? fallback ?? "";
}

/** Every English/multilingual label and alias for relevance, exact matching and brand comparison. */
function entityNames(entity: DiscoveryEntity, fallback?: string): string[] {
  const values = [
    entity.labels?.en?.value, entity.labels?.mul?.value,
    ...(entity.aliases?.en ?? []).map(alias => alias.value),
    ...(entity.aliases?.mul ?? []).map(alias => alias.value),
    ...(fallback ? [fallback] : []),
  ];
  return Array.from(new Set(values.filter((value): value is string => typeof value === "string" && value.trim().length > 0)));
}

export const isExactCompany = (entity: DiscoveryEntity, name: string, query: string): boolean => {
  const q = normalizeCompanyName(query);
  return q.length > 0 && entityNames(entity, name).some(value => normalizeCompanyName(value) === q);
};

const qualifiesAsName = (candidate: string, query: string): boolean => {
  if (candidate === query || candidate.startsWith(query)) return true;
  if (query.startsWith(`${candidate} `)) return true;
  return candidate.split(" ")[0] === query.split(" ")[0];
};

/**
 * Relevance to the typed name. Exact and alias matches, prefix/in-word typing, legal forms and explicit
 * regional queries stay; a candidate that only shares a word with the query is dropped (Black Box for Box).
 * Source answers with no lexical overlap at all keep their existing pass-through so source fixtures and
 * long-tail names are never silently lost.
 */
export function isRelevantCompany(entity: DiscoveryEntity, name: string, query: string): boolean {
  const q = normalizeCompanyName(query);
  if (!q) return false;
  const names = entityNames(entity, name).map(normalizeCompanyName).filter(Boolean);
  if (names.some(candidate => qualifiesAsName(candidate, q))) return true;
  const qWords = q.split(" ").filter(word => word.length >= 2);
  const cWords = names.flatMap(candidate => candidate.split(" ")).filter(word => word.length >= 2);
  const overlaps = qWords.some(qw => cWords.some(cw => cw === qw || cw.startsWith(qw) || qw.startsWith(cw)));
  return !overlaps;
}

/** A URL that can be a public company website: http(s), no credentials, a real registrable host. */
function usableOfficialDomain(value: string): string | undefined {
  let url: URL;
  try { url = new URL(value); } catch { return undefined; }
  if (url.protocol !== "https:" && url.protocol !== "http:") return undefined;
  if (url.username || url.password) return undefined;
  const host = url.hostname.toLowerCase().replace(/\.$/, "").replace(/^www\./, "");
  if (!host || !host.includes(".")) return undefined;
  const domain = workDomainFor(host);
  return discoveredCompanySchema.safeParse({ name: "Candidate", domain, source: "wikidata" }).success ? domain : undefined;
}

/** Preferred current P856 websites before normal ones; deprecated and unusable values never hide a later valid one. */
export function officialDomainOf(entity: DiscoveryEntity): string | undefined {
  const statements = (entity.claims?.P856 ?? [])
    .map((claim, index) => ({ claim, index, rank: claim.rank === "preferred" ? 0 : 1 }))
    .filter(entry => entry.claim.rank !== "deprecated")
    .sort((a, b) => a.rank - b.rank || a.index - b.index);
  for (const entry of statements) {
    const value = entry.claim.mainsnak.datavalue?.value;
    if (typeof value !== "string") continue;
    const domain = usableOfficialDomain(value);
    if (domain) return domain;
  }
  return undefined;
}

/**
 * Same-brand operator-linked website transfer (Netflix service -> Netflix company; PayPal service ->
 * PayPal company) only among already retrieved entities, using a current P137 (operator) statement.
 * P127/P178 are never used and an unrelated brand never donates a site.
 */
export function operatorDomainOf(entityId: string, entities: Record<string, DiscoveryEntity>): string | undefined {
  const company = entities[entityId];
  if (!company) return undefined;
  const companyNames = new Set(entityNames(company).map(normalizeCompanyName));
  for (const [donorId, donor] of Object.entries(entities)) {
    if (donorId === entityId || !currentItemIds(donor, "P137").includes(entityId)) continue;
    const domain = officialDomainOf(donor);
    if (!domain) continue;
    if (entityNames(donor).some(value => companyNames.has(normalizeCompanyName(value)))) return domain;
  }
  return undefined;
}

/** The same-origin logo path from the first current P154 statement, if any (served by functions/_middleware.ts). */
export function logoUrlOf(entity: DiscoveryEntity): string | undefined {
  const logo = currentTexts(entity, "P154")[0];
  return logo ? `${COMPANY_LOGO_PATH}${encodeURIComponent(logo)}` : undefined;
}

/** Current parent-organisation (P749) item IDs: the parent may be a candidate in the same answer. */
export const parentIdsOf = (entity: DiscoveryEntity): string[] => currentItemIds(entity, "P749");

/** How many sitelinks the entity holds, for ranking by how established the item is. */
export const sitelinkCount = (entity: DiscoveryEntity): number =>
  Object.values(entity.sitelinks ?? {}).filter(site => Boolean(site?.site || site?.title)).length;

export type DiscoveryCandidate = {
  entityId: string;
  company: DiscoveredCompany;
  exact: boolean;
  parentIds: string[];
  sitelinks: number;
  order: number;
};

/** Apply exact/alias relevance, parent-organisation and global-domain ranking, domain dedupe, then the cap. */
export function rankAndProject(candidates: DiscoveryCandidate[], limit: number): DiscoveredCompany[] {
  const candidateIds = new Set(candidates.map(candidate => candidate.entityId));
  const scored = candidates.map(candidate => ({
    ...candidate,
    subsidiary: candidate.parentIds.some(id => candidateIds.has(id)),
    globalDomain: (getDomain(candidate.company.domain, { allowPrivateDomains: true }) ?? "").endsWith(".com"),
  }));
  scored.sort((a, b) =>
    Number(b.exact) - Number(a.exact)
    || Number(a.subsidiary) - Number(b.subsidiary)
    || Number(b.globalDomain) - Number(a.globalDomain)
    || b.sitelinks - a.sitelinks
    || a.order - b.order);
  const kept: typeof scored = [];
  for (const candidate of scored) {
    const domain = candidate.company.domain;
    const duplicate = kept.some(held => held.company.domain === domain
      || domain.endsWith(`.${held.company.domain}`) || held.company.domain.endsWith(`.${domain}`));
    if (duplicate) continue;
    kept.push(candidate);
    if (kept.length >= limit) break;
  }
  return kept.map(candidate => candidate.company);
}
