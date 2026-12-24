// JOBS-search-scale (D-501, packet docs/plans/JOBS-global-search.md section 4.4):
// the P0-title-search tokens and synonyms as a MySQL InnoDB boolean-mode
// FULLTEXT query over catalogJobs.title, with LIKE as the fallback for the
// queries the full-text minimum word length (innodb_ft_min_token_size, 3)
// drops. Pure: no I/O, no database call.
import { buildJobTitleTermPlans, jobTitleTermRequiresWordEnd, normalizeTitleText, queryHasTechnicalSkill, type JobTitleTermGroup } from "../shared/jobTitleTerms";

export const INNODB_FULLTEXT_MIN_TOKEN_SIZE = 3;

/** MySQL 8 InnoDB's default stopword list (INFORMATION_SCHEMA.INNODB_FT_DEFAULT_STOPWORD). */
export const INNODB_FULLTEXT_STOPWORDS: ReadonlySet<string> = new Set([
  "a", "about", "an", "are", "as", "at", "be", "by", "com", "de", "en", "for", "from",
  "how", "i", "in", "is", "it", "la", "of", "on", "or", "that", "the", "this", "to",
  "und", "was", "what", "when", "where", "who", "will", "with", "www",
]);

/** Whether InnoDB indexes and searches this word at all (minimum token size and stopwords). */
export function isFulltextIndexedToken(token: string): boolean {
  return token.length >= INNODB_FULLTEXT_MIN_TOKEN_SIZE && !INNODB_FULLTEXT_STOPWORDS.has(token);
}

/** One synonym/compound alternative as a boolean-mode term; null when the index cannot hold it. */
function booleanTerm(alternative: string): string | null {
  const tokens = normalizeTitleText(alternative).split(" ").filter(Boolean);
  if (tokens.length === 0) return null;
  if (tokens.length === 1) {
    const token = tokens[0]!;
    // A long word matches from its start, as the P0-title-search reading does ("engineer" finds "Engineering").
    // A short term, number or synonym stem ("dev", "design") is the word itself only: "dev" never matches
    // "Development" or "Device".
    if (!isFulltextIndexedToken(token)) return null;
    return jobTitleTermRequiresWordEnd(alternative) ? token : `${token}*`;
  }
  // A multi-word alternative is an exact adjacent phrase; it is only usable when every word is indexed.
  return tokens.every(isFulltextIndexedToken) ? `"${tokens.join(" ")}"` : null;
}

/** The boolean expression for one AND-group of alternatives, or null when the index holds none of them. */
function booleanGroup(group: readonly string[]): string | null {
  const rawTerms = Array.from(new Set(group
    .map(alternative => booleanTerm(alternative))
    .filter((term): term is string => term !== null)));
  if (rawTerms.length === 0) return null;
  // A shorter prefix covers a longer one ("dev*" matches every word "developer*" matches), so the
  // longer term adds cost and no row. Phrases and whole-word terms are kept as written.
  const prefixes = rawTerms.filter(term => !term.startsWith('"') && term.endsWith("*")).map(term => term.slice(0, -1));
  const terms = rawTerms.filter(term => {
    if (term.startsWith('"') || !term.endsWith("*")) return true;
    const word = term.slice(0, -1);
    return !prefixes.some(other => other !== word && word.startsWith(other));
  });
  // Single-term groups need no parentheses; MySQL's boolean full-text plan is about twice as fast without them.
  return terms.length === 1 ? `+${terms[0]}` : `+(${terms.join(" ")})`;
}

export type TitleFulltextPlan =
  | { mode: "fulltext"; booleanQuery: string; phraseQuery: string | null }
  | { mode: "like" };

/** The normalized typed words; a query holding a word the full-text index drops falls back to LIKE. */
export function titleQueryFallsBackToLike(rawQuery: string): boolean {
  // SEARCH-tech-skill-queries (D-775): the full-text tokenizer drops or shortens "+", "#", "." and "js",
  // so C++/C#/.NET/Node.js-style terms keep the exact bounded title-only LIKE reading instead.
  if (queryHasTechnicalSkill(rawQuery)) return true;
  const tokens = normalizeTitleText(rawQuery).split(" ").filter(Boolean);
  return tokens.length === 0 || tokens.some(token => !isFulltextIndexedToken(token));
}

/**
 * The title search plan for a query:
 * - `fulltext`: a boolean-mode MATCH query over the P0-title-search AND-of-OR groups and synonyms, plus the
 *   phrase query for phrase-first relevance ordering;
 * - `like`: fallback when the query holds any word InnoDB's full-text index drops (a word shorter than the
 *   minimum token size or a stopword, such as "pm", "ai", "sr" or "with"), so the existing LIKE match keeps
 *   the exact P0-title-search reading for those queries.
 */
export function buildTitleFulltext(rawQuery: string): TitleFulltextPlan {
  if (titleQueryFallsBackToLike(rawQuery)) return { mode: "like" };
  const plans: string[] = [];
  for (const plan of buildJobTitleTermPlans(rawQuery)) {
    const groups = plan.map(group => booleanGroup(group.alternatives)).filter((group): group is string => group !== null);
    if (groups.length > 0) plans.push(groups.join(" "));
  }
  if (plans.length === 0) return { mode: "like" };
  // A space between parenthesized plans is OR in boolean mode; a single plan needs no outer parentheses.
  const booleanQuery = plans.length === 1 ? plans[0]! : plans.map(plan => `(${plan})`).join(" ");
  const phraseTokens = normalizeTitleText(rawQuery).split(" ").filter(Boolean);
  const phraseQuery = phraseTokens.every(isFulltextIndexedToken) ? `"${phraseTokens.join(" ")}"` : null;
  return { mode: "fulltext", booleanQuery, phraseQuery };
}

/**
 * JOBS-short-role-word-substring (D-961): the reviewed term groups of a LIKE-fallback query (any word
 * shorter than InnoDB's full-text minimum or in its stopword list, such as "hr", "it", "ai" or "sr").
 * The job explorer reads these as whole words with the same reviewed synonyms the one search box uses.
 * Empty for a query the full-text index answers.
 */
export function buildTitleFallbackTerms(rawQuery: string): JobTitleTermGroup[][] {
  return titleQueryFallsBackToLike(rawQuery) ? buildJobTitleTermPlans(rawQuery) : [];
}
