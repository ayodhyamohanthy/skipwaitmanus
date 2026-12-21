import { locationSearchResponseSchema, LOCATION_SEARCH_LIMIT, type LocationSearchResponse, type LocationSuggestion } from "../shared/locationSearch";
import { foldLocation, locationTerms } from "../shared/jobLocation";
import { queryHasJobTitleWords } from "../shared/jobTitleTerms";
import { isBareWorkModePhrase, isRemoteJobsQuery, JOB_SEARCH_QUERY_WORDS, splitCareerStageQuery, splitEmploymentTypeQuery } from "../shared/jobsResults";
import { loadGazetteer, type GazetteerCountry, type GazetteerIndex, type GazetteerMatch, type GazetteerPlace } from "./gazetteer";
import { extraNames, regionPostalCode } from "./jobPlaces";
import { hasLeadingCompanySearchPhrase } from "./companySearch";

const remote: LocationSuggestion = { id: "remote", kind: "remote", label: "Remote" };
const suggestion = ({ place, label }: GazetteerMatch): LocationSuggestion => ({ id: `${place.kind}:${place.id}`, kind: place.kind, label });
const remoteCountry = ({ country }: GazetteerMatch): LocationSuggestion => ({ id: `remote:${country.countryCode}`, kind: "remote", label: `Remote in ${country.name}` });

const scopedCountry = (query: string): string | null => {
  const words = query.trim().split(/\s+/);
  return words.length > 2 && words[0].toLowerCase() === "remote" && words[1].toLowerCase() === "in" ? words.slice(2).join(" ") : null;
};

const foldedTerms = (place: Readonly<GazetteerPlace>): readonly string[] => [place.name, place.asciiName, ...place.aliases].map(foldLocation).filter(Boolean);

type CountryAlias = { readonly place: Readonly<GazetteerCountry>; readonly terms: readonly string[] };
const countryAliasCache = new WeakMap<GazetteerIndex, readonly CountryAlias[]>();
/** D-793: the everyday country names the job place resolver already knows (COUNTRY_NAMES and the "The"-less name). */
function countryAliases(places: GazetteerIndex): readonly CountryAlias[] {
  let rows = countryAliasCache.get(places);
  if (!rows) {
    rows = places.places.flatMap(place => place.kind === "country"
      ? [{ place, terms: extraNames(place).map(foldLocation).filter(Boolean) }]
      : []);
    countryAliasCache.set(places, rows);
  }
  return rows;
}

/** D-804: the everyday country names the job place resolver knows also split as a trailing place. */
function isCountryAlias(places: GazetteerIndex, folded: string): boolean {
  return countryAliases(places).some(({ terms }) => terms.includes(folded));
}

// SEARCH-region-phrase-query (D-958): the multi-word region names the Location filter resolves by raw
// text ("North America", "South America", "Middle East"). A trailing region phrase splits as the whole
// place, so "engineer in north america" keeps "north america" as the location instead of reading
// "america" as the US alias and leaving "in north" in the title query.
const REGION_PHRASES = new Set([
  "north america", "south america", "central america", "latin america", "middle east",
  "southeast asia", "south asia", "east asia", "central asia", "north africa",
  "sub saharan africa", "eastern europe", "western europe", "northern europe", "southern europe",
  "asia pacific",
]);

/** D-833: exact gazetteer name or everyday country name, confirmed as a place the filters resolve. D-897: a shared alias group ("bay area" -> San Francisco) is a known place too. D-967: a space-qualified place ("austin tx", "new york ny", "london uk") resolves through the D-856 rewrite. */
export async function isKnownPlaceName(phrase: string, index?: GazetteerIndex): Promise<boolean> {
  const trimmed = phrase.trim();
  if (!trimmed) return false;
  const places = index ?? await loadGazetteer();
  const folded = foldLocation(trimmed);
  if (!folded) return false;
  return isCountryAlias(places, folded) || locationTerms(folded).length > 1 || places.search(trimmed, { exact: true, limit: 1 }).length > 0
    || (!trimmed.includes(",") && spaceQualifierQueries(places, trimmed).some(rewritten => places.search(rewritten, { exact: true, limit: 1 }).length > 0));
}

