#!/usr/bin/env node
/**
 * PROCESS-id-assign (owner, 22 Dec 2026): a decision ID is not chosen by whoever writes the row
 * first, it is assigned where the row lands. Four renumbers and a rebase in one night came from
 * two lanes picking D-1035 and D-1036 while both branches were open, and no rule about picking
 * more carefully fixes that: the collision is in the timing, not the care.
 *
 * A writer opens the row as `| D-PENDING |` and runs nothing. The id is assigned from the
 * register itself, against the main it is about to land on, at merge time:
 *
 *   node scripts/decision-id-assign.mjs           # rewrite every D-PENDING row, in file order
 *   node scripts/decision-id-assign.mjs --check   # exit 1 if any row is still pending
 *
 * Ids are the next free numbers above the highest in the file, so two branches that both merge
 * in sequence cannot take the same one: the second sees the first's row in main's register.
 * `decision-id-check.mjs` refuses a register on main that still carries a placeholder, which is
 * how the step is enforced after the fact when a merge forgets it.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { decisionFilesIn, mergeDecisionRegister, parseDecisionRegister } from "./nextTaskCore.mjs";
import { pathToFileURL } from "node:url";

const DECISIONS = "docs/DECISIONS.md";
const ROW_ID = /^\| D-(\d+) \|/;
const PENDING = /^\| D-PENDING \|/;

const decisionId = n => `D-${String(n).padStart(3, "0")}`;

/** Every id in a register, in file order, and the next free number above them. */
export function registerIds(text, files = []) {
  // decisions files (docs/decisions/README.md): a decision is a file now, and the migration moves rows in
  // batches, so an id assigned from the table alone takes a number a file already holds. A malformed register
  // still has ids to count, so the assigner falls back to reading them off the lines.
  let ids;
  try { ids = mergeDecisionRegister([...parseDecisionRegister(text), ...(Array.isArray(files) ? files : [])]).map(entry => entry.number); }
  catch {
    ids = String(text ?? "").split("\n").flatMap(line => {
      const m = ROW_ID.exec(line);
      return m ? [Number(m[1])] : [];
    }).concat((Array.isArray(files) ? files : []).map(entry => Number(entry?.number)).filter(Number.isSafeInteger));
  }
  const highest = ids.reduce((max, n) => (n > max ? n : max), 0);
  return { ids, next: highest + 1 };
}

/** The register with each `| D-PENDING |` row given the next free id, in file order. */
export function assignPendingIds(text, files = []) {
  const { next } = registerIds(text, files);
  let assigned = 0;
  const lines = String(text ?? "").split("\n").map(line => {
    if (!PENDING.test(line)) return line;
    const id = decisionId(next + assigned);
    assigned += 1;
    return line.replace("| D-PENDING |", `| ${id} |`);
  });
  return { text: lines.join("\n"), assigned, ids: Array.from({ length: assigned }, (_, i) => decisionId(next + i)) };
}

export function pendingRows(text) {
  return String(text ?? "").split("\n").filter(line => PENDING.test(line)).length;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const check = process.argv.includes("--check");
  const before = readFileSync(DECISIONS, "utf8");
  if (check) {
    const pending = pendingRows(before);
    if (pending > 0) {
      console.error(`${DECISIONS} has ${pending} row(s) still reading D-PENDING. Run: node scripts/decision-id-assign.mjs`);
      process.exit(1);
    }
    console.log(`${DECISIONS} has no pending decision id.`);
  } else {
    const { text, assigned, ids } = assignPendingIds(before, decisionFilesIn());
    if (assigned === 0) {
      console.log(`${DECISIONS} has no pending decision id.`);
    } else {
      writeFileSync(DECISIONS, text);
      console.log(`Assigned ${assigned} decision id(s): ${ids.join(", ")}.`);
    }
  }
}
