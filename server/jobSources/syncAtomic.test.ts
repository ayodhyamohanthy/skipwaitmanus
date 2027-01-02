import { afterEach, describe, expect, it, vi } from "vitest";
import { Response } from "undici";
import { catalogJobs, companyJobSources } from "../../drizzle/schema";
import { createInMemoryDrizzle } from "../inMemoryDrizzle.testkit";
import { createDrizzleCatalogSyncStore, syncOneSource, type CatalogSourceRow } from "./sync";

const database = vi.hoisted(() => ({ getDb: vi.fn() }));

// INJECT-db (2 Jan 2027): the store takes its pool as a parameter, so this file hands it the in-memory database and
// mocks nothing about which pool served the read. Before this, each file carried its own ../db mock with an export list
// that had to be widened every time the store reached for another one.
const openStore = (options: { writeChunk?: number } = {}) =>
  createDrizzleCatalogSyncStore({ ...options, getDb: async () => database.getDb() });

afterEach(() => database.getDb.mockReset());

const BEFORE = new Date("2026-12-06T10:00:00.000Z");
const NOW = new Date("2026-12-06T12:00:00.000Z");
const source: CatalogSourceRow = {
  id: 7, companyId: 3, provider: "greenhouse", boardToken: "fictional-atomic",
  status: "verified", etag: '"previous"', lastCount: 2, lastFetchedAt: BEFORE,
};
const fetchBoard = async () => new Response(JSON.stringify({ jobs: [
  { id: 1, title: "Updated engineer", absolute_url: "https://careers.example.test/jobs/1" },
  { id: 2, title: "New designer", absolute_url: "https://careers.example.test/jobs/2" },
] }), { headers: { etag: '"replacement"' } });

describe("catalog publication rollback through the production store", () => {
  it.each(["second upsert", "closure", "metadata"] as const)("%s failure preserves all jobs, validator and freshness", async failure => {
    const fixture = createInMemoryDrizzle([
      [companyJobSources, [{ ...source, createdAt: BEFORE, updatedAt: BEFORE }]],
      [catalogJobs, [
        { id: 1, companyId: 3, sourceId: 7, externalId: "1", title: "Original engineer", lastSeenAt: BEFORE, closedAt: null },
        { id: 3, companyId: 3, sourceId: 7, externalId: "removed", title: "Previously open", lastSeenAt: BEFORE, closedAt: null },
      ]],
    ]);
    const snapshot = () => ({ jobs: fixture.rows(catalogJobs), sources: fixture.rows(companyJobSources) });
    const before = snapshot();
    let upserts = 0;
    let injected = false;
    const insert: typeof fixture.db.insert = table => {
      if (table === catalogJobs && ++upserts === 2 && failure === "second upsert") {
        injected = true;
        throw new Error("injected second upsert failure");
      }
      return fixture.db.insert(table);
    };
    const update: typeof fixture.db.update = table => {
      if ((table === catalogJobs && failure === "closure") || (table === companyJobSources && failure === "metadata")) {
        injected = true;
        throw new Error(`injected ${failure} failure`);
      }
      return fixture.db.update(table);
    };
    // The same failure injection applies inside a future transaction; the testkit
    // itself provides rollback only, and makes no claim about concurrent locks.
    const transaction = <T>(run: (tx: Omit<typeof fixture.db, "transaction">) => Promise<T>) =>
      fixture.db.transaction(tx => run({ ...tx, insert, update }));
    database.getDb.mockResolvedValue({ ...fixture.db, insert, update, transaction });
    // One job a statement here, so the injected failure lands between two real writes of one publication.
    const store = await openStore({ writeChunk: 1 });

    await expect(syncOneSource(source, store, NOW, fetchBoard)).rejects.toThrow(`injected ${failure} failure`);
    expect(injected, "the failure occurs after at least one real job upsert").toBe(true);
    expect(upserts).toBeGreaterThanOrEqual(2);
    expect(snapshot(), "a failed publication must leave the previous complete board intact").toEqual(before);
  });
});
