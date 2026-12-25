#!/usr/bin/env node
// P1-deploy-green-gate (#748): no production migration or deployment starts until the CI
// workflow has passed on the exact commit being released. On Oct 27 main 2dcea864 applied
// migrations and deployed Web and API while its CI failed, because the deploy workflows
// never waited for CI.
//
//   node scripts/require-green-release.mjs --target api|web           # wait for CI, then pass or refuse
//   node scripts/require-green-release.mjs --target api|web --once    # re-check right before a production step (never waits for CI)
//   node scripts/require-green-release.mjs --target api --recovery    # rollback.yml: a deliberate older target
//
// It passes only when all of these hold, and refuses (exit 1) on anything else: a red,
// cancelled, skipped, missing or still-running check, a GitHub error, or a timeout.
//   - The workflow runs for a push to main or a manual dispatch of main (GITHUB_REF).
//   - The commit to judge (RELEASE_TARGET_SHA when it is a full 40-hex SHA, else
//     GITHUB_SHA; --recovery uses RECOVERY_COMMIT) is on main.
//   - Every CI run of that commit on main (push or workflow_dispatch; a pull_request run
//     tests a merge ref, not this commit) is completed and succeeded in its newest attempt,
//     and in each one the jobs "typecheck", "unit + component + route tests" and
//     "production build" succeeded on this commit. An older green run never hides a newer
//     red one: a failed run must itself be re-run green. A commit whose runs were all cancelled or
//     skipped may still release on a green CI run of a different commit on main carrying the identical
//     tree sha - the same bytes, actually tested - and the pass names that run and that commit.
//   - Production does not already run a newer commit (a stale rerun would roll it back):
//     refs/tags/api-runtime for the API, the live site's git-commit tag for the Web (the newest
//     successful Pages runs only when the site cannot be read).
// There is no switch that skips it. A commit that skipped CI ([skip ci]) gets a CI run by
// dispatching the CI workflow on main; the gate waits for it.
//
// --once never waits for CI: anything but green refuses at once. A GitHub API error (including a
// malformed response) is the one thing it retries, like the waiting gate does: at most 5 attempts in a
// row, RELEASE_GATE_INTERVAL_SECONDS apart (about 2 minutes at the default), then it refuses.
//
// --recovery (#751) is the one deliberate exception to the last rule, for rollback.yml run from
// main: production may move back to an older commit, chosen on purpose. Everything else holds:
// the request names the API, gives the full target SHA twice (RECOVERY_COMMIT, RECOVERY_CONFIRM)
// and a reason (RECOVERY_REASON); the target is on main with its own main CI green as above;
// and its schema contract (SCHEMA_CONTRACT) is byte-identical to the workflow's main commit, the
// one case where the older code is known to fit the live schema. Anything else is refused. The
// workflow SHA (GITHUB_SHA) and the target SHA stay distinct, and the actor, both SHAs and the
// reason go to the run summary.
//
// Environment (GitHub Actions sets the first five): GITHUB_SHA, GITHUB_REF, GITHUB_EVENT_NAME,
// GITHUB_REPOSITORY, GITHUB_RUN_ID, GITHUB_TOKEN, GITHUB_API_URL; optional
// RELEASE_TARGET_SHA (the resolved API deploy target; when it is a full 40-hex SHA the
// gate judges it instead of GITHUB_SHA),
// RELEASE_GATE_TIMEOUT_MINUTES (45), RELEASE_GATE_APPEAR_MINUTES (10),
// RELEASE_GATE_INTERVAL_SECONDS (30). Smaller values only make it refuse sooner.
// It needs no packages, so it runs before `pnpm install`; responses are checked by hand.
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const RELEASE_BRANCH = "main";
export const CI_WORKFLOW = ".github/workflows/ci.yml";
export const UNIT_AGGREGATE = "unit + component + route tests";
export const REQUIRED_JOBS = Object.freeze(["typecheck", UNIT_AGGREGATE, "production build"]);
// CI-journeys-executed (owner, 23 Dec 2026): a required job that can conclude success without running is not
// evidence. Three times tonight a tip was called green while the journey lane had executed nothing: a docs-only
// diff sends the e2e shards down the "Docs-only change exits green" path, every step from "Does this change
// reach a journey?" to "Journeys" is skipped, and the job still reports success. On 586a30bb0 that hid two e2e
// files that could not even load (they read a migration the same day's revert had deleted). The shard's own
// "Journeys" step is the one place that says tests ran, so the gate reads it.
const JOURNEY_SHARD = /^e2e journeys \(shard \d+\/\d+\)$/;
const JOURNEY_JOB = "e2e journeys";
const JOURNEY_STEP = "Journeys";
// GATE-unit-ran (23 Dec 2026): the unit lane has the same hole the journey lane had. On a docs-only merge
// commit the classifier lightens the shard, so "Vitest" is skipped, the shard still concludes success, and
// the required "unit + component + route tests" aggregate reports green in three seconds. The gate read that
// as a tested commit. The step is the only place the difference is visible.
const UNIT_SHARD = /^unit tests \(shard \d+\/\d+\)$/;
const UNIT_STEP = "Vitest";
// Paths the CI classifier itself treats as documentation (scripts/classifyCiChange.mjs, CI-docs-light). Used
// only to justify carrying an ancestor's suite evidence forward, never to skip anything here.
const DOCS_ONLY_PATH = /^(docs\/.*|.*\.md)$/;
const RELEASE_EVENTS = new Set(["push", "workflow_dispatch"]);
// The triggers a deploy may start from. workflow_run is separate from RELEASE_EVENTS on purpose: the latter
// decides which CI runs count as evidence about a commit, and a workflow_run is never one of those.
const DEPLOY_EVENTS = new Set(["push", "workflow_dispatch", "workflow_run"]);
const TARGETS = new Set(["api", "web"]);
const FULL_SHA = /^[0-9a-f]{40}$/;
const MAX_API_ERRORS = 5;
const MAX_REASON = 500;
// What the API's code assumes about the database: migrations, the Drizzle schema and the boot-time reconcile.
export const SCHEMA_CONTRACT = Object.freeze(["drizzle/deploy", "drizzle/schema.ts", "server/schemaReconcile.ts"]);

