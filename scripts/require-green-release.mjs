#!/usr/bin/env node
// P1-deploy-green-gate (#748): no production migration or deployment starts until the CI
// workflow has passed on the exact commit being released. On Oct 27 main 2dcea864 applied
// migrations and deployed Web and API while its CI failed, because the deploy workflows
// never waited for CI.
//
//   node scripts/require-green-release.mjs --target api|web           # wait for CI, then pass or refuse
//   node scripts/require-green-release.mjs --target api|web --once    # re-check right before a production step (never waits for CI)
//   node scripts/require-green-release.mjs --target api --recovery    # rollback.yml: a deliberate older target
//   node scripts/require-green-release.mjs --schema-skew --web-sha <sha> [--api-sha <sha>]
//                                                                     # deploy-pages.yml: refuse when the web's
//                                                                     # Pages functions would reject a field the live API sends
//
// It passes only when all of these hold, and refuses (exit 1) on anything else: a red,
// cancelled, skipped, missing or still-running check, a GitHub error, or a timeout.
//   - The workflow runs for a push to main or a manual dispatch of main (GITHUB_REF).
//   - The commit to judge (RELEASE_TARGET_SHA when it is a full 40-hex SHA, else
//     GITHUB_SHA; --recovery uses RECOVERY_COMMIT) is on main.
//   - Every CI run of that commit on main (push, workflow_dispatch, or a merge_group run whose
//     head_sha is this commit - a pull_request run tests a merge ref, not this commit) is completed
//     and succeeded in its newest attempt,
//     and in each one the jobs "typecheck", "unit + component + route tests" and
//     "production build" succeeded on this commit. An older green run never hides a newer
//     red one: a failed run must itself be re-run green. A commit whose runs were all cancelled or
//     skipped may still release on a green CI run of a different commit on main carrying the identical
//     tree sha - the same bytes, actually tested - and the pass names that run and that commit.
//   - The journey lane actually ran. ci.yml runs the e2e shards for pull_request and schedule only
//     (QUEUE-main-light, owner, 27 Dec 2026), so a push to main has no "Journeys" step at all. When the
//     commit is a merge commit, its journeys evidence may come from the pull-request CI run of its second
//     parent, and only when that run's Journeys step ran and passed in every shard, every main commit that
//     landed between that run's merge base and this merge's first parent has its own green CI run, and the
//     pass says in plain words that the tested tree differs by those commits - so their interaction with the
//     merge is the one thing that run did not test. This is weaker than the same bytes tested, and the pass
//     line says so rather than dressing it up.
//   - Production does not already run a newer commit (a stale rerun would roll it back):
//     refs/tags/api-runtime for the API, the live site's git-commit tag for the Web (the newest
//     successful Pages runs only when the site cannot be read).
// There is no switch that skips it. A commit that skipped CI ([skip ci]) gets a CI run by
// dispatching the CI workflow on main; the gate waits for it.
//
// --once never waits for CI: anything but green refuses at once. A GitHub API error (including a
// malformed response) is the one thing it retries, like the waiting gate does: at most 5 attempts in a
// row, RELEASE_GATE_INTERVAL_SECONDS apart (about 10 minutes at the default), then it refuses.
// A spent GitHub rate limit is an answer, not a hiccup (D-5200): the client carries the HTTP status and the
// reset time on its error, the gate stops in one evaluation when the reset is beyond its remaining budget,
// and waits to the reset once (through the same clock) when the reset is inside it.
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
// RELEASE_GATE_INTERVAL_SECONDS (120). Smaller values only make it refuse sooner.
// It needs no packages, so it runs before `pnpm install`; responses are checked by hand.
import { journeyEvidenceFor } from "./journeyEvidence.mjs";
import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { posix as posixPath } from "node:path";
import { pathToFileURL } from "node:url";
import { isDocsOnlyPath } from "./classifyCiChange.mjs";

export const RELEASE_BRANCH = "main";
// RELEASE-gate-still-running (29 Dec 2026): the gate exiting because its wait budget ran out on a run that had
// not concluded is not a refusal, and the two read the same on a run page. A distinct code lets a person (and
// the log line above it) tell "main is red" from "CI was still going". 75 is EX_TEMPFAIL.
export const EXIT_STILL_RUNNING = 75;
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
// QUEUE-merge-group-evidence (28 Dec 2026, D-082 follow-up): with the merge queue on, the commit that lands
// on main is the merge commit the queue built, and its CI run is a merge_group run whose head_branch is
// gh-readonly-queue/main/pr-<n>-<base>, never main. Judging that commit by head_branch alone would call it
// untested and refuse the deploy the queue had just made safe - the exact opposite of what the queue is for.
// So the evidence rule is: a push or workflow_dispatch run on main, or a merge_group run whose head_sha IS
// this commit (the queue runs the tree that lands, so the sha is the evidence). The branch check still
// applies to the other two events, and a merge_group run on any other branch is not evidence either.
const RELEASE_EVENTS = new Set(["push", "workflow_dispatch", "merge_group"]);
// How many pull-request runs the same-tree search reads, newest first, before giving up (QUEUE-pr-same-tree).
const PR_SAME_TREE_CANDIDATES = 20;
const MERGE_QUEUE_BRANCH = /^gh-readonly-queue\//;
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

/** Does this CI run test exactly this commit as it will land (or landed) on main? */
export function releaseEvidence(r, sha) {
  if (r.path !== CI_WORKFLOW || r.head_sha !== sha || !RELEASE_EVENTS.has(r.event)) return false;
  if (r.event === "merge_group") return MERGE_QUEUE_BRANCH.test(r.head_branch ?? "");
  return r.head_branch === RELEASE_BRANCH;
}

