import { type SQL } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { jobCatalogProviderSchema } from "../shared/jobCatalog";
import { jobDescriptionResponseSchema } from "../shared/jobDescription";
import {
  createJobDescriptionStore, jobDescriptionRecordSchema, JobDescriptionStoreUnavailableError,
  type JobDescriptionDatabase, type JobDescriptionRecord, type JobDescriptionStore,
} from "./jobDescriptionStore";

const connection = vi.hoisted(() => ({ getDb: vi.fn() }));
vi.mock("./db", () => ({ getDb: connection.getDb }));
beforeEach(() => connection.getDb.mockReset());

const row = (overrides: Partial<JobDescriptionRecord> = {}): JobDescriptionRecord => ({
  jobId: 7, companyId: 42, sourceId: 13, sourceCompanyId: 42,
  companyName: "Example 工程 Labs", companyStatus: "listed", closedAt: null, sourceStatus: "verified",
  provider: "lever", boardToken: "Example:É_工程%2F value", externalId: "Role:α_007%2F value",
  evidenceUrl: "https://example.test/careers?lang=ja#board",
  applyUrl: "http://jobs.example.test/工程師?posting=007#apply", ...overrides,
});

function fixture(result: object = [[row()], []]) {
  const execute = vi.fn(async (_statement: SQL): Promise<object> => result);
  const adapter: JobDescriptionDatabase = { execute };
  const database = vi.fn(async () => adapter);
  const store: JobDescriptionStore = createJobDescriptionStore({ database });
  return { execute, database, store };
}

