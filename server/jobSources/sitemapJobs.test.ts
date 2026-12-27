import { beforeEach, describe, expect, it } from "vitest";
import {
  decodeEntities,
  SITEMAP_DEFAULT_BUDGET, allowedSitemapUrls, cursorOfEtag, fetchSitemapJobBoard, jobUrlsForHost, parseSitemapJobPage,
  canonicalJobUrl, parseSitemapLocs, resetSitemapCachesForTests, sitemapHost, sitemapJobOf, sitemapSlice, slugNamesIndia,
} from "./sitemapJobs";

// The two hosts' own robots.txt, measured 22 Dec 2026: identical 252-byte files that disallow /services/ outright.
const ROBOTS = `User-agent: *
Disallow: /applybutton/
Disallow: /talentcommunity/
Disallow: /mobile/talentcommunity/
Disallow: /emailsubscribe/
Disallow: /email/image/
Disallow: /services/
Disallow: /preapply/
Disallow: /error
Disallow: /unsubscribe/
Disallow: /reset/`;

const WIPRO = "careers.wipro.com";
const HCL = "careers.hcltech.com";

const sitemap = (locs: string[]) => `<?xml version="1.0" encoding="UTF-8"?><urlset>${locs.map(loc => `<url><loc>${loc}</loc></url>`).join("")}</urlset>`;

// The markup Accenture-adjacent SuccessFactors pages share: the country in one header span, the city list in the next.
const page = (title: string, country = "India", location = "Bangalore, KarnatakaHyderabad, Telangana") =>
  `<html><head><title>${title} Job Details | Wipro</title></head><body>
   <span xml:lang="en-US" lang="en-US" class="rtltextaligneligible">${country}</span>
   <span xml:lang="en-US" lang="en-US" class="rtltextaligneligible">| ${location}</span>
   </body></html>`;

type Routes = Record<string, { status?: number; body: string }>;
const io = (routes: Routes) => {
  const calls: string[] = [];
  const fetchImpl = (async (url: string) => {
    calls.push(String(url));
    const route = routes[String(url)];
    if (!route) return new Response("not found", { status: 404 });
    return new Response(route.body, { status: route.status ?? 200, headers: { "content-type": "text/plain; charset=utf-8" } });
  }) as unknown as Parameters<typeof fetchSitemapJobBoard>[1]["fetchImpl"];
  return { fetchImpl, calls };
};

beforeEach(() => resetSitemapCachesForTests());

