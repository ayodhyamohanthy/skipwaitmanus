#!/usr/bin/env node
// REL-release-verify-settle (D-551): after a busy main the live release still gets verified.
//
// Runs from .github/workflows/release-verify-catch-up.yml after a Deploy API, Deploy Web or CI run on main
// completes. release-verify.yml's planner supersedes an automatic verification whenever a deploy run is
// active (never smoke a moving site, D-240), and merges while main is busy left every automatic run
// superseded with no later trigger at all. This decides whether the settled live release still lacks a green
// release/verified status on its web or API SHA and prints `verify=`, `sha=`, `notice=` and `reason=` for
// $GITHUB_OUTPUT. When owed, the workflow dispatches release-verify.yml on main with that SHA: the same
// smoke checks, the same planner that supersedes a dispatch while a deploy run is active, and the same
// incident close on a pass.
import { appendFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { boundedGitReader } from "./provenanceGitOutput.mjs";
import { STATUS_CONTEXT, activeDeployRun, expectedApiSha, expectedWebSha, liveReleaseSettled, parseJsonBody, readGitCommitMeta, webTargetOf } from "./releaseSmokeCore.mjs";

export const RELEASE_VERIFY_WORKFLOW = "Release verify";
const FULL_SHA = /^[0-9a-f]{40}$/;
const NOT_DONE = new Set(["queued", "in_progress", "waiting", "requested", "pending"]);

/**
 * The latest release/verified status on the exact commit, from GET /repos/{repo}/commits/{sha}/status.
 * A mismatched body or a missing context is null (unknown, never success).
 */
export function latestReleaseVerified(body, sha) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  if (typeof sha !== "string" || !FULL_SHA.test(sha) || body.sha !== sha || !Array.isArray(body.statuses)) return null;
  let newest = null;
  let newestAt = -Infinity;
  for (const status of body.statuses) {
    if (!status || status.context !== STATUS_CONTEXT || typeof status.state !== "string") continue;
    const at = Number.isFinite(Date.parse(status.created_at)) ? Date.parse(status.created_at) : 0;
    if (!newest || at >= newestAt) {
      newest = status;
      newestAt = at;
    }
  }
  return newest ? { state: newest.state, sha } : null;
}

/** A Release verify run that is queued, pending, waiting, requested or running: one verification at a time. */
export function activeVerifyRun(runs) {
  for (const run of runs || []) {
    if (run?.name !== RELEASE_VERIFY_WORKFLOW && run?.workflow_name !== RELEASE_VERIFY_WORKFLOW) continue;
    if (!NOT_DONE.has(run.status)) continue;
    return run;
  }
  return null;
}

/**
 * Pure decision. `notice: true` marks a skip a person should look at.
 * `sha` is the live SHA release-verify.yml must mark (the web SHA light 5 reads, or the API SHA when only it
 * lacks a green status).
 */
export function decideVerifyCatchUp(c) {
  const skip = (reason, notice = false) => ({ verify: false, notice, reason, sha: null });
  // D-951: a queued or running deploy has not moved the live release when the live web
  // and API already equal the expected heads, so a verification may run; otherwise keep
  // waiting for deploys to settle (D-240/D-551).
  const settled = liveReleaseSettled({ liveWebSha: c.liveWebSha, liveApiSha: c.liveApiSha, webSha: c.expectedWebSha, apiSha: c.expectedApiSha });
  if (c.activeDeploy && !settled) return skip(`${c.activeDeploy.name} run ${c.activeDeploy.id} is ${c.activeDeploy.status}; waiting for deploys to settle`);
  if (c.activeVerify) return skip(`Release verify run ${c.activeVerify.id} is ${c.activeVerify.status}; one verification at a time`);
  if (!c.expectedWebSha) return skip("no successful Deploy Web run on main to verify", true);
  if (!c.expectedApiSha) return skip("refs/tags/api-runtime not found", true);
  const webGreen = c.webVerified?.sha === c.expectedWebSha && c.webVerified.state === "success";
  const apiGreen = c.expectedApiSha === c.expectedWebSha
    ? webGreen
    : c.apiVerified?.sha === c.expectedApiSha && c.apiVerified.state === "success";
  if (webGreen && apiGreen) return skip(`live release web ${c.expectedWebSha.slice(0, 8)} API ${c.expectedApiSha.slice(0, 8)} already has green release/verified`);
  if (webGreen) {
    return { verify: true, notice: false, sha: c.expectedApiSha, reason: `live API ${c.expectedApiSha.slice(0, 8)} has no green release/verified (state ${c.apiVerified?.state ?? "none"})` };
  }
  return { verify: true, notice: false, sha: c.expectedWebSha, reason: `live web ${c.expectedWebSha.slice(0, 8)} has no green release/verified (state ${c.webVerified?.state ?? "none"})` };
}

