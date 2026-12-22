import { beforeEach, describe, expect, it } from "vitest";
import {
  SITEMAP_DEFAULT_BUDGET, allowedSitemapUrls, cursorOfEtag, fetchSitemapJobBoard, jobUrlsForHost, parseSitemapJobPage,
  canonicalJobUrl, parseSitemapEntries, parseSitemapLocs, resetSitemapCachesForTests, rewrittenJobUrl, sitemapHost, sitemapJobOf, sitemapSlice, slugNamesIndia,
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
      title: "Senior Designer", country: "India", location: "Bangalore, KarnatakaHyderabad, Telangana",
    });
    expect(parseSitemapJobPage("<html><head><title>Designer Job Details | HCLTech</title></head><body></body></html>"))
      .toEqual({ title: "Designer", country: null, location: null });
    expect(parseSitemapJobPage("<html><body>Sign in</body></html>")).toBeNull();
  });

  it("builds the job with the req id from the URL and the location from the page, never a date", () => {
    const job = sitemapJobOf("https://careers.wipro.com/job/Chennai-CONSULTANT-L2-IND-600119/1341155655/", {
      title: "Techno Functional Consultant L2", country: "India", location: "Chennai, Tamil Nadu",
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

describe("a dated sitemap is ordered newest-first", () => {
  it("puts the newest lastmod first and keeps an undated entry behind the dated ones", () => {
    const xml = "<urlset>" +
      "<url><loc>https://careers.hcltech.com/job/Developer/1333636355/</loc><lastmod>2026-12-19</lastmod></url>" +
      "<url><loc>https://careers.hcltech.com/job/Account-Manager/1341265555/</loc><lastmod>2026-12-21</lastmod></url>" +
      "<url><loc>https://careers.hcltech.com/job/Hunter/1350000000/</loc></url>" +
      "</urlset>";
    expect(jobUrlsForHost(parseSitemapEntries(xml), HCL)).toEqual([
      "https://careers.hcltech.com/job/Account-Manager/1341265555/",
      "https://careers.hcltech.com/job/Developer/1333636355/",
      "https://careers.hcltech.com/job/Hunter/1350000000/",
    ]);
  });

  it("still reads a flat sitemap with no url blocks and no dates", () => {
    expect(parseSitemapEntries(sitemap(["https://careers.hcltech.com/job/Developer/1333636355/"])))
      .toEqual([{ loc: "https://careers.hcltech.com/job/Developer/1333636355/", lastmod: null }]);
  });
});

describe("when the file cannot date itself, the requisition id is the only order left", () => {
  it("orders by the trailing id descending when every entry shares one lastmod", () => {
    const same = "<urlset>" +
      "<url><loc>https://careers.hcltech.com/job/Developer/1332813755/</loc><lastmod>2026-12-19</lastmod></url>" +
      "<url><loc>https://careers.hcltech.com/job/Account-Manager/1382005455/</loc><lastmod>2026-12-19</lastmod></url>" +
      "<url><loc>https://careers.hcltech.com/job/Hunter/1341265555/</loc><lastmod>2026-12-19</lastmod></url>" +
      "</urlset>";
    expect(jobUrlsForHost(parseSitemapEntries(same), HCL)).toEqual([
      "https://careers.hcltech.com/job/Account-Manager/1382005455/",
      "https://careers.hcltech.com/job/Hunter/1341265555/",
      "https://careers.hcltech.com/job/Developer/1332813755/",
    ]);
  });

  it("prefers real dates over the id when the file carries more than one", () => {
    const dated = "<urlset>" +
      "<url><loc>https://careers.hcltech.com/job/Developer/1382005455/</loc><lastmod>2026-12-01</lastmod></url>" +
      "<url><loc>https://careers.hcltech.com/job/Hunter/1332813755/</loc><lastmod>2026-12-19</lastmod></url>" +
      "</urlset>";
    expect(jobUrlsForHost(parseSitemapEntries(dated), HCL)[0]).toBe("https://careers.hcltech.com/job/Hunter/1332813755/");
  });
});

describe("a sitemap URL form that no longer answers is rewritten per host", () => {
  it("rewrites Snap's /careers/job?id= to the form that answers, and keeps the id", () => {
    expect(rewrittenJobUrl("https://careers.snap.com/careers/job?id=R0047561", "careers.snap.com"))
      .toBe("https://careers.snap.com/job?id=R0047561");
    expect(rewrittenJobUrl("https://careers.wipro.com/job/Chennai-X-IND-600119/1341155655/", "careers.wipro.com"))
      .toBe("https://careers.wipro.com/job/Chennai-X-IND-600119/1341155655/");
  });

  it("keeps a Snap posting whose id lives in the query string", () => {
    const entries = parseSitemapEntries(sitemap([
      "https://careers.snap.com/careers/job?id=R0047561",
      "https://careers.snap.com/job?id=R0047516",
    ]));
    expect(jobUrlsForHost(entries, "careers.snap.com")).toEqual([
      "https://careers.snap.com/job?id=R0047561",
      "https://careers.snap.com/job?id=R0047516",
    ]);
    expect(sitemapJobOf("https://careers.snap.com/job?id=R0047561", { title: "Manager, Policy Communications", country: null, location: null }))
      .toMatchObject({ externalId: "R0047561", applyUrl: "https://careers.snap.com/job?id=R0047561", rawLocation: null });
  });

  it("falls back to og:title when the document title names the site", () => {
    const html = '<html><head><title>Life at Snap</title><meta property="og:title" content="Manager, Policy Communications &amp; Public Affairs"/></head><body></body></html>';
    expect(parseSitemapJobPage(html)).toEqual({ title: "Manager, Policy Communications & Public Affairs", country: null, location: null });
  });
});
