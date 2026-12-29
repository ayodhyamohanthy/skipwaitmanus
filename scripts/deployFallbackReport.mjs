#!/usr/bin/env node
// DEPLOY-red-fallback-loud (#5879): make a Deploy API run that ships an older CI-green commit because main's
// tip is red say so loudly. resolve-target calls this helper after target resolution; it computes the
// first-parent gap, reads recent ci.yml runs on main (bounded, read-only), prints the shipped target, the
// tip, the gap and the red CI cause to the log and $GITHUB_STEP_SUMMARY, and publishes fallback_red /
// fallback_reason. fallback_red is true only for a >1 first-parent merge gap with a concluded red CI run
// whose head sits in target..tip; a separate non-blocking red-fallback-check job then fails the workflow
// while the last-green deploy still finishes. No target selection or release gate is changed here.
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";
import { readGitOutput } from "./provenanceGitOutput.mjs";
import { gitHubClient } from "./require-green-release.mjs";

export const RED_CONCLUSIONS = new Set(["failure", "timed_out", "startup_failure"]);
const MAX_LINE = 400;
const MAX_REASON = 600;
const MAX_RUNS = 30;
const MAX_ERROR_DETAILS = 3;
const GENERIC_ERROR = /^process completed with exit code \d+\.?$/i;

