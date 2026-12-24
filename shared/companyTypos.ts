// SEARCH-company-typos (D-498): forgive a clear company-name typo without inventing a company.
// A pure matcher over the directory's own names and aliases, run only when the existing prefix, alias and
// contains match finds nothing (server/companySearch.ts), so an exact or real match always wins.
// Names and queries arrive already normalised (normalizeCompanyName); spaces are ignored here, so joined
// and split words ("goneutrinos", "pay pal") match. Distance is optimal string alignment (Damerau):
// a substitution, insertion, deletion or one swapped neighbour pair each cost one edit.

import { z } from "zod";

/** No correction for fewer typed characters (spaces ignored). */
export const COMPANY_TYPO_MIN_LENGTH = 4;
/** A typed prefix with a typo ("accentur" for Accenture) counts from this many characters. */
export const COMPANY_TYPO_PREFIX_MIN_LENGTH = 5;
/** At most this many "Did you mean" names. */
export const COMPANY_TYPO_SUGGESTION_LIMIT = 3;

/** One "Did you mean" company: enough to name it and open its page. */
export const companyTypoSuggestionSchema = z.strictObject({ slug: z.string().min(1).max(48), name: z.string().min(1).max(160) });
export type CompanyTypoSuggestion = z.infer<typeof companyTypoSuggestionSchema>;
/**
 * The additive answer fields: `correctedQuery` is the company name the results are for when one company was
 * clearly meant; otherwise `suggestions` names up to three. Never both; both absent when nothing is close.
 */
export const companyTypoFields = {
  correctedQuery: z.string().min(1).max(160).optional(),
  suggestions: z.array(companyTypoSuggestionSchema).min(1).max(COMPANY_TYPO_SUGGESTION_LIMIT).optional(),
};

/** Edits a typed length allows: none under 4 characters, 1 for 4 to 6, 2 for 7 or more. */
export function companyTypoBudget(length: number): number {
  if (length < COMPANY_TYPO_MIN_LENGTH) return -1;
  return length <= 6 ? 1 : 2;
}

/**
 * Distance from `query` to the whole `name` (`full`) and to its closest prefix (`prefix`), banded to `budget`:
 * anything over the budget is reported as budget + 1, and an unrelated name stops after a few rows.
 */
export function typoAlignment(query: string, name: string, budget: number): { full: number; prefix: number } {
  const m = query.length;
  const n = name.length;
  const over = budget + 1;
  const width = Math.min(n, m + budget);
  // Three rolling rows, reused across calls: a lookup scores thousands of names.
  if (rows[0].length < width + 1) rows = [0, 1, 2].map(() => new Int32Array(width + 1)) as [Int32Array, Int32Array, Int32Array];
  let [before, previous, row] = rows;
  for (let j = 0; j <= width; j++) previous[j] = Math.min(j, over);
  let previousMin = 0;
  for (let i = 1; i <= m; i++) {
    row.fill(over, 0, width + 1);
    row[0] = Math.min(i, over);
    let rowMin = row[0];
    const last = Math.min(width, i + budget);
    for (let j = Math.max(1, i - budget); j <= last; j++) {
      const cost = query.charCodeAt(i - 1) === name.charCodeAt(j - 1) ? 0 : 1;
      let value = Math.min(previous[j - 1] + cost, previous[j] + 1, row[j - 1] + 1);
      if (i > 1 && j > 1 && query.charCodeAt(i - 1) === name.charCodeAt(j - 2) && query.charCodeAt(i - 2) === name.charCodeAt(j - 1)) value = Math.min(value, before[j - 2] + 1);
      row[j] = value < over ? value : over;
      if (row[j] < rowMin) rowMin = row[j];
    }
    // A cell reads only the two rows above it, so when both are over budget every later cell is too.
    if (rowMin >= over && previousMin >= over) return { full: over, prefix: over };
    [before, previous, row] = [previous, row, before];
    previousMin = rowMin;
  }
  const full = Math.abs(n - m) <= budget ? previous[n] : over;
  let prefix = over;
  for (let j = Math.max(0, m - budget); j <= width; j++) prefix = Math.min(prefix, previous[j]);
  return { full, prefix };
}
let rows: [Int32Array, Int32Array, Int32Array] = [new Int32Array(32), new Int32Array(32), new Int32Array(32)];

