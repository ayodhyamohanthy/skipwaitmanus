import { beforeEach, describe, expect, it, vi } from "vitest";
import { catalogJobs, companyJobSources } from "../../drizzle/schema";
import { JOB_CATALOG_ENABLED } from "../../shared/jobCatalog";
import { createInMemoryDrizzle, type Row } from "../inMemoryDrizzle.testkit";
import { assignJobLevel } from "../../shared/jobLevel";
import {
  JOB_CATALOG_FAILING_GRACE_MS,
  JOB_CATALOG_FAILING_RETRY_MS,
  JOB_CATALOG_REFRESH_MS,
  JOB_CATALOG_SYNC_WRITERS,
  catalogFailureKind,
  publishOneRead,
  SYNCABLE_SOURCE_STATUSES,
  createDrizzleCatalogSyncStore,
  createJobCatalogSync,
  dueOldestFirst,
  statusAfterSuccessfulFetch,
  syncOneSource,
  type CatalogBoardRead,
  type CatalogSourceRow,
  type CatalogSyncStore,
} from "./sync";

const database = vi.hoisted(() => ({ getDb: vi.fn() }));
vi.mock("../db", () => ({ getDb: database.getDb }));
beforeEach(() => database.getDb.mockReset());

const verified: CatalogSourceRow = { id: 7, companyId: 3, provider: "greenhouse", boardToken: "stripe", status: "verified" };
const unverified: CatalogSourceRow = { id: 8, companyId: 4, provider: "greenhouse", boardToken: "missing", status: "unverified" };

