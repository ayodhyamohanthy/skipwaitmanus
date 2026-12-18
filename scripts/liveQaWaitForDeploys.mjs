#!/usr/bin/env node
// QA-deploy-settle (D-240, D-409, issue #3278, QA-live-settle-budget D-591, BUG-3365): never start live QA while a
// Deploy API or Deploy Web run on main is still active, or while the live web release's hashed assets are still
// answering 404 after the deploy workflow finished (Cloudflare Pages propagation: new HTML, lazy chunk missing). A QA
// run that overlaps either sees 404 chunks and an unmounted app shell (the Account menu is not visible), filing false
// bugs. Live QA waits for the same settle, bounded, and only captures when it settled (or a read failed); a bound
// still waiting reports settled=false so the workflow skips capture cleanly instead of racing the rollout.
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const DEPLOY_WORKFLOWS = ["Deploy API (Cloudflare Containers)", "Deploy Web (Cloudflare Pages)"];
export const DEPLOY_WORKFLOW_FILES = ["deploy-api.yml", "deploy-pages.yml"];
export const ACTIVE_STATUSES = new Set(["queued", "in_progress", "waiting", "requested", "pending"]);
export const WAIT_POLL_MS = 10_000;
export const WAIT_MAX_MS = 15 * 60_000;
export const LIVE_ORIGIN = "https://skipwait.me";
const ASSET_TIMEOUT_MS = 30_000;
const ASSET_CONCURRENCY = 8;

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

/** Same-origin asset paths (`/assets/*.js` or `.css`) a document or Vite entry bundle names. */
export function assetPaths(text) {
  const paths = new Set();
  for (const match of String(text ?? "").matchAll(/assets\/[A-Za-z0-9._-]+\.(?:js|css)/g)) paths.add(`/${match[0]}`);
  return [...paths];
}

async function firstFailure(items, limit, check) {
  let next = 0, failure = null;
  const worker = async () => {
    while (failure === null && next < items.length) {
      const failed = await check(items[next++]);
      if (failed && failure === null) failure = failed;
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return failure;
}

/**
 * After a Deploy Web workflow finishes, Cloudflare Pages can serve the new HTML while one of its lazily imported
 * chunks still answers 404 for a short propagation window (BUG-3365: GoalVerifiedMark-CcON_A1a.js on /ask and
 * /settings). Returns the first asset not answering 200 as "<path> answered <status>", or null when the release is
 * ready. An unreadable origin or an HTML page naming no assets is treated like a GitHub read failure: proceed.
 */
export async function pendingLiveAsset(origin = LIVE_ORIGIN, fetchImpl = fetch, options = {}) {
  const timeout = () => AbortSignal.timeout(options.timeoutMs ?? ASSET_TIMEOUT_MS);
  let html;
  try {
    const response = await fetchImpl(`${origin}/`, { signal: timeout() });
    if (!response.ok) return null;
    html = await response.text();
  } catch {
    return null;
  }
  const fromHtml = assetPaths(html);
  if (!fromHtml.length) return null;
  const entryTexts = [];
  const entryFailure = await firstFailure(fromHtml, 4, async path => {
    try {
      const response = await fetchImpl(`${origin}${path}`, { signal: timeout() });
      if (!response.ok) return `${path} answered ${response.status}`;
      if (path.endsWith(".js")) entryTexts.push(await response.text());
      return null;
    } catch {
      return `${path} answered no response`;
    }
  });
  if (entryFailure) return entryFailure;
  const referenced = new Set(fromHtml);
  for (const text of entryTexts) for (const path of assetPaths(text)) referenced.add(path);
  const chunks = [...referenced].filter(path => !fromHtml.includes(path));
  if (!chunks.length) return null;
  return firstFailure(chunks, ASSET_CONCURRENCY, async path => {
    for (const method of ["HEAD", "GET"]) {
      try {
        const response = await fetchImpl(`${origin}${path}`, { method, signal: timeout() });
        if (response.ok) return null;
        if (method === "HEAD" && (response.status === 405 || response.status === 501)) continue;
        return `${path} answered ${response.status}`;
      } catch {
        return `${path} answered no response`;
      }
    }
    return `${path} answered no response`;
  });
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
 * Polls the deploy workflows until none is active on main and the live release's referenced assets answer 200, or
 * the bound elapses. A read failure keeps the run going (settled=true, as before); a bound still waiting on a deploy
 * or an asset returns reason "timeout" so the caller skips capture.
 */
export async function waitForDeploys(env = process.env, options = {}) {
  const fetchImpl = options.fetchImpl ?? fetch;
  const sleep = options.sleep ?? (ms => new Promise(resolve => setTimeout(resolve, ms)));
  const now = options.now ?? (() => Date.now());
  const pollMs = options.pollMs ?? WAIT_POLL_MS;
  const maxMs = options.maxMs ?? WAIT_MAX_MS;
  const log = options.log ?? (line => console.log(line));
  const origin = options.origin ?? LIVE_ORIGIN;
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
    const pending = decision.wait ? null : await pendingLiveAsset(origin, fetchImpl, { timeoutMs: options.assetTimeoutMs });
    if (!decision.wait && !pending) {
      log(`live-qa deploy settle: ${decision.reason}`);
      return { waited: now() > started, reason: decision.reason };
    }
    const why = decision.wait ? decision.reason : `live ${pending}`;
    if (now() - started >= maxMs) {
      log(`live-qa deploy settle: still ${decision.wait ? "active" : "not ready"} after ${Math.round(maxMs / 60_000)} min (${why}); skipping capture`);
      return { waited: true, reason: "timeout" };
    }
    log(`live-qa deploy settle: waiting — ${why}`);
    await sleep(pollMs);
  }
}

/** GITHUB_OUTPUT line the workflow gates capture and the a11y scan on: false when a deploy or its assets are not ready. */
export function settleOutput(result) {
  return `settled=${result?.reason === "timeout" ? "false" : "true"}\n`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = await waitForDeploys();
  const output = settleOutput(result);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, output);
  console.log(`live-qa deploy settle: ${output.trim()}`);
}
