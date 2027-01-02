#!/usr/bin/env node
// RELEASE-target-journey-tested (owner decision, 27 Dec 2026): the deploy target is the newest commit on main
// whose own tree actually executed and passed the journeys, not the newest commit whose CI is green.
//
// Why: ci.yml runs the e2e shards only for a change the classifier calls UI-relevant and not documentation-only
// (`if: docs_only != 'true' && ui_relevant != 'false'`), and a push to main never runs them at all. So a docs-only
// merge, and equally a scripts-only merge, is green with the "Journeys" step skipped: nothing anywhere tested a
// journey on that tree. The release gate refuses such a commit, correctly, and production then sits still while
// every new merge keeps the tip ahead of it.
//
// The gate is not the place to fix that - it must not be taught to believe the classifier that decided to skip the
// test. The resolver is: it walks back from the tip to the newest commit whose pull-request run really executed the
// journeys, deploys that, and reports the commits it stepped over and why. Production is then deliberately behind
// main, and says so in its own output instead of looking current.
//
// Three guards, because a resolver that quietly walks backwards is its own kind of false green:
//   1. never select a commit that is not a descendant of the deployed one - no downgrades, for any reason;
//   2. a bounded walk; nothing qualifying inside the cap refuses the deploy rather than reaching further back;
//   3. every skipped commit is reported with its reason, so a production behind main is visible, not discovered.
//
//   node scripts/releaseTarget.mjs --tip <sha> --deployed <sha> [--cap 25]
//     prints "deploy target: <sha>" and "deploy gap: ...", or exits 1 with the reason nothing qualified.
//   node scripts/releaseTarget.mjs --requested <sha> [--deployed <sha>] [--budget-ms 90000]
//     prints requested_state=qualified|pending|unchanged|refused and requested_why=<one line> for the head a run was
//     dispatched for (DEPLOY-honour-dispatched-head, DEPLOY-docs-only-head), and always exits 0.
import { isDocsOnlyPath } from "./classifyCiChange.mjs";
import { CI_WORKFLOW, RELEASE_BRANCH, REQUIRED_JOBS, gitHubClient, journeyProblem, prJourneyEvidence } from "./require-green-release.mjs";
import { journeyEvidenceFor } from "./journeyEvidence.mjs";

/** How many of main's newest green runs the walk reads before refusing. One API read per candidate. */
export const TARGET_CAP = 25;
/** How many green pull-request runs the same-tree search reads before giving up (QUEUE-pr-same-tree-target). */
export const PR_TREE_CANDIDATES = 20;
/**
 * PROCESS-ci-main-queue (31 Dec 2026): main pushes share one serialised concurrency group, so most of main's
 * newest runs are superseded (cancelled pending) before they start. The walk must still reach the newest completed
 * green main run even when more superseded pushes than the cap sit above it, so the green runs are always
 * candidates and only this many newest non-green runs are added for the identical-tree borrow.
 */
export const RECENT_UNTESTED_CANDIDATES = 5;
/**
 * RELEASE-walk-has-a-budget (28 Dec 2026): the walk costs several API reads per candidate, so a cap of 25 does not
 * fit in the step that runs it - measured 28 Dec, cap 8 took 37 s, cap 10 took 45 s, and cap 25 never finished: the
 * step was killed at 2m02s with a bare exit 1 and no output at all, which reads like a decision and is not one. The
 * walk now stops itself inside its budget and says which candidates it never reached, so a slow walk is a message
 * rather than a silence.
 */
export const WALK_BUDGET_MS = 90_000;
// A cancelled or skipped run reached no verdict: it neither qualifies a commit nor refuses one.
const NO_VERDICT = new Set(["cancelled", "skipped"]);
const FULL_SHA = /^[0-9a-f]{40}$/;

const runLabel = r => `CI run ${r.id} (${r.head_sha.slice(0, 9)})`;

/** Every required job ran on this head and passed. The same rule scripts/journeyEvidence.mjs applies to an own run. */
const requiredJobsPassed = (jobs, head) => REQUIRED_JOBS.every(name => {
  const named = jobs.filter(j => j.name === name);
  return named.length > 0 && named.every(j => j.status === "completed" && j.conclusion === "success" && j.head_sha === head);
});

