#!/usr/bin/env node
/**
 * Reconcile production with main: deploy when the live commit is behind the newest main commit whose own CI passed.
 *
 * Why this exists (D-890): Deploy API is triggered by each CI completion on main, and GitHub keeps only one
 * pending run per concurrency group, so every new green commit queued a deploy that replaced the one before it.
 * On 20 Dec 2026 the last successful Deploy API run was at 10:39Z; after it there were 34 runs on main, 22
 * cancelled with zero jobs and none successful, because main moved every one to two minutes while a queued run
 * waited many minutes for a runner. Production served 47fb0d200 for over two hours and nothing merged after
 * 16:09 IST could go live. That is a livelock, not a slow queue: a trigger that queues can lose its place, a
 * decision that runs on a clock cannot.
 *
 * The guarantee is unchanged: it only ever asks for a commit whose own CI run completed successfully, and the
 * deploy workflow's own release gate still checks that commit's checks before it ships anything.
 *
 * A missed tick costs a delay, never a deploy: the next tick reconciles from scratch, and it does nothing when a
 * deploy for the target is already queued or running.
 */
import { describeGitHubFailure } from "./require-green-release.mjs";
import { readFileSync, writeFileSync } from "node:fs";
import { DEPLOY_PENDING_BLOCK_MS, deployQueueBlocked } from "./deployDispatchGuard.mjs";
import { liveShaOf, matchesAnyPath, webPathsOf } from "./deployWebCatchUp.mjs";

const api = (process.env.GITHUB_API_URL || "https://api.github.com").replace(/\/$/, "");
const token = process.env.GITHUB_TOKEN;
const repo = process.env.GITHUB_REPOSITORY;
const deployTarget = process.env.DEPLOY_TARGET || "api";
export const MAX_CONSECUTIVE_WEB_FAILURES = 4;
const healthUrl = process.env.SKIPWAIT_HEALTH_URL || "https://skipwait.me/api/health";
const webUrl = process.env.SKIPWAIT_WEB_URL || "https://skipwait.me/";
const workflow = process.env.DEPLOY_WORKFLOW || (deployTarget === "web" ? "deploy-pages.yml" : "deploy-api.yml");
const branch = process.env.DEPLOY_REF || "main";
const dryRun = process.env.DRY_RUN === "1";
// RELEASE-gate-api-budget (28 Dec 2026): reconcile used to walk up to thirty commits, one runs read each, and the
// workflow runs it twice - up to sixty-two reads a run, five times what a whole waiting release gate now costs, and
// every one of them competing for the same installation limit that refused tonight's deploys. Main's head answers
// the question almost every time, the walk is capped at five, and the answer is written where the second target in
// the same workflow run reads it instead of asking again.
const WALK_LIMIT = 5;
// Only when the workflow names a place to share it: a second target in the same run reads the first one's answer,
// and nothing else - a test, a local run - ever inherits an answer it did not ask for.
const sharePath = process.env.DEPLOY_RECONCILE_SHARE || "";
const reads = { total: 0 };
// #7797: the newest green commit when it came from the fallback read rather than the five-commit walk. The walk only
// ever names a commit at or near main's head, but the fallback can name an older one, so production is moved to it
// only when a comparison shows production is actually behind it.
let fallbackGreen = null;

function say(message) {
  console.error(`deploy-reconcile: ${message}`);
}

