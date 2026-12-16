// JOBS-search-scale (D-501, packet docs/plans/JOBS-global-search.md section 4.4):
// the P0-title-search tokens and synonyms as a MySQL InnoDB boolean-mode
// FULLTEXT query over catalogJobs.title, with LIKE as the fallback for the
// queries the full-text minimum word length (innodb_ft_min_token_size, 3)
// drops. Pure: no I/O, no database call.
import { buildJobTitleTermPlans, normalizeTitleText } from "../shared/jobTitleTerms";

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
    // A long word matches from its start, as the P0-title-search reading does ("engineer" finds "Engineering").
    return isFulltextIndexedToken(tokens[0]!) ? `${tokens[0]}*` : null;
  }
  // A multi-word alternative is an exact adjacent phrase; it is only usable when every word is indexed.
  return tokens.every(isFulltextIndexedToken) ? `"${tokens.join(" ")}"` : null;
}

export type TitleFulltextPlan =
  | { mode: "fulltext"; booleanQuery: string; phraseQuery: string | null }
  | { mode: "like" };

/** The normalized typed words; a query holding a word shorter than the minimum token size falls back to LIKE. */
export function titleQueryFallsBackToLike(rawQuery: string): boolean {
  const tokens = normalizeTitleText(rawQuery).split(" ").filter(Boolean);
  return tokens.length === 0 || tokens.some(token => token.length < INNODB_FULLTEXT_MIN_TOKEN_SIZE);
}

/**
 * The title search plan for a query:
 * - `fulltext`: a boolean-mode MATCH query over the P0-title-search AND-of-OR groups and synonyms, plus the
 *   phrase query for phrase-first relevance ordering;
 * - `like`: fallback when every group is dropped by the minimum word length/stopwords (short words such as
 *   "pm", "ai", "sr" are not indexed), so the existing LIKE match keeps working.
 * Unindexed groups (a stopword like "of" in "head of engineering") are left to the JS ranking that reads the
 * returned candidates; the indexed groups still drive the FULLTEXT index.
 */
export function buildTitleFulltext(rawQuery: string): TitleFulltextPlan {
  if (titleQueryFallsBackToLike(rawQuery)) return { mode: "like" };
  const expressions: string[] = [];
  for (const plan of buildJobTitleTermPlans(rawQuery)) {
    const groups: string[] = [];
    for (const group of plan) {
      const terms = Array.from(new Set(group.alternatives.map(booleanTerm).filter((term): term is string => term !== null)));
      if (terms.length === 0) continue;
      groups.push(`+(${terms.join(" ")})`);
    }
    if (groups.length > 0) expressions.push(`(${groups.join(" ")})`);
  }
  if (expressions.length === 0) return { mode: "like" };
  const phraseTokens = normalizeTitleText(rawQuery).split(" ").filter(Boolean);
  const phraseQuery = phraseTokens.every(isFulltextIndexedToken) ? `"${phraseTokens.join(" ")}"` : null;
  return { mode: "fulltext", booleanQuery: expressions.join(" "), phraseQuery };
}
