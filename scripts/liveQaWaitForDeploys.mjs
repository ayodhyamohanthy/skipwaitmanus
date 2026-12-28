#!/usr/bin/env node
// QA-deploy-settle (D-240, D-409, issue #3278, QA-live-settle-budget D-591, issues #3365/#3366): never start live QA
// while a Deploy API or Deploy Web run on main is still active, wait a short propagation grace after one finished,
// and wait while the live web release's hashed assets still answer 404 after the deploy workflow finished (Cloudflare
// Pages serves the new HTML while a newly hashed lazy chunk is still propagating). A QA run that overlaps either sees
// 404 chunks and an unmounted app shell (the Account menu is not visible), filing false bugs. Live QA waits for the
// same settle, bounded, and only captures when it settled (or a read failed); a bound still settling reports
// settled=false so the workflow skips capture cleanly instead of racing the rollout.
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { isSha, readGitCommitMeta } from "./releaseSmokeCore.mjs";

export const DEPLOY_WORKFLOWS = ["Deploy API (Cloudflare Containers)", "Deploy Web (Cloudflare Pages)"];
export const DEPLOY_WORKFLOW_FILES = ["deploy-api.yml", "deploy-pages.yml"];
export const ACTIVE_STATUSES = new Set(["queued", "in_progress", "waiting", "requested", "pending"]);
export const WAIT_POLL_MS = 10_000;
export const WAIT_MAX_MS = 15 * 60_000;
export const LIVE_ORIGIN = "https://skipwait.me";
/** Issue #3366: Cloudflare Pages served the new HTML before every new hashed chunk answered 200 for ~1-4 min. */
export const PROPAGATION_GRACE_MS = 3 * 60_000;
const ASSET_TIMEOUT_MS = 30_000;
const ASSET_CONCURRENCY = 8;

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

/** BUG-6372: Cloudflare Pages answers a missing hashed asset with its SPA fallback (index.html, 200, text/html). */
function isHtmlFallback(response) {
  const type = String(response.headers?.get?.("content-type") ?? "").toLowerCase();
  return type.includes("text/html") || type.includes("application/xhtml+xml");
}

/**
 * After a Deploy Web workflow finishes, Cloudflare Pages can serve the new HTML while one of its lazily imported
 * chunks still answers 404 for a short propagation window (BUG-3365: GoalVerifiedMark-CcON_A1a.js on /ask and
 * /settings), or answers its SPA HTML fallback with a 200 (BUG-6372: a hashed stylesheet served as text/html left
 * the page unstyled and the Account menu unclickable). Returns the first asset not answering 200 with its own asset
 * type (not HTML) as "<path> answered ...", or null when the release is ready. An unreadable origin or an HTML
 * page naming no assets is treated like a GitHub read failure: proceed.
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
      if (isHtmlFallback(response)) return `${path} answered HTML instead of its asset type`;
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
        if (response.ok) return isHtmlFallback(response) ? `${path} answered HTML instead of its asset type` : null;
        if (method === "HEAD" && (response.status === 405 || response.status === 501)) continue;
        return `${path} answered ${response.status}`;
      } catch {
        return `${path} answered no response`;
      }
    }
    return `${path} answered no response`;
  });
}

/**
 * D-848 (QA-scheduled-capture-starvation): the ready live release, read from its own identity and assets, so a
 * scheduled run can capture while main keeps deploying. "ready" needs /api/health/ready answering ok + state ready
 * with a commit SHA, the web page carrying a git-commit meta, and every referenced asset answering 200 with its own
 * type (not the SPA HTML fallback). "waiting" means a rollout is mid-flip; "unreadable" means the live origin could
 * not be read.
 */
export async function liveReleaseReady(origin = LIVE_ORIGIN, fetchImpl = fetch, options = {}) {
  const timeout = () => AbortSignal.timeout(options.timeoutMs ?? ASSET_TIMEOUT_MS);
  let health;
  try {
    const response = await fetchImpl(`${origin}/api/health/ready`, { signal: timeout() });
    if (!response.ok) return { state: "waiting", why: `live readiness answered ${response.status}` };
    health = await response.json();
  } catch {
    return { state: "unreadable", why: "live readiness unreadable" };
  }
  if (!(health?.ok === true && health?.state === "ready" && isSha(health?.commitSha))) {
    return { state: "waiting", why: `live API is ${String(health?.state ?? "not ready")}` };
  }
  let html;
  try {
    const response = await fetchImpl(`${origin}/`, { signal: timeout() });
    if (!response.ok) return { state: "waiting", why: `live web answered ${response.status}` };
    html = await response.text();
  } catch {
    return { state: "unreadable", why: "live web unreadable" };
  }
  const web = readGitCommitMeta(html);
  if (!isSha(web)) return { state: "waiting", why: "live web release identity missing" };
  const pending = await pendingLiveAsset(origin, fetchImpl, options);
  if (pending) return { state: "waiting", why: `live ${pending}` };
  return { state: "ready", api: health.commitSha, web };
}

async function fetchDeployRuns(env, fetchImpl) {  const root = `${env.GITHUB_API_URL || "https://api.github.com"}/repos/${env.GITHUB_REPOSITORY}`;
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
    const decision = settleDecision(runs, now());
    let proceed = null;
    let why = null;
    if (decision.wait) {
      // D-848: main deploys continuously, so an active run is normal. A ready live release whose assets answer 200
      // is safe to capture; keep waiting when the live release is not ready or an asset still answers 404.
      const live = await liveReleaseReady(origin, fetchImpl, { timeoutMs: options.assetTimeoutMs });
      if (live.state === "ready") proceed = `live release ready (API ${live.api.slice(0, 8)}, web ${live.web.slice(0, 8)}) while main deploys; assets answer 200`;
      else why = `${decision.reason}; ${live.why}`;
    } else {
      const pending = await pendingLiveAsset(origin, fetchImpl, { timeoutMs: options.assetTimeoutMs });
      if (!pending) proceed = decision.reason;
      else why = `live ${pending}`;
    }
    if (proceed) {
      log(`live-qa deploy settle: ${proceed}`);
      return { waited: now() > started, reason: proceed };
    }
    if (now() - started >= maxMs) {
      log(`live-qa deploy settle: still settling after ${Math.round(maxMs / 60_000)} min (${why}); skipping capture`);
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