/** The CI runs that tested exactly this commit as main. */
export function releaseRuns(sha, runs) {
  return runs.filter(r => releaseEvidence(r, sha));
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
// PROCESS-ci-main-queue (31 Dec 2026): the ten-run window lost the byte-identical tree of a cancelled-run main
// commit as newer green runs accumulated. At 16:55 UTC on 31 Dec e21370c0's own CI run was cancelled and its
// identical-tree run 52976080835 on 68cb0fed5 sat 56 first-parent merges back, outside the ten, so the web release
// gate refused the live API commit solely for the cancelled run. The same-tree search also walks main's commit
// history for the tree: one read per 100 commits, bounded by the page count below, and the matching commit's own
// green run still has to pass the same required-job and journey checks as any other same-tree run.
const SAME_TREE_HISTORY_PAGES = 5;
const SAME_TREE_HISTORY_PER_PAGE = 100;
// How many green main runs the ancestor-suite search looks at before refusing. Raised from ten to twenty-five on
// 24 Dec 2026 (owner decision): a night of consecutive docs-classified merges pushed the nearest commit that had
// actually run the suites outside ten, so every deploy in that stretch was refused even though a qualifying
// ancestor existed a little further back. The window is how far back the search looks, never what it accepts - the
// ancestor must still have run both lanes with only documentation changed since.
const ANCESTOR_CANDIDATES = 25;
// How many main commits the merge-commit journey rule walks back from the merge's first parent to the pull
// request's merge base, checking that each has its own green CI run. Bounded for the same reason as the two
// windows above: every step is an API read.
//
// Raised from 25 to 200 on 28 Dec 2026 (owner instruction: no blockers, no gating, speed important). The cap is
// a cost bound on how far this gate reads, not a safety bound: every commit inside the window still has to
// carry its own concluded green CI run, so nothing about which merge qualifies changes. At 25 it refused green
// merges on a busy main - 28 Dec 2026: 57a1c0790, 4bf38852e and fae1ed06e were all refused with "more than 25
// main commits landed between the pull request's merge base ... and ...", which blocked the deploy resolver's
// own walk and left production behind a main whose merges were individually green. What bounds the work now is
// the walk budget (#6364, RELEASE-walk-has-a-budget), which stops itself and names the candidates it never
// reached instead of dying silently, so a cap that refuses on distance buys nothing the budget does not already
// provide.
const PR_INTERVENING_CAP = 200;
// How many first-parent merges the docs-only carry walks back looking for a pull-request run that executed the
// journeys. Same reason as the caps above: every step is an API read. Beyond it the gate refuses rather than
// passing on evidence it did not read.
const CARRY_CAP = 25;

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
    // No journey job at all is the lane not running, not a journey that failed: on a main push the e2e lane is
    // switched off, which is exactly the shape this flag reports so the caller can look at the pull request.
    return { state: "red", journeyUnmeasured: true, reason: `${label} has no "${JOURNEY_JOB}" job, so nothing proves the journeys ran on ${sha}; found: ${found}` };
  }
  for (const job of candidates) {
    if (job.status !== "completed") return { state: "pending", reason: `"${job.name}" in ${label} is ${job.status}` };
    if (job.conclusion !== "success" || job.head_sha !== sha) {
      // A shard that concluded "skipped" never ran: on a main push the e2e lane is switched off at the job, and
      // that is the shape that says so. It is not a journey that failed; it is the absence of any journey evidence,
      // which is what lets the caller look for the pull-request run instead.
      const unmeasured = job.head_sha === sha && job.conclusion === "skipped";
      return { state: "red", ...(unmeasured ? { journeyUnmeasured: true } : {}), reason: `"${job.name}" in ${label} ${job.head_sha !== sha ? `ran on ${job.head_sha}` : `concluded ${job.conclusion ?? "without a result"}`}` };
    }
    const step = job.steps.find(s => s.name === JOURNEY_STEP);
    if (!step) return { state: "red", journeyUnmeasured: true, reason: `"${job.name}" in ${label} has no "${JOURNEY_STEP}" step, so nothing proves the journeys ran on ${sha}` };
    if (step.status !== "completed") return { state: "pending", reason: `the "${JOURNEY_STEP}" step of "${job.name}" in ${label} is ${step.status}` };
    if (step.conclusion !== "success") return { state: "red", ...(step.conclusion === "skipped" ? { journeyUnmeasured: true } : {}), reason: `"${job.name}" in ${label} concluded success but its "${JOURNEY_STEP}" step was ${step.conclusion ?? "without a result"}, so no journey test ran on ${sha}; a green run that executed nothing is not evidence` };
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

/**
 * The journey evidence for a merge commit, taken from the pull-request CI run of its second parent.
 *
 * QUEUE-main-light (owner, 27 Dec 2026): ci.yml runs the e2e shards for pull_request and schedule only, so a push to
 * main has no "Journeys" step at all and every release was refused with "no Journeys step" while the journeys were
 * in fact running on every pull request. The owner chose this over putting four shards back on every push (his
 * Actions billing is a live problem) and over forcing them by dispatch.
 *
 * It is weaker evidence than the same bytes tested, and the pass says so in plain words. Three conditions, and a
 * failure of any one refuses:
 *   (1) the pull-request run of the second parent has a "Journeys" step that ran and passed in every shard;
 *   (2) every main commit between that run's merge base and this merge's first parent has its own green CI run;
 *   (3) the pass states that the tested tree differs by those commits, so only their interaction is unproven.
 * The merge base is GitHub's: merge-base(first parent, second parent), the point the branch last shared with main.
 *
 * It never decides anything on its own: the caller asks only after ciVerdict has found that this commit's own runs
 * are green everywhere except the journey lane, which never ran there at all.
 */
export async function prJourneyEvidence({ gh, sha, jobsByRun }) {
  const parents = await gh.commitParents(sha);
  if (parents.length !== 2) {
    // RELEASE-same-tree-is-evidence (30 Dec 2026): a squash commit has one parent, so parentage cannot name the pull
    // request that tested it - but its tree can, and this module already owns that check. It is the same evidence the
    // deploy resolver accepts (identical tree, journeys executed in that run), not a weaker one. It does not remove
    // the rebase-first rule: a squash of a stale branch has a tree no pull-request run tested and is still refused.
    const sameTree = await sameTreeVerdict({ gh, sha, jobsByRun });
    if (sameTree?.state === "green") {
      return { state: "green", prJourney: true, repairs: [], reason: `${sameTree.reason}; ${sha} has ${parents.length} parent${parents.length === 1 ? "" : "s"}, so the evidence comes from the identical tree rather than from merge parentage` };
    }
    return { state: "none", detail: `${sha} is not a merge commit (${parents.length} parent${parents.length === 1 ? "" : "s"}), so no pull-request run identifies its journeys, and no green run of an identical tree executed them either` };
  }
  const [first, head] = parents;
  const run = await prJourneyRun({ gh, head, jobsByRun });
  if (run.state !== "green") return run;
  const tested = run.run;
  const label = `pull-request ${runName(tested)}`;
  const base = await gh.mergeBase(first, head);
  const chain = [];
  for (let cur = first; cur !== base; ) {
    if (chain.length >= PR_INTERVENING_CAP) {
      return { state: "none", detail: `more than ${PR_INTERVENING_CAP} main commits landed between the pull request's merge base ${base} and ${first}, more than this gate reads; the journeys evidence would stand on a tree too far from the one that ran` };
    }
    chain.push(cur);
    const up = await gh.commitParents(cur);
    if (!up[0]) return { state: "none", detail: `the first-parent chain from ${first} does not reach the pull request's merge base ${base}, so the commits whose interaction is unproven cannot be named` };
    cur = up[0];
  }
  const green = await greenMainRunsOf({ gh, chain });
  if (green.state !== "green") return green;
  const many = chain.length === 1 ? "" : "s";
  const list = chain.map(c => c.slice(0, 9)).join(", ");
  // GATE-journey-repair: if the accepted run needed more than one attempt, say which shard failed first and record it
  // as data. This changes no verdict - a repair is still a pass, and refusing one is a separate decision.
  const repairs = await journeyRepairRecords({ gh, run: tested, sha, head });
  const repairLine = repairs.length
    ? `; ${repairs.length} journey shard${repairs.length === 1 ? "" : "s"} failed in an earlier attempt of that run and passed in attempt ${tested.run_attempt} (${repairs.map(r => `attempt ${r.failed_attempt}: ${r.shard}`).join(", ")}), recorded as data on this pass and refusing nothing`
    : "";
  return {
    state: "green",
    prJourney: true,
    repairs,
    reason: `no CI run of ${sha} has a "Journeys" step, but the journeys ran and passed in every shard in ${label} on ${head}, the second parent of ${sha}; the ${chain.length} main commit${many} that landed between that run's merge base ${base} and this merge's first parent ${first} (${list}) ${chain.length === 1 ? "has its" : "each have their"} own green CI run. The journey evidence comes from a tree that differs from ${sha}'s by those ${chain.length} commit${many}, so their interaction with this merge is the one thing that run did not test${repairLine}`,
  };
}

/**
 * GATE-journey-repair (owner, 29 Dec 2026): a repaired journey red, recorded as data rather than prose.
 *
 * The gate already accepts a repaired red. Its own words: every run must have "succeeded in its newest attempt", and a
 * refusal says "re-run that run until it passes". A re-run does not create a run id, it adds an attempt - so the
 * verdict only ever sees the newest attempt, and a red that was re-run green leaves no trace anywhere. That is the
 * same species of false green the "a green run that executed nothing is not evidence" rule exists to stop, one level
 * up: the code is right, the record is not.
 *
 * This returns one structured record per journey shard that failed in an earlier attempt of the run the evidence came
 * from and passed in the accepted one. It refuses nothing: a recorded repair is still a pass. The record exists so
 * the rate can be counted across releases, which is what any decision about refusing a repaired red would have to
 * stand on - the mechanism here is proven, the frequency is not measured.
 *
 * Scope: journey evidence only. The unit lane has the same hole and it is deliberately not closed here.
 */
export function journeyRepairs({ sha, head, run, jobsByAttempt, logs = new Map() }) {
  const accepted = Number(run?.run_attempt ?? 1);
  if (!(accepted > 1)) return [];
  const records = [];
  for (const attempt of [...jobsByAttempt.keys()].sort((a, b) => a - b)) {
    if (attempt >= accepted) continue;
    for (const job of jobsByAttempt.get(attempt) ?? []) {
      if (!String(job?.name ?? "").startsWith(JOURNEY_JOB)) continue;
      if (job.conclusion !== "failure") continue;
      const step = job.steps.find(s => s.name === JOURNEY_STEP);
      records.push({
        commit: sha,
        head,
        run_id: run.id,
        failed_attempt: attempt,
        accepted_attempt: accepted,
        shard: job.name,
        step: step ? `${JOURNEY_STEP} ${step.conclusion ?? step.status}` : `${JOURNEY_STEP} step absent`,
        assertion: firstFailingAssertion(logs.get(job.id)),
      });
    }
  }
  return records;
}

/** The first line of a journey log that names the failure itself, or null when the log could not be read. */
export function firstFailingAssertion(log) {
  if (typeof log !== "string" || !log.trim()) return null;
  const lines = log.split("\n").map(l => l.replace(/\u001b\[[0-9;]*m/g, "").trim()).filter(Boolean);
  const hit = lines.find(l => /^(Error|AssertionError|expect\()|^✘|Timed out [0-9]+ms waiting/i.test(l));
  return hit ? hit.slice(0, 300) : null;
}

/** Read the earlier attempts of the accepted run and turn them into records. Never throws: a read that fails costs
 *  the assertion, not the release. */
async function journeyRepairRecords({ gh, run, sha, head }) {
  if (!(Number(run?.run_attempt ?? 1) > 1)) return [];
  const jobsByAttempt = new Map();
  for (let attempt = 1; attempt < Number(run.run_attempt); attempt++) {
    try {
      jobsByAttempt.set(attempt, await gh.attemptJobs(run.id, attempt));
    } catch {
      continue;
    }
  }
  const logs = new Map();
  for (const jobs of jobsByAttempt.values()) {
    for (const job of jobs) {
      if (!String(job?.name ?? "").startsWith(JOURNEY_JOB) || job.conclusion !== "failure") continue;
      const log = await gh.jobLog(job.id);
      if (log) logs.set(job.id, log);
    }
  }
  return journeyRepairs({ sha, head, run, jobsByAttempt, logs });
}

/** The newest pull-request CI run of one branch head, and whether its journeys actually ran. */
async function prJourneyRun({ gh, head, jobsByRun }) {
  const prRuns = (await gh.ciRunsOf(head)).filter(r => r.path === CI_WORKFLOW && r.event === "pull_request" && r.head_sha === head);
  const open = prRuns.filter(r => r.status !== "completed").sort((a, b) => b.id - a.id)[0];
  const decided = prRuns.filter(r => r.status === "completed" && !NO_VERDICT.has(r.conclusion ?? ""));
  if (!decided.length) {
    if (open) return { state: "pending", reason: `the pull-request CI run ${open.id} of ${head} is ${open.status}; it is the only run that carries the journeys for this merge` };
    return { state: "none", detail: `no pull-request CI run of ${head}, so nothing ran the journeys for it` };
  }
  const tested = decided.reduce((newest, r) => (r.id > newest.id ? r : newest));
  const label = `pull-request ${runName(tested)}`;
  if (tested.conclusion !== "success") return { state: "none", detail: `${label} on ${head} concluded ${tested.conclusion}, so it is not journey evidence` };
  const jobs = jobsByRun.get(tested.id) ?? (await gh.ciJobs(tested.id));
  const journeys = journeyProblem(jobs, head, label);
  if (!journeys) return { state: "green", run: tested };
  if (journeys.state === "pending") return { state: "pending", reason: journeys.reason };
  return { state: "none", journeysSkipped: journeys.journeyUnmeasured === true, detail: `the journeys did not run in ${label}: ${journeys.reason}` };
}

/** Why the given main commits are not all green on their own CI, or green when they are. */
async function greenMainRunsOf({ gh, chain }) {
  for (const commit of chain) {
    const runs = (await gh.ciRunsOf(commit)).filter(r => releaseEvidence(r, commit));
    const running = runs.find(r => r.status !== "completed");
    const done = runs.filter(r => r.status === "completed" && !NO_VERDICT.has(r.conclusion ?? ""));
    if (!done.length) {
      if (running) return { state: "pending", reason: `CI run ${running.id} of ${commit}, which landed on ${RELEASE_BRANCH} after the pull request's merge base, is ${running.status}` };
      return { state: "none", detail: `${commit} landed on ${RELEASE_BRANCH} after the pull request's merge base and has no CI run of its own, so its interaction with this merge is unproven` };
    }
    const latest = done.reduce((newest, r) => (r.id > newest.id ? r : newest));
    if (latest.conclusion !== "success") {
      return { state: "none", detail: `${commit} landed on ${RELEASE_BRANCH} after the pull request's merge base and its CI run ${latest.id} concluded ${latest.conclusion}, so its interaction with this merge is unproven` };
    }
    if (running) return { state: "pending", reason: `CI run ${running.id} of ${commit} is ${running.status}` };
  }
  return { state: "green" };
}

/**
 * The journeys evidence carried forward across a docs-only tail.
 *
 * CI-docs-light sends a documentation-only pull request down the "Docs-only change exits green" path, so its
 * pull-request run reports the e2e shards green with the "Journeys" step skipped. Every docs-only merge that becomes
 * main's head therefore has no run anywhere that executed a journey, and the pull-request rule above refuses it.
 *
 * Owner decision, 27 Dec 2026: carry the evidence forward instead. Walk back the first-parent chain to the newest
 * merge whose pull-request run actually executed and passed the journeys, and accept only when
 *   (1) every path changed between that merge and the release target is documentation by the same classifier the
 *       docs-light path filter uses (scripts/classifyCiChange.mjs, isDocsOnlyPath) - so the code that ships is the
 *       code whose journeys ran;
 *   (2) every first-parent commit between them has its own green CI run.
 * One non-documentation path in the tail keeps the gate red, with no exception. The walk is capped like the other
 * searches, and the pass says plainly that the evidence is carried forward and why that is sound: a documentation-only
 * diff cannot change what a journey does.
 */
export async function carriedJourneyEvidence({ gh, sha, jobsByRun }) {
  const chain = [];
  let cur = sha;
  for (let hops = 0; hops <= CARRY_CAP; hops++) {
    chain.push(cur);
    const parents = await gh.commitParents(cur);
    if (parents.length !== 2) return { state: "none", detail: `${cur} is not a merge commit, so the walk back for journeys evidence stops there` };
    const [first, head] = parents;
    const run = await prJourneyRun({ gh, head, jobsByRun });
    if (run.state === "green") {
      const files = await gh.compareFiles(cur, sha);
      if (!files.length) return { state: "none", detail: `the compare from ${cur} to ${sha} returned no paths, so it cannot show that everything after the journeys ran is documentation` };
      if (files.length >= 300) return { state: "none", detail: `the compare from ${cur} to ${sha} returned ${files.length} paths, at the API's cap, so it cannot prove the rest is documentation` };
      const notDocs = files.filter(f => !isDocsOnlyPath(f));
      if (notDocs.length) {
        const more = notDocs.length === 1 ? "" : ` and ${notDocs.length - 1} more`;
        return { state: "none", detail: `${notDocs[0]}${more} is not documentation, and it changed between ${cur} (where the journeys ran) and ${sha}` };
      }
      const green = await greenMainRunsOf({ gh, chain });
      if (green.state !== "green") return green;
      const many = chain.length === 1 ? "" : "s";
      return {
        state: "green",
        carriedJourney: true,
        reason: `no run of ${sha} executed the journeys - the tail is documentation only, which the CI classifier sends down the docs-only path - so the journeys evidence is carried forward from pull-request ${runName(run.run)} on ${head}, the second parent of ${cur}, where every shard ran and passed. All ${files.length} path${files.length === 1 ? "" : "s"} changed between ${cur} and ${sha} are documentation by the classifier the docs-light filter uses, and the ${chain.length} first-parent commit${many} in that tail each have their own green CI run. A documentation-only diff cannot change what a journey does; what this pass does not rest on is any code between those two commits, because there is none`,
      };
    }
    if (run.state === "pending") return { state: "pending", reason: run.reason };
    if (!run.journeysSkipped) return { state: "none", detail: run.detail };
    cur = first;
  }
  return { state: "none", detail: `no merge in the last ${CARRY_CAP} first-parent steps back from ${sha} has a pull-request run that executed the journeys` };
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
  // RELEASE-evidence-one-function (owner, 31 Dec 2026): this used to be one of three copies of the same question -
  // main runs of an identical tree here, pull-request runs in the resolver, and a flat refusal of single-parent
  // commits in the resolver's other copy. It is now one implementation in scripts/journeyEvidence.mjs, imported by
  // both, and this function is the gate's adapter: a verdict, or null when nothing qualified.
  const evidence = await journeyEvidenceFor({ gh, sha, jobsByRun, mainCap: SAME_TREE_CANDIDATES, prCap: PR_SAME_TREE_CANDIDATES });
  if (evidence.qualified) return sameTreePass(evidence.verdict, evidence.why, sha);
  // PROCESS-ci-main-queue (31 Dec 2026): when the newest green runs no longer include the identical tree, read
  // main's own commit history for it before refusing.
  return sameTreeHistoryVerdict({ gh, sha, jobsByRun });
}

const sameTreePass = (verdict, why, sha) => ({
  state: "green",
  sameTree: true,
  verdict,
  reason: `no CI run of ${sha} reached a verdict, but ${why}; releasing ${sha} on that run's evidence`,
});

/** Every required job ran on this head and passed. The same rule scripts/journeyEvidence.mjs applies to a same-tree run. */
function requiredJobsPassed(jobs, head) {
  return REQUIRED_JOBS.every(name => {
    const named = jobs.filter(j => j.name === name);
    return named.length > 0 && named.every(j => j.status === "completed" && j.conclusion === "success" && j.head_sha === head);
  });
}

/**
 * PROCESS-ci-main-queue (31 Dec 2026): the same-tree search over main's commit history. A commit whose own CI
 * run was cancelled is still released only on real green evidence for byte-identical bytes; when the identical
 * tree is older than the newest SAME_TREE_CANDIDATES green runs, main's commit list names the commit instead
 * of a fixed run window (a revert can restore an old tree). Exact tree sha equality only, and the matching
 * commit's own green main run still has to pass the required jobs and the journeys step, exactly as in
 * journeyEvidenceFor. Bounded at SAME_TREE_HISTORY_PAGES pages of 100 commits; one read per page plus one run
 * list and one jobs read for each commit whose tree matches.
 */
export async function sameTreeHistoryVerdict({ gh, sha, jobsByRun }) {
  const tree = await gh.commitTree(sha);
  if (!tree) return null;
  const seen = new Set([sha]);
  for (let page = 1; page <= SAME_TREE_HISTORY_PAGES; page += 1) {
    const commits = await gh.mainCommits(page);
    if (!commits.length) break;
    for (const commit of commits) {
      if (seen.has(commit.sha)) continue;
      seen.add(commit.sha);
      if (commit.tree !== tree) continue;
      const runs = releaseRuns(commit.sha, await gh.ciRunsOf(commit.sha))
        .filter(r => r.status === "completed" && r.conclusion === "success")
        .sort((a, b) => b.id - a.id);
      for (const run of runs) {
        const jobs = jobsByRun.get(run.id) ?? (await gh.ciJobs(run.id));
        if (!requiredJobsPassed(jobs, commit.sha)) continue;
        if (journeyProblem(jobs, commit.sha, runName(run))) continue;
        return sameTreePass("qualified-by-same-tree", `its tree ${tree} is byte-identical to ${commit.sha}, which ${runName(run)} tested green with the journeys executed`, sha);
      }
    }
    if (commits.length < SAME_TREE_HISTORY_PER_PAGE) break;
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

// ── REL-api-schema-skew (D-1258) ─────────────────────────────────────────────
// On 25 Dec 2026 the live API shipped `lastSeenAt` on every job row while the deployed Pages function ran
// from an older commit whose shared `jobsResultsJobSchema` ends in `.strict()`: every job URL served the
// landing page with `no-store` for about twenty minutes. Both deploys were healthy on their own and
// nothing compared them. The web deploy's target is the live API's commit when the run starts, so the API
// can advance to a newer commit while this build is in flight and `wait-api` accepts it as a descendant.
// Before a production publish the deploy therefore compares the two commits' shared/ modules that the
// Pages functions import and refuses when the API's copy adds a field to an object schema the web reads
// with a strict (unknown-key-rejecting) Zod schema. Everything here is plain JavaScript: this script runs
// before `pnpm install`, so it cannot import the TypeScript compiler or Zod itself.
export const SCHEMA_SKEW_LABEL = "REL-api-schema-skew";
const TS_FILE = /\.(ts|tsx)$/;
const TEST_FILE = /\.(test|spec)\.tsx?$/;

function relativeImportSpecifiers(source) {
  const specs = [];
  for (const re of [/\bfrom\s*["']([^"']+)["']/g, /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g, /\bimport\s*["']([^"']+)["']/g]) {
    let m;
    while ((m = re.exec(source))) if (m[1].startsWith(".")) specs.push(m[1]);
  }
  return specs;
}

function resolveModuleSpecifier(fromPath, spec, paths) {
  if (!spec.startsWith(".")) return null;
  const base = posixPath.normalize(posixPath.join(posixPath.dirname(fromPath), spec));
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, `${base}.js`, `${base}/index.ts`, `${base}/index.tsx`]) {
    if (paths.has(candidate)) return candidate;
  }
  return null;
}

/** The initializer text of a top-level schema const, up to its terminating ';' at bracket depth 0. */
function schemaInitializerEnd(source, start) {
  let depth = 0;
  let quote = null;
  for (let i = start; i < source.length; i++) {
    const c = source[i];
    const n = source[i + 1];
    if (quote) {
      if (c === "\\") { i++; continue; }
      if (c === quote) quote = null;
      continue;
    }
    if (c === "/" && n === "/") { const nl = source.indexOf("\n", i + 2); if (nl < 0) return source.length; i = nl; continue; }
    if (c === "/" && n === "*") { const end = source.indexOf("*/", i + 2); i = end < 0 ? source.length : end + 1; continue; }
    if (c === '"' || c === "'" || c === "`") { quote = c; continue; }
    if ("([{".includes(c)) depth++;
    else if (")]}".includes(c)) depth = Math.max(0, depth - 1);
    else if (c === ";" && depth === 0) return i;
  }
  return source.length;
}

function tokenizeSchemaExpression(text) {
  const tokens = [];
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (/\s/.test(c)) { i++; continue; }
    if (c === "/" && text[i + 1] === "/") { const nl = text.indexOf("\n", i + 2); i = nl < 0 ? text.length : nl + 1; continue; }
    if (c === "/" && text[i + 1] === "*") { const end = text.indexOf("*/", i + 2); i = end < 0 ? text.length : end + 2; continue; }
    if (c === '"' || c === "'" || c === "`") {
      let j = i + 1;
      let value = "";
      while (j < text.length && text[j] !== c) { if (text[j] === "\\") { value += text[j + 1] ?? ""; j += 2; } else { value += text[j]; j++; } }
      tokens.push({ kind: "string", value });
      i = j + 1;
      continue;
    }
    if (/[A-Za-z_$]/.test(c)) {
      let j = i + 1;
      while (j < text.length && /[\w$]/.test(text[j])) j++;
      tokens.push({ kind: "ident", value: text.slice(i, j) });
      i = j;
      continue;
    }
    if (/[0-9]/.test(c)) {
      let j = i + 1;
      while (j < text.length && /[\w.]/.test(text[j])) j++;
      tokens.push({ kind: "number", value: text.slice(i, j) });
      i = j;
      continue;
    }
    if (text.startsWith("...", i)) { tokens.push({ kind: "punct", value: "..." }); i += 3; continue; }
    tokens.push({ kind: "punct", value: c });
    i++;
  }
  return tokens;
}

function closingTokenIndex(tokens, open) {
  const openChar = tokens[open]?.value;
  const closeChar = openChar === "(" ? ")" : openChar === "{" ? "}" : openChar === "[" ? "]" : null;
  if (!closeChar) return -1;
  let depth = 0;
  for (let i = open; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.kind !== "punct") continue;
    if (t.value === openChar) depth++;
    else if (t.value === closeChar && --depth === 0) return i;
  }
  return -1;
}

/** The top-level property names of an object literal ({ a: ..., "b": ..., c }). Null when not an object literal. */
function objectLiteralFieldNames(tokens) {
  if (tokens[0]?.value !== "{" || tokens[0]?.kind !== "punct") return null;
  const close = closingTokenIndex(tokens, 0);
  if (close < 0) return null;
  const inner = tokens.slice(1, close);
  const fields = [];
  let depth = 0;
  let start = 0;
  const flush = end => {
    const entry = inner.slice(start, end);
    start = end + 1;
    if (!entry.length || entry[0].value === "...") return;
    const key = entry[0];
    if (key.kind !== "ident" && key.kind !== "string" && key.kind !== "number") return;
    const next = entry[1];
    if (!next || next.value === ":" || next.value === "?") fields.push(key.value);
  };
  for (let i = 0; i < inner.length; i++) {
    const t = inner[i];
    if (t.kind === "punct" && "([{".includes(t.value)) depth++;
    else if (t.kind === "punct" && ")]}".includes(t.value)) depth--;
    else if (t.kind === "punct" && t.value === "," && depth === 0) flush(i);
  }
  if (start < inner.length) flush(inner.length);
  return fields;
}

/** A Zod object schema expression: z.object/z.strictObject plus .omit/.pick/.extend/.merge/.strict/.passthrough, or a reference to one. */
function parseSchemaExpression(initializer) {
  const tokens = tokenizeSchemaExpression(initializer);
  let i = 0;
  if (!tokens.length) return null;
  const parsed = { kind: null, base: null, ownFields: null, strictSelf: false, ops: [] };
  if (tokens[i]?.kind === "ident" && tokens[i].value === "z" && tokens[i + 1]?.value === "." && ["object", "strictObject", "looseObject"].includes(tokens[i + 2]?.value)) {
    const method = tokens[i + 2].value;
    i += 3;
    if (tokens[i]?.value !== "(") return null;
    const close = closingTokenIndex(tokens, i);
    if (close < 0) return null;
    parsed.kind = "object";
    parsed.ownFields = objectLiteralFieldNames(tokens.slice(i + 1, close));
    parsed.strictSelf = method === "strictObject";
    i = close + 1;
  } else if (tokens[i]?.kind === "ident" && tokens[i].value !== "z") {
    parsed.kind = "ref";
    parsed.base = tokens[i].value;
    i += 1;
  } else {
    return null;
  }
  while (i < tokens.length && tokens[i].value !== ";") {
    if (tokens[i].value !== ".") return null;
    const method = tokens[i + 1]?.value;
    if (!method) break;
    i += 2;
    // A property read (`.shape.id`, `.element`) is not the schema itself; only method calls continue a schema.
    if (tokens[i]?.value !== "(") return null;
    {
      const close = closingTokenIndex(tokens, i);
      if (close < 0) return null;
      const args = tokens.slice(i + 1, close);
      i = close + 1;
      if (method === "omit" || method === "pick") {
        const keys = objectLiteralFieldNames(args);
        parsed.ops.push(keys === null ? { type: "unknown" } : { type: method, keys });
      } else if (method === "extend") {
        const fields = objectLiteralFieldNames(args);
        parsed.ops.push(fields === null ? { type: "unknown" } : { type: "extend", fields });
      } else if (method === "merge") {
        const ref = args.length === 1 && args[0].kind === "ident" ? args[0].value : null;
        parsed.ops.push(ref ? { type: "merge", ref } : { type: "unknown" });
      } else if (method === "strict") {
        parsed.ops.push({ type: "strict" });
      } else if (method === "passthrough" || method === "strip" || method === "loose") {
        parsed.ops.push({ type: "passthrough" });
      }
    }
  }
  return parsed;
}

function parseSharedModule(modulePath, source, paths) {
  const imports = new Map();
  const reexports = new Map();
  let m;
  const named = /\bimport\s+(?:type\s+)?\{([^}]*)\}\s+from\s*["']([^"']+)["']/g;
  while ((m = named.exec(source))) {
    const resolved = resolveModuleSpecifier(modulePath, m[2], paths);
    if (!resolved) continue;
    for (const part of m[1].split(",")) {
      const clean = part.trim().replace(/^type\s+/, "");
      if (!clean) continue;
      const [orig, local] = clean.split(/\s+as\s+/).map(s => s.trim());
      if (orig && local) imports.set(local, { path: resolved, name: orig });
      else if (orig) imports.set(orig, { path: resolved, name: orig });
    }
  }
  const reexported = /\bexport\s+(?:type\s+)?\{([^}]*)\}\s+from\s*["']([^"']+)["']/g;
  while ((m = reexported.exec(source))) {
    const resolved = resolveModuleSpecifier(modulePath, m[2], paths);
    if (!resolved) continue;
    for (const part of m[1].split(",")) {
      const clean = part.trim().replace(/^type\s+/, "");
      if (!clean) continue;
      const [orig, local] = clean.split(/\s+as\s+/).map(s => s.trim());
      if (orig && local) reexports.set(local, { path: resolved, name: orig });
      else if (orig) reexports.set(orig, { path: resolved, name: orig });
    }
  }
  const decls = new Map();
  const top = /^(?:export\s+)?const\s+([A-Za-z_$][\w$]*)\s*(?::[^=\n]+)?=\s*/gm;
  while ((m = top.exec(source))) {
    const end = schemaInitializerEnd(source, top.lastIndex);
    const parsed = parseSchemaExpression(source.slice(top.lastIndex, end));
    if (parsed) decls.set(m[1], parsed);
  }
  return { path: modulePath, imports, reexports, decls };
}

