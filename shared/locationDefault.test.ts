import { describe, expect, it } from "vitest";
import { defaultLocationResponseSchema, locationSourceHelp, nearMeRequestSchema, roundCoordinate } from "./locationDefault";

describe("location default contracts (D-514)", () => {
  it("rounds a position to one decimal, never to negative zero", () => {
    expect(roundCoordinate(12.9716)).toBe(13); expect(roundCoordinate(77.5946)).toBe(77.6);
    expect(Object.is(roundCoordinate(-0.04), 0)).toBe(true);
    expect(nearMeRequestSchema.parse({ lat: 12.9716, lng: -0.1278 })).toEqual({ lat: 13, lng: -0.1 });
  });
  it("refuses non-finite numbers and unknown keys", () => {
    expect(nearMeRequestSchema.safeParse({ lat: Number.NaN, lng: 0 }).success).toBe(false);
    expect(nearMeRequestSchema.safeParse({ lat: 0, lng: 0, at: 1 }).success).toBe(false);
    expect(defaultLocationResponseSchema.safeParse({ place: { label: "India", countryCode: "in" } }).success).toBe(false);
  });
  it("says where a location came from, so a default is never a hidden filter", () => {
    expect(locationSourceHelp("network", true)).toMatch(/internet connection's country/);
    expect(locationSourceHelp("device", true)).toMatch(/your position is not/);
    expect(locationSourceHelp("cleared", false)).toMatch(/everywhere/);
    expect(locationSourceHelp(null, false)).toBe("Optional. Jobs there are shown first.");
  });
});
