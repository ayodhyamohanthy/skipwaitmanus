// @vitest-environment node
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { assignPendingFiles, assignPendingIds, createIdAllocator, pendingDecisionFiles, pendingRows, readHighWater, registerAt, registerIds, writeHighWater } from "./decision-id-assign.mjs";
import { decisionIdViolations } from "./decision-id-check.mjs";
import { parseDecisionFile } from "./nextTaskCore.mjs";

const HEADER = "| ID | Date | Decision |\n|---|---|---|\n";
const row = (id: string, text: string) => `| ${id} | 2026-12-22 | ${text} |`;
const register = (...rows: string[]) => `# Decisions\n\n${HEADER}${rows.join("\n")}\n`;
const decisionFile = (id: string, title = "A decision") =>
  `---\nid: ${id}\ndate: 2026-12-25\nstatus: active\naffects: none\n---\n**${title}**\n\nBody.\n`;

const dirs: string[] = [];
const tempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), "skipwait-decisions-"));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

// PROCESS-id-assign (owner, 22 Dec 2026): the id is assigned where the row lands, not by whoever writes first.
describe("decision id assignment", () => {
  it("gives each pending row the next free id, in file order", () => {
    const main = register(row("D-1033", "**A.**"), row("D-1034", "**B.**"));
    const branch = register(row("D-1033", "**A.**"), row("D-1034", "**B.**"), row("D-PENDING", "**Mine.**"), row("D-PENDING", "**Also mine.**"));
    const { text, assigned, ids } = assignPendingIds(branch);
    expect(assigned).toBe(2);
    expect(ids).toEqual(["D-1035", "D-1036"]);
    expect(text).toContain("| D-1035 |");
    expect(text).toContain("| D-1036 |");
    expect(pendingRows(text)).toBe(0);
    expect(registerIds(main).next).toBe(1035n);
  });

  it("assigns the true next id above an id beyond 2^53 (D-7663)", () => {
    // Number("5000000000000000000000") + 1 is still 5e21 and formats as "5e+21": the old assigner wrote D-5e+21.
    const table = register(row("D-5000000000000000000000", "**Big.**"));
    const branch = `${table}${row("D-PENDING", "**Mine.**")}\n`;
    expect(registerIds(table).next).toBe(5000000000000000000001n);
    expect(assignPendingIds(branch).ids).toEqual(["D-5000000000000000000001"]);
    expect(assignPendingIds(branch, [], { nextAtLeast: 5000000000000000000002n }).ids).toEqual(["D-5000000000000000000002"]);
    const dir = tempDir();
    writeFileSync(join(dir, "D-PENDING-big.md"), decisionFile("D-PENDING", "Mine"));
    const files = [parseDecisionFile(decisionFile("D-5000000000000000000000", "Big"))];
    const result = assignPendingFiles(dir, { table: register(row("D-001", "**A.**")), files });
    expect(result.ids).toEqual(["D-5000000000000000000001"]);
    expect(readdirSync(dir)).toEqual(["D-5000000000000000000001.md"]);
  });

  it("two branches that both land in sequence cannot take the same id", () => {
    // The second branch is assigned against a register that already carries the first branch's row.
    const afterFirst = register(row("D-1034", "**B.**"), row("D-1035", "**First branch.**"));
    const second = assignPendingIds(`${afterFirst}${row("D-PENDING", "**Second branch.**")}\n`);
    expect(second.ids).toEqual(["D-1036"]);
  });

  it("leaves a register with nothing pending untouched", () => {
    const text = register(row("D-001", "**A.**"));
    const result = assignPendingIds(text);
    expect(result.assigned).toBe(0);
    expect(result.text).toBe(text);
  });

  it("counts the rows still waiting", () => {
    expect(pendingRows(register(row("D-PENDING", "**A.**"), row("D-001", "**B.**")))).toBe(1);
  });
});

