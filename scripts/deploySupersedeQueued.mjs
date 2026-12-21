#!/usr/bin/env node
/**
 * DEPLOY-supersede-queued: the runs waiting behind this one are for commits this run already covers.
 *
 * Deploy API keeps one run in flight and one waiting (`concurrency: deploy-api`, cancel-in-progress
 * false, because migrate-db and source-retirement must never be cancelled mid-flight). Since
 * DEPLOY-resolve-once-at-execution the target is resolved from the live tip when a run starts, so a
 * waiting run can only do one of two things: ship the same commit this run is about to ship, or skip.
 * Either way it holds a runner slot that the queue behind it needs, and on 21 Dec 2026 the queue was
 * 46 deep with nine docs-only CI runs in front of it.
 *
 * So a run that starts cancels the runs waiting behind it. It never cancels a running one: the
 * running run is the one holding production's container, and its migrations must finish.
 *
 * Reads the Deploy API run list as JSON on stdin, prints the ids to cancel, one per line.
 * Usage: ... | CURRENT_RUN_ID=123 node scripts/deploySupersedeQueued.mjs
 */
const WAITING = new Set(["queued", "pending", "waiting", "requested"]);

/**
 * @param {Array<{id?:number|string,status?:string,conclusion?:string|null}>} runs
 * @param {number|string} currentRunId
 * @returns {Array<number|string>} ids of waiting runs other than this one
 */
export function supersededRunIds(runs, currentRunId) {
  const me = String(currentRunId ?? "");
  return (runs ?? [])
    .filter(run => WAITING.has(String(run?.status ?? "")))
    .filter(run => String(run?.id ?? "") !== me)
    .map(run => run.id)
    .filter(id => id !== undefined && id !== null);
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop())) {
  let body = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", chunk => (body += chunk));
  process.stdin.on("end", () => {
    let runs = [];
    try {
      const parsed = JSON.parse(body);
      runs = Array.isArray(parsed) ? parsed : (parsed?.workflow_runs ?? []);
    } catch {
      runs = [];
    }
    for (const id of supersededRunIds(runs, process.env.CURRENT_RUN_ID)) console.log(id);
  });
}
