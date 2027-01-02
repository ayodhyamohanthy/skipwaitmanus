import { beforeEach, describe, expect, it, vi } from "vitest";
import { catalogJobs, companyJobSources } from "../../drizzle/schema";
import { JOB_CATALOG_ENABLED } from "../../shared/jobCatalog";
import { createInMemoryDrizzle, type Row } from "../inMemoryDrizzle.testkit";
import { assignJobLevel } from "../../shared/jobLevel";
import { classifyJobFunction } from "../../shared/jobFunctionClassifier";
import { computeJobDedupeKey } from "../../shared/jobDedupe";
import { parseGreenhouseLocation, type NormalizedCatalogJob } from "./greenhouse";
import { resetJobTechPacing, type JobTechHit } from "./officialFeeds";
import {
  JOB_CATALOG_FAILING_GRACE_MS,
  JOB_CATALOG_FAILING_RETRY_MS,
  JOB_CATALOG_REFRESH_MS,
  JOB_CATALOG_SYNC_WRITERS,
  boardGone,
  catalogFailureKind,
  boardCursorOffset,
  isPartialBoardCursor,
  publishOneRead,
  SYNCABLE_SOURCE_STATUSES,
  createDrizzleCatalogSyncStore,
  createJobCatalogSync,
  dueOldestFirst,
  statusAfterSuccessfulFetch,
  syncOneSource,
  toUpsert,
  type CatalogBoardRead,
  type CatalogSourceRow,
  type CatalogSyncStore,
} from "./sync";

const database = vi.hoisted(() => ({ getDb: vi.fn() }));

// INJECT-db (2 Jan 2027): the store takes its pool as a parameter, so this file hands it the in-memory database and
// mocks nothing about which pool served the read. Before this, each file carried its own ../db mock with an export list
// that had to be widened every time the store reached for another one.
const openStore = (options: { writeChunk?: number } = {}) =>
  createDrizzleCatalogSyncStore({ ...options, getDb: async () => database.getDb() });

beforeEach(() => database.getDb.mockReset());

const verified: CatalogSourceRow = { id: 7, companyId: 3, provider: "greenhouse", boardToken: "stripe", status: "verified" };
const unverified: CatalogSourceRow = { id: 8, companyId: 4, provider: "greenhouse", boardToken: "missing", status: "unverified" };
// JOBS-crawl-delay: these tests use a fake reader, never live robots.txt. The production default reads each lane
// host's robots.txt before its first board, which made lanes start at different times (failing the cross-provider
// overlap assertion) and put a network call in every test. State "no stated delay" here; the crawl-delay tests
// inject their own crawlDelayMs.
const noStatedDelay = async () => null;
const createSync = (store: CatalogSyncStore | undefined, enabled: () => boolean, deps: Parameters<typeof createJobCatalogSync>[2] = {}) =>
  createJobCatalogSync(store, enabled, { crawlDelayMs: noStatedDelay, ...deps });
const jobTechHit: JobTechHit = {
  id: "101", headline: "Roll 101", webpage_url: "https://arbetsformedlingen.se/platsbanken/annonser/101",
  employer: { name: "Arbetsförmedlingen", organization_number: "2021002114" },
  workplace_address: { city: "Solna", municipality: "Solna", region: "Stockholms län", country: "Sverige" },
  publication_date: "2026-12-18T15:15:23", description: { text: "Ansök nu" }, removed: false,
};

function fakeStore() {
  const calls: {
    loadSources: Array<[]>;
    applyFetch: Array<Parameters<CatalogSyncStore["applyFetch"]>>;
    markFetchFailed: Array<Parameters<CatalogSyncStore["markFetchFailed"]>>;
    noteFetchFailure: Array<Parameters<NonNullable<CatalogSyncStore["noteFetchFailure"]>>>;
  } = { loadSources: [], applyFetch: [], markFetchFailed: [], noteFetchFailure: [] };
  return {
    calls,
    async loadSources() { calls.loadSources.push([]); return [verified]; },
    async applyFetch(...args: Parameters<CatalogSyncStore["applyFetch"]>) {
      calls.applyFetch.push(args);
      const [expected, publication] = args;
      return { applied: true, closed: publication.notModified ? 0 : 2, count: publication.notModified ? expected.lastCount ?? 0 : publication.jobs.length };
    },
    async markFetchFailed(...args: Parameters<CatalogSyncStore["markFetchFailed"]>) { calls.markFetchFailed.push(args); },
    async noteFetchFailure(...args: Parameters<NonNullable<CatalogSyncStore["noteFetchFailure"]>>) { calls.noteFetchFailure.push(args); },
  } satisfies CatalogSyncStore & { calls: typeof calls };
}

const boardPayload = {
  jobs: [
    { id: 1, title: "Software Engineer", location: { name: "Bengaluru" }, absolute_url: "https://boards.greenhouse.io/stripe/jobs/1", content: "<p>Build things.</p>", updated_at: "2026-10-20T10:00:00.000Z", departments: [{ name: "Engineering" }] },
    { id: 2, title: "Product Manager", location: { name: "Remote" }, absolute_url: "https://boards.greenhouse.io/stripe/jobs/2", content: "", updated_at: "2026-10-19T10:00:00.000Z", departments: [] },
  ],
};
const okFetch = async () => new Response(JSON.stringify(boardPayload), { status: 200 });

describe("catalog refresh (D-174-job-catalog)", () => {
  it("does nothing while the switch is off (D-097)", async () => {
    // D-394 release: the shipped switch is on; the off path is still exercised with an explicit switch.
    expect(JOB_CATALOG_ENABLED).toBe(true);
    const store = fakeStore();
    const run = createSync(store, () => false);
    const out = await run({ nowMs: Date.now(), windowKey: "2026-10-25T11" });
    expect(out).toEqual({ processed: 0, failed: 0, skipped: "flag_off" });
    expect(store.calls.loadSources).toHaveLength(0);
  });

  it("publishes every normalized job and the validator through one atomic store operation", async () => {
    const store = fakeStore();
    const outcome = await syncOneSource(verified, store, new Date("2026-10-25T11:00:00Z"), okFetch as never);
    expect(outcome.ok).toBe(true);
    expect(store.calls.applyFetch).toHaveLength(1);
    const [expected, publication, now] = store.calls.applyFetch[0];
    expect(publication.notModified).toBe(false);
    if (publication.notModified) throw new Error("Expected a full board publication");
    const jobs = publication.jobs;
    expect(jobs.map((j) => j.externalId)).toEqual(["1", "2"]);
    expect(jobs[0].level).toBe(assignJobLevel({ title: "Software Engineer", description: "Build things.", url: "https://boards.greenhouse.io/stripe/jobs/1" }).level);
    expect(jobs[0].snippet).toBe("Build things.");
    expect(jobs[1].locations).toEqual(["Remote"]);
    expect(jobs[1].workMode).toBe("remote");
    expect(expected).toEqual(verified);
    expect(now).toEqual(new Date("2026-10-25T11:00:00Z"));
    expect(publication.etag).toBeNull();
    expect(outcome).toEqual({ ok: true, closed: 2, count: 2 });
  });

  it("reads a JobTech source through the same atomic publish under its own company", async () => {
    resetJobTechPacing();
    const store = fakeStore();
    const source: CatalogSourceRow = { ...verified, id: 9, companyId: 12, provider: "jobtech", boardToken: "Arbetsförmedlingen" };
    const urls: string[] = [];
    const fetchImpl = async (url: unknown) => {
      urls.push(String(url));
      return new Response(JSON.stringify({ total: { value: 1 }, hits: [jobTechHit] }), { status: 200 });
    };
    const outcome = await syncOneSource(source, store, new Date("2026-12-21T12:00:00Z"), fetchImpl);
    expect(outcome).toMatchObject({ ok: true, count: 1 });
    expect(urls).toHaveLength(1);
    expect(new URL(urls[0]).searchParams.get("employer")).toBe("Arbetsförmedlingen");
    const [expected, publication] = store.calls.applyFetch[0];
    expect(expected).toEqual(source);
    if (publication.notModified) throw new Error("Expected a full board publication");
    expect(publication.jobs).toHaveLength(1);
    expect(publication.jobs[0]).toMatchObject({ companyId: 12, sourceId: 9, externalId: "101", title: "Roll 101" });
  });

  it("keeps a failing source in the daily load set - one timeout is not permanent (F3)", () => {
    expect(SYNCABLE_SOURCE_STATUSES).toContain("verified");
    expect(SYNCABLE_SOURCE_STATUSES).toContain("failing");
    expect(SYNCABLE_SOURCE_STATUSES).not.toContain("unverified");
  });

  // OPS-dead-source-status (owner, 25 Dec 2026): a board that is gone is not a retry. Nothing a run does may read it,
  // and no successful read may walk it back - the two exits are a repoint and a person's status change.
  it("never sweeps a dead source, and a successful read leaves it dead", () => {
    expect(SYNCABLE_SOURCE_STATUSES).not.toContain("dead");
    expect(statusAfterSuccessfulFetch("dead")).toBe("dead");
    expect(statusAfterSuccessfulFetch("failing")).toBe("verified");
  });

  it("restores a failing source after the next successful fetch (F3)", async () => {
    const row: CatalogSourceRow = { ...verified };
    const okCalls: CatalogSourceRow[] = [];
    const store: CatalogSyncStore = {
      async loadSources() { return [row]; },
      async applyFetch(expected, publication) {
        okCalls.push(expected);
        row.status = statusAfterSuccessfulFetch(row.status);
        return { applied: true, closed: 0, count: publication.notModified ? row.lastCount ?? 0 : publication.jobs.length };
      },
      async markFetchFailed(source) { if (source.status === "verified") row.status = "failing"; },
    };
    const fail = async () => new Response("nope", { status: 500 });
    const failed = await syncOneSource(row, store, new Date("2026-10-25T11:00:00Z"), fail as never);
    expect(failed.ok).toBe(false);
    expect(row.status).toBe("failing");
    const recovered = await syncOneSource(row, store, new Date("2026-10-26T11:00:00Z"), okFetch as never);
    expect(recovered.ok).toBe(true);
    expect(row.status).toBe("verified");
    expect(okCalls).toHaveLength(1);
    expect(okCalls[0]).toMatchObject({ id: 7, status: "failing" });
  });

  it("never promotes an unverified source on a successful fetch (F3)", () => {
    expect(statusAfterSuccessfulFetch("failing")).toBe("verified");
    expect(statusAfterSuccessfulFetch("verified")).toBe("verified");
    expect(statusAfterSuccessfulFetch("unverified")).toBe("unverified");
  });

  it("a failed fetch changes no job and only marks the source", async () => {
    const store = fakeStore();
    const notFound = async () => new Response("nope", { status: 404 });
    const outcome = await syncOneSource(verified, store, new Date(), notFound as never);
    expect(outcome.ok).toBe(false);
    expect(store.calls.applyFetch).toHaveLength(0);
    expect(store.calls.markFetchFailed).toHaveLength(1);
  });

  it("a 404 on an unverified board never becomes a 0-job list", async () => {
    const store = fakeStore();
    const notFound = async () => new Response("nope", { status: 404 });
    await syncOneSource(unverified, store, new Date(), notFound as never);
    expect(store.calls.applyFetch).toHaveLength(0);
    expect(store.calls.markFetchFailed).toHaveLength(1);
    expect(store.calls.markFetchFailed[0][0]).toMatchObject({ id: 8, status: "unverified" });
  });
});

