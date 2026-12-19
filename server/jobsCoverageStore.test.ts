import { sql, type SQL } from "drizzle-orm";
import { MySqlDialect, type MySqlTransactionConfig } from "drizzle-orm/mysql-core";
import { MySql2Session } from "drizzle-orm/mysql2";
import { createPool } from "mysql2/promise";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createJobsCoverageStore, JOBS_COVERAGE_SNAPSHOT_CONFIG, readJobsCoverage, type JobsCoverageDatabase, type JobsCoverageSnapshotReader } from "./jobsCoverageStore";

const mocks = vi.hoisted(() => ({ getDb: vi.fn(), capture: vi.fn(), places: vi.fn(), gazetteer: vi.fn(), reach: vi.fn() }));
// Collection ships on; the rollback seam turns it off without touching the shipped constant.
const reachSwitch = vi.hoisted(() => ({ enabled: true }));
vi.mock("../shared/reach", async importOriginal => {
  const actual = await importOriginal<typeof import("../shared/reach")>();
  return { ...actual, get REACH_TELEMETRY_ENABLED() { return reachSwitch.enabled; } };
});
vi.mock("./db", () => ({ getDb: mocks.getDb }));
vi.mock("./sentry", () => ({ captureServerError: mocks.capture }));
vi.mock("./jobPlaces", () => ({ loadJobPlaceResolver: mocks.places }));
vi.mock("./gazetteer", () => ({ loadGazetteer: mocks.gazetteer }));
vi.mock("./reachStore", () => ({ defaultReachStore: mocks.reach }));
const render = (statement: SQL) => new MySqlDialect().sqlToQuery(statement);
const now = new Date("2026-12-14T12:00:00.000Z");
const source = { sourceId: 10, companyId: 1, provider: "ashby", status: "verified", verifiedAt: "2026-12-01 00:00:00", lastFetchedAt: "2026-12-14 11:30:00", lastCount: "7", evidenceUrl: "https://jobs.ashbyhq.com/acme#skipwait-jobs-index-proof-v1" };
const group = { sourceId: 10, companyId: 1, locations: '["London, UK"]', workMode: "hybrid", count: "7" };
function fixture(over: { companies?: object[]; domains?: object[]; sources?: object[]; groups?: object[] } = {}) {
  const replies = [over.companies ?? [{ companyId: 1, slug: "acme" }, { companyId: 2, slug: "no-source" }],
    over.domains ?? [{ companyId: 1, domain: "acme.example" }, { companyId: 1, domain: "alias.example" }],
    over.sources ?? [source, { ...source, sourceId: 20, companyId: 2, status: "failing", lastFetchedAt: null, lastCount: null }], over.groups ?? [group]];
  let index = 0;
  const execute = vi.fn(async (_statement: SQL): Promise<object> => {
    const rows = replies[index++];
    if (!rows) throw new Error("Unexpected snapshot read");
    return [rows, []];
  });
  const readSnapshot = vi.fn(async <T>(read: (snapshot: JobsCoverageSnapshotReader) => Promise<T>) => read({ execute }));
  const database: JobsCoverageDatabase = { readSnapshot };
  return { store: createJobsCoverageStore({ database: async () => database }), execute, readSnapshot };
}
afterEach(() => { vi.resetAllMocks(); reachSwitch.enabled = true; });

