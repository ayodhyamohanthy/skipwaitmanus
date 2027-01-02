#!/usr/bin/env node
// D-083 / D-085: `build`, `resume`, `continue` and `next` for any AI coding
// agent. Prints the one next task from docs/plans/rows/ (Claude Code
// decides the order) and, with --claim, takes it by pushing a marker to origin
// (first push wins). Your own unfinished work always comes back first.
//
//   node scripts/next-task.mjs                                  # show the next task
//   node scripts/next-task.mjs --claim "<your model name>"      # take it (or get your own back); prints your session name
//   node scripts/next-task.mjs --claim "<session name>" --avoid <id>[,<id>]   # never hand me these tasks (my own instruction or a missing tool)
//   node scripts/next-task.mjs --claim "<session name>" --task <id>   # only that task under the normal rules, or why not (D-353 (2))
//   node scripts/next-task.mjs --heartbeat --as "<session name>"       # keep your claim alive
//   node scripts/next-task.mjs --report green|red|blocked|review|landed --task <id> --as "<session name>" --note "<one line>"
//   node scripts/next-task.mjs --status                                # the board: every priority, green or not
//   node scripts/next-task.mjs --verdict pass|findings --task <id> --as "<session name>"
//   node scripts/next-task.mjs --fixed --task <id> --as "<session name>"
//   node scripts/next-task.mjs --landed --task <id> --as "<session name>"
//
// Exit codes: 0 work to do (claimed, your own work, CEO review), 1 error,
// 2 STOP (GitHub unreadable), 3 SYNC FIRST (your work is not on origin),
// 4 WAIT, 5 NOTHING TO PICK (both only for an unnamed preview: a named session gets the CEO review
// instead, PICKER-never-idle), 6 requested task NOT ELIGIBLE (nothing claimed).
//
// It reads the task list from origin/main, never a local copy, and never
// switches branches or touches the working tree. It does read the local clone
// to report work that origin cannot see (D-085). NEXT_TASK_LIST_REF=<ref> reads
// the list from another ref; it exists only to test the picker itself.
import { loadTrustedProvenance, markerReferences, parseProvenanceLog, PROVENANCE_LOG_FORMAT, resolveTaskProvenance, routeIdentity } from "./modelProvenance.mjs";
import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  chooseSessionName, modelOfSession, parseSessionRecords, recordSession, LOOP_SESSION_ENV, loopSessionName,
  BRANCH_LOG_FORMAT, LAND_SLOT, decisionIdFromFileName, REPORT_STATUSES, architectLockOf, bugIssueBranch, bugIssueBranchHeadQuery, bugIssueFixEvidence, bugIssueOwnBranchPull, bugIssueTasks, parseBugIssueBranch, collectIssueComments, collectLandedEvidence, collectOpenIssues, collectOpenPulls, emptyLandingOf, hasDeployedPath, markerOnlyOf, mergedBranchPullFact, postFixFailureOnRelease, postFixFailureProven, verifyMergedPull, ciStateFromRuns, ciRunsHaveCompleted, classifyPushError, fixMainIdOf, fixMainMergesOf, gateOnlyRedFromJobs, legacyScopeRedFromJobs, heartbeatOf, heldAllBy, heldBy, landingSlot, leaseFor, localSyncIssues, markerSubject, eligibleBugIssue,  landedUnblocksOf, mayReport, outOfSyncOf, packetFixHead, parseBranchLog, parseDecisionFile, parseDecisionRegister, mergeDecisionRegister, parseMarker, gitOnlyMergedBranches, pickGitOnly, pickNextTask, releaseLandingSlotError, reviewLockOf, reviewStateOf, sanitizeName, sanitizeNote, sessionName, slugOf, stageHolderOf, statusBoard, validateAssignments, blockEvidenceFor, blockedReportBody, blockedReportError, parseReportBody, reportMergePrNumber, reportMergeSha, documentationOnly,
} from "./nextTaskCore.mjs";
import { renderBoard, renderBoardSummary, renderPick, renderReadAllowanceStatus, renderReleaseLights, renderResumeCommand, renderSessionChoice } from "./nextTaskText.mjs";
import { readRowRegisterAt } from "./rowRegister.mjs";
import { GithubRateLimitError, RATE_LIMIT_WAIT_MAX_MS, formatRateLimitStop, pruneGithubReadCache, readCachedEntry, sharedGithubCacheDir, tryGraphqlReadFallback, writeCachedEntry } from "./githubReadCache.mjs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { boundedGitReader, gitTimeoutMs, nullableBoundedGitReader } from "./provenanceGitOutput.mjs";
import { CLOUD_ROUTES, autoLandCandidates, autoLandHold, graphqlOrRest, releaseHoldLine, runAutoLand, supersededByOf, supersededText } from "./autoLand.mjs";
import { readMergeTreeVerdict } from "./mergeTreeGate.mjs";
import { RELEASE_BRANCH } from "./require-green-release.mjs";
import { MODEL_ROUTES_ENFORCED } from "./sessionPolicy.mjs";
import { classifyTier, tierReasonPaths } from "./tierClassifyCore.mjs";
import { classifyLocal } from "./branchHygieneCore.mjs";
import { ROADMAP_VERSIONS, laterRowsOf } from "./nextTaskPriority.mjs";
import { neverIdle } from "./nextTaskStandIn.mjs";

// Cloud sandboxes reach GitHub only through HTTPS_PROXY, which Node's fetch
// ignores unless NODE_USE_ENV_PROXY=1 (Node >= 22.21); without it the CI read
// fails and the picker stops. Re-run once with the proxy switched on.
if ((process.env.HTTPS_PROXY || process.env.https_proxy) && process.env.NODE_USE_ENV_PROXY !== "1") {
  const rerun = spawnSync(process.execPath, ["--disable-warning=UNDICI-EHPA", ...process.argv.slice(1)], { stdio: "inherit", env: { ...process.env, NODE_USE_ENV_PROXY: "1" } });
  process.exit(rerun.status ?? 1);
}

// HYGIENE-picker-bootstrap (D-387): the review gate needs installed packages (zod). A static import of it
// failed before any line of the picker ran, so a fresh clone got a Node stack trace. Load it here instead and,
// when a package is missing, print the one command that fixes it.
/** The bare package an ERR_MODULE_NOT_FOUND names, or null for a missing relative module or any other error. */
export function missingPackageOf(error) {
  if (!error || error.code !== "ERR_MODULE_NOT_FOUND") return null;
  return /Cannot find package '([^']+)'/.exec(String(error.message))?.[1] ?? null;
}
/** Loads a picker module; a missing package prints one install line and exits 1, every other failure is rethrown. */
export async function loadPickerModule(load, { err = console.error, exit = process.exit } = {}) {
  try {
    return await load();
  } catch (error) {
    const pkg = missingPackageOf(error);
    if (!pkg) throw error;
    err(`next-task: dependencies are not installed (missing package "${pkg}"); run pnpm install --frozen-lockfile, then run the picker again`);
    return exit(1);
  }
}
const { changedPathsOf, findGateRow, reviewGateViolation } = await loadPickerModule(() => import("./review-gate.mjs"));

// PROCESS-assignments-per-row (D-1267): the register is docs/plans/rows/ (one file per row), read at a pinned commit.
const ROWS = "docs/plans/rows";
const REGISTER = "docs/DECISIONS.md";
const LIST_REF = process.env.NEXT_TASK_LIST_REF || "origin/main";
const CLAIMABLE = ["build", "takeover", "fix-main", "review", "fix", "green", "land", "architect", "resync", "unblock", "continue"];
const EXIT = { stop: 2, wait: 4, none: 5, ineligible: 6 };
const REPORTS = "agent/reports/log";
const GIT_ENV = { ...process.env, GIT_TERMINAL_PROMPT: "0" };
// PICKER-main-ci-backlog: up to 500 queued main CI runs are paged through before main's CI reads unknown.
const MAIN_CI_RUN_PAGES = 5;
// PROCESS-provenance-loader-bounds: both wrappers read Git through the one shared
// bounded reader. The trusted registry is larger than the legacy 1MiB execFileSync
// buffer, so the picker used to fail closed on size. Same env, same stdio, same trim,
// same throw/null split; only the output bound is finite and named. Exported so the
// regression exercises these exact bindings instead of a copy of them.
export const git = boundedGitReader({ env: GIT_ENV });
export const tryGit = nullableBoundedGitReader({ env: GIT_ENV });

/**
 * PROCESS-assignments-per-row (D-1267): the row register at one pinned commit, read as the directory
 * docs/plans/rows/ (one file per row) and returned in the old single-file document shape. Null when the
 * ref has no readable register, so every caller fails closed instead of guessing.
 */
function readAssignments(commit) {
  return readRowRegisterAt(commit, { env: GIT_ENV });
}

/**
 * Successful exact-path reads belong only to this immutable state load; failed reads may recover.
 * @param {string} commit
 * @param {(...args: string[]) => string | null} [read]
 * @returns {(packet: string) => boolean}
 */
export function packetExistsAt(commit, read = tryGit) {
  if (typeof commit !== "string" || commit.length !== 40 || !/^[a-f0-9]{40}$/.test(commit)) throw new TypeError("packet checks require a lowercase 40-hex commit SHA");
  // PICKER-speed-dec16: every row names a packet and the list has 1,456 of them, so one `git cat-file -e` per row
  // spent 742 process spawns on a check one `git ls-tree -r` answers. Measured on main with the real list: 7.5 s
  // per read pass before, under 0.1 s after. The listing is read once, on the first question, so a run that never
  // asks pays nothing; a listing that cannot be read falls back to the per-path check rather than guessing.
  let listing = null;
  const paths = () => {
    if (listing === null) {
      const raw = read("ls-tree", "-r", "--name-only", commit);
      listing = raw === null ? false : new Set(raw.split("\n").filter(Boolean));
    }
    return listing;
  };
  return packet => {
    const known = paths();
    if (known === false) return read("cat-file", "-e", `${commit}:${packet}`) !== null;
    return known.has(packet);
  };
}

class CliFailure extends Error {
  constructor(message, code) {
    super(message);
    this.code = code;
  }
}
const fail = (message, code = 1) => {
  console.error(`next-task: ${message}`);
  throw new CliFailure(message, code);
};

/**
 * PICKER-single-flight (D-324, D-321 (11)), amended by PICKER-run-queue (D-470 (3)(b), (3)(c)):
 * one picker run at a time per clone, and a second run waits its turn inside the command (oldest
 * first, with zero Git or GitHub reads while waiting) instead of answering WAIT (exit 4).
 * A live holder older than RUN_LOCK_HUNG_MS (15 minutes) is taken over as hung, and releaseRunLock
 * removes the lock file only when it still names this process's pid.
 */
export const RUN_LOCK_TAKEOVER_MS = 30 * 60 * 1000;
export const RUN_LOCK_HUNG_MS = 15 * 60 * 1000;
export const RUN_QUEUE_MAX_MS = 30 * 60 * 1000;
/**
 * PICKER-no-wait (owner, 21 Dec 2026: "no holds, no waits, a blocked task never makes unrelated tasks wait").
 * A second picker run on one clone used to queue inside the command for up to 30 minutes, so a session that
 * ran the picker sat idle behind another session's pick - "waiting for my turn to get the assignment". It now
 * waits only long enough for an ordinary pick to finish and then answers NEXT: WAIT with exit 4, so the session
 * does other work and runs the picker again. RUN_QUEUE_MAX_MS stays exported for callers that opt into the old
 * bound explicitly; the command no longer does.
 */
export const RUN_QUEUE_WAIT_MS = 5_000;
const RUN_QUEUE_POLL_MS = 200;

const RUN_LOCK_NAME = "next-task-run.lock";
const RUN_QUEUE_DIR_NAME = "next-task-run.queue";

/**
 * PICKER-common-dir-lock (D-324, D-415 (4)(b)): the lock lives in the clone's Git common directory, as a canonical
 * absolute path, so the root checkout, every linked worktree and symlinked access share one lock. `--git-dir` in a
 * linked worktree is `<common>/worktrees/<name>`, which gave each worktree its own lock beside the shared scan.
 * Unresolvable means STOP before any read: never a second, independent fallback lock.
 */
function commonDirOf() {
  const dir = tryGit("rev-parse", "--git-common-dir");
  if (!dir) fail("STOP: the Git common directory cannot be resolved here; run the picker inside a SkipWait clone. Nothing was picked.", 2);
  try { return realpathSync(path.resolve(dir)); } catch (error) {
    return fail(`STOP: the Git common directory ${dir} is unreadable (${error?.code ?? error?.message}). Nothing was picked.`, 2);
  }
}

/**
 * Cutover: an older picker in a linked worktree holds `<common>/worktrees/<name>/next-task-run.lock`. Read from
 * Git's own worktree metadata, never from working folders. A live owner is waited on (or taken over if hung > 15m);
 * a dead integer pid is ignored; a fresh malformed or unreadable record is no evidence of a dead owner, so it refuses
 * immediately (fail closed, packet step 6) and the WAIT names the file for a person to check. A malformed record older
 * than RUN_LOCK_TAKEOVER_MS is a killed session's partial write (PICKER-lock-self-heal) and is ignored, so no clone
 * stays locked until a person deletes a file. Never changed or removed here.
 */
export function legacyRunLockHolder(commonDir, nowMs = Date.now()) {
  let names;
  try { names = readdirSync(path.join(commonDir, "worktrees")); } catch (error) {
    if (error?.code === "ENOENT") return null;
    return { file: path.join(commonDir, "worktrees"), pid: null, startedAt: null, unreadable: true };
  }
  for (const name of names.sort()) {
    const file = path.join(commonDir, "worktrees", name, RUN_LOCK_NAME);
    let raw;
    try { raw = readFileSync(file, "utf8"); } catch (error) {
      if (error?.code === "ENOENT" || error?.code === "ENOTDIR") continue;
      raw = null;
    }
    let body = null;
    try { body = raw === null ? null : JSON.parse(raw); } catch { body = null; }
    const pid = Number(body?.pid);
    if (Number.isInteger(pid) && pid > 0) {
      if (!pidAlive(pid)) continue;
      // PICKER-lock-self-heal: a live pid with no usable stamp is aged from the file's mtime.
      const startedMs = lockStartedMs(file, body?.startedAt, nowMs);
      if (nowMs - startedMs > RUN_LOCK_HUNG_MS) continue;
      return { file, pid, startedAt: new Date(startedMs).toISOString() };
    }
    // PICKER-lock-self-heal: a malformed record is evidence of a live owner only while it is fresh. Past
    // RUN_LOCK_TAKEOVER_MS from its own mtime it is a killed session's partial write, so it is taken over instead
    // of locking every session in the clone until a person deletes the file.
    let mtimeMs = null;
    try { mtimeMs = statSync(file).mtimeMs; } catch { continue; }
    if (nowMs - mtimeMs > RUN_LOCK_TAKEOVER_MS) continue;
    return { file, pid: null, startedAt: new Date(mtimeMs).toISOString(), unreadable: true };
  }
  return null;
}

const lockPathOf = commonDir => path.join(commonDir, RUN_LOCK_NAME);
const queueDirOf = commonDir => path.join(commonDir, RUN_QUEUE_DIR_NAME);

const pidAlive = pid => {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (error) { return error?.code === "EPERM"; }
};

/**
 * PICKER-lock-self-heal: when a lock began. Its recorded startedAt when that is a usable timestamp that is not in
 * the future, and the lock file's own mtime otherwise, so a missing, unparseable or clock-skewed stamp can never
 * hold a clone past the hung threshold.
 */
const lockStartedMs = (file, startedAt, nowMs) => {
  const recorded = typeof startedAt === "number" ? startedAt : Date.parse(String(startedAt ?? ""));
  if (Number.isFinite(recorded) && recorded <= nowMs) return recorded;
  try { return statSync(file).mtimeMs; } catch { return nowMs; }
};

/**
 * PICKER-run-queue (D-470 (3)(c)): a live pid holds the lock unless its recorded startedAt is older
 * than RUN_LOCK_HUNG_MS (15 minutes). Dead pids and old unreadable files are taken over.
 */
export function acquireRunLock(file, nowMs = Date.now(), ownerPid = process.pid) {
  const readHeld = () => {
    try {
      const body = JSON.parse(readFileSync(file, "utf8"));
      return { pid: Number(body?.pid), startedAt: Date.parse(String(body?.startedAt ?? "")), rawStartedAt: body?.startedAt };
    } catch { return null; }
  };
  /** null means "take it over"; otherwise the record of the live holder that must be respected. */
  const verdict = () => {
    const held = readHeld();
    if (!held) {
      // Respect a partial writer until its mtime is old enough to be a crash leftover.
      let mtimeMs = nowMs;
      try { mtimeMs = statSync(file).mtimeMs; } catch { return null; }
      return nowMs - mtimeMs > RUN_LOCK_TAKEOVER_MS ? null : { pid: null, startedAt: new Date(mtimeMs).toISOString() };
    }
    if (pidAlive(held.pid)) {
      // PICKER-lock-self-heal: a live pid with no usable stamp is aged from the file's mtime, never trusted forever.
      const startedMs = lockStartedMs(file, held.startedAt, nowMs);
      if (nowMs - startedMs > RUN_LOCK_HUNG_MS) return null;
      return { pid: held.pid, startedAt: new Date(startedMs).toISOString() };
    }
    return null;
  };
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      writeFileSync(file, JSON.stringify({ pid: ownerPid, startedAt: new Date(nowMs).toISOString() }), { flag: "wx" });
      return { acquired: true };
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
      const held = verdict();
      if (held) return { acquired: false, held };
      rmSync(file, { force: true });
    }
  }
  return { acquired: false, held: null };
}

/** PICKER-run-queue (D-470 (3)(c)): release removes the lock only when it still names this process's pid. */
export function releaseRunLock(file, ownerPid = process.pid) {
  try {
    const raw = readFileSync(file, "utf8");
    const body = JSON.parse(raw);
    if (Number(body?.pid) !== ownerPid) return false;
  } catch (error) {
    if (error?.code === "ENOENT") return false;
    return false;
  }
  try { rmSync(file, { force: true }); return true; } catch { return false; }
}

function pruneLiveWaiters(queueDir, selfEntry) {
  let names;
  try { names = readdirSync(queueDir); } catch { return []; }
  const live = [];
  for (const name of names.sort()) {
    const match = /^(\d+)-(\d+)$/.exec(name);
    if (!match) {
      try { rmSync(path.join(queueDir, name), { force: true }); } catch { /* ignore */ }
      continue;
    }
    const pid = Number(match[2]);
    if (name !== selfEntry && !pidAlive(pid)) {
      try { rmSync(path.join(queueDir, name), { force: true }); } catch { /* ignore */ }
      continue;
    }
    live.push(name);
  }
  return live;
}

