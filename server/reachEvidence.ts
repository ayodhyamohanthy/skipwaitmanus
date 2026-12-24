// REACH-backend (D-429): which company a resolution is, and what real supply it has right now.
//
// Supply reuses the directory's own predicates, never a fork: reachable is computeOpenCompanyIds (isOpenReferrer
// across every directory domain with current allocated slots), present is computePresentCompanyIds (verified and
// unsuspended, paused or full included). Sandbox and operator domains are not real supply (flowBaseline,
// sandboxRequests). Company level only: no pair-block, own-employer or delivery check, and nothing here writes.
// The directory must be read from MySQL: a database-less seed is never measured as supply.
import { isExternalReferrerDomain, OPERATOR_COMPANY_SLUG } from "../shared/flowBaseline";
import { REACH_OUTREACH_LIMIT, reachOutreachCompanySchema, type ReachEvidence, type ReachOutreachCompany } from "../shared/reach";
import { SANDBOX_DOMAIN } from "../shared/sandboxRequests";
import { computeOpenCompanyIds, computePresentCompanyIds } from "./companyDirectory";
import { drizzleCompanySource, type CompanyDirectorySource, type CompanyDomainRecord, type ReferrerCandidate } from "./companyDirectorySource";
import { getDb } from "./db";
import { operatorDomains } from "./flowBaseline";

export class ReachDirectoryUnavailableError extends Error {
  constructor() { super("reach_directory_unavailable"); this.name = "ReachDirectoryUnavailableError"; }
}

export type ReachDirectoryCompany = { id: number; slug: string; name: string; primaryDomain: string; domains: CompanyDomainRecord[] };
export type ReachDirectory = { companies: ReachDirectoryCompany[]; operatorDomains: string[] };

