// D-1157 (AGENT-ACT-request-review-state): read-only review state for a seeker's
// own pending referral requests, shared by the REST grant list and the private
// MCP grant list. Owner comes only from the verified grant; foreign and blocked
// rows are omitted; a failed visibility read fails closed, while a failed history
// read leaves reviewState null once visibility is proven. Never returns referrer
// identity, assignment flags, actors, event ids or claim times.
import { and, eq, inArray } from "drizzle-orm";
import { referralRequests, referralTransitionEvents } from "../drizzle/schema";
import { claimLapseAtMs } from "../shared/referral";
import type { AgentReviewState } from "../shared/seekerAgents";
import { getBlockedRequestIds } from "./blocksRoutes";
import { getDb } from "./db";
import { HELD_ASK_HISTORY_SINCE } from "./heldAsk";

/** Bounded chunk size for owner-scoped request, transition and block reads. */
export const AGENT_REVIEW_STATE_CHUNK = 200;

/** Actions that start or end a pickup or assignment (D-038, D-021, D-433, D-050). */
export const AGENT_REVIEW_ACTIONS = [
  "claim", "claim_lapse", "referred_lapse", "step_back", "pass", "employment_change", "allocation_lapse",
] as const;

const RELEASE_ACTIONS: ReadonlySet<string> = new Set([
  "claim_lapse", "referred_lapse", "step_back", "pass", "employment_change", "allocation_lapse",
]);

/** One owner-scoped current request row, as the review-state decision needs it. */
export type AgentReviewRequestRow = {
  id: number;
  jobSeekerId: number;
  status: string;
  referrerId: number | null;
  waitingForCoverage: boolean;
  revision?: number;
  createdAt: Date | string | number;
  updatedAt?: Date | string | number;
};

/** One claim or release transition event. */
export type AgentReviewEventRow = {
  id: number;
  referralRequestId: number;
  action: string;
  actorUserId: number | null;
  resultingStatus: string;
  createdAt: Date | string | number;
};

export type AgentRequestReviewStateDeps = {
  readOwnedRequests: (ownerUserId: number, ids: readonly number[]) => Promise<AgentReviewRequestRow[]>;
  readEvents: (ids: readonly number[]) => Promise<AgentReviewEventRow[]>;
  readBlockedIds: (ownerUserId: number, ids: readonly number[]) => Promise<Set<number>>;
};

export type AgentRequestReviewStateInput = {
  ownerUserId: number;
  rows: ReadonlyArray<Record<string, unknown>>;
  nowMs: number;
  deps?: Partial<AgentRequestReviewStateDeps>;
};

const MAX_SNAPSHOT_ATTEMPTS = 2;

function timeMs(value: unknown): number | null {
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.getTime() : null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string" || !value) return null;
  const parsed = Date.parse(value.includes("T") ? value : `${value.replace(" ", "T")}Z`);
  return Number.isNaN(parsed) ? null : parsed;
}

function requestIdOf(row: Record<string, unknown>): number | null {
  const id = Number(row.id);
  return Number.isInteger(id) && id > 0 ? id : null;
}

function requestIds(rows: ReadonlyArray<Record<string, unknown>>): number[] {
  const ids: number[] = [];
  const seen = new Set<number>();
  for (const row of rows) {
    const id = requestIdOf(row);
    if (id !== null && !seen.has(id)) { seen.add(id); ids.push(id); }
  }
  return ids;
}

function chunks<T>(values: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let offset = 0; offset < values.length; offset += size) out.push(values.slice(offset, offset + size));
  return out;
}

function latestEventById(events: readonly AgentReviewEventRow[]):
  | { state: "none" }
  | { state: "invalid" }
  | { state: "event"; event: AgentReviewEventRow } {
  let latest: AgentReviewEventRow | null = null;
  let latestId = -Infinity;
  let sawAny = false;
  for (const event of events) {
    sawAny = true;
    const id = Number(event.id);
    if (!Number.isInteger(id) || id <= 0) continue;
    if (latest === null || id > latestId) { latest = event; latestId = id; }
  }
  if (latest !== null) return { state: "event", event: latest };
  return sawAny ? { state: "invalid" } : { state: "none" };
}

/**
 * The review state for one owned, unblocked current request row. Pure and
 * deterministic: the caller supplies the single JS clock reading `nowMs`.
 */
