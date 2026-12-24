import type { SearchJobHit } from "@shared/search";
import type { UniversalSearchState } from "./universalSearch";
import { namedCompany } from "./UniversalSearchResults";

type SearchCommit =
  | { kind: "title-results" }
  | { kind: "job"; job: SearchJobHit }
  | { kind: "link"; slug: string; url: string }
  | { kind: "company"; slug: string };

/** The default Search/Enter action. An explicitly highlighted option is handled by the combobox. */
export function searchCommit(search: UniversalSearchState): SearchCommit | null {
  if (search.status !== "ready") return null;
  // A posting's company is also a suggestion. Opening it alone would lose the chosen job.
  if (search.kind === "job-link" && search.jobs[0]) return { kind: "job", job: search.jobs[0] };
  if (search.jobLink?.companySlug) return { kind: "link", slug: search.jobLink.companySlug, url: search.jobLink.url };

  // D-802 / SPEC-first-ask A: "sales" goes to the matching roles, never Salesloft or the first hit.
  if (search.kind === "job-title") return search.jobs.length > 0 ? { kind: "title-results" } : null;

  const named = namedCompany(search);
  if (named) return named.slug ? { kind: "company", slug: named.slug } : null;
  const suggestion = search.suggestions[0];
  if (suggestion) {
    return search.kind === "job-link"
      ? { kind: "link", slug: suggestion.slug, url: search.query }
      : { kind: "company", slug: suggestion.slug };
  }
  return search.jobs[0] ? { kind: "job", job: search.jobs[0] } : null;
}