/** Every shared/ module the Pages functions import, directly or transitively, at the web commit. */
function sharedModulesImportedByFunctions(functionPaths, readWeb, webPaths) {
  const queue = [...functionPaths];
  const seen = new Set(functionPaths);
  const shared = new Set();
  while (queue.length) {
    const file = queue.pop();
    const source = readWeb(file);
    if (typeof source !== "string") continue;
    for (const spec of relativeImportSpecifiers(source)) {
      const resolved = resolveModuleSpecifier(file, spec, webPaths);
      if (!resolved || seen.has(resolved)) continue;
      seen.add(resolved);
      queue.push(resolved);
      if (resolved.startsWith("shared/")) shared.add(resolved);
    }
  }
  return shared;
}

function schemaGraphFor({ roots, paths, read }) {
  const modules = new Map();
  const queue = [...roots];
  const seen = new Set();
  while (queue.length) {
    const modulePath = queue.pop();
    if (seen.has(modulePath)) continue;
    seen.add(modulePath);
    const source = read(modulePath);
    if (typeof source !== "string") continue;
    const parsed = parseSharedModule(modulePath, source, paths);
    modules.set(modulePath, parsed);
    for (const imp of [...parsed.imports.values(), ...parsed.reexports.values()]) if (!seen.has(imp.path)) queue.push(imp.path);
  }
  return { modules };
}