/**
 * SEARCH-role-company-place-alias (D-868): true when the folded place is only a gazetteer alias, not the
 * matched place's own name (e.g. "sofi" is an alias of Sofia; "phoenix" is Phoenix's own name). The
 * company-name guard in the search callers uses this so "engineer in phoenix" stays the city.
 */
export async function isPlaceAliasOnly(folded: string, index?: GazetteerIndex): Promise<boolean> {
  const places = index ?? await loadGazetteer();
  const matches = places.search(folded, { exact: true, limit: 5 });
  if (matches.length === 0) return false;
  return matches.every(match => {
    const own = [match.place.name, match.place.asciiName].map(foldLocation).filter(Boolean);
    return !own.includes(folded);
  });
}

/** D-793: the everyday country names also match the typeahead, ranked like the gazetteer's own terms: exact first, then prefix by population. */
function countryAliasMatches(places: GazetteerIndex, query: string): readonly { match: GazetteerMatch; rank: number }[] {
  const folded = foldLocation(query);
  if (!folded || query.includes(",")) return [];
  const rows: { match: GazetteerMatch; rank: number }[] = [];
  for (const { place, terms } of countryAliases(places)) {
    const exact = terms.includes(folded);
    if (!exact && !terms.some(term => term.startsWith(folded))) continue;
    rows.push({ match: { place, country: place, region: null, label: place.name }, rank: exact ? 0 : 1 });
  }
  return rows;
}

/** D-793: a comma qualifier written as an everyday country name ("London, UK", "Seoul, Korea") reads as the
 * country's gazetteer name, so the gazetteer's qualifier check finds the city. */
function withCountryQualifiers(places: GazetteerIndex, query: string): string {
  const parts = query.split(",");
  if (parts.length < 2) return query;
  const aliases = new Map<string, string>();
  for (const { place, terms } of countryAliases(places)) for (const term of terms) if (!aliases.has(term)) aliases.set(term, place.name);
  return [parts[0], ...parts.slice(1).map(part => aliases.get(foldLocation(part)) ?? part)].join(",");
}

type RegionCodeNames = ReadonlyMap<string, readonly string[]>;
const regionCodeCache = new WeakMap<GazetteerIndex, RegionCodeNames>();
/** D-816: the state and province postal codes the job place resolver knows, mapped to their region's gazetteer name. */
function regionNamesByCode(places: GazetteerIndex): RegionCodeNames {
  let rows = regionCodeCache.get(places);
  if (!rows) {
    const map = new Map<string, string[]>();
    for (const place of places.places) {
      if (place.kind !== "region") continue;
      const code = regionPostalCode(place);
      if (!code) continue;
      const key = foldLocation(code);
      const names = map.get(key) ?? [];
      if (!names.includes(place.name)) names.push(place.name);
      map.set(key, names);
    }
    rows = map;
    regionCodeCache.set(places, rows);
  }
  return rows;
}

type UsStateRegions = ReadonlyMap<string, GazetteerPlace>;
const usStateCache = new WeakMap<GazetteerIndex, UsStateRegions>();
/** D-963: the 50 USPS state codes plus DC, mapped to their US region place. */
function usStateRegionsByCode(places: GazetteerIndex): UsStateRegions {
  let rows = usStateCache.get(places);
  if (!rows) {
    const map = new Map<string, GazetteerPlace>();
    for (const place of places.places) {
      if (place.kind !== "region" || place.countryCode !== "US") continue;
      const code = regionPostalCode(place);
      if (code && code.length === 2) map.set(foldLocation(code), place);
    }
    rows = map;
    usStateCache.set(places, rows);
  }
  return rows;
}

/** D-963: a bare two-letter USPS state code ("tx", "TX") names its US region. A connector or a
 * job-title, employment-type, career-stage or common-word place alias is never read as a state code. */
function bareUsStateRegion(places: GazetteerIndex, query: string): GazetteerPlace | null {
  const trimmed = query.trim();
  if (!trimmed || trimmed.includes(",") || /\s/.test(trimmed)) return null;
  const folded = foldLocation(trimmed);
  if (folded.length !== 2 || CONNECTOR_WORDS.has(folded) || isNeverPlaceQualifier(folded)) return null;
  return usStateRegionsByCode(places).get(folded) ?? null;
}

