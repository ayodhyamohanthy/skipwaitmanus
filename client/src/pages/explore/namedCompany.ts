// SEARCH-company-first-jobs (D-426, D-360 (3)): the company a query names exactly. Split from
// UniversalSearchResults.tsx so searchCommit.ts (and /explore's first paint) do not pull the results
// components and the job-posting place tables into the route graph (PERF-phone-budget-2500-next).
import type { UniversalSearchState } from "./universalSearch";

/** Case, accent and punctuation folded, so "Stripe " and "stripe" name the same company. */
export const fold = (value: string) => value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/**
 * SEARCH-company-first-jobs (D-426, D-360 (3)): the company the query names, when it names one exactly: a directory
 * suggestion (whose own jobs carry its slug) or a worldwide candidate (no catalog jobs of its own). Null for a title
 * or keyword search, which keeps the one plain list.
 */
export function namedCompany(state: Pick<UniversalSearchState, "query" | "suggestions" | "discovered" | "kind">): { name: string; slug: string | null } | null {
  // D-768: a pasted company website resolves one directory company; name it like a typed company name.
  if (state.kind === "company-website" && state.suggestions.length === 1) {
    const resolved = state.suggestions[0]!;
    return { name: resolved.name, slug: resolved.slug };
  }
  const q = fold(state.query);
  if (!q) return null;
  const listed = state.suggestions.find(company => fold(company.name) === q || fold(company.slug) === q);
  if (listed) return { name: listed.name, slug: listed.slug };
  const worldwide = state.discovered.find(company => fold(company.name) === q);
  return worldwide ? { name: worldwide.name, slug: null } : null;
}