/** Why this workflow run may not release at all, or null. */
export function contextProblem({ sha, ref, event, target, recovery = false }) {
  if (!TARGETS.has(target)) return `unknown target "${target}" (use --target api or --target web)`;
  if (!FULL_SHA.test(sha ?? "")) return `no full commit SHA to release (got "${sha ?? ""}")`;
  if (recovery && event !== "workflow_dispatch") return `a recovery runs only from a manual dispatch of ${RELEASE_BRANCH}, never from a ${event} run`;
  // DEPLOY-on-ci-completion (20 Dec 2026): a run started by CI completing on main is the strongest form of
  // this gate's own condition - the trigger only fires once that commit's CI has concluded success, and
  // resolve-target refuses a CI run that did not. It used to be refused outright, which is why every deploy
  // run from the new trigger failed while the old push trigger was already gone.
  if (!DEPLOY_EVENTS.has(event)) return `a ${event} run never releases; only a push to ${RELEASE_BRANCH}, a manual dispatch of ${RELEASE_BRANCH} or CI completing on ${RELEASE_BRANCH} does`;
  if (ref !== `refs/heads/${RELEASE_BRANCH}`) return `releases run from ${RELEASE_BRANCH} only; this run is on ${ref}`;
  return null;
}

/** Why a manual recovery request is not a deliberate, well-formed one, or null. */
export function recoveryProblem({ system, commit, confirm, reason }) {
  if (system !== "api") return `only the API has a recovery job (got "${system ?? ""}"); to redeploy the Web, dispatch Deploy Web on ${RELEASE_BRANCH}`;
  if (!FULL_SHA.test(commit ?? "")) return "the recovery commit must be a full 40-character lowercase SHA from main";
  if (confirm !== commit) return "the confirmation does not repeat the recovery commit exactly";
  const why = String(reason ?? "").trim();
  if (!why) return "a recovery needs a reason";
  if (why.length > MAX_REASON) return `the reason is longer than ${MAX_REASON} characters`;
  return null;
}

/** The CI runs that tested exactly this commit as main. */
export function releaseRuns(sha, runs) {
  return runs.filter(r => r.head_sha === sha && r.path === CI_WORKFLOW && r.head_branch === RELEASE_BRANCH && RELEASE_EVENTS.has(r.event));
}

const runName = r => `CI run ${r.id} (attempt ${r.run_attempt}, ${r.event})`;

// A cancelled or skipped run reached no verdict about the commit. On main, cancel-in-progress supersedes CI
// runs constantly (commit 2880bd2c's only CI run was cancelled by the next push at 23:47 on 20 Dec 2026),
// and treating that as red refused a deploy for a reason that had nothing to do with the commit's code.
// A run that reached a real conclusion still decides, and the newest real conclusion still wins: an older
// green never hides a newer red.
const NO_VERDICT = new Set(["cancelled", "skipped"]);
// How many green CI runs on main the same-tree search looks at, newest first, before refusing. Bounded
// because each candidate costs one commit read and a gate that walks all of main is a gate that hangs.
const SAME_TREE_CANDIDATES = 10;
// How many green main runs the ancestor-suite search looks at before refusing. Raised from ten to twenty-five on
// 24 Dec 2026 (owner decision): a night of consecutive docs-classified merges pushed the nearest commit that had
// actually run the suites outside ten, so every deploy in that stretch was refused even though a qualifying
// ancestor existed a little further back. The window is how far back the search looks, never what it accepts - the
// ancestor must still have run both lanes with only documentation changed since.
const ANCESTOR_CANDIDATES = 25;

/**
 * Why the journey lane is not evidence for this commit, or null when it actually ran. A job's conclusion is
 * not enough: the e2e shards conclude success on a docs-only diff with every step skipped, and that is the
 * shape that called three tips green tonight while the journeys had executed nothing.
 */
export function journeyProblem(jobs, sha, label) {
  const shards = jobs.filter(j => JOURNEY_SHARD.test(j.name));
  const candidates = shards.length ? shards : jobs.filter(j => j.name === JOURNEY_JOB);
  if (!candidates.length) {
    const found = [...new Set(jobs.map(j => j.name))].sort().join(", ");
    return { state: "red", reason: `${label} has no "${JOURNEY_JOB}" job, so nothing proves the journeys ran on ${sha}; found: ${found}` };
  }
  for (const job of candidates) {
    if (job.status !== "completed") return { state: "pending", reason: `"${job.name}" in ${label} is ${job.status}` };
    if (job.conclusion !== "success" || job.head_sha !== sha) return { state: "red", reason: `"${job.name}" in ${label} ${job.head_sha !== sha ? `ran on ${job.head_sha}` : `concluded ${job.conclusion ?? "without a result"}`}` };
    const step = job.steps.find(s => s.name === JOURNEY_STEP);
    if (!step) return { state: "red", reason: `"${job.name}" in ${label} has no "${JOURNEY_STEP}" step, so nothing proves the journeys ran on ${sha}` };
    if (step.status !== "completed") return { state: "pending", reason: `the "${JOURNEY_STEP}" step of "${job.name}" in ${label} is ${step.status}` };
    if (step.conclusion !== "success") return { state: "red", reason: `"${job.name}" in ${label} concluded success but its "${JOURNEY_STEP}" step was ${step.conclusion ?? "without a result"}, so no journey test ran on ${sha}; a green run that executed nothing is not evidence` };
  }
  return null;
}

/**
 * Why the unit lane is not evidence for this commit, or null when it actually ran. `unmeasured` (not red) when
 * the classifier lightened the commit: a docs-only merge is allowed to skip the suite, but it must not be
 * reported as a tested commit - the caller has to name the commit where the suite did run.
 */
