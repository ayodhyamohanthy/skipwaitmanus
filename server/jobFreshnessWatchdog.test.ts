// JOBS-freshness-watchdog (D-611, JOBS-engine §3.19): the hourly correctness watchdog for the job catalog.
// It alerts both administrator addresses through the operational-alert path (sendAdminAlertEmail, the one
// reviewDeliveryRetry uses) when the newest open catalog job is over 3 hours old, or a source has failed
// 3 syncs in a row; at most one alert per condition per UTC day and none while the catalog is switched off.
import { describe, expect, it } from "vitest";
import { SCHEDULED_JOB_NAMES } from "../shared/scheduledJobs";
import {
  JOB_FRESHNESS_FAILED_SYNCS,
  JOB_FRESHNESS_STALE_MS,
  JOB_FRESHNESS_STATE_ACTION,
  JOB_FRESHNESS_WATCHDOG_JOB,
  createJobFreshnessWatchdog,
  nextEmptyReadMarks,
  nextEmptyStreaks,
  nextFailingStreaks,
  utcDayStart,
  type EmptyJobSource,
  type FailingJobSource,
  type JobFreshnessAlertNote,
  type JobFreshnessCondition,
  type JobFreshnessWatchdogStore,
  type WatchdogStreakState,
} from "./jobFreshnessWatchdog";
import { SCHEDULED_JOBS } from "./scheduledJobRegistry";

const HOUR = 3_600_000;
const NOW = Date.parse("2026-12-19T10:00:00.000Z");

const source = (id: number, overrides: Partial<FailingJobSource> = {}): FailingJobSource => ({
  id, companyId: id * 10, companyName: `Company ${id}`, provider: "greenhouse", boardToken: `board-${id}`,
  lastFetchedAt: new Date(NOW - 30 * HOUR), ...overrides,
});

type RecordedAlert = { condition: JobFreshnessCondition; sent: boolean; at: Date; note: JobFreshnessAlertNote };

function harness(overrides: {
  enabled?: () => boolean;
  newest?: Date | null;
  sources?: FailingJobSource[];
  emptySources?: EmptyJobSource[];
  sourcesWithRows?: Array<{ id: number; companyId: number; companyName: string | null; provider: string; boardToken: string; openRows: number }>;
  lastState?: { at: Date; state: WatchdogStreakState } | null;
  sendAlert?: (input: { subject: string; text: string }) => Promise<{ sent: boolean }>;
} = {}) {
  const sent: Array<{ subject: string; text: string }> = [];
  const recordedAlerts: RecordedAlert[] = [];
  const recordedStates: Array<{ state: WatchdogStreakState; at: Date }> = [];
  let lastState = overrides.lastState === undefined ? null : overrides.lastState;
  const calls = { newest: 0, sources: 0, stateReads: 0 };
  const store: JobFreshnessWatchdogStore = {
    async newestOpenJobPostedAt() { calls.newest += 1; return overrides.newest === undefined ? new Date(NOW - 20 * 60_000) : overrides.newest; },
    async listFailingSources() { calls.sources += 1; return overrides.sources ?? []; },
    async listEmptySources() { return overrides.emptySources ?? []; },
    async listSourcesWithOpenRows() { return overrides.sourcesWithRows ?? []; },
    async readLastState() { calls.stateReads += 1; return lastState; },
    async recordState(state, at) { recordedStates.push({ state, at }); lastState = { at, state }; },
    async listAlertedToday(dayStart, conditions) {
      return new Set(recordedAlerts
        .filter(alert => alert.sent && alert.at.getTime() >= dayStart.getTime() && conditions.includes(alert.condition))
        .map(alert => alert.condition));
    },
    async recordAlert(condition, isSent, at, note) { recordedAlerts.push({ condition, sent: isSent, at, note }); },
  };
  const deps = {
    enabled: overrides.enabled ?? (() => true),
    store,
    sendAlert: async (input: { subject: string; text: string }) => {
      sent.push(input);
      return overrides.sendAlert ? overrides.sendAlert(input) : { sent: true };
    },
  };
  return { run: createJobFreshnessWatchdog(deps), sent, recordedAlerts, recordedStates, calls };
}

