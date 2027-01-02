// @vitest-environment node
// decisions files (docs/decisions/README.md, 22 Dec 2026): a decision is docs/decisions/D-<id>.md, and the
// picker reads the table rows in docs/DECISIONS.md plus those files as one register, so a task stamped
// against a moved decision (D-082) still validates and a file decision's affects still marks its task.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { readRowRegister } from "./nextTaskCore.mjs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { compareDecisionIds, decisionIdFromFileName, mergeDecisionRegister, nextDecisionId, parseDecisionFile, parseDecisionRegister, validateAssignments } from "./nextTaskCore.mjs";

const root = path.resolve(__dirname, "..");
const read = (p: string) => readFileSync(path.join(root, p), "utf8");
const decisionFiles = () => readdirSync(path.join(root, "docs/decisions")).filter(name => decisionIdFromFileName(name) !== null).map(name => parseDecisionFile(read(`docs/decisions/${name}`)));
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
    // The last entry is the highest-numbered decision across the table and the files, whatever id landed last:
    // a hardcoded id here went red on main the moment D-1095 landed as a file (22 Dec 2026).
    // D-7663: "highest" and "in order" compare the ids' digits, never the float `number` (ids above 2^53 collapse).
    const highest = [...parseDecisionRegister(read("docs/DECISIONS.md")), ...decisionFiles()]
      .reduce((max, entry) => (compareDecisionIds(entry.id, max) > 0 ? entry.id : max), "");
    expect(register[0].id).toBe("D-001");
    expect(register.at(-1).id).toBe(highest);
    expect(register.some(entry => entry.id === "D-082")).toBe(true);
    expect(register.map(entry => entry.id)).toEqual([...register.map(entry => entry.id)].sort(compareDecisionIds));
    expect(() => mergeDecisionRegister([{ id: "D-001", number: 1 }, { id: "D-001", number: 1 }])).toThrow(/duplicate D-001/);
  });

  it("orders two ids that differ only past the 16th digit as distinct (D-7663)", () => {
    // Number("5000000000000000000001") === Number("5000000000000000000000") made the old sort comparator return 0:
    // the newer id stayed ahead of the older one. The ids must come out in order whatever the input order.
    const newer = parseDecisionFile("---\nid: D-5000000000000000000001\ndate: 2026-12-31\nstatus: active\naffects: none\n---\n**Newer**");
    const older = parseDecisionFile("---\nid: D-5000000000000000000000\ndate: 2026-12-31\nstatus: active\naffects: none\n---\n**Older**");
    expect(mergeDecisionRegister([newer, older]).map(entry => entry.id)).toEqual(["D-5000000000000000000000", "D-5000000000000000000001"]);
    expect(mergeDecisionRegister([older, newer]).map(entry => entry.id)).toEqual(["D-5000000000000000000000", "D-5000000000000000000001"]);
    expect(compareDecisionIds("D-5000000000000000000001", "D-5000000000000000000000")).toBeGreaterThan(0);
    expect(compareDecisionIds("D-5000000000000000000000", "D-5000000000000000000001")).toBeLessThan(0);
    expect(nextDecisionId(["D-5000000000000000000000"])).toBe("D-5000000000000000000001");
  });

  it("validates the real task list against the merged register (D-082 is an entry again)", () => {
    const doc = readRowRegister(path.join(root, "docs/plans/rows"));
    expect(validateAssignments(doc, p => existsSync(path.join(root, p)), realRegister())).toEqual([]);
  });
});