describe("conditional source refresh", () => {
  const now = new Date("2026-12-06T12:00:00Z");
  const source = { ...verified, etag: 'W/"old"', lastCount: 17 };

  it.each(["verified", "failing"] as const)("304 preserves every job/count/tag and refreshes a %s source", async status => {
    const row = { ...source, status };
    const store = fakeStore();
    const fetchImpl = vi.fn(async () => new Response(null, { status: 304, headers: { etag: '"old"' } }));
    expect(await syncOneSource(row, store, now, fetchImpl)).toEqual({ ok: true, closed: 0, count: 17 });
    expect(store.calls.markFetchFailed).toHaveLength(0);
    expect(store.calls.applyFetch).toEqual([[row, { notModified: true }, now]]);
    expect(fetchImpl).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ headers: expect.objectContaining({ "if-none-match": source.etag }) }));
  });

  it.each([null, '"new"', "*", `"${"a".repeat(254)}"`])("publishes the usable 200 validator together with the full list: %s", async etag => {
    const store = fakeStore();
    const fetchImpl = async () => new Response(JSON.stringify(boardPayload), { headers: etag ? { etag } : {} });
    expect(await syncOneSource(source, store, now, fetchImpl)).toEqual({ ok: true, closed: 2, count: 2 });
    expect(store.calls.applyFetch).toEqual([[source, { notModified: false, jobs: expect.any(Array), etag: etag === '"new"' ? etag : null }, now]]);
    const publication = store.calls.applyFetch[0][1];
    if (publication.notModified) throw new Error("Expected a full board publication");
    expect(publication.jobs).toHaveLength(2);
  });

  it("propagates a failed atomic publication without marking a successful HTTP read as failing", async () => {
    const store = fakeStore();
    store.applyFetch = vi.fn(async () => { throw new Error("write failed"); });
    await expect(syncOneSource(source, store, now, async () => new Response(JSON.stringify(boardPayload), { headers: { etag: '"new"' } })))
      .rejects.toThrow("write failed");
    expect(store.calls.markFetchFailed).toHaveLength(0);
    expect(source.etag).toBe('W/"old"');
  });

  it("reports no persisted count or freshness for a superseded response", async () => {
    const store: CatalogSyncStore = { ...fakeStore(), applyFetch: async () => ({ applied: false, closed: 0, count: 0 }) };
    expect(await syncOneSource(source, store, now, okFetch)).toEqual({ ok: false, closed: 0, count: 0 });
  });

  it.each(["network", "provider", "json", "payload", "stream"])("%s failure changes neither jobs, validator nor successful timestamp", async failure => {
    const store = fakeStore();
    const fetchImpl = async () => {
      if (failure === "network") throw new Error("offline");
      if (failure === "provider") return new Response("error", { status: 503, headers: { etag: '"bad"' } });
      if (failure === "stream") return new Response(new ReadableStream({ start(controller) { controller.error(new Error("stream lost")); } }));
      return new Response(failure === "json" ? "not json" : '{"jobs":[{"id":"bad"}]}', { headers: { etag: '"bad"' } });
    };
    expect(await syncOneSource(source, store, now, fetchImpl)).toEqual({ ok: false, closed: 0, count: 0 });
    expect(store.calls.applyFetch).toHaveLength(0);
    expect(store.calls.markFetchFailed).toHaveLength(1);
    expect(source).toMatchObject({ etag: 'W/"old"', lastCount: 17 });
  });

  it("keeps database job bytes untouched on 304, sights the row, and restores a failing source", async () => {
    const lastFetchedAt = new Date("2026-12-01T00:00:00Z");
    const stored = { ...source, status: "failing", lastFetchedAt, updatedAt: lastFetchedAt };
    // JOBS-full-read: a board that answers 304 is a board read in full recently, so its postings carry the stamp. Without
    // it the read is unconditional by design and a 304 would be the host refusing a request we never conditioned.
    const job = { id: 33, companyId: source.companyId, sourceId: source.id, externalId: "keep", title: "Keep me", lastSeenAt: lastFetchedAt, lastFullReadAt: now, closedAt: null };
    const fixture = createInMemoryDrizzle([[companyJobSources, [stored]], [catalogJobs, [job]]]);
    database.getDb.mockResolvedValue(fixture.db);
    const store = await openStore();
    const rows = await store.loadSources(now);
    expect(rows[0]).toMatchObject({ etag: source.etag, lastCount: 17 });
    const jobsBefore = structuredClone(fixture.rows(catalogJobs));
    await syncOneSource(rows[0], store, now, async () => new Response(null, { status: 304 }));
    // A 304 says the board's list is unchanged, so the posting is still on it: the bytes stay exactly as they
    // were and lastSeenAt moves to this pass. A sighting is not a change, so updatedAt does not move.
    expect(fixture.rows(catalogJobs)).toEqual(jobsBefore.map(row => ({ ...row, lastSeenAt: now })));
    expect(fixture.rows(companyJobSources)[0]).toMatchObject({ status: "verified", lastFetchedAt: now, lastCount: 17, etag: source.etag });
  });

  it("a 304 re-parses stored location labels from rawLocation and keeps count, tag and status", async () => {
    const lastFetchedAt = new Date("2026-12-01T00:00:00Z");
    const stored = { ...source, status: "failing", lastFetchedAt, updatedAt: lastFetchedAt };
    const job = {
      id: 34, companyId: source.companyId, sourceId: source.id, externalId: "heal", title: "Heal me",
      rawLocation: "Remote in the US, Canada", locations: '["in the US, Canada"]', workMode: "remote",
      applyUrl: "https://boards.greenhouse.io/stripe/jobs/34", lastSeenAt: lastFetchedAt, lastFullReadAt: now, closedAt: null, dedupeKey: "old-key",
    };
    const fixture = createInMemoryDrizzle([[companyJobSources, [stored]], [catalogJobs, [job]]]);
    database.getDb.mockResolvedValue(fixture.db);
    const store = await openStore();
    const rows = await store.loadSources(now);
    const fetchImpl = vi.fn(async () => new Response(null, { status: 304 }));
    expect(await syncOneSource(rows[0], store, now, fetchImpl)).toEqual({ ok: true, closed: 0, count: 17 });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fixture.rows(catalogJobs)[0]).toMatchObject({
      locations: '["US","Canada"]', workMode: "remote", closedAt: null,
      dedupeKey: computeJobDedupeKey({ companyId: source.companyId, title: "Heal me", locations: ["US", "Canada"], rawLocation: "Remote in the US, Canada", applyUrl: "https://boards.greenhouse.io/stripe/jobs/34" }),
    });
    expect(fixture.rows(companyJobSources)[0]).toMatchObject({ status: "verified", lastFetchedAt: now, lastCount: 17, etag: source.etag });
  });

  it("a changed board still writes the current parser's location labels", async () => {
    const before = new Date("2026-12-01T00:00:00Z");
    const fixture = createInMemoryDrizzle([[companyJobSources, [{ ...source, createdAt: before, updatedAt: before }]], [catalogJobs, []]]);
    database.getDb.mockResolvedValue(fixture.db);
    const store = await openStore();
    const fetchImpl = async () => new Response(JSON.stringify({ jobs: [{
      id: 1, title: "Field role", location: { name: "Remote in the US, Canada" },
      absolute_url: "https://boards.greenhouse.io/stripe/jobs/1",
    }] }), { headers: { etag: '"next"' } });
    expect(await syncOneSource(source, store, now, fetchImpl)).toEqual({ ok: true, closed: 0, count: 1 });
    expect(fixture.rows(catalogJobs)[0]).toMatchObject({ locations: '["US","Canada"]', workMode: "remote", closedAt: null });
    expect(fixture.rows(companyJobSources)[0]).toMatchObject({ lastCount: 1, lastFetchedAt: now, etag: '"next"' });
  });

  it("a full response without ETag clears the obsolete tag and the next read is unconditional", async () => {
    const before = new Date("2026-12-05T00:00:00Z");
    const fixture = createInMemoryDrizzle([[companyJobSources, [{ ...source, lastFetchedAt: null }]], [catalogJobs, [
      { id: 1, sourceId: source.id, externalId: "1", title: "Previous title", lastSeenAt: before, closedAt: null },
      { id: 3, sourceId: source.id, externalId: "removed", title: "Closed opening", lastSeenAt: before, closedAt: null },
    ]]]);
    database.getDb.mockResolvedValue(fixture.db);
    const store = await openStore();
    expect(await syncOneSource(source, store, now, okFetch)).toEqual({ ok: true, closed: 1, count: 2 });
    expect(fixture.rows(catalogJobs).find(job => job.externalId === "1")).toMatchObject({ title: "Software Engineer", lastSeenAt: now, closedAt: null });
    expect(fixture.rows(catalogJobs).find(job => job.externalId === "2")).toMatchObject({ title: "Product Manager", lastSeenAt: now });
    expect(fixture.rows(catalogJobs).find(job => job.externalId === "removed")).toMatchObject({ lastSeenAt: before, closedAt: now });
    const rows = await store.loadSources(new Date(now.getTime() + 3_600_000));
    expect(rows[0]).toMatchObject({ etag: null, lastCount: 2 });
    const fetchImpl = vi.fn(okFetch);
    await syncOneSource(rows[0], store, now, fetchImpl);
    expect(fetchImpl).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ headers: { accept: "application/json", "user-agent": expect.any(String) } }));
  });
});

