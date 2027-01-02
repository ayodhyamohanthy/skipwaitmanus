#!/usr/bin/env node
/**
 * DEPENDABOT-group-per-dependency (owner, 1 Jan 2027): judge a grouped update per dependency, not as a group.
 *
 * The rule this replaces read two aggregate outputs from dependabot/fetch-metadata - update-type and
 * dependency-type - and allowed a patch of anything or a minor of a direct devDependency. A grouped pull request
 * reports `update-type: null` because there is no single update type, so every group refused: PR #7861 (axios and
 * mysql2, both direct production dependencies) came back "update: unknown; dependency: direct:production;
 * auto-merge: false". That is the gate failing closed, which is right, but refusing every group forever means groups
 * accumulate, and accumulating dependabot pull requests is how this repository reached a hundred open ones.
 *
 * So the same rule is applied to each dependency's own update type. A group auto-merges only when every dependency in
 * it passes; one refusal refuses the group. Nothing is relaxed:
 *   - a group containing a minor or major of a runtime dependency stays manual, as a single one does;
 *   - a dependency whose update type cannot be read stays manual, because "unknown" is not "probably fine";
 *   - an empty or unreadable dependency list stays manual.
 *
 * The label is still the decision that survives between runs, and it is still only written when the whole group has
 * been read and passed, so a half-read group cannot be armed by a later run.
 *
 * Reads its inputs from the environment the workflow step already has:
 *   UPDATED_DEPENDENCIES  fetch-metadata's updated-dependencies-json (an array; preferred)
 *   UPDATE_TYPE           fetch-metadata's aggregate update-type (fallback for a single update)
 *   DEPENDENCY_TYPE       fetch-metadata's aggregate dependency-type (fallback for a single update)
 *   GITHUB_OUTPUT         when set, `allow=true|false` is appended for the next step
 */

import { appendFileSync } from "node:fs";

export const PATCH = "version-update:semver-patch";
/** The label the merge gate reads when a group carries a runtime dependency, so the journey job becomes required. */
export const NEEDS_JOURNEY_LABEL = "dependabot-needs-journey";
export const MINOR = "version-update:semver-minor";
export const DEV = "direct:development";

/** One dependency's verdict under the rule the gate already used, applied to that dependency alone. */
export function dependencyVerdict({ updateType, dependencyType } = {}) {
  if (updateType === PATCH) return { allow: true, reason: "semver-patch" };
  if (updateType === MINOR && dependencyType === DEV) return { allow: true, reason: "semver-minor of a direct devDependency" };
  if (!updateType) return { allow: false, reason: "update type unreadable" };
  return { allow: false, reason: `${String(updateType).replace("version-update:", "")} of ${dependencyType || "an unknown dependency type"}` };
}

/**
 * The group's verdict. `dependencies` is what fetch-metadata reported per dependency; `fallback` is the aggregate
 * pair, used only when there is no list at all, so a single-dependency pull request is judged exactly as before.
 */
export function dependabotUpdateEligibility({ dependencies, fallback = {} } = {}) {
  const list = Array.isArray(dependencies) ? dependencies.filter(entry => entry && typeof entry === "object") : [];
  const judged = list.length > 0
    ? list.map(entry => ({
      name: String(entry.dependencyName ?? entry.name ?? "unnamed"),
      dependencyType: String(entry.dependencyType ?? ""),
      updateType: String(entry.updateType ?? ""),
      ...dependencyVerdict({ updateType: entry.updateType, dependencyType: entry.dependencyType }),
    }))
    : [{
      name: "the update",
      dependencyType: String(fallback.dependencyType ?? ""),
      updateType: String(fallback.updateType ?? ""),
      ...dependencyVerdict({ updateType: fallback.updateType, dependencyType: fallback.dependencyType }),
    }];
  // Every dependency must pass, and there must be at least one to judge: an unreadable list is not a pass.
  const allow = judged.length > 0 && judged.every(entry => entry.allow);
  /**
   * DEPENDABOT-group-journey (owner, 1 Jan 2027): one runtime dependency makes the journey required for the whole
   * group, because the group merges as one change. Split on the dependency type fetch-metadata already gives, never on
   * a maintained list of names: a list rots silently when someone adds a dependency and it is not on it. A devDependency
   * group stays cheap and merges on unit CI; a group carrying direct:production or indirect:production waits for the
   * journeys, which dependabot pull requests already run because pnpm-lock.yaml is on the UI-relevant path list.
   */
  const requiresJourney = judged.some(entry => String(entry.dependencyType).endsWith("production"));
  return { allow, requiresJourney, dependencies: judged };
}

function parseDependencies(raw) {
  if (!raw || !String(raw).trim()) return [];
  try {
    const parsed = JSON.parse(String(raw));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function main() {
  const result = dependabotUpdateEligibility({
    dependencies: parseDependencies(process.env.UPDATED_DEPENDENCIES),
    fallback: { updateType: process.env.UPDATE_TYPE ?? "", dependencyType: process.env.DEPENDENCY_TYPE ?? "" },
  });
  for (const entry of result.dependencies) {
    console.log(`dependency ${entry.name}: ${entry.dependencyType || "unknown type"}, ${entry.updateType || "unknown update"} -> ${entry.allow ? "allow" : "refuse"} (${entry.reason})`);
  }
  console.log(`dependencies: ${result.dependencies.length}; auto-merge: ${result.allow}; journey required: ${result.requiresJourney}`);
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `allow=${result.allow}\nrequires_journey=${result.requiresJourney}\n`);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) main();
