// @vitest-environment node
// QA-device-cadence-count (BUG #8056, 2 Jan 2027): the device lane's cadence gate counted the newest completed run of
// live-qa-devices-live.yml as the last device run. A deferred run skips the `devices` job and still concludes success,
// so the deferral itself reset the 120-minute clock and after one deferral every later trigger deferred again: on
// 1 Jan 2027 the last run that actually executed `devices` was 53144373879 at 13:21:44Z, while the gate reported runs
// 53156886961..53185407933 (all devices skipped) as "last device run" seven times. The gate must count only completed
// runs whose `devices` job actually ran; these tests pin that selection and the decide job that asks for it.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { completedRuns, fetchLastDeviceRun, lastDeviceRun, ranDevicesJob } from "./liveQaDevicesLastRun.mjs";

const root = path.resolve(__dirname, "..");
const DEVICES_LIVE = readFileSync(path.join(root, ".github/workflows/live-qa-devices-live.yml"), "utf8");
const decide = DEVICES_LIVE.slice(DEVICES_LIVE.indexOf("\n  decide:\n"), DEVICES_LIVE.indexOf("\n  demo-accounts-lease:\n"));

// The eight runs from the issue's 1 Jan 2027 table, newest first as the GitHub runs API returns them.
const RUNS = [
  { id: 53185407933, created_at: "2027-01-01T19:07:34Z", conclusion: "success" }, // deferred: devices skipped
  { id: 53183904154, created_at: "2027-01-01T18:55:15Z", conclusion: "success" }, // deferred
  { id: 53183423161, created_at: "2027-01-01T18:51:11Z", conclusion: "success" }, // deferred
  { id: 53170970981, created_at: "2027-01-01T17:09:26Z", conclusion: "success" }, // deferred
  { id: 53162221373, created_at: "2027-01-01T15:57:13Z", conclusion: "success" }, // deferred
  { id: 53156886961, created_at: "2027-01-01T15:12:09Z", conclusion: "success" }, // deferred
  { id: 53144373879, created_at: "2027-01-01T13:21:44Z", conclusion: "failure" }, // devices ran and failed
  { id: 53125523024, created_at: "2027-01-01T10:01:00Z", conclusion: "failure" }, // devices ran and failed
];
const DEFERRED = new Set([53185407933, 53183904154, 53183423161, 53170970981, 53162221373, 53156886961]);
const jobsFor = (id: number) => {
  if (DEFERRED.has(id)) return [{ name: "decide", conclusion: "success" }, { name: "demo-accounts-lease", conclusion: "skipped" }, { name: "devices", conclusion: "skipped" }];
  return [{ name: "decide", conclusion: "success" }, { name: "demo-accounts-lease", conclusion: "success" }, { name: "devices", conclusion: "failure" }];
};

describe("the device cadence counts only runs that actually executed the devices job", () => {
  it("returns the 13:21 run, not a deferred run that skipped devices", async () => {
    const last = await lastDeviceRun(RUNS, async id => jobsFor(Number(id)));
    expect(last?.id).toBe(53144373879);
    expect(last?.created_at).toBe("2027-01-01T13:21:44Z");
  });

  it("returns null when no completed run executed devices, instead of resetting the clock to a deferral", async () => {
    const deferredOnly = RUNS.filter(run => DEFERRED.has(run.id));
    expect(await lastDeviceRun(deferredOnly, async id => jobsFor(Number(id)))).toBeNull();
  });

  it("picks the newest run whose devices job ran when the most recent run really ran devices", async () => {
    const runs = [{ id: 600, created_at: "2027-01-02T01:00:00Z", conclusion: "success" }, ...RUNS];
    const last = await lastDeviceRun(runs, async id => (Number(id) === 600
      ? [{ name: "decide", conclusion: "success" }, { name: "devices", conclusion: "success" }]
      : jobsFor(Number(id))));
    expect(last?.id).toBe(600);
  });

  it("ignores cancelled, skipped and in-progress runs, and a run with no devices job at all", async () => {
    const runs = [
      { id: 700, created_at: "2027-01-02T02:00:00Z", conclusion: "cancelled" },
      { id: 701, created_at: "2027-01-02T01:00:00Z", conclusion: "skipped" },
      { id: 702, created_at: "2027-01-02T00:00:00Z", conclusion: "success" }, // no devices job in this run
      ...RUNS,
    ];
    const last = await lastDeviceRun(runs, async id => {
      if (Number(id) === 702) return [{ name: "decide", conclusion: "success" }];
      return jobsFor(Number(id));
    });
    expect(last?.id).toBe(53144373879);
  });

  it("ranDevicesJob distinguishes a skipped devices job from one that ran", () => {
    expect(ranDevicesJob([{ name: "devices", conclusion: "skipped" }])).toBe(false);
    expect(ranDevicesJob([{ name: "devices", conclusion: "success" }])).toBe(true);
    expect(ranDevicesJob([{ name: "devices", conclusion: "failure" }])).toBe(true);
    expect(ranDevicesJob([{ name: "decide", conclusion: "success" }])).toBe(false);
  });

  it("completedRuns keeps success and failure conclusions only", () => {
    expect(completedRuns([...RUNS, { id: 9, conclusion: "cancelled" }, { id: 10, conclusion: "in_progress" }])).toHaveLength(RUNS.length);
  });

  it("fetches each candidate run's jobs and stops at the first run that executed devices", async () => {
    const requests: string[] = [];
    const fetchImpl = async (url: string) => {
      requests.push(url);
      if (url.includes("/actions/workflows/live-qa-devices-live.yml/runs")) return Response.json({ workflow_runs: RUNS });
      const match = url.match(/\/actions\/runs\/(\d+)\/jobs/);
      if (match) return Response.json({ jobs: jobsFor(Number(match[1])) });
      throw new Error(`unexpected ${url}`);
    };
    const last = await fetchLastDeviceRun({ repository: "ayodhyamohanthy/skipwaitmanus", token: "fixture", fetchImpl });
    expect(last?.id).toBe(53144373879);
    expect(requests[0]).toContain("/actions/workflows/live-qa-devices-live.yml/runs?per_page=30");
    expect(requests.some(url => url.includes("/actions/runs/53185407933/jobs"))).toBe(true);
    expect(requests.some(url => url.includes("/actions/runs/53144373879/jobs"))).toBe(true);
    // Stops as soon as a run with an executed devices job is found: the older 10:01 run is never asked for.
    expect(requests.some(url => url.includes("/actions/runs/53125523024/jobs"))).toBe(false);
  });

  it("the decide job asks this script for the last device run, with the script checked out on the runner", () => {
    expect(decide).toContain("node scripts/liveQaDevicesLastRun.mjs");
    expect(decide).not.toContain("select(.conclusion==\"success\" or .conclusion==\"failure\")][0]");
    expect(decide).toMatch(/- uses: actions\/checkout@v4/);
    expect(decide).toContain("CADENCE_MINUTES");
  });
});
