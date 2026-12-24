// JOBS-phenom (D-1126): a phenom career site's own widget endpoint as a catalog provider. The live proof is Adobe's
// 275, Cisco's 1,304 and Mastercard's 486 postings read on 23 Dec 2026; these tests pin the mapping, the pagination
// and the refusals so the live read cannot drift.
import { describe, expect, it, vi } from "vitest";
import { fetchPhenomJobBoard, parsePhenomJobs, phenomBoardUrl, phenomWidgetsBody, PHENOM_PAGE_SIZE } from "./phenom";

const job = (id: string, extra: object = {}) => ({
  jobId: id,
  title: `Role ${id}`,
  cityState: "San Jose, California",
  country: "United States of America",
  category: "Product and Engineering",
  type: "Full time",
  postedDate: "2026-12-08T00:00:00.000+0000",
  applyUrl: `https://cisco.wd5.myworkdayjobs.com/Cisco_Careers/job/Role_${id}/apply`,
  descriptionTeaser: "Join us as a Senior Staff Engineer.",
  ...extra,
});
const page = (total: number, jobs: object[]) => ({ refineSearch: { status: 200, hits: jobs.length, totalHits: total, data: { jobs } } });

describe("mapping a phenom posting", () => {
  it("carries the fields the catalog needs and the site's own apply target", () => {
    const [mapped] = parsePhenomJobs(page(1, [job("2029617")]));
    expect(mapped).toMatchObject({
      externalId: "2029617",
      title: "Role 2029617",
      rawLocation: "San Jose, California, United States of America",
      department: "Product and Engineering",
      applyUrl: "https://cisco.wd5.myworkdayjobs.com/Cisco_Careers/job/Role_2029617/apply",
      snippet: "Join us as a Senior Staff Engineer.",
      publishedAt: "2026-12-08T00:00:00.000Z",
    });
    expect(mapped.locations.length).toBeGreaterThan(0);
  });
  it("reads a remote posting as remote and keeps Remote in its places", () => {
    const [mapped] = parsePhenomJobs(page(1, [job("1", { cityState: "Remote", country: "" })]));
    expect(mapped.workMode).toBe("remote");
    expect(mapped.locations).toEqual(["Remote"]);
  });
  it("answers with no jobs when the site returns an empty page", () => {
    expect(parsePhenomJobs(page(0, []))).toEqual([]);
  });
});

describe("reading a phenom board", () => {
  const respond = (pages: object[]) => vi.fn(async (_url: string, init?: { body?: string }) => {
    const from = Number(JSON.parse(String(init?.body ?? "{}")).from ?? 0);
    const body = pages[from / PHENOM_PAGE_SIZE];
    if (!body) return new Response(JSON.stringify({ refineSearch: { totalHits: 0, data: { jobs: [] } } }), { status: 200, headers: { "content-type": "application/json" } });
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  });

  it("posts the site's own refineSearch body to /widgets and reads every page to the site's totalHits", async () => {
    const first = page(150, Array.from({ length: PHENOM_PAGE_SIZE }, (_, i) => job(String(i))));
    const second = page(150, Array.from({ length: 50 }, (_, i) => job(String(PHENOM_PAGE_SIZE + i))));
    const fetchImpl = respond([first, second]);
    const read = await fetchPhenomJobBoard({ provider: "phenom", boardToken: "careers.cisco.com" }, { fetchImpl: fetchImpl as never });
    expect(read.ok).toBe(true);
    if (!read.ok || read.notModified) throw new Error("expected a complete read");
    expect(read.jobs).toHaveLength(150);
    expect(read.jobs[149].externalId).toBe(String(PHENOM_PAGE_SIZE + 49));
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, { method?: string; body?: string }];
    expect(url).toBe("https://careers.cisco.com/widgets");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body)).from).toBe(0);
    expect(JSON.parse(String(init.body)).size).toBe(PHENOM_PAGE_SIZE);
    expect(JSON.parse(String(init.body)).ddoKey).toBe("refineSearch");
  });

  it("refuses a read that stopped short of the site's own total", async () => {
    const first = page(150, Array.from({ length: PHENOM_PAGE_SIZE }, (_, i) => job(String(i))));
    const empty = page(150, []);
    const read = await fetchPhenomJobBoard({ provider: "phenom", boardToken: "careers.cisco.com" }, { fetchImpl: respond([first, empty]) as never });
    // JOBS-phenom-evidence: the refusal says how far it got, not only that it stopped.
    expect(read).toMatchObject({ ok: false, reason: "budget_exhausted" });
    expect(read.ok ? "" : read.detail).toContain("read 100 of the board's 150 postings");
  });

  it("refuses a board that repeats an id, rather than hide one opening behind another", async () => {
    const repeated = page(2, [job("7"), job("7")]);
    const read = await fetchPhenomJobBoard({ provider: "phenom", boardToken: "careers.cisco.com" }, { fetchImpl: respond([repeated]) as never });
    expect(read).toMatchObject({ ok: false, reason: "invalid_payload" });
    expect(read.ok ? "" : read.detail).toContain("1 repeated posting id(s) across 2 postings");
  });

  it("refuses a posting with no apply target instead of inventing one", async () => {
    const broken = page(1, [{ ...job("9"), applyUrl: undefined }]);
    const read = await fetchPhenomJobBoard({ provider: "phenom", boardToken: "careers.cisco.com" }, { fetchImpl: respond([broken]) as never });
    // JOBS-phenom-evidence: the first schema issue names the field that failed, not just the payload as a whole.
    expect(read).toMatchObject({ ok: false, reason: "invalid_payload" });
    expect(read.ok ? "" : read.detail).toContain("applyUrl");
  });

  it("refuses a payload that is not a phenom widget answer", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ jobs: [] }), { status: 200, headers: { "content-type": "application/json" } }));
    const read = await fetchPhenomJobBoard({ provider: "phenom", boardToken: "careers.cisco.com" }, { fetchImpl: fetchImpl as never });
    expect(read).toMatchObject({ ok: false, reason: "invalid_payload" });
    expect(read.ok ? "" : read.detail).toContain("envelope jobs");
  });

  it("refuses a token that is a path or another provider, before any network call", async () => {
    const fetchImpl = vi.fn();
    expect(await fetchPhenomJobBoard({ provider: "phenom", boardToken: "careers.cisco.com/jobs" }, { fetchImpl: fetchImpl as never })).toEqual({ ok: false, reason: "invalid_input" });
    expect(await fetchPhenomJobBoard({ provider: "greenhouse", boardToken: "careers.cisco.com" }, { fetchImpl: fetchImpl as never })).toEqual({ ok: false, reason: "invalid_input" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe("the wire shape", () => {
  it("sends the search body the site's own results page sends", () => {
    const body = JSON.parse(phenomWidgetsBody(100, 100));
    expect(body).toMatchObject({ ddoKey: "refineSearch", from: 100, size: 100, pageId: "page12", siteType: "external" });
  });
  it("names the board root a person opens", () => {
    expect(phenomBoardUrl("careers.adobe.com")).toBe("https://careers.adobe.com/");
  });
});
