import { eq } from "drizzle-orm";
import { Response } from "undici";
import { afterEach, describe, expect, it, vi } from "vitest";
import { catalogJobs, companyJobSources } from "../../drizzle/schema";
import { createInMemoryDrizzle } from "../inMemoryDrizzle.testkit";
import { createDrizzleCatalogSyncStore, syncOneSource, type CatalogSourceRow } from "./sync";

const database = vi.hoisted(() => ({ getDb: vi.fn() }));
vi.mock("../db", () => ({ getDb: database.getDb }));
afterEach(() => database.getDb.mockReset());

const BEFORE = new Date("2026-12-06T10:00:00Z");
const NOW = new Date("2026-12-06T12:00:00Z");
const source = {
  id: 7, companyId: 3, provider: "greenhouse", boardToken: "fictional-atomic",
  status: "verified", evidenceUrl: "https://careers.example.test",
  etag: 'W/"Original"', lastCount: 2, lastFetchedAt: BEFORE,
} satisfies CatalogSourceRow;

function fixtureFor(row: CatalogSourceRow = source) {
  return createInMemoryDrizzle([
    [companyJobSources, [{ ...row, createdAt: BEFORE, updatedAt: BEFORE }]],
    [catalogJobs, [
      { id: 1, companyId: 3, sourceId: 7, externalId: "1", title: "Original engineer", lastSeenAt: BEFORE, closedAt: null },
      { id: 3, companyId: 3, sourceId: 7, externalId: "removed", title: "Previously open", lastSeenAt: BEFORE, closedAt: null },
    ]],
  ]);
}

const fullResponse = (etag: string | null = '"replacement"', ids = [1, 2]) => new Response(JSON.stringify({ jobs: ids.map(id => ({
  id, title: `Replacement role ${id}`, absolute_url: `https://careers.example.test/jobs/${id}`,
})) }), { headers: etag ? { etag } : {} });

describe("locked catalog source snapshot", () => {
  const changes: Array<[string, Partial<CatalogSourceRow>]> = [
    ["company", { companyId: 4 }], ["provider", { provider: "lever" }],
    ["board", { boardToken: "another-board" }], ["evidence", { evidenceUrl: "https://other.example.test/careers" }],
    ["demotion", { status: "unverified" }], ["status", { status: "failing" }],
    ["tag case", { etag: 'W/"original"' }], ["tag strength", { etag: '"Original"' }],
    ["null tag", { etag: null }], ["freshness", { lastFetchedAt: NOW }],
    ["null freshness", { lastFetchedAt: null }], ["count", { lastCount: 1 }], ["null count", { lastCount: null }],
  ];

  for (const response of ["full", "304", "failure"] as const) {
    it.each(changes)(`a stale ${response} writes nothing after a changed %s`, async (_name, change) => {
      const fixture = fixtureFor();
      database.getDb.mockResolvedValue(fixture.db);
      const store = await createDrizzleCatalogSyncStore();
      const outcome = await syncOneSource(source, store, NOW, async () => {
        await fixture.db.update(companyJobSources).set(change).where(eq(companyJobSources.id, source.id));
        return response === "full" ? fullResponse() : response === "304"
          ? new Response(null, { status: 304 }) : new Response("unavailable", { status: 503 });
      });
      expect(outcome).toEqual({ ok: false, closed: 0, count: 0 });
      expect(fixture.rows(catalogJobs)).toEqual(fixtureFor().rows(catalogJobs));
      expect(fixture.rows(companyJobSources)).toEqual(fixtureFor({ ...source, ...change }).rows(companyJobSources));
    });
  }

  it.each(["full", "304", "failure"] as const)("a missing source permits no %s writes", async response => {
    const fixture = fixtureFor();
    database.getDb.mockResolvedValue(fixture.db);
    const store = await createDrizzleCatalogSyncStore();
    expect(await syncOneSource(source, store, NOW, async () => {
      await fixture.db.delete(companyJobSources).where(eq(companyJobSources.id, source.id));
      return response === "full" ? fullResponse() : response === "304"
        ? new Response(null, { status: 304 }) : new Response("unavailable", { status: 503 });
    })).toEqual({ ok: false, closed: 0, count: 0 });
    expect(fixture.rows(companyJobSources)).toEqual([]);
    expect(fixture.rows(catalogJobs)).toEqual(fixtureFor().rows(catalogJobs));
  });

  it.each(["full", "304", "failure"] as const)("normalizes omitted nullable snapshot fields for %s", async response => {
    const expected: CatalogSourceRow = { id: 7, companyId: 3, provider: "greenhouse", boardToken: "fictional-atomic", status: "verified" };
    if (response === "304") expected.etag = source.etag;
    const fixture = fixtureFor({ ...expected, etag: expected.etag ?? null, evidenceUrl: null, lastCount: null, lastFetchedAt: null });
    database.getDb.mockResolvedValue(fixture.db);
    const store = await createDrizzleCatalogSyncStore();
    const result = await syncOneSource(expected, store, NOW, async () => response === "full" ? fullResponse()
      : response === "304" ? new Response(null, { status: 304 }) : new Response("unavailable", { status: 503 }));
    expect(result).toEqual({ ok: response !== "failure", closed: response === "full" ? 1 : 0, count: response === "full" ? 2 : 0 });
    expect(fixture.rows(companyJobSources)[0]).toMatchObject(response === "failure"
      ? { status: "failing", etag: null, lastCount: null, lastFetchedAt: null, updatedAt: NOW }
      : { status: "verified", lastCount: response === "full" ? 2 : null, lastFetchedAt: NOW, updatedAt: NOW });
    if (response !== "full") expect(fixture.rows(catalogJobs)).toEqual(fixtureFor().rows(catalogJobs));
  });

  it("derives successful status from the locked row and leaves unverified sources unverified", async () => {
    const expected: CatalogSourceRow = { ...source, status: "unverified" };
    const fixture = fixtureFor(expected);
    database.getDb.mockResolvedValue(fixture.db);
    const store = await createDrizzleCatalogSyncStore();
    expect(await syncOneSource(expected, store, NOW, async () => fullResponse())).toEqual({ ok: true, closed: 1, count: 2 });
    expect(fixture.rows(companyJobSources)[0].status).toBe("unverified");
  });

  it("preserves the pre-fetch snapshot even if the caller mutates it while HTTP is pending", async () => {
    const expected: CatalogSourceRow = { ...source, lastFetchedAt: new Date(BEFORE) };
    const fixture = fixtureFor();
    database.getDb.mockResolvedValue(fixture.db);
    const store = await createDrizzleCatalogSyncStore();
    expect(await syncOneSource(expected, store, NOW, async () => {
      expected.boardToken = "changed-by-caller";
      expected.lastFetchedAt?.setTime(NOW.getTime());
      return fullResponse();
    })).toEqual({ ok: true, closed: 1, count: 2 });
  });
});

