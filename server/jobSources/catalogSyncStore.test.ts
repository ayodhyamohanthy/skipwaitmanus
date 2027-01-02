import { and, eq, isNull } from "drizzle-orm";
import { Response } from "undici";
import { afterEach, describe, expect, it, vi } from "vitest";
import { catalogJobs, companyJobSources } from "../../drizzle/schema";
import { computeJobDedupeKey } from "../../shared/jobDedupe";
import { createInMemoryDrizzle } from "../inMemoryDrizzle.testkit";
import { JOB_CATALOG_CLOSE_CHUNK, JOB_CATALOG_WRITE_CHUNK, NO_PASS, createDrizzleCatalogSyncStore, planCatalogDedupe, planCatalogPublication, syncOneSource, toUpsert, type CatalogJobUpsert, type CatalogSourceRow, type StoredCatalogJob } from "./sync";
import { JOB_CATALOG_QUIET_REFRESH_MS, QUIET_SOURCE_RETIRE_MS, dueBusyFirst, isQuietCatalogSource, nextStoredEtag, type CatalogSourceActivity } from "./catalogSyncStore";
import { boardCursorValue, boardPassStartedAt, boardCursorOffset, boardPassOf, boardPassCompletion, boardEndedAtCap, boardReadWholeEver } from "./boardCursor";

const database = vi.hoisted(() => ({ getDb: vi.fn() }));
// POOL-split (1 Jan 2027): the catalog store opens the jobs' pool, so the mock answers for that export too - the same
// fake database, because these tests are about the store's behaviour, not about which pool served it.
vi.mock("../db", () => ({ getDb: database.getDb, getJobDb: () => database.getDb() }));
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
      { id: 1, companyId: 3, sourceId: 7, externalId: "1", title: "Original engineer", lastSeenAt: BEFORE, lastFullReadAt: BEFORE, closedAt: null },
      { id: 3, companyId: 3, sourceId: 7, externalId: "removed", title: "Previously open", lastSeenAt: BEFORE, lastFullReadAt: BEFORE, closedAt: null },
    ]],
  ]);
}

const fullResponse = (etag: string | null = '"replacement"', ids = [1, 2]) => new Response(JSON.stringify({ jobs: ids.map(id => ({
  id, title: `Replacement role ${id}`, absolute_url: `https://careers.example.test/jobs/${id}`,
})) }), { headers: etag ? { etag } : {} });

describe("OPS-dead-source-holds: a sweep may not undo a person's dead mark", () => {
  const deadRow = { ...source, status: "dead" as const, lastFailure: "404 Not Found on https://jobs.ashbyhq.com/infinite" };

  // The race this closes: three rows marked dead at 09:0x read back as `failing` at 11:22 carrying the reader's own
  // failure string. The sweep had selected them before the mark landed, and its failure write won.
  it("a failure write that loses the race leaves the row dead and its reason untouched", async () => {
    const fixture = fixtureFor(deadRow);
    database.getDb.mockResolvedValue(fixture.db);
    const store = await createDrizzleCatalogSyncStore();
    await store.markFetchFailed(source, NOW, "lasting: http_error (status 404)");
    expect(fixture.rows(companyJobSources)).toEqual(fixtureFor(deadRow).rows(companyJobSources));
  });

  it("a note-only failure leaves a dead row alone too", async () => {
    const fixture = fixtureFor(deadRow);
    database.getDb.mockResolvedValue(fixture.db);
    const store = await createDrizzleCatalogSyncStore();
    await store.noteFetchFailure(source, "429 Too Many Requests", NOW);
    expect(fixture.rows(companyJobSources)).toEqual(fixtureFor(deadRow).rows(companyJobSources));
  });

  it("a live row still records its failure, so the guard is about dead and nothing else", async () => {
    const fixture = fixtureFor();
    database.getDb.mockResolvedValue(fixture.db);
    const store = await createDrizzleCatalogSyncStore();
    await store.markFetchFailed(source, NOW, "lasting: http_error (status 404)");
    const [row] = fixture.rows(companyJobSources);
    expect(row).toMatchObject({ status: "failing", lastFailure: "lasting: http_error (status 404)" });
  });
});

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
    if (response === "failure") expect(fixture.rows(catalogJobs)).toEqual(fixtureFor().rows(catalogJobs));
    // A 304 is the board's complete list, unchanged: the postings are still on it, so they are still seen and
    // lastSeenAt moves to this pass. Nothing else about the row moves.
    if (response === "304") expect(fixture.rows(catalogJobs)).toEqual(fixtureFor().rows(catalogJobs).map(row => ({ ...row, lastSeenAt: NOW })));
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
    // One statement carries both jobs, one closes the job the board dropped and one updates the source
    // (JOBS-catalog-sync-scale). Both jobs were written, and writing stamps lastSeenAt, so no sighting statement
    // follows (JOBS-last-seen marks only the unchanged postings, Refs #5628).
    expect(events).toEqual(["lock", "insert", "update", "update"]);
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

// JOBS-accumulate (owner, 23 Dec 2026): measured live on Genpact and Salesforce. The reader returned cursor:120, the
// store ran it through the entity-tag parser, the parser dropped it, and the page then said "complete" over 120 of
// 2,000 postings while the next sweep started at the top and never accumulated. The bug lived across the boundary
// between the publication and the stored row, so this is the round trip, not either end of it.
describe("a resume cursor survives the round trip into the stored row (JOBS-accumulate)", () => {
  it("keeps our own cursor verbatim instead of dropping it as a non-entity-tag", async () => {
    const fixture = fixtureFor();
    database.getDb.mockResolvedValue(fixture.db);
    const store = await createDrizzleCatalogSyncStore();
    const jobs = [{ companyId: 3, sourceId: 7, externalId: "1", title: "Engineer", rawLocation: "Pune", locations: ["Pune"], workMode: "onsite" as const, department: null, jobFunction: null, level: 5, applyUrl: "https://careers.example.test/jobs/1", snippet: "", publishedAt: null, employmentType: null, salaryMin: null, salaryMax: null, salaryCurrency: null, salaryPeriod: null, dedupeKey: null }];
    await store.applyFetch(source, { notModified: false, jobs, etag: "cursor:120", whole: false }, NOW);
    // JOBS-absence-by-pass: the stored value now carries the pass stamp beside the cursor it belongs to.
    expect(fixture.rows(companyJobSources)[0].etag).toBe(`cursor:120@pass:${NOW.toISOString()}`);
  });

  it("keeps a provider's validator untouched, and refuses a value that is neither", () => {
    expect(nextStoredEtag(null, { notModified: false, etag: 'W/"abc"' }, NOW)).toBe('W/"abc"');
    expect(nextStoredEtag(null, { notModified: false, etag: "garbage" }, NOW)).toBeNull();
    // A board that does not accumulate keeps the old rule: no validator, no tag.
    expect(nextStoredEtag('W/"old"', { notModified: false, etag: null }, NOW)).toBeNull();
  });

  it("records a landed pass and keeps it while the next pass runs", () => {
    const afterWhole = nextStoredEtag("cursor:120", { notModified: false, etag: null, passComplete: true }, NOW);
    expect(afterWhole).toBe(`done:${NOW.getTime()}`);
    expect(nextStoredEtag(afterWhole, { notModified: false, etag: "cursor:240" }, NOW))
      .toBe(`cursor:240@pass:${NOW.toISOString()}@done:${NOW.getTime()}`);
    expect(nextStoredEtag(`cursor:240@done:${NOW.getTime()}`, { notModified: true, etag: null }, NOW))
      .toBe(`cursor:240@done:${NOW.getTime()}`);
  });

  it("records a cap end as its own fact, which is not a whole read", () => {
    // JOBS-absence-by-pass (owner, 25 Dec 2026): the cap end is remembered, because a cleared cursor on its own reads as
    // complete on the company page. `cap:` says the pass ended at a provider ceiling; it is not `done:`.
    const atCap = "cursor:2000@pass:2026-12-24T04:00:00.000Z";
    expect(nextStoredEtag(atCap, { notModified: false, etag: null, whole: false, passComplete: "cap" }, NOW)).toBe(`cap:${NOW.getTime()}`);
    expect(boardEndedAtCap(`cap:${NOW.getTime()}`)).toBe(true);
    expect(boardReadWholeEver(`cap:${NOW.getTime()}`)).toBe(false);
    expect(boardPassOf(`cap:${NOW.getTime()}`)).toEqual({ resumesAt: null, passStartedAt: null, wholePassAt: null, capAt: NOW.getTime() });
    // A genuine full read is untouched by any of this.
    expect(nextStoredEtag(atCap, { notModified: false, etag: null, passComplete: true }, NOW)).toBe(`done:${NOW.getTime()}`);
    // And a new pass in flight supersedes the cap marker: the pass that ended at the cap is history once a new one runs.
    expect(nextStoredEtag(`cap:${NOW.getTime()}`, { notModified: false, etag: "cursor:20", whole: false }, NOW))
      .toBe(`cursor:20@pass:${NOW.toISOString()}`);
  });

  it("records a cap end as a cap, and never as a board read in full", () => {
    // JOBS-absence-by-pass (owner, 25 Dec 2026): a board of exactly the cap cannot be told from a truncated one, so a
    // cap end clears the cursor and must not set the "read whole" marker. It records the cap instead, because a row
    // that carries nothing reads on the company page as "no pass in flight", which is complete. The Genpact board is
    // the one this is measured on: the page said complete over 1,185 postings, and two hours later the same board had
    // given 1,274.
    const atCap = "cursor:4680@pass:2026-12-24T04:00:00.000Z";
    // The shape the Workday reader actually publishes: no cursor, not whole, ended at the cap.
    expect(nextStoredEtag(atCap, { notModified: false, etag: null, whole: false, passComplete: "cap" }, NOW)).toBe(`cap:${NOW.getTime()}`);
    // And the cap holds even when the publication says nothing about `whole`, which publicationReadWhole reads as whole.
    expect(nextStoredEtag(atCap, { notModified: false, etag: null, passComplete: "cap" }, NOW)).toBe(`cap:${NOW.getTime()}`);
    // A board read whole before keeps that marker and gains the cap beside it.
    expect(nextStoredEtag(`${atCap}@done:${NOW.getTime() - 1000}`, { notModified: false, etag: null, passComplete: "cap" }, NOW))
      .toBe(`done:${NOW.getTime() - 1000}@cap:${NOW.getTime()}`);
    // The board's own end still records the pass, whichever way the reader names it.
    expect(nextStoredEtag(atCap, { notModified: false, etag: null, passComplete: "end" }, NOW)).toBe(`done:${NOW.getTime()}`);
  });

  it("keeps a whole pass landing after a cap end as the last pass (JOBS-workday-count-unobservable, D-1283)", () => {
    // A cap end and a whole pass both leave their stamp; only the newer one is the last pass, and the listing must not
    // keep calling a board capped after it was read whole since.
    expect(boardEndedAtCap(`done:${NOW.getTime() - 1000}@cap:${NOW.getTime()}`)).toBe(true);
    expect(boardEndedAtCap(`done:${NOW.getTime()}@cap:${NOW.getTime() - 1000}`)).toBe(false);
    expect(boardEndedAtCap("done:1766551200000")).toBe(false);
    expect(boardEndedAtCap("cursor:240@pass:2026-12-24T04:00:00.000Z")).toBe(false);
  });
});

