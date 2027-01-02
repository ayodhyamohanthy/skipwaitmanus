import { describe, expect, it } from "vitest";
import { catalogDueTier, dueBusyFirst, JOB_CATALOG_STARVATION_MS, starvationWindowMs } from "./catalogSyncStore";
import { boardShareMs, JOB_CATALOG_MAX_SHARED_PAGES, JOB_CATALOG_MIN_BOARD_MS, pagesForShare } from "./sync";

// JOBS-sync-starvation (owner, 3 Jan 2027): a lane reads its boards in order and stops when the sweep's four-minute pot
// is spent, so a board behind a slow one can go unread for days. Measured that morning: crowdstrike 48 hours unread and
// readable in 681 ms, visa 43 hours unread and answering 429 - the board that had gone quiet was the one nobody asked.
// These tests are the two properties the fix has to hold: a board that publishes nothing cannot starve the one behind
// it, and a board that was skipped is first next run.

const HOUR = 60 * 60_000;
const NOW = new Date("2027-01-03T00:30:00Z");
const ago = (ms: number) => new Date(NOW.getTime() - ms);
const activity = (busy: number[] = [], recent: number[] = []) => ({ busy: new Set(busy), recent: new Set(recent) });
const row = (id: number, lastFetchedAgo: number | null, extra: Partial<{ lastCount: number | null; provider: string }> = {}) => ({
  id, provider: extra.provider ?? "workday", lastCount: extra.lastCount ?? 0,
  lastFetchedAt: lastFetchedAgo === null ? null : ago(lastFetchedAgo),
});

describe("a board that publishes nothing cannot starve the board behind it", () => {
  it("puts a six-hour-unread board ahead of a busy board read ten minutes ago", () => {
    const starving = row(1, 48 * HOUR, { lastCount: 0 });
    const busy = row(2, 10 * 60_000, { lastCount: 50 });
    const due = dueBusyFirst([busy, starving], activity([2], [2]), NOW);
    expect(due.map(entry => entry.id)).toEqual([1, 2]);
  });

  it("keeps it first on the next run, because being skipped never moves its last read", () => {
    const starving = row(1, 48 * HOUR, { lastCount: 0 });
    const busy = row(2, 10 * 60_000, { lastCount: 50 });
    const first = dueBusyFirst([busy, starving], activity([2], [2]), NOW);
    // The lane ran out of pot before reaching it: nothing about the row changed.
    const second = dueBusyFirst([busy, { ...starving, lastFetchedAt: starving.lastFetchedAt }], activity([2], [2]), new Date(NOW.getTime() + HOUR));
    expect(first.map(entry => entry.id)).toEqual([1, 2]);
    expect(second.map(entry => entry.id)).toEqual([1, 2]);
  });

  it("drops it behind the busy boards once it has actually been read", () => {
    const readNow = row(1, 0, { lastCount: 0 });
    const busy = row(2, 10 * 60_000, { lastCount: 50 });
    expect(dueBusyFirst([busy, readNow], activity([2], [2]), NOW).map(entry => entry.id)).toEqual([2, 1]);
  });

  it("gives a per-org board twice its own cadence instead of the six hours", () => {
    expect(starvationWindowMs({ provider: "workday" })).toBe(JOB_CATALOG_STARVATION_MS);
    expect(starvationWindowMs({ provider: "careers_page" })).toBe(2 * 6 * HOUR);
    expect(catalogDueTier(row(1, 7 * HOUR, { provider: "workday" }), activity([1]), NOW)).toBe(1);
    expect(catalogDueTier(row(2, 7 * HOUR, { provider: "careers_page" }), activity([2]), NOW)).toBe(2);
  });

  it("still puts a never-read board first", () => {
    expect(catalogDueTier(row(3, null), activity(), NOW)).toBe(0);
    const due = dueBusyFirst([row(1, 48 * HOUR), row(3, null)], activity([1]), NOW);
    expect(due.map(entry => entry.id)).toEqual([3, 1]);
  });
});

describe("one board's share of the lane's pot", () => {
  const POT = 4 * 60_000;
  const PACE = 1_200;

  it("divides the time left across the boards still to read", () => {
    expect(boardShareMs(POT, 0, 12)).toBe(20_000);
    expect(boardShareMs(POT, 0, 2)).toBe(120_000);
    expect(boardShareMs(POT, POT, 5)).toBe(JOB_CATALOG_MIN_BOARD_MS);
  });

  it("turns that share into a page budget at the lane's own pace", () => {
    expect(pagesForShare(boardShareMs(POT, 0, 12), PACE, JOB_CATALOG_MAX_SHARED_PAGES)).toBe(16);
    // Two boards share the pot and both are capped by the ceiling rather than by time.
    expect(pagesForShare(boardShareMs(POT, 0, 2), PACE, JOB_CATALOG_MAX_SHARED_PAGES)).toBe(JOB_CATALOG_MAX_SHARED_PAGES);
    // Never zero pages, and a host that states no delay is paced at one second.
    expect(pagesForShare(10, PACE, 20)).toBe(1);
    expect(pagesForShare(20_000, 0, 20)).toBe(20);
  });

  it("bounds what a dozen boards in one lane can be asked for in a sweep", () => {
    let elapsed = 0;
    let pages = 0;
    for (let index = 0; index < 12; index += 1) {
      const share = boardShareMs(POT, elapsed, 12 - index);
      const budget = pagesForShare(share, PACE, JOB_CATALOG_MAX_SHARED_PAGES);
      pages += budget;
      elapsed += budget * PACE;
      if (elapsed >= POT) break;
    }
    // Every board still gets asked: the shares divide the pot rather than letting the first few spend it.
    expect(pages).toBeGreaterThan(0);
    expect(elapsed).toBeLessThanOrEqual(POT + PACE);
  });
});
