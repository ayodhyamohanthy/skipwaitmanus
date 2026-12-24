import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("../", import.meta.url));
const script = join(root, "scripts/taskRows.mjs");
const list = "docs/plans/assignments.json";
const fix = "node scripts/taskRows.mjs --write";
const header = { version: 1, repo: "o/r", updated: "2026-12-20", rules: "keep me" };
const existing = [
  { id: "OPEN-1", status: "todo", title: "München · 東京", dependsOn: [] },
  { id: "DONE-1", status: "done", title: "already landed" },
];
const source = `${JSON.stringify({ ...header, tasks: existing }, null, 2)}\n`;
const directories: string[] = [];

function fixture(listSource: string, rows: Record<string, unknown> = {}) {
  const cwd = mkdtempSync(join(tmpdir(), "task-rows-"));
  directories.push(cwd);
  mkdirSync(join(cwd, "docs/plans/tasks"), { recursive: true });
  writeFileSync(join(cwd, list), listSource);
  for (const [name, row] of Object.entries(rows)) {
    writeFileSync(join(cwd, "docs/plans/tasks", name), `${JSON.stringify(row, null, 2)}\n`);
  }
  return cwd;
}

function run(cwd: string, ...args: string[]) {
  return spawnSync(process.execPath, [script, ...args], { cwd, encoding: "utf8", timeout: 5_000 });
}

function read(cwd: string) {
  return readFileSync(join(cwd, list), "utf8");
}

afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

describe("task row files", () => {
  it("passes when every row file is already carried by the list", () => {
    const cwd = fixture(source, { "0001-open-1.json": existing[0] });
    const result = run(cwd, "--check");
    expect(result.status, result.stderr).toBe(0);
    expect(read(cwd)).toBe(source);
  });

  it("check names the missing row and the fix, and does not touch the list", () => {
    const cwd = fixture(source, { "0002-new-task.json": { id: "NEW-1", status: "todo" } });
    const result = run(cwd, "--check");
    expect(result.status, result.stderr).toBe(1);
    expect(result.stderr).toContain("NEW-1");
    expect(result.stderr).toContain(fix);
    expect(read(cwd)).toBe(source);
  });

  it("write appends the row, keeps every existing row and the header byte-identical, and stays canonical", () => {
    const row = { row: "PROBE", id: "NEW-1", status: "todo", title: "added by a row file", owns: ["docs/plans/assignments.json"] };
    const cwd = fixture(source, { "0002-new-task.json": row });
    const result = run(cwd, "--write");
    expect(result.status, result.stderr).toBe(0);
    const written = read(cwd);
    const parsed = JSON.parse(written);
    expect(parsed.tasks).toEqual([...existing, row]);
    expect({ ...parsed, tasks: undefined }).toEqual({ ...header, tasks: undefined });
    expect(written).toBe(`${JSON.stringify(parsed, null, 2)}\n`);
  });

  it("is idempotent: a second write adds nothing", () => {
    const cwd = fixture(source, { "0002-new-task.json": { id: "NEW-1" } });
    expect(run(cwd, "--write").status).toBe(0);
    const once = read(cwd);
    const again = run(cwd, "--write");
    expect(again.status, again.stderr).toBe(0);
    expect(read(cwd)).toBe(once);
    expect(JSON.parse(once).tasks).toHaveLength(existing.length + 1);
  });

  it("applies rows in filename order, so a number sorts rows added in the same window", () => {
    const cwd = fixture(source, {
      "0003-second.json": { id: "SECOND" },
      "0002-first.json": { id: "FIRST" },
    });
    expect(run(cwd, "--write").status).toBe(0);
    expect(JSON.parse(read(cwd)).tasks.map((task: { id: string }) => task.id)).toEqual(["OPEN-1", "DONE-1", "FIRST", "SECOND"]);
  });

  it("refuses two files that declare the same id, naming both", () => {
    const cwd = fixture(source, { "0002-a.json": { id: "DUP" }, "0003-b.json": { id: "DUP" } });
    const result = run(cwd, "--check");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("0002-a.json");
    expect(result.stderr).toContain("0003-b.json");
    expect(read(cwd)).toBe(source);
  });

  it("refuses a row file with no id or with broken JSON", () => {
    const missing = fixture(source, { "0002-a.json": { status: "todo" } });
    const missingResult = run(missing, "--check");
    expect(missingResult.status).toBe(1);
    expect(missingResult.stderr).toContain('no "id"');

    const broken = fixture(source);
    writeFileSync(join(broken, "docs/plans/tasks/0002-a.json"), "{ not json");
    const brokenResult = run(broken, "--check");
    expect(brokenResult.status).toBe(1);
    expect(brokenResult.stderr).toContain("not valid JSON");
    expect(read(broken)).toBe(source);
  });

  it.each([[], ["--other"], ["--write", "--check"]])("refuses invalid arguments %j without writing", (...args) => {
    const cwd = fixture(source, { "0002-new-task.json": { id: "NEW-1" } });
    const result = run(cwd, ...args);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("Usage:");
    expect(read(cwd)).toBe(source);
  });

  it("fails when the list cannot be read", () => {
    const cwd = fixture(source);
    rmSync(join(cwd, list));
    const result = run(cwd, "--check");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("ENOENT");
  });

  it("accepts the repository's current queue", () => {
    const result = run(root, "--check");
    expect(result.status, result.stderr).toBe(0);
  });
});