describe("a publication writes only what changed (JOBS-catalog-sync-scale, D-503 (5))", () => {
  const job = (id: number, title = `Role ${id}`, change: Partial<CatalogJobUpsert> = {}): CatalogJobUpsert => ({
    companyId: 3, sourceId: 7, externalId: String(id), title, rawLocation: "Pune", locations: ["Pune"], workMode: "onsite",
    department: "Engineering", jobFunction: "Engineering", level: 5, applyUrl: `https://careers.example.test/jobs/${id}`,
    snippet: "Build things.", publishedAt: "2026-12-01T09:30:00.000Z",
    employmentType: null, salaryMin: null, salaryMax: null, salaryCurrency: null, salaryPeriod: null, dedupeKey: null,
    ...change,
  });
  const stored = (id: number, change: Partial<StoredCatalogJob> = {}): StoredCatalogJob => {
    const from = job(id);
    return {
      id: 1000 + id, externalId: from.externalId, title: from.title, rawLocation: from.rawLocation, locations: JSON.stringify(from.locations),
      workMode: from.workMode, department: from.department, jobFunction: from.jobFunction, level: from.level, applyUrl: from.applyUrl,
      snippet: from.snippet, publishedAt: new Date("2026-12-01T09:30:00.000Z"), closedAt: null,
      employmentType: from.employmentType, salaryMin: from.salaryMin, salaryMax: from.salaryMax,
      salaryCurrency: from.salaryCurrency, salaryPeriod: from.salaryPeriod, dedupeKey: from.dedupeKey, ...change,
    };
  };

  it("leaves a job the board returns exactly as stored, and writes an edited, new or reopened one", () => {
    const plan = planCatalogPublication(
      [stored(1), stored(2), stored(3, { closedAt: new Date("2026-11-30T00:00:00Z") }), stored(4)],
      [job(1), job(2, "Role 2, renamed"), job(3), job(5)],
      undefined, true, NO_PASS,
    );
    expect(plan.write.map(row => row.externalId)).toEqual(["2", "3", "5"]);
    expect(plan.closeIds).toEqual([1004]);
    expect(plan.unchanged).toBe(1);
  });

  it.each<[string, Partial<StoredCatalogJob>]>([
    ["title", { title: "Other" }], ["raw location", { rawLocation: null }], ["locations", { locations: '["Mumbai"]' }],
    ["work mode", { workMode: "remote" }], ["department", { department: null }], ["job function", { jobFunction: "Sales" }],
    ["level", { level: 6 }], ["apply link", { applyUrl: "https://careers.example.test/jobs/other" }], ["summary", { snippet: "Other." }],
    ["posted date", { publishedAt: new Date("2026-12-02T09:30:00.000Z") }], ["missing posted date", { publishedAt: null }],
  ])("writes a job whose stored %s differs", (_name, change) => {
    expect(planCatalogPublication([stored(1, change)], [job(1)], undefined, true, NO_PASS).write).toHaveLength(1);
  });

  it("reads a posted date inside the same stored second as unchanged, and a board's repeated id as its last copy", () => {
    expect(planCatalogPublication([stored(1, { publishedAt: new Date("2026-12-01T09:30:00.000Z") })], [{ ...job(1), publishedAt: "2026-12-01T09:30:00.400Z" }], undefined, true, NO_PASS).write).toEqual([]);
    expect(planCatalogPublication([stored(1, { publishedAt: null })], [{ ...job(1), publishedAt: null }], undefined, true, NO_PASS).write).toEqual([]);
    const plan = planCatalogPublication([], [job(1, "First copy"), job(1, "Last copy")], undefined, true, NO_PASS);
    expect(plan.write.map(row => row.title)).toEqual(["Last copy"]);
  });

  it("D-761: rewrites a stored row over the 20-location contract when the board returns its clamped list", () => {
    const places = Array.from({ length: 23 }, (_, index) => `Place ${index + 1}`);
    const incoming = toUpsert(source, {
      externalId: "1", title: "Role 1", rawLocation: "Pune", locations: places, workMode: "onsite",
      department: "Engineering", applyUrl: "https://careers.example.test/jobs/1", snippet: "Build things.",
      publishedAt: "2026-12-01T09:30:00.000Z",
    });
    const row: StoredCatalogJob = {
      id: 1001, externalId: incoming.externalId, title: incoming.title, rawLocation: incoming.rawLocation,
      locations: JSON.stringify(places), workMode: incoming.workMode, department: incoming.department,
      jobFunction: incoming.jobFunction, level: incoming.level, applyUrl: incoming.applyUrl, snippet: incoming.snippet,
      publishedAt: new Date(incoming.publishedAt!), closedAt: null, employmentType: incoming.employmentType,
      salaryMin: incoming.salaryMin, salaryMax: incoming.salaryMax, salaryCurrency: incoming.salaryCurrency,
      salaryPeriod: incoming.salaryPeriod, dedupeKey: incoming.dedupeKey,
    };
    const plan = planCatalogPublication([row], [incoming], undefined, true, NO_PASS);
    expect(plan.write.map(entry => entry.externalId)).toEqual(["1"]);
    expect(plan.write[0]?.locations).toEqual(places.slice(0, 20));
  });

  it("never closes a row that is already closed, and closes nothing when the board returns every open job", () => {
    const closedAt = new Date("2026-11-30T00:00:00Z");
    expect(planCatalogPublication([stored(1, { closedAt }), stored(2)], [job(2)], undefined, true, NO_PASS).closeIds).toEqual([]);
    expect(planCatalogPublication([stored(1), stored(2)], [], undefined, true, NO_PASS).closeIds).toEqual([1001, 1002]);
  });

  // JOBS-absence-by-pass (owner, 24 Dec 2026): a partial read cannot prove a posting is gone, so a row is retired only
  // on the read that completes a pass begun after that row was last seen. No clock decides it.
  it("keeps a row unseen for ten hours on a partial read that has not completed a pass", () => {
    const row = stored(1, { lastSeenAt: new Date(NOW.getTime() - 10 * 3_600_000) });
    const passBegunTwentyHoursAgo = { startedAt: new Date(NOW.getTime() - 20 * 3_600_000), completed: false };
    expect(planCatalogPublication([row], [], NOW, false, passBegunTwentyHoursAgo).closeIds).toEqual([]);
    expect(planCatalogPublication([row], [], NOW, false, NO_PASS)).toEqual({ write: [], closeIds: [], unchanged: 0 });
  });

  it("retires that row on the read that completes a pass begun after it was last seen", () => {
    const row = stored(1, { lastSeenAt: new Date(NOW.getTime() - 10 * 3_600_000) });
    const plan = planCatalogPublication([row], [], NOW, false, { startedAt: new Date(NOW.getTime() - 9 * 3_600_000), completed: true });
    expect(plan.closeIds).toEqual([1001]);
  });

  it("keeps a row the completed pass walked past and found", () => {
    const seenDuringThePass = stored(1, { lastSeenAt: new Date(NOW.getTime() - 2 * 3_600_000) });
    const plan = planCatalogPublication([seenDuringThePass], [], NOW, false, { startedAt: new Date(NOW.getTime() - 9 * 3_600_000), completed: true });
    expect(plan.closeIds).toEqual([]);
  });

  it("still closes every unseen row when one read covers the board end to end", () => {
    const rows = [stored(1, { lastSeenAt: new Date(NOW.getTime() - 3_600_000) }), stored(2)];
    expect(planCatalogPublication(rows, [], NOW, true, NO_PASS).closeIds).toEqual([1001, 1002]);
  });

  /** The production store over the in-memory database, counting the statements a publication sends. */
  async function publish(jobs: CatalogJobUpsert[], seed: ReturnType<typeof stored>[] = [], options: { writeChunk?: number } = {}) {
    const fixture = createInMemoryDrizzle([
      [companyJobSources, [{ ...source, createdAt: BEFORE, updatedAt: BEFORE }]],
      [catalogJobs, seed.map(row => ({ ...row, companyId: 3, sourceId: 7, lastSeenAt: BEFORE, firstSeenAt: BEFORE, createdAt: BEFORE, updatedAt: BEFORE }))],
    ]);
    const statements = { insert: 0, insertedRows: 0, update: 0 };
    const transaction = <T>(run: (tx: Omit<typeof fixture.db, "transaction">) => Promise<T>) => fixture.db.transaction(tx => run({
      ...tx,
      insert: table => {
        const builder = tx.insert(table);
        return { values: (input: Parameters<typeof builder.values>[0]) => { statements.insert += 1; statements.insertedRows += Array.isArray(input) ? input.length : 1; return builder.values(input); } };
      },
      update: table => { statements.update += 1; return tx.update(table); },
    }));
    database.getDb.mockResolvedValue({ ...fixture.db, transaction });
    const store = await createDrizzleCatalogSyncStore(options);
    const outcome = await store.applyFetch(source, { notModified: false, jobs, etag: '"next"' }, NOW);
    return { fixture, statements, outcome, store };
  }

  it("a board of 1,000 jobs with 10 edits, 5 new and 5 gone writes 15 rows in one statement and closes 5 in one", async () => {
    const seed = Array.from({ length: 1000 }, (_, index) => stored(index + 1));
    const board = [
      ...Array.from({ length: 995 }, (_, index) => (index < 10 ? job(index + 1, `Role ${index + 1}, edited`) : job(index + 1))),
      ...Array.from({ length: 5 }, (_, index) => job(2000 + index)),
    ];
    const { fixture, statements, outcome } = await publish(board, seed);
    expect(outcome).toEqual({ applied: true, closed: 5, count: 1000 });
    // One insert for the 15 written jobs; one update closes the 5 dropped jobs, one updates the source, and
    // one sighting statement per write chunk over the 985 postings the read returned unchanged.
    // Five sighting statements over the 1,000 rows, five full-read statements over the same rows (JOBS-full-read), one
    // content write and the source row.
    expect(statements).toEqual({ insert: 1, insertedRows: 15, update: 12 });
    const rows = fixture.rows(catalogJobs);
    expect(rows.filter(row => row.closedAt === null)).toHaveLength(1000);
    expect(rows.filter(row => row.closedAt !== null).map(row => row.externalId)).toEqual(["996", "997", "998", "999", "1000"]);
    expect(rows.find(row => row.externalId === "1")).toMatchObject({ id: 1001, title: "Role 1, edited", updatedAt: NOW, lastSeenAt: NOW, firstSeenAt: BEFORE, createdAt: BEFORE });
    // An unchanged job is not written at all - but it was seen, so its sighting moves and its edit stamp does not.
    expect(rows.find(row => row.externalId === "500")).toMatchObject({ title: "Role 500", updatedAt: BEFORE, lastSeenAt: NOW });
    expect(rows.find(row => row.externalId === "2000")).toMatchObject({ title: "Role 2000", firstSeenAt: NOW, closedAt: null });
    expect(fixture.rows(companyJobSources)[0]).toMatchObject({ lastCount: 1000, lastFetchedAt: NOW, etag: '"next"' });
  });

  it("a replayed publication writes no job: only the source row is updated", async () => {
    const seed = Array.from({ length: 50 }, (_, index) => stored(index + 1));
    const { fixture, statements, outcome } = await publish(seed.map((_, index) => job(index + 1)), seed);
    expect(outcome).toEqual({ applied: true, closed: 0, count: 50 });
    // The source row and one sighting statement: a replayed publication still marks the postings as seen.
    // The source row, the sighting, and the full read that listed the same postings.
    expect(statements).toEqual({ insert: 0, insertedRows: 0, update: 3 });
    expect(fixture.rows(catalogJobs).every(row => (row.updatedAt as Date).getTime() === BEFORE.getTime())).toBe(true);
  });

  it("a reopened job is written with its close cleared and keeps its row id", async () => {
    const { fixture, statements } = await publish([job(1)], [stored(1, { closedAt: BEFORE })]);
    // The write that reopens it stamps lastSeenAt, so only the source row is updated besides.
    expect(statements).toEqual({ insert: 1, insertedRows: 1, update: 1 });
    expect(fixture.rows(catalogJobs)).toHaveLength(1);
    expect(fixture.rows(catalogJobs)[0]).toMatchObject({ id: 1001, closedAt: null, lastSeenAt: NOW });
  });

  it("splits a large change into bounded statements", async () => {
    const first = await publish(Array.from({ length: 2 * JOB_CATALOG_WRITE_CHUNK + 50 }, (_, index) => job(index + 1)));
    // Three inserts and the source row. A new posting is written once: the insert stamps its lastSeenAt, so it is
    // not marked seen a second time (Refs #5628: a 1,000-job board's first read was 1,000 inserts and 1,000 updates).
    expect(first.statements).toEqual({ insert: 3, insertedRows: 2 * JOB_CATALOG_WRITE_CHUNK + 50, update: 1 });
    const second = await publish([], Array.from({ length: 2 * JOB_CATALOG_CLOSE_CHUNK + 1 }, (_, index) => stored(index + 1)));
    expect(second.outcome).toEqual({ applied: true, closed: 2 * JOB_CATALOG_CLOSE_CHUNK + 1, count: 0 });
    // Three closing statements and the source row.
    expect(second.statements).toEqual({ insert: 0, insertedRows: 0, update: 4 });
    expect(second.fixture.rows(catalogJobs).every(row => row.closedAt !== null)).toBe(true);
  });

  it("counts a board's repeated id once, so the stored count equals the open rows", async () => {
    const { fixture, outcome } = await publish([job(1, "First copy"), job(1, "Last copy"), job(2)]);
    expect(outcome).toEqual({ applied: true, closed: 0, count: 2 });
    expect(fixture.rows(catalogJobs).map(row => row.title)).toEqual(["Last copy", "Role 2"]);
    expect(fixture.rows(companyJobSources)[0].lastCount).toBe(2);
  });
});