describe("catalog refresh at index scale (SEARCH-jobs-index)", () => {
  const T = new Date("2026-12-02T12:00:00.000Z");
  const HOUR = 3_600_000;
  const capture = () => {
    const urls: string[] = [];
    const fetchImpl = async (url: string | URL | Request) => { urls.push(String(url)); return new Response(JSON.stringify([]), { status: 200 }); };
    return { urls, fetchImpl };
  };

  it("reads a Lever board proven on jobs.eu.lever.co from the EU API, and an Ashby board from Ashby's", async () => {
    const eu = capture();
    const lever: CatalogSourceRow = { id: 11, companyId: 5, provider: "lever", boardToken: "acme", status: "verified", evidenceUrl: "https://jobs.eu.lever.co/acme#skipwait-jobs-index-proof-v1" };
    await expect(syncOneSource(lever, fakeStore(), T, eu.fetchImpl as never)).resolves.toMatchObject({ ok: true });
    expect(eu.urls).toEqual(["https://api.eu.lever.co/v0/postings/acme?mode=json"]);

    const ashby = capture();
    const ashbyFetch = async (url: string | URL | Request) => { ashby.urls.push(String(url)); return new Response(JSON.stringify({ jobs: [] }), { status: 200 }); };
    const board: CatalogSourceRow = { id: 12, companyId: 6, provider: "ashby", boardToken: "notion", status: "verified", evidenceUrl: "https://jobs.ashbyhq.com/notion#skipwait-jobs-index-proof-v1" };
    await expect(syncOneSource(board, fakeStore(), T, ashbyFetch as never)).resolves.toMatchObject({ ok: true });
    expect(ashby.urls).toEqual(["https://api.ashbyhq.com/posting-api/job-board/notion"]);
  });

  it("starts no board after the run's budget; the rest wait for the next hour", async () => {
    let now = 0;
    const failedIds: number[] = [];
    // Malformed tokens fail before any request, so no network is touched.
    const rows: CatalogSourceRow[] = [1, 2, 3].map(id => ({ id, companyId: id, provider: "greenhouse", boardToken: "not a token", status: "verified" }));
    const store: CatalogSyncStore = { ...fakeStore(), async loadSources() { return rows; }, async markFetchFailed(source) { failedIds.push(source.id); now += 600; } };
    const out = await createSync(store, () => true, { budgetMs: 1_000, clock: () => now })({ nowMs: T.getTime(), windowKey: "2026-12-02T12:00Z" });
    expect(out).toEqual({ processed: 2, failed: 2, notes: ["publish: 2 read, 0 published, 0 unchanged (304), 0 superseded, 2 failed, 0 closed"] });
    expect(failedIds).toEqual([1, 2]);
  });

  it("loads every verified board read an hour ago (D-452 (8)), never-fetched first then oldest, and a failure waits 20 hours", async () => {
    const source = (id: number, status: string, lastFetchedAgo: number | null, updatedAgo = 48 * HOUR): Row => ({
      id, companyId: id, provider: "greenhouse", boardToken: `board-${id}`, evidenceUrl: `https://job-boards.greenhouse.io/board-${id}`, status,
      lastFetchedAt: lastFetchedAgo === null ? null : new Date(T.getTime() - lastFetchedAgo), lastCount: null, verifiedAt: T,
      createdAt: T, updatedAt: new Date(T.getTime() - updatedAgo),
    });
    const fixture = createInMemoryDrizzle([[companyJobSources, [
      source(1, "verified", 30 * HOUR), source(2, "verified", 2 * HOUR), source(3, "verified", null, 0),
      source(4, "failing", 40 * HOUR, 2 * HOUR), source(5, "failing", 40 * HOUR, 30 * HOUR), source(6, "unverified", null), source(7, "verified", 21 * HOUR),
      source(8, "verified", 55 * 60_000), source(9, "verified", 10 * 60_000),
    ]]]);
    database.getDb.mockResolvedValue(fixture.db);
    const store = await openStore();
    const due = await store.loadSources(T);
    // Board 9 was read 10 minutes ago and waits for the next hour; board 4 failed 2 hours ago and waits 20.
    expect(due.map(row => row.id)).toEqual([3, 5, 1, 7, 2, 8]);
    expect(JOB_CATALOG_REFRESH_MS).toBeLessThan(HOUR);
    expect(due[0]).toMatchObject({ evidenceUrl: "https://job-boards.greenhouse.io/board-3" });
    expect(due[0]).not.toHaveProperty("updatedAt");

    await store.markFetchFailed(due[0], T);
    await store.markFetchFailed({ id: 6, companyId: 6, provider: "greenhouse", boardToken: "board-6", status: "unverified" }, T);
    const rows = fixture.rows(companyJobSources);
    expect(rows.find(row => row.id === 3)).toMatchObject({ status: "failing", updatedAt: T });
    expect(rows.find(row => row.id === 6)).toMatchObject({ status: "unverified" });
    expect((await store.loadSources(new Date(T.getTime() + HOUR))).map(row => row.id)).not.toContain(3);
    expect((await store.loadSources(new Date(T.getTime() + JOB_CATALOG_FAILING_RETRY_MS - 1))).map(row => row.id)).not.toContain(3);
    expect((await store.loadSources(new Date(T.getTime() + JOB_CATALOG_FAILING_RETRY_MS + 1))).map(row => row.id)).toContain(3);
  });

  it("orders never-fetched boards before the longest-unfetched", () => {
    const at = (iso: string) => new Date(iso);
    expect(dueOldestFirst([{ id: 2, lastFetchedAt: at("2026-12-01T00:00:00Z") }, { id: 3, lastFetchedAt: null }, { id: 1, lastFetchedAt: at("2026-11-30T00:00:00Z") }]).map(row => row.id)).toEqual([3, 1, 2]);
  });
});

