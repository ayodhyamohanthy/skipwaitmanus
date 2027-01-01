#!/usr/bin/env node
// LIVE-behind-watch (D-1102): production behind main must never be silent.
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

/**
 * D-1112: the web deploy's own path filter (deploy-pages.yml), so the web line measures the commit the web
 * deploy is actually waiting for rather than the newest merge of anything.
 */
export const WEB_PATHS = [
  /^client\//, /^shared\//, /^functions\//,
  // WEB-content-json (owner, 1 Jan 2027): imported by client/src/pages/CompanyClaim.tsx, so it is served bytes even
  // though it does not live under client/. This list must agree with deploy-pages.yml's push paths; when they
  // disagree the catch-up and the behind-check describe the same web differently.
  /^design\/goal-ui\/content\.json$/,
  /^scripts\/prerender-public-pages\.tsx$/, /^scripts\/prerenderSeo\.ts$/, /^scripts\/routePreload\.ts$/,
  /^vite\.config\.ts$/, /^package\.json$/, /^pnpm-lock\.yaml$/,
];

/** True when a commit's changed files include a path the web deploy ships. */
/**
 * REL-halves-gap-by-class (owner, 1 Jan 2027): the API and the web deploy separately and are allowed to sit on
 * different commits - each half resolves its own target from main, and the guards that matter (REL-rollback-skew,
 * D-212, and the shared-schema guard, D-1258) refuse the dangerous orders rather than requiring equality. What the
 * alert could not say was whether a particular gap mattered: "api ahead by 15 commits" is true and supports the
 * false inference that the site is serving a mismatched pair. On 1 Jan 2027 the fifteen commits between the two
 * halves contained nothing under client/, shared/ or the schema contract, so the gap was in things the web does not
 * render - and a person had to read commit lists to find that out. This classifies the files between the halves so
 * the alert says it in the same line. It changes what is reported, never what any guard refuses.
 */