describe("one job shows once and the company's own board wins (JOBS-search-scale, section 4.4)", () => {
  const incoming = (externalId: string, dedupeKey: string | null, change: Partial<CatalogJobUpsert> = {}): CatalogJobUpsert => ({
    companyId: 3, sourceId: 7, externalId, title: `Role ${externalId}`, rawLocation: "Pune", locations: ["Pune"], workMode: "onsite",
    department: "Engineering", jobFunction: "Engineering", level: 5, applyUrl: `https://careers.example.test/jobs/${externalId}`,
    snippet: "Build things.", publishedAt: "2026-12-01T09:30:00.000Z",
    employmentType: null, salaryMin: null, salaryMax: null, salaryCurrency: null, salaryPeriod: null, dedupeKey, ...change,
  });
  const other = { id: 501, sourceId: 9, ownBoard: false, dedupeKey: "k1" };

  it("keeps one copy per dedupeKey within a board (newest published, then lowest external id) and passes keyless jobs through", () => {
    const plan = planCatalogDedupe({
      ourSource: { sourceId: 7, ownBoard: false }, otherOpen: [],
      incoming: [
        incoming("a", "k1", { publishedAt: "2026-12-01T09:30:00.000Z" }),
        incoming("b", "k1", { publishedAt: "2026-12-02T09:30:00.000Z" }),
        incoming("c", "k1", { publishedAt: null }),
        incoming("d", null), incoming("e", null),
      ],
    });
    expect(plan.effectiveJobs.map(job => job.externalId).sort()).toEqual(["b", "d", "e"]);
    expect(plan.closeOtherIds).toEqual([]);
    expect(planCatalogDedupe({ ourSource: { sourceId: 7, ownBoard: false }, otherOpen: [], incoming: [incoming("x", "k2"), incoming("y", "k2")] }).effectiveJobs.map(job => job.externalId)).toEqual(["x"]);
  });

  it("keeps the company's own board over another source and closes the other source's open duplicate", () => {
    const ours = planCatalogDedupe({ ourSource: { sourceId: 7, ownBoard: true }, incoming: [incoming("a", "k1")], otherOpen: [other] });
    expect(ours.effectiveJobs.map(job => job.externalId)).toEqual(["a"]);
    expect(ours.closeOtherIds).toEqual([501]);
    const theirs = planCatalogDedupe({ ourSource: { sourceId: 7, ownBoard: false }, incoming: [incoming("a", "k1")], otherOpen: [{ ...other, ownBoard: true }] });
    expect(theirs.effectiveJobs).toEqual([]);
    expect(theirs.closeOtherIds).toEqual([]);
  });

  it("breaks a tie between two non-own sources by the lower source id", () => {
    const winner = planCatalogDedupe({ ourSource: { sourceId: 5, ownBoard: false }, incoming: [incoming("a", "k1")], otherOpen: [{ id: 600, sourceId: 6, ownBoard: false, dedupeKey: "k1" }] });
    expect(winner.effectiveJobs.map(job => job.externalId)).toEqual(["a"]);
    expect(winner.closeOtherIds).toEqual([600]);
    const loser = planCatalogDedupe({ ourSource: { sourceId: 5, ownBoard: false }, incoming: [incoming("a", "k1")], otherOpen: [{ id: 400, sourceId: 4, ownBoard: false, dedupeKey: "k1" }] });
    expect(loser.effectiveJobs).toEqual([]);
    expect(loser.closeOtherIds).toEqual([]);
  });

  it("a publication closes another source's open duplicate row for the same dedupe key and stores its own", async () => {
    const otherSource = { ...source, id: 9, boardToken: "fictional-other", evidenceUrl: "https://other.example.test" };
    const duplicate = {
      id: 7001, companyId: 3, sourceId: 9, externalId: "other-1", title: "Role a", rawLocation: "Pune", locations: '["Pune"]',
      workMode: "onsite", department: "Engineering", jobFunction: "Engineering", level: 5, applyUrl: "https://other.example.test/jobs/a",
      snippet: "Build things.", publishedAt: new Date("2026-12-01T09:30:00.000Z"), closedAt: null, dedupeKey: "k1",
      employmentType: null, salaryMin: null, salaryMax: null, salaryCurrency: null, salaryPeriod: null,
      lastSeenAt: BEFORE, firstSeenAt: BEFORE, createdAt: BEFORE, updatedAt: BEFORE,
    };
    const fixture = createInMemoryDrizzle([
      [companyJobSources, [{ ...source, createdAt: BEFORE, updatedAt: BEFORE }, { ...otherSource, createdAt: BEFORE, updatedAt: BEFORE }]],
      [catalogJobs, [duplicate]],
    ]);
    database.getDb.mockResolvedValue(fixture.db);
    const store = await createDrizzleCatalogSyncStore();
    const outcome = await store.applyFetch(source, { notModified: false, jobs: [incoming("a", "k1")], etag: '"next"' }, NOW);
    expect(outcome).toEqual({ applied: true, closed: 0, count: 1 });
    const rows = fixture.rows(catalogJobs);
    expect(rows.find(row => row.id === 7001)?.closedAt).toEqual(NOW);
    expect(rows.find(row => row.sourceId === 7)).toMatchObject({ externalId: "a", dedupeKey: "k1", closedAt: null });
  });
});