describe("sitemap token and parsing", () => {
  it("takes a bare host and refuses a scheme, a path or anything that is not a host", () => {
    expect(sitemapHost("careers.wipro.com")).toBe("careers.wipro.com");
    for (const bad of ["https://careers.wipro.com", "careers.wipro.com/sitemap.xml", "careers.wipro.com:443", "not a host", ""]) {
      expect(sitemapHost(bad)).toBeNull();
    }
  });

  it("reads every <loc>, and only the same host's posting URLs", () => {
    const locs = parseSitemapLocs(sitemap([
      "https://careers.wipro.com/job/Chennai-CONSULTANT-L2-IND-600119/1341155655/",
      "https://careers.wipro.com/search-results?q=india",
      "https://elsewhere.example.com/job/X/1/",
      "http://careers.wipro.com/job/Insecure/2/",
      "https://careers.wipro.com/job/Chennai-CONSULTANT-L2-IND-600119/1341155655/",
    ]));
    expect(jobUrlsForHost(locs, WIPRO)).toEqual(["https://careers.wipro.com/job/Chennai-CONSULTANT-L2-IND-600119/1341155655/"]);
  });

  it("drops a URL the host's robots.txt disallows instead of fetching it", () => {
    const urls = ["https://careers.wipro.com/job/Chennai-Designer-IND-600119/1/", "https://careers.wipro.com/services/recruiting/v1/jobs"];
    expect(allowedSitemapUrls(ROBOTS, urls)).toEqual(["https://careers.wipro.com/job/Chennai-Designer-IND-600119/1/"]);
  });

  it("reads India from the slug before any page is read, and not from an unrelated word", () => {
    expect(slugNamesIndia("https://careers.wipro.com/job/Chennai-TECHNO-FUNCTIONAL-CONSULTANT-L2-IND-600119/1341155655/")).toBe(true);
    expect(slugNamesIndia("https://careers.wipro.com/job/Chicago-BPS-Practitioner-CPG-USA-60606/1351277455/")).toBe(false);
    expect(slugNamesIndia("https://careers.hcltech.com/job/Developer/1333636355/")).toBe(false);
  });

  it("takes a slice, stores the next cursor, and wraps to zero at the end", () => {
    const urls = Array.from({ length: 10 }, (_, i) => `https://careers.wipro.com/job/X-${i}/1${i}/`);
    expect(sitemapSlice(urls, 0, 4)).toEqual({ slice: urls.slice(0, 4), nextCursor: 4, wrapped: false });
    expect(sitemapSlice(urls, 8, 4)).toEqual({ slice: urls.slice(8), nextCursor: 0, wrapped: true });
    expect(cursorOfEtag("cursor:8")).toBe(8);
    expect(cursorOfEtag(null)).toBe(0);
    expect(cursorOfEtag("W/\"abc\"")).toBe(0);
  });

  it("reads title, country and location from a posting page and invents none of them", () => {
    expect(parseSitemapJobPage(page("Senior Designer"))).toEqual({
      title: "Senior Designer", country: "India", location: "Bangalore, KarnatakaHyderabad, Telangana", postedAt: null,
    });
    expect(parseSitemapJobPage("<html><head><title>Designer Job Details | HCLTech</title></head><body></body></html>"))
      .toEqual({ title: "Designer", country: null, location: null, postedAt: null });
    expect(parseSitemapJobPage("<html><body>Sign in</body></html>")).toBeNull();
  });

  it("builds the job with the req id from the URL and the location from the page, and no date the page did not state", () => {
    const job = sitemapJobOf("https://careers.wipro.com/job/Chennai-CONSULTANT-L2-IND-600119/1341155655/", {
      title: "Techno Functional Consultant L2", country: "India", location: "Chennai, Tamil Nadu", postedAt: null,
    });
    expect(job).toMatchObject({
      externalId: "1341155655", title: "Techno Functional Consultant L2", rawLocation: "Chennai, Tamil Nadu",
      locations: ["Chennai, Tamil Nadu"], workMode: "unknown", publishedAt: null,
      applyUrl: "https://careers.wipro.com/job/Chennai-CONSULTANT-L2-IND-600119/1341155655/",
    });
  });
});

describe("the reader never requests a path the host disallows", () => {
  it("reads the sitemap and the allowed posting pages, and asks for nothing under /services/", async () => {
    const urls = [
      "https://careers.wipro.com/job/Chennai-CONSULTANT-L2-IND-600119/1341155655/",
      "https://careers.wipro.com/job/Bengaluru-Designer-IND-560001/1341155656/",
      // A sitemap that names a disallowed path must not turn into a request for it.
      "https://careers.wipro.com/services/recruiting/v1/jobs",
    ];
    const table: Routes = {
      [`https://${WIPRO}/robots.txt`]: { body: ROBOTS },
      [`https://${WIPRO}/sitemap.xml`]: { body: sitemap(urls) },
    };
    table[urls[0]!] = { body: page("Techno Functional Consultant L2", "India", "Chennai, Tamil Nadu") };
    table[urls[1]!] = { body: page("Designer", "India", "Bengaluru, Karnataka") };
    const { fetchImpl, calls } = io(table);
    const result = await fetchSitemapJobBoard({ provider: "sitemap", boardToken: WIPRO }, { fetchImpl, budget: 10 });
    expect(result.ok).toBe(true);
    expect(result.ok && result.jobs.map(job => job.title)).toEqual(["Techno Functional Consultant L2", "Designer"]);
    expect(calls.some(url => url.includes("/services/"))).toBe(false);
    expect(calls.filter(url => url.includes("/job/"))).toHaveLength(2);
  });

  it("refuses the whole read when the sitemap itself is disallowed, before fetching it", async () => {
    const { fetchImpl, calls } = io({ [`https://${WIPRO}/robots.txt`]: { body: "User-agent: *\nDisallow: /sitemap.xml\n" } });
    const result = await fetchSitemapJobBoard({ provider: "sitemap", boardToken: WIPRO }, { fetchImpl });
    expect(result).toEqual({ ok: false, reason: "invalid_input" });
    expect(calls).toEqual([`https://${WIPRO}/robots.txt`]);
  });

  it("refuses a host that is not admitted, before any request", async () => {
    const { fetchImpl, calls } = io({});
    for (const boardToken of ["careers.example.com", "https://careers.wipro.com", "careers.wipro.com/sitemap.xml"]) {
      expect(await fetchSitemapJobBoard({ provider: "sitemap", boardToken }, { fetchImpl })).toEqual({ ok: false, reason: "invalid_input" });
    }
    expect(calls).toEqual([]);
  });
});

