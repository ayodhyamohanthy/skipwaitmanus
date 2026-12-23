import { describe, expect, it } from "vitest";
import { catalogJobSchema } from "../../shared/jobCatalog";
import {
  LEVER_API_HOST,
  LEVER_EU_API_HOST,
  LEVER_CRAWL_DELAY_MS,
  fetchLeverJobBoard,
  parseLeverJobs,
  resetLeverCrawlDelay,
  waitLeverCrawlDelay,
} from "./lever";
import {
  statusAfterSuccessfulFetch,
  syncOneSource,
  type CatalogSourceRow,
  type CatalogSyncStore,
} from "./sync";

describe("lever source fetch (D-174-job-sources-more)", () => {
  it.each([LEVER_API_HOST, LEVER_EU_API_HOST])("keeps validators on %s board JSON only and propagates 200 / 304", async host => {
    const etag = 'W/"lever-v1"';
    const urls: string[] = [];
    let changed = true;
    const fetchImpl: NonNullable<NonNullable<Parameters<typeof fetchLeverJobBoard>[1]>["fetchImpl"]> = async (url, options) => {
      urls.push(String(url));
      expect(options?.headers).toMatchObject({ "if-none-match": etag });
      const response = changed ? new Response("[]", { headers: { etag } }) : new Response(null, { status: 304 });
      changed = false;
      return response;
    };
    const source = { provider: "lever", boardToken: "acme", etag };
    expect(await fetchLeverJobBoard(source, { fetchImpl, host, skipCrawlDelay: true })).toMatchObject({ ok: true, notModified: false, etag, jobs: [] });
    expect(await fetchLeverJobBoard(source, { fetchImpl, host, skipCrawlDelay: true })).toEqual({ ok: true, notModified: true, etag, bytes: 0 });
    expect(urls).toEqual(Array(2).fill(`https://${host}/v0/postings/acme?mode=json`));
  });

  it("allows Lever API hosts (api.lever.co and api.eu.lever.co)", () => {
    expect(LEVER_API_HOST).toBe("api.lever.co");
    expect(LEVER_EU_API_HOST).toBe("api.eu.lever.co");
  });

  it("the EU host works", async () => {
    const sample = [
      {
        id: "eu-job-1",
        text: "EU Software Engineer",
        hostedUrl: "https://jobs.eu.lever.co/company/eu-job-1",
        createdAt: 1700000000000,
        categories: { location: "Berlin, Germany", department: "Engineering" },
      },
    ];
    let requestedUrl = "";
    const result = await fetchLeverJobBoard(
      { provider: "lever", boardToken: "eutest" },
      {
        host: LEVER_EU_API_HOST,
        fetchImpl: async (url) => {
          requestedUrl = String(url);
          return new Response(JSON.stringify(sample), { status: 200 });
        },
        skipCrawlDelay: true,
      }
    );
    expect(result.ok).toBe(true);
    expect(requestedUrl).toContain("https://api.eu.lever.co/v0/postings/eutest?mode=json");
    if (result.ok && !result.notModified) {
      expect(result.jobs).toHaveLength(1);
      expect(result.jobs[0].externalId).toBe("eu-job-1");
    }
  });

  it("a non-allowlisted host is refused", async () => {
    const result = await fetchLeverJobBoard(
      { provider: "lever", boardToken: "palantir" },
      { host: "evil.com", skipCrawlDelay: true }
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("refused_host");
  });

  it("refuses an invalid boardToken before fetching", async () => {
    const result = await fetchLeverJobBoard(
      { provider: "lever", boardToken: "evil.com/x" },
      { skipCrawlDelay: true }
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("invalid_input");
  });

  it("[] from Lever stays unverified", async () => {
    // 1. Fetching an unknown or empty Lever board returns ok: true with empty jobs []
    const result = await fetchLeverJobBoard(
      { provider: "lever", boardToken: "unknown-site" },
      { fetchImpl: async () => new Response("[]", { status: 200 }), skipCrawlDelay: true }
    );
    expect(result.ok).toBe(true);
    if (result.ok && !result.notModified) expect(result.jobs).toHaveLength(0);

    // 2. An unverified source that returns [] stays unverified in statusAfterSuccessfulFetch
    const row: CatalogSourceRow = {
      id: 99,
      companyId: 10,
      provider: "lever",
      boardToken: "unknown-site",
      status: "unverified",
    };
    const store: CatalogSyncStore = {
      async loadSources() { return [row]; },
      async applyFetch(_expected, publication) {
        row.status = statusAfterSuccessfulFetch(row.status);
        return { applied: true, closed: 0, count: publication.notModified ? row.lastCount ?? 0 : publication.jobs.length };
      },
      async markFetchFailed() {},
    };
    const outcome = await syncOneSource(row, store, new Date(), (async () => new Response("[]", { status: 200 })) as never);
    expect(outcome.ok).toBe(true);
    expect(outcome.count).toBe(0);
    expect(row.status).toBe("unverified");
  });

  it("respects Lever's Crawl-delay (1000ms)", async () => {
    resetLeverCrawlDelay();
    expect(LEVER_CRAWL_DELAY_MS).toBe(1000);
    const sleeps: number[] = [];
    const fakeSleep = async (ms: number) => { sleeps.push(ms); };
    let clock = 10000;
    // First request
    await waitLeverCrawlDelay(clock, fakeSleep);
    // 200ms later (too fast for 1000ms crawl delay)
    clock += 200;
    await waitLeverCrawlDelay(clock, fakeSleep);
    expect(sleeps).toHaveLength(1);
    expect(sleeps[0]).toBe(800);
  });

  it("a response over the 25 MB cap is over_cap", async () => {
    const big = new Response(new Uint8Array(25 * 1024 * 1024 + 1), { status: 200 });
    const result = await fetchLeverJobBoard(
      { provider: "lever", boardToken: "palantir" },
      { fetchImpl: async () => big, skipCrawlDelay: true }
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("over_cap");
  });

  it("a payload failing the Zod contract is invalid_payload", async () => {
    const result = await fetchLeverJobBoard(
      { provider: "lever", boardToken: "palantir" },
      { fetchImpl: async () => new Response(JSON.stringify([{ id: 123 }]), { status: 200 }), skipCrawlDelay: true }
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("invalid_payload");
  });
});

describe("lever job payload parsing (fixtures from real Lever boards)", () => {
  it("keeps placeholder-only locations unknown while preserving explicit workplace types", () => {
    for (const location of ["N/A", " na ", "tBd", "none", "-"]) {
      const base = { id: "unknown-location", text: "Engineer", hostedUrl: "https://example.com/jobs/1", categories: { location, allLocations: ["TBD"] } };
      const jobs = parseLeverJobs([base, { ...base, workplaceType: "onsite" }, { ...base, workplaceType: "remote" }]);
      expect(jobs[0].locations).toEqual([]);
      expect(jobs[0].workMode).toBe("unknown");
      expect(jobs[1].locations).toEqual([]);
      expect(jobs[1].workMode).toBe("onsite");
      expect(jobs[2].locations).toEqual(["Remote"]);
      expect(jobs[2].workMode).toBe("remote");
    }
  });

  it("normalizes a Lever posting fixture and extracts clean snippet and locations", () => {
    const payload = [
      {
        id: "lever-123",
        text: "Deployment Strategist",
        hostedUrl: "https://jobs.lever.co/palantir/lever-123",
        applyUrl: "https://jobs.lever.co/palantir/lever-123/apply",
        createdAt: 1729000000000,
        categories: {
          location: "New York, NY",
          department: "Deployment",
          commitment: "Full-time",
          allLocations: ["New York, NY", "London, UK"],
        },
        workplaceType: "hybrid",
        descriptionPlain: "Palantir is growing. Deploy mission-critical solutions.",
      },
    ];
    const jobs = parseLeverJobs(payload);
    expect(jobs).toHaveLength(1);
    expect(jobs[0].externalId).toBe("lever-123");
    expect(jobs[0].title).toBe("Deployment Strategist");
    expect(jobs[0].locations).toEqual(["New York", "London, UK"]);
    expect(jobs[0].workMode).toBe("hybrid");
    expect(jobs[0].department).toBe("Deployment");
    // Issue #3054 (D-562): the title opens the hosted posting page with the full description, not the /apply form.
    expect(jobs[0].applyUrl).toBe("https://jobs.lever.co/palantir/lever-123");
    expect(jobs[0].snippet).toBe("Palantir is growing. Deploy mission-critical solutions.");
    expect(jobs[0].publishedAt).toBe(new Date(1729000000000).toISOString());
    // JOBS-search-scale: the posting's own commitment fills employment type; stored-only columns are not part
    // of the strict API contract shape checked here.
    expect(jobs[0].employmentType).toBe("full_time");
    const { employmentType: _employmentType, salaryMin: _salaryMin, salaryMax: _salaryMax, salaryCurrency: _salaryCurrency, salaryPeriod: _salaryPeriod, ...apiFields } = jobs[0];
    expect(
      catalogJobSchema.safeParse({
        ...apiFields,
        id: 1,
        companyId: 2,
        sourceId: 3,
        jobFunction: "Operations",
        level: 5,
      }).success
    ).toBe(true);
  });
});

describe("structured employment type and salary (JOBS-search-scale, section 4.4)", () => {
  const base = { id: "l-1", text: "Software Engineer", hostedUrl: "https://jobs.lever.co/acme/l-1", categories: { commitment: "Full-time", location: "Bengaluru" } };
  it("fills employment type and posted salary from the posting's own fields", () => {
    const [job] = parseLeverJobs([{ ...base, salaryRange: { min: 90000, max: 120000, currency: "USD", interval: "per-year-salary" } }]);
    expect(job).toMatchObject({ employmentType: "full_time", salaryMin: 90000, salaryMax: 120000, salaryCurrency: "USD", salaryPeriod: "year" });
  });
  it("leaves an unstated salary or unrecognised commitment null", () => {
    const [job] = parseLeverJobs([{ ...base, categories: { commitment: "Volunteer", location: "Bengaluru" } }]);
    expect(job).not.toHaveProperty("employmentType");
    expect(job).not.toHaveProperty("salaryMin");
  });
});

describe("Lever second route: the public board page (D-609)", () => {
  const page = `<html><body>
    <div class="posting" data-qa-posting-id="lever-1">
      <div class="posting-apply" data-qa="btn-apply"><a href="https://jobs.lever.co/acme/lever-1">Apply</a></div>
      <a class="posting-title" href="https://jobs.lever.co/acme/lever-1"><h5 data-qa="posting-name">Engineer</h5>
      <div class="posting-categories"><span class="small-category-label workplaceTypes">Hybrid&nbsp;—&nbsp;</span><span class="small-category-label commitment">Full-time</span><span class="small-category-label location">London, UK</span></div></a>
    </div>
    <div class="posting" data-qa-posting-id="lever-2">
      <a class="posting-title" href="https://jobs.lever.co/acme/lever-2"><h5 data-qa="posting-name">Designer</h5>
      <div class="posting-categories"><span class="small-category-label workplaceTypes">On-site&nbsp;—&nbsp;</span><span class="small-category-label commitment">Contract</span><span class="small-category-label location">Berlin</span></div></a>
    </div>
  </body></html>`;
  it("reads the public board page postings when the postings API fails", async () => {
    const calls: string[] = [];
    const result = await fetchLeverJobBoard({ provider: "lever", boardToken: "acme" }, { skipCrawlDelay: true, fetchImpl: async url => {
      const parsed = new URL(String(url));
      calls.push(parsed.href);
      if (parsed.hostname === "api.lever.co") return new Response("api down", { status: 503 });
      if (parsed.pathname === "/robots.txt") return new Response("User-agent: *\nAllow: /\n");
      if (parsed.hostname === "jobs.lever.co" && parsed.pathname === "/acme") return new Response(page);
      return new Response("missing", { status: 404 });
    } });
    expect(result).toMatchObject({
      ok: true, notModified: false, etag: null,
      jobs: [
        { externalId: "lever-1", title: "Engineer", locations: ["London, UK"], workMode: "hybrid", employmentType: "full_time",
          applyUrl: "https://jobs.lever.co/acme/lever-1" },
        { externalId: "lever-2", title: "Designer", locations: ["Berlin"], workMode: "onsite",
          applyUrl: "https://jobs.lever.co/acme/lever-2" },
      ],
    });
    expect(calls.some(url => url.startsWith("https://jobs.lever.co/acme"))).toBe(true);
  });

  it("fails instead of using an empty or unreadable board page", async () => {
    const result = await fetchLeverJobBoard({ provider: "lever", boardToken: "acme" }, { skipCrawlDelay: true, fetchImpl: async url => {
      const parsed = new URL(String(url));
      if (parsed.hostname === "api.lever.co") return new Response("api down", { status: 503 });
      if (parsed.pathname === "/robots.txt") return new Response("User-agent: *\nAllow: /\n");
      return new Response("<html><body>Loading jobs...</body></html>");
    } });
    expect(result).toMatchObject({ ok: false, reason: "http_error", status: 503 });
  });
});
