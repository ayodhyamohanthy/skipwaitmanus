// D-1026: one quiet line above a search answer that resolved a shorthand. Split from
// UniversalSearchResults.tsx so /explore's typeahead can show it without pulling the results
// components and the job-posting place tables into the route graph (PERF-phone-budget-2500-next).
import type { UniversalSearchState } from "./universalSearch";

/**
 * D-1026: one quiet line above a search answer that resolved a shorthand. It is a caption, not a correction:
 * no action, no explanation, no exclamation, and the same shape in the results and the typeahead.
 */
export function AliasCaption({ aliasFor, className = "" }: { aliasFor?: UniversalSearchState["aliasFor"]; className?: string }) {
  if (!aliasFor) return null;
  return <p data-testid="alias-caption" className={`text-g-meta text-g-ink-2 ${className}`.trim()}>Showing {aliasFor.name} for {aliasFor.query}.</p>;
}
