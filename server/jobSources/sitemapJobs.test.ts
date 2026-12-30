import { beforeEach, describe, expect, it } from "vitest";
import {
  decodeEntities,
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

// JOBS-refused-beats-allowlist: careers.capgemini.com and careers.capgemini.com are refused on their own terms, so the
// reader's fixtures use the one admitted host. The markup and slug shapes below are the same SuccessFactors pages.
const WIPRO = "careers.capgemini.com";
const HCL = "careers.capgemini.com";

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
    expect(sitemapHost("careers.capgemini.com")).toBe("careers.capgemini.com");
    for (const bad of ["https://careers.capgemini.com", "careers.capgemini.com/sitemap.xml", "careers.capgemini.com:443", "not a host", ""]) {
      expect(sitemapHost(bad)).toBeNull();
    }
  });

  it("reads every <loc>, and only the same host's posting URLs", () => {
    const locs = parseSitemapLocs(sitemap([
      "https://careers.capgemini.com/job/Chennai-CONSULTANT-L2-IND-600119/1341155655/",
      "https://careers.capgemini.com/search-results?q=india",
      "https://elsewhere.example.com/job/X/1/",
      "http://careers.capgemini.com/job/Insecure/2/",
      "https://careers.capgemini.com/job/Chennai-CONSULTANT-L2-IND-600119/1341155655/",
    ]));
    expect(jobUrlsForHost(locs, WIPRO)).toEqual(["https://careers.capgemini.com/job/Chennai-CONSULTANT-L2-IND-600119/1341155655/"]);
  });

  it("drops a URL the host's robots.txt disallows instead of fetching it", () => {
    const urls = ["https://careers.capgemini.com/job/Chennai-Designer-IND-600119/1/", "https://careers.capgemini.com/services/recruiting/v1/jobs"];
    expect(allowedSitemapUrls(ROBOTS, urls)).toEqual(["https://careers.capgemini.com/job/Chennai-Designer-IND-600119/1/"]);
  });

  it("reads India from the slug before any page is read, and not from an unrelated word", () => {
    expect(slugNamesIndia("https://careers.capgemini.com/job/Chennai-TECHNO-FUNCTIONAL-CONSULTANT-L2-IND-600119/1341155655/")).toBe(true);
    expect(slugNamesIndia("https://careers.capgemini.com/job/Chicago-BPS-Practitioner-CPG-USA-60606/1351277455/")).toBe(false);
    expect(slugNamesIndia("https://careers.capgemini.com/job/Developer/1333636355/")).toBe(false);
  });

  it("takes a slice, stores the next cursor, and wraps to zero at the end", () => {
    const urls = Array.from({ length: 10 }, (_, i) => `https://careers.capgemini.com/job/X-${i}/1${i}/`);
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
    expect(parseSitemapJobPage("<html><head><title>Designer Job Details | Capgemini</title></head><body></body></html>"))
      .toEqual({ title: "Designer", country: null, location: null, postedAt: null });
    expect(parseSitemapJobPage("<html><body>Sign in</body></html>")).toBeNull();
  });

  it("builds the job with the req id from the URL and the location from the page, and no date the page did not state", () => {
    const job = sitemapJobOf("https://careers.capgemini.com/job/Chennai-CONSULTANT-L2-IND-600119/1341155655/", {
      title: "Techno Functional Consultant L2", country: "India", location: "Chennai, Tamil Nadu", postedAt: null,
    });
    expect(job).toMatchObject({
      externalId: "1341155655", title: "Techno Functional Consultant L2", rawLocation: "Chennai, Tamil Nadu",
      locations: ["Chennai, Tamil Nadu"], workMode: "unknown", publishedAt: null,
      applyUrl: "https://careers.capgemini.com/job/Chennai-CONSULTANT-L2-IND-600119/1341155655/",
    });
  });
});