function resolveSchemaRef(graph, modulePath, name) {
  const mod = graph.modules.get(modulePath);
  if (!mod) return null;
  if (mod.decls.has(name)) return { module: modulePath, name };
  const imp = mod.imports.get(name) ?? mod.reexports.get(name);
  if (imp && graph.modules.has(imp.path)) return { module: imp.path, name: imp.name };
  return null;
}

/** Effective { fields: Map<name, defining module>, strict } of a schema, following base schemas and chained methods. */
function effectiveSchema(graph, modulePath, name, stack = new Set()) {
  const loc = resolveSchemaRef(graph, modulePath, name);
  if (!loc) return { known: false, fields: null, strict: null };
  const key = `${loc.module}#${loc.name}`;
  if (stack.has(key)) return { known: false, fields: null, strict: null };
  const decl = graph.modules.get(loc.module)?.decls.get(loc.name);
  if (!decl) return { known: false, fields: null, strict: null };
  const next = new Set(stack);
  next.add(key);
  let known = true;
  let fields = new Map();
  let strict = null;
  if (decl.kind === "object") {
    if (!Array.isArray(decl.ownFields)) known = false;
    else for (const field of decl.ownFields) fields.set(field, loc.module);
    strict = decl.strictSelf === true;
  } else if (decl.kind === "ref") {
    const base = effectiveSchema(graph, loc.module, decl.base, next);
    if (!base.known) known = false;
    else { fields = new Map(base.fields); strict = base.strict; }
  } else {
    known = false;
  }
  for (const op of decl.ops ?? []) {
    if (op.type === "strict") strict = true;
    else if (op.type === "passthrough") strict = false;
    else if (op.type === "unknown") known = false;
    else if (op.type === "omit") for (const k of op.keys) fields.delete(k);
    else if (op.type === "pick") { const keep = new Set(op.keys); for (const k of [...fields.keys()]) if (!keep.has(k)) fields.delete(k); }
    else if (op.type === "extend") for (const field of op.fields) fields.set(field, loc.module);
    else if (op.type === "merge") {
      const other = effectiveSchema(graph, loc.module, op.ref, next);
      if (!other.known) known = false;
      else for (const [field, origin] of other.fields) fields.set(field, origin);
    }
  }
  return { known, fields, strict };
}

