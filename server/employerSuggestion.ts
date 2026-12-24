// BUG-3329: a hosted job link names its tenant in the address itself (Workday's
// `nvidia.wd5.myworkdayjobs.com`, Taleo's `acme.taleo.net`, BambooHR, SuccessFactors, iCIMS,
// Teamtailor, ...). We never read those hosts (D-469, D-452 (4)) and strict employer routing
// stays untouched (AGENTS invariant 4): this only resolves the tenant's name to a company the
// directory or worldwide discovery already knows, so the preview can offer "Is this NVIDIA?"
// for the seeker to confirm in one tap. It never guesses a domain and never routes anything.
import { COMPANY_NAME_ALIASES } from "../shared/companyNameAliases";
import { forbiddenJobHostEmployerToken } from "../shared/jobLinkHosts";
import { listCompanyDirectory } from "./companyDirectory";
import { discoverCompanies, type DiscoveryOutcome } from "./companyDiscovery";
import { normalizeCompanyName } from "./companySearch";
import { hostedEmployerCandidatesFromTargetUrl } from "./employerRouting";

export type EmployerSuggestion = { name: string; domain: string };

/** The directory's public shape needed for an exact-name lookup (injectable for tests). */
export type SuggestionDirectory = { companies: readonly { name: string; slug: string; domains: readonly string[] }[] };

export type EmployerSuggestionDeps = {
  listDirectory?: () => Promise<SuggestionDirectory>;
  discover?: (query: string) => Promise<DiscoveryOutcome>;
};

/** Tenant handles a hosted link names, normalised for an exact name lookup; never fetched. */
export function employerHandlesFromTargetUrl(targetRoleUrl: string): string[] {
  const handles = [...hostedEmployerCandidatesFromTargetUrl(targetRoleUrl)];
  const forbidden = forbiddenJobHostEmployerToken(targetRoleUrl);
  if (forbidden) handles.push(forbidden);
  return Array.from(new Set(handles.map(handle => normalizeCompanyName(handle)).filter(Boolean)));
}

function directoryMatches(companies: SuggestionDirectory["companies"], query: string): SuggestionDirectory["companies"] {
  return companies.filter(company =>
    normalizeCompanyName(company.name) === query
    || (COMPANY_NAME_ALIASES[company.slug] ?? []).some(alias => normalizeCompanyName(alias) === query));
}

function discoverySuggestion(outcome: DiscoveryOutcome, query: string): EmployerSuggestion | undefined {
  // Discovery is already ranked by the provider; take the first company whose exact normalised
  // name is the tenant. Similar names (a different company) are never suggested.
  const match = outcome.companies.find(company => normalizeCompanyName(company.name) === query);
  return match ? { name: match.name, domain: match.domain } : undefined;
}

/** Resolve a tenant handle to one directory/discovery company by its exact name (or a known alias). */
export async function resolveEmployerSuggestion(handle: string, deps: EmployerSuggestionDeps = {}): Promise<EmployerSuggestion | undefined> {
  const query = normalizeCompanyName(handle);
  if (!query) return undefined;
  try {
    const directory = await (deps.listDirectory ?? listCompanyDirectory)();
    const matches = directoryMatches(directory.companies, query);
    // None, or more than one employer with the same name: never guess a domain.
    if (matches.length > 1) return undefined;
    if (matches.length === 1) {
      const domain = matches[0].domains[0]?.trim().toLowerCase();
      return domain ? { name: matches[0].name, domain } : undefined;
    }
  } catch { /* directory unavailable: discovery may still know the name */ }
  try {
    const outcome = await (deps.discover ?? ((value: string) => discoverCompanies(value)))(query);
    return discoverySuggestion(outcome, query);
  } catch {
    return undefined;
  }
}

/** The first exact-name employer suggestion a hosted link's tenant handles resolve to. */
export async function employerSuggestionFromTargetUrl(targetRoleUrl: string, deps: EmployerSuggestionDeps = {}): Promise<EmployerSuggestion | undefined> {
  for (const handle of employerHandlesFromTargetUrl(targetRoleUrl)) {
    const suggestion = await resolveEmployerSuggestion(handle, deps);
    if (suggestion) return suggestion;
  }
  return undefined;
}
