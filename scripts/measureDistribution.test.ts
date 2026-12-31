// MEASURE-distribution-channels-markets (D-1252): the owner's measurement rule names
// distribution, channels and markets as domains to measure, and says a domain with no
// measurement is recorded as unmeasured, never described as fine. These tests pin the
// read-only script's config, metric shape, stated-zero rule, unmeasured rule and redaction.
import { describe, expect, it } from "vitest";
import { SITEMAP_JOB_CHILD_PATHS as SHARED_JOB_CHILD_PATHS } from "../shared/sitemapChildren";
import {
  COMPARABLES,
  DEFAULT_BASE_URL,
  MARKETS,
  METRIC_DOMAINS,
  SEARCH_ENGINES,
  SITEMAP_JOB_CHILD_PATHS,
  countSitemapLocs,
  makeMetric,
  measureDistribution,
  parseArgs,
  redact,
  renderMarkdown,
} from "./measureDistribution.mjs";

const DATE = "2026-12-25";
const BASE = "https://skipwait.me";

type Reply = { status?: number; body: string; json?: unknown };
const reply = (body: string, json?: unknown, status = 200): Reply => ({ status, body, json });

function mockFetch(routes: Record<string, Reply>) {
  const calls: string[] = [];
  const fetchImpl = async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    const route = routes[url];
    if (!route) return { ok: false, status: 404, text: async () => "", json: async () => ({}) };
    const status = route.status ?? 200;
    return {
      ok: status >= 200 && status < 300,
      status,
      text: async () => route.body,
      json: async () => route.json ?? JSON.parse(route.body),
    };
  };
  return { fetchImpl, calls };
}

const sitemapIndex = (children: string[]) => `<sitemapindex>${children.map(loc => `<sitemap><loc>${loc}</loc></sitemap>`).join("")}</sitemapindex>`;
const urlset = (count: number) => `<urlset>${Array.from({ length: count }, (_, n) => `<url><loc>${BASE}/p/${n}</loc></url>`).join("")}</urlset>`;
const jobsPayload = (total: number) => ({ jobs: [], total, facets: { locations: {}, workModes: {}, levels: {}, functions: {}, posted: {} }, nextOffset: null });
const companiesPayload = (count: number) => ({ companies: Array.from({ length: count }, (_, n) => ({ slug: `c-${n}`, name: `C ${n}`, initials: "C", industry: "", location: "", functions: [], blurb: "", domains: [`c${n}.example`] })) });

function baseRoutes(overrides: Record<string, Reply> = {}) {
  const routes: Record<string, Reply> = {
    [`${BASE}/sitemap.xml`]: reply(sitemapIndex([`${BASE}/sitemap-pages.xml`, `${BASE}/sitemap-jobs.xml`])),
    [`${BASE}/sitemap-pages.xml`]: reply(urlset(3)),
    [`${BASE}/sitemap-jobs.xml`]: reply(urlset(5)),
    [`${BASE}/api/companies`]: reply(JSON.stringify(companiesPayload(2))),
    [`${BASE}/api/jobs/results`]: reply(JSON.stringify(jobsPayload(100))),
    [`${BASE}/api/jobs/results?location=India`]: reply(JSON.stringify(jobsPayload(40))),
    [`${BASE}/api/jobs/results?location=United%20States`]: reply(JSON.stringify(jobsPayload(60))),
    ...overrides,
  };
  return routes;
}

const metricsOf = (report: { metrics: Array<{ metric: string }> }) => new Map(report.metrics.map(m => [m.metric, m]));

