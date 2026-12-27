import { afterEach, describe, expect, it, vi } from "vitest";
import { Response } from "undici";
import { catalogJobs, companyJobSources } from "../../drizzle/schema";
import { createInMemoryDrizzle } from "../inMemoryDrizzle.testkit";
import { createDrizzleCatalogSyncStore, createJobCatalogSync, readOneSource, syncOneSource, type CatalogSourceRow, type CatalogSyncStore } from "./sync";

const database = vi.hoisted(() => ({ getDb: vi.fn() }));
vi.mock("../db", () => ({ getDb: database.getDb }));
afterEach(() => database.getDb.mockReset());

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

function fixture(rows: Array<Record<string, unknown>>) {
  return createInMemoryDrizzle([
    [companyJobSources, [{ ...source, createdAt: BEFORE, updatedAt: BEFORE }]],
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
