// P0-title-search (D-500): pure job-title tokenization, hyphen/space folding,
// reviewed role synonyms, title ranking, and discovered-company vs job-title
// kind classification. Bounded and deterministic with no external dependency.
//
// D-500 follow-up: a term is read as a word, never as letters inside another word. It starts where a
// title word starts ("engineer" finds "Engineering"); a term of one or two characters, a number, every
// multi-word alternative and a synonym stem ("dev", "design" — see isSynonymStem) also ends where a
// word ends, so "pm" finds "Product Manager" and "Sr. PM" and never "Development", "dev" never finds
// "Development" or "Device", and "hr" never finds "Threat". jobTitleTermPattern writes the same reading
// as a regular expression for the database, so the rows it returns are the rows the ranking keeps. A
// term the title does not say may be the company's own name ("stripe frontend engineer").
import type { DiscoveredCompany } from "./companies";
import { buildCompanyTypoIndex, companyTypoBudget } from "./companyTypos";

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
 * - SDE = software development engineer = software engineer = swe (SEARCH-swe-prefix-match: "swe" is never "Swedish" or "Sweden")
 * - Sr = senior, Jr = junior
 * - PM = product manager
 * - mgr = manager
 * - QA = quality assurance = test
 * - ML = machine learning, AI = artificial intelligence
 * - UX = UI = product designer
 * - design = designer
 * - BA = business analyst
 * - HR = people
 * - intern = interns = internship (BUG-7438: "intern" is never "Internal" or "International")
 * - mechanic = mechanics, office = offices, care = carer = caregiver, bar = bartender = barback = barman
 *   (BUG-7477: never "Mechanical", "Officer", "Career", or a place such as "Barcelona" or "Bareilly")
 * - car = cars, art = arts = artist, pet = pets, law = lawyer, fire = firefighter, web = website,
 *   tax = taxation (BUG-7490: never "Care", "Career", "Artificial", "Petaling Jaya", "Lawrence", "Firefly",
 *   "Webex" or "Taxonomy")
 * Plus common Roman/Arabic level numerals (2 = ii, 3 = iii, 1 = i).
 */
const SYNONYM_EQUIVALENCES: ReadonlyArray<readonly string[]> = [
  ["developer", "engineer", "dev"],
  // SEARCH-swe-prefix-match (D-600000000001): "swe" is the everyday short form in live titles ("Technical Lead, SWE",
  // "Site Reliability Engineer - SWE"), but live GET /api/jobs/results?q=swe listed 40 of 43 jobs naming Sweden or
  // Swedish because "+swe*" read it as a prefix. As a synonym it reads as its own word, never "Swedish" or "Sweden".
  ["sde", "software development engineer", "software engineer", "swe"],
  ["sr", "senior"],
  ["jr", "junior"],
  ["pm", "product manager"],
  ["mgr", "manager"],
  ["qa", "quality assurance", "test"],
  ["ml", "machine learning"],
  ["ai", "artificial intelligence"],
  ["it", "information technology"],
  ["ux", "ui", "product designer"],
  ["design", "designer"],
  ["ba", "business analyst"],
  ["hr", "people"],
  ["intern", "interns", "internship"],
  // BUG-7477: each first word reads as a whole word, never the start of another one: "mechanic" is not
  // "Mechanical", "office" is not "Officer", "care" is not "Career", "bar" is not "Barcelona" or "Bareilly".
  ["mechanic", "mechanics"],
  ["office", "offices"],
  ["care", "carer", "caregiver"],
  ["bar", "bartender", "barback", "barman"],
  // BUG-7490: each first word reads as a whole word, never the start of another one: "car" is not "Care",
  // "Career", "Card" or "Carolina", "art" is not "Artificial", "pet" is not "Petaling", "law" is not
  // "Lawrence" or "Lawful", "fire" is not "Firefly" or "Firewall", "web" is not "Webex", "tax" is not "Taxonomy".
  ["car", "cars"],
  ["art", "arts", "artist"],
  ["pet", "pets"],
  ["law", "lawyer"],
  ["fire", "firefighter"],
  ["web", "website"],
  ["tax", "taxation"],
  ["2", "ii"],
  ["3", "iii"],
  ["4", "iv"],
];

