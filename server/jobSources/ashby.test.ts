import { describe, expect, it } from "vitest";
import { catalogJobSchema } from "../../shared/jobCatalog";
import {
  ASHBY_API_HOST,
  fetchAshbyJobBoard,
  parseAshbyJobs,
} from "./ashby";

describe("ashby source fetch (D-174-job-sources-more)", () => {
  it("keeps validators on the Ashby board JSON only and propagates 200 / 304", async () => {
    const etag = '"ashby-v1"';
    const urls: string[] = [];
    let changed = true;
    const fetchImpl: NonNullable<NonNullable<Parameters<typeof fetchAshbyJobBoard>[1]>["fetchImpl"]> = async (url, options) => {
      urls.push(String(url));
      expect(options?.headers).toMatchObject({ "if-none-match": etag });
      const response = changed ? new Response('{"jobs":[]}', { headers: { etag } }) : new Response(null, { status: 304 });
      changed = false;
      return response;
    };
    const source = { provider: "ashby", boardToken: "acme", etag };
    expect(await fetchAshbyJobBoard(source, { fetchImpl })).toMatchObject({ ok: true, notModified: false, etag, jobs: [] });
    expect(await fetchAshbyJobBoard(source, { fetchImpl })).toEqual({ ok: true, notModified: true, etag, bytes: 0 });
    expect(urls).toEqual(Array(2).fill("https://api.ashbyhq.com/posting-api/job-board/acme"));
  });

  it("allows exactly the Ashby board API host", () => {
    expect(ASHBY_API_HOST).toBe("api.ashbyhq.com");
  });

  it("refuses any other host before a request is made", async () => {
    const result = await fetchAshbyJobBoard({ provider: "ashby", boardToken: "evil.com/x" });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("invalid_input");
  });

  it("refuses a host override that is not allowlisted", async () => {
    const result = await fetchAshbyJobBoard(
      { provider: "ashby", boardToken: "openai" },
      { host: "evil.com" }
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("refused_host");
  });

  it("a 404 board is not_ok and never reads as 0 jobs", async () => {
    const result = await fetchAshbyJobBoard(
      { provider: "ashby", boardToken: "no-such-board-zzz" },
      { fetchImpl: async () => new Response("not found", { status: 404 }) }
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("http_error");
      expect((result as { jobs?: unknown[] }).jobs).toBeUndefined();
    }
  });

  it("a response over the 25 MB cap is over_cap", async () => {
    const big = new Response(new Uint8Array(25 * 1024 * 1024 + 1), { status: 200 });
    const result = await fetchAshbyJobBoard(
      { provider: "ashby", boardToken: "openai" },
      { fetchImpl: async () => big }
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("over_cap");
  });

  it("a payload failing the Zod contract is invalid_payload", async () => {
    const result = await fetchAshbyJobBoard(
      { provider: "ashby", boardToken: "openai" },
      { fetchImpl: async () => new Response(JSON.stringify({ jobs: [{ id: 123 }] }), { status: 200 }) }
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("invalid_payload");
  });
});

describe("ashby job payload parsing (fixtures from real Ashby boards)", () => {
  it("excludes explicitly unlisted jobs while keeping public and legacy listing flags", () => {
    const base = { title: "Engineer", jobUrl: "https://jobs.ashbyhq.com/acme/engineer" };
    const jobs = parseAshbyJobs({ jobs: [
      { ...base, id: "public", isListed: true },
      { ...base, id: "unlisted", isListed: false },
      { ...base, id: "missing-flag" },
      { ...base, id: "null-flag", isListed: null },
    ] });
    expect(jobs.map(job => job.externalId)).toEqual(["public", "missing-flag", "null-flag"]);
    for (const job of jobs) expect(job).not.toHaveProperty("isListed");
  });

  // SEO-remote-jobposting (owner, 26 Dec 2026): aleph's board states the country in address.postalAddress while the
  // location reads "Remote". The reader dropped the country, the stored row held only "Remote", and a posting that
  // resolves to no country emitted no JobPosting block at all. The country here is the board's own, never assembled.
  it("keeps the board's stated country for a remote posting instead of collapsing it to Remote", () => {
    const base = {
      id: "remote-us", title: "Engineer", jobUrl: "https://example.com/jobs/1", applyUrl: "https://example.com/jobs/1/apply",
      location: "Remote", workplaceType: "Remote",
      address: { postalAddress: { addressCountry: "United States" } },
    };
    const [kept] = parseAshbyJobs({ jobs: [base] });
    expect(kept.locations).toEqual(["United States"]);
    // The board's own string stays traceable.
    expect(kept.rawLocation).toBe("Remote");
    expect(kept.workMode).toBe("remote");
  });

  it("still stores Remote for a remote posting whose board states no country", () => {
    const [bare] = parseAshbyJobs({ jobs: [{
      id: "remote-none", title: "Engineer", jobUrl: "https://example.com/jobs/2", applyUrl: "https://example.com/jobs/2/apply",
      location: "Remote", workplaceType: "Remote",
    }] });
    expect(bare.locations).toEqual(["Remote"]);
    expect(bare.rawLocation).toBe("Remote");
  });

  it("keeps the board's stated state next to its country for a remote posting", () => {
    const [kept] = parseAshbyJobs({ jobs: [{
      id: "remote-ca", title: "Engineer", jobUrl: "https://example.com/jobs/3", applyUrl: "https://example.com/jobs/3/apply",
      location: "Remote", workplaceType: "Remote",
      address: { postalAddress: { addressCountry: "Canada", addressRegion: "Ontario" } },
    }] });
    expect(kept.locations).toEqual(["Ontario, Canada"]);
    expect(kept.rawLocation).toBe("Remote");
  });

  it("keeps placeholder-only locations unknown while preserving explicit workplace types", () => {
    for (const location of ["N/A", " na ", "tBd", "none", "-"]) {
      const base = { id: "unknown-location", title: "Engineer", jobUrl: "https://example.com/jobs/1", location, secondaryLocations: [{ location: "TBD" }] };
      const jobs = parseAshbyJobs({ jobs: [base, { ...base, workplaceType: "Hybrid" }, { ...base, isRemote: true }] });
      expect(jobs[0].locations).toEqual([]);
      expect(jobs[0].workMode).toBe("unknown");
      expect(jobs[1].locations).toEqual([]);
      expect(jobs[1].workMode).toBe("hybrid");
      expect(jobs[2].locations).toEqual(["Remote"]);
      expect(jobs[2].workMode).toBe("remote");
    }
  });

  it("normalizes an Ashby board response shape and extracts clean snippet and locations", () => {
    const payload = {
      jobs: [
        {
          id: "febe5d7f-25c9-4d77-a184-0f99e748fe7f",
          title: "Senior Commercial Account Executive",
          department: "GTM",
          team: "Account Executive",
          employmentType: "FullTime",
          location: "United States",
          secondaryLocations: [
            { location: "San Francisco, CA" },
            { location: "Bangalore" },
          ],
          publishedAt: "2026-10-29T16:56:07.691+00:00",
          isListed: true,
          isRemote: true,
          workplaceType: "Remote",
          jobUrl: "https://jobs.ashbyhq.com/1password/febe5d7f-25c9-4d77-a184-0f99e748fe7f",
          applyUrl: "https://jobs.ashbyhq.com/1password/febe5d7f-25c9-4d77-a184-0f99e748fe7f/application",
          descriptionPlain: "1Password is growing. Build things with us.",
          descriptionHtml: "<p>1Password is growing. Build things with us.</p>",
        },
      ],
    };
    const jobs = parseAshbyJobs(payload);
    expect(jobs).toHaveLength(1);
    expect(jobs[0].externalId).toBe("febe5d7f-25c9-4d77-a184-0f99e748fe7f");
    expect(jobs[0].title).toBe("Senior Commercial Account Executive");
    expect(jobs[0].locations).toEqual(["United States", "San Francisco", "Bengaluru"]);
    expect(jobs[0].workMode).toBe("remote");
    expect(jobs[0].department).toBe("GTM");
    // Issue #3054 (D-562): the title opens the posting page with the full description, not the application form.
    expect(jobs[0].applyUrl).toBe("https://jobs.ashbyhq.com/1password/febe5d7f-25c9-4d77-a184-0f99e748fe7f");
    expect(jobs[0].snippet).toBe("1Password is growing. Build things with us.");
    expect(jobs[0].publishedAt).toBe("2026-10-29T16:56:07.691Z");
    // JOBS-search-scale: readers fill employment type from the posting's structured field; the strict API
    // contract shape is checked without the stored-only catalog columns.
    expect(jobs[0].employmentType).toBe("full_time");
    const { employmentType: _employmentType, salaryMin: _salaryMin, salaryMax: _salaryMax, salaryCurrency: _salaryCurrency, salaryPeriod: _salaryPeriod, ...apiFields } = jobs[0];
    expect(
      catalogJobSchema.safeParse({
        ...apiFields,
        id: 1,
        companyId: 19,
        sourceId: 5,
        jobFunction: "Sales",
        level: 5,
      }).success
    ).toBe(true);
  });

  it("handles Hybrid workplaceType and strips HTML when descriptionPlain is missing", () => {
    const payload = {
      jobs: [
        {
          id: "ashby-2",
          title: "Engineering Manager",
          location: "London, UK",
          workplaceType: "Hybrid",
          jobUrl: "https://jobs.ashbyhq.com/openai/ashby-2",
          descriptionHtml: "<p>Lead <b>teams</b> at scale.</p>",
        },
      ],
    };
    const jobs = parseAshbyJobs(payload);
    expect(jobs).toHaveLength(1);
    expect(jobs[0].workMode).toBe("hybrid");
    expect(jobs[0].locations).toEqual(["London, UK"]);
    expect(jobs[0].snippet).toBe("Lead teams at scale.");
    expect(jobs[0].applyUrl).toBe("https://jobs.ashbyhq.com/openai/ashby-2");
  });

  it("falls back to the application form only when Ashby gives no posting page (issue #3054)", () => {
    const [formOnly] = parseAshbyJobs({ jobs: [{
      id: "form-only", title: "Engineer", jobUrl: null,
      applyUrl: "https://jobs.ashbyhq.com/openai/form-only/application",
    }] });
    expect(formOnly.applyUrl).toBe("https://jobs.ashbyhq.com/openai/form-only/application");
  });

  it("handles null fields returned by real Ashby boards (OpenAI, Snowflake)", () => {
    const payload = {
      jobs: [
        {
          id: "openai-job-1",
          title: "Research Scientist",
          department: null,
          team: null,
          location: "San Francisco, CA",
          secondaryLocations: null,
          isRemote: null,
          workplaceType: "Onsite",
          isListed: null,
          jobUrl: "https://jobs.ashbyhq.com/openai/openai-job-1",
          applyUrl: null,
          publishedAt: null,
          descriptionPlain: null,
          descriptionHtml: "<p>Work on frontiers.</p>",
        },
      ],
    };
    const jobs = parseAshbyJobs(payload);
    expect(jobs).toHaveLength(1);
    expect(jobs[0].title).toBe("Research Scientist");
    expect(jobs[0].workMode).toBe("onsite");
    expect(jobs[0].locations).toEqual(["San Francisco"]);
    expect(jobs[0].applyUrl).toBe("https://jobs.ashbyhq.com/openai/openai-job-1");
    expect(jobs[0].snippet).toBe("Work on frontiers.");
    expect(jobs[0].publishedAt).toBeNull();
  });
});

describe("structured employment type and salary (JOBS-search-scale, section 4.4)", () => {
  const base = { id: "salary-1", title: "Software Engineer", location: "Bengaluru", employmentType: "FullTime", jobUrl: "https://jobs.ashbyhq.com/acme/salary-1" };
  it("fills employment type and posted salary from the board's own structured fields", () => {
    const [job] = parseAshbyJobs({ jobs: [{ ...base, compensation: { compensationTiers: [{ components: [{ compensationType: "Salary", interval: "YEAR", currencyCode: "USD", minValue: 120000, maxValue: 180000 }] }] } }] });
    expect(job).toMatchObject({ employmentType: "full_time", salaryMin: 120000, salaryMax: 180000, salaryCurrency: "USD", salaryPeriod: "year" });
  });
  it("leaves absent or non-salary compensation null instead of guessing", () => {
    const [equityOnly] = parseAshbyJobs({ jobs: [{ ...base, id: "equity", compensation: { compensationTiers: [{ components: [{ compensationType: "Equity", interval: "YEAR", currencyCode: "USD", minValue: 1, maxValue: 2 }] }] } }] });
    expect(equityOnly).not.toHaveProperty("salaryMin");
    const [bare] = parseAshbyJobs({ jobs: [{ id: "bare", title: "Designer", jobUrl: "https://jobs.ashbyhq.com/acme/bare" }] });
    expect(bare).not.toHaveProperty("employmentType");
    expect(bare).not.toHaveProperty("salaryMin");
    const [unknownType] = parseAshbyJobs({ jobs: [{ ...base, id: "seasonal", employmentType: "Seasonal" }] });
    expect(unknownType).not.toHaveProperty("employmentType");
  });
});

describe("Ashby second route: the public board page (D-609)", () => {
  const page = `<html><script>window.__appData = ${JSON.stringify({
    organization: { name: "Acme", publicWebsite: "https://acme.com", hostedJobsPageSlug: "acme" },
    jobBoard: { teams: [{ id: "team-1", name: "Engineering" }], jobPostings: [
      { id: "ashby-1", title: "Engineer", teamId: "team-1", locationName: "Remote in the US", workplaceType: "Remote",
        employmentType: "FullTime", secondaryLocations: [{ locationName: "Canada" }] },
      { id: "ashby-2", title: "Designer", teamId: "team-1", locationName: "London, UK", workplaceType: "Hybrid",
        employmentType: "FullTime", secondaryLocations: [] },
    ] },
  })};</script></html>`;
  it("reads the public board page data when the posting API fails", async () => {
    const calls: string[] = [];
    const result = await fetchAshbyJobBoard({ provider: "ashby", boardToken: "acme" }, { fetchImpl: async url => {
      const parsed = new URL(String(url));
      calls.push(parsed.href);
      if (parsed.hostname === "api.ashbyhq.com") return new Response("api down", { status: 503 });
      if (parsed.pathname === "/robots.txt") return new Response("User-agent: *\nAllow: /\n");
      if (parsed.hostname === "jobs.ashbyhq.com" && parsed.pathname === "/acme") return new Response(page);
      return new Response("missing", { status: 404 });
    } });
    expect(result).toMatchObject({
      ok: true, notModified: false, etag: null,
      jobs: [
        { externalId: "ashby-1", title: "Engineer", locations: ["US", "Canada"], workMode: "remote", department: "Engineering",
          employmentType: "full_time", applyUrl: "https://jobs.ashbyhq.com/acme/ashby-1" },
        { externalId: "ashby-2", title: "Designer", locations: ["London, UK"], workMode: "hybrid", department: "Engineering",
          applyUrl: "https://jobs.ashbyhq.com/acme/ashby-2" },
      ],
    });
    expect(calls.some(url => url.startsWith("https://jobs.ashbyhq.com/acme"))).toBe(true);
  });

  it("fails instead of using a page with no job list", async () => {
    const result = await fetchAshbyJobBoard({ provider: "ashby", boardToken: "acme" }, { fetchImpl: async url => {
      const parsed = new URL(String(url));
      if (parsed.hostname === "api.ashbyhq.com") return new Response("api down", { status: 503 });
      if (parsed.pathname === "/robots.txt") return new Response("User-agent: *\nAllow: /\n");
      return new Response("<html><body>Loading jobs...</body></html>");
    } });
    expect(result).toMatchObject({ ok: false, reason: "http_error", status: 503 });
  });
});
