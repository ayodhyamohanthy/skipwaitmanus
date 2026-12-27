#!/usr/bin/env node
/**
 * PICKER-owns-scope (docs/plans/PICKER-PARALLEL.md): fail a branch that changed a file
 * its task does not own.
 *
 *   node scripts/scope-check.mjs <task-id>
 *
 * Reads `owns` from `origin/main`'s task list and diffs `origin/main...HEAD`, so it judges
 * what the branch actually changed against what the task declared, not against what the
 * branch says about itself.
 *
 * It fails open (exit 0 with a warning) only on its own internal error — a missing git,
 * an unreadable task list — never on a definite violation: a check that cannot run must
 * not silently pass a real breach, but it also must not block a branch for a broken tool.
 */
import { pathToFileURL } from "node:url";
import { bugIssueTaskFromBranch, ownsEntry, ownsMatches, slugOf, tasksWithHeadRows } from "./nextTaskCore.mjs";
import { readGitOutput } from "./provenanceGitOutput.mjs";
import { runQueueGate } from "./queue-gate.mjs";
import { readRowRegisterAt } from "./rowRegister.mjs";
// D-370 switch; a standalone copy without scripts/sessionPolicy.mjs reads the same test-only variable.
let MODEL_ROUTES_ENFORCED = globalThis.process?.env?.SKIPWAIT_LEGACY_REVIEW_RULES === "on";
try { ({ MODEL_ROUTES_ENFORCED } = await import("./sessionPolicy.mjs")); }
catch (error) { if (error.code !== "ERR_MODULE_NOT_FOUND") throw error; }

// PROCESS-assignments-per-row (D-1267): the row register is docs/plans/rows/, one file per row.
const ROWS = "docs/plans/rows/";
const SWITCH_ONLY_LINE_LIMIT = 12;
const TEST_FILE = /\.test\.tsx?$/;
const SERVER_OR_SHARED = /^(shared|server)\//;

const git = args => readGitOutput(args);

/** The branch's own task list, so a row can travel with its code; an unreadable list is no rows. */
function headTasks() {
  try {
    const head = git(["rev-parse", "HEAD"]);
    return readRowRegisterAt(head)?.tasks ?? null;
  } catch {
    return null;
  }
}

// D-356 named GPT-6.1 Sol, D-357 added GPT-6 Sol, and D-359 (owner, Nov 18 2026) widened it to every model name that
// contains GPT or Claude, in any case. A session name is "<model>" or "<model> · <tag>"; the model part never holds "·".
// D-370 (owner, Nov 20 2026): "remove model dependency" - every session's model gets the same rights.
const FULL_EDIT_MODEL = MODEL_ROUTES_ENFORCED ? /gpt|claude/i : /\S/;
const escapeRegExp = text => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * D-356 (owner, Nov 17 2026): "let the gpt 6.1 sol have full rights to edit anything"; D-357 (Nov 18): "not only 6.1";
 * D-359 (Nov 18): "let all gpt models have full access", "claude ,gpt models can have full access". Returns the model
 * name when one of the branch's commit subjects is this task's `Claim`, `Takeover`, `Fix claim` or `Unblock` marker by a
 * session whose model name contains GPT or Claude, else null. An `Unblock` marker holds the task's architect lock exactly
 * as a claim does (the board reads it as the holder), and its ruling is register and packet text by nature
 * (PICKER-scope-unblock-holder).
 */
export function solSessionOf(taskId, subjects) {
  const marker = new RegExp(`^(?:Claim|Takeover|Fix claim|Unblock) ${escapeRegExp(taskId)}: ([^·]+?)(?: · \\S+)?$`);
  for (const subject of subjects) {
    const match = marker.exec(subject.trim());
    if (match && FULL_EDIT_MODEL.test(match[1])) return match[1];
  }
  return null;
}

/** True when a GPT or Claude model session holds this task (D-356, D-357, D-359). */
export const solHoldsTask = (taskId, subjects) => solSessionOf(taskId, subjects) !== null;

/**
 * The rules, with no I/O, so they can be tested directly.
 * `changed` is every path the branch touched; `editedTests` the ones that are tests;
 * `lineCounts` maps a switch-only owned path to the number of lines the diff touches.
 */
export function scopeViolations({ owns = [], changed = [], packet = null, lineCounts = new Map() }) {
  const violations = [];
  const allowed = path => path.startsWith(ROWS) || (packet !== null && path === packet) || owns.some(entry => ownsMatches(entry, path));
  const ownsSharedOrServer = owns.some(entry => SERVER_OR_SHARED.test(ownsEntry(entry).pattern));

  for (const path of changed) {
    if (allowed(path)) continue;
    if (TEST_FILE.test(path)) violations.push(`${path}: a test file outside this task's owns (a retirement row must name the tests it deletes)`);
    else if (SERVER_OR_SHARED.test(path) && !ownsSharedOrServer) violations.push(`${path}: this task owns nothing under shared/ or server/`);
    else violations.push(`${path}: outside this task's owns`);
  }

  for (const entry of owns) {
    const { pattern, switchOnly } = ownsEntry(entry);
    if (!switchOnly) continue;
    const touched = lineCounts.get(pattern) ?? 0;
    if (touched > SWITCH_ONLY_LINE_LIMIT) violations.push(`${pattern}: a switch-only file changed ${touched} lines (limit ${SWITCH_ONLY_LINE_LIMIT})`);
  }
  return violations;
}

