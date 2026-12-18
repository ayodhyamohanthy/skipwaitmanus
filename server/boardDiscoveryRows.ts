// Server-only 0137 read boundary. Normalized states retain SQL field names; only
// BIGINTs, UTC dates, BINARY(16) owners and encoded scopes change representation.
import { z } from "zod";
import type { boardDiscoveryCandidates, boardDiscoveryMonths, boardDiscoveryCursors, boardDiscoverySources } from "../drizzle/schema";
import { boardDiscoveryBoardCandidateSchema, boardDiscoveryCompanyCandidateSchema, boardDiscoveryProviderSchema, boardDiscoverySourceSchema, boardDiscoveryTokenSchema } from "../shared/boardDiscovery";
import { jobsIndexDomainSchema } from "../shared/jobsIndex";
import { commonCrawlCollectionSchema, commonCrawlScopeSchema, type CommonCrawlCollection, type CommonCrawlScope } from "./boardDiscovery";

export const BOARD_DISCOVERY_MAX_REQUESTS_PER_MONTH = 100;
export const BOARD_DISCOVERY_MAX_DATA_DISPATCHES = 10;
export const BOARD_DISCOVERY_MAX_STEP_ATTEMPTS = 3;
export const BOARD_DISCOVERY_FAILURE_CODES = ["policy_disallowed", "http_403", "http_429", "http_503", "network", "invalid_schema", "over_cap", "storage", "identity_conflict", "no_proof"] as const;
export const boardDiscoveryFailureCodeSchema = z.enum(BOARD_DISCOVERY_FAILURE_CODES);
export type BoardDiscoveryFailureCode = z.infer<typeof boardDiscoveryFailureCodeSchema>;
export const boardDiscoverySafeIntegerSchema = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
export const boardDiscoveryIdSchema = boardDiscoverySafeIntegerSchema.min(1);
export const boardDiscoveryMonthSchema = z.string().regex(/^[1-9][0-9]{3}-(?:0[1-9]|1[0-2])$/);
export const boardDiscoveryTimestampSchema = z.iso.datetime({ precision: 3 }).refine(value =>
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value && Number(value.slice(0, 4)) >= 1000);
export const boardDiscoveryOwnerSchema = z.string().regex(/^[0-9a-f]{32}$/);
export const boardDiscoveryDomainSchema = z.string().min(1).max(255).refine(value => {
  const parsed = jobsIndexDomainSchema.safeParse(value);
  return parsed.success && parsed.data === value;
});
export const boardDiscoveryNameSchema = z.string().min(1).max(160)
  .refine(value => value === value.trim() && !/[\u0000-\u001f\u007f]/.test(value));
