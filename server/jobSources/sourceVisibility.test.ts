// JOBS-source-visibility (owner, 31 Dec 2026): the monitor that enumerates sources by status, because every other
// check reads the sweep's results and a dead or unverified row is never in them.
import { describe, expect, it } from "vitest";
import {
  JOB_SOURCE_VISIBILITY_JOB, SOURCE_VISIBILITY_DEAD_REVIEW_MS, SOURCE_VISIBILITY_FIRST_READ_MS, SOURCE_VISIBILITY_GRACE_MS,
  SOURCE_VISIBILITY_VERIFIED_STALE_MS,
  classifySourceVisibility, createSourceVisibilityJob, describeSourceVisibility, sourceCadenceMs, sourceOverdueAfterMs,
  sourceIdFromRefreshWindow, type DroppedPageRefresh, type SourceVisibilityRow,
} from "./sourceVisibility";
import { JOB_CATALOG_FAILING_RETRY_MS, JOB_CATALOG_REFRESH_MS } from "./catalogSyncStore";
import { JOB_CATALOG_PER_ORG_REFRESH_MS } from "./cadence";

const NOW = Date.parse("2026-12-31T08:00:00.000Z");
const hours = (n: number) => n * 3_600_000;
const row = (over: Partial<SourceVisibilityRow> = {}): SourceVisibilityRow => ({
  id: 1, companyId: 1, provider: "ashby", boardToken: "acme", status: "verified",
  lastFetchedAt: new Date(NOW - hours(1)), updatedAt: new Date(NOW - hours(1)), lastCount: 12, consecutiveNotFound: 0, ...over,
});

// JOBS-page-refresh-observability (31 Dec 2026): the job reads the page-open refresh records as well as the source
// rows, so the harness states both. It lives at module scope because two describes now build a job, and an empty
// dropped list is the ordinary case - most sources are never opened in a day - rather than a fault.
const job = (rows: SourceVisibilityRow[], dropped: DroppedPageRefresh[] = []) =>
  createSourceVisibilityJob({ listRows: async () => rows, listDroppedRefreshes: async () => dropped, now: () => NOW });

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
    expect(describeSourceVisibility(report.entries[0], NOW))
      .toBe("ashby acme (dead): last attempt 50h ago, due in 118h - company served from nowhere; board still answers, nothing on it");
  });

  it("says a row inside the grace is due, not overdue, so the sentence agrees with the count", () => {
    const now = Date.UTC(2027, 0, 1, 7, 0, 0);
    const row = { id: 9, companyId: 9, provider: "ashby", boardToken: "infinite", status: "dead" as const, lastFetchedAt: new Date(now - 7 * 24 * 3_600_000 - 5 * 60_000), updatedAt: new Date(now - 7 * 24 * 3_600_000 - 5 * 60_000), lastCount: 3, consecutiveNotFound: 0 };
    const report = classifySourceVisibility([row], now);
    expect(report.overdue).toHaveLength(0);
    expect(describeSourceVisibility(report.entries[0], now)).toContain("due, inside the 30-minute grace");
    expect(describeSourceVisibility(report.entries[0], now)).not.toContain("overdue");

    const late = { ...row, lastFetchedAt: new Date(now - 7 * 24 * 3_600_000 - 45 * 60_000), updatedAt: new Date(now - 7 * 24 * 3_600_000 - 45 * 60_000) };
    const lateReport = classifySourceVisibility([late], now);
    expect(lateReport.overdue).toHaveLength(1);
    expect(describeSourceVisibility(lateReport.entries[0], now)).toContain("overdue");
  });


  // SOURCE-CLOCK-served-from (owner, 1 Jan 2027): the dead list read as a coverage list twice on 1 Jan 2027 and was
  // acted on once. Four of the five dead rows named that morning belonged to companies already served from another
  // provider - nubank, webflow, thinkific and freshworks were all live on the board they had moved to - so a dead row
  // has to say on its own line whether the company is covered somewhere else.
  it("says on the dead row's own line whether the company is served from another source", () => {
    const dead = row({ id: 224, companyId: 77, provider: "greenhouse", boardToken: "nubank", status: "dead", lastCount: 0, lastFetchedAt: new Date(NOW - hours(147)), updatedAt: new Date(NOW - hours(147)) });
    const live = row({ id: 901, companyId: 77, provider: "ashby", boardToken: "nubank", status: "verified", lastCount: 91, lastFetchedAt: new Date(NOW - hours(1)) });
    const covered = classifySourceVisibility([dead, live], NOW);
    const line = describeSourceVisibility(covered.entries.find(entry => entry.id === 224)!, NOW);
    expect(line).toContain("company served from ashby nubank, 91 postings");
    expect(line).not.toContain("company served from nowhere");

    const alone = classifySourceVisibility([dead], NOW);
    expect(describeSourceVisibility(alone.entries[0], NOW)).toContain("company served from nowhere");
  });

  it("tells a board that answered 404 from one that still answers with nothing on it", () => {
    const closed = row({ companyId: 5, provider: "lever", boardToken: "gone", status: "dead", lastCount: 0, consecutiveNotFound: 3 });
    const moved = row({ companyId: 6, provider: "lever", boardToken: "kpmg", status: "dead", lastCount: 0, consecutiveNotFound: 0 });
    const report = classifySourceVisibility([closed, moved], NOW);
    // The entry has to carry the streak out of the classifier: reading it off the row alone left it undefined and the
    // 404 arm could never fire (CI, 1 Jan 2027).
    expect(report.entries[0].consecutiveNotFound).toBe(3);
    expect(report.entries[1].consecutiveNotFound).toBe(0);
    expect(describeSourceVisibility(report.entries[0], NOW)).toContain("board answered 404, closed by the not-found streak");
    expect(describeSourceVisibility(report.entries[1], NOW)).toContain("board still answers, nothing on it");
  });

  it("says nothing about coverage on a live source's own line, because it is the coverage", () => {
    const report = classifySourceVisibility([row({ lastCount: 12 })], NOW);
    const line = describeSourceVisibility(report.entries[0], NOW);
    expect(line).not.toContain("company served from");
    expect(line).not.toContain("board still answers");
    expect(line).not.toContain("board answered 404");
  });

  it("carries a job name the scheduled contract knows", () => {
    expect(JOB_SOURCE_VISIBILITY_JOB).toBe("job-source-visibility");
  });
});

