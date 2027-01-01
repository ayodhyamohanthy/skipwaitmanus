import { isPlaceholderLocation, locationTerms } from "../shared/jobLocation";
import { loadGazetteer, type GazetteerIndex, type GazetteerPlace } from "./gazetteer";
import { captureServerError } from "./sentry";

export interface ResolvedJobPlaces {
  readonly placeIds: readonly number[];
  readonly remote: boolean;
}

/** The one filter option a source location belongs to (FIRSTVISIT-location-facets, packet §2.18).
 * `place`: one gazetteer place, labelled as the location box labels it. `name`: one name several real places
 * share ("Dublin"), grouped without choosing one (D-464). `text`: unresolved source text, kept as written. */
export interface JobPlaceOption {
  readonly label: string;
  readonly kind: "place" | "name" | "remote" | "text";
  /** Folded place name, so a shared-name option can take in its own places. */
  readonly name: string | null;
  readonly city: boolean;
}

/** What a location query tests, exactly as `matcher` evaluates it. */
export interface CompiledPlaceQuery {
  readonly remoteOnly: boolean;
  readonly requireRemote: boolean;
  readonly placeIds: readonly number[];
  /** Folded whole-word terms looked for in each source location (see `foldPlaceText`). */
  readonly rawTerms: readonly string[];
  /** D-816: the dominant city's bare name, looked for only in a source location that resolves to no place. */
  readonly bareNameTerms: readonly string[];
}

export interface JobPlaceResolver {
  resolve(locations: readonly string[], workMode?: string): ResolvedJobPlaces;
  matcher(query: string): (locations: readonly string[], workMode?: string) => boolean;
  compile(query: string): CompiledPlaceQuery;
  option(location: string): JobPlaceOption | null;
  /** JOBS-place-word-inside-name: whether one source location matches a compiled query's text terms. */
  textMatches(query: CompiledPlaceQuery, location: string, siblingLocations?: readonly string[]): boolean;
  /** D-1036: the filter options a source location belongs to. One, except a bare code with two meanings ("IN" is
   *  India and Indiana), which is offered as two labelled places and never as one unlabelled option. */
  options?(location: string): JobPlaceOption[];
}

type Place = Readonly<GazetteerPlace>;
type PlaceContext = { readonly place: Place; readonly ancestors: readonly Place[]; readonly terms: ReadonlySet<string> };

const marks = new RegExp("\\p{M}", "gu");
const nonLetters = new RegExp("[^\\p{L}\\p{N}]+", "gu");
const remoteWord = new RegExp("(^|[^\\p{L}\\p{N}])remote($|[^\\p{L}\\p{N}])", "iu");
/** Case, accents and punctuation folded the way the matcher compares source text. */
export const foldPlaceText = (value: string): string => value.normalize("NFKD").replace(marks, "").toLowerCase().replace(nonLetters, " ").trim();
const fold = foldPlaceText;
const normalizedTerms = (value: string): readonly string[] => Array.from(new Set([
  fold(value), ...locationTerms(value).map(fold),
].filter(Boolean)));

// D-842: the placeholder rule is shared with the client's company-page and ask-drawer location fallbacks.
export { isPlaceholderLocation };

// JOBS-1930-location-state-codes (D-628): the 50 USPS state codes plus DC. A bare code is a US state,
// never a country ISO alias (GA Gabon, AZ Azerbaijan, CA Canada) or a same-named foreign city (Pa, Wa).
const US_STATE_CODES = new Set([
  "AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DE", "FL", "GA", "HI", "ID", "IL", "IN", "IA", "KS", "KY", "LA",
  "ME", "MD", "MA", "MI", "MN", "MS", "MO", "MT", "NE", "NV", "NH", "NJ", "NM", "NY", "NC", "ND", "OH", "OK",
  "OR", "PA", "RI", "SC", "SD", "TN", "TX", "UT", "VT", "VA", "WA", "WV", "WI", "WY", "DC",
]);

// JOBS-1930-location-apac-uganda (D-741): the bare region codes job boards send, written in capitals. They name
// no place: one never resolves to a gazetteer town (APAC is not the town Apac, Northern Region, Uganda), while a
// title-case town name ("Apac") still resolves to it. Kept as written, so the label stays searchable by text.
const REGION_CODES = new Set(["AMER", "APAC", "EMEA", "LATAM", "NAMER", "S.AMER"]);

