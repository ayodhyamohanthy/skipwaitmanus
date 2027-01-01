// The merge decision for a Dependabot pull request, made when its CI finishes rather than when it opens.
//
// The old shape armed GitHub auto-merge at PR-open time. That cannot be tree-safe: at open the merge tree has
// not run, so a gate that merges only on a tested tree would never merge anything, and arming auto-merge lets
// GitHub decide later, on a base that may have moved, without re-testing the merge ref. So eligibility is
// recorded once as a label, and this decides the merge on a `check_suite: completed` event, when there is
// something to decide.
//
// Every guard here fails closed: the job does nothing and a person merges the PR. That is the safe direction
// for a job that can merge, and it is the direction a change in GitHub's payload shape takes us.
import { MERGE_TREE, mergeTreeVerdict } from "./mergeTreeGate.mjs";

export const DEPENDABOT_LOGIN = "dependabot[bot]";
export const DEPENDABOT_LABEL = "dependabot-automerge";
/** Written by the decide step when a group carries a runtime dependency: the journey job becomes required. */
export const NEEDS_JOURNEY_LABEL = "dependabot-needs-journey";
/** The CI job that runs the journeys on a pull request. Required only for the label above. */
export const JOURNEY_JOB = "e2e journeys";

/**
 * `pull` is GitHub's pull object; `tip` is main's current tip; `checks` are the check runs on the pull request's
 * merge commit; `suiteChecks` are the check runs in the suite that just completed (names only are used).
 * Returns `{ act, verdict, reason, head }`: `act` is true only when this suite, this pull request and this tree
 * all say the same thing - merge it now.
 */
export function dependabotMergeDecision({ pull, tip, checks = [], suiteChecks = [], required, label = DEPENDABOT_LABEL } = {}) {
  const head = pull?.head?.sha;
  // Guard 1: nothing to do for a pull request that is already finished. This runs before any gate read, so a
  // second suite completing for the same head finds the merge done and exits instead of racing the first.
  if (!pull || pull.state !== "open" || pull.merged === true) return { act: false, verdict: null, reason: "not an open pull request", head };
  // Guard 2: only Dependabot's own, and only the ones the decide step marked eligible.
  if (pull.user?.login !== DEPENDABOT_LOGIN) return { act: false, verdict: null, reason: "not a Dependabot pull request", head };
  const labels = (Array.isArray(pull.labels) ? pull.labels : []).map(entry => (typeof entry === "string" ? entry : entry?.name));
  if (!labels.includes(label)) return { act: false, verdict: null, reason: `no ${label} label`, head };
  // Guard 3: only the suite that carries the work. A completed suite from an unrelated workflow says nothing
  // about this tree, and acting on it would merge on someone else's checks.
  const names = new Set((Array.isArray(suiteChecks) ? suiteChecks : []).map(check => check?.name).filter(Boolean));
  const requiredNames = Array.isArray(required) && required.length ? required : ["typecheck", "unit + component + route tests", "production build"];
  if (!requiredNames.some(name => names.has(name))) {
    return { act: false, verdict: null, reason: "this suite carries none of the required jobs", head };
  }
  // DEPENDABOT-group-journey (owner, 1 Jan 2027): a group carrying a runtime dependency merges as one change, so its
  // journeys are required on the merge tree as well. The label is the record of that decision; without it the
  // required set is exactly what it was, so a devDependency group stays as cheap as it is today.
  const treeRequired = labels.includes(NEEDS_JOURNEY_LABEL) ? [...requiredNames, JOURNEY_JOB] : required;
  const verdict = mergeTreeVerdict({ pull, tip, checks, required: treeRequired });
  // Guard 4 is the merge itself: the caller passes --match-head-commit, so a head that moved between this read
  // and the merge fails the merge instead of landing a tree nobody checked.
  return { act: verdict.verdict === MERGE_TREE.TESTED, ...verdict, head };
}

// ---- CLI, used by .github/workflows/dependabot-auto-merge.yml ----
// Reads the pull request, main's tip, the merge tree's checks and the completed suite's checks, then writes
// `act`, `verdict`, `head` and `reason` to $GITHUB_OUTPUT. It never merges: the workflow merges with
// --match-head-commit so that a head that moved between this read and the merge fails instead of landing.
const API = "https://api.github.com";

async function api(path) {
  const response = await fetch(`${API}${path}`, {
    headers: {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${process.env.GITHUB_TOKEN ?? ""}`,
      "user-agent": "skipwait-dependabot-merge-gate",
    },
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error(`GitHub ${path} answered ${response.status}`);
  return response.json();
}

export async function main({ argv = process.argv.slice(2), env = process.env, read = api, out = null } = {}) {
  const number = Number(argv.find(argument => /^\d+$/.test(argument)));
  const suiteId = Number(argv.find(argument => /^suite:\d+$/.test(argument))?.slice("suite:".length));
  const repo = env.GITHUB_REPOSITORY;
  const write = out ?? (line => process.stdout.write(`${line}\n`));
  const emit = (result) => {
    write(`act=${result.act === true}`);
    write(`verdict=${result.verdict ?? "none"}`);
    write(`head=${result.head ?? ""}`);
    write(`reason=${String(result.reason ?? "").replace(/[\r\n]+/g, " ")}`);
    return result;
  };
  if (!Number.isInteger(number) || number <= 0 || !repo) return emit({ act: false, verdict: null, reason: "no pull request or repository to read", head: "" });
  const pull = await read(`/repos/${repo}/pulls/${number}`);
  // The finished-pull-request guard runs before any other read: a second suite for the same head costs one call.
  if (!pull || pull.state !== "open" || pull.merged === true) return emit({ act: false, verdict: null, reason: "not an open pull request", head: pull?.head?.sha ?? "" });
  const tip = (await read(`/repos/${repo}/commits/main`))?.sha;
  const mergeSha = pull.merge_commit_sha;
  const checks = mergeSha ? ((await read(`/repos/${repo}/commits/${mergeSha}/check-runs?per_page=100`))?.check_runs ?? []) : [];
  const suiteChecks = Number.isInteger(suiteId) && suiteId > 0
    ? ((await read(`/repos/${repo}/check-suites/${suiteId}/check-runs?per_page=100`))?.check_runs ?? [])
    : [];
  return emit(dependabotMergeDecision({ pull, tip, checks, suiteChecks }));
}

if (process.argv[1] && process.argv[1].endsWith("dependabotMergeGate.mjs")) {
  const appendFile = (await import("node:fs")).appendFileSync;
  const target = process.env.GITHUB_OUTPUT;
  const out = target ? line => appendFile(target, `${line}\n`) : undefined;
  main({ out }).catch(error => { console.error(`dependabot-merge-gate: ${error instanceof Error ? error.message : String(error)}`); process.exitCode = 1; });
}