export function unitProblem(jobs, sha, label) {
  const shards = jobs.filter(j => UNIT_SHARD.test(j.name));
  if (!shards.length) {
    const found = [...new Set(jobs.map(j => j.name))].sort().join(", ");
    return { state: "red", reason: `${label} has no "unit tests (shard n/m)" job, so nothing proves the unit suite ran on ${sha}; found: ${found}` };
  }
  for (const job of shards) {
    if (job.status !== "completed") return { state: "pending", reason: `"${job.name}" in ${label} is ${job.status}` };
    if (job.conclusion !== "success" || job.head_sha !== sha) return { state: "red", reason: `"${job.name}" in ${label} ${job.head_sha !== sha ? `ran on ${job.head_sha}` : `concluded ${job.conclusion ?? "without a result"}`}` };
    const step = job.steps.find(s => s.name === UNIT_STEP);
    if (!step) return { state: "red", reason: `"${job.name}" in ${label} has no "${UNIT_STEP}" step, so nothing proves the unit suite ran on ${sha}` };
    if (step.status !== "completed") return { state: "pending", reason: `the "${UNIT_STEP}" step of "${job.name}" in ${label} is ${step.status}` };
    if (step.conclusion === "skipped") return { state: "unmeasured", reason: `"${job.name}" in ${label} concluded success but its "${UNIT_STEP}" step was skipped: the classifier lightened this commit, so the unit suite did not run on ${sha}` };
    if (step.conclusion !== "success") return { state: "red", reason: `"${job.name}" in ${label} concluded success but its "${UNIT_STEP}" step was ${step.conclusion ?? "without a result"}, so no unit test ran on ${sha}; a green run that executed nothing is not evidence` };
  }
  return null;
}

/** green, red, pending (wait) or missing (wait for a run to appear), with the reason. */
export function ciVerdict({ sha, runs, jobsByRun }) {
  const own = releaseRuns(sha, runs);
  if (!own.length) return { state: "missing", reason: `no CI run of ${sha} on ${RELEASE_BRANCH} yet` };
  const running = own.find(r => r.status !== "completed");
  if (running) return { state: "pending", reason: `${runName(running)} is ${running.status}` };
  const decided = own.filter(r => !NO_VERDICT.has(r.conclusion ?? ""));
  if (!decided.length) {
    return { state: "red", untested: true, reason: `every CI run of ${sha} was cancelled or skipped (${own.map(runName).join(", ")}), so nothing ever tested this commit; dispatch the CI workflow on ${RELEASE_BRANCH} for ${sha}, then re-run this workflow` };
  }
  // Newest by run id, never by array order: GitHub returns runs newest first, but the gate must not depend
  // on that ordering to keep "an older green never hides a newer red" true.
  const latest = decided.reduce((newest, r) => (r.id > newest.id ? r : newest));
  if (latest.conclusion !== "success") return { state: "red", reason: `${runName(latest)} concluded ${latest.conclusion ?? "without a result"}; re-run that run until it passes` };
  {
    const r = latest;
    const jobs = jobsByRun.get(r.id);
    if (!jobs) return { state: "pending", reason: `the jobs of ${runName(r)} are not read yet` };
    for (const name of REQUIRED_JOBS) {
      const named = jobs.filter(j => j.name === name);
      // A name that is absent is a mismatch between what this gate requires and what the workflow produces,
      // not a wait: the job will never appear on a run that has already completed. Refuse at once and print
      // both lists, because the fix is a rename on one side or the other and nobody should have to guess
      // which. (On 20 Dec 2026 the workflow's jobs were renamed and re-sharded repeatedly in one night.)
      if (!named.length) {
        const found = [...new Set(jobs.map(j => j.name))].sort().join(", ");
        return { state: "red", reason: `${runName(r)} has no "${name}" job, and a completed run never gains one; required: ${REQUIRED_JOBS.join(", ")}; found: ${found}` };
      }
      const open = named.find(j => j.status !== "completed");
      if (open) return { state: "pending", reason: `"${name}" in ${runName(r)} is ${open.status}` };
      const bad = named.find(j => j.conclusion !== "success" || j.head_sha !== sha);
      // GATE-unit-ran: with the CI change, a lightened commit's aggregate is skipped rather than green. That
      // is not a failure and not a pass: the caller has to find the commit where the suite ran.
      if (bad && bad.conclusion === "skipped" && name === UNIT_AGGREGATE) return { state: "unmeasured", reason: `"${name}" in ${runName(r)} was skipped: the classifier lightened ${sha}, so the unit suite did not run on it` };
      if (bad) return { state: "red", reason: `"${name}" in ${runName(r)} ${bad.head_sha !== sha ? `ran on ${bad.head_sha}` : `concluded ${bad.conclusion ?? "without a result"}`}` };
    }
    const unit = unitProblem(jobs, sha, runName(r));
    if (unit) return unit;
    const journey = journeyProblem(jobs, sha, runName(r));
    if (journey) return journey;
  }
  const skippedRuns = own.length - decided.length;
  return { state: "green", reason: `${runName(latest)}: ${REQUIRED_JOBS.join(", ")} succeeded on ${sha}${skippedRuns ? ` (${skippedRuns} cancelled or skipped CI run${skippedRuns === 1 ? "" : "s"} of this commit reached no verdict and did not count)` : ""}` };
}

/**
 * The substitute evidence for a commit whose own CI never reached a verdict: a green CI run of a *different*
 * commit on main whose tree is byte-identical to this one. Exact tree sha equality only - not a merge base,
 * not a subset, not an equivalent diff - because the same tree is the same bytes and that is the only thing
 * that makes the substitution honest.
 *
 * It never decides anything on its own. The caller asks only after ciVerdict has reported that the target's
 * own runs all reached no verdict, so a red, failed, missing or still-running run refuses or waits exactly as
 * before. The pass names the run id and the tested commit, so the deploy log says which commit's tests the
 * release is standing on.
 */