/**
 * PICKER-run-queue (D-470 (3)(b)): acquire the common-dir lock or wait in FIFO order with zero Git/GitHub reads.
 */
export function waitForRunTurn(commonDir, {
  now = () => Date.now(),
  sleep = sleepSync,
  log = console.log,
  maxWaitMs = RUN_QUEUE_WAIT_MS,
  pollMs = RUN_QUEUE_POLL_MS,
  ownerPid = process.pid,
} = {}) {
  const lockFile = lockPathOf(commonDir);
  const queueDir = queueDirOf(commonDir);
  const enteredAt = now();
  const entryName = `${String(enteredAt).padStart(15, "0")}-${ownerPid}`;
  const entryPath = path.join(queueDir, entryName);
  let queued = false;
  let printedWait = false;

  const leaveQueue = () => {
    if (!queued) return;
    queued = false;
    try { rmSync(entryPath, { force: true }); } catch { /* ignore */ }
  };

  try {
    while (true) {
      const currentNow = now();
      const legacy = legacyRunLockHolder(commonDir, currentNow);
      if (legacy?.unreadable) {
        leaveQueue();
        return { acquired: false, unreadableLegacy: legacy };
      }

      const liveQueue = queued ? pruneLiveWaiters(queueDir, entryName) : pruneLiveWaiters(queueDir, null);
      const firstInLine = liveQueue.length === 0 || liveQueue[0] === entryName;

      if (!legacy && firstInLine) {
        const lock = acquireRunLock(lockFile, currentNow, ownerPid);
        if (lock.acquired) {
          const legacyRecheck = legacyRunLockHolder(commonDir, currentNow);
          if (!legacyRecheck) {
            leaveQueue();
            return { acquired: true, lockFile };
          }
          releaseRunLock(lockFile, ownerPid);
          if (legacyRecheck.unreadable) {
            leaveQueue();
            return { acquired: false, unreadableLegacy: legacyRecheck };
          }
        }
      }

      if (!queued) {
        mkdirSync(queueDir, { recursive: true });
        writeFileSync(entryPath, "");
        queued = true;
      }

      let holder = legacy;
      if (!holder) {
        const probe = acquireRunLock(lockFile, currentNow, ownerPid);
        if (probe.acquired && firstInLine) {
          leaveQueue();
          return { acquired: true, lockFile };
        }
        if (probe.acquired) releaseRunLock(lockFile, ownerPid);
        else holder = probe.held;
      }

      if (!printedWait) {
        printedWait = true;
        const pidPart = holder?.pid ? `pid ${holder.pid}` : "starting";
        const sincePart = holder?.startedAt ? `, since ${holder.startedAt}` : "";
        const filePart = holder?.file ? `, ${holder.file}` : "";
        log(`another picker run is in progress on this clone (${pidPart}${sincePart}${filePart}); waiting at most ${Math.round(maxWaitMs / 1000)}s for my turn, then answering`);
      }

      if (currentNow - enteredAt >= maxWaitMs) {
        const qlen = pruneLiveWaiters(queueDir, entryName).length;
        leaveQueue();
        const ageSec = holder?.startedAt && Number.isFinite(Date.parse(holder.startedAt))
          ? `${Math.max(0, Math.round((currentNow - Date.parse(holder.startedAt)) / 1000))}s`
          : "unknown age";
        const pidLabel = holder?.pid ? `pid ${holder.pid}` : "unknown pid";
        return {
          acquired: false,
          timedOut: true,
          message: `NEXT: WAIT\nanother picker run is in progress on this clone (${pidLabel}, age ${ageSec}, queue length ${qlen}); this run answered at once instead of queueing behind it. Do other work and run the picker again. Nothing was picked.\n`,
        };
      }

      sleep(Math.min(pollMs, Math.max(1, enteredAt + maxWaitMs - currentNow)));
    }
  } catch (error) {
    leaveQueue();
    throw error;
  }
}

let heldRunLock = null;

class RefSnapshotChanged extends Error {
  /** The scoped refs that moved since the snapshot, so a caller can tell a lost claim race from churn. */
  constructor(message, changed = []) { super(message); this.changed = changed; }
}
let decisionRefs = null;
const refPatterns = ["refs/heads/main", "refs/heads/agent/*"];
const refspecs = ["+refs/heads/main:refs/remotes/origin/main", "+refs/heads/agent/*:refs/remotes/origin/agent/*"];

function refsFrom(raw, prefix) {
  if (raw === null) fail("STOP: authoritative refs are unreadable; check origin access and run again", 2);
  const refs = new Map();
  for (const line of raw.split("\n").filter(Boolean)) {
    const fields = line.split("\t");
    if (fields.length !== 2 || !/^[a-f0-9]{40}$/.test(fields[0]) || !fields[1].startsWith(prefix)) fail("STOP: malformed authoritative ref response", 2);
    const name = fields[1].slice(prefix.length);
    if (!name || /[\s\x00-\x1f]/.test(name) || refs.has(name)) fail("STOP: invalid or duplicate authoritative ref", 2);
    refs.set(name, fields[0]);
  }
  return refs;
}

function trackingRefs() {
  return refsFrom(tryGit("for-each-ref", "--format=%(objectname)%09%(refname)", ...refPatterns.map(ref => ref.replace("refs/heads/", "refs/remotes/origin/").replace(/\/\*$/, ""))), "refs/remotes/origin/");
}

/**
 * BRANCH-HYGIENE-2 (D-205): on every run, the picker deletes local branches whose upstream is gone
 * and whose tip is in origin/main, using safe delete (`git branch -d`). Never touches checked-out,
 * dirty or unmerged branches. Prints one line for deletions and notes for what was kept. Never blocks a pick.
 */
export function runLocalCleanup({ tryGit, log = console.log, err = console.error } = {}) {
  try {
    const listed = tryGit("worktree", "list", "--porcelain");
    if (!listed) return { deleted: [], kept: [], failed: [] };
    const worktrees = new Map();
    for (const block of listed.split("\n\n")) {
      const path = /^worktree (.+)$/m.exec(block)?.[1];
      const branch = /^branch refs\/heads\/(.+)$/m.exec(block)?.[1];
      if (path && branch) worktrees.set(branch, path);
    }
    const forEach = tryGit("for-each-ref", "--format=%(refname:strip=2)%09%(objectname)%09%(upstream:track)", "refs/heads");
    if (!forEach) return { deleted: [], kept: [], failed: [] };
    const branches = forEach.split("\n").filter(Boolean).map(line => {
      const [name, sha, track = ""] = line.split("\t");
      return { name, sha, upstreamGone: track.includes("gone"), inMain: false, worktree: worktrees.get(name) ?? null };
    });
    // Let the existing policy identify ancestry-dependent rows; protected, checked-out and tracked rows cannot be deleted.
    const eligibility = classifyLocal({ local: branches });
    for (const [index, branch] of branches.entries()) {
      if (eligibility[index].reason === "unmerged-local") branch.inMain = tryGit("merge-base", "--is-ancestor", branch.sha, "refs/remotes/origin/main") !== null;
    }
    const rows = classifyLocal({ local: branches });
    const doomed = rows.filter(r => r.action === "delete");
    const deleted = [], failed = [];
    for (const r of doomed) {
      if (tryGit("branch", "-d", r.name) !== null) deleted.push(r.name);
      else failed.push(r.name);
    }
    const kept = rows.filter(r => r.action === "keep");
    if (deleted.length > 0) {
      log(`LOCAL: deleted ${deleted.length} of ${doomed.length} merged local branches whose upstream is gone`);
    }
    for (const name of failed) err(`branch-cleanup: ${name}: git branch -d refused`);
    for (const r of kept.filter(r => r.reason === "checked-out" || r.reason === "unmerged-local")) {
      if (r.reason === "checked-out") {
        // A checked-out branch is kept whatever its ancestry, so the classifier never asked and this line used to
        // say "merged into main" without checking - it told a lane its branch had landed when it had not
        // (coordinator, 22 Dec 2026: "that line will send a lane to build on nothing"). Ask now, and say which.
        const inMain = tryGit("merge-base", "--is-ancestor", r.sha, "refs/remotes/origin/main") !== null;
        log(`LOCAL: ${r.name} is checked out in ${worktrees.get(r.name)} and ${inMain ? "is merged into main" : "is NOT in main: its commits exist only in this clone, push them"} (kept)`);
      } else if (r.reason === "unmerged-local") log(`LOCAL: ${r.name} upstream is gone but commits are not in main (kept)`);
    }
    return { deleted, kept, failed };
  } catch (error) {
    return { deleted: [], kept: [], failed: [], error };
  }
}

/** PICKER-worktree-reclaim: at most one reclaim an hour, measured by this stamp in the clone's git dir. */
export const WORKTREE_RECLAIM_INTERVAL_MS = 60 * 60 * 1000;

/**
 * PICKER-worktree-reclaim (owner, 1 Jan 2027): every coding-agent session gets its own git worktree under
 * ~/Documents/GitHub/skipwaitmanus-wt and nothing removes them, so the disk fills and somebody sweeps by hand every few
 * days - which, on a laptop nobody is typing on, means never. The sweeper existed (scripts/worktreeSweep.mjs) but only as
 * a command in package.json and a bullet in AGENTS.md: nothing called it.
 *
 * The growth is created here, at the picker, so the reclaim belongs here too. This runs sync-tidy - already
 * owner-approved, and it removes a worktree only when its HEAD is reachable from an origin ref, the tree is clean, it is
 * not locked, and it has been idle 24 hours - at most once an hour, and it never fails a pick: a picker that stops
 * handing out work because cleanup errored is worse than a full disk.
 *
 * The 24-hour idle guard is the safety, not the reachability check: reachability misses squash-merged heads, and squash
 * is how everything lands in this repository. With `--github` the sweep also removes a worktree whose HEAD belongs to a
 * merged pull request, and it degrades to the ancestry check when no token is available.
 */
export function reclaimIdleWorktrees({
  commonDir = commonDirOf(),
  now = Date.now(),
  // stdio ignored and a short timeout: the sweep's own output must never join the picker's, which the CLI output-drain
  // tests compare byte for byte, and a sweep that hangs must not hold a pick.
  run = () => spawnSync(process.execPath, [fileURLToPath(new URL("./sync-tidy.mjs", import.meta.url)), "--apply", "--idle-hours", "24", "--github"], { stdio: "ignore", timeout: 20_000, env: GIT_ENV }),
  log = console.log,
  err = console.error,
  harness = Boolean(process.env.VITEST || process.env.NODE_ENV === "test"),
} = {}) {
  // Never inside a test harness: the suites that spawn this CLI replace child_process with fixtures and compare exact
  // output, and a real sweep there is both a lie about what ran and a source of bytes nobody asked for.
  if (harness) return { ran: false, reason: "test harness" };
  const stamp = path.join(commonDir, "sync-tidy.stamp");
  try {
    const last = Number(readFileSync(stamp, "utf8").trim() || 0);
    if (Number.isFinite(last) && last > 0 && now - last < WORKTREE_RECLAIM_INTERVAL_MS) return { ran: false, reason: "reclaimed within the last hour" };
  } catch { /* no stamp yet: this is the first pick since the change */ }
  try {
    // Written before the run, so a sweep that hangs or dies cannot make every following pick try again.
    writeFileSync(stamp, String(now));
  } catch (error) {
    return { ran: false, error };
  }
  try {
    const result = run();
    if (result?.status !== 0) err(`worktree-reclaim: sync-tidy exited ${result?.status ?? "unknown"}; ignored, a pick must not fail on cleanup`);
    else log("worktree-reclaim: idle worktrees swept (scripts/sync-tidy.mjs --apply --idle-hours 24)");
    return { ran: true, status: result?.status ?? null };
  } catch (error) {
    err(`worktree-reclaim: ${error instanceof Error ? error.message : String(error)}; ignored, a pick must not fail on cleanup`);
    return { ran: false, error };
  }
}

/**
 * PICKER-fetch-retry (D-324, D-321 (11)): the ref refresh is the run's first network step and one
 * reset there stopped the whole run ("authoritative ref refresh failed"), though replaying the same
 * fetch by hand succeeded in 11.7 s. The same host also drops about 1 GitHub read in 60.
 * The retry is bounded and covers transport only; the caller still fails closed afterwards.
 */
export const FETCH_ATTEMPTS = 3;

/** How many attempts to make given the failures so far: the bounded attempt count. */
export const fetchAttemptsFor = (failed, attempts = FETCH_ATTEMPTS) => Math.min(failed + 1, attempts);

const FETCH_RETRY_DELAY_MS = 500;
const sleepSync = ms => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };

/** Runs one Git fetch, retrying a transport failure up to FETCH_ATTEMPTS; false when it never worked. */
function fetchWithRetry(args) {
  for (let attempt = 1; attempt <= FETCH_ATTEMPTS; attempt += 1) {
    if (tryGit(...args) !== null) return true;
    if (attempt < FETCH_ATTEMPTS) sleepSync(FETCH_RETRY_DELAY_MS * attempt);
  }
  return false;
}

/**
 * HYGIENE-picker-bootstrap (D-387): a shallow clone is unshallowed once, automatically, instead of stopping a
 * fresh cloud session. If that fetch fails, or history is still incomplete, the existing STOP stands unchanged.
 */
export function ensureCompleteHistory({ tryGit: read, fail: stop, log = console.log }) {
  if (read("rev-parse", "--is-shallow-repository") === "false") return;
  log("next-task: this clone has shallow history; fetching the full history once (git fetch --unshallow origin)");
  read("fetch", "-q", "--unshallow", "origin");
  if (read("rev-parse", "--is-shallow-repository") !== "false") stop("STOP: complete history is required; run git fetch --unshallow origin, then run the picker again", 2);
}

function refreshAuthoritativeRefs() {
  // Explicit destinations update and prune tracking refs even in a main-only clone; config stays untouched.
  if (!fetchWithRetry(["-c", "fetch.pruneTags=false", "-c", "remote.origin.pruneTags=false", "fetch", "-q", "--prune", "--no-tags", "--refmap=", "origin", ...refspecs])) fail("STOP: authoritative ref refresh failed; check origin access and run again; no marker written", 2);
  ensureCompleteHistory({ tryGit, fail, log: console.log });
  runLocalCleanup({ tryGit, log: console.log, err: console.error });
  // PICKER-worktree-reclaim: at most once an hour, and never a reason for a pick to fail.
  reclaimIdleWorktrees({ log: console.log, err: console.error });
  return trackingRefs();
}

function captureDecisionRefs(tasks, refs, register, repo) {
  const names = new Set(["main", REPORTS, LAND_SLOT, ...(LIST_REF.startsWith("origin/") ? [LIST_REF.slice(7)] : []),
    ...tasks.flatMap(t => [t.branch, reviewLockOf(t), architectLockOf(t), heartbeatOf(slugOf(t.branch))])]);
  const slugs = tasks.map(t => `/${slugOf(t.branch)}`);
  const includes = name => names.has(name) || (name.startsWith("agent/") && slugs.some(slug => name.endsWith(slug))) || name.startsWith("agent/queue/fix-main-") || name.startsWith("agent/heartbeat/fix-main-");
  const selected = new Map([...refs].filter(([name]) => includes(name)));
  if (!selected.has("main") || tryGit("rev-list", "--count", ...new Set(selected.values())) === null) fail("STOP: authoritative history is incomplete; fetch full origin main and agent history before running again", 2);
  decisionRefs = { includes, refs: selected, tasks, register, repo };
}

/**
 * PICKER-snapshot-scope (owner, Nov 21 2026: "all agents should be able to get work"): the inputs one
 * write depends on. Before, every write compared every task's refs and main, so any other agent's
 * heartbeat, claim, push or landing during the GitHub reads invalidated every claim, and busy hours
 * ended in "STOP: authoritative refs kept changing". Now a write compares its own task's work, review,
 * architect and heartbeat refs (and any agent ref ending in its slug), the shared report log and
 * landing slot, red-main fix locks and the refs it names. Main is compared by content: see
 * mainInputsUnchanged. Non-force pushes still give first-push-wins on the written ref itself.
 */
function writeScopeOf(rows, extra = []) {
  const tasks = rows.filter(t => typeof t?.branch === "string");
  const names = new Set([REPORTS, ...extra.filter(Boolean)]);
  for (const t of tasks) for (const name of [t.branch, reviewLockOf(t), architectLockOf(t), heartbeatOf(slugOf(t.branch))]) names.add(name);
  if (LIST_REF.startsWith("origin/") && LIST_REF !== "origin/main") names.add(LIST_REF.slice(7));
  const slugs = tasks.map(t => `/${slugOf(t.branch)}`);
  return {
    taskIds: tasks.map(t => t.id),
    includes: name => names.has(name) || (name.startsWith("agent/") && slugs.some(slug => name.endsWith(slug))),
  };
}
// A landing-slot lease names its task by id only; its full row comes from the decision's own task list.
const scopeOfPick = pick => {
  const task = pick.task && (pick.task.branch ? pick.task : decisionRefs?.tasks.find(t => t.id === pick.task.id));
  const writesSlot = pick.of === "land" || pick.kind === "land";
  return { ...writeScopeOf(task ? [task] : [], [pick.work, pick.lock, ...(writesSlot ? [LAND_SLOT] : [])]), gitOnly: pick.gitOnly === true };
};

/**
 * PICKER-snapshot-scope: main moved since the decision. The write stands only when this task's own
 * row, its dependencies' rows and its decision sync are unchanged on current main, and its branch has
 * not since reached main (landed). Returns the current main sha, or null to reread and pick again.
 */
/**
 * D-202 + decisions files (docs/decisions/README.md, 22 Dec 2026): the register is the table rows in
 * docs/DECISIONS.md plus the moved docs/decisions/D-<id>.md files, read from the same pinned commit and merged
 * in id order. A malformed row or file stops the picker; it never guesses which entry is real.
 *
 * PICKER-register-read-retry: a name taken from this commit's own `ls-tree` cannot be missing on it, so a
 * `git show` that returns null (spawn error, non-zero exit or timeout) is a failed read and is retried a
 * bounded number of times. A persistent failure is reported as a read failure, never as a missing entry.
 */
export const DECISION_FILE_READ_ATTEMPTS = 3;
const DECISION_FILE_READ_RETRY_DELAY_MS = 250;

class DecisionReadFailure extends Error {}