describe("OPS-catalog-deadlock: the cross-source close runs after the commit, not inside it", () => {
  // Two sweeps took catalogJobs rows in opposite orders: A held source 7 and wrote source 9's row, B held 9 and wrote
  // 7's. The close now leaves the per-source transaction and runs in ascending id after it commits (Sentry
  // SKIPWAIT-BACKEND-33). These pin the two properties that would silently disappear if someone moved it back.
  const otherSource = { ...source, id: 9, boardToken: "fictional-other", evidenceUrl: "https://other.example.test" };
  const incoming = (externalId: string, dedupeKey: string | null): CatalogJobUpsert => ({
    companyId: 3, sourceId: 7, externalId, title: "Role a", rawLocation: "Pune", locations: ["Pune"], workMode: "onsite" as const,
    department: null, jobFunction: null, level: 5, applyUrl: "https://careers.example.test/jobs/a", snippet: "Build things.",
    publishedAt: new Date("2026-12-01T09:30:00.000Z"), employmentType: null, salaryMin: null, salaryMax: null,
    salaryCurrency: null, salaryPeriod: null, dedupeKey,
  });
  const duplicate = {
    id: 7001, companyId: 3, sourceId: 9, externalId: "other-1", title: "Role a", rawLocation: "Pune", locations: '["Pune"]',
    workMode: "onsite", department: "Engineering", jobFunction: "Engineering", level: 5, applyUrl: "https://other.example.test/jobs/a",
    snippet: "Build things.", publishedAt: new Date("2026-12-01T09:30:00.000Z"), closedAt: null, dedupeKey: "k1",
    employmentType: null, salaryMin: null, salaryMax: null, salaryCurrency: null, salaryPeriod: null,
    lastSeenAt: BEFORE, firstSeenAt: BEFORE, createdAt: BEFORE, updatedAt: BEFORE,
  };
  const fixtureFor = () => createInMemoryDrizzle([
    [companyJobSources, [{ ...source, createdAt: BEFORE, updatedAt: BEFORE }, { ...otherSource, createdAt: BEFORE, updatedAt: BEFORE }]],
    [catalogJobs, [duplicate]],
  ]);

  it("leaves another source's row open when the transaction returns, and closes it only afterwards", async () => {
    const fixture = fixtureFor();
    let closedAtInsideTransaction: unknown = "the transaction never ran";
    const observed = {
      ...fixture.db,
      transaction: (run: Parameters<typeof fixture.db.transaction>[0]) => fixture.db.transaction(async tx => {
        const result = await run(tx);
        // Read at the last instant before the commit: if the close were still inside the transaction, the row would
        // already be closed here. This is the assertion that fails if the call moves back in.
        closedAtInsideTransaction = fixture.rows(catalogJobs).find(row => row.id === 7001)?.closedAt;
        return result;
      }),
    };
    database.getDb.mockResolvedValue(observed);
    const store = await createDrizzleCatalogSyncStore();
    const outcome = await store.applyFetch(source, { notModified: false, jobs: [incoming("a", "k1")], etag: '"next"' }, NOW);
    expect(outcome).toEqual({ applied: true, closed: 0, count: 1 });
    expect(closedAtInsideTransaction).toBeNull();
    expect(fixture.rows(catalogJobs).find(row => row.id === 7001)?.closedAt).toEqual(NOW);
  });

  it("a second sync leaves the first close timestamp where it was", async () => {
    const fixture = fixtureFor();
    database.getDb.mockResolvedValue(fixture.db);
    const store = await createDrizzleCatalogSyncStore();
    await store.applyFetch(source, { notModified: false, jobs: [incoming("a", "k1")], etag: '"next"' }, NOW);
    const later = new Date("2026-12-06T13:00:00Z");
    await store.applyFetch(source, { notModified: false, jobs: [incoming("a", "k1")], etag: '"next2"' }, later);
    // The close is guarded by isNull(closedAt), so a second pass cannot move the timestamp or reopen the row.
    expect(fixture.rows(catalogJobs).find(row => row.id === 7001)?.closedAt).toEqual(NOW);
  });
});

