import { describe, expect, it, vi } from "vitest";
import { companies, companyDomains, companyJobSources, companySuggestions, operationalActivityLogs } from "../drizzle/schema";
import {
  JOBS_INDEX_CHECKED_ACTION,
  JOBS_INDEX_DAILY_ADDITION_LIMIT,
  JOBS_INDEX_SOURCE_ADDED_ACTION,
  jobsIndexCandidateSchema,
  jobsIndexSweepResultSchema,
  type JobsIndexCandidate,
  type JobsIndexStatus,
} from "../shared/jobsIndex";
import { createInMemoryDrizzle, type Row } from "./inMemoryDrizzle.testkit";
import type { BoardIo } from "./discoveredJobBoards";
import type { GuardedTextResult } from "./jobSources/fetch";
import {
  JOBS_INDEX_SEED,
  createDrizzleSweepStore,
  createHostPacer,
  createJobsIndexSweep,
  createPoliteBoardIo,
  createRobotsGate,
  parseRobots,
  robotsAllows,
  suggestionDomain,
  type JobsIndexSweepStore,
  type SweepCandidate,
} from "./jobsIndexSweep";

const acme: JobsIndexCandidate = { name: "Acme", domain: "acme.com" };
const beta: JobsIndexCandidate = { name: "Beta", domain: "beta.io" };
const gamma: JobsIndexCandidate = { name: "Gamma", domain: "gamma.dev" };
const delta: JobsIndexCandidate = { name: "Delta", domain: "delta.co" };
const T0 = Date.parse("2026-12-02T12:00:00.000Z");
const run = { nowMs: T0, windowKey: "2026-12-02T12:00Z" };
const as = (company: JobsIndexCandidate, origin: SweepCandidate["origin"], nameTrusted = true): SweepCandidate => ({ ...company, origin, nameTrusted });

function store(overrides: Partial<JobsIndexSweepStore> = {}): JobsIndexSweepStore & { checks: [string, JobsIndexStatus][] } {
  const checks: [string, JobsIndexStatus][] = [];
  return {
    checks,
    countDailyAdditions: async () => 0,
    listRecentlyChecked: async () => new Set(),
    listReachCandidates: async () => [],
    listSuggestionCandidates: async () => [],
    listDirectoryGaps: async () => [],
    listCoveredDomains: async () => new Set(),
    recordCheck: async (domain, status) => { checks.push([domain, status]); },
    pruneChecks: async () => undefined,
    ...overrides,
  };
}
const added = async () => ({ status: "added" as const });