/** Reads one listed decision file at the pinned commit, retrying a failed read before giving up. */
function readDecisionFileText(commit, name) {
  for (let attempt = 1; attempt <= DECISION_FILE_READ_ATTEMPTS; attempt += 1) {
    const text = tryGit("show", `${commit}:${name}`);
    if (text !== null) return text;
    if (attempt < DECISION_FILE_READ_ATTEMPTS) sleepSync(DECISION_FILE_READ_RETRY_DELAY_MS * attempt);
  }
  return null;
}

function readDecisionRegister(commit) {
  const tableRaw = tryGit("show", `${commit}:${REGISTER}`);
  if (tableRaw === null) return null;
  const entries = parseDecisionRegister(tableRaw);
  const names = tryGit("ls-tree", "-r", "--name-only", commit, "docs/decisions");
  if (names) {
    for (const name of names.split("\n").map(line => line.trim()).filter(Boolean)) {
      // BUG-7994: D-<id>.md, or D-z<base36>.md once the decimal name passes 255 bytes.
      if (!name.startsWith("docs/decisions/") || name.slice("docs/decisions/".length).includes("/") || decisionIdFromFileName(name.slice("docs/decisions/".length)) === null) continue;
      const text = readDecisionFileText(commit, name);
      if (text === null) throw new DecisionReadFailure(`${name} on ${commit} could not be read after ${DECISION_FILE_READ_ATTEMPTS} attempts; the picker cannot tell which decision is newest`);
      entries.push(parseDecisionFile(text));
    }
  }
  return mergeDecisionRegister(entries);
}

function mainInputsUnchanged(scope) {
  if (tryGit("fetch", "-q", "--no-tags", "origin", "+refs/heads/main:refs/remotes/origin/main") === null) return null;
  const current = tryGit("rev-parse", "refs/remotes/origin/main");
  const doc = current ? readAssignments(current) : null;
  if (!doc) return null;
  let tasks, register;
  try { tasks = doc.tasks; register = readDecisionRegister(current); } catch { return null; }
  if (!Array.isArray(tasks) || !register) return null;
  const before = new Map(decisionRefs.tasks.map(t => [t.id, t])), after = new Map(tasks.map(t => [t.id, t]));
  // Live bug rows are hydrated from GitHub rather than the static registry. Their branch is the authoritative
  // claim ref; the static task-list snapshot still guards every ordinary row and all dependencies.
  const same = id => before.has(id) && (before.get(id)?.bugIssue === true
    || JSON.stringify(before.get(id)) === JSON.stringify(after.get(id) ?? null));
  const decidedMain = decisionRefs.refs.get("main");
  const recentMerges = scope.gitOnly ? tryGit("log", "--merges", "--format=%s", `${decidedMain}..${current}`) : "";
  if (recentMerges === null) return null;
  const recentlyMerged = scope.gitOnly ? gitOnlyMergedBranches(recentMerges, decisionRefs.repo) : null;
  for (const id of scope.taskIds) {
    const task = before.get(id);
    if (!task || !same(id) || !(task.dependsOn ?? []).every(same) || recentlyMerged?.has(task.branch)) return null;
    if (task.bugIssue !== true && outOfSyncOf({ task }, decisionRefs.register) !== outOfSyncOf({ task: after.get(id) }, register)) return null;
    const tip = decisionRefs.refs.get(task.branch);
    if (tip && tryGit("merge-base", "--is-ancestor", tip, decidedMain) === null && tryGit("merge-base", "--is-ancestor", tip, current) !== null) return null;
  }
  return current;
}

/**
 * PICKER-claim-report-tolerance (D-470, D-324): the shared report log moves while any claim, heartbeat or other
 * scoped write reads GitHub, and another task's report alone used to invalidate every attempt. Adopt the moved
 * log only when its history since the snapshot is an append of empty, recognized Report markers for task ids
 * outside this write's scope (the same proof the report path uses in reportParentFor). Creation, same-task,
 * unknown, file-changing, merge, rewritten or unreadable history still stops the write.
 */
function adoptUnrelatedReportAppends(scope) {
  const previous = decisionRefs.refs.get(REPORTS);
  if (!previous || !scope?.taskIds?.length) return false;
  if (tryGit("fetch", "-q", "--no-tags", "origin", `+refs/heads/${REPORTS}:${originRef(REPORTS)}`) === null) return false;
  const current = tryGit("rev-parse", "--verify", "-q", originRef(REPORTS));
  if (!current || current === previous) return false;
  const range = `${previous}..${current}`;
  if (tryGit("merge-base", "--is-ancestor", previous, current) === null
    || tryGit("rev-list", "--count", "--merges", range) !== "0") return false;
  const raw = tryGit("log", "--reverse", `--format=${BRANCH_LOG_FORMAT}`, "--name-only", range);
  if (raw === null) return false;
  const changes = parseBranchLog(raw);
  const scoped = new Set(scope.taskIds);
  if (!changes.length || changes.some(change => {
    const marker = parseMarker(change.subject);
    return change.files.length !== 0 || marker?.verb !== "Report" || !marker.who || scoped.has(marker.id);
  })) return false;
  decisionRefs.refs.set(REPORTS, current);
  return true;
}

function requireCurrentRefs(scope = null) {
  if (!decisionRefs) fail("STOP: no authoritative decision snapshot; no marker written", 2);
  // Without a scope every decision ref must match (the pre-scope behaviour); with one, only the write's own.
  const relevant = name => decisionRefs.includes(name) && (!scope || name === "main" || scope.includes(name));
  // Main is judged by content for a task's write on the default task list; a red-main fix lock stays exact.
  const mainByContent = Boolean(scope) && scope.taskIds.length > 0 && LIST_REF === "origin/main";
  const differs = (refs, skipMain) => {
    const selected = map => [...map].filter(([name]) => relevant(name) && !(skipMain && name === "main"));
    const now = new Map(selected(refs)), then = selected(decisionRefs.refs);
    const changed = then.filter(([name, sha]) => now.get(name) !== sha).map(([name]) => name);
    if (now.size !== then.length) changed.push(...[...now.keys()].filter(name => !then.some(([was]) => was === name)));
    return changed;
  };
  const remote = refsFrom(tryGit("ls-remote", "--heads", "origin", ...refPatterns), "refs/heads/");
  let moved = differs(remote, mainByContent);
  if (moved.length === 1 && moved[0] === REPORTS && adoptUnrelatedReportAppends(scope)) moved = [];
  if (moved.length) throw new RefSnapshotChanged("authoritative snapshot changed before write", moved);
  if (mainByContent && remote.get("main") !== decisionRefs.refs.get("main")) {
    const current = remote.has("main") ? mainInputsUnchanged(scope) : null;
    if (!current) throw new RefSnapshotChanged("authoritative snapshot changed before write", ["main"]);
    decisionRefs.refs.set("main", current);
  }
  const tracked = differs(trackingRefs(), false);
  if (tracked.length) throw new RefSnapshotChanged("authoritative snapshot changed before write", tracked);
}

/**
 * PICKER-avoid-repeat: the task ids every `--avoid` value names. A value is one id or a comma list,
 * and the flag may repeat, because every hand-out says to re-run "with --avoid <id> added".
 */
export function avoidSetOf(values) {
  const list = Array.isArray(values) ? values : values === undefined ? [] : [values];
  return new Set(list.flatMap(value => String(value).split(",")).map(id => id.trim()).filter(Boolean));
}

export function argsOf(argv) {
  warnIfUnauthenticated();
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--fixed") out.fixed = true;
    else if (a === "--heartbeat") out.heartbeat = true;
    else if (a === "--status") out.status = true;
    else if (a === "--landed") out.landed = true;
    else if (a === "--auto-land") out.autoLand = true;
    else if (a === "--new-session") out.newSession = true;
    else if (["--claim", "--verdict", "--task", "--as", "--report", "--note", "--avoid", "--provenance", "--execution"].includes(a)) {
      const v = argv[++i];
      if (!v || v.startsWith("--")) fail(`${a} needs a value`);
      // --avoid accumulates (a second flag must not silently drop the first); every other flag is last-wins.
      if (a === "--avoid") (out.avoid ??= []).push(v);
      else out[a.slice(2)] = v;
    } else fail(`unknown argument ${a}`);
  }
  for (const k of ["claim", "as"]) if (out[k] !== undefined && !sanitizeName(out[k])) fail(`--${k} needs a name`);
  if (out.as) out.as = sanitizeName(out.as);
  if (out.newSession && !out.claim) fail("--new-session goes with --claim \"<your model name>\"");
  if (out.verdict && !["pass", "findings"].includes(out.verdict)) fail("--verdict is pass or findings");
  if ((out.verdict || out.fixed) && (!out.task || !out.as)) fail("--verdict and --fixed need --task <id> and --as \"<session name>\"");
  if (out.landed && (!out.task || !out.as)) fail("--landed needs --task <id> and --as \"<session name>\"");
  if (out.heartbeat && !out.as) fail("--heartbeat needs --as \"<session name>\" (the name your claim printed)");
  if (out.report && !REPORT_STATUSES.includes(out.report)) fail(`--report is one of ${REPORT_STATUSES.join(", ")}`);
  if (out.report && (!out.task || !out.as)) fail("--report needs --task <id> and --as \"<session name>\"");
  return out;
}

/**
 * PICKER-claim-task (D-353 (2)): the answer to `--claim "<name>" --task <id>` when that task cannot be handed to this
 * session now: the reason the picker recorded for it. Nothing is claimed.
 */
export function renderIneligible(pick, who) {
  const id = pick.task?.id ?? pick.id ?? "that task";
  const level = pick.priority?.level ? ` (${pick.priority.level})` : "";
  const take = pick.takeInstead
    ? `Take ${pick.takeInstead.id} instead: it is ${pick.takeInstead.level} work and claimable now. Run \`node scripts/next-task.mjs --claim "${who}" --task ${pick.takeInstead.id}\`, or drop --task to be handed it.`
    : `Nothing was claimed. Run \`node scripts/next-task.mjs --claim "${who}"\` without --task to be handed the next eligible task, or ask again with --task once this changes.`;
  return [
    `NEXT: NOT ELIGIBLE — ${id}${level}${pick.task?.title ? ` — ${pick.task.title}` : ""}`,
    `${pick.reason}.`,
    take,
    "",
  ].join("\n");
}

/** The GitHub CLI's token, when an agent is signed in with it; never printed. */
function ghToken() {
  try { return execFileSync("gh", ["auth", "token"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() || null; }
  catch { return null; }
}

const githubTokenOf = () => process.env.GH_TOKEN || process.env.GITHUB_TOKEN || tryGit("config", "--get", "github.token") || ghToken();

/**
 * Say it before it costs anyone an hour.
 *
 * A run with no token makes unauthenticated requests: 60 per hour per IP instead of the account's 5,000, and
 * a 304 on an unauthenticated request still counts, so the read cache cannot help either. On 20 Dec 2026 a
 * session sat out an hour waiting for a "shared allowance" it was not touching. The picker now names the
 * missing token on the way in, once per run, and keeps going.
 */
function warnIfUnauthenticated() {
  if (githubTokenOf()) return;
  console.error("next-task: no GitHub token (GH_TOKEN, GITHUB_TOKEN, git config github.token, or the gh CLI): this run is unauthenticated, so GitHub allows 60 requests per hour per IP instead of the account's 5,000, and cache 304s still count. Set GH_TOKEN and rerun.");
}

/**
 * PICKER-network-retry (D-324, D-321 (11)): one dropped connection must not stop every session.
 * Measured on the owner's Mac: 1 of 60 identical reads failed with ECONNRESET through the local
 * proxy, and a run makes about 140 reads, so a single attempt stopped runs that a second attempt
 * finished (four consecutive `--claim` runs died at "cannot read main's CI runs from GitHub").
 * Retried: a transport failure or a 5xx/429 answer, twice, on the same read. Never retried: a 4xx
 * (a real answer), the caller's own cancellation, or the 15 s timeout (a slow GitHub must not
 * become a 45 s stall on every read). Writes are not retried here: the snapshot protocol decides.
 */
export const GITHUB_READ_ATTEMPTS = 3;

export function isTransientGithubFailure(error) {
  if (!error || typeof error !== "object") return false;
  if (error.name === "AbortError" || error.name === "TimeoutError") return false;
  const status = typeof error.status === "number" ? error.status : null;
  if (status !== null) return status === 429 || status >= 500;
  return error.name === "TypeError" && /fetch failed/i.test(String(error.message ?? ""));
}

const RETRY_DELAY_MS = 400;

/** Run independent async work with a fixed worker bound while keeping result order. */
export async function mapConcurrent(items, concurrency, mapItem) {
  if (!Number.isSafeInteger(concurrency) || concurrency < 1) throw new RangeError("concurrency must be a positive safe integer");
  const results = new Array(items.length);
  let nextIndex = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (true) {
      const index = nextIndex++;
      if (index >= items.length) return;
      results[index] = await mapItem(items[index], index);
    }
  });
  const settled = await Promise.allSettled(workers);
  const failed = settled.find(result => result.status === "rejected");
  if (failed?.status === "rejected") throw failed.reason;
  return results;
}

let githubStats = { restCounted: 0, cacheHits304: 0, graphqlFallbacks: 0, remaining: null, resetEpochSec: null };
let resolvedCacheDir;
let prunedThisProcess = false;

export function resetGithubReadStats() {
  githubStats = { restCounted: 0, cacheHits304: 0, graphqlFallbacks: 0, remaining: null, resetEpochSec: null };
}

export function githubReadStatsSnapshot() {
  return { ...githubStats };
}

function defaultGithubCacheDir() {
  if (resolvedCacheDir !== undefined) return resolvedCacheDir;
  // Shared by every clone on the machine: a fresh clone used to start cold and pay full price for reads
  // that a warm cache answers with a 304 that does not count against the allowance (D-470 (3)(d)).
  const shared = sharedGithubCacheDir();
  if (shared) {
    resolvedCacheDir = shared;
    return resolvedCacheDir;
  }
  const dir = tryGit("rev-parse", "--git-common-dir");
  if (!dir) {
    resolvedCacheDir = null;
    return null;
  }
  try {
    resolvedCacheDir = path.join(realpathSync(path.resolve(dir)), "skipwait-next-task", "github-read-cache");
  } catch {
    resolvedCacheDir = null;
  }
  return resolvedCacheDir;
}

function recordRateLimitHeaders(headers) {
  if (!headers || typeof headers.get !== "function") return;
  const rem = headers.get("x-ratelimit-remaining");
  if (rem !== null && /^\d+$/.test(rem.trim())) githubStats.remaining = Number(rem.trim());
  const reset = headers.get("x-ratelimit-reset");
  if (reset !== null && /^\d+$/.test(reset.trim())) githubStats.resetEpochSec = Number(reset.trim());
}

function parseRateLimitResponse(res, nowMs) {
  const headers = res?.headers;
  if (!headers || typeof headers.get !== "function") return null;
  const remRaw = headers.get("x-ratelimit-remaining");
  const retryAfterRaw = headers.get("retry-after");
  const resetRaw = headers.get("x-ratelimit-reset");
  const remainingZero = remRaw !== null && remRaw.trim() === "0";
  const hasRetryAfter = retryAfterRaw !== null && /^\d+$/.test(retryAfterRaw.trim());
  if (res.status !== 403 && res.status !== 429) return null;
  if (!remainingZero && !hasRetryAfter) return null;
  let resetEpochSec = resetRaw !== null && /^\d+$/.test(resetRaw.trim()) ? Number(resetRaw.trim()) : null;
  let waitMs = null;
  if (hasRetryAfter) {
    const secs = Number(retryAfterRaw.trim());
    waitMs = Math.max(1000, secs * 1000);
    if (!resetEpochSec) resetEpochSec = Math.ceil((nowMs + waitMs) / 1000);
  } else if (resetEpochSec !== null) {
    waitMs = Math.max(1000, resetEpochSec * 1000 - nowMs + 1000);
  }
  return { resetEpochSec, waitMs };
}

export async function github(repo, reqPath, {
  signal,
  cacheDir = defaultGithubCacheDir(),
  fetchImpl = fetch,
  token = undefined,
  now = () => Date.now(),
  sleepAsync = ms => new Promise(r => setTimeout(r, ms)),
  allowWaitOnRateLimit = true,
} = {}) {
  // PICKER-git-queue proof (coordinator, 22:57 22 Dec 2026): "prove it by running the picker with the API forced to
  // fail". This is the seam for that run and for the regression: every read fails the way an exhausted allowance
  // fails, while git keeps working, which is exactly the state a spent allowance leaves a session in.
  if (process.env.NEXT_TASK_SIMULATE_API_FAILURE === "1") {
    throw new GithubRateLimitError("GitHub reads are unavailable: simulated failure (NEXT_TASK_SIMULATE_API_FAILURE=1)", { resetEpochSec: null, remaining: 0, limit: 5000, waitMs: null });
  }
  // D-109: any token raises GitHub's limit from 60 reads an hour; `gh auth token` covers agents signed in with the GitHub CLI.
  const resolvedToken = token !== undefined ? token : githubTokenOf();
  if (cacheDir && !prunedThisProcess) {
    prunedThisProcess = true;
    pruneGithubReadCache(cacheDir, { nowMs: now() });
  }
  const cached = cacheDir ? readCachedEntry(cacheDir, repo, reqPath, now()) : null;
  let allowConditional = Boolean(cached?.etag);
  let waitedForReset = false;

  for (let attempt = 1; ; attempt += 1) {
    const headers = {
      accept: "application/vnd.github+json",
      "user-agent": "skipwait-next-task",
      ...(resolvedToken ? { authorization: `Bearer ${resolvedToken}` } : {}),
      ...(allowConditional && cached?.etag ? { "if-none-match": cached.etag } : {}),
    };
    try {
      const res = await fetchImpl(`https://api.github.com/repos/${repo}${reqPath}`, {
        headers,
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15_000)]) : AbortSignal.timeout(15_000),
      });
      recordRateLimitHeaders(res?.headers);

      if (res.status === 304) {
        const freshCached = cacheDir ? readCachedEntry(cacheDir, repo, reqPath, now()) : cached;
        if (freshCached && freshCached.body !== undefined) {
          githubStats.cacheHits304 += 1;
          return freshCached.body;
        }
        // Corrupt or vanished stored body on 304: retry once unconditionally without guessing.
        if (allowConditional) {
          allowConditional = false;
          attempt -= 1;
          continue;
        }
      }

      if (!res.ok) {
        const currentNow = now();
        const rl = parseRateLimitResponse(res, currentNow);
        if (rl) {
          const gqlAnswer = await tryGraphqlReadFallback(repo, reqPath, { fetchImpl, token: resolvedToken, signal }).catch(() => undefined);
          if (gqlAnswer !== undefined) {
            githubStats.graphqlFallbacks += 1;
            return gqlAnswer;
          }
          if (allowWaitOnRateLimit && !waitedForReset && rl.waitMs !== null && rl.waitMs <= RATE_LIMIT_WAIT_MAX_MS) {
            waitedForReset = true;
            await sleepAsync(rl.waitMs);
            attempt -= 1;
            continue;
          }
          throw new GithubRateLimitError(formatRateLimitStop(rl.resetEpochSec, currentNow, { authenticated: Boolean(resolvedToken) }), rl);
        }
        const error = Object.assign(new Error(`GitHub ${reqPath} answered ${res.status}`), { status: res.status });
        if (attempt < GITHUB_READ_ATTEMPTS && isTransientGithubFailure(error)) { await sleepAsync(RETRY_DELAY_MS * attempt); continue; }
        throw error;
      }

      githubStats.restCounted += 1;
      const body = await res.json();
      const etag = res?.headers && typeof res.headers.get === "function" ? res.headers.get("etag") : null;
      if (cacheDir && etag) {
        try { writeCachedEntry(cacheDir, repo, reqPath, { etag, body }, now()); } catch { /* ignore cache write error */ }
      }
      return body;
    } catch (error) {
      if (error instanceof GithubRateLimitError) throw error;
      if (attempt >= GITHUB_READ_ATTEMPTS || !isTransientGithubFailure(error)) throw error;
      await sleepAsync(RETRY_DELAY_MS * attempt);
    }
  }
}

