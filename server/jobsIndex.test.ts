import { describe, expect, it, vi } from "vitest";
import { createJobsIndex, type JobsIndexStore } from "./jobsIndex";
import type { JobsIndexCandidate, JobsIndexBoardSource } from "../shared/jobsIndex";

const company: JobsIndexCandidate = { name: "Acme", domain: "acme.com" };
const boardUrl = "https://job-boards.greenhouse.io/acme";

function memoryStore() {
  const companies = new Map<string, JobsIndexCandidate>();
  const sources = new Map<string, { company: JobsIndexCandidate; source: JobsIndexBoardSource; now: Date }>();
  const store: JobsIndexStore = {
    async registerSource(input) {
      const key = `${input.source.provider}:${input.source.boardToken}`;
      const existing = sources.get(key);
      if (existing) return existing.company.domain === input.company.domain ? "already_indexed" : "conflict";
      companies.set(input.company.domain, input.company);
      sources.set(key, input);
      return "added";
    },
    async countDailyAdditions() { return sources.size; },
  };
  return { store, companies, sources };
}

const listed = { state: "listed" as const, source: { provider: "greenhouse" as const, boardUrl } };

describe("verified worldwide jobs-index admission", () => {
  it("registers the proven employer and source once; a replay is idempotent", async () => {
    const memory = memoryStore();
    const lookup = vi.fn(async () => listed);
    const index = createJobsIndex({ store: memory.store, lookup });
    const now = new Date("2026-12-02T12:00:00.000Z");

    expect(await index.indexCandidate(company, now)).toEqual({ status: "added" });
    expect(await index.indexCandidate(company, now)).toEqual({ status: "already_indexed" });
    expect(memory.companies.size).toBe(1);
    expect(memory.sources.size).toBe(1);
    expect([...memory.sources.values()][0]).toMatchObject({
      company,
      source: {
        provider: "greenhouse",
        boardToken: "acme",
        evidenceUrl: `${boardUrl}#skipwait-jobs-index-proof-v1`,
      },
      now,
    });
  });

  it.each([
    { state: "none" as const, source: null, expected: "not_proven" },
    { state: "degraded" as const, source: null, expected: "unavailable" },
  ])("does not admit a board when lookup is $state", async ({ state, source, expected }) => {
    const memory = memoryStore();
    const lookup = vi.fn(async () => ({ state, source }));
    const index = createJobsIndex({ store: memory.store, lookup });

    expect(await index.indexCandidate(company, new Date("2026-12-02T12:00:00.000Z"))).toEqual({ status: expected });
    expect(memory.companies.size).toBe(0);
    expect(memory.sources.size).toBe(0);
  });

  it("refuses a lookup result whose board URL does not match the declared provider", async () => {
    const memory = memoryStore();
    const lookup = vi.fn(async () => ({ state: "listed" as const, source: { provider: "greenhouse" as const, boardUrl: "https://evil.example/acme" } }));
    const index = createJobsIndex({ store: memory.store, lookup });

    expect(await index.indexCandidate(company, new Date("2026-12-02T12:00:00.000Z"))).toEqual({ status: "not_proven" });
    expect(memory.companies.size).toBe(0);
    expect(memory.sources.size).toBe(0);
  });

  it("rejects malformed identity before any board lookup or persistence", async () => {
    const memory = memoryStore();
    const lookup = vi.fn(async () => listed);
    const index = createJobsIndex({ store: memory.store, lookup });

    expect(await index.indexCandidate({ ...company, query: "Acme hiring" }, new Date("2026-12-02T12:00:00.000Z"))).toEqual({ status: "not_proven" });
    expect(lookup).not.toHaveBeenCalled();
    expect(memory.companies.size).toBe(0);
    expect(memory.sources.size).toBe(0);
  });
});
