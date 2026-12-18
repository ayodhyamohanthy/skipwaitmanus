// Pure Common Crawl boundaries only: no fetch, storage, scheduler or directory admission.
import { gunzipSync } from "node:zlib";
import { z } from "zod";
import { boardCandidateFromUrl, type BoardDiscoveryBoardCandidate } from "../shared/boardDiscovery";

const INDEX_ORIGIN = "https://index.commoncrawl.org";
const collectionIdSchema = z.string().length(15)
  .regex(/^CC-MAIN-[1-9][0-9]{3}-(?:0[1-9]|[1-4][0-9]|5[0-3])$/);
// Application safety bound with growth room, not a provider quota.
export const COMMON_CRAWL_MAX_COLLECTIONS = 512;
// https://index.commoncrawl.org/collinfo.json, inspected 2026-12-04: these are
// the documented pre-weekly archives. Validate their metadata, never select/fetch them.
// Unknown year/year-range IDs are not silently treated as historical archives.
const legacyCollectionIdSchema = z.enum(["CC-MAIN-2012", "CC-MAIN-2009-2010", "CC-MAIN-2008-2009"]);

/** Exact raw equality, before URL normalization, rejects ports, credentials and extra paths. */
export const commonCrawlCollectionSchema = z.strictObject({
  id: collectionIdSchema,
  endpoint: z.string().max(100),
}).refine(value => value.endpoint === `${INDEX_ORIGIN}/${value.id}-index`, "Use the matching official index endpoint");
export type CommonCrawlCollection = z.infer<typeof commonCrawlCollectionSchema>;

// collinfo.json's known optional metadata is validated, not blindly stripped. Unknown
// keys fail closed so a provider shape change requires review; only id/cdx-api survive.
const metadataDateSchema = z.iso.datetime({ local: true, offset: true }).max(40);
const collectionMetadataSchema = z.strictObject({
  "cdx-api": z.string().max(100),
  name: z.string().min(1).max(256).refine(value => value.trim().length > 0
    && !/[\u0000-\u001f\u007f]/.test(value)).optional(),
  timegate: z.string().max(100).optional(),
  from: metadataDateSchema.optional(),
  to: metadataDateSchema.optional(),
});
const collectionDescriptorSchema = z.union([
  collectionMetadataSchema.extend({ id: collectionIdSchema }),
  collectionMetadataSchema.extend({ id: legacyCollectionIdSchema }),
]).refine(value => value["cdx-api"] === `${INDEX_ORIGIN}/${value.id}-index`
  && (value.timegate === undefined || value.timegate === `${INDEX_ORIGIN}/${value.id}/`), "Use official collection URLs");
const collectionListSchema = z.array(collectionDescriptorSchema).max(COMMON_CRAWL_MAX_COLLECTIONS);
type Failure<Code extends string> = Readonly<{ ok: false; code: Code }>;
export type CommonCrawlCollectionResult = Readonly<{ ok: true; collection: CommonCrawlCollection }>
  | Failure<"invalid_collections" | "conflicting_collections" | "no_collections">;

/** Reject the entire malformed payload rather than silently falling back to an older index. */
export function latestCommonCrawlCollection(payload: unknown): CommonCrawlCollectionResult {
  if (!Array.isArray(payload) || payload.length > COMMON_CRAWL_MAX_COLLECTIONS) return { ok: false, code: "invalid_collections" };
  const parsed = collectionListSchema.safeParse(payload);
  if (!parsed.success) return { ok: false, code: "invalid_collections" };
  const seen = new Map<string, string>();
  let latest: CommonCrawlCollection | null = null;
  let latestOrdinal = -1;
  for (const descriptor of parsed.data) {
    const signature = JSON.stringify([descriptor["cdx-api"], descriptor.name, descriptor.timegate, descriptor.from, descriptor.to]);
    const previous = seen.get(descriptor.id);
    if (previous !== undefined && previous !== signature) return { ok: false, code: "conflicting_collections" };
    seen.set(descriptor.id, signature);
    if (legacyCollectionIdSchema.safeParse(descriptor.id).success) continue;
    const ordinal = Number(descriptor.id.slice(8, 12)) * 100 + Number(descriptor.id.slice(13));
    if (ordinal > latestOrdinal) {
      latestOrdinal = ordinal;
      latest = { id: descriptor.id, endpoint: descriptor["cdx-api"] };
    }
  }
  return latest === null ? { ok: false, code: "no_collections" } : { ok: true, collection: latest };
}

const safeCountSchema = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
/** pageSize counts compressed index blocks, not returned URL rows. We request one block. */
export const commonCrawlPageCountSchema = z.strictObject({
  pages: safeCountSchema, blocks: safeCountSchema, pageSize: z.literal(1),
}).refine(value => value.pages === value.blocks, "Expected one page per compressed block");
export type CommonCrawlPageCount = z.infer<typeof commonCrawlPageCountSchema>;

