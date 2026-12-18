#!/usr/bin/env node
// QA-deploy-settle (D-240, D-409, issue #3278, QA-live-settle-budget D-591): never start live QA while a Deploy API
// or Deploy Web run on main is still active, and wait a short propagation grace after one finished (issue #3366):
// a Pages rollout replaces the HTML and its hashed assets, and edge nodes can serve the new HTML while a new chunk
// still answers 404 for a minute or two after the run succeeds. A QA run that overlaps that window sees 404 chunks
// and an unmounted app shell (the Account menu is not visible), filing false bugs. Live QA waits for the same settle,
// bounded, and only captures when it settled (or a read failed); a bound with a deploy still settling reports
// settled=false so the workflow skips capture cleanly instead of racing the rollout.
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const DEPLOY_WORKFLOWS = ["Deploy API (Cloudflare Containers)", "Deploy Web (Cloudflare Pages)"];
export const DEPLOY_WORKFLOW_FILES = ["deploy-api.yml", "deploy-pages.yml"];
export const ACTIVE_STATUSES = new Set(["queued", "in_progress", "waiting", "requested", "pending"]);
export const WAIT_POLL_MS = 10_000;
export const WAIT_MAX_MS = 15 * 60_000;
/** Issue #3366: Cloudflare Pages served the new HTML before every new hashed chunk answered 200 for ~1-4 min. */
export const PROPAGATION_GRACE_MS = 3 * 60_000;

/** Active deploy runs on main from a list of workflow runs (any other run is ignored). */
export function activeDeployRuns(runs) {
  return (Array.isArray(runs) ? runs : []).filter(run =>
    run && ACTIVE_STATUSES.has(run.status) && DEPLOY_WORKFLOWS.includes(run.name) && run.head_branch === "main");
}

/** Main deploy runs that finished within the propagation grace, newest first; unknown timestamps are ignored. */
export function recentCompletedDeploys(runs, now, graceMs = PROPAGATION_GRACE_MS) {
  if (!Number.isFinite(now)) return [];
  return (Array.isArray(runs) ? runs : [])
    .filter(run => run && run.status === "completed" && DEPLOY_WORKFLOWS.includes(run.name) && run.head_branch === "main")
    .map(run => ({ run, at: Date.parse(run.updated_at ?? run.run_started_at ?? "") }))
    .filter(item => Number.isFinite(item.at) && now - item.at >= 0 && now - item.at < graceMs)
    .sort((a, b) => b.at - a.at);
}

/** Pure decision: wait while a deploy run is active or a just-finished one is still propagating; otherwise proceed. */
export function settleDecision(runs, now = null) {
  const active = activeDeployRuns(runs);
  if (active.length) return { wait: true, reason: active.map(run => `${run.name} run ${run.id} is ${run.status}`).join("; ") };
  const recent = recentCompletedDeploys(runs, now);
  if (recent.length) {
    const [{ run, at }] = recent;
    const seconds = Math.max(1, Math.round((now - at) / 1000));
    return { wait: true, reason: `${run.name} completed ${seconds}s ago; waiting for the release assets to propagate` };
  }
  return { wait: false, reason: "no active deploy run on main" };
}

async function fetchDeployRuns(env, fetchImpl) {
  const root = `${env.GITHUB_API_URL || "https://api.github.com"}/repos/${env.GITHUB_REPOSITORY}`;
  const token = env.GH_TOKEN || env.GITHUB_TOKEN;
  const headers = { authorization: `Bearer ${token}`, accept: "application/vnd.github+json" };
  const runs = [];
  for (const workflow of DEPLOY_WORKFLOW_FILES) {
    const response = await fetchImpl(`${root}/actions/workflows/${workflow}/runs?branch=main&per_page=20`, {
      headers, signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new Error(`GitHub answered ${response.status} reading ${workflow} runs`);
    const body = await response.json();
    if (Array.isArray(body?.workflow_runs)) runs.push(...body.workflow_runs);
  }
  return runs;
}

/**
 * Polls the deploy workflows until none is active on main, or the bound elapses. A read failure keeps the run going
 * (settled=true, as before); a bound with an active deploy returns reason "timeout" so the caller skips capture.
 */
export async function waitForDeploys(env = process.env, options = {}) {
  const fetchImpl = options.fetchImpl ?? fetch;
  const sleep = options.sleep ?? (ms => new Promise(resolve => setTimeout(resolve, ms)));
  const now = options.now ?? (() => Date.now());
  const pollMs = options.pollMs ?? WAIT_POLL_MS;
  const maxMs = options.maxMs ?? WAIT_MAX_MS;
  const log = options.log ?? (line => console.log(line));
  const started = now();
  for (;;) {
    let runs;
    try {
      runs = await fetchDeployRuns(env, fetchImpl);
    } catch (error) {
      log(`live-qa deploy settle: ${error instanceof Error ? error.message : String(error)}; proceeding`);
      return { waited: now() > started, reason: "unreadable" };
    }
    const decision = settleDecision(runs, now());
    if (!decision.wait) {
      log(`live-qa deploy settle: ${decision.reason}`);
      return { waited: now() > started, reason: decision.reason };
    }
    if (now() - started >= maxMs) {
      log(`live-qa deploy settle: still settling after ${Math.round(maxMs / 60_000)} min (${decision.reason}); skipping capture`);
      return { waited: true, reason: "timeout" };
    }
    log(`live-qa deploy settle: waiting — ${decision.reason}`);
    await sleep(pollMs);
  }
}

/** GITHUB_OUTPUT line the workflow gates capture and the a11y scan on: false only when a deploy is still active. */
export function settleOutput(result) {
  return `settled=${result?.reason === "timeout" ? "false" : "true"}\n`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = await waitForDeploys();
  const output = settleOutput(result);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, output);
  console.log(`live-qa deploy settle: ${output.trim()}`);
}