// JOBS-page-refresh-observability (owner, 31 Dec 2026): a page-open refresh runs after the response has been sent, so
// a dropped one used to leave no trace anywhere. These pin the two rules that make the new record useful rather than
// noisy: a claimed-but-unfinished row is a fault, and the absence of a claim is not.
describe("page-open refresh records", () => {
  const dropped = (over: Partial<DroppedPageRefresh> = {}): DroppedPageRefresh => ({
    windowKey: "source-42-29761920", sourceId: 42,
    startedAtMs: NOW - 20 * 60_000, leaseExpiresAtMs: NOW - 18 * 60_000, attempt: 1, ...over,
  });

  it("reads the source id out of a refresh window key and refuses anything else", () => {
    expect(sourceIdFromRefreshWindow("source-42-29761920")).toBe(42);
    expect(sourceIdFromRefreshWindow(" source-7-1 ")).toBe(7);
    for (const key of ["", "source--1-2", "source-abc-1", "source-42", "sweep-42-1", "source-0-1", "source-42-1-2"]) {
      expect(sourceIdFromRefreshWindow(key)).toBeNull();
    }
  });

  it("fails the run and names the source when a refresh was claimed and never finished", async () => {
    const out = await job([row()], [dropped()])();
    expect(out.failed).toBe(1);
    expect(out.firstError?.message).toContain("1 page-open refresh(es) claimed and never finished");
    const notes = (out.notes ?? []).join("\n");
    expect(notes).toContain("page-open refreshes claimed and never finished (1)");
    expect(notes).toContain("source 42");
    expect(notes).toContain("18m past its lease");
  });

  it("names a row it cannot attribute by its window key rather than dropping it", async () => {
    const out = await job([row()], [dropped({ windowKey: "unparseable-1", sourceId: null })])();
    expect(out.failed).toBe(1);
    expect((out.notes ?? []).join("\n")).toContain("window unparseable-1");
  });

  it("does not fail on the absence of a claim, and says so, because a source nobody opened owes no refresh", async () => {
    const out = await job([row()], [])();
    expect(out.failed).toBe(0);
    expect((out.notes ?? []).join("\n")).toContain("none claimed and left unfinished");
  });

  it("fails the run when the refresh read itself throws, rather than reporting none", async () => {
    const broken = createSourceVisibilityJob({
      listRows: async () => [row()],
      listDroppedRefreshes: async () => { throw new Error("jobRuns unavailable"); },
      now: () => NOW,
    });
    const out = await broken();
    expect(out.failed).toBe(1);
    expect(out.firstError).toBeInstanceOf(Error);
  });
});