describe("bounded worldwide jobs-index sweep", () => {
  it("stays inert while disabled, before reading candidates or contacting a board", async () => {
    const countDailyAdditions = vi.fn(async () => 0);
    const listReachCandidates = vi.fn(async () => [as(acme, "reach")]);
    const indexCandidate = vi.fn(added);
    const sweep = createJobsIndexSweep({ enabled: () => false, store: store({ countDailyAdditions, listReachCandidates }), indexCandidate, seed: [acme] });

    await expect(sweep(run)).resolves.toEqual({ processed: 0, added: 0, failed: 0, skipped: "flag_off" });
    expect(countDailyAdditions).not.toHaveBeenCalled();
    expect(listReachCandidates).not.toHaveBeenCalled();
    expect(indexCandidate).not.toHaveBeenCalled();
  });

  it("checks search picks first, then suggestions, directory gaps and the seed, once per domain", async () => {
    const indexed: [string, string, boolean | undefined][] = [];
    const sweep = createJobsIndexSweep({
      enabled: () => true,
      concurrency: 1,
      store: store({
        listReachCandidates: async () => [as(acme, "reach", false)],
        listSuggestionCandidates: async () => [as(beta, "suggestion", false), as(acme, "suggestion", false)],
        listDirectoryGaps: async () => [as(gamma, "directory")],
      }),
      seed: [beta, delta],
      indexCandidate: async (candidate, _now, context) => { indexed.push([candidate.domain, context.origin ?? "", context.nameTrusted]); return { status: "added" }; },
    });

    const result = await sweep(run);
    expect(indexed).toEqual([["acme.com", "reach", false], ["beta.io", "suggestion", false], ["gamma.dev", "directory", true], ["delta.co", "seed", true]]);
    expect(result).toEqual({ processed: 4, added: 4, failed: 0 });
    expect(jobsIndexSweepResultSchema.safeParse(result).success).toBe(true);
  });

  it("skips a company whose cached answer stands or that is already indexed, and a malformed one", async () => {
    const indexed: string[] = [];
    const sweep = createJobsIndexSweep({
      enabled: () => true,
      store: store({
        listRecentlyChecked: async () => new Set(["acme.com"]),
        listReachCandidates: async () => [as(acme, "reach"), as(beta, "reach"), { name: "Bad", domain: "bad.invalid", origin: "reach", nameTrusted: false }],
        listCoveredDomains: async domains => new Set(domains.filter(domain => domain === "beta.io")),
      }),
      seed: [gamma],
      indexCandidate: async candidate => { indexed.push(candidate.domain); return { status: "added" }; },
    });
    await sweep(run);
    expect(indexed).toEqual(["gamma.dev"]);
  });

  it("stops new admissions at the persisted UTC-day cap, including across retries", async () => {
    const indexed: JobsIndexCandidate[] = [];
    const sweep = createJobsIndexSweep({
      enabled: () => true,
      store: store({ listReachCandidates: async () => [as(acme, "reach"), as(beta, "reach")], countDailyAdditions: async () => JOBS_INDEX_DAILY_ADDITION_LIMIT - 1 }),
      seed: [],
      indexCandidate: async candidate => { indexed.push(candidate); return { status: "added" }; },
    });

    await expect(sweep(run)).resolves.toMatchObject({ processed: 1, added: 1 });
    expect(indexed).toEqual([acme]);
  });

  it("does not scan anything once today's verified-source cap is already full", async () => {
    const listReachCandidates = vi.fn(async () => [as(acme, "reach")]);
    const indexCandidate = vi.fn(added);
    const sweep = createJobsIndexSweep({ enabled: () => true, store: store({ listReachCandidates, countDailyAdditions: async () => JOBS_INDEX_DAILY_ADDITION_LIMIT }), indexCandidate });

    await expect(sweep(run)).resolves.toEqual({ processed: 0, added: 0, failed: 0, skipped: "daily_cap" });
    expect(listReachCandidates).not.toHaveBeenCalled();
    expect(indexCandidate).not.toHaveBeenCalled();
  });

  it("never runs more checks at once than could still be additions under the cap", async () => {
    let inFlight = 0;
    let peak = 0;
    const many = Array.from({ length: 8 }, (_, i) => as({ name: `Company ${i}`, domain: `company${i}.com` }, "reach"));
    const sweep = createJobsIndexSweep({
      enabled: () => true,
      concurrency: 3,
      store: store({ listReachCandidates: async () => many, countDailyAdditions: async () => JOBS_INDEX_DAILY_ADDITION_LIMIT - 2 }),
      seed: [],
      indexCandidate: async () => {
        inFlight += 1; peak = Math.max(peak, inFlight);
        await new Promise(resolve => setTimeout(resolve, 5));
        inFlight -= 1;
        return { status: "added" };
      },
    });
    await expect(sweep(run)).resolves.toMatchObject({ processed: 2, added: 2 });
    expect(peak).toBe(2);
  });

  it("keeps a full concurrency while far from the cap, and honours the run limit and time budget", async () => {
    let peak = 0;
    let inFlight = 0;
    const many = Array.from({ length: 30 }, (_, i) => as({ name: `Company ${i}`, domain: `company${i}.com` }, "reach"));
    const limited = createJobsIndexSweep({
      enabled: () => true, concurrency: 3, checkLimit: 5, seed: [],
      store: store({ listReachCandidates: async () => many }),
      indexCandidate: async () => { inFlight += 1; peak = Math.max(peak, inFlight); await new Promise(resolve => setTimeout(resolve, 5)); inFlight -= 1; return { status: "not_proven" }; },
    });
    await expect(limited(run)).resolves.toMatchObject({ processed: 5, added: 0 });
    expect(peak).toBe(3);

    let now = 0;
    const budgeted = createJobsIndexSweep({
      enabled: () => true, concurrency: 1, budgetMs: 1_000, clock: () => now, seed: [],
      store: store({ listReachCandidates: async () => many }),
      indexCandidate: async () => { now += 600; return { status: "not_proven" }; },
    });
    await expect(budgeted(run)).resolves.toMatchObject({ processed: 2 });
  });

  it("caches each answer that is not an addition, counts a store failure and carries on", async () => {
    const answers: Record<string, JobsIndexStatus | Error> = { "acme.com": "not_proven", "beta.io": "unavailable", "gamma.dev": new Error("db down"), "delta.co": "already_indexed" };
    const fake = store({ listReachCandidates: async () => [acme, beta, gamma, delta].map(company => as(company, "reach")) });
    const sweep = createJobsIndexSweep({
      enabled: () => true, concurrency: 1, seed: [], store: fake,
      indexCandidate: async candidate => { const answer = answers[candidate.domain]; if (answer instanceof Error) throw answer; return { status: answer }; },
    });
    const result = await sweep(run);
    expect(result).toMatchObject({ processed: 4, added: 0, failed: 1 });
    expect(result.firstError).toEqual(new Error("db down"));
    expect(fake.checks).toEqual([["acme.com", "not_proven"], ["beta.io", "unavailable"]]);
  });

  it("stops starting checks when the store reports the cap reached mid-run", async () => {
    const indexed: string[] = [];
    const sweep = createJobsIndexSweep({
      enabled: () => true, concurrency: 1, seed: [],
      store: store({ listReachCandidates: async () => [acme, beta, gamma].map(company => as(company, "reach")) }),
      indexCandidate: async candidate => { indexed.push(candidate.domain); return { status: "daily_cap" }; },
    });
    await expect(sweep(run)).resolves.toMatchObject({ processed: 1, added: 0 });
    expect(indexed).toEqual(["acme.com"]);
  });

  it("ships a curated seed of real, distinct official domains", () => {
    expect(JOBS_INDEX_SEED.length).toBeGreaterThanOrEqual(40);
    for (const company of JOBS_INDEX_SEED) expect(jobsIndexCandidateSchema.parse(company)).toEqual(company);
    expect(new Set(JOBS_INDEX_SEED.map(company => company.domain)).size).toBe(JOBS_INDEX_SEED.length);
  });
});