/**
 * A reviewed synonym word that is a stem or abbreviation of a longer reviewed synonym: "dev" (developer,
 * engineer, DevOps), "design" (designer), "sde", "mgr". It reads as a whole word, never as the start of
 * another word ("dev" is not "Development" or "Device"; "design" is not "Designated"), while its longer
 * synonyms keep matching from their start ("developer", "designer", "engineering").
 */
const isSynonymStem = (token: string): boolean =>
  SYNONYM_EQUIVALENCES.some(group => group.includes(token) && (token.length <= 3 || group.some(other => other !== token && other.startsWith(token))));

/**
 * SEARCH-tech-skill-queries (D-775): reviewed technical-skill terms are read before punctuation stripping,
 * so C++/C# never collapse to the single letter "c", .NET never becomes "net" (and matches Network), and
 * Node.js/NodeJS/Node JS/nodejs all mean one skill. Each family has one plain canonical token used in the
 * term groups and ranking, plus the reviewed raw spellings used by the database LIKE/REGEXP reads.
 */
type TechnicalSkillFamily = {
  readonly canonical: string;
  /** Regex alternatives for the reviewed lowercase spellings (inside the whole-token boundaries). */
  readonly source: (alnum: string) => string;
  /** Reviewed raw spellings for a bounded title-only LIKE. */
  readonly spellings: readonly string[];
  /** Anchored test for one already-matched lowercase spelling. */
  readonly exact: RegExp;
};

