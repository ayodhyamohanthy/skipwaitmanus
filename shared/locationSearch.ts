// LOC-typeahead (D-464): public place suggestions, never coordinates or the server gazetteer.
import { z } from "zod";
import { preferredLocationSchema } from "./jobLocation";

/** Lookup input is bounded separately from a qualified 200-character display label. */
export const LOCATION_SEARCH_QUERY_MAX = 160;
export const LOCATION_SEARCH_LIMIT = 10;

export const locationSuggestionSchema = z.strictObject({
  id: z.string().min(1).max(80),
  kind: z.enum(["city", "region", "country", "remote"]),
  label: preferredLocationSchema,
});
export type LocationSuggestion = z.infer<typeof locationSuggestionSchema>;

export const locationSearchQuerySchema = z.strictObject({
  q: z.string()
    .refine(value => !/[\u0000-\u001f\u007f-\u009f]/.test(value), "Location queries cannot contain control characters")
    .pipe(z.string().trim().min(1).max(LOCATION_SEARCH_QUERY_MAX)),
});

export const locationSearchResponseSchema = z.strictObject({
  suggestions: z.array(locationSuggestionSchema).max(LOCATION_SEARCH_LIMIT)
    .refine(suggestions => new Set(suggestions.map(suggestion => suggestion.id)).size === suggestions.length,
      "Location suggestion ids must be unique"),
});
export type LocationSearchResponse = z.infer<typeof locationSearchResponseSchema>;