describe("job description read-only store", () => {
  it.each(jobCatalogProviderSchema.options)("preserves source fields for the shared %s provider", async provider => {
    const record = row({ provider });
    const test = fixture([[record], [{ name: "jobId", columnType: 3 }]]);
    expect(jobDescriptionRecordSchema.parse(record)).toEqual(record);
    await expect(test.store.get(7)).resolves.toEqual(record);
    expect(test.execute).toHaveBeenCalledTimes(1);
    expect(connection.getDb).not.toHaveBeenCalled();
    expect(jobDescriptionResponseSchema.safeParse(record).success).toBe(false);
  });

  it("does not acquire a database or perform reads when constructed", () => {
    const test = fixture();
    createJobDescriptionStore();
    expect(test.database).not.toHaveBeenCalled();
    expect(test.execute).not.toHaveBeenCalled();
    expect(connection.getDb).not.toHaveBeenCalled();
  });

  it("returns null only for the valid empty eligible query", async () => {
    const test = fixture([[], []]);
    await expect(test.store.get(7)).resolves.toBeNull();
    expect(test.database).toHaveBeenCalledTimes(1);
    expect(test.execute).toHaveBeenCalledTimes(1);
  });

  it("uses the exact same-company eligibility joins and predicates before LIMIT 1 with a bound ID", async () => {
    const test = fixture([[], []]);
    await test.store.get(7);
    const statement = test.execute.mock.calls[0]?.[0];
    expect(statement).toBeDefined();
    if (!statement) throw new Error("Missing catalog read");
    const query = new MySqlDialect().sqlToQuery(statement);
    expect(query.sql.replace(/\s+/g, " ").trim()).toBe(
      "SELECT j.id AS jobId, j.companyId AS companyId, j.sourceId AS sourceId, s.companyId AS sourceCompanyId, "
      + "c.name AS companyName, c.status AS companyStatus, j.closedAt AS closedAt, s.status AS sourceStatus, "
      + "s.provider AS provider, s.boardToken AS boardToken, s.evidenceUrl AS evidenceUrl, "
      + "j.externalId AS externalId, j.applyUrl AS applyUrl FROM catalogJobs j "
      + "INNER JOIN companies c ON c.id = j.companyId "
      + "INNER JOIN companyJobSources s ON s.id = j.sourceId AND s.companyId = j.companyId "
      + "WHERE j.id = ? AND j.closedAt IS NULL AND c.status = 'listed' AND s.status = 'verified' LIMIT 1",
    );
    expect(query.params).toEqual([7]);
    expect(query.sql).not.toMatch(/\b(?:INSERT|UPDATE|DELETE|REPLACE|ALTER|DROP|CREATE|FOR UPDATE)\b/i);
  });

  it.each([
    { sourceCompanyId: 99 }, { companyStatus: "hidden" },
    { closedAt: "2026-12-06 12:00:00" }, { closedAt: new Date() },
    { sourceStatus: "unverified" }, { sourceStatus: "failing" },
  ])("rejects ineligible rows even when the executor ignores SQL: %j", async change => {
    const record = { ...row(), ...change };
    expect(jobDescriptionRecordSchema.safeParse(record).success).toBe(false);
    await expect(fixture([[record], []]).store.get(7)).rejects.toThrow();
  });

  it("rejects an otherwise eligible row for the wrong requested job", async () => {
    const record = row({ jobId: 8 });
    expect(jobDescriptionRecordSchema.safeParse(record).success).toBe(true);
    await expect(fixture([[record], []]).store.get(7)).rejects.toThrow();
  });

  it.each(["jobId", "companyId", "sourceId", "sourceCompanyId"] as const)(
    "requires %s to be a positive safe numeric integer", async field => {
      for (const value of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, Infinity, NaN, "7", null]) {
        const record = { ...row(), [field]: value };
        expect(jobDescriptionRecordSchema.safeParse(record).success).toBe(false);
        await expect(fixture([[record], []]).store.get(7)).rejects.toThrow();
      }
    },
  );

  it("accepts the safe-ID limits without coercing or rewriting values", async () => {
    for (const jobId of [1, Number.MAX_SAFE_INTEGER]) {
      const record = row({ jobId, companyId: Number.MAX_SAFE_INTEGER, sourceId: 1, sourceCompanyId: Number.MAX_SAFE_INTEGER });
      await expect(fixture([[record], []]).store.get(jobId)).resolves.toEqual(record);
    }
  });

  it.each([
    // SEARCH-jobs-workday: workday is a catalog provider now, so the unsupported name here is one no adapter reads.
    { provider: "icims" }, { provider: "Greenhouse" }, { provider: "x".repeat(21) },
    { provider: null }, { companyName: "" }, { companyName: "企".repeat(161) },
    { companyName: null }, { privateEmail: "private@example.test" }, { html: "<script>bad()</script>" },
  ])("rejects unsupported providers, invalid company names and unknown row keys: %j", async change => {
    await expect(fixture([[{ ...row(), ...change }], []]).store.get(7)).rejects.toThrow();
  });

  it("requires every projected field and never silently strips a missing one", async () => {
    for (const field of Object.keys(row())) {
      const record = Object.fromEntries(Object.entries(row()).filter(([key]) => key !== field));
      await expect(fixture([[record], []]).store.get(7)).rejects.toThrow();
    }
  });

  it.each(["evidenceUrl", "applyUrl"] as const)("rejects unsafe, padded or oversized %s", async field => {
    for (const value of [
      "", "javascript:alert(1)", "data:text/html,test", "ftp://example.test/job", "/jobs/7", "//example.test/job",
      "https://user:password@example.test/job", "https://user@example.test/job", "https://:password@example.test/job",
      " https://example.test/job", "https://example.test/job\n", "https://example.test/job\t",
      `https://example.test/${"x".repeat(2_048)}`, null, 7,
    ]) {
      await expect(fixture([[{ ...row(), [field]: value }], []]).store.get(7)).rejects.toThrow();
    }
  });

  it.each(["boardToken", "externalId"] as const)("rejects blank, padded or over-limit opaque %s", async field => {
    const limit = field === "boardToken" ? 120 : 190;
    for (const value of ["", " \n\t", " token", "token ", "token\n", "x".repeat(limit + 1), null, 7]) {
      await expect(fixture([[{ ...row(), [field]: value }], []]).store.get(7)).rejects.toThrow();
    }
  });

  it("preserves exact storage limits, safe URLs and the shared company-name limit", async () => {
    const url = `https://example.test/${"x".repeat(2_048 - "https://example.test/".length)}`;
    const record = row({ companyName: "企".repeat(160), boardToken: "x".repeat(120), externalId: "y".repeat(190), evidenceUrl: url, applyUrl: url });
    await expect(fixture([[record], []]).store.get(7)).resolves.toEqual(record);
  });

  it.each([
    {}, [], [[], {}], [[], [null]], [[], ["field"]], [[], [], []], [[], [], "extra"],
    [[], null], [[row()]], [[row()], undefined], { rows: [row()] }, [row()],
    [[null], []], [["bad row"], []], [[row(), row()], []], [[row(), row({ jobId: 8 })], []],
  ].map(result => ({ result })))("fails closed on malformed mysql2 tuples or duplicate rows: %j", async ({ result }) => {
    await expect(fixture(result).store.get(7)).rejects.toThrow();
  });

  it.each([0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, NaN, Infinity, -Infinity])(
    "rejects invalid numeric ID %s before either database factory", async jobId => {
      const test = fixture();
      await expect(test.store.get(jobId)).rejects.toThrow();
      await expect(createJobDescriptionStore().get(jobId)).rejects.toThrow();
      expect(test.database).not.toHaveBeenCalled();
      expect(test.execute).not.toHaveBeenCalled();
      expect(connection.getDb).not.toHaveBeenCalled();
    },
  );

  it.each(["7", "https://example.test/job", null, undefined, true, {}, [7]].map(jobId => ({ jobId })))(
    "rejects nonnumeric runtime ID %j before database acquisition", async ({ jobId }) => {
      const test = fixture();
      // @ts-expect-error Deliberately exercise the numeric boundary with invalid runtime input.
      await expect(test.store.get(jobId)).rejects.toThrow();
      expect(test.database).not.toHaveBeenCalled();
      expect(test.execute).not.toHaveBeenCalled();
    },
  );

  it("uses a typed unavailable error for a missing database and recovers on a later call", async () => {
    const test = fixture();
    const database = vi.fn<() => Promise<JobDescriptionDatabase | null>>()
      .mockResolvedValueOnce(null).mockResolvedValue({ execute: test.execute });
    const store = createJobDescriptionStore({ database });
    await expect(store.get(7)).rejects.toBeInstanceOf(JobDescriptionStoreUnavailableError);
    expect(test.execute).not.toHaveBeenCalled();
    await expect(store.get(7)).resolves.toEqual(row());
    expect(database).toHaveBeenCalledTimes(2);
    expect(new JobDescriptionStoreUnavailableError().name).toBe("JobDescriptionStoreUnavailableError");
  });

  it("lazily wraps the existing getDb connection, preserves its execute receiver, and recovers from absence", async () => {
    const adapter: JobDescriptionDatabase = {
      async execute(_statement) {
        expect(this).toBe(adapter);
        return [[row()], []];
      },
    };
    connection.getDb.mockResolvedValueOnce(null).mockResolvedValue(adapter);
    const store = createJobDescriptionStore();
    expect(connection.getDb).not.toHaveBeenCalled();
    await expect(store.get(7)).rejects.toBeInstanceOf(JobDescriptionStoreUnavailableError);
    await expect(store.get(7)).resolves.toEqual(row());
    expect(connection.getDb).toHaveBeenCalledTimes(2);
  });

  it("propagates executor failures unchanged, without retries or failed-result caching", async () => {
    const test = fixture();
    const failure = new Error("SQL connection lost");
    test.execute.mockRejectedValueOnce(failure);
    await expect(test.store.get(7)).rejects.toBe(failure);
    expect(test.execute).toHaveBeenCalledTimes(1);
    await expect(test.store.get(7)).resolves.toEqual(row());
    expect(test.execute).toHaveBeenCalledTimes(2);
    expect(test.database).toHaveBeenCalledTimes(2);
  });

  it("propagates database acquisition failures unchanged and permits recovery", async () => {
    const test = fixture();
    const failure = new Error("Connection acquisition failed");
    test.database.mockRejectedValueOnce(failure);
    await expect(test.store.get(7)).rejects.toBe(failure);
    expect(test.execute).not.toHaveBeenCalled();
    await expect(test.store.get(7)).resolves.toEqual(row());
  });

  it("rechecks eligibility on each call rather than retaining a previously valid record", async () => {
    const test = fixture();
    await expect(test.store.get(7)).resolves.toEqual(row());
    test.execute.mockResolvedValueOnce([[{ ...row(), sourceStatus: "failing" }], []]);
    await expect(test.store.get(7)).rejects.toThrow();
    test.execute.mockResolvedValueOnce([[], []]);
    await expect(test.store.get(7)).resolves.toBeNull();
    expect(test.execute).toHaveBeenCalledTimes(3);
  });
});
