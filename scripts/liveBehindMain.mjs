#!/usr/bin/env node
// LIVE-behind-watch (D-1097): production behind main must never be silent.
//
// The deploy gate is right and stays as it is: deploy-*-catch-up skips a head whose CI concluded failure, and
// deploy-reconcile only ever asks for a commit whose own CI passed. What was missing on 22 Dec 2026 is the
// signal. Production served a commit older than main for hours while every run involved reported success or a
// `::notice::` inside a run nobody opens, and the first person to notice was a hand probe.
//
// This script answers one question with evidence: is the live commit behind the newest main commit whose own CI
// is green, and has it been that way for longer than the threshold. When it is, the workflow opens one issue
// naming the live commit, the green target and the skipped run, and closes it when the gap closes.
//
// Direction warning, because this cost an hour on 22 Dec 2026: `compare/<base>...<head>` reports the position of
// <head> relative to <base>. `status: "ahead"` means head contains base - so compare(live...target) === "ahead"
// is exactly "live is an ancestor of target", which is the only shape that may alert. `"behind"` is the
// opposite and must never be read as "production is behind".

export const DEFAULT_THRESHOLD_MINUTES = 20;

/** True when `status` from compare/<live>.../<target> means the target contains the live commit. */
export function targetContainsLive(status) {
  return status === "ahead" || status === "identical";
}

/** Minutes between two ISO timestamps, floored, or null when either is unreadable. */
export function minutesBetween(fromIso, toIso) {
  const from = Date.parse(fromIso ?? "");
  const to = Date.parse(toIso ?? "");
  if (!Number.isFinite(from) || !Number.isFinite(to)) return null;
  return Math.floor((to - from) / 60_000);
}

/**
 * The decision, as data, so the threshold and the direction are testable without a network.
 * `greenSince` is when the target's own CI concluded green: the clock starts there, not at the commit date,
 * because a commit is not deployable before its CI has passed.
 */
export function decideBehind({ live, target, compareStatus, greenSince, now, thresholdMinutes = DEFAULT_THRESHOLD_MINUTES }) {
  if (!live || !target) return { behind: false, reason: "a live or target commit could not be read" };
  if (live === target) return { behind: false, reason: "the live commit is the newest green main commit" };
  if (!targetContainsLive(compareStatus)) return { behind: false, reason: `the live commit is not an ancestor of the target (compare: ${compareStatus})` };
  const minutes = minutesBetween(greenSince, now);
  if (minutes === null) return { behind: false, reason: "the target's green time could not be read" };
  if (minutes <= thresholdMinutes) return { behind: false, minutes, reason: `behind for ${minutes} minutes, under the ${thresholdMinutes}-minute threshold` };
  return { behind: true, minutes, reason: `live ${live.slice(0, 9)} is behind green main ${target.slice(0, 9)} for ${minutes} minutes` };
}

const api = (process.env.GITHUB_API_URL || "https://api.github.com").replace(/\/$/, "");
const repo = process.env.GITHUB_REPOSITORY || "";
const token = process.env.GITHUB_TOKEN || "";

async function getJson(path) {
  const response = await fetch(`${api}${path}`, {
    headers: { accept: "application/vnd.github+json", authorization: `Bearer ${token}`, "user-agent": "skipwait-live-behind-watch" },
  });
  if (!response.ok) throw new Error(`${path} answered ${response.status}`);
  return response.json();
}

/** The commit the live web carries, from its git-commit meta tag. */
export async function liveWebSha(site = "https://skipwait.me/") {
  const response = await fetch(`${site}?cb=${Date.now()}`, { headers: { "cache-control": "no-cache" } });
  const html = await response.text();
  return /name="git-commit" content="([0-9a-f]{40})"/.exec(html)?.[1] ?? null;
}

/** Newest main commit whose own CI concluded success, with when it did. */
export async function newestGreenMainCommit(limit = 15) {
  const commits = await getJson(`/repos/${repo}/commits?sha=main&per_page=${limit}`);
  for (const commit of commits) {
    const sha = commit.sha;
    const runs = await getJson(`/repos/${repo}/commits/${sha}/check-runs?per_page=100`);
    const checks = runs.check_runs ?? [];
    if (!checks.length) continue;
    if (checks.some(check => check.status !== "completed")) continue;
    if (checks.some(check => check.conclusion === "failure" || check.conclusion === "timed_out")) continue;
    const ci = checks.find(check => check.name === "unit + component + route tests") ?? checks[0];
    return { sha, greenSince: ci.completed_at ?? commit.commit.committer.date };
  }
  return null;
}

/** The most recent catch-up or reconcile run that decided not to deploy, for the issue body. */
export async function lastSkippedDeployRun() {
  const runs = await getJson(`/repos/${repo}/actions/runs?per_page=40`);
  const candidate = (runs.workflow_runs ?? []).find(run => /^Deploy (Web|API)/.test(run.name) && run.conclusion !== "failure");
  return candidate ? { name: candidate.name, url: candidate.html_url, head: candidate.head_sha.slice(0, 9) } : null;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const live = await liveWebSha();
  const green = await newestGreenMainCommit();
  const compare = live && green ? await getJson(`/repos/${repo}/compare/${live}...${green.sha}`) : null;
  const decision = decideBehind({
    live,
    target: green?.sha,
    compareStatus: compare?.status,
    greenSince: green?.greenSince,
    now: new Date().toISOString(),
    thresholdMinutes: Number(process.env.LIVE_BEHIND_THRESHOLD_MINUTES ?? DEFAULT_THRESHOLD_MINUTES),
  });
  const skipped = decision.behind ? await lastSkippedDeployRun() : null;
  const out = { ...decision, live, target: green?.sha ?? null, greenSince: green?.greenSince ?? null, skipped };
  console.log(JSON.stringify(out, null, 2));
  if (process.env.GITHUB_OUTPUT) {
    const lines = [`behind=${decision.behind}`, `reason=${decision.reason}`];
    if (out.live) lines.push(`live=${out.live}`);
    if (out.target) lines.push(`target=${out.target}`);
    if (out.greenSince) lines.push(`green_since=${out.greenSince}`);
    if (decision.minutes !== undefined) lines.push(`minutes=${decision.minutes}`);
    if (skipped) lines.push(`skipped_run=${skipped.name} ${skipped.url}`);
    const { appendFileSync } = await import("node:fs");
    appendFileSync(process.env.GITHUB_OUTPUT, lines.join("\n") + "\n");
  }
  process.exit(decision.behind ? 1 : 0);
}
