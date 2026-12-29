#!/usr/bin/env node
/**
 * One catch-up decision per head, not one per CI completion.
 *
 * The catch-up workflows fire on `workflow_run: CI completed` for main. When CI for one head completes more
 * than once - a re-run, a cancellation and a retry - the catch-up runs again for a head it has already
 * decided. On 20 Dec 2026 head a063d1696 carried 7 Release verify catch-up runs, 3 Deploy API catch-up runs
 * and 3 Deploy Web catch-up runs, and the queue those runs sat in pushed a merged fix's deploy behind main's
 * own CI. The catch-up itself is right and stays; it just does not need to decide the same head twice (D-865).
 *
 * Prints `skip=true|false` for $GITHUB_OUTPUT. Any error prints skip=false: a catch-up that cannot read its
 * own history still runs, because being late is worse than being repeated.
 *
 * A run that SKIPPED does not consume the head (21 Dec 2026). The guard used to treat any earlier run for
 * the head as a decision, and one of those decisions can itself be a skip: the catch-up for 169cbe2dc
 * skipped at 13:53 with "main moved on to 169cbe2dc; that commit's own CI decides", and run 50816707942 at
 * 13:59 then skipped at THIS guard - "Decide this head once" succeeded while "Decide whether the live web is
 * owed a deploy", "Report the decision" and "Dispatch Deploy Web on main" all read skipped. The head was
 * spent, the live web stayed on 433200ca9 for hours, and nothing could raise it again. So a decision counts
 * only when the earlier run actually reached the decision step; a run whose decision step was skipped left
 * the head undecided and this run decides it. Do not "simplify" this back to one run per head: that
 * reintroduces a deadlock that takes an evening to find. The workflow also re-arms on a schedule, so a head
 * that is still undecided is picked up without a push.
 */
const [, , workflowFile] = process.argv;

async function main() {
  const token = process.env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPOSITORY;
  const runId = String(process.env.GITHUB_RUN_ID ?? "");
  const api = process.env.GITHUB_API_URL || "https://api.github.com";
  if (!token || !repo || !workflowFile || !runId) {
    console.log("skip=false");
    console.error("catch-up-once: missing token, repository, workflow file or run id; running the catch-up");
    return;
  }
  const event = await readEvent();
  const head = event?.workflow_run?.head_sha;
  const ciUpdatedAt = typeof event?.workflow_run?.updated_at === "string" ? event.workflow_run.updated_at : "";
  const ciConcludedAt = Date.parse(ciUpdatedAt);
  if (!head) {
    console.log("skip=false");
    console.error("catch-up-once: the event names no head sha; running the catch-up");
    return;
  }
  let res;
  try {
    res = await fetch(`${api}/repos/${repo}/actions/workflows/${workflowFile}/runs?head_sha=${head}&per_page=50`, {
      headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json" },
      signal: AbortSignal.timeout(20_000),
    });
  } catch (error) {
    console.log("skip=false");
    console.error(`catch-up-once: could not reach GitHub to list runs for ${head} (${error?.message ?? error}); running the catch-up`);
    return;
  }
  if (!res.ok) {
    console.log("skip=false");
    console.error(`catch-up-once: could not list runs for ${head} (${res.status}); running the catch-up`);
    return;
  }
  const runs = (await res.json())?.workflow_runs ?? [];
  // A run that is still queued or in progress is a decision in flight: the three catch-ups for one head are
  // created in the same second, so waiting for a sibling to finish let all three decide the head (measured
  // 20 Dec 2026: three whole dispatch batches, 25 runs on one head). Only a cancelled run is ignored, so a
  // head whose only run was cancelled can still be decided.
  const decided = runs.filter(run => String(run.id) !== runId && !(run.status === "completed" && run.conclusion === "cancelled"));
  if (!decided.length) {
    console.log("skip=false");
    console.error(`catch-up-once: no earlier run for this head; deciding ${head}`);
    return;
  }
  const ordered = decided.sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
  // A decision still in flight is a decision: the sibling runs start together, so wait for it.
  const inFlight = ordered.find(candidate => candidate.status !== "completed");
  if (inFlight) {
    console.log("skip=true");
    console.error(`catch-up-once: ${head} is being decided by run ${inFlight.id} (${inFlight.status}); skipping this repeat`);
    return;
  }
  // A decision that skipped is not a decision: see the header. Ask the earliest few runs whether they
  // reached the decision step, and re-decide the head when none of them did.
  const actuallyDecided = [];
  for (const candidate of ordered.slice(0, 5)) {
    const decidedIt = await runReachedItsDecision(candidate.id);
    if (decidedIt === null) {
      // Cannot tell: being late is worse than being repeated, so this run decides the head.
      console.log("skip=false");
      console.error(`catch-up-once: could not read the steps of run ${candidate.id}; deciding ${head} again`);
      return;
    }
    if (decidedIt) actuallyDecided.push(candidate);
  }
  if (!actuallyDecided.length) {
    console.log("skip=false");
    console.error(`catch-up-once: every earlier run for ${head} skipped before deciding; deciding ${head} now`);
    return;
  }
  // #5808: an earlier catch-up that completed before this head's own CI concluded was raised by an older
  // completion and judged whatever target was newest then, not this head's CI completion. It does not
  // consume the head, so this run decides it. A missing event time keeps today's behaviour unchanged.
  let deciding = actuallyDecided;
  if (Number.isFinite(ciConcludedAt)) {
    deciding = actuallyDecided.filter(candidate => {
      const decidedAt = Date.parse(candidate.updated_at ?? "");
      return !Number.isFinite(decidedAt) || decidedAt >= ciConcludedAt;
    });
    if (!deciding.length) {
      const earlier = actuallyDecided[0];
      console.log("skip=false");
      console.error(`catch-up-once: run ${earlier.id} decided at ${earlier.updated_at} before ${head}'s CI concluded at ${ciUpdatedAt}; deciding ${head} now`);
      return;
    }
  }
  const first = deciding[0];
  console.log("skip=true");
  console.error(`catch-up-once: ${head} was already decided by run ${first.id} (${first.status}/${first.conclusion}); skipping this repeat`);
}

/**
 * Did this run reach its own decision step, or did it skip at this guard? True when a step whose name starts
 * "Decide whether" ran (any conclusion but skipped); false when the run's steps show that step skipped; null
 * when the run's jobs cannot be read.
 */
async function runReachedItsDecision(runId) {
  const token = process.env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPOSITORY;
  const api = process.env.GITHUB_API_URL || "https://api.github.com";
  if (!token || !repo || !runId) return null;
  try {
    const res = await fetch(`${api}/repos/${repo}/actions/runs/${runId}/jobs?per_page=100`, {
      headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json" },
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) return null;
    const jobs = (await res.json())?.jobs ?? [];
    const steps = jobs.flatMap(job => job?.steps ?? []);
    const decision = steps.filter(step => typeof step?.name === "string" && step.name.startsWith("Decide whether"));
    if (!decision.length) return null;
    return decision.some(step => step.conclusion !== "skipped");
  } catch {
    return null;
  }
}

async function readEvent() {
  try {
    const { readFileSync } = await import("node:fs");
    return JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH ?? "", "utf8"));
  } catch {
    return null;
  }
}

await main();