/** PICKER-auto-land (D-371): one authenticated GitHub write; REST when `path` starts with "/", else a GraphQL query. */
async function githubWrite(repo, method, path, body) {
  const token = githubTokenOf();
  if (!token) throw new Error("no GitHub token (sign in with gh)");
  const graphql = !path.startsWith("/");
  const res = await fetch(graphql ? "https://api.github.com/graphql" : `https://api.github.com/repos/${repo}${path}`, {
    method: graphql ? "POST" : method, signal: AbortSignal.timeout(20_000),
    headers: { accept: "application/vnd.github+json", "content-type": "application/json", "user-agent": "skipwait-next-task", authorization: `Bearer ${token}` },
    body: JSON.stringify(graphql ? { query: path, variables: body } : body),
  });
  const json = await res.json().catch(() => ({}));
  // The status travels with the error: a 403 from GraphQL is the cloud proxy's refusal, which has a REST route (D-376).
  if (!res.ok) throw Object.assign(new Error(`GitHub ${graphql ? "GraphQL" : path} answered ${res.status}`), { status: res.status });
  if (graphql && Array.isArray(json.errors) && json.errors.length) throw new Error(`GraphQL: ${String(json.errors[0]?.message ?? "error").slice(0, 120)}`);
  return json;
}

/**
 * PICKER-auto-land (D-371): land every green, in-sync task pull request the board shows; never while main is red,
 * and while the live release is red only its registered fix (D-376). Where GraphQL is refused (Claude Code cloud
 * sessions), the ready and auto-merge steps use the proxy's REST routes (PICKER-auto-land-cloud, D-373 (4)).
 */
async function autoLandFrom({ doc, mainCi, openPrs, prCi, board, release, branches, prFacts = null }) {
  const hold = autoLandHold({ mainCi, openPrs });
  if (hold) { console.log(`auto-land: held (${hold})`); return []; }
  const releaseLine = releaseHoldLine(release);
  if (releaseLine) console.log(`auto-land: ${releaseLine}`);
  const candidates = autoLandCandidates({ rows: board, tasks: doc.tasks, prCi, release, branches, prFacts });
  if (!candidates.length) { console.log("auto-land: no green task pull request waiting"); return []; }
  const rest = route => githubWrite(doc.repo, route.method, route.path, route.body);
  return runAutoLand(candidates, {
    readPull: async number => {
      const pull = await github(doc.repo, `/pulls/${number}`);
      let reopened = false;
      try {
        const events = await github(doc.repo, `/issues/${number}/events?per_page=100`);
        reopened = Array.isArray(events) && events.some(event => event?.event === "reopened");
      } catch { /* an unreadable timeline never invents a reopen; the body's Superseded note still blocks */ }
      return { ...pull, reopened };
    },
    markReady: graphqlOrRest(
      id => githubWrite(doc.repo, "POST", "mutation($id:ID!){markPullRequestReadyForReview(input:{pullRequestId:$id}){clientMutationId}}", { id }),
      (_id, number) => rest(CLOUD_ROUTES.ready(number))),
    updateBranch: (number, sha) => githubWrite(doc.repo, "PUT", `/pulls/${number}/update-branch`, { expected_head_sha: sha }),
    enableAutoMerge: graphqlOrRest(
      id => githubWrite(doc.repo, "POST", "mutation($id:ID!){enablePullRequestAutoMerge(input:{pullRequestId:$id,mergeMethod:SQUASH}){clientMutationId}}", { id }),
      (_id, number) => rest(CLOUD_ROUTES.autoMerge(number))),
    mergeNow: (number, sha) => githubWrite(doc.repo, "PUT", `/pulls/${number}/merge`, { merge_method: "squash", sha }),
    // Tree identity at merge time: the merge commit GitHub builds is tested only while the base has not moved since
    // the run that went green. Same question the deploy walk asks, asked before the merge rather than after it.
    mergeTree: async number => {
      const pull = await github(doc.repo, `/pulls/${number}`);
      const tip = (await github(doc.repo, `/commits/${RELEASE_BRANCH}`))?.sha;
      return readMergeTreeVerdict({
        pull, tip,
        readChecks: async sha => (await github(doc.repo, `/commits/${sha}/check-runs?per_page=100`))?.check_runs ?? [],
      });
    },
    log: line => console.log(line),
  });
}

/**
 * D-237: the per-ref read, shared by the marker list and the `work` flag. Marker commits are empty: a commit that
 * changes files is work, whatever its subject says (D-190). Three git processes for one tip: it is the exact reference
 * the batched scan must equal, the path for a range that holds a merge commit (whose `git log` order is git's own date
 * walk), and the fallback when a batched read fails. read(...args) returns the output, or null when git fails.
 */
export function branchFactsPerRef(tip, read = tryGit) {
  const merged = read("merge-base", "--is-ancestor", tip, "origin/main") !== null;
  const commits = rangeCommits(tip, read);
  const merges = Number(read("rev-list", "--merges", "--count", `origin/main..${tip}`) ?? NaN);
  return { merged, commits, merges };
}

/** `git log --reverse` of `origin/main..<tip>` without merge commits, in git's own order; unreadable is empty. */
const rangeCommits = (tip, read) => parseProvenanceLog(read("log", "--reverse", "--no-merges", `--format=${PROVENANCE_LOG_FORMAT}`, "--name-only", `origin/main..${tip}`) ?? "");

/** Tips per batched read: keeps each command line far below the OS argument limit. */
export const BRANCH_SCAN_CHUNK = 200;

/**
 * PICKER-branch-scan-batch (D-324): the same { merged, commits, merges } as branchFactsPerRef for every tip, from two
 * git processes per BRANCH_SCAN_CHUNK tips instead of three per tip (~500 refs cost ~97 s a run, serialized behind the
 * clone lock). One `rev-list --parents <tips> --not origin/main` lists every commit beyond main with its parents: a tip
 * is merged exactly when it is not among them, and its range `origin/main..<tip>` is what it reaches inside that set.
 * One `git log --no-merges --name-only` over the same tips gives each commit's subject, body and files, which do not
 * depend on the range. A range with no merge commit is one parent chain, so its `git log --reverse` order is that chain
 * oldest first; a range with a merge commit keeps one per-ref log read for git's own order. A failed or over-bound batched
 * read falls back to the per-ref read for its chunk, never to a guess.
 */
export function branchFactsBatched(tips, read = tryGit) {
  const facts = new Map();
  const unique = [...new Set(tips)];
  for (let at = 0; at < unique.length; at += BRANCH_SCAN_CHUNK) {
    const chunk = unique.slice(at, at + BRANCH_SCAN_CHUNK);
    const graph = read("rev-list", "--parents", ...chunk, "--not", "origin/main");
    const log = graph === null ? null : read("log", "--no-merges", `--format=${PROVENANCE_LOG_FORMAT}`, "--name-only", ...chunk, "--not", "origin/main");
    if (graph === null || log === null) {
      for (const tip of chunk) facts.set(tip, branchFactsPerRef(tip, read));
      continue;
    }
    const parents = new Map(graph.split("\n").filter(Boolean).map(line => { const [sha, ...ps] = line.trim().split(" "); return [sha, ps]; }));
    const details = new Map(parseProvenanceLog(log).map(c => [c.sha, c]));
    // PICKER-branch-order-batch: a range that holds a merge needs git's own oldest-first order, and one read per
    // such branch cost 8.4 s of a 10.2 s scan (76 branches, about 110 ms each). One combined `rev-list --reverse`
    // over all of them answers the same order: measured on main, its order filtered to each branch's own commits
    // matched the per-branch read for 70 of 70 branches. A range that shares a commit with another range keeps its
    // own read, because that is the case a combined walk could interleave differently.
    const mergeTips = [];
    for (const tip of chunk) {
      if (!parents.has(tip)) { facts.set(tip, { merged: true, commits: [], merges: 0 }); continue; }
      const seen = new Set([tip]);
      const stack = [tip];
      let merges = 0;
      while (stack.length) {
        const ps = parents.get(stack.pop());
        if (ps.length > 1) merges += 1;
        for (const p of ps) if (parents.has(p) && !seen.has(p)) { seen.add(p); stack.push(p); }
      }
      if (merges > 0) { mergeTips.push({ tip, merges, reach: seen }); continue; }
      const chain = [];
      for (let sha = tip; parents.has(sha); sha = parents.get(sha)[0]) chain.push(sha);
      const commits = chain.reverse().map(sha => details.get(sha));
      facts.set(tip, commits.every(Boolean) ? { merged: false, commits, merges: 0 } : branchFactsPerRef(tip, read));
    }
    if (mergeTips.length) {
      // A tip whose range shares a commit with another tip's range is read on its own: the combined walk's order is
      // only proven identical where the ranges are disjoint.
      const reachOf = new Map(mergeTips.map(entry => [entry.tip, entry.reach]));
      const shared = entry => mergeTips.some(other => other.tip !== entry.tip
        && [...entry.reach].some(sha => sha !== entry.tip && reachOf.get(other.tip).has(sha)));
      const alone = mergeTips.filter(shared), together = mergeTips.filter(entry => !shared(entry));
      const combined = together.length ? read("rev-list", "--reverse", "--no-merges", ...together.map(entry => entry.tip), "--not", "origin/main") : "";
      const order = combined === null ? null : combined.split("\n").filter(Boolean);
      for (const entry of together) {
        const commits = order === null ? null : order.filter(sha => entry.reach.has(sha)).map(sha => details.get(sha));
        facts.set(entry.tip, commits && commits.every(Boolean)
          ? { merged: false, commits, merges: entry.merges }
          : branchFactsPerRef(entry.tip, read));
      }
      for (const entry of alone) facts.set(entry.tip, { merged: false, commits: rangeCommits(entry.tip, read), merges: entry.merges });
    }
  }
  return facts;
}

const markersOn = commits => commits.flatMap(({ sha, subject, body, files }) => {
  const m = files.length ? null : parseMarker(subject);
  return m ? [{ ...m, sha, body, ...(m.verb === "Verdict" ? { reviewed: /^reviewed ([a-f0-9]{40})$/m.exec(body)?.[1] ?? null } : {}) }] : [];
});

function loadBranches(tasks) {
  const wanted = new Set([...tasks.flatMap(t => [t.branch, reviewLockOf(t), architectLockOf(t), heartbeatOf(slugOf(t.branch))]), LAND_SLOT]);
  const slugs = tasks.map(t => `/${slugOf(t.branch)}`);
  const refs = git("for-each-ref", "--format=%(refname:strip=3)%09%(committerdate:unix)%09%(objectname)", "refs/remotes/origin/agent");
  const scanned = refs.split("\n").filter(Boolean).map(line => line.split("\t")).filter(([name]) => {
    const fixMain = name.startsWith("agent/queue/fix-main-") || name.startsWith("agent/heartbeat/fix-main-");
    return wanted.has(name) || slugs.some(s => name.endsWith(s)) || fixMain;
  });
  // PICKER-branch-scan-batch: each ref's tip as listed, read in one batch with the per-ref read's exact answers.
  const facts = branchFactsBatched(scanned.map(([, , sha]) => sha));
  const branches = new Map();
  for (const [name, unix, sha] of scanned) {
    const { merged, commits, merges } = facts.get(sha);
    // D-237: buildView cannot call git, so the loader reports whether the ref carries a file-changing commit.
    // PICKER-landed-marker-continuity: only provably empty, recognized markers (and no merge commit) beyond main.
    // PICKER-empty-landing (issue #3164): and whether every commit it read changes no file, so an open pull request
    // from it carries nothing to land. A failed read lists no commit, which never counts as proof of emptiness.
    branches.set(name, {
      tipMs: Number(unix) * 1000, tipSha: sha, merged,
      work: commits.some(c => c.files.length > 0),
      noFileCommits: commits.length > 0 && commits.every(c => !c.files.length),
      markerOnly: markerOnlyOf(commits, merges), markers: markersOn(commits),
    });
  }
  return branches;
}

/**
 * PICKER-landed-marker-continuity: verified merged pull requests for the todo rows whose branch is gone or carries
 * only markers, beyond the newest-100 closed window (S1, S2). Merged pull requests are cached in the clone's git
 * directory (never in the repository); an incomplete or failed read is unknown, which the core never counts as landed.
 */
async function landedEvidenceFor(doc, branches, mergedHeads, closedFirst) {
  if (mergedHeads === null || closedFirst === null) return new Map();
  const candidates = doc.tasks.filter(t => {
    if (t.status !== "todo") return false;
    const info = branches.get(t.branch);
    if (!info) return !mergedHeads.has(t.branch);
    return info.markerOnly === true && !info.merged;
  }).map(t => t.branch);
  if (!candidates.length) return new Map();
  const dir = tryGit("rev-parse", "--git-common-dir");
  const file = dir ? path.join(path.resolve(dir), "skipwait-next-task", "merged-pulls.json") : null;
  let cache = null;
  try { cache = file ? JSON.parse(readFileSync(file, "utf8")) : null; } catch { cache = null; }
  const out = await collectLandedEvidence({
    repo: doc.repo, candidates, firstPage: closedFirst, cache, now: Date.now(),
    fetchPage: page => github(doc.repo, `/pulls?state=closed&sort=updated&direction=desc&per_page=100&page=${page}`),
    verify: pull => verifyMergedPull(pull, { repo: doc.repo, tryGit, mainRef: "origin/main" }),
  });
  try { if (file) { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, JSON.stringify(out.cache) + "\n"); } } catch (e) { console.error(`next-task: could not save the merged pull request cache: ${e.message}`); }
  const unknown = [...out.evidence].filter(([, e]) => e.state === "unknown");
  if (unknown.length) console.error(`next-task: landed state UNKNOWN for ${unknown.length} branch(es) (${unknown[0][1].reason}); they are treated as not landed`);
  return out.evidence;
}

/**
 * D-548 (PICKER-superseded-bug-pr): bug-issue pull request facts. Reads each open bug issue's own branch PR state
 * (open / closed / closed-reopened), a superseded note in its body or closing comment, and merged fix evidence (its
 * own branch, a merged PR naming the issue, or one the superseded note names). A proven post-fix QA failure on a
 * release descending from that fix moves the issue to the fresh round branch `agent/bug/<n>-r<k>-<slug>`; the old
 * branch and its closed pull request are never reopened or pushed to.
 */