const HOST_SCOPES = ["boards.greenhouse.io", "job-boards.greenhouse.io", "jobs.lever.co", "jobs.ashbyhq.com", "apply.workable.com"] as const;
const DOMAIN_SCOPES = ["recruitee.com", "teamtailor.com", "jobs.personio.de", "jobs.personio.com", "workable.com"] as const;
export const commonCrawlScopeSchema = z.discriminatedUnion("matchType", [
  z.strictObject({ host: z.enum(HOST_SCOPES), matchType: z.literal("host") }),
  z.strictObject({ host: z.enum(DOMAIN_SCOPES), matchType: z.literal("domain") }),
]);
export type CommonCrawlScope = z.infer<typeof commonCrawlScopeSchema>;
export const COMMON_CRAWL_SCOPES = Object.freeze([
  ...HOST_SCOPES.map(host => Object.freeze({ host, matchType: "host" as const })),
  ...DOMAIN_SCOPES.map(host => Object.freeze({ host, matchType: "domain" as const })),
]);
export type CommonCrawlUrlResult = Readonly<{ ok: true; url: string }>
  | Failure<"invalid_collection" | "invalid_scope" | "invalid_page">;

/** Inputs are revalidated here too: neither persisted descriptors nor callers can widen scope. */
export function commonCrawlIndexUrl(collection: unknown, scope: unknown, page: number | null): CommonCrawlUrlResult {
  const parsedCollection = commonCrawlCollectionSchema.safeParse(collection);
  if (!parsedCollection.success) return { ok: false, code: "invalid_collection" };
  const parsedScope = commonCrawlScopeSchema.safeParse(scope);
  if (!parsedScope.success) return { ok: false, code: "invalid_scope" };
  if (page !== null && !safeCountSchema.safeParse(page).success) return { ok: false, code: "invalid_page" };
  const parameters = new URLSearchParams({ url: parsedScope.data.host, matchType: parsedScope.data.matchType, pageSize: "1" });
  if (page === null) parameters.set("showNumPages", "true");
  else {
    parameters.set("page", String(page));
    parameters.set("output", "json");
    parameters.set("fl", "url");
    parameters.set("filter", "=status:200");
  }
  const url = new URL(parsedCollection.data.endpoint);
  url.search = parameters.toString();
  return { ok: true, url: url.toString() };
}

export const COMMON_CRAWL_MAX_PAGE_BYTES = 4 * 1024 * 1024;
export const COMMON_CRAWL_MAX_LINE_BYTES = 8 * 1024;
export const COMMON_CRAWL_MAX_LINES = 3000;
const indexRowSchema = z.strictObject({ url: z.string() });
export type CommonCrawlBoardPageResult = Readonly<{ ok: true; candidates: readonly BoardDiscoveryBoardCandidate[] }>
  | Failure<"page_too_large" | "too_many_lines" | "line_too_large" | "invalid_json" | "invalid_row" | "conflicting_candidate">;

/** Empty/filtered pages are successful empty results, never pagination end markers.
 * Blank NDJSON lines are ignored but still count toward the bound; CRLF is supported.
 * A failure returns no partial candidates and never echoes provider text or URL data.
 */
export function parseCommonCrawlBoardPage(text: string): CommonCrawlBoardPageResult {
  if (text.length > COMMON_CRAWL_MAX_PAGE_BYTES || Buffer.byteLength(text, "utf8") > COMMON_CRAWL_MAX_PAGE_BYTES) {
    return { ok: false, code: "page_too_large" };
  }
  // Limit split allocation even for a page containing millions of empty lines.
  const lines = text.split(/\r?\n/, COMMON_CRAWL_MAX_LINES + 2);
  if (lines[lines.length - 1] === "") lines.pop();
  if (lines.length > COMMON_CRAWL_MAX_LINES) return { ok: false, code: "too_many_lines" };
  const seen = new Map<string, string>();
  const candidates: BoardDiscoveryBoardCandidate[] = [];
  for (const line of lines) {
    if (Buffer.byteLength(line, "utf8") > COMMON_CRAWL_MAX_LINE_BYTES) return { ok: false, code: "line_too_large" };
    if (line.trim() === "") continue;
    let payload: unknown;
    try { payload = JSON.parse(line); }
    catch { return { ok: false, code: "invalid_json" }; }
    const parsed = indexRowSchema.safeParse(payload);
    if (!parsed.success) return { ok: false, code: "invalid_row" };
    const candidate = boardCandidateFromUrl(parsed.data.url);
    if (!candidate) continue;
    const key = `${candidate.provider}:${candidate.token}`;
    const previousUrl = seen.get(key);
    // Equal provider/token does not prove equal regional boards; never let input order decide.
    if (previousUrl !== undefined && previousUrl !== candidate.boardUrl) return { ok: false, code: "conflicting_candidate" };
    if (previousUrl !== undefined) continue;
    seen.set(key, candidate.boardUrl);
    candidates.push(candidate);
  }
  return { ok: true, candidates };
}


