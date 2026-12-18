// SEARCH-board-discovery-integration (D-465, D-504): composes the durable monthly discovery store and
// bounded Common Crawl harvester with the hourly scheduler and the existing jobs-index admission.
// No second catalog or cap counter: admission reuses admitIndexedSource's transaction and the
// existing daily ladder. Off means zero discovery source, queue or proof reads (D-465 §7).
import { randomBytes } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull, lt, lte, or } from "drizzle-orm";
import { boardDiscoveryCandidates } from "../drizzle/schema";
import {
  BOARD_DISCOVERY_ENABLED, boardDiscoveryBoardCandidateSchema, boardDiscoveryProviderSchema,
  type BoardDiscoveryBoardCandidate,
} from "../shared/boardDiscovery";
import { JOBS_INDEX_DISCOVERY_LANE_ORIGIN, boardSourceFromUrl, jobsIndexDomainSchema, type JobsIndexStatus } from "../shared/jobsIndex";
import { fetch as undiciFetch } from "undici";
import {
  COMMON_CRAWL_MAX_PAGE_BYTES, COMMON_CRAWL_MAX_RAW_BLOCK_COMPRESSED_BYTES, COMMON_CRAWL_MAX_RAW_CLUSTER_BYTES,
  COMMON_CRAWL_RAW_BLOCK_TIMEOUT_MS, COMMON_CRAWL_RAW_CLUSTER_TIMEOUT_MS, COMMON_CRAWL_RAW_INDEX_ORIGIN,
  COMMON_CRAWL_SCOPES, createCommonCrawlRawIndexCache, harvestBoardDiscoveryStep,
  type BoardDiscoveryTransport, type CommonCrawlRawIndexCache, type CommonCrawlScope,
} from "./boardDiscovery";
import { JOB_SOURCE_USER_AGENT } from "./jobSources/fetch";
import { pinnedDispatcher } from "./jobLinkPreview";
import { createBoardDiscoveryStore, type BoardDiscoveryDatabase } from "./boardDiscoveryStore";
import {
  boardDiscoveryCandidateClaimSchema, boardDiscoveryCandidateProofAuthoritySchema,
  boardDiscoveryCandidateProofInputSchema, boardDiscoveryCandidateProofResultSchema,
  type BoardDiscoveryAdmissionOutcome, type BoardDiscoveryCandidateClaim,
  type BoardDiscoveryCandidateProofResult, type BoardDiscoveryCandidateProofTransaction,
  type BoardDiscoveryStore,
} from "./boardDiscoveryStoreContracts";
import {
  BoardDiscoveryStorageError, boardDiscoveryCandidateStateSchema, boardDiscoveryTimestampSchema,
  decodeBoardDiscoveryCandidate, type BoardDiscoveryCandidateState, type BoardDiscoveryProofIntent,
} from "./boardDiscoveryRows";
import type { BoardProbe, BoardEvidence } from "./discoveredJobBoards";
import { registrableDomain } from "./discoveredCompanyJobs";
import { discoveryBoardTargetSchema, readDiscoveryBoard } from "./boardDiscoveryProviders";
import { boardProof, admitIndexedSource } from "./jobsIndex";
import { getDb } from "./db";
import type { JobRunOutput } from "./scheduledJobRunner";

type DiscoveryDatabase = NonNullable<Awaited<ReturnType<typeof getDb>>>;
type DiscoveryTx = Parameters<Parameters<DiscoveryDatabase["transaction"]>[0]>[0];

export const BOARD_DISCOVERY_MAX_STEPS_PER_RUN = 12;
export const BOARD_DISCOVERY_STEP_GAP_MS = 5_000;
export const BOARD_DISCOVERY_CLAIM_LEASE_MS = 5 * 60_000;
export const BOARD_DISCOVERY_ELIGIBLE_OUTCOMES = ["pending", "proving", "no_proof", "source_unavailable"] as const;

/** The UTC month key `YYYY-MM` for one instant; never derived from a database clock. */
export function utcMonth(now: Date): string {
  return now.toISOString().slice(0, 7);
}

