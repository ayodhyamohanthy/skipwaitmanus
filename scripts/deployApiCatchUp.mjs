#!/usr/bin/env node
// DEPLOY-api-catch-up (D-541): a Deploy API run refused while main CI was cancelled or red ships by itself
// once a later main CI is green. The API twin of scripts/deployWebCatchUp.mjs (D-388).
//
// Runs from .github/workflows/deploy-api-catch-up.yml after CI completes on main. It decides whether the
// live API is owed a deploy and prints `deploy=`, `notice=` and `reason=` for $GITHUB_OUTPUT. When owed,
// the workflow dispatches deploy-api.yml on main with no inputs: the manual recovery docs/DEPLOY.md names,
// so every Deploy API gate (require-green-release.mjs with its superseded refusal, the deploy-api queue,
// migration-first, the --once rechecks, canonical exact-SHA verification) runs unchanged.
//
// Owed only when every check holds, in this order (docs/plans/DEPLOY-api-catch-up.md, "Decision rule"):
// a green push CI on main; a readable live API commit that differs from the deploy target and is its
// ancestor; an API-path change since it (deploy-api.yml's own push paths, never copied);
// no rollback in force or under way; no Deploy API run queued or running; the newest finished Deploy API
// run did not fail after its release gate passed (that is a real failure for a person, not a refusal); and
// a merge deploys (the ten-minute deploy window was removed on 20 Dec 2026: founder, speed not gates).
import { appendFileSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { matchesAnyPath, webPathsOf } from "./deployWebCatchUp.mjs";
import { DEPLOY_PENDING_BLOCK_MS, deployQueueBlocked, deployWouldShipNothing } from "./deployDispatchGuard.mjs";

/**
 * The API paths whose change means the live API is owed a deploy.
 *
 * Deploy API used to carry a push trigger with a `paths:` list, and this read it (DEPLOY-on-ci-completion,
 * 20 Dec 2026, removed that trigger). The list now lives in exactly one place - the runtime regex in
 * scripts/classify-api-changes.sh, which the workflow itself uses to decide whether a change is runtime,
 * pipeline or skip - so this reads that instead of a second copy nobody would keep in step.
 * @returns {string[]} path patterns for matchesAnyPath
 */
export function apiPathsOf(classifierText) {
  const line = /^runtime='\^\((.+)\)'/m.exec(classifierText ?? "");
  if (!line) throw new Error("classify-api-changes.sh has no runtime pattern");
  return line[1].split("|").map(part => {
    const bare = part.replace(/^\^/, "").replace(/\$$/, "").replace(/\\\./g, ".");
    if (!bare || bare.includes("(")) throw new Error(`classify-api-changes.sh runtime pattern has an unreadable alternative: ${part}`);
    return bare.endsWith("/") ? `${bare}**` : bare;
  });
}
import { boundedGitReader } from "./provenanceGitOutput.mjs";

const FULL_SHA = /^[0-9a-f]{40}$/;
const HEALTH = "https://skipwait.me/api/health";
/**
 * DEPLOY-throttle: every deploy replaces the container, and a starting container answers 503 for a moment
 * (19 Dec 2026: five such 503s on two routes, each beside a deploy). main took merges every few minutes, so
 * catch-up dispatched a deploy after nearly every CI completion and the site restarted continuously. Ten
 * minutes between deploys of a run that actually shipped turns a burst into one restart; a deploy is late
 * by minutes at worst, and never skipped, because the next green main CI checks again.
 */

/** The commit the live API runs, from /api/health's `commitSha`, or null. */
export function liveApiShaOf(text) {
  let body;
  try {
    body = JSON.parse(text ?? "");
  } catch {
    return null;
  }
  const sha = body && typeof body === "object" && !Array.isArray(body) ? body.commitSha : undefined;
  return typeof sha === "string" && FULL_SHA.test(sha) ? sha : null;
}

/**
 * Whether a rollback holds the live API. Every rollback.yml target is a commit on main, so a rolled-back
 * live commit is still an ancestor of main's tip: only the rollback history shows it.
 * `rollbackRuns`: [{ status, createdAt, recoverApi }] where recoverApi is the recover-api job's conclusion
 * (null when it has none). `liveDeployedAt`: when the newest successful Deploy API run for the live commit
 * was created, or null when none is known.
 * @returns {"none" | "under-way" | "in-force"}
 */
export function rollbackState({ rollbackRuns, liveDeployedAt }) {
  if (rollbackRuns.some(r => r.status !== "completed")) return "under-way";
  const since = liveDeployedAt ? Date.parse(liveDeployedAt) : null;
  const ranApi = r => typeof r.recoverApi === "string" && r.recoverApi !== "skipped";
  return rollbackRuns.some(r => ranApi(r) && (since === null || Date.parse(r.createdAt) > since)) ? "in-force" : "none";
}

/**
 * DEPLOY-red-fallback-keeps-shipping (1 Jan 2027): `red-fallback-check` is a deliberately non-blocking alarm job
 * (deploy-api.yml:204-208), so a run that shipped and verified its commit still concludes `failure` when that
 * alarm fires (run 53010093764: release-gate, reviewer-reset-preflight, source-retirement, migrate-db and deploy
 * all success, red-fallback-check failure). Classify the run by what it did: a passed gate with a successful
 * deploy and no other job failed or cancelled is a shipped run with a warning, not a failure for a person to look
 * at. A real post-gate failure (deploy, migrate-db, source-retirement, reviewer-reset-preflight) stays
 * failed-after-gate, and the alarm job itself stays red in its own run and summary.
 */
const WARNING_ONLY_JOBS = new Set(["red-fallback-check"]);

/**
 * What the newest finished Deploy API run was: `run` is { conclusion, jobs: [{ name, conclusion }] } or null.
 * @returns {"none" | "success" | "shipped-with-warning" | "refused" | "replaced" | "failed-after-gate"}
 */
export function classifyNewestFinished(run) {
  if (!run) return "none";
  if (run.conclusion === "success") return "success";
  if (!run.jobs.length) return "replaced";
  const gate = run.jobs.find(j => j.name === "release-gate");
  if (gate?.conclusion !== "success") return "refused";
  const deploy = run.jobs.find(j => j.name === "deploy");
  const failed = run.jobs.filter(j => j.conclusion !== "success" && j.conclusion !== "skipped");
  if (deploy?.conclusion === "success" && failed.every(j => WARNING_ONLY_JOBS.has(j.name))) return "shipped-with-warning";
  return "failed-after-gate";
}

/** Pure decision. `notice: true` marks a skip a person should look at. */
export function decideApiCatchUp(c) {
  // DEPLOY-catch-up-waits-for-a-person (owner, 31 Dec 2026): a refusal that only a person can clear has to say so in a
  // place a person reads. `waiting` marks those, so the workflow writes a run summary naming the state and the one
  // command that ends it - a silent skip left production frozen behind a green-looking catch-up.
  const skip = (reason, notice = false, waiting = false) => ({ deploy: false, notice, reason, waiting });
  // DEPLOY-red-tip-still-deploys (D-1106): a red head is not a reason to leave an earlier green commit
  // undeployed. The dispatch builds the newest green main commit, so that is what decides; only a red head with
  // no green commit under it skips. This is the half the target resolver left open on 22 Dec 2026: the resolver
  // knew the green commit, and this line threw the answer away before it was used.
  const redHeadTarget = c.newestGreen ?? c.ciHead;
  if (c.ciConclusion !== "success" && redHeadTarget === c.ciHead) return skip(`CI on ${c.ciHead} concluded ${c.ciConclusion}`);
  if (c.ciEvent !== "push" || c.ciBranch !== "main") return skip(`CI on ${c.ciHead} was not a push to main (${c.ciEvent} on ${c.ciBranch})`);
  // DEPLOY-api-target-not-tip (22 Dec 2026): the dispatch builds the newest green main commit, not the head
  // this CI completion was raised for, so that commit is what every check below is about. The tip requirement
  // that the web twin dropped on 21 Dec 2026 stayed here and cost the same deploy: main takes merges every
  // couple of minutes, so a green CI that was no longer the tip skipped with "main moved on", and when the
  // tip's own CI concluded red, nothing shipped the green commit underneath it at all. Measured 22 Dec 2026:
  // 9409c6b10 (04:38:41Z), 13cfbbf85 (04:40:28Z), b3b19eaa0 (04:41:07Z) and 2fad18ac1 (04:42:51Z) all
  // concluded green on main; the catch-up raised at 04:43:47Z answered "main moved on to ef7ee8542; that
  // commit's own CI decides"; and the four fixes only went live because a later commit's own Deploy API run
  // resolved c8e3963c1 as its target. The strictly-behind check below stays, so this is never a rollback path.
  const target = redHeadTarget;
  if (!c.liveSha) return skip(`could not read the live API commit from ${HEALTH}; dispatch Deploy API on main by hand if it is behind`, true);
  // DEPLOY-noop-is-not-a-deploy (21 Dec 2026): the dispatched run resolves its own target - the newest green main
  // commit - so that, not this CI head, is what a dispatch would build. When production already serves it, the
  // dispatch starts a run that rebuilds the live commit, verifies it and reports a success nobody can act on.
  if (c.newestGreen) {
    const question = deployWouldShipNothing({ live: c.liveSha, target });
    if (!question.dispatch) return skip(question.reason);
  }
  if (c.liveSha === target) return skip(`${target} is already live`);
  if (!c.liveIsAncestor) return skip(`live ${c.liveSha} is not an ancestor of ${target} (a divergence); not overriding it`, true);
  const api = c.changedFiles.filter(f => matchesAnyPath(f, c.paths));
  // DEPLOY-client-only-merge (29 Dec 2026, owner): the web deploys the commit the live API runs, so a merge that
  // touches only web paths changes nothing on the API side, this decision skips it, and the client change waits for
  // an unrelated API-path merge to drag it live. Measured 29 Dec 2026: a client-only merge had no route to the live
  // site at all. Owed then, on the one condition that keeps this from restarting the container for nothing: a
  // web-path file actually changed between the live API commit and the target. Being behind is not the trigger; a
  // client-path change between those two commits is.
  const web = api.length ? [] : c.changedFiles.filter(f => matchesAnyPath(f, c.webPaths ?? []));
  if (!api.length && !web.length) return skip(`no API-path change between live ${c.liveSha} and ${target}`);
  if (c.rollback === "under-way") return skip(`a rollback is queued or running; its outcome decides`, true);
  if (c.rollback === "in-force") return skip(`a rollback is in force on live ${c.liveSha}; dispatch Deploy API on main by hand to end it`, true);
  if (c.activeDeploy) return skip(`a Deploy API run is already queued or running (${c.activeDeployReason}); its outcome decides and the next green main CI checks again`);
  if (c.newestFinished === "failed-after-gate") return skip(`the newest Deploy API run failed after its release gate passed; a person looks before any retry, and one successful dispatch is the look that clears it`, true, true);
  // DEPLOY-throttle removed on 20 Dec 2026 (founder: speed, not gates). A merge deploys; the catch-up no
  // longer waits between deploys. `lastDeployCompletedAt` is still read and reported, never used to skip.
  if (!api.length) {
    return { deploy: true, notice: false, reason: `live ${c.liveSha} is behind ${target} with no API-path change, but ${web.length} web-path file(s) changed, e.g. ${web[0]}: a client-only merge would otherwise wait for an unrelated API-path merge, because the web deploys the commit the live API runs` };
  }
  return { deploy: true, notice: false, reason: `live ${c.liveSha} is behind ${target} with ${api.length} API-path file(s) changed, e.g. ${api[0]}` };
}

const git = boundedGitReader();

// RELEASE-gate-api-budget (28 Dec 2026): the catch-up reads are part of the same installation budget the release gate
// exhausted tonight, and they were the only paths nobody had counted. Every run now prints its own total, the same
// way the gate does, so the next 403 names a call instead of a guess.
export const reads = { total: 0 };

function github(env) {
  const root = `${env.GITHUB_API_URL || "https://api.github.com"}/repos/${env.GITHUB_REPOSITORY}`;
  return async path => {
    reads.total += 1;
    const res = await fetch(`${root}${path}`, { headers: { authorization: `Bearer ${env.GITHUB_TOKEN}`, accept: "application/vnd.github+json" }, signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`GitHub answered ${res.status} reading ${path}`);
    return res.json();
  };
}

const jobsOf = async (get, runId) => (await get(`/actions/runs/${runId}/jobs?filter=latest&per_page=100`)).jobs ?? [];

/** Steps 8-10 of the decision: the GitHub reads, made only once steps 1-7 owe a deploy. */
async function readRunState(get, liveSha, newestGreen = null) {
  const deploys = (await get(`/actions/workflows/deploy-api.yml/runs?per_page=20`)).workflow_runs ?? [];
  // The commit a dispatch would build is the one head whose queued run must not be replaced (DEPLOY-stale-escape-keeps-the-queue).
  const queue = deployQueueBlocked(deploys, Date.now(), DEPLOY_PENDING_BLOCK_MS, { qualifiedHeads: [newestGreen].filter(Boolean) });
  const activeDeploy = queue.blocked;
  const finished = deploys.find(r => r.status === "completed");
  const finishedJobs = finished ? await jobsOf(get, finished.id) : [];
  const newestFinished = classifyNewestFinished(finished ? { conclusion: finished.conclusion, jobs: finishedJobs } : null);
  // Only a run whose release gate passed actually replaced the container: a stale run now skips at the gate.
  const gatePassed = finishedJobs.some(j => j.name === "release-gate" && j.conclusion === "success");
  const lastDeployCompletedAt = finished && gatePassed ? finished.created_at : null;

  // DEPLOY-red-fallback-keeps-shipping (1 Jan 2027): a run that shipped the live commit can still conclude
  // failure on the warning-only red-fallback-check job, so the status=success filter alone missed that deploy
  // and a rollback older than it looked in force. Read the newest completed runs for this head and accept a
  // success or a shipped-with-warning run.
  const headRuns = (await get(`/actions/workflows/deploy-api.yml/runs?head_sha=${liveSha}&per_page=10`)).workflow_runs ?? [];
  let liveDeployedAt = null;
  for (const r of headRuns) {
    if (r.status !== "completed") continue;
    if (r.conclusion === "success") { liveDeployedAt = r.created_at; break; }
    const rJobs = await jobsOf(get, r.id);
    if (classifyNewestFinished({ conclusion: r.conclusion, jobs: rJobs }) === "shipped-with-warning") { liveDeployedAt = r.created_at; break; }
  }
  const since = liveDeployedAt ? Date.parse(liveDeployedAt) : null;
  const rollbacks = (await get(`/actions/workflows/rollback.yml/runs?per_page=30`)).workflow_runs ?? [];
  const rollbackRuns = [];
  // A rollback older than the live commit's deploy cannot hold it, and when the deploy time is unknown every completed
  // rollback looked relevant - which turned one question into up to thirty jobs reads. The newest five is the honest
  // bound: a rollback that put this commit live is among the most recent ones by definition.
  let rollbackJobReads = 0;
  for (const r of rollbacks) {
    // A finished rollback created before the live commit's deploy cannot hold it: skip its job read.
    const relevant = r.status !== "completed" || since === null || Date.parse(r.created_at) > since;
    const readJobs = relevant && r.status === "completed" && rollbackJobReads < 5;
    if (readJobs) rollbackJobReads += 1;
    const recoverApi = readJobs ? (await jobsOf(get, r.id)).find(j => j.name === "recover-api")?.conclusion ?? null : null;
    rollbackRuns.push({ status: r.status, createdAt: r.created_at, recoverApi });
  }
  return { activeDeploy, activeDeployReason: queue.reason, newestFinished, lastDeployCompletedAt, rollback: rollbackState({ rollbackRuns, liveDeployedAt }) };
}

/** The commit resolve-target in deploy-api.yml will pick: the newest main commit whose own CI concluded success. */
async function readNewestGreen(get) {
  const runs = (await get(`/actions/workflows/ci.yml/runs?branch=main&status=success&per_page=1`)).workflow_runs ?? [];
  const sha = runs[0]?.head_sha;
  return typeof sha === "string" && FULL_SHA.test(sha) ? sha : null;
}

async function readLiveSha() {
  try {
    // DEPLOY-health-cache-busted: a plain read can answer the previous deploy for a few seconds around a swap.
    const res = await fetch(`${HEALTH}?cb=${Date.now()}`, { headers: { "cache-control": "no-cache", pragma: "no-cache", accept: "application/json" }, signal: AbortSignal.timeout(30_000) });
    return res.ok ? liveApiShaOf(await res.text()) : null;
  } catch {
    return null;
  }
}

async function main(env = process.env) {
  const ciHead = env.CI_HEAD_SHA ?? "";
  if (!FULL_SHA.test(ciHead)) throw new Error(`CI_HEAD_SHA is not a full SHA: ${ciHead}`);
  const paths = apiPathsOf(readFileSync(new URL("./classify-api-changes.sh", import.meta.url), "utf8"));
  // The web's own push paths, read from deploy-pages.yml rather than copied, so "a client-path change" means
  // exactly what the web deploy would have shipped.
  const webPaths = webPathsOf(readFileSync(new URL("../.github/workflows/deploy-pages.yml", import.meta.url), "utf8"));
  const mainTip = git("rev-parse", "HEAD");
  // A green push CI on main is the only event that raises this decision; being main's tip is not required
  // (DEPLOY-api-target-not-tip, 22 Dec 2026).
  const ciOk = env.CI_CONCLUSION === "success" && env.CI_EVENT === "push" && env.CI_BRANCH === "main";
  const liveSha = ciOk ? await readLiveSha() : null;
  // The commit a dispatched run would build, read before the ancestry checks because it, not the CI head, is
  // what those checks are about (DEPLOY-api-target-not-tip, 22 Dec 2026).
  const newestGreen = liveSha && ciOk ? await readNewestGreen(github(env)) : null;
  const target = newestGreen ?? ciHead;
  const reachable = sha => { try { git("cat-file", "-e", `${sha}^{commit}`); return true; } catch { return false; } };
  const liveIsAncestor = Boolean(liveSha && reachable(liveSha) && (() => { try { git("merge-base", "--is-ancestor", liveSha, target); return true; } catch { return false; } })());
  const changedFiles = liveSha && liveIsAncestor && liveSha !== target ? git("diff", "--name-only", liveSha, target).split("\n").filter(Boolean) : [];
  const facts = {
    ciConclusion: env.CI_CONCLUSION, ciEvent: env.CI_EVENT, ciBranch: env.CI_BRANCH, ciHead, mainTip,
    liveSha, liveIsAncestor, changedFiles, paths, webPaths, rollback: "none", activeDeploy: false, newestFinished: "none", newestGreen, target,
    lastDeployCompletedAt: null, now: Date.now(),
  };
  // Steps 1-7 need no GitHub read; only a deploy they owe pays for steps 8-10. A read error throws (red run, no dispatch).
  let decision = decideApiCatchUp(facts);
  if (decision.deploy) decision = decideApiCatchUp({ ...facts, ...(await readRunState(github(env), liveSha, newestGreen)) });
  const reason = decision.reason.replace(/[\r\n]+/g, " ");
  // RELEASE-gate-api-budget: the cost of this decision, in GitHub reads, on the same line the decision prints.
  console.error(`Deploy API catch-up: GitHub reads: ${reads.total}`);
  const line = `Deploy API catch-up: ${decision.deploy ? "deploying" : "skipped"}: ${reason}`;
  // stdout is $GITHUB_OUTPUT, so the workflow's next step prints the annotation from `reason` and `notice`.
  console.error(line);
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `### ${line}\n`);
  process.stdout.write(`deploy=${decision.deploy}\nnotice=${decision.notice}\nwaiting=${decision.waiting === true}\nreason=${reason}\n`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    console.error(`::error::deployApiCatchUp: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  });
}
