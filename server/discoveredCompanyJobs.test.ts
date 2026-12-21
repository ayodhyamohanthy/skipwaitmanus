import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DISCOVERED_JOBS_MAX, DISCOVERED_JOBS_PAGE_SIZE, DISCOVERED_JOBS_RATE_LIMIT, discoveredJobsResponseSchema } from "../shared/discoveredJobs";
import type { DiscoveredJob } from "../shared/discoveredJobs";
import { ashbyPageEvidence, leverPageEvidence, type BoardIo } from "./discoveredJobBoards";
import {
  boardBelongsTo,
  boardTargets,
  boardTokens,
  DISCOVERED_JOBS_CACHE_TTL_MS,
  DISCOVERED_JOBS_CACHE_VERSION,
  lookupDiscoveredCompanyJobs,
  registrableDomain,
  resetDiscoveredJobsCache,
  sameCompanyName,
  type HeldBoard,
} from "./discoveredCompanyJobs";
import { facetsOf, matchesFilters, pageOf } from "./discoveredJobsPage";
import { registerDiscoveredJobsRoutes } from "./discoveredJobsRoutes";
import { createGazetteer, gazetteerSchema } from "./gazetteer";
import { fetchGuardedText } from "./jobSources/fetch";
import { createJobPlaceResolver, type JobPlaceResolver } from "./jobPlaces";
import { captureServerError } from "./sentry";

vi.mock("./sentry", () => ({ captureServerError: vi.fn() }));

const zalando = { name: "Zalando", domain: "zalando.de" };
const T0 = Date.parse("2026-11-30T12:00:00.000Z");

type Reply = { json?: unknown; text?: string; status?: number; fail?: "network_error" | "over_cap" };
/** A fake board world: URL -> reply; anything unlisted is a 404 like a missing board. */
function fakeIo(world: Record<string, Reply>) {
  const calls: string[] = [];
  const reply = (url: string) => {
    calls.push(url);
    const hit = world[url];
    if (!hit) return { ok: false as const, reason: "http_error" as const, status: 404 };
    if (hit.fail) return { ok: false as const, reason: hit.fail };
    if (hit.status && hit.status >= 400) return { ok: false as const, reason: "http_error" as const, status: hit.status };
    return hit;
  };
  const io: BoardIo = {
    json: async url => { const r = reply(url); return "json" in r ? { ok: true, payload: r.json, bytes: 1 } : r.ok === false ? r : { ok: false, reason: "invalid_json" }; },
    text: async url => { const r = reply(url); return "text" in r && typeof r.text === "string" ? { ok: true, text: r.text, bytes: 1 } : r.ok === false ? r : { ok: false, reason: "network_error" }; },
    leverPace: vi.fn(async () => undefined),
  };
  return { io, calls };
}
const ghJob = (id: number, title: string, url: string, updated = "2026-11-20T10:00:00Z") => ({ id, title, absolute_url: url, location: { name: "Berlin" }, updated_at: updated });
const leverPosting = (id: string, text: string, created = Date.parse("2026-11-21T10:00:00Z")) => ({ id, text, hostedUrl: `https://jobs.eu.lever.co/zalando/${id}`, createdAt: created, categories: { location: "Berlin", team: "Tech" } });
const ashbyPage = (slug: string, name: string, website: string) => `<script>window.__appData = {"organization":{"organizationId":"x","name":${JSON.stringify(name)},"publicWebsite":${JSON.stringify(website)},"hostedJobsPageSlug":${JSON.stringify(slug)}}}</script>`;
const leverPage = (name: string, website: string) => `<html><head><title>${name}</title></head><body><a href="${website}">${name} Home Page</a></body></html>`;

beforeEach(() => resetDiscoveredJobsCache());

describe("names, domains and slugs", () => {
  it("drops legal forms and accents, and reads the registrable domain", () => {
    expect(sameCompanyName("Zalando SE", "Zalando")).toBe(true);
    expect(sameCompanyName("Nestlé S.A.", "Nestle")).toBe(true);
    expect(sameCompanyName("Palantir", "Palantir Technologies")).toBe(false);
    expect(sameCompanyName(undefined, "Zalando")).toBe(false);
    expect(registrableDomain("www.careers.example.co.uk")).toBe("example.co.uk");
    expect(registrableDomain("jobs.zalando.de")).toBe("zalando.de");
  });

  it("tries the domain label first, then the name as one word and hyphenated, at most three", () => {
    expect(boardTokens(zalando)).toEqual(["zalando"]);
    expect(boardTokens({ name: "Tata Steel Limited", domain: "tatasteel.com" })).toEqual(["tatasteel", "tata-steel"]);
    expect(boardTokens({ name: "Mercado Libre", domain: "mercadolibre.com.ar" })).toEqual(["mercadolibre", "mercado-libre"]);
    expect(boardTokens({ name: "BBC Studios", domain: "bbcstudios.co.uk" })).toEqual(["bbcstudios", "bbc-studios"]);
    expect(boardTargets(zalando).map(t => `${t.provider}${t.region ? `-${t.region}` : ""}`)).toEqual(["greenhouse", "ashby", "lever", "lever-eu"]);
  });
});

