#!/usr/bin/env node
/**
 * PROCESS-assignments-per-row (D-1267): the row register is docs/plans/rows/, one file per row.
 *
 * Before the split, a lane wrote docs/plans/tasks/<number>-<id>.json and this script copied any row the
 * shared docs/plans/assignments.json did not carry into its tasks array. The register is now the
 * directory itself, so this script copies any row in docs/plans/tasks/ that docs/plans/rows/ does not
 * already carry into the next numbered row file. Existing row files are never read, reordered or
 * rewritten: a status edit happens in the row's own file.
 *
 * Usage: node scripts/taskRows.mjs --check|--write
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { ROWS_DIR, canonicalRowJson, parseRowFile, rowFileOrder, rowFileName } from "./nextTaskCore.mjs";

const TASKS_DIR = "docs/plans/tasks";
const FIX = "node scripts/taskRows.mjs --write";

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

/** The row files already in the register directory, in register order. */
export function readRegisterRows(dir = ROWS_DIR) {
  let names;
  try {
    names = readdirSync(dir);
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
  return names
    .filter(name => name.endsWith(".json") && !name.startsWith("_"))
    .sort(rowFileOrder)
    .map(name => ({ name, row: parseRowFile(readFileSync(join(dir, name), "utf8"), `${dir}/${name}`) }));
}

/** The next free number prefix after the highest one in the register. */
export function nextRowNumber(rows) {
  return rows.reduce((max, { name }) => {
    const match = /^(\d+)-/.exec(name);
    return match ? Math.max(max, Number(match[1])) : max;
  }, 0) + 1;
}

/** The rows in docs/plans/tasks/ that the register does not already carry, in filename order. */
export function missingRowFiles(register, rows) {
  const known = new Set(register.map(({ row }) => row.id));
  const seen = new Map();
  const missing = [];
  for (const { name, row } of rows) {
    if (seen.has(row.id)) {
      throw new Error(`${TASKS_DIR}/${seen.get(row.id)} and ${TASKS_DIR}/${name} both declare "${row.id}"`);
    }
    seen.set(row.id, name);
    if (known.has(row.id)) continue;
    missing.push({ name, row });
  }
  return missing;
}

export function runTaskRows(args = process.argv.slice(2)) {
  if (args.length !== 1 || (args[0] !== "--check" && args[0] !== "--write")) {
    console.error("Usage: node scripts/taskRows.mjs --check|--write");
    return 2;
  }
  try {
    if (!existsSync(ROWS_DIR)) throw new Error(`${ROWS_DIR} is missing`);
    const register = readRegisterRows();
    const missing = missingRowFiles(register, readRowFiles());
    if (missing.length === 0) {
      console.log(`task-rows: ${ROWS_DIR} already carries every row in ${TASKS_DIR}`);
      return 0;
    }
    if (args[0] === "--check") {
      console.error(`task-rows: ${missing.length} row(s) in ${TASKS_DIR} are missing from ${ROWS_DIR}: ${missing.map(item => item.row.id).join(", ")}. Run: ${FIX}`);
      return 1;
    }
    let number = nextRowNumber(register);
    for (const { row } of missing) {
      writeFileSync(join(ROWS_DIR, rowFileName(number, row.id)), canonicalRowJson(row));
      number += 1;
    }
    console.log(`task-rows: added ${missing.length} row(s) to ${ROWS_DIR}: ${missing.map(item => item.row.id).join(", ")}`);
    return 0;
  } catch (error) {
    console.error(`task-rows: ${error.message}`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = runTaskRows();
}
