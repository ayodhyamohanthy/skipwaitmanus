// SEARCH-jobs-index (D-432 (3), ruling Dec 3): one company's check. Read its likely Greenhouse, Ashby and
// Lever boards one at a time, keep the first that passes the D-424 (3) ownership proof, then admit the
// company from its official domain (the D-423 writes, system actor) with one verified companyJobSources
// row whose evidence URL is the proving board page plus the machine marker. The existing catalog sync
// fills catalogJobs from it. Background only (the sweep); nothing here runs on a page view.
//
// Name trust. A directory or curated seed name is the company's own, so the full D-424 (3) rule applies.
// A search-pick domain or a seeker's suggestion carries no trusted name, so only a board whose own website
// or job links sit on the official domain may prove it, and the directory takes the board's own name.
import { and, count, eq, gte, inArray, lt } from "drizzle-orm";
import type { MySql2Database } from "drizzle-orm/mysql2";
import { companies, companyDomains, companyJobSources, operationalActivityLogs } from "../drizzle/schema";
import {
  JOBS_INDEX_CANDIDATE_DEADLINE_MS,
  JOBS_INDEX_CAP_CEILING,
  JOBS_INDEX_DAILY_ADDITION_LIMIT,
  JOBS_INDEX_SOURCE_ADDED_ACTION,
  boardSourceFromUrl,
  jobsIndexCandidateSchema,
  jobsIndexProviderSchema,
  utcDayBounds,
  type JobsIndexBoardSource,
  type JobsIndexCandidate,
  type JobsIndexOrigin,
  type JobsIndexProvider,
  type JobsIndexStatus,
} from "../shared/jobsIndex";
import { isDuplicateKeyError } from "./dbErrors";
import { admittedCompanyRecord, insertAdmittedCompany } from "./discoveredCompanyAdd";
import { boardBelongsTo, boardTargets, boardTokens, registrableDomain } from "./discoveredCompanyJobs";
import { guardedBoardIo, type BoardEvidence, type BoardIo } from "./discoveredJobBoards";
import { careerTargets } from "./jobSources/careerBoards";
import { discoveryBoardTargetSchema, readDiscoveryBoard, type DiscoveryBoardTarget } from "./boardDiscoveryProviders";
import { BOARD_DISCOVERY_ENABLED } from "../shared/boardDiscovery";
import { pacedCareerIo } from "./jobSources/careerRead";
import { getDb } from "./db";
import { JOBS_INDEX_SEED_BOARD_BY_DOMAIN, type JobsIndexSeedBoard } from "./jobsIndexSeedBoards";
import { boardRootOf, JOBS_INDEX_BOARD_TOKENS } from "../shared/jobsIndex";

/** How a board proved it is the company's: its website or job links on the official domain, or its name under the domain label. */
export type JobsIndexProof = "domain" | "name";
export type JobsIndexLookupResult =
  | { state: "listed"; source: { provider: JobsIndexProvider; boardUrl: string }; name?: string; proof: JobsIndexProof }
  | { state: "none" | "degraded"; source: null };
export type JobsIndexLookup = (candidate: JobsIndexCandidate, options: { nameTrusted: boolean }) => Promise<JobsIndexLookupResult>;

const hostOf = (url: string | undefined): string | undefined => {
  if (!url) return undefined;
  try { return new URL(url).hostname; } catch { return undefined; }
};

/** The D-424 (3) rule (boardBelongsTo) and which of its arms held. */
export function boardProof(evidence: BoardEvidence, token: string, candidate: JobsIndexCandidate): JobsIndexProof | null {
  if (!boardBelongsTo(evidence, token, candidate)) return null;
  const official = registrableDomain(candidate.domain);
  const website = hostOf(evidence.website);
  const onDomain = (website !== undefined && registrableDomain(website) === official) || evidence.jobHosts.some(host => registrableDomain(host) === official);
  return onDomain ? "domain" : "name";
}

/**
 * Existing three-provider order first. The four permitted readers and both Personio regions follow only
 * while board discovery is on (D-504): the live sweep keeps the Greenhouse, Ashby and Lever proof.
 */
