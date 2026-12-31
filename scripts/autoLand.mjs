/**
 * PICKER-auto-land (D-371, owner Nov 20 2026: "auto land"): green, in-sync task pull requests land on their own.
 *
 * The status board already decides what may land. A row is a candidate only when its state is `pr-green` and its
 * health is `green`: in sync with the register, not parked, every dependency done, no standing red or blocked
 * report, and green CI on the PR's tip. For each candidate the runner marks a draft ready, merges main into a branch
 * that is behind (a merge, never a rebase) and turns auto-merge on with a merge commit, so GitHub merges it once
 * every required check passes on the merge result. It runs with the session's own GitHub credentials: a merge made
 * with the Actions token would not trigger the deploy workflows.
 *
 * Pure parts take plain data; `runAutoLand` takes its I/O as functions so every path is testable.
 *
 * PICKER-auto-land-cloud (D-373 (4), D-376): where the session's proxy refuses GraphQL (HTTP 403, as in Claude Code
 * cloud sessions), marking ready and turning auto-merge on use the proxy's REST routes instead (`graphqlOrRest`,
 * `CLOUD_ROUTES`), always with a merge commit. While the live release is red, only a registered release fix and a
 * documentation-only pull request land (D-376, D-520 (5)).
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { documentationLanding, releaseFixTasks, releaseLandingHold } from "./nextTaskCore.mjs";
import { MERGE_TREE } from "./mergeTreeGate.mjs";

const PR_NUMBER = /\/pull\/([1-9][0-9]*)$/;
// PROCESS-decision-id-assign-at-land (D-1289): the assigner that runs on a branch before auto-merge arms.
const DECISION_ASSIGN = fileURLToPath(new URL("./decision-id-assign.mjs", import.meta.url));
const PENDING_DECISION_FILE = /^docs\/decisions\/D-PENDING(?:-[a-z0-9-]+)?\.md$/;

/** The pending decision placeholders among changed file paths (D-1275, D-1289). */
export function pendingDecisionFilesIn(paths) {
  const list = Array.isArray(paths) ? paths : String(paths ?? "").split(/\r?\n/);
  return list.map(path => String(path).trim()).filter(path => PENDING_DECISION_FILE.test(path));
}

function gitOutput(cwd) {
  return args => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024 }).trim();
}

/**
 * PROCESS-decision-id-assign-at-land (D-1289): if the candidate adds a docs/decisions/D-PENDING-*.md file, give it the
 * next free id above origin/main's register on the candidate branch, commit the rename and id rewrite, push, and return
 * { needed: true, ids, sha }. A candidate with no pending file is untouched ({ needed: false }). The branch is edited
 * in a temporary detached worktree, so the picker's checkout, other worktrees and main are never touched.
 */
export function assignPendingDecisionIdAtLand(candidate, { cwd = process.cwd(), git = gitOutput(cwd) } = {}) {
  const branch = candidate?.branch;
  if (!branch) return { needed: false };
  // Only a branch this clone tracks is a real candidate; a synthetic candidate in a unit test has no remote ref.
  try { git(["rev-parse", "--verify", `refs/remotes/origin/${branch}^{commit}`]); }
  catch { return { needed: false }; }
  const pendingFiles = (base, sha) => pendingDecisionFilesIn(git(["diff", "--diff-filter=A", "--name-only", base, sha, "--", "docs/decisions"]));
  let base = null;
  let pending = [];
  try {
    git(["cat-file", "-e", `${candidate.sha}^{commit}`]);
    base = git(["merge-base", "origin/main", candidate.sha]);
    pending = pendingFiles(base, candidate.sha);
  } catch { pending = []; }
  if (base !== null && !pending.length) return { needed: false };
  // A pending file (or a head not fetched yet): refresh main's register and the branch, then verify the head.
  try {
    git(["fetch", "--no-tags", "origin", "+refs/heads/main:refs/remotes/origin/main", `+refs/heads/${branch}:refs/remotes/origin/${branch}`]);
  } catch (error) {
    throw new Error(`could not fetch origin/main and ${branch}: ${error?.message ?? String(error)}`);
  }
  const tip = git(["rev-parse", "--verify", `refs/remotes/origin/${branch}^{commit}`]);
  if (tip !== candidate.sha) throw new Error("head moved since CI went green");
  base = git(["merge-base", "origin/main", tip]);
  pending = pendingFiles(base, tip);
  if (!pending.length) return { needed: false };
  const tempRoot = mkdtempSync(join(tmpdir(), "skipwait-land-"));
  const temp = join(tempRoot, "wt");
  try {
    git(["worktree", "add", "--detach", temp, tip]);
    const output = execFileSync(process.execPath, [DECISION_ASSIGN, "--base", "origin/main"], {
      cwd: temp, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 120_000, maxBuffer: 64 * 1024 * 1024,
    });
    const ids = [...new Set(String(output).match(/D-\d{3,}/g) ?? [])];
    if (!ids.length) throw new Error(`decision-id-assign assigned no id: ${String(output).trim()}`);
    const tempGit = gitOutput(temp);
    tempGit(["add", "--", "docs/decisions", "docs/DECISIONS.md"]);
    if (!tempGit(["status", "--porcelain"])) throw new Error("decision-id-assign changed no file");
    tempGit(["-c", "core.hooksPath=/dev/null", "commit", "-m", `Assign decision id ${ids.join(", ")} at landing`]);
    const sha = tempGit(["rev-parse", "HEAD"]);
    tempGit(["push", "origin", `HEAD:refs/heads/${branch}`]);
    return { needed: true, ids, sha, files: pending };
  } finally {
    try { git(["worktree", "remove", "--force", temp]); }
    catch { try { git(["worktree", "prune"]); } catch { /* best effort */ } }
    try { rmSync(tempRoot, { recursive: true, force: true }); } catch { /* best effort */ }
  }
}
/** PICKER-priority (D-509): a board row's level as a place in the landing order; a row without one comes after. */
const LEVELS = ["P0", "P1", "P2", "P3"];
const levelRank = level => (LEVELS.includes(level) ? LEVELS.indexOf(level) : LEVELS.length);