/**
 * Every shared module changed between the two commits that a Pages function imports and where the API's
 * commit adds a field to a schema this web build reads strictly. Returns [{ file, module, schema, fields }].
 */
export function schemaSkewFindings({ webSha, apiSha, webPaths, apiPaths, readText }) {
  const webSet = new Set(webPaths);
  const apiSet = new Set(apiPaths);
  const readWeb = path => readText(webSha, path);
  const readApi = path => readText(apiSha, path);
  const functionPaths = [...webSet].filter(p => p.startsWith("functions/") && TS_FILE.test(p) && !TEST_FILE.test(p));
  const reachable = sharedModulesImportedByFunctions(functionPaths, readWeb, webSet);
  const changed = new Set([...reachable].filter(p => webSet.has(p) && readWeb(p) !== readApi(p)));
  if (!changed.size) return [];
  const webGraph = schemaGraphFor({ roots: [...reachable], paths: webSet, read: readWeb });
  const apiGraph = schemaGraphFor({ roots: [...reachable], paths: apiSet, read: readApi });
  const findings = new Map();
  for (const [modulePath, mod] of webGraph.modules) {
    for (const name of mod.decls.keys()) {
      const web = effectiveSchema(webGraph, modulePath, name);
      if (!web.known || web.strict !== true) continue;
      const api = effectiveSchema(apiGraph, modulePath, name);
      if (!api.known) continue;
      const added = [...api.fields.keys()].filter(field => !web.fields.has(field)).sort();
      if (!added.length) continue;
      const origins = [...new Set(added.map(field => api.fields.get(field)))].filter(origin => changed.has(origin));
      for (const file of origins.length ? origins : [modulePath]) {
        if (!changed.has(file)) continue;
        const key = `${file}|${name}|${added.join(",")}`;
        if (!findings.has(key)) findings.set(key, { file, module: modulePath, schema: name, fields: added });
      }
    }
  }
  return [...findings.values()];
}

