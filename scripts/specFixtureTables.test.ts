// @vitest-environment node
// SPEC-fixture-schema-drift-guard (1 Jan 2027, approved by the owner): stops new drift between the tables e2e specs
// build by hand and the tables drizzle/schema.ts declares.
//
// The guard is a baseline, not a cleanup. 197 fixture tables across 54 specs already differ from schema.ts, and a test
// that failed on all of them on day one would be deleted within a week. So the current state is recorded, and the test
// fails on the three ways it can change:
//   - a spec hand-builds a schema table that no baseline entry covers (new drift),
//   - a baselined fixture loses a column the schema declares (the #7899 break),
//   - a baseline entry no longer exists (a stale record that would hide the next change).
// Every failure names the spec, the table and the columns, and says to regenerate. The regeneration is a visible diff
// naming each fixture that gained a column, which is the point: the drift is decided by a person, not discovered by CI.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { BASELINE_PATH, baselineOf, digest, readBaseline, scan } from "./specFixtureTables.mjs";

const current = scan();
const recorded = readBaseline();
const now = baselineOf(current.findings);

const key = (spec, table) => `${spec} :: ${table}`;

describe("e2e fixture tables against drizzle/schema.ts", () => {
  // A guard that cannot parse must not read as a clean run: if the analyser stops finding the schema, every comparison
  // below becomes trivially equal and this file would pass while checking nothing.
  it("reads the schema and the specs it is meant to compare", () => {
    expect(current.schemaTables).toBeGreaterThan(150);
    expect(current.specsScanned).toBeGreaterThan(100);
    expect(current.findings.length).toBeGreaterThan(100);
    // The pair that motivated the guard, pinned so a parser regression fails here rather than passing quietly.
    expect(current.findings.some((finding) => finding.spec === "both-roles-prompt.e2e.ts" && finding.table === "operationalActivityLogs")).toBe(true);
  });

  it("has no new hand-built copy of a schema table", () => {
    const added = current.findings.filter(({ spec, table }) => !recorded[spec]?.[table]).map(({ spec, table, missing }) => `${key(spec, table)} (${missing.length} columns missing)`);
    expect(added, `New hand-built copies of a schema table. Either build the table from the real schema, or regenerate the baseline with \`node scripts/specFixtureTables.mjs --write\` and say in the pull request why the copy is right:\n${added.join("\n")}`).toEqual([]);
  });

  it("keeps every baselined fixture in step with the columns the schema declares", () => {
    const drifted = current.findings
      .filter(({ spec, table }) => recorded[spec]?.[table] && recorded[spec][table].digest !== now[spec][table].digest)
      .map(({ spec, table, missing }) => `${key(spec, table)} now misses ${missing.length} column(s): ${missing.join(", ")}`);
    expect(drifted, `A fixture no longer matches the columns its schema table declares. The spec will fail with an unknown-column error in whichever pull request merges next, not in the one that added the column. Add the column to the fixture, or regenerate the baseline with \`node scripts/specFixtureTables.mjs --write\`:\n${drifted.join("\n")}`).toEqual([]);
  });

  it("has no baseline entry that no longer describes a fixture", () => {
    const stale = Object.entries(recorded)
      .flatMap(([spec, tables]) => Object.keys(tables).map((table) => key(spec, table)))
      .filter((name) => {
        const [spec, table] = name.split(" :: ");
        return !now[spec]?.[table];
      });
    expect(stale, `Baseline entries for fixtures that no longer exist. Regenerate with \`node scripts/specFixtureTables.mjs --write\`:\n${stale.join("\n")}`).toEqual([]);
  });

  it("records the baseline it compares against", () => {
    expect(path.basename(BASELINE_PATH)).toBe("spec-fixture-tables.baseline.json");
    expect(readFileSync(BASELINE_PATH, "utf8")).toContain('"entries"');
  });
});
