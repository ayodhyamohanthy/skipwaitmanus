import { beforeEach, describe, expect, it, vi } from "vitest";
import { catalogJobs, companyJobSources } from "../../drizzle/schema";
import { JOB_CATALOG_ENABLED } from "../../shared/jobCatalog";
import { createInMemoryDrizzle, type Row } from "../inMemoryDrizzle.testkit";
import { assignJobLevel } from "../../shared/jobLevel";
import {
  JOB_CATALOG_FAILING_RETRY_MS,
  JOB_CATALOG_REFRESH_MS,
  SYNCABLE_SOURCE_STATUSES,
  createDrizzleCatalogSyncStore,
  createJobCatalogSync,
  dueOldestFirst,
  statusAfterSuccessfulFetch,
  syncOneSource,
  type CatalogSourceRow,
  type CatalogSyncStore,
} from "./sync";

const database = vi.hoisted(() => ({ getDb: vi.fn() }));
vi.mock("../db", () => ({ getDb: database.getDb }));
beforeEach(() => database.getDb.mockReset());

const verified: CatalogSourceRow = { id: 7, companyId: 3, provider: "greenhouse", boardToken: "stripe", status: "verified" };
const unverified: CatalogSourceRow = { id: 8, companyId: 4, provider: "greenhouse", boardToken: "missing", status: "unverified" };

