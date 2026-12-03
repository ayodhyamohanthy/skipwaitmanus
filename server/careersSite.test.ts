// SEARCH-careers-site-detect (D-431, D-432): the careers-site check end to end on fixture sites, its
// cache and refresh, and the worldwide jobs lookup reading a board the official page proves. No network.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BoardIo } from "./discoveredJobBoards";
import {
  CAREERS_SITE_MAX_CONCURRENT,
  CAREERS_SITE_REFRESH_AFTER_MS,
  CAREERS_SITE_KEEP_VIEWED_MS,
  DETECT_PAGE_READS,
  cachedCareersSite,
  careersSiteFor,
  createCareersSiteRefresh,
  detectCareersSite,
  resetCareersSiteCache,
} from "./careersSite";
import { lookupDiscoveredCompanyJobs, resetDiscoveredJobsCache } from "./discoveredCompanyJobs";

type Reply = string | object | { fail: "network_error" } | { status: number };
function world(pages: Record<string, Reply>) {
  const calls: string[] = [];
  const answer = (url: string) => {
    calls.push(url);
    const hit = pages[url];
    if (hit === undefined) return { ok: false as const, reason: "http_error" as const, status: 404 };
    if (typeof hit === "object" && "fail" in hit) return { ok: false as const, reason: "network_error" as const };
    if (typeof hit === "object" && "status" in hit && typeof hit.status === "number") return { ok: false as const, reason: "http_error" as const, status: hit.status };
    return hit;
  };
  const io: BoardIo = {
    text: async url => { const hit = answer(url); return typeof hit === "string" ? { ok: true, text: hit, bytes: hit.length } : "ok" in hit ? hit : { ok: false, reason: "http_error", status: 404 }; },
    json: async url => { const hit = answer(url); return typeof hit === "object" && !("ok" in hit) ? { ok: true, payload: hit, bytes: 1 } : typeof hit === "string" ? { ok: false, reason: "invalid_json" } : hit; },
    leverPace: vi.fn(async () => undefined),
  };
  return { io, calls, pageCalls: () => calls.filter(url => !url.endsWith("/robots.txt")) };
}
const example = { name: "Example", domain: "example.com" };
const T0 = Date.parse("2026-12-03T10:00:00.000Z");
const ld = (value: object) => `<script type="application/ld+json">${JSON.stringify(value)}</script>`;
const posting = (title: string) => ({ "@type": "JobPosting", title, datePosted: "2026-11-25", hiringOrganization: { name: "Example", sameAs: "https://example.com" }, jobLocation: { address: { addressLocality: "Pune", addressCountry: "IN" } } });

beforeEach(() => { resetCareersSiteCache(); resetDiscoveredJobsCache(); });