// ---------------------------------------------------------------- raw-index fallback boundaries (D-608)
/** Official raw-index origin used only when the CDX index server fails or throttles a scope. */
export const COMMON_CRAWL_RAW_INDEX_ORIGIN = "https://data.commoncrawl.org";
export const COMMON_CRAWL_MAX_RAW_CLUSTER_BYTES = 160 * 1024 * 1024;
export const COMMON_CRAWL_MAX_RAW_CLUSTER_LINES = 2_000_000;
export const COMMON_CRAWL_MAX_RAW_BLOCK_COMPRESSED_BYTES = 4 * 1024 * 1024;
export const COMMON_CRAWL_MAX_RAW_BLOCK_BYTES = 8 * 1024 * 1024;
export const COMMON_CRAWL_RAW_CLUSTER_TIMEOUT_MS = 120_000;
export const COMMON_CRAWL_RAW_BLOCK_TIMEOUT_MS = 30_000;

const rawBlockSchema = z.strictObject({
  shard: z.string().regex(/^cdx-[0-9]{5}\.gz$/),
  offset: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  length: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
}).refine(value => value.offset <= Number.MAX_SAFE_INTEGER - value.length, "Block range is unsafe");
export type CommonCrawlRawBlock = Readonly<z.infer<typeof rawBlockSchema>>;
export type CommonCrawlRawIndex = Readonly<{ byScope: ReadonlyMap<string, readonly CommonCrawlRawBlock[]> }>;
export type CommonCrawlRawIndexCache = {
  get(collectionId: string): CommonCrawlRawIndex | undefined;
  set(collectionId: string, index: CommonCrawlRawIndex): void;
  prefersRaw(collectionId: string, scope: CommonCrawlScope): boolean;
  preferRaw(collectionId: string, scope: CommonCrawlScope): void;
};

const rawScopeKey = (scope: CommonCrawlScope): string => `${scope.matchType}:${scope.host}`;

/** One official collection-local raw-index base: `.../collections/<id>/indexes`. */
function rawIndexBase(collection: unknown): { ok: true; base: string } | Failure<"invalid_collection"> {
  const parsed = commonCrawlCollectionSchema.safeParse(collection);
  if (!parsed.success) return { ok: false, code: "invalid_collection" };
  return { ok: true, base: `${COMMON_CRAWL_RAW_INDEX_ORIGIN}/cc-index/collections/${parsed.data.id}/indexes` };
}

export function commonCrawlRawClusterIndexUrl(collection: unknown): { ok: true; url: string } | Failure<"invalid_collection"> {
  const base = rawIndexBase(collection);
  return base.ok ? { ok: true, url: `${base.base}/cluster.idx` } : base;
}

export function commonCrawlRawBlockUrl(collection: unknown, block: unknown): { ok: true; url: string } | Failure<"invalid_collection" | "invalid_block"> {
  const base = rawIndexBase(collection);
  if (!base.ok) return base;
  const parsed = rawBlockSchema.safeParse(block);
  if (!parsed.success) return { ok: false, code: "invalid_block" };
  return { ok: true, url: `${base.base}/${parsed.data.shard}` };
}

/** SURT prefixes whose raw CDX blocks cover the scope; domain scopes also cover their subdomains. */
export function commonCrawlRawScopePrefixes(scope: unknown): { ok: true; prefixes: readonly string[] } | Failure<"invalid_scope"> {
  const parsed = commonCrawlScopeSchema.safeParse(scope);
  if (!parsed.success) return { ok: false, code: "invalid_scope" };
  const reversedHost = parsed.data.host.split(".").reverse().join(",");
  const prefixes = [`${reversedHost})/`];
  if (parsed.data.matchType === "domain") prefixes.push(`${reversedHost},`);
  return { ok: true, prefixes };
}