/** One directory company: the value to return and its normalised name and other names. */
export type CompanyTypoEntry<T> = { readonly value: T; readonly names: readonly string[] };
/** `corrected` when one candidate is clearly best; otherwise up to three `suggestions`, best first. */
export type CompanyTypoResult<T> = { corrected: T | null; suggestions: T[] };
export type CompanyTypoIndex<T> = { lookup(normalizedQuery: string): CompanyTypoResult<T> };

const compact = (value: string) => value.replace(/\s+/g, "");
/** One bit per letter or digit class, so a name missing more distinct characters than the budget is skipped unread. */
function characterMask(value: string): number {
  let mask = 0;
  for (const character of value) {
    const code = character.charCodeAt(0);
    if (code >= 97 && code <= 122) mask |= 1 << (code - 97);
    else if (code >= 48 && code <= 57) mask |= 1 << 26;
    else mask |= 1 << 27;
  }
  return mask;
}
function bitCount(value: number): number {
  let count = 0;
  for (let rest = value; rest !== 0; rest &= rest - 1) count++;
  return count;
}

/** Built once per directory read; a lookup scores only names whose length and characters could be close. */
export function buildCompanyTypoIndex<T>(entries: readonly CompanyTypoEntry<T>[]): CompanyTypoIndex<T> {
  const names = entries.flatMap((entry, position) => Array.from(new Set(entry.names.map(compact).filter(Boolean)))
    .map(text => ({ text, mask: characterMask(text), position })));
  return {
    lookup(normalizedQuery) {
      const query = compact(normalizedQuery);
      const budget = companyTypoBudget(query.length);
      if (budget < 0) return { corrected: null, suggestions: [] };
      const prefixAllowed = query.length >= COMPANY_TYPO_PREFIX_MIN_LENGTH;
      const queryMask = characterMask(query);
      const best = new Map<number, { score: number; prefixOnly: boolean; text: string }>();
      for (const name of names) {
        if (name.text.length < query.length - budget) continue;
        if (!prefixAllowed && name.text.length > query.length + budget) continue;
        if (bitCount(queryMask & ~name.mask) > budget) continue;
        const { full, prefix } = typoAlignment(query, name.text, budget);
        const score = prefixAllowed ? Math.min(full, prefix) : full;
        if (score > budget) continue;
        const found = { score, prefixOnly: full > score, text: name.text };
        const held = best.get(name.position);
        if (!held || found.score < held.score || (found.score === held.score && held.prefixOnly && !found.prefixOnly)) best.set(name.position, found);
      }
      // Fewest edits first, a whole-name match before a prefix one, then directory order.
      const ranked = Array.from(best, ([position, found]) => ({ position, ...found }))
        .sort((a, b) => a.score - b.score || Number(a.prefixOnly) - Number(b.prefixOnly) || a.position - b.position);
      if (ranked.length === 0) return { corrected: null, suggestions: [] };
      const [first, ...others] = ranked;
      // Clear: every other candidate is at least one edit further, or is only a longer name that starts with the
      // whole name matched ("infosis": Infosys BPM after Infosys), which the corrected search lists anyway.
      const clear = others.every(other => other.score > first.score || (!first.prefixOnly && other.prefixOnly && other.text.startsWith(first.text)));
      if (clear) return { corrected: entries[first.position].value, suggestions: [] };
      return { corrected: null, suggestions: ranked.slice(0, COMPANY_TYPO_SUGGESTION_LIMIT).map(hit => entries[hit.position].value) };
    },
  };
}
