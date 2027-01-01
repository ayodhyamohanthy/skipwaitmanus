// D-514: jobs open in the seeker's own country before they type anything, and "Use my location"
// asks the browser for the nearest city. Contracts shared by the two public routes and the client.
import { z } from "zod";
import { preferredLocationSchema } from "./jobLocation";

/**
 * "Use my location" (MOBILE-near-me, D-468, D-514). On since the owner approved the Privacy sentence
 * below (Dec 12 2026, MOBILE-near-me-release); false is the rollback: the route answers 404 before
 * parsing and no button renders. The country default does not depend on it.
 */
export const NEAR_ME_ENABLED = true;

/** The owner-approved Privacy sentence, shown on /privacy (owner-reserved text; change only with his yes). */
export const NEAR_ME_PRIVACY_SENTENCE =
  "If you tap Use my location, your device's approximate position (rounded to about 10 km) is sent once to pick the nearest city; it is not stored.";

/** Where the saved location came from: shown under the box so a default is never a hidden filter. */
export const LOCATION_SOURCES = ["typed", "network", "device", "cleared"] as const;
export type LocationSource = (typeof LOCATION_SOURCES)[number];
export const locationSourceSchema = z.enum(LOCATION_SOURCES);

export const defaultedPlaceSchema = z.strictObject({
  label: preferredLocationSchema,
  countryCode: z.string().regex(/^[A-Z]{2}$/),
});
export type DefaultedPlace = z.infer<typeof defaultedPlaceSchema>;

/** GET /api/locations/default: the country of the visitor's connection, or null when unknown. */
export const defaultLocationResponseSchema = z.strictObject({ place: defaultedPlaceSchema.nullable() });
export type DefaultLocationResponse = z.infer<typeof defaultLocationResponseSchema>;

/**
 * PERF-jobs-lighthouse (D-1150): the /jobs edge names the connection's country it ranked a first visit by in a
 * head meta of this name (only on that visit's private, no-store page). The app starts in it instead of asking
 * GET /api/locations/default again; both read the same edge country and country name.
 */
export const JOBS_LOCATION_DEFAULT_META = "skipwait-location-default";

/** Rounds to one decimal (about 8-11 km). Applied on the device and again on the server. */
export function roundCoordinate(value: number): number {
  const rounded = Math.round(value * 10) / 10;
  return Object.is(rounded, -0) ? 0 : rounded;
}

const coordinate = (bound: number) => z.number().finite().min(-bound).max(bound).transform(roundCoordinate);

/** POST /api/locations/near body: never a URL, so a position stays out of logs and history. */
export const nearMeRequestSchema = z.strictObject({ lat: coordinate(90), lng: coordinate(180) });
export type NearMeRequest = z.infer<typeof nearMeRequestSchema>;

export const nearMeResponseSchema = z.strictObject({ place: defaultedPlaceSchema.nullable() });
export type NearMeResponse = z.infer<typeof nearMeResponseSchema>;

/** Help line under the location box, by where the value came from. */
export function locationSourceHelp(source: LocationSource | null, hasValue: boolean): string {
  if (!hasValue) return source === "cleared" ? "Showing jobs everywhere. Type a city or country to see jobs there first." : "Optional. Jobs there are shown first.";
  if (source === "network") return "Set from your internet connection's country. Jobs there are shown first. Change it any time.";
  if (source === "device") return "The nearest city to your device. Only the city is kept, on this device; your position is not. Jobs there are shown first.";
  return "Jobs there are shown first.";
}