export const GAP_CLASSES = Object.freeze([
  ["client", /^client\//],
  ["shared", /^shared\//],
  ["schema", /^drizzle\/|^server\/schema\.ts$|^server\/schemaReconcile\.ts$/],
  ["functions", /^functions\//],
  ["server", /^server\//],
  ["scripts", /^scripts\//],
  ["docs", /^docs\//],
]);

/**
 * Count the files between the two halves by class. Each file lands in the first class it matches, so the counts
 * add up to the file count and `other` is what no class claims - never a silent remainder.
 */
export function classifyGapFiles(files) {
  const list = (files ?? []).filter(file => typeof file === "string" && file.length > 0);
  const counts = Object.fromEntries(GAP_CLASSES.map(([name]) => [name, 0]));
  let other = 0;
  for (const file of list) {
    const match = GAP_CLASSES.find(([, pattern]) => pattern.test(file));
    if (match) counts[match[0]] += 1;
    else other += 1;
  }
  return { files: list.length, counts, other };
}

/**
 * One line naming the gap between the halves by class, or null when they are the same commit.
 *
 * `gap` is what the caller read from the compare endpoint: `{ commits, files }`. A null gap means the range could
 * not be read, and the line says so rather than reporting zeros, because a zero that means "unread" is the defect
 * this whole row exists to remove.
 */
export function gapLine({ apiLive, webLive, gap } = {}) {
  if (!apiLive || !webLive || apiLive === webLive) return null;
  const short = sha => String(sha).slice(0, 9);
  const pair = `api ${short(apiLive)} and web ${short(webLive)}`;
  if (!gap || typeof gap.files !== "number") {
    return `${pair} are on different commits and the files between them could not be read, so this says nothing about whether the gap matters`;
  }
  const { counts, other } = gap;
  const parts = GAP_CLASSES.map(([name]) => `${counts[name] ?? 0} ${name}`);
  if (other) parts.push(`${other} other`);
  const commits = typeof gap.commits === "number" ? gap.commits : null;
  return `${pair} are ${commits === null ? "on different commits" : `${commits} commits apart`}: ${gap.files} files changed, ${parts.join(", ")}`;
}

export function touchesWeb(files) {
  return (files ?? []).some(file => WEB_PATHS.some(pattern => pattern.test(file)));
}

/**
 * When a CI run proves its commit green, or null.
 *
 * D-1112: this is the clock's only source. The old rule asked whether EVERY check-run on the commit had
 * completed, which on a merge commit includes the deploy workflow's own checks - so a commit could not become
 * the target until its deploy had finished, and the lag the monitor exists to report could never accumulate.
 * A deploy check proves a commit shipped; it is not evidence that the commit is good.
 */
export function ciGreenSince(run) {
  if (!run || run.status !== "completed" || run.conclusion !== "success") return null;
  return run.updated_at ?? run.run_started_at ?? run.created_at ?? null;
}

/**
 * The decision for one surface, and the whole picture for both.
 *
 * D-1112: API and web deploy separately, so they are measured separately. One line per surface, each with its
 * own live sha, its own target and its own lag; mixing them lets a real lag hide behind a healthy other half.
 */
export function decideSurfaces({ surfaces, now, thresholdMinutes = DEFAULT_THRESHOLD_MINUTES }) {
  const lines = {};
  for (const [name, surface] of Object.entries(surfaces)) {
    lines[name] = { surface: name, ...decideBehind({
      live: surface?.live, target: surface?.target, compareStatus: surface?.compareStatus,
      greenSince: surface?.greenSince, now, thresholdMinutes,
    }), live: surface?.live ?? null, target: surface?.target ?? null, greenSince: surface?.greenSince ?? null };
  }
  return { thresholdMinutes, behind: Object.values(lines).some(line => line.behind), surfaces: lines };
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

/**
 * Newest main commit whose own CI concluded success, with when it did.
 *
 * D-1112: green means the CI workflow says so, nothing else. `webOnly` walks the same list and returns the
 * newest green commit that changed a path the web deploy ships.
 */
export async function newestGreenMainCommit({ limit = 15, webOnly = false, deps = {} } = {}) {
  const commits = deps.commits ?? await getJson(`/repos/${repo}/commits?sha=main&per_page=${limit}`);
  const ciRun = deps.ciRun ?? (async sha => {
    const runs = await getJson(`/repos/${repo}/actions/workflows/ci.yml/runs?head_sha=${sha}&per_page=10`);
    const list = runs.workflow_runs ?? [];
    return list.find(run => run.event === "push" && run.head_branch === "main") ?? list.find(run => run.event === "push") ?? null;
  });
  const files = deps.files ?? (async sha => {
    const commit = await getJson(`/repos/${repo}/commits/${sha}`);
    if ((commit.files ?? []).length) return commit.files.map(file => file.filename);
    // A merge commit reports no files of its own; compare against its first parent to see what it brought in.
    const parent = commit.parents?.[0]?.sha;
    if (!parent) return [];
    const diff = await getJson(`/repos/${repo}/compare/${parent}...${sha}`);
    return (diff.files ?? []).map(file => file.filename);
  });
  for (const commit of commits) {
    const sha = commit.sha;
    const greenSince = ciGreenSince(await ciRun(sha));
    if (!greenSince) continue;
    if (webOnly && !touchesWeb(await files(sha))) continue;
    return { sha, greenSince };
  }
  return null;
}

/** The API's live commit, from its own health endpoint. */
export async function liveApiSha(origin = "https://skipwait.me") {
  const response = await fetch(`${origin}/api/health?cb=${Date.now()}`, { headers: { "cache-control": "no-cache" } });
  const body = await response.json().catch(() => null);
  return typeof body?.commitSha === "string" ? body.commitSha : null;
}

/** The most recent catch-up or reconcile run that decided not to deploy, for the issue body. */
export async function lastSkippedDeployRun() {
  const runs = await getJson(`/repos/${repo}/actions/runs?per_page=40`);
  const candidate = (runs.workflow_runs ?? []).find(run => /^Deploy (Web|API)/.test(run.name) && run.conclusion !== "failure");
  return candidate ? { name: candidate.name, url: candidate.html_url, head: candidate.head_sha.slice(0, 9) } : null;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [liveApi, liveWeb] = await Promise.all([liveApiSha(), liveWebSha()]);
  const [greenAny, greenWeb] = await Promise.all([
    newestGreenMainCommit(),
    newestGreenMainCommit({ webOnly: true }),
  ]);
  const compareFor = async (live, green) =>
    live && green ? await getJson(`/repos/${repo}/compare/${live}...${green.sha}`) : null;
  const surfaces = {
    api: { live: liveApi, target: greenAny?.sha, greenSince: greenAny?.greenSince, compareStatus: (await compareFor(liveApi, greenAny))?.status },
    web: { live: liveWeb, target: greenWeb?.sha, greenSince: greenWeb?.greenSince, compareStatus: (await compareFor(liveWeb, greenWeb))?.status },
  };
  const decision = decideSurfaces({
    surfaces,
    now: new Date().toISOString(),
    thresholdMinutes: Number(process.env.LIVE_BEHIND_THRESHOLD_MINUTES ?? DEFAULT_THRESHOLD_MINUTES),
  });
  // REL-halves-gap-by-class: the two halves are allowed to differ; this says whether the difference matters.
  let halves = null;
  if (liveApi && liveWeb && liveApi !== liveWeb) {
    const compare = await getJson(`/repos/${repo}/compare/${liveWeb}...${liveApi}`);
    halves = gapLine({
      apiLive: liveApi,
      webLive: liveWeb,
      gap: compare ? { commits: compare.total_commits, files: (compare.files ?? []).length, ...classifyGapFiles((compare.files ?? []).map(file => file.filename)) } : null,
    });
  }
  const skipped = decision.behind ? await lastSkippedDeployRun() : null;
  const out = { ...decision, halves, skipped };
  console.log(JSON.stringify(out, null, 2));
  if (process.env.GITHUB_OUTPUT) {
    const lines = [`behind=${decision.behind}`];
    for (const [name, line] of Object.entries(decision.surfaces)) {
      lines.push(`behind_${name}=${line.behind}`, `live_${name}=${line.live ?? ""}`, `target_${name}=${line.target ?? ""}`,
        `green_since_${name}=${line.greenSince ?? ""}`, `minutes_${name}=${line.minutes ?? ""}`, `reason_${name}=${line.reason}`);
    }
    if (halves) lines.push(`halves=${halves}`);
    if (skipped) lines.push(`skipped_run=${skipped.name} ${skipped.url}`);
    const { appendFileSync } = await import("node:fs");
    appendFileSync(process.env.GITHUB_OUTPUT, lines.join("\n") + "\n");
  }
  process.exit(decision.behind ? 1 : 0);
}