/**
 * PROCESS-ci-main-queue (31 Dec 2026): CI-main-journeys made a push to main run the full suite and the journeys in
 * one shard (e2e journeys (shard 1/1)), so a completed green main push run of this commit is complete evidence about
 * its own tree - the same own-run rule the release gate reads. Under serialised main pushes most landed merges have
 * no pull-request chain of green intervening commits any more, and this own run is what makes them deployable.
 */
async function ownPushRunEvidence({ gh, sha, ownRuns }) {
  const candidates = (ownRuns ?? await gh.ciRunsOf(sha))
    .filter(r => r.path === CI_WORKFLOW && (r.event === "push" || r.event === "workflow_dispatch") && r.status === "completed" && r.conclusion === "success" && r.head_sha === sha)
    .sort((a, b) => b.id - a.id);
  for (const run of candidates) {
    const jobs = await gh.ciJobs(run.id);
    if (!requiredJobsPassed(jobs, sha)) continue;
    if (journeyProblem(jobs, sha, `CI run ${run.id}`)) continue;
    return { qualified: true, run, head: sha, why: `its own CI run ${run.id} tested this exact tree with the required jobs and the journeys executed` };
  }
  return null;
}

/** Why this merge commit's own tree did not execute the journeys, in one clause. */
async function skipReason({ gh, sha, first }) {
  const files = await gh.compareFiles(first, sha);
  if (files.length && files.length < 300 && files.every(f => isDocsOnlyPath(f))) {
    return "documentation only, so the CI classifier sent it down the docs-only path and no journey ran on it";
  }
  return "its pull-request run did not execute the journeys (not a UI-relevant change), so nothing tested a journey on it";
}

/**
 * Did this commit's own tree actually run the journeys? Its own completed CI run is asked first - a merge-queue run
 * of the merged tree, or a main push run (which runs the full suite and the journeys in one shard since
 * CI-main-journeys). An older merge commit whose push run predates that may still answer with the pull-request run
 * of its second parent.
 */