function fakeStore() {
  const calls: {
    loadSources: Array<[]>;
    applyFetch: Array<Parameters<CatalogSyncStore["applyFetch"]>>;
    markFetchFailed: Array<Parameters<CatalogSyncStore["markFetchFailed"]>>;
  } = { loadSources: [], applyFetch: [], markFetchFailed: [] };
  return {
    calls,
    async loadSources() { calls.loadSources.push([]); return [verified]; },
    async applyFetch(...args: Parameters<CatalogSyncStore["applyFetch"]>) {
      calls.applyFetch.push(args);
      const [expected, publication] = args;
      return { applied: true, closed: publication.notModified ? 0 : 2, count: publication.notModified ? expected.lastCount ?? 0 : publication.jobs.length };
    },
    async markFetchFailed(...args: Parameters<CatalogSyncStore["markFetchFailed"]>) { calls.markFetchFailed.push(args); },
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
    const run = createJobCatalogSync(store, () => false);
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

  it("keeps a failing source in the daily load set - one timeout is not permanent (F3)", () => {
    expect(SYNCABLE_SOURCE_STATUSES).toContain("verified");
    expect(SYNCABLE_SOURCE_STATUSES).toContain("failing");
    expect(SYNCABLE_SOURCE_STATUSES).not.toContain("unverified");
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

  it.each([503, 500])("a %s within a day of the last good read writes nothing, so the board keeps its list and is read again next hour", async status => {
    const store = fakeStore();
    expect(await syncOneSource(readAnHourAgo, store, now, answer(status))).toEqual({ ok: false, closed: 0, count: 0 });
    expect(store.calls.markFetchFailed).toHaveLength(0);
    expect(store.calls.applyFetch).toHaveLength(0);
  });

  it("a network failure within a day of the last good read writes nothing", async () => {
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
    const out = await createJobCatalogSync(store, () => true, { read, gapMs: 0 })(context);
    expect(out).toEqual({ processed: 6, failed: 0 });
    expect(overlapAcrossProviders).toBe(true);
    // Due order is kept inside each provider.
    expect(order.filter(id => [1, 3, 6].includes(id))).toEqual([1, 3, 6]);
    expect(order.filter(id => [2, 5].includes(id))).toEqual([2, 5]);
    expect([...applied].sort()).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it("a 429 ends that provider's reads for the run, marks nothing, and leaves the other providers running", async () => {
    const rows = [row(1, "greenhouse"), row(2, "greenhouse"), row(3, "greenhouse"), row(4, "ashby"), row(5, "ashby")];
    const asked: number[] = [];
    const read = async (source: CatalogSourceRow) => { asked.push(source.id); return source.id === 2 ? failedWith(source, 429) : notModified(source); };
    const { store, applied, marked } = storeOf(rows);
    const out = await createJobCatalogSync(store, () => true, { read, gapMs: 0 })(context);
    expect(asked).not.toContain(3);
    expect([...applied].sort()).toEqual([1, 4, 5]);
    expect(marked).toEqual([]);
    expect(out).toEqual({ processed: 4, failed: 0, itemFailures: 1 });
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
    const out = await createJobCatalogSync(store, () => true, { read, gapMs: 0 })(context);
    expect(out).toMatchObject({ processed: 50, failed: 0, itemFailures: 2 });
    expect(applied).toHaveLength(48);
  });

  it("P0 control: when every board read fails, the run fails", async () => {
    const rows = [row(1, "greenhouse"), row(2, "ashby"), row(3, "lever")];
    const read = async (source: CatalogSourceRow) => failedWith(source, 503);
    const { store } = storeOf(rows);
    const out = await createJobCatalogSync(store, () => true, { read, gapMs: 0 })(context);
    expect(out).toMatchObject({ processed: 3, failed: 3 });
    expect(out.itemFailures ?? 0).toBe(0);
  });

  it("P0 control: when every provider refuses, the run fails", async () => {
    const rows = [row(1, "greenhouse"), row(2, "greenhouse"), row(3, "ashby")];
    const read = async (source: CatalogSourceRow) => failedWith(source, 429);
    const { store } = storeOf(rows);
    const out = await createJobCatalogSync(store, () => true, { read, gapMs: 0 })(context);
    expect(out).toMatchObject({ processed: 2, failed: 2 });
  });

  it("P0 control: a store that throws on loadSources still fails the run", async () => {
    const store: CatalogSyncStore = { ...storeOf([]).store, async loadSources() { throw new Error("database unavailable"); } };
    await expect(createJobCatalogSync(store, () => true, { gapMs: 0 })(context)).rejects.toThrow("database unavailable");
  });

  it("one refused board (403) is skipped; two in a row end that provider's reads", async () => {
    const rows = [row(1, "greenhouse"), row(2, "greenhouse"), row(3, "greenhouse"), row(4, "greenhouse"), row(5, "greenhouse")];
    const single = storeOf(rows);
    const first = await createJobCatalogSync(single.store, () => true, { gapMs: 0, read: async source => (source.id === 2 ? failedWith(source, 403) : notModified(source)) })(context);
    expect(single.applied).toEqual([1, 3, 4, 5]);
    expect(single.marked).toEqual([]);
    expect(first).toEqual({ processed: 5, failed: 0, itemFailures: 1 });

    const double = storeOf(rows);
    const asked: number[] = [];
    await createJobCatalogSync(double.store, () => true, { gapMs: 0, read: async source => { asked.push(source.id); return source.id === 2 || source.id === 3 ? failedWith(source, 403) : notModified(source); } })(context);
    expect(asked).toEqual([1, 2, 3]);
    expect(double.applied).toEqual([1]);
    expect(double.marked).toEqual([]);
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
    const out = await createJobCatalogSync(store, () => true, { gapMs: 0, read: async source => notModified(source) })(context);
    expect(out).toEqual({ processed: 12, failed: 0 });
    expect(most).toBeGreaterThan(1);
    expect(most).toBeLessThanOrEqual(JOB_CATALOG_SYNC_WRITERS);
  });

  it("keeps a gap between two requests to one provider", async () => {
    const rows = [row(1, "greenhouse"), row(2, "greenhouse"), row(3, "greenhouse")];
    const waits: number[] = [];
    const { store } = storeOf(rows);
    await createJobCatalogSync(store, () => true, { gapMs: 250, sleep: async ms => { waits.push(ms); }, read: async source => notModified(source) })(context);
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
    const out = await createJobCatalogSync(store, () => true, { gapMs: 0, read: async source => notModified(source) })(context);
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
