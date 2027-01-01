// @vitest-environment node
// DEPENDABOT-group-per-dependency (owner, 1 Jan 2027): a grouped update is judged per dependency, and the group is
// allowed only when every dependency in it passes. These pin both halves: the per-dependency rule is the one the gate
// already used, and nothing about the group path relaxes it.
import { describe, expect, it } from "vitest";
import { dependabotUpdateEligibility, dependencyVerdict } from "./dependabotUpdateEligibility.mjs";

const dep = (name, dependencyType, updateType) => ({ dependencyName: name, dependencyType, updateType });

describe("the per-dependency rule", () => {
  it("allows a patch of anything", () => {
    expect(dependencyVerdict({ updateType: "version-update:semver-patch", dependencyType: "direct:production" }).allow).toBe(true);
    expect(dependencyVerdict({ updateType: "version-update:semver-patch", dependencyType: "indirect" }).allow).toBe(true);
  });

  it("allows a minor only of a direct devDependency", () => {
    expect(dependencyVerdict({ updateType: "version-update:semver-minor", dependencyType: "direct:development" }).allow).toBe(true);
    expect(dependencyVerdict({ updateType: "version-update:semver-minor", dependencyType: "direct:production" }).allow).toBe(false);
    expect(dependencyVerdict({ updateType: "version-update:semver-minor", dependencyType: "indirect" }).allow).toBe(false);
  });

  it("refuses a major of anything, and refuses an unreadable update type", () => {
    expect(dependencyVerdict({ updateType: "version-update:semver-major", dependencyType: "direct:development" }).allow).toBe(false);
    expect(dependencyVerdict({ updateType: null, dependencyType: "direct:production" }).allow).toBe(false);
    expect(dependencyVerdict({}).allow).toBe(false);
  });
});

describe("the group", () => {
  it("allows a group where every dependency is a patch", () => {
    const result = dependabotUpdateEligibility({ dependencies: [dep("axios", "direct:production", "version-update:semver-patch"), dep("mysql2", "direct:production", "version-update:semver-patch")] });
    expect(result.allow).toBe(true);
    expect(result.dependencies.map(entry => entry.name)).toEqual(["axios", "mysql2"]);
  });

  it("refuses the whole group when one dependency fails, and names which", () => {
    const result = dependabotUpdateEligibility({ dependencies: [dep("axios", "direct:production", "version-update:semver-patch"), dep("mysql2", "direct:production", "version-update:semver-major")] });
    expect(result.allow).toBe(false);
    expect(result.dependencies.filter(entry => !entry.allow).map(entry => entry.name)).toEqual(["mysql2"]);
  });

  it("refuses a group containing an unreadable update type, because unknown is not probably fine", () => {
    const result = dependabotUpdateEligibility({ dependencies: [dep("axios", "direct:production", "version-update:semver-patch"), dep("mysql2", "direct:production", null)] });
    expect(result.allow).toBe(false);
  });

  it("refuses an empty list rather than reading it as nothing to object to", () => {
    expect(dependabotUpdateEligibility({ dependencies: [] }).allow).toBe(false);
    expect(dependabotUpdateEligibility({ dependencies: null }).allow).toBe(false);
  });

  it("judges a single update from the aggregate pair when there is no list, exactly as before", () => {
    expect(dependabotUpdateEligibility({ dependencies: [], fallback: { updateType: "version-update:semver-patch", dependencyType: "direct:production" } }).allow).toBe(true);
    expect(dependabotUpdateEligibility({ dependencies: [], fallback: { updateType: "version-update:semver-minor", dependencyType: "direct:production" } }).allow).toBe(false);
    expect(dependabotUpdateEligibility({ dependencies: [], fallback: { updateType: null, dependencyType: "direct:production" } }).allow).toBe(false);
  });

  it("still allows a group of devDependency minors, which is what the rule was written for", () => {
    const result = dependabotUpdateEligibility({ dependencies: [dep("vitest", "direct:development", "version-update:semver-minor"), dep("typescript", "direct:development", "version-update:semver-minor")] });
    expect(result.allow).toBe(true);
  });

  it("marks a group as needing the journeys when any dependency is a runtime one", () => {
    expect(dependabotUpdateEligibility({ dependencies: [dep("axios", "direct:production", "version-update:semver-patch")] }).requiresJourney).toBe(true);
    expect(dependabotUpdateEligibility({ dependencies: [dep("left-pad", "indirect:production", "version-update:semver-patch")] }).requiresJourney).toBe(true);
    expect(dependabotUpdateEligibility({ dependencies: [dep("vitest", "direct:development", "version-update:semver-minor")] }).requiresJourney).toBe(false);
    expect(dependabotUpdateEligibility({ dependencies: [dep("vitest", "direct:development", "version-update:semver-minor"), dep("mysql2", "direct:production", "version-update:semver-patch")] }).requiresJourney).toBe(true);
  });
});
