#!/usr/bin/env node
/**
 * PROCESS-assignments-per-row (D-1267): the row register is docs/plans/rows/, one canonical JSON file
 * per row plus _meta.json. This checks or rewrites every file in that directory in canonical form
 * (two-space indent, literal Unicode, one final newline), preserving values and property order.
 *
 * Usage: node scripts/queueJsonCanonical.mjs --check|--write
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const ROWS_DIR = "docs/plans/rows";
const FIX = "node scripts/queueJsonCanonical.mjs --write";

/** Preserve parsed values and property/row order, using literal Unicode and one final newline. */
export function canonicalQueueJson(source) {
  return `${JSON.stringify(JSON.parse(source), null, 2)}\n`;
}

/** Every JSON file in the register directory, `_meta.json` included, in name order. */
export function registerFiles(dir = ROWS_DIR) {
  return readdirSync(dir).filter(name => name.endsWith(".json")).sort();
}

export function runQueueJsonCanonical(args = process.argv.slice(2), dir = ROWS_DIR) {
  if (args.length !== 1 || (args[0] !== "--check" && args[0] !== "--write")) {
    console.error("Usage: node scripts/queueJsonCanonical.mjs --check|--write");
    return 2;
  }

  try {
    const names = registerFiles(dir);
    if (!names.length) {
      console.error(`queue-json-canonical: ${dir} holds no JSON files`);
      return 1;
    }
    const stale = [];
    for (const name of names) {
      const path = join(dir, name);
      const source = readFileSync(path, "utf8");
      const canonical = canonicalQueueJson(source);
      if (source === canonical) continue;
      stale.push(name);
      if (args[0] === "--write") writeFileSync(path, canonical);
    }
    if (stale.length && args[0] === "--check") {
      console.error(`queue-json-canonical: ${stale.length} file(s) in ${dir} are not canonical (${stale.slice(0, 5).join(", ")}${stale.length > 5 ? ", ..." : ""}). Run: ${FIX}`);
      return 1;
    }
    if (stale.length) console.log(`queue-json-canonical: formatted ${stale.length} file(s) in ${dir}`);
    else console.log(`queue-json-canonical: ${dir} is canonical (${names.length} files)`);
    return 0;
  } catch (error) {
    console.error(`queue-json-canonical: ${error.message}`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = runQueueJsonCanonical();
}
