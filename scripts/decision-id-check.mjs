#!/usr/bin/env node
/**
 * PROCESS-id-check (D-166, docs/plans/PROCESS-gates.md): a decision ID or a deploy migration
 * number never lands twice. On Oct 23 D-155/D-156 collided twice and 0108 three times; the
 * migration lint checks uniqueness inside one tree, never against main.
 *
 *   node scripts/decision-id-check.mjs     # check the current head against origin/main
 *
 * In CI it runs from `scripts/scope-check.mjs` after the review gate, on pull requests only.
 * It reads the `| D-NNN |` IDs that open table rows in docs/DECISIONS.md on the PR head, on
 * origin/main and on their merge base, and fails when:
 *   1. the head has an ID twice;
 *   2. an ID the branch adds (absent at the merge base) is on origin/main with different text in
 *      its first 120 characters (a collision, not the same row merged twice);
 *   3. a new `drizzle/deploy/NNNN_*.sql` (absent at the merge base) uses a number origin/main
 *      already has under another file name.
 * Each failure names the next free ID or number. Like the other gates it fails open, loudly,
 * only on its own internal error (no git, no merge base, an unreadable file).
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { compareDecisionIds, decisionIdDigits, decisionIdFromFileName, nextDecisionId, parseDecisionFile } from "./nextTaskCore.mjs";

const DECISIONS = "docs/DECISIONS.md";
const DECISIONS_DIR = "docs/decisions";
const DEPLOY_DIR = "drizzle/deploy";
const SAME_ROW_PREFIX = 120;
const ROW_ID = /^\| (D-(\d+)) \|/;
// PROCESS-decision-id-allocation (D-1275): a decision is a file, so its placeholder is a file too. A branch may
// carry one and stay green; origin/main may not.
const PENDING_FILE = /^docs\/decisions\/D-PENDING(?:-[a-z0-9-]+)?\.md$/;
const MIGRATION = /(?:^|\/)(\d{4})_[^/]*\.sql$/;
const SHA = /^[0-9a-f]{40}$/;
const git = args => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024 }).trim();

/**
 * The decisions of a register: every line that opens with `| D-NNN |`, plus the decisions that live as
 * docs/decisions/D-<id>.md files (parseDecisionFile entries). A file's identity for the collision rule is its
 * bold title, which is what the table's first 120 characters are for a row.
 */
export function decisionRows(text, files = []) {
  const rows = String(text ?? "").split("\n").flatMap(line => {
    const m = ROW_ID.exec(line);
    return m ? [{ id: m[1], prefix: line.slice(0, SAME_ROW_PREFIX) }] : [];
  });
  for (const file of Array.isArray(files) ? files : []) {
    if (!file?.id) continue;
    rows.push({ id: file.id, prefix: `**${file.title ?? ""}**`.slice(0, SAME_ROW_PREFIX) });
  }
  return rows;
}

const migrationsOf = paths => (Array.isArray(paths) ? paths : []).flatMap(path => {
  const m = MIGRATION.exec(String(path));
  return m ? [{ path: String(path), name: String(path).split("/").at(-1), num: Number(m[1]) }] : [];
});

const maxOf = nums => nums.reduce((max, n) => (n > max ? n : max), 0);
const migrationNumber = n => String(n).padStart(4, "0");
/** A huge id in a message: its first digits and its length (a 250-digit id is not readable in full). */
const briefDecisionId = id => {
  const digits = decisionIdDigits(id) ?? "";
  return digits.length > 20 ? `D-${digits.slice(0, 6)}… (${digits.length} digits)` : id;
};

/**
 * The rules, with no I/O. `head`, `main` and `base` are docs/DECISIONS.md texts; the migration
 * lists are paths (or file names) under drizzle/deploy/. Returns the violations, empty to pass.
 */