async function gh(path, init = {}) {
  reads.total += 1;
  const res = await fetch(`${api}${path}`, {
    ...init,
    headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) {
    // RECONCILE-403-names-itself (28 Dec 2026): this client threw on the status alone, so a 403 from an exhausted
    // installation read exactly like a permission failure and the reconcile log could not say which. Run 52304355908
    // failed on `GET /repos/.../commits?sha=main` with nothing but "answered 403". The gate's describer already knows
    // the difference; the same words belong here.
    let body = "";
    try { body = await res.text(); } catch { body = ""; }
    throw new Error(describeGitHubFailure({
      status: res.status, message: body, headers: res.headers, reader: "the reconcile job's workflow token", path,
    }));
  }
  return res.status === 204 ? null : res.json();
}

async function liveSha() {
  const res = await fetch(healthUrl, { signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`health answered ${res.status}`);
  const body = await res.json();
  return body.commitSha ?? body.commit ?? null;
}

/** D-982: the commit the live web carries, from its git-commit meta tag, or null. */
async function liveWebSha() {
  const res = await fetch(webUrl, { headers: { "cache-control": "no-cache" }, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`web answered ${res.status}`);
  return liveShaOf(await res.text());
}

/**
 * D-982: the compare status and changed files between two commits. GitHub returns up to 300 changed
 * files on the first page of a comparison; a full list means the diff may be truncated.
 */
async function compareCommits(base, head) {
  const compare = await gh(`/repos/${repo}/compare/${base}...${head}?per_page=100`);
  return { status: compare.status ?? "unknown", files: (compare.files ?? []).map(file => file.filename).filter(Boolean) };
}

/** The newest commit on the branch whose own CI run completed successfully. */
async function newestGreen() {
  // The second target in this workflow run reads what the first one found: the answer cannot change inside a run of a
  // few seconds, and asking twice is exactly the cost this is here to remove.
  try {
    if (!sharePath) throw new Error("no shared answer path");
    const remembered = JSON.parse(readFileSync(sharePath, "utf8"));
    if (typeof remembered?.sha === "string" && Date.now() - Number(remembered.at) < 10 * 60_000) {
      say(`newest green main commit ${remembered.sha.slice(0, 9)} (read once by the other target in this run)`);
      if (remembered.fallback === true) fallbackGreen = remembered.sha;
      return remembered.sha;
    }
  } catch { /* no answer from this run yet */ }
  // Main's head is the answer almost every time, so it is read first and alone: one read for the head and its
  // neighbours, then one runs read for the head itself.
  const commits = await gh(`/repos/${repo}/commits?sha=${branch}&per_page=${WALK_LIMIT}`);
  const seen = new Set();
  let walked = 0;
  for (const commit of commits.slice(0, WALK_LIMIT)) {
    if (!commit?.sha || seen.has(commit.sha)) continue;
    seen.add(commit.sha);
    walked += 1;
    const runs = await gh(`/repos/${repo}/actions/runs?head_sha=${commit.sha}&per_page=30`);
    const ci = (runs.workflow_runs ?? []).filter(run => run.name === "CI");
    if (!ci.length) continue;
    if (ci.some(run => run.status !== "completed")) continue;
    if (ci.every(run => run.conclusion === "success")) {
      if (sharePath) { try { writeFileSync(sharePath, JSON.stringify({ sha: commit.sha, at: Date.now() })); } catch { /* a shared answer is an optimisation, not a requirement */ } }
      if (walked > 1) say(`main's head is not green; the newest green is ${commit.sha.slice(0, 9)}, ${walked - 1} commit(s) back`);
      return commit.sha;
    }
  }
  // #7797: "nothing in five is green, so the queue has not caught up" is false while merges keep arriving: CI cancels
  // an in-progress main run when the next push lands, so on a busy evening no run near the head ever finishes and the
  // queue never catches up. On 31 Dec 2026 that left production 53 merges behind for hours although 484f0e3fbd was
  // green. So, only when the walk finds nothing, one more read asks for the newest successful push run of main's CI -
  // the newest commit main's CI actually passed. It costs nothing in the common case and one read in this one, and the
  // deploy still re-resolves and gates its own target.
  say(`no green main commit in the last ${WALK_LIMIT}; asking for the newest successful main CI run`);
  const fallback = await gh(`/repos/${repo}/actions/workflows/ci.yml/runs?branch=${encodeURIComponent(branch)}&event=push&status=success&per_page=1`);
  const run = (fallback?.workflow_runs ?? [])[0];
  const sha = run?.status === "completed" && run?.conclusion === "success" && typeof run.head_sha === "string" ? run.head_sha : null;
  if (!sha) {
    say("main's CI has no successful push run; the queue has not caught up");
    return null;
  }
  say(`the newest successful main CI run is on ${sha.slice(0, 9)}; every run since was cancelled or has not finished`);
  fallbackGreen = sha;
  if (sharePath) { try { writeFileSync(sharePath, JSON.stringify({ sha, at: Date.now(), fallback: true })); } catch { /* a shared answer is an optimisation, not a requirement */ } }
  return sha;
}

/**
 * A deploy already waiting or running for this commit means the tick is answered; do not queue a second one.
 *
 * The trigger is now every CI completion on main, which can arrive while a deploy for the same head is still
 * queued, so this guard is what stops two dispatches for one commit. A deploy that failed for this head within
 * the last half hour is left alone as well: the reconciliation exists to notice a deploy that never ran, not to
 * hammer a deploy that ran and broke, and a loop of failing dispatches is worse than a stale production.
 */
async function deployAlreadyHandled(sha, now) {
  const runs = await gh(`/repos/${repo}/actions/workflows/${workflow}/runs?head_sha=${sha}&per_page=20`);
  const forThisHead = runs.workflow_runs ?? [];
  // DEPLOY-reconcile-one-outstanding (21 Dec 2026): ask the queue question about every Deploy API run, not only
  // the ones for this head. GitHub keeps one pending run per concurrency group and a new arrival replaces the
  // waiting one instead of queueing behind it, so a dispatch while any deploy is outstanding kills that deploy
  // rather than adding to it: four pending runs died that way between 02:45 and 02:58 on 21 Dec 2026
  // (50716507818, 50716687277, 50717282845, 50715378541), none of them having started a job. The tick now stops
  // while one is outstanding, and the staleness window in the shared guard still lets a stuck run be bypassed.
  const everyRun = await gh(`/repos/${repo}/actions/workflows/${workflow}/runs?per_page=20`);
  const all = everyRun.workflow_runs ?? [];
  // The queue question belongs to the shared guard, so this path and the catch-up cannot drift apart.
  const queue = deployQueueBlocked(all, now, DEPLOY_PENDING_BLOCK_MS, { qualifiedHeads: [sha] });
  if (queue.blocked) return queue.reason;
  const failedRecently = forThisHead.some(run => {
    if (run.conclusion !== "failure") return false;
    const finished = Date.parse(run.updated_at ?? run.created_at ?? "");
    return Number.isFinite(finished) && now - finished < 30 * 60_000;
  });
  if (failedRecently) return `a deploy for ${sha.slice(0, 9)} failed in the last half hour; leaving it alone`;
  return null;
}

/**
 * D-982: ask the same queue question as the API reconcile about every Deploy Web run, not only the
 * ones for this head: a dispatch while any Deploy Web run is pending replaces that run instead of
 * queueing behind it, and the dispatched run's head is main's tip at dispatch time, not the target.
 * The shared guard's staleness window still lets a stuck run be bypassed. A Deploy Web run that
 * failed for this head within the last half hour is left alone.
 */
async function webDeployAlreadyHandled(sha, now) {
  const runs = await gh(`/repos/${repo}/actions/workflows/${workflow}/runs?per_page=20`);
  const all = runs.workflow_runs ?? [];
  const queue = deployQueueBlocked(all, now, DEPLOY_PENDING_BLOCK_MS, { qualifiedHeads: [sha] });
  if (queue.blocked) return queue.reason;
  // DEPLOY-web-reconcile-bounded (29 Dec 2026): the half-hour guard below bounds one target; this bounds the chain.
  // Same shape as the deploy re-arm (scripts/rearmFailedWebDeploy.mjs): a streak of consecutive failed Deploy Web
  // runs since the last success stops the reconcile dispatching again, so a target the web cannot reach costs a
  // bounded number of runs and then waits for a person instead of retrying forever on every reconcile tick.
  const streak = [...all]
    .filter(run => run?.status === "completed")
    .sort((a, b) => (Date.parse(b?.created_at ?? "") || 0) - (Date.parse(a?.created_at ?? "") || 0));
  let failures = 0;
  for (const run of streak) {
    const conclusion = String(run?.conclusion ?? "");
    if (conclusion === "success") break;
    if (conclusion === "cancelled" || conclusion === "skipped") continue;
    failures += 1;
  }
  if (failures >= MAX_CONSECUTIVE_WEB_FAILURES) {
    return `${failures} Deploy Web runs have failed since the last success and the limit is ${MAX_CONSECUTIVE_WEB_FAILURES}; leaving it to a person`;
  }
  const failedRecently = all.some(run => {
    if (run.head_sha !== sha || run.conclusion !== "failure") return false;
    const finished = Date.parse(run.updated_at ?? run.created_at ?? "");
    return Number.isFinite(finished) && now - finished < 30 * 60_000;
  });
  if (failedRecently) return `a Deploy Web run for ${sha.slice(0, 9)} failed in the last half hour; leaving it alone`;
  return null;
}

/** D-982: reconcile the live web with main on the same clock as the API. */
async function reconcileWeb() {
  let live;
  try {
    live = await liveWebSha();
  } catch (error) {
    say(`could not read the live web commit from ${webUrl} (${error instanceof Error ? error.message : String(error)}); refusing to guess`);
    return;
  }
  if (!live) {
    say(`could not read the live web commit from ${webUrl}; refusing to guess`);
    return;
  }
  const green = await newestGreen();
  if (!green) {
    say("no main commit has a completed successful CI run; nothing to deploy");
    return;
  }
  if (live === green) {
    say(`live web is ${live.slice(0, 9)}, the newest green main commit; nothing owed`);
    return;
  }
  const comparison = await compareCommits(live, green);
  if (comparison.status !== "ahead") {
    say(`live web ${live.slice(0, 9)} is not an ancestor of ${green.slice(0, 9)} (${comparison.status}); not overriding it`);
    return;
  }
  const paths = webPathsOf(readFileSync(new URL("../.github/workflows/deploy-pages.yml", import.meta.url), "utf8"));
  const web = comparison.files.filter(file => matchesAnyPath(file, paths));
  // GitHub caps a comparison's file list at 300; a full list may hide a web-path file, so treat it as owed.
  const truncated = comparison.files.length >= 300;
  if (!web.length && !truncated) {
    say(`no web-path change between live ${live.slice(0, 9)} and ${green.slice(0, 9)}; nothing owed`);
    return;
  }
  const handled = await webDeployAlreadyHandled(green, Date.now());
  if (handled) {
    say(handled);
    return;
  }
  const changed = web.length ? `${web.length} web-path file(s) changed, e.g. ${web[0]}` : "a comparison too large to list every file";
  say(`live web is ${live.slice(0, 9)} but ${green.slice(0, 9)} is green on main with ${changed}; ${dryRun ? "would dispatch" : "dispatching"} ${workflow}`);
  if (dryRun) return;
  await gh(`/repos/${repo}/actions/workflows/${workflow}/dispatches`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ref: branch }),
  });
  say(`dispatched ${workflow} on ${branch}`);
}

