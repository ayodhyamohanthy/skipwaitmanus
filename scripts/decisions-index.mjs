#!/usr/bin/env node
// The decision index is generated, never hand-edited (docs/decisions/README.md, rule 4). It lists every decision
// that has moved out of the shared table into its own file, so a reader can find a decision without opening 900
// files, and `--check` fails when the committed index is stale instead of letting the two drift apart.
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { compareDecisionIds, decisionIdFromFileName } from "./nextTaskCore.mjs";

const DIR = "docs/decisions";
const OUT = `${DIR}/INDEX.md`;

/** Every decision file in the directory, oldest id first (D-7663: exact digit order, not a float compare). */
export function decisionFiles(dir = DIR) {
  return readdirSync(dir)
    .filter(name => decisionIdFromFileName(name) !== null)
    .sort((a, b) => compareDecisionIds(decisionIdFromFileName(a), decisionIdFromFileName(b)));
}

const field = (front, key) => {
  const match = new RegExp(`^${key}:\\s*(.*)$`, "m").exec(front);
  return match ? match[1].trim() : "";
};

/** The index markdown for the files present. */
export function generateIndex(dir = DIR) {
  const files = decisionFiles(dir);
  const lines = [
    "# Decision index",
    "",
    "Generated from `docs/decisions/D-<id>.md` by `scripts/decisions-index.mjs`. Never edit this file: a hand edit is",
    "reverted by the next generation, and `--check` fails when it is stale.",
    "",
    `${files.length} decisions.`,
    "",
    "| ID | Date | Title | Status | Affects |",
    "| --- | --- | --- | --- | --- |",
  ];
  for (const name of files) {
    const text = readFileSync(`${dir}/${name}`, "utf8");
    const front = /^---\n([\s\S]*?)\n---\n/.exec(text)?.[1] ?? "";
    const body = text.slice((/^---\n[\s\S]*?\n---\n/.exec(text)?.[0] ?? "").length);
    const title = (/^\*\*(.+?)\*\*/.exec(body.split("\n")[0] ?? "")?.[1] ?? "").replace(/\|/g, "\\|");
    lines.push(`| ${field(front, "id")} | ${field(front, "date")} | ${title} | ${field(front, "status")} | ${field(front, "affects").replace(/\|/g, "\\|")} |`);
  }
  return lines.join("\n") + "\n";
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const next = generateIndex();
  if (process.argv.includes("--check")) {
    // The index is generated on demand and not committed (D-1096): it is derived from the decision files, so
    // committing it gave every lane a shared artifact to collide on without adding a fact. A copy that is
    // committed anyway is still held to the files it lists; its absence is the expected state, not a failure.
    let current = null;
    try {
      current = readFileSync(OUT, "utf8");
    } catch {
      current = null;
    }
    if (current === null) {
      console.error(`${OUT} is not committed, as intended; ${decisionFiles().length} decision files generate cleanly`);
    } else if (current !== next) {
      console.error(`::error::${OUT} is stale and should not be committed at all; delete it and run node scripts/decisions-index.mjs --print`);
      process.exit(1);
    } else {
      console.error(`${OUT} is committed and matches the ${decisionFiles().length} decision files; delete it - it is generated on demand`);
    }
  } else if (process.argv.includes("--print")) {
    process.stdout.write(next);
  } else {
    writeFileSync(OUT, next);
    console.error(`wrote ${OUT} for ${decisionFiles().length} decision files`);
  }
}
