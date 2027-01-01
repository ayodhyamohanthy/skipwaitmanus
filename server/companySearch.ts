// Company name search for the seeker journey (D-174-company-search).
// Matches the NAME and its aliases only, never industry or functions (D-176).
// Not employer routing: server/employerRouting.ts keeps its own key.
import { COMPANY_NAME_ALIASES } from "../shared/companyNameAliases";
import type { PublicCompany } from "../shared/companies";
import { buildCompanyTypoIndex, type CompanyTypoIndex, type CompanyTypoResult, type CompanyTypoSuggestion } from "../shared/companyTypos";
import { JOB_TITLE_VOCABULARY, correctedRoleTypoQuery, correctedRoleWord, queryHasJobTitleWords, stripRoleAtConnector, tokenizeJobTitleWords } from "../shared/jobTitleTerms";
import { foldLocation } from "../shared/jobLocation";
import { captureServerError } from "./sentry";

/** The directory fields a name match or a typo correction reads (D-773/D-835). */
export type NamedCompany = Pick<PublicCompany, "slug" | "name">;

export const COMPANY_SEARCH_LIMIT = 10;
const LEGAL_SUFFIXES = new Set(["ltd", "limited", "pvt", "private", "inc", "llc", "gmbh", "corp", "corporation"]);

/** NFKD fold, lowercase, punctuation stripped, legal suffixes dropped. */
export function normalizeCompanyName(value: string): string {
  const words = value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter(Boolean);
  const kept = words.filter(word => !LEGAL_SUFFIXES.has(word));
  return (kept.length ? kept : words).join(" ");
}

/**
 * SEARCH-company-alias-abbreviations (owner, 21 Dec 2026): a query of two letters or fewer is matched only where a
 * word starts. "L&T" normalises to "l t" and used to match inside "delL Technologies"; "GS" and "MS" matched inside
 * unrelated names. A short query is a shorthand, and a shorthand that matches mid-word is a wrong company that
 * looks confident - the one thing worse than no result.
 */
function shortQuery(query: string): boolean {
  return query.replace(/\s+/g, "").length <= 2;
}

function startsAWord(haystack: string, query: string): boolean {
  if (haystack.startsWith(query)) return true;
  return haystack.split(" ").some(word => word.startsWith(query));
}

/** Rank: 0 name prefix, 1 alias match, 2 name contains; undefined for no match. */
function rank(company: NamedCompany, q: string, aliases: Readonly<Record<string, readonly string[]>>): number | undefined {
  const name = normalizeCompanyName(company.name);
  const short = shortQuery(q);
  if (name.startsWith(q)) return 0;
  const aliasHit = (aliases[company.slug] ?? []).some(alias => {
    const normalized = normalizeCompanyName(alias);
    return short ? normalized === q || startsAWord(normalized, q) : normalized.includes(q);
  });
  if (aliasHit) return 1;
  if (short ? startsAWord(name, q) : name.includes(q)) return 2;
  return undefined;
}

/**
 * The company an alias resolved the query to, when the answer came from an alias and not from a name.
 * The search response carries it so a person can see why a company they did not type appeared
 * ("Showing JPMorgan Chase for JPMC") instead of a confident-looking guess.
 */
export function aliasResolution<C extends NamedCompany>(
  companies: readonly C[], query: string, aliases: Readonly<Record<string, readonly string[]>> = COMPANY_NAME_ALIASES,
): { query: string; slug: string; name: string } | null {
  const q = normalizeCompanyName(query);
  if (!q) return null;
  const top = companies[0];
  if (!top) return null;
  const name = normalizeCompanyName(top.name);
  if (name.startsWith(q) || name.includes(q)) return null;
  const short = shortQuery(q);
  const viaAlias = (aliases[top.slug] ?? []).some(alias => {
    const normalized = normalizeCompanyName(alias);
    return short ? normalized === q || startsAWord(normalized, q) : normalized.includes(q);
  });
  return viaAlias ? { query: query.trim(), slug: top.slug, name: top.name } : null;
}

export function searchCompanies<C extends NamedCompany>(companies: readonly C[], query: string, aliases: Readonly<Record<string, readonly string[]>> = COMPANY_NAME_ALIASES, limit = COMPANY_SEARCH_LIMIT): C[] {
  const q = normalizeCompanyName(query);
  if (!q) return [];
  return companies
    .map((company, index) => ({ company, index, r: rank(company, q, aliases) }))
    .filter((hit): hit is { company: C; index: number; r: number } => hit.r !== undefined)
    .sort((a, b) => a.r - b.r || a.index - b.index)
    .slice(0, Math.min(limit, COMPANY_SEARCH_LIMIT))
    .map(hit => hit.company);
}

/** D-765/D-870: the words a seeker adds to a company name when looking for its jobs ("stripe careers", "stripe job"). */
export const COMPANY_SEARCH_WORDS: ReadonlySet<string> = new Set(["careers", "job", "jobs", "openings", "hiring", "vacancies", "positions"]);