export function decisionIdViolations({ head = "", main = "", base = "", headFiles = [], mainFiles = [], baseFiles = [], mainPendingFiles = [], headPendingFiles = [], headMigrations = [], mainMigrations = [], baseMigrations = [] } = {}) {
  const violations = [];
  const headRows = decisionRows(head, headFiles);
  const mainRows = decisionRows(main, mainFiles);
  const baseIds = new Set(decisionRows(base, baseFiles).map(r => r.id));
  // D-7663: the next free id is computed from the ids' exact digit order, not from floats two large ids share.
  const nextId = nextDecisionId([...mainRows, ...headRows].map(r => r.id));

  const counts = new Map();
  for (const r of headRows) counts.set(r.id, (counts.get(r.id) ?? 0) + 1);
  for (const [id, count] of counts) {
    if (count > 1) violations.push(`${id} appears ${count} times in the decision register on this head. Renumber the newer row to the next free ID, ${nextId} (highest on origin/main + 1).`);
  }

  // PROCESS-id-assign (owner, 22 Dec 2026): an id is assigned where the row lands, so a register that
  // still reads D-PENDING has skipped the assigner - the placeholder is never a decision id.
  const pendingOnMain = String(main ?? "").split("\n").filter(line => /^\| D-PENDING \|/.test(line)).length;
  if (pendingOnMain > 0) violations.push(`${DECISIONS} on origin/main carries ${pendingOnMain} row(s) reading D-PENDING. Run node scripts/decision-id-assign.mjs and land the ids.`);
  // PROCESS-decision-id-allocation (D-1275): the same rule for a decision that is a file.
  const pendingFilesOnMain = (Array.isArray(mainPendingFiles) ? mainPendingFiles : []).filter(name => PENDING_FILE.test(String(name)));
  if (pendingFilesOnMain.length > 0) violations.push(`origin/main carries ${pendingFilesOnMain.length} decision file(s) still reading D-PENDING: ${pendingFilesOnMain.join(", ")}. Run node scripts/decision-id-assign.mjs and land the ids.`);
  // PROCESS-decision-id-pending-block (owner, 26 Dec 2026): the same rule on the pull request itself, so a
  // placeholder cannot reach main and take every lane down with it. On 26 Dec two CEO-review merges landed a
  // placeholder, the assertion above failed on origin/main for six consecutive pushes from ac9e608cd, and the
  // deploy resolver read "nothing owed - production already runs the newest green main commit" while production
  // sat frozen from 06:55Z to 07:11Z. This runs from scope-check on pull requests only, so a branch that is not
  // landing is never failed for a placeholder it is still working on.
  const pendingFilesOnHead = (Array.isArray(headPendingFiles) ? headPendingFiles : []).filter(name => PENDING_FILE.test(String(name)));
  if (pendingFilesOnHead.length > 0) violations.push(`this branch carries ${pendingFilesOnHead.length} decision file(s) still reading D-PENDING: ${pendingFilesOnHead.join(", ")}. Run node scripts/decision-id-assign.mjs before landing: it gives each file the next free id from the register on origin/main (the highest id there + 1) and renames it, and an id is never chosen by hand.`);

  const mainById = new Map(mainRows.map(r => [r.id, r]));
  const added = new Set();
  for (const r of headRows) {
    if (baseIds.has(r.id) || added.has(r.id)) continue;
    added.add(r.id);
    const onMain = mainById.get(r.id);
    if (onMain && onMain.prefix !== r.prefix) violations.push(`${r.id} is already used on origin/main by a different decision (a collision). Renumber this branch's row to the next free ID, ${nextId}.`);
  }

  // PROCESS-decision-id-monotonic (2 Jan 2027): a new decision id comes from the register, never chosen by hand.
  // On 1 Jan five ids landed below origin/main's highest and the picker never counted those rulings as newer
  // (D-202), so an id absent from origin/main must be above its highest and no farther above it than the
  // number of new decisions this head adds (main's highest + 1, +2, ... - the assigner's ids).
  const mainIds = new Set(mainRows.map(r => r.id));
  let highest = null;
  for (const r of mainRows) if (compareDecisionIds(r.id, highest) > 0) highest = r.id;
  const newOnHead = [...new Set(headRows.map(r => r.id))].filter(id => !mainIds.has(id));
  if (highest !== null && newOnHead.length > 0) {
    const nextFree = nextDecisionId(mainRows.map(r => r.id));
    const addedAbove = newOnHead.filter(id => compareDecisionIds(id, highest) > 0).length;
    const fromRegister = `The next free id from the register is ${briefDecisionId(nextFree)}: run node scripts/decision-id-assign.mjs --base origin/main — an id comes from the register, never by hand.`;
    const highestDigits = BigInt(decisionIdDigits(highest) ?? "0");
    for (const id of newOnHead) {
      if (compareDecisionIds(id, highest) <= 0) {
        violations.push(`${id} is below origin/main's highest decision id ${briefDecisionId(highest)}, so the picker never counts it as newer (D-202). ${fromRegister}`);
        continue;
      }
      const jump = BigInt(decisionIdDigits(id) ?? "0") - highestDigits;
      if (jump > BigInt(addedAbove)) violations.push(`${id} is ${jump.toString()} above origin/main's highest decision id ${briefDecisionId(highest)} while this head adds ${addedAbove} decision id(s) above it — a chosen id far above the register. ${fromRegister}`);
    }
  }

  const headM = migrationsOf(headMigrations);
  const mainM = migrationsOf(mainMigrations);
  const baseNames = new Set(migrationsOf(baseMigrations).map(m => m.name));
  const nextMigration = migrationNumber(maxOf([...mainM, ...headM].map(m => m.num)) + 1);
  for (const m of headM) {
    if (baseNames.has(m.name)) continue;
    const taken = mainM.find(other => other.num === m.num && other.name !== m.name);
    if (taken) violations.push(`${DEPLOY_DIR}/${m.name}: migration number ${migrationNumber(m.num)} is already used on origin/main by ${taken.name}. Use the next free number, ${nextMigration} (and record it in plan §5).`);
  }
  return violations;
}

