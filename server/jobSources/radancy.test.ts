import { beforeEach, describe, expect, it } from "vitest";
import {
  RADANCY_DEFAULT_PAGE_BUDGET, fetchRadancyJobBoard, pageOfEtag, parseRadancySearchPage, radancyHost, radancyJobOf,
  radancySearchUrl, radancyShape, resetRadancyCachesForTests,
} from "./radancy";
import { robotsAllows } from "./careerRobots";
import { radancyHostAdmitted } from "./sourceAdmission";

// The two hosts' robots.txt as measured on 22 Dec 2026: Ford's allows the search and posting paths.
const ROBOTS = `User-agent: *
Allow: /
Sitemap: https://www.careers.ford.com/sitemap.xml`;

const FORD = "www.careers.ford.com";

const row = (id: string, title: string, city: string, slug: string) =>
  `<li class="search-results-list__item"><div class="search-results-list__content">
     <h2 class="search-results-list__job-title">
       <a class="search-results-list__job-link" href="/en/job/${city.toLowerCase().split(",")[0].replace(/\s+/g, "-")}/${slug}/48560/${id}" data-job-id="${id}" id="job-${id}">${title}</a>
     </h2>
     <ul class="search-results-list__job-info-list">
       <li class="search-results-list__job-info job-location"> ${city} </li>
     </ul>
   </div></li>`;

const searchPage = (rows: string[], total: number, pages: number) =>
  `<html><body><section data-total-results="${total}" data-total-job-results="${total}" data-total-pages="${pages}">
     <ul class="search-results-list">${rows.join("")}</ul></section></body></html>`;