type RawClusterLine = Readonly<{ key: string; block: CommonCrawlRawBlock }>;
function parseRawClusterLine(line: string): RawClusterLine | null {
  if (line.length === 0) return null;
  const fields = line.split("\t");
  if (fields.length !== 4 && fields.length !== 5) return null;
  const first = fields[0] ?? "";
  if (/[\u0000-\u001f\u007f]/.test(first)) return null;
  const head = /^([^\s]+) ([0-9]{14})$/.exec(first);
  if (!head) return null;
  if (!/^[0-9]+$/.test(fields[2] ?? "") || !/^[0-9]+$/.test(fields[3] ?? "")) return null;
  if (fields.length === 5 && !/^[0-9]+$/.test(fields[4] ?? "")) return null;
  const offset = Number(fields[2]);
  const length = Number(fields[3]);
  if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) || length <= 0 || offset > Number.MAX_SAFE_INTEGER - length) return null;
  const block = rawBlockSchema.safeParse({ shard: fields[1], offset, length });
  if (!block.success) return null;
  return { key: head[1]!, block: block.data };
}

/**
 * Parse one recorded cluster.idx once and retain only the compact blocks for the declared
 * scopes. A block range includes the last block before a prefix boundary (its rows may cross
 * into the scope) and every block whose first key is inside the prefix range.
 */
export function parseCommonCrawlClusterIndex(text: string, scopes: readonly CommonCrawlScope[] = COMMON_CRAWL_SCOPES):
  { ok: true; index: CommonCrawlRawIndex } | Failure<"too_large" | "too_many_lines" | "invalid_cluster"> {
  if (typeof text !== "string" || Buffer.byteLength(text, "utf8") > COMMON_CRAWL_MAX_RAW_CLUSTER_BYTES) return { ok: false, code: "too_large" };
  const validScopes: CommonCrawlScope[] = [];
  for (const scope of scopes) {
    const parsedScope = commonCrawlScopeSchema.safeParse(scope);
    if (!parsedScope.success) return { ok: false, code: "invalid_cluster" };
    validScopes.push(parsedScope.data);
  }
  const byScope = new Map<string, readonly CommonCrawlRawBlock[]>();
  const states = validScopes.map(scope => {
    const prefixes = commonCrawlRawScopePrefixes(scope);
    if (!prefixes.ok) throw new Error("validated scope lost its prefixes");
    return {
      scope,
      ranges: prefixes.prefixes.map(prefix => ({
        prefix, upper: `${prefix}\uffff`, lastBefore: null as { order: number; block: CommonCrawlRawBlock } | null,
        predecessor: null as { order: number; block: CommonCrawlRawBlock } | null, started: false, done: false,
        blocks: [] as Array<{ order: number; block: CommonCrawlRawBlock }>,
      })),
    };
  });
  let position = 0;
  let order = 0;
  while (position < text.length) {
    let newline = text.indexOf("\n", position);
    if (newline === -1) newline = text.length;
    let line = text.slice(position, newline);
    position = newline + 1;
    if (line.endsWith("\r")) line = line.slice(0, -1);
    if (line.length === 0) continue;
    order += 1;
    if (order > COMMON_CRAWL_MAX_RAW_CLUSTER_LINES) return { ok: false, code: "too_many_lines" };
    const entry = parseRawClusterLine(line);
    if (!entry) return { ok: false, code: "invalid_cluster" };
    for (const state of states) {
      for (const range of state.ranges) {
        if (range.done) continue;
        if (!range.started) {
          if (entry.key < range.prefix) {
            range.lastBefore = { order, block: entry.block };
            continue;
          }
          range.started = true;
          range.predecessor = range.lastBefore;
        }
        if (entry.key < range.upper) range.blocks.push({ order, block: entry.block });
        else range.done = true;
      }
    }
  }
  for (const state of states) {
    const ordered: Array<{ order: number; block: CommonCrawlRawBlock }> = [];
    for (const range of state.ranges) {
      if (!range.started) range.predecessor = range.lastBefore;
      if (range.predecessor !== null) ordered.push(range.predecessor);
      ordered.push(...range.blocks);
    }
    ordered.sort((left, right) => left.order - right.order);
    const seen = new Set<string>();
    const blocks: CommonCrawlRawBlock[] = [];
    for (const item of ordered) {
      const key = `${item.block.shard}:${item.block.offset}:${item.block.length}`;
      if (seen.has(key)) continue;
      seen.add(key);
      blocks.push(item.block);
    }
    byScope.set(rawScopeKey(state.scope), blocks);
  }
  return { ok: true, index: { byScope } };
}

export function commonCrawlRawBlocksForScope(index: CommonCrawlRawIndex, scope: unknown): readonly CommonCrawlRawBlock[] {
  const parsed = commonCrawlScopeSchema.safeParse(scope);
  if (!parsed.success) return [];
  return index.byScope.get(rawScopeKey(parsed.data)) ?? [];
}

const rawIndexRowSchema = z.strictObject({
  url: z.string(),
  mime: z.string().optional(),
  "mime-detected": z.string().optional(),
  status: z.string().optional(),
  digest: z.string().optional(),
  length: z.string().optional(),
  offset: z.string().optional(),
  filename: z.string().optional(),
  charset: z.string().optional(),
  languages: z.string().optional(),
  recordid: z.string().optional(),
  redirect: z.string().optional(),
  truncated: z.string().optional(),
});