async function augmentBugIssueTasks({ repo, tasks, openPullList, closedFirst, prFacts }) {
  if (!tasks.some(task => task?.bugIssue === true)) return tasks;
  const mergedPullOf = pull => pull?.merged_at && pull.head?.ref && /^[0-9a-f]{40}$/.test(String(pull.merge_commit_sha ?? ""))
    ? { number: pull.number, headRef: pull.head.ref, mergeSha: pull.merge_commit_sha, body: typeof pull.body === "string" ? pull.body : "" }
    : null;
  const mergedPulls = (Array.isArray(closedFirst) ? closedFirst : []).map(mergedPullOf).filter(Boolean);
  // D-548 (PICKER-bug-fix-lookup): the one closed-PR page only carries recently updated pull requests, so the
  // issue's own branch pull request is looked up directly by head (cached) before a body-mention PR can be its fix.
  const ownLookups = new Map();
  const ownBranchPull = async branch => {
    if (!ownLookups.has(branch)) {
      const query = bugIssueBranchHeadQuery({ repo, branch });
      let lookup;
      if (query) { try { lookup = await github(repo, query); } catch { lookup = null; } }
      ownLookups.set(branch, bugIssueOwnBranchPull({ branch, loaded: closedFirst, lookup }));
    }
    return ownLookups.get(branch);
  };
  const commentsByNumber = new Map();
  const extraMerged = new Map();
  const readComments = async number => {
    if (!commentsByNumber.has(number)) {
      try {
        const first = await github(repo, `/issues/${number}/comments?per_page=100&page=1`);
        const read = await collectIssueComments({ firstPage: first, fetchPage: page => github(repo, `/issues/${number}/comments?per_page=100&page=${page}`) });
        commentsByNumber.set(number, read.complete ? read.comments : null);
      } catch { commentsByNumber.set(number, null); }
    }
    return commentsByNumber.get(number);
  };
  const pullState = async pull => {
    if (!pull) return { superseded: false, supersededBy: null, reopened: false };
    const body = typeof pull.body === "string" ? pull.body : "";
    let superseded = supersededText(body);
    let supersededBy = supersededByOf(body);
    if (!superseded) {
      const comments = await readComments(pull.number);
      const marked = Array.isArray(comments) ? [...comments].reverse().map(comment => typeof comment?.body === "string" ? comment.body : "").find(supersededText) : null;
      if (marked) { superseded = true; supersededBy = supersededByOf(marked); }
    }
    let reopened = false;
    if (pull.state === "open") {
      try {
        const events = await github(repo, `/issues/${pull.number}/events?per_page=100`);
        reopened = Array.isArray(events) && events.some(event => event?.event === "reopened");
      } catch { /* unreadable timeline: auto-land reads reopened again before arming anything */ }
    }
    return { superseded, supersededBy, reopened };
  };
  const landedRounds = async (task, fromPage) => {
    let max = fromPage;
    const parsed = parseBugIssueBranch(task.branch);
    if (!parsed) return max;
    // D-548: a round branch merged outside the loaded page is still landed; probe up from the known max, and
    // an unreadable lookup ends the probe (a later round is never invented on unreadable evidence).
    for (let round = max + 1; round <= max + 20; round += 1) {
      const look = await ownBranchPull(`agent/bug/${parsed.number}-r${round}-${parsed.slug}`);
      if (!look.pull || !mergedPullOf(look.pull)) break;
      max = round;
    }
    return max;
  };
  const out = [];
  for (const task of tasks) {
    if (task?.bugIssue !== true) { out.push(task); continue; }
    const branch = task.branch;
    const openPull = openPullList.find(pull => pull?.head?.ref === branch && pull?.state === "open") ?? null;
    const pagePull = closedFirst.find(pull => pull?.head?.ref === branch && pull?.state === "closed") ?? null;
    // D-548: when the loaded page misses the issue's own branch, the by-head lookup stands in for both fix
    // evidence and the closed/reopened/superseded pull state, ahead of any body-mention fallback.
    const own = pagePull ? { pull: null, unreadable: false } : await ownBranchPull(branch);
    const closedPull = pagePull ?? (own.pull?.state === "closed" ? own.pull : null);
    const state = await pullState(openPull ?? closedPull);
    // An unreadable lookup adds nothing: today's loaded-page evidence (mention fallback included) stands, so no
    // round is invented and the issue keeps today's done state.
    const ownFix = own.pull ? mergedPullOf(own.pull) : null;
    const fixPulls = ownFix && !mergedPulls.some(p => p.number === ownFix.number) ? [ownFix, ...mergedPulls] : mergedPulls;
    let fix = bugIssueFixEvidence({ issueNumber: task.issueNumber, branch, mergedPulls: fixPulls, supersededBy: state.supersededBy });
    let fromSuperseded = false;
    if (!fix && Number.isSafeInteger(state.supersededBy)) {
      let extra = extraMerged.get(state.supersededBy);
      if (extra === undefined) {
        try { extra = mergedPullOf(await github(repo, `/pulls/${state.supersededBy}`)); } catch { extra = null; }
        extraMerged.set(state.supersededBy, extra);
      }
      if (extra) { fix = { state: "merged", number: extra.number, mergeSha: extra.mergeSha }; fromSuperseded = true; }
    }
    const prState = openPull ? (state.reopened ? "closed/reopened" : "open") : closedPull ? "closed" : null;
    let acceptedFix = fix;
    let round = null;
    if (fix?.state === "merged") {
      const comments = await readComments(task.issueNumber);
      const rawPaths = tryGit("diff", "--name-only", `${fix.mergeSha}^1`, fix.mergeSha);
      const changedPaths = rawPaths === null ? null : rawPaths.split("\n").map(line => line.trim()).filter(Boolean);
      const descends = releaseSha => {
        if (typeof releaseSha !== "string" || !/^[0-9a-f]{7,40}$/.test(releaseSha)) return false;
        const full = tryGit("rev-parse", "--verify", "-q", `${releaseSha}^{commit}`);
        return Boolean(full) && tryGit("merge-base", "--is-ancestor", fix.mergeSha, full.trim()) !== null;
      };
      const roundOf = async () => {
        let pageRounds = 0;
        for (const pull of mergedPulls) {
          const match = new RegExp(`^agent/bug/${task.issueNumber}-r([1-9][0-9]*)`).exec(pull.headRef ?? "");
          if (match) pageRounds = Math.max(pageRounds, Number(match[1]));
        }
        return 1 + await landedRounds(task, pageRounds);
      };
      if (own.unreadable) {
        // An unreadable own-branch lookup keeps today's state: the loaded-page evidence stands and only a proven
        // deployed failure re-offers a round; nothing is guessed from the unreadable answer.
        if (Array.isArray(comments) && Array.isArray(changedPaths) && postFixFailureProven({ comments, changedPaths, mergeSha: fix.mergeSha, descends })) round = await roundOf();
      } else if (changedPaths === null) {
        // Path facts unknown (the merge is not in the local clone): fail closed, keep today's state, never open a round.
        acceptedFix = fix;
      } else if (hasDeployedPath(changedPaths)) {
        acceptedFix = fix;
        if (Array.isArray(comments) && postFixFailureProven({ comments, changedPaths, mergeSha: fix.mergeSha, descends })) round = await roundOf();
      } else {
        // D-993: a merged PR that changed no deployed path is not a fix. Its own-branch PR or a Superseded note's PR
        // re-offers the fresh round branch when the newest QA comment proves a post-fix failure; without that proof
        // the own-branch done state stays (D-512), and a mentioning PR never counts as fix evidence.
        const ownBranchFix = ownFix !== null && fix.number === ownFix.number;
        if (Array.isArray(comments) && (ownBranchFix || fromSuperseded) && postFixFailureOnRelease({ comments, mergeSha: fix.mergeSha, descends })) {
          round = await roundOf();
          acceptedFix = null;
        } else {
          acceptedFix = ownBranchFix ? fix : null;
        }
      }
    }
    if (prState || state.superseded || acceptedFix) {
      prFacts.set(branch, { ...(prFacts.get(branch) ?? {}), ...(prState ? { prState } : {}), superseded: state.superseded, reopened: state.reopened, ...(acceptedFix ? { fix: acceptedFix } : {}) });
    }
    if (round !== null) {
      out.push({ ...task, branch: bugIssueBranch({ number: task.issueNumber, title: task.title }, { round }), round });
      continue;
    }
    out.push(task);
  }
  return out;
}

/**
 * PICKER-short-session (D-401): the clone's session record, `<git common dir>/skipwait-sessions.json`, shared by every
 * worktree of the clone and never inside a working tree. A missing or unreadable record is an empty one.
 */
