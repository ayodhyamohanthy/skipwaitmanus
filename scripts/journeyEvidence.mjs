// One question, one implementation: does a run exist whose tested tree is byte-identical to this commit's tree, and
// whose journeys actually executed?
//
// It was answered three times before - scripts/releaseTarget.mjs journeyEvidence refused a single-parent commit
// outright, its sameTreePrEvidence searched pull-request runs, and scripts/require-green-release.mjs sameTreeVerdict
// searched main runs and then pull-request runs - and the three drifted. On 30 Dec 2026 the gate accepted a squash
// commit's identical-tree evidence (#7187) while the resolver went on refusing the same commit ("it is not a merge
// commit, so no pull-request run identifies its journeys"), so production could not reach it: the walk examined all
// 25 candidates, found none it would accept, and refused to deploy at all. Parentage was never the question; the
// tree was. Both callers import this, and a squash commit is judged by its bytes like anything else.
//
// The verdicts are named, because "qualified: false" with a string beside it is how three copies drifted apart:
//   qualified              - a run of this exact commit tested this tree and executed the journeys;
//   qualified-by-same-tree - another commit's run tested a byte-identical tree and executed the journeys;
//   refused-red            - a run of this tree reached a verdict, and it was not success;
//   refused-untested       - nothing tested these bytes with the journeys executed.
//
// Read a refusal as a statement about one tree, not about the pipeline. The walk starts at the newest commit and
// stops at the newest one it can accept, so a refused commit costs a commit, not the deploy: production ships the
// newest tree a run tested and everything newer waits for a run of its own tree. Measured on 31 Dec 2026, the walk
// examined 8 of 25 candidates and shipped 6537e8e00 with seven commits above it refused: three docs-only merges
// whose lightened CI never ran the journeys, three queue merges whose pull-request runs had tested an older base,
// and one test-only squash. "Refused" there meant "these bytes were never tested", not "the deploy is broken".
import { CI_WORKFLOW, REQUIRED_JOBS, RELEASE_BRANCH, journeyProblem } from "./require-green-release.mjs";

export const JOURNEY_VERDICT = Object.freeze({
  QUALIFIED: "qualified",
  QUALIFIED_BY_SAME_TREE: "qualified-by-same-tree",
  REFUSED_RED: "refused-red",
  REFUSED_UNTESTED: "refused-untested",
});

/** How many green runs of each kind this reads before giving up. One API read per candidate. */
export const TREE_EVIDENCE_CANDIDATES = 20;

// A cancelled or skipped run reached no verdict: it neither qualifies a commit nor refuses one.
const NO_VERDICT = new Set(["cancelled", "skipped"]);
const runName = r => `CI run ${r.id} (${r.run_attempt ?? 1}, ${r.event ?? "unknown"})`;

/** Every required job ran on this head and passed. The same rule the gate applies to a main run. */
function requiredJobsPassed(jobs, head) {
  return REQUIRED_JOBS.every(name => {
    const named = jobs.filter(j => j.name === name);
    return named.length > 0 && named.every(j => j.status === "completed" && j.conclusion === "success" && j.head_sha === head);
  });
}

/**
 * The one answer. `cap` bounds each search, `expired` lets a caller with a time budget stop between reads, and
 * `jobsByRun` lets a caller that already read a run's jobs lend them instead of paying for them again.
 */