describe("the reader walks a slice and keeps what it read", () => {
  const urls = Array.from({ length: 6 }, (_, i) => `https://${WIPRO}/job/Chennai-Role-${i}-IND-60011${i}/134115565${i}/`);
  const routes = (): Routes => ({
    [`https://${WIPRO}/robots.txt`]: { body: ROBOTS },
    [`https://${WIPRO}/sitemap.xml`]: { body: sitemap(urls) },
    ...Object.fromEntries(urls.map((url, i) => [url, { body: page(`Role ${i}`, "India", "Chennai, Tamil Nadu") }])),
  });

  it("takes the budget's worth, hands back the next cursor, and the next read carries on from it", async () => {
    const first = io(routes());
    const one = await fetchSitemapJobBoard({ provider: "sitemap", boardToken: WIPRO }, { fetchImpl: first.fetchImpl, budget: 4 });
    expect(one.ok && one.jobs.map(job => job.title)).toEqual(["Role 0", "Role 1", "Role 2", "Role 3"]);
    expect(one.ok && one.etag).toBe("cursor:4");

    resetSitemapCachesForTests();
    const second = io(routes());
    const two = await fetchSitemapJobBoard({ provider: "sitemap", boardToken: WIPRO, etag: one.ok ? one.etag : null }, { fetchImpl: second.fetchImpl, budget: 4 });
    expect(two.ok && two.jobs.map(job => job.title)).toEqual(["Role 4", "Role 5"]);
    expect(two.ok && two.etag).toBe("cursor:0");
  });

  it("caches the sitemap and the pages, so a second read of the same slice fetches no page twice", async () => {
    const first = io(routes());
    await fetchSitemapJobBoard({ provider: "sitemap", boardToken: WIPRO }, { fetchImpl: first.fetchImpl, budget: 2 });
    const pageCalls = first.calls.filter(url => url.includes("/job/")).length;
    const second = io(routes());
    const again = await fetchSitemapJobBoard({ provider: "sitemap", boardToken: WIPRO }, { fetchImpl: second.fetchImpl, budget: 2 });
    expect(again.ok && again.jobs).toHaveLength(2);
    expect(second.calls.filter(url => url.includes("/job/"))).toHaveLength(0);
    expect(pageCalls).toBe(2);
  });

  it("skips a page that will not read instead of ending the slice", async () => {
    const table = routes();
    delete table[urls[1]!];
    const { fetchImpl } = io(table);
    const result = await fetchSitemapJobBoard({ provider: "sitemap", boardToken: WIPRO }, { fetchImpl, budget: 3 });
    expect(result.ok && result.jobs.map(job => job.title)).toEqual(["Role 0", "Role 2"]);
  });

  it("keeps HCLTech's India roles, whose slugs carry no location, by reading the pages", async () => {
    const hcl = [
      `https://${HCL}/job/Senior-Designer/161776/`,
      `https://${HCL}/job/Account-Manager/1333636355/`,
    ];
    const table: Routes = {
      [`https://${HCL}/robots.txt`]: { body: ROBOTS },
      [`https://${HCL}/sitemap.xml`]: { body: sitemap(hcl) },
    };
    table[hcl[0]!] = { body: page("Senior Designer", "India", "Bangalore, Karnataka") };
    table[hcl[1]!] = { body: page("Account Manager", "United States", "New York, NY") };
    const { fetchImpl, calls } = io(table);
    const result = await fetchSitemapJobBoard({ provider: "sitemap", boardToken: HCL }, { fetchImpl, budget: SITEMAP_DEFAULT_BUDGET });
    expect(calls.filter(url => url.includes("/job/"))).toHaveLength(2);
    expect(result.ok && result.jobs.map(job => job.title)).toEqual(["Senior Designer", "Account Manager"]);
    expect(result.ok && result.jobs[1]?.rawLocation).toBe("New York, NY");
  });
});

