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
 *   node scripts/decision-id-assign.mjs           # rewrite every D-PENDING row and decision file
 *   node scripts/decision-id-assign.mjs --check   # exit 1 if any row or file is still pending
 *   node scripts/decision-id-assign.mjs --base origin/main   # assign against main's register too
 *
 * PROCESS-decision-id-assign-at-land (D-1289): the land path runs the assigner on the branch before merging,
 * against `origin/main`'s register, so a branch that is behind main still takes the id above main's highest.
 *
 * PROCESS-decision-id-allocation (D-1275): a decision is a file now (docs/decisions/README.md), so the
 * placeholder is a file too. A branch opens `docs/decisions/D-PENDING-<slug>.md` with `id: D-PENDING` in its
 * front matter; the slug is the branch's own, so two lanes never add the same path. The assigner gives each
 * pending file the next free id, renames it to `D-<id>.md` and rewrites its `id:`.
 *
 * Ids are the next free numbers above the highest in the register, so two branches that both merge
 * in sequence cannot take the same one: the second sees the first's row or file in main's register.
 * `decision-id-check.mjs` refuses a register on main that still carries a placeholder, which is
 * how the step is enforced after the fact when a merge forgets it.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { decisionFilesIn, mergeDecisionRegister, parseDecisionRegister } from "./nextTaskCore.mjs";
import { pathToFileURL } from "node:url";

const DECISIONS = "docs/DECISIONS.md";
const DECISIONS_DIR = "docs/decisions";
const ROW_ID = /^\| D-(\d+) \|/;
const PENDING = /^\| D-PENDING \|/;
// The placeholder decision file: D-PENDING.md or D-PENDING-<slug>.md, with a slug so two lanes never add the
// same path. A numbered file is D-<id>.md and is never matched here.
const PENDING_FILE = /^D-PENDING(?:-[a-z0-9-]+)?\.md$/;
const PENDING_FILE_ID = /^id:\s*D-PENDING\s*$/m;

const decisionId = n => `D-${String(n).padStart(3, "0")}`;

function gitOutput(args) {
  return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024 });
}

/** The register at a git ref (default origin/main): its table text and numbered decision-file ids, plus the next free id. */
export function registerAt(ref = "origin/main", git = gitOutput) {
  const table = git(["show", `${ref}:${DECISIONS}`]);
  const listing = git(["ls-tree", "-r", "--name-only", ref, DECISIONS_DIR]);
  const files = String(listing ?? "").split("\n").map(line => line.trim()).flatMap(line => {
    const match = /^docs\/decisions\/D-(\d{3,})\.md$/.exec(line);
    return match ? [{ id: `D-${match[1]}`, number: Number(match[1]) }] : [];
  });
  return { ref, table, files, next: registerIds(table, files).next };
}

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
export function assignPendingIds(text, files = [], { nextAtLeast = 0 } = {}) {
  const { next: registerNext } = registerIds(text, files);
  const next = Math.max(registerNext, Number.isSafeInteger(nextAtLeast) ? nextAtLeast : 0);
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

/** The pending decision files in `dir`, in stable name order. */
export function pendingDecisionFiles(dir = DECISIONS_DIR) {
  let names;
  try { names = readdirSync(dir); } catch (error) { if (error.code === "ENOENT") return []; throw error; }
  return names.filter(name => PENDING_FILE.test(name)).sort();
}

/** A placeholder decision file's text with its `id:` given `id`; throws when the front matter has no placeholder. */
export function assignPendingFileText(text, id) {
  if (!PENDING_FILE_ID.test(text)) throw new Error(`decision file has no "id: D-PENDING" front-matter line`);
  return text.replace(PENDING_FILE_ID, `id: ${id}`);
}

/**
 * Give each pending decision file in `dir` the next free id above the register (the table plus the numbered
 * files), in stable name order: rewrite its `id:` and rename it to `D-<id>.md`. Returns what it assigned.
 */
export function assignPendingFiles(dir = DECISIONS_DIR, { table = readFileSync(DECISIONS, "utf8"), files = decisionFilesIn(dir), base = null } = {}) {
  const pending = pendingDecisionFiles(dir);
  if (!pending.length) return { assigned: 0, ids: [], files: [] };
  const branchNext = registerIds(table, files).next;
  const baseNext = base ? (Number.isSafeInteger(base.next) ? base.next : registerIds(base.table ?? "", base.files ?? []).next) : 0;
  const next = Math.max(branchNext, baseNext);
  const assigned = pending.map((name, index) => {
    const id = decisionId(next + index);
    const path = `${dir}/${name}`;
    writeFileSync(path, assignPendingFileText(readFileSync(path, "utf8"), id));
    renameSync(path, `${dir}/${id}.md`);
    return { from: name, to: `${id}.md`, id };
  });
  return { assigned: assigned.length, ids: assigned.map(entry => entry.id), files: assigned };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const check = process.argv.includes("--check");
  const baseIndex = process.argv.indexOf("--base");
  const baseRef = baseIndex >= 0 ? process.argv[baseIndex + 1] : null;
  if (baseIndex >= 0 && (!baseRef || baseRef.startsWith("--"))) {
    console.error("decision-id-assign: --base needs a git ref such as origin/main");
    process.exit(2);
  }
  const before = readFileSync(DECISIONS, "utf8");
  if (check) {
    const pending = pendingRows(before);
    const pendingFiles = pendingDecisionFiles();
    if (pending > 0) console.error(`${DECISIONS} has ${pending} row(s) still reading D-PENDING. Run: node scripts/decision-id-assign.mjs`);
    if (pendingFiles.length > 0) console.error(`${DECISIONS_DIR} has ${pendingFiles.length} decision file(s) still reading D-PENDING: ${pendingFiles.join(", ")}. Run: node scripts/decision-id-assign.mjs`);
    if (pending > 0 || pendingFiles.length > 0) process.exit(1);
    console.log(`${DECISIONS} has no pending decision id.`);
  } else {
    let base = null;
    if (baseRef) {
      try { base = registerAt(baseRef); }
      catch (error) {
        console.error(`decision-id-assign: cannot read ${baseRef}'s register: ${error?.message ?? String(error)}`);
        process.exit(2);
      }
    }
    const { text, assigned, ids } = assignPendingIds(before, decisionFilesIn(), { nextAtLeast: base?.next ?? 0 });
    if (assigned > 0) writeFileSync(DECISIONS, text);
    const fileResult = assignPendingFiles(DECISIONS_DIR, { table: assigned > 0 ? text : before, base });
    if (assigned === 0 && fileResult.assigned === 0) {
      console.log(`${DECISIONS} has no pending decision id.`);
    } else {
      console.log(`Assigned ${assigned + fileResult.assigned} decision id(s): ${[...ids, ...fileResult.ids].join(", ")}.`);
      for (const entry of fileResult.files) console.log(`  ${DECISIONS_DIR}/${entry.from} -> ${DECISIONS_DIR}/${entry.to}`);
    }
  }
}