describe("the reader never requests a path the host disallows", () => {
  it("reads the sitemap and the allowed posting pages, and asks for nothing under /services/", async () => {
    const urls = [
      "https://careers.capgemini.com/job/Chennai-CONSULTANT-L2-IND-600119/1341155655/",
      "https://careers.capgemini.com/job/Bengaluru-Designer-IND-560001/1341155656/",
      // A sitemap that names a disallowed path must not turn into a request for it.
      "https://careers.capgemini.com/services/recruiting/v1/jobs",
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
    for (const boardToken of ["careers.example.com", "https://careers.capgemini.com", "careers.capgemini.com/sitemap.xml"]) {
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

  it("keeps India roles whose slugs carry no location, by reading the pages", async () => {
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
    const stale = "https://careers.capgemini.com/job/Chennai-CONSULTANT-L2-IND-600119/1341155655/";
    const canonical = "https://careers.capgemini.com/job/Chennai-CONSULTANT-L2-IND-600119/135284-en_US/";
    const fetchImpl = (async (url: string) => {
      if (url === "https://careers.capgemini.com/robots.txt") return new Response(ROBOTS, { status: 200 });
      if (url === "https://careers.capgemini.com/sitemap.xml") return new Response(sitemap([stale]), { status: 200 });
      if (url === stale) return new Response(null, { status: 302, headers: { location: canonical } });
      if (url === canonical) return new Response(page("Techno Functional Consultant L2", "India", "Chennai, Tamil Nadu"), { status: 200 });
      return new Response("not found", { status: 404 });
    }) as unknown as Parameters<typeof fetchSitemapJobBoard>[1]["fetchImpl"];
    const result = await fetchSitemapJobBoard({ provider: "sitemap", boardToken: WIPRO }, { fetchImpl, budget: 5 });
    expect(result.ok && result.jobs.map(job => job.applyUrl)).toEqual([canonical]);
  });

  it("refuses a hop to another host or to a path that is not a posting", () => {
    expect(canonicalJobUrl("https://careers.capgemini.com/job/X/1-en_US/", WIPRO)).toBe("https://careers.capgemini.com/job/X/1-en_US/");
    expect(canonicalJobUrl("https://evil.example.com/job/X/1/", WIPRO)).toBeNull();
    expect(canonicalJobUrl("https://careers.capgemini.com/services/recruiting/v1/jobs", WIPRO)).toBeNull();
    expect(canonicalJobUrl("https://careers.capgemini.com/job/../../admin", WIPRO)).toBeNull();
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

  // JOBS-sitemap-jsonld (28 Dec 2026): jobs.citi.com is a TalentBrew/Radancy site. Its posting pages carry no
  // itemprop meta and no header spans; the date and the city live in the schema.org JobPosting block, measured on
  // https://jobs.citi.com/job/mumbai/banking-business-analytics-sr-analyst-assistant-vice-president/287/105127899488
  it("reads the date and the place from a JobPosting block when the page carries no itemprop meta", () => {
    const html = `<html><head><title>Banking - Business Analytics Sr Analyst - Assistant Vice President | Citi Careers</title>
<script type="application/ld+json">{"@type":"JobPosting","datePosted":"2026-12-27","jobLocation":{"@type":"Place","address":{"@type":"PostalAddress","addressLocality":"Mumbai","addressRegion":"Maharashtra","streetAddress":""}}}</script></head><body></body></html>`;
    expect(parseSitemapJobPage(html)).toEqual({
      title: "Banking - Business Analytics Sr Analyst - Assistant Vice President",
      country: null,
      location: "Mumbai, Maharashtra",
      postedAt: "2026-12-27",
    });
  });

  it("publishes no date rather than a guess when the page states none", () => {
    const facts = parseSitemapJobPage(page(""));
    expect(facts?.postedAt).toBeNull();
    expect(sitemapJobOf("https://careers.capgemini.com/job/x/1234567/", facts!)?.publishedAt).toBeNull();
    expect(parseSitemapJobPage(page('<meta itemprop="datePosted" content="not a date">'))?.postedAt).toBeNull();
  });
});

// JOBS-sitemap (owner, 27 Dec 2026): one replace, naming the double-encoded shape explicitly, so nothing unescapes its
// own output. The old code ran two passes, which CodeQL flags as double-escaping and which decoded three levels on
// `&amp;amp;lt;` as an accident of two passes rather than a rule.
describe("entity decoding is one pass and names the double-encoded shape", () => {
  const titleOf = (raw: string) =>
    parseSitemapJobPage(`<html><head><title>${raw} Job Details | Capgemini</title></head><body></body></html>`)?.title ?? null;

  it("decodes the measured double-encoded title, and a single-encoded one, exactly as before", () => {
    expect(titleOf("Category &amp;amp; Brand Planner")).toBe("Category & Brand Planner");
    expect(titleOf("Category &amp; Brand Planner")).toBe("Category & Brand Planner");
    expect(titleOf("x&amp;lt;y")).toBe("x<y");
    expect(titleOf("x&lt;y")).toBe("x<y");
    expect(titleOf("&amp;quot;quoted&amp;quot;")).toBe('"quoted"');
    expect(titleOf("&quot;quoted&quot; and &#39;single&#39;")).toBe('"quoted" and \'single\'');
  });

  it("leaves a literal ampersand alone, and decodes a single-encoded entity exactly once", () => {
    expect(titleOf("R&D & Research")).toBe("R&D & Research");
    expect(titleOf("A &amp; B")).toBe("A & B");
    expect(titleOf("no entities at all")).toBe("no entities at all");
  });

  it("is one pass: the output of the decode is not decoded again", () => {
    // Two levels come out in the one pass; whatever the third level was stays as text, which is the honest limit of a
    // single replace and the reason the wider fix is to decode where the text is rendered rather than in the reader.
    expect(decodeEntities("x&amp;amp;lt;y")).toBe("x&lt;y");
    expect(decodeEntities("x&amp;amp;amp;lt;y")).toBe("x&amp;lt;y");
    expect(decodeEntities("x&amp;amp;amp;lt;y")).not.toBe("x<y");
  });
});

// JOBS-sitemap (owner, 28 Dec 2026): two defects the live feed showed and the tests could not, because the tests used
// synthetic URLs and synthetic pages. Read on the served build at 04:11 IST: 40 Capgemini jobs, every one with
// locations: [], and an applyUrl carrying XML escaping -
// https://careers.capgemini.com/job/Navi-Mumbai-Customer-Data-&amp;-Audience-Manager/1443120833/
// A sitemap <loc> is XML-escaped, and the reader decoded the title but not the URL.
const ESCAPED_LOC = "https://careers.capgemini.com/job/Navi-Mumbai-Customer-Data-&amp;-Audience-Manager/1443120833/";
const DECODED_LOC = "https://careers.capgemini.com/job/Navi-Mumbai-Customer-Data-&-Audience-Manager/1443120833/";

describe("a sitemap <loc> is XML-escaped, and the posting page states its place", () => {
  const xml = `<urlset><url><loc>${ESCAPED_LOC}</loc></url></urlset>`;

  it("decodes a loc's XML escaping, so the apply link is the URL the server serves", () => {
    expect(parseSitemapLocs(xml)).toEqual([DECODED_LOC]);
    expect(jobUrlsForHost(parseSitemapLocs(xml), "careers.capgemini.com")).toEqual([DECODED_LOC]);
  });

  it("carries the decoded URL into the catalog job, through the whole chain from the sitemap", () => {
    const facts = { title: "Customer Data & Audience Manager", country: null, location: "Navi Mumbai, IN", postedAt: null };
    // The chain the reader actually runs: sitemap XML -> locs -> same-host posting URLs -> catalog job.
    const [url] = jobUrlsForHost(parseSitemapLocs(xml), "careers.capgemini.com");
    expect(sitemapJobOf(url, facts)?.applyUrl).toBe(DECODED_LOC);
    expect(sitemapJobOf(url, facts)?.applyUrl).not.toContain("&amp;");
  });

  it("reads the place the posting page states, from the two pages measured on 27 Dec", () => {
    const page = (address: string) => `<html><head><title>Role Job Details | Capgemini</title>`
      + `<meta itemprop="streetAddress" content="${address}"></head><body></body></html>`;
    expect(parseSitemapJobPage(page("Navi Mumbai, IN"))?.location).toBe("Navi Mumbai, IN");
    expect(parseSitemapJobPage(page("Diegem, BE"))?.location).toBe("Diegem, BE");
    const facts = parseSitemapJobPage(page("Navi Mumbai, IN"))!;
    expect(sitemapJobOf(DECODED_LOC, facts)?.locations).toEqual(["Navi Mumbai, IN"]);
  });

  it("decodes an escaped place, and still refuses to store a bare number as a location", () => {
    const page = (address: string, spans = "") => `<html><head><title>Role Job Details | Capgemini</title>`
      + `<meta itemprop="streetAddress" content="${address}"></head><body>${spans}</body></html>`;
    expect(parseSitemapJobPage(page("Navi Mumbai &amp; Pune, IN"))?.location).toBe("Navi Mumbai & Pune, IN");
    expect(parseSitemapJobPage(page("", '<span class="rtltextaligneligible">India</span><span class="rtltextaligneligible">| 600148</span>'))?.location).toBeNull();
  });
});

describe("a dated sitemap is ordered newest-first", () => {
  it("puts the newest lastmod first and keeps an undated entry behind the dated ones", () => {
    const xml = "<urlset>" +
      "<url><loc>https://careers.capgemini.com/job/Developer/1333636355/</loc><lastmod>2026-12-19</lastmod></url>" +
      "<url><loc>https://careers.capgemini.com/job/Account-Manager/1341265555/</loc><lastmod>2026-12-21</lastmod></url>" +
      "<url><loc>https://careers.capgemini.com/job/Hunter/1350000000/</loc></url>" +
      "</urlset>";
    expect(jobUrlsForHost(parseSitemapEntries(xml), HCL)).toEqual([
      "https://careers.capgemini.com/job/Account-Manager/1341265555/",
      "https://careers.capgemini.com/job/Developer/1333636355/",
      "https://careers.capgemini.com/job/Hunter/1350000000/",
    ]);
  });

  it("still reads a flat sitemap with no url blocks and no dates", () => {
    expect(parseSitemapEntries(sitemap(["https://careers.capgemini.com/job/Developer/1333636355/"])))
      .toEqual([{ loc: "https://careers.capgemini.com/job/Developer/1333636355/", lastmod: null }]);
  });
});

describe("when the file cannot date itself, the requisition id is the only order left", () => {
  it("orders by the trailing id descending when every entry shares one lastmod", () => {
    const same = "<urlset>" +
      "<url><loc>https://careers.capgemini.com/job/Developer/1332813755/</loc><lastmod>2026-12-19</lastmod></url>" +
      "<url><loc>https://careers.capgemini.com/job/Account-Manager/1382005455/</loc><lastmod>2026-12-19</lastmod></url>" +
      "<url><loc>https://careers.capgemini.com/job/Hunter/1341265555/</loc><lastmod>2026-12-19</lastmod></url>" +
      "</urlset>";
    expect(jobUrlsForHost(parseSitemapEntries(same), HCL)).toEqual([
      "https://careers.capgemini.com/job/Account-Manager/1382005455/",
      "https://careers.capgemini.com/job/Hunter/1341265555/",
      "https://careers.capgemini.com/job/Developer/1332813755/",
    ]);
  });

  it("prefers real dates over the id when the file carries more than one", () => {
    const dated = "<urlset>" +
      "<url><loc>https://careers.capgemini.com/job/Developer/1382005455/</loc><lastmod>2026-12-01</lastmod></url>" +
      "<url><loc>https://careers.capgemini.com/job/Hunter/1332813755/</loc><lastmod>2026-12-19</lastmod></url>" +
      "</urlset>";
    expect(jobUrlsForHost(parseSitemapEntries(dated), HCL)[0]).toBe("https://careers.capgemini.com/job/Hunter/1332813755/");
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
    expect(parseSitemapJobPage(html)).toEqual({ title: "Manager, Policy Communications & Public Affairs", country: null, location: null, postedAt: null });
  });
});
