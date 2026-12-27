import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("../", import.meta.url));
const script = join(root, "scripts/queueJsonCanonical.mjs");
const rowsDir = "docs/plans/rows";
const fix = "node scripts/queueJsonCanonical.mjs --write";
const value = {
  id: "SECOND",
  title: "München · São Paulo · 東京",
  status: "todo",
  dependsOn: [],
  limits: [3, 0.5],
  enabled: false,
  note: null,
};
const canonical = `${JSON.stringify(value, null, 2)}\n`;
const alternatives = [
  { name: "one-space indentation", source: `${JSON.stringify(value, null, 1)}\n` },
  { name: "compact JSON", source: JSON.stringify(value) },
  { name: "escaped non-ASCII", source: canonical.replace(/[^\x00-\x7f]/g, character => `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`) },
  { name: "CRLF newlines", source: canonical.replace(/\n/g, "\r\n") },
  { name: "missing final newline", source: canonical.slice(0, -1) },
  { name: "extra final newline", source: `${canonical}\n` },
];
const directories: string[] = [];

function fixture(source: string) {
  const cwd = mkdtempSync(join(tmpdir(), "queue-json-canonical-"));
  directories.push(cwd);
  mkdirSync(join(cwd, rowsDir), { recursive: true });
  const file = join(cwd, rowsDir, "0001-SECOND.json");
  writeFileSync(file, source);
  writeFileSync(join(cwd, rowsDir, "_meta.json"), `${JSON.stringify({ version: 1, repo: "o/r" }, null, 2)}\n`);
  const unrelated = join(cwd, "unrelated.json");
  writeFileSync(unrelated, '{ "keep": "this format" }');
  return { cwd, file, unrelated };
}

function run(cwd: string, ...args: string[]) {
  return spawnSync(process.execPath, [script, ...args], { cwd, encoding: "utf8", timeout: 5_000 });
}

afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

describe("canonical row-register CLI", () => {
  it.each(alternatives)("check rejects $name without changing bytes and names the fix", ({ source }) => {
    const { cwd, file } = fixture(source);
    const result = run(cwd, "--check");
    expect(result.status, result.stderr).toBe(1);
    expect(result.stderr).toContain(fix);
    expect(readFileSync(file, "utf8")).toBe(source);
  });

  it.each(alternatives)("write normalizes $name, preserving values, Unicode and row order", ({ source }) => {
    const { cwd, file, unrelated } = fixture(source);
    const result = run(cwd, "--write");
    expect(result.status, result.stderr).toBe(0);
    const written = readFileSync(file, "utf8");
    expect(written).toBe(canonical);
    expect(JSON.parse(written)).toEqual(value);
    expect(readFileSync(unrelated, "utf8")).toBe('{ "keep": "this format" }');
    const checked = run(cwd, "--check");
    expect(checked.status, checked.stderr).toBe(0);
  });

  it.each(["--check", "--write"])("%s reports malformed JSON without writing", mode => {
    const source = '{ "tasks": [ }\n';
    const { cwd, file } = fixture(source);
    const result = run(cwd, mode);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("queue-json-canonical:");
    expect(result.stderr).toMatch(/JSON/);
    expect(readFileSync(file, "utf8")).toBe(source);
  });

  it("does not rewrite an already canonical file", () => {
    const { cwd, file } = fixture(canonical);
    utimesSync(file, 1_000_000_000, 1_000_000_000);
    const before = statSync(file).mtimeMs;
    const result = run(cwd, "--write");
    expect(result.status, result.stderr).toBe(0);
    expect(statSync(file).mtimeMs).toBe(before);
    expect(readFileSync(file, "utf8")).toBe(canonical);
  });

  it.each([[], ["--other"], ["--write", "--check"]])("refuses invalid arguments %j without writing", (...args) => {
    const source = JSON.stringify(value);
    const { cwd, file } = fixture(source);
    const result = run(cwd, ...args);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("Usage:");
    expect(readFileSync(file, "utf8")).toBe(source);
  });

  it("fails when the register directory cannot be read", () => {
    const { cwd } = fixture(canonical);
    rmSync(join(cwd, rowsDir), { recursive: true, force: true });
    const result = run(cwd, "--check");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("ENOENT");
  });

  it("accepts the repository's current row register", () => {
    const result = run(root, "--check");
    expect(result.status, result.stderr).toBe(0);
  });
});
