#!/usr/bin/env node
/**
 * New queue rows go in their own file, so two lanes adding work never touch the same lines.
 *
 * docs/plans/assignments.json is one JSON array that every lane appends a row to. Two lanes adding
 * unrelated work therefore conflicted on adjacent lines, and on 20 Dec 2026 one pull request took
 * three collisions in twenty-five minutes, each costing a CI cycle.
 *
 * A lane now writes docs/plans/tasks/<number>-<id>.json holding one row, and this script copies any
 * row that assignments.json does not already carry into the end of its tasks array. Existing rows are
 * never read, reordered or rewritten: a status edit still happens in assignments.json exactly as
 * before (scripts/modelProvenance.mjs allows that commit, and the picker's instructions name it), so
 * the picker's read path and every landing instruction stay unchanged.
 *
 * Ordering: files are applied in filename order, so a number sorts a row among the rows added in the
 * same window. Two lanes that pick the same number still never conflict - their filenames differ and
 * the tie breaks on the rest of the name - which is the property the single file could not give.
 *
 * Usage: node scripts/taskRows.mjs --check|--write
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const ASSIGNMENTS = "docs/plans/assignments.json";
const TASKS_DIR = "docs/plans/tasks";
const FIX = "node scripts/taskRows.mjs --write";

const canonical = value => `${JSON.stringify(value, null, 2)}\n`;

/** Row files in application order: by filename, which is what makes the order deterministic. */
export function readRowFiles(dir = TASKS_DIR) {
  let names;
  try {
    names = readdirSync(dir);
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
  return names
    .filter(name => name.endsWith(".json") && !name.startsWith("_"))
    .sort()
    .map(name => {
      const source = readFileSync(join(dir, name), "utf8");
      let row;
      try {
        row = JSON.parse(source);
      } catch (error) {
        throw new Error(`${dir}/${name} is not valid JSON: ${error.message}`);
      }
      if (!row || typeof row !== "object" || Array.isArray(row)) {
        throw new Error(`${dir}/${name} must hold one task row object`);
      }
      if (typeof row.id !== "string" || row.id.trim() === "") {
        throw new Error(`${dir}/${name} has no "id"`);
      }
      return { name, row };
    });
}

/** assignments.json with every row file it does not already carry appended, in filename order. */
export function mergeRowFiles(source, rows) {
  const queue = JSON.parse(source);
  if (!Array.isArray(queue.tasks)) throw new Error(`${ASSIGNMENTS} has no tasks array`);
  const known = new Set(queue.tasks.map(row => row && row.id));
  const seen = new Map();
  const added = [];
  for (const { name, row } of rows) {
    if (seen.has(row.id)) {
      throw new Error(`${TASKS_DIR}/${seen.get(row.id)} and ${TASKS_DIR}/${name} both declare "${row.id}"`);
    }
    seen.set(row.id, name);
    if (known.has(row.id)) continue;
    queue.tasks.push(row);
    added.push(row.id);
  }
  return { queue, added };
}

export function runTaskRows(args = process.argv.slice(2)) {
  if (args.length !== 1 || (args[0] !== "--check" && args[0] !== "--write")) {
    console.error("Usage: node scripts/taskRows.mjs --check|--write");
    return 2;
  }
  try {
    const source = readFileSync(ASSIGNMENTS, "utf8");
    const { queue, added } = mergeRowFiles(source, readRowFiles());
    if (added.length === 0) {
      console.log(`task-rows: ${ASSIGNMENTS} already carries every row in ${TASKS_DIR}`);
      return 0;
    }
    if (args[0] === "--check") {
      console.error(`task-rows: ${added.length} row(s) in ${TASKS_DIR} are missing from ${ASSIGNMENTS}: ${added.join(", ")}. Run: ${FIX}`);
      return 1;
    }
    writeFileSync(ASSIGNMENTS, canonical(queue));
    console.log(`task-rows: added ${added.length} row(s) to ${ASSIGNMENTS}: ${added.join(", ")}`);
    return 0;
  } catch (error) {
    console.error(`task-rows: ${error.message}`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = runTaskRows();
}
