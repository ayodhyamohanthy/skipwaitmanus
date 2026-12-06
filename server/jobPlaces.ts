import { locationTerms } from "../shared/jobLocation";
import { loadGazetteer, type GazetteerIndex, type GazetteerPlace } from "./gazetteer";

export interface ResolvedJobPlaces {
  readonly placeIds: readonly number[];
  readonly remote: boolean;
}

export interface JobPlaceResolver {
  resolve(locations: readonly string[], workMode?: string): ResolvedJobPlaces;
  matcher(query: string): (locations: readonly string[], workMode?: string) => boolean;
}

type Place = Readonly<GazetteerPlace>;
type PlaceContext = { readonly place: Place; readonly ancestors: readonly Place[]; readonly terms: ReadonlySet<string> };

const marks = new RegExp("\\p{M}", "gu");
const nonLetters = new RegExp("[^\\p{L}\\p{N}]+", "gu");
const remoteWord = new RegExp("(^|[^\\p{L}\\p{N}])remote($|[^\\p{L}\\p{N}])", "iu");
const fold = (value: string): string => value.normalize("NFKD").replace(marks, "").toLowerCase().replace(nonLetters, " ").trim();
const normalizedTerms = (value: string): readonly string[] => Array.from(new Set([
  fold(value), ...locationTerms(value).map(fold),
].filter(Boolean)));

function parseLocation(value: string): { readonly remote: boolean; readonly parts: readonly string[] } {
  const remote = remoteWord.test(value);
  const text = value.replace(remoteWord, " ").replace(/^\s*in\b[\s,]*/i, "");
  const parts = text.split(",").flatMap(part => part.split(/\s+in\s+/i)).map(part => part.trim()).filter(Boolean);
  return { remote, parts };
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
  for (const place of index.places) {
    if (place.kind === "country") byCountry.set(place.countryCode, place);
    if (place.kind === "region") byRegion.set(place.regionCode, place);
    const terms = [place.name, place.asciiName, ...place.aliases, ...(place.kind === "country" ? [place.countryCode] : [])];
    for (const term of Array.from(new Set(terms.map(fold).filter(Boolean)))) {
      const candidates = byTerm.get(term) ?? [];
      candidates.push(place);
      byTerm.set(term, candidates);
    }
  }

  const context = (place: Place): PlaceContext => {
    const ancestors: Place[] = [];
    if (place.kind === "city" && place.regionCode) {
      const region = byRegion.get(place.regionCode);
      if (region) ancestors.push(region);
    }
    const country = byCountry.get(place.countryCode);
    if (country && country.id !== place.id) ancestors.push(country);
    const terms = new Set(ancestors.flatMap(ancestor => [ancestor.name, ancestor.asciiName, ...ancestor.aliases,
      ...(ancestor.kind === "country" ? [ancestor.countryCode] : [])].map(fold).filter(Boolean)));
    return { place, ancestors, terms };
  };
  const contexts = new Map(index.places.map(place => [place.id, context(place)]));
  const candidatesFor = (part: string): Place[] => {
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
  const narrowed = (parts: readonly string[]): Place[] => {
    const candidates = candidatesFor(parts[0] ?? "");
    return candidates.filter(candidate => parts.slice(1).every(part => matchesQualifier(candidate, part)));
  };
  const sourceIds = (parts: readonly string[]): readonly number[] => {
    if (parts.length === 0) return [];
    const baseCandidates = candidatesFor(parts[0] ?? "");
    if (baseCandidates.length > 0) {
      const matches = narrowed(parts);
      const match = matches.at(0);
      if (!match) return [];
      const candidate = contexts.get(match.id);
      const ids = candidate ? [candidate.place.id, ...candidate.ancestors.map(place => place.id)] : [];
      // Multiple same-named cities can still prove their common country, never a guessed city.
      return matches.length === 1 ? ids : ids.filter(id => matches.every(place => {
        const other = contexts.get(place.id);
        return other && (other.place.id === id || other.ancestors.some(ancestor => ancestor.id === id));
      }));
    }
    // Keep an independently named country/region useful when the board adds an unknown venue name.
    return parts.slice(1).flatMap(part => {
      const candidates = candidatesFor(part);
      const place = candidates.length === 1 ? candidates.at(0) : undefined;
      if (!place) return [];
      const candidate = contexts.get(place.id);
      return candidate ? [candidate.place.id, ...candidate.ancestors.map(ancestor => ancestor.id)] : [];
    });
  };
  const resolve = (locations: readonly string[], workMode?: string): ResolvedJobPlaces => {
    const ids: number[] = [];
    let remote = workMode === "remote";
    for (const location of locations) {
      const parsed = parseLocation(location);
      remote ||= parsed.remote;
      ids.push(...sourceIds(parsed.parts));
    }
    return Object.freeze({ placeIds: Object.freeze(Array.from(new Set(ids))), remote });
  };

  const matcher = (query: string) => {
    const parsed = parseLocation(query);
    const parts = parsed.parts;
    const isQualified = parts.length > 1;
    const matches = narrowed(parts);
    const queryIds = matches.length === 1 || matches.every(place => place.kind === "city")
      ? matches.map(place => place.id) : [];
    const rawTerms = isQualified
      ? [fold(parts.join(" "))].filter(Boolean)
      : normalizedTerms(parts[0] ?? "");
    return (locations: readonly string[], workMode?: string): boolean => {
      const resolved = resolve(locations, workMode);
      if (parsed.remote && parts.length === 0) return resolved.remote;
      if (parsed.remote && !resolved.remote) return false;
      if (queryIds.some(id => resolved.placeIds.includes(id))) return true;
      return locations.some(location => {
        const haystack = ` ${fold(location)} `;
        return rawTerms.some(term => haystack.includes(` ${term} `));
      });
    };
  };
  return Object.freeze({ resolve, matcher });
}

let bundledResolver: Promise<JobPlaceResolver> | undefined;
export function loadJobPlaceResolver(): Promise<JobPlaceResolver> {
  bundledResolver ??= loadGazetteer().then(createJobPlaceResolver);
  return bundledResolver;
}
