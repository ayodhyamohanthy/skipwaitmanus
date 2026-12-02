import { describe, expect, it, vi } from "vitest";
import { JOBS_INDEX_DAILY_ADDITION_LIMIT, type JobsIndexCandidate } from "../shared/jobsIndex";
import { createJobsIndexSweep, type JobsIndexSweepStore } from "./jobsIndexSweep";

const acme: JobsIndexCandidate = { name: "Acme", domain: "acme.com" };
const beta: JobsIndexCandidate = { name: "Beta", domain: "beta.example" };
const gamma: JobsIndexCandidate = { name: "Gamma", domain: "gamma.example" };
const T0 = Date.parse("2026-12-02T12:00:00.000Z");

function store(overrides: Partial<JobsIndexSweepStore> = {}): JobsIndexSweepStore {
  return {
    listSearchPicks: async () => [acme],
    listDirectoryCompanies: async () => [acme, beta],
    countDailyAdditions: async () => 0,
    registerSource: async () => "added",
    ...overrides,
  };
}

describe("bounded worldwide jobs-index sweep", () => {
  it("stays inert while disabled, before reading candidates or contacting discovery", async () => {
    const listSearchPicks = vi.fn(async () => [acme]);
    const discover = vi.fn(async () => ({ companies: [], degraded: false }));
    const indexCandidate = vi.fn(async () => ({ status: "added" as const }));
    const run = createJobsIndexSweep({
      enabled: () => false,
      store: store({ listSearchPicks }),
      discover,
      indexCandidate,
    });

    await expect(run({ nowMs: T0, windowKey: "2026-12-02T00:00Z" })).resolves.toMatchObject({ processed: 0, failed: 0, skipped: "flag_off" });
    expect(listSearchPicks).not.toHaveBeenCalled();
    expect(discover).not.toHaveBeenCalled();
    expect(indexCandidate).not.toHaveBeenCalled();
  });

  it("indexes explicit discovery picks first, then verified discovery results, then directory companies", async () => {
    const indexed: JobsIndexCandidate[] = [];
    const run = createJobsIndexSweep({
      enabled: () => true,
      store: store({ listSearchPicks: async () => [acme], listDirectoryCompanies: async () => [acme, beta] }),
      discover: async query => ({ companies: query === "Acme" ? [gamma] : [gamma], degraded: false }),
      indexCandidate: async candidate => { indexed.push(candidate); return { status: "added" }; },
      discoverySeedLimit: 1,
    });

    const result = await run({ nowMs: T0, windowKey: "2026-12-02T00:00Z" });
    expect(indexed).toEqual([acme, gamma, beta]);
    expect(result).toMatchObject({ processed: 3, added: 3, failed: 0 });
  });

  it("stops new admissions at the persisted UTC-day cap, including across retries", async () => {
    const indexed: JobsIndexCandidate[] = [];
    const run = createJobsIndexSweep({
      enabled: () => true,
      store: store({
        listSearchPicks: async () => [acme, beta],
        listDirectoryCompanies: async () => [],
        countDailyAdditions: async () => JOBS_INDEX_DAILY_ADDITION_LIMIT - 1,
      }),
      discover: async () => ({ companies: [], degraded: false }),
      indexCandidate: async candidate => { indexed.push(candidate); return { status: "added" }; },
    });

    await expect(run({ nowMs: T0, windowKey: "2026-12-02T00:00Z" })).resolves.toMatchObject({ processed: 1, added: 1 });
    expect(indexed).toEqual([acme]);
  });

  it("does not scan anything once today's verified-source cap is already full", async () => {
    const listSearchPicks = vi.fn(async () => [acme]);
    const indexCandidate = vi.fn(async () => ({ status: "added" as const }));
    const run = createJobsIndexSweep({
      enabled: () => true,
      store: store({ listSearchPicks, countDailyAdditions: async () => JOBS_INDEX_DAILY_ADDITION_LIMIT }),
      discover: vi.fn(async () => ({ companies: [], degraded: false })),
      indexCandidate,
    });

    await expect(run({ nowMs: T0, windowKey: "2026-12-02T00:00Z" })).resolves.toMatchObject({ processed: 0, added: 0, skipped: "daily_cap" });
    expect(listSearchPicks).not.toHaveBeenCalled();
    expect(indexCandidate).not.toHaveBeenCalled();
  });
});
