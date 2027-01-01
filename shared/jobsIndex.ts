// SEARCH-jobs-index (D-432 (3)): the worldwide jobs index contract. A company whose public
// permitted catalog board passes the D-424 (3) ownership proof joins the directory from its
// official domain (D-423) with one machine-verified job source; the existing catalog sync then fills
// catalogJobs, so a job-title search reaches those jobs. Background only: a page view never crawls.
// Released by SEARCH-jobs-index-release (Dec 10 2026); nothing here names a person, a query or an account.
import { z } from "zod";
import { discoveredCompanySchema } from "./companies";

/**
 * On since SEARCH-jobs-index-release (real-MySQL admission, cap race, catalog sync and title-search proof in
 * e2e/jobs-index.e2e.ts). `false` is the rollback: the sweep then returns "flag_off" before it reads a
 * candidate or contacts a board, and already indexed boards keep syncing through job-catalog-sync.
 */
export const JOBS_INDEX_ENABLED = true;
/** New companies (verified sources) the index may add per UTC day at the ladder's first step, counted from durable audit rows. */
export const JOBS_INDEX_DAILY_ADDITION_LIMIT = 200;
/** Candidates one run may read from each source, and the most it may report as processed. */
export const JOBS_INDEX_CANDIDATE_LIMIT = 500;
/** The fewest companies an hourly run checks; a higher cap checks more (jobsIndexRunCheckLimit), within the run's time budget. */
export const JOBS_INDEX_RUN_CHECK_LIMIT = 20;
/** Companies probed at once; each provider host is also paced on its own. */
export const JOBS_INDEX_CONCURRENCY = 3;
/** A run starts no new check after this long. */
export const JOBS_INDEX_RUN_BUDGET_MS = 2 * 60_000;
/**
 * D-607: after the usual picks, each run also checks up to this many seed companies whose proven board is recorded
 * (server/jobsIndexSeedBoards.ts). Their admissions count against JOBS_INDEX_CAP_CEILING, not the ladder step.
 */
export const JOBS_INDEX_RECORDED_LANE_LIMIT = 100;
/** One company's whole proof (every board read) must finish within this, or nothing is written. */
export const JOBS_INDEX_CANDIDATE_DEADLINE_MS = 45_000;
/** Search picks from the last 30 days rank first. */
export const JOBS_INDEX_REACH_DAYS = 30;
/** A company whose boards answered and proved nothing is not re-read for 30 days. */
export const JOBS_INDEX_RECHECK_NOT_PROVEN_DAYS = 30;
/** A company whose boards could not be read is tried again the next day. */
export const JOBS_INDEX_RECHECK_UNAVAILABLE_DAYS = 1;
/** Machine marker carried in the source's evidence URL fragment (no new column, D-432 (3)). */
export const JOBS_INDEX_EVIDENCE_MARKER = "skipwait-jobs-index-proof-v1";
/** Audit actions (operationalActivityLogs): a company the index admitted (D-423 writes, system actor), one per
 * verified source added (the daily cap counts these), and one per checked company (the re-check cache). */
export const JOBS_INDEX_COMPANY_ADDED_ACTION = "jobs_index.company_added";
export const JOBS_INDEX_SOURCE_ADDED_ACTION = "jobs_index.source_added";
export const JOBS_INDEX_CHECKED_ACTION = "jobs_index.checked";

/**
 * D-607: the recorded lane's own attempt record. A board the seed names is read once even while the shared answer
 * cache still holds an older "no board" for that domain (a company the sweep gave up on before its board was
 * recorded), and the lane's own answer then keeps it quiet for the same recheck window.
 */
export const JOBS_INDEX_RECORDED_CHECKED_ACTION = "jobs_index.recorded_checked";

/**
 * Hosted board providers only (D-432 (3)). Official public-sector feeds such as JobTech are catalog sources
 * (JOBS-official-feeds-wire), not hosted boards: they have no board host or discovery ladder, so the index
 * keeps its seven hosted providers even though the catalog now accepts the feed.
 */
