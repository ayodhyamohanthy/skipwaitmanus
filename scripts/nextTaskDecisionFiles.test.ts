// @vitest-environment node
// decisions files (docs/decisions/README.md, 22 Dec 2026): a decision is docs/decisions/D-<id>.md, and the
// picker reads the table rows in docs/DECISIONS.md plus those files as one register, so a task stamped
// against a moved decision (D-082) still validates and a file decision's affects still marks its task.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { mergeDecisionRegister, parseDecisionFile, parseDecisionRegister, validateAssignments } from "./nextTaskCore.mjs";

const root = path.resolve(__dirname, "..");
const read = (p: string) => readFileSync(path.join(root, p), "utf8");
const decisionFiles = () => readdirSync(path.join(root, "docs/decisions")).filter(name => /^D-\d+\.md$/.test(name)).map(name => parseDecisionFile(read(`docs/decisions/${name}`)));
const realRegister = () => mergeDecisionRegister([...parseDecisionRegister(read("docs/DECISIONS.md")), ...decisionFiles()]);

describe("decision files join the picker register", () => {
  it("parses a docs/decisions/D-<id>.md file into the table entry shape", () => {
    const entry = parseDecisionFile(read("docs/decisions/D-1090.md"));
    expect(entry.id).toBe("D-1090");
    expect(entry.number).toBe(1090);
    expect(entry.date).toBe("2026-12-22");
    expect(entry.title).toContain("BILLING-review-outbox-read");
    expect(entry.affects).toEqual(["PAY-billing-review-outbox-read"]);
  });

  it("reads a clean affects list as task ids and prose as none", () => {
    expect(parseDecisionFile(read("docs/decisions/D-1093.md")).affects).toEqual(["REFER-queue-pass-sheet-radiogroup"]);
    expect(parseDecisionFile("---\nid: D-1234\ndate: 2026-12-22\nstatus: active\naffects: —\n---\n**Title**").affects).toBeNull();
  });

  it("rejects a file with no front matter, a bad id, a bad date or no title", () => {
    expect(() => parseDecisionFile("**No front matter**")).toThrow(/front matter/);
    expect(() => parseDecisionFile("---\nid: D-12\ndate: 2026-12-22\n---\n**Title**")).toThrow(/not D-nnn/);
    expect(() => parseDecisionFile("---\nid: D-1234\ndate: December 2026\n---\n**Title**")).toThrow(/not YYYY-MM/);
    expect(() => parseDecisionFile("---\nid: D-1234\ndate: 2026-12-22\n---\nno title")).toThrow(/no title/);
  });

  it("merges the table and the files in id order and refuses a duplicate id", () => {
    const register = realRegister();
    expect(register[0].id).toBe("D-001");
    // A new decision is a new file (docs/decisions/README.md), so the newest id moves; the merge must end on
    // the highest id, never a fixed one.
    expect(register.at(-1).number).toBe(Math.max(...register.map(entry => entry.number)));
    expect(register.at(-1).number).toBeGreaterThanOrEqual(1093);
    expect(register.some(entry => entry.id === "D-082")).toBe(true);
    expect(register.map(entry => entry.number)).toEqual([...register.map(entry => entry.number)].sort((a, b) => a - b));
    expect(() => mergeDecisionRegister([{ id: "D-001", number: 1 }, { id: "D-001", number: 1 }])).toThrow(/duplicate D-001/);
  });

  it("validates the real task list against the merged register (D-082 is an entry again)", () => {
    const doc = JSON.parse(read("docs/plans/assignments.json"));
    expect(validateAssignments(doc, p => existsSync(path.join(root, p)), realRegister())).toEqual([]);
  });
});