const TECHNICAL_SKILL_FAMILIES: readonly TechnicalSkillFamily[] = [
  { canonical: "cplusplus", source: () => "c[+][+]|cpp|cplusplus", spellings: ["c++", "cpp", "cplusplus"], exact: /^(?:c[+][+]|cpp|cplusplus)$/ },
  { canonical: "csharp", source: () => "c[#]|csharp", spellings: ["c#", "csharp"], exact: /^(?:c[#]|csharp)$/ },
  { canonical: "dotnet", source: () => "asp[.]net|[.]net|dotnet|aspnet", spellings: [".net", "dotnet", "asp.net", "aspnet"], exact: /^(?:asp[.]net|[.]net|dotnet|aspnet)$/ },
  { canonical: "nodejs", source: alnum => `node[^${alnum}]*js`, spellings: ["node.js", "nodejs", "node js"], exact: /^node[^a-z0-9]*js$/ },
  { canonical: "nextjs", source: alnum => `next[^${alnum}]*js`, spellings: ["next.js", "nextjs", "next js"], exact: /^next[^a-z0-9]*js$/ },
  { canonical: "reactjs", source: alnum => `react[^${alnum}]*js`, spellings: ["react.js", "reactjs", "react js"], exact: /^react[^a-z0-9]*js$/ },
  { canonical: "vuejs", source: alnum => `vue[^${alnum}]*js`, spellings: ["vue.js", "vuejs", "vue js"], exact: /^vue[^a-z0-9]*js$/ },
];

const TECHNICAL_SKILL_CANONICALS: ReadonlySet<string> = new Set(TECHNICAL_SKILL_FAMILIES.map(family => family.canonical));
const TECHNICAL_SKILL_BY_CANONICAL: ReadonlyMap<string, TechnicalSkillFamily> = new Map(TECHNICAL_SKILL_FAMILIES.map(family => [family.canonical, family]));
const TECHNICAL_SKILL_RAW_SOURCE = TECHNICAL_SKILL_FAMILIES.map(family => family.source("a-z0-9")).join("|");
const TECHNICAL_SKILL_RAW_PATTERN = new RegExp(`(?<![a-z0-9])(?:${TECHNICAL_SKILL_RAW_SOURCE})(?![a-z0-9])`, "g");

/** Whether a normalized token is one of the reviewed technical-skill canonical tokens. */
export function isTechnicalSkillTerm(token: string): boolean {
  return TECHNICAL_SKILL_CANONICALS.has(token);
}

/** The reviewed raw spellings of a technical skill for bounded title LIKE patterns (any other term is itself). */
export function technicalSkillLikeSpellings(term: string): readonly string[] {
  return TECHNICAL_SKILL_BY_CANONICAL.get(term)?.spellings ?? [term];
}

/** One bound REGEXP pattern per skill family that rewrites raw title text to its canonical token. */
export function technicalSkillSqlReplacements(alnum: string): ReadonlyArray<{ pattern: string; replacement: string }> {
  return TECHNICAL_SKILL_FAMILIES.map(family => ({
    pattern: `(?<![${alnum}])(?:${family.source(alnum)})(?![${alnum}])`,
    replacement: family.canonical,
  }));
}

const foldTitleLetters = (value: string): string =>
  value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

function canonicalTechnicalSkill(spelling: string): string {
  const lower = spelling.toLowerCase();
  return TECHNICAL_SKILL_FAMILIES.find(family => family.exact.test(lower))?.canonical ?? lower;
}

/**
 * Normalized title words, with every reviewed technical-skill spelling read as its canonical token before
 * punctuation is stripped ("C++" -> "cplusplus", "C#" -> "csharp", ".NET" -> "dotnet", "Node.js" -> "nodejs").
 * Every other word is read exactly as normalizeTitleText reads it.
 */
export function tokenizeJobTitleWords(value: string): string[] {
  const folded = foldTitleLetters(value).replace(TECHNICAL_SKILL_RAW_PATTERN, match => canonicalTechnicalSkill(match));
  return folded.replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter(Boolean);
}

/** Whether the typed search contains a reviewed technical-skill term. */
export function queryHasTechnicalSkill(rawQuery: string): boolean {
  return tokenizeJobTitleWords(rawQuery).some(isTechnicalSkillTerm);
}

/**
 * SEARCH-role-at-company (D-790): "engineer at stripe", "software engineer at google" — a standalone
 * connector "at" between a role word and a company name is a separator, not a required term. Only a
 * whitespace-separated "at" token is removed, only when a role word sits before it and a word after it;
 * "AT&T" stays one token, "jobs at stripe"/"careers at stripe" (no role word) and every query without
 * "at" are unchanged.
 * SEARCH-for-connector-query (D-964): the connector "for" is read the same way, including a leading
 * "for" ("for software engineer", "for stripe"); whole words such as "Forbes" and a bare "for" stay.
 */
export function stripRoleAtConnector(rawQuery: string): string {
  const tokens = rawQuery.trim().split(/\s+/).filter(Boolean);
  if (tokens.length < 2) return rawQuery;
  const isConnector = (token: string) => token.toLowerCase() === "at" || token.toLowerCase() === "for";
  if (!tokens.some(isConnector)) return rawQuery;
  let connectorTokens = tokens;
  let removed = false;
  while (connectorTokens.length > 1 && connectorTokens[0]?.toLowerCase() === "for") {
    connectorTokens = connectorTokens.slice(1);
    removed = true;
  }
  const kept: string[] = [];
  for (let index = 0; index < connectorTokens.length; index += 1) {
    const token = connectorTokens[index]!;
    if (isConnector(token) && index > 0 && index < connectorTokens.length - 1) {
      const before = connectorTokens.slice(0, index).filter(word => !isConnector(word));
      const after = connectorTokens.slice(index + 1).filter(word => !isConnector(word));
      if (before.length > 0 && after.length > 0 && queryHasJobTitleWords(before.join(" "))) {
        removed = true;
        continue;
      }
    }
    kept.push(token);
  }
  return removed ? kept.join(" ") : rawQuery;
}

/** The query with its reviewed technical-skill spellings removed, leaving any company words typed beside them. */
export function stripTechnicalSkillTerms(rawQuery: string): string {
  return foldTitleLetters(rawQuery).replace(TECHNICAL_SKILL_RAW_PATTERN, " ").replace(/\s+/g, " ").trim();
}

/** Role/title words used to prevent loose worldwide discovery hits (e.g. "SOFEL" or "Salesforce") from turning a title query into `company-name`. */
export const JOB_TITLE_VOCABULARY: ReadonlySet<string> = new Set([
  "engineer", "engineering", "developer", "dev", "software", "sde", "swe",
  "frontend", "backend", "fullstack", "product", "project", "manager", "mgr", "pm",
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
  "cplusplus", "csharp", "dotnet", "nodejs", "nextjs", "reactjs", "vuejs",
]);

/** SEARCH-role-typos: the reviewed role words indexed by the D-498 typo matcher (one edit for 4-6 characters, two for 7+). */
const ROLE_TYPO_INDEX = buildCompanyTypoIndex(Array.from(JOB_TITLE_VOCABULARY, word => ({ value: word, names: [word] })));

/**
 * SEARCH-role-typos: the reviewed role word a typed token clearly misspells, or null. Only a whole
 * token within the D-498 edit budget (none under 4 characters, 1 for 4-6, 2 for 7+) that is a clear
 * unique match to JOB_TITLE_VOCABULARY is corrected; an exact vocabulary word, a technical skill
 * term, a short token or an ambiguous typo is left alone. Never invents a role.
 */
export function correctedRoleWord(token: string): string | null {
  const folded = foldTitleLetters(token).replace(/[^a-z0-9]+/g, "");
  if (!folded || JOB_TITLE_VOCABULARY.has(folded) || isTechnicalSkillTerm(folded)) return null;
  if (companyTypoBudget(folded.length) < 0) return null;
  return ROLE_TYPO_INDEX.lookup(folded).corrected;
}

/**
 * SEARCH-role-typos: the query with each clearly misspelled role word replaced by its reviewed
 * vocabulary word, preserving every other word and the typed order; null when nothing is corrected.
 * A token that is already an exact vocabulary word or a technical skill term is never changed, and
 * the caller (which has the directory) decides whether the query names a real company.
 */
export function correctedRoleTypoQuery(rawQuery: string): string | null {
  const tokens = rawQuery.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return null;
  let changed = false;
  const corrected = tokens.map(token => {
    const word = correctedRoleWord(token);
    if (!word) return token;
    changed = true;
    return word;
  });
  return changed ? corrected.join(" ") : null;
}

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
    } else if (term === a && isSynonymStem(term)) {
      // A stem word names its compound role either way: "dev" also finds "DevOps" and "Dev Ops".
      variants.add(joined);
      variants.add(`${a} ${b}`);
      variants.add(`${a}-${b}`);
    }
  }
  return Array.from(variants);
}