export function reviewStateFor(current: AgentReviewRequestRow, events: readonly AgentReviewEventRow[], nowMs: number): AgentReviewState | null {
  if (current.status !== "pending") return null;
  const rawReferrer = current.referrerId === null || current.referrerId === undefined ? null : current.referrerId;
  const referrerId = rawReferrer === null ? null : Number(rawReferrer);
  if (referrerId !== null && (!Number.isInteger(referrerId) || referrerId <= 0)) return null;
  if (current.waitingForCoverage === true && referrerId !== null) return null;
  const created = timeMs(current.createdAt);
  if (created === null) return null;
  const latest = latestEventById(events);
  if (latest.state === "invalid") return null;
  if (latest.state === "none") {
    if (referrerId === null) return "waiting";
    // Before claims were recorded as transition events an assigned ask may be a
    // claim nobody recorded, so it cannot be proven unclaimed (heldAsk.ts).
    return created >= HELD_ASK_HISTORY_SINCE.getTime() ? "waiting" : null;
  }
  const event = latest.event;
  if (event.action === "claim") {
    if (event.resultingStatus !== "pending") return null;
    if (typeof event.actorUserId !== "number" || !Number.isInteger(event.actorUserId) || event.actorUserId <= 0) return null;
    if (referrerId === null || event.actorUserId !== referrerId) return null;
    const claimedAt = timeMs(event.createdAt);
    if (claimedAt === null || claimedAt > nowMs) return null;
    // D-038: a claim lapses at 48 h even before the sweep runs; equality is stale.
    if (nowMs >= claimLapseAtMs(claimedAt)) return null;
    return "under_review";
  }
  if (RELEASE_ACTIONS.has(event.action)) {
    if (referrerId === null) return "waiting";
    // A release clears the assignment; a later hold or allocation has no claim
    // event and is waiting, unless the request predates recorded claims.
    return created >= HELD_ASK_HISTORY_SINCE.getTime() ? "waiting" : null;
  }
  return null;
}

async function readOwnedRequestsChunked(deps: AgentRequestReviewStateDeps, ownerUserId: number, ids: readonly number[]): Promise<Map<number, AgentReviewRequestRow>> {
  const owned = new Map<number, AgentReviewRequestRow>();
  for (const chunk of chunks(ids, AGENT_REVIEW_STATE_CHUNK)) {
    for (const row of await deps.readOwnedRequests(ownerUserId, chunk)) {
      const id = Number(row.id);
      if (!Number.isInteger(id) || id <= 0) continue;
      if (Number(row.jobSeekerId) !== ownerUserId) continue;
      owned.set(id, row);
    }
  }
  return owned;
}

async function readBlockedIdsChunked(deps: AgentRequestReviewStateDeps, ownerUserId: number, ids: readonly number[]): Promise<Set<number>> {
  const blocked = new Set<number>();
  for (const chunk of chunks(ids, AGENT_REVIEW_STATE_CHUNK)) {
    for (const id of Array.from(await deps.readBlockedIds(ownerUserId, chunk))) {
      const numeric = Number(id);
      if (Number.isInteger(numeric) && numeric > 0) blocked.add(numeric);
    }
  }
  return blocked;
}

async function readEventsChunked(deps: AgentRequestReviewStateDeps, ids: readonly number[]): Promise<AgentReviewEventRow[]> {
  const events: AgentReviewEventRow[] = [];
  for (const chunk of chunks(ids, AGENT_REVIEW_STATE_CHUNK)) events.push(...await deps.readEvents(chunk));
  return events;
}

function groupEvents(events: readonly AgentReviewEventRow[]): Map<number, AgentReviewEventRow[]> {
  const grouped = new Map<number, AgentReviewEventRow[]>();
  for (const event of events) {
    const requestId = Number(event.referralRequestId);
    if (!Number.isInteger(requestId) || requestId <= 0) continue;
    const list = grouped.get(requestId) ?? [];
    list.push(event);
    grouped.set(requestId, list);
  }
  return grouped;
}