describe("board evidence pages", () => {
  it("reads Ashby's own organisation, never another slug's", () => {
    expect(ashbyPageEvidence(ashbyPage("notion", "Notion", "https://www.notion.com/"), "notion")).toEqual({ name: "Notion", website: "https://www.notion.com/" });
    expect(ashbyPageEvidence(ashbyPage("other", "Notion", "https://www.notion.com/"), "notion")).toEqual({});
    expect(ashbyPageEvidence("<html>no data</html>", "notion")).toEqual({});
  });

  it("reads Lever's home-page link and title", () => {
    expect(leverPageEvidence(leverPage("Palantir &amp; Co", "https://www.palantir.com/"))).toEqual({ name: "Palantir & Co", website: "https://www.palantir.com/" });
    expect(leverPageEvidence("<title>Acme</title>")).toEqual({ name: "Acme", website: undefined });
  });
});

describe("whose board it is", () => {
  it("accepts the board's own website or job links on the official domain, under any slug", () => {
    expect(boardBelongsTo({ website: "https://jobs.zalando.de", jobHosts: [] }, "zalando-careers", zalando)).toBe(true);
    expect(boardBelongsTo({ jobHosts: ["careers.zalando.de"] }, "anything", zalando)).toBe(true);
  });

  it("accepts the company's own name only under its own domain label", () => {
    expect(boardBelongsTo({ name: "Zalando SE", jobHosts: ["job-boards.greenhouse.io"] }, "zalando", zalando)).toBe(true);
    const tata = { name: "Tata Steel", domain: "tatasteel.com" };
    // A namesake board under the name-derived slug proves nothing.
    expect(boardBelongsTo({ name: "Tata Steel", jobHosts: ["jobs.lever.co"] }, "tata-steel", tata)).toBe(false);
  });

  it("refuses a board that names another company or links another site", () => {
    expect(boardBelongsTo({ name: "Zalando Lounge Fans", jobHosts: [] }, "zalando", zalando)).toBe(false);
    expect(boardBelongsTo({ name: "Zalando", website: "https://zalando-fans.example", jobHosts: [] }, "zalando-fans", zalando)).toBe(false);
  });
});