/** A term this short, or a number, is an abbreviation or a level: it matches a whole word only. */
const isShortTerm = (token: string): boolean => token.length <= 2 || /^\d+$/.test(token);
/** Whether an alternative must end where a title word ends: every multi-word alternative, every short term, every synonym stem and every technical skill. */
const endsAtWordEnd = (canonicalTokens: readonly string[]): boolean =>
  canonicalTokens.length > 1 || isShortTerm(canonicalTokens[0] ?? "") || isSynonymStem(canonicalTokens[0] ?? "") || isTechnicalSkillTerm(canonicalTokens[0] ?? "");
const canonicalTokensOf = (text: string): string[] => foldCompoundsToCanonical(tokenizeJobTitleWords(text));

/** Whether a reviewed alternative reads as a whole title word (the database's boolean query uses the same reading). */
export function jobTitleTermRequiresWordEnd(alternative: string): boolean {
  return endsAtWordEnd(canonicalTokensOf(alternative));
}

const COMPOUND_BY_JOINED: ReadonlyMap<string, readonly [string, string]> = new Map(COMPOUND_PAIRS.map(([a, b, joined]) => [joined, [a, b] as const]));
/** Accented forms a stored title may use for a typed plain letter ("developpeur" finds "Développeur"). */
const ACCENTED: Readonly<Record<string, string>> = { a: "àáâãäå", c: "ç", e: "èéêë", i: "ìíîï", n: "ñ", o: "òóôõöø", u: "ùúûü", y: "ýÿ" };
const letterPattern = (text: string): string => Array.from(text, letter => (ACCENTED[letter] ? `[${letter}${ACCENTED[letter]}]` : letter)).join("");