/** Demand-first order (D-465 §7): real live observed job count DESC NULL LAST, then firstSeen, then id. */
export function compareDiscoveryCandidates(
  left: { liveJobCount: number | null; firstSeen: string; id: number },
  right: { liveJobCount: number | null; firstSeen: string; id: number },
): number {
  if (left.liveJobCount !== right.liveJobCount) {
    if (left.liveJobCount === null) return 1;
    if (right.liveJobCount === null) return -1;
    return right.liveJobCount - left.liveJobCount;
  }
  if (left.firstSeen !== right.firstSeen) return left.firstSeen < right.firstSeen ? -1 : 1;
  return left.id - right.id;
}

const PROVIDER_HOSTS = new Set([
  "apply.workable.com", "workable.com", "jobs.personio.de", "jobs.personio.com",
  "teamtailor.com", "recruitee.com", "greenhouse.io", "job-boards.greenhouse.io",
  "boards.greenhouse.io", "lever.co", "jobs.lever.co", "jobs.eu.lever.co", "ashbyhq.com",
]);

/** An official company domain from observed board evidence, never the board provider's host or a mailbox domain. */
export function boardDiscoveryOfficialDomain(evidence: Partial<BoardEvidence>, boardUrl: string): string | null {
  let providerHost: string;
  try { providerHost = new URL(boardUrl).hostname.toLowerCase(); } catch { return null; }
  const providerSite = registrableDomain(providerHost);
  const candidates = [evidence.website, ...(evidence.jobHosts ?? [])].flatMap(value => {
    if (!value) return [];
    try {
      const host = new URL(value.includes("://") ? value : `https://${value}`).hostname.toLowerCase().replace(/^www\./, "");
      return [host];
    } catch { return []; }
  });
  for (const host of candidates) {
    const registrable = registrableDomain(host);
    if (!registrable || PROVIDER_HOSTS.has(registrable) || registrable === providerSite) continue;
    const parsed = jobsIndexDomainSchema.safeParse(registrable);
    if (parsed.success) return parsed.data;
  }
  return null;
}

/** The observed board's own name, one bounded line; falls back to the domain label when absent or unusable. */
export function boardDiscoveryObservedName(evidenceName: string | undefined, domain: string): string {
  const cleaned = evidenceName?.replace(/\s+/g, " ").trim();
  if (cleaned && cleaned.length <= 160 && !/[\u0000-\u001f<>]/.test(cleaned)) return cleaned;
  const label = domain.split(".")[0]?.replace(/[^a-zA-Z0-9]/g, " ").trim();
  return label && label.length > 0 ? label.slice(0, 160) : domain.slice(0, 160);
}

/** D-424 (3) proof for a discovery board: exact domain evidence only, never a token-derived name guess. */
export function boardDiscoveryProofIntent(board: BoardDiscoveryBoardCandidate, probe: BoardProbe): BoardDiscoveryProofIntent | null {
  if (probe.status !== "found") return null;
  const provider = boardDiscoveryProviderSchema.safeParse(board.provider);
  if (!provider.success) return null;
  const domain = boardDiscoveryOfficialDomain(probe.evidence, board.boardUrl);
  if (!domain) return null;
  const name = boardDiscoveryObservedName(probe.evidence.name, domain);
  if (boardProof(probe.evidence, board.token, { name, domain }) !== "domain") return null;
  return { domain, name, provider: provider.data, token: board.token, boardUrl: board.boardUrl };
}

type RunClock = () => Date;
type RunSleep = (ms: number) => Promise<void>;

export type BoardDiscoverySweepDeps = {
  enabled?: () => boolean;
  store?: BoardDiscoveryStore;
  transport?: BoardDiscoveryTransport;
  clock?: RunClock;
  sleep?: RunSleep;
  owner?: string;
  maxSteps?: number;
  scopes?: readonly CommonCrawlScope[];
  rawCache?: CommonCrawlRawIndexCache;
};

const defaultSleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
/** Only the official Common Crawl index origin and the collection-local raw-index origin,
 * DNS-pinned, redirect-free, timed out and byte-capped. */