describe("lookupDiscoveredCompanyJobs", () => {
  it("lists a Greenhouse board that calls itself by the company's name, newest first", async () => {
    const { io } = fakeIo({
      "https://boards-api.greenhouse.io/v1/boards/zalando": { json: { name: "Zalando SE", content: "" } },
      "https://boards-api.greenhouse.io/v1/boards/zalando/jobs": { json: { jobs: [
        ghJob(1, "Data Analyst", "https://job-boards.greenhouse.io/zalando/jobs/1", "2026-11-01T10:00:00Z"),
        ghJob(2, "Software Engineer", "https://job-boards.greenhouse.io/zalando/jobs/2", "2026-11-25T10:00:00Z"),
        ghJob(3, "Bad link", "javascript:alert(1)"),
      ] } },
    });
    const result = await lookupDiscoveredCompanyJobs(zalando, { io, now: () => T0 });
    expect(result.state).toBe("listed");
    expect(result.source).toEqual({ provider: "greenhouse", boardUrl: "https://job-boards.greenhouse.io/zalando" });
    expect(result.jobs.map(job => job.title)).toEqual(["Software Engineer", "Data Analyst"]);
    expect(result.total).toBe(2);
    expect(result.jobs[0]).toMatchObject({ id: "greenhouse:2", locations: ["Berlin"], workMode: "onsite", jobFunction: "Engineering", applyUrl: "https://job-boards.greenhouse.io/zalando/jobs/2" });
    expect(result.jobs[1]).toMatchObject({ jobFunction: "Data" });
  });

  it("lists a Lever EU board whose own page links the official site, pacing every Lever request", async () => {
    const { io, calls } = fakeIo({
      "https://api.eu.lever.co/v0/postings/zalando?mode=json": { json: [leverPosting("a", "Engineer")] },
      "https://jobs.eu.lever.co/zalando": { text: leverPage("Zalando", "https://corporate.zalando.de/") },
    });
    const result = await lookupDiscoveredCompanyJobs(zalando, { io, now: () => T0 });
    expect(result).toMatchObject({ state: "listed", source: { provider: "lever", boardUrl: "https://jobs.eu.lever.co/zalando" }, total: 1 });
    const leverCalls = calls.filter(url => url.includes("lever.co")).length;
    expect(io.leverPace).toHaveBeenCalledTimes(leverCalls);
  });

  it("answers none when every board answered and none is the company's, and caches it", async () => {
    const { io, calls } = fakeIo({
      "https://boards-api.greenhouse.io/v1/boards/zalando": { json: { name: "Zalando Fan Club" } },
      "https://boards-api.greenhouse.io/v1/boards/zalando/jobs": { json: { jobs: [ghJob(9, "Fan", "https://fans.example/9")] } },
    });
    const first = await lookupDiscoveredCompanyJobs(zalando, { io, now: () => T0 });
    expect(first).toMatchObject({ state: "none", source: null, jobs: [], total: 0 });
    const reads = calls.length;
    await lookupDiscoveredCompanyJobs(zalando, { io, now: () => T0 + 60_000 });
    expect(calls.length).toBe(reads);
  });

  it("keeps the default six-hour cache window for ordinary callers", async () => {
    const { io, calls } = fakeIo({
      "https://boards-api.greenhouse.io/v1/boards/zalando": { json: { name: "Zalando" } },
      "https://boards-api.greenhouse.io/v1/boards/zalando/jobs": { json: { jobs: [ghJob(1, "Engineer", "https://zalando.de/jobs/1")] } },
    });
    const first = await lookupDiscoveredCompanyJobs(zalando, { io, now: () => T0 });
    expect(first.state).toBe("listed");
    const reads = calls.length;
    expect(await lookupDiscoveredCompanyJobs(zalando, { io, now: () => T0 + DISCOVERED_JOBS_CACHE_TTL_MS - 1 })).toBe(first);
    expect(calls.length).toBe(reads);
    const refreshed = await lookupDiscoveredCompanyJobs(zalando, { io, now: () => T0 + DISCOVERED_JOBS_CACHE_TTL_MS, maxAgeMs: DISCOVERED_JOBS_CACHE_TTL_MS });
    expect(refreshed.checkedAt).toBe(new Date(T0 + DISCOVERED_JOBS_CACHE_TTL_MS).toISOString());
    expect(calls.length).toBeGreaterThan(reads);
  });

  it.each([15 * 60_000, 16 * 60_000])("refreshes a board aged %i ms for a stricter fifteen-minute caller", async ageMs => {
    const world = {
      "https://boards-api.greenhouse.io/v1/boards/zalando": { json: { name: "Zalando" } },
      "https://boards-api.greenhouse.io/v1/boards/zalando/jobs": { json: { jobs: [ghJob(1, "Old role", "https://zalando.de/jobs/1")] } },
    };
    const { io, calls } = fakeIo(world);
    const first = await lookupDiscoveredCompanyJobs(zalando, { io, now: () => T0 });
    const reads = calls.length;
    expect(await lookupDiscoveredCompanyJobs(zalando, { io, now: () => T0 + 15 * 60_000 - 1, maxAgeMs: 15 * 60_000 })).toBe(first);
    expect(await lookupDiscoveredCompanyJobs(zalando, { io, now: () => T0 + ageMs })).toBe(first);
    expect(calls.length).toBe(reads);
    world["https://boards-api.greenhouse.io/v1/boards/zalando/jobs"].json.jobs = [ghJob(2, "Current role", "https://zalando.de/jobs/2")];
    const refreshed = await lookupDiscoveredCompanyJobs(zalando, { io, now: () => T0 + ageMs, maxAgeMs: 15 * 60_000 });
    expect(refreshed.jobs.map(job => job.title)).toEqual(["Current role"]);
    expect(refreshed.checkedAt).toBe(new Date(T0 + ageMs).toISOString());
    expect(calls.length).toBeGreaterThan(reads);
    const freshReads = calls.length;
    expect(await lookupDiscoveredCompanyJobs(zalando, { io, now: () => T0 + ageMs + 1 })).toBe(refreshed);
    expect(calls.length).toBe(freshReads);
  });

  it("bypasses stored answers at zero age and only joins an active source read", async () => {
    const { io, calls } = fakeIo({});
    const first = await lookupDiscoveredCompanyJobs(zalando, { io, now: () => T0 });
    let release: () => void = () => undefined;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const readJson = vi.fn(async (url: string, host: string) => { await gate; return io.json(url, host); });
    const freshIo: BoardIo = { ...io, json: readJson };
    const fresh = lookupDiscoveredCompanyJobs(zalando, { io: freshIo, now: () => T0, maxAgeMs: 0 });
    const startedReads = readJson.mock.calls.length;
    const joined = lookupDiscoveredCompanyJobs(zalando, { io: freshIo, now: () => T0, maxAgeMs: 0 });
    const joinedReads = readJson.mock.calls.length;
    release();
    const refreshed = await fresh;
    expect(startedReads).toBeGreaterThan(0);
    expect(joinedReads).toBe(startedReads);
    expect(joined).toBe(fresh);
    expect(await joined).toBe(refreshed);
    expect(refreshed).not.toBe(first);
    const reads = calls.length;
    expect(await lookupDiscoveredCompanyJobs(zalando, { io, now: () => T0, maxAgeMs: 0 })).not.toBe(refreshed);
    expect(calls.length).toBeGreaterThan(reads);
  });

  it.each([-1, Number.NaN, Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY, DISCOVERED_JOBS_CACHE_TTL_MS + 1])("rejects invalid maxAgeMs %s before source or cache access", async maxAgeMs => {
    const { io, calls } = fakeIo({});
    await expect(lookupDiscoveredCompanyJobs(zalando, { io, now: () => T0, maxAgeMs })).rejects.toBeInstanceOf(RangeError);
    expect(calls).toEqual([]);
    const first = await lookupDiscoveredCompanyJobs(zalando, { io, now: () => T0 });
    const reads = calls.length;
    await expect(lookupDiscoveredCompanyJobs(zalando, { io, now: () => T0, maxAgeMs })).rejects.toBeInstanceOf(RangeError);
    expect(calls.length).toBe(reads);
    expect(await lookupDiscoveredCompanyJobs(zalando, { io, now: () => T0 })).toBe(first);
  });

  it("answers degraded, never none, when a board failed, and does not cache it", async () => {
    const { io, calls } = fakeIo({ "https://api.ashbyhq.com/posting-api/job-board/zalando": { fail: "network_error" } });
    expect((await lookupDiscoveredCompanyJobs(zalando, { io, now: () => T0 })).state).toBe("degraded");
    const reads = calls.length;
    await lookupDiscoveredCompanyJobs(zalando, { io, now: () => T0 });
    expect(calls.length).toBeGreaterThan(reads);
  });

  it("answers degraded when an evidence page cannot be read (never shows an unproven board)", async () => {
    const { io } = fakeIo({
      "https://api.ashbyhq.com/posting-api/job-board/zalando": { json: { jobs: [{ id: "x", title: "PM", jobUrl: "https://jobs.ashbyhq.com/zalando/x" }] } },
      "https://jobs.ashbyhq.com/zalando": { fail: "over_cap" },
    });
    expect(await lookupDiscoveredCompanyJobs(zalando, { io, now: () => T0 })).toMatchObject({ state: "degraded", jobs: [] });
  });

  it("answers degraded when the boards run past the deadline", async () => {
    const io: BoardIo = { json: () => new Promise(() => undefined), text: () => new Promise(() => undefined), leverPace: async () => undefined };
    expect((await lookupDiscoveredCompanyJobs(zalando, { io, now: () => T0, deadlineMs: 5 })).state).toBe("degraded");
  });

  it("holds every job on a board up to the cap, and still counts every job", async () => {
    const jobs = Array.from({ length: DISCOVERED_JOBS_MAX + 20 }, (_, i) => ghJob(i + 1, `Role ${i + 1}`, `https://zalando.de/jobs/${i + 1}`));
    const { io } = fakeIo({
      "https://boards-api.greenhouse.io/v1/boards/zalando": { json: { name: "Something Else" } },
      "https://boards-api.greenhouse.io/v1/boards/zalando/jobs": { json: { jobs } },
    });
    const result = await lookupDiscoveredCompanyJobs(zalando, { io, now: () => T0 });
    expect(result.state).toBe("listed");
    expect(result.jobs).toHaveLength(DISCOVERED_JOBS_MAX);
    expect(result.total).toBe(DISCOVERED_JOBS_MAX + 20);
  });

  it("P0-discovered-empty-board (D-500): answers none for Microsoft and Razorpay empty Workable widget boards, and accepts an empty board only when linked from the official careers page", async () => {
    expect(DISCOVERED_JOBS_CACHE_VERSION).toBe("v2");
    const microsoft = { name: "Microsoft", domain: "microsoft.com" };
    const razorpay = { name: "Razorpay", domain: "razorpay.com" };
    const { io } = fakeIo({
      "https://apply.workable.com/api/v1/widget/accounts/microsoft": { json: { name: "Microsoft", description: "", jobs: [] } },
      "https://apply.workable.com/api/v1/widget/accounts/razorpay": { json: { name: "Razorpay", description: null, jobs: [] } },
      "https://boards-api.greenhouse.io/v1/boards/microsoft": { json: { name: "Microsoft" } },
      "https://boards-api.greenhouse.io/v1/boards/microsoft/jobs": { json: { jobs: [] } },
    });
    expect(await lookupDiscoveredCompanyJobs(microsoft, { io, now: () => T0 })).toMatchObject({
      state: "none",
      source: null,
      jobs: [],
      total: 0,
    });
    expect(await lookupDiscoveredCompanyJobs(razorpay, { io, now: () => T0 })).toMatchObject({
      state: "none",
      source: null,
      jobs: [],
      total: 0,
    });

    // When the company's own careers page links the board, it still counts even when empty.
    const { io: officialIo } = fakeIo({
      "https://zalando.de/careers": { text: `<a href="https://apply.workable.com/zalando/">Careers</a>` },
      "https://apply.workable.com/api/v1/widget/accounts/zalando": { json: { name: "Zalando", jobs: [] } },
    });
    expect(await lookupDiscoveredCompanyJobs(zalando, { io: officialIo, now: () => T0 })).toMatchObject({
      state: "listed",
      source: { provider: "workable", boardUrl: "https://apply.workable.com/zalando/" },
      jobs: [],
      total: 0,
    });
  });
  it.each([
    { scenario: "empty", board: { name: "Amazon", jobs: [] } },
    { scenario: "different-name", board: { name: "Amazon Tours", jobs: [{ shortcode: "one", title: "Tour Guide", url: "https://apply.workable.com/j/one" }] } },
  ])("FIRSTVISIT-discovery-ranking: refuses Amazon's $scenario guessed Workable board", async ({ board }) => {
    const widgetUrl = "https://apply.workable.com/api/v1/widget/accounts/amazon";
    const { io, calls } = fakeIo({ [widgetUrl]: { json: board } });
    expect(await lookupDiscoveredCompanyJobs({ name: "Amazon", domain: "amazon.it" }, { io, now: () => T0 })).toMatchObject({
      state: "none", source: null, jobs: [], total: 0,
    });
    expect(calls).toContain(widgetUrl);
  });

  const emptyOfficialBoards: { provider: string; boardUrl: string; replies: Record<string, Reply> }[] = [
    {
      provider: "greenhouse", boardUrl: "https://job-boards.greenhouse.io/zalando", replies: {
        "https://boards-api.greenhouse.io/v1/boards/zalando": { json: { name: "Zalando Hiring" } },
        "https://boards-api.greenhouse.io/v1/boards/zalando/jobs": { json: { jobs: [] } },
      },
    },
    {
      provider: "ashby", boardUrl: "https://jobs.ashbyhq.com/zalando", replies: {
        "https://api.ashbyhq.com/posting-api/job-board/zalando": { json: { jobs: [] } },
        "https://jobs.ashbyhq.com/zalando": { text: ashbyPage("zalando", "Zalando Hiring", "https://hiring.example") },
      },
    },
    ...["", "eu."].map(region => ({
      provider: "lever", boardUrl: `https://jobs.${region}lever.co/zalando`, replies: {
        [`https://api.${region}lever.co/v0/postings/zalando?mode=json`]: { json: [] },
        [`https://jobs.${region}lever.co/zalando`]: { text: "<title>Zalando Hiring</title>" },
      },
    })),
    ...["de", "com"].map(region => ({
      provider: "personio", boardUrl: `https://zalando-hiring.jobs.personio.${region}`, replies: {
        [`https://zalando-hiring.jobs.personio.${region}/xml?language=en`]: { text: "<workzag-jobs></workzag-jobs>" },
      },
    })),
    {
      provider: "teamtailor", boardUrl: "https://zalando-hiring.teamtailor.com", replies: {
        "https://zalando-hiring.teamtailor.com/jobs.rss": { text: "<rss><channel><title>Zalando Hiring</title></channel></rss>" },
      },
    },
    {
      provider: "recruitee", boardUrl: "https://zalando-hiring.recruitee.com", replies: {
        "https://zalando-hiring.recruitee.com/api/offers/": { json: { offers: [] } },
      },
    },
  ];

  it.each(emptyOfficialBoards)("preserves the empty $provider board at $boardUrl proven by the official careers page", async ({ provider, boardUrl, replies }) => {
    const { io } = fakeIo({
      ...replies,
      "https://zalando.de/careers": { text: `<a href="${boardUrl}">Careers</a>` },
    });
    expect(await lookupDiscoveredCompanyJobs(zalando, { io, now: () => T0, careersSite: true })).toMatchObject({
      state: "listed", source: { provider, boardUrl }, jobs: [], total: 0,
    });
  });
});