/** D-816: a state or province postal code after a comma ("New York, NY", "San Francisco, CA", "Sydney, NSW")
 * reads as the region's gazetteer name, so the gazetteer's qualifier check finds the city. The original
 * part stays a candidate too, so "Toronto, CA" (Canada's country code) and "ON, CA" keep their meaning. */
function withRegionQualifiers(places: GazetteerIndex, query: string): readonly string[] {
  const parts = query.split(",");
  if (parts.length < 2) return [];
  const names = regionNamesByCode(places);
  const head = parts.slice(0, -2);
  const tail = parts.slice(-2);
  let changed = false;
  const options = tail.map(part => {
    const found = names.get(foldLocation(part));
    if (!found) return [part];
    changed = true;
    return Array.from(new Set([...found, part]));
  });
  if (!changed) return [];
  let queries: string[][] = [[]];
  for (const option of options) queries = queries.flatMap(prefix => option.map(value => [...prefix, value]));
  return queries.slice(0, 16).map(tail => [...head, ...tail].join(",")).filter(candidate => candidate !== query);
}

/** D-856: a job-title, employment-type, career-stage, job-search or common-word place alias is never read
 * as a space-separated qualifier ("part time", "new grad", "social media"). */
function isNeverPlaceQualifier(folded: string): boolean {
  return JOB_SEARCH_WORDS.has(folded) || EMPLOYMENT_TYPE_WORDS.has(folded) || CAREER_STAGE_WORDS.has(folded)
    || COMMON_WORD_PLACE_ALIASES.has(folded) || TITLE_WORDS.has(folded);
}

/** D-856: a space-separated trailing qualifier ("london uk", "austin tx", "new york ny", "sydney nsw",
 * "bengaluru india") rewritten with the same comma-qualifier country/region tables as the typeahead and
 * the splitter ("london,United Kingdom", "austin,Texas"). Empty when the query has a comma, fewer than
 * two words, or the last word is not an everyday country name or a region postal code. */
function spaceQualifierQueries(places: GazetteerIndex, query: string): readonly string[] {
  const trimmed = query.trim();
  if (!trimmed || trimmed.includes(",")) return [];
  const tokens = trimmed.split(/\s+/).filter(Boolean);
  if (tokens.length < 2) return [];
  const qualifier = tokens[tokens.length - 1]!;
  const folded = foldLocation(qualifier);
  if (!folded || isNeverPlaceQualifier(folded)) return [];
  const headTokens = tokens.slice(0, -1);
  const headFirst = foldLocation(headTokens[0] ?? "");
  if (!headFirst || headFirst === "in" || headFirst === "the") return [];
  const countryKnown = countryAliases(places).some(({ terms }) => terms.includes(folded))
    || places.search(qualifier, { exact: true, limit: 1, kinds: ["country"] }).length > 0;
  const regionKnown = regionNamesByCode(places).has(folded)
    || places.search(qualifier, { exact: true, limit: 1, kinds: ["region"] }).length > 0;
  if (!countryKnown && !regionKnown) return [];
  const head = headTokens.join(" ");
  const base = withCountryQualifiers(places, `${head},${qualifier}`);
  const out = new Set<string>([base]);
  for (const rewritten of withRegionQualifiers(places, base)) out.add(rewritten);
  return Array.from(out);
}

/** D-850: a comma-qualified tail ("San Francisco, CA", "London, UK") resolves through the same country and
 * region qualifier rewriting the typeahead uses, so the splitter reads the place the filter resolves. */
function commaQualifiedPlace(places: GazetteerIndex, tail: string): boolean {
  if (!tail.includes(",")) return false;
  const base = withCountryQualifiers(places, tail);
  if (places.search(base, { exact: true, limit: 1 }).length > 0) return true;
  return withRegionQualifiers(places, base).some(candidate => places.search(candidate, { exact: true, limit: 1 }).length > 0);
}

