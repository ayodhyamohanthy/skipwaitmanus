// SEO-company-backend: the public evidence rules for one checked board (bounds, links, sources, names).
import { describe, expect, it } from "vitest";
import { COMPANY_SEO_JOB_LIMIT, boardUrlsFor, createCompanySeoSources, discoveryQueryOf, evidenceFromBoard } from "./companySeoSources";

const T0 = Date.parse("2026-12-17T08:00:00.000Z");
const raw = (index: number, over: Partial<Parameters<typeof evidenceFromBoard>[0]["jobs"][number]> = {}) => ({
  externalId: `PROVIDER-ID-${index}`, title: `Role ${index}`, locations: ["Pune"], level: 3, jobFunction: "Engineering", publishedAt: new Date(T0 - index * 60_000).toISOString(),
  applyUrl: `https://job-boards.greenhouse.io/cedarlabs/jobs/${index}`, ...over,
});
const input = (jobs: ReturnType<typeof raw>[], over: Partial<Parameters<typeof evidenceFromBoard>[0]> = {}) => ({
  domain: "cedar-labs.com", name: "Cedar Labs", provider: "greenhouse" as const, boardUrls: boardUrlsFor("greenhouse", "cedarlabs"), checkedAtMs: T0, jobs, ...over,
});

describe("company SEO source evidence", () => {
  it("lists at most 50 jobs newest first, counts the rest and marks the page truncated", () => {
    const evidence = evidenceFromBoard(input(Array.from({ length: 60 }, (_, index) => raw(index + 1))))!;
    expect(evidence.jobs).toHaveLength(COMPANY_SEO_JOB_LIMIT);
    expect(evidence).toMatchObject({ state: "ready", total: 60, truncated: true });
    expect(evidence.jobs[0]?.title).toBe("Role 1");
    const extra = evidenceFromBoard(input([raw(1)], { extraTotal: 4 }))!;
    expect(extra).toMatchObject({ total: 5, truncated: true });
  });

  it("uses opaque public ids, never the provider's id, and drops duplicates", () => {
    const evidence = evidenceFromBoard(input([raw(1), raw(1)]))!;
    expect(evidence.jobs).toHaveLength(1);
    expect(evidence.jobs[0]?.id).toMatch(/^j[a-f0-9]{40}$/);
    expect(JSON.stringify(evidence)).not.toContain("PROVIDER-ID");
  });

  it("keeps only the board sources a listed job references; an empty board keeps its one checked source", () => {
    const both = evidenceFromBoard(input([raw(1), raw(2, { applyUrl: "https://boards.greenhouse.io/cedarlabs/jobs/2" })]))!;
    expect(both.sources.map(source => source.boardUrl)).toEqual(["https://job-boards.greenhouse.io/cedarlabs", "https://boards.greenhouse.io/cedarlabs"]);
    const empty = evidenceFromBoard(input([]))!;
    expect(empty).toMatchObject({ state: "empty", total: 0, truncated: false, jobs: [] });
    expect(empty.sources).toEqual([{ key: "greenhouse-1", provider: "greenhouse", boardUrl: "https://job-boards.greenhouse.io/cedarlabs", checkedAt: new Date(T0).toISOString() }]);
  });

  it("refuses a link outside the company's domain or the board's own path, and sanitizes text", () => {
    const evidence = evidenceFromBoard(input([
      raw(1, { applyUrl: "https://job-boards.greenhouse.io/othercorp/jobs/1" }),
      raw(2, { applyUrl: "https://cedar-labs.com.evil.net/jobs/2" }),
      raw(3, { applyUrl: "https://jobs.cedar-labs.com/3", title: "  Data\u0000 engineer \n", locations: ["  ", "Pune", "Pune", "x".repeat(250)] }),
      raw(4, { title: " \u0007 " }),
      raw(5, { applyUrl: "javascript:alert(1)" }),
    ]))!;
    expect(evidence.jobs.map(job => job.applyUrl)).toEqual(["https://jobs.cedar-labs.com/3"]);
    expect(evidence.jobs[0]).toMatchObject({ title: "Data engineer", locations: ["Pune", "x".repeat(200)] });
  });

  it("an unusable name or board yields no evidence", () => {
    expect(evidenceFromBoard(input([raw(1)], { name: " \u0000 " }))).toBeNull();
    expect(evidenceFromBoard(input([raw(1)], { boardUrls: ["http://user:pw@10.0.0.1/board"] }))).toBeNull();
    expect(boardUrlsFor("greenhouse", "../etc")).toEqual([]);
  });

  it("board paths per provider follow the provider's public hosts", () => {
    expect(boardUrlsFor("lever", "acme", "https://jobs.eu.lever.co/acme")).toEqual(["https://jobs.eu.lever.co/acme"]);
    expect(boardUrlsFor("lever", "acme", "https://acme.com/careers")).toEqual(["https://jobs.lever.co/acme"]);
    expect(boardUrlsFor("workable", "acme")).toEqual(["https://apply.workable.com/acme/"]);
    expect(boardUrlsFor("recruitee", "Acme")).toEqual(["https://acme.recruitee.com"]);
  });

  it("asks discovery the registrable domain's first label", () => {
    expect(discoveryQueryOf("northwind.com")).toBe("northwind");
    expect(discoveryQueryOf("acme-widgets.co.uk")).toBe("acme widgets");
  });
});

