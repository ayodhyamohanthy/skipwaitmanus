// JOBS-tick-budget (2 Jan 2027): company-seo-refresh takes a slice, records its position, and continues from it.
//
// The bug: 180 copies at 2 at a time and 12 s each is 18 minutes worst case, longer than the 15 minutes the Worker gives
// a cron invocation, so the run was killed with no outcome recorded (the row stayed running, the lease expired, and
// abandonExpired reported it) and the fifteen jobs after it in the registry were starved every hour.
import { describe, expect, it } from "vitest";
import { COMPANY_SEO_REFRESH_BATCH, COMPANY_SEO_REFRESH_SLICE_MS, createCompanySeoRefresh, formatCompanySeoPosition, parseCompanySeoPosition } from "./companySeoRefresh";
import type { CompanySeoTarget } from "./companySeoService";
import type { JobRunContext } from "./scheduledJobRunner";

const T0 = Date.parse("2027-01-02T08:00:00.000Z");
const FIRST_WINDOW = "2027-01-02T08:00Z";

/** The window key a tick at `ms` runs in: the UTC hour it falls in. */
function windowKeyAt(ms: number): string {
  return `${new Date(Math.floor(ms / 3_600_000) * 3_600_000).toISOString().slice(0, 16)}Z`;
}

/**
 * The job's slice deadline compares the clock the job was given (`deps.now`) with the `nowMs` of its run context, and in
 * production both are the same Date.now. The harness therefore builds both from ONE clock: `run()` takes the context's
 * nowMs from the same variable the fake refresh advances, so a test can never model a slice with two disagreeing clocks.
 */
function harness(domains: readonly string[], options: { itemCostMs?: number; sliceMs?: number } = {}) {
  const refreshed: string[] = [];
  const time = { now: T0 };
  const itemCostMs = options.itemCostMs ?? 60;
  const job = createCompanySeoRefresh({
    enabled: () => true,
    store: () => ({
      // Nothing has lapsed: the queue is the candidates, and a refreshed domain stops being due - which is what makes a
      // resumed slice continue rather than repeat.
      listRefreshExpired: async () => [],
      listRefreshCandidates: async (limit: number) => domains.filter(domain => !refreshed.includes(domain)).slice(0, limit),
      reserveRefresh: async () => undefined,
    }),
    service: () => ({
      refresh: async (target: CompanySeoTarget) => {
        refreshed.push(target.identity.domain);
        time.now += itemCostMs;
        return "published" as const;
      },
    }),
    loadDirectory: async () => ({ records: [], bySlug: new Map() }),
    listUninventoried: async () => [],
    now: () => time.now,
    sliceMs: options.sliceMs ?? 100,
  });
  const run = (resumeFrom?: string): Promise<{ processed: number; failed: number; cursor?: string; hasMore?: boolean; notes?: string[] }> => {
    const context: JobRunContext = { nowMs: time.now, windowKey: windowKeyAt(time.now), ...(resumeFrom === undefined ? {} : { resumeFrom }) };
    return job(context);
  };
  return { run, refreshed, time };
}