/** D-793: the gazetteer's own matches plus the everyday country names, ranked together (exact, then prefix by population). */
function mergedMatches(places: GazetteerIndex, query: string, options: { kinds?: readonly GazetteerPlace["kind"][]; limit: number }): readonly GazetteerMatch[] {
  const found = places.search(query, options);
  const aliases = countryAliasMatches(places, query);
  if (!aliases.length) return found;
  const folded = foldLocation(query);
  const seen = new Set<number>();
  const rows: { match: GazetteerMatch; rank: number }[] = [];
  for (const match of found) {
    if (seen.has(match.place.id)) continue;
    seen.add(match.place.id);
    rows.push({ match, rank: foldedTerms(match.place).includes(folded) ? 0 : 1 });
  }
  for (const row of aliases) {
    if (seen.has(row.match.place.id) || (options.kinds && !options.kinds.includes(row.match.place.kind))) continue;
    seen.add(row.match.place.id);
    rows.push(row);
  }
  return rows.sort((a, b) => a.rank - b.rank || b.match.place.population - a.match.place.population || a.match.place.id - b.match.place.id).slice(0, options.limit).map(row => row.match);
}

/** Only the allow-listed projection leaves this server-only index. */
export async function findLocationSuggestions(query: string, index?: GazetteerIndex): Promise<LocationSearchResponse> {
  const places = index ?? await loadGazetteer();
  const scoped = scopedCountry(query);
  if (scoped) return locationSearchResponseSchema.parse({
    suggestions: mergedMatches(places, scoped, { kinds: ["country"], limit: LOCATION_SEARCH_LIMIT }).map(remoteCountry),
  });
  const base = withCountryQualifiers(places, query);
  let matches = mergedMatches(places, base, { limit: LOCATION_SEARCH_LIMIT });
  if (!matches.length) {
    const seen = new Set<number>();
    const merged: GazetteerMatch[] = [];
    for (const rewritten of withRegionQualifiers(places, base)) {
      for (const match of mergedMatches(places, rewritten, { limit: LOCATION_SEARCH_LIMIT })) {
        if (seen.has(match.place.id)) continue;
        seen.add(match.place.id);
        merged.push(match);
      }
    }
    matches = merged.slice(0, LOCATION_SEARCH_LIMIT);
  }
  if (!matches.length) {
    // D-856: "london uk", "austin tx", "new york ny" without a comma use the same qualifier tables.
    const seen = new Set<number>();
    const merged: GazetteerMatch[] = [];
    for (const rewritten of spaceQualifierQueries(places, query)) {
      for (const match of mergedMatches(places, rewritten, { limit: LOCATION_SEARCH_LIMIT })) {
        if (seen.has(match.place.id)) continue;
        seen.add(match.place.id);
        merged.push(match);
      }
    }
    matches = merged.slice(0, LOCATION_SEARCH_LIMIT);
  }
  const folded = foldLocation(query);
  const items: LocationSuggestion[] = [];
  const termsMatch = (match: GazetteerMatch) => [...foldedTerms(match.place), ...(match.place.kind === "country" ? extraNames(match.place).map(foldLocation) : [])]
    .some(term => term === folded);
  const exactMatches = !query.includes(",") && folded.length > 0 ? matches.filter(termsMatch) : [];
  const exactKinds = new Set(exactMatches.map(match => match.place.kind));
  // D-778: a bare query that names a region and another place with the same canonical name
  // ("Ontario" city and region, "Georgia" country and region, "Washington" cities and state)
  // suggests the region first and adds no bare-name suggestion: the bare label stays ambiguous in
  // the resolver (D-628), so it matches only raw text instead of the region's jobs.
  const regionMatch = exactMatches.find(match => match.place.kind === "region" && foldLocation(match.place.name) === folded)
    ?? exactMatches.find(match => match.place.kind === "region");
  const sharedRegion = regionMatch && exactMatches.some(match => match.place.id !== regionMatch.place.id && foldLocation(match.place.name) === foldLocation(regionMatch.place.name))
    ? regionMatch
    : undefined;
  if (sharedRegion) items.push(suggestion(sharedRegion));
  // D-796: "work from home", "wfh" and "work from anywhere" suggest Remote the same way "remote" does.
  if (folded.length > 0 && ("remote".startsWith(folded) || isRemoteJobsQuery(query))) items.push(remote);
  // D-762: a bare query that names a region (state) and another kind ("New York" city and region)
  // gets one bare-name suggestion first, labelled with the query's canonical name, so it matches
  // every spelling the facet groups under it. A country name whose only other exact match is a city
  // alias ("India") keeps today's suggestions.
  const bareName = !sharedRegion && exactKinds.size > 1 && exactKinds.has("region")
    ? (exactMatches.find(match => foldLocation(match.place.name) === folded) ?? exactMatches[0])
    : undefined;
  const bareIds = new Set<string>();
  const addBareName = (name: string, kind: LocationSuggestion["kind"]): void => {
    const id = `name:${foldLocation(name)}`;
    if (bareIds.has(id)) return;
    bareIds.add(id);
    items.push({ id, kind, label: name });
  };
  // D-756: a bare ambiguous city name ("San Francisco", "SF", "Dublin") gets one bare-name
  // suggestion first, matching every spelling the facet groups under that name; the specific
  // City, Region, Country suggestions stay after it, and a qualified query stays precise.
  // D-854: when the exact city match is only an alias of the query and an exact country match
  // exists ("USA" → Concord), the country comes first and no bare city name is added.
  const exactCity = sharedRegion ? undefined : exactMatches.find(match => match.place.kind === "city");
  const exactCountry = exactMatches.some(match => match.place.kind === "country");
  const cityNamedByQuery = exactCity
    ? [exactCity.place.name, exactCity.place.asciiName].some(name => foldLocation(name) === folded)
    : false;
  if (exactCity && (cityNamedByQuery || !exactCountry)) {
    const sameName = places.search(exactCity.place.name, { exact: true, kinds: ["city"], limit: 2 });
    if (sameName.length > 1) addBareName(exactCity.place.name, "city");
  }
  if (bareName) addBareName(bareName.place.name, bareName.place.kind);
  for (const match of matches) {
    if (sharedRegion && match.place.id === sharedRegion.place.id) continue;
    items.push(suggestion(match));
    if (match.place.kind === "country") items.push(remoteCountry(match));
  }
  // D-963: a bare two-letter USPS state code ("tx", "ca") suggests its US region first, keeping the
  // existing country/city suggestions after it.
  const stateRegion = bareUsStateRegion(places, query);
  if (stateRegion) {
    const stateMatch = places.search(stateRegion.name, { exact: true, kinds: ["region"], limit: 5 })
      .find(match => match.place.id === stateRegion.id);
    if (stateMatch && !items.some(item => item.id === `region:${stateRegion.id}`)) items.unshift(suggestion(stateMatch));
  }
  return locationSearchResponseSchema.parse({ suggestions: items.slice(0, LOCATION_SEARCH_LIMIT) });
}