const job = (over: Partial<DiscoveredJob> & { id: string }): DiscoveredJob => ({
  title: "Engineer", locations: ["Berlin"], workMode: "onsite", department: null, level: 5, jobFunction: "Engineering",
  applyUrl: `https://job-boards.greenhouse.io/zalando/jobs/${over.id}`, publishedAt: "2026-11-30T08:00:00.000Z", ...over,
});

const placeSource = { file: "cities15000.zip", url: "https://download.geonames.org/export/dump/cities15000.zip", sha256: "b".repeat(64) };
/** A small gazetteer: two Dublins (Ireland and California) with their regions and countries. */
function placeResolver(): JobPlaceResolver {
  return createJobPlaceResolver(createGazetteer(gazetteerSchema.parse({
    version: 1, attribution: "Place data: GeoNames", license: "https://creativecommons.org/licenses/by/4.0/",
    modified: "Filtered, normalized and coordinates rounded to two decimals.",
    sources: [
      placeSource,
      { ...placeSource, file: "admin1CodesASCII.txt", url: "https://download.geonames.org/export/dump/admin1CodesASCII.txt" },
      { ...placeSource, file: "countryInfo.txt", url: "https://download.geonames.org/export/dump/countryInfo.txt" },
    ],
    places: [
      { kind: "country", id: 1, name: "Ireland", asciiName: "Ireland", aliases: ["Ireland", "IE"], countryCode: "IE", population: 1_000_000 },
      { kind: "country", id: 2, name: "United States", asciiName: "United States", aliases: ["United States", "US"], countryCode: "US", population: 1_000_000 },
      { kind: "region", id: 10, name: "Leinster", asciiName: "Leinster", aliases: [], countryCode: "IE", regionCode: "IE.L", population: 0 },
      { kind: "region", id: 11, name: "California", asciiName: "California", aliases: [], countryCode: "US", regionCode: "US.CA", population: 0 },
      { kind: "city", id: 100, name: "Dublin", asciiName: "Dublin", aliases: [], countryCode: "IE", regionCode: "IE.L", population: 1_024_027, latitude: 1, longitude: 1, featureCode: "PPL" },
      { kind: "city", id: 101, name: "Dublin", asciiName: "Dublin", aliases: [], countryCode: "US", regionCode: "US.CA", population: 57_721, latitude: 1, longitude: 1, featureCode: "PPL" },
    ],
  })));
}