const at = (nowMs: number) => ({ nowMs, windowKey: `${new Date(nowMs).toISOString().slice(0, 16)}Z` });

describe("the alert says which condition fired and when ingestion last succeeded", () => {
  it("names the condition, separates a posting age from a broken pipeline, and prints the last sync", async () => {
    const h = harness({ newest: new Date(NOW - 4 * HOUR) });
    const store = {
      newestOpenJobPostedAt: async () => new Date(NOW - 4 * HOUR),
      listFailingSources: async () => [],
      latestSourceSyncAt: async () => new Date(NOW - 25 * 60_000),
      readLastState: async () => null,
      recordState: async () => undefined,
      listAlertedToday: async () => new Set<never>(),
      recordAlert: async () => undefined,
    };
    const sent: Array<{ subject: string; text: string }> = [];
    const run = createJobFreshnessWatchdog({ store, sendAlert: async input => { sent.push(input); return { sent: true }; } });
    await run(at(NOW));
    expect(sent).toHaveLength(1);
    const text = sent[0].text;
    expect(text).toContain("Condition that fired: catalog freshness");
    expect(text).toContain("it does not by itself mean ingestion stopped");
    expect(text).toContain("Last successful source sync: " + new Date(NOW - 25 * 60_000).toISOString());
    expect(text).toContain("0.4 hours before this check");
    expect(h.sent).toHaveLength(0);
  });

  it("still alerts, and says the sync time is unknown, when the store cannot answer", async () => {
    const sent: Array<{ subject: string; text: string }> = [];
    const store = {
      newestOpenJobPostedAt: async () => new Date(NOW - 4 * HOUR),
      listFailingSources: async () => [],
      readLastState: async () => null,
      recordState: async () => undefined,
      listAlertedToday: async () => new Set<never>(),
      recordAlert: async () => undefined,
    };
    await createJobFreshnessWatchdog({ store, sendAlert: async input => { sent.push(input); return { sent: true }; } })(at(NOW));
    expect(sent[0].text).toContain("Last successful source sync: unknown.");
  });
});

describe("jobs-freshness-watchdog registration and switch", () => {
  it("is an hourly registered job, before the two search sweeps, with jobs-index-sweep still last", () => {
    expect(JOB_FRESHNESS_WATCHDOG_JOB).toBe("jobs-freshness-watchdog");
    expect(SCHEDULED_JOB_NAMES).toContain(JOB_FRESHNESS_WATCHDOG_JOB);
    expect(SCHEDULED_JOB_NAMES.filter(name => name === JOB_FRESHNESS_WATCHDOG_JOB)).toHaveLength(1);
    expect(SCHEDULED_JOB_NAMES.at(-1)).toBe("jobs-index-sweep");
    expect(SCHEDULED_JOB_NAMES.at(-2)).toBe("board-discovery-sweep");
    expect(SCHEDULED_JOB_NAMES.indexOf(JOB_FRESHNESS_WATCHDOG_JOB)).toBeLessThan(SCHEDULED_JOB_NAMES.indexOf("board-discovery-sweep"));
    const job = SCHEDULED_JOBS.find(entry => entry.name === JOB_FRESHNESS_WATCHDOG_JOB);
    expect(job).toMatchObject({ name: JOB_FRESHNESS_WATCHDOG_JOB, windowMs: HOUR, leaseMs: 5 * 60_000 });
    expect(job?.description.length).toBeGreaterThan(0);
    expect(job?.description.length).toBeLessThanOrEqual(200);
  });

  it("does nothing while the job catalog switch is off", async () => {
    const h = harness({ enabled: () => false, sources: [source(1)], newest: new Date(NOW - 99 * HOUR) });
    expect(await h.run(at(NOW))).toEqual({ processed: 0, failed: 0, skipped: "flag_off" });
    expect(h.sent).toEqual([]);
    expect(h.recordedAlerts).toEqual([]);
    expect(h.recordedStates).toEqual([]);
    expect(h.calls).toEqual({ newest: 0, sources: 0, stateReads: 0 });
  });

  it("is released with the catalog and reaches its store, failing visibly without a database", async () => {
    const job = SCHEDULED_JOBS.find(entry => entry.name === JOB_FRESHNESS_WATCHDOG_JOB);
    if (!job) throw new Error("jobs-freshness-watchdog is registered");
    expect(process.env.DATABASE_URL).toBeUndefined();
    const output = await job.run(at(NOW));
    expect(output.skipped).not.toBe("flag_off");
    expect(output.failed).toBe(1);
  });
});