type Routes = Record<string, string>;
const io = (routes: Routes) => {
  const calls: string[] = [];
  const fetchImpl = (async (url: string) => {
    calls.push(String(url));
    const body = routes[String(url)];
    if (body === undefined) return new Response("not found", { status: 404 });
    return new Response(body, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
  }) as unknown as Parameters<typeof fetchRadancyJobBoard>[1]["fetchImpl"];
  return { fetchImpl, calls };
};

beforeEach(() => resetRadancyCachesForTests());

describe("radancy token and URLs", () => {
  it("takes a bare host and refuses a scheme, a path or a non-host", () => {
    expect(radancyHost("www.careers.ford.com")).toBe("www.careers.ford.com");
    for (const bad of ["https://www.careers.ford.com", "www.careers.ford.com/en", "ford", ""]) expect(radancyHost(bad)).toBeNull();
  });

  it("builds page 1 without a parameter and later pages with one", () => {
    expect(radancySearchUrl(FORD, 1)).toBe(`https://${FORD}/en/search-jobs`);
    expect(radancySearchUrl(FORD, 3)).toBe(`https://${FORD}/en/search-jobs?p=3`);
  });

  it("reads the cursor a row carries, and treats anything else as page 1", () => {
    expect(pageOfEtag("page:4")).toBe(4);
    expect(pageOfEtag(null)).toBe(1);
    expect(pageOfEtag("cursor:4")).toBe(1);
  });
});

describe("one search page", () => {
  it("reads the totals the site reports and the postings it lists", () => {
    const html = searchPage([
      row("104903009296", "Senior Manager, Propulsion System Calibration", "Allen Park, Michigan", "senior-manager-propulsion-system-calibration"),
      row("104920513376", "Site STA", "Chennai, India", "site-sta"),
    ], 810, 54);
    expect(parseRadancySearchPage(html)).toEqual({
      total: 810, totalPages: 54,
      jobs: [
        { externalId: "104903009296", title: "Senior Manager, Propulsion System Calibration", location: "Allen Park, Michigan", path: "/en/job/allen-park/senior-manager-propulsion-system-calibration/48560/104903009296" },
        { externalId: "104920513376", title: "Site STA", location: "Chennai, India", path: "/en/job/chennai/site-sta/48560/104920513376" },
      ],
    });
  });

  it("decodes an entity in a title and drops a row with no id, no title or a path that is not a posting", () => {
    const html = searchPage([
      row("1", "Engineer &amp; Designer", "Chennai, India", "engineer"),
      `<a class="search-results-list__job-link" href="/en/job/x/y/48560/2" data-job-id="">No id</a>`,
      `<a class="search-results-list__job-link" href="/category/technology-jobs/1/2/1" data-job-id="3">Category page</a>`,
    ], 1, 1);
    const page = parseRadancySearchPage(html);
    expect(page.jobs).toEqual([{ externalId: "1", title: "Engineer & Designer", location: "Chennai, India", path: "/en/job/chennai/engineer/48560/1" }]);
  });

  it("reports no total at all rather than guessing one", () => {
    const noTotals = `<html><body><ul class="search-results-list">${row("9", "Designer", "Chennai, India", "designer")}</ul></body></html>`;
    expect(parseRadancySearchPage(noTotals)).toEqual({
      total: null, totalPages: null,
      jobs: [{ externalId: "9", title: "Designer", location: "Chennai, India", path: "/en/job/chennai/designer/48560/9" }],
    });
  });
});

describe("the reader takes pages and stops on evidence", () => {
  const page1 = searchPage([
    row("1", "Designer", "Chennai, India", "designer"),
    row("2", "Engineer", "Allen Park, Michigan", "engineer"),
  ], 3, 2);
  const page2 = searchPage([
    row("3", "Analyst", "Bangkok, Thailand", "analyst"),
  ], 3, 2);

  it("walks from the cursor page and stops when the site says it is the last page", async () => {
    const { fetchImpl, calls } = io({
      [`https://${FORD}/robots.txt`]: ROBOTS,
      [`https://${FORD}/en/search-jobs`]: page1,
      [`https://${FORD}/en/search-jobs?p=2`]: page2,
    });
    const result = await fetchRadancyJobBoard({ provider: "radancy", boardToken: FORD }, { fetchImpl });
    expect(result.ok && result.jobs.map(job => job.externalId)).toEqual(["1", "2", "3"]);
    expect(result.ok && result.etag).toBe("page:1");
    expect(calls.filter(url => url.includes("search-jobs"))).toHaveLength(2);
  });

  it("degrades to fewer jobs when the site serves fewer than it claims, and never loops", async () => {
    // The site claims more pages than it serves: page 1 arrives, page 2 does not exist.
    const { fetchImpl, calls } = io({
      [`https://${FORD}/robots.txt`]: ROBOTS,
      [`https://${FORD}/en/search-jobs`]: page1,
    });
    const result = await fetchRadancyJobBoard({ provider: "radancy", boardToken: FORD }, { fetchImpl, pageBudget: 6 });
    expect(result.ok && result.jobs).toHaveLength(2);
    expect(calls.filter(url => url.includes("search-jobs"))).toHaveLength(2);
  });

  it("stops at its page budget and hands the next page back as the cursor", async () => {
    const { fetchImpl } = io({
      [`https://${FORD}/robots.txt`]: ROBOTS,
      [`https://${FORD}/en/search-jobs`]: page1,
      [`https://${FORD}/en/search-jobs?p=2`]: page2,
    });
    const result = await fetchRadancyJobBoard({ provider: "radancy", boardToken: FORD }, { fetchImpl, pageBudget: 1 });
    expect(result.ok && result.jobs.map(job => job.externalId)).toEqual(["1", "2"]);
    expect(result.ok && result.etag).toBe("page:2");
  });

  // JOBS-empty-vs-total (owner, 30 Dec 2026): a reader that stopped partway says so, and every return carries the
  // board's own count, because that count is what lets the publisher refuse an empty parse against a live board.
  it("says it did not read the whole board when it stops, and carries the board's own total", async () => {
    const { fetchImpl } = io({
      [`https://${FORD}/robots.txt`]: ROBOTS,
      [`https://${FORD}/en/search-jobs`]: page1,
      [`https://${FORD}/en/search-jobs?p=2`]: page2,
    });
    const budgeted = await fetchRadancyJobBoard({ provider: "radancy", boardToken: FORD }, { fetchImpl, pageBudget: 1 });
    expect(budgeted.ok && budgeted.whole).toBe(false);
    expect(budgeted.ok && budgeted.total).toBe(3);
  });

  it("reports zero rows and the board's own total when the first page parses nothing", async () => {
    const empty = searchPage([], 585, 39);
    const { fetchImpl } = io({ [`https://${FORD}/robots.txt`]: ROBOTS, [`https://${FORD}/en/search-jobs`]: empty });
    const result = await fetchRadancyJobBoard({ provider: "radancy", boardToken: FORD }, { fetchImpl });
    expect(result.ok && result.jobs).toEqual([]);
    expect(result.ok && result.total).toBe(585);
    expect(result.ok && result.whole).toBe(false);
  });

  it("refuses an unadmitted host before any request", async () => {
    const { fetchImpl, calls } = io({});
    expect(await fetchRadancyJobBoard({ provider: "radancy", boardToken: "careers.example.com" }, { fetchImpl }))
      .toEqual({ ok: false, reason: "invalid_input" });
    expect(calls).toEqual([]);
  });

  it("builds the job from the row, with the posting URL and no invented date", () => {
    expect(radancyJobOf(FORD, { externalId: "104920513376", title: "Site STA", location: "Chennai, India", path: "/en/job/chennai/site-sta/48560/104920513376" }))
      .toEqual({
        externalId: "104920513376", title: "Site STA", rawLocation: "Chennai, India", locations: ["Chennai, India"],
        workMode: "unknown", department: null, applyUrl: `https://${FORD}/en/job/chennai/site-sta/48560/104920513376`,
        snippet: "", publishedAt: null,
      });
  });
});

// Intuit's template, measured on jobs.intuit.com on 22 Dec 2026 23:02 IST: no /en segment, rows are <a class="sr-item">
// with the title in an <h2> and the location in a span, and the row's data-job-id (24581) is a legacy id that differs
// from the posting id in the path (102181804480), so the path's last segment is the id.
const INTUIT = "jobs.intuit.com";

describe("Radancy's second template (Intuit, measured 22 Dec 2026)", () => {
  it("builds the search URL without the /en segment", () => {
    expect(radancySearchUrl(INTUIT, 1)).toBe("https://jobs.intuit.com/search-jobs");
    expect(radancySearchUrl(INTUIT, 2)).toBe("https://jobs.intuit.com/search-jobs?p=2");
    expect(radancySearchUrl(FORD, 3)).toBe("https://www.careers.ford.com/en/search-jobs?p=3");
  });

  it("reads the title from the h2, the location from the span, and the id from the path", () => {
    const html = `<div data-total-results="599" data-total-pages="40">
      <a href="/job/mountain-view/sr-staff-software-engineer/27595/102181804480" data-job-id="24581" class="sr-item" data-title="Sr. Staff Software Engineer"> <h2>Sr. Staff Software Engineer</h2> <span class="job-location">Mountain View, California</span> </a>
      <a href="/job/london/-/27595/104919864176" data-job-id="25712" class="sr-item" data-title="x"> <h2>Senior Web Application Researcher</h2> <span class="job-location">London, United Kingdom</span> </a>
      <a href="/job/london/-/27595/104919864177" data-job-id="25713" class="sr-item" data-title="x"> <h2>-</h2> <span class="job-location">London, United Kingdom</span> </a>
      <a href="/search-jobs" class="sr-item"> <h2>Not a posting</h2> </a>
    </div>`;
    const page = parseRadancySearchPage(html, radancyShape(INTUIT));
    expect(page.total).toBe(599);
    expect(page.totalPages).toBe(40);
    expect(page.jobs).toEqual([
      { externalId: "102181804480", title: "Sr. Staff Software Engineer", location: "Mountain View, California", path: "/job/mountain-view/sr-staff-software-engineer/27595/102181804480" },
      { externalId: "104919864176", title: "Senior Web Application Researcher", location: "London, United Kingdom", path: "/job/london/-/27595/104919864176" },
    ]);
    expect(radancyJobOf(INTUIT, page.jobs[0])).toMatchObject({
      externalId: "102181804480",
      title: "Sr. Staff Software Engineer",
      locations: ["Mountain View, California"],
      applyUrl: "https://jobs.intuit.com/job/mountain-view/sr-staff-software-engineer/27595/102181804480",
    });
  });

  // JOBS-intuit-path-locale (3 Jan 2027): the board serves the same rows under two spellings of the posting path.
  // Measured on jobs.intuit.com/search-jobs at 00:13 IST with `/job/...` (577 results, 39 pages, 15 rows) and at
  // 00:09 IST with `/en/job/...`. Pinned to one spelling, the other read as 577 postings and none of them - which is
  // exactly the "reports 577, parsed none" failure the sweep refuses to publish. The rows below are copied from that
  // response; only the locale segment differs between the two pages.
  it("reads the same postings whichever way the board spells the posting path (live markup, 3 Jan 2027)", () => {
    const rows = [
      `<li data-remote="25610" data-count="0" data-intuit-jobid="25610" data-category-id="68355" data-category='Sales' data-orig-location=""> <a href="PREFIXfrisco/account-management-senior-associate-hunter/27595/104729650304" data-job-id="25610" class="sr-item" data-wa-link="" data-object="content" data-action="interacted" data-ui-object="link" data-ui_object_detail="Account Management Senior Associate (Hunter)" data-ui-action="clicked" data-object-detail="job-tile" data-title="Account Management Senior Associate (Hunter)"> <h2>Account Management Senior Associate (Hunter)</h2> <span class="job-location">Frisco, Texas</span> </a> </li>`,
      `<li data-remote="25446" data-count="0" data-intuit-jobid="25446" data-category-id="68351" data-category='Sales' data-orig-location=""> <a href="PREFIXcharlotte/sr-staff-product-manager-credit-ecosystem/27595/105134583552" data-job-id="25446" class="sr-item" data-wa-link="" data-object="content" data-action="interacted" data-ui-object="link" data-ui_object_detail="Sr Staff Product Manager - Credit Ecosystem" data-ui-action="clicked" data-object-detail="job-tile" data-title="Sr Staff Product Manager - Credit Ecosystem"> <h2>Sr Staff Product Manager - Credit Ecosystem</h2> <span class="job-location">Multiple Locations</span> </a> </li>`,
    ];
    const page = (prefix: string) => `<html><body><div id="job-search-form" data-total-results="577" data-total-pages="39">
      <section id="search-results-list" class="search-results-list-wrapper"><ul class="search-list">
      ${rows.map(row => row.replace(/PREFIX/g, prefix)).join("\n")}
      </ul></section></div></body></html>`;
    const bare = parseRadancySearchPage(page("/job/"), radancyShape(INTUIT));
    const localised = parseRadancySearchPage(page("/en/job/"), radancyShape(INTUIT));
    expect(bare.total).toBe(577);
    expect(bare.totalPages).toBe(39);
    expect(bare.jobs.map(job => job.externalId)).toEqual(["104729650304", "105134583552"]);
    // Same postings either way: the spelling of the path changes the path, not the read.
    expect(localised.jobs.map(job => job.externalId)).toEqual(bare.jobs.map(job => job.externalId));
    expect(localised.jobs.map(job => [job.title, job.location])).toEqual(bare.jobs.map(job => [job.title, job.location]));
    // The apply URL is the link the board served, not a path this reader built from one spelling.
    expect(radancyJobOf(INTUIT, localised.jobs[0])?.applyUrl)
      .toBe("https://jobs.intuit.com/en/job/frisco/account-management-senior-associate-hunter/27595/104729650304");
    expect(radancyJobOf(INTUIT, bare.jobs[0])?.applyUrl)
      .toBe("https://jobs.intuit.com/job/frisco/account-management-senior-associate-hunter/27595/104729650304");
  });

  // The locale tolerance is only for a locale segment. A link that is not a posting stays out, whichever template
  // serves it, so a broader path match cannot turn navigation into postings.
  it("still drops links that are not postings", () => {
    const html = `<div data-total-results="577" data-total-pages="39">
      <a href="/search-jobs" class="sr-item"> <h2>Search</h2> </a>
      <a href="/en/search-jobs" class="sr-item"> <h2>Search, localised</h2> </a>
      <a href="/category/sales-jobs/27595/68355/1" class="sr-item"> <h2>Sales jobs</h2> </a>
      <a href="/saved-jobs" class="sr-item"> <h2>Saved jobs</h2> </a>
      <a href="/en/saved-jobs" class="sr-item"> <h2>Saved jobs, localised</h2> </a>
      <a href="/job/frisco/account-management-senior-associate-hunter/27595/104729650304" class="sr-item"> <h2>Account Management Senior Associate (Hunter)</h2> <span class="job-location">Frisco, Texas</span> </a>
    </div>`;
    expect(parseRadancySearchPage(html, radancyShape(INTUIT)).jobs.map(job => job.externalId)).toEqual(["104729650304"]);
    expect(parseRadancySearchPage(html, radancyShape(FORD)).jobs).toEqual([]);
  });

  // Live 31 Dec 2026 09:31Z: jobs.intuit.com/search-jobs served 583 postings in this markup, and the sweep's own
  // read published none of them - the row's lastFailure is "invalid_payload - the board reports 585 postings and this
  // read parsed none". The rows below are copied from that response. This test goes through the reader the sweep
  // calls, not through the parser, because that is the path that was wrong.
  it("reads the rows the sweep has been throwing away (live Intuit markup, 31 Dec 2026)", async () => {
    const page = `<html><body><div id="job-search-form" data-total-results="583" data-total-pages="39">
      <section id="search-results-list" class="search-results-list-wrapper"><ul class="search-list">
      <li data-remote="25610" data-count="0" data-intuit-jobid="25610" data-category-id="68355" data-category='Sales' data-orig-location=""> <a href="/job/frisco/account-management-senior-associate-hunter/27595/104729650304" data-job-id="25610" class="sr-item" data-wa-link="" data-object="content" data-action="interacted" data-ui-object="link" data-ui_object_detail="Account Management Senior Associate (Hunter)" data-ui-action="clicked" data-object-detail="job-tile" data-title="Account Management Senior Associate (Hunter)"> <h2>Account Management Senior Associate (Hunter)</h2> <span class="job-location">Frisco, Texas</span> </a> </li>
      <li data-remote="25446" data-count="0" data-intuit-jobid="25446" data-category-id="68351" data-category='Sales' data-orig-location=""> <a href="/job/charlotte/sr-staff-product-manager-credit-ecosystem/27595/105134583552" data-job-id="25446" class="sr-item" data-wa-link="" data-object="content" data-action="interacted" data-ui-object="link" data-ui_object_detail="Sr Staff Product Manager - Credit Ecosystem" data-ui-action="clicked" data-object-detail="job-tile" data-title="Sr Staff Product Manager - Credit Ecosystem"> <h2>Sr Staff Product Manager - Credit Ecosystem</h2> <span class="job-location">Multiple Locations</span> </a> </li>
      </ul></section></div></body></html>`;
    const { fetchImpl, calls } = io({ [`https://${INTUIT}/robots.txt`]: ROBOTS, [`https://${INTUIT}/search-jobs`]: page });
    const result = await fetchRadancyJobBoard({ provider: "radancy", boardToken: INTUIT }, { fetchImpl });
    expect(result.ok).toBe(true);
    expect(result.ok && result.total).toBe(583);
    expect(result.ok && result.jobs.map(job => job.externalId)).toEqual(["104729650304", "105134583552"]);
    expect(result.ok && result.jobs[0].title).toBe("Account Management Senior Associate (Hunter)");
    expect(result.ok && result.jobs[0].locations).toEqual(["Frisco, Texas"]);
    expect(calls.some(url => url.includes("jobs.intuit.com/search-jobs"))).toBe(true);
  });

  // JOBS-intuit-robots (owner ruling, 3 Jan 2027): the host's robots.txt is one rule, measured on
  // jobs.intuit.com/robots.txt on 3 Jan 2027 (200, 39 bytes). The reader's own URLs do not match the disallow; the
  // trailing-slash form does. This test exists so nobody has to re-derive the ruling from the file again.
  it("keeps the reader inside what Intuit's own robots.txt allows", () => {
    const robots = "User-agent: *\nDisallow:/search-jobs/\n";
    expect(robotsAllows(robots, radancyShape(INTUIT).searchPath)).toBe(true);
    expect(robotsAllows(robots, "/search-jobs?p=2")).toBe(true);
    expect(robotsAllows(robots, "/search-jobs/")).toBe(false);
  });

  it("is admitted, while an unmeasured Radancy host is not", () => {
    expect(radancyHostAdmitted(INTUIT)).toBe(true);
    expect(radancyHostAdmitted("careers.example.com")).toBe(false);
  });
});