export const JOBS_INDEX_PROVIDERS = [
  "greenhouse",
  "ashby",
  "lever",
  "workable",
  "personio",
  "teamtailor",
  "recruitee",
  "smartrecruiters",
] as const;
export const jobsIndexProviderSchema = z.enum(JOBS_INDEX_PROVIDERS);
export type JobsIndexProvider = z.infer<typeof jobsIndexProviderSchema>;

/** Exact hosts for path boards, or suffixes under one company DNS label for tenant boards. */
export const JOBS_INDEX_BOARD_HOSTS: Readonly<Record<JobsIndexProvider, readonly string[]>> = {
  greenhouse: ["job-boards.greenhouse.io"],
  ashby: ["jobs.ashbyhq.com"],
  lever: ["jobs.lever.co", "jobs.eu.lever.co"],
  workable: ["apply.workable.com"],
  personio: ["jobs.personio.de", "jobs.personio.com"],
  teamtailor: ["teamtailor.com"],
  recruitee: ["recruitee.com"],
  smartrecruiters: ["api.smartrecruiters.com"],

};

/** A board slug, never a URL (the same shape server/discoveredJobBoards.ts reads). */
export const JOBS_INDEX_BOARD_TOKEN = /^[a-z0-9][a-z0-9-]{0,62}$/;
/**
 * D-1105: a board token is the identifier the provider itself uses in its own URLs. It is validated and never
 * rewritten - lowercasing one would be the same bug as inventing it. SmartRecruiters identifies a company as
 * `Freshworks`, capitalised, and its postings API takes that exact string, so this provider's grammar keeps case.
 * The rule holds for every provider: if a greenhouse or ashby board ever carries an uppercase token, the answer is
 * its own grammar here, not a lowercase copy of the caller's input.
 */
export const JOBS_INDEX_BOARD_TOKEN_CASE_PRESERVING = /^[A-Za-z0-9][A-Za-z0-9-]{0,62}$/;

/** The grammar each provider's own identifiers follow. */
export const JOBS_INDEX_BOARD_TOKENS: Readonly<Record<JobsIndexProvider, RegExp>> = {
  greenhouse: JOBS_INDEX_BOARD_TOKEN,
  ashby: JOBS_INDEX_BOARD_TOKEN,
  lever: JOBS_INDEX_BOARD_TOKEN,
  workable: JOBS_INDEX_BOARD_TOKEN,
  personio: JOBS_INDEX_BOARD_TOKEN,
  teamtailor: JOBS_INDEX_BOARD_TOKEN,
  recruitee: JOBS_INDEX_BOARD_TOKEN,
  smartrecruiters: JOBS_INDEX_BOARD_TOKEN_CASE_PRESERVING,
};

export function boardTokenPattern(provider: JobsIndexProvider): RegExp {
  return JOBS_INDEX_BOARD_TOKENS[provider];
}
// Match discovery's infrastructure exclusions for the four added providers, without importing
// boardDiscovery (it already imports this module) or changing existing providers' token grammar.
const RESERVED_BOARD_TOKENS = new Set([
  "www", "api", "app", "apply", "jobs", "careers", "help", "support", "status", "blog",
  "static", "cdn", "assets", "login", "embed", "j", "v0", "v1", "posting-api", "postings",
]);

/**
 * Where each provider's board root lives, said explicitly: a provider whose board is a path on a shared host names
 * that path, and a provider whose board is the host itself says `null` rather than leaving the path unexamined.
 * D-1105: smartrecruiters' root is `https://api.smartrecruiters.com/v1/companies/<token>/postings`, which the
 * host-and-token shape could not express.
 */
const BOARD_ROOT_PATHS: Readonly<Record<JobsIndexProvider, ((token: string) => string) | null>> = {
  greenhouse: null,
  ashby: null,
  lever: null,
  workable: null,
  personio: null,
  teamtailor: null,
  recruitee: null,
  smartrecruiters: token => `/v1/companies/${token}/postings`,
};