export async function sameTreeVerdict({ gh, sha, jobsByRun }) {
  const target = await gh.commitTree(sha);
  if (!target) return null;
  const green = (await gh.greenMainRuns(SAME_TREE_CANDIDATES))
    .filter(r => r.status === "completed" && r.conclusion === "success" && r.head_sha !== sha && r.path === CI_WORKFLOW && r.head_branch === RELEASE_BRANCH)
    .sort((a, b) => b.id - a.id)
    .slice(0, SAME_TREE_CANDIDATES);
  for (const r of green) {
    if ((await gh.commitTree(r.head_sha)) !== target) continue;
    const jobs = jobsByRun.get(r.id) ?? (await gh.ciJobs(r.id));
    const tested = REQUIRED_JOBS.every(name => {
      const named = jobs.filter(j => j.name === name);
      return named.length > 0 && named.every(j => j.status === "completed" && j.conclusion === "success" && j.head_sha === r.head_sha);
    });
    if (!tested) continue;
    // The substitute run has to have executed the journeys too: the same bytes are only evidence if the run
    // that tested them actually ran the tests.
    if (journeyProblem(jobs, r.head_sha, runName(r))) continue;
    return { state: "green", sameTree: true, reason: `no CI run of ${sha} reached a verdict, but its tree ${target} is byte-identical to ${r.head_sha}, which ${runName(r)} tested green (${REQUIRED_JOBS.join(", ")} on ${r.head_sha}); releasing ${sha} on that run's evidence` };
  }
  return null;
}

/**
 * The commit whose CI actually executed the suites, when the target's own CI did not. A docs-only merge commit
 * is allowed to skip the suite; what it may not do is ship on a green that ran nothing. The gate walks the green
 * main runs newest first and accepts one only when
 *   (1) its commit is an ancestor of the target,
 *   (2) its own run executed both the unit suite and the journeys,
 *   (3) every path changed between that commit and the target is documentation - the same allow-list the CI
 *       classifier uses to lighten a commit - so the code that ships is the code that run tested.
 * The pass names that commit and that run, so the deploy log says which commit's tests the release stands on.
 */
export async function ancestorSuiteEvidence({ gh, sha, jobsByRun }) {
  const green = (await gh.greenMainRuns(ANCESTOR_CANDIDATES))
    .filter(r => r.status === "completed" && r.conclusion === "success" && r.head_sha !== sha && r.path === CI_WORKFLOW && r.head_branch === RELEASE_BRANCH)
    .sort((a, b) => b.id - a.id)
    .slice(0, ANCESTOR_CANDIDATES);
  // GATE-ancestor-diagnostics (owner, 24 Dec 2026): a refusal that only says "none of the last 25 qualifies"
  // reads like a broken search when the real cause is a code commit whose CI is still queued. Keep the nearest
  // ancestor that did run the suites, and what stands between it and the target, so the refusal can name them.
  let nearest = null;
  for (const r of green) {
    if (!descends(await compare(gh, r.head_sha, sha))) continue;
    const jobs = jobsByRun.get(r.id) ?? (await gh.ciJobs(r.id));
    const tested = REQUIRED_JOBS.every(name => {
      const named = jobs.filter(j => j.name === name);
      return named.length > 0 && named.every(j => j.status === "completed" && j.conclusion === "success" && j.head_sha === r.head_sha);
    });
    if (!tested) continue;
    if (unitProblem(jobs, r.head_sha, runName(r))) continue;
    if (journeyProblem(jobs, r.head_sha, runName(r))) continue;
    const files = await gh.compareFiles(r.head_sha, sha);
    // The compare API caps its file list; a truncated read cannot prove the rest is documentation.
    if (!files.length || files.length >= 300) {
      if (nearest === null) nearest = { run: r, files, truncated: true, nonDocs: [] };
      continue;
    }
    const nonDocs = files.filter(f => !DOCS_ONLY_PATH.test(f));
    if (nonDocs.length) {
      if (nearest === null) nearest = { run: r, files, truncated: false, nonDocs };
      continue;
    }
    return { state: "green", ancestor: r.head_sha, reason: `the release stands on ${r.head_sha} (${runName(r)}), where the unit suite and the journeys actually ran; all ${files.length} path${files.length === 1 ? "" : "s"} changed between it and ${sha} are documentation, so the code that ships is the code that run tested` };
  }
  if (nearest === null) return { state: "none", detail: null };
  return { state: "none", detail: await ancestorBlocker({ gh, sha, nearest }) };
}

/**
 * What stands between the nearest suite-running ancestor and the target, in one sentence: the path that is not
 * documentation and the commit that last touched it, with the state of that commit's own CI run. A refusal has to
 * read as "waiting on run 22751 for 674f02597", not as a search that came up empty.
 */
async function ancestorBlocker({ gh, sha, nearest }) {
  const ancestor = nearest.run.head_sha;
  const label = `${ancestor} (${runName(nearest.run)})`;
  if (nearest.truncated) {
    return `the nearest ancestor that ran the suites is ${label}, and the compare from it to ${sha} returned ${nearest.files.length} paths, at the API's cap, so it cannot prove the rest is documentation`;
  }
  const path = nearest.nonDocs[0];
  const more = nearest.nonDocs.length === 1 ? "" : ` and ${nearest.nonDocs.length - 1} more non-documentation path${nearest.nonDocs.length === 2 ? "" : "s"}`;
  let carrier = "";
  try {
    // What blocks a release is not the branch commit that touched the path, which only ever had a pull-request run:
    // it is the newest main run that has not passed. Naming that run turns the refusal into "waiting on run 22751
    // for 674f02597" instead of a search that came up empty (owner, 24 Dec 2026).
    const pending = (await gh.recentMainRuns(10)).sort((a, b) => b.id - a.id).find(r => r.status !== "completed" || r.conclusion !== "success");
    if (pending) carrier = `; the newest main CI run that has not passed is ${pending.id} for ${pending.head_sha} (${pending.status}${pending.conclusion ? `/${pending.conclusion}` : ""}), so ${RELEASE_BRANCH} has no suite evidence at or after ${path} yet`;
  } catch {
    // Diagnostics only: a failed read here must not change the verdict, which is already a refusal.
    carrier = "";
  }
  return `the nearest ancestor that ran the suites is ${label}, and ${nearest.nonDocs.length} non-documentation path${nearest.nonDocs.length === 1 ? "" : "s"} changed since, starting with ${path}${more}${carrier}`;
}