describe("a stale sitemap URL follows one canonical hop", () => {
  it("reads the posting at its canonical URL and uses that as the apply URL", async () => {
    resetSitemapCachesForTests();
    const stale = "https://careers.wipro.com/job/Chennai-CONSULTANT-L2-IND-600119/1341155655/";
    const canonical = "https://careers.wipro.com/job/Chennai-CONSULTANT-L2-IND-600119/135284-en_US/";
    const fetchImpl = (async (url: string) => {
      if (url === "https://careers.wipro.com/robots.txt") return new Response(ROBOTS, { status: 200 });
      if (url === "https://careers.wipro.com/sitemap.xml") return new Response(sitemap([stale]), { status: 200 });
      if (url === stale) return new Response(null, { status: 302, headers: { location: canonical } });
      if (url === canonical) return new Response(page("Techno Functional Consultant L2", "India", "Chennai, Tamil Nadu"), { status: 200 });
      return new Response("not found", { status: 404 });
    }) as unknown as Parameters<typeof fetchSitemapJobBoard>[1]["fetchImpl"];
    const result = await fetchSitemapJobBoard({ provider: "sitemap", boardToken: WIPRO }, { fetchImpl, budget: 5 });
    expect(result.ok && result.jobs.map(job => job.applyUrl)).toEqual([canonical]);
  });

  it("refuses a hop to another host or to a path that is not a posting", () => {
    expect(canonicalJobUrl("https://careers.wipro.com/job/X/1-en_US/", WIPRO)).toBe("https://careers.wipro.com/job/X/1-en_US/");
    expect(canonicalJobUrl("https://evil.example.com/job/X/1/", WIPRO)).toBeNull();
    expect(canonicalJobUrl("https://careers.wipro.com/services/recruiting/v1/jobs", WIPRO)).toBeNull();
    expect(canonicalJobUrl("https://careers.wipro.com/job/../../admin", WIPRO)).toBeNull();
  });
});

describe("Capgemini is admitted on its own robots and its own page title", () => {
  it("reads a Capgemini posting and drops the /services/ path its robots disallows", async () => {
    resetSitemapCachesForTests();
    const host = "careers.capgemini.com";
    const job = "https://careers.capgemini.com/job/Gda%C5%84sk-Senior-Data-Engineer-%28AWS%29/1433484733/";
    const fetchImpl = (async (url: string) => {
      if (url === `https://${host}/robots.txt`) return new Response(ROBOTS, { status: 200 });
      if (url === `https://${host}/sitemap.xml`) return new Response(sitemap([job, `https://${host}/services/recruiting/v1/jobs`]), { status: 200 });
      if (url === job) return new Response('<html><head><title>Senior Data Engineer (AWS) Job Details | Capgemini</title></head><body></body></html>', { status: 200 });
      return new Response("not found", { status: 404 });
    }) as unknown as Parameters<typeof fetchSitemapJobBoard>[1]["fetchImpl"];
    const result = await fetchSitemapJobBoard({ provider: "sitemap", boardToken: host }, { fetchImpl, budget: 5 });
    expect(result.ok && result.jobs).toEqual([{
      externalId: "1433484733", title: "Senior Data Engineer (AWS)", rawLocation: null, locations: [],
      workMode: "unknown", department: null, applyUrl: job, snippet: "", publishedAt: null,
    }]);
  });
});