/** One safe line for workflow commands, step summary and GITHUB_OUTPUT. */
export function sanitizeLine(value, max = MAX_LINE) {
  const clean = String(value ?? "")
    .replace(/[\r\n\t\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

/**
 * Pure report builder. `runs` is null when the GitHub read failed, so an unreadable API produces an
 * honest "unavailable" line instead of a fabricated cause. `redDetails` is keyed by run id.
 */
export function buildFallbackReport({ target, tip, gap = 0, range = [], runs = [], redDetails = {} }) {
  if (!target || !tip || target === tip) {
    return { fallbackRed: false, fallbackReason: "", lines: [], summary: "" };
  }
  const shipped = sanitizeLine(target);
  const head = sanitizeLine(tip);
  const merges = Number.isFinite(Number(gap)) ? Number(gap) : 0;
  const rangeSet = new Set((Array.isArray(range) ? range : []).map(sha => sanitizeLine(sha)));
  const headline = `Deploy API fallback: shipped ${shipped} (${merges} first-parent merge${merges === 1 ? "" : "s"} behind main tip ${head})`;
  const lines = [headline];
  let summary = `### Deploy API fallback (red main)\n- shipped target: \`${shipped}\`\n- main tip: \`${head}\`\n- first-parent merges behind: ${merges}\n`;

  if (!Array.isArray(runs)) {
    const notice = "CI run data unavailable; cannot determine whether main's newer commits are red";
    lines.push(notice);
    summary += `- CI cause: ${notice}\n`;
    return { fallbackRed: false, fallbackReason: "", lines, summary };
  }

  const redRuns = runs
    .filter(run => rangeSet.has(sanitizeLine(run?.head_sha)) && RED_CONCLUSIONS.has(run?.conclusion))
    .sort((a, b) => Number(b?.id ?? 0) - Number(a?.id ?? 0));
  const red = redRuns[0];
  if (red) {
    const redCommit = sanitizeLine(red.head_sha);
    // DEPLOY-red-repaired (29 Dec 2026): a red that a later commit has already repaired must stop blocking. On
    // 29 Dec 2026 main was red at 77215b2d6 (a guard test #6755 then fixed) and green from 384f509a9 on, but every
    // deploy still failed this check because the red sits inside target..tip; the failed run was then classified as
    // "failed after its gate passed", which stops the catch-up dispatching again, so production could not advance
    // without a person. The rule is the newest concluded run in the window: red only when nothing after it is green.
    // The red is still named - it just stops mattering once something later has concluded success.
    const repairedBy = runs
      .filter(run => rangeSet.has(sanitizeLine(run?.head_sha)) && run?.status === "completed" && run?.conclusion === "success" && Number(run?.id ?? 0) > Number(red?.id ?? 0))
      .sort((a, b) => Number(b?.id ?? 0) - Number(a?.id ?? 0))[0];
    if (repairedBy) {
      const notice = `red CI at ${redCommit} was repaired by the later green CI run ${repairedBy.id} at ${sanitizeLine(repairedBy.head_sha)}; not a fallback`;
      lines.push(notice);
      summary += `- CI cause: ${notice}\n`;
      return { fallbackRed: false, fallbackReason: "", lines, summary };
    }
    const detail = redDetails[String(red.id)] ?? {};
    const url = sanitizeLine(detail.runUrl || red.html_url || "");
    const job = sanitizeLine(detail.job || "unknown failing job");
    const step = sanitizeLine(detail.step || "unknown failed step");
    const error = sanitizeLine(detail.errorLine || "error line unavailable");
    const cause = `red CI at ${redCommit}${url ? ` (${url})` : ""}: ${job} / ${step}: ${error}`;
    lines.push(cause);
    summary += `- red CI: \`${redCommit}\`${url ? ` (${url})` : ""}\n- failing job: ${job} / ${step}\n- first error: ${error}\n`;
    const fallbackRed = merges > 1;
    const fallbackReason = fallbackRed
      ? sanitizeLine(`${headline}; ${cause}; the last-green deploy still finishes while this check fails`, MAX_REASON)
      : "";
    return { fallbackRed, fallbackReason, lines, summary };
  }

  const pending = runs.some(run => rangeSet.has(sanitizeLine(run?.head_sha)) && (run?.status === "queued" || run?.status === "in_progress"));
  const notice = pending
    ? "newer main CI is queued/in progress, not red"
    : "newer main CI is queued, in progress or not yet reported, not red";
  lines.push(notice);
  summary += `- CI cause: ${notice}\n`;
  return { fallbackRed: false, fallbackReason: "", lines, summary };
}

/** Default Git gateway: first-parent commits in target..tip, oldest first, excluding target. */
function defaultGitReader({ env = process.env } = {}) {
  return {
    async firstParentRange(target, tip) {
      const out = readGitOutput(["rev-list", "--first-parent", "--reverse", `${target}..${tip}`], { env });
      return out ? out.split("\n").map(s => s.trim()).filter(Boolean) : [];
    },
  };
}

/** Default GitHub gateway: bounded read of recent main CI runs plus the first failing job/step/error line. */
function defaultGithubReader({ env = process.env } = {}) {
  const apiUrl = env.GITHUB_API_URL || "https://api.github.com";
  const webUrl = (env.GITHUB_SERVER_URL || "https://github.com").replace(/\/$/, "");
  const repo = env.GITHUB_REPOSITORY || "";
  const token = env.GITHUB_TOKEN;
  const client = gitHubClient({ apiUrl, repo, token });
  return {
    recentMainRuns: async (limit = MAX_RUNS) => client.recentMainRuns(limit),
    async redDetail(run) {
      const jobs = await client.ciJobs(run.id);
      const job = jobs.find(j => RED_CONCLUSIONS.has(j?.conclusion));
      const step = (Array.isArray(job?.steps) ? job.steps : []).find(s => RED_CONCLUSIONS.has(s?.conclusion));
      const url = sanitizeLine(run.html_url || `${webUrl}/${repo}/actions/runs/${run.id}`);
      const errorLine = await firstErrorLine({ apiUrl, repo, token, runId: run.id, env });
      return {
        job: sanitizeLine(job?.name || "unknown failing job"),
        step: sanitizeLine(step?.name || "unknown failed step"),
        errorLine: errorLine || "error line unavailable",
        runUrl: url,
      };
    },
  };
}

/** First failure annotation, otherwise a bounded gh --log-failed read; never a fabricated line. */
async function firstErrorLine({ apiUrl, repo, token, runId, env }) {
  const headers = { accept: "application/vnd.github+json", "user-agent": "skipwait-deploy-fallback", ...(token ? { authorization: `Bearer ${token}` } : {}) };
  try {
    const res = await fetch(`${apiUrl.replace(/\/$/, "")}/repos/${repo}/actions/runs/${runId}/annotations?per_page=100`, {
      headers, signal: AbortSignal.timeout(15_000),
    });
    if (res.ok) {
      const body = await res.json();
      const annotations = Array.isArray(body) ? body : [];
      const hit = annotations.find(a => a?.annotation_level === "failure" && !GENERIC_ERROR.test(String(a?.message ?? "").trim().split("\n")[0]));
      if (hit) {
        const line = sanitizeLine(String(hit.message ?? "").trim().split("\n")[0]);
        if (line && !GENERIC_ERROR.test(line)) return line;
      }
    }
  } catch {
    // Fall through to the bounded log read.
  }
  try {
    const log = execFileSync("gh", ["run", "view", String(runId), "--log-failed"], {
      env, encoding: "utf8", timeout: 8_000, maxBuffer: 2 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"],
    });
    const line = String(log).split("\n").map(l => sanitizeLine(l)).find(l => l && !GENERIC_ERROR.test(l) && /(error|assertion|failed|exception)/i.test(l));
    if (line) return line;
  } catch {
    // Neither source exposed a line; the caller reports "error line unavailable".
  }
  return null;
}

/** Called from .github/workflows/deploy-api.yml resolve-target. */
export async function runDeployFallbackReport({
  target, tip, env = process.env,
  gitReader = defaultGitReader({ env }),
  githubReader = defaultGithubReader({ env }),
  outputSink = env.GITHUB_OUTPUT ? line => appendFileSync(env.GITHUB_OUTPUT, `${line}\n`) : () => {},
  summarySink = env.GITHUB_STEP_SUMMARY ? text => appendFileSync(env.GITHUB_STEP_SUMMARY, text) : () => {},
  logSink = line => console.log(line),
} = {}) {
  const args = process.argv.slice(2);
  const flag = name => {
    const at = args.indexOf(`--${name}`);
    return at >= 0 ? args[at + 1] : undefined;
  };
  const resolvedTarget = sanitizeLine(target ?? flag("target"));
  const resolvedTip = sanitizeLine(tip ?? flag("tip"));
  if (!resolvedTarget || !resolvedTip || resolvedTarget === resolvedTip) {
    outputSink("fallback_red=false");
    outputSink("fallback_reason=");
    return { fallbackRed: false, fallbackReason: "", lines: [], summary: "" };
  }

  let range = [];
  try {
    range = await gitReader.firstParentRange(resolvedTarget, resolvedTip);
  } catch {
    range = [];
  }
  const rangeSet = new Set(range.map(sha => sanitizeLine(sha)));
  let runs = null;
  try {
    runs = await githubReader.recentMainRuns(MAX_RUNS);
  } catch {
    runs = null;
  }

  const redDetails = {};
  if (Array.isArray(runs)) {
    const redInRange = runs
      .filter(run => rangeSet.has(sanitizeLine(run?.head_sha)) && RED_CONCLUSIONS.has(run?.conclusion))
      .sort((a, b) => Number(b?.id ?? 0) - Number(a?.id ?? 0))
      .slice(0, MAX_ERROR_DETAILS);
    for (const run of redInRange) {
      try {
        redDetails[String(run.id)] = await githubReader.redDetail(run);
      } catch {
        redDetails[String(run.id)] = null;
      }
    }
  }

  const report = buildFallbackReport({
    target: resolvedTarget,
    tip: resolvedTip,
    gap: range.length,
    range,
    runs,
    redDetails,
  });
  outputSink(`fallback_red=${report.fallbackRed ? "true" : "false"}`);
  outputSink(`fallback_reason=${report.fallbackReason}`);
  if (report.summary) summarySink(report.summary);
  for (const line of report.lines) logSink(line);
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runDeployFallbackReport().catch(error => {
    console.error(`deployFallbackReport: ${sanitizeLine(error?.message || error)}`);
    process.exitCode = 0; // Diagnostics only: never fail the deploy because the report could not read CI.
  });
}