// GitHub's compare base...head, exactly as GitHub reports it: a known status and whole, non-negative
// counts that agree with it. Anything else is an API error (retried, then refused), never a coerced
// count: Number() turned a missing behind_by into NaN, which read as "not newer" and let a stale release pass.
const COMPARE_COUNTS = { identical: (a, b) => a === 0 && b === 0, ahead: (a, b) => a > 0 && b === 0, behind: (a, b) => a === 0 && b > 0, diverged: (a, b) => a > 0 && b > 0 };
const shown = v => (v === undefined ? "missing" : typeof v === "number" ? String(v) : JSON.stringify(v));
const count = (v, what) => (Number.isSafeInteger(v) && v >= 0 ? v : bad(`${what} ${shown(v)}`));
export function parseCompare(c) {
  if (c === null || typeof c !== "object" || Array.isArray(c)) return bad("compare body");
  const status = text(c.status, "compare status");
  if (!Object.hasOwn(COMPARE_COUNTS, status)) return bad(`compare status ${shown(status)}`);
  const ahead_by = count(c.ahead_by, "compare ahead_by");
  const behind_by = count(c.behind_by, "compare behind_by");
  if (!COMPARE_COUNTS[status](ahead_by, behind_by)) return bad(`compare ${status} with ahead_by ${ahead_by} and behind_by ${behind_by}`);
  return { status, ahead_by, behind_by };
}
// Every compare the gate decides on goes through the parser, whichever client supplied it.
const compare = async (gh, base, head) => parseCompare(await gh.compare(base, head));
// "ahead" with nothing behind means head strictly descends from base.
const descends = c => c.status === "ahead" && c.behind_by === 0;

// The live site's own build marker: the commit the Web actually serves.
const LIVE_SITE = process.env.LIVE_SITE_URL || "https://skipwait.me";
export async function readLiveWebMarker(attempts = 3, delayMs = 1_000) {
  // REL-web-marker-retry (23 Dec 2026): a single read is not a measurement. The 05:09Z Deploy Web
  // re-check could not read the site once, fell through to the run list and refused a legitimate
  // target as superseded while the site was serving an older commit. Three attempts, short backoff.
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      const res = await fetch(`${LIVE_SITE}/`, { headers: { "cache-control": "no-cache" }, signal: AbortSignal.timeout(20_000) });
      if (res.ok) {
        const m = /name="git-commit" content="([0-9a-f]{40})"/.exec(await res.text());
        if (m) return m[1];
      }
    } catch {
      // A transport failure is retried like a non-200; only a spent attempt count is a null read.
    }
    if (attempt + 1 < attempts) await new Promise(resolve => setTimeout(resolve, delayMs * (attempt + 1)));
  }
  return null;
}

/** Production already runs a commit newer than sha: the reason, or null. */
async function supersededBy({ gh, sha, target, runId }) {
  if (target === "api") {
    const marker = await gh.apiRuntimeMarker();
    if (!marker || marker === sha) return null;
    return descends(await compare(gh, sha, marker)) ? { kind: "superseded", reason: `the API already runs ${marker} (refs/tags/api-runtime), which is newer than ${sha}` } : null;
  }
  // REL-web-live-marker (23 Dec 2026): a Pages run deploys the commit the live API served when it started
  // (REL-web-follows-api), not its own head_sha, so the run list answers a different question than "what
  // does production serve". Run 51221598425 has head_sha b3788409 and published 3bc8ea1c0 (its log:
  // "Published the preview-tested output for 3bc8ea1c0... to production", then "SYNC OK: live site carries
  // 3bc8ea1c0"). Comparing the target with that head_sha refused every web deploy from 07:16 to 07:50 on
  // 23 Dec 2026 while production stayed on 3bc8ea1c0, and the Web fell 49 commits behind main. Read what
  // the site serves; the run list stays the fallback for a site that cannot be read.
  const live = await (gh.liveWebMarker ? gh.liveWebMarker() : readLiveWebMarker()).catch(() => null);
  if (live) {
    if (live === sha) return null;
    return descends(await compare(gh, sha, live)) ? { kind: "superseded", reason: `the Web already serves ${live} (measured: the live site's git-commit tag), which is newer than ${sha}` } : null;
  }
  const deployed = (await gh.pagesRuns())
    .filter(r => r.conclusion === "success" && r.head_branch === RELEASE_BRANCH && String(r.id) !== String(runId) && r.head_sha !== sha)
    .map(r => r.head_sha);
  // The run list answers "which commit did the run carry", not "what does the site serve": a Pages run
  // deploys the live API's commit (REL-web-follows-api), so this fallback is a guess and says so. It is
  // reached only when the site could not be read at all, and it must never read as a fact about production.
  for (const other of [...new Set(deployed)].slice(0, 10)) {
    if (descends(await compare(gh, sha, other))) return { kind: "unmeasured", reason: `the live site's git-commit tag could not be read after three attempts; the fallback is the last successful Pages run, which ran from ${other} and is newer than ${sha}. That is a run's commit, not what production serves` };
  }
  return null;
}

/** The SCHEMA_CONTRACT paths whose content differs between two commits (a missing path counts). */
async function schemaDrift(gh, a, b) {
  const files = (p, c) => (c === null ? [] : c.kind === "file" ? [[p, c.sha]] : c.entries.map(e => [`${p}/${e.name}`, e.sha]));
  const drift = [];
  for (const p of SCHEMA_CONTRACT) {
    const [left, right] = [new Map(files(p, await gh.contents(p, a))), new Map(files(p, await gh.contents(p, b)))];
    for (const name of new Set([...left.keys(), ...right.keys()])) if (left.get(name) !== right.get(name)) drift.push(name);
  }
  return drift.sort();
}