describe("a failed read and the last good list (JOBS-catalog-sync-scale, D-503 (5))", () => {
  const now = new Date("2026-12-10T12:00:00Z");
  const readAnHourAgo = { ...verified, etag: 'W/"old"', lastCount: 17, lastFetchedAt: new Date(now.getTime() - 3_600_000) };
  const answer = (status: number) => async () => new Response("no", { status });

  it("names what each failure says about the board", () => {
    expect(catalogFailureKind({ ok: false, reason: "http_error", status: 429 })).toBe("throttled");
    expect(catalogFailureKind({ ok: false, reason: "http_error", status: 403 })).toBe("refused");
    for (const status of [500, 502, 503, 504, 408]) expect(catalogFailureKind({ ok: false, reason: "http_error", status })).toBe("passing");
    for (const reason of ["network_error", "invalid_json", "invalid_payload"] as const) expect(catalogFailureKind({ ok: false, reason })).toBe("passing");
    for (const status of [404, 410, 400, 401]) expect(catalogFailureKind({ ok: false, reason: "http_error", status })).toBe("lasting");
    for (const reason of ["redirect_refused", "over_cap", "refused_host", "unsafe_destination", "invalid_input"] as const) expect(catalogFailureKind({ ok: false, reason })).toBe("lasting");
  });

  it.each([503, 500])("a %s within a day of the last good read keeps the board's list (no failing mark, no publication) and is read again next hour; BUG-7814 notes only the attempt", async status => {
    const store = fakeStore();
    expect(await syncOneSource(readAnHourAgo, store, now, answer(status))).toEqual({ ok: false, closed: 0, count: 0 });
    expect(store.calls.markFetchFailed).toHaveLength(0);
    expect(store.calls.applyFetch).toHaveLength(0);
  });

  it("a network failure within a day of the last good read keeps the list: no failing mark", async () => {
    const store = fakeStore();
    expect(await syncOneSource(readAnHourAgo, store, now, async () => { throw new Error("offline"); })).toEqual({ ok: false, closed: 0, count: 0 });
    expect(store.calls.markFetchFailed).toHaveLength(0);
  });

  it("the same failure a day after the last good read marks the source failing", async () => {
    const store = fakeStore();
    const stale = { ...readAnHourAgo, lastFetchedAt: new Date(now.getTime() - JOB_CATALOG_FAILING_GRACE_MS) };
    await syncOneSource(stale, store, now, answer(503));
    expect(store.calls.markFetchFailed).toHaveLength(1);
    const fresh = fakeStore();
    await syncOneSource({ ...stale, lastFetchedAt: new Date(now.getTime() - JOB_CATALOG_FAILING_GRACE_MS + 1) }, fresh, now, answer(503));
    expect(fresh.calls.markFetchFailed).toHaveLength(0);
  });

  it.each([404, 410])("a board that answers %s is gone: the source is marked failing at once", async status => {
    const store = fakeStore();
    await syncOneSource(readAnHourAgo, store, now, answer(status));
    expect(store.calls.markFetchFailed).toHaveLength(1);
  });

  it("a board never read, or a source already failing or unverified, gets no grace", async () => {
    for (const row of [{ ...readAnHourAgo, lastFetchedAt: null }, { ...readAnHourAgo, status: "failing" as const }, { ...readAnHourAgo, status: "unverified" as const }]) {
      const store = fakeStore();
      await syncOneSource(row, store, now, answer(503));
      expect(store.calls.markFetchFailed).toHaveLength(1);
    }
  });

  it.each([[429, "throttled"], [403, "refused"]] as const)("a %s is the host's answer to us: nothing is written and the outcome says %s", async (status, held) => {
    const store = fakeStore();
    expect(await syncOneSource({ ...readAnHourAgo, lastFetchedAt: null }, store, now, answer(status))).toEqual({ ok: false, closed: 0, count: 0, held });
    expect(store.calls.markFetchFailed).toHaveLength(0);
    expect(store.calls.applyFetch).toHaveLength(0);
  });
});

