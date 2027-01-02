import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { nextRowNumber, readRowRegister, rowFileName, rowFileOrder, rowPositionFromFileName } from "./nextTaskCore.mjs";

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

  it("appends two exact positions beyond a 239-digit maximum with bounded distinct names and an idempotent second write", () => {
    const maximum = "9".repeat(239);
    const previousName = `${maximum}-AGENT-CODE.json`;
    expect(Buffer.byteLength(previousName)).toBe(255);
    const ids = [`LONG-${"a".repeat(50)}`, `LONG-${"a".repeat(49)}b`];
    const cwd = fixture({ [previousName]: { id: "AGENT-CODE", title: "keep historical bytes" } }, {
      "0001-first.json": { id: ids[0], title: "München · 東京" },
      "0002-second.json": { id: ids[1] },
    });
    const before = new Map(readdirSync(join(cwd, rowsDir)).map(name => [name, readFileSync(join(cwd, rowsDir, name), "utf8")]));
    const result = run(cwd, "--write");
    expect(result.status, result.stderr).toBe(0);
    const names = rowNames(cwd);
    const added = names.filter(name => !before.has(name));
    expect(added).toHaveLength(2);
    expect(new Set(added.map(name => name.toLowerCase())).size).toBe(2);
    for (const name of added) {
      expect(Buffer.byteLength(name)).toBeLessThanOrEqual(255);
      expect(name).toMatch(/^z[0-9a-z]+-LONG-/);
      expect(rowFileOrder(name, previousName)).toBeGreaterThan(0);
    }
    expect(readRowRegister(join(cwd, rowsDir)).tasks.map(task => task.id)).toEqual(["OPEN-1", "DONE-1", "AGENT-CODE", ...ids]);
    for (const [name, text] of before) expect(readFileSync(join(cwd, rowsDir, name), "utf8")).toBe(text);
    const once = new Map(names.map(name => [name, readFileSync(join(cwd, rowsDir, name), "utf8")]));
    const again = run(cwd, "--write");
    expect(again.status, again.stderr).toBe(0);
    expect(rowNames(cwd)).toEqual(names);
    for (const [name, text] of once) expect(readFileSync(join(cwd, rowsDir, name), "utf8")).toBe(text);
  });

  it("increments adjacent unsafe decimal positions exactly instead of reusing a rounded Number", () => {
    const maximum = "9007199254740992";
    const cwd = fixture({ [`${maximum}-MAX.json`]: { id: "MAX" } }, {
      "0001-first.json": { id: "NEXT" }, "0002-second.json": { id: "AFTER" },
    });
    const result = run(cwd, "--write");
    expect(result.status, result.stderr).toBe(0);
    expect(rowNames(cwd)).toContain("9007199254740993-NEXT.json");
    expect(rowNames(cwd)).toContain("9007199254740994-AFTER.json");
  });

  it.each(["../ESCAPE", "NOT VALID", "X".repeat(250)])("refuses an unsupported id %s before writing any missing row", badId => {
    const cwd = fixture({}, { "0001-valid.json": { id: "VALID" }, "0002-bad.json": { id: badId } });
    const before = new Map(readdirSync(join(cwd, rowsDir)).map(name => [name, readFileSync(join(cwd, rowsDir, name), "utf8")]));
    const result = run(cwd, "--write");
    expect(result.status).toBe(1);
    expect(result.stderr).not.toBe("");
    expect(readdirSync(join(cwd, rowsDir)).sort()).toEqual(Array.from(before.keys()).sort());
    for (const [name, text] of before) expect(readFileSync(join(cwd, rowsDir, name), "utf8")).toBe(text);
  });

  it("uses the complete id when deciding the exact 255-byte compact boundary", () => {
    const position = BigInt(`1${"0".repeat(239)}`);
    const prefix = `z${position.toString(36)}`;
    const id = "A".repeat(255 - prefix.length - "-.json".length);
    const name = rowFileName(position, id);
    expect(Buffer.byteLength(name)).toBe(255);
    expect(rowPositionFromFileName(name)).toBe(position);
    expect(nextRowNumber([{ name }])).toBe(position + BigInt(1));
    expect(() => rowFileName(position, `${id}A`)).toThrow(/255 bytes/);
    expect(rowFileName("0001", "ORDINARY")).toBe("0001-ORDINARY.json");
  });

  it.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 9007199254740992, "1e+239", "-1", "", null])("refuses the unsupported position %s", position => {
    expect(() => rowFileName(position, "PROBE")).toThrow(/exact positive integer/);
  });

  it.each(["1e+239-PROBE.json", "z1-PROBE.json", "z00-PROBE.json", "zABC-PROBE.json", "0000-PROBE.json", "unpositioned.json"])
    ("refuses malformed or noncanonical register name %s before writing", name => {
      expect(rowPositionFromFileName(name)).toBeNull();
      expect(() => nextRowNumber([{ name }])).toThrow(/supported row position/);
      const cwd = fixture({ [name]: { id: "BAD" } }, { "0001-new.json": { id: "NEW" } });
      const before = rowNames(cwd);
      const result = run(cwd, "--write");
      expect(result.status).toBe(1);
      expect(result.stderr).toContain("supported row position");
      expect(rowNames(cwd)).toEqual(before);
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