describe("finding the careers page and its board", () => {
  it("follows the homepage's Careers link and detects the board that page links", async () => {
    const { io } = world({
      "https://example.com/": `<a href="/company/join">Careers</a>`,
      "https://example.com/company/join": `<a href="https://jobs.lever.co/example-hq/1">Engineer</a>`,
    });
    expect(await detectCareersSite(example, { io, now: () => T0 })).toMatchObject({
      state: "found", careersUrl: "https://example.com/company/join", board: { provider: "lever", slug: "example-hq", readable: true }, schemaJobs: null, checkedAt: T0,
    });
  });
  it("tries /careers when the homepage has no link, and www when the apex does not answer", async () => {
    const { io } = world({ "https://www.example.com/": "<p>Welcome</p>", "https://www.example.com/careers": `<iframe src="https://boards.greenhouse.io/embed/job_board?for=examplejobs"></iframe>` });
    expect(await detectCareersSite(example, { io })).toMatchObject({ careersUrl: "https://www.example.com/careers", board: { provider: "greenhouse", slug: "examplejobs" } });
  });
  it("finds the careers page in the site's sitemap", async () => {
    const { io } = world({
      "https://example.com/": "<p>Home</p>",
      "https://example.com/robots.txt": "User-agent: *\nAllow: /\nSitemap: https://example.com/sitemap-index.xml",
      "https://example.com/sitemap-index.xml": `<sitemapindex><sitemap><loc>https://example.com/sitemap-blog.xml</loc></sitemap><sitemap><loc>https://example.com/sitemap-careers.xml</loc></sitemap></sitemapindex>`,
      "https://example.com/sitemap-careers.xml": `<urlset><url><loc>https://example.com/en/karriere/team</loc></url><url><loc>https://example.com/en/karriere</loc></url></urlset>`,
      "https://example.com/en/karriere": `<a href="https://example.jobs.personio.de/">Open roles</a>`,
    });
    expect(await detectCareersSite(example, { io })).toMatchObject({ careersUrl: "https://example.com/en/karriere", board: { provider: "personio", slug: "example" } });
  });
  it("never reads a careers page on another domain", async () => {
    const { io, calls } = world({ "https://example.com/": `<a href="https://notexample.io/careers">Careers</a>` });
    expect(await detectCareersSite(example, { io })).toMatchObject({ state: "none", careersUrl: null, board: null });
    expect(calls.some(url => url.includes("notexample.io"))).toBe(false);
  });
  it("does not read a page robots.txt disallows", async () => {
    const { io, calls } = world({ "https://example.com/robots.txt": "User-agent: *\nDisallow: /careers", "https://example.com/": "<p>Home</p>", "https://example.com/careers": `<a href="https://jobs.lever.co/example">Jobs</a>` });
    await detectCareersSite(example, { io });
    expect(calls).not.toContain("https://example.com/careers");
  });
  it("detects SmartRecruiters, BambooHR and Rippling boards but marks them unread, keeping the careers link", async () => {
    for (const link of ["https://jobs.smartrecruiters.com/Example/1-x", "https://example.bamboohr.com/careers/1", "https://ats.rippling.com/example/jobs"]) {
      resetCareersSiteCache();
      const { io, calls } = world({ "https://example.com/careers": `<a href="${link}">Jobs</a>` });
      const site = await detectCareersSite(example, { io });
      expect(site).toMatchObject({ state: "found", careersUrl: "https://example.com/careers", board: { readable: false } });
      expect(calls.some(url => new URL(url).hostname === new URL(link).hostname)).toBe(false);
    }
  });
  it("makes the homepage's own board link its careers page when there is no careers page", async () => {
    const { io } = world({ "https://example.com/": `<a href="https://jobs.ashbyhq.com/example">We're hiring</a>` });
    expect(await detectCareersSite(example, { io })).toMatchObject({ careersUrl: "https://jobs.ashbyhq.com/example", board: { provider: "ashby", slug: "example" } });
  });
  it("reads at most its page budget however many pages fail", async () => {
    const { io, pageCalls } = world({ "https://example.com/": `${["a", "b", "c"].map(n => `<a href="/careers-${n}">Careers ${n}</a>`).join("")}` });
    await detectCareersSite(example, { io });
    expect(pageCalls().length).toBeLessThanOrEqual(DETECT_PAGE_READS);
  });
  it("answers degraded, not none, when the site cannot be reached", async () => {
    const { io } = world({ "https://example.com/": { fail: "network_error" }, "https://www.example.com/": { fail: "network_error" } });
    expect((await detectCareersSite(example, { io })).state).toBe("degraded");
  });
});