async function main() {
  try {
    await reconcile();
  } finally {
    say(`GitHub reads: ${reads.total} total`);
  }
}

async function reconcile() {
  if (!token || !repo) {
    say("missing GITHUB_TOKEN or GITHUB_REPOSITORY; nothing to reconcile");
    return;
  }
  if (deployTarget === "web") {
    await reconcileWeb();
    return;
  }
  const live = await liveSha();
  if (!live) {
    say("production reports no commit sha; refusing to guess what is live");
    return;
  }
  const target = await newestGreen();
  if (!target) {
    say("no main commit has a completed successful CI run; nothing to deploy");
    return;
  }
  if (live === target) {
    say(`live is ${live.slice(0, 9)}, the newest green main commit; nothing owed`);
    return;
  }
  if (target === fallbackGreen) {
    const comparison = await compareCommits(live, target);
    if (comparison.status !== "ahead") {
      say(`live ${live.slice(0, 9)} is not behind ${target.slice(0, 9)} (${comparison.status}); not overriding it`);
      return;
    }
  }
  const handled = await deployAlreadyHandled(target, Date.now());
  if (handled) {
    say(handled);
    return;
  }
  say(`live is ${live.slice(0, 9)} but ${target.slice(0, 9)} is green on main; ${dryRun ? "would dispatch" : "dispatching"} ${workflow}`);
  if (dryRun) return;
  await gh(`/repos/${repo}/actions/workflows/${workflow}/dispatches`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ref: branch }),
  });
  say(`dispatched ${workflow} on ${branch}`);
}

await main();