describe("jobs-freshness-watchdog conditions", () => {
  it("stays quiet and records the streak state while the catalog is fresh and no source is failing", async () => {
    const h = harness({ newest: new Date(NOW - 30 * 60_000) });
    expect(await h.run(at(NOW))).toMatchObject({ processed: 1, failed: 0 });
    expect(h.sent).toEqual([]);
    expect(h.recordedAlerts).toEqual([]);
    expect(h.recordedStates).toHaveLength(1);
    expect(h.recordedStates[0]).toMatchObject({ state: { failing: {} }, at: new Date(NOW) });
  });

  it("alerts when the newest open job is older than 3 hours, naming its posting time", async () => {
    const newest = new Date(NOW - 4 * HOUR);
    const h = harness({ newest });
    const output = await h.run(at(NOW));
    expect(output).toMatchObject({ processed: 1, failed: 0 });
    expect(h.sent).toHaveLength(1);
    expect(h.sent[0].subject).toContain("skipwait.me jobs freshness watchdog");
    expect(h.sent[0].text).toContain(newest.toISOString());
    expect(h.sent[0].text).toContain("4.0 hours");
    expect(h.sent[0].text).toContain("3 hours");
    expect(h.recordedAlerts.map(alert => [alert.condition, alert.sent])).toEqual([["stale_catalog", true]]);
  });

  it("treats a catalog with no open posting date as stale", async () => {
    const h = harness({ newest: null });
    await h.run(at(NOW));
    expect(h.sent).toHaveLength(1);
    expect(h.sent[0].text).toMatch(/no open catalog job/i);
    expect(h.recordedAlerts.map(alert => alert.condition)).toEqual(["stale_catalog"]);
  });

  it("does not alert while the newest job is exactly at the 3-hour threshold", async () => {
    const h = harness({ newest: new Date(NOW - JOB_FRESHNESS_STALE_MS) });
    await h.run(at(NOW));
    expect(h.sent).toEqual([]);
  });

  it("alerts a source only after it has failed 3 syncs in a row, naming it and its last good sync", async () => {
    const failing = source(7, { companyName: "Acme", provider: "ashby", boardToken: "acme", lastFetchedAt: new Date(NOW - 30 * HOUR) });
    const h = harness({ sources: [failing] });
    expect(await h.run(at(NOW - 2 * HOUR))).toMatchObject({ failed: 0 });
    expect(h.sent).toEqual([]);
    expect(h.recordedStates.at(-1)?.state).toEqual({ failing: { "7": 1 } });

    expect(await h.run(at(NOW - HOUR))).toMatchObject({ failed: 0 });
    expect(h.sent).toEqual([]);
    expect(h.recordedStates.at(-1)?.state).toEqual({ failing: { "7": 2 } });

    expect(await h.run(at(NOW))).toMatchObject({ processed: 1, failed: 0 });
    expect(h.sent).toHaveLength(1);
    expect(h.sent[0].text).toContain("Acme");
    expect(h.sent[0].text).toContain("ashby");
    expect(h.sent[0].text).toContain("acme");
    expect(h.sent[0].text).toContain("source #7");
    expect(h.sent[0].text).toContain("3 failed syncs in a row");
    expect(h.sent[0].text).toContain(failing.lastFetchedAt!.toISOString());
    expect(h.recordedAlerts.map(alert => [alert.condition, alert.sent])).toEqual([["failing_sources", true]]);
    expect(JOB_FRESHNESS_FAILED_SYNCS).toBe(3);
  });

  it("names a failing source with no good sync yet as never fetched", async () => {
    const failing = source(9, { companyName: "Beta", lastFetchedAt: null });
    const h = harness({ lastState: { at: new Date(NOW - HOUR), state: { failing: { "9": 2 } } }, sources: [failing] });
    await h.run(at(NOW));
    expect(h.sent).toHaveLength(1);
    expect(h.sent[0].text).toContain("Beta");
    expect(h.sent[0].text).toMatch(/last good sync: never/i);
  });

  it("resets a source's streak after a healthy check and restarts the count", async () => {
    const sources: FailingJobSource[] = [source(4)];
    const h = harness({ sources });
    await h.run(at(NOW - 2 * HOUR));
    expect(h.recordedStates.at(-1)?.state).toEqual({ failing: { "4": 1 } });
    // The source reads verified again on this run: it is no longer listed as failing.
    sources.length = 0;
    await h.run(at(NOW - HOUR));
    expect(h.recordedStates.at(-1)?.state).toEqual({ failing: {} });
    sources.push(source(4));
    await h.run(at(NOW));
    expect(h.recordedStates.at(-1)?.state).toEqual({ failing: { "4": 1 } });
    expect(h.sent).toEqual([]);
  });

  it("restarts a streak when the previous check is older than two hours", () => {
    const previous = { at: new Date(NOW - 3 * HOUR), state: { failing: { "5": 2 } } };
    expect(nextFailingStreaks(previous, [source(5)], NOW)).toEqual({ "5": 1 });
  });

  it("does not advance a streak when the same hourly cycle runs again", () => {
    const previous = { at: new Date(NOW - 2 * 60_000), state: { failing: { "5": 2 } } };
    expect(nextFailingStreaks(previous, [source(5), source(6)], NOW)).toEqual({ "5": 2, "6": 1 });
  });

  it("combines both conditions in one alert when both fire together and records each condition", async () => {
    const h = harness({ newest: new Date(NOW - 5 * HOUR), lastState: { at: new Date(NOW - HOUR), state: { failing: { "3": 2 } } }, sources: [source(3)] });
    await h.run(at(NOW));
    expect(h.sent).toHaveLength(1);
    expect(h.sent[0].subject).toContain("catalog stale");
    expect(h.sent[0].subject).toContain("1 source failing");
    expect(h.recordedAlerts.map(alert => alert.condition).sort()).toEqual(["failing_sources", "stale_catalog"]);
  });
});