export const COMMON_CRAWL_ALLOWED_HOST = "index.commoncrawl.org";
export const BOARD_DISCOVERY_REQUEST_TIMEOUT_MS = 15_000;
const COMMON_CRAWL_RAW_PATH = /^\/cc-index\/collections\/CC-MAIN-[1-9][0-9]{3}-(?:0[1-9]|[1-4][0-9]|5[0-3])\/indexes\/(cluster\.idx|cdx-[0-9]{5}\.gz)$/;
export const defaultBoardDiscoveryTransport: BoardDiscoveryTransport = async (url, options = {}) => {
  let parsed: URL;
  try { parsed = new URL(url); } catch { return { ok: false, reason: "network" }; }
  const isIndex = parsed.protocol === "https:" && parsed.hostname === COMMON_CRAWL_ALLOWED_HOST
    && parsed.username === "" && parsed.password === "";
  const rawMatch = parsed.protocol === "https:" && parsed.origin === COMMON_CRAWL_RAW_INDEX_ORIGIN
    && parsed.username === "" && parsed.password === "" && parsed.search === "" && parsed.hash === ""
    ? COMMON_CRAWL_RAW_PATH.exec(parsed.pathname) : null;
  const rawCluster = rawMatch?.[1] === "cluster.idx";
  const rawBlock = rawMatch !== null && !rawCluster;
  if (!isIndex && !rawCluster && !rawBlock) return { ok: false, reason: "network" };
  if (options.range && !rawBlock) return { ok: false, reason: "network" };
  let rangeHeader: string | undefined;
  if (options.range) {
    const { start, endInclusive } = options.range;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(endInclusive) || start < 0 || endInclusive < start
      || endInclusive - start + 1 > COMMON_CRAWL_MAX_RAW_BLOCK_COMPRESSED_BYTES) return { ok: false, reason: "over_cap" };
    rangeHeader = `bytes=${start}-${endInclusive}`;
  }
  let dispatcher;
  try { dispatcher = await pinnedDispatcher(parsed.hostname); } catch { return { ok: false, reason: "network" }; }
  const limit = rawCluster ? COMMON_CRAWL_MAX_RAW_CLUSTER_BYTES
    : rawBlock ? COMMON_CRAWL_MAX_RAW_BLOCK_COMPRESSED_BYTES : COMMON_CRAWL_MAX_PAGE_BYTES;
  const timeout = rawCluster ? COMMON_CRAWL_RAW_CLUSTER_TIMEOUT_MS
    : rawBlock ? COMMON_CRAWL_RAW_BLOCK_TIMEOUT_MS : BOARD_DISCOVERY_REQUEST_TIMEOUT_MS;
  let response;
  try {
    response = await undiciFetch(url, {
      dispatcher, redirect: "manual", signal: AbortSignal.timeout(timeout),
      headers: {
        accept: rawBlock ? "application/octet-stream" : rawCluster ? "text/plain" : "text/plain, application/json",
        "user-agent": JOB_SOURCE_USER_AGENT,
        ...(rangeHeader === undefined ? {} : { range: rangeHeader }),
      },
    });
  } catch {
    return { ok: false, reason: "network" };
  }
  const retryAfter = response.headers.get("retry-after");
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    return { ok: false, status: response.status, reason: "http_error", retryAfter };
  }
  const declared = Number(response.headers.get("content-length") || 0);
  if (declared > limit) {
    await response.body?.cancel().catch(() => undefined);
    return { ok: false, reason: "over_cap" };
  }
  const reader = response.body?.getReader();
  if (!reader) return { ok: false, reason: "network" };
  let total = 0;
  const chunks: Uint8Array[] = [];
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) {
        await reader.cancel().catch(() => undefined);
        return { ok: false, reason: "over_cap" };
      }
      chunks.push(value);
    }
  } catch {
    await reader.cancel().catch(() => undefined);
    return { ok: false, reason: "network" };
  }
  const combined = Buffer.concat(chunks);
  return rawBlock
    ? { ok: true, status: response.status, text: "", bytes: combined, retryAfter }
    : { ok: true, status: response.status, text: combined.toString("utf8"), retryAfter };
};

/**
 * Hourly job: resume each published Common Crawl scope's current UTC-month cursor within a bounded
 * number of steps. The durable store owns the monthly budget, per-scope page cap, source cooldown
 * and leases; requests are never retried here. Zero I/O while the switch is off.
 */