/**
 * D-870: the leading company-search phrases that leave the company name behind — "<word> at" for a
 * COMPANY_SEARCH_WORDS word, plus "jobs for", "work at" and "working at". Null when nothing follows.
 */
function leadingCompanySearchPhrase(query: string): { words: readonly string[]; rest: string[] } | null {
  const tokens = query.trim().split(/\s+/).filter(Boolean);
  if (tokens.length < 3) return null;
  const first = tokens[0]!.toLowerCase();
  const second = tokens[1]!.toLowerCase();
  const pair = (COMPANY_SEARCH_WORDS.has(first) && second === "at")
    || (first === "jobs" && second === "for")
    || (first === "work" && second === "at")
    || (first === "working" && second === "at");
  if (!pair) return null;
  return { words: [first], rest: tokens.slice(2) };
}

/** D-870: whether the query starts with a company-search phrase ("jobs at sofi", "jobs for google", "work at stripe"). */
export function hasLeadingCompanySearchPhrase(query: string): boolean {
  return leadingCompanySearchPhrase(query) !== null;
}

/**
 * D-765/D-870: the query with its company-search phrase removed — a leading "jobs at"/"careers at"/
 * "jobs for"/"work at"/"working at" or any whole word from COMPANY_SEARCH_WORDS ("stripe careers",
 * "stripe job openings", "stripe careers india", "stripe jobs in bengaluru"). Returns null when the
 * query carries no such phrase or nothing meaningful would remain.
 */
export function stripCompanySearchWord(query: string): { query: string; words: readonly string[] } | null {
  let tokens = query.trim().split(/\s+/).filter(Boolean);
  if (tokens.length < 2) return null;
  const words: string[] = [];
  const leading = leadingCompanySearchPhrase(query);
  if (leading) {
    words.push(...leading.words);
    tokens = leading.rest;
  }
  const kept = tokens.filter(token => {
    if (COMPANY_SEARCH_WORDS.has(token.toLowerCase())) { words.push(token.toLowerCase()); return false; }
    return true;
  });
  if (words.length === 0 || kept.length === 0) return null;
  if (kept.every(token => token.toLowerCase() === "at" || token.toLowerCase() === "in" || token.toLowerCase() === "for")) return null;
  return { query: kept.join(" "), words };
}

/**
 * D-896: a trailing "in <listed company>" is a company lookup, not a place, when its head is a
 * company-search phrase ("jobs in stripe") or a role phrase ("engineer in stripe"). The head must carry
 * that kind of word, and the tail must be a listed company exactly (callers must not pass prefix or
 * contains matching). A company-search head ("jobs") may only rewrite when the tail is not a real place,
 * or is only a place alias ("jobs in sofi"); a role-only head ("engineer") may only rewrite when the tail
 * is absent from the gazetteer at all, so "engineer in phoenix" stays the city (D-868). A tail that
 * carries a company-search word ("engineer in india jobs") is a job-search phrase, not a company name,
 * and stays with the D-845/D-783 word readers. `isPlaceAliasOnly` receives the folded tail, matching the
 * gazetteer helper's contract. Returns the rewritten query for the existing "at" readers, or null to
 * leave the query unchanged.
 */
export async function inCompanyAtQuery(
  query: string,
  checks: {
    isListedCompany: (tail: string) => boolean | Promise<boolean>;
    isKnownPlace: (tail: string) => boolean | Promise<boolean>;
    isPlaceAliasOnly: (foldedTail: string) => boolean | Promise<boolean>;
  },
): Promise<string | null> {
  const trimmed = query.trim();
  const lower = trimmed.toLowerCase();
  let marker = -1;
  for (let at = lower.indexOf("in"); at !== -1; at = lower.indexOf("in", at + 1)) {
    const before = at > 0 && /\s/.test(trimmed[at - 1]!);
    const after = at + 2 < trimmed.length && /\s/.test(trimmed[at + 2]!);
    if (before && after) marker = at;
  }
  if (marker === -1) return null;
  const head = trimmed.slice(0, marker).trim();
  const tail = trimmed.slice(marker + 2).trim();
  if (!head || !tail || head.endsWith(" at")) return null;
  if (tail.split(/\s+/).some(word => COMPANY_SEARCH_WORDS.has(word.toLowerCase()))) return null;
  const companyWord = head.split(/\s+/).some(word => COMPANY_SEARCH_WORDS.has(word.toLowerCase()));
  const roleWord = queryHasJobTitleWords(head);
  if (!companyWord && !roleWord) return null;
  const knownPlace = await checks.isKnownPlace(tail);
  if (roleWord && !companyWord) {
    if (knownPlace) return null;
  } else if (knownPlace && !(await checks.isPlaceAliasOnly(foldLocation(tail)))) {
    return null;
  }
  if (!(await checks.isListedCompany(tail))) return null;
  return `${head} at ${tail}`;
}

