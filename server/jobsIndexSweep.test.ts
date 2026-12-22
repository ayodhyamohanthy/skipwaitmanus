import { describe, expect, it, vi } from "vitest";
import { boardDiscoveryCandidates, companies, companyDomains, companyJobSources, companySuggestions, operationalActivityLogs } from "../drizzle/schema";
import {
  JOBS_INDEX_CAP_CEILING,
  JOBS_INDEX_CHECKED_ACTION,
  JOBS_INDEX_RECORDED_CHECKED_ACTION,
  JOBS_INDEX_DAILY_ADDITION_LIMIT,
  JOBS_INDEX_RUN_ACTION,
  JOBS_INDEX_SOURCE_ADDED_ACTION,
  jobsIndexCandidateSchema,
  jobsIndexSweepResultSchema,
  type JobsIndexCandidate,
  type JobsIndexRunRecord,
  type JobsIndexStatus,
} from "../shared/jobsIndex";
import { createInMemoryDrizzle, type Row } from "./inMemoryDrizzle.testkit";
import { createDiscoveryIndexSource } from "./boardDiscoveryIntegration";
import type { BoardIo } from "./discoveredJobBoards";
import { JOB_SOURCE_USER_AGENT, type GuardedFetchResult, type GuardedTextResult } from "./jobSources/fetch";
import {
  HOST_BACKOFF_MS,
  JOBS_INDEX_ROBOTS_AGENT,
  JOBS_INDEX_SEED,
  createDiscoveryNameResolver,
  createDrizzleSweepStore,
  createHostGuard,
  createHostPacer,
  createJobsIndexSweep,
  createPoliteBoardIo,
  createReadMeter,
  createRobotsGate,
  parseRobots,
  readOutcome,
  robotsAllows,
  suggestionDomain,
  type JobsIndexSweepDeps,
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

function store(overrides: Partial<JobsIndexSweepStore> = {}): JobsIndexSweepStore & { checks: [string, JobsIndexStatus][]; laneChecks: string[]; runs: JobsIndexRunRecord[] } {
  const checks: [string, JobsIndexStatus][] = [];
  const laneChecks: string[] = [];
  const runs: JobsIndexRunRecord[] = [];
  return {
    checks,
    laneChecks,
    runs,
    listRunRecords: async () => [],
    recordRun: async record => { runs.push(record); },
    countDailyAdditions: async () => 0,
    listRecentlyChecked: async () => new Set(),
    listRecordedChecked: async () => new Set(),
    listReachCandidates: async () => [],
    listSuggestionCandidates: async () => [],
    listDirectoryGaps: async () => [],
    listCoveredDomains: async () => new Set(),
    recordCheck: async (domain, status) => { checks.push([domain, status]); },
    // The lane's own record, kept apart from the shared answer cache (D-607). Without this the fake omits a
    // store method the sweep calls, the lane read throws, and the lane's assertions see an empty list.
    recordRecordedCheck: async domain => { laneChecks.push(domain); },
    pruneChecks: async () => undefined,
    ...overrides,
  };
}
const added = async () => ({ status: "added" as const });
/** The sweep with no name lookup (tests never reach the real company lookup). */
const sweepOf = (deps: JobsIndexSweepDeps) => createJobsIndexSweep({ resolveName: async () => null, ...deps });

describe("bounded worldwide jobs-index sweep", () => {
  it("stays inert while disabled, before reading candidates or contacting a board", async () => {
    const countDailyAdditions = vi.fn(async () => 0);
    const listReachCandidates = vi.fn(async () => [as(acme, "reach")]);
    const indexCandidate = vi.fn(added);
    const sweep = sweepOf({ enabled: () => false, store: store({ countDailyAdditions, listReachCandidates }), indexCandidate, seed: [acme] });

    await expect(sweep(run)).resolves.toEqual({ processed: 0, added: 0, failed: 0, skipped: "flag_off" });
    expect(countDailyAdditions).not.toHaveBeenCalled();
    expect(listReachCandidates).not.toHaveBeenCalled();
    expect(indexCandidate).not.toHaveBeenCalled();
  });

  it("checks search picks first, then suggestions, directory gaps and the seed, once per domain", async () => {
    const indexed: [string, string, boolean | undefined][] = [];
    const sweep = sweepOf({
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
    const sweep = sweepOf({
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
    const sweep = sweepOf({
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
    const sweep = sweepOf({ enabled: () => true, recordedBoards: new Set(), store: store({ listReachCandidates, countDailyAdditions: async () => JOBS_INDEX_DAILY_ADDITION_LIMIT }), indexCandidate });

    await expect(sweep(run)).resolves.toEqual({ processed: 0, added: 0, failed: 0, skipped: "daily_cap" });
    expect(listReachCandidates).not.toHaveBeenCalled();
    expect(indexCandidate).not.toHaveBeenCalled();
  });

  describe("recorded lane (D-607)", () => {
    const recorded = new Set([beta.domain, gamma.domain]);
    it("checks recorded seed boards against the ceiling while the ladder step is full, reading no ladder source", async () => {
      const listReachCandidates = vi.fn(async () => [as(acme, "reach")]);
      const limits: [string, number | undefined][] = [];
      const sweep = sweepOf({
        enabled: () => true, seed: [beta, gamma, delta], recordedBoards: recorded,
        store: store({ listReachCandidates, countDailyAdditions: async () => JOBS_INDEX_DAILY_ADDITION_LIMIT }),
        indexCandidate: async (candidate, _now, context) => { limits.push([candidate.domain, context.dailyLimit]); return { status: "added" }; },
      });
      await expect(sweep(run)).resolves.toMatchObject({ processed: 2, added: 2 });
      expect(listReachCandidates).not.toHaveBeenCalled();
      // Only the recorded boards, each against the ceiling; the unrecorded seed company keeps the ladder.
      expect(limits).toEqual([["beta.io", JOBS_INDEX_CAP_CEILING], ["gamma.dev", JOBS_INDEX_CAP_CEILING]]);
    });

    it("keeps seekers' searched companies on their whole ladder step however many seed boards were admitted today", async () => {
      const limits: [string, string, number | undefined][] = [];
      const sweep = sweepOf({
        enabled: () => true, seed: [beta, delta], recordedBoards: new Set([beta.domain]),
        store: store({ listReachCandidates: async () => [as(acme, "reach")], countDailyAdditions: async () => 300, countDailySeedAdditions: async () => 250 }),
        indexCandidate: async (candidate, _now, context) => { limits.push([candidate.domain, context.origin ?? "", context.dailyLimit]); return { status: "not_proven" }; },
      });
      await sweep(run);
      // 50 non-seed additions of 200: the ladder still has room, handed over as 200 + today's 250 seed admissions.
      expect(limits).toEqual([["acme.com", "reach", 450], ["delta.co", "seed", 450], ["beta.io", "seed", JOBS_INDEX_CAP_CEILING]]);
    });

    it("stops at its limit, skips recently checked or covered boards, and starts nothing after a throttle", async () => {
      const seed = Array.from({ length: 6 }, (_, i) => ({ name: `Board ${i}`, domain: `board${i}.com` }));
      const indexed: string[] = [];
      const limited = sweepOf({
        enabled: () => true, seed, recordedBoards: new Set(seed.map(company => company.domain)), recordedLaneLimit: 2, concurrency: 1,
        store: store({ listRecordedChecked: async () => new Set(["board0.com"]), listCoveredDomains: async domains => new Set(domains.filter(domain => domain === "board1.com")) }),
        indexCandidate: async candidate => { indexed.push(candidate.domain); return { status: "not_proven" }; },
      });
      await expect(limited(run)).resolves.toMatchObject({ processed: 2 });
      expect(indexed).toEqual(["board2.com", "board3.com"]);

      const meter = createReadMeter();
      const throttled: string[] = [];
      const backoff = sweepOf({
        enabled: () => true, seed, recordedBoards: new Set(seed.map(company => company.domain)), concurrency: 1, meter,
        store: store(),
        indexCandidate: async candidate => { throttled.push(candidate.domain); meter.record("throttled"); return { status: "unavailable" }; },
      });
      await expect(backoff(run)).resolves.toMatchObject({ processed: 1 });
      expect(throttled).toEqual(["board0.com"]);
    });

    it("reads a seeded board the shared answer cache has given up on, then rests it on the lane's own clock", async () => {
      // beta was checked and answered "no board" before the seed named its board: the shared cache still holds it.
      const indexed: string[] = [];
      const laneStore = store({ listRecentlyChecked: async () => new Set([beta.domain]) });
      const sweep = sweepOf({
        enabled: () => true, seed: [beta], recordedBoards: new Set([beta.domain]), concurrency: 1,
        store: laneStore,
        indexCandidate: async candidate => { indexed.push(candidate.domain); return { status: "not_proven" }; },
      });
      await sweep(run);
      expect(indexed).toEqual([beta.domain]);
      expect(laneStore.laneChecks).toEqual([beta.domain]);

      // The lane's own answer now keeps it quiet: a later run does not read the board again.
      const second: string[] = [];
      const again = sweepOf({
        enabled: () => true, seed: [beta], recordedBoards: new Set([beta.domain]), concurrency: 1,
        store: store({ listRecentlyChecked: async () => new Set([beta.domain]), listRecordedChecked: async () => new Set([beta.domain]) }),
        indexCandidate: async candidate => { second.push(candidate.domain); return { status: "not_proven" }; },
      });
      await again(run);
      expect(second).toEqual([]);
    });

    it("still runs the recorded lane after a ladder host throttles", async () => {
      const meter = createReadMeter();
      const indexed: string[] = [];
      const sweep = sweepOf({
        enabled: () => true, concurrency: 1, meter,
        seed: [beta, gamma], recordedBoards: new Set([beta.domain, gamma.domain]),
        store: store({ listReachCandidates: async () => [as(acme, "reach")] }),
        indexCandidate: async candidate => {
          indexed.push(candidate.domain);
          if (candidate.domain === acme.domain) { meter.record("throttled"); return { status: "unavailable" }; }
          return { status: "added" };
        },
      });
      await expect(sweep(run)).resolves.toMatchObject({ processed: 3, added: 2 });
      expect(indexed).toEqual([acme.domain, beta.domain, gamma.domain]);
    });

    it("keeps seed order when a throttle stops the ladder before a recorded reach pick starts", async () => {
      const fam = { name: "Fam", domain: "famapp.in" };
      const seed = [gamma, delta, fam, beta];
      const meter = createReadMeter();
      const fake = store({
        listReachCandidates: async () => [as(acme, "reach"), as(fam, "reach", false)],
        listCoveredDomains: async domains => new Set(domains.filter(domain => domain === gamma.domain)),
        listRecordedChecked: async () => new Set([delta.domain]),
      });
      const indexed: [string, string, number | undefined][] = [];
      const sweep = sweepOf({
        enabled: () => true, concurrency: 1, meter, store: fake, discoverySource: null,
        seed, recordedBoards: new Set(seed.map(company => company.domain)), recordedLaneLimit: 1,
        indexCandidate: async (candidate, _now, context) => {
          indexed.push([candidate.domain, context.origin ?? "", context.dailyLimit]);
          if (candidate.domain === acme.domain) { meter.record("throttled"); return { status: "unavailable" }; }
          return { status: "added" };
        },
      });
      await expect(sweep(run)).resolves.toEqual({ processed: 2, added: 1, failed: 0 });
      expect(indexed).toEqual([[acme.domain, "reach", JOBS_INDEX_DAILY_ADDITION_LIMIT], [fam.domain, "seed", JOBS_INDEX_CAP_CEILING]]);
      expect(fake.laneChecks).toEqual([fam.domain]);
    });

    it("does not retry a failed reach check or spend the next seed's lane slot on it", async () => {
      const fake = store({ listReachCandidates: async () => [as(beta, "reach")] });
      const indexCandidate = vi.fn(added).mockRejectedValueOnce(new Error("check failed"));
      const sweep = sweepOf({
        enabled: () => true, concurrency: 1, store: fake, discoverySource: null, indexCandidate,
        seed: [beta, gamma], recordedBoards: recorded, recordedLaneLimit: 1,
      });
      await expect(sweep(run)).resolves.toMatchObject({ processed: 2, added: 1, failed: 1 });
      expect(indexCandidate).toHaveBeenNthCalledWith(1, beta, new Date(T0), { origin: "reach", nameTrusted: true, dailyLimit: JOBS_INDEX_DAILY_ADDITION_LIMIT });
      expect(fake.laneChecks).toEqual([gamma.domain]);
    });
  });

  it("never runs more checks at once than could still be additions under the cap", async () => {
    let inFlight = 0;
    let peak = 0;
    const many = Array.from({ length: 8 }, (_, i) => as({ name: `Company ${i}`, domain: `company${i}.com` }, "reach"));
    const sweep = sweepOf({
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
    const limited = sweepOf({
      enabled: () => true, concurrency: 3, checkLimit: 5, seed: [],
      store: store({ listReachCandidates: async () => many }),
      indexCandidate: async () => { inFlight += 1; peak = Math.max(peak, inFlight); await new Promise(resolve => setTimeout(resolve, 5)); inFlight -= 1; return { status: "not_proven" }; },
    });
    await expect(limited(run)).resolves.toMatchObject({ processed: 5, added: 0 });
    expect(peak).toBe(3);

    let now = 0;
    const budgeted = sweepOf({
      enabled: () => true, concurrency: 1, budgetMs: 1_000, clock: () => now, seed: [],
      store: store({ listReachCandidates: async () => many }),
      indexCandidate: async () => { now += 600; return { status: "not_proven" }; },
    });
    await expect(budgeted(run)).resolves.toMatchObject({ processed: 2 });
  });

  it("caches each answer that is not an addition, counts a store failure and carries on", async () => {
    const answers: Record<string, JobsIndexStatus | Error> = { "acme.com": "not_proven", "beta.io": "unavailable", "gamma.dev": new Error("db down"), "delta.co": "already_indexed" };
    const fake = store({ listReachCandidates: async () => [acme, beta, gamma, delta].map(company => as(company, "reach")) });
    const sweep = sweepOf({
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
    const sweep = sweepOf({
      enabled: () => true, concurrency: 1, seed: [],
      store: store({ listReachCandidates: async () => [acme, beta, gamma].map(company => as(company, "reach")) }),
      indexCandidate: async candidate => { indexed.push(candidate.domain); return { status: "daily_cap" }; },
    });
    await expect(sweep(run)).resolves.toMatchObject({ processed: 1, added: 0 });
    expect(indexed).toEqual(["acme.com"]);
  });

  it("reads today's cap from the D-465 (5) ladder of recorded runs and hands it to every admission", async () => {
    // A clean week of runs at 200 a day steps the cap to 1,000, so 200 additions today no longer stop the sweep.
    const week: JobsIndexRunRecord[] = Array.from({ length: 24 * 7 + 1 }, (_, i) => ({ at: T0 - i * 3_600_000, cap: 200, reads: 20, failed: 0, throttled: 0 }));
    const limits: (number | undefined)[] = [];
    const sweep = sweepOf({
      enabled: () => true, seed: [],
      store: store({ listRunRecords: async () => week, countDailyAdditions: async () => JOBS_INDEX_DAILY_ADDITION_LIMIT, listReachCandidates: async () => [as(acme, "reach")] }),
      indexCandidate: async (_candidate, _now, context) => { limits.push(context.dailyLimit); return { status: "added" }; },
    });
    await expect(sweep(run)).resolves.toMatchObject({ processed: 1, added: 1 });
    expect(limits).toEqual([1000]);

    // With no history the cap is 200; a run checks 20 companies at 200 and 84 at 1,000.
    const many = Array.from({ length: 120 }, (_, i) => as({ name: `Company ${i}`, domain: `company${i}.com` }, "reach"));
    const at200 = sweepOf({ enabled: () => true, seed: [], store: store({ listReachCandidates: async () => many }), indexCandidate: async () => ({ status: "not_proven" }) });
    await expect(at200(run)).resolves.toMatchObject({ processed: 20 });
    const at1000 = sweepOf({ enabled: () => true, seed: [], store: store({ listRunRecords: async () => week, listReachCandidates: async () => many }), indexCandidate: async () => ({ status: "not_proven" }) });
    await expect(at1000(run)).resolves.toMatchObject({ processed: 84 });
  });

  it("records a run's cap and read outcomes as ladder evidence, and nothing for a run that sent no request", async () => {
    const meter = createReadMeter();
    const fake = store({ listReachCandidates: async () => [as(acme, "reach"), as(beta, "reach")] });
    const sweep = sweepOf({
      enabled: () => true, concurrency: 1, seed: [], store: fake, meter,
      indexCandidate: async () => { meter.record("answered"); meter.record("answered"); meter.record("failed"); return { status: "not_proven" }; },
    });
    await sweep(run);
    expect(fake.runs).toEqual([{ at: T0, cap: 200, reads: 6, failed: 2, throttled: 0 }]);
    // The next run starts its count again.
    await sweep({ ...run, nowMs: T0 + 3_600_000 });
    expect(fake.runs[1]).toEqual({ at: T0 + 3_600_000, cap: 200, reads: 6, failed: 2, throttled: 0 });

    const quiet = store({ listReachCandidates: async () => [as(acme, "reach")] });
    await sweepOf({ enabled: () => true, seed: [], store: quiet, indexCandidate: async () => ({ status: "not_proven" }) })(run);
    expect(quiet.runs).toEqual([]);
  });

  it("starts no new check after a host answered 429 or 403 in this run", async () => {
    const meter = createReadMeter();
    const indexed: string[] = [];
    const fake = store({ listReachCandidates: async () => [acme, beta, gamma].map(company => as(company, "reach")) });
    const sweep = sweepOf({
      enabled: () => true, concurrency: 1, seed: [], store: fake, meter,
      indexCandidate: async candidate => { indexed.push(candidate.domain); meter.record(candidate.domain === "beta.io" ? "throttled" : "answered"); return { status: "unavailable" }; },
    });
    await expect(sweep(run)).resolves.toMatchObject({ processed: 2 });
    expect(indexed).toEqual(["acme.com", "beta.io"]);
    expect(fake.runs).toEqual([{ at: T0, cap: 200, reads: 2, failed: 0, throttled: 1 }]);
  });

  it("gives a nameless candidate the company lookup's name, one lookup at a time, and never a trusted name's", async () => {
    let inFlight = 0;
    let peak = 0;
    const looked: string[] = [];
    const indexed: [string, string, boolean | undefined][] = [];
    const sweep = createJobsIndexSweep({
      enabled: () => true, concurrency: 3, seed: [],
      store: store({ listReachCandidates: async () => [as({ name: "notion", domain: "notion.so" }, "reach", false), as(beta, "reach", false), as(gamma, "reach", false), as(acme, "reach")] }),
      resolveName: async candidate => {
        looked.push(candidate.domain);
        inFlight += 1; peak = Math.max(peak, inFlight);
        await new Promise(resolve => setTimeout(resolve, 5));
        inFlight -= 1;
        if (candidate.domain === "gamma.dev") throw new Error("lookup down");
        return candidate.domain === "notion.so" ? "Notion" : null;
      },
      indexCandidate: async (candidate, _now, context) => { indexed.push([candidate.domain, candidate.name, context.nameTrusted]); return { status: "not_proven" }; },
    });
    await sweep(run);
    expect(peak).toBe(1);
    expect(looked.sort()).toEqual(["beta.io", "gamma.dev", "notion.so"]);
    expect(indexed.sort()).toEqual([["acme.com", "Acme", true], ["beta.io", "Beta", false], ["gamma.dev", "Gamma", false], ["notion.so", "Notion", true]]);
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

describe("company name lookup for nameless candidates", () => {
  const found = (domain: string, name: string) => ({ name, domain });
  it("keeps a name only from an exact official-domain match, asking by the domain label first", async () => {
    const queries: string[] = [];
    const resolve = createDiscoveryNameResolver(async query => {
      queries.push(query);
      if (query === "notion") return { companies: [found("notion.com", "Notion Capital"), found("notion.so", "Notion")], degraded: false };
      return { companies: [], degraded: false };
    });
    await expect(resolve(as({ name: "Notion Labs", domain: "notion.so" }, "suggestion", false))).resolves.toBe("Notion");
    expect(queries).toEqual(["notion"]);
    await expect(resolve(as({ name: "Notion Labs", domain: "notion-labs.io" }, "suggestion", false))).resolves.toBeNull();
    expect(queries.slice(1)).toEqual(["notion-labs", "Notion Labs"]);
  });

  it("stops at a degraded answer and leaves the name untrusted", async () => {
    const discover = vi.fn(async () => ({ companies: [found("other.com", "Other")], degraded: true }));
    await expect(createDiscoveryNameResolver(discover)(as({ name: "Acme Corp", domain: "acme.com" }, "suggestion", false))).resolves.toBeNull();
    expect(discover).toHaveBeenCalledTimes(1);
  });
});

describe("one request at a time per host, counted, and backing off on 429 or 403", () => {
  const ok: GuardedFetchResult = { ok: true, payload: {}, bytes: 2 };
  it("classifies every guarded answer, and counts nothing that was never sent", () => {
    expect(readOutcome(ok)).toBe("answered");
    expect(readOutcome({ ok: false, reason: "http_error", status: 404 })).toBe("answered");
    expect(readOutcome({ ok: false, reason: "redirect_refused", status: 302 })).toBe("answered");
    expect(readOutcome({ ok: false, reason: "http_error", status: 429 })).toBe("throttled");
    expect(readOutcome({ ok: false, reason: "http_error", status: 403 })).toBe("throttled");
    for (const failed of [{ reason: "http_error", status: 503 }, { reason: "network_error" }, { reason: "over_cap" }, { reason: "invalid_json" }] as const) {
      expect(readOutcome({ ok: false, ...failed })).toBe("failed");
    }
    for (const unsent of ["refused_host", "invalid_input", "unsafe_destination"] as const) expect(readOutcome({ ok: false, reason: unsent })).toBeNull();
  });

  it("never overlaps two requests to one host, while other hosts go on", async () => {
    const guard = createHostGuard({ pace: async () => undefined });
    const open = new Map<string, number>();
    const peaks = new Map<string, number>();
    const send = (host: string) => guard.exclusive(host, () => guard.request(host, 0, async () => {
      open.set(host, (open.get(host) ?? 0) + 1);
      peaks.set(host, Math.max(peaks.get(host) ?? 0, open.get(host) ?? 0));
      await new Promise(resolve => setTimeout(resolve, 5));
      open.set(host, (open.get(host) ?? 0) - 1);
      return ok;
    }));
    await Promise.all([send("a.example.com"), send("a.example.com"), send("a.example.com"), send("b.example.com")]);
    expect(peaks.get("a.example.com")).toBe(1);
    expect(peaks.get("b.example.com")).toBe(1);
  });

  it("leaves a host that answered 429 or 403 alone for an hour, and counts each read", async () => {
    let now = 0;
    const meter = createReadMeter();
    const guard = createHostGuard({ pace: async () => undefined, meter, now: () => now });
    const send = vi.fn(async (): Promise<GuardedFetchResult> => ({ ok: false, reason: "http_error", status: 429 }));
    await expect(guard.request("a.example.com", 0, send)).resolves.toEqual({ ok: false, reason: "http_error", status: 429 });
    await expect(guard.request("a.example.com", 0, send)).resolves.toEqual({ ok: false, reason: "refused_host" });
    expect(send).toHaveBeenCalledTimes(1);
    await expect(guard.request("b.example.com", 0, async () => ok)).resolves.toEqual(ok);
    now = HOST_BACKOFF_MS - 1;
    await guard.request("a.example.com", 0, async () => ok);
    expect(meter.totals()).toEqual({ reads: 2, failed: 0, throttled: 1 });
    now = HOST_BACKOFF_MS + 1;
    await guard.request("a.example.com", 0, async () => ({ ok: false, reason: "http_error", status: 403 }) as GuardedFetchResult);
    expect(meter.totals()).toEqual({ reads: 3, failed: 0, throttled: 2 });
    meter.reset();
    expect(meter.totals()).toEqual({ reads: 0, failed: 0, throttled: 0 });
  });

  it("reads a 429 or 403 robots.txt as unreachable, so the board is never read", async () => {
    for (const status of [429, 403]) {
      const gate = createRobotsGate({ fetchText: async () => ({ ok: false, reason: "http_error", status }) });
      const base: BoardIo = { json: vi.fn(async () => ok), text: vi.fn(async () => ({ ok: true as const, text: "", bytes: 0 })), leverPace: async () => undefined };
      const io = createPoliteBoardIo(base, gate, async () => undefined);
      await expect(io.json("https://h.example.com/v1/x", "h.example.com")).resolves.toEqual({ ok: false, reason: "refused_host" });
      expect(base.json).not.toHaveBeenCalled();
    }
  });

  it("names SkipWait's crawler with a contact URL, under the token robots.txt groups are read for", () => {
    expect(JOB_SOURCE_USER_AGENT).toMatch(/\(\+https:\/\/skipwait\.me\/[a-z]+\)$/);
    expect(JOB_SOURCE_USER_AGENT.split(" ")[0]?.toLowerCase().startsWith(JOBS_INDEX_ROBOTS_AGENT)).toBe(true);
    expect(parseRobots(`User-agent: *\nDisallow: /\n\nUser-agent: ${JOB_SOURCE_USER_AGENT.split(" ")[0]}\nAllow: /\n`).rules).toEqual([{ allow: true, path: "/" }]);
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

  it("keeps run rows as ladder evidence for 30 days, skipping malformed ones", async () => {
    const runRow = (id: number, ageMs: number, metadata: string): Row => ({ id, actorUserId: null, action: JOBS_INDEX_RUN_ACTION, outcome: "success", resourceType: "jobs_index_run", resourceId: null, companyDomain: null, metadata, createdAt: new Date(T0 - ageMs) });
    const { fixture, sweepStore } = fixtureWith([[operationalActivityLogs, [
      runRow(1, 40 * DAY, '{"cap":200,"reads":5,"failed":0,"throttled":0}'),
      runRow(2, 2 * DAY, '{"cap":200,"reads":5,"failed":1,"throttled":0}'),
      runRow(3, DAY, "not json"),
      runRow(4, DAY, '{"cap":300,"reads":5,"failed":0,"throttled":0}'),
    ]]]);
    await sweepStore.recordRun({ at: T0 + 500, cap: 1000, reads: 9, failed: 0, throttled: 1 });
    expect(fixture.rows(operationalActivityLogs).at(-1)).toEqual(expect.objectContaining({
      actorUserId: null, action: JOBS_INDEX_RUN_ACTION, outcome: "success", resourceType: "jobs_index_run", companyDomain: null, metadata: '{"cap":1000,"reads":9,"failed":0,"throttled":1}', createdAt: new Date(T0),
    }));
    expect(await sweepStore.listRunRecords(T0)).toEqual([
      { at: T0 - 2 * DAY, cap: 200, reads: 5, failed: 1, throttled: 0 },
      { at: T0, cap: 1000, reads: 9, failed: 0, throttled: 1 },
    ]);
    await expect(sweepStore.recordRun({ at: T0, cap: 1000, reads: 1, failed: 1, throttled: 1 })).rejects.toThrow();
    await sweepStore.pruneChecks(T0);
    expect(fixture.rows(operationalActivityLogs).map(row => row.id)).not.toContain(1);
  });
});

describe("discovery composition in the jobs-index sweep (D-465 §7)", () => {
  const discoveryItem = (id: number, liveJobCount: number | null = null) => ({ candidateId: id, liveJobCount, firstSeen: "2026-12-01T00:00:00.000Z", id });

  it("places discovery after reach and suggestions, before directory gaps and seed, and admits through the shared cap", async () => {
    const order: string[] = [];
    const added = vi.fn(async (candidate: { name: string; domain: string }) => { order.push(candidate.domain); return { status: "added" as const }; });
    const sweep = sweepOf({
      enabled: () => true, concurrency: 1, discoveryEnabled: () => true,
      store: store({
        listReachCandidates: async () => [as(acme, "reach")],
        listSuggestionCandidates: async () => [as(beta, "suggestion", false)],
        listDirectoryGaps: async () => [as(gamma, "directory")],
      }),
      seed: [delta], indexCandidate: added,
      discoverySource: {
        list: async () => [discoveryItem(9, 3), discoveryItem(4, null)],
        index: async item => { order.push(`discovery:${item.candidateId}`); return { status: "added" }; },
      },
    });
    expect(await sweep(run)).toMatchObject({ processed: 6, added: 6, failed: 0 });
    expect(order).toEqual(["acme.com", "beta.io", "discovery:9", "discovery:4", "gamma.dev", "delta.co"]);
  });

  it("does not call the discovery source at all when discovery is switched off", async () => {
    const list = vi.fn(async () => { throw new Error("discovery must not be read while off"); });
    const sweep = sweepOf({
      enabled: () => true, concurrency: 1, discoveryEnabled: () => false, seed: [],
      discoverySource: { list, index: async () => { throw new Error("no"); } },
      store: store({ listReachCandidates: async () => [as(acme, "reach")] }),
      indexCandidate: async () => ({ status: "added" }),
    });
    expect(await sweep(run)).toMatchObject({ processed: 1, added: 1, failed: 0 });
    expect(list).not.toHaveBeenCalled();
  });

  it("keeps discovery enabled default off and tolerates a discovery list failure without losing other sources", async () => {
    const sweep = sweepOf({
      enabled: () => true, concurrency: 1, discoveryEnabled: () => true, seed: [],
      discoverySource: { list: async () => { throw new Error("storage down"); }, index: async () => { throw new Error("no"); } },
      store: store({ listReachCandidates: async () => [as(acme, "reach")] }),
      indexCandidate: async () => ({ status: "added" }),
    });
    expect(await sweep(run)).toMatchObject({ processed: 1, added: 1, failed: 0 });
  });

  it("never gives a discovery candidate a second read once the daily cap is reached", async () => {
    const index = vi.fn(async () => ({ status: "added" as const }));
    const sweep = sweepOf({
      enabled: () => true, concurrency: 1, discoveryEnabled: () => true, seed: [],
      discoverySource: { list: async () => [discoveryItem(1, 1), discoveryItem(2, 2)], index },
      store: store({ listReachCandidates: async () => [as(acme, "reach")], countDailyAdditions: async () => JOBS_INDEX_DAILY_ADDITION_LIMIT - 1 }),
      indexCandidate: async () => ({ status: "added" }),
    });
    expect(await sweep(run)).toMatchObject({ added: 1, failed: 0 });
    expect(index).not.toHaveBeenCalled();
  });
});

describe("discovery fast lane (D-608)", () => {
  const discoveryItem = (id: number, liveJobCount: number | null = null) => ({ candidateId: id, liveJobCount, firstSeen: "2026-12-01T00:00:00.000Z", id });
  /** A discovery candidate whose board already passed the D-424 (3) proof in the discovery step. */
  const proofedItem = (id: number, liveJobCount = 1) => ({ ...discoveryItem(id, liveJobCount), proofed: true });

  it("checks a proofed discovery candidate in the recorded lane against the ceiling while the ladder step is full", async () => {
    const listReachCandidates = vi.fn(async () => [as(acme, "reach")]);
    const list = vi.fn(async () => [proofedItem(7), discoveryItem(8)]);
    const calls: [number, number | undefined][] = [];
    const sweep = sweepOf({
      enabled: () => true, concurrency: 1, discoveryEnabled: () => true, seed: [],
      store: store({ listReachCandidates, countDailyAdditions: async () => JOBS_INDEX_DAILY_ADDITION_LIMIT }),
      discoverySource: {
        list,
        index: async (item, _now, context) => { calls.push([item.candidateId, context.dailyLimit]); return { status: "added" }; },
      },
    });
    await expect(sweep(run)).resolves.toMatchObject({ processed: 1, added: 1, failed: 0 });
    expect(listReachCandidates).not.toHaveBeenCalled();
    // The proofed board is listed and read in the D-607 lane against the ceiling; the unproven one waits on the full ladder.
    expect(list).toHaveBeenCalledTimes(1);
    expect(calls).toEqual([[7, JOBS_INDEX_CAP_CEILING]]);
  });

  it("keeps an unproven discovery candidate on the ladder's own cap", async () => {
    const calls: [number, number | undefined][] = [];
    const sweep = sweepOf({
      enabled: () => true, concurrency: 1, discoveryEnabled: () => true, seed: [],
      store: store({ countDailyAdditions: async () => 100 }),
      discoverySource: {
        list: async () => [discoveryItem(8)],
        index: async (item, _now, context) => { calls.push([item.candidateId, context.dailyLimit]); return { status: "not_proven" }; },
      },
    });
    await expect(sweep(run)).resolves.toMatchObject({ processed: 1, added: 0, failed: 0 });
    expect(calls).toEqual([[8, JOBS_INDEX_DAILY_ADDITION_LIMIT]]);
  });

  it("counts only non-lane admissions on the ladder, so seekers' searched companies keep their whole step", async () => {
    const limits: [string, number | undefined][] = [];
    const sweep = sweepOf({
      enabled: () => true, concurrency: 1, discoveryEnabled: () => true, seed: [],
      store: store({
        listReachCandidates: async () => [as(acme, "reach")],
        countDailyAdditions: async () => 300, countDailySeedAdditions: async () => 100, countDailyDiscoveryLaneAdditions: async () => 150,
      }),
      indexCandidate: async (candidate, _now, context) => { limits.push([candidate.domain, context.dailyLimit]); return { status: "not_proven" }; },
      discoverySource: {
        list: async () => [proofedItem(7)],
        index: async (item, _now, context) => { limits.push([`discovery:${item.candidateId}`, context.dailyLimit]); return { status: "not_proven" }; },
      },
    });
    await sweep(run);
    // 50 non-lane additions of 200: the ladder keeps its whole step, handed over with today's 250 lane admissions;
    // the proofed discovery candidate is checked against the ceiling.
    expect(limits).toEqual([["acme.com", 450], ["discovery:7", JOBS_INDEX_CAP_CEILING]]);
  });

  it("checks proofed discovery candidates after the recorded seed boards, inside the same lane limit", async () => {
    const calls: string[] = [];
    const seed = [beta, gamma];
    const sweep = sweepOf({
      enabled: () => true, concurrency: 1, discoveryEnabled: () => true, seed,
      recordedBoards: new Set([beta.domain, gamma.domain]), recordedLaneLimit: 2,
      store: store({ countDailyAdditions: async () => JOBS_INDEX_DAILY_ADDITION_LIMIT }),
      discoverySource: {
        list: async () => [proofedItem(7)],
        index: async item => { calls.push(`discovery:${item.candidateId}`); return { status: "added" }; },
      },
      indexCandidate: async candidate => { calls.push(candidate.domain); return { status: "added" }; },
    });
    await expect(sweep(run)).resolves.toMatchObject({ processed: 2, added: 2, failed: 0 });
    expect(calls).toEqual(["beta.io", "gamma.dev"]);
  });

  it("marks a discovery candidate whose board already passed the proof in the discovery step", async () => {
    const candidateRow = (id: number, over: Row = {}): Row => ({
      id: BigInt(id), source: "common_crawl", provider: "personio", token: `board${id}`, boardUrl: `https://board${id}.jobs.personio.de`,
      domain: null, name: null, entityId: null, employeeCount: null, conflictBoardUrl: null, conflictEntityId: null,
      firstSeen: new Date(T0 - 86_400_000), lastSeen: new Date(T0 - 86_400_000), lastTriedMonth: null,
      nextEligibleAt: new Date(T0 - 3_600_000), outcome: "pending", liveJobCount: null, liveJobObservedAt: null,
      resolvedDomain: null, resolvedName: null, proofProvider: null, proofToken: null, proofBoardUrl: null,
      leaseOwner: null, leaseUntil: null, fence: BigInt(0), lastError: null, ...over,
    });
    const fixture = createInMemoryDrizzle([[boardDiscoveryCandidates, [
      candidateRow(1, {
        outcome: "proving", lastTriedMonth: "2026-11", fence: BigInt(1), resolvedDomain: "acme.com", resolvedName: "Acme",
        proofProvider: "personio", proofToken: "board1", proofBoardUrl: "https://board1.jobs.personio.de",
      }),
      candidateRow(2),
      candidateRow(3),
    ]]] as never);
    const source = createDiscoveryIndexSource({
      enabled: () => true, database: async () => fixture.db as never, clock: () => new Date(T0), owner: () => "0123456789abcdef0123456789abcdef",
    });
    expect((await source.list(T0, 10)).map(candidate => [candidate.candidateId, candidate.proofed])).toEqual([[1, true], [2, false], [3, false]]);
  });
});

describe("jobs-index-sweep registration", () => {
  it("runs hourly, last in the tick, and once released reaches its store instead of skipping", async () => {
    const { SCHEDULED_JOBS } = await import("./scheduledJobRegistry");
    const job = SCHEDULED_JOBS[SCHEDULED_JOBS.length - 1];
    expect(job).toMatchObject({ name: "jobs-index-sweep", windowMs: 60 * 60_000, leaseMs: 10 * 60_000 });
    // No database in a unit run: the released sweep fails the window visibly, never a silent "flag_off".
    expect(process.env.DATABASE_URL).toBeUndefined();
    await expect(job.run(run)).rejects.toThrow("jobs index: database unavailable");
  });
});