describe("a not-modified sync re-parses stored places (JOBS-1930-location-reparse, D-595)", () => {
  const storedJob = (id: number, change: Partial<StoredCatalogJob> = {}): StoredCatalogJob => ({
    id: 1000 + id, externalId: String(id), title: `Role ${id}`, rawLocation: "Pune", locations: '["Pune"]', workMode: "onsite",
    department: "Engineering", jobFunction: "Engineering", level: 5, applyUrl: `https://careers.example.test/jobs/${id}`,
    snippet: "Build things.", publishedAt: new Date("2026-12-01T09:30:00.000Z"), closedAt: null,
    employmentType: null, salaryMin: null, salaryMax: null, salaryCurrency: null, salaryPeriod: null,
    dedupeKey: computeJobDedupeKey({ companyId: 3, title: `Role ${id}`, locations: ["Pune"], rawLocation: "Pune", applyUrl: `https://careers.example.test/jobs/${id}` }),
    ...change,
  });
  const seedRow = (row: StoredCatalogJob) => ({ ...row, companyId: 3, sourceId: 7, lastSeenAt: BEFORE, firstSeenAt: BEFORE, createdAt: BEFORE, updatedAt: BEFORE });
  const fixtureWith = (rows: StoredCatalogJob[]) => createInMemoryDrizzle([
    [companyJobSources, [{ ...source, createdAt: BEFORE, updatedAt: BEFORE }]],
    [catalogJobs, rows.map(seedRow)],
  ]);

  it("re-parses a stored row the current parser reads differently and writes only that row", async () => {
    const changed = storedJob(1, { rawLocation: "Remote in the US, Canada", locations: '["in the US, Canada"]', workMode: "remote", dedupeKey: "old-key" });
    const same = storedJob(2);
    const closed = storedJob(3, { rawLocation: "Remote in the US", locations: '["in the US"]', workMode: "remote", closedAt: BEFORE });
    const fixture = fixtureWith([changed, same, closed]);
    database.getDb.mockResolvedValue(fixture.db);
    const store = await createDrizzleCatalogSyncStore();
    expect(await store.applyFetch(source, { notModified: true }, NOW)).toEqual({ applied: true, closed: 0, count: 2 });
    const rows = fixture.rows(catalogJobs);
    expect(rows.find(row => row.id === 1001)).toMatchObject({
      locations: '["US","Canada"]', workMode: "remote", updatedAt: NOW, closedAt: null,
      dedupeKey: computeJobDedupeKey({ companyId: 3, title: "Role 1", locations: ["US", "Canada"], rawLocation: "Remote in the US, Canada", applyUrl: "https://careers.example.test/jobs/1" }),
    });
    expect(rows.find(row => row.id === 1001)?.dedupeKey).not.toBe("old-key");
    // The row the parser reads the same is not rewritten, but the 304 did return it: lastSeenAt moves.
    expect(rows.find(row => row.id === 1002)).toEqual({ ...seedRow(same), lastSeenAt: NOW });
    expect(rows.find(row => row.id === 1003)).toEqual(seedRow(closed));
    expect(fixture.rows(companyJobSources)[0]).toMatchObject({ etag: source.etag, lastCount: 2, status: "verified", lastFetchedAt: NOW });
  });

  it("writes no job content on a 304, sights the rows the board still holds, and writes nothing at all when none are stored", async () => {
    const same = storedJob(1);
    const fixture = fixtureWith([same]);
    database.getDb.mockResolvedValue(fixture.db);
    const store = await createDrizzleCatalogSyncStore();
    expect(await store.applyFetch(source, { notModified: true }, NOW)).toEqual({ applied: true, closed: 0, count: 2 });
    // The bytes are untouched and the sighting is the only write; it leaves updatedAt where it was.
    expect(fixture.rows(catalogJobs)).toEqual([{ ...seedRow(same), lastSeenAt: NOW }]);
    const empty = fixtureWith([]);
    database.getDb.mockResolvedValue(empty.db);
    const emptyStore = await createDrizzleCatalogSyncStore();
    expect(await emptyStore.applyFetch(source, { notModified: true }, NOW)).toEqual({ applied: true, closed: 0, count: 2 });
    expect(empty.rows(catalogJobs)).toEqual([]);
  });

  it("D-761: clamps an oversized stored row on a 304 even when rawLocation yields no new places", async () => {
    const places = Array.from({ length: 23 }, (_, index) => `Place ${index + 1}`);
    const oversized = storedJob(1, { rawLocation: null, locations: JSON.stringify(places), dedupeKey: "old-key" });
    const fixture = fixtureWith([oversized]);
    database.getDb.mockResolvedValue(fixture.db);
    const store = await createDrizzleCatalogSyncStore();
    await store.applyFetch(source, { notModified: true }, NOW);
    const row = fixture.rows(catalogJobs).find(entry => entry.id === 1001);
    expect(row?.locations).toBe(JSON.stringify(places.slice(0, 20)));
    expect(row?.dedupeKey).toBe(computeJobDedupeKey({
      companyId: 3, title: "Role 1", locations: places.slice(0, 20), rawLocation: null, applyUrl: "https://careers.example.test/jobs/1",
    }));
  });

  it("keeps office-derived places when rawLocation names only a work mode and still refreshes the mode", async () => {
    const row = storedJob(1, { rawLocation: "Hybrid", locations: '["Pune","Berlin"]', workMode: "onsite" });
    const fixture = fixtureWith([row]);
    database.getDb.mockResolvedValue(fixture.db);
    const store = await createDrizzleCatalogSyncStore();
    await store.applyFetch(source, { notModified: true }, NOW);
    expect(fixture.rows(catalogJobs)[0]).toMatchObject({ locations: '["Pune","Berlin"]', workMode: "hybrid", dedupeKey: row.dedupeKey, updatedAt: NOW });
  });

  // JOBS-1930-location-leftovers (D-769): a company or placeholder label the current parser drops clears the
  // stale stored places instead of keeping them; the live raw labels are "US - National" and "US - Premium".
  it("clears stale stored places when the current parser drops a company or placeholder label", async () => {
    const national = storedJob(1, { rawLocation: "US - National", locations: '["National"]', dedupeKey: "old-key" });
    const toro = storedJob(2, { rawLocation: "Toro", locations: '["Toro"]', dedupeKey: "old-key-2" });
    const fixture = fixtureWith([national, toro]);
    database.getDb.mockResolvedValue(fixture.db);
    const store = await createDrizzleCatalogSyncStore();
    await store.applyFetch(source, { notModified: true }, NOW);
    const rows = fixture.rows(catalogJobs);
    expect(rows.find(row => row.id === 1001)).toMatchObject({ locations: "[]", updatedAt: NOW });
    expect(rows.find(row => row.id === 1002)).toMatchObject({ locations: "[]", updatedAt: NOW });
    expect(rows.find(row => row.id === 1001)?.dedupeKey).toBe(computeJobDedupeKey({
      companyId: 3, title: "Role 1", locations: [], rawLocation: "US - National", applyUrl: "https://careers.example.test/jobs/1",
    }));
  });

  // Measured on aleph (Ashby) at 12:50 on 26 Dec 2026: 23 postings, 20 of them stating workplaceType "Remote" with
  // location "Americas", and all 23 stored "onsite" - this re-parse read the label, found no mode word in it, and
  // wrote its default. The board's mode and the board's country both survive a 304.
  it("keeps a board's own work mode and stated country when the location label names a region", async () => {
    const row = storedJob(1, { rawLocation: "Americas", locations: '["United States"]', workMode: "remote" });
    const ashby = { ...source, provider: "ashby" as const };
    const fixture = createInMemoryDrizzle([
      [companyJobSources, [{ ...ashby, createdAt: BEFORE, updatedAt: BEFORE }]],
      [catalogJobs, [seedRow(row)]],
    ]);
    database.getDb.mockResolvedValue(fixture.db);
    const store = await createDrizzleCatalogSyncStore();
    expect((await store.applyFetch(ashby, { notModified: true }, NOW)).applied).toBe(true);
    expect(fixture.rows(catalogJobs)[0]).toMatchObject({ locations: '["United States"]', workMode: "remote" });
  });

  // Lever states the mode in its payload but leaves the place to the label, so the places still re-parse and the
  // mode does not: the same split, one field narrower.
  it("still re-parses a board's places when only the mode is the board's to state", async () => {
    const row = storedJob(1, { rawLocation: "Pune", locations: '["Poona"]', workMode: "remote" });
    const lever = { ...source, provider: "lever" as const };
    const fixture = createInMemoryDrizzle([
      [companyJobSources, [{ ...lever, createdAt: BEFORE, updatedAt: BEFORE }]],
      [catalogJobs, [seedRow(row)]],
    ]);
    database.getDb.mockResolvedValue(fixture.db);
    const store = await createDrizzleCatalogSyncStore();
    expect((await store.applyFetch(lever, { notModified: true }, NOW)).applied).toBe(true);
    expect(fixture.rows(catalogJobs)[0]).toMatchObject({ locations: '["Pune"]', workMode: "remote" });
  });

  // JOBS-workday-work-mode (#5730): the Workday reader derives the mode from the label and its detail endpoint may
  // source it further; the generic re-parse would rewrite that sourced mode (e.g. "Remote Home-Based" -> onsite).
  it("keeps a Workday row's sourced mode when its location label names no mode", async () => {
    const row = storedJob(1, {
      rawLocation: "1702-HS Malaysia: Sunway Geo Tower Jalan, Selangor, Malaysia", locations: '["Malaysia"]', workMode: "remote",
    });
    const workday = { ...source, provider: "workday" as const };
    const fixture = createInMemoryDrizzle([
      [companyJobSources, [{ ...workday, createdAt: BEFORE, updatedAt: BEFORE }]],
      [catalogJobs, [seedRow(row)]],
    ]);
    database.getDb.mockResolvedValue(fixture.db);
    const store = await createDrizzleCatalogSyncStore();
    expect((await store.applyFetch(workday, { notModified: true }, NOW)).applied).toBe(true);
    expect(fixture.rows(catalogJobs)[0]).toMatchObject({ workMode: "remote" });
  });
});

