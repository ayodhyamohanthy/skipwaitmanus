import {
  COMPANY_RESPONSE_TIME_MATURED_HOURS, COMPANY_RESPONSE_TIME_MIN_ANSWERED,
  COMPANY_RESPONSE_TIME_MIN_REFERRERS, COMPANY_RESPONSE_TIME_WINDOW_DAYS,
  companyResponseTimeAdminResponseSchema, companyResponseTimeResponseSchema, roundCompanyResponseTimeHours,
  type CompanyResponseTimeAdminResponse, type CompanyResponseTimeResponse,
} from "@shared/companyResponseTime";
import { REFERRAL_DECISION_ACTIONS } from "../shared/referral";

const DECISION_ACTIONS: ReadonlySet<string> = new Set(REFERRAL_DECISION_ACTIONS);

type Clock = Date | string | null;
export type CompanyResponseTimeRequestRow = Readonly<{
  id: number;
  companyId: number | null;
  coverageVisibleAt: Clock;
  excludedRequest: boolean;
}>;
export type CompanyResponseTimeDecisionRow = Readonly<{
  id: number;
  requestId: number;
  action: string;
  createdAt: Clock;
  canonicalPersonId: number | null;
  excludedActor: boolean;
}>;
/** The source must prove a complete, bounded, consistent snapshot and resolve aliases/exclusions. */
export type CompanyResponseTimeSnapshot = Readonly<{
  requests: readonly CompanyResponseTimeRequestRow[];
  decisions: readonly CompanyResponseTimeDecisionRow[];
}>;
export type CompanyResponseTimeReport = Readonly<{
  company: CompanyResponseTimeResponse;
  admin: CompanyResponseTimeAdminResponse;
}>;
export class CompanyResponseTimeSnapshotError extends Error {
  readonly code = "company_response_time_invalid_snapshot";
  constructor() { super("company_response_time_invalid_snapshot"); this.name = "CompanyResponseTimeSnapshotError"; }
}

const HOUR_MS = 3_600_000;
const isId = (id: number): boolean => Number.isSafeInteger(id) && id > 0;
function milliseconds(clock: Clock): number | null {
  const value = clock === null ? Number.NaN : clock instanceof Date ? clock.getTime() : Date.parse(clock);
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}
function clockKey(clock: Clock): string | number | null {
  return milliseconds(clock) ?? (clock instanceof Date ? `invalid-date:${clock.getTime()}` : clock);
}
function uniqueRows<T extends { readonly id: number }>(rows: readonly T[], signature: (row: T) => string): Map<number, T> {
  const result = new Map<number, T>();
  const signatures = new Map<number, string>();
  for (const row of rows) {
    if (!isId(row.id)) throw new CompanyResponseTimeSnapshotError();
    const key = signature(row);
    if (signatures.has(row.id) && signatures.get(row.id) !== key) throw new CompanyResponseTimeSnapshotError();
    signatures.set(row.id, key);
    result.set(row.id, row);
  }
  return result;
}
function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : sorted[middle - 1] + (sorted[middle] - sorted[middle - 1]) / 2;
}

