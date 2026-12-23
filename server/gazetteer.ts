import { readFile } from "node:fs/promises";
import { z } from "zod";

const name = z.string().trim().min(1).max(200);
const countryCode = z.string().regex(/^[A-Z]{2}$/);
const regionCode = z.string().regex(/^[A-Z]{2}\.[A-Za-z0-9-]+$/);
const common = {
  id: z.number().int().positive().safe(), name, asciiName: name,
  aliases: z.array(name).max(1000), countryCode,
  population: z.number().int().nonnegative().safe(),
};
const coordinate = (bound: number) => z.number().min(-bound).max(bound)
  .refine(value => Math.abs(value * 100 - Math.round(value * 100)) < 1e-8, "Coordinates require at most two decimals");
const countrySchema = z.strictObject({ kind: z.literal("country"), ...common });
const regionSchema = z.strictObject({ kind: z.literal("region"), ...common, regionCode });
const citySchema = z.strictObject({
  kind: z.literal("city"), ...common, regionCode: regionCode.nullable(),
  latitude: coordinate(90), longitude: coordinate(180),
  featureCode: z.enum(["PPL", "PPLA", "PPLA2", "PPLA3", "PPLA4", "PPLA5", "PPLC", "PPLG"]),
});
export const placeSchema = z.discriminatedUnion("kind", [countrySchema, regionSchema, citySchema]);
export type GazetteerPlace = z.infer<typeof placeSchema>;
export type GazetteerCountry = z.infer<typeof countrySchema>;
export type GazetteerRegion = z.infer<typeof regionSchema>;
export type GazetteerCity = z.infer<typeof citySchema>;
const sourceNames = ["cities15000.zip", "admin1CodesASCII.txt", "countryInfo.txt"] as const;
const sourceSchema = z.strictObject({
  file: z.enum(sourceNames), url: z.url(), sha256: z.string().regex(/^[a-f0-9]{64}$/),
}).refine(source => source.url === `https://download.geonames.org/export/dump/${source.file}`, "Unexpected GeoNames source");

/** One contract for the generator, the checked-in artifact and every server consumer. */
export const gazetteerSchema = z.strictObject({
  version: z.literal(1), attribution: z.literal("Place data: GeoNames"),
  license: z.literal("https://creativecommons.org/licenses/by/4.0/"),
  modified: z.literal("Filtered, normalized and coordinates rounded to two decimals."),
  sources: z.array(sourceSchema).length(3), places: z.array(placeSchema).min(1).max(100000),
}).superRefine((data, ctx) => {
  const ids = new Set<number>();
  const countries = new Set<string>();
  const regions = new Set<string>();
  const issue = (message: string) => ctx.addIssue({ code: "custom", message });
  if (new Set(data.sources.map(source => source.file)).size !== 3) issue("Duplicate sources");
  for (const place of data.places) {
    if (ids.has(place.id)) issue(`Duplicate place id ${place.id}`);
    ids.add(place.id);
    if (place.kind === "country") {
      if (countries.has(place.countryCode)) issue(`Duplicate country ${place.countryCode}`);
      countries.add(place.countryCode);
    }
    if (place.kind === "region") {
      if (regions.has(place.regionCode)) issue(`Duplicate region ${place.regionCode}`);
      regions.add(place.regionCode);
    }
    if (place.kind !== "country" && place.regionCode && !place.regionCode.startsWith(`${place.countryCode}.`)) issue(`Wrong region country for ${place.id}`);
  }
  for (const place of data.places) {
    if (!countries.has(place.countryCode)) issue(`Missing country for ${place.id}`);
    if (place.kind === "city" && place.regionCode && !regions.has(place.regionCode)) issue(`Missing region for ${place.id}`);
  }
});
export type GazetteerData = z.infer<typeof gazetteerSchema>;
export interface GazetteerMatch {
  readonly place: Readonly<GazetteerPlace>;
  readonly country: Readonly<GazetteerCountry>;
  readonly region: Readonly<GazetteerRegion> | null;
  readonly label: string;
}
export interface GazetteerSearchOptions {
  readonly limit?: number;
  readonly countryCode?: string;
  readonly kinds?: readonly GazetteerPlace["kind"][];
  readonly exact?: boolean;
}
export interface GazetteerIndex {
  readonly places: readonly Readonly<GazetteerPlace>[];
  get(id: number): Readonly<GazetteerPlace> | null;
  search(query: string, options?: GazetteerSearchOptions): readonly GazetteerMatch[];
  ancestors(id: number): readonly Readonly<GazetteerPlace>[];
}

