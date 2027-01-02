// JOBS-tick-budget (2 Jan 2027): the run records where BUG-8241's five-minute pot stopped it, and the next run
// continues the cycle instead of starting a fresh batch.
//
// The gap this closes: the pot already kept a run inside the tick, and the identities it did not reach stayed due for
// the next run - but nothing recorded that a run was partial, so a half-finished cycle and a finished one left the same
// trace. There is one deadline (the pot), not two.
import { describe, expect, it } from "vitest";
import { COMPANY_SEO_REFRESH_BATCH, COMPANY_SEO_REFRESH_BUDGET_MS, createCompanySeoRefresh, formatCompanySeoPosition, parseCompanySeoPosition } from "./companySeoRefresh";
import type { CompanySeoTarget } from "./companySeoService";
import type { JobRunContext } from "./scheduledJobRunner";

const T0 = Date.parse("2027-01-02T08:00:00.000Z");
const FIRST_WINDOW = "2027-01-02T08:00Z";

/** The window key a run at `ms` belongs to: the UTC hour it falls in. */
function windowKeyAt(ms: number): string {
  return `${new Date(Math.floor(ms / 3_600_000) * 3_600_000).toISOString().slice(0, 16)}Z`;
}

/**
 * The pot compares the clock the job was given with the moment the run started, and both are the same clock in
 * production. The harness therefore builds the run context and the pot from ONE variable.
 */
function harness(domains: readonly string[], options: { budgetMs?: number; itemCostMs?: number } = {}) {
  const refreshed: string[] = [];
  const time = { now: T0 };
  const itemCostMs = options.itemCostMs ?? 60;
  const job = createCompanySeoRefresh({
    enabled: () => true,
    store: () => ({
      listRefreshExpired: async () => [],
      // A refreshed domain stops being due, which is what makes a resumed run continue rather than repeat.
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
    budgetMs: options.budgetMs ?? 100,
    clock: () => time.now,
  });
  const run = (resumeFrom?: string): Promise<{ processed: number; failed: number; cursor?: string; hasMore?: boolean; notes?: string[] }> => {
    const context: JobRunContext = { nowMs: time.now, windowKey: windowKeyAt(time.now), ...(resumeFrom === undefined ? {} : { resumeFrom }) };
    return job(context);
  };
  return { run, refreshed, time };
}

describe("company-seo-refresh: the pot stops the run, and the position says where", () => {
  it("records the position the pot stopped it at, and says it has more", async () => {
    const { run, refreshed } = harness(["a.com", "b.com", "c.com", "d.com", "e.com", "f.com"]);

    const output = await run();

    expect(refreshed).toEqual(["a.com", "b.com"]);
    expect(output.processed).toBe(2);
    expect(output.hasMore).toBe(true);
    expect(output.cursor).toBe(`n=2|${FIRST_WINDOW}`);
    expect(output.notes?.some(note => note.startsWith("budget: stopped starting new identities"))).toBe(true);
  });

  it("continues from the recorded position on the next run and never repeats a copy", async () => {
    const { run, refreshed, time } = harness(["a.com", "b.com", "c.com", "d.com", "e.com", "f.com"]);

    const first = await run();
    time.now += 61 * 60_000;
    const second = await run(first.cursor);
    time.now += 61 * 60_000;
    const third = await run(second.cursor);

    // Two copies a run, six in the cycle, each copy refreshed exactly once: the queue never restarts at a.com.
    expect(refreshed).toEqual(["a.com", "b.com", "c.com", "d.com", "e.com", "f.com"]);
    expect(new Set(refreshed).size).toBe(refreshed.length);
    expect(first.cursor).toBe(`n=2|${FIRST_WINDOW}`);
    expect(second.cursor).toBe(`n=4|${FIRST_WINDOW}`);
    // The third run emptied the queue, so the cycle is finished and the position is cleared for the next one.
    expect(third.cursor).toBeUndefined();
    expect(third.hasMore).toBeUndefined();
  });

  it("does not hand a finished cycle back to the next run", async () => {
    const { run, refreshed } = harness(["a.com", "b.com"]);

    const output = await run();

    expect(refreshed).toEqual(["a.com", "b.com"]);
    expect(output.cursor).toBeUndefined();
  });

  it("finishes the cycle inside the 180-copy batch, counting the copies earlier runs took", async () => {
    const domains = Array.from({ length: 10 }, (_, index) => `company-${index}.com`);
    const { run, refreshed, time } = harness(domains);
    time.now += 30 * 60_000;
    const resumeFrom = formatCompanySeoPosition({ cycle: windowKeyAt(time.now), done: 178 });

    const output = await run(resumeFrom);

    expect(refreshed).toHaveLength(2);
    expect(output.processed).toBe(2);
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

  it("keeps one deadline: the pot, sized inside the Worker's fifteen-minute invocation", () => {
    expect(COMPANY_SEO_REFRESH_BUDGET_MS).toBe(5 * 60_000);
    expect(COMPANY_SEO_REFRESH_BUDGET_MS).toBeLessThan(15 * 60_000);
    // A run's worst case is the pot plus one item in flight and its abandon grace, not a second deadline of its own.
    expect(COMPANY_SEO_REFRESH_BUDGET_MS + 12_000 + 2_000).toBeLessThan(15 * 60_000);
    expect(COMPANY_SEO_REFRESH_BATCH).toBe(180);
  });

  it("reads back only the positions it wrote", () => {
    expect(parseCompanySeoPosition(`n=2|${FIRST_WINDOW}`)).toEqual({ done: 2, cycle: FIRST_WINDOW });
    expect(parseCompanySeoPosition("n=2")).toBeUndefined();
    expect(parseCompanySeoPosition("2|2027-01-02T08:00Z")).toBeUndefined();
    expect(parseCompanySeoPosition("n=x|2027-01-02T08:00Z")).toBeUndefined();
    expect(parseCompanySeoPosition(undefined)).toBeUndefined();
  });
});