function rawCandidateMatchesScope(candidate: BoardDiscoveryBoardCandidate, scope: CommonCrawlScope): boolean {
  switch (scope.host) {
    case "boards.greenhouse.io": case "job-boards.greenhouse.io": return candidate.provider === "greenhouse";
    case "jobs.lever.co": return candidate.provider === "lever";
    case "jobs.ashbyhq.com": return candidate.provider === "ashby";
    case "apply.workable.com": case "workable.com": return candidate.provider === "workable";
    default: return new URL(candidate.boardUrl).hostname.endsWith(`.${scope.host}`);
  }
}

/** Decompress and validate one raw gzip CDX block (status-200 URLs only) into scoped board candidates. */
export function parseCommonCrawlRawBlock(bytes: Uint8Array, scope: CommonCrawlScope):
  { ok: true; candidates: readonly BoardDiscoveryBoardCandidate[] }
  | Failure<"too_large" | "too_many_lines" | "line_too_large" | "invalid_block"> {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength > COMMON_CRAWL_MAX_RAW_BLOCK_COMPRESSED_BYTES) return { ok: false, code: "too_large" };
  let decompressed: Buffer;
  try {
    decompressed = gunzipSync(Buffer.from(bytes), { maxOutputLength: COMMON_CRAWL_MAX_RAW_BLOCK_BYTES });
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    return { ok: false, code: code === "ERR_BUFFER_TOO_LARGE" ? "too_large" : "invalid_block" };
  }
  if (decompressed.byteLength > COMMON_CRAWL_MAX_RAW_BLOCK_BYTES) return { ok: false, code: "too_large" };
  const text = decompressed.toString("utf8");
  const lines = text.split(/\r?\n/, COMMON_CRAWL_MAX_LINES + 2);
  if (lines[lines.length - 1] === "") lines.pop();
  if (lines.length > COMMON_CRAWL_MAX_LINES) return { ok: false, code: "too_many_lines" };
  const seen = new Map<string, string>();
  const candidates: BoardDiscoveryBoardCandidate[] = [];
  for (const line of lines) {
    if (Buffer.byteLength(line, "utf8") > COMMON_CRAWL_MAX_LINE_BYTES) return { ok: false, code: "line_too_large" };
    if (line.trim() === "") continue;
    const brace = line.indexOf("{");
    if (brace <= 0) return { ok: false, code: "invalid_block" };
    const prefix = line.slice(0, brace);
    if (!/^[^\s]+ [0-9]{14} $/.test(prefix)) return { ok: false, code: "invalid_block" };
    let payload: unknown;
    try { payload = JSON.parse(line.slice(brace)); } catch { return { ok: false, code: "invalid_block" }; }
    const row = rawIndexRowSchema.safeParse(payload);
    if (!row.success) return { ok: false, code: "invalid_block" };
    if (row.data.status !== "200") continue;
    const candidate = boardCandidateFromUrl(row.data.url);
    if (!candidate || !rawCandidateMatchesScope(candidate, scope)) continue;
    const key = `${candidate.provider}:${candidate.token}`;
    const previousUrl = seen.get(key);
    if (previousUrl !== undefined && previousUrl !== candidate.boardUrl) return { ok: false, code: "invalid_block" };
    if (previousUrl !== undefined) continue;
    seen.set(key, candidate.boardUrl);
    candidates.push(candidate);
  }
  return { ok: true, candidates };
}

/** Bounded in-process cache: one parsed cluster.idx per collection per month, plus raw preference per scope. */
export function createCommonCrawlRawIndexCache(maxCollections = 4): CommonCrawlRawIndexCache {
  const limit = Number.isInteger(maxCollections) && maxCollections > 0 ? maxCollections : 4;
  const indexes = new Map<string, CommonCrawlRawIndex>();
  const preferred = new Set<string>();
  return {
    get(collectionId) { return indexes.get(collectionId); },
    set(collectionId, index) {
      if (!indexes.has(collectionId) && indexes.size >= limit) {
        const oldest = indexes.keys().next().value;
        if (oldest !== undefined) {
          indexes.delete(oldest);
          const prefix = `${oldest}|`;
          for (const key of Array.from(preferred)) if (key.startsWith(prefix)) preferred.delete(key);
        }
      }
      indexes.set(collectionId, index);
    },
    prefersRaw(collectionId, scope) { return preferred.has(`${collectionId}|${rawScopeKey(scope)}`); },
    preferRaw(collectionId, scope) { preferred.add(`${collectionId}|${rawScopeKey(scope)}`); },
  };
}

