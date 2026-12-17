// SEARCH-careers-site-detect (D-431, D-432): pure parsing for finding a company's careers page on its
// own site and detecting its applicant-tracking system from that page. Fixture HTML only; no network.
import { describe, expect, it } from "vitest";
import {
  ATS_NOT_READ,
  ATS_PROVIDERS,
  careersLinksOf,
  careersPathCandidates,
  detectAts,
  isJobPageUrl,
  isOfficialUrl,
  pickDetection,
  readsAsCareersPage,
  robotsSitemaps,
  sitemapLocs,
  sitemapCareersPage,
} from "./careersSiteDetect";

const page = "https://example.com/careers";

describe("finding the careers page on the official site", () => {
  it("reads a page as a careers page only from its title, main heading or og:title", () => {
    expect(readsAsCareersPage("<title>Careers | Example</title>")).toBe(true);
    expect(readsAsCareersPage("<h1 class=\"x\">Join <em>our team</em></h1>")).toBe(true);
    expect(readsAsCareersPage(`<meta property="og:title" content="Karriere bei Example">`)).toBe(true);
    expect(readsAsCareersPage("<title>Example</title><h1>Page not found</h1><nav><a href=\"/careers\">Careers</a></nav>")).toBe(false);
    expect(readsAsCareersPage("<p>Careers</p>")).toBe(false);
  });
  it("does not read career-page-builder product headings as an employer's careers page", () => {
    expect(readsAsCareersPage("<title>Career page builder & multiposting tool</title><h1>Streamline hiring with a career page builder</h1>")).toBe(false);
  });
  it("does not nominate a career-page-builder product link as the employer's careers page", () => {
    const html = '<a href="/career-page-multiposting">Career page builder</a><a href="/careers">Careers</a>';
    expect(careersLinksOf(html, "https://example.com/", "example.com")).toEqual(["https://example.com/careers"]);
  });
  it.each(["Career-page builder", "Career page multiposting", "Career page software", "Careers software"])("does not use the product heading %s as careers evidence", heading => {
    expect(readsAsCareersPage(`<title>${heading}</title>`)).toBe(false);
    expect(readsAsCareersPage(`<h1>${heading}</h1>`)).toBe(false);
    expect(readsAsCareersPage(`<meta property="og:title" content="${heading}">`)).toBe(false);
  });
  it.each([
    ["/features/career-page-builder", "Careers"],
    ["/features/career-page-multiposting", "Jobs"],
    ["/features/career-page/software", "Careers"],
    ["/product/jobs", "Job board software"],
    ["/careers", "Career page builder"],
  ])("ignores the product link %s even when its label or path names careers", (path, label) => {
    expect(careersLinksOf(`<a href="${path}">${label}</a>`, "https://example.com/", "example.com")).toEqual([]);
  });
  it("does not let an aria-label for a careers product supply employer-careers evidence", () => {
    expect(careersLinksOf('<a href="/features" aria-label="Career page software">Careers</a>', "https://example.com/", "example.com")).toEqual([]);
  });
  it.each([
    ["/careers", "Careers at Example Software"],
    ["/en/jobs", "Software engineering jobs"],
    ["/de/karriere", "Karriere bei Example"],
    ["/fr/carrieres", "Carrières chez Example"],
    ["/ja/recruit", "採用情報"],
  ])("preserves the employer careers link and heading %s", (path, label) => {
    expect(readsAsCareersPage(`<h1>${label}</h1>`)).toBe(true);
    expect(careersLinksOf(`<a href="${path}">${label}</a>`, "https://example.com/", "example.com")).toEqual([`https://example.com${path}`]);
  });
  it("finds the homepage's Careers link and ranks it before a footer Jobs link", () => {
    const html = `<nav><a href="/about">About</a><a href="/company/careers">Careers</a></nav>
      <footer><a class="x" href="https://www.example.com/jobs?ref=footer">Jobs</a><a href="mailto:jobs@example.com">Email</a></footer>`;
    expect(careersLinksOf(html, "https://example.com/", "example.com")).toEqual([
      "https://example.com/company/careers",
      "https://www.example.com/jobs?ref=footer",
    ]);
  });
  it("reads link text in other languages and a careers path with neutral text", () => {
    const html = `<a href="/de/karriere">Karriere</a><a href="/fr/rejoignez-nous">Rejoignez-nous</a><a href="/careers/">Life at Example</a><a href="/blog">Blog</a>`;
    expect(careersLinksOf(html, "https://example.com/", "example.com")).toEqual([
      "https://example.com/de/karriere",
      "https://example.com/fr/rejoignez-nous",
      "https://example.com/careers/",
    ]);
  });
  it("refuses a careers page on another registrable domain and upgrades same-site http links", () => {
    const html = `<a href="https://example.com.evil.net/careers">Careers</a><a href="https://otherco.com/jobs">Jobs</a><a href="http://careers.example.com/">Careers</a>`;
    expect(careersLinksOf(html, "https://example.com/", "example.com")).toEqual(["https://careers.example.com/"]);
  });
  it("treats subdomains and public-suffix domains as the company's own", () => {
    expect(isOfficialUrl("https://jobs.example.co.uk/x", "example.co.uk")).toBe(true);
    expect(isOfficialUrl("https://example.co.uk.attacker.io/x", "example.co.uk")).toBe(false);
    expect(isOfficialUrl("https://other.co.uk/x", "example.co.uk")).toBe(false);
    expect(isOfficialUrl("https://user:pw@example.co.uk/x", "example.co.uk")).toBe(false);
    expect(isOfficialUrl("https://example.co.uk:8443/x", "example.co.uk")).toBe(false);
  });
  it("tries the common careers paths and subdomains when the homepage has no link", () => {
    expect(careersPathCandidates("example.com")).toEqual([
      "https://example.com/careers",
      "https://www.example.com/careers",
      "https://example.com/jobs",
      "https://www.example.com/jobs",
      "https://careers.example.com/",
      "https://jobs.example.com/",
    ]);
  });
  it("reads the site's sitemap: robots Sitemap lines, nested sitemaps and the careers root", () => {
    expect(robotsSitemaps("User-agent: *\nDisallow: /admin\nSitemap: https://example.com/sitemap_index.xml\nsitemap: https://cdn.other.net/s.xml\n", "example.com")).toEqual([
      "https://example.com/sitemap_index.xml",
    ]);
    const index = `<?xml version="1.0"?><sitemapindex><sitemap><loc>https://example.com/sitemap-pages.xml</loc></sitemap><sitemap><loc>https://example.com/sitemap-jobs.xml</loc></sitemap></sitemapindex>`;
    expect(sitemapLocs(index, "example.com")).toEqual({ kind: "index", urls: ["https://example.com/sitemap-pages.xml", "https://example.com/sitemap-jobs.xml"] });
    const urls = `<urlset><url><loc>https://example.com/en/careers/engineering</loc></url><url><loc>https://example.com/en/careers</loc></url><url><loc>https://example.com/pricing?a=1&amp;b=2</loc></url><url><loc>https://evil.net/careers</loc></url></urlset>`;
    const parsed = sitemapLocs(urls, "example.com");
    expect(parsed).toEqual({ kind: "urls", urls: ["https://example.com/en/careers/engineering", "https://example.com/en/careers", "https://example.com/pricing?a=1&b=2"] });
    expect(sitemapCareersPage(parsed.urls)).toBe("https://example.com/en/careers");
  });
  it("recognises an individual job page but not a careers section page", () => {
    expect(isJobPageUrl("https://example.com/careers/jobs/4567-senior-engineer")).toBe(true);
    expect(isJobPageUrl("https://jobs.example.com/en/positions/backend-engineer-payments-team")).toBe(true);
    expect(isJobPageUrl("https://example.com/careers/benefits")).toBe(false);
    expect(isJobPageUrl("https://example.com/careers")).toBe(false);
    expect(isJobPageUrl("https://example.com/blog/2026/11/hiring")).toBe(false);
  });
});