/** SEARCH-company-typos (D-498): a search answer that may carry a correction or "Did you mean" names. */
export type ForgivingCompanySearch<C extends NamedCompany> = {
  companies: C[];
  /** The directory name the results are for, when one company was clearly meant; `correctedSlug` is that company. */
  correctedQuery?: string;
  correctedSlug?: string;
  /** Up to three companies, best first, when no one was clearly meant. Results are unchanged then. */
  suggestions?: CompanyTypoSuggestion[];
};

const typoIndexes = new WeakMap<readonly NamedCompany[], CompanyTypoIndex<number>>();
/** One index per directory read (the array is the read); names and other names normalised like searchCompanies. */
function typoIndexOf(companies: readonly NamedCompany[], aliases: Readonly<Record<string, readonly string[]>>): CompanyTypoIndex<number> {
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

export function searchCompaniesForgiving<C extends NamedCompany>(companies: readonly C[], query: string, options: { exact?: boolean; aliases?: Readonly<Record<string, readonly string[]>> } = {}): ForgivingCompanySearch<C> {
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

/** SEARCH-company-role-typos (D-835): the two halves of a mixed company-and-role query, as typed. */
export type MixedQueryWords = {
  /** The typed words that are no role or title word, in typed order ("stirpe" in "stirpe engineer"). */
  companyWords: string[];
  /** The typed role words, as typed ("software", "C++"), in typed order. */
  titleWords: string[];
};

/**
 * SEARCH-company-role-typos (D-835): a mixed query's company words and role words, read the way
 * `companyNameSearchSql` reads them — every typed word that is no role or title word is a company word, the
 * D-790 connector "at" is a separator and the D-775 skill spellings ("C++", ".NET") are title words. Null when
 * the query has no role words (the D-498/D-773 bare-name path) or no company words of its own.
 */
export function mixedQueryWords(query: string): MixedQueryWords | null {
  const typed = stripRoleAtConnector(query).trim().split(/\s+/).filter(Boolean);
  if (typed.length < 2) return null;
  const companyWords: string[] = [];
  const titleWords: string[] = [];
  for (const word of typed) {
    if (tokenizeJobTitleWords(word).some(token => JOB_TITLE_VOCABULARY.has(token))) titleWords.push(word);
    else if (word.toLowerCase() !== "at") companyWords.push(word);
  }
  if (companyWords.length === 0 || titleWords.length === 0) return null;
  return { companyWords, titleWords };
}

/** SEARCH-company-role-typos (D-835): the listed company a mixed query's company words clearly meant. */
export type MixedQueryCorrection = {
  correctedSlug: string;
  /** The whole words to search instead: that company's directory name, then the typed role words ("Stripe engineer"). */
  correctedQuery: string;
};

/**
 * SEARCH-company-role-typos (D-835): "stirpe software engineer" -> "Stripe software engineer". Only the company
 * words are forgiven, through the same D-498 typo index; the typed role words are kept, so the answer is the
 * company's matching jobs rather than its whole list. Null when the company words already name a listed company
 * (the whole-query match always wins), when no company word is typed beside a role, or when no one company is
 * clearly meant — every one of those searches answers exactly as it did before.
 */
export function correctedMixedCompanyQuery<C extends NamedCompany>(
  companies: readonly C[],
  query: string,
  options: { exact?: boolean; aliases?: Readonly<Record<string, readonly string[]>> } = {},
): MixedQueryCorrection | null {
  const words = mixedQueryWords(query);
  if (!words) return null;
  // SEARCH-role-typo-company-match: a company-position word that is itself a clear role-word typo
  // ("desiner" in "ux desiner") is the role word, never a company to forgive ("Deliveroo ux"); the
  // role-word correction owns it and keeps the typed order.
  if (words.companyWords.some(word => correctedRoleWord(word) !== null)) return null;
  const forgiven = searchCompaniesForgiving(companies, words.companyWords.join(" "), options);
  if (!forgiven.correctedQuery || !forgiven.correctedSlug) return null;
  return { correctedSlug: forgiven.correctedSlug, correctedQuery: `${forgiven.correctedQuery} ${words.titleWords.join(" ")}` };
}

/**
 * SEARCH-role-typos: "sofware engineer" -> "software engineer", "enginer" -> "engineer". Only a
 * clearly misspelled role word is forgiven, through the shared JOB_TITLE_VOCABULARY typo index
 * (D-498 budget); every other word and the typed order stay. Null when the query is exact, already
 * names a listed company, has no role word or clear role-word typo, or the corrected words name a
 * listed company — the same D-498/D-835 guards as the company corrections.
 */
export function correctedRoleQuery<C extends NamedCompany>(
  companies: readonly C[],
  query: string,
  options: { exact?: boolean; aliases?: Readonly<Record<string, readonly string[]>> } = {},
): string | null {
  if (options.exact) return null;
  const aliases = options.aliases ?? COMPANY_NAME_ALIASES;
  if (searchCompanies(companies, query, aliases).length > 0) return null;
  const corrected = correctedRoleTypoQuery(query);
  if (!corrected) return null;
  if (searchCompanies(companies, corrected, aliases).length > 0) return null;
  return corrected;
}