describe("filters and pages (LinkedIn-style)", () => {
  const places = placeResolver();
  const jobs = [
    job({ id: "1", title: "Senior Backend Engineer", locations: ["Berlin", "Remote"], workMode: "hybrid", level: 6 }),
    job({ id: "2", title: "Data Analyst", jobFunction: "Data", locations: ["Dublin"], publishedAt: "2026-11-20T10:00:00.000Z", level: 3 }),
    job({ id: "3", title: "Product Designer", jobFunction: "Design", workMode: "remote", locations: ["Remote"], publishedAt: null }),
    job({ id: "4", title: "Café Manager", jobFunction: null, department: "Operations", publishedAt: "2026-10-01T10:00:00.000Z" }),
  ];
  const ids = (filters: Parameters<typeof matchesFilters>[1], source = jobs) => source.filter(item => matchesFilters(item, filters, T0, places)).map(item => item.id);

  it("filters by keyword (title or department, accents folded), location, work mode, level and function", () => {
    expect(ids({ q: "engineer" })).toEqual(["1"]);
    expect(ids({ q: "cafe" })).toEqual(["4"]);
    expect(ids({ q: "operations" })).toEqual(["4"]);
    expect(ids({ location: "Remote" })).toEqual(["1", "3"]);
    expect(ids({ workMode: "remote" })).toEqual(["3"]);
    expect(ids({ level: 3 })).toEqual(["2"]);
    expect(ids({ function: "Design" })).toEqual(["3"]);
    expect(ids({ location: "Berlin", workMode: "hybrid", level: 6 })).toEqual(["1"]);
  });

  it("filters by a resolved place across its spellings, and keeps Remote by work mode", () => {
    const dublinJobs = [
      job({ id: "d1", locations: ["Dublin"] }),
      job({ id: "d2", locations: ["Dublin, IE"] }),
      job({ id: "d3", locations: ["Dublin, Ireland"] }),
      job({ id: "d4", locations: ["Dublin, CA"] }),
      job({ id: "d5", locations: ["LOCATION"] }),
      job({ id: "r1", locations: [], workMode: "remote" }),
    ];
    expect(ids({ location: "Dublin, IE" }, dublinJobs)).toEqual(["d2", "d3"]);
    expect(ids({ location: "Dublin, Ireland" }, dublinJobs)).toEqual(["d2", "d3"]);
    expect(ids({ location: "Dublin, California, United States" }, dublinJobs)).toEqual(["d4"]);
    expect(ids({ location: "Dublin" }, dublinJobs)).toEqual(["d1", "d2", "d3", "d4"]);
    expect(ids({ location: "Remote" }, dublinJobs)).toEqual(["r1"]);
    expect(ids({ location: "LOCATION" }, dublinJobs)).toEqual(["d5"]);
  });

  it("filters by date posted, and never counts an undated job as recent", () => {
    expect(ids({ posted: "day" })).toEqual(["1"]);
    expect(ids({ posted: "week" })).toEqual(["1"]);
    expect(ids({ posted: "month" })).toEqual(["1", "2"]);
  });

  it("counts facets over every held job, most first, leaving out unknown work modes and missing functions", () => {
    expect(facetsOf(jobs, places)).toEqual({
      locations: { Remote: 2, Berlin: 2, Dublin: 1 },
      workModes: { onsite: 2, hybrid: 1, remote: 1 },
      levels: { "5": 2, "3": 1, "6": 1 },
      functions: { Data: 1, Design: 1, Engineering: 1 },
    });
  });

  it("groups a place's spellings into one facet option, matching the count its filter shows", () => {
    const dublinJobs = [
      job({ id: "d1", locations: ["Dublin"] }),
      job({ id: "d2", locations: ["Dublin, IE"] }),
      job({ id: "d3", locations: ["Dublin, Ireland"] }),
      job({ id: "d4", locations: ["Dublin, CA"] }),
      job({ id: "d5", locations: ["LOCATION"] }),
      job({ id: "r1", locations: ["Remote"], workMode: "remote" }),
      job({ id: "r2", locations: [], workMode: "remote" }),
    ];
    const facets = facetsOf(dublinJobs, places);
    expect(facets.locations).toEqual({ Dublin: 4, Remote: 2 });
    for (const [label, count] of Object.entries(facets.locations)) expect(ids({ location: label }, dublinJobs)).toHaveLength(count);
    expect(ids({ location: "Remote" }, dublinJobs)).toEqual(["r1", "r2"]);
    expect(facetsOf([job({ id: "d1", locations: ["Dublin, IE"] }), job({ id: "d2", locations: ["Dublin, Ireland"] })], places).locations).toEqual({ "Dublin, Leinster, Ireland": 2 });
  });

  it("pages the matches until the last one", () => {
    const many = Array.from({ length: DISCOVERED_JOBS_PAGE_SIZE + 5 }, (_, i) => job({ id: String(i + 1) }));
    const first = pageOf(many, {}, 0, T0, places);
    expect(first).toMatchObject({ offset: 0, nextOffset: DISCOVERED_JOBS_PAGE_SIZE, matched: DISCOVERED_JOBS_PAGE_SIZE + 5 });
    const last = pageOf(many, {}, DISCOVERED_JOBS_PAGE_SIZE, T0, places);
    expect(last.jobs).toHaveLength(5);
    expect(last.nextOffset).toBeNull();
    expect(pageOf(many, {}, 9_999, T0, places)).toMatchObject({ jobs: [], offset: many.length, nextOffset: null });
  });
});