describe("measureDistribution config", () => {
  it("names the public base, the search engines, the markets and the three domains", () => {
    expect(DEFAULT_BASE_URL).toBe("https://skipwait.me");
    expect(SEARCH_ENGINES).toEqual(expect.arrayContaining(["google", "bing"]));
    expect(MARKETS).toEqual(expect.arrayContaining(["India", "United States"]));
    expect(METRIC_DOMAINS).toEqual(["distribution", "channels", "markets"]);
  });

  it("names the comparables with the figure's source: top three by traffic and top three by quality", () => {
    expect(COMPARABLES.traffic).toHaveLength(3);
    expect(COMPARABLES.quality).toHaveLength(3);
    for (const comparable of [...COMPARABLES.traffic, ...COMPARABLES.quality]) {
      expect(comparable.name).toBeTruthy();
      expect(comparable.source).toMatch(/https?:\/\//);
    }
  });
});

describe("metric shape and the stated-zero rule", () => {
  const base = { domain: "distribution", metric: "sitemap pages", ourValue: 3, comparableValue: null, source: `${BASE}/sitemap-pages.xml`, date: DATE, sample: "sitemap XML, 3 <loc> entries" };

  it("carries domain, metric, our value, comparable value, source, date, sample and status", () => {
    expect(makeMetric(base)).toEqual({ ...base, status: "measured" });
  });

  it("states a zero as zero, never as missing or fine", () => {
    const zero = makeMetric({ ...base, ourValue: 0, metric: "signups from a quiet channel" });
    expect(zero.ourValue).toBe(0);
    expect(zero.status).toBe("zero");
    expect(zero.missingInput).toBeUndefined();
  });

  it("rejects an unknown domain, a negative value and a missing source, date or sample", () => {
    expect(() => makeMetric({ ...base, domain: "other" })).toThrow(/domain/i);
    expect(() => makeMetric({ ...base, ourValue: -1 })).toThrow(/non-negative/i);
    expect(() => makeMetric({ ...base, source: "" })).toThrow(/source/i);
    expect(() => makeMetric({ ...base, date: "25 Dec 2026" })).toThrow(/date/i);
    expect(() => makeMetric({ ...base, sample: "" })).toThrow(/sample/i);
  });
});

describe("the unmeasured rule", () => {
  const base = { domain: "channels", metric: "signups by channel", ourValue: null, comparableValue: null, source: "GET /api/admin/signup-attribution", date: DATE, sample: "not sampled" };

  it("records an unmeasured domain with the missing input named", () => {
    const metric = makeMetric({ ...base, missingInput: "admin signup-attribution read requires an admin session" });
    expect(metric.ourValue).toBeNull();
    expect(metric.status).toBe("unmeasured");
    expect(metric.missingInput).toBe("admin signup-attribution read requires an admin session");
  });

  it("refuses an unmeasured metric that does not name the missing input", () => {
    expect(() => makeMetric(base)).toThrow(/missing input/i);
    expect(() => makeMetric({ ...base, missingInput: "  " })).toThrow(/missing input/i);
  });
});

describe("redaction", () => {
  it("strips tokens, emails and bearer credentials from any text", () => {
    expect(redact(`see https://skipwait.me/x?token=abc123&email=person@example.org`)).not.toContain("abc123");
    expect(redact(`see https://skipwait.me/x?token=abc123&email=person@example.org`)).not.toContain("person@example.org");
    expect(redact("Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.secret")).not.toContain("eyJhbGciOiJIUzI1NiJ9.secret");
    expect(redact("ghp_abcdefghijklmnopqrstuvwxyz0123456789")).not.toContain("ghp_abcdefghijklmnopqrstuvwxyz0123456789");
  });

  it("redacts a source or sample that carries a secret before it reaches the report", async () => {
    const routes = baseRoutes({
      [`${BASE}/api/companies`]: reply(JSON.stringify(companiesPayload(2))),
    });
    const { fetchImpl } = mockFetch(routes);
    const report = await measureDistribution({ baseUrl: BASE, date: DATE, fetchImpl, markets: ["India"], engines: ["google"], adminRead: { total: 1, channels: [{ label: "direct", signups: 1 }] } });
    const text = JSON.stringify(report);
    expect(text).not.toMatch(/Bearer\s+[A-Za-z0-9._~+/=-]+/);
    expect(text).not.toMatch(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);
  });
});

describe("measureDistribution reads public endpoints only", () => {
  it("counts the sitemaps, the directory and the jobs catalog, and states each source, date and sample", async () => {
    const { fetchImpl, calls } = mockFetch(baseRoutes());
    const report = await measureDistribution({ baseUrl: BASE, date: DATE, fetchImpl, markets: ["India", "United States"], engines: ["google"] });
    const metrics = metricsOf(report);

    expect(metrics.get("sitemap pages")).toMatchObject({ domain: "distribution", ourValue: 3, status: "measured", date: DATE, source: `${BASE}/sitemap-pages.xml` });
    expect(metrics.get("sitemap jobs")).toMatchObject({ domain: "distribution", ourValue: 5, status: "measured", date: DATE, source: `${BASE}/sitemap-jobs.xml` });
    expect(metrics.get("directory companies listed")).toMatchObject({ domain: "distribution", ourValue: 2, status: "measured", date: DATE, source: `${BASE}/api/companies` });
    expect(metrics.get("jobs in public catalog")).toMatchObject({ domain: "distribution", ourValue: 100, status: "measured", date: DATE, source: `${BASE}/api/jobs/results` });
    expect(metrics.get("jobs covered in India")).toMatchObject({ domain: "markets", ourValue: 40, status: "measured", date: DATE });
    expect(metrics.get("jobs covered in United States")).toMatchObject({ domain: "markets", ourValue: 60, status: "measured", date: DATE });

    for (const metric of report.metrics) {
      expect(metric.source).toBeTruthy();
      expect(metric.date).toBe(DATE);
      expect(metric.sample).toBeTruthy();
    }
    // Read-only: only public GETs, never an admin or write path.
    expect(calls.every(url => new URL(url).origin === BASE)).toBe(true);
    expect(calls.some(url => url.includes("/api/admin/"))).toBe(false);
  });

  it("JOBS-sitemap-latency: counts every job child named by the index, not only child 0", async () => {
    expect(SITEMAP_JOB_CHILD_PATHS).toEqual(SHARED_JOB_CHILD_PATHS);
    const routes = baseRoutes({
      [`${BASE}/sitemap.xml`]: reply(sitemapIndex([`${BASE}/sitemap-pages.xml`, ...SITEMAP_JOB_CHILD_PATHS.map(path => `${BASE}${path}`)])),
      [`${BASE}/sitemap-jobs-2.xml`]: reply(urlset(7)),
    });
    const { fetchImpl } = mockFetch(routes);
    const report = await measureDistribution({ baseUrl: BASE, date: DATE, fetchImpl, markets: ["India"], engines: [] });
    const jobs = metricsOf(report).get("sitemap jobs");
    expect(jobs).toMatchObject({ domain: "distribution", ourValue: 12, status: "measured", date: DATE });
    expect(jobs?.sample).toContain("2 job children");
  });

  it("states a zero market as zero", async () => {
    const routes = baseRoutes({ [`${BASE}/api/jobs/results?location=India`]: reply(JSON.stringify(jobsPayload(0))) });
    const { fetchImpl } = mockFetch(routes);
    const report = await measureDistribution({ baseUrl: BASE, date: DATE, fetchImpl, markets: ["India"], engines: [] });
    expect(metricsOf(report).get("jobs covered in India")).toMatchObject({ ourValue: 0, status: "zero" });
  });

  it("records indexed pages per search engine as unmeasured with the missing input named when no index counts are supplied", async () => {
    const { fetchImpl } = mockFetch(baseRoutes());
    const report = await measureDistribution({ baseUrl: BASE, date: DATE, fetchImpl, markets: ["India"], engines: ["google", "bing"] });
    const metrics = metricsOf(report);
    for (const engine of ["google", "bing"]) {
      const metric = metrics.get(`indexed pages on ${engine}`);
      expect(metric).toMatchObject({ domain: "distribution", ourValue: null, status: "unmeasured" });
      expect(metric?.missingInput).toMatch(/index count/i);
    }
  });

  it("records indexed pages as measured when index counts are supplied", async () => {
    const { fetchImpl } = mockFetch(baseRoutes());
    const report = await measureDistribution({ baseUrl: BASE, date: DATE, fetchImpl, markets: ["India"], engines: ["google"], indexCounts: { google: 12 } });
    expect(metricsOf(report).get("indexed pages on google")).toMatchObject({ ourValue: 12, status: "measured" });
  });

  it("records channels as unmeasured with the missing input named when no admin read is supplied", async () => {
    const { fetchImpl } = mockFetch(baseRoutes());
    const report = await measureDistribution({ baseUrl: BASE, date: DATE, fetchImpl, markets: ["India"], engines: [] });
    const metric = metricsOf(report).get("signups by channel");
    expect(metric).toMatchObject({ domain: "channels", ourValue: null, status: "unmeasured" });
    expect(metric?.missingInput).toMatch(/admin/i);
  });

  it("splits signups by channel from the admin read when supplied, keeping an unattributed bucket", async () => {
    const { fetchImpl } = mockFetch(baseRoutes());
    const adminRead = { total: 7, channels: [{ label: "direct", signups: 4 }, { label: "none", signups: 3 }] };
    const report = await measureDistribution({ baseUrl: BASE, date: DATE, fetchImpl, markets: ["India"], engines: [], adminRead });
    const metrics = metricsOf(report);
    expect(metrics.get("signups from direct")).toMatchObject({ domain: "channels", ourValue: 4, status: "measured" });
    expect(metrics.get("signups from none")).toMatchObject({ domain: "channels", ourValue: 3, status: "measured" });
    expect(metrics.get("signups from none")?.sample).toMatch(/unattributed/i);
  });

  it("records per-market signups and verified referrers as unmeasured unless the admin read carries them", async () => {
    const { fetchImpl } = mockFetch(baseRoutes());
    const without = await measureDistribution({ baseUrl: BASE, date: DATE, fetchImpl, markets: ["India"], engines: [] });
    expect(metricsOf(without).get("signups in India")).toMatchObject({ domain: "markets", ourValue: null, status: "unmeasured" });
    expect(metricsOf(without).get("verified referrers in India")).toMatchObject({ domain: "markets", ourValue: null, status: "unmeasured" });

    const adminRead = { total: 7, channels: [], markets: [{ market: "India", signups: 5, verifiedReferrers: 2 }] };
    const withRead = await measureDistribution({ baseUrl: BASE, date: DATE, fetchImpl, markets: ["India"], engines: [], adminRead });
    expect(metricsOf(withRead).get("signups in India")).toMatchObject({ ourValue: 5, status: "measured" });
    expect(metricsOf(withRead).get("verified referrers in India")).toMatchObject({ ourValue: 2, status: "measured" });
  });

  it("records a failed public read as unmeasured with the failure named, never as zero", async () => {
    const routes = baseRoutes({ [`${BASE}/api/companies`]: reply("", {}, 503) });
    const { fetchImpl } = mockFetch(routes);
    const report = await measureDistribution({ baseUrl: BASE, date: DATE, fetchImpl, markets: ["India"], engines: [] });
    const metric = metricsOf(report).get("directory companies listed");
    expect(metric).toMatchObject({ ourValue: null, status: "unmeasured" });
    expect(metric?.missingInput).toMatch(/503/);
  });
});

describe("CLI arguments and markdown rendering", () => {
  it("parses the base, date, input files and output mode", () => {
    expect(parseArgs(["--base=https://example.test", "--date=2026-12-25", "--index-counts=/tmp/i.json", "--admin-read=/tmp/a.json", "--markdown"])).toEqual({
      baseUrl: "https://example.test", date: "2026-12-25", indexCountsPath: "/tmp/i.json", adminReadPath: "/tmp/a.json", markdown: true,
    });
    expect(parseArgs([])).toMatchObject({ baseUrl: DEFAULT_BASE_URL, markdown: false });
  });

  it("renders the six fields per claim and names unmeasured domains with their missing input", async () => {
    const { fetchImpl } = mockFetch(baseRoutes());
    const report = await measureDistribution({ baseUrl: BASE, date: DATE, fetchImpl, markets: ["India"], engines: ["google"] });
    const markdown = renderMarkdown(report);
    expect(markdown).toContain("| Domain | Metric | Our value | Comparable | Source | Date | Sample |");
    expect(markdown).toContain("| distribution | sitemap pages | 3 |");
    expect(markdown).toContain("| channels | signups by channel | unmeasured |");
    expect(markdown).toMatch(/unmeasured.*admin/i);
  });

  it("counts sitemap <loc> entries", () => {
    expect(countSitemapLocs(urlset(4))).toBe(4);
    expect(countSitemapLocs("<urlset></urlset>")).toBe(0);
  });
});
