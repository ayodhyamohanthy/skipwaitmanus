import { describe, expect, it } from "vitest";
import { fetchJobBoard } from "./greenhouse";
import {
  JOBTECH_API_HOST,
  JOBTECH_MAX_PAGES,
  JOBTECH_PAGE_SIZE,
  JOBTECH_REQUEST_GAP_MS,
  fetchJobTechJobs,
  jobTechCatalogJob,
  resetJobTechPacing,
  type JobTechHit,
} from "./officialFeeds";

const hit = (id: number, over: Partial<JobTechHit> = {}): JobTechHit => ({
  id: String(id), headline: `Roll ${id}`, webpage_url: `https://arbetsformedlingen.se/platsbanken/annonser/${id}`,
  employer: { name: "Arbetsförmedlingen", organization_number: "2021002114" },
  workplace_address: { city: "Solna", municipality: "Solna", region: "Stockholms län", country: "Sverige" },
  publication_date: "2026-12-18T15:15:23", description: { text: "Ansök nu" }, removed: false,
  ...over,
});
const page = (total: number, hits: unknown[]) => JSON.stringify({ total: { value: total }, hits });
const noWait = { now: () => 1, sleep: async () => undefined };

describe("official public-sector feeds (D-609)", () => {
  it("lists a job under the employer the feed names, with its own place and page", () => {
    expect(jobTechCatalogJob(hit(31874519))).toMatchObject({
      externalId: "31874519", title: "Roll 31874519", applyUrl: "https://arbetsformedlingen.se/platsbanken/annonser/31874519",
      locations: ["Solna, Stockholms län, Sverige"], rawLocation: "Solna, Stockholms län, Sverige", workMode: "unknown",
      publishedAt: "2026-12-18T15:15:23.000Z",
    });
    // A hit that names no employer has no company to be listed under.
    expect(jobTechCatalogJob(hit(1, { employer: { name: "  " } }))).toBeNull();
    expect(jobTechCatalogJob(hit(2, { employer: null }))).toBeNull();
    expect(jobTechCatalogJob(hit(3, { workplace_address: null }))?.locations).toEqual([]);
  });

  it("reads an employer's pages in order until the list is complete, at the API's own host", async () => {
    resetJobTechPacing();
    const urls: string[] = [];
    const fetchImpl = async (url: unknown) => {
      urls.push(String(url));
      const parsed = new URL(String(url));
      expect(parsed.hostname).toBe(JOBTECH_API_HOST);
      expect(parsed.searchParams.get("employer")).toBe("Arbetsförmedlingen");
      expect(parsed.searchParams.get("limit")).toBe(String(JOBTECH_PAGE_SIZE));
      const offset = Number(parsed.searchParams.get("offset"));
      return new Response(offset === 0
        ? page(102, Array.from({ length: JOBTECH_PAGE_SIZE }, (_, index) => hit(index + 1)))
        : page(102, [hit(101), hit(102)]));
    };
    const result = await fetchJobTechJobs("Arbetsförmedlingen", { ...noWait, fetchImpl });
    expect(result).toMatchObject({ ok: true, notModified: false });
    if (result.ok && !result.notModified) expect(result.jobs.map(job => job.externalId)).toEqual([...Array.from({ length: 100 }, (_, index) => String(index + 1)), "101", "102"]);
    expect(urls).toEqual([
      `https://${JOBTECH_API_HOST}/search?employer=Arbetsf%C3%B6rmedlingen&limit=${JOBTECH_PAGE_SIZE}&offset=0`,
      `https://${JOBTECH_API_HOST}/search?employer=Arbetsf%C3%B6rmedlingen&limit=${JOBTECH_PAGE_SIZE}&offset=${JOBTECH_PAGE_SIZE}`,
    ]);
  });

  it("drops a removed hit and a hit that names no employer", async () => {
    const fetchImpl = async () => new Response(page(3, [hit(1), hit(2, { removed: true }), hit(3, { employer: null })]));
    const result = await fetchJobTechJobs("Arbetsförmedlingen", { ...noWait, fetchImpl });
    expect(result).toMatchObject({ ok: true, notModified: false });
    if (result.ok && !result.notModified) expect(result.jobs.map(job => job.externalId)).toEqual(["1"]);
  });

  it("keeps only hits whose named employer is the requested employer, not the API's fuzzy matches", async () => {
    // The JobSearch employer= filter is a text search: it also matches "Arbetsförmedlingen Södra Skåne",
    // "Hänvisning till Arbetsförmedlingen" and (for "Region Stockholm") "Kriminalvården". A source sync writes
    // under its own company, so only an exact (case/space-insensitive) employer belongs there.
    const fetchImpl = async () => new Response(page(5, [
      hit(1),
      hit(2, { employer: { name: "  Arbetsförmedlingen  " } }),
      hit(3, { employer: { name: "Arbetsförmedlingen Södra Skåne" } }),
      hit(4, { employer: { name: "Hänvisning till Arbetsförmedlingen" } }),
      hit(5, { employer: { name: "Region Stockholm" } }),
    ]));
    const result = await fetchJobTechJobs("Arbetsförmedlingen", { ...noWait, fetchImpl });
    expect(result).toMatchObject({ ok: true, notModified: false });
    if (result.ok && !result.notModified) expect(result.jobs.map(job => job.externalId)).toEqual(["1", "2"]);
  });

  it("matches the requested employer name without case or repeated-space differences", async () => {
    const fetchImpl = async () => new Response(page(3, [
      hit(1, { employer: { name: "REGION STOCKHOLM" } }),
      hit(2, { employer: { name: "Region   Stockholm" } }),
      hit(3, { employer: { name: "Kriminalvården" } }),
    ]));
    const result = await fetchJobTechJobs("Region Stockholm", { ...noWait, fetchImpl });
    expect(result).toMatchObject({ ok: true, notModified: false });
    if (result.ok && !result.notModified) expect(result.jobs.map(job => job.externalId)).toEqual(["1", "2"]);
  });

  it("fails the whole read on a page that is not the documented shape, never returning part of the list", async () => {
    const fetchImpl = async (url: unknown) => new Response(Number(new URL(String(url)).searchParams.get("offset")) === 0
      ? page(102, Array.from({ length: JOBTECH_PAGE_SIZE }, (_, index) => hit(index + 1)))
      : JSON.stringify({ total: { value: 102 }, hits: [{ id: "broken" }] }));
    await expect(fetchJobTechJobs("Arbetsförmedlingen", { ...noWait, fetchImpl })).resolves.toEqual({ ok: false, reason: "invalid_payload" });
  });

  it("returns no partial list when the employer's list runs past the page cap", async () => {
    const fetchImpl = async (url: unknown) => {
      const offset = Number(new URL(String(url)).searchParams.get("offset"));
      return new Response(page(10_000, Array.from({ length: JOBTECH_PAGE_SIZE }, (_, index) => hit(offset + index + 1))));
    };
    await expect(fetchJobTechJobs("Arbetsförmedlingen", { ...noWait, fetchImpl })).resolves.toEqual({ ok: false, reason: "over_cap" });
    expect(JOBTECH_MAX_PAGES).toBe(5);
  });

  it("keeps a failed page a failure, never an empty list", async () => {
    const result = await fetchJobTechJobs("Arbetsförmedlingen", { ...noWait, fetchImpl: async () => new Response("not found", { status: 404 }) });
    expect(result).toMatchObject({ ok: false, reason: "http_error", status: 404 });
    expect((result as { jobs?: unknown[] }).jobs).toBeUndefined();
  });

  it("refuses an unusable employer name before any request", async () => {
    const fetchImpl = async () => { throw new Error("no request expected"); };
    await expect(fetchJobTechJobs("  ", { ...noWait, fetchImpl })).resolves.toEqual({ ok: false, reason: "invalid_input" });
    await expect(fetchJobTechJobs("x".repeat(121), { ...noWait, fetchImpl })).resolves.toEqual({ ok: false, reason: "invalid_input" });
  });

  it("dispatches a jobtech catalog source to the JobTech reader with the source row's employer", async () => {
    resetJobTechPacing();
    const urls: string[] = [];
    const fetchImpl = async (url: unknown) => {
      urls.push(String(url));
      return new Response(page(1, [hit(77)]), { status: 200 });
    };
    const result = await fetchJobBoard({ provider: "jobtech", boardToken: "Arbetsförmedlingen" }, { fetchImpl });
    expect(result).toMatchObject({ ok: true, notModified: false });
    if (result.ok && !result.notModified) expect(result.jobs.map(job => job.externalId)).toEqual(["77"]);
    expect(urls).toHaveLength(1);
    expect(new URL(urls[0]).searchParams.get("employer")).toBe("Arbetsförmedlingen");
  });

  it("keeps the API's one-second gap between two pages", async () => {
    resetJobTechPacing();
    let at = 5_000;
    const waits: number[] = [];
    const fetchImpl = async (url: unknown) => {
      const offset = Number(new URL(String(url)).searchParams.get("offset"));
      return new Response(offset === 0
        ? page(101, Array.from({ length: JOBTECH_PAGE_SIZE }, (_, index) => hit(index + 1)))
        : page(101, [hit(101)]));
    };
    const result = await fetchJobTechJobs("Arbetsförmedlingen", { fetchImpl, now: () => at, sleep: async ms => { waits.push(ms); at += ms; } });
    expect(result).toMatchObject({ ok: true, notModified: false });
    expect(waits).toEqual([JOBTECH_REQUEST_GAP_MS]);
  });
});
