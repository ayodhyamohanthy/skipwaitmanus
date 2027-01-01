// FIRSTVISIT-location-facets (packet §2.18): one location filter option per place, counted the way the
// location filter itself matches (`JobPlaceResolver.matcher`), so an option's count is what choosing it shows.
import { foldPlaceText, type JobPlaceOption, type JobPlaceResolver } from "./jobPlaces";

/** Jobs that share one stored location list and work mode, with how many there are. */
export interface JobPlaceFacetEntry {
  readonly locations: readonly string[];
  readonly workMode: string;
  readonly count: number;
}

/** The longest facet key every jobs response accepts (`shared/jobsResults.ts`). */
export const JOB_PLACE_FACET_LABEL_MAX = 120;

type IndexedEntry = { readonly remote: boolean; readonly locations: readonly string[]; readonly count: number };

function push(index: Map<number | string, number[]>, key: number | string, value: number) {
  const list = index.get(key);
  if (list) { if (list.at(-1) !== value) list.push(value); } else index.set(key, [value]);
}

export function jobPlaceFacets(entries: readonly JobPlaceFacetEntry[], resolver: JobPlaceResolver): Record<string, number> {
  const indexed: IndexedEntry[] = [];
  const byPlace = new Map<number | string, number[]>();
  const byWord = new Map<number | string, number[]>();
  const options = new Map<string, JobPlaceOption>();
  for (const entry of entries) {
    if (entry.count <= 0) continue;
    const at = indexed.length;
    const resolved = resolver.resolve(entry.locations, entry.workMode);
    const haystacks = entry.locations.map(location => ` ${foldPlaceText(location)} `);
    indexed.push({ remote: resolved.remote, locations: entry.locations, count: entry.count });
    for (const id of resolved.placeIds) push(byPlace, id, at);
    for (const word of Array.from(new Set(haystacks.flatMap(haystack => haystack.split(" ")).filter(Boolean)))) push(byWord, word, at);
    for (const location of entry.locations) {
      // D-1036: a bare code with two meanings is offered as both labelled places, never as one unlabelled option.
      for (const option of resolver.options?.(location) ?? [resolver.option(location)]) {
        if (option && option.label.length <= JOB_PLACE_FACET_LABEL_MAX && !options.has(option.label)) options.set(option.label, option);
      }
    }
  }
  // A shared name ("Dublin") already finds every city of that name, so those cities are not offered again.
  const sharedNames = new Set(Array.from(options.values()).filter(option => option.kind === "name").map(option => option.name));
  const offered = Array.from(options.values()).filter(option => !(option.kind === "place" && option.city && sharedNames.has(option.name)));

  const counts: [string, number][] = [];
  for (const option of offered) {
    const query = resolver.compile(option.label);
    const hits = new Set<number>();
    if (query.remoteOnly) indexed.forEach((entry, at) => { if (entry.remote) hits.add(at); });
    else {
      for (const id of query.placeIds) for (const at of byPlace.get(id) ?? []) hits.add(at);
      for (const term of [...query.rawTerms, ...query.bareNameTerms]) {
        // Every match contains each of the term's words; read the rarest word's jobs only, then ask the filter's
        // own text rule (JOBS-place-word-inside-name: "york" inside "New York" is not York).
        const postings = term.split(" ").map(word => byWord.get(word) ?? []);
        const rarest = postings.reduce((best, list) => list.length < best.length ? list : best);
        for (const at of rarest) {
          if (hits.has(at)) continue;
          const entryLocations = indexed[at]?.locations ?? [];
          if (entryLocations.some((location, index) => resolver.textMatches(query, location, entryLocations.filter((_, other) => other !== index)))) hits.add(at);
        }
      }
      if (query.requireRemote) for (const at of Array.from(hits)) if (!indexed[at]?.remote) hits.delete(at);
    }
    let total = 0;
    for (const at of Array.from(hits)) total += indexed[at]?.count ?? 0;
    if (total > 0) counts.push([option.label, total]);
  }
  counts.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return Object.fromEntries(counts);
}
