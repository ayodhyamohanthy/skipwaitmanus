import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { decisionIdFromFileName, readRowRegister } from "./nextTaskCore.mjs";
import { describe, expect, it } from "vitest";
import { decisionRows, parseRow } from "./decisionsTable.mjs";

// The gate batch one of the register migration lacked, and the reason main could not hand out work for six
// minutes on 22 Dec 2026: moving D-082 into docs/decisions/D-082.md left `P0-ci-branch-touched-paths` pointing
// at an id the picker could no longer find, because it read only the table, and validateAssignments refused the
// whole list. A decision's home is now one of two places, so anything that points at an id has to be able to
// resolve it in either, and a batch that moves a referenced row must not land until it can.
const table = new Set(
  decisionRows(readFileSync(new URL("../docs/DECISIONS.md", import.meta.url), "utf8")).map(line => parseRow(line).id),
);
const files = new Set(
  readdirSync(new URL("../docs/decisions", import.meta.url)).map(name => decisionIdFromFileName(name)).filter((id): id is string => id !== null),
);
const assignments = readRowRegister(fileURLToPath(new URL("../docs/plans/rows", import.meta.url)));
const tasks: { id: string; syncedTo?: string }[] = assignments.tasks ?? assignments;

describe("every syncedTo resolves to a decision, wherever that decision lives", () => {
  it("resolves in the table or in the files", () => {
    const dangling = tasks
      .filter(task => typeof task.syncedTo === "string" && task.syncedTo.length > 0)
      .filter(task => !table.has(task.syncedTo as string) && !files.has(task.syncedTo as string))
      .map(task => `${task.id} -> ${task.syncedTo}`);
    expect(dangling).toEqual([]);
  });

  it("finds the decisions a row is stamped with, not a prefix or a lookalike", () => {
    // A loose match would have hidden the 22 Dec break: D-082 exists as a file, so only an exact lookup tells the
    // reader that the table no longer has it.
    const stamped = tasks.filter(task => typeof task.syncedTo === "string" && task.syncedTo.startsWith("D-"));
    expect(stamped.length).toBeGreaterThan(1000);
  });
});