/**
 * One alternative as a regular-expression source for a stored title, reading it exactly as findTermPosition reads
 * the folded title: it starts where a word starts; a compound may be written solid, spaced or hyphenated; its
 * words follow one another; and a short term or a multi-word alternative (or any term when `whole`) ends where a
 * word ends. `alnum` is the inside of a character class meaning "a letter or digit": "[:alnum:]" for MySQL's ICU
 * engine, "a-z0-9" for JavaScript on normalized text. Built only from the alternative's own letters and digits,
 * so nothing a person types can add syntax. Null for an alternative with no letter or digit.
 */
export function jobTitleTermPattern(alternative: string, alnum: string, whole = false): string | null {
  const tokens = canonicalTokensOf(alternative);
  if (tokens.length === 0) return null;
  const body = tokens.map(token => {
    if (isTechnicalSkillTerm(token)) return `(?:${TECHNICAL_SKILL_BY_CANONICAL.get(token)!.source(alnum)})`;
    const parts = COMPOUND_BY_JOINED.get(token);
    return parts ? `${letterPattern(parts[0])}[^${alnum}]*${letterPattern(parts[1])}` : letterPattern(token);
  }).join(`[^${alnum}]+`);
  return `(?<![${alnum}])${body}${whole || endsAtWordEnd(tokens) ? `(?![${alnum}])` : ""}`;
}

/** One AND-group of a search: the typed word(s) it came from, and every way a title may say it. */
export type JobTitleTermGroup = { typed: string[]; alternatives: string[] };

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
  const words = foldCompoundsToCanonical(tokenizeJobTitleWords(stripRoleAtConnector(rawQuery)));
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
  return collapsedPlan(rawQuery)?.map(group => group.alternatives) ?? null;
}

/** buildPhraseCollapsedGroups with the typed words of each group kept beside its alternatives. */
function collapsedPlan(rawQuery: string): JobTitleTermGroup[] | null {
  const words = foldCompoundsToCanonical(tokenizeJobTitleWords(stripRoleAtConnector(rawQuery)));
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
  const groups: JobTitleTermGroup[] = [];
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
      groups.push({ typed: [...matched.tokens], alternatives: Array.from(alts) });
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
      groups.push({ typed: [word], alternatives: Array.from(alts) });
      index += 1;
    }
  }
  return usedPhrase ? groups : null;
}

/**
 * The readings of a search, each an AND of groups: every typed word on its own, and, when the search holds a
 * listed multi-word term ("product manager"), that term as one group. A title matches when any reading does.
 */
export function buildJobTitleTermPlans(rawQuery: string): JobTitleTermGroup[][] {
  const query = stripRoleAtConnector(rawQuery);
  const words = canonicalTokensOf(query);
  const byWord = buildJobTitleTermGroups(query).map((alternatives, index) => ({ typed: [words[index] ?? ""], alternatives }));
  const collapsed = collapsedPlan(query);
  return [...(byWord.length > 0 ? [byWord] : []), ...(collapsed ? [collapsed] : [])];
}

/**
 * Checks whether a single normalized alternative appears as whole word(s) inside
 * `canonicalTitle` (which has compounds folded so "front-end" / "front end" / "frontend" all match).
 * Returns the start character offset in `canonicalTitle` when matched, or -1.
 */