function indexBoardTargets(candidate: JobsIndexCandidate, discoveryProviders: boolean): DiscoveryBoardTarget[] {
  const existing = boardTargets(candidate).flatMap(target => {
    const host = target.provider === "greenhouse" ? "job-boards.greenhouse.io" : target.provider === "ashby" ? "jobs.ashbyhq.com"
      : target.region === "eu" ? "jobs.eu.lever.co" : "jobs.lever.co";
    const parsed = discoveryBoardTargetSchema.safeParse({ provider: target.provider, token: target.token, boardUrl: `https://${host}/${target.token}` });
    return parsed.success ? [parsed.data] : [];
  });
  if (!discoveryProviders) return existing;
  const additional = boardTokens(candidate).slice(0, 1).flatMap(token => careerTargets(token).flatMap(target => {
    const parsed = discoveryBoardTargetSchema.safeParse(target);
    if (!parsed.success) return [];
    return parsed.data.provider === "personio" ? [parsed.data, { ...parsed.data, boardUrl: `https://${token}.jobs.personio.com` }] : [parsed.data];
  }));
  return [...existing, ...additional];
}

/** The shared root builder owns the hosts (D-1105); this file adds only what a recorded board adds: its region. */

/**
 * JOBS-index-seed-boards (D-570): the board the company's own site names, recorded in the seed, as a target.
 * It is only where the proof reads first; `boardProof` still decides whether it is the company's.
 */
export function recordedSeedBoard(candidate: JobsIndexCandidate, boards: ReadonlyMap<string, JobsIndexSeedBoard> = JOBS_INDEX_SEED_BOARD_BY_DOMAIN): DiscoveryBoardTarget | null {
  const board = boards.get(candidate.domain) ?? boards.get(registrableDomain(candidate.domain));
  if (!board) return null;
  // D-1103 (4): a recorded board whose provider is not a registered discovery provider is a defect in the seed,
  // not a company without a board. Returning null here made the mistake invisible: the sweep read no board, the
  // company page stayed empty, and every run reported success. It fails loudly instead, naming the provider.
  const provider = board.provider as string;
  if (!(provider in JOBS_INDEX_BOARD_TOKENS)) {
    throw new Error(`recorded board for ${candidate.domain} names provider "${provider}", which is not a registered discovery provider (${Object.keys(JOBS_INDEX_BOARD_TOKENS).join(", ")}); register it in BOARD_DISCOVERY_PROVIDERS and give it a canonical board root before recording it`);
  }
  // The region is the one thing a recorded board adds to the shared root: a Lever tenant on its EU host.
  const boardUrl = board.region === "eu" ? `https://jobs.eu.lever.co/${board.token}` : boardRootOf(board.provider, board.token);
  const parsed = discoveryBoardTargetSchema.safeParse({ provider: board.provider, token: board.token, boardUrl });
  if (!parsed.success) {
    throw new Error(`recorded board for ${candidate.domain} (provider "${provider}", token "${board.token}") failed validation: ${parsed.error.issues.map(issue => issue.message).join("; ")}`);
  }
  return parsed.data;
}

/**
 * A candidate's own canonical target can be supplied by discovery; no archive URL is fetched directly.
 * `discoveryProviders` defaults to BOARD_DISCOVERY_ENABLED (D-504); an explicit target is always read.
 */
