// P0-title-search (D-500): pure job-title tokenization, hyphen/space folding,
// reviewed role synonyms, title ranking, and discovered-company vs job-title
// kind classification. Bounded and deterministic with no external dependency.
import type { DiscoveredCompany } from "./companies";

export const MAX_JOB_TITLE_GROUPS = 8;

const LEGAL_SUFFIXES = new Set([
  "ltd", "limited", "pvt", "private", "inc", "incorporated", "llc", "llp",
  "gmbh", "corp", "corporation", "plc", "co", "company", "ag", "se", "sa",
]);

/**
 * Known compound words folded across hyphens and spaces ("front-end",
 * "front end", "frontend"), expanded in both joined and split forms for SQL LIKE.
 */
const COMPOUND_PAIRS: ReadonlyArray<readonly [string, string, string]> = [
  ["front", "end", "frontend"],
  ["back", "end", "backend"],
  ["full", "stack", "fullstack"],
  ["dev", "ops", "devops"],
  ["data", "base", "database"],
  ["cyber", "security", "cybersecurity"],
  ["health", "care", "healthcare"],
  ["fin", "tech", "fintech"],
  ["e", "commerce", "ecommerce"],
];

/**
 * Reviewed synonym equivalences from docs/plans/P0-search-coverage.md (D-500):
 * - developer = engineer = dev
 * - SDE = software development engineer = software engineer
 * - Sr = senior, Jr = junior
 * - PM = product manager
 * - mgr = manager
 * - QA = quality assurance = test
 * - ML = machine learning, AI = artificial intelligence
 * - UX = UI = product designer
 * - BA = business analyst
 * - HR = people
 * Plus common Roman/Arabic level numerals (2 = ii, 3 = iii, 1 = i).
 */
const SYNONYM_EQUIVALENCES: ReadonlyArray<readonly string[]> = [
  ["developer", "engineer", "dev"],
  ["sde", "software development engineer", "software engineer"],
  ["sr", "senior"],
  ["jr", "junior"],
  ["pm", "product manager"],
  ["mgr", "manager"],
  ["qa", "quality assurance", "test"],
  ["ml", "machine learning"],
  ["ai", "artificial intelligence"],
  ["ux", "ui", "product designer"],
  ["ba", "business analyst"],
  ["hr", "people"],
  ["2", "ii"],
  ["3", "iii"],
  ["4", "iv"],
];

/** Role/title words used to prevent loose worldwide discovery hits (e.g. "SOFEL" or "Salesforce") from turning a title query into `company-name`. */
export const JOB_TITLE_VOCABULARY: ReadonlySet<string> = new Set([
  "engineer", "engineering", "developer", "dev", "software", "sde", "swe",
  "frontend", "backend", "fullstack", "product", "manager", "mgr", "pm",
  "designer", "design", "ux", "ui", "data", "scientist", "analyst", "analytics",
  "ba", "ml", "ai", "machine", "learning", "artificial", "intelligence",
  "qa", "quality", "assurance", "test", "testing", "sdet",
  "sr", "senior", "jr", "junior", "staff", "principal", "lead", "head",
  "director", "vp", "intern", "internship", "associate", "graduate",
  "devops", "sre", "platform", "cloud", "architect", "security",
  "mobile", "ios", "android", "sales", "account", "executive",
  "marketing", "growth", "operations", "ops", "finance", "legal",
  "hr", "people", "recruiter", "recruiting", "talent", "support",
  "customer", "success", "consultant", "consulting", "research", "researcher",
]);