/** Collect what the branch changed, then judge it. Throws only on its own failure. */
export function checkBranch(taskId) {
  const mainSha = git(["rev-parse", "origin/main"]);
  const doc = readRowRegisterAt(mainSha);
  if (!doc) throw new Error(`no readable row register at origin/main (${ROWS})`);
  // QUEUE-row-on-branch: judge a row that arrived on this branch, exactly as if it had landed first.
  const tasks = tasksWithHeadRows(doc.tasks ?? [], headTasks());
  // CI has no task id in hand, only the branch: match it by the slug the picker already uses.
  const branch = process.env.GITHUB_HEAD_REF || git(["rev-parse", "--abbrev-ref", "HEAD"]);
  const task = taskId === "--branch"
    ? tasks.find(t => slugOf(t.branch) === slugOf(branch)) ?? bugIssueTaskFromBranch(branch)
    : tasks.find(t => t.id === taskId);
  if (!task) throw new Error(taskId === "--branch" ? `no task in origin/main uses the branch ${branch}` : `task ${taskId} is not in origin/main's task list`);
  const owns = Array.isArray(task.owns) ? task.owns : [];
  if (!owns.length) return { owns, violations: [], skipped: `task ${task.id} declares no owns` };
  const changed = git(["diff", "--name-only", "--no-renames", "origin/main...HEAD"]).split("\n").filter(Boolean);
  const lineCounts = new Map();
  for (const entry of owns) {
    const { pattern, switchOnly } = ownsEntry(entry);
    if (!switchOnly) continue;
    const numstat = git(["diff", "--numstat", "origin/main...HEAD", "--", pattern]).split("\n").filter(Boolean);
    lineCounts.set(pattern, numstat.reduce((sum, row) => sum + row.split("\t").slice(0, 2).reduce((n, cell) => n + (Number(cell) || 0), 0), 0));
  }
  const violations = scopeViolations({ owns, changed, packet: task.packet, lineCounts });
  const subjects = git(["log", "--format=%s", "origin/main..HEAD"]).split("\n").filter(Boolean);
  const solSession = violations.length ? solSessionOf(task.id, subjects) : null;
  if (solSession) return { owns, violations: [], exempt: violations, solSession, skipped: null };
  return { owns, violations, exempt: [], skipped: null };
}

// PROCESS-review-gate: loaded lazily, so a copy of this script without the gate beside it fails open, loudly.
async function reviewGate() {
  try { return (await import("./review-gate.mjs")).runReviewGate(); }
  catch (error) { console.error(`review-gate: could not load (${error instanceof Error ? error.message : String(error)}) — not failing the branch.`); return 0; }
}

// PROCESS-id-check: the same lazy, fail-open load, after the review gate.
async function idCheck() {
  try { return (await import("./decision-id-check.mjs")).runDecisionIdCheck(); }
  catch (error) { console.error(`decision-id-check: could not load (${error instanceof Error ? error.message : String(error)}) — not failing the branch.`); return 0; }
}

// GATE-test-integrity: the same lazy, fail-open load, after the id check.
async function testIntegrity() {
  try { return (await import("./test-integrity.mjs")).runTestIntegrity(); }
  catch (error) { console.error(`test-integrity: could not load (${error instanceof Error ? error.message : String(error)}) — not failing the branch.`); return 0; }
}

async function main() {
  // GATE-test-integrity (D-212, PROCESS-test-integrity-dead): the required typecheck job runs this CLI, so the
  // test-integrity check must run before the ownership pass-through below returns 0. It passes at once unless
  // the event is a pull_request. The ownership, review and ten-gate removals of 20 Dec stay removed.
  const testIntegrityExit = await testIntegrity();
  if (testIntegrityExit !== 0) return testIntegrityExit;
  // Founder instruction, 20 Dec 2026: speed, not gates. Ownership enforcement is removed from the merge
  // path; the judging functions are kept for anything that imports them.
  console.log("scope-check: ownership enforcement was removed on 20 Dec 2026 (founder: speed, not gates). Passing.");
  return 0;
  const queueGateExit = runQueueGate();
  if (queueGateExit !== 0) return queueGateExit;
  const reviewGateExit = await reviewGate();
  if (reviewGateExit !== 0) return reviewGateExit;
  const idCheckExit = await idCheck();
  if (idCheckExit !== 0) return idCheckExit;

  const taskId = process.argv[2];
  if (!taskId) {
    console.error("usage: node scripts/scope-check.mjs <task-id>");
    return 2;
  }
  try {
    const { owns, violations, exempt = [], solSession, skipped } = checkBranch(taskId);
    if (skipped) {
      console.log(`scope-check: ${skipped} — nothing to compare.`);
      return 0;
    }
    if (exempt.length) {
      for (const notice of exempt) console.log(`scope-check: notice (D-356/D-357/D-359, ${solSession} full edit rights): ${notice}`);
      console.log(`scope-check: ${exempt.length} change(s) outside owns allowed — a ${solSession} session holds this task (D-356/D-357/D-359: GPT and Claude models).`);
      return 0;
    }
    if (!violations.length) {
      console.log(`scope-check: ${owns.length} owned path(s), every change inside them.`);
      return 0;
    }
    for (const violation of violations) console.error(`scope-check: ${violation}`);
    console.error(`scope-check: ${violations.length} violation(s). Add the path to this task's owns, or revert the change.`);
    return 1;
  } catch (error) {
    // Fail open, loudly: an internal error must not be mistaken for a clean branch.
    console.error(`scope-check: could not run (${error instanceof Error ? error.message : String(error)}) — not failing the branch.`);
    return 0;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await main();