const TITLE_WORDS = new Set(["engineer", "engineering", "developer", "designer", "design", "product", "software", "senior", "junior", "manager", "director", "analyst", "data", "sales", "marketing", "lead", "principal", "staff", "support", "operations", "intern"]);
// SEARCH-try-chips (D-758): common job-search words are never a trailing place, even when the gazetteer
// has an exact alias for one (Roles is an alias of Raleigh, NC), so "Remote roles" is not split into Raleigh.
const JOB_SEARCH_WORDS = new Set(["roles", "jobs", "openings", "careers", "hiring", "vacancies", "positions"]);
// SEARCH-employment-type-query (D-789): common employment-type words that are exact gazetteer aliases
// (time -> Time, NO; part -> Perth; day -> Dayton) are never a trailing place, so "part time",
// "full time", "engineer part" and "engineer day" are searched as typed instead of split.
const EMPLOYMENT_TYPE_WORDS = new Set(["time", "part", "day"]);
// SEARCH-new-grad-query (D-810): common career-stage words that are exact gazetteer aliases
// (grad -> region Grad, SI; mid -> Mérida alias MID) are never a trailing place, so "new grad",
// "software engineer grad", "engineer mid" and "mid grad" are searched as typed instead of split.
const CAREER_STAGE_WORDS = new Set(["grad", "mid"]);
// SEARCH-common-word-place-split (D-829): common job-search words that are exact gazetteer aliases
// (media -> Médéa/Mehdya, center -> Ózd/Tallmadge, art -> Watertown, ops -> Sinop, law -> Lawton,
// mobile -> Mobile, ios -> Ilhéus, ml -> Mali, it -> Italy) are never a trailing or leading place,
// so "social media", "data center", "dev ops", "fine art", "ml ops" and "it ops" are searched as
// typed instead of split. SEARCH-for-connector-query (D-964) adds the connector "for" (Fortaleza
// alias FOR), so "for software engineer", "engineer for" and "remote jobs for software engineer"
// keep the connector in the title reading instead of splitting a Fortaleza place.
const COMMON_WORD_PLACE_ALIASES = new Set(["media", "center", "centre", "art", "ops", "law", "mobile", "ios", "ml", "it", "for"]);
// SEARCH-abbreviation-place-alias (D-876): two-letter job-title abbreviations that are exact gazetteer
// aliases (qa -> Qatar, ai -> Anguilla, hr -> Croatia, bi -> Burundi, pr -> Puerto Rico, pm -> Saint
// Pierre and Miquelon, sde -> Santiago del Estero) are never a leading or trailing place, so
// "qa engineer" and "ai engineer" stay title searches.
// SEARCH-abbreviation-place-alias-more (D-906): sr -> Suriname and ba -> Bosnia and Herzegovina are
// job-title abbreviations too, so "sr engineer" and "ba analyst" stay title searches.
const SHORT_JOB_ABBREVIATION_ALIASES = new Set(["qa", "ai", "hr", "bi", "pr", "pm", "sde", "sr", "ba"]);
// SEARCH-tech-word-place-alias (D-931): tech-skill and role words that are exact gazetteer aliases
// (rust -> El Cerrito, spring -> Spring, unity -> Unity, sap -> San Pedro Sula, sql -> San Carlos,
// git -> Geita, seo -> Séguéla, crm -> Catarman, sre -> Sucre, dba -> Duba, mba -> Mombasa, ...) are
// never a leading or trailing place, so "rust developer", "spring boot developer", "seo manager",
// "crm developer", "sre engineer", "sql dba" and "mba intern" stay title searches. Exact single-word
// match only: multi-word places that contain one of these words ("spring texas", "salt lake city")
// still split as places.
const TECH_WORD_PLACE_ALIASES = new Set([
  "rust", "spring", "unity", "julia", "perl", "crystal", "sap", "ada", "zig", "nim", "pascal",
  "erlang", "basic", "git", "sql", "dbt", "rest", "bun", "cordova", "jira", "salt", "suse",
  "css", "sdk", "gui", "seo", "crm", "sre", "dba", "mba", "svn", "cpa", "sem", "swe", "bsa",
  "phd", "mca", "bca", "cna", "bsn", "slp", "ceo", "cfo", "coo", "cio", "cpo", "cdo", "svp",
  "avp",
]);
// Connector words are never a two-letter place in the D-888 exception ("remote in" is not India).
const CONNECTOR_WORDS = new Set(["in", "the", "at", "for", "of", "on", "to", "and", "or"]);

