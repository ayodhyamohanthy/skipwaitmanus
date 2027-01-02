// @vitest-environment node
// PROCESS-assignments-per-row (D-1267): the row register is docs/plans/rows/, one file per row, split from
// the old single docs/plans/assignments.json. These pin the migration's equivalence (same ids, every field
// byte-identical, same order, same count), the directory's canonical form, and the batch Git reader.
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { checkDirectory, splitDoc, verifySplit, writeSplit } from "./splitAssignments.mjs";
import { ROWS_DIR, ROWS_META, canonicalRowJson, readRowRegister, rowFileName, rowFileOrder, rowRegisterFromFiles } from "./nextTaskCore.mjs";
import { readRowRegisterAt } from "./rowRegister.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const directories: string[] = [];

function tempDir() {
  const dir = mkdtempSync(join(tmpdir(), "split-assignments-"));
  directories.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of directories.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const row = (id: string, extra: Record<string, unknown> = {}) => ({
  id, title: `Title of ${id}`, row: "ROADMAP", packet: "docs/plans/test.md", tier: 2, lane: id,
  branch: `agent/queue/${id.toLowerCase()}`, status: "todo", dependsOn: [], syncedTo: "D-001",
  owns: ["scripts/x.mjs"], note: "München · 東京 · São Paulo", ...extra,
});
const doc = {
  version: 1,
  repo: "o/r",
  decidedBy: "fixture",
  updated: "2026-12-25",
  rules: "keep me",
  tasks: [row("FIRST"), row("SECOND", { status: "done", dependsOn: ["FIRST"], verification: { kind: "test", proof: "pnpm test", at: "2026-12-25" } }), row("THIRD")],
};

describe("splitting the register into one file per row", () => {
  it("writes one canonical file per row in the old array order and the top-level fields to _meta.json", () => {
    const { meta, files } = splitDoc(doc);
    expect(meta).toEqual({ version: 1, repo: "o/r", decidedBy: "fixture", updated: "2026-12-25", rules: "keep me" });
    expect(files.map(file => file.name)).toEqual([
      rowFileName(1, "FIRST"), rowFileName(2, "SECOND"), rowFileName(3, "THIRD"),
    ]);
    expect(files[0].name).toBe("0001-FIRST.json");
    expect(files[1].text).toBe(canonicalRowJson(doc.tasks[1]));
  });

  it("round-trips: same ids, every field byte-identical, same order, same count", () => {
    const dir = tempDir();
    writeSplit(doc, dir);
    expect(verifySplit(doc, dir)).toEqual([]);
    const read = readRowRegister(dir);
    expect(read.tasks).toEqual(doc.tasks);
    expect(JSON.stringify(read.tasks)).toBe(JSON.stringify(doc.tasks));
    expect(read.tasks.map(task => task.id)).toEqual(doc.tasks.map(task => task.id));
    expect(read.tasks).toHaveLength(doc.tasks.length);
    expect({ ...read, tasks: undefined }).toEqual({ ...doc, tasks: undefined });
  });

  it("names a missing row, a changed field and a reordered row", () => {
    const dir = tempDir();
    writeSplit(doc, dir);
    const missing = { ...doc, tasks: [...doc.tasks, row("FOURTH")] };
    expect(verifySplit(missing, dir).join("\n")).toContain("missing rows: FOURTH");
    const changed = { ...doc, tasks: doc.tasks.map(task => (task.id === "SECOND" ? { ...task, status: "todo" } : task)) };
    expect(verifySplit(changed, dir).join("\n")).toContain("row SECOND differs");
    const reordered = { ...doc, tasks: [doc.tasks[1], doc.tasks[0], doc.tasks[2]] };
    expect(verifySplit(reordered, dir).join("\n")).toContain("row order differs");
  });

  it("refuses a duplicate row id instead of overwriting a file", () => {
    expect(() => splitDoc({ ...doc, tasks: [row("SAME"), row("SAME")] })).toThrow(/duplicate row id "SAME"/);
  });

  it("validates every filename before replacing the existing split", () => {
    const dir = tempDir();
    writeSplit(doc, dir);
    const before = readdirSync(dir).map(name => [name, readFileSync(join(dir, name), "utf8")]);
    expect(() => writeSplit({ ...doc, tasks: [row("VALID"), row("X".repeat(255))] }, dir)).toThrow(/255 bytes/);
    expect(readdirSync(dir).map(name => [name, readFileSync(join(dir, name), "utf8")])).toEqual(before);
  });

  it("keeps two ids that differ only by case in different files on a case-insensitive filesystem", () => {
    const { files } = splitDoc({ ...doc, tasks: [row("ATS-employer-submit"), row("ATS-EMPLOYER-submit")] });
    expect(files.map(file => file.name)).toEqual(["0001-ATS-employer-submit.json", "0002-ATS-EMPLOYER-submit.json"]);
    expect(files[0].name.toLowerCase()).not.toBe(files[1].name.toLowerCase());
  });

  it("is idempotent and leaves no stale row file behind", () => {
    const dir = tempDir();
    writeSplit(doc, dir);
    writeFileSync(join(dir, "9999-STALE.json"), canonicalRowJson(row("STALE")));
    writeSplit(doc, dir);
    expect(readdirSync(dir).filter(name => name.endsWith(".json")).sort()).toEqual([
      "0001-FIRST.json", "0002-SECOND.json", "0003-THIRD.json", "_meta.json",
    ]);
  });
});

describe("the rows directory on disk", () => {
  it("orders exact decimal and compact positions identically on disk, in memory and through the pinned Git reader", () => {
    const huge = BigInt("9".repeat(239));
    const specs = [
      { name: "999999999999999999-BEFORE.json", task: row("BEFORE") },
      { name: "1000000000000000000-AFTER.json", task: row("AFTER") },
      { name: `${huge}-AGENT-CODE.json`, task: row("AGENT-CODE") },
      { name: `z${(huge + 1n).toString(36)}-NEXT-LONG-IDENTIFIER.json`, task: row("NEXT-LONG-IDENTIFIER") },
      { name: `z${(huge + 2n).toString(36)}-LAST-LONG-IDENTIFIER.json`, task: row("LAST-LONG-IDENTIFIER") },
    ];
    const expected = specs.map(spec => spec.task.id);
    const reversed = [...specs].reverse();
    expect(reversed.map(spec => spec.name).sort(rowFileOrder)).toEqual(specs.map(spec => spec.name));
    const dir = tempDir();
    const meta = JSON.stringify({ version: 1, repo: "o/r" });
    writeFileSync(join(dir, "_meta.json"), meta);
    for (const spec of reversed) writeFileSync(join(dir, spec.name), canonicalRowJson(spec.task));
    expect(readRowRegister(dir).tasks.map(task => task.id)).toEqual(expected);
    expect(rowRegisterFromFiles(meta, reversed.map(spec => ({ name: spec.name, text: canonicalRowJson(spec.task) }))).tasks.map(task => task.id)).toEqual(expected);
    const paths = [...reversed.map(spec => `${ROWS_DIR}/${spec.name}`), ROWS_META];
    const texts = [...reversed.map(spec => canonicalRowJson(spec.task)), meta];
    const run = (_cmd: string, args: string[]) => {
      if (args[0] === "ls-tree") return { status: 0, stdout: `${paths.join("\n")}\n` };
      const blobs = texts.map(text => Buffer.concat([Buffer.from(`${"b".repeat(40)} blob ${Buffer.byteLength(text)}\n`), Buffer.from(text), Buffer.from("\n")]));
      return { status: 0, stdout: Buffer.concat(blobs) };
    };
    expect(readRowRegisterAt("a".repeat(40), { run: run as never })?.tasks.map(task => task.id)).toEqual(expected);
  });

  it("is canonical, has unique ids, and no script reads the old assignments.json", () => {
    expect(checkDirectory(join(root, ROWS_DIR))).toEqual([]);
    for (const file of readdirSync(join(root, "scripts")).filter(name => name.endsWith(".mjs"))) {
      expect(readFileSync(join(root, "scripts", file), "utf8"), file).not.toMatch(/["'`]docs\/plans\/assignments\.json["'`]/);
    }
    const rows = readRowRegister(join(root, ROWS_DIR)).tasks;
    expect(new Set(rows.map(task => task.id)).size).toBe(rows.length);
    expect(rows.length).toBeGreaterThan(1000);
  });

  it("reads the register from a pinned commit with one ls-tree and one cat-file --batch", () => {
    const meta = JSON.stringify({ version: 1, repo: "o/r", rules: "keep me" });
    const first = canonicalRowJson(row("FIRST"));
    const second = canonicalRowJson(row("SECOND"));
    const calls: string[][] = [];
    const run = (_cmd: string, args: string[], options: { input?: string }) => {
      calls.push(args);
      if (args[0] === "ls-tree") {
        return { status: 0, stdout: `${ROWS_DIR}/0001-FIRST.json\n${ROWS_DIR}/0002-SECOND.json\n${ROWS_META}\n` };
      }
      if (args[0] === "cat-file") {
        expect(options.input).toBe(`${"a".repeat(40)}:${ROWS_DIR}/0001-FIRST.json\n${"a".repeat(40)}:${ROWS_DIR}/0002-SECOND.json\n${"a".repeat(40)}:${ROWS_META}\n`);
        const blob = (text: string) => Buffer.concat([Buffer.from(`${"b".repeat(40)} blob ${Buffer.byteLength(text)}\n`), Buffer.from(text), Buffer.from("\n")]);
        return { status: 0, stdout: Buffer.concat([blob(first), blob(second), blob(meta)]) };
      }
      return { status: 1, stdout: "" };
    };
    const read = readRowRegisterAt("a".repeat(40), { run: run as never });
    expect(read?.tasks.map(task => task.id)).toEqual(["FIRST", "SECOND"]);
    expect(read?.repo).toBe("o/r");
    expect(calls).toHaveLength(2);
    expect(readRowRegisterAt("not-a-sha", { run: run as never })).toBeNull();
  });

  it("reads null when the ref has no register or a row file is missing", () => {
    const missingMeta = (_cmd: string, args: string[]) => ({
      status: 0,
      stdout: args[0] === "ls-tree" ? `${ROWS_DIR}/0001-FIRST.json\n` : "",
    });
    expect(readRowRegisterAt("a".repeat(40), { run: missingMeta as never })).toBeNull();
    const missingRow = (_cmd: string, args: string[]) => {
      if (args[0] === "ls-tree") return { status: 0, stdout: `${ROWS_DIR}/0001-FIRST.json\n${ROWS_META}\n` };
      const meta = JSON.stringify({ version: 1, repo: "o/r" });
      return { status: 0, stdout: Buffer.from(`${"b".repeat(40)} blob ${Buffer.byteLength(meta)}\n${meta}\n`) };
    };
    expect(readRowRegisterAt("a".repeat(40), { run: missingRow as never })).toBeNull();
  });
});
