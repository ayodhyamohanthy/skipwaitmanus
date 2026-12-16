import { describe, expect, it } from "vitest";
import { loadGazetteer } from "./gazetteer";
import { countryPlace, distanceKm, nearestPlace } from "./nearestPlace";

describe("nearest place from the bundled gazetteer (D-468, D-514)", () => {
  it("names the visitor's country by its edge code, and nothing for unknown, Tor or junk codes", async () => {
    const index = await loadGazetteer();
    expect(countryPlace(index, "IN")).toEqual({ label: "India", countryCode: "IN" });
    expect(countryPlace(index, "us")).toEqual({ label: "United States", countryCode: "US" });
    for (const code of ["XX", "T1", "", null, undefined, "IND", "<s"]) expect(countryPlace(index, code)).toBeNull();
  });
  it("picks the big city near a rounded position, labelled with its region and country", async () => {
    const index = await loadGazetteer();
    expect(nearestPlace(index, 13.0, 77.6)).toEqual({ label: "Bengaluru, Karnataka, India", countryCode: "IN" });
    expect(nearestPlace(index, 51.5, -0.1)?.label).toMatch(/^London, England, United Kingdom$/);
  }, 20_000);
  it("answers null in the open ocean", async () => {
    expect(nearestPlace(await loadGazetteer(), 0, -140)).toBeNull();
  });
  it("measures great-circle distance", () => {
    expect(distanceKm(0, 0, 0, 1)).toBeCloseTo(111.2, 0);
    expect(distanceKm(12.97, 77.59, 12.97, 77.59)).toBe(0);
  });
});
