import type { SearchResult } from "@/lib/apiTypes";

/** True when the answer holds no job and no company at all. */
export function hasNoRows(result: SearchResult): boolean {
  return result.jobs.length === 0 && result.companies.length === 0 && result.discovered.length === 0;
}

/** True when the search ran in full and truly found nothing: no rows, and nothing was limited. */
export function foundNothing(result: SearchResult): boolean {
  return hasNoRows(result) && result.catalogState === "ok" && result.discoveryState !== "degraded";
}
