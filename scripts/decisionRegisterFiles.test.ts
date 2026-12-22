// @vitest-environment node
// docs/decisions/README.md (22 Dec 2026): a decision is a file docs/decisions/D-<id>.md with four front-matter
// fields and a bold one-line title. The picker reads the table rows in docs/DECISIONS.md plus those files as one
// register (D-202); after the first 149 rows moved, a table-only reader stopped on syncedTo D-082.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { mergeDecisionRegister, parseDecisionFile, parseDecisionRegisterWithFiles, validateAssignments } from "./nextTaskCore.mjs";
import { readDecisionRegister } from "./next-task.mjs";

const root = path.resolve(__dirname, "..");
const file = (id: string, affects = "TASK-A") => [
  "---",
  `id: ${id}`,
  "date: 2026-12-22",
  "status: active",
  `affects: ${affects}`,
  "---",
  "**A decision written as a file.**",
  "",
  "Body.",
].join("\n");

describe("docs/decisions decision files", () => {
  it("reads id, date, title and a comma-separated affects list", () => {
    const entry = parseDecisionFile(file("D-1095", "TASK-A, TASK-B"), "docs/decisions/D-1095.md");
    expect(entry).toEqual({ id: "D-1095", number: 1095, date: "2026-12-22", title: "A decision written as a file.", affects: ["TASK-A", "TASK-B"] });
  });

  it("keeps a nested bold word in the title and cuts it to 160 characters", () => {
    const nested = file("D-1095").replace("**A decision written as a file.**", "**Be the **global** site for job referrals.**");
    expect(parseDecisionFile(nested, "D-1095.md").title).toBe("Be the global site for job referrals.");
    const long = file("D-1095").replace("**A decision written as a file.**", `**${"x".repeat(200)}**`);
    expect(parseDecisionFile(long, "D-1095.md").title).toHaveLength(160);
  });

  it("reads None as [], a dash or free text as null, never as task ids", () => {
    expect(parseDecisionFile(file("D-1095", "None"), "D-1095.md").affects).toEqual([]);
    expect(parseDecisionFile(file("D-1095", "—"), "D-1095.md").affects).toBeNull();
    expect(parseDecisionFile(file("D-1095", "Affects `AGENTS.md`, `CLAUDE.md` and the docs"), "D-1095.md").affects).toBeNull();
    expect(parseDecisionFile(file("D-1095", "Amends D-003 (still straight to `main`) and D-073"), "D-1095.md").affects).toBeNull();
  });

  it("throws, naming the file, on missing front matter, a bad id, a bad date or no title", () => {
    expect(() => parseDecisionFile("no front matter", "docs/decisions/D-1.md")).toThrow(/docs\/decisions\/D-1\.md: decision file has no front matter/);
    expect(() => parseDecisionFile(file("D-12"), "docs/decisions/D-12.md")).toThrow(/not D-nnn or D-nnnn/);
    expect(() => parseDecisionFile(file("D-1095").replace("date: 2026-12-22", "date: December 22"), "docs/decisions/D-1095.md")).toThrow(/not YYYY-MM or YYYY-MM-DD/);
    expect(() => parseDecisionFile(file("D-1095").replace("**A decision written as a file.**", ""), "docs/decisions/D-1095.md")).toThrow(/has no title/);
  });
});

describe("one register from the table and the files", () => {
  const table = [
    "| D-004 | 2026-10 | **Four** | e | — | adopted |",
    "| D-162 | 2026-10-23 | **One six two** | e | Affects tasks: TASK-B. | adopted |",
  ].join("\n");

  it("merges table rows and files oldest id first", () => {
    const register = parseDecisionRegisterWithFiles(table, [
      { name: "docs/decisions/D-082.md", text: file("D-082", "None") },
      { name: "docs/decisions/D-1095.md", text: file("D-1095", "TASK-A") },
    ]);
    expect(register.map(e => e.id)).toEqual(["D-004", "D-082", "D-162", "D-1095"]);
    expect(register.find(e => e.id === "D-082").affects).toEqual([]);
    expect(register.find(e => e.id === "D-1095").affects).toEqual(["TASK-A"]);
  });

  it("throws on a duplicate id across the table and the files", () => {
    expect(() => mergeDecisionRegister([
      { id: "D-082", number: 82, date: "2026-10-20", title: "a", affects: null },
      { id: "D-082", number: 82, date: "2026-10-20", title: "b", affects: null },
    ])).toThrow(/duplicate D-082/);
  });

  it("readDecisionRegister reads the table and docs/decisions files from one commit", () => {
    const files: Record<string, string> = {
      "docs/DECISIONS.md": table,
      "docs/decisions/D-082.md": file("D-082", "None"),
      "docs/decisions/INDEX.md": "# index",
      "docs/decisions/README.md": "# readme",
    };
    const read = (...args: string[]) => {
      if (args[0] === "show") return files[args[1].slice(args[1].indexOf(":") + 1)] ?? null;
      if (args[0] === "ls-tree") return Object.keys(files).filter(p => p.startsWith("docs/decisions/")).join("\n");
      return null;
    };
    const register = readDecisionRegister("a".repeat(40), read);
    expect(register.map(e => e.id)).toEqual(["D-004", "D-082", "D-162"]);
    expect(readDecisionRegister("a".repeat(40), () => null)).toBeNull();
  });

  it("the real register includes the moved decisions and validates the real task list", () => {
    const dir = path.join(root, "docs/decisions");
    const register = parseDecisionRegisterWithFiles(
      readFileSync(path.join(root, "docs/DECISIONS.md"), "utf8"),
      readdirSync(dir).filter(name => /^D-\d+\.md$/.test(name)).map(name => ({ name, text: readFileSync(path.join(dir, name), "utf8") })),
    );
    expect(register.some(e => e.id === "D-082")).toBe(true);
    expect(register.at(-1).number).toBeGreaterThanOrEqual(1093);
    const doc = JSON.parse(readFileSync(path.join(root, "docs/plans/assignments.json"), "utf8"));
    expect(validateAssignments(doc, () => true, register)).toEqual([]);
  });
});