// The province and state codes postal addresses use. GeoNames' US admin1 codes are already the USPS codes.
const PROVINCE_CODES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  CA: { "Alberta": "AB", "British Columbia": "BC", "Manitoba": "MB", "New Brunswick": "NB", "Newfoundland and Labrador": "NL",
    "Nova Scotia": "NS", "Northwest Territories": "NT", "Nunavut": "NU", "Ontario": "ON", "Prince Edward Island": "PE",
    "Quebec": "QC", "Saskatchewan": "SK", "Yukon": "YT" },
  AU: { "New South Wales": "NSW", "Victoria": "VIC", "Queensland": "QLD", "Western Australia": "WA", "South Australia": "SA",
    "Tasmania": "TAS", "Australian Capital Territory": "ACT", "Northern Territory": "NT" },
};
// The everyday names job boards write for a country whose gazetteer name differs ("London, UK", "Seoul, Korea").
// D-793: shared with the location typeahead (`server/locationSearch.ts`), so both resolve the same names.
// D-854: the short names people type ("USA", "America", "Britain", "U.S.", "U.S.A.", "U.K.") resolve the same way.
export const COUNTRY_NAMES: Readonly<Record<string, readonly string[]>> = {
  GB: ["UK", "Great Britain", "Britain", "U.K."], KR: ["Korea", "Republic of Korea"], AE: ["UAE"], CZ: ["Czech Republic"],
  US: ["United States of America", "USA", "America", "U.S.", "U.S.A."], TR: ["Türkiye"],
};
/** The postal code a region answers to: a USPS state code or a Canadian/Australian province code (D-628, D-741).
 * D-816: shared with the location typeahead so both read the same codes from one table. */
export function regionPostalCode(place: Place): string | null {
  if (place.kind !== "region") return null;
  if (place.countryCode === "US") {
    const code = place.regionCode.slice(3).toUpperCase();
    return US_STATE_CODES.has(code) ? code : null;
  }
  const codes = PROVINCE_CODES[place.countryCode];
  return codes?.[place.name] ?? codes?.[place.asciiName] ?? null;
}
/** Names a place also answers to: a region's postal code, a country's everyday name or name without "The". */
export function extraNames(place: Place): readonly string[] {
  if (place.kind === "country") {
    return [...(/^the\s+/i.test(place.name) ? [place.name.replace(/^the\s+/i, "")] : []), ...(COUNTRY_NAMES[place.countryCode] ?? [])];
  }
  if (place.kind !== "region") return [];
  const code = regionPostalCode(place);
  return code ? [code] : [];
}

