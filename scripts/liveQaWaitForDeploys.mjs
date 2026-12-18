#!/usr/bin/env node
// QA-deploy-settle (D-240, D-409, issue #3278): never start live QA while a Deploy API or Deploy Web run on main
// is still active. A Pages rollout replaces the HTML and its hashed assets; a QA run that overlaps it sees 404
// chunks and an unmounted app shell (the Account menu is not visible), filing false bugs. The release verifier
// already refuses to smoke a moving site (D-240); live QA waits for the same settle, bounded, then proceeds.
import { pathToFileURL } from "node:url";

export const DEPLOY_WORKFLOWS = ["Deploy API (Cloudflare Containers)", "Deploy Web (Cloudflare Pages)"];
export const DEPLOY_WORKFLOW_FILES = ["deploy-api.yml", "deploy-pages.yml"];
export const ACTIVE_STATUSES = new Set(["queued", "in_progress", "waiting", "requested", "pending"]);
export const WAIT_POLL_MS = 10_000;
// Issue #3322: the 20-minute live-qa job spends ~1 min on setup and ~5-6 min capturing, so a 15-minute bound
// guaranteed the job timeout cancelled the capture before it wrote summary.json (runs 50307988622, 50313529921,
// 50331627626). Five minutes leaves at least 12 minutes for setup and the capture, and the a11y job (25 min) room too.
export const WAIT_MAX_MS = 5 * 60_000;

/** Active deploy runs on main from a list of workflow runs (any other run is ignored). */
export function activeDeployRuns(runs) {
  return (Array.isArray(runs) ? runs : []).filter(run =>
    run && ACTIVE_STATUSES.has(run.status) && DEPLOY_WORKFLOWS.includes(run.name) && run.head_branch === "main");
}

/** Pure decision: wait while a deploy run is active; otherwise proceed. */
export function settleDecision(runs) {
  const active = activeDeployRuns(runs);
  if (!active.length) return { wait: false, reason: "no active deploy run on main" };
  return { wait: true, reason: active.map(run => `${run.name} run ${run.id} is ${run.status}`).join("; ") };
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
 * Polls the deploy workflows until none is active on main, or the bound elapses. A read failure or the bound
 * never blocks the QA run: it logs the reason and proceeds (the run has its own timeout).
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
    const decision = settleDecision(runs);
    if (!decision.wait) {
      log(`live-qa deploy settle: ${decision.reason}`);
      return { waited: now() > started, reason: decision.reason };
    }
    if (now() - started >= maxMs) {
      log(`live-qa deploy settle: still active after ${Math.round(maxMs / 60_000)} min (${decision.reason}); proceeding`);
      return { waited: true, reason: "timeout" };
    }
    log(`live-qa deploy settle: waiting — ${decision.reason}`);
    await sleep(pollMs);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await waitForDeploys();
}