// SEARCH-bare-place-query (D-862): a whole query that is only a known place ("san francisco", "new york",
// "navi mumbai", "bay area") is the Location filter with no title words, not a split that leaves the first
// word as a title search. A job-search, employment-type, career-stage or title word, a common-word place
// alias, a two-letter name or a single word stays as typed.
export async function barePlaceQuery(phrase: string, index?: GazetteerIndex): Promise<string | null> {
  const tokens = phrase.trim().split(/\s+/).filter(Boolean);
  if (tokens.length < 2) return null;
  const folded = foldLocation(phrase);
  if (!folded || folded.length <= 2) return null;
  if (folded.split(" ").some(word =>
    JOB_SEARCH_WORDS.has(word) || EMPLOYMENT_TYPE_WORDS.has(word) || CAREER_STAGE_WORDS.has(word)
    || TITLE_WORDS.has(word) || COMMON_WORD_PLACE_ALIASES.has(word) || SHORT_JOB_ABBREVIATION_ALIASES.has(word))
    || TECH_WORD_PLACE_ALIASES.has(folded)) return null;
  const places = index ?? await loadGazetteer();
  // An exact gazetteer name or everyday country name, a shared alias group ("bay area" -> San Francisco),
  // or a gazetteer prefix ("navi mumbai" is part of Panvel's alias "Navi Mumbai Panvel Raigarh").
  const known = await isKnownPlaceName(phrase, places)
    || locationTerms(folded).length > 1
    || places.search(phrase.trim(), { limit: 1 }).length > 0;
  return known ? folded : null;
}