describe("catalog publication ordering", () => {
  it("performs no HTTP under a transaction and locks the exact source before all writes", async () => {
    const fixture = fixtureFor();
    const events: string[] = [];
    let inTransaction = false;
    const transaction = <T>(run: (tx: Omit<typeof fixture.db, "transaction">) => Promise<T>) => fixture.db.transaction(async tx => {
      inTransaction = true;
      try {
        return await run({
          ...tx,
          select: projection => {
            const query = tx.select(projection);
            const lock = query.for;
            query.for = async () => { events.push("lock"); return lock(); };
            return query;
          },
          insert: table => { expect(events[0]).toBe("lock"); events.push("insert"); return tx.insert(table); },
          update: table => { expect(events[0]).toBe("lock"); events.push("update"); return tx.update(table); },
        });
      } finally { inTransaction = false; }
    });
    database.getDb.mockResolvedValue({
      ...fixture.db, transaction,
      insert: () => { throw new Error("write outside transaction"); },
      update: () => { throw new Error("write outside transaction"); },
    });
    const store = await createDrizzleCatalogSyncStore();
    await syncOneSource({ ...source, id: 77 }, store, NOW, async () => { expect(inTransaction).toBe(false); return fullResponse(); });
    expect(events).toEqual(["lock"]);
    events.length = 0;
    await syncOneSource(source, store, NOW, async () => { expect(inTransaction).toBe(false); return fullResponse(); });
    expect(events).toEqual(["lock", "insert", "insert", "update", "update"]);
  });

  it.each(["304", "failure", "full"] as const)("a delayed %s cannot overwrite a competing full publication", async response => {
    const fixture = fixtureFor();
    database.getDb.mockResolvedValue(fixture.db);
    const staleStore = await createDrizzleCatalogSyncStore();
    const writerStore = await createDrizzleCatalogSyncStore();
    const ready = Promise.withResolvers<void>();
    const delayed = Promise.withResolvers<Response>();
    const pending = syncOneSource(source, staleStore, NOW, async () => { ready.resolve(); return delayed.promise; });
    await ready.promise;
    try {
      expect(await syncOneSource(source, writerStore, NOW, async () => fullResponse('"replacement"', [2])))
        .toEqual({ ok: true, closed: 2, count: 1 });
      const published = { jobs: fixture.rows(catalogJobs), sources: fixture.rows(companyJobSources) };
      delayed.resolve(response === "full" ? fullResponse('"late"') : response === "304"
        ? new Response(null, { status: 304 }) : new Response("unavailable", { status: 503 }));
      expect(await pending).toEqual({ ok: false, closed: 0, count: 0 });
      expect({ jobs: fixture.rows(catalogJobs), sources: fixture.rows(companyJobSources) }).toEqual(published);
    } finally {
      delayed.resolve(new Response(null, { status: 304 }));
      await pending;
    }
  });

  it("allows matching validators at the same stored second while publishing only complete representations", async () => {
    // Timestamp precision is not a generation fence. Equal validators may still
    // match; this fixture proves each accepted response replaces the entire set.
    const expected = { ...source, lastFetchedAt: NOW };
    const fixture = fixtureFor(expected);
    database.getDb.mockResolvedValue(fixture.db);
    const store = await createDrizzleCatalogSyncStore();
    await syncOneSource(expected, store, NOW, async () => fullResponse(source.etag, [1, 2]));
    const before304 = fixture.rows(catalogJobs);
    expect(await syncOneSource(expected, store, NOW, async () => new Response(null, { status: 304, headers: { etag: '"Original"' } })))
      .toEqual({ ok: true, closed: 0, count: 2 });
    expect(fixture.rows(catalogJobs)).toEqual(before304);
    await syncOneSource(expected, store, NOW, async () => fullResponse('"next"', [3, 4]));
    expect(fixture.rows(catalogJobs).filter(job => !job.closedAt).map(job => job.externalId)).toEqual(["3", "4"]);
    expect(fixture.rows(companyJobSources)[0]).toMatchObject({ etag: '"next"', lastCount: 2, lastFetchedAt: NOW });
  });
});