export function createBoardDiscoverySweepJob(deps: BoardDiscoverySweepDeps = {}) {
  const enabled = deps.enabled ?? (() => BOARD_DISCOVERY_ENABLED);
  const clock = deps.clock ?? (() => new Date());
  const sleep = deps.sleep ?? defaultSleep;
  const owner = deps.owner ?? randomBytes(16).toString("hex");
  const maxSteps = deps.maxSteps ?? BOARD_DISCOVERY_MAX_STEPS_PER_RUN;
  const scopes = deps.scopes ?? COMMON_CRAWL_SCOPES;
  const rawCache = deps.rawCache ?? createCommonCrawlRawIndexCache();
  let lazyStore: BoardDiscoveryStore | undefined;
  let lazyTransport: BoardDiscoveryTransport | undefined;
  const storeOf = () => (lazyStore ??= deps.store ?? createBoardDiscoveryStore());
  const transportOf = () => (lazyTransport ??= deps.transport ?? defaultBoardDiscoveryTransport);

  return async (context: { nowMs: number; windowKey: string }): Promise<JobRunOutput> => {
    if (!enabled()) return { processed: 0, failed: 0, skipped: "flag_off" };
    const store = storeOf();
    const transport = transportOf();
    const month = utcMonth(new Date(context.nowMs));
    let processed = 0;
    let failed = 0;
    let firstError: unknown;
    let steps = 0;
    outer: for (const scope of scopes) {
      while (steps < maxSteps) {
        const result = await harvestBoardDiscoveryStep({ store, transport, source: "common_crawl", month, scope, owner, now: clock, rawCache });
        if (result.status === "off" || result.status === "policy_disallowed") {
          return { processed, failed, skipped: result.status };
        }
        if (result.status === "storage_error" || result.status === "invalid_input") {
          failed += 1;
          firstError ??= new Error(`board discovery: ${result.status}`);
          break outer;
        }
        if (result.status === "step") {
          processed += 1;
          steps += 1;
          if (result.next === "complete" || result.next === "capped") break;
          await sleep(BOARD_DISCOVERY_STEP_GAP_MS);
          continue;
        }
        if (result.status === "failed") {
          // The store recorded the failure with its cooldown; a failed read is not a job crash.
          break outer;
        }
        // busy, backoff, complete, capped, stale, progress: nothing to dispatch for this scope now.
        break;
      }
    }
    return { processed, failed, ...(firstError === undefined ? {} : { firstError }) };
  };
}

/** One eligible discovery candidate for the hourly jobs-index sweep, in demand-first order. */
export type DiscoverySweepCandidate = {
  candidateId: number; liveJobCount: number | null; firstSeen: string; id: number;
  /** D-608: its board already passed the D-424 (3) proof in the discovery step (a persisted proof intent). */
  proofed?: boolean;
};
/**
 * D-608: the board already passed the D-424 (3) proof in the discovery step: the proof intent is persisted
 * (resolvedDomain) while the candidate is not proven yet. The jobs-index sweep checks such a candidate in the
 * D-607 lane against the ceiling and re-proves it at check time.
 */
export function discoveryBoardProofed(candidate: Pick<BoardDiscoveryCandidateState, "outcome" | "resolvedDomain">): boolean {
  return candidate.outcome === "proving" && candidate.resolvedDomain !== null;
}
export type DiscoveryIndexContext = { dailyLimit?: number };
export type DiscoveryIndexSource = {
  list(nowMs: number, limit: number): Promise<DiscoverySweepCandidate[]>;
  index(candidate: DiscoverySweepCandidate, now: Date, context: DiscoveryIndexContext): Promise<{ status: JobsIndexStatus }>;
};

export type DiscoveryIndexSourceDeps = {
  enabled?: () => boolean;
  database?: () => Promise<DiscoveryDatabase | null>;
  clock?: RunClock;
  store?: BoardDiscoveryStore;
  readBoard?: (target: { provider: string; token: string; boardUrl: string }) => Promise<BoardProbe>;
  owner?: () => string;
};

const FAILURE_CODE: Record<string, "network" | "http_403" | "http_429" | "http_503" | "invalid_schema" | "over_cap"> = {
  http_403: "http_403", http_429: "http_429", http_503: "http_503", invalid_payload: "invalid_schema",
  invalid_input: "invalid_schema", over_cap: "over_cap", network_error: "network", refused_host: "network",
  redirect_refused: "network", http_error: "network", network: "network",
};

