// D-715: the route a journey event names is normalised against a closed allow-list, because a single-use
// link puts a token in the path and a token must never reach an analytics property.
import { describe, expect, it } from "vitest";
import { normalizeRoute } from "./journeyEvents";

describe("normalizeRoute", () => {
  it.each([
    ["/", "/"],
    ["", "/"],
    ["/jobs", "/jobs"],
    ["/jobs?job=7&q=designer", "/jobs"],
    ["/explore/tcs", "/explore"],
    ["/pricing", "/pricing"],
    ["/plans#packs", "/plans"],
    ["/sign-in", "/sign-in"],
  ])("keeps %s as %s", (input, expected) => {
    expect(normalizeRoute(input)).toBe(expected);
  });

  it("never echoes a token or an unknown path", () => {
    expect(normalizeRoute("/fast/rsc-abc123")).toBe("/fast");
    expect(normalizeRoute("/share-card/8f3a9c2e1b")).toBe("/share-card");
    expect(normalizeRoute("/r/some-private-token")).toBe("/r");
    expect(normalizeRoute("/random/deep/path")).toBe("/other");
  });

  it("strips the query before deciding, so a token in a query never survives either", () => {
    expect(normalizeRoute("/jobs?token=secret")).toBe("/jobs");
    expect(normalizeRoute("/unknown?token=secret")).toBe("/other");
  });
});
