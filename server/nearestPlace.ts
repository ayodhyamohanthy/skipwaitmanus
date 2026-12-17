// D-468 / D-514: the visitor's country by code, and the nearest city to a rounded position, from the
// bundled gazetteer only. No provider, no storage: coordinates live in one call.
import type { DefaultedPlace } from "../shared/locationDefault";
import type { GazetteerCity, GazetteerIndex, GazetteerPlace } from "./gazetteer";

const EARTH_KM = 6371;
const BIG_CITY = 100_000;
const BIG_RADIUS_KM = 30;
const ANY_RADIUS_KM = 50;

const rad = (degrees: number) => (degrees * Math.PI) / 180;

/** Great-circle distance in kilometres. */
export function distanceKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const a = Math.sin(rad(lat2 - lat1) / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lng2 - lng1) / 2) ** 2;
  return 2 * EARTH_KM * Math.asin(Math.min(1, Math.sqrt(a)));
}

function labelOf(index: GazetteerIndex, place: Readonly<GazetteerPlace>): string {
  const parts = [place.name, ...index.ancestors(place.id).map(ancestor => ancestor.name)];
  return Array.from(new Set(parts)).join(", ");
}

/** The country for a two-letter code (the Worker-set CF-IPCountry), or null for unknown, Tor or unlisted codes. */
export function countryPlace(index: GazetteerIndex, code: string | null | undefined): DefaultedPlace | null {
  if (typeof code !== "string" || !/^[A-Z]{2}$/.test(code.trim().toUpperCase())) return null;
  const upper = code.trim().toUpperCase();
  const country = index.places.find(place => place.kind === "country" && place.countryCode === upper);
  return country ? { label: country.name, countryCode: country.countryCode } : null;
}

/** Nearest city of 100,000+ people within 30 km, else nearest city within 50 km, else null. */
export function nearestPlace(index: GazetteerIndex, lat: number, lng: number): DefaultedPlace | null {
  let big: { city: Readonly<GazetteerCity>; km: number } | null = null;
  let any: { city: Readonly<GazetteerCity>; km: number } | null = null;
  for (const place of index.places) {
    if (place.kind !== "city") continue;
    // A cheap bounding check first: one degree of latitude is about 111 km.
    if (Math.abs(place.latitude - lat) > 0.6) continue;
    const km = distanceKm(lat, lng, place.latitude, place.longitude);
    if (km > ANY_RADIUS_KM) continue;
    if (!any || km < any.km) any = { city: place, km };
    if (place.population >= BIG_CITY && km <= BIG_RADIUS_KM && (!big || km < big.km)) big = { city: place, km };
  }
  const chosen = big ?? any;
  return chosen ? { label: labelOf(index, chosen.city), countryCode: chosen.city.countryCode } : null;
}
