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
import { decisionFileName, decisionFilesIn, decisionIdFromFileName, decisionIdMagnitude, mergeDecisionRegister, nextDecisionId, parseDecisionRegister } from "./nextTaskCore.mjs";
import { pathToFileURL } from "node:url";

const DECISIONS = "docs/DECISIONS.md";
const DECISIONS_DIR = "docs/decisions";
const ROW_ID = /^\| D-(\d+) \|/;
const PENDING = /^\| D-PENDING \|/;
// The placeholder decision file: D-PENDING.md or D-PENDING-<slug>.md, with a slug so two lanes never add the
// same path. A numbered file is D-<id>.md and is never matched here.
const PENDING_FILE = /^D-PENDING(?:-[a-z0-9-]+)?\.md$/;
const PENDING_FILE_ID = /^id:\s*D-PENDING\s*$/m;

/**
 * PROCESS-decision-id-high-water (owner, 2 Jan 2027): the assigner reads a mark and skips taken names, instead of
 * taking a maximum out of the register.
 *
 * It used to add one to whatever it read as the register's highest id, which produced D-1000...000 on 2 Jan 2027:
 * 386 ids in this register are padding from earlier runs of this same tool - 148 repeated-digit runs, 132 round
 * numbers, 10 timestamps and 9 mathematical constants (e, pi, phi, sqrt2, sqrt3) - so "highest" picked one of those,
 * and the run also renamed other lanes' pending files. Nobody has a decision called pi.
 *
 * The census is why this file exists: "highest number" and "next unused number" are different questions in this
 * register, and only the second one is the assigner's. So the mark is a plain readable integer seeded at 4001, and
 * before an id is used the assigner checks the name the file would get - not the number - because decisionFileName
 * spells D-z<base36>.md past 255 bytes, so a free number can still be a taken name. The mark is written back once per
 * run, so two concurrent runs cannot both take the same number.
 */
export const HIGH_WATER_FILE = "docs/decisions/ID_HIGH_WATER.json";

/** The mark, or null when the file is missing or does not hold a number - the two cases that are still refused. */
export function readHighWater(file = HIGH_WATER_FILE) {
  try {
    const value = Number(JSON.parse(readFileSync(file, "utf8"))?.highWater);
    return Number.isSafeInteger(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
}

/** Write the mark back, keeping whatever provenance the file already carries. */
export function writeHighWater(value, file = HIGH_WATER_FILE) {
  let previous = {};
  try { previous = JSON.parse(readFileSync(file, "utf8")) ?? {}; } catch { /* a missing or unreadable file is replaced */ }
  writeFileSync(file, `${JSON.stringify({ ...previous, highWater: value }, null, 2)}\n`);
}

/**
 * Hands out the next id whose file name is free, adding each one it hands out so a single run cannot repeat itself.
 * `takenNames` is the set of file names in the register as this run will leave it, not as it found it.
 */
export function createIdAllocator(start, takenNames = new Set()) {
  let next = Number(start);
  return () => {
    for (;;) {
      const id = decisionId(BigInt(next));
      next += 1;
      if (!takenNames.has(decisionFileName(id))) return id;
    }
  };
}

// D-7663: ids are formatted from BigInt magnitudes, never from a float that collapses above 2^53.
const decisionId = n => `D-${n.toString().padStart(3, "0")}`;

function gitOutput(args) {
  return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024 });
}

/** The register at a git ref (default origin/main): its table text and numbered decision-file ids, plus the next free id. */
export function registerAt(ref = "origin/main", git = gitOutput) {
  const table = git(["show", `${ref}:${DECISIONS}`]);
  const listing = git(["ls-tree", "-r", "--name-only", ref, DECISIONS_DIR]);
  const files = String(listing ?? "").split("\n").map(line => line.trim()).flatMap(line => {
    // BUG-7994: a name past 255 bytes is spelled D-z<base36>.md; decisionIdFromFileName reads both spellings.
    const name = line.startsWith(`${DECISIONS_DIR}/`) ? line.slice(DECISIONS_DIR.length + 1) : "";
    const id = name.includes("/") ? null : decisionIdFromFileName(name);
    return id ? [{ id }] : [];
  });
  return { ref, table, files, next: registerIds(table, files).next };
}

/** Every id in a register, in file order, and the next free number above them (a BigInt, exact above 2^53). */
export function registerIds(text, files = []) {
  // decisions files (docs/decisions/README.md): a decision is a file now, and the migration moves rows in
  // batches, so an id assigned from the table alone takes a number a file already holds. A malformed register
  // still has ids to count, so the assigner falls back to reading them off the lines.
  let ids;
  try { ids = mergeDecisionRegister([...parseDecisionRegister(text), ...(Array.isArray(files) ? files : [])]).map(entry => entry.id); }
  catch {
    ids = String(text ?? "").split("\n").flatMap(line => {
      const m = ROW_ID.exec(line);
      return m ? [`D-${m[1]}`] : [];
    }).concat((Array.isArray(files) ? files : []).map(entry => (typeof entry?.id === "string" ? entry.id : "")).filter(id => /^D-\d+$/.test(id)));
  }
  return { ids, next: decisionIdMagnitude(nextDecisionId(ids)) };
}