// ---------------------------------------------------------------- transport composition (runtime row)
// SEARCH-board-discovery-runtime (D-465, D-504): the harvester composes the durable store with the
// existing bounded parsers and one injectable HTTP transport. It never selects a latest collection
// for a scope that has one pinned, never reads a WARC body, never retries a consumed request, and
// never runs while the store says the scope is capped or complete. No scheduler mounts it
// (integration owns mounting), and the activation switch stays off in shared/boardDiscovery.ts.
import type { BoardDiscoveryStore, BoardDiscoveryRequest, BoardDiscoveryCommitPageInput } from "./boardDiscoveryStoreContracts";
import type { BoardDiscoveryCursorState, BoardDiscoveryFailureCode } from "./boardDiscoveryRows";
const INDEX_HOST = "index.commoncrawl.org";
/** Official metadata endpoint returning the published archive list (`latestCommonCrawlCollection`). */
export const COMMON_CRAWL_COLLECTION_LIST_URL = `https://${INDEX_HOST}/collinfo.json`;

/** One raw transport answer. `retryAfter` is the upstream Retry-After header value, when present. */
export type BoardDiscoveryResponse =
  | { ok: true; status: number; text: string; bytes?: Uint8Array; retryAfter?: string | null }
  | { ok: false; status?: number; reason?: string; retryAfter?: string | null };
export type CommonCrawlTransportOptions = Readonly<{ range?: Readonly<{ start: number; endInclusive: number }> }>;
export type BoardDiscoveryTransport = (url: string, options?: CommonCrawlTransportOptions) => Promise<BoardDiscoveryResponse>;

/** Parse a Retry-After header (delta-seconds or HTTP date) into the exact UTC instant; never in the past. */
export function boardDiscoveryRetryAfter(value: string | null | undefined, nowMs: number): string | null {
  if (!value) return null;
  const seconds = /^\d+$/.test(value.trim()) ? Number(value.trim()) : NaN;
  if (Number.isFinite(seconds)) return new Date(nowMs + seconds * 1_000).toISOString();
  const date = Date.parse(value);
  return Number.isFinite(date) && date > nowMs ? new Date(date).toISOString() : null;
}

type FailureCode = "http_403" | "http_429" | "http_503" | "http_error" | "network";
function responseFailure(response: Extract<BoardDiscoveryResponse, { ok: false }>): FailureCode {
  const status = response.status;
  if (status === 403 || response.reason === "http_403") return "http_403";
  if (status === 429 || response.reason === "http_429") return "http_429";
  if (status === 503 || response.reason === "http_503") return "http_503";
  if (response.reason === "http_error") return "http_error";
  return "network";
}

export type BoardDiscoveryHarvestResult =
  | { status: "off" | "policy_disallowed" | "invalid_input" | "storage_error" | "stale" }
  | { status: "progress"; cursor: null }
  | { status: "busy" | "backoff"; retryAt: string }
  | { status: "complete" }
  | { status: "capped"; limit: "monthly_requests" | "scope_pages" | "step_attempts" }
  | { status: "step"; kind: "metadata" | "count" | "page"; committed: boolean; next: "metadata" | "count" | "page" | "complete" | "capped" }
  | { status: "failed"; code: string; backoffUntil: string };

export type BoardDiscoveryHarvestInput = {
  store: Pick<BoardDiscoveryStore, "readProgress" | "reserveRequest" | "commitPage" | "recordSourceFailure">;
  transport: BoardDiscoveryTransport;
  source: "common_crawl";
  month: string;
  scope: CommonCrawlScope;
  owner: string;
  now: () => Date;
  /** Shared per-process cluster.idx cache and raw-fallback preference (the sweep owns one). */
  rawCache?: CommonCrawlRawIndexCache;
};

/**
 * Run one bounded step of the harvester for one scope. It reads the durable progress, reserves exactly
 * the next step, performs that single request through the injected transport (the guarded fetch in
 * production), then commits the parsed success or records the failure with its cooldown. Capped or
 * complete progress ends without a request. Requests are never retried here: an uncertain response is
 * recorded as a failure so the store's unknown-send cooldown applies before another dispatch.
 */
