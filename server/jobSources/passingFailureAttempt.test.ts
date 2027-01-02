// BUG-7814: a verified board whose read fails for a passing reason keeps its last good list for a day
// (JOB_CATALOG_FAILING_GRACE_MS), and until this fix that branch wrote nothing at all. job-source-visibility reads
// "last attempt" as the later of lastFetchedAt and updatedAt, on the stated premise that every failure writes
// updatedAt, and calls a verified row overdue after 12 h. So a board the sweep tried every hour and failed to read
// for a passing reason (a timeout on an 11 MB feed, a 5xx) looked exactly like a board nobody was reading, the
// monitor failed for the rest of the grace day, and release light 6 went red with every runtime landing held.
// The fix records the attempt on that branch, and nothing about the board: status, lastFetchedAt, lastCount, etag
// and the kept list are untouched, so D-503 (5) and the grace day behave exactly as before.
import { Response } from "undici";
import { afterEach, describe, expect, it, vi } from "vitest";
import { catalogJobs, companyJobSources } from "../../drizzle/schema";
import { createInMemoryDrizzle } from "../inMemoryDrizzle.testkit";
import { JOB_CATALOG_FAILING_GRACE_MS, createDrizzleCatalogSyncStore, syncOneSource, type CatalogSourceRow, type CatalogSyncStore } from "./sync";
import { SOURCE_VISIBILITY_GRACE_MS, SOURCE_VISIBILITY_VERIFIED_STALE_MS, classifySourceVisibility, type SourceVisibilityRow } from "./sourceVisibility";

const database = vi.hoisted(() => ({ getDb: vi.fn() }));

// INJECT-db (2 Jan 2027): the store takes its pool as a parameter, so this file hands it the in-memory database and
// mocks nothing about which pool served the read. Before this, each file carried its own ../db mock with an export list
// that had to be widened every time the store reached for another one.
const openStore = (options: { writeChunk?: number } = {}) =>
  createDrizzleCatalogSyncStore({ ...options, getDb: async () => database.getDb() });

// sourceVisibility.ts still reaches ../db for getDb, so that one export stays mocked here; the store's own getJobDb is no longer
// reached through this module, which is the part that kept breaking.
vi.mock("../db", () => ({ getDb: database.getDb }));
afterEach(() => database.getDb.mockReset());

const HOUR = 60 * 60_000;
const NOW = new Date("2027-01-01T01:00:00Z");
// Thirteen hours unread: past the monitor's 12 h verified clock, well inside the sweep's 24 h grace day.
const LAST_GOOD = new Date(NOW.getTime() - 13 * HOUR);
const source = {
  id: 715, companyId: 715, provider: "greenhouse", boardToken: "fictional-large-board",
  status: "verified", evidenceUrl: "https://careers.example.test",
  etag: 'W/"last-good"', lastCount: 750, lastFetchedAt: LAST_GOOD,
} satisfies CatalogSourceRow;

function fixtureFor(row: CatalogSourceRow & Record<string, unknown> = source) {
  return createInMemoryDrizzle([
    [companyJobSources, [{ consecutiveRefusals: 0, consecutiveNotFound: 0, lastFailure: null, ...row, createdAt: LAST_GOOD, updatedAt: LAST_GOOD }]],
    [catalogJobs, [
      { id: 1, companyId: 715, sourceId: 715, externalId: "1", title: "Kept engineer", lastSeenAt: LAST_GOOD, lastFullReadAt: LAST_GOOD, closedAt: null },
    ]],
  ]);
}

const answer = (status: number) => async () => new Response("unavailable", { status });
const timedOut = async (): Promise<Response> => { throw new Error("The operation was aborted due to timeout"); };

function visibilityRows(rows: ReadonlyArray<Record<string, unknown>>): SourceVisibilityRow[] {
  return rows.map(row => ({
    id: row.id as number, provider: row.provider as string, boardToken: row.boardToken as string,
    status: row.status as SourceVisibilityRow["status"], lastFetchedAt: (row.lastFetchedAt as Date | null) ?? null,
    updatedAt: row.updatedAt as Date, lastCount: (row.lastCount as number | null) ?? null,
  }));
}