describe("JobPosting data where no board is readable", () => {
  it("lists the jobs on the sitemap's job pages", async () => {
    const { io } = world({
      "https://example.com/careers": "<h1>Careers at Example</h1>",
      "https://example.com/sitemap.xml": `<urlset><url><loc>https://example.com/careers</loc></url><url><loc>https://example.com/careers/jobs/101-data-analyst</loc></url><url><loc>https://example.com/careers/jobs/102-product-designer</loc></url></urlset>`,
      "https://example.com/careers/jobs/101-data-analyst": ld(posting("Data Analyst")),
      "https://example.com/careers/jobs/102-product-designer": ld(posting("Product Designer")),
    });
    const site = await detectCareersSite(example, { io });
    expect(site.state).toBe("found");
    expect(site.schemaJobs?.map(job => [job.title, job.applyUrl, job.locations[0]])).toEqual([
      ["Data Analyst", "https://example.com/careers/jobs/101-data-analyst", "Pune, IN"],
      ["Product Designer", "https://example.com/careers/jobs/102-product-designer", "Pune, IN"],
    ]);
  });
  it("answers degraded, with no partial list, when one job page cannot be read now", async () => {
    const { io } = world({
      "https://example.com/careers": "<h1>Careers</h1>",
      "https://example.com/sitemap.xml": `<urlset><url><loc>https://example.com/careers/jobs/7-engineer</loc></url><url><loc>https://example.com/careers/jobs/8-analyst</loc></url></urlset>`,
      "https://example.com/careers/jobs/7-engineer": ld(posting("Engineer")),
      "https://example.com/careers/jobs/8-analyst": { fail: "network_error" },
    });
    expect(await detectCareersSite(example, { io })).toMatchObject({ state: "degraded", careersUrl: "https://example.com/careers", schemaJobs: null });
  });
  it("never treats a careers page's links as the whole list", async () => {
    const { io } = world({
      "https://example.com/careers": `<a href="/careers/jobs/7-engineer">Engineer</a><a href="/careers?page=2">Next</a>`,
      "https://example.com/careers/jobs/7-engineer": ld(posting("Engineer")),
    });
    expect(await detectCareersSite(example, { io })).toMatchObject({ state: "found", careersUrl: "https://example.com/careers", schemaJobs: null });
  });
  it("reads every job sitemap of an index, and none of an index it cannot read in full", async () => {
    const jobMap = (n: number) => `<urlset><url><loc>https://example.com/careers/jobs/${n}-role-${n}</loc></url></urlset>`;
    const index = (count: number) => `<sitemapindex>${Array.from({ length: count }, (_, n) => `<sitemap><loc>https://example.com/sitemap-jobs-${n}.xml</loc></sitemap>`).join("")}</sitemapindex>`;
    const pages = Object.fromEntries(Array.from({ length: 5 }, (_, n) => [[`https://example.com/sitemap-jobs-${n}.xml`, jobMap(n)], [`https://example.com/careers/jobs/${n}-role-${n}`, ld(posting(`Role ${n}`))]]).flat());
    const whole = world({ "https://example.com/careers": "<h1>Careers</h1>", "https://example.com/sitemap.xml": index(2), ...pages });
    expect((await detectCareersSite(example, { io: whole.io })).schemaJobs?.map(job => job.title)).toEqual(["Role 0", "Role 1"]);
    const tooMany = world({ "https://example.com/careers": "<h1>Careers</h1>", "https://example.com/sitemap.xml": index(5), ...pages });
    expect(await detectCareersSite(example, { io: tooMany.io })).toMatchObject({ state: "found", schemaJobs: null });
    expect(tooMany.calls.some(url => url.includes("/careers/jobs/"))).toBe(false);
  });
});

describe("the cache, the deadline and the refresh", () => {
  it("serves a second view from the cache without a single read", async () => {
    const { io, calls } = world({ "https://example.com/careers": `<a href="https://jobs.lever.co/example">Jobs</a>` });
    await careersSiteFor(example, { io, now: () => T0 });
    const reads = calls.length;
    expect(await careersSiteFor({ name: "Example Inc", domain: "example.com" }, { io, now: () => T0 + 60_000 })).toMatchObject({ careersUrl: "https://example.com/careers" });
    expect(calls.length).toBe(reads);
    expect(cachedCareersSite(example, T0 + 60_000)?.board?.provider).toBe("lever");
  });
  it("shares one running check between concurrent views and never caches a degraded one", async () => {
    const { io, calls } = world({ "https://example.com/": { fail: "network_error" }, "https://www.example.com/": { fail: "network_error" } });
    const [a, b] = await Promise.all([careersSiteFor(example, { io }), careersSiteFor(example, { io })]);
    expect(a).toBe(b);
    expect(a.state).toBe("degraded");
    const reads = calls.length;
    await careersSiteFor(example, { io });
    expect(calls.length).toBeGreaterThan(reads);
  });
  it("answers degraded at the deadline even when a read never settles, and frees its slot", async () => {
    const io: BoardIo = { text: () => new Promise(() => undefined), json: () => new Promise(() => undefined), leverPace: async () => undefined };
    expect((await careersSiteFor(example, { io, deadlineMs: 5 })).state).toBe("degraded");
    const { io: live } = world({ "https://example.com/careers": "<p>Join us</p>" });
    expect((await careersSiteFor(example, { io: live })).state).toBe("found");
  });
  it("checks at most a few companies at once; more answer degraded without a read", async () => {
    const hanging: BoardIo = { text: () => new Promise(() => undefined), json: () => new Promise(() => undefined), leverPace: async () => undefined };
    for (let n = 0; n < CAREERS_SITE_MAX_CONCURRENT; n += 1) void careersSiteFor({ name: `Co ${n}`, domain: `co${n}.com` }, { io: hanging, deadlineMs: 200 });
    const { io, calls } = world({});
    expect((await careersSiteFor(example, { io })).state).toBe("degraded");
    expect(calls).toEqual([]);
  });
  it("refreshes recently viewed entries before they age out and forgets ones nobody viewed for a week", async () => {
    const { io, calls } = world({ "https://example.com/careers": "<p>Careers</p>", "https://other.com/careers": "<p>Careers</p>" });
    await careersSiteFor(example, { io, now: () => T0 });
    await careersSiteFor({ name: "Other", domain: "other.com" }, { io, now: () => T0 - CAREERS_SITE_KEEP_VIEWED_MS });
    const later = T0 + CAREERS_SITE_REFRESH_AFTER_MS;
    calls.length = 0;
    expect(await createCareersSiteRefresh({ io })({ nowMs: later, windowKey: "2026-12-04T04:00Z" })).toEqual({ processed: 1, failed: 0 });
    expect(calls.every(url => new URL(url).hostname.endsWith("example.com"))).toBe(true);
    expect(cachedCareersSite(example, later)?.checkedAt).toBe(later);
    expect(cachedCareersSite({ name: "Other", domain: "other.com" }, later)).toBeNull();
  });
});