const entitySchema = boardDiscoveryCompanyCandidateSchema.shape.entityId;
const liveCountSchema = boardDiscoverySafeIntegerSchema.max(4_294_967_295);
export const boardDiscoveryLiveJobsSchema = z.strictObject({ count: liveCountSchema, observedAt: boardDiscoveryTimestampSchema });
export type BoardDiscoveryLiveJobs = z.infer<typeof boardDiscoveryLiveJobsSchema>;
function canonicalBoard(provider: string | null, token: string | null, boardUrl: string | null): boolean {
  return boardDiscoveryBoardCandidateSchema.safeParse({ source: "common_crawl", provider, token, boardUrl }).success;
}
/** Intent only: canonical public identity to recheck in the existing admission transaction. */
export const boardDiscoveryProofIntentSchema = z.strictObject({
  domain: boardDiscoveryDomainSchema, name: boardDiscoveryNameSchema,
  provider: boardDiscoveryProviderSchema, token: boardDiscoveryTokenSchema, boardUrl: z.string().max(2_000),
}).refine(value => canonicalBoard(value.provider, value.token, value.boardUrl));
export type BoardDiscoveryProofIntent = z.infer<typeof boardDiscoveryProofIntentSchema>;
export const boardDiscoveryCandidateStateSchema = z.strictObject({
  id: boardDiscoveryIdSchema, source: boardDiscoverySourceSchema,
  provider: boardDiscoveryProviderSchema.nullable(), token: boardDiscoveryTokenSchema.nullable(), boardUrl: z.string().max(2_000).nullable(),
  domain: boardDiscoveryDomainSchema.nullable(), name: boardDiscoveryNameSchema.nullable(), entityId: entitySchema.nullable(),
  employeeCount: boardDiscoverySafeIntegerSchema.nullable(), conflictBoardUrl: z.string().max(2_000).nullable(), conflictEntityId: entitySchema.nullable(),
  firstSeen: boardDiscoveryTimestampSchema, lastSeen: boardDiscoveryTimestampSchema, lastTriedMonth: boardDiscoveryMonthSchema.nullable(),
  nextEligibleAt: boardDiscoveryTimestampSchema, outcome: z.enum(["pending", "proving", "proven", "no_proof", "source_unavailable", "identity_conflict"]),
  liveJobCount: liveCountSchema.nullable(), liveJobObservedAt: boardDiscoveryTimestampSchema.nullable(),
  resolvedDomain: boardDiscoveryDomainSchema.nullable(), resolvedName: boardDiscoveryNameSchema.nullable(),
  proofProvider: boardDiscoveryProviderSchema.nullable(), proofToken: boardDiscoveryTokenSchema.nullable(), proofBoardUrl: z.string().max(2_000).nullable(),
  leaseOwner: boardDiscoveryOwnerSchema.nullable(), leaseUntil: boardDiscoveryTimestampSchema.nullable(),
  fence: boardDiscoverySafeIntegerSchema, lastError: boardDiscoveryFailureCodeSchema.nullable(),
}).refine(value => {
  const board = value.source === "common_crawl";
  if (board ? !canonicalBoard(value.provider, value.token, value.boardUrl)
    || value.domain !== null || value.name !== null || value.entityId !== null || value.employeeCount !== null || value.conflictEntityId !== null
    : value.provider !== null || value.token !== null || value.boardUrl !== null || value.conflictBoardUrl !== null
      || !boardDiscoveryCompanyCandidateSchema.safeParse({ source: value.source, domain: value.domain, name: value.name, entityId: value.entityId, employeeCount: value.employeeCount }).success) return false;
  if (value.firstSeen > value.lastSeen || value.nextEligibleAt < value.firstSeen
    || (value.liveJobCount === null) !== (value.liveJobObservedAt === null)
    || (value.liveJobObservedAt !== null && value.liveJobObservedAt < value.firstSeen)
    || (value.leaseOwner === null) !== (value.leaseUntil === null)
    || (value.outcome === "proving") !== (value.leaseOwner !== null)
    || (value.leaseUntil !== null && value.leaseUntil <= value.firstSeen)) return false;
  const proofAbsent = value.resolvedDomain === null && value.resolvedName === null && value.proofProvider === null && value.proofToken === null && value.proofBoardUrl === null;
  const proof = boardDiscoveryProofIntentSchema.safeParse({ domain: value.resolvedDomain, name: value.resolvedName, provider: value.proofProvider, token: value.proofToken, boardUrl: value.proofBoardUrl });
  if (!proofAbsent && (!proof.success || (value.outcome !== "proving" && value.outcome !== "proven")
    || (board ? value.provider !== value.proofProvider || value.token !== value.proofToken || value.boardUrl !== value.proofBoardUrl : value.domain !== value.resolvedDomain))) return false;
  if (value.outcome === "proven" && proofAbsent) return false;
  const attempted = ["proving", "proven", "no_proof", "source_unavailable"].includes(value.outcome);
  if (attempted && (value.lastTriedMonth === null || value.fence === 0)) return false;
  if (value.lastTriedMonth !== null && value.lastTriedMonth < value.firstSeen.slice(0, 7)) return false;
  if ((value.outcome === "no_proof" || value.outcome === "source_unavailable") && value.lastTriedMonth !== null) {
    const nextMonth = new Date(`${value.lastTriedMonth}-01T00:00:00.000Z`);
    nextMonth.setUTCMonth(nextMonth.getUTCMonth() + 1);
    if (Date.parse(value.nextEligibleAt) < nextMonth.getTime()) return false;
  }
  if (value.outcome !== "identity_conflict") return value.conflictBoardUrl === null && value.conflictEntityId === null;
  return proofAbsent && (board ? value.conflictBoardUrl !== value.boardUrl && canonicalBoard(value.provider, value.token, value.conflictBoardUrl)
    : value.conflictEntityId !== null && value.conflictEntityId !== value.entityId);
}, "Invalid persisted candidate authority");
export type BoardDiscoveryCandidateState = z.infer<typeof boardDiscoveryCandidateStateSchema>;
export const boardDiscoveryMonthStateSchema = z.strictObject({
  source: boardDiscoverySourceSchema, month: boardDiscoveryMonthSchema,
  requestsUsed: boardDiscoverySafeIntegerSchema.max(BOARD_DISCOVERY_MAX_REQUESTS_PER_MONTH),
}).refine(value => value.source !== "wikidata" || value.requestsUsed === 0);
export type BoardDiscoveryMonthState = z.infer<typeof boardDiscoveryMonthStateSchema>;