/** A draft says its holder is not finished; it lands only once the claim is free (D-085: 2 hours quiet). */
export const DRAFT_QUIET_HOURS = 2;

/**
 * D-542 (1)/(8): GitHub no longer requires a branch to be up to date before merging, so a green pull request that is
 * merely behind main merges as it is; updating it would only restart its CI and hold a runner. A pull request with a
 * real conflict is still reported (`conflict`) for its holder. Reversible in one line: set this back to true if the
 * "Require branches to be up to date before merging" rule ever returns.
 */
export const UPDATE_BEHIND_BRANCHES = false;

/** The pull-request number of a board row's PR URL, or null. */
export function prNumberOf(url) {
  const match = PR_NUMBER.exec(typeof url === "string" ? url : "");
  return match ? Number(match[1]) : null;
}

/** D-548: a body, closing note or report that records the carrier as superseded (a line starting `Superseded ...`). */
export function supersededText(text) {
  return typeof text === "string" && /^\s*Superseded\b/im.test(text);
}

/** The merged pull-request number a superseded note names (`Superseded: PR #2877 ...` / `Superseded by #2877`), or null. */
export function supersededByOf(text) {
  if (typeof text !== "string") return null;
  for (const line of text.split(/\r?\n/)) {
    if (!/^\s*Superseded\b/i.test(line)) continue;
    const hit = /#([1-9][0-9]*)/.exec(line);
    return hit ? Number(hit[1]) : null;
  }
  return null;
}

/** Why auto-land must never arm this pull request, or null. D-548: a superseded duplicate or a closed-and-reopened
 *  carrier is never a landing candidate, whatever its CI or report says. */
export function landBlockReason(facts) {
  if (!facts || typeof facts !== "object") return null;
  if (facts.superseded === true || supersededText(facts.body) || supersededText(facts.report)) return "superseded duplicate pull request";
  if (facts.reopened === true || facts.prState === "closed/reopened" || facts.state === "closed/reopened") return "pull request was closed and reopened";
  return null;
}

/** True when the board row's latest report (or a newer one) records Superseded. */
function reportSuperseded(row) {
  const report = row?.report;
  if (!report || typeof report !== "object") return false;
  return [report, ...(Array.isArray(report.newer) ? report.newer : [])].some(entry => supersededText(entry?.note));
}

/**
 * Board rows that may land now, with the branch and the CI-green head the board saw.
 * `rows` are statusBoard rows; `tasks` the task list; `prCi` maps a branch to its CI state ({ state, sha }).
 * `branches` (the loader's branch facts, optional): PICKER-empty-landing, a pull request whose branch carries no
 * file-changing commit beyond main (only picker markers and merges of main) never qualifies; PR #2418 landed that way.
 */