function fakeStore(): CatalogSyncStore & { calls: Record<string, unknown[][]> } {
  const calls: Record<string, unknown[][]> = { loadSources: [], upsertJobs: [], closeMissing: [], markFetchOk: [], markFetchFailed: [] };
  return {
    calls,
    async loadSources() { calls.loadSources.push([]); return [verified]; },
    async upsertJobs(...a: unknown[]) { calls.upsertJobs.push(a); },
    async closeMissing(...a: unknown[]) { calls.closeMissing.push(a); return 2; },
    async markFetchOk(...a: unknown[]) { calls.markFetchOk.push(a); },
    async markFetchFailed(...a: unknown[]) { calls.markFetchFailed.push(a); },
  };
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
    const run = createJobCatalogSync(store, () => false);
    const out = await run({ nowMs: Date.now(), windowKey: "2026-10-25T11" });
    expect(out).toEqual({ processed: 0, failed: 0, skipped: "flag_off" });
    expect(store.calls.loadSources).toHaveLength(0);
  });

  it("a successful full fetch upserts every job and closes the missing", async () => {
    const store = fakeStore();
    const outcome = await syncOneSource(verified, store, new Date("2026-10-25T11:00:00Z"), okFetch as never);
    expect(outcome.ok).toBe(true);
    const [jobs] = store.calls.upsertJobs[0] as [Array<{ externalId: string; level: number; locations: string[]; snippet: string }>];
    expect(jobs.map((j) => j.externalId)).toEqual(["1", "2"]);
    expect(jobs[0].level).toBe(assignJobLevel({ title: "Software Engineer", description: "Build things.", url: "https://boards.greenhouse.io/stripe/jobs/1" }).level);
    expect(jobs[0].snippet).toBe("Build things.");
    expect(jobs[1].locations).toEqual(["Remote"]);
    expect(jobs[1].workMode).toBe("remote");
    const [sourceId, seen] = store.calls.closeMissing[0] as [number, string[]];
    expect(sourceId).toBe(7);
    expect(seen.sort()).toEqual(["1", "2"]);
    expect(store.calls.markFetchOk[0]).toEqual([verified, 2, new Date("2026-10-25T11:00:00Z"), null]);
  });

  it("keeps a failing source in the daily load set - one timeout is not permanent (F3)", () => {
    expect(SYNCABLE_SOURCE_STATUSES).toContain("verified");
    expect(SYNCABLE_SOURCE_STATUSES).toContain("failing");
    expect(SYNCABLE_SOURCE_STATUSES).not.toContain("unverified");
  });

  it("restores a failing source after the next successful fetch (F3)", async () => {
    const row: CatalogSourceRow = { ...verified };
    const okCalls: unknown[][] = [];
    const store: CatalogSyncStore = {
      async loadSources() { return [row]; },
      async upsertJobs() {},
      async closeMissing() { return 0; },
      async markFetchOk(...a: unknown[]) {
        okCalls.push([{ ...(a[0] as CatalogSourceRow) }, a[1], a[2]]);
        row.status = statusAfterSuccessfulFetch(row.status);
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
    expect(okCalls[0][0]).toMatchObject({ id: 7, status: "failing" });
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
    expect(store.calls.upsertJobs).toHaveLength(0);
    expect(store.calls.closeMissing).toHaveLength(0);
    expect(store.calls.markFetchOk).toHaveLength(0);
    expect(store.calls.markFetchFailed).toHaveLength(1);
  });

  it("a 404 on an unverified board never becomes a 0-job list", async () => {
    const store = fakeStore();
    const notFound = async () => new Response("nope", { status: 404 });
    await syncOneSource(unverified, store, new Date(), notFound as never);
    expect(store.calls.upsertJobs).toHaveLength(0);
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
    expect(store.calls.upsertJobs).toHaveLength(0);
    expect(store.calls.closeMissing).toHaveLength(0);
    expect(store.calls.markFetchFailed).toHaveLength(0);
    expect(store.calls.markFetchOk).toEqual([[row, 17, now, 'W/"old"']]);
    expect(fetchImpl).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ headers: expect.objectContaining({ "if-none-match": source.etag }) }));
  });

  it.each([null, '"new"', "*", `"${"a".repeat(254)}"`])("commits the usable 200 validator only after the full list and closures: %s", async etag => {
    const order: string[] = [];
    const store = fakeStore();
    store.upsertJobs = async jobs => { order.push("upsert"); expect(jobs).toHaveLength(2); };
    store.closeMissing = async (_id, seen) => { order.push("close"); expect(seen).toEqual(["1", "2"]); return 1; };
    store.markFetchOk = async (...args) => { order.push("commit"); expect(args).toEqual([source, 2, now, etag === '"new"' ? etag : null]); };
    const fetchImpl = async () => new Response(JSON.stringify(boardPayload), { headers: etag ? { etag } : {} });
    expect(await syncOneSource(source, store, now, fetchImpl)).toEqual({ ok: true, closed: 1, count: 2 });
    expect(order).toEqual(["upsert", "close", "commit"]);
  });

  it.each(["upsertJobs", "closeMissing"] as const)("%s failure never commits the new validator or successful freshness", async operation => {
    const store = fakeStore();
    store[operation] = vi.fn(async () => { throw new Error("write failed"); });
    await expect(syncOneSource(source, store, now, async () => new Response(JSON.stringify(boardPayload), { headers: { etag: '"new"' } })))
      .rejects.toThrow("write failed");
    expect(store.calls.markFetchOk).toHaveLength(0);
    expect(store.calls.markFetchFailed).toHaveLength(0);
    expect(source.etag).toBe('W/"old"');
    if (operation === "upsertJobs") expect(store.calls.closeMissing).toHaveLength(0);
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
    expect(store.calls.upsertJobs).toHaveLength(0);
    expect(store.calls.closeMissing).toHaveLength(0);
    expect(store.calls.markFetchOk).toHaveLength(0);
    expect(store.calls.markFetchFailed).toHaveLength(1);
    expect(source).toMatchObject({ etag: 'W/"old"', lastCount: 17 });
  });

  it("keeps database job bytes and lastSeenAt untouched on 304 and restores a failing source", async () => {
    const lastFetchedAt = new Date("2026-12-01T00:00:00Z");
    const stored = { ...source, status: "failing", lastFetchedAt, updatedAt: lastFetchedAt };
    const job = { id: 33, companyId: source.companyId, sourceId: source.id, externalId: "keep", title: "Keep me", lastSeenAt: lastFetchedAt, closedAt: null };
    const fixture = createInMemoryDrizzle([[companyJobSources, [stored]], [catalogJobs, [job]]]);
    database.getDb.mockResolvedValue(fixture.db);
    const store = await createDrizzleCatalogSyncStore();
    const rows = await store.loadSources(now);
    expect(rows[0]).toMatchObject({ etag: source.etag, lastCount: 17 });
    const jobsBefore = structuredClone(fixture.rows(catalogJobs));
    await syncOneSource(rows[0], store, now, async () => new Response(null, { status: 304 }));
    expect(fixture.rows(catalogJobs)).toEqual(jobsBefore);
    expect(fixture.rows(companyJobSources)[0]).toMatchObject({ status: "verified", lastFetchedAt: now, lastCount: 17, etag: source.etag });
    await store.markFetchOk(source, 2, now, '"replacement"');
    expect(fixture.rows(companyJobSources)[0]).toMatchObject({ lastCount: 2, etag: '"replacement"' });
    await store.markFetchOk(source, 2, now, "*");
    expect(fixture.rows(companyJobSources)[0].etag).toBeNull();
  });

  it("a full response without ETag clears the obsolete tag and the next read is unconditional", async () => {
    const before = new Date("2026-12-05T00:00:00Z");
    const fixture = createInMemoryDrizzle([[companyJobSources, [{ ...source, lastFetchedAt: null }]], [catalogJobs, [
      { id: 1, sourceId: source.id, externalId: "1", title: "Previous title", lastSeenAt: before, closedAt: null },
      { id: 3, sourceId: source.id, externalId: "removed", title: "Closed opening", lastSeenAt: before, closedAt: null },
    ]]]);
    database.getDb.mockResolvedValue(fixture.db);
    const store = await createDrizzleCatalogSyncStore();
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
    const out = await createJobCatalogSync(store, () => true, { budgetMs: 1_000, clock: () => now })({ nowMs: T.getTime(), windowKey: "2026-12-02T12:00Z" });
    expect(out).toEqual({ processed: 2, failed: 2 });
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
    const store = await createDrizzleCatalogSyncStore();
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