function findTermPosition(canonicalTitle: string, rawAlternative: string): number {
  const altTokens = canonicalTokensOf(rawAlternative);
  if (altTokens.length === 0) return -1;
  const target = altTokens.join(" ");
  // A term starts where a title word starts: "engineer" finds "engineering" and "test" finds "testing", and
  // never letters inside another word ("test" in "latest", "dev" in "codev"). A term of one or two characters
  // ("sr", "pm", "ai", "ml", "hr", "ba", "qa", "ux", "ui", "ii"), a number, a multi-word alternative and a
  // synonym stem ("dev", "design") also end where a word ends: "dev" is not "Development", "design" is not
  // "Designated". jobTitleTermPattern gives the database the same reading.
  return ` ${canonicalTitle} `.indexOf(endsAtWordEnd(altTokens) ? ` ${target} ` : ` ${target}`);
}

/** A digit, or a letter that has an upper and a lower case (plain and accented Latin, Greek, Cyrillic). */
const isWordCharacter = (character: string): boolean => /[0-9]/.test(character) || character.toLowerCase() !== character.toUpperCase();

/**
 * Where the typed phrase starts in a lowercased title at the start of a word (and, when `wholeEnd`, ends at the
 * end of one); -1 when it only appears inside other words. A script without letter case has no boundary this
 * reader can see, so a search in it keeps the plain whole-phrase match it always had.
 */
function phraseIndex(text: string, phrase: string, wholeEnd: boolean): number {
  for (let at = text.indexOf(phrase); at >= 0; at = text.indexOf(phrase, at + 1)) {
    const before = at === 0 ? "" : text.charAt(at - 1);
    const after = text.charAt(at + phrase.length);
    if (!isWordCharacter(before) && (!wholeEnd || !isWordCharacter(after))) return at;
  }
  return -1;
}

/**
 * Phrases where the query's stem word is written as its longer reviewed synonym: "dev" → "developer" and
 * "devops", "design" → "designer" (so "product design" reads "Product Designer"). Read at the same phrase tier,
 * with the longer synonym's usual word-start matching.
 */
function phraseAliasVariants(typedWords: readonly string[]): string[] {
  const stem = typedWords[typedWords.length - 1];
  if (!stem || !isSynonymStem(stem)) return [];
  const aliases = new Set<string>();
  const addAlias = (candidate: string) => {
    const normalized = normalizeTitleText(candidate);
    if (normalized !== stem && normalized.startsWith(stem) && !normalized.includes(" ")) aliases.add(normalized);
  };
  for (const variant of expandCompoundVariants(stem)) addAlias(variant);
  for (const group of SYNONYM_EQUIVALENCES) {
    if (!group.includes(stem)) continue;
    for (const synonym of group) addAlias(synonym);
  }
  const prefixWords = typedWords.slice(0, -1);
  return Array.from(aliases, alias => [...prefixWords, alias].join(" "));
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
  /** D-500 follow-up: a term the title does not say may be a whole word of this name ("stripe frontend engineer"). */
  companyName?: string,
): number | undefined {
  const rawCompact = rawQuery.trim().toLowerCase().replace(/\s+/g, " ");
  if (!rawCompact) return undefined;

  const titleCompact = title.trim().toLowerCase().replace(/\s+/g, " ");
  if (titleCompact === rawCompact) return 0;
  // The phrase counts where it starts a word, never inside one: "pm" is not in "Development".
  const rawTypedWords = tokenizeJobTitleWords(rawQuery);
  const phraseEndsAtWordEnd = rawTypedWords.length > 0 && endsAtWordEnd([rawTypedWords[rawTypedWords.length - 1]!]);
  const phraseAt = phraseIndex(titleCompact, rawCompact, phraseEndsAtWordEnd);
  if (phraseAt === 0) return 1;
  if (phraseAt > 0) return 2;
  // SEARCH-role-at-company (D-790): the connector "at" between a role and a company is a separator for
  // the term reading; the whole-query phrase above still ranks first when a title literally says it.
  const termQuery = stripRoleAtConnector(rawQuery);
  const typedWords = tokenizeJobTitleWords(termQuery);
  // A stem word's longer reviewed synonym reads as the same phrase ("dev" → "Developer" / "DevOps",
  // "product design" → "Product Designer"), while "dev" no longer matches "Development" or "Device".
  for (const variant of phraseAliasVariants(typedWords)) {
    const aliasAt = phraseIndex(titleCompact, variant, false);
    if (aliasAt === 0) return 1;
    if (aliasAt > 0) return 2;
  }

  const normQueryWords = canonicalTokensOf(termQuery);
  const normTitleWords = canonicalTokensOf(title);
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

  const companyWords = companyName ? new Set(canonicalTokensOf(companyName)) : null;
  const matchGroups = (groups: readonly JobTitleTermGroup[]): number | undefined => {
    const positions: number[] = [];
    for (const group of groups) {
      let bestPos = -1;
      for (const alt of group.alternatives) {
        const pos = findTermPosition(canonicalTitle, alt);
        if (pos >= 0 && (bestPos === -1 || pos < bestPos)) {
          bestPos = pos;
        }
      }
      if (bestPos >= 0) { positions.push(bestPos); continue; }
      // The title does not say this term: it still counts when it is the company's own name, whole words only.
      if (!companyWords || !group.typed.every(word => companyWords.has(word))) return undefined;
    }
    // The order is judged on the terms the title itself says.
    const inOrder = positions.every((pos, idx) => idx === 0 || pos >= positions[idx - 1]!);
    return inOrder ? 3 : 4;
  };

  if (canonicalTitle) {
    for (const plan of buildJobTitleTermPlans(termQuery)) {
      const rank = matchGroups(plan);
      if (rank !== undefined) return rank;
    }
  }

  // A place is read the same way: "us" is the US, never Austin or Brussels; "ba" is not the Bay Area.
  if (locations.some(loc => phraseIndex(loc.trim().toLowerCase().replace(/\s+/g, " "), rawCompact, phraseEndsAtWordEnd) >= 0)) {
    return 5;
  }
  if (canonicalQuery && locations.some(loc => ` ${normalizeTitleText(loc)} `.includes(phraseEndsAtWordEnd ? ` ${canonicalQuery} ` : ` ${canonicalQuery}`))) {
    return 5;
  }

  return undefined;
}