const normalize = (domain: string) => domain.trim().toLowerCase();
const domainMatches = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`) || domain.endsWith(`.${host}`);

/** The live MySQL directory source; no seed fallback. */
export async function reachDirectorySource(): Promise<CompanyDirectorySource> {
  const db = await getDb();
  if (!db) throw new ReachDirectoryUnavailableError();
  return drizzleCompanySource(db);
}

/** Listed companies with every domain. A failed read throws: `none` is only ever recorded after this succeeds. */
export async function loadReachDirectory(source: CompanyDirectorySource, operator: readonly string[] = operatorDomains()): Promise<ReachDirectory> {
  const loaded = await Promise.all([source.loadCompanies(), source.loadDomains()]).catch(() => { throw new ReachDirectoryUnavailableError(); });
  const [records, rows] = loaded;
  const companies: ReachDirectoryCompany[] = [];
  for (const record of records) {
    if (record.status !== "listed") continue;
    const domains = rows.filter(row => row.companyId === record.id).map(row => ({ ...row, domain: normalize(row.domain) }))
      .sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary));
    const primary = domains[0];
    if (primary) companies.push({ id: record.id, slug: record.slug, name: record.name, primaryDomain: primary.domain, domains });
  }
  return { companies, operatorDomains: operator.map(normalize) };
}

export type ReachCompanyReference = { kind: "directory"; slug: string } | { kind: "discovered"; domain: string };
export type ResolvedReachCompany =
  | { kind: "directory"; companyKey: string; company: ReachDirectoryCompany }
  | { kind: "discovered"; companyKey: string; domain: string }
  | { kind: "operator" }
  | { kind: "unlisted" };

const isOperatorDomain = (directory: ReachDirectory, domain: string) => directory.operatorDomains.some(operator => domainMatches(domain, operator));
const isOperatorCompany = (directory: ReachDirectory, company: ReachDirectoryCompany) =>
  company.slug === OPERATOR_COMPANY_SLUG || company.domains.some(row => isOperatorDomain(directory, row.domain));

/** The listed company that owns a domain now, subdomain-aware both ways (the search route's rule). */
export function directoryOwnerOf(directory: ReachDirectory, domain: string): ReachDirectoryCompany | undefined {
  const host = normalize(domain);
  return directory.companies.find(company => company.domains.some(row => domainMatches(host, row.domain)));
}

/** Re-resolves a picked company against the current directory: a discovered pick promoted since uses its directory key. */
export function resolveReachCompany(directory: ReachDirectory, reference: ReachCompanyReference): ResolvedReachCompany {
  const company = reference.kind === "directory"
    ? directory.companies.find(item => item.slug === reference.slug)
    : directoryOwnerOf(directory, reference.domain);
  if (company) return isOperatorCompany(directory, company) ? { kind: "operator" } : { kind: "directory", companyKey: `directory:${company.slug}`, company };
  if (reference.kind === "directory") return { kind: "unlisted" };
  const domain = normalize(reference.domain);
  return isOperatorDomain(directory, domain) ? { kind: "operator" } : { kind: "discovered", companyKey: `discovered:${domain}`, domain };
}

const realCandidates = (directory: ReachDirectory, candidates: readonly ReferrerCandidate[]) =>
  candidates.filter(candidate => isExternalReferrerDomain(candidate.workEmailDomain, [...directory.operatorDomains, SANDBOX_DOMAIN]));

/** The one evidence value for an admitted action. A failed supply read is `unknown`, never zero supply. */
export async function measureReachEvidence(source: CompanyDirectorySource, directory: ReachDirectory, resolved: Extract<ResolvedReachCompany, { kind: "directory" | "discovered" }>): Promise<ReachEvidence> {
  if (resolved.kind === "discovered") return "none";
  const domains = resolved.company.domains;
  try {
    const candidates = realCandidates(directory, await source.loadReferrerCandidates(Array.from(new Set(domains.map(row => row.domain)))));
    const allocated = await source.loadAllocatedSlotCounts(Array.from(new Set(candidates.map(candidate => candidate.userId))));
    if (computeOpenCompanyIds(domains, candidates, allocated).has(resolved.company.id)) return "reachable";
    return computePresentCompanyIds(domains, candidates).has(resolved.company.id) ? "present_unavailable" : "none";
  } catch {
    return "unknown";
  }
}

export type ReachCompanyTotals = { companyKey: string; resolvedSearches: number; noReferrerSearches: number };
export type ReachOutreach = { state: "ok"; companies: ReachOutreachCompany[] } | { state: "unavailable" };

type OutreachGroup = { companyKey: string; company?: ReachDirectoryCompany; domain: string; resolvedSearches: number; noReferrerSearches: number };

function addSafely(left: number, right: number): number {
  const sum = left + right;
  if (!Number.isSafeInteger(sum)) throw new RangeError("reach_count_overflow");
  return sum;
}

/**
 * The founder's outreach list: observed companies coalesced onto their current directory company across domain
 * aliases (historical rows are never rewritten), then fresh current presence for every group before the top 25.
 * Only companies with no real verified employee now; ranked by weekly resolutions, then canonical key. A failed
 * current-supply read is `unavailable`, never an empty list or "no referrers".
 */
export async function rankReachOutreach(source: CompanyDirectorySource, directory: ReachDirectory, totals: readonly ReachCompanyTotals[]): Promise<ReachOutreach> {
  const groups = new Map<string, OutreachGroup>();
  for (const row of totals) {
    const reference: ReachCompanyReference = row.companyKey.startsWith("directory:")
      ? { kind: "directory", slug: row.companyKey.slice("directory:".length) }
      : { kind: "discovered", domain: row.companyKey.slice("discovered:".length) };
    const resolved = resolveReachCompany(directory, reference);
    if (resolved.kind === "operator" || resolved.kind === "unlisted") continue;
    const existing = groups.get(resolved.companyKey);
    const group: OutreachGroup = existing ?? (resolved.kind === "directory"
      ? { companyKey: resolved.companyKey, company: resolved.company, domain: resolved.company.primaryDomain, resolvedSearches: 0, noReferrerSearches: 0 }
      : { companyKey: resolved.companyKey, domain: resolved.domain, resolvedSearches: 0, noReferrerSearches: 0 });
    group.resolvedSearches = addSafely(group.resolvedSearches, row.resolvedSearches);
    group.noReferrerSearches = addSafely(group.noReferrerSearches, row.noReferrerSearches);
    groups.set(resolved.companyKey, group);
  }
  const listed = Array.from(groups.values()).flatMap(group => group.company ? [group.company] : []);
  let present: ReadonlySet<number>;
  try {
    const domains = listed.flatMap(company => company.domains);
    const candidates = realCandidates(directory, domains.length ? await source.loadReferrerCandidates(Array.from(new Set(domains.map(row => row.domain)))) : []);
    present = computePresentCompanyIds(domains, candidates);
  } catch {
    return { state: "unavailable" };
  }
  const ranked = Array.from(groups.values())
    .filter(group => group.resolvedSearches > 0 && !(group.company && present.has(group.company.id)))
    .sort((a, b) => b.resolvedSearches - a.resolvedSearches || (a.companyKey < b.companyKey ? -1 : a.companyKey > b.companyKey ? 1 : 0))
    .slice(0, REACH_OUTREACH_LIMIT);
  const companies = ranked.map(group => {
    const domain = reachOutreachCompanySchema.shape.domain.safeParse(group.domain);
    return reachOutreachCompanySchema.parse({
      companyKey: group.companyKey,
      companyName: group.company?.name.trim().slice(0, 160) || group.domain,
      companySlug: group.company?.slug ?? null,
      domain: domain.success ? domain.data : null,
      resolvedSearches: group.resolvedSearches,
      noReferrerSearches: group.noReferrerSearches,
    });
  });
  return { state: "ok", companies };
}
