#!/usr/bin/env node
// DEPLOY-requested-vs-resolved witness (owner, 1 Jan 2027, ruling on PR #7849): "success" on a Deploy API run
// must mean the run shipped the commit it was dispatched for, not merely that it shipped what it resolved.
// Run 53088125303 was dispatched for 5f3a4353, resolved 3cbd0d76, shipped it, and every job passed;
// production answered a commit 24 behind main while the run read green (docs/deploy-target-mismatch.md).
//
// The witness does not belong inside deploy-api.yml: scripts/requireGreenRelease.test.ts pins that a job
// carrying a require-green-release step has no `if:` beyond its needs condition, and a job that is skipped
// cannot judge anything (run 53094223516 resolved a commit already live, skipped every job, and concluded
// green having shipped nothing). It is its own workflow_run reader: after a Deploy API run completes it reads
// the run's requested head and its resolve-target output, compares them, and fails loudly naming both shas,
// their ancestry and the live API sha. It never changes what is deployed and never stops a deploy.
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const FULL_SHA = /^[0-9a-f]{40}$/;
const LIVE_HEALTH_URL = "https://skipwait.me/api/health/ready";

/** Strip a GitHub log timestamp prefix (`2027-01-01T08:53:30.6315496Z `) and ANSI colour codes from one log line. */
export function cleanLogLine(line) {
  return String(line ?? "")
    .replace(/\u001b\[[0-9;]*m/g, "")
    .replace(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z\s+/, "")
    .trim();
}

/** The lines resolve-target printed for one completed run: the requested head, the resolved target, tip and live. */
export function parseResolveTargetLog(log) {
  const out = { requested: null, target: null, tip: null, live: null };
  for (const raw of String(log ?? "").split("\n")) {
    const line = cleanLogLine(raw);
    let match = /^deploy requested:\s*([0-9a-f]{40})$/.exec(line);
    if (match) { out.requested = match[1]; continue; }
    match = /^deploy target:\s*([0-9a-f]{40})$/.exec(line);
    if (match) { out.target = match[1]; continue; }
    match = /^this run:\s*([0-9a-f]{40}); main tip:\s*([0-9a-f]{40}); production:\s*([0-9a-f]{40})$/.exec(line);
    if (match) { out.tip = match[2]; out.live = match[3]; continue; }
  }
  return out;
}

/** The one word for how the resolved target sits against the requested head, from a GitHub compare answer. */
export function ancestryOf(compare) {
  const status = compare?.status;
  if (status === "identical") return { relation: "identical", text: "resolved equals requested" };
  if (status === "ahead") return { relation: "resolved-newer", text: "requested is an ancestor of resolved: a newer commit shipped" };
  if (status === "behind") return { relation: "resolved-older", text: "resolved is an ancestor of requested: an older commit shipped" };
  if (status === "diverged") return { relation: "diverged", text: "requested and resolved have diverged" };
  return { relation: "unknown", text: "ancestry could not be read from the GitHub compare API" };
}

/**
 * The verdict, from the values the run printed plus the ancestry and live reads. Green only when the run
 * shipped the commit it was dispatched for. `target` missing is red and says the resolve-target output could
 * not be read, rather than passing silently.
 */
export function buildVerdict({ runId, run = {}, requested, target, ancestry = null, liveSha = null, deployJob = null }) {
  const head = FULL_SHA.test(requested ?? "") ? requested : FULL_SHA.test(run.head_sha ?? "") ? run.head_sha : null;
  const shipped = FULL_SHA.test(target ?? "") ? target : null;
  const deploy = deployJob ? `${deployJob.conclusion ?? deployJob.status ?? "unknown"}` : "missing from the run's jobs";
  const live = FULL_SHA.test(liveSha ?? "") ? liveSha : "unknown";
  const base = `Deploy API run ${runId ?? run.id ?? "?"} (${run.event ?? "event unknown"}, concluded ${run.conclusion ?? "unknown"})`;
  const summaryLines = [
    `### Deploy API verdict: run ${runId ?? run.id ?? "?"}`,
    "",
    `- run: ${base}`,
    `- requested head: \`${head ?? "unknown"}\``,
    `- resolved and shipped: \`${shipped ?? "unknown"}\``,
    `- deploy job: ${deploy}`,
    `- live API sha: \`${live}\``,
  ];
  if (!shipped) {
    const text = "resolve-target printed no deploy target for this run, so what it shipped cannot be compared with what it was asked for";
    return {
      ok: false,
      relation: "unreadable",
      headline: `${base}: ${text}`,
      lines: [`${base}: ${text}`, `requested head: ${head ?? "unknown"}`, `live API sha: ${live}`],
      summary: [...summaryLines, "", `- verdict: **red** - ${text}`].join("\n"),
    };
  }
  if (!head) {
    const text = "the run names no requested head (head_sha unreadable), so the shipped commit cannot be compared with it";
    return {
      ok: false,
      relation: "unreadable",
      headline: `${base}: ${text}`,
      lines: [`${base}: ${text}`, `resolved and shipped: ${shipped}`, `live API sha: ${live}`],
      summary: [...summaryLines, "", `- verdict: **red** - ${text}`].join("\n"),
    };
  }
  if (head === shipped) {
    const text = "shipped the commit it was dispatched for";
    return {
      ok: true,
      relation: "identical",
      headline: `${base}: ${text} (${shipped})`,
      lines: [`${base}: ${text}`, `requested and shipped: ${shipped}`, `live API sha: ${live}`],
      summary: [...summaryLines, "", `- ancestry: ${text}`, `- verdict: **green** - ${text}`].join("\n"),
    };
  }
  const ancestryText = (ancestry?.relation && ancestry.text) || ancestryOf(ancestry).text;
  const text = `shipped a commit it was not dispatched for: requested ${head}, resolved and shipped ${shipped} - ${ancestryText}`;
  return {
    ok: false,
    relation: ancestry?.relation ?? ancestryOf(ancestry).relation,
    headline: `${base}: ${text}`,
    lines: [
      `${base}: ${text}`,
      `requested head: ${head}`,
      `resolved and shipped: ${shipped}`,
      `ancestry: ${ancestryText}`,
      `deploy job: ${deploy}`,
      `live API sha: ${live}`,
    ],
    summary: [
      ...summaryLines,
      "",
      `- ancestry: ${ancestryText}`,
      `- verdict: **red** - the run did not ship the commit it was dispatched for. Evidence and the fix shape: docs/deploy-target-mismatch.md.`,
    ].join("\n"),
  };
}

function apiBase(apiUrl) {
  return String(apiUrl || "https://api.github.com").replace(/\/$/, "");
}

async function readJson(fetchImpl, url, headers, timeoutMs = 20_000) {
  const res = await fetchImpl(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`GET ${url} answered HTTP ${res.status}`);
  return res.json();
}

/** Read the live API sha, cache-busted: /api/health/ready is what the API's identity answers, never build-info.json. */
export async function readLiveSha(fetchImpl = fetch, healthUrl = LIVE_HEALTH_URL) {
  try {
    const url = `${healthUrl}${healthUrl.includes("?") ? "&" : "?"}cb=${Date.now()}${Math.floor(Math.random() * 1000)}`;
    const res = await fetchImpl(url, {
      headers: { "cache-control": "no-cache", pragma: "no-cache" },
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) return null;
    const body = await res.json();
    return FULL_SHA.test(body?.commitSha ?? "") ? body.commitSha : null;
  } catch {
    return null;
  }
}

/**
 * The whole witness for one completed Deploy API run: read the run, its jobs and the resolve-target log, read
 * the ancestry from the compare API and the live sha, and return the verdict. Read failures leave the verdict
 * red and say which read failed; they never turn into a pass.
 */
export async function witnessDeployRun({
  runId,
  repo,
  token,
  apiUrl = "https://api.github.com",
  fetchImpl = fetch,
  healthUrl = LIVE_HEALTH_URL,
} = {}) {
  const base = apiBase(apiUrl);
  const headers = {
    accept: "application/vnd.github+json",
    "x-github-api-version": "2022-11-28",
    "user-agent": "skipwait-deploy-verdict",
    ...(token ? { authorization: `Bearer ${token}` } : {}),
  };
  const repoPath = `${base}/repos/${repo}`;
  const run = await readJson(fetchImpl, `${repoPath}/actions/runs/${runId}`, headers);
  const jobsBody = await readJson(fetchImpl, `${repoPath}/actions/runs/${runId}/jobs?per_page=100`, headers);
  const jobs = Array.isArray(jobsBody?.jobs) ? jobsBody.jobs : [];
  const resolveJob = jobs.find(job => job?.name === "resolve-target");
  const deployJob = jobs.find(job => job?.name === "deploy") ?? null;
  let log = "";
  if (resolveJob?.id) {
    try {
      const res = await fetchImpl(`${repoPath}/actions/jobs/${resolveJob.id}/logs`, { headers, signal: AbortSignal.timeout(30_000) });
      if (res.ok) log = await res.text();
    } catch {
      log = "";
    }
  }
  const parsed = parseResolveTargetLog(log);
  const requested = parsed.requested ?? run?.head_sha ?? null;
  const target = parsed.target;
  let ancestry = null;
  if (FULL_SHA.test(requested ?? "") && FULL_SHA.test(target ?? "")) {
    try {
      const compare = await readJson(fetchImpl, `${repoPath}/compare/${requested}...${target}`, headers);
      ancestry = ancestryOf(compare);
    } catch {
      ancestry = ancestryOf(null);
    }
  }
  const liveSha = await readLiveSha(fetchImpl, healthUrl);
  return buildVerdict({ runId, run, requested, target, ancestry, liveSha, deployJob });
}

async function main() {
  const args = process.argv.slice(2);
  const runIdx = args.indexOf("--run");
  const runId = runIdx >= 0 ? args[runIdx + 1] : process.env.DEPLOY_RUN_ID;
  if (!runId) {
    console.error("deployVerdict: --run <Deploy API run id> is required");
    process.exitCode = 2;
    return;
  }
  const repo = process.env.GITHUB_REPOSITORY;
  if (!repo) {
    console.error("deployVerdict: GITHUB_REPOSITORY is unset");
    process.exitCode = 2;
    return;
  }
  const verdict = await witnessDeployRun({
    runId,
    repo,
    token: process.env.GITHUB_TOKEN,
    apiUrl: process.env.GITHUB_API_URL || "https://api.github.com",
    healthUrl: process.env.DEPLOY_VERDICT_HEALTH_URL || LIVE_HEALTH_URL,
  });
  for (const line of verdict.lines) console.log(line);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${verdict.summary}\n`);
  if (!verdict.ok) {
    console.log(`::error title=Deploy API did not ship the commit it was dispatched for::${verdict.headline}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    console.error(`deployVerdict: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
}
