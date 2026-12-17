// SEARCH-company-typos (D-498): the one line above the company results when the server forgave a typo.
// A clear correction says which company the results are for and undoes it with one tap ("Search instead for …",
// the typed words exactly); an unclear one offers up to three companies as links. Never a silent correction.
// Analytics carry no query text: counts of corrections shown, declined, suggestions shown and picked.
import { Fragment, useEffect, useRef } from "react";
import { Link } from "wouter";
import type { CompanyTypoSuggestion } from "@shared/companyTypos";
import { trackClarityEvent } from "@/lib/clarity";

// The lines flow as plain text (no flex gap), so punctuation sits right after the name; each link keeps a 44 px target.
const TEXT_LINK = "inline-flex min-h-11 items-center text-g-ink underline decoration-g-control-edge underline-offset-[3px] hover:decoration-g-ink";

export function SearchCorrection({ query, correctedQuery, didYouMean, onSearchInstead }: {
  query: string;
  correctedQuery: string | null;
  didYouMean: readonly CompanyTypoSuggestion[];
  onSearchInstead(): void;
}) {
  const kind = correctedQuery ? "corrected" : didYouMean.length > 0 ? "suggested" : null;
  const counted = useRef<string | null>(null);
  useEffect(() => {
    if (!kind) return;
    const key = `${kind}:${query}`;
    if (counted.current === key) return;
    counted.current = key;
    trackClarityEvent(`journey_company_typo_${kind}`);
  }, [kind, query]);

  if (correctedQuery) {
    return (
      <p role="status" data-testid="company-search-corrected" className="mt-3 text-g-meta text-g-ink-2">
        Showing results for <strong className="font-semibold text-g-ink">{correctedQuery}</strong>.{" "}
        <button type="button" onClick={() => { trackClarityEvent("journey_company_typo_declined"); onSearchInstead(); }} className={TEXT_LINK}>
          Search instead for “{query}”
        </button>
      </p>
    );
  }
  if (didYouMean.length === 0) return null;
  return (
    <p role="status" data-testid="company-search-did-you-mean" className="mt-3 text-g-meta text-g-ink-2">
      Did you mean:{" "}
      {didYouMean.map((company, index) => (
        <Fragment key={company.slug}>
          {index > 0 ? " · " : null}
          <Link href={`/explore/${company.slug}`} onClick={() => trackClarityEvent("journey_company_typo_picked")} className={TEXT_LINK}>{company.name}</Link>
        </Fragment>
      ))}
      ?
    </p>
  );
}
