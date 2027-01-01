// JOBS-source-visibility (owner, 31 Dec 2026): the monitor that enumerates sources by status, because every other
// check reads the sweep's results and a dead or unverified row is never in them.
import { describe, expect, it } from "vitest";
import {
  JOB_SOURCE_VISIBILITY_JOB, SOURCE_VISIBILITY_DEAD_REVIEW_MS, SOURCE_VISIBILITY_FIRST_READ_MS, SOURCE_VISIBILITY_GRACE_MS,
  SOURCE_VISIBILITY_VERIFIED_STALE_MS,
  classifySourceVisibility, createSourceVisibilityJob, describeSourceVisibility, sourceCadenceMs, sourceOverdueAfterMs,
  type SourceVisibilityRow,
} from "./sourceVisibility";
import { JOB_CATALOG_FAILING_RETRY_MS, JOB_CATALOG_REFRESH_MS } from "./catalogSyncStore";
import { JOB_CATALOG_PER_ORG_REFRESH_MS } from "./cadence";

const NOW = Date.parse("2026-12-31T08:00:00.000Z");
const hours = (n: number) => n * 3_600_000;
const row = (over: Partial<SourceVisibilityRow> = {}): SourceVisibilityRow => ({
  id: 1, provider: "ashby", boardToken: "acme", status: "verified",
  lastFetchedAt: new Date(NOW - hours(1)), updatedAt: new Date(NOW - hours(1)), lastCount: 12, ...over,
});

describe("the clock each status answers to", () => {
  it("uses the sweep's own cadences for verified and failing, and its own windows for dead and unverified", () => {
    expect(sourceCadenceMs({ status: "verified", provider: "ashby" })).toBe(JOB_CATALOG_REFRESH_MS);
    expect(sourceCadenceMs({ status: "verified", provider: "careers_page" })).toBe(JOB_CATALOG_PER_ORG_REFRESH_MS);
    expect(sourceCadenceMs({ status: "failing", provider: "ashby" })).toBe(JOB_CATALOG_FAILING_RETRY_MS);
    expect(sourceCadenceMs({ status: "dead", provider: "ashby" })).toBe(SOURCE_VISIBILITY_DEAD_REVIEW_MS);
    expect(sourceCadenceMs({ status: "unverified", provider: "ashby" })).toBe(SOURCE_VISIBILITY_FIRST_READ_MS);
  });
});

describe("classifying a source table", () => {
  it("counts a verified source that returned no postings as empty, not as a problem", () => {
    const report = classifySourceVisibility([row({ lastCount: 0 })], NOW);
    expect(report.empty).toBe(1);
    expect(report.overdue).toEqual([]);
    expect(report.byStatus).toEqual({ verified: 1, unverified: 0, failing: 0, dead: 0 });
  });

  it("reports a dead source inside its week and fails it past the week", () => {
    const inside = classifySourceVisibility([row({ status: "dead", lastFetchedAt: new Date(NOW - hours(48)), updatedAt: new Date(NOW - hours(48)) })], NOW);
    expect(inside.overdue).toEqual([]);
    expect(inside.byStatus.dead).toBe(1);
    const past = classifySourceVisibility([row({ status: "dead", lastFetchedAt: new Date(NOW - hours(200)), updatedAt: new Date(NOW - hours(200)) })], NOW);
    expect(past.overdue.map(entry => entry.boardToken)).toEqual(["acme"]);
  });

  it("treats an unverified row as due a first read, and a fresh one as merely waiting", () => {
    const fresh = classifySourceVisibility([row({ status: "unverified", lastFetchedAt: null, updatedAt: new Date(NOW - hours(2)) })], NOW);
    expect(fresh.overdue).toEqual([]);
    const stale = classifySourceVisibility([row({ status: "unverified", lastFetchedAt: null, updatedAt: new Date(NOW - hours(200)) })], NOW);
    expect(stale.overdue).toHaveLength(1);
  });

  it("uses the later of the last good read and the row's own updatedAt, so a failing board being retried is not mistaken for an untouched one", () => {
    const retried = classifySourceVisibility([row({ status: "failing", lastFetchedAt: new Date(NOW - hours(30)), updatedAt: new Date(NOW - hours(1)) })], NOW);
    expect(retried.overdue).toEqual([]);
  });

  // JOBS-source-visibility (owner, 31 Dec 2026): the failure clock for a verified source is the interval the sweep
  // actually achieves, not the one it nominally aims at. On 31 Dec 2026 at 05:00Z, 746 verified sources measured p50
  // and p95 at 3.0 h and p99 at 5.0 h with one outlier at 21 h; a clock set to the nominal 50 minutes would have
  // flagged 747 of 774 and been muted inside a day. Twelve hours is more than twice the measured p99.
  it("does not call a verified source late for merely waiting its turn, and does call one that dropped out", () => {
    expect(sourceOverdueAfterMs({ status: "verified", provider: "ashby" })).toBe(SOURCE_VISIBILITY_VERIFIED_STALE_MS);
    const waiting = classifySourceVisibility([row({ lastFetchedAt: new Date(NOW - hours(5)), updatedAt: new Date(NOW - hours(5)) })], NOW);
    expect(waiting.overdue).toEqual([]);
    const dropped = classifySourceVisibility([row({ lastFetchedAt: new Date(NOW - hours(21)), updatedAt: new Date(NOW - hours(21)) })], NOW);
    expect(dropped.overdue).toHaveLength(1);
  });

  it("gives a little grace so one late sweep is not an alarm", () => {
    const at = NOW - SOURCE_VISIBILITY_VERIFIED_STALE_MS - SOURCE_VISIBILITY_GRACE_MS + 60_000;
    expect(classifySourceVisibility([row({ lastFetchedAt: new Date(at), updatedAt: new Date(at) })], NOW).overdue).toEqual([]);
    const late = at - 120_000;
    expect(classifySourceVisibility([row({ lastFetchedAt: new Date(late), updatedAt: new Date(late) })], NOW).overdue).toHaveLength(1);
  });
});

