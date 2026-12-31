// @vitest-environment node
import { describe, expect, it } from "vitest";
import { decisionIdViolations } from "./decision-id-check.mjs";
import { assignPendingIds, registerIds } from "./decision-id-assign.mjs";

// decisions files (docs/decisions/README.md): a decision is a file now and the migration moves rows in batches, so
// an id assigned or checked from the table alone takes or reuses a number a file already holds. Incident, 22 Dec
// 2026: the picker read only the table and stopped handing out any work (#4601, reverted the same morning).
const row = (id: string, title = "A decision") => `| ${id} | 2026-12-01 | **${title}** | evidence | Affects task: none. | adopted |`;
const table = (...rows: string[]) => ["# Decisions", "", "| ID | Date | Decision | Evidence | Affects | Sync |", "|---|---|---|---|---|---|", ...rows, ""].join("\n");
const file = (id: string, title = "A decision") => ({ id, number: Number(id.slice(2)), title, date: "2026-12-01", affects: null });

describe("decision ids are assigned and checked against the files too", () => {
  it("assigns the next id above a decision that lives as a file", () => {
    const text = table(row("D-001"), "| D-PENDING | 2026-12-22 | **Pending** | e | Affects task: none. | adopted |");
    expect(registerIds(text).next).toBe(2n);
    // D-002 is a file, so the pending row must not take it.
    expect(registerIds(text, [file("D-002")]).next).toBe(3n);
    const { ids } = assignPendingIds(text, [file("D-002")]);
    expect(ids).toEqual(["D-003"]);
  });

  it("still counts ids when the register has a malformed row", () => {
    const text = `${table(row("D-001"))}\n| D-9 | 2026-12-01 | **Bad** | e | — | adopted |`;
    expect(registerIds(text, [file("D-500")]).next).toBe(501n);
  });

  it("fails a branch that adds a decision file with an id origin/main already uses", () => {
    const main = table(row("D-001", "One"));
    const violations = decisionIdViolations({
      base: main, main, head: main,
      mainFiles: [file("D-002", "Two")], headFiles: [file("D-002", "Two")],
    });
    expect(violations).toEqual([]);
    const collision = decisionIdViolations({
      base: main, main, head: main,
      mainFiles: [file("D-002", "Two")], headFiles: [file("D-002", "Something else")],
    });
    expect(collision.join(" ")).toContain("D-002 is already used on origin/main by a different decision");
  });

  it("fails a branch whose decision file repeats an id its own table already has", () => {
    const main = table(row("D-001", "One"));
    const head = table(row("D-001", "One"), row("D-002", "Two"));
    const violations = decisionIdViolations({ base: main, main, head, headFiles: [file("D-002", "Two")] });
    expect(violations.join(" ")).toContain("D-002 appears 2 times in the decision register on this head");
  });
});