export async function harvestBoardDiscoveryStep(input: BoardDiscoveryHarvestInput): Promise<BoardDiscoveryHarvestResult> {
  const at = input.now();
  if (!Number.isFinite(at.getTime())) return { status: "invalid_input" };
  const now = at.toISOString();
  const progress = await input.store.readProgress({ source: input.source, month: input.month, scope: input.scope, now });
  if (progress.status !== "progress") return refused(progress.status);
  const cursor = progress.cursor;
  if (cursor === null) {
    const reserved = await input.store.reserveRequest({
      source: input.source, month: input.month, scope: input.scope, owner: input.owner, now, cursorVersion: 0,
      kind: "metadata", page: null, collection: null, totalPages: null,
    });
    if (reserved.status !== "reserved") return reserveOutcome(reserved);
    return performStep(input, reserved.request);
  }
  if (cursor.state === "complete") return { status: "complete" };
  if (cursor.state === "capped") return { status: "capped", limit: cursor.totalPages === null ? "monthly_requests" : "scope_pages" };
  const reserved = await input.store.reserveRequest(
    cursor.collectionId === null
      ? { source: input.source, month: input.month, scope: input.scope, owner: input.owner, now, cursorVersion: cursor.version, kind: "metadata", page: null, collection: null, totalPages: null }
      : cursor.totalPages === null
        ? { source: input.source, month: input.month, scope: input.scope, owner: input.owner, now, cursorVersion: cursor.version, kind: "count", collection: { id: cursor.collectionId, endpoint: cursor.collectionEndpoint ?? "" }, page: null, totalPages: null }
        : { source: input.source, month: input.month, scope: input.scope, owner: input.owner, now, cursorVersion: cursor.version, kind: "page", collection: { id: cursor.collectionId, endpoint: cursor.collectionEndpoint ?? "" }, page: cursor.nextPage, totalPages: cursor.totalPages },
  );
  if (reserved.status !== "reserved") return reserveOutcome(reserved);
  return performStep(input, reserved.request);
}

function refused(status: string): BoardDiscoveryHarvestResult {
  if (status === "off" || status === "policy_disallowed" || status === "invalid_input" || status === "storage_error") {
    return { status };
  }
  return { status: "stale" };
}

function reserveOutcome(result:
  | { status: "off" | "policy_disallowed" | "invalid_input" | "storage_error" | "stale" }
  | { status: "busy" | "backoff"; retryAt: string }
  | { status: "complete" }
  | { status: "capped"; limit: "monthly_requests" | "scope_pages" | "step_attempts" }
  | { status: "reserved"; request: BoardDiscoveryRequest }): BoardDiscoveryHarvestResult {
  if (result.status === "reserved") return { status: "stale" };
  if (result.status === "capped") return { status: "capped", limit: result.limit };
  return result;
}

async function recordFailureCode(input: BoardDiscoveryHarvestInput, request: BoardDiscoveryRequest, code: BoardDiscoveryFailureCode, at: string): Promise<BoardDiscoveryHarvestResult> {
  const failed = await input.store.recordSourceFailure({ request, now: at, code, retryAfter: null });
  return failed.status === "recorded" || failed.status === "replay"
    ? { status: "failed", code, backoffUntil: failed.backoffUntil }
    : { status: "stale" };
}

async function recordInvalid(input: BoardDiscoveryHarvestInput, request: BoardDiscoveryRequest, at: string): Promise<BoardDiscoveryHarvestResult> {
  return recordFailureCode(input, request, "invalid_schema", at);
}

async function recordTransportFailure(input: BoardDiscoveryHarvestInput, request: BoardDiscoveryRequest, response: Extract<BoardDiscoveryResponse, { ok: false }>): Promise<BoardDiscoveryHarvestResult> {
  const currentMs = input.now().getTime();
  const code = responseFailure(response);
  // http_error (e.g. 404/410/5xx) maps to the closed network/store cooldown; upstream 403/429/503 keep their own.
  const mapped = code === "http_error" ? "network" : code;
  const failed = await input.store.recordSourceFailure({
    request, now: input.now().toISOString(), code: mapped, retryAfter: boardDiscoveryRetryAfter(response.retryAfter, currentMs),
  });
  return failed.status === "recorded" || failed.status === "replay"
    ? { status: "failed", code: mapped, backoffUntil: failed.backoffUntil }
    : { status: "stale" };
}

async function commitStepResult(input: BoardDiscoveryHarvestInput, request: BoardDiscoveryRequest, result: BoardDiscoveryCommitPageInput["result"]): Promise<BoardDiscoveryHarvestResult> {
  const committed = await input.store.commitPage({ request, now: input.now().toISOString(), result });
  if (committed.status !== "committed" && committed.status !== "replay") return { status: "stale" };
  return { status: "step", kind: request.kind, committed: true, next: cursorStateOf(committed.cursor) };
}