function sameRequestState(before: Map<number, AgentReviewRequestRow>, after: Map<number, AgentReviewRequestRow>, ids: readonly number[]): boolean {
  for (const id of ids) {
    const left = before.get(id);
    const right = after.get(id);
    if (!left || !right) return false;
    if (Number(left.jobSeekerId) !== Number(right.jobSeekerId)) return false;
    if (left.status !== right.status) return false;
    if ((left.referrerId ?? null) !== (right.referrerId ?? null)) return false;
    if ((left.waitingForCoverage === true) !== (right.waitingForCoverage === true)) return false;
    if ((left.revision ?? null) !== (right.revision ?? null)) return false;
    if (timeMs(left.updatedAt) !== timeMs(right.updatedAt)) return false;
  }
  return true;
}

const defaultDeps: AgentRequestReviewStateDeps = {
  readOwnedRequests: async (ownerUserId, ids) => {
    const db = await getDb();
    if (!db) throw new Error("Database unavailable");
    return db.select({
      id: referralRequests.id,
      jobSeekerId: referralRequests.jobSeekerId,
      status: referralRequests.status,
      referrerId: referralRequests.referrerId,
      waitingForCoverage: referralRequests.waitingForCoverage,
      revision: referralRequests.revision,
      createdAt: referralRequests.createdAt,
      updatedAt: referralRequests.updatedAt,
    }).from(referralRequests).where(and(inArray(referralRequests.id, [...ids]), eq(referralRequests.jobSeekerId, ownerUserId)));
  },
  readEvents: async ids => {
    const db = await getDb();
    if (!db) throw new Error("Database unavailable");
    return db.select({
      id: referralTransitionEvents.id,
      referralRequestId: referralTransitionEvents.referralRequestId,
      action: referralTransitionEvents.action,
      actorUserId: referralTransitionEvents.actorUserId,
      resultingStatus: referralTransitionEvents.resultingStatus,
      createdAt: referralTransitionEvents.createdAt,
    }).from(referralTransitionEvents).where(and(
      inArray(referralTransitionEvents.referralRequestId, [...ids]),
      inArray(referralTransitionEvents.action, [...AGENT_REVIEW_ACTIONS]),
    ));
  },
  readBlockedIds: (ownerUserId, ids) => getBlockedRequestIds(ownerUserId, [...ids]),
};

/**
 * Attach `reviewState` to the grant owner's visible rows and omit foreign and
 * blocked rows. Visibility failures throw so the adapter answers its existing
 * sanitized unavailable response; a failed history read returns null states.
 */
export async function applyAgentRequestReviewState(
  input: AgentRequestReviewStateInput,
): Promise<Array<Record<string, unknown> & { reviewState: AgentReviewState | null }>> {
  const { ownerUserId, rows, nowMs } = input;
  if (!Number.isInteger(ownerUserId) || ownerUserId <= 0) throw new Error("A verified grant owner is required");
  if (!Number.isFinite(nowMs)) throw new Error("A valid clock is required");
  const deps: AgentRequestReviewStateDeps = { ...defaultDeps, ...input.deps };
  const ids = requestIds(rows);
  if (ids.length === 0) return [];

  for (let attempt = 0; attempt < MAX_SNAPSHOT_ATTEMPTS; attempt += 1) {
    const owned = await readOwnedRequestsChunked(deps, ownerUserId, ids);
    const blocked = await readBlockedIdsChunked(deps, ownerUserId, ids);
    const visible = rows.filter(row => {
      const id = requestIdOf(row);
      return id !== null && owned.has(id) && !blocked.has(id);
    });
    if (visible.length === 0) return [];
    const visibleIds = requestIds(visible);
    let events: AgentReviewEventRow[] | null = null;
    try {
      events = await readEventsChunked(deps, visibleIds);
    } catch {
      events = null;
    }
    // Revalidate the owner-scoped request rows after the history read so the
    // request state and history come from one consistent view; retry once if a
    // row changed mid-read, then fail closed rather than mix two states.
    const recheck = await readOwnedRequestsChunked(deps, ownerUserId, visibleIds);
    if (!sameRequestState(owned, recheck, visibleIds)) continue;
    const grouped = events === null ? null : groupEvents(events);
    return visible.map(row => {
      const id = requestIdOf(row) as number;
      const current = owned.get(id) as AgentReviewRequestRow;
      return { ...row, reviewState: grouped === null ? null : reviewStateFor(current, grouped.get(id) ?? [], nowMs) };
    });
  }
  throw new Error("Referral request state changed while it was being read");
}