function withBufferOwner<Row extends { leaseOwner: unknown }>(row: Row): Row {
  const owner = row.leaseOwner as Buffer | Uint8Array | null;
  if (owner === null || Buffer.isBuffer(owner)) return row;
  return { ...row, leaseOwner: Buffer.from(owner) };
}

/**
 * Production discovery source for the jobs-index sweep. Off means `list` returns no rows without
 * a database read and `index` answers `not_proven` without I/O. One candidate at a time: fenced CAS
 * claim (once per UTC month), one permitted board read, D-424 domain proof, durable proof intent,
 * then admission inside the existing admitIndexedSource transaction through the locked-proof adapter.
 */
export function createDiscoveryIndexSource(deps: DiscoveryIndexSourceDeps = {}): DiscoveryIndexSource {
  const enabled = deps.enabled ?? (() => BOARD_DISCOVERY_ENABLED);
  const database = deps.database ?? getDb;
  const clock = deps.clock ?? (() => new Date());
  const nextOwner = deps.owner ?? (() => randomBytes(16).toString("hex"));
  const readBoard = deps.readBoard ?? (target => readDiscoveryBoard(discoveryBoardTargetSchema.parse(target)));
  let lazyStore: BoardDiscoveryStore | undefined;
  const storeOf = () => (lazyStore ??= deps.store ?? createBoardDiscoveryStore({ database, clock, enabled: () => true }));

  return {
    async list(nowMs, limit) {
      if (!enabled()) return [];
      const db = await database();
      if (!db) return [];
      const nowDate = new Date(nowMs);
      const month = utcMonth(nowDate);
      const rows = await db.select({
        id: boardDiscoveryCandidates.id, liveJobCount: boardDiscoveryCandidates.liveJobCount,
        firstSeen: boardDiscoveryCandidates.firstSeen,
        outcome: boardDiscoveryCandidates.outcome, resolvedDomain: boardDiscoveryCandidates.resolvedDomain,
      }).from(boardDiscoveryCandidates).where(and(
        eq(boardDiscoveryCandidates.source, "common_crawl"),
        inArray(boardDiscoveryCandidates.outcome, [...BOARD_DISCOVERY_ELIGIBLE_OUTCOMES]),
        lte(boardDiscoveryCandidates.nextEligibleAt, nowDate),
        or(isNull(boardDiscoveryCandidates.lastTriedMonth), lt(boardDiscoveryCandidates.lastTriedMonth, month)),
      )).orderBy(
        desc(boardDiscoveryCandidates.liveJobCount), asc(boardDiscoveryCandidates.firstSeen), asc(boardDiscoveryCandidates.id),
      ).limit(limit);
      return rows.map(row => ({
        candidateId: Number(row.id), liveJobCount: row.liveJobCount, firstSeen: row.firstSeen.toISOString(), id: Number(row.id),
        proofed: discoveryBoardProofed(row),
      })).sort(compareDiscoveryCandidates).slice(0, limit);
    },

    async index(candidate, now, context) {
      if (!enabled()) return { status: "not_proven" };
      const db = await database();
      if (!db) return { status: "unavailable" };
      const store = storeOf();
      const owner = nextOwner();
      const month = utcMonth(now);
      let activeClaim: BoardDiscoveryCandidateClaim | null = null;
      let boardCandidate: BoardDiscoveryBoardCandidate | null = null;
      // D-608: the board already passed the proof in the discovery step, so this check is the D-607 lane's.
      let laneAdmission = false;
      try {
        await db.transaction(async tx => {
          const [row] = await tx.select().from(boardDiscoveryCandidates)
            .where(eq(boardDiscoveryCandidates.id, BigInt(candidate.candidateId))).limit(1).for("update");
          if (!row) return;
          const nowDate = clock();
          const current = decodeBoardDiscoveryCandidate(withBufferOwner(row), nowDate);
          const at = boardDiscoveryTimestampSchema.parse(nowDate.toISOString());
          const eligible = (BOARD_DISCOVERY_ELIGIBLE_OUTCOMES as readonly string[]).includes(current.outcome)
            && current.nextEligibleAt <= at && (current.lastTriedMonth === null || current.lastTriedMonth < month)
            && (current.leaseUntil === null || current.leaseUntil <= at)
            && current.source === "common_crawl" && current.provider !== null && current.token !== null && current.boardUrl !== null;
          if (!eligible) return;
          const identity = boardDiscoveryBoardCandidateSchema.parse({
            source: "common_crawl", provider: current.provider, token: current.token, boardUrl: current.boardUrl,
          });
          const expiresAt = boardDiscoveryTimestampSchema.parse(new Date(nowDate.getTime() + BOARD_DISCOVERY_CLAIM_LEASE_MS).toISOString());
          const fence = current.fence + 1;
          const claimed = boardDiscoveryCandidateStateSchema.parse({
            ...current, outcome: "proving", leaseOwner: owner, leaseUntil: expiresAt, fence, lastTriedMonth: month,
            lastSeen: at > current.lastSeen ? at : current.lastSeen,
          });
          await tx.update(boardDiscoveryCandidates).set({
            outcome: claimed.outcome, leaseOwner: Buffer.from(owner, "hex"), leaseUntil: new Date(expiresAt),
            fence: BigInt(fence), lastTriedMonth: claimed.lastTriedMonth, lastSeen: new Date(claimed.lastSeen),
          }).where(and(eq(boardDiscoveryCandidates.id, BigInt(current.id)), eq(boardDiscoveryCandidates.fence, BigInt(current.fence))));
          activeClaim = boardDiscoveryCandidateClaimSchema.parse({
            candidateId: current.id, candidate: identity, month, owner, candidateFence: fence, claimedAt: at, expiresAt,
          });
          boardCandidate = identity;
          laneAdmission = discoveryBoardProofed(current);
        });
      } catch {
        return { status: "unavailable" };
      }
      const claim = activeClaim as BoardDiscoveryCandidateClaim | null;
      const board = boardCandidate as BoardDiscoveryBoardCandidate | null;
      // Not due (already proved, claimed this month, or leased by another worker): nothing to do here.
      if (claim === null || board === null) return { status: "not_proven" };

      let probe: BoardProbe;
      try { probe = await readBoard({ provider: board.provider, token: board.token, boardUrl: board.boardUrl }); }
      catch { probe = { status: "failed", reason: "network_error" }; }
      const complete = async (result: Parameters<BoardDiscoveryStore["completeCandidate"]>[0]["result"]) => {
        try { return await store.completeCandidate({ claim, now: clock().toISOString(), result }); }
        catch { return null; }
      };
      if (probe.status === "failed") {
        await complete({ kind: "source_unavailable", code: FAILURE_CODE[probe.reason] ?? "network" });
        return { status: "unavailable" };
      }
      if (probe.status !== "found") {
        await complete({ kind: "no_proof", code: "no_proof" });
        return { status: "not_proven" };
      }
      const proof = boardDiscoveryProofIntent(board, probe);
      if (!proof) {
        await complete({ kind: "no_proof", code: "no_proof" });
        return { status: "not_proven" };
      }
      const observedAt = boardDiscoveryTimestampSchema.parse(clock().toISOString());
      const liveJobs = { count: Math.min(probe.jobs.length, 4_294_967_295), observedAt };
      const prepared = await complete({ kind: "proof_intent", proof, liveJobs });
      if (prepared === null || (prepared.status !== "proof_intent_recorded" && prepared.status !== "replay")) return { status: "unavailable" };

      const dailyLimit = Math.max(1, Math.min(context.dailyLimit ?? 200, 5000));
      const adapter = createBoardDiscoveryProofTransaction<DiscoveryTx>({ clock });
      try {
        const admitted = await db.transaction(tx => adapter.withLockedCandidateProof(
          tx,
          { claim, proof, now: clock().toISOString() },
          async intent => {
            const source = boardSourceFromUrl(intent.provider, intent.boardUrl);
            if (!source) return "conflict";
            return admitIndexedSource(tx as never, {
              company: { name: intent.name, domain: intent.domain }, source,
              origin: laneAdmission ? JOBS_INDEX_DISCOVERY_LANE_ORIGIN : "discovery",
              now: clock(), dailyLimit,
            }, clock(), dailyLimit);
          },
        ));
        if (admitted.status === "admitted" || admitted.status === "replay") {
          return { status: admitted.outcome === "added" ? "added" : "already_indexed" };
        }
        if (admitted.status === "not_admitted") return { status: admitted.outcome };
        return { status: "unavailable" };
      } catch {
        return { status: "unavailable" };
      }
    },
  };
}

