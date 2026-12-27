// @vitest-environment node
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { assignPendingFiles, assignPendingIds, pendingDecisionFiles, pendingRows, registerAt, registerIds } from "./decision-id-assign.mjs";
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
    expect(registerIds(main).next).toBe(1035);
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
    expect(base.next).toBe(1292);
  });

  it("origin/main carries no pending decision file", () => {
    let names: string[] = [];
    try {
      names = execFileSync("git", ["ls-tree", "-r", "--name-only", "origin/main", "docs/decisions"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).split("\n").filter(Boolean);
    } catch {
      return; // no origin/main in this checkout; the gate above still refuses one when it is read
    }
    expect(names.filter(name => /^docs\/decisions\/D-PENDING(?:-[a-z0-9-]+)?\.md$/.test(name))).toEqual([]);
  });
});

// PROCESS-decision-id-assign-push-blocked: the scheduled converge job lands its id assignment through the
// protected pull-request path (D-082, D-370) instead of a direct push to main, which the required `typecheck`
// status check refuses (GH013 "Required status check \"typecheck\" is expected"); and it dispatches CI and
// CodeQL on the assignment branch, because a pull request opened or updated with GITHUB_TOKEN starts no
// pull_request workflow run (only workflow_dispatch and repository_dispatch escape that rule).
describe("decision id assign converge workflow", () => {
  const workflow = readFileSync(new URL("../.github/workflows/decision-id-assign.yml", import.meta.url), "utf8");
  // Comments explain the old direct push; only the runnable lines are judged.
  const runText = workflow.split("\n").filter(line => !/^\s*#/.test(line)).join("\n");

  it("never pushes straight to main", () => {
    expect(runText).not.toMatch(/git push[^\n]*HEAD:main/);
    expect(runText).not.toMatch(/git push[^\n]*\borigin\s+main\b/);
  });

  it("lands the assignment through a pull request with auto-merge (merge commit) and no bypass", () => {
    expect(runText).toMatch(/pull-requests: write/);
    expect(runText).toMatch(/gh pr create/);
    expect(runText).toMatch(/gh pr merge --auto --merge/);
    expect(runText).not.toMatch(/--admin|--squash|--rebase/);
  });

  it("dispatches required CI and CodeQL on the assignment branch so the required checks report", () => {
    expect(runText).toMatch(/actions: write/);
    expect(runText).toMatch(/gh workflow run ci\.yml --ref/);
    expect(runText).toMatch(/gh workflow run codeql\.yml --ref/);
  });

  it("keeps the 15-minute schedule, workflow_dispatch and the no-change fast path", () => {
    expect(runText).toMatch(/cron:\s*"\*\/15 \* \* \* \*"/);
    expect(runText).toMatch(/workflow_dispatch:/);
    expect(runText).toMatch(/nothing pending on main/);
  });
});
