#!/usr/bin/env node
// PROCESS-assignments-per-row (D-1267): the row register is docs/plans/rows/, one file per row, so two
// lanes adding rows no longer conflict. A branch that edits the same row file main also edited can still
// conflict; this tool rebases a branch onto current main and reapplies that branch's own rows, leaving
// main's rows untouched. It refuses rather than guesses when a row it would reapply is one somebody else
// also changed, and it is safe to run again: a branch already carrying its rows on current main is
// reported up to date and nothing moves.
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ROWS_DIR, canonicalRowJson, parseRowFile, rowFileOrder, rowFileName } from "./nextTaskCore.mjs";
import { readRowRegisterAt } from "./rowRegister.mjs";

const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 }).trim();
const show = ref => readRowRegisterAt(git("rev-parse", ref));

const rowsOf = doc => (Array.isArray(doc) ? doc : doc.tasks ?? []);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * The rows this branch owns: added by it, or changed by it, relative to the commit both sides started from.
 * `refused` names rows another lane changed under it, which a rebase must not silently overwrite.
 */
export function ownRows({ base, mine, main }) {
  const byId = doc => new Map(rowsOf(doc).map(row => [row.id, row]));
  const baseRows = byId(base), mineRows = byId(mine), mainRows = byId(main);
  const own = [], refused = [];
  for (const [id, row] of mineRows) {
    if (same(row, baseRows.get(id))) continue; // untouched by this branch
    const onMain = mainRows.get(id);
    if (onMain && !same(onMain, row) && !same(onMain, baseRows.get(id))) {
      refused.push({ id, why: "main carries a different version of this row than the one this branch started from" });
      continue;
    }
    own.push(row);
  }
  return { own, refused };
}

/**
 * Main's document with this branch's rows put back: an existing row is replaced where it sits, so main's
 * order is kept, and a new row is appended in the branch's own order. Every other row is main's, byte for
 * byte.
 */
export function mergeRows({ main, own }) {
  const doc = Array.isArray(main) ? [...main] : { ...main, tasks: [...rowsOf(main)] };
  const rows = Array.isArray(main) ? doc : doc.tasks;
  const added = [], updated = [];
  for (const row of own) {
    const at = rows.findIndex(candidate => candidate.id === row.id);
    if (at >= 0) { if (!same(rows[at], row)) { rows[at] = row; updated.push(row.id); } }
    else { rows.push(row); added.push(row.id); }
  }
  return { doc, added, updated };
}

/** Write the branch's own rows into the checked-out rows directory, replacing a row's file or adding one. */
function writeOwnRows(own) {
  const names = readdirSync(ROWS_DIR).filter(name => name.endsWith(".json") && !name.startsWith("_")).sort(rowFileOrder);
  const byId = new Map();
  let next = 1;
  for (const name of names) {
    const row = parseRowFile(readFileSync(join(ROWS_DIR, name), "utf8"), `${ROWS_DIR}/${name}`);
    byId.set(row.id, name);
    const match = /^(\d+)-/.exec(name);
    if (match) next = Math.max(next, Number(match[1]) + 1);
  }
  for (const row of own) {
    const name = byId.get(row.id) ?? rowFileName(next++, row.id);
    writeFileSync(join(ROWS_DIR, name), canonicalRowJson(row));
  }
}

function main(argv) {
  const branch = argv[0] ?? git("rev-parse", "--abbrev-ref", "HEAD");
  const mainRef = argv[1] ?? "origin/main";
  if (git("status", "--porcelain")) {
    console.error("rebaseAssignmentRows: the tree is not clean; commit or stash before rebasing");
    process.exit(1);
  }
  git("fetch", "origin", "main");
  const base = show(git("merge-base", branch, mainRef));
  const mine = show(branch);
  const mainDoc = show(mainRef);
  if (!base || !mine || !mainDoc) {
    console.error(`rebaseAssignmentRows: cannot read the row register (${ROWS_DIR}) at the base, the branch or ${mainRef}`);
    process.exit(1);
  }
  const { own, refused } = ownRows({ base, mine, main: mainDoc });
  if (refused.length) {
    for (const hit of refused) console.error(`::error::${hit.id}: ${hit.why}. Resolve it by hand; this tool will not overwrite another lane's row.`);
    process.exit(1);
  }
  if (!own.length) {
    console.error(`rebaseAssignmentRows: ${branch} changes no assignment row; nothing to reapply`);
  }
  // Rebase onto main. A conflict in the rows directory is resolved by taking main's copy and putting this
  // branch's rows back into it, which is the whole point; any other conflict stops the run for a person.
  let rebaseFailed = false;
  try { git("rebase", mainRef); } catch { rebaseFailed = true; }
  if (rebaseFailed) {
    const conflicted = git("diff", "--name-only", "--diff-filter=U").split("\n").filter(Boolean);
    const onlyRows = conflicted.length > 0 && conflicted.every(path => path.startsWith(`${ROWS_DIR}/`));
    if (!onlyRows) {
      console.error(`rebaseAssignmentRows: conflicts outside ${ROWS_DIR}/ (${conflicted.join(", ")}); resolve by hand`);
      process.exit(1);
    }
    git("checkout", "--ours", ROWS_DIR);
    writeOwnRows(own);
    git("add", ROWS_DIR);
    try { git("-c", "core.editor=true", "rebase", "--continue"); }
    catch {
      console.error("rebaseAssignmentRows: the rebase still does not continue; resolve by hand");
      process.exit(1);
    }
    const mainIds = new Set(rowsOf(mainDoc).map(row => row.id));
    console.error(`rebaseAssignmentRows: ${branch} rebased onto ${mainRef}; rows added: ${own.filter(row => !mainIds.has(row.id)).map(row => row.id).join(", ") || "none"}; rows updated: ${own.filter(row => mainIds.has(row.id)).map(row => row.id).join(", ") || "none"}`);
    return;
  }
  const { added, updated } = mergeRows({ main: mainDoc, own });
  console.error(`rebaseAssignmentRows: ${branch} was already on ${mainRef}; rows it owns: ${own.map(row => row.id).join(", ")}; added on main: ${added.join(", ") || "none"}; updated: ${updated.join(", ") || "none"}`);
}

if (process.argv[1] && process.argv[1].endsWith("rebaseAssignmentRows.mjs")) main(process.argv.slice(2));