describe("jobs-freshness-watchdog once a day", () => {
  it("sends at most one alert per condition per UTC day and alerts again on the next UTC day", async () => {
    const newest = new Date(NOW - 4 * HOUR);
    const h = harness({ newest });
    await h.run(at(NOW));
    expect(h.sent).toHaveLength(1);
    await h.run(at(NOW + HOUR));
    await h.run(at(NOW + 2 * HOUR));
    expect(h.sent).toHaveLength(1);
    expect(h.recordedStates).toHaveLength(3);

    // 11 hours later it is the next UTC day: the condition is still true, so one new alert goes out.
    const nextDay = utcDayStart(NOW).getTime() + 24 * HOUR + HOUR;
    await h.run(at(nextDay));
    expect(h.sent).toHaveLength(2);
  });

  it("lets a second condition alert in the same day after the first condition already alerted", async () => {
    const h = harness({ newest: new Date(NOW - 4 * HOUR) });
    await h.run(at(NOW));
    expect(h.sent).toHaveLength(1);
    expect(h.recordedAlerts.map(alert => alert.condition)).toEqual(["stale_catalog"]);
    // A source hits its third failed check later that UTC day: only failing_sources is due now.
    h.calls.sources = 0;
    let lastState: { at: Date; state: WatchdogStreakState } | null = { at: new Date(NOW), state: { failing: {} } };
    const runLater = createJobFreshnessWatchdog({
      store: {
        newestOpenJobPostedAt: async () => new Date(NOW - 5 * HOUR),
        listFailingSources: async () => [source(11)],
        readLastState: async () => lastState,
        recordState: async (state, when) => { lastState = { at: when, state }; },
        listAlertedToday: async (dayStart, conditions) => new Set(h.recordedAlerts
          .filter(alert => alert.sent && alert.at.getTime() >= dayStart.getTime() && conditions.includes(alert.condition))
          .map(alert => alert.condition)),
        recordAlert: async (condition, sent, when, note) => { h.recordedAlerts.push({ condition, sent, at: when, note }); },
      },
      sendAlert: async input => { h.sent.push(input); return { sent: true }; },
    });
    // Streak 0 → 1 → 2 → 3 over three hourly checks; only the third sends, and only for failing_sources.
    await runLater(at(NOW + HOUR));
    await runLater(at(NOW + 2 * HOUR));
    expect(h.sent).toHaveLength(1);
    await runLater(at(NOW + 3 * HOUR));
    expect(h.sent).toHaveLength(2);
    expect(h.sent[1].subject).toContain("source failing");
    expect(h.sent[1].subject).not.toContain("catalog stale");
    expect(h.recordedAlerts.map(alert => alert.condition)).toEqual(["stale_catalog", "failing_sources"]);
  });

  it("does not spend the day's alert when the email cannot be sent, and retries on the next run", async () => {
    let failSend = true;
    const h = harness({
      newest: new Date(NOW - 4 * HOUR),
      sendAlert: async () => ({ sent: !failSend }),
    });
    const first = await h.run(at(NOW));
    expect(first.failed).toBe(1);
    expect(first.firstError).toBeInstanceOf(Error);
    expect(h.recordedAlerts).toEqual([expect.objectContaining({ condition: "stale_catalog", sent: false })]);
    // The next hourly run still sends, because the failed attempt did not record a successful alert.
    failSend = false;
    const second = await h.run(at(NOW + HOUR));
    expect(second.failed).toBe(0);
    expect(h.sent).toHaveLength(2);
    expect(h.recordedAlerts.at(-1)).toMatchObject({ condition: "stale_catalog", sent: true });
  });

  it("fails the window visibly when the alert sender throws", async () => {
    const h = harness({
      newest: new Date(NOW - 4 * HOUR),
      sendAlert: async () => { throw new Error("provider down"); },
    });
    const output = await h.run(at(NOW));
    expect(output.failed).toBe(1);
    expect((output.firstError as Error).message).toContain("provider down");
    expect(h.recordedAlerts.every(alert => !alert.sent)).toBe(true);
  });

  it("records the state row under the documented action and UTC day helper", () => {
    expect(JOB_FRESHNESS_STATE_ACTION).toBe("jobs_freshness.state");
    expect(utcDayStart(NOW).toISOString()).toBe("2026-12-19T00:00:00.000Z");
  });
});