/** Stable SQL key; no arbitrary host, alias, URL, or unreviewed Wikidata scope. */
export function boardDiscoveryScopeKey(scope: CommonCrawlScope): string {
  const parsed = commonCrawlScopeSchema.parse(scope);
  return `${parsed.matchType}:${parsed.host}`;
}
/** A collection's ISO week must have started by the observation time. */
export function boardDiscoveryCollectionIsObservable(collection: CommonCrawlCollection, at: string): boolean {
  if (!commonCrawlCollectionSchema.safeParse(collection).success || !boardDiscoveryTimestampSchema.safeParse(at).success) return false;
  const start = new Date(`${collection.id.slice(8, 12)}-01-04T00:00:00.000Z`);
  start.setUTCDate(start.getUTCDate() - (start.getUTCDay() + 6) % 7 + (Number(collection.id.slice(13)) - 1) * 7);
  return start.getTime() <= Date.parse(at);
}
export const boardDiscoveryCursorStateSchema = z.strictObject({
  source: z.literal("common_crawl"), month: boardDiscoveryMonthSchema, scope: commonCrawlScopeSchema,
  collectionId: z.string().length(15).nullable(), collectionEndpoint: z.string().max(100).nullable(),
  totalPages: boardDiscoverySafeIntegerSchema.nullable(), nextPage: boardDiscoverySafeIntegerSchema,
  dataDispatches: boardDiscoverySafeIntegerSchema.max(BOARD_DISCOVERY_MAX_DATA_DISPATCHES),
  retryCount: boardDiscoverySafeIntegerSchema.max(BOARD_DISCOVERY_MAX_STEP_ATTEMPTS), version: boardDiscoverySafeIntegerSchema,
  state: z.enum(["pending", "reading", "complete", "capped", "source_unavailable"]),
}).refine(value => {
  const unpinned = value.collectionId === null && value.collectionEndpoint === null;
  const collection = commonCrawlCollectionSchema.safeParse({ id: value.collectionId, endpoint: value.collectionEndpoint });
  const monthEnd = new Date(`${value.month}-01T00:00:00.000Z`);
  monthEnd.setUTCMonth(monthEnd.getUTCMonth() + 1);
  if (!unpinned && (!collection.success || !boardDiscoveryCollectionIsObservable(collection.data, new Date(monthEnd.getTime() - 1).toISOString()))) return false;
  if ((value.totalPages !== null && unpinned) || value.nextPage > value.dataDispatches
    || (value.totalPages === null ? value.nextPage !== 0 || value.dataDispatches !== 0 : value.nextPage > value.totalPages)) return false;
  if (value.totalPages !== null && (value.dataDispatches < value.nextPage + value.retryCount
    || value.dataDispatches > value.nextPage * BOARD_DISCOVERY_MAX_STEP_ATTEMPTS + value.retryCount)) return false;
  if (value.state === "complete") return value.totalPages !== null && value.nextPage === value.totalPages && value.retryCount === 0;
  if (value.state === "reading") return value.totalPages !== null && value.nextPage < value.totalPages;
  if (value.state === "pending") return value.totalPages === null;
  return value.totalPages === null || value.nextPage < value.totalPages;
}, "Invalid persisted cursor authority");
export type BoardDiscoveryCursorState = z.infer<typeof boardDiscoveryCursorStateSchema>;
export const boardDiscoverySourceStateSchema = z.strictObject({
  source: boardDiscoverySourceSchema, leaseOwner: boardDiscoveryOwnerSchema.nullable(), leaseUntil: boardDiscoveryTimestampSchema.nullable(),
  fence: boardDiscoverySafeIntegerSchema, nextDispatchAt: boardDiscoveryTimestampSchema, backoffUntil: boardDiscoveryTimestampSchema.nullable(),
  requestSequence: boardDiscoverySafeIntegerSchema, inflightMonth: boardDiscoveryMonthSchema.nullable(), inflightScope: commonCrawlScopeSchema.nullable(),
  inflightPage: boardDiscoverySafeIntegerSchema.nullable(), inflightKind: z.enum(["metadata", "count", "page"]).nullable(), lastError: boardDiscoveryFailureCodeSchema.nullable(),
}).refine(value => {
  if ((value.leaseOwner === null) !== (value.leaseUntil === null)) return false;
  if (value.inflightKind === null) return value.inflightMonth === null && value.inflightScope === null && value.inflightPage === null && value.leaseOwner === null;
  return value.source === "common_crawl" && value.inflightMonth !== null && value.inflightScope !== null
    && value.leaseOwner !== null && value.fence > 0 && value.requestSequence > 0
    && (value.inflightKind === "page" ? value.inflightPage !== null : value.inflightPage === null);
}, "Invalid persisted source authority");
export type BoardDiscoverySourceState = z.infer<typeof boardDiscoverySourceStateSchema>;