// JOBS-absence-by-pass (owner, 24 Dec 2026): the pass stamp rides in the cursor value, so the reader carries it across
// slices without a new column, and the store can tell a finished pass from a slice that stopped partway.
describe("a cursor carries the pass it belongs to", () => {
  it("round-trips the offset and the stamp, and reads a bare cursor as no pass", () => {
    const began = new Date("2026-12-24T04:00:00.000Z");
    const value = boardCursorValue(2400, began);
    expect(value).toBe("cursor:2400@pass:2026-12-24T04:00:00.000Z");
    expect(boardCursorOffset(value)).toBe(2400);
    expect(boardPassStartedAt(value)?.toISOString()).toBe(began.toISOString());
    expect(boardCursorOffset("cursor:120")).toBe(120);
    expect(boardPassStartedAt("cursor:120")).toBeNull();
    expect(boardPassOf("cursor:2400@pass:2026-12-24T04:00:00.000Z@done:1766551200000")).toEqual({
      resumesAt: 2400, passStartedAt: began, wholePassAt: 1766551200000, capAt: null,
    });
  });

  it("completes a pass only when a resumed read came back with no cursor of its own", () => {
    const began = new Date("2026-12-24T04:00:00.000Z");
    const cursor = boardCursorValue(2400, began);
    expect(boardPassCompletion(cursor, { notModified: false, etag: null })).toEqual({ startedAt: began, completed: true });
    expect(boardPassCompletion(cursor, { notModified: false, etag: boardCursorValue(2520, began) }).completed).toBe(false);
    expect(boardPassCompletion(null, { notModified: false, etag: null }).completed).toBe(false);
    expect(boardPassCompletion(cursor, { notModified: false, etag: null, passComplete: "cap" }).completed).toBe(false);
    expect(boardPassCompletion(cursor, { notModified: false, etag: null, passComplete: "end" }).completed).toBe(true);
    expect(boardPassCompletion(cursor, { notModified: false, etag: null, passComplete: true }).completed).toBe(true);
  });
});

// JOBS-sync-busy-first (D-614 (3), (3b)): boards that gained a job lately are read first; quiet boards wait 3 hours,
// so reading busy boards first costs the job-board hosts no extra reads.
describe("busy boards first, quiet boards every 3 hours (D-614)", () => {
  const HOUR = 3_600_000;
  const at = (hoursAgo: number) => new Date(NOW.getTime() - hoursAgo * HOUR);
  const row = (id: number, hoursAgo: number | null, lastCount = 5) => ({ id, lastFetchedAt: hoursAgo === null ? null : at(hoursAgo), lastCount });
  const activity = (busy: number[], recent: number[] = busy): CatalogSourceActivity => ({ busy: new Set(busy), recent: new Set([...busy, ...recent]) });

  it("orders never-fetched boards, then busy boards, then the rest, oldest read first inside each", () => {
    const rows = [row(1, 5), row(2, 1), row(3, null), row(4, 2), row(5, 1.5)];
    expect(dueBusyFirst(rows, activity([2, 4], [1, 5]), NOW).map(r => r.id)).toEqual([3, 4, 2, 1, 5]);
  });

  it("reads a verified source the catalog has never synced before any board that was read and came back quiet", () => {
    // PERF-source-never-synced (owner 21 Dec 2026): a source created from a proof read held lastCount 29 and a
    // lastFetchedAt stamped at creation, so it was classified quiet (three hours' wait after a read that returned
    // nothing) and sorted behind every never-fetched and busy board. It read verified, held 29 roles, and stayed
    // empty on the site. The create path no longer stamps lastFetchedAt; this pins the consequence - the row sorts
    // first, not last, and is due at once rather than three hours later.
    const created = row(30, null, 29);
    const readAndQuiet = row(31, 1, 29);
    const busy = row(32, 1, 5);
    expect(isQuietCatalogSource(created, activity([]))).toBe(false);
    // The never-synced row is read first, ahead of a busy board that was read an hour ago.
    expect(dueBusyFirst([busy, readAndQuiet, created], activity([32]), NOW).map(r => r.id)).toEqual([30, 32]);
  });

  it("breaks ties by id", () => {
    expect(dueBusyFirst([row(9, 1), row(4, 1)], activity([9, 4]), NOW).map(r => r.id)).toEqual([4, 9]);
  });

  it("keeps a quiet board out until 3 hours after its last read", () => {
    const quiet = row(6, 2.5);
    expect(isQuietCatalogSource(quiet, activity([]))).toBe(true);
    expect(dueBusyFirst([quiet], activity([]), NOW)).toEqual([]);
    expect(dueBusyFirst([quiet], activity([]), new Date(NOW.getTime() + JOB_CATALOG_QUIET_REFRESH_MS))).toHaveLength(1);
    expect(dueBusyFirst([row(6, 3)], activity([]), NOW).map(r => r.id)).toEqual([6]);
  });

  it("never treats an empty, never-fetched or recently active board as quiet", () => {
    expect(isQuietCatalogSource(row(1, 1, 0), activity([]))).toBe(false);
    expect(isQuietCatalogSource({ id: 2, lastFetchedAt: at(1), lastCount: null }, activity([]))).toBe(false);
    expect(isQuietCatalogSource(row(3, null), activity([]))).toBe(false);
    expect(isQuietCatalogSource(row(4, 1), activity([], [4]))).toBe(false);
    expect(dueBusyFirst([row(1, 1, 0), row(4, 1)], activity([], [4]), NOW).map(r => r.id)).toEqual([1, 4]);
  });

  it("returns at most the batch limit", () => {
    expect(dueBusyFirst([row(1, 4), row(2, 3), row(3, 2)], activity([1, 2, 3]), NOW, 2).map(r => r.id)).toEqual([1, 2]);
  });

  it("the store reads job first-seen times: a busy board comes first and a quiet one waits", async () => {
    const sources = [
      { ...source, id: 11, boardToken: "steady", lastFetchedAt: at(2), lastCount: 4 },
      { ...source, id: 12, boardToken: "hiring", lastFetchedAt: at(1), lastCount: 4 },
      { ...source, id: 13, boardToken: "quiet", lastFetchedAt: at(1), lastCount: 4 },
    ];
    const job = (id: number, sourceId: number, firstSeenHoursAgo: number) => ({
      id, companyId: 3, sourceId, externalId: String(id), title: "Role", firstSeenAt: at(firstSeenHoursAgo), lastSeenAt: at(1), closedAt: null,
    });
    const fixture = createInMemoryDrizzle([
      [companyJobSources, sources.map(entry => ({ ...entry, createdAt: BEFORE, updatedAt: at(30 * 24) }))],
      [catalogJobs, [job(1, 11, 24 * 5), job(2, 12, 6), job(3, 13, 24 * 40)]],
    ]);
    database.getDb.mockResolvedValue(fixture.db);
    const store = await createDrizzleCatalogSyncStore();
    expect((await store.loadSources(NOW)).map(r => r.id)).toEqual([12, 11]);
    expect((await store.loadSources(new Date(NOW.getTime() + 2 * HOUR))).map(r => r.id)).toEqual([12, 11, 13]);
  });

  // JOBS-per-org-cadence (owner, 24 Dec 2026): a per-org board reads a posting page at a time (Deel's 218 measured
  // 219 s, 91% of a sweep's four-minute pot), so it waits six hours and every other board stays hourly.
  it("a per-org board waits six hours, and the run can name the one it did not read", async () => {
    const perOrgRead = at(2);
    const fixture = createInMemoryDrizzle([
      [companyJobSources, [
        { ...source, id: 21, provider: "careers_page", boardToken: "jobs.deel.com", lastFetchedAt: perOrgRead, lastCount: 218 },
        { ...source, id: 22, provider: "careers_page", boardToken: "jobs.other.example", lastFetchedAt: at(7), lastCount: 12 },
        { ...source, id: 23, lastFetchedAt: at(4), lastCount: 9 },
      ].map(entry => ({ ...entry, createdAt: BEFORE, updatedAt: at(30 * 24) }))],
      [catalogJobs, []],
    ]);
    database.getDb.mockResolvedValue(fixture.db);
    const store = await createDrizzleCatalogSyncStore();
    // Read two hours ago: not due. Seven hours ago: due. The greenhouse board four hours old is due hourly.
    expect((await store.loadSources(NOW)).map(r => r.id)).toEqual([22, 23]);
    expect(await store.heldForCadence(NOW)).toEqual([
      { provider: "careers_page", boardToken: "jobs.deel.com", lastFetchedAt: perOrgRead, nextDueAt: new Date(perOrgRead.getTime() + 6 * 60 * 60_000) },
    ]);
  });
});