describe("BUG-7814: a passing failure inside the grace day is recorded as an attempt", () => {
  it.each([["a 503", answer(503)], ["a timeout", timedOut]] as const)(
    "%s keeps the board's list and state and records only that the sweep asked",
    async (_label, fetchImpl) => {
      const fixture = fixtureFor();
      database.getDb.mockResolvedValue(fixture.db);
      const store = await openStore();

      expect(await syncOneSource(source, store, NOW, fetchImpl)).toEqual({ ok: false, closed: 0, count: 0 });

      const [row] = fixture.rows(companyJobSources);
      // The board: untouched. Still verified, the same last good read, count and validator.
      expect(row).toMatchObject({ status: "verified", lastFetchedAt: LAST_GOOD, lastCount: 750, etag: 'W/"last-good"' });
      // The attempt: when we asked and what the answer was.
      expect(row.updatedAt).toEqual(NOW);
      expect(row.lastAttemptAt).toEqual(NOW);
      expect(row.lastFailureAt).toEqual(NOW);
      expect(String(row.lastFailure)).toMatch(/^passing/);
      expect(row.lastFailureText).toBe(row.lastFailure);
      // A passing failure is not a refusal and not a "board gone" answer: neither streak moves.
      expect(row).toMatchObject({ consecutiveRefusals: 0, consecutiveNotFound: 0 });
      // The kept list is the point of the grace day: nothing is closed.
      expect(fixture.rows(catalogJobs).map(job => job.closedAt)).toEqual([null]);
    },
  );

  it("job-source-visibility sees the attempt: the same row is overdue without it and on time with it", async () => {
    const untouched = fixtureFor();
    const checkAt = NOW.getTime() + 10 * 60_000;
    // Without any write the row's last attempt is its last good read, 13 h 10 min ago: past 12 h plus the grace.
    expect(LAST_GOOD.getTime() + SOURCE_VISIBILITY_VERIFIED_STALE_MS + SOURCE_VISIBILITY_GRACE_MS).toBeLessThan(checkAt);
    expect(classifySourceVisibility(visibilityRows(untouched.rows(companyJobSources)), checkAt).overdue).toHaveLength(1);

    const fixture = fixtureFor();
    database.getDb.mockResolvedValue(fixture.db);
    await syncOneSource(source, await openStore(), NOW, answer(503));
    const report = classifySourceVisibility(visibilityRows(fixture.rows(companyJobSources)), checkAt);
    expect(report.overdue).toHaveLength(0);
    expect(report.byStatus.verified).toBe(1);
  });

  it("the grace day itself is unchanged: a day after the last good read the same failure marks the source failing", async () => {
    const stale = { ...source, lastFetchedAt: new Date(NOW.getTime() - JOB_CATALOG_FAILING_GRACE_MS) };
    const fixture = fixtureFor(stale);
    database.getDb.mockResolvedValue(fixture.db);
    await syncOneSource(stale, await openStore(), NOW, answer(503));
    const [row] = fixture.rows(companyJobSources);
    expect(row).toMatchObject({ status: "failing", lastFetchedAt: stale.lastFetchedAt, updatedAt: NOW });
  });

  it.each([
    ["dead", { status: "dead" as const }],
    ["unverified", { status: "unverified" as const }],
    ["read meanwhile", { lastFetchedAt: NOW }],
  ])("a row that is %s under the lock is not written: the note never overrides a person or a newer read", async (_label, change) => {
    const fixture = fixtureFor({ ...source, ...change });
    database.getDb.mockResolvedValue(fixture.db);
    const store = await openStore();
    await store.notePassingFailure!(source, "passing: http_error (status 503)", NOW);
    expect(fixture.rows(companyJobSources)).toEqual(fixtureFor({ ...source, ...change }).rows(companyJobSources));
  });

  it("the sweep calls the note once for a kept list, never the failing mark or the refusal note", async () => {
    const calls = { note: [] as unknown[][], failed: 0, refused: 0, applied: 0 };
    const store: CatalogSyncStore = {
      async loadSources() { return [source]; },
      async applyFetch() { calls.applied += 1; return { applied: true, closed: 0, count: 0 }; },
      async markFetchFailed() { calls.failed += 1; },
      async noteFetchFailure() { calls.refused += 1; },
      async notePassingFailure(...args) { calls.note.push(args); },
    };
    await syncOneSource(source, store, NOW, answer(502));
    expect(calls).toMatchObject({ failed: 0, refused: 0, applied: 0 });
    expect(calls.note).toHaveLength(1);
    expect(calls.note[0][0]).toMatchObject({ id: 715 });
    expect(String(calls.note[0][1])).toContain("502");
    expect(calls.note[0][2]).toEqual(NOW);
  });

  it("a note that cannot be written does not turn the read into a thrown sweep", async () => {
    const store: CatalogSyncStore = {
      async loadSources() { return [source]; },
      async applyFetch() { return { applied: true, closed: 0, count: 0 }; },
      async markFetchFailed() { throw new Error("must not be called"); },
      async notePassingFailure() { throw new Error("database unavailable"); },
    };
    await expect(syncOneSource(source, store, NOW, answer(503))).resolves.toEqual({ ok: false, closed: 0, count: 0 });
  });
});