/** Fold accents, case and whitespace; turn hyphens/slashes into spaces while keeping alphanumeric words. */
export function normalizeTitleText(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

/** Fold company name for discovered-company vs job-title comparison (matches server/companySearch.ts). */
export function normalizeComparableCompanyName(value: string): string {
  const words = normalizeTitleText(value).split(" ").filter(Boolean);
  const kept = words.filter(word => !LEGAL_SUFFIXES.has(word));
  return (kept.length ? kept : words).join(" ");
}

function foldCompoundsToCanonical(words: readonly string[]): string[] {
  const result: string[] = [];
  let i = 0;
  while (i < words.length) {
    const first = words[i];
    const second = words[i + 1];
    const pair = second ? COMPOUND_PAIRS.find(([a, b]) => a === first && b === second) : undefined;
    if (pair) {
      result.push(pair[2]);
      i += 2;
      continue;
    }
    result.push(first!);
    i += 1;
  }
  return result;
}

function expandCompoundVariants(term: string): string[] {
  const variants = new Set<string>([term]);
  for (const [a, b, joined] of COMPOUND_PAIRS) {
    if (term === joined) {
      variants.add(`${a} ${b}`);
      variants.add(`${a}-${b}`);
    } else if (term === `${a} ${b}`) {
      variants.add(joined);
      variants.add(`${a}-${b}`);
    }
  }
  return Array.from(variants);
}

/**
 * Parses a job search query into bounded AND-groups of OR-alternatives.
 * Every group must match the job title; each group holds the typed term, its
 * hyphen/space variants, and any reviewed synonyms.
 *
 * Example:
 * - "frontend developer" -> [["frontend", "front end", "front-end"], ["developer", "engineer", "dev"]]
 * - "sr product manager" -> [["sr", "senior"], ["product manager", "pm"]]
 * - "sde 2" -> [["sde", "software development engineer", "software engineer"], ["2", "ii"]]
 */
export function buildJobTitleTermGroups(rawQuery: string): string[][] {
  const normalized = normalizeTitleText(rawQuery);
  if (!normalized) return [];

  const words = foldCompoundsToCanonical(normalized.split(" ").filter(Boolean));
  if (words.length === 0) return [];

  const groups: string[][] = [];
  for (const word of words) {
    if (groups.length >= MAX_JOB_TITLE_GROUPS) break;
    const alts = new Set<string>();
    for (const variant of expandCompoundVariants(word)) {
      if (variant) alts.add(variant);
    }
    for (const eqGroup of SYNONYM_EQUIVALENCES) {
      if (eqGroup.includes(word)) {
        for (const syn of eqGroup) {
          for (const variant of expandCompoundVariants(normalizeTitleText(syn))) {
            if (variant) alts.add(variant);
          }
        }
      }
    }
    groups.push(Array.from(alts));
  }

  return groups;
}

/**
 * Checks whether a full multi-word synonym equivalence also matches when the query
 * contains a multi-word synonym phrase (for example "product manager" matching "PM",
 * "business analyst" matching "BA", "machine learning" matching "ML",
 * "quality assurance" matching "QA", "product designer" matching "UX"/"UI",
 * "software engineer" matching "SDE").
 */
export function buildPhraseCollapsedGroups(rawQuery: string): string[][] | null {
  const normalized = normalizeTitleText(rawQuery);
  if (!normalized) return null;
  const words = foldCompoundsToCanonical(normalized.split(" ").filter(Boolean));
  if (words.length < 2) return null;

  const allPhrases: Array<{ tokens: string[]; group: readonly string[] }> = [];
  for (const group of SYNONYM_EQUIVALENCES) {
    for (const entry of group) {
      const entryTokens = foldCompoundsToCanonical(normalizeTitleText(entry).split(" ").filter(Boolean));
      if (entryTokens.length >= 2) {
        allPhrases.push({ tokens: entryTokens, group });
      }
    }
  }
  allPhrases.sort((a, b) => b.tokens.length - a.tokens.length);

  let usedPhrase = false;
  const groups: string[][] = [];
  let index = 0;
  while (index < words.length && groups.length < MAX_JOB_TITLE_GROUPS) {
    const matched = allPhrases.find(
      cand =>
        index + cand.tokens.length <= words.length &&
        cand.tokens.every((tok, off) => words[index + off] === tok),
    );
    if (matched) {
      usedPhrase = true;
      const alts = new Set<string>();
      for (const syn of matched.group) {
        for (const variant of expandCompoundVariants(normalizeTitleText(syn))) {
          if (variant) alts.add(variant);
        }
      }
      groups.push(Array.from(alts));
      index += matched.tokens.length;
    } else {
      const word = words[index]!;
      const alts = new Set<string>(expandCompoundVariants(word));
      for (const eqGroup of SYNONYM_EQUIVALENCES) {
        if (eqGroup.includes(word)) {
          for (const syn of eqGroup) {
            for (const variant of expandCompoundVariants(normalizeTitleText(syn))) {
              if (variant) alts.add(variant);
            }
          }
        }
      }
      groups.push(Array.from(alts));
      index += 1;
    }
  }
  return usedPhrase ? groups : null;
}

/**
 * Checks whether a single normalized alternative appears as whole word(s) inside
 * `canonicalTitle` (which has compounds folded so "front-end" / "front end" / "frontend" all match).
 * Returns the start character offset in `canonicalTitle` when matched, or -1.
 */
function findTermPosition(canonicalTitle: string, rawAlternative: string): number {
  const altTokens = foldCompoundsToCanonical(normalizeTitleText(rawAlternative).split(" ").filter(Boolean));
  if (altTokens.length === 0) return -1;
  const target = altTokens.join(" ");
  const paddedTitle = ` ${canonicalTitle} `;
  const needle = ` ${target} `;
  const exactIdx = paddedTitle.indexOf(needle);
  if (exactIdx >= 0) return exactIdx;

  // For terms >= 3 chars, also permit prefix/substring inside compound words (e.g. "engineer" matching "engineering", "test" matching "testing"),
  // while keeping 1-2 char abbreviations ("sr", "pm", "ai", "ml", "hr", "ba", "qa", "ux", "ui", "ii", "2") strictly word-bounded!
  if (altTokens.length === 1 && target.length >= 3) {
    return canonicalTitle.indexOf(target);
  }
  return -1;
}

/**
 * Ranks a job title & locations against a query (P0-title-search, D-500):
 * - 0: normalized title equals the whole normalized query phrase
 * - 1: normalized title starts with the whole normalized query phrase
 * - 2: normalized title contains the whole normalized query phrase
 * - 3: every term group matches the title in query order (with hyphen/space folding & synonyms)
 * - 4: every term group matches the title in any order
 * - 5: a location contains the normalized query phrase
 * - undefined: no match
 */
export function rankJobTitleWithSynonyms(
  title: string,
  locations: readonly string[],
  rawQuery: string,
): number | undefined {
  const rawCompact = rawQuery.trim().toLowerCase().replace(/\s+/g, " ");
  if (!rawCompact) return undefined;

  const titleCompact = title.trim().toLowerCase().replace(/\s+/g, " ");
  if (titleCompact === rawCompact) return 0;
  if (titleCompact.startsWith(rawCompact)) return 1;
  if (titleCompact.includes(rawCompact)) return 2;

  const normQueryWords = foldCompoundsToCanonical(normalizeTitleText(rawQuery).split(" ").filter(Boolean));
  const normTitleWords = foldCompoundsToCanonical(normalizeTitleText(title).split(" ").filter(Boolean));
  const canonicalQuery = normQueryWords.join(" ");
  const canonicalTitle = normTitleWords.join(" ");

  if (canonicalQuery && canonicalTitle) {
    if (canonicalTitle === canonicalQuery) return 0;
    if (canonicalTitle.startsWith(`${canonicalQuery} `) || canonicalTitle.startsWith(canonicalQuery)) {
      // Check word boundary when short query
      if (canonicalTitle === canonicalQuery || canonicalTitle.startsWith(`${canonicalQuery} `)) return 1;
    }
    if (` ${canonicalTitle} `.includes(` ${canonicalQuery} `)) return 2;
  }

  const matchGroups = (groups: string[][]): number | undefined => {
    const positions: number[] = [];
    for (const group of groups) {
      let bestPos = -1;
      for (const alt of group) {
        const pos = findTermPosition(canonicalTitle, alt);
        if (pos >= 0 && (bestPos === -1 || pos < bestPos)) {
          bestPos = pos;
        }
      }
      if (bestPos < 0) return undefined;
      positions.push(bestPos);
    }
    const inOrder = positions.every((pos, idx) => idx === 0 || pos >= positions[idx - 1]!);
    return inOrder ? 3 : 4;
  };

  const groups = buildJobTitleTermGroups(rawQuery);
  if (groups.length > 0 && canonicalTitle) {
    const wordRank = matchGroups(groups);
    if (wordRank !== undefined) return wordRank;
    const collapsed = buildPhraseCollapsedGroups(rawQuery);
    if (collapsed) {
      const phraseRank = matchGroups(collapsed);
      if (phraseRank !== undefined) return phraseRank;
    }
  }

  if (locations.some(loc => loc.trim().toLowerCase().replace(/\s+/g, " ").includes(rawCompact))) {
    return 5;
  }
  if (canonicalQuery && locations.some(loc => normalizeTitleText(loc).includes(canonicalQuery))) {
    return 5;
  }

  return undefined;
}

/** True when any token in the query is a job-title or role word (e.g., "software", "engineer", "sales", "developer", "pm"). */
export function queryHasJobTitleWords(rawQuery: string): boolean {
  const words = foldCompoundsToCanonical(normalizeTitleText(rawQuery).split(" ").filter(Boolean));
  return words.some(word => JOB_TITLE_VOCABULARY.has(word));
}

/**
 * P0-title-search (D-500): decides whether text search is `"company-name"` or `"job-title"`.
 * - Directory company matches always count as `"company-name"`.
 * - A worldwide (discovered) name counts as `"company-name"` ONLY when its normalized name
 *   equals the query, OR starts with the query AND the query has no job-title words.
 *   So `"software engineer"` (Wikidata `"SOFEL"`) and `"sales"` (`"Salesforce"`) stay `"job-title"`,
 *   while `"Stripe"`, `"Razorpay"` or `"Zeta"` remain `"company-name"`.
 */
export function classifyTextSearchKind(
  query: string,
  directoryMatchesCount: number,
  discovered: readonly Pick<DiscoveredCompany, "name">[],
): "company-name" | "job-title" {
  if (directoryMatchesCount > 0) return "company-name";
  const qNorm = normalizeComparableCompanyName(query);
  if (!qNorm) return "job-title";

  const hasTitleWords = queryHasJobTitleWords(query);
  const countsAsCompany = discovered.some(candidate => {
    const cNorm = normalizeComparableCompanyName(candidate.name);
    if (!cNorm) return false;
    if (cNorm === qNorm) return true;
    if (!hasTitleWords && cNorm.startsWith(qNorm)) return true;
    return false;
  });

  return countsAsCompany ? "company-name" : "job-title";
}