// JOBS-last-seen (owner, 25 Dec 2026): writeJobs writes new, edited and reopened rows and nothing else, so an
// unchanged posting used to keep the lastSeenAt it was inserted with. The column recorded edits, not sightings,
// and the retire rule, best-bets ordering and a job page's validThrough all believed it. Measured on live: four
// boards synced at 10:00 while their postings carried lastSeenAt from 21 to 155 hours earlier.
describe("JOBS-last-seen: a sighting is not a change", () => {
  const openRows = (fixture: ReturnType<typeof fixtureFor>) =>
    fixture.rows(catalogJobs).filter(row => row.closedAt === null).sort((a, b) => a.id - b.id);

  it("moves lastSeenAt on a second sync that changes nothing, and leaves updatedAt alone", async () => {
    const fixture = fixtureFor();
    database.getDb.mockResolvedValue(fixture.db);
    const store = await createDrizzleCatalogSyncStore();

    expect(await syncOneSource(source, store, NOW, async () => fullResponse())).toMatchObject({ ok: true });
    const afterFirst = openRows(fixture);
    expect(afterFirst.length).toBeGreaterThan(0);
    expect(afterFirst.every(row => row.lastSeenAt?.getTime() === NOW.getTime())).toBe(true);
    const editsAfterFirst = afterFirst.map(row => row.updatedAt?.getTime());

    // The same board again, three hours later, returning the same postings: nothing about them has changed.
    const LATER = new Date(NOW.getTime() + 3 * 60 * 60_000);
    expect(await syncOneSource({ ...source, etag: '"replacement"', lastFetchedAt: NOW }, store, LATER, async () => fullResponse('"replacement"')))
      .toMatchObject({ ok: true });
    const afterSecond = openRows(fixture);

    // Seen again, so the sighting moved...
    expect(afterSecond.map(row => row.lastSeenAt?.getTime())).toEqual(afterSecond.map(() => LATER.getTime()));
    // ...and nothing about the row changed, so the edit stamp did not move with it.
    expect(afterSecond.map(row => row.updatedAt?.getTime())).toEqual(editsAfterFirst);
  });
});

// JOBS-quiet-source (owner, 25 Dec 2026): every other close in this file is evidence from a read. A board nothing reads
// any more produces no such evidence, so its postings stayed on the site for ever, listed with no end date, claiming to
// be open months after the employer stopped advertising them. This is the rule that closes them, and it must leave the
// boards a sweep does read alone.
describe("a board nothing reads any more (JOBS-quiet-source)", () => {
  const HOUR = 3_600_000;
  const quiet = new Date(NOW.getTime() - QUIET_SOURCE_RETIRE_MS - HOUR);
  const recent = new Date(NOW.getTime() - HOUR);
  const board = (id: number, lastFetchedAt: Date | null) => ({ ...source, id, lastFetchedAt, updatedAt: BEFORE, createdAt: BEFORE });
  const job = (id: number, sourceId: number) => ({
    id, companyId: 3, sourceId, externalId: String(id), title: `Role ${id}`,
    lastSeenAt: BEFORE, firstSeenAt: BEFORE, createdAt: BEFORE, updatedAt: BEFORE, closedAt: null,
  });

  it("closes the postings of a verified board unread for two full passes, and leaves a failing, a fresh and a never-fetched board alone", async () => {
    const fixture = createInMemoryDrizzle([
      [companyJobSources, [board(7, quiet), board(8, recent), board(9, null), { ...board(10, quiet), status: "failing" }]],
      [catalogJobs, [job(1001, 7), job(1002, 8), job(1003, 9), job(1004, 10)]],
    ]);
    database.getDb.mockResolvedValue(fixture.db);
    const store = await createDrizzleCatalogSyncStore();
    expect(await store.retireQuietSources(NOW)).toMatchObject({ sources: 1, postings: 1 });
    const rows = fixture.rows(catalogJobs);
    // The unread board's posting is closed, not deleted: the row and its id survive for the read that brings it back.
    expect(rows.find(row => row.id === 1001)).toMatchObject({ id: 1001, closedAt: NOW });
    // A board read an hour ago, and a board never fetched at all, are not quiet and keep their postings open.
    expect(rows.find(row => row.id === 1002)).toMatchObject({ id: 1002, closedAt: null });
    expect(rows.find(row => row.id === 1003)).toMatchObject({ id: 1003, closedAt: null });
    // A failing board is quiet because we could not read it, not because nobody reads it: its postings stay up.
    expect(rows.find(row => row.id === 1004)).toMatchObject({ id: 1004, closedAt: null });
  });

  it("does nothing when every board is being read", async () => {
    const fixture = createInMemoryDrizzle([
      [companyJobSources, [board(7, recent)]],
      [catalogJobs, [job(1001, 7)]],
    ]);
    database.getDb.mockResolvedValue(fixture.db);
    const store = await createDrizzleCatalogSyncStore();
    expect(await store.retireQuietSources(NOW)).toMatchObject({ sources: 0, postings: 0 });
    expect(fixture.rows(catalogJobs)[0]).toMatchObject({ closedAt: null });
  });
});