describe("robots.txt and pacing", () => {
  const lever = ["# BEGIN Cloudflare Managed content", "User-agent: *", "Content-Signal: search=yes,ai-train=no", "Allow: /", "", "User-agent: GPTBot", "Disallow: /", "# END", "", "User-agent: *", "Allow: /", "Crawl-delay: 1"].join("\n");

  it("reads the group for our agent, else every * group merged", () => {
    expect(parseRobots("User-agent: *\nDisallow: /embed/\n")).toEqual({ rules: [{ allow: false, path: "/embed/" }], crawlDelayMs: 0 });
    expect(parseRobots(lever)).toEqual({ rules: [{ allow: true, path: "/" }, { allow: true, path: "/" }], crawlDelayMs: 1000 });
    const own = parseRobots("User-agent: *\nDisallow: /\n\nUser-agent: SkipWait\nUser-agent: other\nAllow: /jobs\nDisallow: /\nCrawl-delay: 2\n");
    expect(own).toEqual({ rules: [{ allow: true, path: "/jobs" }, { allow: false, path: "/" }], crawlDelayMs: 2000 });
    expect(parseRobots("Disallow: /\n# no group\n")).toEqual({ rules: [], crawlDelayMs: 0 });
  });

  it("lets the longest rule win, Allow on a tie, with * and $ patterns", () => {
    const robots = { rules: [{ allow: false, path: "/" }, { allow: true, path: "/v1/boards/" }, { allow: false, path: "/*.json$" }, { allow: true, path: "/x" }, { allow: false, path: "/x" }], crawlDelayMs: 0 };
    expect(robotsAllows(robots, "/v1/boards/acme")).toBe(true);
    expect(robotsAllows(robots, "/v1/other")).toBe(false);
    expect(robotsAllows(robots, "/feed.json")).toBe(false);
    expect(robotsAllows(robots, "/feed.json?x")).toBe(false);
    expect(robotsAllows(robots, "/x")).toBe(true);
    expect(robotsAllows({ rules: [], crawlDelayMs: 0 }, "/anything")).toBe(true);
  });

  it("reads robots once per host, allows a missing file, refuses an unreachable one or a long delay", async () => {
    const replies: Record<string, GuardedTextResult> = {
      "https://a.example.com/robots.txt": { ok: true, bytes: 1, text: "User-agent: *\nDisallow: /private\nCrawl-delay: 1" },
      "https://b.example.com/robots.txt": { ok: false, reason: "http_error", status: 404 },
      "https://c.example.com/robots.txt": { ok: false, reason: "http_error", status: 503 },
      "https://d.example.com/robots.txt": { ok: false, reason: "network_error" },
      "https://e.example.com/robots.txt": { ok: true, bytes: 1, text: "User-agent: *\nCrawl-delay: 60" },
      "https://f.example.com/robots.txt": { ok: false, reason: "http_error", status: 401 },
    };
    const fetchText = vi.fn(async (url: string) => replies[url] ?? { ok: false as const, reason: "network_error" as const });
    let now = 0;
    const gate = createRobotsGate({ fetchText, now: () => now });
    const [first, second] = await Promise.all([gate.check("https://a.example.com/v1/x", "a.example.com"), gate.check("https://a.example.com/private/y", "a.example.com")]);
    expect(first).toEqual({ allowed: true, delayMs: 1000 });
    expect(second).toEqual({ allowed: false });
    expect(await gate.check("https://b.example.com/x", "b.example.com")).toEqual({ allowed: true, delayMs: 250 });
    expect(await gate.check("https://f.example.com/x", "f.example.com")).toEqual({ allowed: true, delayMs: 250 });
    expect(await gate.check("https://c.example.com/x", "c.example.com")).toEqual({ allowed: false });
    expect(await gate.check("https://d.example.com/x", "d.example.com")).toEqual({ allowed: false });
    expect(await gate.check("https://e.example.com/x", "e.example.com")).toEqual({ allowed: false });
    expect(await gate.check("https://a.example.com/x", "evil.example.com")).toEqual({ allowed: false });
    expect(fetchText.mock.calls.filter(([url]) => url.startsWith("https://a.")).length).toBe(1);
    now += 25 * 60 * 60_000;
    await gate.check("https://a.example.com/v1/x", "a.example.com");
    expect(fetchText.mock.calls.filter(([url]) => url.startsWith("https://a.")).length).toBe(2);
  });

  it("spaces requests to one host even when they start together", async () => {
    let now = 1_000;
    const waits: number[] = [];
    const pace = createHostPacer({ now: () => now, sleep: async ms => { waits.push(ms); } });
    await Promise.all([pace("api.lever.co", 1000), pace("api.lever.co", 1000), pace("api.lever.co", 1000), pace("boards-api.greenhouse.io", 250)]);
    expect(waits).toEqual([1000, 2000]);
    now = 10_000;
    await pace("api.lever.co", 1000);
    expect(waits).toEqual([1000, 2000]);
  });

  it("never sends a request robots refuses", async () => {
    const base: BoardIo = { json: vi.fn(async () => ({ ok: true as const, payload: {}, bytes: 2 })), text: vi.fn(async () => ({ ok: true as const, text: "", bytes: 0 })), leverPace: vi.fn(async () => undefined) };
    const pace = vi.fn(async () => undefined);
    const io = createPoliteBoardIo(base, { check: async url => (url.includes("/private") ? { allowed: false } : { allowed: true, delayMs: 1000 }) }, pace);
    await expect(io.json("https://h.example.com/private", "h.example.com")).resolves.toEqual({ ok: false, reason: "refused_host" });
    expect(base.json).not.toHaveBeenCalled();
    await expect(io.text("https://h.example.com/ok", "h.example.com")).resolves.toEqual({ ok: true, text: "", bytes: 0 });
    expect(pace).toHaveBeenCalledWith("h.example.com", 1000);
  });
});

