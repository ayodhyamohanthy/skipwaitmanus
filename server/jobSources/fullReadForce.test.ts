import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Response } from "undici";
import { catalogJobs, companyJobSources } from "../../drizzle/schema";
import { createInMemoryDrizzle } from "../inMemoryDrizzle.testkit";
import { createDrizzleCatalogSyncStore, createJobCatalogSync, readOneSource, syncOneSource, type CatalogSourceRow, type CatalogSyncStore } from "./sync";
import { resetWorkdayThrottleForTests } from "./workday";

const database = vi.hoisted(() => ({ getDb: vi.fn() }));

// INJECT-db (2 Jan 2027): the store takes its pool as a parameter, so this file hands it the in-memory database and
// mocks nothing about which pool served the read. Before this, each file carried its own ../db mock with an export list
// that had to be widened every time the store reached for another one.
const openStore = (options: { writeChunk?: number } = {}) =>
  createDrizzleCatalogSyncStore({ ...options, getDb: async () => database.getDb() });

// workday.ts still reaches ../db for getDb, so that one export stays mocked here; the store's own getJobDb is no longer
// reached through this module, which is the part that kept breaking.
vi.mock("../db", () => ({ getDb: database.getDb }));
beforeEach(() => resetWorkdayThrottleForTests());
afterEach(() => {
  database.getDb.mockReset();
  vi.restoreAllMocks();
  resetWorkdayThrottleForTests();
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
    const store = await openStore();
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
    const store = await openStore();
    const seen: Array<string | null> = [];
    const outcome = await syncOneSource(source, store, NOW, recordingFetch(seen) as never);
    expect(seen).toEqual([null]);
    expect(outcome.ok).toBe(true);
    expect(rows.rows(catalogJobs)[0]).toMatchObject({ lastFullReadAt: NOW });
  });

  it("a board whose postings were read in full inside the window keeps its conditional request", async () => {
    const rows = fixture([storedJob(1, { lastFullReadAt: new Date(NOW.getTime() - 60 * 60_000) })]);
    database.getDb.mockResolvedValue(rows.db);
    const store = await openStore();
    const seen: Array<string | null> = [];
    await syncOneSource(source, store, NOW, recordingFetch(seen) as never);
    expect(seen).toEqual(['W/"Stored"']);
  });

  it("a board holding no open postings has nothing to date, so it is never forced", async () => {
    const rows = fixture([storedJob(1, { closedAt: BEFORE })]);
    database.getDb.mockResolvedValue(rows.db);
    const store = await openStore();
    const seen: Array<string | null> = [];
    await syncOneSource(source, store, NOW, recordingFetch(seen) as never);
    expect(seen).toEqual(['W/"Stored"']);
  });
});

/**
 * JOBS-full-read-pass-cursor (D-1801): on Workday the stored etag is our own pass state, not an HTTP validator, so a
 * forced full read that drops it restarts the pass at offset 0 every refresh and a board bigger than one sweep never
 * walks to its cap. A forced read keeps a cursor in flight and still drops every real validator.
 */
const PASS_STARTED = "2026-12-25T20:00:00.000Z";
const workdaySource: CatalogSourceRow = {
  id: 7, companyId: 3, provider: "workday", boardToken: "genpact.wd108.myworkdayjobs.com/External_Careers",
  status: "verified", etag: `cursor:120@pass:${PASS_STARTED}`, lastCount: 2023, lastFetchedAt: BEFORE,
};

/** 20 postings for the page starting at `offset`, the shape Workday's search endpoint answers with. */
function workdayPage(offset: number, count = 20) {
  return {
    total: 2000,
    jobPostings: Array.from({ length: count }, (_, index) => {
      const n = offset + index;
      return { title: `Role ${n}`, externalPath: `/job/Role_${n}`, bulletFields: [`R${n}`] };
    }),
  };
}

/** Records the POST body's offset for each page read. */
function recordingWorkdayFetch(offsets: number[], page: (offset: number) => unknown = workdayPage) {
  return (async (_url: unknown, init?: { body?: string }) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as { offset?: number };
    const offset = Number(body.offset ?? 0);
    offsets.push(offset);
    return new Response(JSON.stringify(page(offset)), { status: 200, headers: { "content-type": "application/json" } });
  }) as never;
}

describe("a forced full read keeps a Workday pass cursor instead of restarting the pass at 0", () => {
  it("resumes from the stored cursor and stores the advanced one", async () => {
    const rows = fixture([storedJob(1)], workdaySource);
    database.getDb.mockResolvedValue(rows.db);
    const store = await openStore();
    // The reader spaces requests to one host by 3 s; the clock moves past that gap so the test does not sleep.
    let clock = NOW.getTime();
    vi.spyOn(Date, "now").mockImplementation(() => { clock += 3_000; return clock; });
    const offsets: number[] = [];
    const outcome = await syncOneSource(workdaySource, store, NOW, recordingWorkdayFetch(offsets));
    expect(outcome.ok).toBe(true);
    expect(offsets).toEqual([120, 140, 160, 180, 200, 220]);
    expect(rows.rows(companyJobSources)[0].etag).toBe(`cursor:240@pass:${PASS_STARTED}`);
  });

  it.each(["cap:1766551200000", "done:1766551200000"])(
    "a pass-state tag with no cursor in flight (%s) still starts from the top",
    async (etag) => {
      const rows = fixture([storedJob(1)], { ...workdaySource, etag });
      database.getDb.mockResolvedValue(rows.db);
      const store = await openStore();
      const offsets: number[] = [];
      const outcome = await syncOneSource({ ...workdaySource, etag }, store, NOW, recordingWorkdayFetch(offsets, offset => workdayPage(offset, 1)));
      expect(outcome.ok).toBe(true);
      expect(offsets).toEqual([0]);
    },
  );
});