/** Exact aliases only; preserve scoped Remote and never strip the complete query. */
export async function splitTrailingLocation(phrase: string, index?: GazetteerIndex): Promise<{ query: string; location: string } | null> {
  const tokens = phrase.trim().split(/\s+/).filter(Boolean);
  if (tokens.length < 2) return null;
  const places = index ?? await loadGazetteer();
  for (let size = Math.min(5, tokens.length - 1); size >= 1; size--) {
    const tail = tokens.slice(-size).join(" ");
    const scoped = scopedCountry(tail);
    const countryName = foldLocation(scoped ?? tail);
    // D-804: a tail longer than three words is still a place when it is an everyday country name
    // ("united states of america"); every other long tail stays unsplit as before.
    if ((!scoped && size > 3 && !isCountryAlias(places, countryName) && !REGION_PHRASES.has(countryName)) || (scoped && scoped.split(" ").length > 3)) continue;
    // D-837: "in the" is one connector, so "engineer in the united states" and "engineer in the uk"
    // leave neither word in the title query and the two-letter place rule still sees "in".
    const before = tokens.slice(0, -size);
    const endsIn = foldLocation(before[before.length - 1] ?? "") === "in";
    const endsInThe = !endsIn
      && foldLocation(before[before.length - 1] ?? "") === "the"
      && foldLocation(before[before.length - 2] ?? "") === "in";
    const afterIn = endsIn || endsInThe;
    let rest = before;
    if (afterIn) rest = before.slice(0, endsInThe ? -2 : -1);
    const location = foldLocation(tail);
    const restText = rest.join(" ");
    // SEARCH-short-country-jobs-query (D-888): a two-letter country alias ("uk", "us") splits before a
    // job-search word or a bare work-mode phrase ("jobs uk", "remote jobs uk") so the D-795 leading-place
    // probe and the D-798 remote-place reading confirm it; "engineer uk" keeps the two-letter rule.
    const twoLetterAllowed = location.length > 2 || afterIn
      || (!CONNECTOR_WORDS.has(location) && (rest.every(word => JOB_SEARCH_QUERY_WORDS.has(word.toLowerCase()))
        || isBareWorkModePhrase(restText) !== null));
    if (!rest.length || !foldLocation(restText) || !twoLetterAllowed) continue;
    if (location.split(" ").some(word =>
      JOB_SEARCH_WORDS.has(word) || EMPLOYMENT_TYPE_WORDS.has(word) || CAREER_STAGE_WORDS.has(word) || COMMON_WORD_PLACE_ALIASES.has(word) || SHORT_JOB_ABBREVIATION_ALIASES.has(word))
      || TECH_WORD_PLACE_ALIASES.has(location)) continue;
    if (!afterIn && !scoped && location.split(" ").some(word => TITLE_WORDS.has(word))) continue;
    const found = location === "remote" || isCountryAlias(places, countryName) || REGION_PHRASES.has(countryName) || locationTerms(location).length > 1 || places.search(scoped ?? tail, {
      exact: true, limit: 1, ...(scoped ? { kinds: ["country"] as const } : {}),
    }).length > 0 || (!scoped && commaQualifiedPlace(places, tail)) || (!scoped && bareUsStateRegion(places, tail) !== null);
    // D-856: a space-separated qualifier ("london uk", "austin tx", "bengaluru india") resolves through
    // the same country/region rewrite; the longest tail wins ("new york ny" before "york ny").
    const qualified = !found && !tail.includes(",") && spaceQualifierQueries(places, tail)
      .some(rewritten => places.search(rewritten, { exact: true, limit: 1 }).length > 0);
    if (found || qualified) return { query: rest.join(" ").replace(/[,\s]+$/, ""), location };
  }
  return null;
}

