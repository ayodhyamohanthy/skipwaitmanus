import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("../", import.meta.url));
const script = join(root, "scripts/taskRows.mjs");
const rowsDir = "docs/plans/rows";
const tasksDir = "docs/plans/tasks";
const fix = "node scripts/taskRows.mjs --write";
const header = { version: 1, repo: "o/r", updated: "2026-12-20", rules: "keep me" };
const existing = [
  { id: "OPEN-1", status: "todo", title: "München · 東京", dependsOn: [] },
  { id: "DONE-1", status: "done", title: "already landed" },
];
const directories: string[] = [];

function fixture(rows: Record<string, unknown> = {}, taskRows: Record<string, unknown> = {}) {
  const cwd = mkdtempSync(join(tmpdir(), "task-rows-"));
  directories.push(cwd);
  mkdirSync(join(cwd, rowsDir), { recursive: true });
  mkdirSync(join(cwd, tasksDir), { recursive: true });
  writeFileSync(join(cwd, rowsDir, "_meta.json"), `${JSON.stringify(header, null, 2)}\n`);
  existing.forEach((row, index) => {
    writeFileSync(join(cwd, rowsDir, `${String(index + 1).padStart(4, "0")}-${row.id}.json`), `${JSON.stringify(row, null, 2)}\n`);
  });
  for (const [name, row] of Object.entries(rows)) {
    writeFileSync(join(cwd, rowsDir, name), `${JSON.stringify(row, null, 2)}\n`);
  }
  for (const [name, row] of Object.entries(taskRows)) {
    writeFileSync(join(cwd, tasksDir, name), `${JSON.stringify(row, null, 2)}\n`);
  }
  return cwd;
}

function run(cwd: string, ...args: string[]) {
  return spawnSync(process.execPath, [script, ...args], { cwd, encoding: "utf8", timeout: 5_000 });
}

function rowNames(cwd: string) {
  return readdirSync(join(cwd, rowsDir)).filter(name => name.endsWith(".json") && !name.startsWith("_")).sort();
}

afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

describe("task row files", () => {
  it("passes when every row file is already carried by the register", () => {
    const cwd = fixture({}, { "0001-open-1.json": existing[0] });
    const result = run(cwd, "--check");
    expect(result.status, result.stderr).toBe(0);
    expect(rowNames(cwd)).toEqual(["0001-OPEN-1.json", "0002-DONE-1.json"]);
  });

  it("check names the missing row and the fix, and does not touch the register", () => {
    const cwd = fixture({}, { "0002-new-task.json": { id: "NEW-1", status: "todo" } });
    const result = run(cwd, "--check");
    expect(result.status, result.stderr).toBe(1);
    expect(result.stderr).toContain("NEW-1");
    expect(result.stderr).toContain(fix);
    expect(rowNames(cwd)).toEqual(["0001-OPEN-1.json", "0002-DONE-1.json"]);
  });

  it("write adds the row as the next numbered file, keeps every existing file byte-identical, and stays canonical", () => {
    const row = { row: "PROBE", id: "NEW-1", status: "todo", title: "added by a row file", owns: ["docs/plans/rows"] };
    const cwd = fixture({}, { "0002-new-task.json": row });
    const before = readFileSync(join(cwd, rowsDir, "0001-OPEN-1.json"), "utf8");
    const result = run(cwd, "--write");
    expect(result.status, result.stderr).toBe(0);
    expect(rowNames(cwd)).toEqual(["0001-OPEN-1.json", "0002-DONE-1.json", "0003-NEW-1.json"]);
    expect(readFileSync(join(cwd, rowsDir, "0001-OPEN-1.json"), "utf8")).toBe(before);
    const written = readFileSync(join(cwd, rowsDir, "0003-NEW-1.json"), "utf8");
    expect(written).toBe(`${JSON.stringify(row, null, 2)}\n`);
  });

  it("is idempotent: a second write adds nothing", () => {
    const cwd = fixture({}, { "0002-new-task.json": { id: "NEW-1" } });
    expect(run(cwd, "--write").status).toBe(0);
    const once = rowNames(cwd);
    const again = run(cwd, "--write");
    expect(again.status, again.stderr).toBe(0);
    expect(rowNames(cwd)).toEqual(once);
  });

  it("applies rows in filename order, so a number sorts rows added in the same window", () => {
    const cwd = fixture({}, {
      "0003-second.json": { id: "SECOND" },
      "0002-first.json": { id: "FIRST" },
    });
    expect(run(cwd, "--write").status).toBe(0);
    expect(rowNames(cwd)).toEqual(["0001-OPEN-1.json", "0002-DONE-1.json", "0003-FIRST.json", "0004-SECOND.json"]);
  });

  it("refuses two files that declare the same id, naming both", () => {
    const cwd = fixture({}, { "0002-a.json": { id: "DUP" }, "0003-b.json": { id: "DUP" } });
    const result = run(cwd, "--check");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("0002-a.json");
    expect(result.stderr).toContain("0003-b.json");
  });

  it("refuses a row file with no id or with broken JSON", () => {
    const missing = fixture({}, { "0002-a.json": { status: "todo" } });
    const missingResult = run(missing, "--check");
    expect(missingResult.status).toBe(1);
    expect(missingResult.stderr).toContain('no "id"');

    const broken = fixture();
    writeFileSync(join(broken, tasksDir, "0002-a.json"), "{ not json");
    const brokenResult = run(broken, "--check");
    expect(brokenResult.status).toBe(1);
    expect(brokenResult.stderr).toContain("not valid JSON");
  });

  it.each([[], ["--other"], ["--write", "--check"]])("refuses invalid arguments %j without writing", (...args) => {
    const cwd = fixture({}, { "0002-new-task.json": { id: "NEW-1" } });
    const result = run(cwd, ...args);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("Usage:");
    expect(rowNames(cwd)).toEqual(["0001-OPEN-1.json", "0002-DONE-1.json"]);
  });

  it("fails when the register cannot be read", () => {
    const cwd = fixture();
    rmSync(join(cwd, rowsDir), { recursive: true, force: true });
    const result = run(cwd, "--check");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("is missing");
  });

  it("accepts the repository's current queue", () => {
    const result = run(root, "--check");
    expect(result.status, result.stderr).toBe(0);
  });
});
