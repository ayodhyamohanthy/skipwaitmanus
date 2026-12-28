import { afterEach, describe, expect, it, vi } from "vitest";
import { Response } from "undici";
import { catalogJobs, companyJobSources } from "../../drizzle/schema";
import { createInMemoryDrizzle } from "../inMemoryDrizzle.testkit";
import { createDrizzleCatalogSyncStore, createJobCatalogSync, readOneSource, syncOneSource, type CatalogSourceRow, type CatalogSyncStore } from "./sync";

const database = vi.hoisted(() => ({ getDb: vi.fn() }));
vi.mock("../db", () => ({ getDb: database.getDb }));
afterEach(() => {
  database.getDb.mockReset();
  vi.restoreAllMocks();
});

const BEFORE = new Date("2026-12-25T21:00:25Z");
const NOW = new Date("2026-12-25T22:29:48Z");

/** A board that stores a validator: the case a forced read has to survive, because it is the case that answers 304. */
const source: CatalogSourceRow = {
  id: 7, companyId: 3, provider: "greenhouse", boardToken: "fictional-full-read",
  status: "verified", evidenceUrl: "https://careers.example.test",
  etag: 'W/"Stored"', lastCount: 1, lastFetchedAt: BEFORE,
};

const board = () => new Response(JSON.stringify({ jobs: [
  { id: 1, title: "Original engineer", absolute_url: "https://careers.example.test/jobs/1", content: "<p>Build things.</p>" },
] }), { headers: { etag: '"Replacement"' } });

/** Records the validator each read sends: null means the read was unconditional. */
function recordingFetch(seen: Array<string | null>) {
  return async (_input: unknown, init?: { headers?: Record<string, string> }) => {
    seen.push(new Headers(init?.headers).get("if-none-match"));
    return board();
  };
}

const storedJob = (id: number, change: Record<string, unknown> = {}) => ({
  id: 1000 + id, companyId: 3, sourceId: 7, externalId: String(id), title: "Original engineer",
  rawLocation: "Pune", locations: JSON.stringify(["Pune"]), workMode: "onsite" as const,
  department: "Engineering", jobFunction: "Engineering", level: 5,
  applyUrl: `https://careers.example.test/jobs/${id}`, snippet: "Build things.",
  publishedAt: new Date("2026-12-01T09:30:00.000Z"), lastSeenAt: BEFORE, lastFullReadAt: null, closedAt: null,
  employmentType: null, salaryMin: null, salaryMax: null, salaryCurrency: null, salaryPeriod: null, dedupeKey: null,
  firstSeenAt: BEFORE, createdAt: BEFORE, updatedAt: BEFORE,
  ...change,
});

function fixture(rows: Array<Record<string, unknown>>, sourceRow: CatalogSourceRow = source) {
  return createInMemoryDrizzle([
    [companyJobSources, [{ ...sourceRow, createdAt: BEFORE, updatedAt: BEFORE }]],
    [catalogJobs, rows],
  ]);
}

/**
 * JOBS-full-read (owner, 25 Dec 2026) has to reach the page a seeker opens, not only the sweep: the on-demand re-read
 * on a company page was conditional, so a stable board answered 304, wrote its sighting and never its full-read stamp,
 * and the page carried no validThrough while the board read as freshly synced.
 */