describe("jobs coverage consistent SQL snapshot", () => {
  it("reads all listed companies, domains and source states separately from source-bound open-job aggregates", async () => {
    const h = fixture();
    const snapshot = await h.store.readCatalog();
    expect(h.readSnapshot).toHaveBeenCalledOnce();
    expect(h.execute).toHaveBeenCalledTimes(4);
    expect(snapshot.companies).toEqual([{ companyId: 1, slug: "acme", domains: ["acme.example", "alias.example"] }, { companyId: 2, slug: "no-source", domains: [] }]);
    expect(snapshot.sources).toHaveLength(2);
    expect(snapshot.sources[0]).toMatchObject({ lastCount: 7, verifiedAt: "2026-12-01T00:00:00.000Z", lastFetchedAt: "2026-12-14T11:30:00.000Z" });
    expect(snapshot.jobGroups).toEqual([{ ...group, locations: ["London, UK"], count: 7 }]);
    const queries = h.execute.mock.calls.map(([statement]) => render(statement).sql);
    for (const query of queries) {
      expect(query).toContain("c.status = 'listed'");
      expect(query).not.toMatch(/\b(?:INSERT|UPDATE|DELETE|LIMIT|OFFSET|FOR UPDATE|NOW)\b/i);
      expect(query).not.toMatch(/SELECT\s+\*/i);
    }
    expect(queries[1]).toContain("companyDomains");
    expect(queries[2]).toContain("companyJobSources");
    expect(queries[2]).not.toContain("s.status = 'verified'");
    expect(queries[3]).toContain("s.id = j.sourceId AND s.companyId = j.companyId");
    expect(queries[3]).toContain("j.closedAt IS NULL");
    expect(queries[3]).toContain("s.status = 'verified'");
    expect(queries[3]).toContain("ANY_VALUE(j.locations) AS locations");
    expect(queries[3]).toMatch(/GROUP BY j.sourceId, j.companyId, SHA2\(j.locations, 256\), j.workMode/);
    expect(queries[3]).not.toContain("companyDomains");
    expect(queries[2]).not.toContain("companyDomains");
  });

  it.each([
    { groups: [{ ...group, count: "9007199254740993" }] }, { groups: [{ ...group, count: "-1" }] },
    { groups: [{ ...group, count: "1e3" }] }, { groups: [{ ...group, locations: "not-json" }] },
    { groups: [{ ...group, locations: '[1]' }] }, { groups: [{ ...group, workMode: "elsewhere" }] },
    { sources: [{ ...source, lastCount: "NaN" }] }, { sources: [{ ...source, status: "unknown" }] },
    { sources: [{ ...source, provider: "workday" }] }, { sources: [{ ...source, lastFetchedAt: "2026-02-30 12:00:00" }] },
    { sources: [{ ...source, lastFetchedAt: "2026-12-14 24:00:00" }] }, { sources: [{ ...source, lastFetchedAt: "2026-12-14T11:30:00+05:30" }] },
    { groups: [{ ...group, companyId: 2 }] }, { domains: [{ companyId: 999, domain: "orphan.example" }] },
    { sources: [{ ...source, companyId: 999 }] }, { companies: [{ companyId: 1, slug: "acme", email: "private@example.test" }] },
  ])("refuses malformed raw data instead of publishing zero: %j", async over => {
    await expect(fixture(over).store.readCatalog()).rejects.toThrow("jobs_coverage_catalog_unavailable");
  });

  it("permits a genuinely empty snapshot and refuses a malformed driver tuple", async () => {
    expect(await fixture({ companies: [], domains: [], sources: [], groups: [] }).store.readCatalog()).toEqual({ companies: [], sources: [], jobGroups: [] });
    const database: JobsCoverageDatabase = { readSnapshot: read => read({ execute: async () => ({ rows: [] }) }) };
    await expect(createJobsCoverageStore({ database: async () => database }).readCatalog()).rejects.toThrow("jobs_coverage_catalog_unavailable");
    await expect(createJobsCoverageStore({ database: async () => null }).readCatalog()).rejects.toThrow("jobs_coverage_catalog_unavailable");
  });

  it("emits valid driver transaction syntax and uses the existing connection exactly once", async () => {
    const pool = createPool({ host: "127.0.0.1", user: "unused", connectionLimit: 1 });
    class Statements extends MySql2Session {
      statements(config: MySqlTransactionConfig) { return { isolation: this.getSetTransactionSQL(config), start: this.getStartTransactionSQL(config) }; }
    }
    try {
      const statements = new Statements(pool, new MySqlDialect(), undefined, { mode: "default" }).statements(JOBS_COVERAGE_SNAPSHOT_CONFIG);
      expect(statements.isolation && render(statements.isolation).sql).toBe("set transaction isolation level repeatable read");
      expect(statements.start && render(statements.start).sql).toBe("start transaction read only");
    } finally { await pool.end(); }
    const h = fixture();
    const transaction = vi.fn(async <T>(read: (snapshot: JobsCoverageSnapshotReader) => Promise<T>) => read({ execute: h.execute }));
    mocks.getDb.mockResolvedValue({ transaction });
    await createJobsCoverageStore().readCatalog();
    expect(transaction).toHaveBeenCalledExactlyOnceWith(expect.any(Function), JOBS_COVERAGE_SNAPSHOT_CONFIG);
  });
});