// JOBS-empty-admission (owner, 22 Dec 2026): a source can be admitted, read on time, and publish nothing, and no
// alert covered it - a zero-posting read is a success, so the source is never "failing", and the company page then
// serves an empty company that cannot be told apart from one whose wiring never worked.
describe("a verified source that never publishes alerts after three hourly checks", () => {
  const emptySource = (id: number, overrides: Partial<EmptyJobSource> = {}): EmptyJobSource => ({
    id, companyId: id * 10, companyName: `Company ${id}`, provider: "greenhouse", boardToken: `board-${id}.example`,
    lastCount: 0, lastFetchedAt: new Date(NOW - 40 * 60_000), verifiedAt: new Date(NOW - 3 * HOUR), createdAt: new Date(NOW - 3 * HOUR),
    ...overrides,
  });

  function emptyHarness(emptySources: EmptyJobSource[]) {
    const sent: Array<{ subject: string; text: string }> = [];
    const recordedAlerts: RecordedAlert[] = [];
    const recordedStates: Array<{ state: WatchdogStreakState; at: Date }> = [];
    let lastState: { at: Date; state: WatchdogStreakState } | null = null;
    let sources = emptySources;
    // The catalog stays fresh at every check, so only the empty-source condition can fire in these tests.
    let clock = NOW;
    const runner = createJobFreshnessWatchdog({
      store: {
        newestOpenJobPostedAt: async () => new Date(clock - 10 * 60_000),
        listFailingSources: async () => [],
        listEmptySources: async () => sources,
        readLastState: async () => lastState,
        recordState: async (state, at) => { recordedStates.push({ state, at }); lastState = { at, state }; },
        listAlertedToday: async (dayStart, conditions) => new Set(recordedAlerts
          .filter(alert => alert.sent && alert.at.getTime() >= dayStart.getTime() && conditions.includes(alert.condition))
          .map(alert => alert.condition)),
        recordAlert: async (condition, isSent, at, note) => { recordedAlerts.push({ condition, sent: isSent, at, note }); },
      },
      sendAlert: async input => { sent.push(input); return { sent: true }; },
    });
    const run = (ctx: { nowMs: number; windowKey: string }) => { clock = ctx.nowMs; return runner(ctx); };
    return { run, sent, recordedAlerts, recordedStates, setSources: (next: EmptyJobSource[]) => { sources = next; } };
  }

  it("stays quiet on the first two checks and alerts on the third, naming the source", async () => {
    const h = emptyHarness([emptySource(7)]);
    await h.run(at(NOW));
    await h.run(at(NOW + HOUR));
    expect(h.sent).toHaveLength(0);
    await h.run(at(NOW + 2 * HOUR));
    expect(h.sent).toHaveLength(1);
    expect(h.sent[0].subject).toContain("verified and empty");
    expect(h.sent[0].text).toContain("Company 7");
    expect(h.sent[0].text).toContain("greenhouse board-7.example, source #7");
    expect(h.sent[0].text).toContain("3 consecutive empty checks");
    // The email says what to do next, so it is not a second dead end.
    expect(h.sent[0].text).toContain("our reader is not parsing them");
    expect(h.recordedAlerts).toEqual([expect.objectContaining({ condition: "empty_sources", sent: true })]);
  });

  it("does not alert while the catalog is otherwise healthy and nothing is empty", async () => {
    const h = emptyHarness([]);
    await h.run(at(NOW));
    await h.run(at(NOW + HOUR));
    await h.run(at(NOW + 2 * HOUR));
    expect(h.sent).toHaveLength(0);
    expect(h.recordedStates.at(-1)?.state.empty).toBeUndefined();
  });

  it("resets the streak when a source publishes, and starts again if it goes empty later", async () => {
    const h = emptyHarness([emptySource(7)]);
    await h.run(at(NOW));
    await h.run(at(NOW + HOUR));
    // The board lists a role: the source leaves the empty list, so its streak is gone.
    h.setSources([]);
    await h.run(at(NOW + 2 * HOUR));
    expect(h.sent).toHaveLength(0);
    expect(h.recordedStates.at(-1)?.state.empty).toBeUndefined();
    // Empty again: it takes three fresh checks, not one.
    h.setSources([emptySource(7)]);
    await h.run(at(NOW + 3 * HOUR));
    await h.run(at(NOW + 4 * HOUR));
    expect(h.sent).toHaveLength(0);
    await h.run(at(NOW + 5 * HOUR));
    expect(h.sent).toHaveLength(1);
  });

  it("starts the streak again after a gap longer than the consecutive window", async () => {
    const h = emptyHarness([emptySource(7)]);
    await h.run(at(NOW));
    await h.run(at(NOW + HOUR));
    // Three hours later the previous check is too old to count as consecutive.
    await h.run(at(NOW + 4 * HOUR));
    expect(h.sent).toHaveLength(0);
    expect(h.recordedStates.at(-1)?.state.empty).toEqual({ "7": 1 });
  });

  it("reads a state row written before this condition without losing the failing streaks", () => {
    const previous = { at: new Date(NOW - HOUR), state: { failing: { "11": 2 } } as WatchdogStreakState };
    expect(nextFailingStreaks(previous, [source(11)], NOW)).toEqual({ "11": 3 });
    expect(nextEmptyStreaks(previous, [emptySource(7)], NOW)).toEqual({ "7": 1 });
  });

  // JOBS-per-org-cadence (owner, 24 Dec 2026): a per-org board is read every six hours, so its empty streak counts
  // READS. Counting its hourly checks would alert "never published a job" three hours after one real read.
  it("a per-org board read once is not alerted on by its third hourly check", async () => {
    const read = new Date(NOW - 40 * 60_000);
    const h = emptyHarness([emptySource(9, { provider: "careers_page", lastFetchedAt: read })]);
    await h.run(at(NOW));
    await h.run(at(NOW + HOUR));
    await h.run(at(NOW + 2 * HOUR));
    await h.run(at(NOW + 3 * HOUR));
    expect(h.sent).toHaveLength(0);
    // The one read it had counts once, and the cycles that did not read neither advance nor forgive it.
    expect(h.recordedStates.at(-1)?.state.empty).toEqual({ "9": 1 });
    expect(h.recordedStates.at(-1)?.state.emptyReadAt).toEqual({ "9": read.toISOString() });
  });

  it("a per-org board that keeps answering with nothing alerts after three real reads, whatever the gaps", async () => {
    const h = emptyHarness([emptySource(9, { provider: "careers_page", lastFetchedAt: new Date(NOW - 40 * 60_000) })]);
    await h.run(at(NOW));
    expect(h.sent).toHaveLength(0);
    // Each check six hours later follows a real read, so each one advances the streak.
    h.setSources([emptySource(9, { provider: "careers_page", lastFetchedAt: new Date(NOW + 5 * HOUR) })]);
    await h.run(at(NOW + 6 * HOUR));
    expect(h.sent).toHaveLength(0);
    h.setSources([emptySource(9, { provider: "careers_page", lastFetchedAt: new Date(NOW + 11 * HOUR) })]);
    await h.run(at(NOW + 12 * HOUR));
    expect(h.sent).toHaveLength(1);
    expect(h.sent[0].subject).toContain("verified and empty");
    expect(h.recordedStates.at(-1)?.state.empty).toEqual({ "9": 3 });
  });

  it("keeps the check-based rule for an hourly source, and the read rule for a per-org one, in the same run", () => {
    const previous = { at: new Date(NOW - HOUR), state: { failing: {}, empty: { "7": 2, "9": 1 }, emptyReadAt: { "9": new Date(NOW - 2 * HOUR).toISOString(), "10": new Date(NOW - 5 * HOUR).toISOString() } } as WatchdogStreakState };
    const hourly = emptySource(7, { lastFetchedAt: new Date(NOW - 40 * 60_000) });
    const perOrgRead = emptySource(9, { provider: "careers_page", lastFetchedAt: new Date(NOW - 10 * 60_000) });
    const perOrgHeld = emptySource(10, { provider: "careers_page", lastFetchedAt: new Date(NOW - 5 * HOUR) });
    const streaks = nextEmptyStreaks(previous, [hourly, perOrgRead, perOrgHeld], NOW);
    expect(streaks["7"]).toBe(3);   // hourly: a consecutive check advances it
    expect(streaks["9"]).toBe(2);   // per-org: the read moved, so it advances
    expect(streaks["10"]).toBeUndefined(); // per-org: the read did not move, so nothing is counted
    expect(nextEmptyReadMarks(previous, [perOrgRead, perOrgHeld])).toEqual({ "9": new Date(NOW - 10 * 60_000).toISOString(), "10": new Date(NOW - 5 * HOUR).toISOString() });
  });
});