// Measured on careers.capgemini.com, 27 Dec 2026: the posting page states its date in `<meta itemprop="datePosted">`
// and the sitemap states none, so without this the catalog would publish every Capgemini posting as undated.
describe("a sitemap posting carries the date its page states", () => {
  const page = (dateMeta: string) => `<!doctype html><html><head><title>Finance Analytics Solution Architect - Functional (RFP-Focused) Job Details | Capgemini</title>${dateMeta}</head><body><span class="rtltextaligneligible">India</span></body></html>`;

  it("reads datePosted from the page and keeps it as a calendar date", () => {
    const facts = parseSitemapJobPage(page('<meta itemprop="datePosted" content="Sun Dec 13 02:00:00 UTC 2026">'));
    expect(facts?.postedAt).toBe("2026-12-13");
    const job = sitemapJobOf("https://careers.capgemini.com/job/Krakow-Architect/1249145401/", facts!);
    expect(job?.publishedAt).toBe("2026-12-13");
  });

  it("keeps a date the page states in ISO form", () => {
    expect(parseSitemapJobPage(page('<meta itemprop="datePosted" content="2026-12-13">'))?.postedAt).toBe("2026-12-13");
  });

  it("publishes no date rather than a guess when the page states none", () => {
    const facts = parseSitemapJobPage(page(""));
    expect(facts?.postedAt).toBeNull();
    expect(sitemapJobOf("https://careers.capgemini.com/job/x/1234567/", facts!)?.publishedAt).toBeNull();
    expect(parseSitemapJobPage(page('<meta itemprop="datePosted" content="not a date">'))?.postedAt).toBeNull();
  });
});

// JOBS-sitemap (owner, 27 Dec 2026): decode until the text stops changing, rather than a fixed two passes. The old
// code decoded three levels on `&amp;amp;lt;` and left the fourth, which is an accident of two passes and not a rule.
describe("entity decoding is stable, idempotent and bounded", () => {
  const titleOf = (raw: string) =>
    parseSitemapJobPage(`<html><head><title>${raw} Job Details | Capgemini</title></head><body></body></html>`)?.title ?? null;

  // Every depth a template realistically produces, including the measured double-encoded title from 22 Dec 2026.
  const corpus = [
    "Category & Brand Planner",
    "R&D & Research",
    "A &amp; B",
    "Category &amp;amp; Brand Planner",
    "x&lt;y",
    "x&amp;lt;y",
    "x&amp;amp;lt;y",
    "x&amp;amp;amp;lt;y",
    "&quot;quoted&quot; and &#39;single&#39;",
    "&amp;quot;quoted&amp;quot;",
    "a&nbsp;b",
    "no entities at all",
  ];

  it("fully decodes every string in the corpus, at whatever depth the template used", () => {
    expect(titleOf("Category &amp;amp; Brand Planner")).toBe("Category & Brand Planner");
    expect(titleOf("Category &amp; Brand Planner")).toBe("Category & Brand Planner");
    expect(titleOf("Category & Brand Planner")).toBe("Category & Brand Planner");
    expect(titleOf("x&amp;amp;lt;y")).toBe("x<y");
    expect(titleOf("x&amp;amp;amp;lt;y")).toBe("x<y");
    expect(titleOf("&amp;quot;quoted&amp;quot;")).toBe('"quoted"');
    for (const raw of corpus) expect(titleOf(raw)).not.toMatch(/&(amp|lt|gt|quot|#39|apos|nbsp);/);
  });

  it("is idempotent: decoding its own output changes nothing", () => {
    for (const raw of corpus) {
      const once = decodeEntities(raw);
      expect(decodeEntities(once)).toBe(once);
    }
  });

  it("leaves a literal ampersand and a single-encoded entity exactly as they should be", () => {
    expect(titleOf("R&D & Research")).toBe("R&D & Research");
    expect(titleOf("A &amp; B")).toBe("A & B");
  });

  it("bounds the work at five passes, so a deeply encoded feed cannot make the loop run forever", () => {
    const deep = `&${"amp;".repeat(12)}lt;`;
    const out = decodeEntities(deep);
    expect(typeof out).toBe("string");
    expect(out.length).toBeGreaterThan(0);
    expect(out.length).toBeLessThan(deep.length);
  });
});