describe("production jobs coverage composition", () => {
  it("keeps catalog totals when a normalized location exceeds rawLocation's 300-character limit", async () => {
    const label = "Regional office ".repeat(20).trim();
    const h = fixture({ groups: [{ ...group, locations: JSON.stringify([label]) }] });
    mocks.getDb.mockResolvedValue({ transaction: h.readSnapshot });
    const readWeek = vi.fn(async () => ({ companies: [], collectionDays: [], earliestStartedAt: null, searchers: [] }));
    mocks.reach.mockResolvedValue({ readWeek });
    const resolve = vi.fn(() => ({ placeIds: [], remote: false }));
    mocks.places.mockResolvedValue({ resolve });
    mocks.gazetteer.mockResolvedValue({});
    const report = await readJobsCoverage(now);
    expect(report.catalog).toMatchObject({ state: "ok", openJobs: 7, freshMatchingCompanies: 1, jobsWithoutCountry: 7 });
    expect(resolve).toHaveBeenCalledWith([label], "hybrid");
    expect(readWeek).toHaveBeenCalledOnce();
    expect(report.topSearched.state).not.toBe("disabled");
    expect(mocks.capture).not.toHaveBeenCalled();
  });

  it("uses resolved country nodes once per job and never consults reach while collection is disabled", async () => {
    reachSwitch.enabled = false;
    const h = fixture();
    mocks.getDb.mockResolvedValue({ transaction: async <T>(read: (snapshot: JobsCoverageSnapshotReader) => Promise<T>) => read({ execute: h.execute }) });
    const resolve = vi.fn(() => ({ placeIds: [1, 2, 2, 3, 999], remote: false }));
    mocks.places.mockResolvedValue({ resolve });
    mocks.gazetteer.mockResolvedValue({ get: (id: number) => id === 2 ? { kind: "country", countryCode: "GB", name: "United Kingdom" } : id === 999 ? null : { kind: "city", countryCode: "GB", name: "London" } });
    const report = await readJobsCoverage(now);
    expect(report.catalog).toMatchObject({ state: "ok", openJobs: 7, jobsWithoutCountry: 0, countries: [{ code: "GB", name: "United Kingdom", openJobs: 7 }] });
    expect(resolve).toHaveBeenCalledWith(["London, UK"], "hybrid");
    expect(report.topSearched).toEqual({ state: "disabled" });
    expect(mocks.reach).not.toHaveBeenCalled();
  });

  it("reports resolver and SQL failures as unavailable with only closed-code diagnostics", async () => {
    mocks.places.mockRejectedValue(new Error("SELECT private@example.test FROM private_rows"));
    mocks.gazetteer.mockResolvedValue({});
    expect((await readJobsCoverage(now)).catalog).toEqual({ state: "unavailable" });
    mocks.places.mockResolvedValue({ resolve: () => ({ placeIds: [], remote: false }) });
    mocks.getDb.mockRejectedValue(new Error("SELECT secret"));
    expect((await readJobsCoverage(now)).catalog).toEqual({ state: "unavailable" });
    expect(mocks.capture).toHaveBeenCalled();
    for (const call of mocks.capture.mock.calls) {
      expect(String(call[0])).not.toMatch(/SELECT|private@example|secret/);
      expect(JSON.stringify(call[1])).not.toMatch(/SELECT|private@example|secret/);
    }
  });
});
