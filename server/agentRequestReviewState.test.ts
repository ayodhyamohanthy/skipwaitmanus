// D-1157 (AGENT-ACT-request-review-state): the shared read-only review-state module.
// A pending request is `waiting` only when its unclaimed state is proven, `under_review`
// only with a current unexpired D-038 claim by the current assignee, and `null` for
// non-pending, legacy, partial, contradictory or stale evidence. Foreign and blocked
// rows are omitted; a failed visibility read fails closed, while a failed history read
// leaves reviewState null once visibility is proven.
import { getTableColumns } from "drizzle-orm";
import type { MySqlTable } from "drizzle-orm/mysql-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { REFERRAL_TIMERS_SINCE, claimLapseAtMs } from "../shared/referral";
import {
  agentMcpRequestSchema, agentMcpRequestsResponseSchema, agentRequestViewSchema, agentRequestsResponseSchema,
} from "../shared/seekerAgents";
import { referralRequests, referralTransitionEvents, userBlocks } from "../drizzle/schema";
import { createInMemoryDrizzle, type Row } from "./inMemoryDrizzle.testkit";

const mocks = vi.hoisted(() => ({ drizzle: vi.fn(), createPool: vi.fn() }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: mocks.drizzle }));
vi.mock("mysql2/promise", () => ({ createPool: mocks.createPool }));

import {
  AGENT_REVIEW_STATE_CHUNK, applyAgentRequestReviewState,
  type AgentRequestReviewStateDeps, type AgentReviewEventRow, type AgentReviewRequestRow,
} from "./agentRequestReviewState";