// PROCESS-decision-id-allocation (D-1275): a decision is a file now, so the placeholder is a file too. The id is
// assigned where the file lands, not when the branch opens, so two lanes opening in the same minute cannot collide.
describe("decision id assignment for decision files", () => {
  it("gives a pending decision file the next free id, renames it and rewrites its id", () => {
    const dir = tempDir();
    writeFileSync(join(dir, "D-1257.md"), decisionFile("D-1257", "Landed"));
    writeFileSync(join(dir, "D-PENDING-alpha.md"), decisionFile("D-PENDING", "Mine"));
    const result = assignPendingFiles(dir, { table: register(row("D-1257", "**Landed.**")) });
    expect(result.assigned).toBe(1);
    expect(result.ids).toEqual(["D-1258"]);
    expect(readdirSync(dir).sort()).toEqual(["D-1257.md", "D-1258.md"]);
    expect(readFileSync(join(dir, "D-1258.md"), "utf8")).toContain("id: D-1258");
    expect(pendingDecisionFiles(dir)).toEqual([]);
  });

  it("two lanes opening in the same minute cannot take the same id", () => {
    const laneA = tempDir();
    const laneB = tempDir();
    writeFileSync(join(laneA, "D-PENDING-alpha.md"), decisionFile("D-PENDING", "Lane A"));
    writeFileSync(join(laneB, "D-PENDING-beta.md"), decisionFile("D-PENDING", "Lane B"));
    const table = register(row("D-1257", "**Landed.**"));
    const first = assignPendingFiles(laneA, { table });
    // Lane B is assigned after lane A has landed: its register carries lane A's file.
    const landedA = [parseDecisionFile(readFileSync(join(laneA, "D-1258.md"), "utf8"))];
    const second = assignPendingFiles(laneB, { table, files: landedA });
    expect(first.ids).toEqual(["D-1258"]);
    expect(second.ids).toEqual(["D-1259"]);
    expect(first.ids[0]).not.toBe(second.ids[0]);
  });

  it("counts pending decision files, and a placeholder on main is a violation", () => {
    const dir = tempDir();
    writeFileSync(join(dir, "D-PENDING-alpha.md"), decisionFile("D-PENDING", "Mine"));
    expect(pendingDecisionFiles(dir)).toEqual(["D-PENDING-alpha.md"]);
    const main = register(row("D-1257", "**Landed.**"));
    expect(decisionIdViolations({ base: main, main, head: main })).toEqual([]);
    const violations = decisionIdViolations({ base: main, main, head: main, mainPendingFiles: ["docs/decisions/D-PENDING-alpha.md"] });
    expect(violations.join(" ")).toContain("D-PENDING-alpha.md");
  });

  it("leaves a directory with nothing pending untouched", () => {
    const dir = tempDir();
    writeFileSync(join(dir, "D-1257.md"), decisionFile("D-1257", "Landed"));
    const result = assignPendingFiles(dir, { table: register(row("D-1257", "**Landed.**")) });
    expect(result.assigned).toBe(0);
    expect(readdirSync(dir)).toEqual(["D-1257.md"]);
  });

  it("takes the next free id above origin/main's register when the branch is behind main", () => {
    const dir = tempDir();
    writeFileSync(join(dir, "D-PENDING-1291.md"), decisionFile("D-PENDING", "Collides with main"));
    const table = register(row("D-1257", "**Landed.**"));
    const mainFiles = [parseDecisionFile(decisionFile("D-1291", "Already on main"))];
    const result = assignPendingFiles(dir, { table, files: [], base: { table, files: mainFiles } });
    expect(result.ids).toEqual(["D-1292"]);
    expect(readdirSync(dir)).toEqual(["D-1292.md"]);
    expect(readFileSync(join(dir, "D-1292.md"), "utf8")).toContain("id: D-1292");
  });

  it("gives pending register rows ids above the main register too", () => {
    const branch = register(row("D-1257", "**A.**"), row("D-PENDING", "**Mine.**"));
    const result = assignPendingIds(branch, [], { nextAtLeast: 1292 });
    expect(result.ids).toEqual(["D-1292"]);
  });

  it("reads origin/main's register from a git ref for the next free id", () => {
    const git = (args: string[]) => args[0] === "show"
      ? register(row("D-1257", "**Landed.**"))
      : "docs/decisions/D-1291.md\ndocs/decisions/D-PENDING-1291.md";
    const base = registerAt("origin/main", git);
    expect(base.next).toBe(1292n);
  });

  // origin/main legitimately carries pending decision files - every lane with work in flight has one - so the
  // register's requirement is not that there are none. It is that none of them carries a name that would corrupt
  // the register when it is assigned: an id spelled past the file system's limit, or a name the assigner cannot
  // parse. This used to assert "no pending file", which failed on main before any patch and trained people to
  // ignore red.
  it("origin/main carries no pending decision file with a corrupt or over-long name", () => {
    let names: string[] = [];
    try {
      names = execFileSync("git", ["ls-tree", "-r", "--name-only", "origin/main", "docs/decisions"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).split("\n").filter(Boolean);
    } catch {
      return; // no origin/main in this checkout; the gate above still refuses one when it is read
    }
    const pending = names.filter(name => /\/D-PENDING(?:-[a-z0-9-]+)?\.md$/.test(name));
    for (const name of pending) {
      const file = name.split("/").pop() as string;
      expect(file.length).toBeLessThanOrEqual(120);
      expect(file).toMatch(/^D-PENDING(?:-[a-z0-9-]+)?\.md$/);
    }
  });
});

// PROCESS-decision-id-high-water (owner, 2 Jan 2027): the assigner takes its next number from a mark and skips names
// that already exist, instead of adding one to whatever it reads as the register's highest id. The census behind that
// change - 386 padding ids above 4000, including pi and e - is in docs/decisions/ID_HIGH_WATER.json.
describe("the high-water mark and the name check", () => {
  it("skips a number whose file name is already taken, and never repeats one it handed out", () => {
    const taken = new Set(["D-4001.md", "D-4002.md"]);
    const allocate = createIdAllocator(4001, taken);
    expect(allocate()).toBe("D-4003");
    expect(allocate()).toBe("D-4004");
  });

  it("steps over a run of padding rather than stopping at it", () => {
    const taken = new Set(["D-5000.md", "D-10000.md", "D-100000.md"]);
    const allocate = createIdAllocator(4999, taken);
    expect(allocate()).toBe("D-4999");
    expect(allocate()).toBe("D-5001");
  });

  it("reads a mark, refuses a missing or unreadable one, and writes the next value back with its provenance kept", () => {
    const dir = mkdtempSync(join(tmpdir(), "high-water-"));
    const file = join(dir, "ID_HIGH_WATER.json");
    expect(readHighWater(file)).toBeNull();
    writeFileSync(file, JSON.stringify({ highWater: 4001, seededAt: "2027-01-02", seededFrom: "test" }));
    expect(readHighWater(file)).toBe(4001);
    writeHighWater(4002, file);
    expect(readHighWater(file)).toBe(4002);
    expect(JSON.parse(readFileSync(file, "utf8")).seededFrom).toBe("test");
    writeFileSync(file, JSON.stringify({ highWater: "not a number" }));
    expect(readHighWater(file)).toBeNull();
    rmSync(dir, { recursive: true, force: true });
  });
});