/** Canonical root on the observed host; regional hosts are checked, never inferred or rewritten. */
function canonicalBoardRoot(provider: JobsIndexProvider, token: string, host: string, pathname = ""): string | null {
  if (!boardTokenPattern(provider).test(token)) return null;
  if (provider === "smartrecruiters") {
    const path = BOARD_ROOT_PATHS[provider]?.(token);
    if (!path) return null;
    return JOBS_INDEX_BOARD_HOSTS[provider].includes(host) && pathname === path ? `https://${host}${path}` : null;
  }
  if (provider === "greenhouse" || provider === "ashby" || provider === "lever") {
    return JOBS_INDEX_BOARD_HOSTS[provider].includes(host) ? `https://${host}/${token}` : null;
  }
  if (RESERVED_BOARD_TOKENS.has(token)) return null;
  if (provider === "workable") {
    return host === "apply.workable.com" ? `https://${host}/${token}/` : null;
  }
  if (token.endsWith("-")) return null;
  return JOBS_INDEX_BOARD_HOSTS[provider].some(suffix => host === `${token}.${suffix}`) ? `https://${host}` : null;
}

/** Special-use names (RFC 2606, RFC 6761 and friends) are never a company's official domain. */
const RESERVED_TLDS = new Set(["test", "example", "invalid", "localhost", "local", "internal", "onion", "arpa"]);
export const jobsIndexDomainSchema = discoveredCompanySchema.shape.domain
  .refine(domain => !RESERVED_TLDS.has(domain.slice(domain.lastIndexOf(".") + 1)), "Use a real official domain");

/** A company to check: its name and official domain only. No query, account or person. */
export const jobsIndexCandidateSchema = z.strictObject({
  name: z.string().trim().min(1).max(160),
  domain: jobsIndexDomainSchema,
});
export type JobsIndexCandidate = z.infer<typeof jobsIndexCandidateSchema>;

/** Where a candidate came from, in priority order (D-432 (3), ruling Dec 3). */
export const JOBS_INDEX_ORIGINS = ["reach", "suggestion", "directory", "seed", "discovery"] as const;
/**
 * D-608: a discovery candidate whose board already passed the D-424 (3) proof in the discovery step is admitted
 * in the D-607 lane against JOBS_INDEX_CAP_CEILING. Its admission row carries this origin, so the ladder counts
 * only the admissions that are not the lane's (countDailySeedAdditions and countDailyDiscoveryLaneAdditions).
 */
export const JOBS_INDEX_DISCOVERY_LANE_ORIGIN = "discovery_lane" as const;
export const jobsIndexOriginSchema = z.enum([...JOBS_INDEX_ORIGINS, JOBS_INDEX_DISCOVERY_LANE_ORIGIN]);
export type JobsIndexOrigin = z.infer<typeof jobsIndexOriginSchema>;

/** The board page URL a proven board is known by, with the machine marker as its fragment. */
export function jobsIndexEvidenceUrl(boardUrl: string): string {
  return `${boardUrl}#${JOBS_INDEX_EVIDENCE_MARKER}`;
}

/** One verified source to register: provider, slug, and the board page that proved it. */
export const jobsIndexBoardSourceSchema = z.strictObject({
  provider: jobsIndexProviderSchema,
  // Validated against the provider's own grammar below, and never rewritten: what the provider names is what is
  // stored (D-1105).
  boardToken: z.string().min(1).max(63),
  evidenceUrl: z.string().max(2048),
}).superRefine((source, ctx) => {
  if (!boardTokenPattern(source.provider).test(source.boardToken)) {
    ctx.addIssue({ code: "custom", path: ["boardToken"], message: `Use the ${source.provider} board token exactly as the provider writes it` });
    return;
  }
  let url: URL;
  try { url = new URL(source.evidenceUrl); } catch {
    ctx.addIssue({ code: "custom", path: ["evidenceUrl"], message: "Use the board's own page" });
    return;
  }
  const root = canonicalBoardRoot(source.provider, source.boardToken, url.hostname, url.pathname);
  // Compare the raw input: URL parsing alone erases :443 and normalizes traversal segments.
  if (root === null || source.evidenceUrl !== jobsIndexEvidenceUrl(root)) {
    ctx.addIssue({ code: "custom", path: ["evidenceUrl"], message: "Use the board's own canonical root with the index marker" });
  }
});
export type JobsIndexBoardSource = z.infer<typeof jobsIndexBoardSourceSchema>;

/**
 * The canonical root a recorded board names, from its provider and token alone (D-1105). The recorded-board lane
 * needs the same root the proof will validate, so it is built here rather than in a second host table that can
 * drift from this one.
 */