// JOBS-watchdog-retired (owner, 28 Dec 2026): Wipro and HCLTech were withdrawn on 28 Dec because their own terms
// forbid copying and republishing their pages. Their syncs are refused by design from 01:30 and 01:37, and at 04:34
// the watchdog paged about both for three consecutive "failed" syncs (issues #785 and #786). These use the real
// sources - the sitemap tokens the refusal list names - so the regression cannot come back quietly.
const wipro = (overrides: Partial<FailingJobSource> = {}): FailingJobSource =>
  source(71, { companyName: "Wipro", provider: "sitemap", boardToken: "careers.wipro.com", lastFetchedAt: new Date(NOW - 3 * HOUR), ...overrides });
const hcltech = (overrides: Partial<FailingJobSource> = {}): FailingJobSource =>
  source(72, { companyName: "HCLTech", provider: "sitemap", boardToken: "careers.hcltech.com", lastFetchedAt: new Date(NOW - 3 * HOUR), ...overrides });
const rowsOf = (id: number, companyName: string, boardToken: string, openRows: number) =>
  ({ id, companyId: id * 10, companyName, provider: "sitemap", boardToken, openRows });

describe("a source refused on its host's terms is retired, not failing", () => {
  it("stays silent through three consecutive refused syncs and keeps no failure streak for it", async () => {
    const h = harness({ sources: [wipro(), hcltech()] });
    for (let check = 0; check < 3; check += 1) await h.run(at(NOW + check * HOUR));
    expect(h.sent).toEqual([]);
    expect(h.recordedAlerts).toEqual([]);
    expect(h.recordedStates.at(-1)?.state.failing).toEqual({});
    expect(h.recordedStates.at(-1)?.state.retired).toEqual({ "71": "careers.wipro.com", "72": "careers.hcltech.com" });
  });

  it("counts only the real failure in an alert, and names the retired source on one line", async () => {
    const broken = source(9, { companyName: "Broken Co", provider: "greenhouse", boardToken: "broken-board" });
    const h = harness({ sources: [wipro(), broken] });
    for (let check = 0; check < 3; check += 1) await h.run(at(NOW + check * HOUR));
    expect(h.sent).toHaveLength(1);
    expect(h.sent[0].subject).toContain("1 source failing");
    expect(h.sent[0].text).toContain("Not counted above: 1 source refused on the employer's terms - Wipro (sitemap careers.wipro.com).");
    expect(h.sent[0].text).not.toContain("- Wipro (sitemap careers.wipro.com, source #");
  });

  it("alerts when a refused source is still holding open rows - the guard not holding", async () => {
    const h = harness({ sources: [wipro()], sourcesWithRows: [rowsOf(71, "Wipro", "careers.wipro.com", 80)] });
    await h.run(at(NOW));
    expect(h.sent).toHaveLength(1);
    expect(h.sent[0].subject).toContain("1 retired source publishing rows");
    expect(h.sent[0].text).toContain("Sources we chose not to read that are publishing rows anyway:");
    expect(h.sent[0].text).toContain("- Wipro (sitemap careers.wipro.com, source #71): 80 open row(s); its host is refused and these rows are still open");
    expect(h.recordedAlerts.map(alert => alert.condition)).toContain("retired_rows");
  });

  it("alerts when a refusal stops covering a source whose rows were never withdrawn", async () => {
    const first = harness({ sources: [wipro()] });
    await first.run(at(NOW));
    const previous = { at: new Date(NOW), state: first.recordedStates.at(-1)!.state };
    // The same source id, now on a host the refusal list does not cover, with the 80 rows still open: the decision
    // was reversed in the code and the catalog was never withdrawn.
    const later = harness({
      sources: [wipro({ boardToken: "careers.wipro.example" })],
      lastState: previous,
      sourcesWithRows: [rowsOf(71, "Wipro", "careers.wipro.example", 80)],
    });
    await later.run(at(NOW + HOUR));
    expect(later.sent).toHaveLength(1);
    expect(later.sent[0].text).toContain("the refusal no longer covers its host and the rows were never withdrawn");
    expect(later.recordedAlerts.map(alert => alert.condition)).toContain("retired_rows");
  });

  it("never counts a refused source toward the empty-source alert either", async () => {
    const empty: EmptyJobSource = {
      id: 72, companyId: 720, companyName: "HCLTech", provider: "sitemap", boardToken: "careers.hcltech.com",
      lastCount: 0, lastFetchedAt: new Date(NOW - 3 * HOUR), verifiedAt: new Date(NOW - 48 * HOUR), createdAt: new Date(NOW - 48 * HOUR),
    };
    const h = harness({ sources: [], emptySources: [empty] });
    for (let check = 0; check < 3; check += 1) await h.run(at(NOW + check * HOUR));
    expect(h.sent).toEqual([]);
  });
});
