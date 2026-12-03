import { describe, expect, it } from "vitest";
import { catalogJobSchema } from "../../shared/jobCatalog";
import {
  GREENHOUSE_API_HOST,
  fetchJobBoard,
  parseGreenhouseJobs,
  parseGreenhouseLocation,
} from "./greenhouse";

describe("greenhouse source fetch (D-174-job-catalog)", () => {
  it("allows exactly the Greenhouse board API host", () => {
    expect(GREENHOUSE_API_HOST).toBe("boards-api.greenhouse.io");
  });

  it("refuses any other host before a request is made", async () => {
    const result = await fetchJobBoard({ provider: "greenhouse", boardToken: "evil.com/x" });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("invalid_input");
  });

  it("a 404 board is not_ok and never reads as 0 jobs", async () => {
    const result = await fetchJobBoard(
      { provider: "greenhouse", boardToken: "no-such-board-zzz" },
      { fetchImpl: async () => new Response("not found", { status: 404 }) }
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("http_error");
      expect((result as { jobs?: unknown[] }).jobs).toBeUndefined();
    }
  });

  it("a response over the 25 MB cap is over_cap, never a truncated list", async () => {
    const big = new Response(new Uint8Array(25 * 1024 * 1024 + 1), { status: 200 });
    const result = await fetchJobBoard(
      { provider: "greenhouse", boardToken: "stripe" },
      { fetchImpl: async () => big }
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("over_cap");
  });

  it("a declared content-length over the cap is rejected before reading", async () => {
    const res = new Response("{}", { status: 200, headers: { "content-length": String(26 * 1024 * 1024) } });
    const result = await fetchJobBoard(
      { provider: "greenhouse", boardToken: "stripe" },
      { fetchImpl: async () => res }
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("over_cap");
  });

  it("a redirect is not followed", async () => {
    const result = await fetchJobBoard(
      { provider: "greenhouse", boardToken: "stripe" },
      { fetchImpl: async () => new Response(null, { status: 302, headers: { location: "https://evil.example/x" } }) }
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("redirect_refused");
  });

  it("a payload failing the Zod contract is invalid, never a partial list", async () => {
    const result = await fetchJobBoard(
      { provider: "greenhouse", boardToken: "stripe" },
      { fetchImpl: async () => new Response(JSON.stringify({ jobs: [{ id: "not-a-number" }] }), { status: 200 }) }
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("invalid_payload");
  });
});

describe("greenhouse location parser (fixtures from real board strings)", () => {
  it("splits multi-city strings", () => {
    expect(parseGreenhouseLocation("San Francisco / New York")).toEqual({
      locations: ["San Francisco", "New York"],
      workMode: "onsite",
    });
    expect(parseGreenhouseLocation("Berlin; Munich")).toEqual({
      locations: ["Berlin", "Munich"],
      workMode: "onsite",
    });
  });

  it("detects Remote and Hybrid", () => {
    expect(parseGreenhouseLocation("Remote - US")).toEqual({ locations: ["US"], workMode: "remote" });
    expect(parseGreenhouseLocation("London (Hybrid)")).toEqual({ locations: ["London"], workMode: "hybrid" });
    expect(parseGreenhouseLocation("Remote")).toEqual({ locations: ["Remote"], workMode: "remote" });
  });

  it.each([
    ["Chicago or Remote", ["Chicago"]],
    ["New York, NY or Remote", ["New York, NY"]],
    ["Dublin or Germany (Berlin or Remote)", ["Dublin", "Germany (Berlin)"]],
    ["South San Francisco, New York City, or Remote ", ["South San Francisco", "New York"]],
    ["Seattle and Remote", ["Seattle"]],
    ["New York City, Toronto, Chicago, EMEA, or Remote", ["New York", "Toronto", "Chicago", "EMEA"]],
    ["Remote, US", ["US"]],
    ["Chicago or Remote or Seattle", ["Chicago", "Seattle"]],
    ["Remote or Chicago", ["Chicago"]],
    ["Portland, OR; Remote", ["Portland, OR"]],
    ["Trinidad and Tobago; Remote", ["Trinidad and Tobago"]],
  ])("keeps whole places around work-mode alternatives: %s", (raw, locations) => {
    expect(parseGreenhouseLocation(raw)).toEqual({ locations, workMode: "remote" });
  });

  // BUG-1930 (#1930) live re-check, Dec 3: Stripe's board still produced "in the US",
  // "LOCATION" and blank list entries as Location filter options.
  it.each([
    ["Remote in the US", ["US"]],
    ["Remote in US", ["US"]],
    ["Remote in Canada", ["Canada"]],
    ["Toronto Canada, San Francisco, Remote in US, Remote in Canada", ["Toronto Canada", "San Francisco", "US", "Canada"]],
    ["San Francisco, New York, Seattle, Chicago, Remote, Toronto", ["San Francisco", "New York", "Seattle", "Chicago", "Toronto"]],
    ["San Francisco, New York, Seattle, Chicago, Atlanta, Remote in the US", ["San Francisco", "New York", "Seattle", "Chicago", "Atlanta", "US"]],
  ])("keeps only whole places after 'Remote in': %s", (raw, locations) => {
    const parsed = parseGreenhouseLocation(raw);
    expect(parsed).toEqual({ locations, workMode: "remote" });
    for (const place of parsed.locations) expect(place).not.toMatch(/^(?:in|the)\s|,\s*,|^\s|\s$/i);
  });

  it("splits a city-state list into whole city-state places", () => {
    expect(parseGreenhouseLocation("New York, NY, San Francisco, CA")).toEqual({
      locations: ["New York, NY", "San Francisco, CA"], workMode: "onsite",
    });
    expect(parseGreenhouseLocation("New York, New York, United States")).toEqual({
      locations: ["New York, New York, United States"], workMode: "onsite",
    });
  });

  it("preserves hybrid precedence and grouped places", () => {
    expect(parseGreenhouseLocation("Germany (Berlin or Hybrid); Remote")).toEqual({
      locations: ["Germany (Berlin)"], workMode: "hybrid",
    });
  });

  it("aliases known names", () => {
    expect(parseGreenhouseLocation("Bangalore")).toEqual({ locations: ["Bengaluru"], workMode: "onsite" });
    expect(parseGreenhouseLocation("NYC")).toEqual({ locations: ["New York"], workMode: "onsite" });
  });

  it.each(["N/A", "n/a", "NA", "tBd", "NONE", "-", "LOCATION", "Location"])("treats %s as an unknown location", (raw) => {
    expect(parseGreenhouseLocation(` ${raw} `)).toEqual({ locations: [], workMode: "unknown" });
  });

  it("empty or missing location is unknown, never invented", () => {
    expect(parseGreenhouseLocation("")).toEqual({ locations: [], workMode: "unknown" });
    expect(parseGreenhouseLocation(null)).toEqual({ locations: [], workMode: "unknown" });
  });
});

describe("greenhouse job payload parsing", () => {
  it("does not reintroduce placeholders from the offices fallback", () => {
    const jobs = parseGreenhouseJobs({
      jobs: [
        { id: 1, title: "Engineer", absolute_url: "https://example.com/jobs/1", location: { name: "N/A" }, offices: [{ name: "TBD" }] },
        { id: 2, title: "Engineer", absolute_url: "https://example.com/jobs/2", location: { name: "Hybrid" }, offices: [{ name: "N/A" }, { name: "Bangalore" }] },
      ],
    });
    expect(jobs[0].locations).toEqual([]);
    expect(jobs[0].workMode).toBe("unknown");
    expect(jobs[1].locations).toEqual(["Bengaluru"]);
    expect(jobs[1].workMode).toBe("hybrid");
  });

  it("normalizes a real board response shape and strips HTML from content", () => {
    const payload = {
      jobs: [
        {
          id: 123,
          title: "Software Engineer, Payments",
          location: { name: "Bangalore" },
          absolute_url: "https://boards.greenhouse.io/stripe/jobs/123",
          content: "<p>Build <b>payments</b>.</p>",
          updated_at: "2026-10-20T10:00:00.000Z",
          departments: [{ name: "Engineering" }],
        },
      ],
    };
    const jobs = parseGreenhouseJobs(payload);
    expect(jobs).toHaveLength(1);
    expect(jobs[0].externalId).toBe("123");
    expect(jobs[0].title).toBe("Software Engineer, Payments");
    expect(jobs[0].locations).toEqual(["Bengaluru"]);
    expect(jobs[0].snippet).toBe("Build payments.");
    expect(jobs[0].applyUrl).toBe("https://boards.greenhouse.io/stripe/jobs/123");
    expect(jobs[0].department).toBe("Engineering");
  });
});

describe("greenhouse real-board hardening (PR #650 review findings)", () => {
  it("normalizes an offset updated_at to the Z-only shared contract", () => {
    const [job] = parseGreenhouseJobs({
      jobs: [{ id: 9, title: "Software Engineer", absolute_url: "https://boards.greenhouse.io/stripe/jobs/9", updated_at: "2026-10-22T09:17:09-04:00", location: { name: "Seattle" }, content: "" }],
    });
    expect(job.publishedAt).toBe("2026-10-22T13:17:09.000Z");
    expect(catalogJobSchema.safeParse({ ...job, id: 1, companyId: 1, sourceId: 1, jobFunction: null, level: 5 }).success).toBe(true);
  });

  it("splits comma-joined multi-city labels", () => {
    expect(parseGreenhouseLocation("Seattle, San Francisco, New York City")).toEqual({
      locations: ["Seattle", "San Francisco", "New York"],
      workMode: "onsite",
    });
  });

  it("keeps a single-comma city-country label whole", () => {
    expect(parseGreenhouseLocation("London, UK")).toEqual({ locations: ["London, UK"], workMode: "onsite" });
  });

  it("drops the 'from the' qualifier after Remote", () => {
    expect(parseGreenhouseLocation("Remote from the US")).toEqual({ locations: ["US"], workMode: "remote" });
  });

  it("uses office cities when the location label is only a work-mode word", () => {
    const [job] = parseGreenhouseJobs({
      jobs: [{ id: 10, title: "Software Engineer", absolute_url: "https://boards.greenhouse.io/cloudflare/jobs/10", location: { name: "Hybrid" }, offices: [{ name: "Austin" }, { name: "London" }], content: "" }],
    });
    expect(job.workMode).toBe("hybrid");
    expect(job.locations).toEqual(["Austin", "London"]);
  });
});

describe("city-state labels (PR #650 re-review regression)", () => {
  it("honors semicolons between city-state labels", () => {
    expect(parseGreenhouseLocation("New York, NY; Pittsburgh, PA")).toEqual({
      locations: ["New York, NY", "Pittsburgh, PA"],
      workMode: "onsite",
    });
    expect(parseGreenhouseLocation("San Francisco, CA; Chicago, IL; Seattle, WA; New York, NY")).toEqual({
      locations: ["San Francisco, CA", "Chicago, IL", "Seattle, WA", "New York, NY"],
      workMode: "onsite",
    });
    expect(parseGreenhouseLocation("Los Angeles, CA; San Francisco, CA")).toEqual({
      locations: ["Los Angeles, CA", "San Francisco, CA"],
      workMode: "onsite",
    });
  });

  it("keeps a hierarchical city-region-country label whole", () => {
    expect(parseGreenhouseLocation("Los Angeles, California, United States")).toEqual({
      locations: ["Los Angeles, California, United States"],
      workMode: "onsite",
    });
  });

  it("still splits a true comma-joined multi-city label", () => {
    expect(parseGreenhouseLocation("Seattle, San Francisco, New York City")).toEqual({
      locations: ["Seattle", "San Francisco", "New York"],
      workMode: "onsite",
    });
    expect(parseGreenhouseLocation("London, UK")).toEqual({ locations: ["London, UK"], workMode: "onsite" });
  });

  // Live on skipwait.me (Nov 25): ?content=true is entity-encoded HTML; the snippet must be plain text.
  it("turns entity-encoded description HTML into a plain-text snippet", () => {
    const jobs = parseGreenhouseJobs({ jobs: [{ id: 9, title: "Renewals Specialist", absolute_url: "https://boards.greenhouse.io/stripe/jobs/9", location: { name: "Dublin" }, content: "&lt;h2&gt;&lt;strong&gt;Who we are&lt;/strong&gt;&lt;/h2&gt; &lt;p&gt;Stripe is a financial infrastructure platform.&lt;/p&gt;", updated_at: "2026-11-25T00:00:00.000Z", departments: [] }] });
    expect(jobs[0].snippet).toBe("Who we are Stripe is a financial infrastructure platform.");
    expect(jobs[0].snippet).not.toMatch(/[<>]/);
  });
});