/** One look at GitHub: green only when the commit is on main, CI passed on it and nothing newer is live (or, for a recovery, its schema contract is main's). */
export async function evaluateRelease({ gh, sha, target, runId, recovery = false, workflowSha = "" }) {
  const line = await compare(gh, sha, RELEASE_BRANCH);
  if (!(line.status === "identical" || descends(line))) return { state: "red", reason: `${sha} is not on ${RELEASE_BRANCH} (compare: ${line.status})` };
  const runs = await gh.ciRuns(sha);
  const jobsByRun = new Map();
  for (const r of releaseRuns(sha, runs)) if (r.status === "completed" && r.conclusion === "success") jobsByRun.set(r.id, await gh.ciJobs(r.id));
  let ci = ciVerdict({ sha, runs, jobsByRun });
  // Only the untested case may look for another commit's green run on the same tree; nothing else is
  // turned into a pass this way.
  if (ci.untested) ci = (await sameTreeVerdict({ gh, sha, jobsByRun })) ?? ci;
  // GATE-unit-ran (23 Dec 2026): a green that executed nothing is not a pass. When the classifier lightened
  // this commit, the release may only stand on the commit whose own run executed the suites.
  if (ci.state === "unmeasured") {
    const evidence = await ancestorSuiteEvidence({ gh, sha, jobsByRun });
    ci = evidence?.state === "green" ? evidence : {
      state: "red",
      reason: `unmeasured: ${ci.reason}, and none of the last ${ANCESTOR_CANDIDATES} green main runs executed the suites on an ancestor whose only changes since are documentation${evidence?.detail ? ` (${evidence.detail})` : ""}; dispatch CI on ${RELEASE_BRANCH} for ${sha}, or release a commit whose own run ran the suites`,
    };
  }
  if (ci.state !== "green") return ci;
  if (recovery) {
    const drift = await schemaDrift(gh, sha, workflowSha);
    if (drift.length) return { state: "red", reason: `the target's schema contract differs from ${RELEASE_BRANCH} ${workflowSha} in ${drift.join(", ")}; whether the older code fits the live schema cannot be established, so this recovery is refused. Choose a target with the same schema contract` };
    return { state: "green", reason: `${ci.reason}; schema contract identical to ${RELEASE_BRANCH} ${workflowSha}` };
  }
  const newer = await supersededBy({ gh, sha, target, runId });
  if (!newer) return ci;
  // A refusal has to say whether it measured production or fell back to a run's commit: on 23 Dec 2026 the
  // fallback was printed as "the Web already serves 1101e7f27", a fact it had not established.
  return newer.kind === "unmeasured"
    ? { state: "red", reason: `unmeasured: ${newer.reason}; re-dispatch this workflow once the site can be read` }
    : { state: "red", reason: `superseded: ${newer.reason}; dispatch this workflow on ${RELEASE_BRANCH} to release the newest commit` };
}

/** Wait for CI (with once, never: only GitHub errors are retried, MAX_API_ERRORS at most) and return { ok, reason }. Only a green verdict is ok. A recovery releases intent.commit. */
export async function runGate({ gh, sha, ref, event, target, runId, recovery = false, intent = null, workflowSha = "", once = false, timeoutMs, appearMs, intervalMs, now = Date.now, sleep, log = () => {} }) {
  if (recovery) {
    const problem = recoveryProblem(intent ?? {}) ?? (FULL_SHA.test(workflowSha) ? null : "no workflow commit to compare the target's schema contract with");
    if (problem) return { ok: false, reason: problem };
    sha = intent.commit;
  }
  const problem = contextProblem({ sha, ref, event, target, recovery });
  if (problem) return { ok: false, reason: problem };
  const start = now();
  let errors = 0;
  for (;;) {
    let verdict;
    try {
      verdict = await evaluateRelease({ gh, sha, target, runId, recovery, workflowSha });
      errors = 0;
    } catch (error) {
      errors++;
      verdict = { state: "error", reason: `GitHub API error: ${error instanceof Error ? error.message : String(error)}` };
      if (errors >= MAX_API_ERRORS) return { ok: false, reason: `${verdict.reason} (${errors} attempts in a row)` };
    }
    if (verdict.state === "green") return { ok: true, reason: verdict.reason };
    if (verdict.state === "red") return { ok: false, reason: verdict.reason };
    if (once && verdict.state !== "error") return { ok: false, reason: `${verdict.reason}; the re-check before a production step never waits for CI` };
    const waited = now() - start;
    if (verdict.state === "missing" && waited >= appearMs) {
      return { ok: false, reason: `${verdict.reason} after ${Math.round(waited / 1000)} s. If the commit skipped CI ([skip ci]), dispatch the CI workflow on main, then re-run this workflow` };
    }
    if (waited >= timeoutMs) return { ok: false, reason: `timed out after ${Math.round(waited / 1000)} s: ${verdict.reason}` };
    log(`waiting: ${verdict.reason}`);
    await sleep(intervalMs);
  }
}

const bad = what => { throw new Error(`unexpected GitHub response: ${what}`); };
const text = (v, what) => (typeof v === "string" ? v : bad(what));
const textOrNull = (v, what) => (v === null || typeof v === "string" ? v : bad(what));
const list = (v, what) => (Array.isArray(v) ? v : bad(what));
const parseRun = r => ({
  id: typeof r?.id === "number" ? r.id : bad("run id"), head_sha: text(r.head_sha, "run head_sha"), head_branch: textOrNull(r.head_branch, "run head_branch"),
  path: text(r.path, "run path"), event: text(r.event, "run event"), status: text(r.status, "run status"), conclusion: textOrNull(r.conclusion, "run conclusion"),
  run_attempt: typeof r.run_attempt === "number" ? r.run_attempt : bad("run_attempt"),
  // Optional: only the dispatch guard reads it, and a run without one is simply never inside the window.
  created_at: typeof r?.created_at === "string" ? r.created_at : null,
});
const parseJob = j => ({
  name: text(j?.name, "job name"), status: text(j.status, "job status"), conclusion: textOrNull(j.conclusion, "job conclusion"), head_sha: text(j.head_sha, "job head_sha"),
  // A job's own conclusion says nothing about whether its steps ran: a docs-only diff leaves the e2e shards
  // completed/success with every step skipped. The steps are the only place that difference is visible.
  steps: Array.isArray(j?.steps) ? j.steps.map(s => ({ name: text(s?.name, "step name"), status: text(s.status, "step status"), conclusion: textOrNull(s.conclusion, "step conclusion") })) : [],
});