describe("one lane a provider (JOBS-catalog-sync-scale, D-452 (4))", () => {
  const T = new Date("2026-12-10T12:00:00.000Z");
  const row = (id: number, provider: string): CatalogSourceRow => ({ id, companyId: id, provider, boardToken: `board-${id}`, status: "verified", lastFetchedAt: new Date(T.getTime() - 3_600_000), lastCount: 1 });
  const notModified = (source: CatalogSourceRow): CatalogBoardRead => ({ expected: source, result: { ok: true, notModified: true, bytes: 0, etag: '"same"' } });
  const failedWith = (source: CatalogSourceRow, status: number): CatalogBoardRead => ({ expected: source, result: { ok: false, reason: "http_error", status } });
  const storeOf = (rows: CatalogSourceRow[]) => {
    const applied: number[] = [];
    const marked: number[] = [];
    const store: CatalogSyncStore = {
      async loadSources() { return rows; },
      async applyFetch(expected) { applied.push(expected.id); return { applied: true, closed: 0, count: expected.lastCount ?? 0 }; },
      async markFetchFailed(source) { marked.push(source.id); },
    };
    return { store, applied, marked };
  };
  const context = { nowMs: T.getTime(), windowKey: "2026-12-10T12:00Z" };

  it("reads different providers at the same time and never one provider twice at once", async () => {
    const rows = [row(1, "greenhouse"), row(2, "ashby"), row(3, "greenhouse"), row(4, "lever"), row(5, "ashby"), row(6, "greenhouse")];
    const inFlight = new Map<string, number>();
    let overlapAcrossProviders = false;
    const order: number[] = [];
    const read = async (source: CatalogSourceRow) => {
      expect(inFlight.get(source.provider) ?? 0).toBe(0);
      inFlight.set(source.provider, 1);
      if (Array.from(inFlight.values()).filter(count => count > 0).length > 1) overlapAcrossProviders = true;
      await new Promise(resolve => setTimeout(resolve, 5));
      inFlight.set(source.provider, 0);
      order.push(source.id);
      return notModified(source);
    };
    const { store, applied } = storeOf(rows);
    const out = await createSync(store, () => true, { read, gapMs: 0 })(context);
    expect(out).toEqual({ processed: 6, failed: 0, notes: ["publish: 6 read, 0 published, 6 unchanged (304), 0 superseded, 0 failed, 0 closed"] });
    expect(overlapAcrossProviders).toBe(true);
    // Due order is kept inside each provider.
    expect(order.filter(id => [1, 3, 6].includes(id))).toEqual([1, 3, 6]);
    expect(order.filter(id => [2, 5].includes(id))).toEqual([2, 5]);
    expect([...applied].sort()).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it("JOBS-per-org-cadence: a per-org board held back by its six-hour interval is reported, never counted as read", async () => {
    const heldAt = new Date(T.getTime() - 2 * 3_600_000);
    const held = { provider: "careers_page", boardToken: "jobs.deel.com", lastFetchedAt: heldAt, nextDueAt: new Date(heldAt.getTime() + 6 * 3_600_000) };
    const { store, applied } = storeOf([row(1, "greenhouse")]);
    const out = await createSync({ ...store, async heldForCadence() { return [held]; } }, () => true,
      { read: async source => notModified(source), gapMs: 0 })(context);
    // The board it did read is processed; the one it did not read is named, and says when it is next due.
    expect(out.processed).toBe(1);
    expect(applied).toEqual([1]);
    expect(out.notes).toEqual([
      `per-org cadence: 1 board not read this sweep (careers_page jobs.deel.com, last read ${heldAt.toISOString()}, due ${held.nextDueAt.toISOString()})`,
      "publish: 1 read, 0 published, 1 unchanged (304), 0 superseded, 0 failed, 0 closed",
    ]);
  });

  // JOBS-refusal-record (31 Dec 2026): a 429 used to end the whole provider lane, so every board behind the throttled
  // one was never read that hour. That is what starved Intuit's radancy board for 21h48m while 753 other boards were
  // written: one host answering 429 stopped its whole lane. The throttle now backs off that host alone.
  it("a 429 backs off that host only, marks nothing, and leaves the rest of the lane and the other providers running", async () => {
    const rows = [row(1, "greenhouse"), row(2, "greenhouse"), row(3, "greenhouse"), row(4, "ashby"), row(5, "ashby")];
    const asked: number[] = [];
    const read = async (source: CatalogSourceRow) => { asked.push(source.id); return source.id === 2 ? failedWith(source, 429) : notModified(source); };
    const { store, applied, marked } = storeOf(rows);
    const out = await createSync(store, () => true, { read, gapMs: 0 })(context);
    // Before: expect(asked).not.toContain(3) and applied [1, 4, 5] - the lane stopped at board 2.
    // After: board 3 sits behind a throttled host on a different host and is still read.
    // Lanes run in parallel, so the order across providers is not fixed; what matters is that board 3 was asked.
    expect([...asked].sort()).toEqual([1, 2, 3, 4, 5]);
    expect([...applied].sort()).toEqual([1, 3, 4, 5]);
    expect(marked).toEqual([]);
    expect(out).toEqual({ processed: 5, failed: 0, itemFailures: 1, notes: ["publish: 5 read, 0 published, 4 unchanged (304), 0 superseded, 1 failed, 0 closed"] });
  });

  // The assertion that would have caught the Intuit row: a throttled board must not stop the next one, and the attempt
  // must be recorded on the row that was turned away.
  it("reads the board behind a throttled one and records the attempt on the throttled row", async () => {
    const rows = [row(1, "greenhouse"), row(2, "greenhouse")];
    const { store, applied } = storeOf(rows);
    const noted: Array<Parameters<NonNullable<CatalogSyncStore["noteFetchFailure"]>>> = [];
    const out = await createSync({ ...store, async noteFetchFailure(...args: Parameters<NonNullable<CatalogSyncStore["noteFetchFailure"]>>) { noted.push(args); } }, () => true,
      { read: async source => (source.id === 1 ? failedWith(source, 429) : notModified(source)), gapMs: 0 })(context);
    expect(applied).toEqual([2]);
    expect(noted).toHaveLength(1);
    expect(noted[0][0].id).toBe(1);
    expect(noted[0][1]).toContain("throttled");
    expect(out.failed).toBe(0);
    expect(out.itemFailures).toBe(1);
  });

  // P0-catalog-sync-overdue (docs/plans/JOBS-engine.md §3.4): since the jobs-index release the hourly refresh reads
  // hundreds of boards, so one bad board in a run is near certain. Each board's failure is kept on its own source
  // row; the run fails only when the run itself breaks.
  it("P0: 50 boards, one 404 and one 429, is a succeeded run with both counted", async () => {
    const providers = ["greenhouse", "ashby", "lever"];
    const rows = Array.from({ length: 50 }, (_, i) => row(i + 1, providers[i % 3]));
    // Board 7 (greenhouse) answers 404; board 50 (ashby, the last in its lane) answers 429.
    const read = async (source: CatalogSourceRow) => (source.id === 7 ? failedWith(source, 404) : source.id === 50 ? failedWith(source, 429) : notModified(source));
    const { store, applied } = storeOf(rows);
    const out = await createSync(store, () => true, { read, gapMs: 0 })(context);
    expect(out).toMatchObject({ processed: 50, failed: 0, itemFailures: 2 });
    expect(applied).toHaveLength(48);
  });

  it("P0 control: when every board read fails, the run fails", async () => {
    const rows = [row(1, "greenhouse"), row(2, "ashby"), row(3, "lever")];
    const read = async (source: CatalogSourceRow) => failedWith(source, 503);
    const { store } = storeOf(rows);
    const out = await createSync(store, () => true, { read, gapMs: 0 })(context);
    expect(out).toMatchObject({ processed: 3, failed: 3 });
    expect(out.itemFailures ?? 0).toBe(0);
  });

  it("P0 control: when every provider refuses, the run fails", async () => {
    const rows = [row(1, "greenhouse"), row(2, "greenhouse"), row(3, "ashby")];
    const read = async (source: CatalogSourceRow) => failedWith(source, 429);
    const { store } = storeOf(rows);
    const out = await createSync(store, () => true, { read, gapMs: 0 })(context);
    // Before: { processed: 2, failed: 2 } - the lane stopped at the first 429, so the third board was never asked.
    // After: every board is asked (a throttle backs off one host, not the lane), so all three are counted and the run
    // still fails, which is the property this control exists to protect.
    expect(out).toMatchObject({ processed: 3, failed: 3 });
  });

  it("P0 control: a store that throws on loadSources still fails the run", async () => {
    const store: CatalogSyncStore = { ...storeOf([]).store, async loadSources() { throw new Error("database unavailable"); } };
    await expect(createSync(store, () => true, { gapMs: 0 })(context)).rejects.toThrow("database unavailable");
  });

  // JOBS-refusal-record (31 Dec 2026): a 403 is one board's HTTP answer, so it is host-scoped like a 429. Radancy is a
  // per-org provider: two of its boards refusing us is two employers' sites refusing, not radancy turning us away, and
  // stopping the lane on that starves every employer behind them. Only refusals from three distinct hosts in a row - an
  // auth wall or a revoked key, which answer the same way whatever host they sit on - stop the lane.
  it("a refused board is skipped; the lane stops only when three distinct hosts refuse in a row", async () => {
    const rows = [row(1, "greenhouse"), row(2, "greenhouse"), row(3, "greenhouse"), row(4, "greenhouse"), row(5, "greenhouse")];
    const single = storeOf(rows);
    const first = await createSync(single.store, () => true, { gapMs: 0, read: async source => (source.id === 2 ? failedWith(source, 403) : notModified(source)) })(context);
    expect(single.applied).toEqual([1, 3, 4, 5]);
    expect(single.marked).toEqual([]);
    expect(first).toEqual({ processed: 5, failed: 0, itemFailures: 1, notes: ["publish: 5 read, 0 published, 4 unchanged (304), 0 superseded, 1 failed, 0 closed"] });

    // Before: two 403s ended the lane (asked [1,2,3], applied [1]). After: they back off their own hosts and the lane
    // carries on, because each of those hosts is a different employer.
    const double = storeOf(rows);
    const asked: number[] = [];
    await createSync(double.store, () => true, { gapMs: 0, read: async source => { asked.push(source.id); return source.id === 2 || source.id === 3 ? failedWith(source, 403) : notModified(source); } })(context);
    expect(asked).toEqual([1, 2, 3, 4, 5]);
    expect(double.applied).toEqual([1, 4, 5]);
    expect(double.marked).toEqual([]);

    // Three distinct hosts refusing in a row is the provider-wide signal: the lane stops and the boards behind it stay
    // due, which is what the run's notes report.
    const triple = storeOf(rows);
    const askedTriple: number[] = [];
    const out = await createSync(triple.store, () => true, { gapMs: 0, read: async source => { askedTriple.push(source.id); return source.id >= 2 && source.id <= 4 ? failedWith(source, 403) : notModified(source); } })(context);
    expect(askedTriple).toEqual([1, 2, 3, 4]);
    expect(triple.applied).toEqual([1]);
    expect(out.notes?.join(" ")).toContain("lane stopped at greenhouse board-4");
  });

  it("holds at most the writer limit of publications open, while the lane's next read is already in flight", async () => {
    const rows = Array.from({ length: 12 }, (_, index) => row(index + 1, index % 2 ? "greenhouse" : "ashby"));
    let open = 0;
    let most = 0;
    const store: CatalogSyncStore = {
      async loadSources() { return rows; },
      async applyFetch(expected) {
        open += 1; most = Math.max(most, open);
        await new Promise(resolve => setTimeout(resolve, 20));
        open -= 1;
        return { applied: true, closed: 0, count: expected.lastCount ?? 0 };
      },
      async markFetchFailed() { /* unused */ },
    };
    const out = await createSync(store, () => true, { gapMs: 0, read: async source => notModified(source) })(context);
    expect(out).toEqual({ processed: 12, failed: 0, notes: ["publish: 12 read, 0 published, 12 unchanged (304), 0 superseded, 0 failed, 0 closed"] });
    expect(most).toBeGreaterThan(1);
    expect(most).toBeLessThanOrEqual(JOB_CATALOG_SYNC_WRITERS);
  });

  it("keeps a gap between two requests to one provider", async () => {
    const rows = [row(1, "greenhouse"), row(2, "greenhouse"), row(3, "greenhouse")];
    const waits: number[] = [];
    const { store } = storeOf(rows);
    await createSync(store, () => true, { gapMs: 250, sleep: async ms => { waits.push(ms); }, read: async source => notModified(source) })(context);
    expect(waits).toHaveLength(2);
    for (const wait of waits) { expect(wait).toBeGreaterThan(200); expect(wait).toBeLessThanOrEqual(250); }
  });

  it("a publication that throws is counted and reported, and the run goes on", async () => {
    const rows = [row(1, "greenhouse"), row(2, "greenhouse")];
    const store: CatalogSyncStore = {
      async loadSources() { return rows; },
      async applyFetch(expected) { if (expected.id === 1) throw new Error("write failed"); return { applied: true, closed: 0, count: 1 }; },
      async markFetchFailed() { /* unused */ },
    };
    const out = await createSync(store, () => true, { gapMs: 0, read: async source => notModified(source) })(context);
    expect(out.processed).toBe(2);
    // P0-catalog-sync-overdue: one board's failed write is that board's failure (captured, counted), not the run's.
    expect(out.failed).toBe(0);
    expect(out.itemFailures).toBe(1);
    expect(out.firstError).toBeInstanceOf(Error);
  });

  it("publishes a read through the same rule as a whole sync", async () => {
    const store = fakeStore();
    const source = row(9, "greenhouse");
    expect(await publishOneRead(notModified(source), store, T)).toEqual({ ok: true, closed: 0, count: 1 });
    expect(store.calls.applyFetch).toEqual([[source, { notModified: true }, T]]);
  });
});

// JOBS-empty-vs-total (owner, 30 Dec 2026): a read that parsed nothing while the board itself reports postings has
// failed to read a board, not found an empty one. Published as a whole read it would close every posting that board
// had, because planCatalogPublication closes everything a whole read does not return. Intuit's radancy board emptied
// this way. A board that genuinely reports zero postings must still be allowed to go to zero.
describe("an empty parse against a board that reports postings", () => {
  const T = new Date("2026-12-10T12:00:00.000Z");
  const source = { ...verified, lastCount: 3 };

  it("refuses the empty list, records why, and closes nothing", async () => {
    const store = fakeStore();
    const read: CatalogBoardRead = { expected: source, result: { ok: true, notModified: false, jobs: [], bytes: 0, etag: null, whole: false, total: 585 } };
    expect(await publishOneRead(read, store, T)).toEqual({ ok: false, closed: 0, count: 0 });
    expect(store.calls.applyFetch).toHaveLength(0);
    expect(store.calls.markFetchFailed).toHaveLength(1);
    expect(String(store.calls.markFetchFailed[0][2])).toContain("585");
  });

  it("still lets a board that reports no postings go to zero", async () => {
    const store = fakeStore();
    const read: CatalogBoardRead = { expected: source, result: { ok: true, notModified: false, jobs: [], bytes: 0, etag: null, total: 0 } };
    expect(await publishOneRead(read, store, T)).toEqual({ ok: true, closed: 2, count: 0 });
    expect(store.calls.applyFetch).toHaveLength(1);
  });

  it("leaves a reader that reports no total exactly as it was", async () => {
    const store = fakeStore();
    const read: CatalogBoardRead = { expected: source, result: { ok: true, notModified: false, jobs: [], bytes: 0, etag: null } };
    expect(await publishOneRead(read, store, T)).toEqual({ ok: true, closed: 2, count: 0 });
    expect(store.calls.applyFetch).toHaveLength(1);
  });
});

// P0-catalog-field-clamp (JOBS-engine §3.5, D-503): a provider field longer than its catalogJobs column made MySQL
// refuse the whole publication (ER_DATA_TOO_LONG), so the board failed every hour and search hid it. The Databricks
// board carried locations of 349, 415 and 381 characters against VARCHAR(300). Title (300), location (300) and
// department (200) are fitted where provider rows become catalog rows; the id (190) and the link (2048) are never cut.
describe("provider text longer than its catalog column (P0-catalog-field-clamp)", () => {
  const T = new Date("2026-12-10T12:00:00.000Z");
  /** Characters as MySQL counts them in a VARCHAR: code points, not UTF-16 units. */
  const points = (text: string) => Array.from(text).length;
  /** Whole words, exactly `length` characters. */
  const wordsOf = (length: number, word: string) => {
    let text = word;
    while (text.length + 1 + word.length <= length) text += ` ${word}`;
    return text.padEnd(length, "s");
  };
  /** Distinct fictional places, joined the way a multi-office posting lists them, exactly `length` characters. */
  const placesOf = (length: number) => {
    const places: string[] = [];
    let text = "";
    for (let i = 1; ; i += 1) {
      const next = `Fictional Harbor ${i}`;
      const joined = text ? `${text}; ${next}` : next;
      if (joined.length > length) break;
      places.push(next);
      text = joined;
    }
    const pad = "a".repeat(length - text.length);
    places[places.length - 1] += pad;
    return { text: text + pad, places };
  };
  // One character outside the Basic Multilingual Plane: two UTF-16 units. Built from its code point and compared as
  // a boolean below, so a failing run never prints half of it (CI's log encoder refuses a lone surrogate).
  const ASTRAL = String.fromCodePoint(0x1f9ea);
  const title = wordsOf(350, "Engineer");
  const department = wordsOf(250, "Platform");
  const location = placesOf(400);
  const short: NormalizedCatalogJob = {
    externalId: "31", title: "Software Engineer", rawLocation: "Bengaluru", locations: ["Bengaluru"], workMode: "onsite",
    department: "Engineering", applyUrl: "https://careers.example.test/jobs/31", snippet: "Build things.", publishedAt: null,
  };
  /** Fitted: it fits its column, says it was cut, and ends on the last whole word that leaves room for the ellipsis. */
  const expectFitted = (original: string, fitted: string | null, limit: number) => {
    const value = fitted ?? "";
    expect(points(value)).toBeLessThanOrEqual(limit);
    expect(value.endsWith("…")).toBe(true);
    const kept = value.slice(0, -1);
    expect(original.startsWith(kept)).toBe(true);
    expect(kept).toBe(kept.trimEnd());
    const rest = original.slice(kept.length);
    const gap = /^[\s,;:/|]+/.exec(rest)?.[0];
    expect(gap, "the cut falls on a word boundary").toBeTruthy();
    const nextWord = rest.slice((gap ?? "").length).split(/\s/)[0];
    expect(points(`${kept}${gap}${nextWord}…`), "the next whole word would not have fitted").toBeGreaterThan(limit);
  };

  it("builds the fixtures the packet names: a 350-character title, a 400-character location and a 250-character department", () => {
    expect([points(title), points(location.text), points(department)]).toEqual([350, 400, 250]);
    expect(location.places.length).toBeGreaterThan(15);
    expect(parseGreenhouseLocation(location.text).locations).toEqual(location.places);
  });

  it("fits a long title, location and department, and keeps the places, level and function read from the full text", () => {
    const job = { ...short, title, rawLocation: location.text, locations: parseGreenhouseLocation(location.text).locations, department };
    const row = toUpsert(verified, job);
    expectFitted(title, row.title, 300);
    expectFitted(location.text, row.rawLocation, 300);
    expectFitted(department, row.department, 200);
    // Filters keep every place: the list was parsed before the cut.
    expect(row.locations).toEqual(location.places);
    expect(row.workMode).toBe("onsite");
    expect(row.level).toBe(assignJobLevel({ title, description: "Build things.", url: short.applyUrl }).level);
    expect(row.jobFunction).toBe(classifyJobFunction(`${title} ${department}`));
    expect(row).toMatchObject({ externalId: "31", applyUrl: short.applyUrl, snippet: "Build things." });
  });

  it("FIRSTVISIT-location-facets: drops placeholder places like LOCATION, keeping real ones and the raw text as sent", () => {
    const row = toUpsert(verified, { ...short, rawLocation: "LOCATION", locations: ["LOCATION", "Dublin, IE", "TBD", " n/a "] });
    expect(row.locations).toEqual(["Dublin, IE"]);
    expect(row.rawLocation).toBe("LOCATION");
    expect(toUpsert(verified, { ...short, locations: ["Location"] }).locations).toEqual([]);
    expect(toUpsert(verified, { ...short, locations: ["Remote", "Locations Hub"] }).locations).toEqual(["Remote", "Locations Hub"]);
  });

  it("leaves text that fits exactly as the provider sent it, counted in characters, not UTF-16 units", () => {
    const atTheLimit = wordsOf(300, "Engineer");
    for (const text of ["Software Engineer", atTheLimit]) expect(toUpsert(verified, { ...short, title: text }).title).toBe(text);
    const astral = ASTRAL.repeat(300); // 300 characters, 600 UTF-16 units: it fits VARCHAR(300)
    expect(astral.length).toBe(600);
    expect(toUpsert(verified, { ...short, title: astral }).title === astral, "300 astral characters are left as sent").toBe(true);
    expect(toUpsert(verified, { ...short, rawLocation: wordsOf(300, "Harbor"), department: wordsOf(200, "Platform") }))
      .toMatchObject({ rawLocation: wordsOf(300, "Harbor"), department: wordsOf(200, "Platform") });
    expect(toUpsert(verified, { ...short, rawLocation: null, department: null })).toMatchObject({ rawLocation: null, department: null });
  });

  it("D-761: clamps a job's places to the 20-location contract maximum and keys dedupe on the clamped list", () => {
    const places = Array.from({ length: 23 }, (_, index) => `Place ${index + 1}`);
    const row = toUpsert(verified, { ...short, locations: places });
    expect(row.locations).toEqual(places.slice(0, 20));
    expect(row.dedupeKey).toBe(computeJobDedupeKey({
      companyId: verified.companyId, title: row.title, locations: places.slice(0, 20), rawLocation: row.rawLocation, applyUrl: row.applyUrl,
    }));
  });

  it("never cuts inside a surrogate pair, and cuts an unbroken run at the limit", () => {
    const fitted = toUpsert(verified, { ...short, title: ASTRAL.repeat(301) }).title;
    expect(fitted === `${ASTRAL.repeat(299)}…`, "301 astral characters become 299 and an ellipsis").toBe(true);
    expect(points(fitted)).toBe(300);
    expect(fitted.isWellFormed()).toBe(true);
    expect(toUpsert(verified, { ...short, department: "x".repeat(400) }).department).toBe(`${"x".repeat(199)}…`);
    // One character over: the cut text still fits, with its ellipsis.
    expect(points(toUpsert(verified, { ...short, rawLocation: wordsOf(301, "Harbor") }).rawLocation ?? "")).toBeLessThanOrEqual(300);
  });

  it.each([
    ["greenhouse", () => ({ jobs: [{ id: 31, title, absolute_url: "https://careers.example.test/jobs/31", location: { name: location.text }, departments: [{ name: department }] }] })],
    ["ashby", () => ({ jobs: [{ id: "a-31", title, jobUrl: "https://careers.example.test/jobs/a-31", location: location.text, department }] })],
    ["lever", () => [{ id: "l-31", text: title, hostedUrl: "https://careers.example.test/jobs/l-31", categories: { location: location.text, department } }]],
  ] as const)("a %s board's long fields reach the store fitted", async (provider, payload) => {
    const store = fakeStore();
    const source: CatalogSourceRow = { ...verified, provider, boardToken: "fictional" };
    const outcome = await syncOneSource(source, store, T, (async () => new Response(JSON.stringify(payload()), { status: 200 })) as never);
    expect(outcome).toMatchObject({ ok: true, count: 1 });
    const [, publication] = store.calls.applyFetch[0];
    if (publication.notModified) throw new Error("Expected a full board publication");
    const [row] = publication.jobs;
    expectFitted(title, row.title, 300);
    expectFitted(location.text, row.rawLocation, 300);
    expectFitted(department, row.department, 200);
    expect(row.locations).toEqual(location.places);
  });

  it("never cuts an id or a link: a posting over either column is left out and counted, and the rest of the board publishes", async () => {
    const linkOf = (length: number) => `https://careers.example.test/${"p".repeat(length - "https://careers.example.test/".length)}`;
    const payload = { jobs: [
      { id: "a".repeat(191), title: "Role whose id is one character over", jobUrl: "https://careers.example.test/jobs/1" },
      { id: "a-2", title: "Role whose link is one character over", jobUrl: linkOf(2049) },
      { id: "b".repeat(190), title: "Role at both limits", jobUrl: linkOf(2048) },
      { id: "a-4", title: "Ordinary role", jobUrl: "https://careers.example.test/jobs/4" },
    ] };
    const store = fakeStore();
    const source: CatalogSourceRow = { ...verified, provider: "ashby", boardToken: "fictional" };
    const outcome = await syncOneSource(source, store, T, (async () => new Response(JSON.stringify(payload), { status: 200 })) as never);
    const [, publication] = store.calls.applyFetch[0];
    if (publication.notModified) throw new Error("Expected a full board publication");
    expect(publication.jobs.map(job => job.externalId)).toEqual(["b".repeat(190), "a-4"]);
    expect(publication.jobs[0].applyUrl).toBe(linkOf(2048));
    expect(outcome).toEqual({ ok: true, closed: 2, count: 2, skipped: 2 });
  });

  it("a run counts each left-out posting as an item failure of its board and still succeeds", async () => {
    const boards: CatalogSourceRow[] = [
      { id: 1, companyId: 1, provider: "ashby", boardToken: "board-1", status: "verified", lastFetchedAt: new Date(T.getTime() - 3_600_000), lastCount: 3 },
      { id: 2, companyId: 2, provider: "greenhouse", boardToken: "board-2", status: "verified", lastFetchedAt: new Date(T.getTime() - 3_600_000), lastCount: 1 },
    ];
    const posting = (externalId: string): NormalizedCatalogJob => ({ ...short, externalId, applyUrl: `https://careers.example.test/jobs/${externalId.slice(0, 20)}` });
    const read = async (source: CatalogSourceRow): Promise<CatalogBoardRead> => (source.id === 1
      ? { expected: source, result: { ok: true, notModified: false, bytes: 1, etag: null, jobs: [posting("a".repeat(191)), posting("ok-1"), posting("ok-2")] } }
      : { expected: source, result: { ok: true, notModified: true, bytes: 0, etag: '"same"' } });
    const published: string[][] = [];
    const store: CatalogSyncStore = {
      async loadSources() { return boards; },
      async applyFetch(expected, publication) {
        if (!publication.notModified) published.push(publication.jobs.map(job => job.externalId));
        return { applied: true, closed: 0, count: publication.notModified ? expected.lastCount ?? 0 : publication.jobs.length };
      },
      async markFetchFailed() { /* unused */ },
    };
    const out = await createSync(store, () => true, { read, gapMs: 0 })({ nowMs: T.getTime(), windowKey: "2026-12-10T12:00Z" });
    expect(published).toEqual([["ok-1", "ok-2"]]);
    // The board published, so the run succeeds; the posting it could not store shows on the admin job row.
    expect(out).toMatchObject({ processed: 2, failed: 0, itemFailures: 1 });
  });
});

describe("JOBS-search-scale: upsert carries structured fields and the dedupe key (section 4.4)", () => {
  const readerJob: NormalizedCatalogJob = {
    externalId: "31", title: "Software Engineer", rawLocation: "Bengaluru", locations: ["Bengaluru, India"], workMode: "onsite",
    department: "Engineering", applyUrl: "https://careers.example.test/jobs/31", snippet: "Build things.", publishedAt: null,
    employmentType: "full_time", salaryMin: 100, salaryMax: 200, salaryCurrency: "USD", salaryPeriod: "year",
  };
  it("computes the dedupe key from company, normalized title, first location and canonical apply host/path", () => {
    const row = toUpsert(verified, readerJob);
    expect(row.dedupeKey).toMatch(/^[a-f0-9]{64}$/);
    expect(row).toMatchObject({ employmentType: "full_time", salaryMin: 100, salaryMax: 200, salaryCurrency: "USD", salaryPeriod: "year" });
    expect(toUpsert(verified, { ...readerJob, title: "  SOFTWARE engineer ", applyUrl: "https://www.careers.example.test/jobs/31/?utm=1" }).dedupeKey).toBe(row.dedupeKey);
    expect(toUpsert({ ...verified, companyId: 4 }, readerJob).dedupeKey).not.toBe(row.dedupeKey);
    expect(toUpsert(verified, { ...readerJob, locations: ["Mumbai", "Bengaluru, India"], rawLocation: "Mumbai" }).dedupeKey).not.toBe(row.dedupeKey);
  });
  it("stores null for every field the reader did not state", () => {
    const row = toUpsert(verified, { ...readerJob, employmentType: undefined, salaryMin: undefined, salaryMax: undefined, salaryCurrency: undefined, salaryPeriod: undefined });
    expect(row).toMatchObject({ employmentType: null, salaryMin: null, salaryMax: null, salaryCurrency: null, salaryPeriod: null });
  });
});

// JOBS-accumulate (owner, 23 Dec 2026): the cursor a part-read board leaves behind is the offset the next sweep
// resumes from, and the page's coverage claim is read off the same value as its "partial" label - one reader, so the
// two cannot disagree.
describe("the resume cursor in a source etag", () => {
  it("reads the offset a part-read board left off at", () => {
    expect(boardCursorOffset("cursor:60")).toBe(60);
    expect(boardCursorOffset(" cursor:100 ")).toBe(100);
  });

  it("answers null for a whole read and for a validator that is not a cursor", () => {
    expect(boardCursorOffset(null)).toBeNull();
    expect(boardCursorOffset(undefined)).toBeNull();
    expect(boardCursorOffset('W/"Original"')).toBeNull();
    expect(boardCursorOffset("cursor:")).toBeNull();
    expect(isPartialBoardCursor('W/"Original"')).toBe(false);
    expect(isPartialBoardCursor("cursor:20")).toBe(true);
  });
});

// OPS-source-failure-record (25 Dec 2026): a source that goes quiet must say why. Three ways it can: a read that
// answers badly, a read that is refused or throttled, and a read that throws. Before this only the first left any
// trace, and that trace was the word "failing" with nothing behind it.
describe("a failed read leaves the reason on the row", () => {
  const failing = async () => new Response("nope", { status: 500 });
  const refused = async () => new Response("forbidden", { status: 403 });

  it("records the kind, the reason and the status when the read fails", async () => {
    const store = fakeStore();
    await syncOneSource(verified, store, new Date("2026-12-25T00:00:00Z"), failing);
    expect(store.calls.markFetchFailed).toHaveLength(1);
    const failure = store.calls.markFetchFailed[0][2];
    expect(failure).toContain("passing: http_error");
    expect(failure).toContain("status 500");
  });

  it("records a refusal without marking the board failing, because a 403 is the host's answer, not the board's state", async () => {
    const store = fakeStore();
    const outcome = await syncOneSource(verified, store, new Date("2026-12-25T00:00:00Z"), refused);
    expect(outcome).toMatchObject({ ok: false, held: "refused" });
    expect(store.calls.markFetchFailed).toHaveLength(0);
    expect(store.calls.noteFetchFailure).toHaveLength(1);
    const failure = store.calls.noteFetchFailure[0][1];
    expect(failure).toContain("refused: http_error");
    expect(failure).toContain("status 403");
  });

  it("records a read that threw, and the sweep keeps going", async () => {
    const store = fakeStore();
    const run = createSync(store, () => true, { read: async () => { throw new Error("socket hang up"); }, writers: 1 });
    const out = await run({ nowMs: Date.parse("2026-12-25T00:00:00Z") } as never);
    expect(out.failed).toBe(1);
    expect(store.calls.noteFetchFailure).toHaveLength(1);
    expect(store.calls.noteFetchFailure[0][1]).toBe("threw: socket hang up");
  });
});

describe("JOBS-not-found-streak: only a board that does not exist counts as gone", () => {
  const read = (status: number | undefined, reason = "http_error") => (status === undefined
    ? { ok: false as const, reason }
    : { ok: false as const, reason, status }) as unknown as Parameters<typeof boardGone>[0];

  it("counts 404 and 410 from the provider's own API", () => {
    expect(boardGone(read(404))).toBe(true);
    expect(boardGone(read(410))).toBe(true);
  });

  it("does not count a throttle, a refusal, an outage or a body that is not the board's shape", () => {
    expect(boardGone(read(429))).toBe(false);
    expect(boardGone(read(403))).toBe(false);
    expect(boardGone(read(503))).toBe(false);
    expect(boardGone(read(500))).toBe(false);
    expect(boardGone(read(undefined, "network_error"))).toBe(false);
    expect(boardGone(read(undefined, "invalid_json"))).toBe(false);
  });
});

// DEAD-reprobe (owner, 30 Dec 2026): a dead row is not swept, but a week after its last probe it is read once. Seven of
// eleven dead rows still answered on 30 Dec and nothing would ever have read them again. A board that answers returns
// to verified so the next sweep publishes it; one that does not stays dead. The run says how many it spent.
describe("dead source re-probe", () => {
  const deadRow: CatalogSourceRow = { id: 41, companyId: 9, provider: "ashby", boardToken: "infinite", status: "dead", lastFetchedAt: new Date("2026-12-24T13:00:36Z") };
  const answering = (source: CatalogSourceRow): CatalogBoardRead => ({ expected: source, result: { ok: true, notModified: true, bytes: 0, etag: '"same"' } });
  const gone = (source: CatalogSourceRow): CatalogBoardRead => ({ expected: source, result: { ok: false, reason: "http_error", status: 404 } });
  const context = { nowMs: new Date("2026-12-30T11:00:00Z").getTime(), windowKey: "2026-12-30T11:00Z" };
  const storeWithProbes = (due: CatalogSourceRow[]) => {
    const calls = { probed: [] as Array<{ id: number; alive: boolean; failure?: string }>, reads: [] as CatalogSourceRow[] };
    const store: CatalogSyncStore = {
      ...fakeStore(),
      async listDeadDue() { return due; },
      async reprobeDead(source, _now, probe) { calls.probed.push({ id: source.id, ...probe }); },
    };
    return { store, calls };
  };

  it("probes a due dead row unconditionally and returns an answering board to verified", async () => {
    const { store, calls } = storeWithProbes([deadRow]);
    const run = createSync(store, () => true, { gapMs: 0, read: async source => { calls.reads.push(source); return answering(source); } });
    const out = await run(context);
    expect(calls.reads.find(source => source.id === 41)?.fullReadDue).toBe(true);
    expect(calls.probed).toEqual([{ id: 41, alive: true }]);
    expect(out.notes?.some(note => note.startsWith("dead re-probe: 1 due, 1 answered and returned to verified, 0 still gone"))).toBe(true);
  });

  it("keeps a board that is gone again dead and records the failure", async () => {
    const { store, calls } = storeWithProbes([deadRow]);
    const run = createSync(store, () => true, { gapMs: 0, read: async source => gone(source) });
    const out = await run(context);
    expect(calls.probed).toHaveLength(1);
    expect(calls.probed[0]).toMatchObject({ id: 41, alive: false });
    expect(calls.probed[0].failure).toContain("404");
    expect(out.notes?.some(note => note.includes("0 answered and returned to verified, 1 still gone"))).toBe(true);
  });

  it("probes nothing when no dead row's week is up", async () => {
    const { store, calls } = storeWithProbes([]);
    const run = createSync(store, () => true, { gapMs: 0, read: async source => answering(source) });
    const out = await run(context);
    expect(calls.probed).toEqual([]);
    expect(out.notes?.some(note => note.startsWith("dead re-probe")) ?? false).toBe(false);
  });
});

// OPS-run-record-honest: `processed` counts boards read; the run's publish: note says what was written, unchanged,
// superseded, failed and closed so a sweep that read hundreds of boards and wrote none can no longer look healthy.
describe("the sweep's publish note (OPS-run-record-honest)", () => {
  const T = new Date("2026-12-31T10:00:00.000Z");
  const context = { nowMs: T.getTime(), windowKey: "2026-12-31T10:00Z" };
  const row = (id: number): CatalogSourceRow => ({ id, companyId: id, provider: "greenhouse", boardToken: `board-${id}`, status: "verified", lastFetchedAt: new Date(T.getTime() - 3_600_000), lastCount: 1 });
  const notModified = (source: CatalogSourceRow): CatalogBoardRead => ({ expected: source, result: { ok: true, notModified: true, bytes: 0, etag: '"same"' } });
  const changed = (source: CatalogSourceRow): CatalogBoardRead => ({ expected: source, result: { ok: true, notModified: false, bytes: 0, etag: '"next"', jobs: [], total: 0 } });
  const failed = (source: CatalogSourceRow): CatalogBoardRead => ({ expected: source, result: { ok: false, reason: "http_error", status: 503 } });

  it("records reads, publications, 304s, failures and closed postings in one publish: note", async () => {
    const rows = [row(1), row(2), row(3), row(4)];
    const store: CatalogSyncStore = {
      async loadSources() { return rows; },
      async applyFetch(_expected, publication) { return publication.notModified ? { applied: true, closed: 0, count: 1 } : { applied: true, closed: 2, count: 2 }; },
      async markFetchFailed() { /* the failed board is recorded by the store contract */ },
    };
    const out = await createSync(store, () => true, { gapMs: 0, read: async source => (source.id <= 2 ? changed(source) : source.id === 3 ? notModified(source) : failed(source)) })(context);
    expect(out).toEqual({
      processed: 4, failed: 0, itemFailures: 1,
      notes: ["publish: 4 read, 2 published, 1 unchanged (304), 0 superseded, 1 failed, 4 closed"],
    });
  });

  it("records a 304-only sweep's read and unchanged counts", async () => {
    const rows = [row(1), row(2), row(3)];
    const store: CatalogSyncStore = {
      async loadSources() { return rows; },
      async applyFetch() { return { applied: true, closed: 0, count: 1 }; },
      async markFetchFailed() { /* unused */ },
    };
    const out = await createSync(store, () => true, { gapMs: 0, read: async source => notModified(source) })(context);
    expect(out).toEqual({ processed: 3, failed: 0, notes: ["publish: 3 read, 0 published, 3 unchanged (304), 0 superseded, 0 failed, 0 closed"] });
  });

  it("counts a superseded publication as superseded, not as a failed read", async () => {
    const rows = [row(1), row(2)];
    const store: CatalogSyncStore = {
      async loadSources() { return rows; },
      async applyFetch() { return { applied: false, closed: 0, count: 0 }; },
      async markFetchFailed() { /* unused */ },
    };
    const out = await createSync(store, () => true, { gapMs: 0, read: async source => (source.id === 1 ? changed(source) : notModified(source)) })(context);
    expect(out).toEqual({ processed: 2, failed: 0, notes: ["publish: 2 read, 0 published, 0 unchanged (304), 2 superseded, 0 failed, 0 closed"] });
  });

  it("omits the publish: note when no board was read", async () => {
    const rows = [row(1)];
    const store: CatalogSyncStore = {
      async loadSources() { return rows; },
      async applyFetch() { return { applied: true, closed: 0, count: 0 }; },
      async markFetchFailed() { /* unused */ },
    };
    const out = await createSync(store, () => true, { gapMs: 0, read: async () => { throw new Error("offline"); } })(context);
    expect(out.processed).toBe(0);
    expect(out.failed).toBe(1);
    expect(out.notes).toBeUndefined();
  });
});