const NORMALIZED = (index: number) => ({
  externalId: `PROVIDER-ID-${index}`, title: `Role ${index}`, rawLocation: "Pune", locations: ["Pune"], workMode: "onsite" as const,
  department: "Engineering", applyUrl: `https://job-boards.greenhouse.io/cedarlabs/jobs/${index}`, snippet: "",
  publishedAt: new Date(T0 - index * 60_000).toISOString(),
});
const storedSource = (over: Partial<{ lastFetchedAt: Date | null }> = {}) => ({
  id: 7, companyId: 3, provider: "greenhouse", boardToken: "cedarlabs", evidenceUrl: "",
  status: "verified" as const, lastFetchedAt: new Date(T0 - 7 * 60 * 60_000), etag: "e1", lastCount: 2, ...over,
});
const directoryCompany = { id: 3, name: "Cedar Labs", primaryDomain: "cedar-labs.com" };

function sourcesWith(over: { readFresh?: () => Promise<ReturnType<typeof NORMALIZED>[] | null>; storedJobs?: unknown[] }) {
  const calls = { readFresh: 0, listJobs: 0 };
  const sources = createCompanySeoSources({
    catalog: {
      getSource: async () => storedSource(),
      listJobs: async () => { calls.listJobs += 1; return (over.storedJobs ?? []) as never; },
      readFresh: async () => { calls.readFresh += 1; return (over.readFresh ? await over.readFresh() : null) as never; },
    },
    discover: async () => ({ companies: [], degraded: false }),
    lookupBoard: async () => ({ state: "none" } as never),
  });
  return { sources, calls };
}

describe("company SEO directory read when the stored copy is too old to publish", () => {
  it("re-reads that one board on the page open and answers with the fresh list (D-452 (8))", async () => {
    const { sources, calls } = sourcesWith({ readFresh: async () => [NORMALIZED(1), NORMALIZED(2)] });
    const outcome = await sources.readDirectory(directoryCompany, T0);
    expect(outcome.status).toBe("healthy");
    expect(outcome.status === "healthy" && outcome.evidence).toMatchObject({ state: "ready", total: 2, checkedAtMs: T0 });
    expect(outcome.status === "healthy" && outcome.evidence.jobs).toHaveLength(2);
    expect(calls).toEqual({ readFresh: 1, listJobs: 0 });
  });

  it("still fails closed when that read fails", async () => {
    const { sources } = sourcesWith({ readFresh: async () => null });
    expect(await sources.readDirectory(directoryCompany, T0)).toEqual({ status: "unavailable", reason: "stale_source" });
  });

  it("never re-reads a board whose stored copy is still publishable", async () => {
    const calls = { readFresh: 0, listJobs: 0 };
    const publishable = createCompanySeoSources({
      catalog: {
        getSource: async () => storedSource({ lastFetchedAt: new Date(T0 - 60 * 60_000) }),
        listJobs: async () => { calls.listJobs += 1; return [] as never; },
        readFresh: async () => { calls.readFresh += 1; return null as never; },
      },
      discover: async () => ({ companies: [], degraded: false }),
      lookupBoard: async () => ({ state: "none" } as never),
    });
    const outcome = await publishable.readDirectory(directoryCompany, T0);
    expect(outcome).toMatchObject({ status: "healthy", evidence: { state: "empty" } });
    expect(calls).toEqual({ readFresh: 0, listJobs: 1 });
  });
});
