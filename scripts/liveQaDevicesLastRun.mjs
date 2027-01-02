// QA-device-cadence-count (BUG #8056, 2 Jan 2027): the device lane's cadence gate counted the newest completed run of
// live-qa-devices-live.yml as the last device run. A run that defers skips the `devices` job and still concludes
// success, so each deferral reset the 120-minute clock to now: once one trigger deferred inside the window, every
// later trigger deferred again. On 1 Jan 2027 run 53144373879 was the last run that actually executed `devices`
// (13:21:44Z, failure), while the gate reported runs 53156886961 through 53185407933 (all devices skipped) as the
// "last device run" seven times over seven hours.
//
// The gate therefore counts only completed runs whose `devices` job actually ran: walk the completed runs newest first
// and take the first whose `devices` job conclusion is not `skipped` (a run with no `devices` job at all does not
// count either). Node built-ins only: the decide job runs before any pnpm install, and the module is pure so tests can
// feed the exact run list from the incident without network access.
import { pathToFileURL } from "node:url";

export const WORKFLOW_FILE = "live-qa-devices-live.yml";
export const DEVICES_JOB_NAME = "devices";

/** Completed runs the cadence can count: the same conclusions the old jq predicate selected (success or failure). */
export function completedRuns(runs) {
  return (Array.isArray(runs) ? runs : []).filter(run => run && (run.conclusion === "success" || run.conclusion === "failure"));
}

/** Whether a run's jobs include a `devices` job that actually ran (present, concluded, and not skipped). */
export function ranDevicesJob(jobs) {
  const devices = (Array.isArray(jobs) ? jobs : []).find(job => job && job.name === DEVICES_JOB_NAME);
  return Boolean(devices && devices.conclusion && devices.conclusion !== "skipped");
}

/**
 * The newest completed run that actually executed the devices job, given the newest-first run list and a lookup
 * returning each run's jobs. Returns null when no completed run executed it.
 */
export async function lastDeviceRun(runs, jobsForRun) {
  for (const run of completedRuns(runs)) {
    const jobs = await jobsForRun(run.id);
    if (ranDevicesJob(jobs)) return run;
  }
  return null;
}

/** Read the workflow's recent runs from the GitHub API, then find the last one that executed the devices job. */
export async function fetchLastDeviceRun({ repository, token, fetchImpl = fetch, apiUrl = process.env.GITHUB_API_URL || "https://api.github.com" }) {
  const base = `${apiUrl}/repos/${repository}`;
  const headers = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
  const runsRes = await fetchImpl(`${base}/actions/workflows/${WORKFLOW_FILE}/runs?per_page=30`, { headers });
  if (!runsRes.ok) throw new Error(`workflow runs read answered HTTP ${runsRes.status}`);
  const runs = (await runsRes.json()).workflow_runs ?? [];
  return lastDeviceRun(runs, async id => {
    const jobsRes = await fetchImpl(`${base}/actions/runs/${id}/jobs?per_page=50`, { headers });
    if (!jobsRes.ok) throw new Error(`run ${id} jobs read answered HTTP ${jobsRes.status}`);
    return (await jobsRes.json()).jobs ?? [];
  });
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const repository = process.env.GITHUB_REPOSITORY;
  if (!repository) {
    console.error("GITHUB_REPOSITORY is required");
    process.exit(1);
  }
  try {
    const run = await fetchLastDeviceRun({ repository, token: process.env.GH_TOKEN || process.env.GITHUB_TOKEN });
    if (run) {
      console.error(`last device run: run ${run.id} at ${run.created_at} (conclusion ${run.conclusion})`);
      console.log(run.created_at);
    } else {
      console.error("last device run: none (no completed run executed the devices job)");
    }
  } catch (error) {
    console.error(`could not read the last device run: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}
