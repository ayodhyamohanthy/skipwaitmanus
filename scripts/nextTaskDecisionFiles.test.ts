// @vitest-environment node
// The one-file register (docs/decisions/D-<id>.md): the picker reads the table and the files together,
// so a row moved out of docs/DECISIONS.md stays a known decision and a task's syncedTo still resolves.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseDecisionFile, parseDecisionRegister, validateAssignments } from "./nextTaskCore.mjs";
import { readRegisterAt } from "./next-task.mjs";

const root = path.resolve(__dirname, "..");
const DECISION_FILE = [
  "---",
  "id: D-082",
  "date: 2026-10-20",
  "status: active",
  "affects: REFER-queue-pass-sheet-radiogroup, QUALITY-referrer-routes-identity",
  "---",
  "**Nothing reaches `main` unless everything is green.**",
  "",
  "Body.",
].join("\n");

describe("one-file decisions in the picker register", () => {
  it("parses a decision file's front matter, bold title and task list", () => {
    expect(parseDecisionFile(DECISION_FILE)).toEqual({
      id: "D-082", number: 82, date: "2026-10-20",
      title: "Nothing reaches main unless everything is green.",
      affects: ["REFER-queue-pass-sheet-radiogroup", "QUALITY-referrer-routes-identity"],
    });
  });

  it("skips a README or an index and free-prose affects", () => {
    expect(parseDecisionFile("# Decisions\n\nNo front matter.")).toBeNull();
    expect(parseDecisionFile("---\nid: D-001\ndate: 2026-10-09\nstatus: active\naffects: Amends D-003 and the AGENTS.md rules\n---\n**A title.**\n")).toMatchObject({ id: "D-001", affects: null });
  });

  it("merges table rows and files by id, in register order, and refuses a duplicate", () => {
    const table = "| D-001 | 2026-10-09 | **First.** | e | a | s |\n| D-003 | 2026-10-10 | **Third.** | e | a | s |";
    const file = "---\nid: D-002\ndate: 2026-10-09\nstatus: active\naffects: none\n---\n**Second.**\n";
    expect(parseDecisionRegister(table, [file]).map(entry => entry.id)).toEqual(["D-001", "D-002", "D-003"]);
    expect(() => parseDecisionRegister(table, [file.replace("D-002", "D-001")])).toThrow(/duplicate D-001/);
  });

  it("reads the table and docs/decisions/D-*.md from the same commit", () => {
    const reads: string[] = [];
    const read = (command: string, ...args: string[]) => {
      reads.push(`${command} ${args.join(" ")}`);
      if (command === "show" && args[0] === "abc:docs/DECISIONS.md") return "| D-001 | 2026-10-09 | **First.** | e | a | s |";
      if (command === "ls-tree") return "D-001.md\nD-082.md\nINDEX.md\nREADME.md";
      if (command === "show" && args[0] === "abc:docs/decisions/D-082.md") return DECISION_FILE;
      return null;
    };
    const register = readRegisterAt("abc", read);
    expect(register?.files).toHaveLength(1);
    expect(reads).toContain("ls-tree --name-only abc:docs/decisions");
    expect(reads).not.toContain("show abc:docs/decisions/README.md");
    expect(readRegisterAt("abc", () => null)).toBeNull();
  });

  it("resolves every syncedTo in the real task list against the table and the decision files", () => {
    const table = readFileSync(path.join(root, "docs/DECISIONS.md"), "utf8");
    const files = readdirSync(path.join(root, "docs/decisions")).filter(name => /^D-\d{3,}\.md$/.test(name)).map(name => readFileSync(path.join(root, "docs/decisions", name), "utf8"));
    const register = parseDecisionRegister(table, files);
    expect(register.some(entry => entry.id === "D-082")).toBe(true);
    const doc = JSON.parse(readFileSync(path.join(root, "docs/plans/assignments.json"), "utf8"));
    expect(validateAssignments(doc, () => true, register)).toEqual([]);
  });
});