describe("a board with no full-read stamp is read in full wherever it is read", () => {
  it("the sweep's forced read of a board that stores a validator is unconditional and still publishes", async () => {
    const rows = fixture([storedJob(1)]);
    database.getDb.mockResolvedValue(rows.db);
    const store = await createDrizzleCatalogSyncStore();
    const seen: Array<string | null> = [];
    const forcedStore: CatalogSyncStore = { ...store, loadSources: async () => [{ ...source, fullReadDue: true }] };
    const run = createJobCatalogSync(forcedStore, () => true, { read: (row) => readOneSource(row, recordingFetch(seen) as never) });
    const out = await run({ nowMs: NOW.getTime(), windowKey: "2026-12-25T22" });
    // The validator is not sent, so the board answers with its listing rather than a 304 that proves nothing.
    expect(seen).toEqual([null]);
    // And the publication is not thrown away for carrying a snapshot the row does not match: the stored tag stays on
    // the snapshot even though it is not sent, because the tag is what the row will be locked against.
    expect(out).toMatchObject({ processed: 1, failed: 0 });
    expect(rows.rows(companyJobSources)[0]).toMatchObject({ lastFetchedAt: NOW, etag: '"Replacement"' });
    expect(rows.rows(catalogJobs)[0]).toMatchObject({ lastFullReadAt: NOW });
  });

  it("a page-triggered read of the same board is unconditional too, and stamps the full read", async () => {
    const rows = fixture([storedJob(1)]);
    database.getDb.mockResolvedValue(rows.db);
    const store = await createDrizzleCatalogSyncStore();
    const seen: Array<string | null> = [];
    const outcome = await syncOneSource(source, store, NOW, recordingFetch(seen) as never);
    expect(seen).toEqual([null]);
    expect(outcome.ok).toBe(true);
    expect(rows.rows(catalogJobs)[0]).toMatchObject({ lastFullReadAt: NOW });
  });

  it("a board whose postings were read in full inside the window keeps its conditional request", async () => {
    const rows = fixture([storedJob(1, { lastFullReadAt: new Date(NOW.getTime() - 60 * 60_000) })]);
    database.getDb.mockResolvedValue(rows.db);
    const store = await createDrizzleCatalogSyncStore();
    const seen: Array<string | null> = [];
    await syncOneSource(source, store, NOW, recordingFetch(seen) as never);
    expect(seen).toEqual(['W/"Stored"']);
  });

  it("a board holding no open postings has nothing to date, so it is never forced", async () => {
    const rows = fixture([storedJob(1, { closedAt: BEFORE })]);
    database.getDb.mockResolvedValue(rows.db);
    const store = await createDrizzleCatalogSyncStore();
    const seen: Array<string | null> = [];
    await syncOneSource(source, store, NOW, recordingFetch(seen) as never);
    expect(seen).toEqual(['W/"Stored"']);
  });
});

/**
 * JOBS-full-read-pass-cursor (D-1801): a stored tag that carries a pass cursor is our own pass state, not an HTTP
 * validator, so a forced full read keeps it in flight rather than restarting the pass at 0 - and still drops every real
 * validator.
 * JOBS-terms-withdrawal (owner, 28 Dec 2026): the pass cursor was only ever written by the Workday reader, and every
 * Workday host is refused now (ADMITTED_WORKDAY_TARGETS is empty), so the case that walked a Workday pass - offsets 120
 * to 220 through the CXS search endpoint - went with the path it tested, and so did the case that a cursor tag is kept:
 * that tag never travels as a header (the Workday reader sends the offset in its POST body), so the only place it shows
 * is a Workday read. What survives here is the generic half, which is real for a board we still read: a forced read
 * must not send our own pass state as a validator. The tags below are synthetic on purpose - no admitted provider writes
 * one today - so nobody reads them as a live board.
 */
describe("a forced full read keeps a pass cursor in flight and drops a tag that has none", () => {
  it.each(["cap:1766551200000", "done:1766551200000"])(
    "a pass-state tag with no cursor in flight (%s) still starts from the top",
    async (etag) => {
      const rows = fixture([storedJob(1)], { ...source, etag });
      database.getDb.mockResolvedValue(rows.db);
      const store = await createDrizzleCatalogSyncStore();
      const seen: Array<string | null> = [];
      const outcome = await syncOneSource({ ...source, etag }, store, NOW, recordingFetch(seen) as never);
      expect(outcome.ok).toBe(true);
      expect(seen).toEqual([null]);
    },
  );

});
