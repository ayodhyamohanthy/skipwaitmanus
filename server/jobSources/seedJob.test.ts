// JOBS-seed-runs (3 Jan 2027, owner): the seeder had no caller in production. This is the job that calls it, and the
// line the next diagnosis reads: a run names what it added and what it could not, and a second run inside the same
// window adds nothing.
import { describe, expect, it, vi } from "vitest";
import { createJobSourceSeedJob } from "./seedJob";
import { companies, companyJobSources } from "../../drizzle/schema";
import type { JobSourceSeed } from "../../shared/jobSourceSeed";

type Row = Record<string, unknown>;

// The seeder reads exactly twice per entry - the company by slug, then the source by (company, provider, board) - so the
// harness scripts those reads in order and records the inserts. That keeps the assertions about the job's own output
// rather than about a SQL mock.
function fakeDb(script: Row[][], initialSources: Row[] = []) {
  const reads = [...script];
  const sourceRows = [...initialSources];
  const db: any = {
    select: () => ({ from: () => ({ where: () => ({ limit: async () => reads.shift() ?? [] }) }) }),
    insert: (table: unknown) => ({
      values: async (values: Row) => {
        // Only the source table is counted: the seeder also records its write in the activity log.
        if (table === companyJobSources) sourceRows.push({ id: sourceRows.length + 1, ...values });
        return [{ insertId: sourceRows.length }];
      },
    }),
    transaction: async (run: (tx: unknown) => Promise<unknown>) => run(db),
    sourceRows,
  };
  return db;
}

const SEED: JobSourceSeed[] = [
  { companySlug: "barclays", provider: "workday", boardToken: "barclays.wd3.myworkdayjobs.com/External", evidenceUrl: "https://barclays.wd3.myworkdayjobs.com/External", verifiedAt: "2026-12-20T00:00:00Z" },
  { companySlug: "intel", provider: "workday", boardToken: "intel.wd1.myworkdayjobs.com/External", evidenceUrl: "https://intel.wd1.myworkdayjobs.com/External", verifiedAt: "2026-12-20T00:00:00Z" },
] as unknown as JobSourceSeed[];

const BARCLAYS = [{ id: 1, slug: "barclays" }];
const INTEL = [{ id: 2, slug: "intel" }];
const NOTHING: Row[] = [];

describe("the job-source seed job", () => {
  it("inserts a missing row and says which one it added", async () => {
    const db = fakeDb([BARCLAYS, NOTHING]);
    const lines: string[] = [];
    const job = createJobSourceSeedJob({ getDb: async () => db as never, seed: [SEED[0]!], log: line => lines.push(line) });
    const output = await job({ nowMs: Date.now(), windowKey: "w" });
    expect(output.processed).toBe(1);
    expect(output.failed).toBe(0);
    expect(lines[0]).toContain("added=1");
    expect(lines.some(line => line.includes("barclays") && line.includes("added"))).toBe(true);
    expect(db.sourceRows).toHaveLength(1);
  });

  it("adds nothing for a board that already has its row, and names no entry it already has", async () => {
    const existing = [{ id: 9, companyId: 1, provider: "workday", boardToken: "barclays.wd3.myworkdayjobs.com/External" }];
    const db = fakeDb([BARCLAYS, existing], existing);
    const lines: string[] = [];
    const job = createJobSourceSeedJob({ getDb: async () => db as never, seed: [SEED[0]!], log: line => lines.push(line) });
    const output = await job({ nowMs: Date.now(), windowKey: "w" });
    expect(output.processed).toBe(0);
    expect(db.sourceRows).toHaveLength(1);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("added=0");
  });

  it("names a company that has no row rather than failing silently", async () => {
    const db = fakeDb([NOTHING]);
    const lines: string[] = [];
    const job = createJobSourceSeedJob({ getDb: async () => db as never, seed: [SEED[0]!], log: line => lines.push(line) });
    const output = await job({ nowMs: Date.now(), windowKey: "w" });
    expect(output.processed).toBe(0);
    expect(lines[0]).toContain("missing=1");
    expect(lines.some(line => line.includes("company_missing"))).toBe(true);
  });

  it("reports a database that will not open instead of looking like a clean run", async () => {
    const job = createJobSourceSeedJob({ getDb: async () => null, seed: SEED, log: () => undefined });
    const output = await job({ nowMs: Date.now(), windowKey: "w" });
    expect(output.failed).toBe(1);
    expect(output.firstError).toBeInstanceOf(Error);
  });
});