export async function journeyEvidence({ gh, sha }) {
  // MERGE-QUEUE-evidence (29 Dec 2026): with a merge queue, GitHub tests the merged tree on a gh-readonly-queue
  // branch and then advances main to exactly that commit. The commit's own merge_group run is therefore evidence
  // about its own bytes - strictly better than a pull request's run of a tree that differs by whatever entered the
  // queue ahead of it. The release gate already accepts such a run (releaseEvidence: RELEASE_EVENTS plus
  // MERGE_QUEUE_BRANCH); this is the resolver reading the same rule, so enabling the queue does not leave the
  // resolver refusing every queue merge. A skipped journey lane is still not evidence: journeyProblem applies.
  const own = await gh.ciRunsOf(sha);
  const queued = own
    .filter(r => r.path === CI_WORKFLOW && r.event === "merge_group" && /^gh-readonly-queue\//.test(r.head_branch ?? "") && r.status === "completed" && r.conclusion === "success")
    .sort((a, b) => b.id - a.id)[0];
  if (queued) {
    const jobs = await gh.ciJobs(queued.id);
    if (!journeyProblem(jobs, sha, `merge-queue CI run ${queued.id}`)) {
      return { qualified: true, run: queued, head: sha, why: `its own merge-queue CI run ${queued.id} tested this exact tree with the journeys executed` };
    }
  }
  const ownPush = await ownPushRunEvidence({ gh, sha, ownRuns: own });
  if (ownPush) return ownPush;
  const parents = await gh.commitParents(sha);
  if (parents.length !== 2) {
    // RELEASE-evidence-one-function (owner, 31 Dec 2026): a squash commit has no pull request to name it, but its
    // bytes were tested by one - the question is the tree, not the parentage. This branch used to refuse here, which
    // is why every squash merge on main was unreachable by the walk (30-31 Dec 2026: "no commit among main's newest
    // 25 has journey evidence", all 25 examined). The answer now comes from the one implementation the gate uses too.
    const evidence = await journeyEvidenceFor({ gh, sha });
    return evidence.qualified
      ? { qualified: true, run: evidence.run, head: evidence.head, verdict: evidence.verdict, why: evidence.why }
      : { qualified: false, verdict: evidence.verdict, why: evidence.why };
  }
  const [first, head] = parents;
  const prRuns = (await gh.ciRunsOf(head)).filter(r => r.path === CI_WORKFLOW && r.event === "pull_request" && r.head_sha === head && r.status === "completed");
  const tested = prRuns.filter(r => r.conclusion === "success").sort((a, b) => b.id - a.id)[0];
  if (!tested) return { qualified: false, why: "its pull request has no completed green CI run, so no journey ran on it" };
  const jobs = await gh.ciJobs(tested.id);
  if (journeyProblem(jobs, head, `pull-request CI run ${tested.id}`)) return { qualified: false, why: await skipReason({ gh, sha, first }) };
  // RELEASE-target-gate-agreement (28 Dec 2026): the pull request's journeys are only half of the gate's rule. It
  // also requires every main commit between that run's merge base and this merge's first parent to have its own
  // green CI run, and a red one there refuses the merge. On 28 Dec this resolver selected 6c7e4dba1 on the
  // pull-request journeys alone, the gate then refused it for e42b3b3a0's red run, and the deploy could never pass:
  // the catch-up kept dispatching and nothing shipped. Asking the gate's own evidence here means the thing that
  // chooses a target and the thing that judges it read one rule, and the resolver steps over what the gate would
  // refuse rather than handing it over to be refused.
  const evidence = await prJourneyEvidence({ gh, sha, jobsByRun: new Map() });
  if (evidence.state === "green") return { qualified: true, run: tested, head };
  return { qualified: false, why: evidence.detail ?? evidence.reason ?? "the gate's own journey evidence refused this merge" };
}

/**
 * QUEUE-pr-same-tree-target (28 Dec 2026): main moves faster than a push CI run finishes, so the newest merge commit
 * usually has no completed run of its own and the resolver shipped a target ten first-parent merges old (28 Dec:
 * "shipped 47ba2763e (10 first-parent merges behind main tip cacfe9dda)"). The merge commit's tree IS the tree the
 * pull request's merge ref tested, so a green pull-request run of that identical tree is evidence about the bytes
 * that landed - but only when it actually EXECUTED the journeys. Two PRs on 28 Dec were green with the "Journeys"
 * step skipped by the ui_relevant filter, and a green that ran nothing is not evidence that a UI change works, so
 * journeyProblem applies here unchanged and a skipped-journey run is stepped over, never borrowed.
 */
export async function sameTreePrEvidence({ gh, sha, cap = PR_TREE_CANDIDATES, expired = () => false }) {
  // RELEASE-evidence-one-function (owner, 31 Dec 2026): the same-tree search is one implementation now, in
  // scripts/journeyEvidence.mjs, imported by the gate as well. The cap and the budget stay this caller's, because
  // the walk owns how much it is willing to spend.
  const evidence = await journeyEvidenceFor({ gh, sha, mainCap: cap, prCap: cap, expired });
  return evidence.qualified
    ? { qualified: true, run: evidence.run, head: evidence.head, verdict: evidence.verdict, why: evidence.why }
    : { qualified: false, verdict: evidence.verdict, why: evidence.why };
}

/**
 * RELEASE-head-first (28 Dec 2026): main's head is the target almost every time, and reading it first costs one list
 * read plus the head's own runs instead of building a 25-candidate list and walking it. On 28 Dec the walk hit its
 * 90-second budget after 17 of 25 candidates because the API pool was exhausted, and production stayed pinned at
 * 66e0c00c5 with nothing wrong with the code. This is the fast path only: when head does not qualify, the walk below
 * runs exactly as it did, with the same cap and the same budget, because head-only would turn "the newest commit has
 * a red check" into "nothing deploys until someone fixes it".
 */
async function headTarget({ gh, deployed, isAncestor }) {
  const newest = (await gh.recentMainRuns(1)).filter(r => r.path === CI_WORKFLOW && r.head_branch === RELEASE_BRANCH)[0];
  if (!newest) return null;
  const sha = newest.head_sha;
  if (sha === deployed) return { target: sha, gap: [], nothingOwed: true };
  if (!isAncestor(deployed, sha)) return null;
  const own = (await gh.ciRunsOf(sha)).filter(r => r.path === CI_WORKFLOW && r.event !== "pull_request");
  if (!own.some(r => r.status === "completed" && r.conclusion === "success")) return null;
  const evidence = await journeyEvidence({ gh, sha });
  if (!evidence.qualified) return null;
  return { target: sha, gap: [], run: runLabel(evidence.run) };
}

/**
 * The newest commit on main whose own tree executed the journeys, or null when none qualifies inside the cap.
 * `isAncestor(a, b)` is true when a is an ancestor of b; it is injected so the selection can be tested without git.
 */
/**
 * RELEASE-walk-reads-once (29 Dec 2026): a walk re-reads the same objects for candidate after candidate - the first
 * parent of one candidate is the candidate after it, a merge's first-parent chain back to its pull request's merge
 * base overlaps the next merge's, and one pull request's jobs are read once per merge that borrows them. On 28 Dec
 * that cost 223 reads for 11 candidates, about 20 each, and the walk spent its whole 90s budget 16 candidates short
 * of the fix production was waiting for (deploy run 52360066219). Memoizing the read calls changes no decision: the
 * same read answers the same question for the length of one walk, and a cached read is not counted, so the budget
 * buys candidates instead of repeats.
 */
const WALK_READS = new Set(["commitParents", "ciRunsOf", "ciJobs", "commitTree", "compareFiles", "mergeBase", "prRuns", "recentMainRuns", "greenMainRuns"]);

function memoizedReads(gh) {
  const cache = new Map();
  return new Proxy(gh, {
    get(target, property) {
      const value = target[property];
      if (typeof value !== "function" || !WALK_READS.has(property)) return value;
      return (...args) => {
        const key = `${String(property)}:${args.map(arg => String(arg)).join(":")}`;
        const hit = cache.get(key);
        if (hit) return hit;
        const pending = Promise.resolve()
          .then(() => value.apply(target, args))
          .catch(error => { cache.delete(key); throw error; });
        cache.set(key, pending);
        return pending;
      };
    },
  });
}

export async function journeyTestedMainTarget({ gh, deployed, isAncestor, cap = TARGET_CAP, budgetMs = WALK_BUDGET_MS, now = Date.now }) {
  if (!FULL_SHA.test(deployed ?? "")) throw new Error("the deployed commit must be a full 40-character SHA");
  // Count what this costs. A walk that runs out of time should say how much it spent, not only what it never reached:
  // on 28 Dec the message named the symptom and left the cause to be inferred from a separate rate-limit measurement.
  let reads = 0;
  const counted = new Proxy(gh, {
    get(target, property) {
      const value = target[property];
      if (typeof value !== "function") return value;
      return (...args) => { reads += 1; return value.apply(target, args); };
    },
  });
  gh = memoizedReads(counted);
  const head = await headTarget({ gh, deployed, isAncestor });
  if (head) return head;
  const green = (await gh.greenMainRuns(cap))
    .filter(r => r.path === CI_WORKFLOW && r.head_branch === RELEASE_BRANCH && r.status === "completed" && r.conclusion === "success")
    .sort((a, b) => b.id - a.id)
    .slice(0, cap);
  const greenHeads = new Set(green.map(r => r.head_sha));
  // QUEUE-pr-same-tree-target (28 Dec 2026): the candidates are main's newest commits, not only the ones whose push
  // run already finished green. A commit whose own run has not concluded may still be the target when an identical
  // tree was tested by a pull-request run that executed the journeys; a commit whose own run concluded red never is.
  const recent = (await gh.recentMainRuns(cap))
    .filter(r => r.path === CI_WORKFLOW && r.head_branch === RELEASE_BRANCH)
    .sort((a, b) => b.id - a.id);
  // PROCESS-ci-main-queue (31 Dec 2026): with serialised main pushes most of main's newest runs are superseded
  // (cancelled pending) before they start, so slicing the union of recent and green to `cap` dropped the newest
  // completed green run behind them. Green runs are always kept; only the newest few non-green runs join them for
  // the identical-tree borrow.
  const untestedRecent = recent.filter(r => !greenHeads.has(r.head_sha)).slice(0, RECENT_UNTESTED_CANDIDATES);
  const candidates = [];
  const seen = new Set();
  for (const r of [...green, ...untestedRecent].sort((a, b) => b.id - a.id)) {
    if (seen.has(r.head_sha)) continue;
    seen.add(r.head_sha);
    candidates.push({ sha: r.head_sha, green: greenHeads.has(r.head_sha) });
  }
  const gap = [];
  const startedAt = now();
  const expired = () => now() - startedAt >= budgetMs;
  let reached = 0;
  let stoppedAt = null;
  for (const [index, candidate] of candidates.entries()) {
    if (expired()) { stoppedAt = index; break; }
    reached += 1;
    const sha = candidate.sha;
    // Production already runs this commit: nothing is owed, and the caller decides what that means.
    if (sha === deployed) return { target: sha, gap, nothingOwed: true };
    // Guard 1: never a downgrade. A commit production does not descend from is never a target.
    if (!isAncestor(deployed, sha)) {
      gap.push({ sha, why: `not a descendant of the deployed ${deployed.slice(0, 9)}, so deploying it would go backwards` });
      continue;
    }
    if (candidate.green) {
      const evidence = await journeyEvidence({ gh, sha });
      // RELEASE-walk-cost-is-visible (owner, 28 Dec 2026): the truncation message already counts its reads, so a
      // walk that stops inside its budget says nothing about how close it was - and 65 s of a 90 s budget on a
      // quiet pool is the warning, not the truncation that comes after it. The successful walk reports the same
      // numbers the truncation would.
      if (evidence.qualified) {
        return {
          target: sha, gap, run: runLabel(evidence.run),
          walk: { examined: gap.length + 1, candidates: candidates.length, reads, elapsedMs: now() - startedAt, budgetMs },
        };
      }
      gap.push({ sha, why: evidence.why });
      continue;
    }
    // Not a completed green run of its own. A run that concluded red decides against the commit, exactly as before:
    // only a commit whose CI has not concluded may borrow an identical tree's evidence.
    const own = (await gh.ciRunsOf(sha)).filter(r => r.path === CI_WORKFLOW && r.event !== "pull_request");
    if (own.some(r => r.status === "completed" && !NO_VERDICT.has(r.conclusion ?? ""))) {
      gap.push({ sha, why: "its own CI concluded without success, so it is not a target" });
      continue;
    }
    const evidence = await sameTreePrEvidence({ gh, sha, expired });
    if (evidence.qualified) {
      return {
        target: sha, gap, run: runLabel(evidence.run), sameTree: true,
        walk: { examined: gap.length + 1, candidates: candidates.length, reads, elapsedMs: now() - startedAt, budgetMs },
      };
    }
    const noVerdict = own.length > 0 && own.every(r => r.status === "completed" && NO_VERDICT.has(r.conclusion ?? ""));
    gap.push({ sha, why: noVerdict
      ? `its own CI run reached no verdict (${own.map(r => r.conclusion ?? "no verdict").join(", ")}); it is stepped over, not refused: a later completed green main run tests a tree that includes it`
      : evidence.why });
  }
  // The budget stopped the walk: name what it never reached, so a slow walk is never mistaken for a verdict.
  if (stoppedAt !== null) {
    const unreached = candidates.slice(stoppedAt);
    return {
      target: null,
      gap: [...gap, ...unreached.map(c => ({ sha: c.sha, why: `not reached: the walk stopped at its ${Math.round(budgetMs / 1000)}s budget` }))],
      refused: `the walk stopped at its ${Math.round(budgetMs / 1000)}s budget after ${reached} of ${candidates.length} candidate${candidates.length === 1 ? "" : "s"} and ${reads} GitHub reads; not reached: ${unreached.map(c => c.sha.slice(0, 9)).join(", ")}`,
      budgetExhausted: true,
    };
  }
  // Guard 2: the cap refuses rather than reaching further back.
  return { target: null, gap, refused: candidates.length >= cap ? `no commit among main's newest ${cap} has journey evidence` : "no commit on main has journey evidence" };
}

/**
 * DEPLOY-honour-dispatched-head (incident #7856; owner fix shape, docs/deploy-target-mismatch.md, 1 Jan 2027): the
 * verdict on the one commit a Deploy API run was dispatched for. resolve-target ships that commit or refuses it and
 * says why; it no longer ships a different commit and lets the verdict step find out afterwards.
 *
 * The evidence is the walk's and the release gate's, for one candidate:
 *   qualified  its own completed green CI run executed the required jobs and the journeys, or a pull-request run of
 *              the identical tree did;
 *   pending    its own CI run has not concluded yet. It is honoured: the release gate already waits for that run and
 *              refuses anything but green with the journeys executed, so nothing untested can ship through this;
 *   unchanged  production is an ancestor of it and every file between them is documentation, so production already
 *              serves it and nothing is owed (DEPLOY-docs-only-head); asked first, when the deployed commit is given;
 *   refused    its own run concluded without success, concluded green without executing the journeys, or was
 *              superseded before it started (cancelled or skipped) with no identical tested tree to borrow - so
 *              nothing will ever test it. The reason names the run.
 * Ancestry (is production behind, ahead, diverged?) is not decided here: scripts/deployTargetDecision.mjs decides it
 * with the workflow's own git answers, beside this verdict.
 */
export async function requestedHeadVerdict({ gh, requested, deployed = "", isAncestor = null, expired = () => false }) {
  if (!FULL_SHA.test(requested ?? "")) {
    return { state: "refused", why: `the requested head "${requested ?? ""}" is not a full 40-character sha` };
  }
  // DEPLOY-docs-only-head (1 Jan 2027): Deploy API run 53132737962 was dispatched for the documentation-only tip
  // 2abea61b44 and refused, although production 032e950143 already served every byte it changed: light 4 went red,
  // only documentation could land, and every later dispatch was documentation-only and refused the same way. When
  // production is an ancestor of the head and every file between them is documentation by the CI classifier's own
  // rule, production already serves the head, so nothing is owed - the outcome before PR #7924, when the resolver
  // landed on production as the newest journey-tested commit. It is asked before the head's own run, so a
  // documentation merge never waits for or rebuilds the container. An empty or possibly truncated comparison (the
  // compare API stops at 300 files) proves nothing and falls through to the head's own evidence.
  if (FULL_SHA.test(deployed ?? "") && deployed !== requested && typeof isAncestor === "function" && isAncestor(deployed, requested)) {
    const files = await gh.compareFiles(deployed, requested);
    if (files.length > 0 && files.length < 300 && files.every(f => isDocsOnlyPath(f))) {
      return {
        state: "unchanged",
        why: `production ${deployed.slice(0, 9)} already serves everything it changes: every file between them is documentation (${files.length} file${files.length === 1 ? "" : "s"})`,
      };
    }
  }
  const own = (await gh.ciRunsOf(requested)).filter(r => r.path === CI_WORKFLOW && r.event !== "pull_request" && r.head_sha === requested);
  const concluded = own.filter(r => r.status === "completed");
  if (concluded.some(r => r.conclusion === "success")) {
    const evidence = await journeyEvidence({ gh, sha: requested });
    if (evidence.qualified) return { state: "qualified", run: evidence.run, why: evidence.why ?? `its own ${runLabel(evidence.run)} tested this exact tree with the journeys executed` };
    return { state: "refused", why: evidence.why };
  }
  const red = concluded.filter(r => !NO_VERDICT.has(r.conclusion ?? "")).sort((a, b) => b.id - a.id)[0];
  if (red) return { state: "refused", why: `its own CI run ${red.id} concluded ${red.conclusion ?? "without a conclusion"}, so it is not a target` };
  const sameTree = await sameTreePrEvidence({ gh, sha: requested, expired });
  if (sameTree.qualified) return { state: "qualified", run: sameTree.run, why: sameTree.why ?? `an identical tree was tested by ${runLabel(sameTree.run)} with the journeys executed` };
  const running = own.filter(r => r.status !== "completed").sort((a, b) => b.id - a.id)[0];
  if (running) {
    return { state: "pending", run: running, why: `its own CI run ${running.id} is ${running.status}; the release gate waits for it and refuses anything but green with the journeys executed` };
  }
  if (concluded.length) {
    return { state: "refused", why: `its own CI run reached no verdict (${concluded.map(r => `${r.id} ${r.conclusion ?? "no verdict"}`).join(", ")}) and no identical tree was tested with the journeys, so nothing will ever test it` };
  }
  return { state: "refused", why: `it has no CI run of its own and no identical tree was tested with the journeys${sameTree.why ? ` (${sameTree.why})` : ""}` };
}

/** What the CLI writes: the bare sha on stdout (the caller captures it), the human lines on stderr. */
export function targetLines(result) {
  const line = gapLine(result);
  const stderr = line ? [`deploy gap: ${line}`] : [];
  return { stdout: result.target ?? "", stderr, summary: `- deploy target: \`${result.target}\`${stderr.length ? `\n- ${stderr.join("\n- ")}` : ""}\n` };
}

/** One line per skipped commit, for the deploy output. */
export function gapLine({ target, gap }) {
  if (!gap.length) return "";
  return `${gap.length} main commit${gap.length === 1 ? "" : "s"} skipped ahead of ${target.slice(0, 9)}: ${gap.map(g => `${g.sha.slice(0, 9)} (${g.why})`).join("; ")}`;
}

async function main() {
  const args = process.argv.slice(2);
  const arg = name => { const at = args.indexOf(name); return at >= 0 ? args[at + 1] ?? "" : ""; };
  const deployed = arg("--deployed");
  const cap = Number(arg("--cap")) > 0 ? Number(arg("--cap")) : TARGET_CAP;
  const budgetMs = Number(arg("--budget-ms")) > 0 ? Number(arg("--budget-ms")) : WALK_BUDGET_MS;
  const env = process.env;
  const gh = gitHubClient({ apiUrl: env.GITHUB_API_URL || "https://api.github.com", repo: env.GITHUB_REPOSITORY ?? "", token: env.GITHUB_TOKEN });
  // DEPLOY-honour-dispatched-head: `--requested <sha>` answers for the one commit the run was dispatched for, as
  // key=value lines the workflow reads. It always exits 0: the decision script owns the failure, and a read error is
  // a refusal with the error as its reason rather than a bare exit the log cannot explain.
  if (args.includes("--requested")) {
    const requested = arg("--requested");
    const startedAt = Date.now();
    const { execFileSync } = await import("node:child_process");
    const isAncestor = (a, b) => { try { execFileSync("git", ["merge-base", "--is-ancestor", a, b], { stdio: "ignore" }); return true; } catch { return false; } };
    const verdict = await requestedHeadVerdict({ gh: memoizedReads(gh), requested, deployed, isAncestor, expired: () => Date.now() - startedAt >= budgetMs })
      .catch(error => ({ state: "refused", why: `the requested head's CI could not be read: ${error instanceof Error ? error.message : String(error)}` }));
    const oneLine = value => String(value ?? "").replace(/\s+/g, " ").trim();
    console.log(`requested_state=${verdict.state}`);
    console.log(`requested_why=${oneLine(verdict.why)}`);
    console.error(`deploy requested ${requested}: ${verdict.state} - ${oneLine(verdict.why)}`);
    return;
  }
  const { execFileSync } = await import("node:child_process");
  const isAncestor = (a, b) => { try { execFileSync("git", ["merge-base", "--is-ancestor", a, b], { stdio: "ignore" }); return true; } catch { return false; } };
  const result = await journeyTestedMainTarget({ gh, deployed, isAncestor, cap, budgetMs });
  if (!result.target) {
    // RESOLVE-failure-is-loud (28 Dec 2026): the caller captures this script's stdout into a shell variable, so a
    // message on stdout is swallowed into the target string and never reaches the log - and with `set -e` the
    // non-zero exit then killed the step before the workflow could print its own BLOCKED line. A failed resolve was
    // therefore a bare exit 1 with no output at all (Deploy API run 52208019749). The reason goes to stderr, which
    // the log keeps, and stdout stays the sha and nothing else.
    console.error(`::error::deploy target: none - ${result.refused}${result.gap.length ? ` (${gapLine({ target: deployed, gap: result.gap })})` : ""}`);
    process.exit(1);
  }
  // The caller captures this script's stdout into a shell variable, so stdout is the sha and nothing else. A
  // "deploy target: " prefix or a gap line here becomes part of the target string and the deploy decision then
  // refuses a sha it cannot parse - which is exactly what happened on the first dispatch (18:26Z, run 52152130587:
  // "no readable green main commit" with a target of "deploy target: deploy target: 2af99eadf...\ndeploy gap: ...").
  // The human lines go to stderr, where they still land in the run log.
  const lines = targetLines(result);
  console.log(lines.stdout);
  if (result.walk) {
    const { examined, candidates, reads, elapsedMs, budgetMs: budget } = result.walk;
    console.error(`deploy walk: examined ${examined} of ${candidates} candidate${candidates === 1 ? "" : "s"} in ${reads} GitHub reads and ${(elapsedMs / 1000).toFixed(1)}s of its ${Math.round(budget / 1000)}s budget`);
  }
  for (const line of lines.stderr) console.error(line);
  if (env.GITHUB_STEP_SUMMARY) {
    const { appendFileSync } = await import("node:fs");
    appendFileSync(env.GITHUB_STEP_SUMMARY, lines.summary);
  }
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  main().catch(error => {
    console.error(`::error::deploy target: none - ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  });
}