/** The refusal reason (REL-rollback-skew shape, naming both commits and the file), or null when there is no skew. */
export function schemaSkewProblem({ webSha, apiSha, webPaths, apiPaths, readText, runUrl = "" }) {
  const findings = schemaSkewFindings({ webSha, apiSha, webPaths, apiPaths, readText });
  if (!findings.length) return null;
  const byFile = new Map();
  for (const finding of findings) {
    const key = `${finding.file}|${finding.fields.join(",")}`;
    if (!byFile.has(key)) byFile.set(key, { file: finding.file, fields: finding.fields, schemas: new Set() });
    byFile.get(key).schemas.add(finding.schema);
  }
  const details = [...byFile.values()].map(({ file, fields, schemas }) => `${file} adds ${fields.join(", ")} to ${[...schemas].sort().join(" / ")}, which this web build reads with a strict schema`).join("; ");
  const run = runUrl ? ` Run: ${runUrl}` : "";
  return `The web was NOT deployed (${SCHEMA_SKEW_LABEL}): it wanted to serve ${webSha}, and the live API ${apiSha} sends a field its Pages functions would reject - ${details}.${run}`;
}

/** A wait label for the schema-skew refusal: "50 ms" under a second, "300 s" above. */
function waitLabel(ms) {
  const safe = Math.max(0, ms);
  return safe < 1000 ? `${Math.round(safe)} ms` : `${Math.round(safe / 1000)} s`;
}

/**
 * The live API commit from /api/health/ready, with the same proof of readiness and retries as wait-api.
 * HTTP 503 is the readiness endpoint's honest "not ready yet": during a container roll the new instance
 * answers 503 `state: "validating"` until its schema validation passes (DEPLOY-validating-503), so a web
 * deploy must wait through that window rather than fail while the API is only rolling forward. The wait is
 * bounded by waitMs; every other failure (a 200 not reporting ready, any other status, no full SHA, a dropped
 * connection) fails closed after `attempts` tries, as before.
 */
export async function readLiveApiCommit({ base = LIVE_SITE, attempts = 3, intervalMs = 2_000, waitMs = 300_000, fetchImpl = fetch, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)), now = Date.now } = {}) {
  const startedAt = now();
  let last = "no attempt made";
  let failures = 0;
  for (;;) {
    let res = null;
    let body = null;
    try {
      res = await fetchImpl(`${base.replace(/\/$/, "")}/api/health/ready`, {
        headers: { "cache-control": "no-cache", accept: "application/json" },
        signal: AbortSignal.timeout(20_000),
      });
      body = await res.json().catch(() => null);
    } catch (error) {
      last = error instanceof Error ? error.message : String(error);
    }
    if (res?.status === 503) {
      const state = typeof body?.state === "string" && body.state ? body.state : "no state";
      const waited = now() - startedAt;
      if (waited >= waitMs) throw new Error(`the live API commit could not be read (the health endpoint still answered HTTP 503 "${state}" after ${waitLabel(waited)})`);
      await sleep(intervalMs);
      continue;
    }
    if (res) {
      try {
        if (res.status !== 200) throw new Error(`the health endpoint answered HTTP ${res.status}`);
        if (body?.state !== "ready") throw new Error(`the API reports "${typeof body?.state === "string" && body.state ? body.state : "no state"}", not ready`);
        const sha = typeof body?.commitSha === "string" ? body.commitSha.trim() : "";
        if (!FULL_SHA.test(sha)) throw new Error("the health endpoint reports no full commit SHA");
        return sha;
      } catch (error) {
        last = error instanceof Error ? error.message : String(error);
      }
    }
    failures += 1;
    if (failures >= attempts) throw new Error(`the live API commit could not be read (${last})`);
    await sleep(intervalMs);
  }
}

