#!/usr/bin/env node
/**
 * PROCESS-assignments-per-row (D-1267): split docs/plans/assignments.json into docs/plans/rows/.
 *
 * The old register was one JSON array every lane appended to, so two lanes adding rows conflicted on
 * adjacent lines and a green docs-only pull request went unmergeable within minutes. The split writes
 * one file per row (`docs/plans/rows/<number>-<row-id>.json`, the row object verbatim) and the
 * top-level fields to `docs/plans/rows/_meta.json`. The number prefix keeps the old array order (the
 * queue's FIFO order) and keeps ids that differ only by case apart on a case-insensitive filesystem.
 *
 * Usage:
 *   node scripts/splitAssignments.mjs --from <assignments.json> --write   # split into docs/plans/rows/
 *   node scripts/splitAssignments.mjs --from <assignments.json> --check   # verify the rows dir equals that file
 *   node scripts/splitAssignments.mjs --check                             # verify the rows dir is canonical and valid
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { ROWS_DIR, ROWS_META, canonicalRowJson, parseRowFile, readRowRegister, rowFileName, rowPositionFromFileName } from "./nextTaskCore.mjs";

const META_KEYS = ["version", "repo", "decidedBy", "updated", "rules"];

/** The top-level fields and one canonical file per row, in the old array order. */
export function splitDoc(doc) {
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) throw new Error("the register must be a JSON object");
  if (!Array.isArray(doc.tasks) || doc.tasks.length === 0) throw new Error("the register has no tasks array");
  const meta = {};
  for (const key of Object.keys(doc)) {
    if (key === "tasks") continue;
    if (!META_KEYS.includes(key)) throw new Error(`unknown top-level key "${key}"`);
    meta[key] = doc[key];
  }
  const seen = new Set();
  const files = doc.tasks.map((row, index) => {
    if (!row || typeof row !== "object" || Array.isArray(row)) throw new Error(`task ${index + 1} is not an object`);
    if (typeof row.id !== "string" || row.id.trim() === "") throw new Error(`task ${index + 1} has no "id"`);
    if (seen.has(row.id)) throw new Error(`duplicate row id "${row.id}"`);
    seen.add(row.id);
    return { name: rowFileName(index + 1, row.id), text: canonicalRowJson(row) };
  });
  return { meta, files };
}

/** Every difference between the rows directory and the old single-file document; [] when equivalent. */
export function verifySplit(doc, dir = ROWS_DIR) {
  const problems = [];
  if (!existsSync(join(dir, "_meta.json"))) return [`${dir}/_meta.json is missing`];
  let read;
  try {
    read = readRowRegister(dir);
  } catch (error) {
    return [`${dir} cannot be read: ${error.message}`];
  }
  const oldIds = doc.tasks.map(row => row.id);
  const newIds = read.tasks.map(row => row.id);
  if (oldIds.length !== newIds.length) problems.push(`row count differs: old ${oldIds.length}, split ${newIds.length}`);
  const missing = oldIds.filter(id => !newIds.includes(id));
  const extra = newIds.filter(id => !oldIds.includes(id));
  if (missing.length) problems.push(`missing rows: ${missing.slice(0, 5).join(", ")}${missing.length > 5 ? ` (+${missing.length - 5})` : ""}`);
  if (extra.length) problems.push(`extra rows: ${extra.slice(0, 5).join(", ")}${extra.length > 5 ? ` (+${extra.length - 5})` : ""}`);
  if (JSON.stringify(oldIds) !== JSON.stringify(newIds)) problems.push("row order differs from the old array order");
  const byId = new Map(read.tasks.map(row => [row.id, row]));
  for (const row of doc.tasks) {
    const got = byId.get(row.id);
    if (got && JSON.stringify(got) !== JSON.stringify(row)) problems.push(`row ${row.id} differs from the old row`);
  }
  for (const key of META_KEYS) {
    if (JSON.stringify(read[key]) !== JSON.stringify(doc[key])) problems.push(`top-level field "${key}" differs`);
  }
  return problems;
}

/** Write `_meta.json` and one canonical file per row into `dir`, replacing any row files already there. */
export function writeSplit(doc, dir = ROWS_DIR) {
  const { meta, files } = splitDoc(doc);
  mkdirSync(dir, { recursive: true });
  for (const name of readdirSync(dir)) {
    if (name.endsWith(".json") && !name.startsWith("_")) rmSync(join(dir, name));
  }
  writeFileSync(join(dir, "_meta.json"), `${JSON.stringify(meta, null, 2)}\n`);
  for (const file of files) writeFileSync(join(dir, file.name), file.text);
  return { meta, files };
}

/** Problems with the rows directory on its own: canonical bytes, unique ids, readable meta. */
export function checkDirectory(dir = ROWS_DIR) {
  const problems = [];
  if (!existsSync(join(dir, "_meta.json"))) return [`${dir}/_meta.json is missing`];
  let names;
  try {
    names = readdirSync(dir);
  } catch (error) {
    return [`${dir} cannot be read: ${error.message}`];
  }
  const seen = new Map();
  for (const name of names.filter(entry => entry.endsWith(".json") && !entry.startsWith("_")).sort()) {
    const path = join(dir, name);
    if (rowPositionFromFileName(name) === null) problems.push(`${path} has no supported row position`);
    const text = readFileSync(path, "utf8");
    let row;
    try {
      row = parseRowFile(text, path);
    } catch (error) {
      problems.push(error.message);
      continue;
    }
    if (seen.has(row.id)) problems.push(`duplicate row id "${row.id}" in ${seen.get(row.id)} and ${name}`);
    seen.set(row.id, name);
    if (text !== canonicalRowJson(row)) problems.push(`${path} is not canonical JSON`);
  }
  const metaText = readFileSync(join(dir, "_meta.json"), "utf8");
  try {
    const meta = JSON.parse(metaText);
    if (metaText !== `${JSON.stringify(meta, null, 2)}\n`) problems.push(`${dir}/_meta.json is not canonical JSON`);
  } catch (error) {
    problems.push(`${dir}/_meta.json is not valid JSON: ${error.message}`);
  }
  return problems;
}

export function runSplitAssignments(args = process.argv.slice(2)) {
  const fromAt = args.indexOf("--from");
  const from = fromAt >= 0 ? args[fromAt + 1] : null;
  const write = args.includes("--write");
  const check = args.includes("--check");
  if ((!write && !check) || (write && check) || (fromAt >= 0 && !from)) {
    console.error("Usage: node scripts/splitAssignments.mjs [--from <assignments.json>] --write|--check");
    return 2;
  }
  try {
    if (from) {
      const doc = JSON.parse(readFileSync(from, "utf8"));
      if (write) {
        const { files } = writeSplit(doc);
        console.log(`split-assignments: wrote ${files.length} row files and _meta.json to ${ROWS_DIR}/`);
        return 0;
      }
      const problems = verifySplit(doc, ROWS_DIR);
      if (problems.length) {
        for (const problem of problems) console.error(`split-assignments: ${problem}`);
        return 1;
      }
      console.log(`split-assignments: ${ROWS_DIR}/ matches ${from} (${doc.tasks.length} rows, same ids, fields, values and order)`);
      return 0;
    }
    const problems = checkDirectory(ROWS_DIR);
    if (problems.length) {
      for (const problem of problems) console.error(`split-assignments: ${problem}`);
      return 1;
    }
    console.log(`split-assignments: ${ROWS_DIR}/ is canonical (${readRowRegister().tasks.length} rows)`);
    return 0;
  } catch (error) {
    console.error(`split-assignments: ${error.message}`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = runSplitAssignments();
}