function pullRequestHead() {
  const eventPath = process.env.GITHUB_EVENT_PATH;
  if (!eventPath) return null;
  const sha = JSON.parse(readFileSync(eventPath, "utf8"))?.pull_request?.head?.sha;
  return typeof sha === "string" && SHA.test(sha) ? sha : null;
}

const fileAt = (ref, path) => {
  try { return git(["show", `${ref}:${path}`]); } catch { return ""; }
};
const migrationsAt = ref => git(["ls-tree", "--name-only", `${ref}:${DEPLOY_DIR}`]).split("\n").filter(Boolean);
/** The decision files at `ref`: a decision that is a file is still a decision this check must see. */
const decisionFilesAt = ref => {
  let names;
  try { names = git(["ls-tree", "-r", "--name-only", ref, DECISIONS_DIR]).split("\n").filter(Boolean); } catch { return []; }
  // BUG-7994: D-<id>.md or, past 255 bytes, D-z<base36>.md.
  return names.filter(name => name.startsWith(`${DECISIONS_DIR}/`) && !name.slice(DECISIONS_DIR.length + 1).includes("/") && decisionIdFromFileName(name.slice(DECISIONS_DIR.length + 1)) !== null).flatMap(name => {
    const text = fileAt(ref, name);
    return text ? [parseDecisionFile(text)] : [];
  });
};
/** The placeholder decision files at `ref`: a branch may work on one, but neither origin/main nor a landing branch may keep it. */
const pendingDecisionFilesAt = ref => {
  let names;
  try { names = git(["ls-tree", "-r", "--name-only", ref, DECISIONS_DIR]).split("\n").filter(Boolean); } catch { return []; }
  return names.filter(name => PENDING_FILE.test(name));
};

/**
 * Run the check. From scope-check it runs on pull requests only (`local: false`); run on its own it
 * checks the current head, so a session can see the answer before it pushes.
 */
export function runDecisionIdCheck({ local = false } = {}) {
  try {
    const eventName = process.env.GITHUB_EVENT_NAME;
    if (!local && eventName !== "pull_request") return 0;

    // In CI the checkout is GitHub's merge of the PR into main; the PR's own head is in the event.
    const head = pullRequestHead() ?? git(["rev-parse", "HEAD"]);
    const base = git(["merge-base", "origin/main", head]);
    const violations = decisionIdViolations({
      head: fileAt(head, DECISIONS),
      main: fileAt("origin/main", DECISIONS),
      base: fileAt(base, DECISIONS),
      headFiles: decisionFilesAt(head),
      mainFiles: decisionFilesAt("origin/main"),
      baseFiles: decisionFilesAt(base),
      mainPendingFiles: pendingDecisionFilesAt("origin/main"),
      headPendingFiles: pendingDecisionFilesAt(head),
      headMigrations: migrationsAt(head),
      mainMigrations: migrationsAt("origin/main"),
      baseMigrations: migrationsAt(base),
    });
    if (!violations.length) {
      console.log(`decision-id-check: ${head.slice(0, 8)} adds no decision ID or migration number that origin/main already uses.`);
      return 0;
    }
    for (const violation of violations) console.error(`decision-id-check: ${violation}`);
    console.error(`decision-id-check: ${violations.length} violation(s) (D-166).`);
    return 1;
  } catch (error) {
    console.error(`decision-id-check: could not run (${error instanceof Error ? error.message : String(error)}) — not failing the branch.`);
    return 0;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = runDecisionIdCheck({ local: true });
}
