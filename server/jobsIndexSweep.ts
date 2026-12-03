// SEARCH-jobs-index (D-432 (3), ruling Dec 3): the hourly background sweep that grows the job catalog
// worldwide. Candidates, in order: companies seekers picked in search (reachCompanyDays, last 30 days, by
// resolved searches), seekers' company suggestions with a website, directory companies with no verified job
// source, then a curated list of well-known companies. A candidate with no trusted name gets one only from the
// D-423 company lookup's exact official-domain match. The daily cap comes from the D-465 (5) ladder (200, then
// 1,000, then 5,000), read from durable run rows; each run checks enough companies for that cap within two
// minutes and records its reads. Board reads honour each host's robots.txt (and its crawl delay) for the named
// user agent, go one at a time per host, and a 429 or 403 leaves the host alone for an hour and ends the run's
// new checks (D-452 (4)). A company's answer is cached (not proven: 30 days; unreachable: a day). Off while
// JOBS_INDEX_ENABLED is false.
import { and, desc, eq, gte, inArray, lt, sql } from "drizzle-orm";
import { z } from "zod";
import { companies, companyDomains, companyJobSources, companySuggestions, operationalActivityLogs } from "../drizzle/schema";
import {
  JOBS_INDEX_CANDIDATE_LIMIT,
  JOBS_INDEX_CHECKED_ACTION,
  JOBS_INDEX_CONCURRENCY,
  JOBS_INDEX_ENABLED,
  JOBS_INDEX_REACH_DAYS,
  JOBS_INDEX_RECHECK_NOT_PROVEN_DAYS,
  JOBS_INDEX_RECHECK_UNAVAILABLE_DAYS,
  JOBS_INDEX_RUN_ACTION,
  JOBS_INDEX_RUN_BUDGET_MS,
  JOBS_INDEX_RUN_RETENTION_DAYS,
  jobsIndexCandidateSchema,
  jobsIndexDailyCap,
  jobsIndexRunCheckLimit,
  jobsIndexRunRecordSchema,
  type JobsIndexCandidate,
  type JobsIndexOrigin,
  type JobsIndexRunRecord,
  type JobsIndexStatus,
  type JobsIndexSweepResult,
} from "../shared/jobsIndex";
import { reachCompanyKeySchema } from "../shared/reach";
import { discoverCompanies, domainFromOfficialUrl } from "./companyDiscovery";
import { registrableDomain } from "./discoveredCompanyJobs";
import { guardedBoardIo, type BoardIo } from "./discoveredJobBoards";
import { getDb } from "./db";
import { countIndexAdditions, createBoardProof, createDrizzleJobsIndexStore, createJobsIndex, type JobsIndexContext } from "./jobsIndex";
import { fetchGuardedText, type GuardedFetchFailure, type GuardedFetchResult, type GuardedTextResult } from "./jobSources/fetch";
import type { JobRunContext } from "./scheduledJobRunner";

const DAY_MS = 86_400_000;

// ---------------------------------------------------------------- robots.txt and pacing

/** The product token our requests carry (JOB_SOURCE_USER_AGENT, server/jobSources/fetch.ts). */
export const JOBS_INDEX_ROBOTS_AGENT = "skipwait";
export const ROBOTS_MAX_BYTES = 512 * 1024;
export const ROBOTS_TTL_MS = DAY_MS;
export const ROBOTS_UNREACHABLE_TTL_MS = 60 * 60_000;
/** The least gap between two requests to one host, and the most a crawl delay may ask before the host is skipped. */
export const HOST_MIN_GAP_MS = 250;
export const ROBOTS_MAX_CRAWL_DELAY_MS = 10_000;
/** A host that answered 429 or 403 gets no request from the index for this long (D-452 (4)). */
export const HOST_BACKOFF_MS = 60 * 60_000;
/** Answers to robots.txt that mean "not now" or "not you", never "no file": the host is treated as unreachable. */
const ROBOTS_REFUSAL_STATUSES: ReadonlySet<number> = new Set([403, 429]);

export type RobotsRules = { rules: { allow: boolean; path: string }[]; crawlDelayMs: number };

