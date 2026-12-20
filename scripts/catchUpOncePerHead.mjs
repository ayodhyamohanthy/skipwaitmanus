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
  const first = decided.sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))[0];
  console.log("skip=true");
  console.error(`catch-up-once: ${head} was already decided by run ${first.id} (${first.status}/${first.conclusion}); skipping this repeat`);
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