/** The GitHub REST reads the gate makes (no writes). */
// A read that can hang is a gate that can hang, and a gate that hangs for sixteen minutes makes a green
// board meaningless. Every call is bounded: a 20 s timeout, at most READ_ATTEMPTS tries, backoff between
// them, and then it throws so the caller refuses loudly instead of waiting.
const READ_ATTEMPTS = 3;
const READ_BACKOFF_MS = [250, 1_000];
// Worth another try: a timeout, a network failure, a rate limit, or a server error. A 404 (when allowed),
// a 401 or a 422 is an answer, not a hiccup, and retrying it only wastes the gate's minutes.
const retryable = status => status === undefined || status === 429 || status >= 500;

export function gitHubClient({ apiUrl, repo, token, fetchImpl = fetch, sleep = ms => new Promise(r => setTimeout(r, ms)) }) {
  const url = path => `${apiUrl.replace(/\/$/, "")}/repos/${repo}${path}`;
  const headers = { accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "user-agent": "skipwait-release-gate", ...(token ? { authorization: `Bearer ${token}` } : {}) };
  const once = async (path, missingOk) => {
    const res = await fetchImpl(url(path), { headers, signal: AbortSignal.timeout(20_000) });
    if (missingOk && res.status === 404) return null;
    if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status} for ${path.split("?")[0]}`), { status: res.status });
    return res.json();
  };
  const get = async (path, { missingOk = false } = {}) => {
    let last;
    for (let attempt = 0; attempt < READ_ATTEMPTS; attempt++) {
      try {
        return await once(path, missingOk);
      } catch (error) {
        last = error;
        if (!retryable(error?.status)) break;
        if (attempt < READ_ATTEMPTS - 1) await sleep(READ_BACKOFF_MS[Math.min(attempt, READ_BACKOFF_MS.length - 1)]);
      }
    }
    const why = last instanceof Error ? last.message : String(last);
    throw new Error(`${why} (gave up after ${READ_ATTEMPTS} attempts reading ${path.split("?")[0]})`);
  };
  return {
    async compare(base, head) {
      return parseCompare(await get(`/compare/${base}...${head}?per_page=1`));
    },
    // The file list of one compare, for the ancestor-suite search. The compare API caps at 300 files, so a
    // read that comes back at the cap is treated by the caller as unusable rather than as a full list.
    async compareFiles(base, head) {
      const body = await get(`/compare/${base}...${head}?per_page=100`);
      return list(body?.files, "compare files").map(f => text(f?.filename, "compare filename"));
    },
    async ciRuns(sha) {
      return list((await get(`/actions/workflows/ci.yml/runs?head_sha=${sha}&per_page=100&exclude_pull_requests=true`))?.workflow_runs, "workflow_runs").map(parseRun);
    },
    async commitTree(sha) {
      return text((await get(`/commits/${sha}`))?.commit?.tree?.sha, "commit tree sha");
    },
    // Green CI runs on main, newest first, for the same-tree search. The caller bounds how many it reads.
    async greenMainRuns(limit) {
      return list((await get(`/actions/workflows/ci.yml/runs?branch=${RELEASE_BRANCH}&status=success&per_page=${limit}&exclude_pull_requests=true`))?.workflow_runs, "workflow_runs").map(parseRun);
    },
    // The newest main CI runs whatever their conclusion. Diagnostics only: they name the run a refusal is waiting
    // on, and no verdict is ever decided by them.
    async recentMainRuns(limit) {
      return list((await get(`/actions/workflows/ci.yml/runs?branch=${RELEASE_BRANCH}&per_page=${limit}&exclude_pull_requests=true`))?.workflow_runs, "workflow_runs").map(parseRun);
    },
    async ciJobs(runId) {
      return list((await get(`/actions/runs/${runId}/jobs?filter=latest&per_page=100`))?.jobs, "jobs").map(parseJob);
    },
    async apiRuntimeMarker() {
      const ref = await get("/git/ref/tags/api-runtime", { missingOk: true });
      if (ref === null) return null;
      if (ref?.object?.type === "commit") return text(ref.object.sha, "marker sha");
      if (ref?.object?.type === "tag") return text((await get(`/git/tags/${text(ref.object.sha, "tag sha")}`))?.object?.sha, "tagged commit");
      return bad("api-runtime ref");
    },
    async pagesRuns() {
      return list((await get(`/actions/workflows/deploy-pages.yml/runs?branch=${RELEASE_BRANCH}&status=success&per_page=20&exclude_pull_requests=true`))?.workflow_runs, "workflow_runs").map(parseRun);
    },
    // A file is its blob SHA, a folder its entries' SHAs, a missing path null.
    async contents(path, ref) {
      const c = await get(`/contents/${path}?ref=${ref}`, { missingOk: true });
      if (c === null) return null;
      if (Array.isArray(c)) return { kind: "dir", entries: c.map(e => ({ name: text(e?.name, "entry name"), sha: text(e.sha, "entry sha") })) };
      if (c?.type === "file") return { kind: "file", sha: text(c.sha, "file sha") };
      return bad(`contents of ${path}`);
    },
    // GATE-dispatch (24 Dec 2026): a workflow_dispatch run is not in the classifier's lightening condition - that
    // step only lightens pushes and pull requests - so asking for one is how the gate gets a measurement it can
    // trust. It is not a waiver: the gate still refuses until that suite has actually run and passed.
    async mainTip() {
      return text((await get(`/commits/${RELEASE_BRANCH}`))?.sha, "main tip sha");
    },
    // The dispatches this workflow already asked for, newest first. The guard reads these to refuse a second
    // dispatch inside the window instead of silently doing nothing.
    async ciDispatches() {
      return list((await get(`/actions/workflows/ci.yml/runs?branch=${RELEASE_BRANCH}&event=workflow_dispatch&per_page=20`))?.workflow_runs, "workflow_runs").map(parseRun);
    },
    // One attempt, never retried: a retried dispatch could start two runs, and the guard reads the runs, not this call.
    async dispatchCi() {
      const res = await fetchImpl(url(`/actions/workflows/ci.yml/dispatches`), {
        method: "POST", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify({ ref: RELEASE_BRANCH }), signal: AbortSignal.timeout(20_000),
      });
      if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status} dispatching ci.yml on ${RELEASE_BRANCH}`), { status: res.status });
    },
  };
}