// SEARCH-leading-place-query (D-815): a place typed first ("london engineer", "bengaluru software
// engineer") is the Location filter, not a title word. Exact gazetteer names and everyday country names
// only; a job-search, employment-type or title word is never a leading place, a leading "in" is not a
// place, and a leading "remote" stays with the remote phrases (D-772/D-777/D-796/D-813).
export async function splitLeadingLocation(phrase: string, index?: GazetteerIndex): Promise<{ query: string; location: string } | null> {
  const tokens = phrase.trim().split(/\s+/).filter(Boolean);
  if (tokens.length < 2) return null;
  const first = foldLocation(tokens[0] ?? "");
  if (!first || first === "in" || first === "remote") return null;
  const places = index ?? await loadGazetteer();
  for (let size = Math.min(4, tokens.length - 1); size >= 1; size--) {
    const head = tokens.slice(0, size).join(" ");
    const location = foldLocation(head);
    if (!location) continue;
    if (location.split(" ").some(word => JOB_SEARCH_WORDS.has(word) || EMPLOYMENT_TYPE_WORDS.has(word) || CAREER_STAGE_WORDS.has(word) || TITLE_WORDS.has(word) || COMMON_WORD_PLACE_ALIASES.has(word) || SHORT_JOB_ABBREVIATION_ALIASES.has(word))
      || TECH_WORD_PLACE_ALIASES.has(location)) continue;
    if (size > 3 && !isCountryAlias(places, location)) continue;
    const rest = tokens.slice(size);
    let query = rest.join(" ");
    // Strip trailing commas without a regex on the typed query (CodeQL polynomial-regex guard).
    while (query.endsWith(",")) query = query.slice(0, -1);
    if (!query || !queryHasJobTitleWords(query)) continue;
    const found = isCountryAlias(places, location) || locationTerms(location).length > 1 || places.search(head, { exact: true, limit: 1 }).length > 0
      || (!head.includes(",") && spaceQualifierQueries(places, head).some(rewritten => places.search(rewritten, { exact: true, limit: 1 }).length > 0));
    if (found) return { query, location };
  }
  return null;
}

// SEARCH-company-name-place-split (D-979): a whole query that names a known company ("goldman sachs",
// "morgan stanley", "wells fargo", "capital one", "bank of america") is never split into a place. The
// caller supplies the company-name check (listed directory, discovered or catalog company); this helper
// says whether the split candidate is a company-name candidate at all: the whole query has no job-title
// word, no job-search word and no leading company-search phrase, and the split head is not itself a
// known place, a bare work-mode phrase, an employment-type or career-stage phrase, or a guarded word.
export async function companyNameSplitCandidate(query: string, split: { query: string; location: string }, index?: GazetteerIndex): Promise<boolean> {
  const trimmed = query.trim();
  if (!trimmed || queryHasJobTitleWords(trimmed)) return false;
  const words = trimmed.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.some(word => JOB_SEARCH_QUERY_WORDS.has(word))) return false;
  if (hasLeadingCompanySearchPhrase(trimmed)) return false;
  const head = split.query.trim();
  if (!head) return false;
  if (isBareWorkModePhrase(head) !== null) return false;
  if (splitEmploymentTypeQuery(head) !== null || splitCareerStageQuery(head) !== null) return false;
  const headWords = head.toLowerCase().split(/\s+/).filter(Boolean);
  if (headWords.some(word => EMPLOYMENT_TYPE_WORDS.has(word) || CAREER_STAGE_WORDS.has(word)
    || COMMON_WORD_PLACE_ALIASES.has(word) || SHORT_JOB_ABBREVIATION_ALIASES.has(word)
    || TECH_WORD_PLACE_ALIASES.has(word))) return false;
  try {
    if (await isKnownPlaceName(head, index)) return false;
  } catch { return false; }
  return true;
}