describe("company-seo-refresh: one slice, then a position", () => {
  it("stops at the slice deadline, records how far it got, and says it has more", async () => {
    const { run, refreshed } = harness(["a.com", "b.com", "c.com", "d.com", "e.com", "f.com"]);

    const output = await run();

    expect(refreshed).toEqual(["a.com", "b.com"]);
    expect(output.processed).toBe(2);
    expect(output.hasMore).toBe(true);
    expect(output.cursor).toBe(`n=2|${FIRST_WINDOW}`);
    expect(output.notes?.some(note => note.startsWith("slice: stopped at the"))).toBe(true);
  });

  it("continues from the recorded position on the next tick and never repeats a copy", async () => {
    const { run, refreshed, time } = harness(["a.com", "b.com", "c.com", "d.com", "e.com", "f.com"]);

    const first = await run();
    time.now += 61 * 60_000;
    const second = await run(first.cursor);
    time.now += 61 * 60_000;
    const third = await run(second.cursor);

    // Two copies a slice, six in the cycle, and each copy refreshed exactly once: the queue never restarts at a.com.
    expect(refreshed).toEqual(["a.com", "b.com", "c.com", "d.com", "e.com", "f.com"]);
    expect(new Set(refreshed).size).toBe(refreshed.length);
    expect(first.cursor).toBe(`n=2|${FIRST_WINDOW}`);
    expect(second.cursor).toBe(`n=4|${FIRST_WINDOW}`);
    // The third slice emptied the queue, so the cycle is finished and the position is cleared for the next one.
    expect(third.cursor).toBeUndefined();
    expect(third.hasMore).toBeUndefined();
  });

  it("does not hand a finished cycle back to the next tick", async () => {
    const { run, refreshed } = harness(["a.com", "b.com"]);

    const output = await run();

    expect(refreshed).toEqual(["a.com", "b.com"]);
    expect(output.cursor).toBeUndefined();
  });

  it("finishes the cycle inside the 180-copy batch, counting the copies the earlier slices took", async () => {
    const domains = Array.from({ length: 10 }, (_, index) => `company-${index}.com`);
    const { run, refreshed, time } = harness(domains);
    // The cycle has already taken 178 of its 180 copies, so this slice may take two and no more.
    time.now += 30 * 60_000;
    const resumeFrom = formatCompanySeoPosition({ cycle: windowKeyAt(time.now), done: 178 });

    const output = await run(resumeFrom);

    expect(refreshed).toHaveLength(2);
    expect(output.processed).toBe(2);
    // Two copies was the whole of the cycle's remaining allowance, so it is finished and the position is cleared.
    expect(output.cursor).toBeUndefined();
  });

  it("does not start a capped cycle over again when the position says it is full", async () => {
    const { run, refreshed, time } = harness(["a.com", "b.com", "c.com"]);
    time.now += 30 * 60_000;
    const resumeFrom = formatCompanySeoPosition({ cycle: windowKeyAt(time.now), done: 180 });

    const output = await run(resumeFrom);

    expect(refreshed).toEqual([]);
    expect(output.processed).toBe(0);
    expect(output.cursor).toBeUndefined();
  });

  it("starts a fresh cycle when the recorded position is stale or malformed", async () => {
    const domains = Array.from({ length: 6 }, (_, index) => `company-${index}.com`);
    // A cycle that began 32 hours ago cannot describe live work, and a position that does not parse says nothing at all.
    const stale = formatCompanySeoPosition({ cycle: "2027-01-01T00:00Z", done: 178 });

    for (const position of [stale, "n=178"]) {
      const { run, refreshed } = harness(domains);
      const output = await run(position);
      expect(output.cursor).toBe(`n=2|${FIRST_WINDOW}`);
      expect(refreshed).toHaveLength(2);
    }
  });

  it("records no position when the queue is empty, which clears the cycle", async () => {
    const { run } = harness([]);

    const output = await run();

    expect(output).toEqual({ processed: 0, failed: 0 });
    expect(output.cursor).toBeUndefined();
  });

  it("keeps the four-minute slice well inside the Worker's fifteen-minute invocation", () => {
    expect(COMPANY_SEO_REFRESH_SLICE_MS).toBe(4 * 60_000);
    expect(COMPANY_SEO_REFRESH_SLICE_MS).toBeLessThan(15 * 60_000);
    // 180 copies at 2 at a time and 12 s each is the 18-minute pass this slice replaces.
    expect((COMPANY_SEO_REFRESH_BATCH / 2) * 12_000).toBe(18 * 60_000);
  });

  it("reads back only the positions it wrote", () => {
    expect(parseCompanySeoPosition(`n=2|${FIRST_WINDOW}`)).toEqual({ done: 2, cycle: FIRST_WINDOW });
    expect(parseCompanySeoPosition("n=2")).toBeUndefined();
    expect(parseCompanySeoPosition("2|2027-01-02T08:00Z")).toBeUndefined();
    expect(parseCompanySeoPosition("n=x|2027-01-02T08:00Z")).toBeUndefined();
    expect(parseCompanySeoPosition(undefined)).toBeUndefined();
  });
});
