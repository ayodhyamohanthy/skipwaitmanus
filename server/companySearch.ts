// Company name search for the seeker journey (D-174-company-search).
// Matches the NAME and its aliases only, never industry or functions (D-176).
// Not employer routing: server/employerRouting.ts keeps its own key.
import { COMPANY_NAME_ALIASES } from "../shared/companyNameAliases";
import type { PublicCompany } from "../shared/companies";
import { buildCompanyTypoIndex, type CompanyTypoIndex, type CompanyTypoResult, type CompanyTypoSuggestion } from "../shared/companyTypos";
import { captureServerError } from "./sentry";

export const COMPANY_SEARCH_LIMIT = 10;
const LEGAL_SUFFIXES = new Set(["ltd", "limited", "pvt", "private", "inc", "llc", "gmbh", "corp", "corporation"]);

/** NFKD fold, lowercase, punctuation stripped, legal suffixes dropped. */
export function normalizeCompanyName(value: string): string {
  const words = value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter(Boolean);
  const kept = words.filter(word => !LEGAL_SUFFIXES.has(word));
  return (kept.length ? kept : words).join(" ");
}

/** Rank: 0 name prefix, 1 alias match, 2 name contains; undefined for no match. */
function rank(company: PublicCompany, q: string, aliases: Readonly<Record<string, readonly string[]>>): number | undefined {
  const name = normalizeCompanyName(company.name);
  if (name.startsWith(q)) return 0;
  if ((aliases[company.slug] ?? []).some(alias => normalizeCompanyName(alias).includes(q))) return 1;
  if (name.includes(q)) return 2;
  return undefined;
}

export function searchCompanies(companies: readonly PublicCompany[], query: string, aliases: Readonly<Record<string, readonly string[]>> = COMPANY_NAME_ALIASES, limit = COMPANY_SEARCH_LIMIT): PublicCompany[] {
  const q = normalizeCompanyName(query);
  if (!q) return [];
  return companies
    .map((company, index) => ({ company, index, r: rank(company, q, aliases) }))
    .filter((hit): hit is { company: PublicCompany; index: number; r: number } => hit.r !== undefined)
    .sort((a, b) => a.r - b.r || a.index - b.index)
    .slice(0, Math.min(limit, COMPANY_SEARCH_LIMIT))
    .map(hit => hit.company);
}

/** D-765: the words a seeker adds to a company name when looking for its jobs ("stripe careers", "google jobs"). */
export const COMPANY_SEARCH_WORDS: ReadonlySet<string> = new Set(["careers", "jobs", "openings", "hiring", "vacancies", "positions"]);

/**
 * D-765: the query with its company-search word removed — a leading "jobs at"/"careers at" or any
 * whole word from COMPANY_SEARCH_WORDS ("stripe careers", "stripe careers india", "stripe jobs in
 * bengaluru"). Returns null when the query carries no such word or nothing meaningful would remain.
 */
export function stripCompanySearchWord(query: string): { query: string; words: readonly string[] } | null {
  let tokens = query.trim().split(/\s+/).filter(Boolean);
  if (tokens.length < 2) return null;
  const words: string[] = [];
  const first = tokens[0]?.toLowerCase() ?? "";
  if (tokens.length >= 3 && (first === "jobs" || first === "careers") && tokens[1]?.toLowerCase() === "at") {
    words.push(first);
    tokens = tokens.slice(2);
  }
  const kept = tokens.filter(token => {
    if (COMPANY_SEARCH_WORDS.has(token.toLowerCase())) { words.push(token.toLowerCase()); return false; }
    return true;
  });
  if (words.length === 0 || kept.length === 0) return null;
  if (kept.every(token => token.toLowerCase() === "at" || token.toLowerCase() === "in")) return null;
  return { query: kept.join(" "), words };
}

/** SEARCH-company-typos (D-498): a search answer that may carry a correction or "Did you mean" names. */
export type ForgivingCompanySearch<C extends PublicCompany> = {
  companies: C[];
  /** The directory name the results are for, when one company was clearly meant; `correctedSlug` is that company. */
  correctedQuery?: string;
  correctedSlug?: string;
  /** Up to three companies, best first, when no one was clearly meant. Results are unchanged then. */
  suggestions?: CompanyTypoSuggestion[];
};

const typoIndexes = new WeakMap<readonly PublicCompany[], CompanyTypoIndex<number>>();
/** One index per directory read (the array is the read); names and other names normalised like searchCompanies. */
function typoIndexOf(companies: readonly PublicCompany[], aliases: Readonly<Record<string, readonly string[]>>): CompanyTypoIndex<number> {
  const held = aliases === COMPANY_NAME_ALIASES ? typoIndexes.get(companies) : undefined;
  if (held) return held;
  const index = buildCompanyTypoIndex(companies.map((company, position) => ({
    value: position,
    names: [company.name, ...(aliases[company.slug] ?? [])].map(normalizeCompanyName),
  })));
  if (aliases === COMPANY_NAME_ALIASES) typoIndexes.set(companies, index);
  return index;
}

/**
 * searchCompanies first; only when it finds nothing (and not `exact`) is a typo forgiven. A clear correction
 * answers as a search for that company's name, the company first; otherwise up to three suggestions, results
 * unchanged. A typo never invents a company: every name comes from the directory (D-086).
 */
/**
 * #3328: a typed name that is itself a real company's name (a worldwide discovery hit with exactly that name)
 * is never "corrected" into a different listed company, so "Zscaler" stays Zscaler rather than becoming Scaler.
 */
export function namesDiscoveredCompany(query: string, discovered: readonly { name: string }[]): boolean {
  const q = normalizeCompanyName(query);
  return q.length > 0 && discovered.some(company => normalizeCompanyName(company.name) === q);
}

export function searchCompaniesForgiving<C extends PublicCompany>(companies: readonly C[], query: string, options: { exact?: boolean; aliases?: Readonly<Record<string, readonly string[]>> } = {}): ForgivingCompanySearch<C> {
  const aliases = options.aliases ?? COMPANY_NAME_ALIASES;
  const found = searchCompanies(companies, query, aliases) as C[];
  if (found.length > 0 || options.exact) return { companies: found };
  const q = normalizeCompanyName(query);
  if (!q) return { companies: [] };
  // D-499: typo help is optional; if it fails, the search answers exactly as it did without it.
  let typo: CompanyTypoResult<number>;
  try {
    typo = typoIndexOf(companies, aliases).lookup(q);
  } catch (error) {
    captureServerError(error, { code: "company_typo_lookup_failed" });
    return { companies: [] };
  }
  const { corrected, suggestions } = typo;
  if (corrected !== null) {
    const company = companies[corrected];
    const rest = (searchCompanies(companies, company.name, aliases) as C[]).filter(other => other.slug !== company.slug);
    return { companies: [company, ...rest].slice(0, COMPANY_SEARCH_LIMIT), correctedQuery: company.name, correctedSlug: company.slug };
  }
  if (suggestions.length === 0) return { companies: [] };
  return { companies: [], suggestions: suggestions.map(position => ({ slug: companies[position].slug, name: companies[position].name })) };
}
