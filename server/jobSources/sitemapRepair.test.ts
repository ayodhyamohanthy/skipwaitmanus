// JOBS-place-repair (owner, 29 Dec 2026): a row stored before place-reading landed keeps a null place until its own
// posting is read again. The sitemap reader rotates one slice of a long URL list per pass - Capgemini holds 6,144
// posting URLs at 200 a pass on a six-hour cadence, about a week for one revolution - so those rows waited a week.
// These two cases are the two directions that make the repair safe: a placeless row is read on the next pass, and a
// row that already has a place is not read again. The cursor is asserted in both, because a repair read that moved the
// rotation would trade one gap for another.
import { beforeEach, describe, expect, it } from "vitest";
import { fetchSitemapJobBoard, resetSitemapCachesForTests, SITEMAP_REPAIR_MAX } from "./sitemapJobs";
import { PLACE_REPAIR_LIMIT } from "./catalogSyncStore";

const HOST = "careers.capgemini.com";
const ROBOTS = `User-agent: *
Disallow: /applybutton/
Disallow: /services/`;

const A = `https://${HOST}/job/Chennai-CONSULTANT-L2-IND-600119/1341155655/`;
const B = `https://${HOST}/job/Pune-DESIGNER-IND-411001/1341155656/`;
const C = `https://${HOST}/job/Navi-Mumbai-ANALYST-IND-400703/1341155657/`;

const sitemap = (locs: string[]) => `<?xml version="1.0" encoding="UTF-8"?><urlset>${locs.map(loc => `<url><loc>${loc}</loc></url>`).join("")}</urlset>`;

/** The SuccessFactors markup the admitted host serves: the country in one header span, the city list in the next. */
const page = (title: string) =>
  `<html><head><title>${title} Job Details</title></head><body>
   <span xml:lang="en-US" lang="en-US" class="rtltextaligneligible">India</span>
   <span xml:lang="en-US" lang="en-US" class="rtltextaligneligible">| Navi Mumbai, Maharashtra</span>
   </body></html>`;

function io(extra: Record<string, string> = {}) {
  const calls: string[] = [];
  const routes: Record<string, string> = {
    [`https://${HOST}/robots.txt`]: ROBOTS,
    [`https://${HOST}/sitemap.xml`]: sitemap([A, B, C]),
    [A]: page("Consultant"),
    [B]: page("Designer"),
    [C]: page("Analyst"),
    ...extra,
  };
  const fetchImpl = (async (url: string) => {
    calls.push(String(url));
    const body = routes[String(url)];
    if (body === undefined) return new Response("not found", { status: 404 });
    return new Response(body, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
  }) as unknown as Parameters<typeof fetchSitemapJobBoard>[1]["fetchImpl"];
  return { fetchImpl, calls };
}

beforeEach(() => resetSitemapCachesForTests());

describe("the two caps agree", () => {
  it("hands the reader no more URLs than it will read", () => {
    // Two modules, two constants, one number: the store must not build a list the reader silently truncates.
    expect(PLACE_REPAIR_LIMIT).toBe(SITEMAP_REPAIR_MAX);
  });
});

describe("a stored row with no place is repaired on the next pass", () => {
  it("reads the placeless row even though the slice would not have reached it, and leaves the cursor where it was", async () => {
    const { fetchImpl, calls } = io();
    // Budget 1 means the slice is A only. C is three URLs further on and would not be reached for two more passes.
    const read = await fetchSitemapJobBoard({ provider: "sitemap", boardToken: HOST, etag: null }, { fetchImpl, budget: 1, repairUrls: [C] });
    expect(read.ok).toBe(true);
    expect(calls).toContain(C);
    expect(calls).toContain(A);
    // The rotation is untouched: one slice of one URL, next cursor 1, exactly as a pass with no repair list.
    expect(read.ok && read.etag).toBe("cursor:1");
    const jobs = read.ok ? read.jobs : [];
    const repaired = jobs.find(job => job.applyUrl === C);
    expect(repaired).toBeDefined();
    // The place the page states is what lands on the row.
    expect(repaired?.locations.length).toBeGreaterThan(0);
  });

  it("does not read a row that already has a place, which is what keeps this from becoming a full re-fetch", async () => {
    const { fetchImpl, calls } = io();
    // The store returns only placeless rows, so a row with a place is simply not in the list: the pass reads its one
    // slice and nothing else.
    const read = await fetchSitemapJobBoard({ provider: "sitemap", boardToken: HOST, etag: null }, { fetchImpl, budget: 1, repairUrls: [] });
    expect(read.ok).toBe(true);
    expect(calls).not.toContain(C);
    expect(calls).not.toContain(B);
    expect(read.ok && read.etag).toBe("cursor:1");
  });

  it("never reads a repair URL on another host, and never more than the cap", async () => {
    const { fetchImpl, calls } = io();
    const offHost = "https://elsewhere.example.com/job/Remote-ROLE/1/";
    const many = Array.from({ length: SITEMAP_REPAIR_MAX + 5 }, (_, index) => `https://${HOST}/job/Extra-ROLE-IND-6001${index}/${index}/`);
    const read = await fetchSitemapJobBoard(
      { provider: "sitemap", boardToken: HOST, etag: null },
      { fetchImpl, budget: 1, repairUrls: [offHost, ...many] },
    );
    expect(read.ok).toBe(true);
    expect(calls).not.toContain(offHost);
    const pageCalls = calls.filter(url => url.includes("/job/"));
    // One slice URL plus at most the cap of repair URLs, and nothing beyond it.
    expect(pageCalls.length).toBeLessThanOrEqual(1 + SITEMAP_REPAIR_MAX);
  });
});