describe("the job", () => {
  const job = (rows: SourceVisibilityRow[]) => createSourceVisibilityJob({ listRows: async () => rows, now: () => NOW });

  it("names every dead and unverified row on every run, inside their window or not", async () => {
    const out = await job([
      row({ id: 1, provider: "ashby", boardToken: "magicpatterns", status: "dead", lastFetchedAt: new Date(NOW - hours(50)), updatedAt: new Date(NOW - hours(50)) }),
      row({ id: 2, provider: "lever", boardToken: "spotify", status: "dead", lastFetchedAt: new Date(NOW - hours(120)), updatedAt: new Date(NOW - hours(120)) }),
      row({ id: 3, provider: "greenhouse", boardToken: "dna", status: "verified", lastCount: 0, lastFetchedAt: new Date(NOW - hours(1)), updatedAt: new Date(NOW - hours(1)) }),
    ])();
    expect(out.failed).toBe(0);
    const notes = (out.notes ?? []).join("\n");
    expect(notes).toContain("sources by status: verified 1, failing 0, dead 2, unverified 0 (3 rows)");
    expect(notes).toContain("legitimately empty: 1 verified source");
    expect(notes).toContain("not swept by design (2):");
    expect(notes).toContain("ashby magicpatterns (dead)");
    expect(notes).toContain("lever spotify (dead)");
  });

  it("fails the run when a source is past its own clock, and says which", async () => {
    const out = await job([
      row({ id: 4, provider: "greenhouse", boardToken: "swiftsku", status: "dead", lastFetchedAt: new Date(NOW - hours(300)), updatedAt: new Date(NOW - hours(300)) }),
    ])();
    expect(out.failed).toBe(1);
    expect(out.processed).toBe(1);
    expect(out.firstError).toBeInstanceOf(Error);
    expect((out.notes ?? []).join("\n")).toContain("overdue past their own clock (1):");
  });

  it("counts a healthy table as a clean run with no names to print", async () => {
    const out = await job([row({ id: 5, lastCount: 12 })])();
    expect(out).toMatchObject({ processed: 1, failed: 0 });
    expect((out.notes ?? []).join("\n")).not.toContain("not swept by design");
  });

  // JOBS-watchdog-retired (owner, 28 Dec 2026): a source refused on the employer's own terms is retired by decision,
  // so it is named but never late - the watchdog already learned this when it paged about Wipro and HCLTech three
  // times for doing what we chose to do.
  it("names a refused source as retired instead of failing on it", async () => {
    const refused = row({ id: 6, provider: "sitemap", boardToken: "careers.wipro.com", status: "failing", lastFetchedAt: new Date(NOW - hours(80)), updatedAt: new Date(NOW - hours(80)) });
    const report = classifySourceVisibility([refused], NOW);
    expect(report.overdue).toEqual([]);
    expect(report.retired).toHaveLength(1);
    const out = await job([refused])();
    expect(out.failed).toBe(0);
    expect((out.notes ?? []).join("\n")).toContain("retired on the employer's terms, never late (1): sitemap careers.wipro.com");
  });

  it("describes a row in one line a person can read", () => {
    const report = classifySourceVisibility([row({ status: "dead", lastFetchedAt: new Date(NOW - hours(50)), updatedAt: new Date(NOW - hours(50)) })], NOW);
    expect(describeSourceVisibility(report.entries[0], NOW)).toBe("ashby acme (dead): last attempt 50h ago, due in 118h");
  });

  it("says a row inside the grace is due, not overdue, so the sentence agrees with the count", () => {
    const now = Date.UTC(2027, 0, 1, 7, 0, 0);
    const row = { id: 9, provider: "ashby", boardToken: "infinite", status: "dead" as const, lastFetchedAt: new Date(now - 7 * 24 * 3_600_000 - 5 * 60_000), updatedAt: new Date(now - 7 * 24 * 3_600_000 - 5 * 60_000), lastCount: 3 };
    const report = classifySourceVisibility([row], now);
    expect(report.overdue).toHaveLength(0);
    expect(describeSourceVisibility(report.entries[0], now)).toContain("due, inside the 30-minute grace");
    expect(describeSourceVisibility(report.entries[0], now)).not.toContain("overdue");

    const late = { ...row, lastFetchedAt: new Date(now - 7 * 24 * 3_600_000 - 45 * 60_000), updatedAt: new Date(now - 7 * 24 * 3_600_000 - 45 * 60_000) };
    const lateReport = classifySourceVisibility([late], now);
    expect(lateReport.overdue).toHaveLength(1);
    expect(describeSourceVisibility(lateReport.entries[0], now)).toContain("overdue");
  });

  it("carries a job name the scheduled contract knows", () => {
    expect(JOB_SOURCE_VISIBILITY_JOB).toBe("job-source-visibility");
  });
});