function gitText(args) {
  return execFileSync("git", args, { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
}

function gitTreePathsAt(sha) {
  return gitText(["ls-tree", "-r", "--name-only", sha, "--", "functions", "shared"])
    .split("\n").map(line => line.trim()).filter(path => TS_FILE.test(path));
}

async function runSchemaSkewCli(args) {
  const env = process.env;
  const flag = name => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] ?? "" : ""; };
  const webSha = flag("--web-sha") || env.WEB_SHA || env.RELEASE_TARGET_SHA || env.GITHUB_SHA || "";
  let apiSha = flag("--api-sha") || env.API_SHA || "";
  const summary = line => { if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `### ${plain(line)}\n`); };
  const refuse = line => {
    console.log(`::error::${line}`);
    summary(line);
    if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `refusal=${plain(line)}\n`);
    process.exitCode = 1;
  };
  if (!FULL_SHA.test(webSha)) { refuse(`The web was NOT deployed (${SCHEMA_SKEW_LABEL}): no full web commit SHA to judge (got "${webSha}")`); return; }
  if (!apiSha) {
    try {
      apiSha = await readLiveApiCommit({
        base: env.LIVE_SITE_URL || LIVE_SITE,
        attempts: 3,
        intervalMs: minutes(env.SCHEMA_SKEW_READ_INTERVAL_SECONDS, 2) * 1000,
        waitMs: minutes(env.SCHEMA_SKEW_WAIT_SECONDS, 300) * 1000,
      });
    } catch (error) {
      refuse(`The web was NOT deployed (${SCHEMA_SKEW_LABEL}): ${error instanceof Error ? error.message : String(error)}; the web deploy does not ship when it cannot compare the web build with the live API`);
      return;
    }
  }
  if (!FULL_SHA.test(apiSha)) { refuse(`The web was NOT deployed (${SCHEMA_SKEW_LABEL}): the API commit is not a full SHA (got "${apiSha}")`); return; }
  let webPaths;
  let apiPaths;
  try {
    webPaths = gitTreePathsAt(webSha);
    apiPaths = gitTreePathsAt(apiSha);
  } catch (error) {
    refuse(`The web was NOT deployed (${SCHEMA_SKEW_LABEL}): the two commits' functions/ and shared/ trees could not be read (${error instanceof Error ? error.message : String(error)})`);
    return;
  }
  const cache = new Map();
  const readText = (sha, path) => {
    const key = `${sha}:${path}`;
    if (cache.has(key)) return cache.get(key);
    let text = null;
    try { text = gitText(["show", `${sha}:${path}`]); } catch { text = null; }
    cache.set(key, text);
    return text;
  };
  const runUrl = env.GITHUB_SERVER_URL && env.GITHUB_REPOSITORY && env.GITHUB_RUN_ID ? `${env.GITHUB_SERVER_URL}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}` : "";
  const problem = schemaSkewProblem({ webSha, apiSha, webPaths, apiPaths, readText, runUrl });
  if (problem) { refuse(problem); return; }
  const verdict = `${SCHEMA_SKEW_LABEL} PASS: the web build ${webSha} and the live API ${apiSha} agree on the shared modules its Pages functions import`;
  console.log(verdict);
  summary(verdict);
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
  // QUEUE-main-light (owner, 27 Dec 2026): a push to main carries no journey lane at all, so the journeys for a
  // merge commit can only come from the pull-request run of its second parent. Weaker evidence than the same bytes
  // tested, taken under the owner's three conditions and described as what it is in the pass line.
  if (ci.journeyUnmeasured) {
    const evidence = await prJourneyEvidence({ gh, sha, jobsByRun });
    if (evidence?.state === "green") ci = evidence;
    else if (evidence?.state === "pending") return evidence;
    else if (evidence?.journeysSkipped) {
      // CI-docs-light: a documentation-only pull request reports the shards green with the "Journeys" step skipped,
      // so a docs-only merge at main's head has no run anywhere that executed a journey. Owner decision, 27 Dec:
      // carry the evidence forward across that tail, and only across documentation.
      const carried = await carriedJourneyEvidence({ gh, sha, jobsByRun });
      if (carried?.state === "green") ci = carried;
      else if (carried?.state === "pending") return carried;
      else ci = { state: "red", reason: `${ci.reason}; ${evidence.detail}; ${carried?.detail ?? "and no earlier merge in the tail carries the journeys either"}` };
    } else ci = { state: "red", reason: `${ci.reason}; ${evidence?.detail ?? `and no pull-request run of its second parent supplies the journeys either`}` };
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
  let waitedForReset = false;
  for (;;) {
    let verdict;
    try {
      verdict = await evaluateRelease({ gh, sha, target, runId, recovery, workflowSha });
      errors = 0;
    } catch (error) {
      errors++;
      verdict = { state: "error", reason: `GitHub API error: ${error instanceof Error ? error.message : String(error)}` };
      // RELEASE-gate-api-budget (28 Dec 2026): a rate limit is an answer, not a hiccup. The per-read retry already
      // refuses to re-send a 403, but this loop then re-ran the whole evaluation up to five times - which is how one
      // exhausted installation budget turned into "5 attempts in a row" and cost four more evaluations per gate.
      const status = error?.status;
      if (status === 403 || status === 429) {
        const resetAt = typeof error?.resetAt === "number" && Number.isFinite(error.resetAt) ? error.resetAt : null;
        const resetsAt = resetAt === null ? null : new Date(resetAt).toISOString();
        const rateLimited = `${verdict.reason} (rate limited: not retried)`;
        if (resetsAt === null) return { ok: false, reason: rateLimited };
        // DEPLOY-gate-limit-status (28 Dec 2026, D-5200): a reset inside the gate's remaining wait budget is worth
        // waiting for - sleep straight to it (through the same clock the gate waits on) and evaluate once more. A
        // reset beyond the budget, or a spent limit still there after that one wait, refuses at once and names it.
        const waitMs = Math.max(0, resetAt - now());
        const budgetLeft = timeoutMs - (now() - start);
        if (!waitedForReset && waitMs <= budgetLeft) {
          waitedForReset = true;
          log(`waiting: ${verdict.reason}; the limit resets at ${resetsAt}`);
          await sleep(waitMs);
          continue;
        }
        return { ok: false, reason: `${rateLimited}${verdict.reason.includes(resetsAt) ? "" : `; the limit resets at ${resetsAt}`}` };
      }
      if (errors >= MAX_API_ERRORS) return { ok: false, reason: `${verdict.reason} (${errors} attempts in a row)` };
    }
    if (verdict.state === "green") return { ok: true, reason: verdict.reason, waitedMs: now() - start };
    if (verdict.state === "red") return { ok: false, reason: verdict.reason, waitedMs: now() - start };
    if (once && verdict.state !== "error") return { ok: false, reason: `${verdict.reason}; the re-check before a production step never waits for CI` };
    const waited = now() - start;
    if (verdict.state === "missing" && waited >= appearMs) {
      return { ok: false, reason: `${verdict.reason} after ${Math.round(waited / 1000)} s. If the commit skipped CI ([skip ci]), dispatch the CI workflow on main, then re-run this workflow` };
    }
    // RELEASE-gate-still-running (29 Dec 2026): the budget used to expire mid-run and report "timed out", which
    // reads exactly like a refusal. On 29 Dec the API gate gave up after 965 s on CI run 52465844921 while that
    // run was still going (a main-push suite on this repo takes 17 to 26 minutes), so a commit with nothing wrong
    // with it was recorded as refused and production stayed on bcb56a3a9. Two changes follow: the budget is now
    // longer than a full suite, and expiring on a run that has not concluded says what happened - nothing was
    // judged, the run was still going - with the elapsed wait and the run's own state at the moment of decision.
    if (waited >= timeoutMs) {
      const elapsed = Math.round(waited / 1000);
      const budget = Math.round(timeoutMs / 1000);
      if (verdict.state === "pending") return { ok: false, pending: true, reason: `still running after ${elapsed} s of its ${budget} s wait: ${verdict.reason}. Nothing was refused: that run had not concluded` };
      return { ok: false, reason: `timed out after ${elapsed} s: ${verdict.reason}` };
    }
    log(`waiting: ${verdict.reason} (${Math.round(waited / 1000)} s of ${Math.round(timeoutMs / 1000)} s)`);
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
  // GATE-journey-repair: the id is what a failing attempt's log is read by. Null is fine: a record without an
  // assertion still names the shard and the attempt.
  id: typeof j?.id === "number" ? j.id : null,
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

/**
 * RELEASE-403-two-things (owner, 28 Dec 2026): a 403 is either a spent installation limit or a missing permission, and
 * only the first clears on a reset. Tonight we had two 403s on /compare in the same hour from two different identities -
 * a token with 4,171 reads left and the gate with none - and the refusal line could not tell them apart, so the reader
 * is named and the body's own message decides which of the two it is.
 */
export function describeGitHubFailure({ status, message, headers, reader, path }) {
  const header = name => (typeof headers?.get === "function" ? headers.get(name) : headers?.[name]) ?? null;
  const remaining = header("x-ratelimit-remaining");
  const reset = header("x-ratelimit-reset");
  const body = typeof message === "string" ? message.trim() : "";
  const exhausted = /rate limit/i.test(body) || remaining === "0";
  if (status !== 403 && status !== 429) return `HTTP ${status} for ${path} as ${reader}${body ? ` (${body.slice(0, 160)})` : ""}`;
  if (exhausted) {
    const resetsAt = reset && /^\d+$/.test(reset) ? new Date(Number(reset) * 1000).toISOString() : null;
    return `HTTP ${status} for ${path} as ${reader}: the limit is exhausted${resetsAt ? `, it resets at ${resetsAt}` : ""}${remaining !== null ? ` (x-ratelimit-remaining ${remaining})` : ""}`;
  }
  return `HTTP ${status} for ${path} as ${reader}: permission denied, not a limit${body ? ` (${body.slice(0, 160)})` : ""}`;
}

/**
 * DEPLOY-gate-limit-status (28 Dec 2026, D-5200): the reset a spent GitHub limit names, in epoch milliseconds,
 * or null. A rate-limit answer names it in x-ratelimit-reset (epoch seconds) or occasionally in its body; a
 * permission 403 names none. The gate needs this time to decide between waiting for the reset and refusing.
 */
export function limitResetTime({ status, message, headers } = {}) {
  if (status !== 403 && status !== 429) return null;
  const header = name => (typeof headers?.get === "function" ? headers.get(name) : headers?.[name]) ?? null;
  const body = typeof message === "string" ? message : "";
  const exhausted = status === 429 || /rate limit/i.test(body) || header("x-ratelimit-remaining") === "0";
  if (!exhausted) return null;
  const reset = header("x-ratelimit-reset");
  if (typeof reset === "string" && /^\d+$/.test(reset.trim())) {
    const ms = Number(reset.trim()) * 1000;
    if (Number.isFinite(ms) && ms > 0) return ms;
  }
  const named = /\b(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z)\b/.exec(body);
  if (named) {
    const ms = Date.parse(named[1]);
    if (Number.isFinite(ms)) return ms;
  }
  return null;
}

export function gitHubClient({ apiUrl, repo, token, reader = "the Actions installation token", fetchImpl = fetch, sleep = ms => new Promise(r => setTimeout(r, ms)) }) {
  const url = path => `${apiUrl.replace(/\/$/, "")}/repos/${repo}${path}`;
  const headers = { accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "user-agent": "skipwait-release-gate", ...(token ? { authorization: `Bearer ${token}` } : {}) };
  // RELEASE-gate-api-budget (28 Dec 2026): the gate asks the same compare question more than once in one process -
  // the verdict, the merge base and the file list all read /compare/<base>...<head> - and a 403 from the installation
  // rate limit is what has been refusing production deploys all night. A compare between two commits does not change
  // inside one run, so one read answers every asker, and the count is reported so the next exhaustion can be
  // attributed to a call rather than guessed at.
  const compareCache = new Map();
  const reads = { compare: 0, compareCached: 0, other: 0 };
  const stats = () => ({ ...reads, total: reads.compare + reads.compareCached + reads.other });
  const once = async (path, missingOk) => {
    const res = await fetchImpl(url(path), { headers, signal: AbortSignal.timeout(20_000) });
    if (missingOk && res.status === 404) return null;
    if (!res.ok) {
      // The body and the headers are what separate a spent limit from a missing permission; both are read before the
      // response is thrown away, and the reader is named because two identities can 403 the same endpoint in one hour.
      let message = "";
      try { message = (await res.text()).slice(0, 400); } catch { message = ""; }
      const described = describeGitHubFailure({ status: res.status, message, headers: res.headers, reader, path: path.split("?")[0] });
      // DEPLOY-gate-limit-status (D-5200): the reset time rides on the error with the HTTP status, so the gate can
      // wait for it once when it is close instead of refusing the deploy minutes before the limit clears.
      const resetAt = limitResetTime({ status: res.status, message, headers: res.headers });
      throw Object.assign(new Error(described), { status: res.status, ...(resetAt === null ? {} : { resetAt }) });
    }
    return res.json();
  };
  const get = async (path, { missingOk = false } = {}) => {
    const isCompare = path.startsWith("/compare/");
    if (isCompare && compareCache.has(path)) { reads.compareCached += 1; return compareCache.get(path); }
    let last;
    for (let attempt = 0; attempt < READ_ATTEMPTS; attempt++) {
      try {
        const value = await once(path, missingOk);
        if (isCompare) { compareCache.set(path, value); reads.compare += 1; } else { reads.other += 1; }
        return value;
      } catch (error) {
        last = error;
        if (!retryable(error?.status)) break;
        if (attempt < READ_ATTEMPTS - 1) await sleep(READ_BACKOFF_MS[Math.min(attempt, READ_BACKOFF_MS.length - 1)]);
      }
    }
    const why = last instanceof Error ? last.message : String(last);
    // DEPLOY-gate-limit-status (D-5200): the status and reset time must survive the bounded-attempt wrapper, or the
    // gate cannot tell a spent limit from a transient error and re-evaluates the whole release up to five times.
    const status = last?.status;
    const resetAt = last?.resetAt;
    throw Object.assign(new Error(`${why} (gave up after ${READ_ATTEMPTS} attempts reading ${path.split("?")[0]})`), {
      ...(typeof status === "number" ? { status } : {}),
      ...(typeof resetAt === "number" && Number.isFinite(resetAt) ? { resetAt } : {}),
    });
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
    // PROCESS-ci-main-queue (31 Dec 2026): main's commit history with each commit's tree sha, newest first, one
    // page of 100 per read, for the same-tree search that cannot rely on the newest-green-runs window holding the
    // match. The list endpoint carries the commit object, tree sha included, so one page costs one read.
    async mainCommits(page) {
      const body = await get(`/commits?sha=${RELEASE_BRANCH}&per_page=${SAME_TREE_HISTORY_PER_PAGE}&page=${page}`);
      return list(body, "commits").map(c => ({ sha: text(c?.sha, "commit sha"), tree: text(c?.commit?.tree?.sha, "commit tree sha") }));
    },
    // The parents of a commit. The merge-commit journey rule needs the second parent: that is the pull request's
    // head, and its pull-request run is where the journeys ran.
    async commitParents(sha) {
      return list((await get(`/commits/${sha}`))?.parents, "commit parents").map(p => text(p?.sha, "parent sha"));
    },
    // Every CI run of a commit, pull-request runs included. ciRuns() excludes them on purpose: a pull_request run
    // tests a merge ref, so it is never evidence about this commit's own main-line verdict. The journey lane is the
    // one place those runs are read, and this is the read.
    async ciRunsOf(sha) {
      return list((await get(`/actions/workflows/ci.yml/runs?head_sha=${sha}&per_page=100`))?.workflow_runs, "workflow_runs").map(parseRun);
    },
    // GitHub's merge base for a pair: the point the pull request's branch last shared with main.
    async mergeBase(base, head) {
      return text((await get(`/compare/${base}...${head}?per_page=1`))?.merge_base_commit?.sha, "merge base sha");
    },
    // Green CI runs on main, newest first, for the same-tree search. The caller bounds how many it reads.
    // Green pull-request CI runs, newest first, for the same-tree search (QUEUE-pr-same-tree-evidence). A
    // pull_request run tests a merge ref, so it is never this commit's own verdict; it is only ever read as the
    // evidence that the tree which landed was actually tested.
    async prRuns(limit) {
      return list((await get(`/actions/workflows/ci.yml/runs?event=pull_request&status=success&per_page=${limit}`))?.workflow_runs, "workflow_runs").map(parseRun);
    },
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
    // GATE-journey-repair (29 Dec 2026): the jobs of an earlier attempt of the same run. A re-run keeps the run id and
    // adds an attempt, so a verdict only ever sees the newest one - this is the only read that can show a repair.
    async attemptJobs(runId, attempt) {
      return list((await get(`/actions/runs/${runId}/attempts/${attempt}/jobs?per_page=100`))?.jobs, "jobs").map(parseJob);
    },
    // One job's plain-text log, for the first failing assertion. A log that cannot be read is null rather than a
    // thrown refusal: the repair is recorded either way, and a gate must not refuse over its own bookkeeping.
    async jobLog(jobId) {
      if (typeof jobId !== "number") return null;
      try {
        const res = await fetchImpl(url(`/actions/jobs/${jobId}/logs`), { headers, redirect: "follow", signal: AbortSignal.timeout(20_000) });
        if (!res.ok) return null;
        return (await res.text()).slice(0, 200_000);
      } catch {
        return null;
      }
    },
    /** RELEASE-gate-api-budget: what this process actually spent, so a refusal can name its own cost. */
    stats,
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
  // REL-api-schema-skew (D-1258): the web deploy's pre-publish comparison of its commit with the live API.
  if (args.includes("--schema-skew")) { await runSchemaSkewCli(args); return; }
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
    intervalMs: minutes(env.RELEASE_GATE_INTERVAL_SECONDS, 120) * 1000,
    sleep: ms => new Promise(resolve => setTimeout(resolve, ms)),
    log: line => console.log(line),
  });
  // GATE-dispatch (24 Dec 2026): the gate starved because the classifier lightened every commit in its window, so
  // it asks for a measurement instead of waiting for a person. Only the waiting gate asks - a --once re-check runs
  // mid-deploy, where starting a run cannot help this deploy - and a recovery names its own commit.
  let reason = result.reason;
  // RELEASE-gate-still-running (29 Dec 2026): a verdict that took twenty minutes to reach must say so, so the next
  // reader can tell a gate that answered at once from one that waited out a suite. The state it decided on is in
  // the reason already; this is the other half.
  const waitedSeconds = Math.round((result.waitedMs ?? 0) / 1000);
  if (waitedSeconds > 0 && !result.pending) reason = `${reason}; waited ${waitedSeconds} s`;
  if (!result.ok && !recovery && !once && /^unmeasured:/.test(reason)) {
    try {
      const asked = await requestMeasurement({ gh });
      if (asked.line) reason = `${reason}. ${asked.line}`;
    } catch (error) {
      reason = `${reason}. The gate could not ask for a measurement: ${error instanceof Error ? error.message : String(error)}; dispatch CI on ${RELEASE_BRANCH} by hand`;
    }
  }
  const verdict = `RELEASE GATE ${result.ok ? "PASS" : result.pending ? "STILL RUNNING" : "REFUSED"} (${recovery ? `${target} recovery` : target}): ${plain(sha) || "<no commit>"} — ${reason}`;
  const record = recovery
    ? `Recovery requested by ${plain(env.GITHUB_ACTOR)} (this attempt by ${plain(env.GITHUB_TRIGGERING_ACTOR || env.GITHUB_ACTOR)}), run ${plain(env.GITHUB_RUN_ID)} attempt ${plain(env.GITHUB_RUN_ATTEMPT)}: target ${plain(env.RECOVERY_COMMIT)}, workflow commit ${plain(env.GITHUB_SHA)}, reason: ${plain(env.RECOVERY_REASON)}`
    : null;
  if (record) console.log(record);
  console.log(result.ok ? verdict : result.pending ? `::warning::${verdict}` : `::error::${verdict}`);
  // RELEASE-gate-api-budget: the cost of this verdict, in GitHub reads. A 403 from the installation limit is what
  // refused every production deploy on 28 Dec, and without this line nobody can say which call spent the budget.
  const spent = gh.stats();
  console.log(`[release-gate] GitHub reads: ${spent.total} total, ${spent.compare} compare, ${spent.compareCached} compare served from this process's own copy, ${spent.other} other`);
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `### ${verdict}\n${record ? `${record}\n` : ""}`);
  // GATE-journey-repair: the machine-readable half. An HTML comment renders as nothing in the run summary and is one
  // line of JSON to anything that reads it, so "how often do the journeys fail and get re-run green" becomes a count
  // rather than an impression. Emitted only when there is a repair to record.
  const repairs = Array.isArray(result.repairs) ? result.repairs : [];
  if (repairs.length) {
    console.log(`[release-gate] journey repair: ${repairs.map(r => `${r.shard} failed in attempt ${r.failed_attempt} of run ${r.run_id} and passed in attempt ${r.accepted_attempt}`).join("; ")}`);
    if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `<!-- journey-repair ${JSON.stringify(repairs)} -->\n`);
    if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `journey_repairs=${JSON.stringify(repairs)}\n`);
  }
  process.exit(result.ok ? 0 : result.pending ? EXIT_STILL_RUNNING : 1);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch(error => {
    console.log(`::error::RELEASE GATE REFUSED: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  });
}