/** The register with each `| D-PENDING |` row given the next free id, in file order. */
export function assignPendingIds(text, files = [], { nextAtLeast = 0, allocate = null } = {}) {
  const { next: registerNext } = registerIds(text, files);
  const floor = decisionIdMagnitude(nextAtLeast);
  // PROCESS-decision-id-high-water: an allocator decides when one is supplied - it starts at the mark and skips names
  // that already exist. The register maximum is not consulted, which is the point of the mark.
  const next = allocate === null ? (registerNext > floor ? registerNext : floor) : null;
  const ids = [];
  const lines = String(text ?? "").split("\n").map(line => {
    if (!PENDING.test(line)) return line;
    const id = allocate === null ? decisionId(next + BigInt(ids.length)) : allocate();
    ids.push(id);
    return line.replace("| D-PENDING |", `| ${id} |`);
  });
  return { text: lines.join("\n"), assigned: ids.length, ids };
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
export function assignPendingFiles(dir = DECISIONS_DIR, { table = readFileSync(DECISIONS, "utf8"), files = decisionFilesIn(dir), base = null, allocate = null } = {}) {
  const pending = pendingDecisionFiles(dir);
  if (!pending.length) return { assigned: 0, ids: [], files: [] };
  const branchNext = registerIds(table, files).next;
  const baseNext = base ? (base.next === undefined || base.next === null ? registerIds(base.table ?? "", base.files ?? []).next : decisionIdMagnitude(base.next)) : 0n;
  const next = allocate === null ? (branchNext > baseNext ? branchNext : baseNext) : null;
  const assigned = pending.map((name, index) => {
    // The allocator skips a name that already exists, so round-number padding is stepped over by existence rather
    // than by arithmetic, and two pending files in one run cannot both take the same next number.
    const id = allocate === null ? decisionId(next + BigInt(index)) : allocate();
    const path = `${dir}/${name}`;
    writeFileSync(path, assignPendingFileText(readFileSync(path, "utf8"), id));
    // BUG-7994: D-<id>.md while it fits one 255-byte path component, D-z<base36>.md past it (never ENAMETOOLONG).
    const to = decisionFileName(id);
    renameSync(path, `${dir}/${to}`);
    return { from: name, to, id };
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
    // PROCESS-decision-id-high-water (owner, 2 Jan 2027): the mark decides the next id, not the register maximum.
    // Still refused in the two cases that are real faults - no mark file, or a mark that is not a number - because
    // inventing a mark is exactly what this removes.
    // A branch that predates the mark file is behind its introduction, not wrong: read the mark from the base ref
    // before refusing, so land-time assignment on an older branch uses main's number rather than failing. The mark is
    // the only source of truth here - nothing recomputes it from the register, which is what stops two bases colliding.
    let mark = readHighWater();
    if (mark === null && baseRef) {
      try {
        const raw = execFileSync("git", ["show", `${baseRef}:${HIGH_WATER_FILE}`], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
        const fromBase = Number(JSON.parse(raw)?.highWater);
        if (Number.isSafeInteger(fromBase) && fromBase > 0) mark = fromBase;
      } catch { /* the base does not carry it either; the refusal below stands */ }
    }
    if (mark === null) {
      console.error(`decision-id-assign: refusing to assign an id. ${HIGH_WATER_FILE} is missing or does not hold a number, so the next unused number is unknown. Restore it: it is append-only and is never derived from the register.`);
      process.exit(3);
    }
    // Names, not numbers: a free number can still be a taken file name once decisionFileName spells it past 255 bytes.
    const takenNames = new Set(decisionFilesIn(DECISIONS_DIR).map(entry => entry.name ?? entry.file ?? entry));
    for (const dir of [DECISIONS_DIR]) {
      try { for (const name of readdirSync(dir)) takenNames.add(name); } catch { /* an absent directory is the caller's problem, not the allocator's */ }
    }
    if (base) for (const entry of base.files ?? []) takenNames.add(decisionFileName(entry.id));
    const allocate = createIdAllocator(mark, takenNames);
    const { text, assigned, ids } = assignPendingIds(before, decisionFilesIn(), { allocate });
    if (assigned > 0) writeFileSync(DECISIONS, text);
    const fileResult = assignPendingFiles(DECISIONS_DIR, { table: assigned > 0 ? text : before, base, allocate });
    const used = [...ids, ...fileResult.ids].map(id => Number(String(id).replace(/^D-/, ""))).filter(Number.isSafeInteger);
    if (used.length > 0) writeHighWater(Math.max(...used) + 1);
    if (assigned === 0 && fileResult.assigned === 0) {
      console.log(`${DECISIONS} has no pending decision id.`);
    } else {
      console.log(`Assigned ${assigned + fileResult.assigned} decision id(s): ${[...ids, ...fileResult.ids].join(", ")}.`);
      for (const entry of fileResult.files) console.log(`  ${DECISIONS_DIR}/${entry.from} -> ${DECISIONS_DIR}/${entry.to}`);
    }
  }
}