const NOW = Date.parse("2026-12-23T12:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const OWNER = 7;
const OTHER = 8;
const REFERRER_A = 88;
const REFERRER_B = 89;
const AFTER_CUTOFF = new Date("2026-12-01T00:00:00.000Z");
const BEFORE_CUTOFF = new Date("2026-09-20T23:59:59.000Z");

const requestRow = (over: Partial<AgentReviewRequestRow> & { id: number }): AgentReviewRequestRow => ({
  jobSeekerId: OWNER, status: "pending", referrerId: null, waitingForCoverage: false,
  revision: 1, createdAt: AFTER_CUTOFF, updatedAt: AFTER_CUTOFF, ...over,
});
const eventRow = (over: Partial<AgentReviewEventRow> & { id: number; referralRequestId: number }): AgentReviewEventRow => ({
  action: "claim", actorUserId: REFERRER_A, resultingStatus: "pending", createdAt: new Date(NOW - HOUR), ...over,
});
const listRow = (id: number, over: Record<string, unknown> = {}) => ({ id, status: "pending", ...over });

type HarnessOptions = {
  requests?: AgentReviewRequestRow[];
  events?: AgentReviewEventRow[];
  blocked?: number[];
  fail?: { requests?: boolean; events?: boolean; blocked?: boolean };
  onChange?: (call: number, ids: readonly number[]) => AgentReviewRequestRow[] | undefined;
};

function harness(options: HarnessOptions = {}) {
  const calls = { requests: [] as number[][], events: [] as number[][], blocked: [] as number[][] };
  let requestCall = 0;
  const deps: AgentRequestReviewStateDeps = {
    readOwnedRequests: async (ownerUserId, ids) => {
      calls.requests.push([...ids]);
      requestCall += 1;
      if (options.fail?.requests) throw new Error("request read failed");
      const changed = options.onChange?.(requestCall, ids);
      if (changed) return changed;
      return (options.requests ?? []).filter(row => ids.includes(row.id) && row.jobSeekerId === ownerUserId);
    },
    readEvents: async ids => {
      calls.events.push([...ids]);
      if (options.fail?.events) throw new Error("history read failed");
      return (options.events ?? []).filter(event => ids.includes(event.referralRequestId));
    },
    readBlockedIds: async (_ownerUserId, ids) => {
      calls.blocked.push([...ids]);
      if (options.fail?.blocked) throw new Error("block read failed");
      return new Set((options.blocked ?? []).filter(id => ids.includes(id)));
    },
  };
  return { deps, calls };
}

async function stateFor(request: AgentReviewRequestRow, events: AgentReviewEventRow[] = [], nowMs = NOW) {
  const { deps } = harness({ requests: [request], events });
  const [row] = await applyAgentRequestReviewState({ ownerUserId: OWNER, rows: [listRow(request.id)], nowMs, deps });
  return row?.reviewState;
}

describe("the review-state table (D-1157)", () => {
  it("answers waiting for a personal-link hold, waiting for a queue allocation, and under_review for a pickup", async () => {
    const hold = requestRow({ id: 1, referrerId: REFERRER_A });
    const allocation = requestRow({ id: 2, referrerId: REFERRER_A });
    const pickup = requestRow({ id: 3, referrerId: REFERRER_A });
    const events = [eventRow({ id: 10, referralRequestId: 3, actorUserId: REFERRER_A, createdAt: new Date(NOW - HOUR) })];
    for (let repeat = 0; repeat < 3; repeat += 1) {
      const { deps } = harness({ requests: [hold, allocation, pickup], events });
      const rows = await applyAgentRequestReviewState({ ownerUserId: OWNER, rows: [listRow(1), listRow(2), listRow(3)], nowMs: NOW, deps });
      expect(rows.map(row => [row.id, row.reviewState])).toEqual([[1, "waiting"], [2, "waiting"], [3, "under_review"]]);
    }
  });

  it("keeps independent histories apart", async () => {
    const requests = [requestRow({ id: 1, referrerId: REFERRER_A }), requestRow({ id: 2, referrerId: null })];
    const events = [
      eventRow({ id: 10, referralRequestId: 1, actorUserId: REFERRER_A }),
      eventRow({ id: 11, referralRequestId: 2, action: "claim_lapse", actorUserId: REFERRER_A }),
    ];
    const { deps } = harness({ requests, events });
    const rows = await applyAgentRequestReviewState({ ownerUserId: OWNER, rows: [listRow(1), listRow(2)], nowMs: NOW, deps });
    expect(rows.map(row => row.reviewState)).toEqual(["under_review", "waiting"]);
  });

  it.each([
    ["absent", null],
    ["zero", 0],
    ["negative", -1],
    ["fractional", 1.5],
    ["NaN", Number.NaN],
    ["string", "88"],
    ["another employee", REFERRER_B],
  ])("never reports under_review for a claim with an %s actor", async (_label, actor) => {
    const request = requestRow({ id: 1, referrerId: REFERRER_A });
    const events = [eventRow({ id: 10, referralRequestId: 1, actorUserId: actor as number | null })];
    expect(await stateFor(request, events)).toBeNull();
  });

  it("picks the latest claim or release by event id, not row order or timestamp", async () => {
    const at = new Date(NOW - HOUR);
    const release = eventRow({ id: 11, referralRequestId: 1, action: "claim_lapse", actorUserId: REFERRER_A, createdAt: at });
    const claim = eventRow({ id: 10, referralRequestId: 1, action: "claim", actorUserId: REFERRER_A, createdAt: at });
    for (const events of [[claim, release], [release, claim]]) {
      expect(await stateFor(requestRow({ id: 1, referrerId: null }), events)).toBe("waiting");
    }
    const laterClaim = eventRow({ id: 12, referralRequestId: 1, action: "claim", actorUserId: REFERRER_A, createdAt: at });
    const assigned = requestRow({ id: 1, referrerId: REFERRER_A });
    expect(await stateFor(assigned, [laterClaim, release, claim])).toBe("under_review");
    expect(await stateFor(assigned, [claim, release, laterClaim])).toBe("under_review");
  });

  it("treats a history with only invalid event ids as partial evidence", async () => {
    const request = requestRow({ id: 1, referrerId: REFERRER_A });
    expect(await stateFor(request, [eventRow({ id: 0, referralRequestId: 1 })])).toBeNull();
    expect(await stateFor(request, [eventRow({ id: Number.NaN, referralRequestId: 1 })])).toBeNull();
  });

  it("handles release then reassignment and reclaim", async () => {
    const at = new Date(NOW - 2 * HOUR);
    const claimA = eventRow({ id: 10, referralRequestId: 1, actorUserId: REFERRER_A, createdAt: at });
    const lapse = eventRow({ id: 11, referralRequestId: 1, action: "claim_lapse", actorUserId: REFERRER_A, createdAt: at });
    const pass = eventRow({ id: 12, referralRequestId: 1, action: "pass", actorUserId: REFERRER_A, createdAt: at });
    const employment = eventRow({ id: 13, referralRequestId: 1, action: "employment_change", actorUserId: REFERRER_A, createdAt: at });
    const allocationLapse = eventRow({ id: 14, referralRequestId: 1, action: "allocation_lapse", actorUserId: REFERRER_A, createdAt: at });
    const referredLapse = eventRow({ id: 15, referralRequestId: 1, action: "referred_lapse", actorUserId: REFERRER_A, createdAt: at });
    const stepBack = eventRow({ id: 16, referralRequestId: 1, action: "step_back", actorUserId: REFERRER_A, createdAt: at });
    const claimB = eventRow({ id: 20, referralRequestId: 1, actorUserId: REFERRER_B, createdAt: new Date(NOW - HOUR) });
    expect(await stateFor(requestRow({ id: 1, referrerId: null }), [claimA, lapse])).toBe("waiting");
    expect(await stateFor(requestRow({ id: 1, referrerId: REFERRER_B }), [claimA, lapse])).toBe("waiting");
    expect(await stateFor(requestRow({ id: 1, referrerId: REFERRER_B }), [claimA, lapse, claimB])).toBe("under_review");
    for (const release of [pass, employment, allocationLapse, referredLapse, stepBack]) {
      expect(await stateFor(requestRow({ id: 1, referrerId: null }), [claimA, release])).toBe("waiting");
    }
    const handoff = eventRow({ id: 21, referralRequestId: 1, actorUserId: REFERRER_B, createdAt: new Date(NOW - 30 * 60 * 1000) });
    expect(await stateFor(requestRow({ id: 1, referrerId: REFERRER_B }), [claimA, handoff])).toBe("under_review");
    expect(await stateFor(requestRow({ id: 1, referrerId: REFERRER_B }), [claimA, eventRow({ id: 22, referralRequestId: 1, actorUserId: REFERRER_B, createdAt: new Date(NOW - 48 * HOUR) })])).toBeNull();
  });

  it("holds under_review until the 48-hour claim lapse, with equality excluded", async () => {
    const claimedAt = NOW - 48 * HOUR;
    const request = requestRow({ id: 1, referrerId: REFERRER_A });
    const event = eventRow({ id: 10, referralRequestId: 1, actorUserId: REFERRER_A, createdAt: new Date(claimedAt) });
    expect(await stateFor(request, [event], claimLapseAtMs(claimedAt) - 1)).toBe("under_review");
    expect(await stateFor(request, [event], claimLapseAtMs(claimedAt))).toBeNull();
    expect(await stateFor(request, [event], claimLapseAtMs(claimedAt) + 1)).toBeNull();
    const early = REFERRAL_TIMERS_SINCE - HOUR;
    const earlyEvent = eventRow({ id: 11, referralRequestId: 1, actorUserId: REFERRER_A, createdAt: new Date(early) });
    expect(await stateFor(request, [earlyEvent], claimLapseAtMs(early) - 1)).toBe("under_review");
    expect(await stateFor(request, [earlyEvent], claimLapseAtMs(early))).toBeNull();
    expect(await stateFor(request, [eventRow({ id: 12, referralRequestId: 1, actorUserId: REFERRER_A, createdAt: new Date(NOW + 1) })])).toBeNull();
  });

  it("answers null for a legacy assigned request with no recorded claim, and waiting for an unassigned one", async () => {
    expect(await stateFor(requestRow({ id: 1, referrerId: REFERRER_A, createdAt: BEFORE_CUTOFF }), [])).toBeNull();
    expect(await stateFor(requestRow({ id: 2, referrerId: null, createdAt: BEFORE_CUTOFF }), [])).toBe("waiting");
    expect(await stateFor(requestRow({ id: 3, referrerId: REFERRER_A, createdAt: BEFORE_CUTOFF }), [eventRow({ id: 10, referralRequestId: 3, actorUserId: REFERRER_A })])).toBe("under_review");
  });

  it("answers null for contradictory or partial evidence", async () => {
    expect(await stateFor(requestRow({ id: 1, referrerId: REFERRER_A, waitingForCoverage: true }), [])).toBeNull();
    expect(await stateFor(requestRow({ id: 1, referrerId: REFERRER_B }), [eventRow({ id: 10, referralRequestId: 1, actorUserId: REFERRER_A })])).toBeNull();
    expect(await stateFor(requestRow({ id: 1, referrerId: REFERRER_A }), [eventRow({ id: 10, referralRequestId: 1, actorUserId: REFERRER_A, resultingStatus: "approved" })])).toBeNull();
    expect(await stateFor(requestRow({ id: 1, referrerId: REFERRER_A }), [eventRow({ id: 10, referralRequestId: 1, actorUserId: REFERRER_A, createdAt: "not-a-date" })])).toBeNull();
    expect(await stateFor(requestRow({ id: 1, referrerId: REFERRER_A, createdAt: "not-a-date" }), [])).toBeNull();
    expect(await stateFor(requestRow({ id: 1, referrerId: null }), [eventRow({ id: 10, referralRequestId: 1, actorUserId: REFERRER_A })])).toBeNull();
  });

  it.each(["approved", "declined", "intro_made", "interview", "offer", "closed", "withdrawn"])("answers null for a %s request even with a current claim", async status => {
    const request = requestRow({ id: 1, status, referrerId: REFERRER_A });
    const events = [eventRow({ id: 10, referralRequestId: 1, actorUserId: REFERRER_A })];
    expect(await stateFor(request, events)).toBeNull();
  });

  it("returns an empty list without reading anything", async () => {
    const { deps, calls } = harness();
    expect(await applyAgentRequestReviewState({ ownerUserId: OWNER, rows: [], nowMs: NOW, deps })).toEqual([]);
    expect(await applyAgentRequestReviewState({ ownerUserId: OWNER, rows: [{ id: 0 }, { id: -1 }, { id: 1.5 }, { id: "x" }], nowMs: NOW, deps })).toEqual([]);
    expect(calls).toEqual({ requests: [], events: [], blocked: [] });
  });
});

describe("visibility, failures and bounded reads (D-1157)", () => {
  it("omits foreign and blocked rows and derives the owner only from the grant", async () => {
    const requests = [
      requestRow({ id: 1, jobSeekerId: OWNER, referrerId: REFERRER_A }),
      requestRow({ id: 2, jobSeekerId: OTHER, referrerId: REFERRER_A }),
      requestRow({ id: 3, jobSeekerId: OWNER, referrerId: REFERRER_B }),
    ];
    const { deps } = harness({ requests, blocked: [3] });
    const rows = await applyAgentRequestReviewState({
      ownerUserId: OWNER,
      rows: [listRow(1, { ownerUserId: OTHER }), listRow(2, { jobSeekerId: OWNER }), listRow(3), listRow(999)],
      nowMs: NOW,
      deps,
    });
    expect(rows.map(row => row.id)).toEqual([1]);
    expect(rows[0].reviewState).toBe("waiting");
    await expect(applyAgentRequestReviewState({ ownerUserId: 0, rows: [listRow(1)], nowMs: NOW, deps })).rejects.toThrow();
    await expect(applyAgentRequestReviewState({ ownerUserId: -1, rows: [listRow(1)], nowMs: NOW, deps })).rejects.toThrow();
    await expect(applyAgentRequestReviewState({ ownerUserId: 1.5, rows: [listRow(1)], nowMs: NOW, deps })).rejects.toThrow();
  });

  it("fails closed when visibility cannot be established", async () => {
    const request = requestRow({ id: 1, referrerId: REFERRER_A });
    for (const fail of [{ requests: true }, { blocked: true }]) {
      const { deps } = harness({ requests: [request], fail });
      await expect(applyAgentRequestReviewState({ ownerUserId: OWNER, rows: [listRow(1)], nowMs: NOW, deps })).rejects.toThrow();
    }
  });

  it("returns null reviewState, not waiting or under_review, when the history read fails", async () => {
    const requests = [requestRow({ id: 1, referrerId: REFERRER_A }), requestRow({ id: 2, referrerId: null })];
    const { deps } = harness({ requests, fail: { events: true } });
    const rows = await applyAgentRequestReviewState({ ownerUserId: OWNER, rows: [listRow(1), listRow(2)], nowMs: NOW, deps });
    expect(rows.map(row => row.reviewState)).toEqual([null, null]);
  });

  it("revalidates changed rows and fails closed if they keep changing", async () => {
    const before = requestRow({ id: 1, referrerId: REFERRER_A, revision: 1 });
    const after = requestRow({ id: 1, referrerId: REFERRER_A, revision: 2 });
    const claim = eventRow({ id: 10, referralRequestId: 1, actorUserId: REFERRER_A });
    const { deps, calls } = harness({ events: [claim], onChange: call => (call === 1 ? [before] : [after]) });
    const rows = await applyAgentRequestReviewState({ ownerUserId: OWNER, rows: [listRow(1)], nowMs: NOW, deps });
    expect(rows[0].reviewState).toBe("under_review");
    expect(calls.requests).toHaveLength(4);
    const changing = harness({ events: [claim], onChange: call => [requestRow({ id: 1, referrerId: REFERRER_A, revision: call })] });
    await expect(applyAgentRequestReviewState({ ownerUserId: OWNER, rows: [listRow(1)], nowMs: NOW, deps: changing.deps })).rejects.toThrow();
  });

  it("reads owner-scoped requests, history and blocks in bounded chunks", async () => {
    const count = AGENT_REVIEW_STATE_CHUNK * 2 + 51;
    const requests = Array.from({ length: count }, (_, index) => requestRow({ id: index + 1, referrerId: null }));
    const events = Array.from({ length: count }, (_, index) => eventRow({ id: index + 1, referralRequestId: index + 1, action: "claim_lapse", actorUserId: REFERRER_A }));
    const { deps, calls } = harness({ requests, events });
    const rows = await applyAgentRequestReviewState({ ownerUserId: OWNER, rows: requests.map(row => listRow(row.id)), nowMs: NOW, deps });
    expect(rows).toHaveLength(count);
    expect(rows.every(row => row.reviewState === "waiting")).toBe(true);
    expect(calls.requests).toHaveLength(6);
    expect(calls.events).toHaveLength(3);
    expect(calls.blocked).toHaveLength(3);
    for (const group of [calls.requests, calls.events, calls.blocked]) {
      expect(group.every(chunk => chunk.length <= AGENT_REVIEW_STATE_CHUNK)).toBe(true);
      expect(new Set(group.flat()).size).toBe(count);
    }
  });
});

describe("strict list projections (D-1157)", () => {
  const oldRest = {
    id: 31, title: "Senior Designer", targetRoleUrl: "https://jobs.wipro.com/role/123", companyDomain: "wipro.com",
    compensation: "₹18–24 LPA", status: "pending", queueStatus: "available_for_review", waitingForCoverage: false,
    awaitingReconfirm: false, referrerMessage: null, unreadMessageCount: 2, attachmentCount: 1,
    createdAt: "2026-11-20T10:00:00.000Z", updatedAt: "2026-11-21T10:00:00.000Z",
  };
  const oldMcp = { id: 9, jobTitle: "Designer", company: "Wipro", status: "pending", createdAt: "2026-10-01T00:00:00.000Z", updatedAt: "2026-10-02T00:00:00.000Z" };

  it("accepts old payloads without reviewState and new payloads with waiting, under_review or null", () => {
    expect(agentRequestViewSchema.parse(oldRest)).toEqual(oldRest);
    for (const reviewState of ["waiting", "under_review", null] as const) {
      expect(agentRequestViewSchema.parse({ ...oldRest, reviewState }).reviewState).toBe(reviewState);
    }
    expect(agentRequestsResponseSchema.parse({ requests: [oldRest] })).toEqual({ requests: [oldRest] });
    expect(agentMcpRequestSchema.parse(oldMcp)).toEqual(oldMcp);
    for (const reviewState of ["waiting", "under_review", null] as const) {
      expect(agentMcpRequestSchema.parse({ ...oldMcp, reviewState }).reviewState).toBe(reviewState);
    }
    expect(agentMcpRequestsResponseSchema.parse({ requests: [oldMcp], truncated: false })).toEqual({ requests: [oldMcp], truncated: false });
  });

  it("rejects an invalid reviewState or an extra field", () => {
    expect(agentRequestViewSchema.safeParse({ ...oldRest, reviewState: "picked_up" }).success).toBe(false);
    expect(agentRequestViewSchema.safeParse({ ...oldRest, referrerId: 88 }).success).toBe(false);
    expect(agentRequestsResponseSchema.safeParse({ requests: [oldRest], extra: true }).success).toBe(false);
    expect(agentMcpRequestSchema.safeParse({ ...oldMcp, reviewState: "picked_up" }).success).toBe(false);
    expect(agentMcpRequestSchema.safeParse({ ...oldMcp, referrerId: 88 }).success).toBe(false);
    expect(agentMcpRequestsResponseSchema.safeParse({ requests: [oldMcp], truncated: false, extra: true }).success).toBe(false);
  });
});

describe("default owner-scoped reads (D-1157)", () => {
  const store = createInMemoryDrizzle();
  const full = (table: MySqlTable, values: Row): Row => ({ ...Object.fromEntries(Object.keys(getTableColumns(table)).map(key => [key, null])), ...values });

  beforeEach(() => {
    vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
    mocks.createPool.mockResolvedValue({});
    mocks.drizzle.mockReturnValue(store.db);
    store.reset([
      [referralRequests, [
        full(referralRequests, { id: 1, jobSeekerId: OWNER, status: "pending", referrerId: REFERRER_A, waitingForCoverage: false, revision: 1, createdAt: AFTER_CUTOFF, updatedAt: AFTER_CUTOFF }),
        full(referralRequests, { id: 2, jobSeekerId: OTHER, status: "pending", referrerId: REFERRER_A, waitingForCoverage: false, revision: 1, createdAt: AFTER_CUTOFF, updatedAt: AFTER_CUTOFF }),
        full(referralRequests, { id: 3, jobSeekerId: OWNER, status: "pending", referrerId: REFERRER_B, waitingForCoverage: false, revision: 1, createdAt: AFTER_CUTOFF, updatedAt: AFTER_CUTOFF }),
      ]],
      [referralTransitionEvents, [
        full(referralTransitionEvents, { id: 10, referralRequestId: 1, action: "claim", actorUserId: REFERRER_A, resultingStatus: "pending", createdAt: new Date(NOW - HOUR) }),
        full(referralTransitionEvents, { id: 11, referralRequestId: 3, action: "claim", actorUserId: REFERRER_B, resultingStatus: "pending", createdAt: new Date(NOW - HOUR) }),
        full(referralTransitionEvents, { id: 12, referralRequestId: 1, action: "approve", actorUserId: REFERRER_A, resultingStatus: "approved", createdAt: new Date(NOW - 2 * HOUR) }),
      ]],
      [userBlocks, [
        full(userBlocks, { id: 1, blockerUserId: OWNER, blockedUserId: REFERRER_B }),
      ]],
    ]);
  });
  afterEach(() => { vi.unstubAllEnvs(); });

  it("reads only the owner's rows, filters to claim/release actions and omits blocked rows", async () => {
    const rows = await applyAgentRequestReviewState({ ownerUserId: OWNER, rows: [listRow(1), listRow(2), listRow(3)], nowMs: NOW });
    expect(rows.map(row => [row.id, row.reviewState])).toEqual([[1, "under_review"]]);
  });
});