export type BoardDiscoveryCandidateRow = typeof boardDiscoveryCandidates.$inferSelect;
export type BoardDiscoveryMonthRow = typeof boardDiscoveryMonths.$inferSelect;
export type BoardDiscoveryCursorRow = typeof boardDiscoveryCursors.$inferSelect;
export type BoardDiscoverySourceRow = typeof boardDiscoverySources.$inferSelect;
// CAST(BIGINT AS CHAR) selections preserve precision before mysql2 sees a value.
// Derive every column/nullability from Drizzle; numbers are deliberately excluded.
type ExactBigIntRead<Row> = { [Key in keyof Row]: Row[Key] extends bigint ? bigint | string : Row[Key] extends bigint | null ? bigint | string | null : Row[Key] };
export type BoardDiscoveryCandidateReadRow = ExactBigIntRead<BoardDiscoveryCandidateRow>;
export type BoardDiscoveryCursorReadRow = ExactBigIntRead<BoardDiscoveryCursorRow>;
export type BoardDiscoverySourceReadRow = ExactBigIntRead<BoardDiscoverySourceRow>;
export class BoardDiscoveryStorageError extends Error {
  readonly code = "board_discovery_storage_invalid" as const;
  constructor() { super("Board discovery storage is invalid"); this.name = "BoardDiscoveryStorageError"; }
}
function invalid(): never { throw new BoardDiscoveryStorageError(); }
function sanitized<Value>(decode: () => Value): Value {
  try { return decode(); } catch { throw new BoardDiscoveryStorageError(); }
}
function integer(value: bigint | string): number {
  if (typeof value !== "bigint" && (typeof value !== "string" || !/^(?:0|[1-9][0-9]*)$/.test(value) || value.length > 16)) invalid();
  const exact = BigInt(value);
  if (exact < BigInt(0) || exact > BigInt(Number.MAX_SAFE_INTEGER)) invalid();
  return Number(exact);
}
function nullableInteger(value: bigint | string | null): number | null { return value === null ? null : integer(value); }
function timestamp(value: Date): string {
  if (!(value instanceof Date) || !Number.isFinite(value.getTime())) invalid();
  return boardDiscoveryTimestampSchema.parse(value.toISOString());
}
function nullableTimestamp(value: Date | null): string | null { return value === null ? null : timestamp(value); }
function leaseOwner(value: Buffer | null): string | null {
  if (value === null) return null;
  return Buffer.isBuffer(value) && value.length === 16 ? value.toString("hex") : invalid();
}
function scope(value: string): CommonCrawlScope {
  const [matchType, host] = value.split(":");
  const parsed = commonCrawlScopeSchema.parse({ matchType, host });
  return boardDiscoveryScopeKey(parsed) === value ? parsed : invalid();
}
/** All decoders require the caller's injected application UTC, never the DB clock. */
export function decodeBoardDiscoveryCandidate(row: BoardDiscoveryCandidateReadRow, now: Date): BoardDiscoveryCandidateState {
  return sanitized(() => {
    const at = timestamp(now);
    const value = boardDiscoveryCandidateStateSchema.parse({ ...row,
      id: integer(row.id), employeeCount: nullableInteger(row.employeeCount), fence: integer(row.fence),
      firstSeen: timestamp(row.firstSeen), lastSeen: timestamp(row.lastSeen), nextEligibleAt: timestamp(row.nextEligibleAt),
      liveJobObservedAt: nullableTimestamp(row.liveJobObservedAt), leaseOwner: leaseOwner(row.leaseOwner), leaseUntil: nullableTimestamp(row.leaseUntil),
    });
    if (value.lastSeen > at || (value.liveJobObservedAt !== null && value.liveJobObservedAt > at)
      || (value.lastTriedMonth !== null && value.lastTriedMonth > at.slice(0, 7))) invalid();
    return value;
  });
}
export function decodeBoardDiscoveryMonth(row: BoardDiscoveryMonthRow, now: Date): BoardDiscoveryMonthState {
  return sanitized(() => {
    const value = boardDiscoveryMonthStateSchema.parse(row);
    return value.month <= timestamp(now).slice(0, 7) ? value : invalid();
  });
}
export function decodeBoardDiscoveryCursor(row: BoardDiscoveryCursorReadRow, now: Date): BoardDiscoveryCursorState {
  return sanitized(() => {
    const at = timestamp(now);
    const value = boardDiscoveryCursorStateSchema.parse({ ...row, scope: scope(row.scope), totalPages: nullableInteger(row.totalPages),
      nextPage: integer(row.nextPage), version: integer(row.version) });
    const collection = commonCrawlCollectionSchema.safeParse({ id: value.collectionId, endpoint: value.collectionEndpoint });
    if (value.month > at.slice(0, 7) || (collection.success && !boardDiscoveryCollectionIsObservable(collection.data, at))) invalid();
    return value;
  });
}
export function decodeBoardDiscoverySource(row: BoardDiscoverySourceReadRow, now: Date): BoardDiscoverySourceState {
  return sanitized(() => {
    const at = timestamp(now);
    const value = boardDiscoverySourceStateSchema.parse({ ...row, leaseOwner: leaseOwner(row.leaseOwner), leaseUntil: nullableTimestamp(row.leaseUntil),
      fence: integer(row.fence), requestSequence: integer(row.requestSequence), inflightPage: nullableInteger(row.inflightPage),
      nextDispatchAt: timestamp(row.nextDispatchAt), backoffUntil: nullableTimestamp(row.backoffUntil), inflightScope: row.inflightScope === null ? null : scope(row.inflightScope) });
    return value.inflightMonth === null || value.inflightMonth <= at.slice(0, 7) ? value : invalid();
  });
}
