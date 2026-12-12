#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const ASSIGNMENTS = "docs/plans/assignments.json";
const FIX = "node scripts/queueJsonCanonical.mjs --write";

/** Preserve parsed values and property/row order, using literal Unicode and one final newline. */
export function canonicalQueueJson(source) {
  return `${JSON.stringify(JSON.parse(source), null, 2)}\n`;
}

export function runQueueJsonCanonical(args = process.argv.slice(2)) {
  if (args.length !== 1 || (args[0] !== "--check" && args[0] !== "--write")) {
    console.error("Usage: node scripts/queueJsonCanonical.mjs --check|--write");
    return 2;
  }

  try {
    const source = readFileSync(ASSIGNMENTS, "utf8");
    const canonical = canonicalQueueJson(source);
    if (source !== canonical) {
      if (args[0] === "--check") {
        console.error(`queue-json-canonical: ${ASSIGNMENTS} is not canonical. Run: ${FIX}`);
        return 1;
      }
      writeFileSync(ASSIGNMENTS, canonical);
      console.log(`queue-json-canonical: formatted ${ASSIGNMENTS}`);
      return 0;
    }
    console.log(`queue-json-canonical: ${ASSIGNMENTS} is canonical`);
    return 0;
  } catch (error) {
    console.error(`queue-json-canonical: ${error.message}`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = runQueueJsonCanonical();
}