/** True when any token in the query is a job-title or role word (e.g., "software", "engineer", "sales", "developer", "pm"). */
export function queryHasJobTitleWords(rawQuery: string): boolean {
  const words = canonicalTokensOf(rawQuery);
  return words.some(word => JOB_TITLE_VOCABULARY.has(word));
}

/**
 * P0-title-search (D-500): decides whether text search is `"company-name"` or `"job-title"`.
 * - A directory company match counts as `"company-name"` only when the query has no job-title
 *   words, or when the directory match is an exact name/alias match (D-802).
 * - A worldwide (discovered) name counts as `"company-name"` ONLY when its normalized name
 *   equals the query, OR starts with the query AND the query has no job-title words.
 *   So `"software engineer"` (Wikidata `"SOFEL"`) and `"sales"` (`"Salesforce"`) stay `"job-title"`,
 *   while `"Stripe"`, `"Razorpay"` or `"Zeta"` remain `"company-name"`.
 * `exactDirectoryMatchesCount` is the number of directory matches whose name or alias equals the
 * query. A prefix/contains directory suggestion ("Salesloft" for "sales") is not exact and leaves
 * a job-title-word query as `"job-title"`.
 */
export function classifyTextSearchKind(
  query: string,
  directoryMatchesCount: number,
  discovered: readonly Pick<DiscoveredCompany, "name">[],
  exactDirectoryMatchesCount = 0,
): "company-name" | "job-title" {
  const hasTitleWords = queryHasJobTitleWords(query);
  if (directoryMatchesCount > 0 && (!hasTitleWords || exactDirectoryMatchesCount > 0)) return "company-name";
  const qNorm = normalizeComparableCompanyName(query);
  if (!qNorm) return "job-title";

  const countsAsCompany = discovered.some(candidate => {
    const cNorm = normalizeComparableCompanyName(candidate.name);
    if (!cNorm) return false;
    if (cNorm === qNorm) return true;
    if (!hasTitleWords && cNorm.startsWith(qNorm)) return true;
    return false;
  });

  return countsAsCompany ? "company-name" : "job-title";
}