describe("JOBS-not-found-streak: a board that answers 404 three times in a row is gone", () => {
  const notFound = "lasting: http_error (status 404) - CRAWL_NOT_FOUND";
  const throttle = "throttled: http_error (status 429)";
  const outage = "passing: http_error (status 503)";

  /** The row as the sweep holds it: the store locks against this snapshot, so it has to follow each write. */
  const snapshot = (row: { status: CatalogSourceRow["status"]; consecutiveNotFound: number }): CatalogSourceRow => ({
    id: source.id, companyId: source.companyId, provider: source.provider, boardToken: source.boardToken,
    status: row.status, evidenceUrl: source.evidenceUrl, lastFetchedAt: source.lastFetchedAt,
    etag: source.etag, lastCount: source.lastCount, consecutiveNotFound: row.consecutiveNotFound,
  });

  const streakFixture = () => createInMemoryDrizzle([
    [companyJobSources, [{ ...source, createdAt: BEFORE, updatedAt: BEFORE, consecutiveNotFound: 0 }]],
    [catalogJobs, [
      { id: 1, companyId: 3, sourceId: 7, externalId: "1", title: "Original engineer", lastSeenAt: BEFORE, lastFullReadAt: BEFORE, closedAt: null },
      { id: 3, companyId: 3, sourceId: 7, externalId: "removed", title: "Previously open", lastSeenAt: BEFORE, lastFullReadAt: BEFORE, closedAt: null },
    ]],
  ]);

  const readSource = async (fixture: ReturnType<typeof streakFixture>) => {
    const [row] = await fixture.db.select().from(companyJobSources).where(eq(companyJobSources.id, 7));
    return row;
  };
  const openJobs = (fixture: ReturnType<typeof streakFixture>) => fixture.db.select().from(catalogJobs)
    .where(and(eq(catalogJobs.sourceId, 7), isNull(catalogJobs.closedAt)));

  it("closes every open posting and marks the source dead on the third consecutive not-found", async () => {
    const fixture = streakFixture();
    database.getDb.mockResolvedValue(fixture.db);
    const store = await createDrizzleCatalogSyncStore();

    await store.markFetchFailed(snapshot({ status: "verified", consecutiveNotFound: 0 }), NOW, notFound, true);
    const afterOne = await readSource(fixture);
    expect(afterOne.status).toBe("failing");
    expect(afterOne.consecutiveNotFound).toBe(1);
    expect((await openJobs(fixture)).length).toBe(2);

    await store.markFetchFailed(snapshot({ status: "failing", consecutiveNotFound: 1 }), NOW, notFound, true);
    const afterTwo = await readSource(fixture);
    expect(afterTwo.status).toBe("failing");
    expect(afterTwo.consecutiveNotFound).toBe(2);
    expect((await openJobs(fixture)).length).toBe(2);

    await store.markFetchFailed(snapshot({ status: "failing", consecutiveNotFound: 2 }), NOW, notFound, true);
    const afterThree = await readSource(fixture);
    expect(afterThree.status).toBe("dead");
    expect(afterThree.consecutiveNotFound).toBe(3);
    expect(afterThree.lastFailure).toContain("404");
    expect(await openJobs(fixture)).toEqual([]);
  });

  it("a throttle streak of the same length closes nothing and leaves the status alone", async () => {
    const fixture = streakFixture();
    database.getDb.mockResolvedValue(fixture.db);
    const store = await createDrizzleCatalogSyncStore();

    for (let attempt = 0; attempt < 3; attempt += 1) await store.noteFetchFailure(source, throttle, NOW);

    const row = await readSource(fixture);
    expect(row.status).toBe("verified");
    expect(row.consecutiveNotFound).toBe(0);
    expect(row.lastFailure).toContain("429");
    expect((await openJobs(fixture)).length).toBe(2);
  });

  it("a 5xx between two 404s restarts the streak, so the board is not called dead on three not-founds that are not consecutive", async () => {
    const fixture = streakFixture();
    database.getDb.mockResolvedValue(fixture.db);
    const store = await createDrizzleCatalogSyncStore();

    await store.markFetchFailed(snapshot({ status: "verified", consecutiveNotFound: 0 }), NOW, notFound, true);
    await store.markFetchFailed(snapshot({ status: "failing", consecutiveNotFound: 1 }), NOW, outage, false);
    expect((await readSource(fixture)).consecutiveNotFound).toBe(0);
    await store.markFetchFailed(snapshot({ status: "failing", consecutiveNotFound: 0 }), NOW, notFound, true);
    await store.markFetchFailed(snapshot({ status: "failing", consecutiveNotFound: 1 }), NOW, notFound, true);

    const row = await readSource(fixture);
    expect(row.status).toBe("failing");
    expect(row.consecutiveNotFound).toBe(2);
    expect((await openJobs(fixture)).length).toBe(2);
  });

  it("a successful read clears the streak, so an old 404 cannot be counted against a board that came back", async () => {
    const fixture = streakFixture();
    database.getDb.mockResolvedValue(fixture.db);
    const store = await createDrizzleCatalogSyncStore();

    await store.markFetchFailed(snapshot({ status: "verified", consecutiveNotFound: 0 }), NOW, notFound, true);
    await store.markFetchFailed(snapshot({ status: "failing", consecutiveNotFound: 1 }), NOW, notFound, true);
    expect((await readSource(fixture)).consecutiveNotFound).toBe(2);

    const back = toUpsert(source, {
      externalId: "9", title: "Back again", rawLocation: null, locations: [], workMode: "unknown",
      department: null, applyUrl: "https://careers.example.test/jobs/9", snippet: null, publishedAt: null,
    });
    await store.applyFetch(snapshot({ status: "failing", consecutiveNotFound: 2 }), { notModified: false, jobs: [back], etag: '"next"' }, NOW);

    expect((await readSource(fixture)).consecutiveNotFound).toBe(0);
  });

  // BUG-7566 / JOBS-source-failure-state: a healthy row kept its last failure text as if it were failing now, so
  // any health check reading lastFailure saw a recovered board as broken. lastFailure is the failure in force; the
  // last failure ever recorded survives in lastFailureText/lastFailureAt and a successful read never touches them.
  const recoveredJob = () => toUpsert(source, {
    externalId: "9", title: "Back again", rawLocation: null, locations: [], workMode: "unknown",
    department: null, applyUrl: "https://careers.example.test/jobs/9", snippet: null, publishedAt: null,
  });

  it("a successful read clears the failure in force and keeps the last one as history", async () => {
    const fixture = streakFixture();
    database.getDb.mockResolvedValue(fixture.db);
    const store = await createDrizzleCatalogSyncStore();

    await store.noteFetchFailure(source, throttle, BEFORE);
    const refused = await readSource(fixture);
    expect(refused.status).toBe("verified");
    expect(refused.lastFailure).toContain("429");
    expect(refused.lastFailureText).toContain("429");
    expect(refused.lastFailureAt).toEqual(BEFORE);

    await store.applyFetch(snapshot({ status: "verified", consecutiveNotFound: 0 }), { notModified: false, jobs: [recoveredJob()], etag: '"next"' }, NOW);

    const row = await readSource(fixture);
    expect(row.lastFetchedAt).toEqual(NOW);
    expect(row.lastFailure).toBeNull();
    expect(row.lastFailureText).toContain("429");
    expect(row.lastFailureAt).toEqual(BEFORE);
  });

  it("a 304 is a successful read too: the failure in force clears and the history stays", async () => {
    const fixture = streakFixture();
    database.getDb.mockResolvedValue(fixture.db);
    const store = await createDrizzleCatalogSyncStore();

    await store.noteFetchFailure(source, throttle, BEFORE);

    await store.applyFetch(snapshot({ status: "verified", consecutiveNotFound: 0 }), { notModified: true, jobs: [], etag: null }, NOW);

    const row = await readSource(fixture);
    expect(row.lastFailure).toBeNull();
    expect(row.lastFailureText).toContain("429");
    expect(row.lastFailureAt).toEqual(BEFORE);
  });

  it("a failed read makes its failure current and the newest history, and the recovery keeps that history", async () => {
    const fixture = streakFixture();
    database.getDb.mockResolvedValue(fixture.db);
    const store = await createDrizzleCatalogSyncStore();

    await store.markFetchFailed(snapshot({ status: "verified", consecutiveNotFound: 0 }), BEFORE, outage, false);
    const failed = await readSource(fixture);
    expect(failed.status).toBe("failing");
    expect(failed.lastFailure).toContain("503");
    expect(failed.lastFailureText).toContain("503");
    expect(failed.lastFailureAt).toEqual(BEFORE);

    await store.applyFetch(snapshot({ status: "failing", consecutiveNotFound: 0 }), { notModified: false, jobs: [recoveredJob()], etag: '"next"' }, NOW);

    const row = await readSource(fixture);
    expect(row.status).toBe("verified");
    expect(row.lastFailure).toBeNull();
    expect(row.lastFailureText).toContain("503");
    expect(row.lastFailureAt).toEqual(BEFORE);
  });

  it("a still-failing row keeps its current failure, and its history follows the newest failure", async () => {
    const fixture = streakFixture();
    database.getDb.mockResolvedValue(fixture.db);
    const store = await createDrizzleCatalogSyncStore();

    await store.markFetchFailed(snapshot({ status: "verified", consecutiveNotFound: 0 }), BEFORE, outage, false);
    await store.noteFetchFailure(snapshot({ status: "failing", consecutiveNotFound: 0 }), throttle, NOW);

    const row = await readSource(fixture);
    expect(row.status).toBe("failing");
    expect(row.lastFailure).toContain("429");
    expect(row.lastFailureText).toContain("429");
    expect(row.lastFailureAt).toEqual(NOW);
  });

  it("a dead row that answers a probe stops carrying a failure, and its history survives", async () => {
    const fixture = createInMemoryDrizzle([
      [companyJobSources, [{ ...source, createdAt: BEFORE, updatedAt: BEFORE, status: "dead", consecutiveNotFound: 3, lastFailure: "lasting: http_error (status 404)", lastFailureText: "lasting: http_error (status 404)", lastFailureAt: BEFORE }]],
      [catalogJobs, []],
    ]);
    database.getDb.mockResolvedValue(fixture.db);
    const store = await createDrizzleCatalogSyncStore();
    const dead = { id: source.id, companyId: source.companyId, provider: source.provider, boardToken: source.boardToken, status: "dead" as const, evidenceUrl: source.evidenceUrl, lastFetchedAt: source.lastFetchedAt, etag: source.etag, lastCount: source.lastCount, consecutiveNotFound: 3 };
    if (!store.reprobeDead) throw new Error("reprobeDead is missing from the drizzle store");

    await store.reprobeDead(dead, NOW, { alive: true });

    const [row] = await fixture.db.select().from(companyJobSources).where(eq(companyJobSources.id, 7));
    expect(row.status).toBe("verified");
    expect(row.lastFailure).toBeNull();
    expect(row.lastFailureText).toContain("404");
    expect(row.lastFailureAt).toEqual(BEFORE);

    const fixture2 = createInMemoryDrizzle([
      [companyJobSources, [{ ...source, createdAt: BEFORE, updatedAt: BEFORE, status: "dead", consecutiveNotFound: 3, lastFailure: "lasting: http_error (status 404)", lastFailureText: "lasting: http_error (status 404)", lastFailureAt: BEFORE }]],
      [catalogJobs, []],
    ]);
    database.getDb.mockResolvedValue(fixture2.db);
    const store2 = await createDrizzleCatalogSyncStore();
    if (!store2.reprobeDead) throw new Error("reprobeDead is missing from the drizzle store");
    await store2.reprobeDead(dead, NOW, { alive: false, failure: "timed out after 15000ms" });

    const [row2] = await fixture2.db.select().from(companyJobSources).where(eq(companyJobSources.id, 7));
    expect(row2.lastFailure).toContain("timed out");
    expect(row2.lastFailureText).toContain("timed out");
    expect(row2.lastFailureAt).toEqual(NOW);
  });
});
