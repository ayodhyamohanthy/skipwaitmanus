// SEARCH-careers-site-detect (D-431, D-432): the careers-site check end to end on fixture sites, its
// cache and refresh, and the worldwide jobs lookup reading a board the official page proves. No network.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BoardIo } from "./discoveredJobBoards";
import {
  CAREERS_SITE_HOST_BACKOFF_MS,
  CAREERS_SITE_MAX_CONCURRENT,
  CAREERS_SITE_SCHEMA_REFRESH_AFTER_MS,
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

type Reply = string | object | { fail: "network_error" } | { status: number } | { redirect: string };
function world(pages: Record<string, Reply>) {
  const calls: string[] = [];
  const answer = (url: string) => {
    calls.push(url);
    const hit = pages[url];
    if (hit === undefined) return { ok: false as const, reason: "http_error" as const, status: 404 };
    if (typeof hit === "object" && "fail" in hit) return { ok: false as const, reason: "network_error" as const };
    if (typeof hit === "object" && "redirect" in hit) return { ok: false as const, reason: "redirect_refused" as const, status: 301, location: hit.redirect };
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
    expect(calls.some(url => new URL(url).hostname === "notexample.io")).toBe(false);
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
  it("answers none, not degraded, when the careers page redirects to another domain, and never reads the target (D-834)", async () => {
    const { io, calls } = world({
      "https://example.com/": `<a href="/careers">Careers</a>`,
      "https://example.com/careers": { redirect: "https://www.eternal.com/careers" },
    });
    const site = await detectCareersSite(example, { io, now: () => T0 });
    expect(site).toMatchObject({ state: "none", careersUrl: null, board: null, checkedAt: T0 });
    expect(calls.some(url => new URL(url).hostname === "www.eternal.com")).toBe(false);
  });
  it("still follows a same-site redirect and finds the careers page (D-834)", async () => {
    const { io } = world({
      "https://example.com/": `<a href="/careers">Careers</a>`,
      "https://example.com/careers": { redirect: "https://example.com/careers/" },
      "https://example.com/careers/": `<a href="https://jobs.lever.co/example-hq/1">Engineer</a>`,
    });
    expect(await detectCareersSite(example, { io, now: () => T0 })).toMatchObject({
      state: "found", careersUrl: "https://example.com/careers/", board: { provider: "lever", slug: "example-hq", readable: true },
    });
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
      "https://example.com/careers": `<h1>Careers</h1><a href="/careers/jobs/7-engineer">Engineer</a><a href="/careers?page=2">Next</a>`,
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
    const { io: live } = world({ "https://example.com/careers": "<title>Join us</title>" });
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
    const { io, calls } = world({ "https://example.com/careers": "<h1>Careers</h1>", "https://other.com/careers": "<h1>Careers</h1>" });
    await careersSiteFor(example, { io, now: () => T0 });
    await careersSiteFor({ name: "Other", domain: "other.com" }, { io, now: () => T0 - CAREERS_SITE_KEEP_VIEWED_MS });
    const later = T0 + CAREERS_SITE_REFRESH_AFTER_MS;
    calls.length = 0;
    expect(await createCareersSiteRefresh({ io, enabled: () => true })({ nowMs: later, windowKey: "2026-12-04T04:00Z" })).toEqual({ processed: 1, failed: 0 });
    expect(calls.every(url => /(^|\.)example\.com$/.test(new URL(url).hostname))).toBe(true);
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
    expect(await lookupDiscoveredCompanyJobs(example, { io, now: () => T0, careersSite: true })).toMatchObject({
      state: "listed", total: 1, source: { provider: "greenhouse", boardUrl: "https://job-boards.greenhouse.io/exhiring" }, jobs: [{ title: "Platform Engineer" }],
    });
  });
  it("never shows that same board when no official page links it", async () => {
    const { io } = world({ "https://boards-api.greenhouse.io/v1/boards/exhiring": ghBoard, "https://boards-api.greenhouse.io/v1/boards/exhiring/jobs": ghJobs });
    expect((await lookupDiscoveredCompanyJobs(example, { io, now: () => T0, careersSite: true })).state).toBe("none");
  });
  it("lists the JobPosting jobs from the company's own job pages", async () => {
    const { io } = world({
      "https://example.com/careers": "<h1>Careers</h1>",
      "https://example.com/sitemap.xml": `<urlset><url><loc>https://example.com/careers/jobs/55-site-reliability-engineer</loc></url></urlset>`,
      "https://example.com/careers/jobs/55-site-reliability-engineer": ld(posting("Site Reliability Engineer")),
    });
    expect(await lookupDiscoveredCompanyJobs(example, { io, now: () => T0, careersSite: true })).toMatchObject({ state: "listed", source: { provider: "schema" }, jobs: [{ title: "Site Reliability Engineer" }] });
  });
  it("does not read a detected SmartRecruiters board and still answers honestly", async () => {
    const { io, calls } = world({ "https://example.com/careers": `<a href="https://jobs.smartrecruiters.com/Example/1">Jobs</a>` });
    expect((await lookupDiscoveredCompanyJobs(example, { io, now: () => T0, careersSite: true })).state).toBe("none");
    expect(calls.some(url => url.includes("smartrecruiters"))).toBe(false);
  });
  it("settles the lookup on none when the company's own robots.txt refuses our crawler (D-500)", async () => {
    const { io, calls } = world({
      "https://example.com/robots.txt": { status: 403 },
      "https://www.example.com/robots.txt": { status: 403 },
    });
    expect(await detectCareersSite(example, { io, now: () => T0 })).toMatchObject({ state: "none", careersUrl: null });
    expect(await lookupDiscoveredCompanyJobs(example, { io, now: () => T0, careersSite: true })).toMatchObject({ state: "none", source: null, jobs: [], total: 0 });
    expect(calls).not.toContain("https://example.com/");
  });
});

describe("SEARCH-careers-refusal-none (D-991): a careers site that refuses our crawler with 403 settles none, not degraded", () => {
  it("settles none when the robots.txt-listed sitemap answers 403 (Meta) and the lookup answers none", async () => {
    const { io } = world({
      "https://example.com/": "<h1>Home</h1>",
      "https://example.com/robots.txt": "User-agent: *\nAllow: /\nSitemap: https://example.com/sitemap.xml",
      "https://example.com/sitemap.xml": { status: 403 },
    });
    expect(await detectCareersSite(example, { io, now: () => T0 })).toMatchObject({ state: "none", careersUrl: null, board: null });
    resetCareersSiteCache();
    expect(await lookupDiscoveredCompanyJobs(example, { io, now: () => T0, careersSite: true })).toMatchObject({ state: "none", source: null, jobs: [], total: 0 });
  });

  it("settles none when the homepage's careers link answers 403 (Uber)", async () => {
    const { io } = world({
      "https://example.com/": `<a href="/careers">Careers</a>`,
      "https://example.com/careers": { status: 403 },
    });
    expect(await detectCareersSite(example, { io, now: () => T0 })).toMatchObject({ state: "none", careersUrl: null, board: null });
  });

  it.each([
    ["500", { status: 500 }],
    ["429", { status: 429 }],
    ["network_error", { fail: "network_error" as const }],
  ] as const)("keeps the check degraded when the homepage answers %s", async (_label, reply) => {
    const { io } = world({ "https://example.com/": reply });
    expect(await detectCareersSite(example, { io, now: () => T0 })).toMatchObject({ state: "degraded", careersUrl: null, board: null });
  });
});

describe("the switch (CAREERS_SITE_ENABLED, off until SEARCH-careers-site-release)", () => {
  it("leaves the worldwide jobs lookup unchanged while off: no homepage, sitemap or job-page read", async () => {
    const { io, calls } = world({
      "https://example.com/": `<a href="/careers">Careers</a>`,
      "https://example.com/careers": `<script src="https://boards.greenhouse.io/embed/job_board/js?for=exhiring"></script>`,
      "https://boards-api.greenhouse.io/v1/boards/exhiring": { name: "Hiring at EX" },
      "https://boards-api.greenhouse.io/v1/boards/exhiring/jobs": { jobs: [] },
    });
    expect((await lookupDiscoveredCompanyJobs(example, { io, now: () => T0, careersSite: false })).state).toBe("none");
    expect(calls).not.toContain("https://example.com/");
    expect(calls).not.toContain("https://example.com/sitemap.xml");
    expect(calls.some(url => url.includes("exhiring"))).toBe(false);
    expect(cachedCareersSite(example, T0)).toBeNull();
  });
  it("runs no refresh while off", async () => {
    const { io, calls } = world({ "https://example.com/careers": "<h1>Careers</h1>" });
    await careersSiteFor(example, { io, now: () => T0 });
    calls.length = 0;
    expect(await createCareersSiteRefresh({ io, enabled: () => false })({ nowMs: T0 + CAREERS_SITE_KEEP_VIEWED_MS / 7, windowKey: "w" })).toEqual({ processed: 0, failed: 0, skipped: "flag_off" });
    expect(calls).toEqual([]);
  });
});

describe("D-452 sources: free, permitted and never around a block", () => {
  const unread = [
    ["SmartRecruiters", "https://jobs.smartrecruiters.com/Example/1-engineer"],
    ["BambooHR", "https://example.bamboohr.com/careers/12"],
    ["Rippling", "https://ats.rippling.com/example/jobs/abc"],
    ["Workday", "https://example.wd5.myworkdayjobs.com/External/job/Pune/Engineer_R1"],
    ["iCIMS", "https://careers-example.icims.com/jobs/1/engineer/job"],
    ["JazzHR", "https://example.applytojob.com/apply/abc/Engineer"],
    ["Breezy", "https://example.breezy.hr/p/abc-engineer"],
  ] as const;
  it.each(unread)("links but never requests a %s board the careers page names", async (_provider, link) => {
    const { io, calls } = world({ "https://example.com/careers": `<h1>Careers</h1><a href="${link}">Engineer</a>` });
    expect((await lookupDiscoveredCompanyJobs(example, { io, now: () => T0, careersSite: true })).state).toBe("none");
    const host = new URL(link).hostname;
    // Not the linked board, and not the BambooHR or Rippling board the slug guesses name either (their terms forbid reading).
    const never = new Set([host, "example.bamboohr.com", "ats.rippling.com"]);
    expect(calls.filter(url => never.has(new URL(url).hostname))).toEqual([]);
    expect(cachedCareersSite(example, T0)).toMatchObject({ careersUrl: "https://example.com/careers", board: { readable: false } });
  });
  it("reads no job page robots.txt disallows, and lists no partial set", async () => {
    const { io, calls } = world({
      "https://example.com/robots.txt": "User-agent: *\nDisallow: /careers/jobs/",
      "https://example.com/careers": "<h1>Careers</h1>",
      "https://example.com/sitemap.xml": `<urlset><url><loc>https://example.com/careers/jobs/7-engineer</loc></url></urlset>`,
      "https://example.com/careers/jobs/7-engineer": ld(posting("Engineer")),
    });
    expect(await detectCareersSite(example, { io })).toMatchObject({ state: "found", careersUrl: "https://example.com/careers", schemaJobs: null });
    expect(calls).not.toContain("https://example.com/careers/jobs/7-engineer");
  });
  it.each([429, 403])("leaves a host that answers %i alone for an hour, then asks again", async status => {
    const { io, calls } = world({ "https://example.com/": { status } });
    await detectCareersSite(example, { io, now: () => T0 });
    expect(calls).toContain("https://example.com/");
    const onExample = () => calls.filter(url => new URL(url).hostname === "example.com");
    calls.length = 0;
    await detectCareersSite(example, { io, now: () => T0 + 60_000 });
    expect(onExample()).toEqual([]);
    await detectCareersSite(example, { io, now: () => T0 + CAREERS_SITE_HOST_BACKOFF_MS + 1 });
    expect(onExample()).toContain("https://example.com/");
  });
  it("links no guessed path that is a soft not-found page, but trusts the page the homepage links", async () => {
    const soft = world({ "https://example.com/": "<title>Example</title>", "https://example.com/careers": "<title>Example</title><h1>Page not found</h1>" });
    expect(await detectCareersSite(example, { io: soft.io })).toMatchObject({ state: "none", careersUrl: null });
    const linked = world({ "https://example.com/": `<a href="/about/team-up">Careers</a>`, "https://example.com/about/team-up": "<p>Hello</p>" });
    expect(await detectCareersSite(example, { io: linked.io })).toMatchObject({ state: "found", careersUrl: "https://example.com/about/team-up" });
  });
});

describe("JobPosting freshness (D-452 (8))", () => {
  const site = {
    "https://example.com/careers": "<h1>Careers</h1>",
    "https://example.com/sitemap.xml": `<urlset><url><loc>https://example.com/careers/jobs/55-site-reliability-engineer</loc></url></urlset>`,
    "https://example.com/careers/jobs/55-site-reliability-engineer": ld(posting("Site Reliability Engineer")),
  };
  it("dates a JobPosting list by when its pages were read, never by the later view", async () => {
    const { io } = world(site);
    await careersSiteFor(example, { io, now: () => T0 });
    const later = T0 + 30 * 60_000;
    expect(await lookupDiscoveredCompanyJobs(example, { io, now: () => later, careersSite: true })).toMatchObject({ state: "listed", source: { provider: "schema" }, checkedAt: new Date(T0).toISOString() });
  });
  it("re-reads a JobPosting list hourly and a plain careers page only before it ages out", async () => {
    const { io } = world({ ...site, "https://other.com/careers": "<h1>Careers</h1>" });
    await careersSiteFor(example, { io, now: () => T0 });
    await careersSiteFor({ name: "Other", domain: "other.com" }, { io, now: () => T0 });
    const hourLater = T0 + CAREERS_SITE_SCHEMA_REFRESH_AFTER_MS;
    expect(await createCareersSiteRefresh({ io, enabled: () => true })({ nowMs: hourLater, windowKey: "w" })).toEqual({ processed: 1, failed: 0 });
    expect(cachedCareersSite(example, hourLater)?.checkedAt).toBe(hourLater);
    expect(cachedCareersSite({ name: "Other", domain: "other.com" }, hourLater)?.checkedAt).toBe(T0);
  });
});

describe("JOBS-careers-probe-terms-refusal (D-1211, D-1224): a host whose terms forbid automated reading is never read", () => {
  const wholeSite = (host: string): Record<string, Reply> => ({
    [`https://${host}/robots.txt`]: "User-agent: *\nAllow: /",
    [`https://${host}/`]: `<a href="/careers">Careers</a>`,
    [`https://www.${host}/`]: `<a href="/careers">Careers</a>`,
    [`https://${host}/careers`]: `<a href="https://jobs.lever.co/${host.split(".")[0]}/1">Engineer</a>`,
    [`https://${host}/sitemap.xml`]: `<urlset><url><loc>https://${host}/careers</loc></url></urlset>`,
  });
  it.each([
    ["HCLTech", "hcltech.com", "hcltech.com is not read (its own terms forbid it"],
    ["HCLTech", "www.hcltech.com", "hcltech.com is not read (its own terms forbid it"],
    ["Wipro", "wipro.com", "wipro.com is not read (its own terms forbid it"],
    ["Wipro", "careers.wipro.com", "wipro.com is not read (its own terms forbid it"],
    ["SAP", "jobs.sap.com", "jobs.sap.com is not read (its pages challenge our client"],
    // Ambiguous is its own sentence: we do not read it, and we do not claim the terms forbid it.
    ["Adobe", "careers.adobe.com", "careers.adobe.com is not read (its terms do not clearly permit automated reading, so we do not read it"],
    ["Cisco", "careers.cisco.com", "careers.cisco.com is not read (its terms do not clearly permit automated reading, so we do not read it"],
    ["Mastercard", "careers.mastercard.com", "careers.mastercard.com is not read (its terms do not clearly permit automated reading, so we do not read it"],
  ])("%s at %s: not one request, robots.txt included, and none with the refusal named", async (name, domain, refusal) => {
    const { io, calls } = world(wholeSite(domain));
    const site = await detectCareersSite({ name, domain }, { io, now: () => T0 });
    expect(calls).toEqual([]);
    expect(site).toMatchObject({ state: "none", careersUrl: null, board: null, schemaJobs: null, checkedAt: T0 });
    expect(site.detail).toContain(refusal);
    expect(site.detail).toContain("D-1211");
  });

  it("never follows a link, a same-site redirect or a sitemap entry from a permitted site to a refused host", async () => {
    const { io, calls } = world({
      "https://sap.com/": `<a href="https://jobs.sap.com/search/">Careers</a>`,
      "https://sap.com/careers": { redirect: "https://jobs.sap.com/" },
      "https://sap.com/robots.txt": "User-agent: *\nAllow: /\nSitemap: https://sap.com/sitemap.xml",
      "https://sap.com/sitemap.xml": `<urlset><url><loc>https://jobs.sap.com/careers</loc></url><url><loc>https://jobs.sap.com/job/1</loc></url></urlset>`,
      "https://jobs.sap.com/robots.txt": "User-agent: *\nAllow: /",
      "https://jobs.sap.com/search/": `<a href="https://jobs.lever.co/sap/1">Engineer</a>`,
      "https://jobs.sap.com/": `<a href="https://jobs.lever.co/sap/1">Engineer</a>`,
      "https://jobs.sap.com/careers": `<a href="https://jobs.lever.co/sap/1">Engineer</a>`,
    });
    const site = await detectCareersSite({ name: "SAP", domain: "sap.com" }, { io, now: () => T0 });
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.filter(url => new URL(url).hostname.endsWith("jobs.sap.com"))).toEqual([]);
    expect(site).toMatchObject({ state: "none", careersUrl: null, board: null, schemaJobs: null });
    expect(site.detail).toContain("jobs.sap.com is not read (its pages challenge our client");
  });

  it("still reads a site whose name only ends in a refused name (no suffix-of-label match)", async () => {
    const { io, calls } = world({ "https://notwipro.com/": `<a href="/careers">Careers</a>`, "https://notwipro.com/careers": `<a href="https://jobs.lever.co/notwipro/1">Engineer</a>` });
    const site = await detectCareersSite({ name: "Notwipro", domain: "notwipro.com" }, { io, now: () => T0 });
    expect(calls).toContain("https://notwipro.com/");
    expect(site).toMatchObject({ state: "found", careersUrl: "https://notwipro.com/careers", board: { provider: "lever", slug: "notwipro" } });
  });

  it("caches a refusal as none, never as a found site, and a second view and the refresh read nothing", async () => {
    const { io, calls } = world(wholeSite("wipro.com"));
    const wipro = { name: "Wipro", domain: "wipro.com" };
    expect(await careersSiteFor(wipro, { io, now: () => T0 })).toMatchObject({ state: "none", careersUrl: null });
    expect(await careersSiteFor(wipro, { io, now: () => T0 + 60_000 })).toMatchObject({ state: "none", careersUrl: null });
    expect(cachedCareersSite(wipro, T0 + 60_000)).toMatchObject({ state: "none", careersUrl: null, board: null });
    await createCareersSiteRefresh({ io, enabled: () => true })({ nowMs: T0 + CAREERS_SITE_REFRESH_AFTER_MS + 1, windowKey: "2026-12-04T04:00Z" });
    expect(calls).toEqual([]);
  });
});
