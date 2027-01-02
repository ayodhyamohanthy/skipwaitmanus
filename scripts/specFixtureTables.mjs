// SPEC-fixture-schema-drift (1 Jan 2027): most e2e specs build their own MySQL tables by hand and then run production
// code against them. That is deliberate - a spec wants a small database, not the 191-table schema - but it means the
// fixture is a copy of a table that drizzle/schema.ts also owns, and copies drift.
//
// What drift costs, measured: PR #7899 added a nullable `activeKey` to operationalActivityLogs in schema.ts and in a
// deploy migration. Every store insert then named a column the fixture did not have, and two unrelated canonical-identity
// journeys failed with `Unknown column 'activeKey' in 'field list'`. The migration was correct and the fixture was stale,
// which is the worst shape a failure can take: the error names the wrong suspect.
//
// This module answers one question - which hand-built fixture tables no longer match the schema they copy - so
// specFixtureTables.test.ts can fail at the PR that causes the drift instead of in whatever merges next.
//
// It is an analyser, not a fixer. The fix for a finding is either the fixture (add the column) or the baseline
// (regenerate, which is a visible diff naming every fixture that gained a column).

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** Column names a drizzle table declares, keyed by the SQL table name in schema.ts. */
export function schemaColumns(source) {
  const tables = new Map();
  const open = /mysqlTable\(\s*"([^"]+)"\s*,\s*\{/g;
  let match;
  while ((match = open.exec(source))) {
    const name = match[1];
    const start = open.lastIndex;
    let depth = 1;
    let i = start;
    while (i < source.length && depth > 0) {
      if (source[i] === "{") depth++;
      else if (source[i] === "}") depth--;
      i++;
    }
    const body = source.slice(start, i - 1);
    const columns = new Set();
    for (const entry of topLevelEntries(body)) {
      const property = /^([A-Za-z0-9_]+)\s*:\s*([\s\S]*)$/.exec(entry);
      if (!property) continue;
      const value = property[2].trim();
      // Index and constraint declarations live in the same object; they are not columns.
      if (/^(index|uniqueIndex|primaryKey|foreignKey|check)\(/.test(value)) continue;
      const literal = /^[A-Za-z]+\(\s*"([^"]+)"/.exec(value);
      columns.add(literal ? literal[1] : property[1]);
    }
    tables.set(name, columns);
  }
  return tables;
}

/** `CREATE TABLE` statements a spec writes by hand, as [table, column names]. */
export function fixtureTables(source) {
  const tables = [];
  const open = /CREATE TABLE\s+(?:IF NOT EXISTS\s+)?`?([A-Za-z0-9_]+)`?\s*\(/gi;
  let match;
  while ((match = open.exec(source))) {
    const start = open.lastIndex;
    let depth = 1;
    let i = start;
    while (i < source.length && depth > 0) {
      if (source[i] === "(") depth++;
      else if (source[i] === ")") depth--;
      i++;
    }
    const columns = new Set();
    for (const raw of source.slice(start, i - 1).split(",")) {
      const entry = raw.trim().replace(/^["'`]|["'`]$/g, "").trim();
      if (!entry) continue;
      if (/^(primary|unique|index|key|constraint|foreign|check)\b/i.test(entry)) continue;
      const column = /^`?([A-Za-z0-9_]+)`?\s+[A-Za-z]/.exec(entry);
      if (column) columns.add(column[1]);
    }
    tables.push([match[1], columns]);
  }
  return tables;
}

function topLevelEntries(body) {
  const entries = [];
  let depth = 0;
  let buffer = "";
  for (const character of body) {
    if ("([{".includes(character)) depth++;
    else if (")]}".includes(character)) depth--;
    if (character === "," && depth === 0) {
      entries.push(buffer.trim());
      buffer = "";
    } else buffer += character;
  }
  if (buffer.trim()) entries.push(buffer.trim());
  return entries.filter((entry) => entry && !entry.startsWith("//") && !entry.startsWith("..."));
}

export function digest(columns) {
  return createHash("sha1").update([...columns].sort().join("\n")).digest("hex").slice(0, 12);
}

/** Every hand-built fixture table that a deploy-owned schema table also declares, with what the fixture is missing. */
export function scan({ root = ROOT } = {}) {
  const schema = schemaColumns(fs.readFileSync(path.join(root, "drizzle/schema.ts"), "utf8"));
  const dir = path.join(root, "e2e");
  const specs = fs.readdirSync(dir).filter((name) => name.endsWith(".ts")).sort();
  const findings = [];
  for (const spec of specs) {
    const source = fs.readFileSync(path.join(dir, spec), "utf8");
    for (const [table, columns] of fixtureTables(source)) {
      const declared = schema.get(table);
      if (!declared) continue;
      findings.push({
        spec,
        table,
        missing: [...declared].filter((column) => !columns.has(column)).sort(),
      });
    }
  }
  findings.sort((a, b) => (a.spec === b.spec ? a.table.localeCompare(b.table) : a.spec.localeCompare(b.spec)));
  return { schemaTables: schema.size, specsScanned: specs.length, findings };
}

/** The baseline shape: one line per spec and table, carrying a count and a digest rather than the column list. */
export function baselineOf(findings) {
  const baseline = {};
  for (const { spec, table, missing } of findings) {
    baseline[spec] ??= {};
    baseline[spec][table] = { missing: missing.length, digest: digest(missing) };
  }
  return baseline;
}

export const BASELINE_PATH = path.join(ROOT, "scripts/spec-fixture-tables.baseline.json");

export function readBaseline(file = BASELINE_PATH) {
  return JSON.parse(fs.readFileSync(file, "utf8")).entries;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = scan();
  if (process.argv.includes("--write")) {
    const body = {
      "//": "Hand-built e2e fixture tables that copy a drizzle/schema.ts table, with the columns each one is missing.",
      "//regenerate": "node scripts/specFixtureTables.mjs --write",
      entries: baselineOf(result.findings),
    };
    fs.writeFileSync(BASELINE_PATH, `${JSON.stringify(body, null, 2)}\n`);
    console.log(`wrote ${Object.keys(body.entries).length} specs to ${path.relative(ROOT, BASELINE_PATH)}`);
  } else {
    console.log(JSON.stringify({ schemaTables: result.schemaTables, specsScanned: result.specsScanned, findings: result.findings.length }, null, 2));
  }
}