export async function journeyEvidenceFor({ gh, sha, jobsByRun = new Map(), mainCap = TREE_EVIDENCE_CANDIDATES, prCap = TREE_EVIDENCE_CANDIDATES, expired = () => false }) {
  const jobsFor = async id => jobsByRun.get(id) ?? (await gh.ciJobs(id));
  // 1. This commit's own run. A merge-queue run tests the merged tree itself, so it is the strongest evidence there
  //    is; a push run counts only when it really executed the journeys, which main pushes do not.
  const own = (await gh.ciRunsOf(sha)).filter(r => r.path === CI_WORKFLOW && r.status === "completed" && r.conclusion === "success" && r.head_sha === sha);
  for (const run of own.sort((a, b) => b.id - a.id)) {
    const jobs = await jobsFor(run.id);
    if (!requiredJobsPassed(jobs, sha)) continue;
    if (journeyProblem(jobs, sha, runName(run))) continue;
    return {
      verdict: JOURNEY_VERDICT.QUALIFIED,
      qualified: true,
      run,
      head: sha,
      why: `its own ${runName(run)} tested this exact tree with the journeys executed`,
    };
  }
  const tree = await gh.commitTree(sha);
  if (!tree) {
    return { verdict: JOURNEY_VERDICT.REFUSED_UNTESTED, qualified: false, why: "its tree sha could not be read, so no identical tree could be matched" };
  }
  // 2. A green main run whose commit carries the identical tree.
  const mainRuns = (await gh.greenMainRuns(mainCap))
    .filter(r => r.path === CI_WORKFLOW && r.status === "completed" && r.conclusion === "success" && r.head_sha !== sha && r.head_branch === RELEASE_BRANCH)
    .sort((a, b) => b.id - a.id)
    .slice(0, mainCap);
  for (const run of mainRuns) {
    if (expired()) return { verdict: JOURNEY_VERDICT.REFUSED_UNTESTED, qualified: false, why: "the same-tree search stopped at the walk's time budget before it finished" };
    if ((await gh.commitTree(run.head_sha)) !== tree) continue;
    const jobs = await jobsFor(run.id);
    if (!requiredJobsPassed(jobs, run.head_sha)) continue;
    if (journeyProblem(jobs, run.head_sha, runName(run))) continue;
    return {
      verdict: JOURNEY_VERDICT.QUALIFIED_BY_SAME_TREE,
      qualified: true,
      run,
      head: run.head_sha,
      why: `its tree ${tree} is byte-identical to ${run.head_sha}, which ${runName(run)} tested green with the journeys executed`,
    };
  }
  // 3. A green pull-request run whose merge ref carries the identical tree - the case a squash commit lives on.
  const prRuns = (await gh.prRuns(prCap))
    .filter(r => r.path === CI_WORKFLOW && r.event === "pull_request" && r.status === "completed" && r.conclusion === "success")
    .sort((a, b) => b.id - a.id)
    .slice(0, prCap);
  for (const run of prRuns) {
    if (expired()) return { verdict: JOURNEY_VERDICT.REFUSED_UNTESTED, qualified: false, why: "the same-tree search stopped at the walk's time budget before it finished" };
    if ((await gh.commitTree(run.head_sha)) !== tree) continue;
    const jobs = await jobsFor(run.id);
    if (!requiredJobsPassed(jobs, run.head_sha)) continue;
    if (journeyProblem(jobs, run.head_sha, runName(run))) continue;
    return {
      verdict: JOURNEY_VERDICT.QUALIFIED_BY_SAME_TREE,
      qualified: true,
      run,
      head: run.head_sha,
      why: `its tree ${tree} is byte-identical to the pull request's merge ref ${run.head_sha}, which ${runName(run)} tested with the journeys executed`,
    };
  }
  // 4. Nothing qualified. Was that because these bytes were tested and failed, or because nothing tested them?
  const verdictRuns = (await gh.ciRunsOf(sha)).filter(r => r.path === CI_WORKFLOW && r.status === "completed" && !NO_VERDICT.has(r.conclusion ?? ""));
  if (verdictRuns.some(r => r.conclusion !== "success")) {
    return {
      verdict: JOURNEY_VERDICT.REFUSED_RED,
      qualified: false,
      why: `a run of this tree concluded without success (${verdictRuns.filter(r => r.conclusion !== "success").map(r => runName(r)).join(", ")}), so it is not a target`,
    };
  }
  return {
    verdict: JOURNEY_VERDICT.REFUSED_UNTESTED,
    qualified: false,
    why: "no green pull-request run of an identical tree executed the journeys, so its bytes were never tested",
  };
}