async function performRawIndexStep(input: BoardDiscoveryHarvestInput, request: BoardDiscoveryRequest, cache: CommonCrawlRawIndexCache): Promise<BoardDiscoveryHarvestResult> {
  const collection = request.kind === "metadata" ? null : request.collection;
  if (collection === null) return recordInvalid(input, request, input.now().toISOString());
  cache.preferRaw(collection.id, request.scope);
  let rawIndex = cache.get(collection.id);
  if (!rawIndex) {
    const clusterUrl = commonCrawlRawClusterIndexUrl(collection);
    if (!clusterUrl.ok) return recordInvalid(input, request, input.now().toISOString());
    const response = await input.transport(clusterUrl.url);
    if (!response.ok) return recordTransportFailure(input, request, response);
    const parsedCluster = parseCommonCrawlClusterIndex(response.text);
    if (!parsedCluster.ok) return recordFailureCode(input, request, parsedCluster.code === "invalid_cluster" ? "invalid_schema" : "over_cap", input.now().toISOString());
    rawIndex = parsedCluster.index;
    cache.set(collection.id, rawIndex);
  }
  const blocks = commonCrawlRawBlocksForScope(rawIndex, request.scope);
  if (request.kind === "count") {
    return commitStepResult(input, request, { kind: "count", count: { pages: blocks.length, blocks: blocks.length, pageSize: 1 } });
  }
  if (request.kind !== "page" || request.totalPages === null || request.page === null) {
    return recordInvalid(input, request, input.now().toISOString());
  }
  // If the normal CDX count preceded a later page failure, unused leading boundary blocks are
  // skipped so the next page maps to the same ordinal CDX block; a missing tail commits an empty page.
  const offset = Math.max(0, blocks.length - request.totalPages);
  const block = blocks[offset + request.page];
  if (!block) return commitStepResult(input, request, { kind: "page", candidates: [] });
  const blockUrl = commonCrawlRawBlockUrl(collection, block);
  if (!blockUrl.ok) return recordInvalid(input, request, input.now().toISOString());
  const response = await input.transport(blockUrl.url, { range: { start: block.offset, endInclusive: block.offset + block.length - 1 } });
  if (!response.ok) return recordTransportFailure(input, request, response);
  if (!(response.bytes instanceof Uint8Array)) return recordFailureCode(input, request, "invalid_schema", input.now().toISOString());
  const parsedBlock = parseCommonCrawlRawBlock(response.bytes, request.scope);
  if (!parsedBlock.ok) return recordFailureCode(input, request, parsedBlock.code === "invalid_block" ? "invalid_schema" : "over_cap", input.now().toISOString());
  return commitStepResult(input, request, { kind: "page", candidates: [...parsedBlock.candidates] });
}

async function performStep(input: BoardDiscoveryHarvestInput, request: BoardDiscoveryRequest): Promise<BoardDiscoveryHarvestResult> {
  const rawCache = input.rawCache ?? createCommonCrawlRawIndexCache();
  const collection = request.kind === "metadata" ? null : request.collection;
  if (collection !== null && rawCache.prefersRaw(collection.id, request.scope)) {
    return performRawIndexStep(input, request, rawCache);
  }
  const urlResult = request.kind === "metadata"
    ? { ok: true as const, url: COMMON_CRAWL_COLLECTION_LIST_URL }
    : commonCrawlIndexUrl(request.collection, request.scope, request.kind === "page" ? request.page : null);
  if (!urlResult.ok) return recordInvalid(input, request, input.now().toISOString());
  const response = await input.transport(urlResult.url);
  if (!response.ok) {
    if (collection !== null) {
      rawCache.preferRaw(collection.id, request.scope);
      return performRawIndexStep(input, request, rawCache);
    }
    return recordTransportFailure(input, request, response);
  }
  const at = input.now().toISOString();
  let result: BoardDiscoveryCommitPageInput["result"];
  if (request.kind === "metadata") {
    let payload: unknown;
    try { payload = JSON.parse(response.text); } catch { return recordInvalid(input, request, at); }
    const collections = latestCommonCrawlCollection(payload);
    if (!collections.ok) return recordInvalid(input, request, at);
    result = { kind: "metadata", collection: collections.collection };
  } else if (request.kind === "count") {
    let payload: unknown;
    try { payload = JSON.parse(response.text); } catch { return recordInvalid(input, request, at); }
    const count = commonCrawlPageCountSchema.safeParse(payload);
    if (!count.success) return recordInvalid(input, request, at);
    result = { kind: "count", count: count.data };
  } else {
    const page = parseCommonCrawlBoardPage(response.text);
    if (!page.ok) return recordInvalid(input, request, at);
    result = { kind: "page", candidates: [...page.candidates] };
  }
  return commitStepResult(input, request, result);
}

const cursorStateOf = (cursor: BoardDiscoveryCursorState): "metadata" | "count" | "page" | "complete" | "capped" =>
  cursor.state === "complete" ? "complete"
    : cursor.state === "capped" ? "capped"
      : cursor.collectionId === null ? "metadata" : cursor.totalPages === null ? "count" : "page";