export function autoLandCandidates({ rows, tasks, prCi, release = null, branches = null, prFacts = null }) {
  const byId = new Map((tasks ?? []).map(task => [task.id, task]));
  // D-212/D-376: a red live release holds every landing except its registered fix. Unknown adds no hold.
  const hold = releaseLandingHold(release);
  const fixes = hold ? new Set(releaseFixTasks(tasks ?? [], hold)) : null;
  const out = [];
  for (const row of rows ?? []) {
    if (row?.state !== "pr-green" || row?.health !== "green") continue;
    const number = prNumberOf(row.pr);
    const task = byId.get(row.id);
    // D-520 (5): through a red live release, a pull request whose exact tip changes only documentation still lands.
    if (fixes && !fixes.has(row.id) && !documentationLanding({ work: task?.branch, branches, prFacts })) continue;
    if (!number || !task || task.status === "done" || task.status === "owner") continue;
    // D-548: PR facts (closed/reopened, superseded body or report) disqualify a carrier even while its CI is green.
    const fact = prFacts?.get?.(task.branch) ?? prFacts?.get?.(number) ?? null;
    if (landBlockReason(fact) || reportSuperseded(row)) continue;
    const ci = prCi?.get?.(task.branch);
    if (ci?.state !== "green" || !/^[0-9a-f]{40}$/.test(ci.sha ?? "")) continue;
    if (branches && branches.get(task.branch)?.work !== true) continue;
    // PICKER-empty-landing (issue #3164): a pull request whose own commits change no file is not built work. The
    // branch fact above needs commits beyond main; `noFileCommits` says the ones read change no file at all.
    if (branches && branches.get(task.branch)?.noFileCommits === true) continue;
    out.push({ rank: levelRank(row.priority), candidate: { id: row.id, number, branch: task.branch, sha: ci.sha, quietHours: Number.isFinite(row.quietHours) ? row.quietHours : null } });
  }
  // PICKER-priority (D-509): the highest level lands first; board order is kept inside a level and for rows with none.
  return out.map((entry, at) => ({ ...entry, at })).sort((a, b) => a.rank - b.rank || a.at - b.at).map(entry => entry.candidate);
}

/** Why auto-land must not run at all now, or null. */
export function autoLandHold({ mainCi, openPrs }) {
  if (openPrs === null || openPrs === undefined) return "pull requests unreadable";
  if (mainCi?.state !== "green") return `main CI is ${mainCi?.state ?? "unknown"} (D-082: nothing lands until main is green)`;
  return null;
}

/** One line for a red live release, or null: only its registered fix and documentation-only pull requests land (D-212, D-376, D-520 (5)). */
export function releaseHoldLine(release) {
  const hold = releaseLandingHold(release);
  return hold ? `live release ${hold.sha.slice(0, 8)} is red on light${hold.lights.length > 1 ? "s" : ""} ${hold.lights.join(", ")}; only a registered release fix or a documentation-only pull request lands (D-212, D-376, D-520 (5))` : null;
}

/** The proxy's REST routes for the two GraphQL-only steps (D-373 (4)); auto-merge always uses a merge commit. */
export const CLOUD_ROUTES = Object.freeze({
  ready: number => ({ method: "POST", path: `/pulls/${number}/ccr/ready_for_review`, body: {} }),
  autoMerge: number => ({ method: "PUT", path: `/pulls/${number}/ccr/auto_merge`, body: { merge_method: "merge" } }),
});

/**
 * Try the GraphQL step; when the proxy refuses GraphQL (an error whose `status` is 403), take the REST route once.
 * Any other GraphQL error is passed on unchanged, and a failed REST route says both what was refused and what failed.
 */
export function graphqlOrRest(graphql, rest) {
  return async (...args) => {
    try { return await graphql(...args); }
    catch (error) {
      if (error?.status !== 403) throw error;
      try { return await rest(...args); }
      catch (restError) { throw new Error(`GraphQL refused (403); REST route failed: ${restError instanceof Error ? restError.message : String(restError)}`); }
    }
  };
}

/**
 * Land each candidate. `io` supplies:
 *   readPull(number) -> { state, draft, merged, head: { ref, sha }, node_id, mergeable_state, auto_merge }
 *   markReady(nodeId, number), updateBranch(number, expectedSha), enableAutoMerge(nodeId, number), log(line)
 *   mergeTree(number, headSha) (optional) -> { verdict, reason } from scripts/mergeTreeGate.mjs: is the tree
 *     GitHub would build one a run tested? Without the hook the gate is skipped, which is the pre-gate behaviour.
 *   preparePendingDecision(candidate, pull) (optional; defaults to `assignPendingDecisionIdAtLand`)
 * Returns one result per candidate: { id, number, outcome, detail? }. A failure never stops the next candidate.
 * `updateBehind` (default UPDATE_BEHIND_BRANCHES) updates a branch that is behind main before queueing it.
 */