function unique<T>(values: readonly T[], key: (value: T) => number): T[] {
  const seen = new Set<number>();
  return values.filter(value => {
    const id = key(value);
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

export function createJobPlaceResolver(index: GazetteerIndex): JobPlaceResolver {
  const byTerm = new Map<string, Place[]>();
  const byCountry = new Map<string, Place>();
  const byRegion = new Map<string, Place>();
  const usStateByCode = new Map<string, Place>();
  for (const place of index.places) {
    if (place.kind === "country") byCountry.set(place.countryCode, place);
    if (place.kind === "region") {
      byRegion.set(place.regionCode, place);
      const code = place.countryCode === "US" ? place.regionCode.slice(3).toUpperCase() : "";
      if (US_STATE_CODES.has(code)) usStateByCode.set(code.toLowerCase(), place);
    }
    // Region codes only ever qualify a named place; a country's "The"-less name stands on its own.
    const terms = [place.name, place.asciiName, ...place.aliases,
      ...(place.kind === "country" ? [place.countryCode, ...extraNames(place)] : [])];
    for (const term of Array.from(new Set(terms.map(fold).filter(Boolean)))) {
      const candidates = byTerm.get(term) ?? [];
      candidates.push(place);
      byTerm.set(term, candidates);
    }
  }
  /** The US state a bare two-letter USPS code names, or undefined for any other part. */
  const stateRegionFor = (part: string): Place | undefined => {
    const term = fold(part);
    return term.length === 2 ? usStateByCode.get(term) : undefined;
  };
  /** D-1036: the country a bare two-letter code names when that code is also a USPS state code (IN India and
   *  Indiana, GA Gabon and Georgia, CA Canada and California). A code with two meanings is never defaulted to the
   *  state: on the live API a Deloitte posting at "Delhi CEC, IN" resolved to Indiana, so ?location=Indiana and
   *  ?location=United States each answered 35 Indian jobs. */
  const countryForBareCode = (part: string): Place | undefined => {
    const term = fold(part);
    if (term.length !== 2) return undefined;
    const country = byCountry.get(term.toUpperCase());
    return country && country.countryCode !== "US" ? country : undefined;
  };

  const context = (place: Place): PlaceContext => {
    const ancestors: Place[] = [];
    if (place.kind === "city" && place.regionCode) {
      const region = byRegion.get(place.regionCode);
      if (region) ancestors.push(region);
    }
    const country = byCountry.get(place.countryCode);
    if (country && country.id !== place.id) ancestors.push(country);
    // D-816: a candidate's own region code (and name) also qualifies it, so "New York, NY" and
    // "New York, New York" match the New York region instead of falling back to text.
    const terms = new Set([place, ...ancestors].flatMap(part => [part.name, part.asciiName, ...part.aliases,
      ...extraNames(part), ...(part.kind === "country" ? [part.countryCode] : [])].map(fold).filter(Boolean)));
    return { place, ancestors, terms };
  };
  const contexts = new Map(index.places.map(place => [place.id, context(place)]));
  const ancestorsOf = (place: Place): readonly Place[] => contexts.get(place.id)?.ancestors ?? [];
  // D-816: the state and province postal codes the resolver knows, and the largest city of each name,
  // so a state-qualified city ("San Francisco, CA") can match stored bare-name jobs only when it is
  // the dominant city of that name.
  const regionPostalCodes = new Set<string>();
  const cityPopulations = new Map<string, { top: number; next: number }>();
  for (const place of index.places) {
    if (place.kind === "region") {
      for (const code of extraNames(place)) {
        const key = fold(code);
        if (key) regionPostalCodes.add(key);
      }
    }
    if (place.kind === "city") {
      const key = fold(place.name);
      const row = cityPopulations.get(key) ?? { top: 0, next: 0 };
      if (place.population > row.top) { row.next = row.top; row.top = place.population; }
      else if (place.population > row.next) row.next = place.population;
      cityPopulations.set(key, row);
    }
  }
  const isRegionQualifier = (part: string): boolean => {
    const term = fold(part);
    if (!term) return false;
    if (regionPostalCodes.has(term)) return true;
    return (byTerm.get(term) ?? []).some(place => place.kind === "region");
  };
  const regionCodeWords = new Set(Array.from(REGION_CODES, code => fold(code)));
  const dominantCity = (place: Place): boolean => {
    if (place.kind !== "city") return false;
    const name = fold(place.name);
    // A short name or a region/country word ("Wa", "Apac", "Washington") is never widened to raw text:
    // it would match stored region codes ("WA", "APAC") or a state's jobs.
    if (name.length <= 2 || regionCodeWords.has(name) || regionPostalCodes.has(name)) return false;
    if ((byTerm.get(name) ?? []).some(term => term.kind === "country" || term.kind === "region")) return false;
    const row = cityPopulations.get(name);
    return Boolean(row && place.population === row.top && row.top >= row.next * 2);
  };
  /** The location box's label for a place (`createGazetteer`): name, region, country. */
  const labelOf = (place: Place): string => {
    const region = ancestorsOf(place).find(ancestor => ancestor.kind === "region");
    const country = ancestorsOf(place).find(ancestor => ancestor.kind === "country");
    return Array.from(new Set([place.name, region?.name, place.kind === "country" ? undefined : country?.name]
      .filter((part): part is string => Boolean(part)))).join(", ");
  };

  // "US-CA-Menlo Park", "GB-London": a leading country code (and region code) qualifies the rest.
  const coded = /^([A-Z]{2})-(?:([A-Z]{2})-)?(\S.*)$/;
  const parseLocation = (value: string): { readonly remote: boolean; readonly parts: readonly string[] } => {
    const remote = remoteWord.test(value);
    // "in London": a leading "in" needs a space after it, so "Inđija" and "In-Office" keep theirs.
    const text = value.replace(remoteWord, " ").replace(/^\s*in[\s,]+/i, "").trim();
    const code = coded.exec(text);
    if (code?.[1] && code[3] && byCountry.has(code[1])) {
      // The leading country code is a country, not a trailing USPS state code ("CA-Toronto" is Canada).
      const countryName = byCountry.get(code[1])?.name ?? code[1];
      return { remote, parts: [code[3], code[2], countryName].map(part => part?.trim() ?? "").filter(Boolean) };
    }
    // "India - Bengaluru": a spaced dash separates parts the way a comma does.
    const parts = text.split(",").flatMap(part => part.split(/\s+in\s+/i)).flatMap(part => part.split(/\s+[-–—]\s+/))
      .map(part => part.trim()).filter(Boolean).flatMap(splitTrailingCountry);
    return { remote, parts };
  };
  /** "London UK", "Austin TX", "Toronto ON", "CA United States": a country or state/province code written
   * after a known name without a comma (D-856 adds the region postal codes to the country names D-743 read). */
  const isQualifierWord = (word: string): boolean => {
    const term = fold(word);
    if (!term) return false;
    if (regionPostalCodes.has(term)) return true;
    return (byTerm.get(term) ?? []).some(place => place.kind === "country" || place.kind === "region");
  };
  const splitTrailingCountry = (part: string): readonly string[] => {
    if (byTerm.has(fold(part))) return [part];
    for (const cut of Array.from(part.matchAll(/[\s-]+/g))) {
      const head = part.slice(0, cut.index).trim();
      const tail = part.slice(cut.index + cut[0].length).trim();
      if (head && byTerm.has(fold(head)) && isQualifierWord(tail)) return [head, tail];
    }
    return [part];
  };

  const candidatesFor = (part: string): Place[] => {
    // JOBS-1930-location-apac-uganda (D-741): a bare region code (AMER, EMEA, NAMER, S.AMER, APAC, LATAM) names
    // no gazetteer place, so a stored APAC row never resolves to the town Apac; the title-case town still does.
    if (REGION_CODES.has(part.trim())) return [];
    const term = fold(part);
    const direct = byTerm.get(term) ?? [];
    // A canonical name wins over another place's translated alias (India / Inđija).
    // Conversely a unique alias (SF) must not widen to every city named San Francisco.
    if (direct.length) {
      const named = direct.filter(place => fold(place.name) === term || fold(place.asciiName) === term);
      if (named.length) return named;
      const countries = direct.filter(place => place.kind === "country");
      return countries.length === 1 ? countries : direct;
    }
    return unique(normalizedTerms(part).flatMap(name => byTerm.get(name) ?? []), place => place.id);
  };
  const matchesQualifier = (candidate: Place, qualifier: string): boolean => {
    const candidateContext = contexts.get(candidate.id);
    return Boolean(candidateContext && normalizedTerms(qualifier).some(term => candidateContext.terms.has(term)));
  };
  const narrowedOnce = (parts: readonly string[]): Place[] => {
    // A bare USPS state code wins over a country alias or a same-named city when its qualifiers fit
    // ("GA", "GA, United States"); a qualified foreign city ("Pa, Boucle du Mouhoun, Burkina Faso")
    // falls through to the ordinary candidates.
    const state = stateRegionFor(parts[0] ?? "");
    if (state && parts.slice(1).every(part => matchesQualifier(state, part))) return [state];
    const candidates = candidatesFor(parts[0] ?? "");
    return candidates.filter(candidate => parts.slice(1).every(part => matchesQualifier(candidate, part)));
  };
  /** The place an unknown venue name starts with, when it lies in this country ("Delhi CEC" in India). */
  const leadingPlaceIn = (venue: string, country: Place): Place | undefined => {
    const words = venue.split(/\s+/).filter(Boolean);
    for (let size = Math.min(2, words.length); size >= 1; size -= 1) {
      const match = candidatesFor(words.slice(0, size).join(" ")).find(place => place.countryCode === country.countryCode);
      if (match) return match;
    }
    return undefined;
  };
  /** Most specific part first ("Bengaluru, India"), else broadest first ("India - Bengaluru"); never a mix. */
  const narrowed = (parts: readonly string[]): Place[] => {
    const forward = narrowedOnce(parts);
    return forward.length || parts.length < 2 ? forward : narrowedOnce([...parts].reverse());
  };
  const idsOf = (place: Place): number[] => [place.id, ...ancestorsOf(place).map(ancestor => ancestor.id)];
  /** The match every other match lies inside ("Seoul": the city in the region of the same name), if any. */
  const outermost = (matches: readonly Place[]): Place | undefined =>
    matches.find(outer => matches.every(place => idsOf(place).includes(outer.id)));
  const sourceIdsOnce = (parts: readonly string[]): readonly number[] => {
    const first = parts[0] ?? "";
    // D-1040 (owner, 22 Dec 2026, superseding the stored-side half of D-628): a stored bare code with no city is
    // unresolved when it is also a country's ISO code. "IN" on an Indian employer's posting is not Indiana by any
    // reading, and a posting that matches no location filter is better than one that matches the wrong country. A
    // code that names no country ("TX") still resolves to its state, because there the code can tell.
    if (parts.length === 1 && countryForBareCode(first)) return [];
    if (stateRegionFor(first) || candidatesFor(first).length > 0) {
      const matches = narrowedOnce(parts);
      const match = matches.at(0);
      if (!match) return [];
      // Multiple same-named cities can still prove their common country, never a guessed city.
      return matches.length === 1 ? idsOf(match) : idsOf(match).filter(id => matches.every(place => idsOf(place).includes(id)));
    }
    // Keep an independently named country/region useful when the board adds an unknown venue name.
    // A trailing USPS state code ("San Francisco Bay Area, CA") is the state, not a country alias.
    return parts.slice(1).flatMap(part => {
      const state = stateRegionFor(part);
      if (state) {
        // D-1036: a code that is also a country's ISO code is that country when the venue's own leading word is a
        // place in it - "Delhi CEC, IN" and "Bengaluru Eco space, IN" are India, not Indiana - and stays the US
        // state otherwise ("San Francisco Bay Area, CA" is California, "Fulton County, GA" is Georgia).
        const country = countryForBareCode(part);
        const venue = country ? leadingPlaceIn(parts[0] ?? "", country) : undefined;
        return idsOf(venue ?? state);
      }
      const candidates = candidatesFor(part);
      const place = candidates.length === 1 ? candidates.at(0) : undefined;
      return place ? idsOf(place) : [];
    });
  };
  const sourceIds = (parts: readonly string[]): readonly number[] => {
    if (parts.length === 0) return [];
    const forward = sourceIdsOnce(parts);
    return forward.length || parts.length < 2 ? forward : sourceIdsOnce([...parts].reverse());
  };

  // Source text repeats across every request: resolve each distinct value once per process.
  const resolvedText = new Map<string, { readonly remote: boolean; readonly ids: readonly number[] }>();
  const resolveText = (location: string) => {
    const known = resolvedText.get(location);
    if (known) return known;
    const parsed = parseLocation(location);
    const result = { remote: parsed.remote, ids: sourceIds(parsed.parts) };
    if (resolvedText.size >= 50_000) resolvedText.clear();
    resolvedText.set(location, result);
    return result;
  };
  const resolve = (locations: readonly string[], workMode?: string): ResolvedJobPlaces => {
    const ids: number[] = [];
    let remote = workMode === "remote";
    for (const location of locations) {
      const parsed = resolveText(location);
      remote ||= parsed.remote;
      ids.push(...parsed.ids);
    }
    return Object.freeze({ placeIds: Object.freeze(Array.from(new Set(ids))), remote });
  };

  const compile = (query: string): CompiledPlaceQuery => {
    const { remote, parts } = parseLocation(query);
    const matches = narrowed(parts);
    const outer = outermost(matches);
    // A qualified state name ("Washington, United States") also names US cities; keep its region so
    // state-code jobs match, while an unqualified shared name ("Georgia") stays ambiguous.
    // D-1036: a bare code that also names a country ("IN", "GA", "CA") matches both in a filter, so filtering a
    // country code is never silently the US state that shares its letters. Labels stay the state (option()).
    const bareState = parts.length === 1 ? stateRegionFor(parts[0] ?? "") : undefined;
    const bareCountry = bareState ? countryForBareCode(parts[0] ?? "") : undefined;
    const placeIds = bareState && bareCountry ? [bareState.id, bareCountry.id]
      : outer ? [outer.id]
      : matches.every(place => place.kind === "city") ? matches.map(place => place.id)
      : parts.length > 1 ? matches.filter(place => place.kind === "region").map(place => place.id)
      : [];
    // D-854: "America" is also a word in multi-region labels ("North America", "Europe America"), which name no
    // single country (D-743); the US alias matches resolved US places only, never raw text.
    // D-856: a no-comma space-qualified place ("London UK", "Austin TX") matches every job the place alone
    // matches when the qualifier resolves beside it; a tail that resolves to no place ("Paris Brazil") stays raw.
    const lastWord = query.trim().split(/\s+/).filter(Boolean).at(-1) ?? "";
    const spaceQualified = !query.includes(",") && parts.length > 1 && matches.length > 0 && isQualifierWord(lastWord);
    const baseRawTerms = spaceQualified
      ? Array.from(new Set([...normalizedTerms(parts[0] ?? ""), fold(parts.join(" "))].filter(Boolean)))
      : parts.length > 1 ? [fold(parts.join(" "))].filter(Boolean)
      : normalizedTerms(parts[0] ?? "").filter(term => term !== "america");
    // D-816: a state- or province-qualified city ("San Francisco, CA", "Sydney, NSW") also matches stored
    // bare-name jobs ("San Francisco") when it is the dominant city of that name; a country-qualified
    // query ("Dublin, IE") and a non-dominant city ("Dublin, CA") stay precise.
    const only = matches.length === 1 ? matches[0] : undefined;
    const widen = Boolean(only && parts.length > 1 && parts.slice(1).some(isRegionQualifier) && dominantCity(only));
    const bareNameTerms = widen && only ? normalizedTerms(only.name).filter(term => !baseRawTerms.includes(term)) : [];
    return Object.freeze({
      remoteOnly: remote && parts.length === 0, requireRemote: remote,
      placeIds: Object.freeze(placeIds), rawTerms: Object.freeze([...baseRawTerms]),
      bareNameTerms: Object.freeze([...bareNameTerms]),
    });
  };
  /** BUG-7481: inside a part that names no known place, a known place name (a word n-gram that is a `byTerm` key)
   *  containing the term but not equal to it says the part names that place ("new york" inside "new york city
   *  metropolitan area"), unless that place lies inside one the term names ("mexico city" inside "Mexico"). */
  const namesOtherPlace = (term: string, part: string, named: ReadonlySet<number>): boolean => {
    const words = part.split(" ").filter(Boolean);
    for (let size = words.length; size >= 1; size -= 1) {
      for (let start = 0; start + size <= words.length; start += 1) {
        if (start === 0 && size === words.length) continue;
        const gram = words.slice(start, start + size).join(" ");
        if (gram === term || !` ${gram} `.includes(` ${term} `) || !byTerm.has(gram)) continue;
        if ((byTerm.get(gram) ?? []).some(place => idsOf(place).some(id => named.has(id)))) continue;
        return true;
      }
    }
    return false;
  };
  /** BUG-7481 ruling for "North York (Toronto)": a parenthetical that names a known place away from the term's
   *  places names the part, unless the text outside it is the term or already names a known place ("Canada (EST)"
   *  stays unresolved text, D-743). */
  const parentheticalOtherPlace = (term: string, part: string, namedArea: ReadonlySet<number>): boolean => {
    const parenthetical = part.match(/^(.*?)\(([^()]*)\)?(.*)$/);
    if (!parenthetical) return false;
    const outside = fold(`${parenthetical[1] ?? ""} ${parenthetical[3] ?? ""}`);
    if (!outside || outside === term || candidatesFor(outside).length > 0) return false;
    return candidatesFor(parenthetical[2] ?? "").some(place => !idsOf(place).some(id => namedArea.has(id)));
  };
  /** JOBS-place-word-inside-name: a term found only inside another known place's name names that place, not
   *  this one ("york" in "New York", "orleans" in "New Orleans", live 31 Dec 2026: 4,266 New York jobs under
   *  "York, England, United Kingdom"). A part that equals the term, or text that names no place, still matches;
   *  BUG-7481: a part that names no known place as a whole still names another place when a known place name
   *  inside it contains the term ("New York City Metropolitan Area"), or when its parenthetical does
   *  ("North York (Toronto)"). */
  const termIn = (term: string, location: string, siblingLocations: readonly string[] = []): boolean => {
    if (!` ${fold(location)} `.includes(` ${term} `)) return false;
    const locationParts = parseLocation(location).parts;
    const containing = locationParts.map(part => ({ raw: part, folded: fold(part) }))
      .filter(part => ` ${part.folded} `.includes(` ${term} `));
    if (containing.length === 0) return true;
    const named = new Set((byTerm.get(term) ?? []).map(place => place.id));
    const namedArea = new Set<number>();
    for (const place of byTerm.get(term) ?? []) for (const id of idsOf(place)) namedArea.add(id);
    // A part keeps the match when it is the term, names a place inside one the term names ("Mexico City"
    // lies in Mexico), or names no known place at all; "New York" names no York and names a New York place.
    // BUG-7547: a separate location entry (or another part) naming a known place outside every area the term
    // names proves an unresolved part belongs there ("North York" beside "Ontario, Canada" is not York, England).
    return containing.some(({ raw, folded }) => {
      if (folded === term) return true;
      if (byTerm.has(folded)) return (byTerm.get(folded) ?? []).some(place => idsOf(place).some(id => named.has(id)));
      if (namesOtherPlace(term, folded, named) || parentheticalOtherPlace(term, raw, namedArea)) return false;
      const otherPlaceIds = new Set<number>();
      for (const part of locationParts) if (part !== raw) for (const id of resolve([part]).placeIds) otherPlaceIds.add(id);
      for (const sibling of siblingLocations) for (const id of resolve([sibling]).placeIds) otherPlaceIds.add(id);
      return !Array.from(otherPlaceIds).some(id => !namedArea.has(id));
    });
  };
  const textMatches = (query: CompiledPlaceQuery, location: string, siblingLocations: readonly string[] = []): boolean => {
    if (query.rawTerms.some(term => termIn(term, location, siblingLocations))) return true;
    // D-816 widens a state-qualified dominant city to stored bare-name jobs only: a source that resolves to a
    // place ("York, PA", "New York") is judged by its places, never by sharing the city's name.
    return query.bareNameTerms.length > 0 && query.bareNameTerms.some(term => termIn(term, location, siblingLocations))
      && resolve([location]).placeIds.length === 0;
  };
  const matcher = (query: string) => {
    const compiled = compile(query);
    return (locations: readonly string[], workMode?: string): boolean => {
      const resolved = resolve(locations, workMode);
      if (compiled.remoteOnly) return resolved.remote;
      if (compiled.requireRemote && !resolved.remote) return false;
      if (compiled.placeIds.some(id => resolved.placeIds.includes(id))) return true;
      return locations.some((location, index) => textMatches(compiled, location, locations.filter((_, other) => other !== index)));
    };
  };

  const option = (location: string): JobPlaceOption | null => {
    if (isPlaceholderLocation(location)) return null;
    const { remote, parts } = parseLocation(location);
    if (parts.length === 0) return remote ? { label: "Remote", kind: "remote", name: null, city: false } : null;
    const matches = parts.length === 1 ? narrowed(parts) : [];
    if (matches.length > 1 && !outermost(matches)) {
      // Several real places share this name and the source names none of them: one option, no guessed parent.
      const largest = matches.reduce((best, place) => place.population > best.population ? place : best);
      return { label: largest.name, kind: "name", name: fold(largest.name), city: matches.every(place => place.kind === "city") };
    }
    const id = resolveText(location).ids.at(0);
    const place = id === undefined ? null : index.get(id);
    if (place) return { label: labelOf(place), kind: "place", name: fold(place.name), city: place.kind === "city" };
    return { label: location.trim().replace(/\s+/g, " "), kind: "text", name: null, city: false };
  };

  const options = (location: string): JobPlaceOption[] => {
    const one = option(location);
    const { parts } = parseLocation(location);
    if (parts.length !== 1) return one ? [one] : [];
    const state = stateRegionFor(parts[0] ?? "");
    const country = state ? countryForBareCode(parts[0] ?? "") : undefined;
    if (!state || !country) return one ? [one] : [];
    // The seeker sees which is which instead of one bare code that silently means one of them.
    return [country, state]
      .sort((a, b) => b.population - a.population)
      .map(place => ({ label: labelOf(place), kind: "place" as const, name: fold(place.name), city: place.kind === "city" }));
  };

  return Object.freeze({ resolve, matcher, compile, option, options, textMatches });
}

let bundledResolver: Promise<JobPlaceResolver> | undefined;
export function loadJobPlaceResolver(): Promise<JobPlaceResolver> {
  if (!bundledResolver) {
    const loading = loadGazetteer().then(createJobPlaceResolver);
    bundledResolver = loading;
    void loading.catch(() => {
      if (bundledResolver === loading) bundledResolver = undefined;
    });
  }
  return bundledResolver;
}

/** Start one background load; a later request can retry after a failure. */
export function warmJobPlaceResolver(): void {
  void loadJobPlaceResolver().catch(() => {
    captureServerError(new Error("Job place resolver warmup failed"), {
      component: "search", phase: "startup", reason: "job_place_resolver_warmup_failed",
    });
  });
}
