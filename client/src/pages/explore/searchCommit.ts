import type { SearchJobHit } from "@shared/search";
import type { UniversalSearchState } from "./universalSearch";
import { namedCompany } from "./UniversalSearchResults";

type SearchCommit =
  | { kind: "job"; job: SearchJobHit }
  | { kind: "link"; slug: string; url: string }
  | { kind: "company"; slug: string };

/** The default Search/Enter action. An explicitly highlighted option is handled by the combobox. */
export function searchCommit(search: UniversalSearchState): SearchCommit | null {
  if (search.status !== "ready") return null;
  // A posting's company is also a suggestion. Opening it alone would lose the chosen job.
  if (search.kind === "job-link" && search.jobs[0]) return { kind: "job", job: search.jobs[0] };
  if (search.jobLink?.companySlug) return { kind: "link", slug: search.jobLink.companySlug, url: search.jobLink.url };

  // D-426/D-802: exact companies win, but a title like "sales" must not open Salesloft.
  const named = namedCompany(search);
  if (named) return named.slug ? { kind: "company", slug: named.slug } : null;
  const suggestion = search.suggestions[0];
  if (suggestion && search.kind !== "job-title") {
    return search.kind === "job-link"
      ? { kind: "link", slug: suggestion.slug, url: search.query }
      : { kind: "company", slug: suggestion.slug };
  }
  return search.jobs[0] ? { kind: "job", job: search.jobs[0] } : null;
}
