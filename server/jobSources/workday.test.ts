import { describe, expect, it } from "vitest";
import {
  WORKDAY_PAGE_SIZE, fetchWorkdayJobBoard, workdayJobOf, workdayPagePostings, workdayPostingUrl, workdaySearchBody,
  workdaySearchUrl, workdayTargetOf,
} from "./workday";

const TARGET = workdayTargetOf("accenture.wd103.myworkdayjobs.com/AccentureCareers")!;
const posting = (n: number, location = "Bengaluru") => ({
  title: `Product Designer ${n}`,
  externalPath: `/job/Bengaluru/Product-Designer_${14969240 + n}`,
  postedOn: "Posted 18 Days Ago",
  bulletFields: [`R00${n}`, location],
});

describe("Workday token shape (D-1025, widened additively)", () => {
  it("reads a host plus one site segment", () => {
    expect(workdayTargetOf("accenture.wd103.myworkdayjobs.com/AccentureCareers")).toEqual({
      host: "accenture.wd103.myworkdayjobs.com", site: "AccentureCareers", tenant: "accenture",
    });
  });

  it("still reads a bare host, so a provider that needs only a host is unchanged", () => {
    expect(workdayTargetOf("accenture.wd103.myworkdayjobs.com")).toEqual({
      host: "accenture.wd103.myworkdayjobs.com", site: null, tenant: "accenture",
    });
  });

  it("refuses a scheme, a deeper path, a trailing slash, a port and a query rather than cleaning them up", () => {
    for (const bad of [
      "https://accenture.wd103.myworkdayjobs.com/AccentureCareers",
      "accenture.wd103.myworkdayjobs.com/AccentureCareers/job",
      "accenture.wd103.myworkdayjobs.com/",
      "accenture.wd103.myworkdayjobs.com:443",
      "accenture.wd103.myworkdayjobs.com/AccentureCareers?x=1",
      "not a host",
      "",
    ]) expect(workdayTargetOf(bad)).toBeNull();
  });

  it("has no search URL without a site, because the site cannot be guessed from the host", () => {
    expect(workdaySearchUrl(TARGET)).toBe("https://accenture.wd103.myworkdayjobs.com/wday/cxs/accenture/AccentureCareers/jobs");
    expect(workdaySearchUrl(workdayTargetOf("accenture.wd103.myworkdayjobs.com")!)).toBeNull();
  });

  it("builds the posting page the issue measured, and refuses a path that is not a posting", () => {
    expect(workdayPostingUrl(TARGET, "/job/Bengaluru/Product-Designer_14969243"))
      .toBe("https://accenture.wd103.myworkdayjobs.com/en-US/AccentureCareers/job/Bengaluru/Product-Designer_14969243");
    expect(workdayPostingUrl(TARGET, "/refreshFacet/x")).toBeNull();
    expect(workdayPostingUrl(TARGET, "/job/../../admin")).toBeNull();
  });
});

describe("Workday postings", () => {
  it("maps one posting: req id from bulletFields, location, and the posting page as the apply URL", () => {
    expect(workdayJobOf(TARGET, posting(1))).toEqual({
      externalId: "R001", title: "Product Designer 1", rawLocation: "Bengaluru", locations: ["Bengaluru"],
      workMode: "unknown", department: null,
      applyUrl: "https://accenture.wd103.myworkdayjobs.com/en-US/AccentureCareers/job/Bengaluru/Product-Designer_14969241",
      snippet: "", publishedAt: null,
    });
  });

  it("never invents a date from \"Posted 18 Days Ago\", and never invents a location", () => {
    const job = workdayJobOf(TARGET, { title: "Designer", externalPath: "/job/X/Designer_R00361731", postedOn: "Posted 18 Days Ago", bulletFields: ["R00361731"] })!;
    expect(job.publishedAt).toBeNull();
    expect(job.locations).toEqual([]);
    expect(job.rawLocation).toBeNull();
  });

  it("drops a posting with no title or no path instead of guessing one", () => {
    expect(workdayJobOf(TARGET, { externalPath: "/job/X/Y_1", bulletFields: ["1"] })).toBeNull();
    expect(workdayJobOf(TARGET, { title: "Designer", bulletFields: ["1"] })).toBeNull();
  });

  it("rejects a payload that is not a Workday search response", () => {
    expect(workdayPagePostings({ total: 0 })).toBeNull();
    expect(workdayPagePostings(null)).toBeNull();
    expect(workdayPagePostings({ jobPostings: [] })).toEqual([]);
  });
});

describe("Workday reader pages until a short page and never on total", () => {
  const respond = (pages: Array<{ total: number; postings: ReturnType<typeof posting>[] }>) => {
    let call = 0;
    const seen: string[] = [];
    const fetchImpl = (async (url: string, init: { body?: string }) => {
      seen.push(String(init?.body ?? ""));
      const page = pages[Math.min(call, pages.length - 1)];
      call += 1;
      return new Response(JSON.stringify({ total: page.total, jobPostings: page.postings }), { status: 200, headers: { "content-type": "application/json" } });
    }) as unknown as Parameters<typeof fetchWorkdayJobBoard>[1]["fetchImpl"];
    return { fetchImpl, bodies: () => seen };
  };

  it("keeps paging when total says 0 but the page is full", async () => {
    const full = Array.from({ length: WORKDAY_PAGE_SIZE }, (_, i) => posting(i + 1));
    const { fetchImpl, bodies } = respond([{ total: 0, postings: full }, { total: 0, postings: [posting(99)] }]);
    const result = await fetchWorkdayJobBoard({ provider: "workday", boardToken: "accenture.wd103.myworkdayjobs.com/AccentureCareers" }, { fetchImpl });
    expect(result).toMatchObject({ ok: true });
    expect(result.ok && result.jobs).toHaveLength(WORKDAY_PAGE_SIZE + 1);
    expect(bodies()).toHaveLength(2);
    expect(bodies()[1]).toContain(`"offset":${WORKDAY_PAGE_SIZE}`);
  });

  it("stops on a short page even when total is the 2000 cap", async () => {
    const { fetchImpl, bodies } = respond([{ total: 2000, postings: [posting(1), posting(2)] }]);
    const result = await fetchWorkdayJobBoard({ provider: "workday", boardToken: "accenture.wd103.myworkdayjobs.com/AccentureCareers" }, { fetchImpl });
    expect(result.ok && result.jobs).toHaveLength(2);
    expect(bodies()).toHaveLength(1);
  });

  it("refuses a source that is not an admitted host and site before any request", async () => {
    let called = 0;
    const fetchImpl = (async () => { called += 1; return new Response("{}", { status: 200 }); }) as unknown as Parameters<typeof fetchWorkdayJobBoard>[1]["fetchImpl"];
    for (const boardToken of [
      "expedia.wd108.myworkdayjobs.com/External",
      "accenture.wd103.myworkdayjobs.com/AccentureLeadershipCareers",
      "accenture.wd103.myworkdayjobs.com",
      "evil.example.com/AccentureCareers",
    ]) expect(await fetchWorkdayJobBoard({ provider: "workday", boardToken }, { fetchImpl })).toEqual({ ok: false, reason: "invalid_input" });
    expect(called).toBe(0);
  });

  it("sends the search body the issue measured", () => {
    expect(workdaySearchBody("design", 20)).toBe('{"appliedFacets":{},"limit":20,"offset":20,"searchText":"design"}');
  });
});