// A refused `unmeasured` verdict means no run inside the window executed the suites. The gate asks for the
// measurement itself rather than waiting for someone to press a button: it dispatches ci.yml on main, which the
// classifier cannot lighten. What it cannot do is measure an older sha - a dispatch runs the ref's head - so the
// line says that, and the deploy releases the tip once the suite has run. The guard fails closed: a dispatch
// inside the window is refused with the earlier run named, because a repeat means commits keep lightening.
export const MEASURE_WINDOW_MS = 30 * 60_000;

export async function requestMeasurement({ gh, recovery = false, now = Date.now }) {
  if (recovery) return { dispatched: false, line: "" };
  const tip = await gh.mainTip();
  const previous = (await gh.ciDispatches()).find(r => r.created_at && now() - Date.parse(r.created_at) < MEASURE_WINDOW_MS);
  if (previous) {
    return {
      dispatched: false,
      line: `a measurement of ${RELEASE_BRANCH} was already dispatched at ${previous.created_at} (run ${previous.id}, head ${previous.head_sha}), less than ${MEASURE_WINDOW_MS / 60_000} minutes ago; a second dispatch inside that window means commits are repeatedly lightening the suites, so the gate refused instead of dispatching again`,
    };
  }
  await gh.dispatchCi();
  return {
    dispatched: true,
    line: `the gate dispatched a measurement of ${RELEASE_BRANCH}'s current tip ${tip} (a workflow_dispatch of ci.yml, which the classifier cannot lighten, so the suites will run); the gate cannot measure an older sha because a dispatch runs the ref's head, so the next catch-up releases ${tip} once that suite has run`,
  };
}

// The run summary records the request as plain text: no backticks, control characters or line breaks.
const plain = value => String(value ?? "").replace(/`/g, "'").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX_REASON);

const minutes = (value, fallback) => (Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : fallback);

async function main() {
  const args = process.argv.slice(2);
  const at = args.indexOf("--target");
  const target = at >= 0 ? args[at + 1] ?? "" : "";
  const once = args.includes("--once");
  const recovery = args.includes("--recovery");
  const env = process.env;
  const intent = recovery ? { system: env.RECOVERY_SYSTEM, commit: env.RECOVERY_COMMIT, confirm: env.RECOVERY_CONFIRM, reason: env.RECOVERY_REASON } : null;
  const releaseTarget = env.RELEASE_TARGET_SHA ?? "";
  const sha = (recovery ? env.RECOVERY_COMMIT : (FULL_SHA.test(releaseTarget) ? releaseTarget : env.GITHUB_SHA)) || "";
  const gh = gitHubClient({ apiUrl: env.GITHUB_API_URL || "https://api.github.com", repo: env.GITHUB_REPOSITORY ?? "", token: env.GITHUB_TOKEN });
  const result = await runGate({
    gh,
    sha, ref: env.GITHUB_REF ?? "", event: env.GITHUB_EVENT_NAME ?? "", target, runId: env.GITHUB_RUN_ID ?? "", once,
    recovery, intent, workflowSha: env.GITHUB_SHA ?? "",
    timeoutMs: minutes(env.RELEASE_GATE_TIMEOUT_MINUTES, 45) * 60_000,
    appearMs: minutes(env.RELEASE_GATE_APPEAR_MINUTES, 10) * 60_000,
    intervalMs: minutes(env.RELEASE_GATE_INTERVAL_SECONDS, 30) * 1000,
    sleep: ms => new Promise(resolve => setTimeout(resolve, ms)),
    log: line => console.log(line),
  });
  // GATE-dispatch (24 Dec 2026): the gate starved because the classifier lightened every commit in its window, so
  // it asks for a measurement instead of waiting for a person. Only the waiting gate asks - a --once re-check runs
  // mid-deploy, where starting a run cannot help this deploy - and a recovery names its own commit.
  let reason = result.reason;
  if (!result.ok && !recovery && !once && /^unmeasured:/.test(reason)) {
    try {
      const asked = await requestMeasurement({ gh });
      if (asked.line) reason = `${reason}. ${asked.line}`;
    } catch (error) {
      reason = `${reason}. The gate could not ask for a measurement: ${error instanceof Error ? error.message : String(error)}; dispatch CI on ${RELEASE_BRANCH} by hand`;
    }
  }
  const verdict = `RELEASE GATE ${result.ok ? "PASS" : "REFUSED"} (${recovery ? `${target} recovery` : target}): ${plain(sha) || "<no commit>"} — ${reason}`;
  const record = recovery
    ? `Recovery requested by ${plain(env.GITHUB_ACTOR)} (this attempt by ${plain(env.GITHUB_TRIGGERING_ACTOR || env.GITHUB_ACTOR)}), run ${plain(env.GITHUB_RUN_ID)} attempt ${plain(env.GITHUB_RUN_ATTEMPT)}: target ${plain(env.RECOVERY_COMMIT)}, workflow commit ${plain(env.GITHUB_SHA)}, reason: ${plain(env.RECOVERY_REASON)}`
    : null;
  if (record) console.log(record);
  console.log(result.ok ? verdict : `::error::${verdict}`);
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `### ${verdict}\n${record ? `${record}\n` : ""}`);
  process.exit(result.ok ? 0 : 1);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch(error => {
    console.log(`::error::RELEASE GATE REFUSED: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  });
}
