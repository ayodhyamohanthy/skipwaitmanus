// KEYWORD-ask (owner outcome, Dec 23 2026): a keyword search answers with real
// openings, and picking one has to carry that opening into the referral request.
// The catalog row the search answered with is the job identity: its id is the
// stable catalogJobs handle the ask route already resolves (D-174, D-193 §5.8),
// so the request names the job from SkipWait's own catalog instead of depending
// on the posting page being readable by the preview.
import type { CatalogJob } from "@shared/jobCatalog";
import type { SearchJobHit } from "@shared/search";

/**
 * What the composer needs to name a job: the catalog id the quote and the send
 * carry, the title a person reads, and the apply URL that is the same link the
 * result row showed. Deliberately narrower than a `CatalogJob`, because a search
 * hit does not carry a source row, department or level and inventing them would
 * be fake data (D-086, D-087).
 */
export type AskJobSelection = Pick<CatalogJob, "id" | "title" | "applyUrl">
  & Partial<Pick<CatalogJob, "locations" | "rawLocation" | "level">>;

/** The selection for a result row the seeker pressed "Ask for a referral" on. */
export function askJobFromSearchHit(hit: SearchJobHit): AskJobSelection {
  return { id: hit.id, title: hit.title, applyUrl: hit.applyUrl, locations: hit.locations };
}