describe("detecting the applicant-tracking system from the careers page", () => {
  it.each([
    ["marketing landing page", '<a href="https://landing.recruitee.com/career-page-builder">Career page builder</a>'],
    ["marketing landing root", '<a href="https://landing.recruitee.com/">Jobs</a>'],
    ["tracking script", '<script src="https://tagging-server.recruitee.com/analytics.js"></script>'],
    ["extensionless tracking endpoint", '<img src="https://tagging-server.recruitee.com/g/collect?id=example">'],
  ])("does not treat Recruitee's %s as a tenant board", (_label, html) => {
    expect(detectAts(html, page)).toEqual([]);
  });
  it.each([
    "https://examplehiring.recruitee.com/assets/analytics.js?v=1",
    "https://examplehiring.recruitee.com/media/logo.svg",
    "https://examplehiring.recruitee.com/media/intro.webm",
    "https://examplehiring.recruitee.com/fonts/site.woff2",
    "https://example.teamtailor.com/assets/site.css",
    "https://example.workable.com/assets/site.mjs",
    "https://example.jobs.personio.de/media/team.jpg",
    "https://example.bamboohr.com/js/analytics.js",
    "https://careers-example.icims.com/media/intro.mp4",
    "https://example.applytojob.com/media/team.png",
    "https://example.breezy.hr/media/interview.mp3",
    "https://job-boards.greenhouse.io/example/assets/site.css",
    "https://jobs.lever.co/example/media/logo.webp",
    "https://jobs.ashbyhq.com/example/assets/site.js",
  ])("does not promote the unrelated static asset %s to a tenant board", url => {
    expect(detectAts(`<link href="${url}">`, page)).toEqual([]);
  });
  it.each([
    ["https://landing.teamtailor.com/jobs/1-engineer", "teamtailor", "landing", "https://landing.teamtailor.com"],
    ["https://tagging-server.workable.com/", "workable", "tagging-server", "https://apply.workable.com/tagging-server/"],
  ])("keeps %s as a tenant: Recruitee's infrastructure names are source-specific", (url, provider, slug, boardUrl) => {
    expect(detectAts(`<a href="${url}">Jobs</a>`, page)).toEqual([{ provider, slug, boardUrl, count: 1 }]);
  });
  it.each([
    ["tenant board link", '<a href="https://examplehiring.recruitee.com/">Careers</a>'],
    ["tenant job iframe", '<iframe src="https://examplehiring.recruitee.com/o/engineer"></iframe>'],
  ])("still detects a Recruitee %s", (_label, html) => {
    expect(detectAts(html, page)).toEqual([{
      provider: "recruitee", slug: "examplehiring", boardUrl: "https://examplehiring.recruitee.com", count: 1,
    }]);
  });
  it("decodes a page's escaped links once, never twice", () => {
    expect(detectAts(`<script>{"url":"https:\\/\\/jobs.lever.co\\/acme"}</script>`, page).map(board => board.slug)).toEqual(["acme"]);
    expect(detectAts(`<a href="https://jobs.lever.co&amp;#47;acme">Jobs</a>`, page)).toEqual([]);
  });
  const cases: [string, string, { provider: string; slug: string | null; boardUrl: string; region?: string }][] = [
    ["Greenhouse link", `<a href="https://job-boards.greenhouse.io/examplehq/jobs/123">Engineer</a>`, { provider: "greenhouse", slug: "examplehq", boardUrl: "https://job-boards.greenhouse.io/examplehq" }],
    ["Greenhouse embed script", `<div id="grnhse_app"></div><script src="https://boards.greenhouse.io/embed/job_board/js?for=examplehq"></script>`, { provider: "greenhouse", slug: "examplehq", boardUrl: "https://job-boards.greenhouse.io/examplehq" }],
    ["Greenhouse EU board", `<a href="https://job-boards.eu.greenhouse.io/examplehq">Jobs</a>`, { provider: "greenhouse", slug: "examplehq", boardUrl: "https://job-boards.eu.greenhouse.io/examplehq", region: "eu" }],
    ["Lever link", `<a href="https://jobs.lever.co/example/7f1c">Engineer</a>`, { provider: "lever", slug: "example", boardUrl: "https://jobs.lever.co/example" }],
    ["Lever EU", `<a href="https://jobs.eu.lever.co/example">Jobs</a>`, { provider: "lever", slug: "example", boardUrl: "https://jobs.eu.lever.co/example", region: "eu" }],
    ["Ashby embed in a JSON string", `<script>window.cfg={"src":"https:\\/\\/jobs.ashbyhq.com\\/Example\\/embed?version=2"}</script>`, { provider: "ashby", slug: "example", boardUrl: "https://jobs.ashbyhq.com/example" }],
    ["Workable", `<a href="https://apply.workable.com/example-co/j/ABC123/">Apply</a>`, { provider: "workable", slug: "example-co", boardUrl: "https://apply.workable.com/example-co/" }],
    ["Recruitee", `<iframe src="https://examplehiring.recruitee.com/o/engineer"></iframe>`, { provider: "recruitee", slug: "examplehiring", boardUrl: "https://examplehiring.recruitee.com" }],
    ["Personio", `<a href="https://example.jobs.personio.de/job/123">Job</a>`, { provider: "personio", slug: "example", boardUrl: "https://example.jobs.personio.de" }],
    ["BambooHR", `<script src="https://example.bamboohr.com/js/embed.js"></script>`, { provider: "bamboohr", slug: "example", boardUrl: "https://example.bamboohr.com/careers" }],
    ["Teamtailor", `<a href="https://example.teamtailor.com/jobs/1-engineer">Job</a>`, { provider: "teamtailor", slug: "example", boardUrl: "https://example.teamtailor.com" }],
    ["Rippling", `<a href="https://ats.rippling.com/example/jobs/96501a74-e7b6-469d-8c69-6fdfd1c83bc0">Job</a>`, { provider: "rippling", slug: "example", boardUrl: "https://ats.rippling.com/example/jobs" }],
    ["Workday", `<a href="https://example.wd5.myworkdayjobs.com/en-US/External/job/Berlin/Engineer_R123">Job</a>`, { provider: "workday", slug: "example", boardUrl: "https://example.wd5.myworkdayjobs.com/External" }],
    ["iCIMS", `<a href="https://careers-example.icims.com/jobs/1234/engineer/job">Job</a>`, { provider: "icims", slug: "careers-example", boardUrl: "https://careers-example.icims.com/jobs" }],
    ["JazzHR", `<a href="https://example.applytojob.com/apply/abc/Engineer">Job</a>`, { provider: "jazzhr", slug: "example", boardUrl: "https://example.applytojob.com/apply" }],
    ["Breezy", `<a href="https://example.breezy.hr/p/abc-engineer">Job</a>`, { provider: "breezy", slug: "example", boardUrl: "https://example.breezy.hr" }],
    ["SmartRecruiters", `<a href="https://jobs.smartrecruiters.com/Example1/7438-engineer">Job</a>`, { provider: "smartrecruiters", slug: "example1", boardUrl: "https://jobs.smartrecruiters.com/example1" }],
  ];
  it.each(cases)("detects %s", (_label, html, expected) => {
    expect(detectAts(html, page)[0]).toEqual(expect.objectContaining(expected));
  });
  it("detects a custom-domain Recruitee or Teamtailor site only by its assets on the official page", () => {
    expect(detectAts(`<img src="https://cdn.recruiteecdn.com/logo.png">`, "https://careers.example.com/")[0]).toMatchObject({ provider: "recruitee", slug: null, boardUrl: "https://careers.example.com" });
    expect(detectAts(`<link href="https://assets.teamtailor-cdn.com/a.css">`, "https://jobs.example.com/")[0]).toMatchObject({ provider: "teamtailor", slug: null, boardUrl: "https://jobs.example.com" });
  });
  it("names every provider in the packet and never reads SmartRecruiters, BambooHR or Rippling", () => {
    expect([...ATS_PROVIDERS].sort()).toEqual(["ashby", "bamboohr", "breezy", "greenhouse", "icims", "jazzhr", "lever", "personio", "recruitee", "rippling", "smartrecruiters", "teamtailor", "workable", "workday"]);
    for (const provider of ["smartrecruiters", "bamboohr", "rippling", "workday", "icims", "jazzhr", "breezy"] as const) expect(ATS_NOT_READ[provider]).toBeTruthy();
    for (const provider of ["greenhouse", "lever", "ashby", "workable", "recruitee", "personio", "teamtailor"] as const) expect(ATS_NOT_READ[provider]).toBeUndefined();
  });
  it("ignores lookalike hosts, non-board paths and malformed slugs", () => {
    const html = `<a href="https://jobs.lever.co.evil.net/example">x</a><a href="https://greenhouse.io/blog">x</a>
      <a href="https://boards.greenhouse.io/embed/job_app?token=1">x</a><a href="https://apply.workable.com/j/ABC">x</a>
      <a href="https://jobs.lever.co/">x</a><a href="https://www.bamboohr.com/pricing">x</a><a href="https://jobs.ashbyhq.com/has%20space">x</a>`;
    expect(detectAts(html, page)).toEqual([]);
  });
  it("counts repeated links to one board once and orders boards by how often the page names them", () => {
    const html = `<a href="https://jobs.lever.co/example/1">a</a><a href="https://jobs.lever.co/example/2">b</a><a href="https://job-boards.greenhouse.io/example-old">c</a>`;
    expect(detectAts(html, page).map(found => [found.provider, found.slug, found.count])).toEqual([["lever", "example", 2], ["greenhouse", "example-old", 1]]);
  });
});