export function boardRootOf(provider: JobsIndexProvider, token: string): string | null {
  if (!boardTokenPattern(provider).test(token)) return null;
  const host = JOBS_INDEX_BOARD_HOSTS[provider][0];
  if (!host) return null;
  if (provider === "smartrecruiters") {
    const path = BOARD_ROOT_PATHS[provider]?.(token);
    return path ? `https://${host}${path}` : null;
  }
  if (provider === "greenhouse" || provider === "ashby" || provider === "lever") return `https://${host}/${token}`;
  if (provider === "workable") return `https://${host}/${token}/`;
  return `https://${token}.${host}`;
}

/** The provider and slug a public board page names, or null when it is no supported board page. */
export function boardSourceFromUrl(provider: JobsIndexProvider, boardUrl: string): JobsIndexBoardSource | null {
  let url: URL;
  try { url = new URL(boardUrl); } catch { return null; }
  if (url.hash !== "") return null;
  const smartRecruiters = /^\/v1\/companies\/([^/]+)\/postings$/.exec(url.pathname);
  const boardToken = provider === "smartrecruiters"
    ? (smartRecruiters?.[1] ?? "")
    : provider === "personio" || provider === "teamtailor" || provider === "recruitee"
      ? url.hostname.split(".")[0]
      : provider === "workable" ? url.pathname.slice(1, -1) : url.pathname.slice(1);
  const parsed = jobsIndexBoardSourceSchema.safeParse({ provider, boardToken, evidenceUrl: jobsIndexEvidenceUrl(boardUrl) });
  return parsed.success ? parsed.data : null;
}

/** Every way one company's check can end. */
export const JOBS_INDEX_STATUSES = ["added", "already_indexed", "not_proven", "unavailable", "conflict", "hidden", "daily_cap"] as const;
export const jobsIndexStatusSchema = z.enum(JOBS_INDEX_STATUSES);
export type JobsIndexStatus = z.infer<typeof jobsIndexStatusSchema>;

/** One run's totals. `failed` counts store errors only; a board that could not be read is "unavailable", not a failure. */
export const jobsIndexSweepResultSchema = z.strictObject({
  processed: z.number().int().min(0).max(JOBS_INDEX_CANDIDATE_LIMIT),
  added: z.number().int().min(0),
  failed: z.number().int().min(0),
  skipped: z.enum(["flag_off", "daily_cap"]).optional(),
}).refine(result => result.added + result.failed <= result.processed, "Added and failed cannot exceed processed");
export type JobsIndexSweepResult = z.infer<typeof jobsIndexSweepResultSchema>;

/** The UTC day [start, end) a moment falls in; the daily cap counts additions inside it. */
export function utcDayBounds(nowMs: number): { start: Date; end: Date } {
  const start = new Date(nowMs);
  start.setUTCHours(0, 0, 0, 0);
  return { start, end: new Date(start.getTime() + 86_400_000) };
}

// ---------------------------------------------------------------- D-465 (5) cap ladder

/** The daily cap's steps. The cap is never set by hand: each run reads it from the recorded runs (jobsIndexDailyCap). */
export const JOBS_INDEX_CAP_LADDER = [JOBS_INDEX_DAILY_ADDITION_LIMIT, 1000, 5000] as const;
/**
 * The highest step the ladder may reach. Every read is a keyless public feed (D-452 (3)), so a step adds no
 * provider cost; lower this one value to hold the ladder if a step would bring a new cost of our own.
 */
export const JOBS_INDEX_CAP_CEILING = 5000;
/** A step is held at least this long, with a run recorded in every one of its last 7 days, before the next. */
export const JOBS_INDEX_LADDER_HOLD_DAYS = 7;
/** Failed plus throttled reads must stay below this share of all reads (D-465 (5): fewer than 1%). */
export const JOBS_INDEX_LADDER_MAX_BAD_SHARE = 0.01;
/** Fewer reads than this at a step is not yet evidence either way. */
export const JOBS_INDEX_LADDER_MIN_READS = 1000;
/** One audit row per sweep run that sent a request: the cap it used and its read outcomes. */
export const JOBS_INDEX_RUN_ACTION = "jobs_index.run";
/** Run rows are kept this long, longer than a hold, so a step's start stays known. */
export const JOBS_INDEX_RUN_RETENTION_DAYS = 30;

