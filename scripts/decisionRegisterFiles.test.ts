// @vitest-environment node
// docs/decisions/README.md: a decision is a file `docs/decisions/D-<id>.md`, and rows move out of the shared
// table in batches. On 22 Dec 2026 batch one moved D-082 into a file while the picker read only the table, so
// validateAssignments refused the whole task list and main could not hand out work. These pin the readers that
// now read both places.
import { execFileSync } from "node:child_process";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseDecisionFile, parseDecisionRegister, validateAssignments } from "./nextTaskCore.mjs";
import { readRegisterAt } from "./next-task.mjs";
import { assignPendingIds, decisionFileIds, registerIds } from "./decision-id-assign.mjs";

const HEADER = "| ID | Date | Decision | Evidence | Notes | Status |\n|---|---|---|---|---|---|\n";
const row = (id: string, date: string, text: string) => `| ${id} | ${date} | **${text}** | evidence | notes | active |`;
const table = (...rows: string[]) => `# Decisions\n\n${HEADER}${rows.join("\n")}\n`;
const file = (id: string, date: string, title: string, affects = "none") =>
  `---\nid: ${id}\ndate: ${date}\nstatus: active\naffects: ${affects}\n---\n**${title}**\n\nBody.\n`;

const task = (id: string, syncedTo: string) => ({
  id, title: `${id} title`, row: id, packet: "docs/plans/test.md", tier: 2, lane: id,
  branch: `agent/queue/${id.toLowerCase()}`, status: "todo", dependsOn: [] as string[], syncedTo,
});

describe("decision files are register entries", () => {
  it("reads id, date, title and a task-id affects list from a file", () => {
    expect(parseDecisionFile(file("D-1090", "2026-12-22", "The rule.", "PAY-billing-review-outbox-read"))).toEqual({
      id: "D-1090", number: 1090, date: "2026-12-22", title: "The rule.", affects: ["PAY-billing-review-outbox-read"],
    });
  });

  it("reads prose affects as naming no task, and refuses a file without front matter or a bold title", () => {
    expect(parseDecisionFile(file("D-082", "2026-10-20", "Nothing reaches main.", "Amends D-003 and the docs"))?.affects).toBeNull();
    expect(parseDecisionFile("**No front matter.**\n")).toBeNull();
    expect(parseDecisionFile("---\nid: D-001\ndate: 2026-10-14\nstatus: active\naffects: none\n---\nNo bold title.\n")).toBeNull();
  });

  it("merges the table and the files in decision-number order", () => {
    const register = parseDecisionRegister(
      table(row("D-004", "2026-10", "Stays in the table."), row("D-162", "2026-10-23", "Still in the table.")),
      [file("D-001", "2026-10-14", "Moved to a file."), file("D-1090", "2026-12-22", "Written as a file.")],
    );
    expect(register.map(e => e.id)).toEqual(["D-001", "D-004", "D-162", "D-1090"]);
  });

  it("refuses a file that duplicates a table row", () => {
    expect(() => parseDecisionRegister(table(row("D-004", "2026-10", "In the table.")), [file("D-004", "2026-10", "Also a file.")]))
      .toThrow(/duplicate D-004/);
  });

  it("validates a task stamped with a decision that moved to a file, and still refuses an unknown stamp", () => {
    const register = parseDecisionRegister(table(row("D-162", "2026-10-23", "In the table.")), [file("D-082", "2026-10-20", "Moved.")]);
    const doc = { version: 1, repo: "o/r", tasks: [task("A", "D-082"), task("B", "D-999")] };
    const errors = validateAssignments(doc, () => true, register);
    expect(errors).toEqual(["task B: syncedTo D-999 is not an entry in docs/DECISIONS.md"]);
  });

  it("counts file ids when assigning the next free decision id", () => {
    expect(decisionFileIds(path.join(process.cwd(), "docs", "decisions"))).toContain(1093);
    const main = table(row("D-1092", "2026-12-22", "Last table row."));
    expect(registerIds(main, [1093]).next).toBe(1094);
    const assigned = assignPendingIds(`${main}${row("D-PENDING", "2026-12-22", "Mine.")}\n`, [1093]);
    expect(assigned.ids).toEqual(["D-1094"]);
  });
});

describe("readRegisterAt reads the table and the decision files at one commit", () => {
  it("resolves a moved decision at HEAD and returns null when the table is missing", () => {
    const register = readRegisterAt("HEAD");
    expect(register?.some(e => e.id === "D-082")).toBe(true);
    expect(register?.some(e => e.id === "D-162")).toBe(true);
    expect(register?.find(e => e.id === "D-082")?.title).toBeTruthy();
    expect(readRegisterAt("0".repeat(40))).toBeNull();
  });
});