describe("choosing the board the official page proves", () => {
  const company = { name: "Example Labs", domain: "example.com" };
  it("prefers a board with a permitted reader over one that is never read", () => {
    const found = detectAts(`<a href="https://jobs.smartrecruiters.com/example/1">x</a><a href="https://jobs.smartrecruiters.com/example/2">x</a><a href="https://jobs.lever.co/example">x</a>`, page);
    expect(pickDetection(found, company)).toMatchObject({ provider: "lever", slug: "example", readable: true });
  });
  it("reports a never-read board as detected but not readable", () => {
    expect(pickDetection(detectAts(`<a href="https://example.bamboohr.com/careers/1">x</a>`, page), company)).toMatchObject({ provider: "bamboohr", readable: false });
    expect(pickDetection(detectAts(`<a href="https://job-boards.eu.greenhouse.io/example">x</a>`, page), company)).toMatchObject({ provider: "greenhouse", region: "eu", readable: false });
  });
  it("trusts only the company's own slug on a page that links many companies' boards", () => {
    const portfolio = ["alpha", "beta", "gamma", "examplelabs"].map(slug => `<a href="https://jobs.lever.co/${slug}">${slug}</a>`).join("");
    expect(pickDetection(detectAts(portfolio, page), company)).toMatchObject({ provider: "lever", slug: "examplelabs" });
    const noneOurs = ["alpha", "beta", "gamma"].map(slug => `<a href="https://jobs.lever.co/${slug}">${slug}</a>`).join("");
    expect(pickDetection(detectAts(noneOurs, page), company)).toBeNull();
  });
});
