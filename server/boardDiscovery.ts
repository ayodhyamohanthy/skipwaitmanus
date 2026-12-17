// Pure Common Crawl boundaries only: no fetch, storage, scheduler or directory admission.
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

// ---------------------------------------------------------------- transport composition (runtime row)
// SEARCH-board-discovery-runtime (D-465, D-504): the harvester composes the durable store with the
// existing bounded parsers and one injectable HTTP transport. It never selects a latest collection
// for a scope that has one pinned, never reads a WARC body, never retries a consumed request, and
// never runs while the store says the scope is capped or complete. No scheduler mounts it
// (integration owns mounting), and the activation switch stays off in shared/boardDiscovery.ts.
import type { BoardDiscoveryStore, BoardDiscoveryRequest, BoardDiscoveryCommitPageInput } from "./boardDiscoveryStoreContracts";
import type { BoardDiscoveryCursorState } from "./boardDiscoveryRows";
const INDEX_HOST = "index.commoncrawl.org";
/** Official metadata endpoint returning the published archive list (`latestCommonCrawlCollection`). */
export const COMMON_CRAWL_COLLECTION_LIST_URL = `https://${INDEX_HOST}/collinfo.json`;

/** One raw transport answer. `retryAfter` is the upstream Retry-After header value, when present. */
export type BoardDiscoveryResponse =
  | { ok: true; status: number; text: string; retryAfter?: string | null }
  | { ok: false; status?: number; reason?: string; retryAfter?: string | null };
export type BoardDiscoveryTransport = (url: string) => Promise<BoardDiscoveryResponse>;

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

async function recordInvalid(input: BoardDiscoveryHarvestInput, request: BoardDiscoveryRequest, at: string): Promise<BoardDiscoveryHarvestResult> {
  const failed = await input.store.recordSourceFailure({ request, now: at, code: "invalid_schema", retryAfter: null });
  return failed.status === "recorded" || failed.status === "replay"
    ? { status: "failed", code: "invalid_schema", backoffUntil: failed.backoffUntil }
    : { status: "stale" };
}

async function performStep(input: BoardDiscoveryHarvestInput, request: BoardDiscoveryRequest): Promise<BoardDiscoveryHarvestResult> {
  const urlResult = request.kind === "metadata"
    ? { ok: true as const, url: COMMON_CRAWL_COLLECTION_LIST_URL }
    : commonCrawlIndexUrl(request.collection, request.scope, request.kind === "page" ? request.page : null);
  if (!urlResult.ok) return recordInvalid(input, request, input.now().toISOString());
  const response = await input.transport(urlResult.url);
  if (!response.ok) {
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
  const committed = await input.store.commitPage({ request, now: at, result });
  if (committed.status !== "committed" && committed.status !== "replay") return { status: "stale" };
  return { status: "step", kind: request.kind, committed: true, next: cursorStateOf(committed.cursor) };
}

const cursorStateOf = (cursor: BoardDiscoveryCursorState): "metadata" | "count" | "page" | "complete" | "capped" =>
  cursor.state === "complete" ? "complete"
    : cursor.state === "capped" ? "capped"
      : cursor.collectionId === null ? "metadata" : cursor.totalPages === null ? "count" : "page";