describe("GET /api/discovered-companies/jobs", () => {
  const held: HeldBoard = {
    state: "listed", company: zalando, source: { provider: "greenhouse", boardUrl: "https://job-boards.greenhouse.io/zalando" },
    jobs: [
      ...Array.from({ length: DISCOVERED_JOBS_PAGE_SIZE + 2 }, (_, i) => job({ id: String(i + 1) })),
      job({ id: "dublin", title: "Data Analyst", jobFunction: "Data", locations: ["Dublin"] }),
    ],
    total: DISCOVERED_JOBS_PAGE_SIZE + 10, checkedAt: "2026-11-30T12:00:00.000Z",
  };
  const places = placeResolver();
  const appWith = (over: Parameters<typeof registerDiscoveredJobsRoutes>[1] = {}) => {
    const app = express();
    const lookup = vi.fn(async () => held);
    registerDiscoveredJobsRoutes(app, { lookup, enabled: true, now: () => T0, places: async () => places, ...over });
    return { app, lookup };
  };
  const get = (app: express.Express, query: Record<string, string>) => request(app).get("/api/discovered-companies/jobs").query(query);

  it("serves the company's jobs with the released default", async () => {
    const app = express();
    const lookup = vi.fn(async () => held);
    registerDiscoveredJobsRoutes(app, { lookup, places: async () => places });
    const res = await get(app, zalando);
    expect(res.status).toBe(200);
    expect(discoveredJobsResponseSchema.parse(res.body)).toMatchObject({ state: "listed", company: zalando, source: held.source, nextOffset: DISCOVERED_JOBS_PAGE_SIZE });
    expect(lookup).toHaveBeenCalledWith(zalando);
  });

  it("rollback: 404 and no board read", async () => {
    const app = express();
    const lookup = vi.fn(async () => held);
    registerDiscoveredJobsRoutes(app, { lookup, enabled: false });
    expect((await get(app, zalando)).status).toBe(404);
    expect(lookup).not.toHaveBeenCalled();
  });

  it("refuses a malformed company, filter or offset before any read", async () => {
    const { app, lookup } = appWith();
    for (const query of [{ name: "Zalando" }, { name: "Zalando", domain: "gmail.com" }, { name: "Zalando", domain: "not a domain" }, { ...zalando, extra: "1" },
      { ...zalando, level: "11" }, { ...zalando, workMode: "space" }, { ...zalando, posted: "year" }, { ...zalando, offset: "-1" }, { ...zalando, offset: String(DISCOVERED_JOBS_MAX) }]) {
      expect((await get(app, query)).status).toBe(400);
    }
    expect(lookup).not.toHaveBeenCalled();
  });

  it("serves every job a page at a time, with facets, publicly cached once settled", async () => {
    const { app, lookup } = appWith();
    const first = await get(app, zalando);
    expect(first.status).toBe(200);
    const body = discoveredJobsResponseSchema.parse(first.body);
    expect(body).toMatchObject({ state: "listed", offset: 0, nextOffset: DISCOVERED_JOBS_PAGE_SIZE, matched: DISCOVERED_JOBS_PAGE_SIZE + 3, total: DISCOVERED_JOBS_PAGE_SIZE + 10 });
    expect(body.facets.locations).toEqual({ Berlin: DISCOVERED_JOBS_PAGE_SIZE + 2, Dublin: 1 });
    expect(first.headers["cache-control"]).toBe("public, max-age=300");
    const second = discoveredJobsResponseSchema.parse((await get(app, { ...zalando, offset: String(DISCOVERED_JOBS_PAGE_SIZE) })).body);
    expect(second).toMatchObject({ offset: DISCOVERED_JOBS_PAGE_SIZE, nextOffset: null });
    expect(second.jobs).toHaveLength(3);
    expect(lookup).toHaveBeenCalledWith(zalando);
  });

  it("applies the filters before paging", async () => {
    const { app } = appWith();
    const res = discoveredJobsResponseSchema.parse((await get(app, { ...zalando, location: "Dublin", function: "Data" })).body);
    expect(res.jobs.map(item => item.id)).toEqual(["dublin"]);
    expect(res).toMatchObject({ matched: 1, nextOffset: null });
  });

  it("groups the same place under one facet and filters every spelling it covers", async () => {
    const spellings = {
      ...held,
      jobs: [
        job({ id: "d1", locations: ["Dublin"] }),
        job({ id: "d2", locations: ["Dublin, IE"] }),
        job({ id: "d3", locations: ["Dublin, Ireland"] }),
        job({ id: "d4", locations: ["LOCATION"] }),
      ],
      total: 4,
    };
    const { app } = appWith({ lookup: async () => spellings });
    const all = discoveredJobsResponseSchema.parse((await get(app, zalando)).body);
    expect(all.facets.locations).toEqual({ Dublin: 3 });
    const byOption = discoveredJobsResponseSchema.parse((await get(app, { ...zalando, location: "Dublin" })).body);
    expect(byOption.jobs.map(item => item.id)).toEqual(["d1", "d2", "d3"]);
    expect(byOption.matched).toBe(all.facets.locations.Dublin);
    expect(byOption.facets.locations).toEqual({ Dublin: 3 });
    const filtered = discoveredJobsResponseSchema.parse((await get(app, { ...zalando, location: "Dublin, Ireland" })).body);
    expect(filtered.jobs.map(item => item.id)).toEqual(["d2", "d3"]);
    expect(filtered.facets.locations).toEqual({ Dublin: 3 });
  });

  it("answers none and degraded with no jobs, and never caches degraded", async () => {
    const empty = { ...held, source: null, jobs: [], total: 0 };
    const none = discoveredJobsResponseSchema.parse((await get(appWith({ lookup: async () => ({ ...empty, state: "none" }) }).app, zalando)).body);
    expect(none).toMatchObject({ state: "none", jobs: [], matched: 0, facets: { locations: {} } });
    const degraded = await get(appWith({ lookup: async () => ({ ...empty, state: "degraded" }) }).app, zalando);
    expect(degraded.headers["cache-control"]).toBe("private, no-store");
  });

  it("rate limits one client per minute", async () => {
    const { app } = appWith();
    for (let i = 0; i < DISCOVERED_JOBS_RATE_LIMIT; i += 1) expect((await get(app, zalando)).status).toBe(200);
    const limited = await get(app, zalando);
    expect(limited.status).toBe(429);
    expect(limited.headers["retry-after"]).toBeDefined();
  });

  it("reports a failed lookup and answers 500", async () => {
    const { app } = appWith({ lookup: async () => { throw new Error("boom"); } });
    expect((await get(app, zalando)).status).toBe(500);
    expect(captureServerError).toHaveBeenCalled();
  });
});

describe("guarded text fetch", () => {
  it("refuses a host outside its allowlist before any request", async () => {
    const fetchImpl = vi.fn();
    const res = await fetchGuardedText("https://evil.example/zalando", { allowedHost: "jobs.lever.co", maxBytes: 10, fetchImpl });
    expect(res).toEqual({ ok: false, reason: "refused_host" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