function sessionsFile() {
  const dir = tryGit("rev-parse", "--git-common-dir");
  return dir ? path.join(path.resolve(dir), "skipwait-sessions.json") : null;
}
function readSessionRecords() {
  const file = sessionsFile();
  try { return file ? parseSessionRecords(readFileSync(file, "utf8")) : {}; } catch { return {}; }
}
/** Never stops the picker: the claim is already on origin; a failed save only means the next bare claim mints a tag. */
function saveSession(entry) {
  const file = sessionsFile();
  if (!file) return;
  try {
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(recordSession(readSessionRecords(), entry), null, 2)}\n`);
    renameSync(tmp, file);
  } catch (e) { console.error(`next-task: could not record this session for a later resume: ${e.message}`); }
}

/**
 * PICKER-durable-session (D-415 (4)(a)): inside `scripts/agent-loop.mjs --session`, a bare claim of the loop's model
 * takes the loop's own name, so runCommand skips the D-401 choice and the picker hands that name its unfinished claims.
 * Without the variable nothing changes; a name for another model or a malformed one is ignored with one line.
 */
function useLoopSession(args) {
  const loop = loopSessionName({ requested: args.requested, newSession: Boolean(args.newSession), env: process.env[LOOP_SESSION_ENV] });
  if (loop?.ignored) console.error(`next-task: ${loop.ignored}`);
  if (!loop?.name) return;
  args.claim = loop.name;
  args.named = true;
  console.log(loop.line);
}

/**
 * Count each tip's commits outside origin in bounded graph reads, rather than walking all remote history once
 * per local branch. Results live only for this localState call; unreadable/malformed batches use the old reads.
 * @param {{ branch: string, sha: string }[]} branches
 * @param {(...args: string[]) => string | null} [read]
 */
export function localUnpushedCounts(branches, read = tryGit) {
  const counts = new Map();
  const tips = [...new Set(branches.map(row => row.sha))];
  for (let at = 0; at < tips.length; at += BRANCH_SCAN_CHUNK) {
    const chunk = tips.slice(at, at + BRANCH_SCAN_CHUNK);
    const rows = branches.filter(row => chunk.includes(row.sha));
    const raw = chunk.every(sha => /^[a-f0-9]{40}$/.test(sha))
      ? read("rev-list", "--parents", ...chunk, "--not", "--remotes=origin") : null;
    const graph = new Map();
    let valid = raw !== null;
    for (const line of raw ? raw.split("\n") : []) {
      const [sha, ...parents] = line.split(" ");
      if (![sha, ...parents].every(value => /^[a-f0-9]{40}$/.test(value)) || graph.has(sha)
        || parents.includes(sha) || new Set(parents).size !== parents.length) { valid = false; break; }
      graph.set(sha, parents);
    }
    if (!valid) {
      for (const { branch } of rows) counts.set(branch, Number(read("rev-list", "--count", branch, "--not", "--remotes=origin") ?? 0));
      continue;
    }
    const byTip = new Map();
    for (const tip of chunk) {
      const seen = new Set(), pending = [tip];
      while (pending.length) {
        const sha = pending.pop();
        if (seen.has(sha) || !graph.has(sha)) continue;
        seen.add(sha);
        pending.push(...graph.get(sha));
      }
      byTip.set(tip, seen.size);
    }
    for (const { branch, sha } of rows) counts.set(branch, byTip.get(sha));
  }
  return counts;
}

/** D-085: every local branch with commits no origin branch has, and every worktree with uncommitted changes. */
export function localState(read = tryGit) {
  const top = read("rev-parse", "--show-toplevel") ?? ".";
  const worktrees = new Map();
  for (const block of (read("worktree", "list", "--porcelain") ?? "").split("\n\n")) {
    const path = /^worktree (.+)$/m.exec(block)?.[1];
    const branch = /^branch refs\/heads\/(.+)$/m.exec(block)?.[1];
    if (path && branch) worktrees.set(branch, path);
  }
  const local = [];
  const heads = () => read("for-each-ref", "--format=%(refname:strip=2)%09%(objectname)", "refs/heads");
  const localBranches = (heads() ?? "").split("\n").filter(Boolean)
    .map(line => { const [branch, sha] = line.split("\t"); return { branch, sha }; });
  const unpublished = localUnpushedCounts(localBranches, read);

  // A failed batch is different from an empty set. Reject the whole snapshot
  // on malformed or duplicate records so no partial answer can hide local work.
  function refBatch(raw, { tips = false, prefix = "" } = {}) {
    if (raw === null) return null;
    const refs = new Map();
    for (const line of raw ? raw.split("\n") : []) {
      const [name, sha, ...extra] = line.split("\t");
      if (!name.startsWith(prefix) || name.length === prefix.length || /[\s\x00-\x1f]/.test(name)
        || refs.has(name) || extra.length || (tips ? !/^[a-f0-9]{40}$/.test(sha) : sha !== undefined)) return null;
      refs.set(name, sha);
    }
    return refs;
  }
  const names = "--format=%(refname:strip=2)";
  const mergedHeads = refBatch(read("for-each-ref", "--merged", "refs/remotes/origin/main", names, "refs/heads"));
  const isMerged = branch => read("merge-base", "--is-ancestor", branch, "refs/remotes/origin/main") !== null;
  for (const row of localBranches) {
    const path = worktrees.get(row.branch);
    row.merged = mergedHeads?.has(row.branch) ?? isMerged(row.branch);
    // Dirty merged trees still generate a note. Avoid walking untracked
    // directories when a tracked edit or staged change already proves it.
    // NUL separators survive the reader's trim even for whitespace-only paths.
    row.dirty = Boolean(path && (row.merged
      ? read("-C", path, "diff", "--no-ext-diff", "--name-only", "-z")
        || read("-C", path, "diff-index", "-z", "--cached", "--name-only", "HEAD", "--")
        || read("-C", path, "ls-files", "-z", "--others", "--exclude-standard", "--directory", "--no-empty-directory")
      : read("-C", path, "status", "--porcelain")));
  }

  // Recheck tips after the slow worktree reads. A moved or missing tip
  // invalidates both the unpublished count and the earlier ancestry answer.
  const current = refBatch(heads(), { tips: true });
  const origin = refBatch(read("for-each-ref", names, "refs/remotes/origin"), { prefix: "origin/" });
  for (const row of localBranches) {
    const { branch, sha, dirty } = row;
    const path = worktrees.get(branch) ?? top;
    const tip = current ? current.get(branch) : read("rev-parse", "--verify", "-q", `refs/heads/${branch}`);
    const unpushed = tip === sha ? unpublished.get(branch)
      : Number(read("rev-list", "--count", branch, "--not", "--remotes=origin") ?? 0);
    if (!unpushed && !dirty) continue;
    const onOrigin = origin ? origin.has(`origin/${branch}`)
      : read("rev-parse", "--verify", "-q", `refs/remotes/origin/${branch}`) !== null;
    const merged = tip === sha ? row.merged : isMerged(branch);
    // ahead: commits only this clone has; null means the branch itself is missing from origin with commits on it.
    local.push({ branch, ahead: onOrigin ? unpushed : (unpushed ? null : 0), dirty, path, merged });
  }
  const mainBehind = read("rev-parse", "--verify", "-q", "refs/heads/main") ? Number(read("rev-list", "--count", "main..origin/main") ?? 0) : 0;
  return { local, mainBehind };
}

/**
 * D-1330: number → merge commit for the merged pull requests the picker already loaded. An entry
 * exists only when the pull request merged and carries a full merge commit sha.
 */
function mergedPullCommitsOf(mergedPulls) {
  const commits = new Map();
  for (const pull of Array.isArray(mergedPulls) ? mergedPulls : []) {
    if (!pull?.merged_at || !Number.isSafeInteger(pull?.number)) continue;
    const sha = String(pull?.merge_commit_sha ?? "");
    if (/^[0-9a-f]{40}$/.test(sha)) commits.set(pull.number, sha);
  }
  return commits;
}

/**
 * D-1125: a landed report whose named merge changed only documentation is not the row's build landing.
 * One `git diff --name-only <merge>^ <merge>` on the merge the report names; an unreadable or empty diff
 * returns undefined so the caller keeps today's state (fail-open on evidence it cannot see).
 * D-1330: when the note names no merge sha but names a pull request ("PR #5972 merged ..."), resolve its
 * merge commit from the merged pull requests the picker already loaded and run the same diff.
 */
export function reportMergeDocsOnly(note, read = tryGit, mergedPullCommits = null) {
  let sha = reportMergeSha(note);
  if (!sha) {
    const prNumber = reportMergePrNumber(note);
    if (prNumber !== null && mergedPullCommits) {
      const resolved = typeof mergedPullCommits.get === "function" ? mergedPullCommits.get(prNumber) : mergedPullCommits[prNumber];
      sha = typeof resolved === "string" ? resolved : null;
    }
  }
  if (!sha) return undefined;
  const diff = read("diff", "--name-only", "--no-renames", `${sha}^`, sha);
  if (diff === null || diff === undefined) return undefined;
  const files = String(diff).split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  if (!files.length) return undefined;
  return documentationOnly(files);
}

/** D-085: the reports the team sent the CEO, newest first (one marker commit each on agent/reports/log), cleaned again on read. */
function loadReports(context) {
  const raw = tryGit("log", "-n", "500", "--format=%H%x1f%ct%x1f%s%x1f%b%x1e", `refs/remotes/origin/${REPORTS}`);
  if (!raw) return [];
  const mergedPullCommits = mergedPullCommitsOf(context?.mergedPulls);
  const restored = new Set();
  const seen = new Set();
  return raw.split("\x1e").map(rec => rec.trim()).filter(Boolean).flatMap(rec => {
    const [sha, ct, subject, body = ""] = rec.split("\x1f");
    const m = parseMarker(subject ?? "");
    if (m?.verb !== "Report") return [];
    const report = { id: m.id, status: m.status, who: sanitizeName(m.who), at: Number(ct) * 1000, ...parseReportBody(body) };
    // D-1125: only the newest report per task decides its landing state, so one diff per task at most.
    if (!seen.has(report.id)) {
      seen.add(report.id);
      if (report.status === "landed") {
        const docsOnly = reportMergeDocsOnly(report.note, tryGit, mergedPullCommits);
        if (docsOnly !== undefined) report.mergeDocsOnly = docsOnly;
      }
    }
    if (report.status === "blocked" && !report.evidence && context && !restored.has(report.id)) {
      restored.add(report.id);
      const task = context.tasks.find(row => row.id === report.id);
      if (task && task.status !== "done") {
        // The report log's tree is an old marker snapshot, not main at report
        // time. Recover the actual main history rather than that stale tree.
        const mainAt = tryGit("rev-list", "-1", `--before=${Number(ct) + 1}`, "origin/main");
        const oldDoc = mainAt ? readAssignments(mainAt) : null;
        const oldRegister = mainAt ? readDecisionRegister(mainAt) : null;
        if (oldDoc && oldRegister) {
          const historicalTasks = oldDoc.tasks;
          const oldTask = historicalTasks.find(row => row.id === report.id) ?? task;
          const historicalBranches = new Map();
          for (const name of [task.branch, architectLockOf(task)]) {
            const tipSha = tryGit("rev-list", "-1", `--before=${Number(ct) + 1}`, originRef(name));
            if (tipSha) historicalBranches.set(name, { tipSha });
          }
          report.evidence = blockEvidenceFor({ task: oldTask, tasks: historicalTasks, branches: historicalBranches, register: oldRegister });
        }
      }
    }
    return [report];
  });
}

/**
 * D-412 (2): the `Unblock` markers main already holds, as task id -> sessions. A lock's markers are read only beyond
 * main (`origin/main..<lock>`), so once a ruling's pull request merges from the unblock lock its `Unblock` marker leaves
 * the lock's list (and a merged lock may be deleted), and the unblocker's later report stopped clearing the block.
 * One read of main's history, filtered by git on the marker subject (~0.1 s); only empty marker commits count, as on a
 * lock (markersOn). Unreadable is empty: the lock's own markers still decide, as before.
 */
function loadLandedUnblocks() {
  const raw = tryGit("log", "--no-merges", "-E", "--grep=^Unblock [^:]+: ", `--format=${PROVENANCE_LOG_FORMAT}`, "--name-only", "origin/main");
  return landedUnblocksOf(markersOn(parseProvenanceLog(raw ?? "")));
}

/** PICKER-bug-issues: complete REST pagination is required before the live issue pool is trusted. */
async function loadBugIssueTasks(repo) {
  const first = await github(repo, "/issues?state=open&per_page=100&page=1");
  const read = await collectOpenIssues({
    firstPage: first,
    fetchPage: page => github(repo, `/issues?state=open&per_page=100&page=${page}`),
  });
  if (!read.complete) throw new Error(`open bug issues unknown: ${read.reason}`);
  // GitHub's /issues endpoint includes pull requests. Their pull_request marker is the only supported discriminator;
  // malformed entries are ignored by bugIssueTasks rather than being guessed into work.
  return bugIssueTasks(read.issues.filter(issue => !issue?.pull_request));
}

const originRef = name => `refs/remotes/origin/${name}`;

/**
 * D-986 (PICKER-merged-pr-resync): a todo task row's own branch pull request, found the D-926 way (the closed pull
 * request list it already has, else the exact by-head read). A merged pull request is recorded on the row's prFacts
 * as `ownBranchPull` so the picker hands a verification re-sync instead of a build; a failed lookup is recorded as
 * unreadable and never invents one. D-1348 (PICKER-verify-merged-done): a branch already known merged is looked up
 * too, and one with no pull request at all (batch-merged into main) is carried as a landed branch awaiting
 * verification, not silently done. An open pull request alone is left to today's reads.
 */
async function augmentTaskBranchPulls({ repo, tasks, openPullList, closedFirst, prFacts, branches, mergedHeads }) {
  const openBranches = new Set((openPullList ?? []).map(pull => pull?.head?.ref).filter(ref => typeof ref === "string"));
  const mergedPullOf = pull => pull?.merged_at && typeof pull?.head?.ref === "string" && /^[0-9a-f]{40}$/.test(String(pull.merge_commit_sha ?? "")) && Number.isSafeInteger(pull.number)
    ? { state: "merged", number: pull.number, mergeSha: pull.merge_commit_sha }
    : null;
  const todo = tasks.filter(task => task && task.status === "todo" && task.bugIssue !== true && typeof task.branch === "string" && task.branch.length > 0);
  const lookups = new Map();
  const ownPull = async branch => {
    if (!lookups.has(branch)) {
      const info = branches.get(branch);
      const knownMerged = Boolean(info?.merged && info.emptyLanding !== true)
        || Boolean(info?.tipSha && mergedHeads?.get(branch)?.has(info.tipSha))
        || Boolean(mergedHeads?.has(branch));
      if (openBranches.has(branch) || prFacts.get(branch)?.prState === "open") {
        lookups.set(branch, { pull: null, unreadable: false, skip: true });
      } else if (knownMerged) {
        // D-1348 (PICKER-verify-merged-done): a branch already known merged still resolves its merged pull request
        // (the loaded closed page first, else the exact by-head lookup) so the row reads verify (merged PR) instead
        // of done; with a readable lookup and no pull request at all (batch-merged into main) it is carried as
        // verify (landed branch), not silently done.
        const loaded = Array.isArray(closedFirst) ? closedFirst : [];
        const pagePull = loaded.find(pull => pull?.head?.ref === branch) ?? null;
        let lookup;
        if (!mergedPullOf(pagePull)) {
          const query = bugIssueBranchHeadQuery({ repo, branch });
          if (query) { try { lookup = await github(repo, query); } catch { lookup = null; } }
        }
        lookups.set(branch, { ownBranchPull: mergedBranchPullFact({ branch, pagePull, lookup }) });
      } else {
        const query = bugIssueBranchHeadQuery({ repo, branch });
        let lookup;
        if (query) { try { lookup = await github(repo, query); } catch { lookup = null; } }
        lookups.set(branch, bugIssueOwnBranchPull({ branch, loaded: Array.isArray(closedFirst) ? closedFirst : [], lookup }));
      }
    }
    return lookups.get(branch);
  };
  await mapConcurrent(todo, 4, async task => {
    const found = await ownPull(task.branch);
    if (found.skip) return;
    const fact = found.ownBranchPull ?? (found.pull ? mergedPullOf(found.pull) : null);
    if (fact) prFacts.set(task.branch, { ...(prFacts.get(task.branch) ?? {}), ownBranchPull: fact });
    else if (found.unreadable) prFacts.set(task.branch, { ...(prFacts.get(task.branch) ?? {}), ownBranchPull: { unreadable: true } });
  });
}

/**
 * PICKER-path-tier-review (D-353 (1)): for each open pull request of a task, the paths its tip changed against main and
 * whether the CI review gate already clears that tip, read with the gate's own functions (changedPathsOf,
 * reviewGateViolation) so the picker and CI never disagree. Any failure leaves the paths unknown (the declared tier then
 * decides) and gateClear false (the review stage is handed out as before). A landing's status commit is not recognised
 * here (isStatusCommit is false), so such a head reads as not clear: stricter than the gate, never looser.
 */
function pullRequestFacts(tasks, heads, branches) {
  const facts = new Map();
  let trusted = null;
  for (const head of heads) {
    const tipSha = tryGit("rev-parse", "--verify", "-q", originRef(head));
    if (!tipSha) continue;
    let paths = null;
    try { paths = changedPathsOf(tipSha); } catch { paths = null; }
    let gateClear = false;
    const task = findGateRow(tasks, head);
    if (task && Array.isArray(paths) && paths.length) {
      try {
        trusted ??= loadTrustedProvenance(tryGit);
        const nonMergeCommitsSince = sha => {
          if (tryGit("merge-base", "--is-ancestor", sha, tipSha) === null) return null;
          return (tryGit("rev-list", "--no-merges", `${sha}..${tipSha}`, "--not", "origin/main") ?? "").split("\n").filter(Boolean);
        };
        const isEmptyCommit = sha => {
          const tree = tryGit("rev-parse", `${sha}^{tree}`);
          return tree !== null && tree === tryGit("rev-parse", `${sha}^1^{tree}`);
        };
        gateClear = reviewGateViolation({
          task, head: tipSha, workMarkers: branches.get(head)?.markers ?? [], lockMarkers: branches.get(reviewLockOf(task))?.markers ?? [],
          nonMergeCommitsSince, isStatusCommit: () => false, isEmptyCommit,
          tierOf: changed => classifyTier(changed).tier, tierReasonPaths, changedPaths: paths, provenance: { ...trusted, git: tryGit },
        }) === null;
      } catch { gateClear = false; }
    }
    facts.set(head, { tipSha, paths, gateClear });
  }
  return facts;
}
const onOrigin = name => tryGit("rev-parse", "--verify", "-q", originRef(name)) !== null;
const tip = name => git("rev-parse", originRef(name));
const base = name => (onOrigin(name) ? tip(name) : git("rev-parse", "origin/main"));
/**
 * A lock ref can vanish between the snapshot read and the claim: another session
 * merges it and a concurrent prune drops the remote-tracking ref. The snapshot
 * said it existed, so `tip()` would throw and the whole pick would fail. Re-check
 * the ref and fall back to main, which is what a lock that never existed uses.
 * Pure over its three readers so the regression can pin it without a live repo.
 */
export const lockTipWith = ({ exists, tipOf, main }) => (name, existed) => (existed && exists(name) ? tipOf(name) : main());

/** Other tasks' empty reports do not change this task's report/deduplication inputs. */
function reportParentFor(task) {
  const previous = decisionRefs.refs.get(REPORTS);
  // A newly created log must still invalidate the original snapshot.
  if (!previous) return base(REPORTS);
  if (tryGit("fetch", "-q", "--no-tags", "origin", `+refs/heads/${REPORTS}:${originRef(REPORTS)}`) === null) {
    throw new RefSnapshotChanged("report log refresh failed before append");
  }
  const current = tip(REPORTS);
  if (current === previous) return current;
  const range = `${previous}..${current}`;
  if (tryGit("merge-base", "--is-ancestor", previous, current) === null
    || tryGit("rev-list", "--count", "--merges", range) !== "0") {
    throw new RefSnapshotChanged("report log history changed before append");
  }
  const changes = parseBranchLog(git("log", "--reverse", `--format=${BRANCH_LOG_FORMAT}`, "--name-only", range));
  if (!changes.length || changes.some(change => {
    const marker = parseMarker(change.subject);
    return change.files.length !== 0 || marker?.verb !== "Report" || !marker.who || marker.id === task.id;
  })) throw new RefSnapshotChanged("relevant or unknown report log input changed before append");
  // The final scoped guard and non-force push still validate this exact parent.
  decisionRefs.refs.set(REPORTS, current);
  return current;
}

/**
 * Push one empty marker commit onto `parent` as `branch`. Returns the new
 * commit, or null when another agent got there first; any other refusal
 * (auth, a ruleset, the network) stops the run with git's own words.
 */
function pushMarker(branch, parent, subject, body, scope = null) {
  const sha = git("commit-tree", `${parent}^{tree}`, "-p", parent, "-m", subject, ...(body ? ["-m", body] : []));
  requireCurrentRefs(scope);
  const pushTimeoutMs = gitTimeoutMs(GIT_ENV);
  const res = spawnSync("git", ["push", "-q", "origin", `${sha}:refs/heads/${branch}`], { encoding: "utf8", env: GIT_ENV, timeout: pushTimeoutMs, killSignal: "SIGKILL" });
  // A push that never returns used to hold the run lock until the 15-minute takeover (owner report, 20 Dec 2026).
  // Failing at the bound is cheaper for everyone: nothing was claimed, and the picker retries on its own.
  if (res.error?.code === "ETIMEDOUT" || res.signal === "SIGKILL") {
    fail(`STOP: git push to ${branch} did not finish in ${Math.round(pushTimeoutMs / 1000)}s and was stopped; nothing was claimed. Rerun the picker and it will retry; no person is needed.`, 2);
  }
  if (res.status === 0) {
    if (tryGit("update-ref", originRef(branch), sha) === null) fail(`STOP: pushed ${branch}, but its tracking ref could not be refreshed; fetch origin before running again`, 2);
    if (decisionRefs.includes(branch)) decisionRefs.refs.set(branch, sha);
    return sha;
  }
  if (classifyPushError(res.stderr) === "race") return null;
  fail(`could not push ${branch}: ${(res.stderr || res.error?.message || "unknown error").trim()}`);
}

/**
 * D-085: record that `who` is still on a held task. A quiet claim is re-taken on
 * the ref a takeover pushes to (first push wins); a fresh one gets a heartbeat.
 * Returns false when another agent took it first.
 */
function keepClaim(pick, who, branches, provenanceBody) {
  const scope = scopeOfPick(pick);
  const all = [...(branches.get(pick.work || pick.task?.branch)?.markers ?? []), ...(branches.get(pick.lock)?.markers ?? [])];
  const external = all.some(m => m.id === pick.task?.id && markerReferences(m.body).external);
  const leasePreview = leaseFor(pick, branches, Date.now());
  if (MODEL_ROUTES_ENFORCED && external && (leasePreview.verb !== "Heartbeat" || pick.of === "land")) {
    const refs = markerReferences(provenanceBody);
    const role = ({ review: "review", land: "land", fix: "fix", build: "build" })[pick.of];
    const result = routeIdentity(loadTrustedProvenance(tryGit).registry, refs.route, who, pick.task.id, role);
    if (refs.invalid || !result.ok) fail("external reclaim requires its actual qualified operator route");
  }
  if (pick.of === "land") {
    const slot = landingSlot(branches, Date.now());
    // PICKER-heartbeat-slot-safety: another lander's fresh slot is theirs. Renewing this holder's own LAND lease
    // below never writes it; a free or quiet slot is taken as before (first push wins, a lost race fails closed).
    const othersFresh = Boolean(slot.holder) && slot.holder !== who && !slot.quiet;
    if (!othersFresh && (slot.holder !== who || slot.quiet)) {
      const parent = onOrigin(LAND_SLOT) ? tip(LAND_SLOT) : git("rev-parse", "origin/main");
      try {
        const took = pushMarker(LAND_SLOT, parent, markerSubject("Land claim", pick.task.id, who), provenanceBody, scope);
        if (!took) return false;
      } catch (error) {
        // A contested shared slot never retries on top of its new holder or writes a side lease.
        if (error instanceof RefSnapshotChanged) return false;
        throw error;
      }
    }
  }
  const lease = leaseFor(pick, branches, Date.now());
  const subject = markerSubject(lease.verb, lease.id, who);
  let parent = base(lease.ref);
  let sha = pushMarker(lease.ref, parent, subject, lease.verb === "Heartbeat" ? undefined : provenanceBody, scope);
  if (!sha && lease.retry) {
    // Reread ownership as well as the destination tip before retrying a side heartbeat.
    refreshAuthoritativeRefs();
    throw new RefSnapshotChanged("heartbeat push rejected; authoritative snapshot changed");
  }
  if (!sha) return false;
  // A reclaim adds an empty commit to your own branch: move your local copy onto it so your next push is a fast-forward.
  if (lease.reclaim) {
    const localTip = tryGit("rev-parse", "--verify", "-q", `refs/heads/${lease.ref}`);
    const moved = localTip === parent && tryGit("update-ref", `refs/heads/${lease.ref}`, sha, parent) !== null;
    if (localTip && !moved && localTip !== sha) console.error(`next-task: origin/${lease.ref} gained your claim marker; run git merge --ff-only origin/${lease.ref} (or git pull --no-rebase) in your worktree before your next push, and never force-push`);
  }
  return true;
}

async function state({ withRelease = false } = {}) {
  const refreshedRefs = refreshAuthoritativeRefs();
  const listCommit = tryGit("rev-parse", "--verify", `${LIST_REF}^{commit}`);
  if (listCommit === null || listCommit.length !== 40 || !/^[a-f0-9]{40}$/.test(listCommit)) fail(`STOP: task-list ref ${LIST_REF} did not resolve to a lowercase 40-hex commit SHA`, 2);
  const doc = readAssignments(listCommit);
  if (doc === null) fail(`${ROWS} is missing or unreadable on ${LIST_REF}`);
  // D-202: the decision register is read with the list, from the same pinned commit, and an unreadable
  // register stops the picker: a guess at which decision is newest would hand out stale work.
  let register;
  try { register = readDecisionRegister(listCommit); } catch (e) {
    // PICKER-register-read-retry: a read failure says so; only a malformed register tells anyone to fix it.
    fail(e instanceof DecisionReadFailure ? e.message : `${e.message}; fix the register before any work is picked`);
  }
  if (!register) fail(`${REGISTER} is missing on ${LIST_REF}; the picker cannot tell which decision is newest`);
  const errors = validateAssignments(doc, packetExistsAt(listCommit), register);
  if (errors.length) fail(`${ROWS} is invalid; tell Claude Code:\n- ${errors.join("\n- ")}`);
  // PICKER-priority (D-509): the roadmap's v1.1 and v2 tables name the later rows (P3). It is read with the list, from
  // the same pinned commit; a missing file names none, so no row is called later on a guess.
  const later = laterRowsOf(tryGit("show", `${listCommit}:${ROADMAP_VERSIONS}`));
  let liveBugTasks = [];
  try { liveBugTasks = await loadBugIssueTasks(doc.repo); }
  catch (error) { console.error(`next-task: ${error.message}; bug-issue dispatch is unavailable until GitHub answers completely`); }
  const effectiveDoc = { ...doc, tasks: [...liveBugTasks, ...doc.tasks] };
  captureDecisionRefs(effectiveDoc.tasks, refreshedRefs, register, doc.repo);
  // D-085: every GitHub read is known or unknown; an unknown one stops the picker instead of looking like "nothing there".
  let mainCi = { state: "unknown" }, openPrs = null, openPullList = null, mergedHeads = null, closedFirst = null;
  const emptyHeads = new Set();
  const prCi = new Map();
  let rateLimitErr = null;
  let githubFailed = false;
  const noteGithubError = e => {
    githubFailed = true;
    if (e instanceof GithubRateLimitError) rateLimitErr ??= e;
    console.error(`next-task: ${e.message}`);
  };
  try {
    // PICKER-main-ci-backlog: page past queued runs until the last completed main run is found, so a
    // GitHub Actions backlog does not read as unknown and stop every session.
    const runs = [];
    for (let page = 1; page <= MAIN_CI_RUN_PAGES; page += 1) {
      const body = await github(doc.repo, `/actions/workflows/ci.yml/runs?branch=main&event=push&per_page=100&page=${page}`);
      const pageRuns = Array.isArray(body?.workflow_runs) ? body.workflow_runs : [];
      runs.push(...pageRuns);
      if (ciRunsHaveCompleted(pageRuns) || pageRuns.length < 100) break;
    }
    mainCi = ciStateFromRuns(runs);
  } catch (e) { noteGithubError(e); }
  try {
    // BRANCH-HYGIENE "See every pull request": page by page, never one page of 100 (D-085).
    const first = await github(doc.repo, "/pulls?state=open&per_page=100&page=1");
    const read = await collectOpenPulls({ firstPage: first, fetchPage: page => github(doc.repo, `/pulls?state=open&per_page=100&page=${page}`) });
    if (!read.complete) throw new Error(`open pull requests unknown: ${read.reason}`);
    openPullList = read.pulls;
    openPrs = new Map(read.pulls.filter(p => p.head?.repo?.full_name === doc.repo).map(p => [p.head.ref, p.html_url]));
  } catch (e) { noteGithubError(e); }
  try {
    const closed = await github(doc.repo, "/pulls?state=closed&sort=updated&direction=desc&per_page=100");
    closedFirst = closed;
    mergedHeads = new Map();
    // PICKER-empty-landing: a merged pull request from an unfinished row's branch whose own commits change no file
    // landed nothing, so it is no evidence; its head is remembered so a surviving branch at that tip is not landed.
    const unfinished = effectiveDoc.tasks.filter(t => t.status !== "done").map(t => `/${slugOf(t.branch)}`);
    for (const p of closed) {
      if (!p.merged_at || p.head?.repo?.full_name !== doc.repo) continue;
      if (unfinished.some(s => p.head.ref.endsWith(s)) && emptyLandingOf({ mergeSha: p.merge_commit_sha, headSha: p.head.sha }, tryGit)) {
        emptyHeads.add(p.head.sha);
        continue;
      }
      if (!mergedHeads.has(p.head.ref)) mergedHeads.set(p.head.ref, new Set());
      mergedHeads.get(p.head.ref).add(p.head.sha);
    }
  } catch (e) { noteGithubError(e); }
  // Only a spent allowance degrades. A 500 or a thrown read keeps its STOP: that is a broken answer, not a queue
  // nobody can afford to read, and nextTaskSingleFlight and nextTaskCliOutputDrain both pin the STOP on purpose.
  if (rateLimitErr && (mainCi.state === "unknown" || openPrs === null || mergedHeads === null)) {
    // PICKER-git-queue (coordinator, 22:57 22 Dec 2026): "the picker reads its task queue from GitHub over the API,
    // so when the allowance is gone every agent waits. Point that read at git instead, which costs nothing and
    // cannot run out." The queue is in git already - the task list, the branches, the claim markers - so a session
    // can still be handed untouched work with no API read at all. What the API would have told us (open pull
    // requests, merged heads, main's CI) is missing here, so the pick stays narrow: nothing in review, nothing to
    // land, nothing that needs CI to judge (scripts/nextTaskCore.mjs, pickGitOnly). Set NEXT_TASK_NO_GIT_QUEUE=1 to
    // get the old stop back.
    if (process.env.NEXT_TASK_NO_GIT_QUEUE === "1" && rateLimitErr) throw rateLimitErr;
    return {
      doc: effectiveDoc, register, later, mainCi, openPrs: null, mergedHeads: null,
      landedEvidence: new Map(), landedUnblocks: new Map(), prCi: new Map(), prFacts: new Map(), prBehind: new Map(),
      branches: loadBranches(effectiveDoc.tasks), release: null, reports: loadReports({ tasks: effectiveDoc.tasks }),
      degraded: rateLimitErr ?? new Error("GitHub reads are unavailable (rate limit, authentication or network); the queue was read from git"),
    };
  }
  // D-109: one read for every pull request's CI (the newest 100 runs, grouped by branch), not one read per branch,
  // so agents without a token stay inside GitHub's 60 reads an hour. A branch with no run among them reads unknown.
  const slugs = effectiveDoc.tasks.map(t => `/${slugOf(t.branch)}`);
  const heads = [...(openPrs?.keys() ?? [])].filter(head => head.startsWith("agent/") && slugs.some(s => head.endsWith(s)));
  if (heads.length) {
    try {
      const runs = (await github(doc.repo, "/actions/workflows/ci.yml/runs?per_page=100")).workflow_runs;
      for (const head of heads) prCi.set(head, ciStateFromRuns(runs.filter(r => r.head_branch === head)));
    } catch (e) {
      console.error(`next-task: ${e.message}`);
      for (const head of heads) prCi.set(head, { state: "error" });
    }
    // PICKER-land-exact-head (D-293): find the tip's run when it has aged out of the newest 100 runs.
    await mapConcurrent(heads, 4, async head => {
      const ci = prCi.get(head);
      if (ci?.state === "error") return;
      const tipSha = tryGit("rev-parse", "--verify", "-q", originRef(head));
      if (!tipSha || ci?.sha === tipSha) return;
      try {
        const runs = (await github(doc.repo, `/actions/workflows/ci.yml/runs?head_sha=${tipSha}&per_page=10`)).workflow_runs;
        if (Array.isArray(runs) && runs.length) prCi.set(head, ciStateFromRuns(runs));
      } catch (e) {
        console.error(`next-task: ${e.message}`);
      }
    });
    // PICKER-gate-red-review-route (D-291): a red run on the branch's exact tip gets one read of its jobs, so a red
    // that is only the review gate's own step can be handed REVIEW. Fail closed: a missing run id, a run not on the
    // tip, or any fetch or parse error leaves gateOnly false and the picker keeps handing MAKE GREEN.
    await mapConcurrent(heads, 4, async head => {
      const ci = prCi.get(head);
      if (ci?.state !== "red") return;
      ci.gateOnly = false;
      ci.legacyScope = false;
      const tipSha = tryGit("rev-parse", "--verify", "-q", originRef(head));
      if (!Number.isSafeInteger(ci.runId) || !tipSha || ci.sha !== tipSha) return;
      try {
        const jobs = await github(doc.repo, `/actions/runs/${ci.runId}/jobs?per_page=100`, { allowWaitOnRateLimit: Boolean(MODEL_ROUTES_ENFORCED) });
        ci.gateOnly = gateOnlyRedFromJobs(jobs) === true;
        // D-314: the same one read tells a pre-D-292 run red only at the old scope-check step (still MAKE GREEN).
        ci.legacyScope = !ci.gateOnly && legacyScopeRedFromJobs(jobs) === true;
      }
      catch (e) { console.error(`next-task: ${e.message}`); }
    });
  }
  // Count main-only commits, not branch-only commits. Missing refs stay unknown,
  // never a misleading zero; use argv (not a shell) for branch names from GitHub.
  const prBehind = new Map();
  for (const head of openPrs?.keys() ?? []) {
    const raw = tryGit("rev-list", "--count", `${originRef(head)}..origin/main`);
    const count = raw !== null && /^\d+$/.test(raw) ? Number(raw) : null;
    prBehind.set(head, Number.isSafeInteger(count) ? count : null);
  }
  let branches = loadBranches(effectiveDoc.tasks);
  // PICKER-empty-landing: a branch still at the head of an empty landing reached main without landing anything.
  for (const info of branches.values()) if (info.merged && emptyHeads.has(info.tipSha)) info.emptyLanding = true;
  const prFacts = pullRequestFacts(effectiveDoc.tasks, heads, branches);
  // D-548: open pull requests carry their real state and a Superseded note from the list read (no extra read).
  for (const pull of openPullList ?? []) {
    const branch = pull?.head?.ref;
    if (typeof branch !== "string" || pull?.head?.repo?.full_name !== doc.repo) continue;
    const body = typeof pull.body === "string" ? pull.body : "";
    prFacts.set(branch, {
      ...(prFacts.get(branch) ?? { tipSha: pull.head?.sha ?? null, paths: null, gateClear: false }),
      prNumber: pull.number, prUrl: pull.html_url, prState: "open", superseded: supersededText(body), body,
    });
  }
  // D-986: consult each todo task row's own branch pull request (exact head, the D-926 lookup) for a merged PR the
  // local refs and the closed page missed; a merged PR is handed as a verification re-sync, never rebuilt.
  await augmentTaskBranchPulls({ repo: doc.repo, tasks: effectiveDoc.tasks, openPullList: openPullList ?? [], closedFirst: closedFirst ?? [], prFacts, branches, mergedHeads });
  // D-548: bug issues read their own branch's PR state and merged-fix evidence; a proven post-fix QA failure moves
  // the issue to a fresh round branch so a closed superseded carrier is never reopened or pushed to.
  const bugDoc = { ...effectiveDoc, tasks: await augmentBugIssueTasks({ repo: doc.repo, tasks: effectiveDoc.tasks, openPullList: openPullList ?? [], closedFirst: closedFirst ?? [], prFacts }) };
  // PICKER-bug-round-branch-claim (D-512, D-548): augmentBugIssueTasks moves a fresh round issue from its base
  // branch to agent/bug/<n>-r<k>-<slug> after the branch map was loaded from the pre-augment task list. Reload the
  // branch facts when the augmented list names a branch the map has not read: without them the round branch's
  // claim, tip and markers were invisible, so an active claim read as no claim and every session's claim push
  // failed non-fast-forward six times, jamming the queue on the first open fresh-round issue.
  if (bugDoc.tasks.some(task => typeof task?.branch === "string" && !branches.has(task.branch))) {
    branches = loadBranches(bugDoc.tasks);
    for (const info of branches.values()) if (info.merged && emptyHeads.has(info.tipSha)) info.emptyLanding = true;
  }
  const landedEvidence = await landedEvidenceFor(bugDoc, branches, mergedHeads, closedFirst);
  let release;
  if (withRelease) {
    try {
      const { readLiveRelease } = await import("./nextTaskReleaseRead.mjs");
      release = await readLiveRelease({ repo: doc.repo, github, mainCi, tryGit });
    } catch { console.error("next-task: release reader unavailable; live release is unknown, no added landing hold"); }
  }
  // PICKER-red-main-starvation (D-1231): the merged fix-main pull requests (GitHub deletes their branches on merge).
  return { doc: bugDoc, register, later, mainCi, openPrs, mergedHeads, landedEvidence, landedUnblocks: loadLandedUnblocks(), prCi, prFacts, prBehind, branches, release, reports: loadReports({ tasks: bugDoc.tasks, mergedPulls: closedFirst }), fixMainMerges: fixMainMergesOf(closedFirst, doc.repo) };
}

function claim(pick, who, branches, provenanceBody) {
  const history = [...(branches.get(pick.work || pick.task?.branch)?.markers ?? []), ...(branches.get(pick.lock)?.markers ?? [])];
  // D-370: no model dependency; a task's external-route history no longer limits who may claim it.
  if (MODEL_ROUTES_ENFORCED && !provenanceBody && pick.kind !== "continue" && history.some(m => m.id === pick.task?.id && markerReferences(m.body).external)) fail("external task claim requires its actual qualified operator route");
  const origin = () => git("rev-parse", "origin/main");
  const lockTip = lockTipWith({ exists: onOrigin, tipOf: tip, main: origin });
  const scope = scopeOfPick(pick);
  switch (pick.kind) {
    case "build": return Boolean(pushMarker(pick.task.branch, origin(), markerSubject("Claim", pick.task.id, who), provenanceBody, scope));
    case "takeover":
    case "green": return Boolean(pushMarker(pick.work, tip(pick.work), markerSubject("Takeover", pick.task.id, who), provenanceBody, scope));
    case "land": {
      const parent = onOrigin(LAND_SLOT) ? tip(LAND_SLOT) : git("rev-parse", "origin/main");
      const tookSlot = pushMarker(LAND_SLOT, parent, markerSubject("Land claim", pick.task.id, who), provenanceBody, scope);
      if (!tookSlot) return false;
      if (pick.tier1) {
        return Boolean(pushMarker(pick.lock, tip(pick.lock), markerSubject("Land claim", pick.task.id, who), provenanceBody, scope));
      }
      return Boolean(pushMarker(pick.work, tip(pick.work), markerSubject("Takeover", pick.task.id, who), provenanceBody, scope));
    }
    case "unblock": return Boolean(pushMarker(pick.lock, lockTip(pick.lock, pick.lockExists), markerSubject("Unblock", pick.task.id, who), provenanceBody, scope));
    case "architect":
    case "resync": return Boolean(pushMarker(pick.lock, lockTip(pick.lock, pick.lockExists), markerSubject(pick.lockExists ? "Takeover" : "Claim", pick.task.id, who), undefined, scope));
    case "fix-main": return Boolean(pushMarker(pick.lock, pick.parent ? tip(pick.parent) : origin(), markerSubject(pick.parent ? "Takeover" : "Claim", fixMainIdOf(pick.sha), who), undefined, scope));
    case "review": return Boolean(pushMarker(pick.lock, lockTip(pick.lock, pick.lockExists), markerSubject("Review claim", pick.task.id, who), provenanceBody, scope));
    case "fix": return onOrigin(pick.lock) && Boolean(pushMarker(pick.lock, tip(pick.lock), markerSubject("Fix claim", pick.task.id, who), provenanceBody, scope));
    case "continue": return keepClaim(pick, who, branches, provenanceBody);
    default: return false;
  }
}

function printSync(sync) {
  if (!sync.blocking.length && !sync.notes.length) return;
  console.log("LOCAL WORK ORIGIN CANNOT SEE (D-085):");
  for (const line of sync.blocking) console.log(`- MUST PUSH: ${line}`);
  for (const line of sync.notes) console.log(`- ${line}`);
  console.log("");
}

/** --report and --fixed speak for work that must already be on origin. */
function requireSynced(doc, branches, who) {
  const { local, mainBehind } = localState();
  const sync = localSyncIssues({ local, branches, claimant: who, mainBehind, tasks: doc.tasks });
  if (!sync.blocking.length) return;
  printSync(sync);
  fail("your own work is not on origin yet (the MUST PUSH lines above); push it, then run this again", 3);
}

/**
 * SYNC-auto-push (D-375): a clone where sessions claim work pushes every commit on its own. Installs the
 * post-commit hook (and the 15-minute timer on macOS) when missing; silent when in place, in CI, a test run, a
 * cloud container or after an opt-out. It never stops the picker: any failure is one printed line.
 */
function autoSyncSetup() {
  const run = spawnSync(process.execPath, [fileURLToPath(new URL("./sync-clone.mjs", import.meta.url)), "--auto-setup"], { encoding: "utf8", timeout: 30_000 });
  const lines = `${run.stdout ?? ""}${run.status === 0 || run.status === 1 ? "" : run.stderr ?? ""}`.trim();
  if (lines) console.log(`AUTO-PUSH (D-375): ${lines.split("\n").join("\n  ")}\n`);
}

async function main() {
  if (LIST_REF.startsWith("origin/") && LIST_REF !== "origin/main" && !LIST_REF.startsWith("origin/agent/")) {
    const branch = LIST_REF.slice(7);
    if (tryGit("check-ref-format", `refs/heads/${branch}`) === null) fail("STOP: invalid task-list ref", 2);
    refPatterns.push(`refs/heads/${branch}`);
    refspecs.push(`+refs/heads/${branch}:refs/remotes/origin/${branch}`);
  }
  const args = argsOf(process.argv.slice(2));
  // PICKER-single-flight: one run per clone, taken before any Git or GitHub read and released on
  // every exit path below, so a second run waits instead of starving the first (D-324). The two
  // short marker writes are exempt: blocking a --heartbeat behind a long scan would let the very
  // claim it protects decay (D-085), and neither one does the expensive reads.
  // PICKER-no-clone-lock (owner, 21 Dec 2026: "Like agents get work immediately"). The pick takes no clone-wide
  // lock. It used to take `next-task-run.lock` and queue behind whoever held it, which left a session idle behind
  // another session's pick. Nothing in the command needs that lock: the only shared local write is the session
  // record, and saveSession already writes it through a temp file and a rename, so a concurrent writer cannot tear
  // it; and duplicate claims were never prevented by the lock, they are prevented by the claim itself, a marker
  // commit pushed fast-forward to refs/heads/agent/*, which exactly one session can win. A session that loses that
  // race re-reads and picks the next eligible row inside runCommand's bounded retry loop.
  if (args.claim) {
    autoSyncSetup();
    // PICKER-short-session (D-401): the name is chosen once the claim state is loaded (runCommand), because a bare
    // model name may resume this clone's recorded session; the fresh tag is drawn here as before.
    args.requested = args.claim;
    args.tag = randomBytes(3).toString("hex").slice(0, 4);
    args.claim = sessionName(args.claim, args.tag);
    useLoopSession(args);
  }
  let moved = [];
  for (let attempt = 1; attempt <= 3; attempt++) {
    try { return await runCommand(args); }
    catch (error) {
      if (!(error instanceof RefSnapshotChanged)) throw error;
      moved = error.changed?.length ? error.changed : moved;
      console.error(`next-task: snapshot changed (attempt ${attempt}): ${moved.length ? moved.join(", ") : "an input ref"}; refreshing and rereading before any further write`);
    }
  }
  fail(`STOP: authoritative refs kept changing${moved.length ? ` (moved: ${moved.join(", ")})` : ""}; run again for a fresh decision; earlier confirmed writes remain on origin`, 2);
}

async function runCommand(args) {
  const date = new Date().toLocaleDateString("en-CA");
  if (args.verdict || args.fixed) {
    const { doc, register, branches, openPrs } = await state();
    const task = doc.tasks.find(t => t.id === args.task) ?? fail(`no task ${args.task}`);
    const lockName = reviewLockOf(task), lock = branches.get(lockName);
    const stage = reviewStateOf(lock, task.id);
    const holder = stageHolderOf(lock, task.id);
    // PROCESS-review-gate (D-166): the reviewer who passed may re-record the pass on the current head (after a merge of main, or
    // over a verdict written before verdicts named their head); a landing refuses a head no verdict names.
    const reviewer = [...(lock?.markers ?? [])].reverse().find(m => m.id === task.id && m.verb === "Review claim")?.who ?? null;
    const rerecord = args.verdict === "pass" && ["passed", "landing"].includes(stage) && reviewer === args.as;
    if (args.verdict && !rerecord && (stage !== "in-review" || holder !== args.as)) fail(`only the reviewer holding ${lockName} records a verdict (it is ${stage}, held by ${holder ?? "nobody"})`);
    // D-344 (7): the fixer may re-record its own Fixed marker on a newer head (stage needs-review, its own Fixed last).
    const refreshFixed = args.fixed && stage === "needs-review" && holder === args.as && [...(lock?.markers ?? [])].reverse().find(m => m.id === task.id && m.verb !== "Heartbeat")?.verb === "Fixed";
    const packetHead = args.fixed ? packetFixHead({ task, branches, openPrs, claimant: args.as }) : null;
    if (args.fixed && !packetHead && !refreshFixed && (stage !== "fixing" || holder !== args.as)) fail(`only the agent holding the fix claim on ${lockName} marks it fixed (it is ${stage}, held by ${holder ?? "nobody"})`);
    if (args.fixed) {
      requireSynced(doc, branches, args.as);
      const stale = packetHead ? outOfSyncOf({ task }, register) : null;
      if (stale) fail(`re-sync ${task.id} with ${stale} before recording Fixed`);
    }
    const subject = args.verdict ? markerSubject("Verdict", task.id, args.as, args.verdict) : markerSubject("Fixed", task.id, args.as);
    // The body names the head reviewed: the tip of the task's branch on origin now, which the gate compares with the PR head.
    const architect = architectLockOf(task);
    const reviewedBranch = task.status === "architect" && onOrigin(architect) && openPrs?.has(architect) ? architect : task.branch;
    const reviewed = args.verdict ? (onOrigin(reviewedBranch) ? tip(reviewedBranch) : fail(`${reviewedBranch} is not on origin; there is no head to review`)) : null;
    // D-344 (7): a Fixed marker names the head it fixed, so the review gate can land it without a re-review.
    if (packetHead && (reviewedBranch !== architect || tip(architect) !== packetHead)) fail(`${architect} moved; fetch and run again`);
    const fixedAt = args.fixed ? (packetHead ?? (onOrigin(reviewedBranch) ? tip(reviewedBranch) : fail(`${reviewedBranch} is not on origin; there is no head to mark fixed`))) : null;
    const body = [reviewed ? `reviewed ${reviewed}` : null, fixedAt ? `fixed ${fixedAt}` : null, args.provenance ? `provenance ${args.provenance}` : null, args.execution ? `execution ${args.execution}` : null].filter(Boolean).join("\n");
    const history = [...(branches.get(reviewedBranch)?.markers ?? []), ...(lock?.markers ?? [])];
    if (MODEL_ROUTES_ENFORCED && (args.provenance || history.some(m => markerReferences(m.body).external))) {
      if (!args.provenance || !args.execution) fail("external completion requires qualified route and execution IDs");
      const head = reviewed ?? fixedAt;
      const marker = { id: task.id, who: args.as, verb: args.verdict ? "Verdict" : "Fixed", verdict: args.verdict, reviewed, body };
      const trusted = loadTrustedProvenance(tryGit);
      const result = resolveTaskProvenance({ taskId: task.id, head, workMarkers: branches.get(reviewedBranch)?.markers ?? [], lockMarkers: [...(lock?.markers ?? []), marker], ...trusted, git: tryGit });
      if (!result.ok) fail(`external completion held: ${result.reason}`);
      const model = result.reviewers?.get(args.as);
      if (args.verdict && (!model || [...result.builders, ...result.fixers].includes(model))) fail("external reviewer also built or fixed this work");
    }
    const reviewParent = packetHead ? lock.tipSha : tip(lockName);
    if (!pushMarker(lockName, reviewParent, subject, body || undefined, writeScopeOf([task], [lockName]))) fail(`could not push ${lockName}: it moved; fetch and run again`);
    console.log(`Recorded on ${lockName}: ${subject}${reviewed ? ` (reviewed ${reviewed})` : ""}${fixedAt ? ` (fixed ${fixedAt})` : ""}`);
    if (fixedAt) console.log("The PR's review-gate result was computed before this marker: re-run its failed checks (or push a merge of main) so CI re-evaluates the gate on this head.");
    return;
  }
  if (args.landed) {
    const { doc, branches } = await state();
    const task = doc.tasks.find(t => t.id === args.task) ?? fail(`no task ${args.task}`);
    const err = releaseLandingSlotError({ branches, task, claimant: args.as, now: Date.now() });
    if (err) fail(err);
    const subject = markerSubject("Landed", task.id, args.as);
    const parent = onOrigin(LAND_SLOT) ? tip(LAND_SLOT) : git("rev-parse", "origin/main");
    if (!pushMarker(LAND_SLOT, parent, subject, undefined, writeScopeOf([task]))) fail(`could not push ${LAND_SLOT}: it moved; fetch and run again`);
    console.log(`Released landing slot ${LAND_SLOT}: ${subject}`);
    return;
  }
  if (args.autoLand) {
    const { doc, register, later, mainCi, openPrs, mergedHeads, landedEvidence, landedUnblocks, prCi, prFacts, prBehind, branches, reports, release } = await state({ withRelease: true });
    const board = statusBoard({ tasks: doc.tasks, branches, openPrs, mergedHeads, landedEvidence, landedUnblocks, prCi, prFacts, prBehind, reports, now: Date.now(), register, later });
    await autoLandFrom({ doc, mainCi, openPrs, prCi, board, release, branches, prFacts });
    return;
  }
  if (args.status) {
    const { doc, register, later, mainCi, openPrs, mergedHeads, landedEvidence, landedUnblocks, prCi, prFacts, prBehind, branches, reports, release } = await state({ withRelease: true });
    const newest = register.at(-1);
    console.log(`Register: ${newest.id}, ${newest.date} — ${newest.title}`);
    console.log(`main CI: ${mainCi.state}${mainCi.url ? ` (${mainCi.url})` : ""}${openPrs === null || mergedHeads === null ? " · pull requests: UNKNOWN (GitHub read failed; the board may be wrong)" : ""}`);
    console.log(`${renderReadAllowanceStatus(githubReadStatsSnapshot())}\n`);
    console.log(release ? renderReleaseLights(release) : "LIVE RELEASE: unknown (reader unavailable; no added landing hold)\n");
    const statusArgs = { tasks: doc.tasks, branches, openPrs, mergedHeads, landedEvidence, landedUnblocks, prCi, prFacts, prBehind, reports, now: Date.now(), register, later };
    const board = statusBoard(statusArgs);
    console.log(renderBoard(statusBoard(statusArgs)));
    // D-942: the guard is visible to the reader, not only in the JSON row. A latest landed report with an open row
    // is withheld by the picker and called out; a done row whose latest report is not landed is called out too.
    const reportGaps = board.filter(r => r.reportGap);
    if (reportGaps.length) {
      const landed = reportGaps.filter(r => r.reportGap === "landed-report-not-done");
      const behind = reportGaps.filter(r => r.reportGap === "done-row-without-landed-report");
      console.log(`\nReport/row mismatches: ${landed.length} latest-landed row(s) not done; ${behind.length} done row(s) whose latest report is not landed.`);
      for (const r of [...landed.slice(0, 5), ...behind.slice(0, 5)]) console.log(`  ${r.id}: ${r.reportGap}`);
      if (reportGaps.length > 10) console.log(`  ... ${reportGaps.length - 10} more; run --status and read the board's reportGap rows.`);
    }
    return;
  }
  if (args.report) {
    const { doc, branches, register, reports, openPrs, mergedHeads, landedEvidence, landedUnblocks } = await state();
    const task = doc.tasks.find(t => t.id === args.task) ?? fail(`no task ${args.task}`);
    // A report can hold or release every lower priority, so only the task's own people or the CEO send one (D-085).
    if (!mayReport({ task, branches, claimant: args.as, landedUnblocks })) fail(`"${args.as}" holds no part of ${task.id}; only its builder, reviewer, fixer, lander, unblocker or the CEO reports on it`);
    requireSynced(doc, branches, args.as);
    const blockInput = { task, tasks: doc.tasks, branches, register, reports, openPrs: openPrs ?? new Map(), mergedHeads: mergedHeads ?? new Map(), landedEvidence, landedUnblocks, now: Date.now() };
    if (args.report === "blocked") {
      const duplicate = blockedReportError(blockInput);
      if (duplicate) fail(duplicate);
    }
    // One plain line: no secrets, tokens or personal data (the repo is public, D-059).
    const note = sanitizeNote(args.note);
    const subject = markerSubject("Report", task.id, args.as, args.report);
    const body = args.report === "blocked" ? blockedReportBody(note, blockEvidenceFor(blockInput)) : note;
    const sha = pushMarker(REPORTS, reportParentFor(task), subject, body, writeScopeOf([task]));
    if (!sha) {
      refreshAuthoritativeRefs();
      throw new RefSnapshotChanged("report push rejected; authoritative snapshot changed");
    }
    console.log(`Reported to the CEO on ${REPORTS}: ${subject}${note ? ` — ${note}` : ""}`);
    return;
  }
  if (args.heartbeat) {
    const { doc, register, mainCi, openPrs, mergedHeads, landedEvidence, landedUnblocks, prCi, prFacts, branches, reports } = await state();
    // Without the pull requests, a Tier 1 branch under review would look like a build to keep alive, and a claim marker would land on it.
    if (openPrs === null || mergedHeads === null) fail("cannot read the pull requests from GitHub; a heartbeat now could push a claim onto a branch under review (D-085); run this again when GitHub answers", 2);
    const mainSha = mainCi.state === "red" || mainCi.state === "running-after-red" ? mainCi.sha : null;
    // A heartbeat keeps what you hold alive whatever main's CI says (D-085).
    // D-134: every claim you hold stays alive, not only the first one in queue order.
    // PICKER-resync-lease (D-1155): with the register, a held D-202 re-sync lock is kept alive too.
    const helds = heldAllBy({ tasks: doc.tasks, branches, openPrs, mergedHeads, landedEvidence, landedUnblocks, prCi, prFacts, reports, register, claimant: args.as, mainSha, now: Date.now() });
    if (!helds.length) fail(`"${args.as}" holds no task, so there is nothing to keep alive; run --claim to take one`);
    // Commits only on this machine are the real heartbeat: push them first, or a marker on origin would leave your branch diverged.
    const { local, mainBehind } = localState();
    const sync = localSyncIssues({ local, branches, claimant: args.as, mainBehind, tasks: doc.tasks });
    const unpushed = helds.map(h => h.work ?? h.lock).filter(b => sync.unpushed.includes(b));
    if (unpushed.length) { printSync(sync); fail(`push your commits on ${unpushed.join(", ")} first (that push keeps the claim alive), then run this again`, 3); }
    const lost = helds.filter(h => !keepClaim(h, args.as, branches, args.provenance ? `provenance ${args.provenance}` : undefined));
    for (const h of helds.filter(h => !lost.includes(h))) console.log(`Heartbeat recorded: ${h.of === "fix-main" ? h.lock : h.task.id} stays yours for the next 2 hours.`);
    if (lost.length) fail(`another agent took ${lost.map(h => h.task?.id ?? h.lock).join(", ")} first; run --claim "${args.as}" to see what is yours`);
    return;
  }
  // Keep the same unique session identity across every snapshot retry.
  let who = args.claim ?? args.as ?? null;
  // D-324: many sessions start at once and race for the same top pick; six tries let each fall through to its own.
  // PICKER-no-clone-lock (owner, 21 Dec 2026): a session that named a row and lost the claim race is handed the next
  // eligible row instead of being told its row is taken. The named row is the preference, not a promise, and the
  // session that lost should work rather than be sent back to ask again.
  const dropNamedRowAfterLostRace = (message, attempt) => {
    console.error(args.task ? `${message} (attempt ${attempt}); dropping --task ${args.task} and taking the next eligible row` : `${message} (attempt ${attempt}); picking again`);
    if (args.task) delete args.task;
  };
  for (let attempt = 1; attempt <= 6; attempt++) {
    const loaded = await state({ withRelease: true });
    const { doc, register, later, mainCi, openPrs, mergedHeads, landedEvidence, landedUnblocks, prCi, prFacts, prBehind, branches, reports, release, degraded, fixMainMerges = null } = loaded;
    const now = Date.now();
    if (degraded) {
      // The shared allowance is spent: hand out work from git alone and say plainly what is not being judged.
      const degradedAvoid = avoidSetOf(args.avoid);
      const degradedWho = args.claim ? sanitizeName(args.requested ?? args.claim) : null;
      const mergeSubjects = tryGit("log", "--merges", "--format=%s", decisionRefs.refs.get("main"));
      if (mergeSubjects === null) fail("STOP: cannot read main merge history for the git-only queue; no claim written", 2);
      const mergedBranches = gitOnlyMergedBranches(mergeSubjects, doc.repo);
      const gitPick = pickGitOnly({ tasks: doc.tasks, branches, mergedBranches, avoid: degradedAvoid, only: args.task });
      console.log("GITHUB UNREADABLE - GIT-ONLY QUEUE");
      console.log(`next-task: ${degraded.message}\n`);
      if (gitPick.kind === "none") {
        console.log(`NEXT: NO FRESH GIT-ONLY BUILD\n${gitPick.reason}`);
        process.exitCode = EXIT.none;
        return;
      }
      if (!args.claim || !CLAIMABLE.includes(gitPick.kind)) {
        console.log(renderPick(gitPick, { who: degradedWho ?? "<your session name>", date, claimed: false, register, requestedTask: args.task }));
        if (gitPick.reason) console.log(`\n${gitPick.reason}`);
        return;
      }
      let degradedClaimed = false;
      try {
        degradedClaimed = claim(gitPick, degradedWho, branches);
      } catch (error) {
        fail(`the claim push failed (${error?.message ?? String(error)}); nothing was claimed`, 1);
      }
      console.log(renderPick(gitPick, { who: degradedWho, date, claimed: degradedClaimed, register }));
      console.log(`\n${gitPick.reason}`);
      if (degradedClaimed) {
        console.log(`${renderResumeCommand(degradedWho)}\n`);
        saveSession({ model: modelOfSession(args.requested ?? degradedWho), name: degradedWho, at: new Date(now).toISOString() });
        return;
      }
      fail("another session pushed first; run again", 4);
    }
    // PICKER-short-session (D-401): chosen once per run, on the first loaded state; every retry keeps that name.
    // An agent loop's own name (PICKER-durable-session) was already taken in main, so it is never replaced here.
    if (args.claim && !args.named) {
      const mainSha = mainCi.state === "red" || mainCi.state === "running-after-red" ? mainCi.sha : null;
      const choice = chooseSessionName({
        requested: args.requested, newSession: Boolean(args.newSession), records: readSessionRecords(), tag: args.tag, now, mainSha,
        tasks: doc.tasks, branches, openPrs, prCi, prFacts, mergedHeads, landedEvidence, landedUnblocks, reports, register,
      });
      args.claim = who = choice.name;
      args.named = true;
      const line = renderSessionChoice(choice, args.requested);
      if (line) console.log(line);
    }
    const avoid = avoidSetOf(args.avoid);
    const provenance = { ...loadTrustedProvenance(tryGit), git: tryGit, routeId: args.provenance };
    // PICKER-claim-task (D-353 (2)): --task restricts the pick to that one task.
    // PICKER-never-idle (owner, Dec 13 2026: "no matter what no waiting"): a WAIT or NOTHING TO PICK becomes the CEO
    // review for a named session, with the hold it would have waited on attached (scripts/nextTaskStandIn.mjs).
    // PICKER-red-main-starvation (D-1231): fixMainMerges are the merged fix-main pull requests, so a fix landed while
    // main's CI re-runs is not handed out twice.
    const pick = neverIdle(
      pickNextTask({ provenance, tasks: doc.tasks, mainCi, branches, openPrs, mergedHeads, landedEvidence, landedUnblocks, prCi, prFacts, prBehind, reports, release, now, claimant: who, avoid, register, later, fixMainMerges, ...(args.task ? { only: args.task } : {}) }),
      { claimant: who, only: args.task, now },
    );
    if (args.provenance) pick.provenanceRoute = args.provenance;
    // D-085: every agent starts from the same picture — the priorities top down, green or not (in summary, D-358).
    const board = statusBoard({ tasks: doc.tasks, branches, openPrs, mergedHeads, landedEvidence, landedUnblocks, prCi, prFacts, prBehind, reports, now, register, later });
    // PICKER-auto-land (D-371): every claim first lands the green, in-sync task pull requests the board shows.
    if (args.claim && attempt === 1) await autoLandFrom({ doc, mainCi, openPrs, prCi, board, release, branches, prFacts });
    if (pick.kind === "ceo") pick.board = board;
    // D-358: the short board, so the assignment below survives an agent's output cap; --status prints the full one.
    else console.log(renderBoardSummary(board));
    const { local, mainBehind } = localState();
    const sync = localSyncIssues({ local, branches, claimant: who, mainBehind, tasks: doc.tasks });
    printSync(sync);
    const continuing = pick.kind === "continue" ? pick.work ?? pick.lock : null;
    // New work waits until your own work is on origin; your own claim waits until its commits are.
    if (CLAIMABLE.includes(pick.kind) && sync.blocking.length && (!continuing || sync.unpushed.includes(continuing))) {
      console.log("NEXT: SYNC FIRST\nYour own work is not on origin (the MUST PUSH lines above). Push it, then run this again. Nothing new was claimed.\n");
      process.exitCode = 3;
      return;
    }
    if (pick.kind === "ineligible") {
      console.log(renderIneligible(pick, who ?? "<your session name>"));
      process.exitCode = EXIT.ineligible;
      return;
    }
    if (!args.claim || !CLAIMABLE.includes(pick.kind)) {
      console.log(renderPick(pick, { who: who ?? "<your session name>", date, claimed: false, register, requestedTask: args.task }));
      process.exitCode = EXIT[pick.kind] ?? 0;
      return;
    }
    if (args.provenance) {
      const role = ({ build: "build", takeover: "build", green: "build", review: "review", fix: "fix", land: "land" })[pick.kind === "continue" ? pick.of : pick.kind];
      if (!role) fail("external provenance is unsupported for this picked stage");
      const route = routeIdentity(provenance.registry, args.provenance, who, pick.task.id, role);
      if (!route.ok) fail(route.reason);
    }
    // PICKER-bug-issue-claim-reread (D-324, D-409): the live QA closer closes issues after this run's
    // open-issue snapshot was read, and a closed issue gets no dispatch. Re-read the live issue now;
    // if it is no longer open eligible work, re-pick inside this bounded loop and push no claim for it.
    // An unreadable re-read fails closed: no claim marker is written.
    if (CLAIMABLE.includes(pick.kind) && pick.task?.bugIssue === true && Number.isSafeInteger(pick.task.issueNumber)) {
      let liveIssue;
      try {
        liveIssue = await github(doc.repo, `/issues/${pick.task.issueNumber}`);
      } catch (error) {
        if (error instanceof GithubRateLimitError) throw error;
        fail(`STOP: could not re-read issue #${pick.task.issueNumber} before claiming it (${error?.message ?? String(error)}); nothing was claimed; run again when GitHub answers`, 2);
      }
      if (!eligibleBugIssue(liveIssue)) {
        console.error(`next-task: issue #${pick.task.issueNumber} is no longer open ${pick.task.issueKind ?? "bug"} work (attempt ${attempt}); picking again`);
        continue;
      }
    }
    // D-324 / PICKER-claim-race-reread: a rival's claim on the picked task is a lost race, not a
    // snapshot dead end. Re-pick inside this bounded loop; churn on any other scoped ref keeps the
    // existing three-reread stop, so a task whose own heartbeat keeps moving still ends in STOP.
    // PICKER-claim-race-lock: the ref a pick writes is its task's branch, its work branch or its lock (the
    // architect lock for a resync/architect pick, the review lock for a review/fix), so a rival's claim on any
    // of those is the same lost race and re-picks instead of spending the three rereads on the same task.
    let claimed = false;
    try {
      claimed = claim(pick, who, branches, args.provenance ? `provenance ${args.provenance}` : undefined);
    } catch (error) {
      const written = [pick.task?.branch, pick.work, pick.lock].filter(Boolean);
      if (!(error instanceof RefSnapshotChanged) || !pick.task || !error.changed?.some(ref => written.includes(ref))) throw error;
      dropNamedRowAfterLostRace(`next-task: another agent claimed ${pick.task.id} first`, attempt);
      continue;
    }
    if (claimed) {
      console.log(renderPick(pick, { who, date, claimed: true, register }));
      console.log(`${renderResumeCommand(who)}\n`);
      // D-401: remember this session for the clone, so a replacement conversation's bare claim can continue it.
      saveSession({ model: modelOfSession(args.requested ?? who), name: who, at: new Date(now).toISOString() });
      return;
    }
    dropNamedRowAfterLostRace("next-task: another agent pushed first", attempt);
  }
  fail("six claims in a row were taken by other agents; run again in a minute");
}

// PROCESS-provenance-loader-bounds: run only when executed as the CLI, so the
// regression can import these real bindings without starting a picker run.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.stdout.on("error", error => {
    console.error(`next-task: stdout write failed: ${error.code ?? error.message}`);
    process.exitCode = 1;
  });
  main().catch(error => {
    if (error instanceof CliFailure || error instanceof GithubRateLimitError) {
      if (error instanceof GithubRateLimitError) console.log(`${error.message}\n`);
      process.exitCode = error.code ?? 2;
      return;
    }
    console.error(`next-task: ${error.stack ?? String(error)}`);
    process.exitCode = 1;
  }).finally(() => {
    // PICKER-single-flight: released on every exit path, so a crash cannot block the clone.
    // No clone lock is taken by the pick any more, so there is nothing to release here.
  });
}