/** RFC 9309: the group naming our product token, else every "*" group merged; comments, blank Disallow and unknown keys ignored. */
export function parseRobots(text: string, agent = JOBS_INDEX_ROBOTS_AGENT): RobotsRules {
  type Group = { agents: string[]; rules: { allow: boolean; path: string }[]; delays: number[] };
  const groups: Group[] = [];
  let current: Group | undefined;
  let lastWasAgent = false;
  for (const raw of text.split(/\r\n|\r|\n/)) {
    const line = raw.replace(/#.*/, "").trim();
    const colon = line.indexOf(":");
    if (colon < 0) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (key === "user-agent") {
      if (!current || !lastWasAgent) { current = { agents: [], rules: [], delays: [] }; groups.push(current); }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (!current) continue;
    if ((key === "allow" || key === "disallow") && value) current.rules.push({ allow: key === "allow", path: value });
    if (key === "crawl-delay" && /^\d+(\.\d+)?$/.test(value)) current.delays.push(Math.round(Number(value) * 1000));
  }
  const own = groups.filter(group => group.agents.some(name => name === agent || name.startsWith(`${agent}.`) || name.startsWith(`${agent}/`)));
  const chosen = own.length > 0 ? own : groups.filter(group => group.agents.includes("*"));
  return { rules: chosen.flatMap(group => group.rules), crawlDelayMs: Math.max(0, ...chosen.flatMap(group => group.delays)) };
}

function patternMatches(pattern: string, path: string): boolean {
  const anchored = pattern.endsWith("$");
  const body = (anchored ? pattern.slice(0, -1) : pattern).split("*").map(part => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*");
  return new RegExp(`^${body}${anchored ? "$" : ""}`).test(path);
}

/** The longest matching rule wins; on a tie, Allow wins; no match allows. */
export function robotsAllows(robots: RobotsRules, pathAndQuery: string): boolean {
  let best: { allow: boolean; length: number } | undefined;
  for (const rule of robots.rules) {
    if (!patternMatches(rule.path, pathAndQuery)) continue;
    if (!best || rule.path.length > best.length || (rule.path.length === best.length && rule.allow)) best = { allow: rule.allow, length: rule.path.length };
  }
  return best?.allow ?? true;
}

export type RobotsVerdict = { allowed: true; delayMs: number } | { allowed: false };
export type RobotsGate = { check(url: string, host: string): Promise<RobotsVerdict> };

/**
 * One robots.txt read per host per day. A missing file (a 4xx other than 403 or 429) allows everything;
 * an unreachable or refusing one (403, 429, 5xx, network, redirect, oversize) allows nothing for an hour
 * (RFC 9309 2.3.1, read conservatively so a throttled host is never crawled).
 */
export function createRobotsGate(deps: { fetchText?: (url: string, host: string) => Promise<GuardedTextResult>; now?: () => number } = {}): RobotsGate {
  const fetchText = deps.fetchText ?? ((url, host) => fetchGuardedText(url, { allowedHost: host, maxBytes: ROBOTS_MAX_BYTES }));
  const now = deps.now ?? Date.now;
  const cache = new Map<string, { until: number; robots: RobotsRules | null }>();
  const inflight = new Map<string, Promise<RobotsRules | null>>();
  const load = async (host: string): Promise<RobotsRules | null> => {
    const held = cache.get(host);
    if (held && held.until > now()) return held.robots;
    const pending = inflight.get(host);
    if (pending) return pending;
    const run = (async () => {
      let result: GuardedTextResult;
      try { result = await fetchText(`https://${host}/robots.txt`, host); } catch { result = { ok: false, reason: "network_error" }; }
      const missing = !result.ok && result.reason === "http_error" && result.status !== undefined && result.status >= 400 && result.status < 500
        && !ROBOTS_REFUSAL_STATUSES.has(result.status);
      const robots = result.ok ? parseRobots(result.text) : missing ? { rules: [], crawlDelayMs: 0 } : null;
      cache.set(host, { until: now() + (robots ? ROBOTS_TTL_MS : ROBOTS_UNREACHABLE_TTL_MS), robots });
      return robots;
    })().finally(() => inflight.delete(host));
    inflight.set(host, run);
    return run;
  };
  return {
    async check(url, host) {
      let target: URL;
      try { target = new URL(url); } catch { return { allowed: false }; }
      if (target.hostname !== host) return { allowed: false };
      const robots = await load(host);
      if (!robots || robots.crawlDelayMs > ROBOTS_MAX_CRAWL_DELAY_MS || !robotsAllows(robots, `${target.pathname}${target.search}`)) return { allowed: false };
      return { allowed: true, delayMs: Math.max(HOST_MIN_GAP_MS, robots.crawlDelayMs) };
    },
  };
}

/** Reserves each host's next request slot synchronously, so concurrent checks never burst one host. */
export function createHostPacer(deps: { now?: () => number; sleep?: (ms: number) => Promise<void> } = {}) {
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? (ms => new Promise<void>(resolve => setTimeout(resolve, ms)));
  const next = new Map<string, number>();
  return async (host: string, gapMs: number): Promise<void> => {
    const at = Math.max(now(), next.get(host) ?? 0);
    next.set(host, at + gapMs);
    const wait = at - now();
    if (wait > 0) await sleep(wait);
  };
}

const robotsRefused: GuardedFetchFailure = { ok: false, reason: "refused_host" };

/** How one sent request ended, for the D-465 (5) ladder; null when no request left (refused before sending). */
export type ReadOutcome = "answered" | "failed" | "throttled";
export function readOutcome(result: GuardedFetchResult | GuardedTextResult): ReadOutcome | null {
  if (result.ok) return "answered";
  switch (result.reason) {
    case "http_error":
      if (result.status === 429 || result.status === 403) return "throttled";
      return result.status === undefined || result.status >= 500 ? "failed" : "answered";
    case "redirect_refused":
      return "answered";
    case "network_error":
    case "over_cap":
    case "invalid_json":
      return "failed";
    case "refused_host":
    case "invalid_input":
    case "unsafe_destination":
      return null;
  }
}

export type ReadTotals = { reads: number; failed: number; throttled: number };
/** Counts one run's sent requests; the sweep resets it at the start of each run. */
export type ReadMeter = { record(outcome: ReadOutcome): void; reset(): void; totals(): ReadTotals };
export function createReadMeter(): ReadMeter {
  let totals: ReadTotals = { reads: 0, failed: 0, throttled: 0 };
  return {
    record(outcome) {
      totals = { reads: totals.reads + 1, failed: totals.failed + (outcome === "failed" ? 1 : 0), throttled: totals.throttled + (outcome === "throttled" ? 1 : 0) };
    },
    reset() { totals = { reads: 0, failed: 0, throttled: 0 }; },
    totals: () => ({ ...totals }),
  };
}

export type HostGuard = {
  /** Runs one host's requests one at a time, in order (a robots.txt read inside uses `request` only). */
  exclusive<T>(host: string, task: () => Promise<T>): Promise<T>;
  /** Sends one request unless the host is backing off: paced, counted, and a 429 or 403 backs the host off. */
  request<T extends GuardedFetchResult | GuardedTextResult>(host: string, gapMs: number, send: () => Promise<T>): Promise<T | GuardedFetchFailure>;
};

export function createHostGuard(deps: { pace: (host: string, gapMs: number) => Promise<void>; meter?: ReadMeter; now?: () => number; backoffMs?: number }): HostGuard {
  const now = deps.now ?? Date.now;
  const backoffMs = deps.backoffMs ?? HOST_BACKOFF_MS;
  const backedOffUntil = new Map<string, number>();
  const tails = new Map<string, Promise<void>>();
  return {
    exclusive(host, task) {
      const previous = tails.get(host) ?? Promise.resolve();
      const result = previous.then(task);
      const tail = result.then(() => undefined, () => undefined);
      tails.set(host, tail);
      void tail.then(() => { if (tails.get(host) === tail) tails.delete(host); });
      return result;
    },
    async request<T extends GuardedFetchResult | GuardedTextResult>(host: string, gapMs: number, send: () => Promise<T>): Promise<T | GuardedFetchFailure> {
      if ((backedOffUntil.get(host) ?? 0) > now()) return robotsRefused;
      await deps.pace(host, gapMs);
      let result: T;
      try { result = await send(); } catch (error) {
        deps.meter?.record("failed");
        throw error;
      }
      const outcome = readOutcome(result);
      if (outcome) deps.meter?.record(outcome);
      if (outcome === "throttled") backedOffUntil.set(host, now() + backoffMs);
      return result;
    },
  };
}

/**
 * The board reader the sweep uses: one request at a time per host; robots first, then the host's pace and
 * any back-off, then the guarded fetch. Takes a host guard, or a pacer for a guard of its own.
 */
export function createPoliteBoardIo(base: BoardIo, robots: RobotsGate, guardOrPace: HostGuard | ((host: string, gapMs: number) => Promise<void>)): BoardIo {
  const guard = typeof guardOrPace === "function" ? createHostGuard({ pace: guardOrPace }) : guardOrPace;
  const polite = <T extends GuardedFetchResult | GuardedTextResult>(url: string, host: string, send: () => Promise<T>) =>
    guard.exclusive(host, async (): Promise<T | GuardedFetchFailure> => {
      const verdict = await robots.check(url, host);
      if (!verdict.allowed) return robotsRefused;
      return guard.request(host, verdict.delayMs, send);
    });
  return {
    json: (url, host) => polite(url, host, () => base.json(url, host)),
    text: (url, host) => polite(url, host, () => base.text(url, host)),
    leverPace: () => base.leverPace(),
  };
}

// ---------------------------------------------------------------- candidates

export type SweepCandidate = JobsIndexCandidate & { origin: JobsIndexOrigin; nameTrusted: boolean };

/**
 * Curated last-priority candidates: real companies and their official domains only. Nothing here asserts a
 * board; each is admitted only if a public board passes the D-424 (3) proof at check time.
 */
export const JOBS_INDEX_SEED: readonly JobsIndexCandidate[] = [
  { name: "Airbnb", domain: "airbnb.com" }, { name: "Figma", domain: "figma.com" }, { name: "Dropbox", domain: "dropbox.com" },
  { name: "Robinhood", domain: "robinhood.com" }, { name: "Reddit", domain: "reddit.com" }, { name: "Pinterest", domain: "pinterest.com" },
  { name: "Lyft", domain: "lyft.com" }, { name: "GitLab", domain: "gitlab.com" }, { name: "Cloudflare", domain: "cloudflare.com" },
  { name: "Datadog", domain: "datadoghq.com" }, { name: "Twilio", domain: "twilio.com" }, { name: "Okta", domain: "okta.com" },
  { name: "Asana", domain: "asana.com" }, { name: "Duolingo", domain: "duolingo.com" }, { name: "Instacart", domain: "instacart.com" },
  { name: "Databricks", domain: "databricks.com" }, { name: "Ramp", domain: "ramp.com" }, { name: "Linear", domain: "linear.app" },
  { name: "Vercel", domain: "vercel.com" }, { name: "Supabase", domain: "supabase.com" }, { name: "Plaid", domain: "plaid.com" },
  { name: "Palantir", domain: "palantir.com" }, { name: "Spotify", domain: "spotify.com" }, { name: "Anthropic", domain: "anthropic.com" },
  { name: "Notion", domain: "notion.so" }, { name: "Brex", domain: "brex.com" }, { name: "Gusto", domain: "gusto.com" },
  { name: "Affirm", domain: "affirm.com" }, { name: "Airtable", domain: "airtable.com" }, { name: "Webflow", domain: "webflow.com" },
  { name: "Samsara", domain: "samsara.com" }, { name: "Toast", domain: "toasttab.com" }, { name: "Monzo", domain: "monzo.com" },
  { name: "Coursera", domain: "coursera.org" }, { name: "Elastic", domain: "elastic.co" }, { name: "HashiCorp", domain: "hashicorp.com" },
  { name: "Cockroach Labs", domain: "cockroachlabs.com" }, { name: "Mixpanel", domain: "mixpanel.com" }, { name: "Amplitude", domain: "amplitude.com" },
  { name: "Grammarly", domain: "grammarly.com" }, { name: "Zapier", domain: "zapier.com" }, { name: "Retool", domain: "retool.com" },
  { name: "Scale AI", domain: "scale.com" }, { name: "Deel", domain: "deel.com" }, { name: "Chime", domain: "chime.com" },
  { name: "Squarespace", domain: "squarespace.com" }, { name: "Postman", domain: "postman.com" }, { name: "Canva", domain: "canva.com" },
  { name: "Wealthsimple", domain: "wealthsimple.com" }, { name: "Celonis", domain: "celonis.com" },
];

export type JobsIndexSweepStore = {
  countDailyAdditions(nowMs: number): Promise<number>;
  /** Domains checked recently enough that their cached answer still stands. */
  listRecentlyChecked(nowMs: number): Promise<Set<string>>;
  listReachCandidates(sinceDay: string, limit: number): Promise<SweepCandidate[]>;
  listSuggestionCandidates(limit: number): Promise<SweepCandidate[]>;
  listDirectoryGaps(limit: number): Promise<SweepCandidate[]>;
  /** Of these domains, those already indexed (an active source) or hidden in the directory. */
  listCoveredDomains(domains: string[]): Promise<Set<string>>;
  recordCheck(domain: string, status: JobsIndexStatus, nowMs: number): Promise<void>;
  /** Run rows from the last JOBS_INDEX_RUN_RETENTION_DAYS, the D-465 (5) ladder's evidence. */
  listRunRecords(nowMs: number): Promise<JobsIndexRunRecord[]>;
  recordRun(record: JobsIndexRunRecord): Promise<void>;
  /** Drops expired check answers and run rows. */
  pruneChecks(nowMs: number): Promise<void>;
};

type IndexCandidate = (candidate: JobsIndexCandidate, now: Date, context: JobsIndexContext) => Promise<{ status: JobsIndexStatus }>;

/** The company's own name for an official domain, or null when it cannot be told. */
export type ResolveName = (candidate: SweepCandidate) => Promise<string | null>;
type Discover = (query: string) => ReturnType<typeof discoverCompanies>;

/**
 * A search pick (domain only) or a seeker's suggestion carries no trusted name, and boards such as Notion's
 * prove by name under the domain label. Ask the D-423 company lookup (Wikidata, CC0; its own cache, cooldown
 * and breaker) for the domain's label, then for the given name, and keep a name only from a company whose
 * official domain is exactly this one. A degraded answer stops the lookup and leaves the name untrusted, so
 * only an on-domain board can prove it.
 */
export function createDiscoveryNameResolver(discover: Discover = query => discoverCompanies(query)): ResolveName {
  return async candidate => {
    const queries = Array.from(new Set([domainLabelName(candidate.domain), candidate.name].map(query => query.trim()).filter(query => query.length >= 2)));
    for (const query of queries) {
      const outcome = await discover(query);
      const match = outcome.companies.find(company => company.domain.trim().toLowerCase() === candidate.domain);
      if (match) return match.name;
      if (outcome.degraded) return null;
    }
    return null;
  };
}

export type JobsIndexSweepDeps = {
  enabled?: () => boolean;
  store?: JobsIndexSweepStore;
  indexCandidate?: IndexCandidate;
  /** Name lookups run one at a time, so the sweep never crowds out a seeker's own search. */
  resolveName?: ResolveName;
  /** Counts the run's sent requests (the production board reader records into it). */
  meter?: ReadMeter;
  seed?: readonly JobsIndexCandidate[];
  checkLimit?: number;
  concurrency?: number;
  budgetMs?: number;
  clock?: () => number;
};

/** Answers that are cached so the next run moves on; an added or already-indexed company is covered instead. */
const CACHED: ReadonlySet<JobsIndexStatus> = new Set<JobsIndexStatus>(["not_proven", "unavailable", "conflict", "hidden"]);

export function createJobsIndexSweep(deps: JobsIndexSweepDeps = {}) {
  const enabled = deps.enabled ?? (() => JOBS_INDEX_ENABLED);
  const concurrency = Math.max(1, deps.concurrency ?? JOBS_INDEX_CONCURRENCY);
  const budgetMs = deps.budgetMs ?? JOBS_INDEX_RUN_BUDGET_MS;
  const clock = deps.clock ?? Date.now;
  const seed = deps.seed ?? JOBS_INDEX_SEED;
  const meter = deps.meter ?? createReadMeter();
  const resolveName = deps.resolveName ?? createDiscoveryNameResolver();
  let lazyStore: JobsIndexSweepStore | undefined;
  let lazyIndex: IndexCandidate | undefined;
  const storeOf = () => (lazyStore ??= deps.store ?? createDrizzleSweepStore());
  const indexOf = (): IndexCandidate => (lazyIndex ??= deps.indexCandidate ?? defaultIndexCandidate(meter));

  return async (context: JobRunContext): Promise<JobsIndexSweepResult & { firstError?: unknown }> => {
    if (!enabled()) return { processed: 0, added: 0, failed: 0, skipped: "flag_off" };
    const store = storeOf();
    // D-465 (5): today's cap is read from the recorded runs, never set by hand.
    const { cap } = jobsIndexDailyCap(await store.listRunRecords(context.nowMs), context.nowMs);
    let remaining = cap - (await store.countDailyAdditions(context.nowMs));
    if (remaining <= 0) return { processed: 0, added: 0, failed: 0, skipped: "daily_cap" };
    const checkLimit = Math.min(deps.checkLimit ?? jobsIndexRunCheckLimit(cap), JOBS_INDEX_CANDIDATE_LIMIT);
    meter.reset();

    const checked = await store.listRecentlyChecked(context.nowMs);
    const picked: SweepCandidate[] = [];
    const seen = new Set<string>();
    const sinceDay = new Date(context.nowMs - JOBS_INDEX_REACH_DAYS * DAY_MS).toISOString().slice(0, 10);
    const sources: (() => Promise<SweepCandidate[]>)[] = [
      () => store.listReachCandidates(sinceDay, JOBS_INDEX_CANDIDATE_LIMIT),
      () => store.listSuggestionCandidates(JOBS_INDEX_CANDIDATE_LIMIT),
      () => store.listDirectoryGaps(JOBS_INDEX_CANDIDATE_LIMIT),
      async () => seed.map(company => ({ ...company, origin: "seed" as const, nameTrusted: true })),
    ];
    for (const read of sources) {
      if (picked.length >= checkLimit) break;
      const fresh = (await read()).filter(candidate => {
        if (seen.has(candidate.domain) || checked.has(candidate.domain)) return false;
        return jobsIndexCandidateSchema.safeParse({ name: candidate.name, domain: candidate.domain }).success;
      });
      const covered = fresh.length > 0 ? await store.listCoveredDomains(fresh.map(candidate => candidate.domain)) : new Set<string>();
      for (const candidate of fresh) {
        if (picked.length >= checkLimit) break;
        seen.add(candidate.domain);
        if (!covered.has(candidate.domain)) picked.push(candidate);
      }
    }

    const started = clock();
    const now = new Date(context.nowMs);
    const index = indexOf();
    let processed = 0;
    let added = 0;
    let failed = 0;
    let firstError: unknown;
    let lookups: Promise<unknown> = Promise.resolve();
    const withName = (candidate: SweepCandidate): Promise<SweepCandidate> => {
      if (candidate.nameTrusted) return Promise.resolve(candidate);
      const next = lookups.then(() => resolveName(candidate)).then(
        name => (name ? { ...candidate, name, nameTrusted: true } : candidate),
        () => candidate,
      );
      lookups = next;
      return next;
    };
    const check = async (picked: SweepCandidate) => {
      processed += 1;
      try {
        const candidate = await withName(picked);
        const { status } = await index({ name: candidate.name, domain: candidate.domain }, now, { origin: candidate.origin, nameTrusted: candidate.nameTrusted, dailyLimit: cap });
        if (status === "added") { added += 1; remaining -= 1; }
        if (status === "daily_cap") remaining = 0;
        if (CACHED.has(status)) await store.recordCheck(candidate.domain, status, context.nowMs);
      } catch (error) {
        failed += 1;
        firstError ??= error;
      }
    };
    // Start a check only while every running one could still be an addition inside today's cap, and none
    // after a host answered 429 or 403 this run (D-452 (4): back off, never push through).
    const running = new Set<Promise<void>>();
    for (const candidate of picked) {
      while (running.size > 0 && running.size >= Math.min(concurrency, remaining)) await Promise.race(running);
      if (remaining <= 0 || clock() - started >= budgetMs || meter.totals().throttled > 0) break;
      const task: Promise<void> = check(candidate).finally(() => running.delete(task));
      running.add(task);
    }
    await Promise.all(running);
    // The ladder's evidence: a run that sent requests records its cap and how they ended.
    const reads = meter.totals();
    if (reads.reads > 0) await store.recordRun({ at: context.nowMs, cap, ...reads });
    // Keeps the answer cache bounded; a failure here fails the window visibly (a retry re-checks nothing cached).
    await store.pruneChecks(context.nowMs);
    return { processed, added, failed, ...(firstError === undefined ? {} : { firstError }) };
  };
}

function defaultIndexCandidate(meter: ReadMeter): IndexCandidate {
  const guard = createHostGuard({ pace: createHostPacer(), meter });
  const robots = createRobotsGate({ fetchText: (url, host) => guard.request(host, HOST_MIN_GAP_MS, () => fetchGuardedText(url, { allowedHost: host, maxBytes: ROBOTS_MAX_BYTES })) });
  const io = createPoliteBoardIo(guardedBoardIo, robots, guard);
  const index = createJobsIndex({ store: createDrizzleJobsIndexStore(), lookup: createBoardProof({ io }) });
  return (candidate, now, context) => index.indexCandidate(candidate, now, context);
}

// ---------------------------------------------------------------- MySQL store

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;

function isMissingTable(error: unknown): boolean {
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current && typeof current === "object" && !seen.has(current)) {
    seen.add(current);
    const typed = current as { code?: unknown; errno?: unknown; cause?: unknown };
    if (typed.code === "ER_NO_SUCH_TABLE" || typed.errno === 1146) return true;
    current = typed.cause;
  }
  return false;
}

const reachRowsSchema = z.array(z.object({ companyKey: z.string(), searches: z.union([z.string(), z.number(), z.bigint()]) }));

/** A suggestion's website as an official domain, or undefined. Seekers type "acme.com" as often as a URL. */
export function suggestionDomain(website: string | null): string | undefined {
  const value = website?.trim();
  if (!value) return undefined;
  const host = domainFromOfficialUrl(/^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `https://${value}`);
  const parsed = host ? jobsIndexCandidateSchema.shape.domain.safeParse(registrableDomain(host)) : undefined;
  return parsed?.success ? parsed.data : undefined;
}

/** A trusted-name-free label for a domain-only candidate: its registrable label, used only to guess board slugs. */
const domainLabelName = (domain: string) => registrableDomain(domain).split(".")[0] || domain;

export function createDrizzleSweepStore(resolveDb: () => Promise<Db | null> = getDb): JobsIndexSweepStore {
  const requireDb = async () => {
    const db = await resolveDb();
    if (!db) throw new Error("jobs index: database unavailable");
    return db;
  };
  /** Listed directory companies with their primary domain, by id. */
  const directoryById = async (db: Db, ids: number[]) => {
    if (ids.length === 0) return new Map<number, { name: string; domain: string }>();
    const rows = await db.select({ id: companies.id, name: companies.name, status: companies.status }).from(companies).where(inArray(companies.id, ids));
    const domains = await db.select({ companyId: companyDomains.companyId, domain: companyDomains.domain, isPrimary: companyDomains.isPrimary }).from(companyDomains).where(inArray(companyDomains.companyId, ids));
    const out = new Map<number, { name: string; domain: string }>();
    for (const row of rows) {
      if (row.status !== "listed") continue;
      const own = domains.filter(domain => domain.companyId === row.id);
      const primary = own.find(domain => domain.isPrimary) ?? own[0];
      if (primary) out.set(row.id, { name: row.name, domain: primary.domain });
    }
    return out;
  };
  return {
    async countDailyAdditions(nowMs) {
      return countIndexAdditions(await requireDb(), nowMs);
    },
    async listRecentlyChecked(nowMs) {
      const db = await requireDb();
      const rows = await db.select({ domain: operationalActivityLogs.companyDomain, outcome: operationalActivityLogs.outcome, createdAt: operationalActivityLogs.createdAt })
        .from(operationalActivityLogs)
        .where(and(eq(operationalActivityLogs.action, JOBS_INDEX_CHECKED_ACTION), gte(operationalActivityLogs.createdAt, new Date(nowMs - JOBS_INDEX_RECHECK_NOT_PROVEN_DAYS * DAY_MS))));
      const unavailableSince = nowMs - JOBS_INDEX_RECHECK_UNAVAILABLE_DAYS * DAY_MS;
      return new Set(rows.flatMap(row => row.domain && (row.outcome !== "failure" || row.createdAt.getTime() >= unavailableSince) ? [row.domain] : []));
    },
    async listReachCandidates(sinceDay, limit) {
      const db = await requireDb();
      let rows: z.infer<typeof reachRowsSchema>;
      try {
        const [raw] = await db.execute(sql`SELECT companyKey, SUM(resolvedSearches) AS searches FROM reachCompanyDays WHERE dayUtc >= ${sinceDay} GROUP BY companyKey HAVING SUM(resolvedSearches) > 0 ORDER BY searches DESC, companyKey ASC LIMIT ${limit}`);
        rows = reachRowsSchema.parse(raw);
      } catch (error) {
        if (isMissingTable(error)) return [];
        throw error;
      }
      const keys = rows.flatMap(row => {
        const key = reachCompanyKeySchema.safeParse(row.companyKey);
        return key.success ? [key.data] : [];
      });
      const slugs = keys.filter(key => key.startsWith("directory:")).map(key => key.slice(10));
      const domains = keys.filter(key => key.startsWith("discovered:")).map(key => key.slice(11));
      const bySlug = new Map<string, { name: string; domain: string }>();
      if (slugs.length > 0) {
        const listed = await db.select({ id: companies.id, slug: companies.slug }).from(companies).where(inArray(companies.slug, slugs));
        const directory = await directoryById(db, listed.map(row => row.id));
        for (const row of listed) { const hit = directory.get(row.id); if (hit) bySlug.set(row.slug, hit); }
      }
      const byDomain = new Map<string, { name: string; domain: string }>();
      if (domains.length > 0) {
        const owned = await db.select({ companyId: companyDomains.companyId, domain: companyDomains.domain }).from(companyDomains).where(inArray(companyDomains.domain, domains));
        const directory = await directoryById(db, owned.map(row => row.companyId));
        for (const row of owned) { const hit = directory.get(row.companyId); if (hit) byDomain.set(row.domain, hit); }
      }
      return keys.flatMap((key): SweepCandidate[] => {
        if (key.startsWith("directory:")) {
          const hit = bySlug.get(key.slice(10));
          return hit ? [{ ...hit, origin: "reach", nameTrusted: true }] : [];
        }
        const domain = key.slice(11);
        const hit = byDomain.get(domain);
        return [hit ? { ...hit, origin: "reach", nameTrusted: true } : { name: domainLabelName(domain), domain, origin: "reach", nameTrusted: false }];
      });
    },
    async listSuggestionCandidates(limit) {
      const db = await requireDb();
      // Seeker demand (D-086): only the name and website are read, never who suggested it.
      const rows = await db.select({ id: companySuggestions.id, companyName: companySuggestions.companyName, website: companySuggestions.website })
        .from(companySuggestions).where(inArray(companySuggestions.status, ["open", "approved"]))
        .orderBy(desc(companySuggestions.id)).limit(1000);
      const demand = new Map<string, { name: string; votes: number; latest: number }>();
      for (const row of rows) {
        const domain = suggestionDomain(row.website);
        if (!domain) continue;
        const held = demand.get(domain);
        if (held) { held.votes += 1; held.latest = Math.max(held.latest, row.id); } else demand.set(domain, { name: row.companyName, votes: 1, latest: row.id });
      }
      return Array.from(demand.entries())
        .sort(([, a], [, b]) => b.votes - a.votes || b.latest - a.latest)
        .slice(0, limit)
        .map(([domain, entry]) => ({ name: entry.name.trim().slice(0, 160) || domainLabelName(domain), domain, origin: "suggestion" as const, nameTrusted: false }));
    },
    async listDirectoryGaps(limit) {
      const db = await requireDb();
      const listed = await db.select({ id: companies.id, sortOrder: companies.sortOrder }).from(companies).where(eq(companies.status, "listed")).limit(5000);
      const indexed = new Set((await db.select({ companyId: companyJobSources.companyId }).from(companyJobSources)
        .where(inArray(companyJobSources.status, ["verified", "failing"]))).map(row => row.companyId));
      const gaps = listed.filter(row => !indexed.has(row.id)).sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id).slice(0, limit);
      const directory = await directoryById(db, gaps.map(row => row.id));
      return gaps.flatMap(row => { const hit = directory.get(row.id); return hit ? [{ ...hit, origin: "directory" as const, nameTrusted: true }] : []; });
    },
    async listCoveredDomains(domains) {
      const db = await requireDb();
      if (domains.length === 0) return new Set();
      const owned = await db.select({ companyId: companyDomains.companyId, domain: companyDomains.domain }).from(companyDomains).where(inArray(companyDomains.domain, domains));
      if (owned.length === 0) return new Set();
      const ids = Array.from(new Set(owned.map(row => row.companyId)));
      const hidden = new Set((await db.select({ id: companies.id }).from(companies).where(and(inArray(companies.id, ids), eq(companies.status, "hidden")))).map(row => row.id));
      const indexed = new Set((await db.select({ companyId: companyJobSources.companyId }).from(companyJobSources)
        .where(and(inArray(companyJobSources.companyId, ids), inArray(companyJobSources.status, ["verified", "failing"])))).map(row => row.companyId));
      return new Set(owned.filter(row => hidden.has(row.companyId) || indexed.has(row.companyId)).map(row => row.domain));
    },
    async recordCheck(domain, status, nowMs) {
      const db = await requireDb();
      await db.insert(operationalActivityLogs).values({
        actorUserId: null, action: JOBS_INDEX_CHECKED_ACTION, outcome: status === "unavailable" ? "failure" : "denied",
        resourceType: "company_domain", companyDomain: domain, metadata: JSON.stringify({ status }),
        createdAt: new Date(Math.floor(nowMs / 1000) * 1000),
      });
    },
    async listRunRecords(nowMs) {
      const db = await requireDb();
      const rows = await db.select({ createdAt: operationalActivityLogs.createdAt, metadata: operationalActivityLogs.metadata })
        .from(operationalActivityLogs)
        .where(and(eq(operationalActivityLogs.action, JOBS_INDEX_RUN_ACTION), gte(operationalActivityLogs.createdAt, new Date(nowMs - JOBS_INDEX_RUN_RETENTION_DAYS * DAY_MS))));
      return rows.flatMap(row => {
        let metadata: unknown;
        try { metadata = JSON.parse(row.metadata ?? ""); } catch { return []; }
        const parsed = jobsIndexRunRecordSchema.safeParse({ ...(metadata && typeof metadata === "object" ? metadata : {}), at: row.createdAt.getTime() });
        return parsed.success ? [parsed.data] : [];
      });
    },
    async recordRun(record) {
      const db = await requireDb();
      const { cap, reads, failed, throttled } = jobsIndexRunRecordSchema.parse(record);
      await db.insert(operationalActivityLogs).values({
        actorUserId: null, action: JOBS_INDEX_RUN_ACTION, outcome: "success", resourceType: "jobs_index_run",
        metadata: JSON.stringify({ cap, reads, failed, throttled }), createdAt: new Date(Math.floor(record.at / 1000) * 1000),
      });
    },
    async pruneChecks(nowMs) {
      const db = await requireDb();
      await db.delete(operationalActivityLogs).where(and(eq(operationalActivityLogs.action, JOBS_INDEX_CHECKED_ACTION),
        lt(operationalActivityLogs.createdAt, new Date(nowMs - (JOBS_INDEX_RECHECK_NOT_PROVEN_DAYS + 1) * DAY_MS))));
      await db.delete(operationalActivityLogs).where(and(eq(operationalActivityLogs.action, JOBS_INDEX_RUN_ACTION),
        lt(operationalActivityLogs.createdAt, new Date(nowMs - (JOBS_INDEX_RUN_RETENTION_DAYS + 1) * DAY_MS))));
    },
  };
}