/** Select whole-history first answers before filtering; no status, profile, or creation-time fallback. */
export function buildCompanyResponseTime(
  snapshot: CompanyResponseTimeSnapshot, nowMs: number, companyId?: number,
): CompanyResponseTimeReport {
  const now = new Date(nowMs);
  if (!Number.isSafeInteger(nowMs) || nowMs < 0 || !Number.isFinite(now.getTime()) || now.getUTCFullYear() > 9999 ||
      (companyId !== undefined && !isId(companyId))) throw new CompanyResponseTimeSnapshotError();
  const requests = uniqueRows(snapshot.requests, row => JSON.stringify([
    row.companyId, clockKey(row.coverageVisibleAt), row.excludedRequest,
  ]));
  const decisions = uniqueRows(snapshot.decisions, row => JSON.stringify([
    row.requestId, row.action, clockKey(row.createdAt), row.canonicalPersonId, row.excludedActor,
  ]));
  const first = new Map<number, Readonly<{ row: CompanyResponseTimeDecisionRow; at: number }>>();
  const unorderable = new Set<number>();
  for (const row of Array.from(requests.values())) {
    if ((row.companyId !== null && !isId(row.companyId)) || typeof row.excludedRequest !== "boolean") {
      throw new CompanyResponseTimeSnapshotError();
    }
  }
  for (const row of Array.from(decisions.values())) {
    if (!requests.has(row.requestId) || !isId(row.requestId) || typeof row.action !== "string" ||
        typeof row.excludedActor !== "boolean" || (row.canonicalPersonId !== null && !isId(row.canonicalPersonId))) {
      throw new CompanyResponseTimeSnapshotError();
    }
    if (!DECISION_ACTIONS.has(row.action)) continue;
    const at = milliseconds(row.createdAt);
    // Any unknown answer clock prevents proof that a different event really came first.
    if (at === null) { unorderable.add(row.requestId); continue; }
    const previous = first.get(row.requestId);
    if (!previous || at < previous.at || (at === previous.at && row.id < previous.row.id)) first.set(row.requestId, { row, at });
  }

  const cutoff = nowMs - COMPANY_RESPONSE_TIME_WINDOW_DAYS * 24 * HOUR_MS;
  const maturedMs = COMPANY_RESPONSE_TIME_MATURED_HOURS * HOUR_MS;
  const globalDurations: number[] = [];
  const companyDurations: number[] = [];
  const decidingPeople = new Set<number>();
  const excluded = { missingVisibility: 0, invalidClock: 0, unresolvedActor: 0 };
  let visibleRequests = 0;
  let answeredWithin72Hours = 0;
  for (const request of Array.from(requests.values())) {
    if (request.excludedRequest || request.companyId === null) continue;
    if (request.coverageVisibleAt === null) { excluded.missingVisibility++; continue; }
    const visibleAt = milliseconds(request.coverageVisibleAt);
    const answer = first.get(request.id);
    if (visibleAt === null || visibleAt > nowMs || unorderable.has(request.id) ||
        (answer && (answer.at < visibleAt || answer.at > nowMs))) {
      excluded.invalidClock++;
      continue;
    }
    if (answer?.row.excludedActor) continue;
    if (answer && answer.row.canonicalPersonId === null) { excluded.unresolvedActor++; continue; }
    // Invalid provenance excludes the whole observation; a valid unanswered one needs no actor.
    const matured = visibleAt >= cutoff && visibleAt <= nowMs - maturedMs;
    if (matured) visibleRequests++;
    if (!answer || answer.at < cutoff) continue;
    const duration = answer.at - visibleAt;
    globalDurations.push(duration);
    if (matured && duration <= maturedMs) answeredWithin72Hours++;
    if (request.companyId === companyId && answer.row.canonicalPersonId !== null) {
      companyDurations.push(duration);
      decidingPeople.add(answer.row.canonicalPersonId);
    }
  }
  const companyMedian = median(companyDurations);
  const company = companyResponseTimeResponseSchema.parse(
    companyMedian !== null && companyDurations.length >= COMPANY_RESPONSE_TIME_MIN_ANSWERED &&
    decidingPeople.size >= COMPANY_RESPONSE_TIME_MIN_REFERRERS
      ? { version: 1, windowDays: COMPANY_RESPONSE_TIME_WINDOW_DAYS, state: "shown", medianHoursRoundedUp: roundCompanyResponseTimeHours(companyMedian) }
      : { version: 1, windowDays: COMPANY_RESPONSE_TIME_WINDOW_DAYS, state: "insufficient" },
  );
  const globalMedian = median(globalDurations);
  const admin = companyResponseTimeAdminResponseSchema.parse({
    version: 1, generatedAt: now.toISOString(), windowDays: COMPANY_RESPONSE_TIME_WINDOW_DAYS,
    answered: { sampleSize: globalDurations.length, medianHours: globalMedian === null ? null : globalMedian / HOUR_MS },
    matured: { visibleRequests, answeredWithin72Hours, shareWithin72Hours: visibleRequests === 0 ? null : answeredWithin72Hours / visibleRequests },
    excluded,
  });
  return { company, admin };
}