export function createBoardProof(deps: { io?: BoardIo; deadlineMs?: number; target?: DiscoveryBoardTarget; discoveryProviders?: boolean; recordedBoard?: (candidate: JobsIndexCandidate) => DiscoveryBoardTarget | null } = {}): JobsIndexLookup {
  const io = deps.io ?? guardedBoardIo;
  const discoveryProviders = deps.discoveryProviders ?? BOARD_DISCOVERY_ENABLED;
  // The index sweep supplies robots/backoff-aware I/O; retain it beneath the career reader's one-second pace.
  const careerIo = io.careerIo ?? pacedCareerIo(io);
  return async (candidate, { nameTrusted }) => {
    const exact = deps.target === undefined ? null : discoveryBoardTargetSchema.safeParse(deps.target);
    if (exact && !exact.success) return { state: "degraded", source: null };
    const recorded = exact ? null : (deps.recordedBoard ?? recordedSeedBoard)(candidate);
    const guesses = exact?.success ? [exact.data] : indexBoardTargets(candidate, discoveryProviders);
    const targets = recorded ? [recorded, ...guesses.filter(target => target.boardUrl !== recorded.boardUrl)] : guesses;
    let timedOut = false;
    let unsure = false;
    const boundedIo = (transport: BoardIo): BoardIo => ({
      json: (url, host) => timedOut ? Promise.resolve({ ok: false, reason: "network_error" }) : transport.json(url, host),
      text: (url, host) => timedOut ? Promise.resolve({ ok: false, reason: "network_error" }) : transport.text(url, host),
      leverPace: () => timedOut ? Promise.resolve() : transport.leverPace(),
    });
    const activeIo: BoardIo = { ...boundedIo(io), careerIo: boundedIo(careerIo) };
    const read = async (): Promise<JobsIndexLookupResult> => {
      for (const target of targets) {
        if (timedOut) break;
        const probe = await readDiscoveryBoard(target, { io: activeIo });
        if (timedOut) break;
        if (probe.status === "failed") { unsure = true; continue; }
        if (probe.status !== "found") continue;
        const provider = jobsIndexProviderSchema.safeParse(probe.provider);
        if (!provider.success) continue;
        const proof = boardProof(probe.evidence, target.token, candidate);
        if (proof === "domain" || (proof === "name" && nameTrusted)) {
          return { state: "listed", source: { provider: provider.data, boardUrl: probe.boardUrl }, name: probe.evidence.name, proof };
        }
      }
      return { state: unsure || timedOut ? "degraded" : "none", source: null };
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<JobsIndexLookupResult>(resolve => {
      timer = setTimeout(() => { timedOut = true; resolve({ state: "degraded", source: null }); }, deps.deadlineMs ?? JOBS_INDEX_CANDIDATE_DEADLINE_MS);
    });
    try { return await Promise.race([read(), deadline]); } finally { clearTimeout(timer); }
  };
}

/** A board's own name, as the directory may show it: one line, 1-160 characters. */
function boardName(name: string | undefined): string | null {
  const value = name?.replace(/\s+/g, " ").trim();
  return value && value.length <= 160 && !/[<>\u0000-\u001f]/.test(value) ? value : null;
}

/** `dailyLimit` is the run's cap from the D-465 (5) ladder; the admission transaction re-checks it durably. */
export type JobsIndexRegistration = { company: JobsIndexCandidate; source: JobsIndexBoardSource; origin: JobsIndexOrigin; now: Date; dailyLimit?: number };
export type JobsIndexRegisterOutcome = Extract<JobsIndexStatus, "added" | "already_indexed" | "conflict" | "hidden" | "daily_cap">;
export type JobsIndexStore = { registerSource(input: JobsIndexRegistration): Promise<JobsIndexRegisterOutcome> };
export type JobsIndexContext = { origin?: JobsIndexOrigin; nameTrusted?: boolean; dailyLimit?: number };

export function createJobsIndex(deps: { store: JobsIndexStore; lookup: JobsIndexLookup }) {
  return {
    /** Check one company and register its proven board once. Malformed identity never reaches a board or the store. */
    async indexCandidate(input: unknown, now: Date, context: JobsIndexContext = {}): Promise<{ status: JobsIndexStatus }> {
      const parsed = jobsIndexCandidateSchema.safeParse(input);
      if (!parsed.success) return { status: "not_proven" };
      const candidate = parsed.data;
      const nameTrusted = context.nameTrusted ?? false;
      const found = await deps.lookup(candidate, { nameTrusted });
      if (found.state === "degraded") return { status: "unavailable" };
      if (found.state !== "listed") return { status: "not_proven" };
      if (!nameTrusted && found.proof !== "domain") return { status: "not_proven" };
      const source = boardSourceFromUrl(found.source.provider, found.source.boardUrl);
      if (!source) return { status: "not_proven" };
      const name = nameTrusted ? candidate.name : boardName(found.name);
      if (!name) return { status: "not_proven" };
      const status = await deps.store.registerSource({
        company: { name, domain: candidate.domain }, source, origin: context.origin ?? "seed", now,
        ...(context.dailyLimit === undefined ? {} : { dailyLimit: context.dailyLimit }),
      });
      return { status };
    },
  };
}

/** The drizzle surface the store uses, as server/reachStore.ts types it, so a real pool (the MySQL proof) fits as well as getDb. */
type Db = MySql2Database<Record<string, unknown>>;
type Reader = Pick<Db, "select">;
type Writer = Pick<Db, "select" | "insert">;

/**
 * Verified sources the index added on the UTC day of `nowMs` (durable, so the cap holds across runs and retries).
 * `lock` is for the admission transaction: a plain COUNT is a snapshot read, so two admissions could both see the
 * last free place and both spend it (reproduced on MySQL 8 in e2e/jobs-index.e2e.ts). The locking read goes through
 * the action index, so it locks only the index's own audit rows and the gap after them: a second admission waits
 * for the first to commit and then counts it. Other audit actions are never locked.
 */
export async function countIndexAdditions(reader: Reader, nowMs: number, options: { lock?: boolean } = {}): Promise<number> {
  const { start, end } = utcDayBounds(nowMs);
  const where = and(
    eq(operationalActivityLogs.action, JOBS_INDEX_SOURCE_ADDED_ACTION), eq(operationalActivityLogs.outcome, "success"),
    gte(operationalActivityLogs.createdAt, start), lt(operationalActivityLogs.createdAt, end));
  const [row] = options.lock
    ? await reader.select({ added: count() }).from(operationalActivityLogs, { forceIndex: ACTION_INDEX }).where(where).for("update")
    : await reader.select({ added: count() }).from(operationalActivityLogs).where(where);
  return Number(row?.added ?? 0);
}
/** drizzle/schema.ts operationalActivityLogs: index("operational_activity_action_idx").on(table.action). */
const ACTION_INDEX = "operational_activity_action_idx";

/**
 * InnoDB chose this transaction as a deadlock victim (1213) or a lock wait timed out (1205); drizzle then rolls the
 * whole transaction back, so running it again is safe. Before any admission exists that day both locking reads can
 * hold the same gap, and one of the two is refused this way; its retry counts the winner.
 */
function isRolledBackLockError(error: unknown): boolean {
  let current: unknown = error;
  for (let level = 0; level < 5 && current !== null && typeof current === "object"; level += 1) {
    const typed = current as { errno?: unknown; cause?: unknown };
    if (typed.errno === 1213 || typed.errno === 1205) return true;
    current = typed.cause;
  }
  return false;
}

async function domainsOf(reader: Reader, companyId: number): Promise<string[]> {
  const rows = await reader.select({ domain: companyDomains.domain }).from(companyDomains).where(eq(companyDomains.companyId, companyId));
  return rows.map(row => row.domain);
}

/** The whole admission in one transaction: replay check, durable daily cap, domain owner, D-423 writes, source, audit. */
export async function admitIndexedSource(tx: Writer, input: JobsIndexRegistration, now: Date, dailyLimit: number): Promise<JobsIndexRegisterOutcome> {
  const { company, source } = input;
  const [registered] = await tx.select({ companyId: companyJobSources.companyId }).from(companyJobSources)
    .where(and(eq(companyJobSources.provider, source.provider), eq(companyJobSources.boardToken, source.boardToken))).limit(1);
  if (registered) return (await domainsOf(tx, registered.companyId)).includes(company.domain) ? "already_indexed" : "conflict";
  if ((await countIndexAdditions(tx, now.getTime(), { lock: true })) >= dailyLimit) return "daily_cap";

  let companyId: number;
  const [owned] = await tx.select({ companyId: companyDomains.companyId }).from(companyDomains).where(eq(companyDomains.domain, company.domain)).limit(1);
  if (owned) {
    const [record] = await tx.select({ id: companies.id, status: companies.status }).from(companies).where(eq(companies.id, owned.companyId)).limit(1).for("update");
    if (!record) throw new Error("jobs index: a company domain has no company");
    if (record.status === "hidden") return "hidden";
    const active = await tx.select({ id: companyJobSources.id }).from(companyJobSources)
      .where(and(eq(companyJobSources.companyId, record.id), inArray(companyJobSources.status, ["verified", "failing"]))).limit(1);
    if (active.length > 0) return "already_indexed";
    companyId = record.id;
  } else {
    const record = admittedCompanyRecord(company);
    if (!record) return "conflict";
    companyId = await insertAdmittedCompany(tx, record, { actorUserId: null, source: "jobs-index" }, now);
  }
  const inserted = await tx.insert(companyJobSources).values({
    companyId, provider: source.provider, boardToken: source.boardToken, evidenceUrl: source.evidenceUrl,
    verifiedAt: now, status: "verified", createdAt: now, updatedAt: now,
  });
  await tx.insert(operationalActivityLogs).values({
    actorUserId: null, action: JOBS_INDEX_SOURCE_ADDED_ACTION, outcome: "success", resourceType: "company_job_source",
    resourceId: String(Number(inserted[0].insertId)), companyDomain: company.domain,
    metadata: JSON.stringify({ provider: source.provider, boardToken: source.boardToken, origin: input.origin }), createdAt: now,
  });
  return "added";
}

/** Total attempts for a rolled-back lock error (1213/1205): the sweep admits three boards at once. */
export const JOBS_INDEX_LOCK_RETRY_ATTEMPTS = 5;
/** Total attempts for a duplicate-key race: one retry reads the committed winner. */
export const JOBS_INDEX_DUPLICATE_KEY_ATTEMPTS = 3;
/**
 * How long a losing admission waits before asking again whether the winner has committed.
 *
 * The check runs inside the transaction, so an immediate retry can still miss a winner that has not committed yet.
 * Long enough for a small commit, short enough that a caller never notices.
 */
const DUPLICATE_KEY_RETRY_DELAY_MS = 40;
const LOCK_RETRY_MIN_DELAY_MS = 10;
const LOCK_RETRY_MAX_DELAY_MS = 80;

/** Bounded jittered backoff between lock retries: 10-80 ms, so three-way collisions do not repeat in lockstep. */
export function lockRetryDelayMs(random: () => number = Math.random): number {
  const value = random();
  const jitter = Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
  return LOCK_RETRY_MIN_DELAY_MS + Math.floor(jitter * (LOCK_RETRY_MAX_DELAY_MS - LOCK_RETRY_MIN_DELAY_MS + 1));
}

/**
 * MySQL store. A concurrent admission of the same board or domain loses on a unique key and rolls back whole;
 * one retry then reads the committed winner, so a replay adds nothing and never leaves half a company. A deadlock
 * or lock timeout on the cap's locking read rolls back whole too and is retried with a bounded jittered backoff,
 * because the sweep admits three boards at once and immediate retries can collide again.
 */
export function createDrizzleJobsIndexStore(deps: {
  db?: () => Promise<Db | null>;
  dailyLimit?: number;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
} = {}): JobsIndexStore {
  const resolveDb = deps.db ?? getDb;
  const dailyLimit = deps.dailyLimit ?? JOBS_INDEX_DAILY_ADDITION_LIMIT;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)));
  const random = deps.random ?? Math.random;
  return {
    async registerSource(input) {
      const db = await resolveDb();
      if (!db) throw new Error("jobs index: database unavailable");
      // These columns are TIMESTAMP(0): keep the audit from rounding into the next second (or the next day).
      const now = new Date(Math.floor(input.now.getTime() / 1000) * 1000);
      let duplicateAttempts = 0;
      let lockAttempts = 0;
      for (;;) {
        try {
          // The run's ladder cap, never above the ceiling; a caller without one gets the store's (200 by default).
          const limit = Math.min(input.dailyLimit ?? dailyLimit, JOBS_INDEX_CAP_CEILING);
          return await db.transaction(tx => admitIndexedSource(tx, input, now, limit));
        } catch (error) {
          if (isDuplicateKeyError(error)) {
            // JOBS-index-admission-race (owner, 22 Dec 2026): two admissions for one board at once both pass the
            // "is it registered" check, one insert wins and the other loses on the unique key. The retry used to be
            // immediate, so it re-ran the same check before the winner's transaction had committed and lost again -
            // which is a real double-count in production, not only a flaky test. A short wait lets the winner
            // commit, and the last resort is a read-back rather than a throw: the board IS indexed, and saying
            // "already_indexed" is the truth the caller needs.
            if (duplicateAttempts < JOBS_INDEX_DUPLICATE_KEY_ATTEMPTS - 1) {
              duplicateAttempts += 1;
              await sleep(DUPLICATE_KEY_RETRY_DELAY_MS);
              continue;
            }
            const winner = await db.select({ companyId: companyJobSources.companyId }).from(companyJobSources)
              .where(and(eq(companyJobSources.provider, input.source.provider), eq(companyJobSources.boardToken, input.source.boardToken))).limit(1);
            if (winner[0]) {
              const domains = await db.select({ domain: companyDomains.domain }).from(companyDomains).where(eq(companyDomains.companyId, winner[0].companyId));
              return domains.some(row => row.domain === input.company.domain) ? "already_indexed" : "conflict";
            }
            throw error;
          }
          if (isRolledBackLockError(error)) {
            if (lockAttempts >= JOBS_INDEX_LOCK_RETRY_ATTEMPTS - 1) throw error;
            lockAttempts += 1;
            await sleep(lockRetryDelayMs(random));
            continue;
          }
          throw error;
        }
      }
    },
  };
}