const git = boundedGitReader();

function github(env) {
  const root = `${env.GITHUB_API_URL || "https://api.github.com"}/repos/${env.GITHUB_REPOSITORY}`;
  return async path => {
    const res = await fetch(`${root}${path}`, { headers: { authorization: `Bearer ${env.GITHUB_TOKEN}`, accept: "application/vnd.github+json" }, signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`GitHub answered ${res.status} reading ${path}`);
    return res.json();
  };
}

async function readLiveRelease(base) {
  const read = async url => {
    try {
      const res = await fetch(url, { headers: { "user-agent": "skipwait-release-verify" }, signal: AbortSignal.timeout(30_000) });
      return { status: res.status, body: await res.text().catch(() => "") };
    } catch {
      return { status: 0, body: "" };
    }
  };
  const [home, health] = await Promise.all([read(`${base}/`), read(`${base}/api/health`)]);
  return {
    webSha: home.status === 200 ? readGitCommitMeta(home.body) : null,
    apiSha: health.status === 200 ? parseJsonBody(health.body)?.commitSha ?? null : null,
  };
}

async function main(env = process.env) {
  const get = github(env);
  const base = (env.RELEASE_BASE_URL || "https://skipwait.me").replace(/\/+$/, "");
  const [webRuns, apiRuns, verifyRuns, live] = await Promise.all([
    get("/actions/workflows/deploy-pages.yml/runs?branch=main&per_page=50"),
    get("/actions/workflows/deploy-api.yml/runs?branch=main&per_page=50"),
    get("/actions/workflows/release-verify.yml/runs?per_page=50"),
    readLiveRelease(base),
  ]);
  const runs = [...(webRuns.workflow_runs ?? []), ...(apiRuns.workflow_runs ?? [])];
  // REL-web-target-verify: the newest successful Deploy Web run records the target it deployed as
  // release/web-target on its head commit; fall back to the run head when the status is absent or unreadable.
  const webHead = expectedWebSha(webRuns.workflow_runs ?? []);
  let webTarget = null;
  if (webHead) {
    try { webTarget = webTargetOf((await get(`/commits/${webHead}/status?per_page=100`))?.statuses); }
    catch { /* fall back to the run head */ }
  }
  const webSha = webTarget ?? webHead;
  const apiSha = expectedApiSha(git("ls-remote", "origin", "refs/tags/api-runtime"));
  const activeDeploy = activeDeployRun(runs);
  const activeVerify = activeVerifyRun(verifyRuns.workflow_runs ?? []);
  const verifiedOn = async sha => {
    if (!sha) return null;
    return latestReleaseVerified(await get(`/commits/${sha}/status?per_page=100`), sha);
  };
  const webVerified = await verifiedOn(webSha);
  const apiVerified = apiSha && apiSha !== webSha ? await verifiedOn(apiSha) : webVerified;
  const decision = decideVerifyCatchUp({ activeDeploy, activeVerify, expectedWebSha: webSha, expectedApiSha: apiSha, webVerified, apiVerified, liveWebSha: live.webSha, liveApiSha: live.apiSha });
  const reason = decision.reason.replace(/[\r\n]+/g, " ");
  const line = `Release verify catch-up: ${decision.verify ? "dispatching" : "skipped"}: ${reason}`;
  // stdout is $GITHUB_OUTPUT, so the workflow's next step prints the annotation from `reason` and `notice`.
  console.error(line);
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `### ${line}\n`);
  process.stdout.write(`verify=${decision.verify}\nsha=${decision.sha ?? ""}\nnotice=${decision.notice}\nreason=${reason}\n`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    console.error(`::error::releaseVerifyCatchUp: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  });
}