export async function runAutoLand(candidates, io, { updateBehind = UPDATE_BEHIND_BRANCHES } = {}) {
  const results = [];
  for (const c of candidates) {
    const result = { id: c.id, number: c.number };
    try {
      const candidateBlock = landBlockReason({ superseded: c.superseded, reopened: c.reopened, report: c.report });
      if (candidateBlock) { results.push({ ...result, outcome: "skipped", detail: candidateBlock }); continue; }
      const pr = await io.readPull(c.number);
      // D-548: never arm auto-merge on a superseded or closed-and-reopened pull request, even if it read as a candidate.
      const prBlock = landBlockReason(pr);
      if (prBlock) { results.push({ ...result, outcome: "skipped", detail: prBlock }); continue; }
      if (pr.state !== "open" || pr.merged) { results.push({ ...result, outcome: "skipped", detail: "not open" }); continue; }
      if (pr.head?.ref !== c.branch) { results.push({ ...result, outcome: "skipped", detail: "head branch is not the task branch" }); continue; }
      if (pr.head?.sha !== c.sha) { results.push({ ...result, outcome: "skipped", detail: "head moved since CI went green" }); continue; }
      if (pr.mergeable_state === "dirty") { results.push({ ...result, outcome: "conflict", detail: "merge conflict with main; the holder merges main" }); continue; }
      if (pr.draft && !(Number.isFinite(c.quietHours) && c.quietHours >= DRAFT_QUIET_HOURS)) {
        results.push({ ...result, outcome: "skipped", detail: `draft and its holder was active under ${DRAFT_QUIET_HOURS} h ago` }); continue;
      }
      const steps = [];
      // PROCESS-decision-id-assign-at-land (D-1289): assign a pending decision file's id on the branch and push
      // before auto-merge arms; a candidate with no pending file is untouched.
      const prepared = typeof io.preparePendingDecision === "function" ? await io.preparePendingDecision(c, pr) : assignPendingDecisionIdAtLand(c);
      const assigned = prepared?.needed === true;
      if (assigned) {
        const ids = Array.isArray(prepared.ids) ? prepared.ids.filter(id => typeof id === "string" && id) : [];
        if (!ids.length) throw new Error("pending decision assignment returned no decision id");
        steps.push(`decision id ${ids.join(", ")} assigned`);
      }
      const headChanged = assigned && Boolean(prepared.sha) && prepared.sha !== c.sha;
      if (pr.draft) { await io.markReady(pr.node_id, c.number); steps.push("ready"); }
      if (updateBehind && pr.mergeable_state === "behind" && !headChanged) { await io.updateBranch(c.number, c.sha); steps.push("updated with main"); }
      // Tree identity at merge time (docs/DEPLOY.md, "Rebase immediately before merging"): GitHub builds the merge
      // commit's tree when it merges, so a base that moved since the run that went green leaves a tree no run tested.
      // It is recorded on every cycle, and it is a hard gate on the one path that merges immediately (mergeNow below),
      // because that path is where we choose the tree. Arming auto-merge is left alone: GitHub waits for checks on the
      // merge ref there, and forcing a branch update on a stale tree is the up-to-date rule D-542 turned off - a policy
      // question, not a mechanical one, so this records the fact instead of changing the rule.
      const tree = typeof io.mergeTree === "function" ? await io.mergeTree(c.number, c.sha) : null;
      const treeNote = tree && tree.verdict !== MERGE_TREE.TESTED ? `merge tree ${tree.verdict}: ${tree.reason}` : null;
      if (!pr.auto_merge) {
        try { await io.enableAutoMerge(pr.node_id, c.number); steps.push("auto-merge on"); }
        catch (error) {
          // BUG-3150: GitHub computes mergeability lazily, so the first read after main moves can say "unknown"
          // while auto-merge then answers 422 for a PR that is already clean. Read once more before deciding.
          let current = pr;
          if (pr.mergeable_state === "unknown") {
            try {
              const reread = await io.readPull(c.number);
              if (reread?.state === "open" && !reread.merged && reread.head?.ref === c.branch && reread.head?.sha === c.sha) current = reread;
            } catch { /* keep the first read's "unknown": the original error below stands */ }
          }
          // Where GraphQL is unavailable, a non-draft PR already clean against main merges now over REST, same checks.
          // After a pending-decision commit was pushed, the new head has no CI yet: let auto-merge wait for it.
          if (headChanged || current.draft || current.mergeable_state !== "clean" || !io.mergeNow) throw error;
          if (tree && tree.verdict !== MERGE_TREE.TESTED) throw new Error(`merge tree is ${tree.verdict}: ${tree.reason}`);
          await io.mergeNow(c.number, c.sha); steps.push("merged");
        }
      }
      if (treeNote) steps.push(treeNote);
      results.push({ ...result, outcome: steps.length ? "queued" : "already-queued", ...(steps.length ? { detail: steps.join(", ") } : {}) });
    } catch (error) {
      results.push({ ...result, outcome: "error", detail: error instanceof Error ? error.message : String(error) });
    }
  }
  for (const r of results) io.log?.(`auto-land: ${r.id} #${r.number} ${r.outcome}${r.detail ? ` (${r.detail})` : ""}`);
  return results;
}