describe("MySQL sweep candidates", () => {
  const T = new Date(T0);
  const companyRow = (id: number, name: string, over: Row = {}): Row => ({ id, slug: `company-${id}`, name, initials: "C", industry: "", location: "", functions: "[]", blurb: "", status: "listed", sortOrder: 0, createdAt: T, updatedAt: T, ...over });
  const domainRow = (id: number, companyId: number, domain: string, isPrimary = true): Row => ({ id, companyId, domain, isPrimary, createdAt: T });
  const sourceRow = (id: number, companyId: number, status: string): Row => ({ id, companyId, provider: "greenhouse", boardToken: `board-${id}`, evidenceUrl: "https://example.org", status, createdAt: T, updatedAt: T });
  const suggestion = (id: number, companyName: string, website: string | null, status = "open"): Row => ({ id, submitterUserId: 900 + id, companyName, website, jobFunction: null, role: "seeker", status, createdAt: T });
  const checkRow = (id: number, domain: string, outcome: string, ageMs: number): Row => ({ id, actorUserId: null, action: JOBS_INDEX_CHECKED_ACTION, outcome, resourceType: "company_domain", resourceId: null, companyDomain: domain, metadata: "{}", createdAt: new Date(T0 - ageMs) });
  const DAY = 86_400_000;
  const fixtureWith = (seed: Parameters<typeof createInMemoryDrizzle>[0], reach?: () => Promise<unknown>) => {
    const fixture = createInMemoryDrizzle(seed);
    const db = { ...fixture.db, execute: reach ?? (async () => [[], []]) };
    return { fixture, sweepStore: createDrizzleSweepStore(async () => db as never) };
  };

  it("ranks seekers' suggestions by demand per official domain and reads nothing about who suggested", async () => {
    const { sweepStore } = fixtureWith([[companySuggestions, [
      suggestion(1, "Acme", "https://www.acme.com/careers"), suggestion(2, "Beta", "beta.io"), suggestion(3, "acme inc", "jobs.acme.com"),
      suggestion(4, "No site", null), suggestion(5, "Gone", "gone.com", "dismissed"), suggestion(6, "Mail", "gmail.com"),
    ]]]);
    const candidates = await sweepStore.listSuggestionCandidates(10);
    // Two suggestions name acme.com (a careers subdomain reduces to the official domain), so it ranks first.
    expect(candidates).toEqual([
      { name: "Acme", domain: "acme.com", origin: "suggestion", nameTrusted: false },
      { name: "Beta", domain: "beta.io", origin: "suggestion", nameTrusted: false },
    ]);
    expect(suggestionDomain("not a website at all")).toBeUndefined();
  });

  it("lists directory companies with no verified or failing source, by their primary domain", async () => {
    const { sweepStore } = fixtureWith([
      [companies, [companyRow(1, "Indexed"), companyRow(2, "Failing"), companyRow(3, "Pending only", { sortOrder: 5 }), companyRow(4, "Bare", { sortOrder: 1 }), companyRow(5, "Hidden", { status: "hidden" })]],
      [companyDomains, [domainRow(1, 1, "indexed.com"), domainRow(2, 2, "failing.com"), domainRow(3, 3, "alias.com", false), domainRow(4, 3, "pending.com"), domainRow(5, 4, "bare.com"), domainRow(6, 5, "hidden.com")]],
      [companyJobSources, [sourceRow(1, 1, "verified"), sourceRow(2, 2, "failing"), sourceRow(3, 3, "unverified")]],
    ]);
    expect(await sweepStore.listDirectoryGaps(10)).toEqual([
      { name: "Bare", domain: "bare.com", origin: "directory", nameTrusted: true },
      { name: "Pending only", domain: "pending.com", origin: "directory", nameTrusted: true },
    ]);
    expect(await sweepStore.listCoveredDomains(["indexed.com", "failing.com", "pending.com", "hidden.com", "new.com"])).toEqual(new Set(["indexed.com", "failing.com", "hidden.com"]));
  });

  it("reads search picks through the reach contract, resolving directory keys and skipping unparseable ones", async () => {
    const reach = vi.fn(async () => [[
      { companyKey: "discovered:notion.so", searches: "12" },
      { companyKey: "directory:company-1", searches: 9 },
      { companyKey: "discovered:beta.io", searches: "4" },
      { companyKey: "not-a-key", searches: "3" },
      { companyKey: "discovered:https://evil.example/x", searches: "2" },
    ], []]);
    const { sweepStore } = fixtureWith([[companies, [companyRow(1, "Acme"), companyRow(2, "Beta Labs")]], [companyDomains, [domainRow(1, 1, "acme.com"), domainRow(2, 2, "beta.io")]]], reach);
    expect(await sweepStore.listReachCandidates("2026-11-02", 200)).toEqual([
      { name: "notion", domain: "notion.so", origin: "reach", nameTrusted: false },
      { name: "Acme", domain: "acme.com", origin: "reach", nameTrusted: true },
      { name: "Beta Labs", domain: "beta.io", origin: "reach", nameTrusted: true },
    ]);
    expect(reach).toHaveBeenCalledTimes(1);
  });

  it("treats a missing reach table as no picks yet, and any other failure as a failure", async () => {
    const missing = fixtureWith([], async () => { throw Object.assign(new Error("Table 'reachCompanyDays' doesn't exist"), { code: "ER_NO_SUCH_TABLE", errno: 1146 }); });
    await expect(missing.sweepStore.listReachCandidates("2026-11-02", 200)).resolves.toEqual([]);
    const broken = fixtureWith([], async () => { throw new Error("connection lost"); });
    await expect(broken.sweepStore.listReachCandidates("2026-11-02", 200)).rejects.toThrow("connection lost");
    const malformed = fixtureWith([], async () => [[{ companyKey: 7 }], []]);
    await expect(malformed.sweepStore.listReachCandidates("2026-11-02", 200)).rejects.toThrow();
  });

  it("caches answers (not proven 30 days, unreachable a day), prunes old ones and counts today's additions", async () => {
    const { fixture, sweepStore } = fixtureWith([[operationalActivityLogs, [
      checkRow(1, "old.com", "denied", 40 * DAY), checkRow(2, "month.com", "denied", 20 * DAY), checkRow(3, "flaky.com", "failure", 2 * DAY), checkRow(4, "fresh-flaky.com", "failure", 60_000),
      { id: 5, actorUserId: null, action: JOBS_INDEX_SOURCE_ADDED_ACTION, outcome: "success", resourceType: "company_job_source", resourceId: "1", companyDomain: "x.com", metadata: "{}", createdAt: new Date(T0 - 60_000) },
    ]]]);
    expect(await sweepStore.listRecentlyChecked(T0)).toEqual(new Set(["month.com", "fresh-flaky.com"]));
    await sweepStore.recordCheck("new.com", "not_proven", T0);
    await sweepStore.recordCheck("down.com", "unavailable", T0);
    expect(await sweepStore.listRecentlyChecked(T0)).toEqual(new Set(["month.com", "fresh-flaky.com", "new.com", "down.com"]));
    expect(fixture.rows(operationalActivityLogs).slice(-2)).toEqual([
      expect.objectContaining({ actorUserId: null, action: JOBS_INDEX_CHECKED_ACTION, outcome: "denied", companyDomain: "new.com", metadata: '{"status":"not_proven"}' }),
      expect.objectContaining({ actorUserId: null, action: JOBS_INDEX_CHECKED_ACTION, outcome: "failure", companyDomain: "down.com", metadata: '{"status":"unavailable"}' }),
    ]);
    await sweepStore.pruneChecks(T0);
    expect(fixture.rows(operationalActivityLogs).map(row => row.companyDomain)).not.toContain("old.com");
    expect(await sweepStore.countDailyAdditions(T0)).toBe(1);
  });
});

describe("jobs-index-sweep registration", () => {
  it("runs hourly, last in the tick, and does nothing while switched off", async () => {
    const { SCHEDULED_JOBS } = await import("./scheduledJobRegistry");
    const job = SCHEDULED_JOBS[SCHEDULED_JOBS.length - 1];
    expect(job).toMatchObject({ name: "jobs-index-sweep", windowMs: 60 * 60_000, leaseMs: 10 * 60_000 });
    await expect(job.run(run)).resolves.toEqual({ processed: 0, added: 0, failed: 0, skipped: "flag_off" });
  });
});