/**
 * Integration-owned adapter (D-465 §6): lock the candidate inside the caller's EXISTING admission
 * transaction, recheck candidate identity/fence and the exact persisted intent with the fresh clock,
 * invoke the existing admit callback, then recheck time before commit; expiry rolls everything back.
 * Only a successful atomic admission marks proven and clears the lease. A durable replay skips admission.
 */
export function createBoardDiscoveryProofTransaction<Tx = DiscoveryTx>(deps: { clock?: () => Date } = {}): BoardDiscoveryCandidateProofTransaction<Tx> {
  const clock = deps.clock ?? (() => new Date());
  return {
    async withLockedCandidateProof(transaction, rawInput, admit): Promise<BoardDiscoveryCandidateProofResult> {
      const parsed = boardDiscoveryCandidateProofInputSchema.safeParse(rawInput);
      if (!parsed.success) return boardDiscoveryCandidateProofResultSchema.parse({ status: "stale" });
      const input = parsed.data;
      const tx = transaction as unknown as DiscoveryTx;
      const nowDate = clock();
      const at = boardDiscoveryTimestampSchema.parse(nowDate.toISOString());
      const [row] = await tx.select().from(boardDiscoveryCandidates)
        .where(eq(boardDiscoveryCandidates.id, BigInt(input.claim.candidateId))).limit(1).for("update");
      if (!row) return boardDiscoveryCandidateProofResultSchema.parse({ status: "stale" });
      let candidate: BoardDiscoveryCandidateState;
      try { candidate = decodeBoardDiscoveryCandidate(withBufferOwner(row), nowDate); }
      catch (error) {
        if (error instanceof BoardDiscoveryStorageError) return boardDiscoveryCandidateProofResultSchema.parse({ status: "stale" });
        throw error;
      }
      const intentMatches = candidate.resolvedDomain === input.proof.domain
        && candidate.resolvedName === input.proof.name && candidate.proofProvider === input.proof.provider
        && candidate.proofToken === input.proof.token && candidate.proofBoardUrl === input.proof.boardUrl;
      if (intentMatches && candidate.outcome === "proven") {
        return boardDiscoveryCandidateProofResultSchema.parse({ status: "replay", outcome: "already_indexed", candidate });
      }
      const authority = boardDiscoveryCandidateProofAuthoritySchema.safeParse({ claim: input.claim, candidate, now: at, proof: input.proof });
      if (!authority.success) return boardDiscoveryCandidateProofResultSchema.parse({ status: "stale" });
      const outcome: BoardDiscoveryAdmissionOutcome = await admit(authority.data.proof);
      if (boardDiscoveryTimestampSchema.parse(clock().toISOString()) >= input.claim.expiresAt) throw new RollbackProof();
      if (outcome !== "added" && outcome !== "already_indexed") {
        return boardDiscoveryCandidateProofResultSchema.parse({ status: "not_admitted", outcome, candidate });
      }
      const committedAt = boardDiscoveryTimestampSchema.parse(clock().toISOString());
      const updated = boardDiscoveryCandidateStateSchema.parse({
        ...candidate, outcome: "proven",
        lastSeen: committedAt > candidate.lastSeen ? committedAt : candidate.lastSeen,
        leaseOwner: null, leaseUntil: null, lastError: null,
      });
      await tx.update(boardDiscoveryCandidates).set({
        outcome: updated.outcome, lastSeen: new Date(updated.lastSeen),
        leaseOwner: null, leaseUntil: null, lastError: null,
      }).where(eq(boardDiscoveryCandidates.id, BigInt(candidate.id)));
      if (boardDiscoveryTimestampSchema.parse(clock().toISOString()) >= input.claim.expiresAt) throw new RollbackProof();
      return boardDiscoveryCandidateProofResultSchema.parse({ status: "admitted", outcome, candidate: updated });
    },
  };
}

export class RollbackProof extends Error {
  constructor() { super("board discovery proof lease expired before commit"); this.name = "RollbackProof"; }
}