describe("the worldwide jobs lookup reads the board the official page proves", () => {
  const ghBoard = { name: "Hiring at EX" };
  const ghJobs = { jobs: [{ id: 1, title: "Platform Engineer", absolute_url: "https://job-boards.greenhouse.io/exhiring/jobs/1", location: { name: "Remote" }, updated_at: "2026-11-28T10:00:00Z" }] };
  it("lists a Greenhouse board under a slug no guess would try, proven by the official careers page", async () => {
    const { io } = world({
      "https://example.com/careers": `<script src="https://boards.greenhouse.io/embed/job_board/js?for=exhiring"></script>`,
      "https://boards-api.greenhouse.io/v1/boards/exhiring": ghBoard,
      "https://boards-api.greenhouse.io/v1/boards/exhiring/jobs": ghJobs,
    });
    expect(await lookupDiscoveredCompanyJobs(example, { io, now: () => T0 })).toMatchObject({
      state: "listed", total: 1, source: { provider: "greenhouse", boardUrl: "https://job-boards.greenhouse.io/exhiring" }, jobs: [{ title: "Platform Engineer" }],
    });
  });
  it("never shows that same board when no official page links it", async () => {
    const { io } = world({ "https://boards-api.greenhouse.io/v1/boards/exhiring": ghBoard, "https://boards-api.greenhouse.io/v1/boards/exhiring/jobs": ghJobs });
    expect((await lookupDiscoveredCompanyJobs(example, { io, now: () => T0 })).state).toBe("none");
  });
  it("lists the JobPosting jobs from the company's own job pages", async () => {
    const { io } = world({
      "https://example.com/careers": "<h1>Careers</h1>",
      "https://example.com/sitemap.xml": `<urlset><url><loc>https://example.com/careers/jobs/55-site-reliability-engineer</loc></url></urlset>`,
      "https://example.com/careers/jobs/55-site-reliability-engineer": ld(posting("Site Reliability Engineer")),
    });
    expect(await lookupDiscoveredCompanyJobs(example, { io, now: () => T0 })).toMatchObject({ state: "listed", source: { provider: "schema" }, jobs: [{ title: "Site Reliability Engineer" }] });
  });
  it("does not read a detected SmartRecruiters board and still answers honestly", async () => {
    const { io, calls } = world({ "https://example.com/careers": `<a href="https://jobs.smartrecruiters.com/Example/1">Jobs</a>` });
    expect((await lookupDiscoveredCompanyJobs(example, { io, now: () => T0 })).state).toBe("none");
    expect(calls.some(url => url.includes("smartrecruiters"))).toBe(false);
  });
});