const LADDER: readonly number[] = JOBS_INDEX_CAP_LADDER;
const DAY_MS = 86_400_000;

/**
 * One run's read outcomes. `reads` counts requests actually sent (robots.txt included); `throttled` those
 * answered 429 or 403; `failed` those that did not answer (network, timeout, 5xx, oversize, bad JSON).
 * A 404 or a refused redirect is an answer. A request robots.txt or a back-off stopped is not a read.
 */
export const jobsIndexRunRecordSchema = z.strictObject({
  at: z.number().int().nonnegative(),
  cap: z.number().int().refine(cap => LADDER.includes(cap), "Use a ladder step"),
  reads: z.number().int().min(0),
  failed: z.number().int().min(0),
  throttled: z.number().int().min(0),
}).refine(record => record.failed + record.throttled <= record.reads, "Bad reads cannot exceed reads");
export type JobsIndexRunRecord = z.infer<typeof jobsIndexRunRecordSchema>;

export type JobsIndexLadderReason = "start" | "holding" | "evidence_short" | "too_many_failures" | "stepped_up" | "stepped_down" | "top";
export type JobsIndexLadder = { cap: number; step: number; reason: JobsIndexLadderReason };

/**
 * D-465 (5): today's cap from the recorded runs. The current step is the cap the latest run used. It rises one
 * step (never two) once it has been held 7 days with a run in each of the last 7 days, at least
 * JOBS_INDEX_LADDER_MIN_READS reads and fewer than 1% failed or throttled; it drops one step when its reads
 * reach 1% failed or throttled. Never above the ceiling.
 */
export function jobsIndexDailyCap(records: readonly JobsIndexRunRecord[], nowMs: number, ceiling: number = JOBS_INDEX_CAP_CEILING): JobsIndexLadder {
  const top = Math.max(0, LADDER.filter(cap => cap <= ceiling).length - 1);
  const at = (step: number, reason: JobsIndexLadderReason): JobsIndexLadder => ({ cap: LADDER[step] ?? LADDER[0], step, reason });
  const past = records.filter(record => record.at <= nowMs && LADDER.includes(record.cap)).sort((a, b) => a.at - b.at);
  const latest = past[past.length - 1];
  if (!latest) return at(0, "start");
  const step = LADDER.indexOf(latest.cap);
  if (step > top) return at(top, "top");
  let first = past.length - 1;
  while (first > 0 && past[first - 1].cap === latest.cap) first -= 1;
  const windowStart = nowMs - JOBS_INDEX_LADDER_HOLD_DAYS * DAY_MS;
  const held = past.slice(first).filter(record => record.at >= windowStart);
  const reads = held.reduce((sum, record) => sum + record.reads, 0);
  const bad = held.reduce((sum, record) => sum + record.failed + record.throttled, 0);
  const tooBad = reads >= JOBS_INDEX_LADDER_MIN_READS && bad >= reads * JOBS_INDEX_LADDER_MAX_BAD_SHARE;
  if (tooBad && step > 0) return at(step - 1, "stepped_down");
  if (step === top) return at(step, "top");
  if (past[first].at > windowStart) return at(step, "holding");
  for (let day = 0; day < JOBS_INDEX_LADDER_HOLD_DAYS; day += 1) {
    const end = nowMs - day * DAY_MS;
    if (!held.some(record => record.at >= end - DAY_MS && record.at < end)) return at(step, "evidence_short");
  }
  if (reads < JOBS_INDEX_LADDER_MIN_READS) return at(step, "evidence_short");
  if (tooBad) return at(step, "too_many_failures");
  return at(step + 1, "stepped_up");
}

/** Companies one hourly run may check at a cap: enough to reach it in a day, never fewer than 20 or more than 500. */
export function jobsIndexRunCheckLimit(cap: number): number {
  return Math.min(JOBS_INDEX_CANDIDATE_LIMIT, Math.max(JOBS_INDEX_RUN_CHECK_LIMIT, Math.ceil(cap / 12)));
}