// Keep letters in every script; do not reduce a non-Latin city to an empty query.
const marks = new RegExp("\\p{M}", "gu");
const nonLetters = new RegExp("[^\\p{L}\\p{N}]+", "gu");
const fold = (value: string) => value.normalize("NFKD").replace(marks, "").toLowerCase().replace(nonLetters, " ").trim();
const termsOf = (place: GazetteerPlace) => Array.from(new Set([place.name, place.asciiName, ...place.aliases].map(fold).filter(Boolean)));


/** No network or persistence: indexes a validated snapshot without exposing mutable source rows. */
export function createGazetteer(data: GazetteerData): GazetteerIndex {
  const validated = gazetteerSchema.parse(data);
  const places = Object.freeze(validated.places.map(place => {
    Object.freeze(place.aliases);
    return Object.freeze(place);
  }));
  const byId = new Map(places.map(place => [place.id, place]));
  const countries = new Map(places.filter(place => place.kind === "country").map(place => [place.countryCode, place]));
  const regions = new Map(places.filter(place => place.kind === "region").map(place => [place.regionCode, place]));
  const namesById = new Map(places.map(place => [place.id, termsOf(place)]));
  const entries = places.map(place => {
    const country = countries.get(place.countryCode);
    if (!country) throw new Error(`Missing country for ${place.id}`);
    const region = place.kind === "city" && place.regionCode ? regions.get(place.regionCode) ?? null : null;
    const label = Array.from(new Set([place.name, region?.name, place.kind === "country" ? null : country.name].filter(part => part))).join(", ");
    return { match: Object.freeze({ place, country, region, label }), terms: namesById.get(place.id) ?? [], qualifiers: [...(namesById.get(country.id) ?? []), ...(region ? namesById.get(region.id) ?? [] : [])] };
  });
  const exactTerms = new Map<string, typeof entries>();
  for (const entry of entries) for (const term of entry.terms) {
    const rows = exactTerms.get(term) ?? [];
    rows.push(entry); exactTerms.set(term, rows);
  }
  const get = (id: number) => byId.get(id) ?? null;
  const ancestors = (id: number): readonly Readonly<GazetteerPlace>[] => {
    const place = get(id);
    if (!place || place.kind === "country") return [];
    const country = countries.get(place.countryCode);
    const region = place.kind === "city" && place.regionCode ? regions.get(place.regionCode) : null;
    return Object.freeze([...(region ? [region] : []), ...(country ? [country] : [])]);
  };
  const search = (query: string, options: GazetteerSearchOptions = {}): readonly GazetteerMatch[] => {
    const limit = options.limit ?? 10;
    if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw new RangeError("Gazetteer limit must be 1–50");
    if (query.length > 160) return [];
    const [term, ...qualifiers] = query.split(",").map(fold);
    if (!term) return [];
    const candidates = options.exact ? exactTerms.get(term) ?? [] : entries;
    return candidates.flatMap(entry => {
      const { place } = entry.match;
      if (options.countryCode && place.countryCode !== options.countryCode.toUpperCase()) return [];
      if (options.kinds && !options.kinds.includes(place.kind)) return [];
      if (qualifiers.some(part => !part || !entry.qualifiers.includes(part))) return [];
      const exact = entry.terms.includes(term);
      if (!exact && (options.exact || !entry.terms.some(name => name.startsWith(term)))) return [];
      return [{ match: entry.match, rank: exact ? 0 : 1 }];
    }).sort((a, b) => a.rank - b.rank || b.match.place.population - a.match.place.population || a.match.place.id - b.match.place.id)
      .slice(0, limit).map(row => row.match);
  };
  return Object.freeze({ places, get, search, ancestors });
}

let bundled: Promise<GazetteerIndex> | undefined;
/** Build copies data beside the server bundle; native reads avoid browser/compiler JSON transforms. */
export function loadGazetteer(): Promise<GazetteerIndex> {
  if (!bundled) {
    const loading = readFile(new URL("./data/gazetteer.json", import.meta.url), "utf8")
      .then(text => createGazetteer(JSON.parse(text)));
    bundled = loading;
    void loading.catch(() => {
      if (bundled === loading) bundled = undefined;
    });
  }
  return bundled;
}
