// GROUP-send test kit (tests only): an in-memory store that keeps the MySQL store's contract — one lock per permission
// (the delegation row) shared by sends, proposals, revocations and seat reviews, and a transaction that
// restores every row when its body throws. The creator double keys requests by (account, idempotency key),
// charges at most one unit, refuses a stale cost and attaches only the candidate's own unattached files.
import type { AcceptedAskCost } from "../shared/acceptedAskCost";
import type { Delegation, SendApproval } from "../shared/groupPlan";
import type { GroupPlanDelegationAllocation, GroupPlanDelegationEvent, GroupPlanDelegationStore } from "./groupPlanDelegation";
import {
  GroupPlanSendRefusalError,
  type GroupPlanSendCreatorInput, type GroupPlanSendEvent, type GroupPlanSendStore, type GroupPlanSendTransaction,
} from "./groupPlanSend";

export const NOW = new Date("2026-12-18T10:00:00.000Z");
export const GROUP_ID = "20000000-0000-4000-8000-000000000001";
export const ALLOCATION_ID = "20000000-0000-4000-8000-000000000002";
export const DELEGATION_ID = "20000000-0000-4000-8000-000000000003";
export const APPROVAL_ID = "20000000-0000-4000-8000-000000000004";
export const BUYER = { userId: 102, canonicalPersonId: 202 } as const;
export const CANDIDATE = { userId: 101, canonicalPersonId: 201 } as const;
export const OTHER = { userId: 103, canonicalPersonId: 203 } as const;
export const JOB_URL = "https://careers.example.com/jobs/1";
export const COVERED_COST: AcceptedAskCost = { units: 1, band: "mid", source: [{ bucket: "included", units: 1, cycleKey: "cycle-1" }] };
export const WAITING_COST: AcceptedAskCost = { units: 0, band: "mid", source: [] };

export type Prepared = { readonly userId: number; readonly input: GroupPlanSendCreatorInput };
type Request = { id: number; userId: number; idempotencyKey: string; attachmentIds: number[]; pitch: string; units: number };
type Rows = {
  approvals: Map<string, SendApproval>;
  delegations: Map<string, Delegation>;
  allocations: Map<string, GroupPlanDelegationAllocation>;
  documents: Map<number, { ownerUserId: number; requestId: number | null }>;
  requests: Request[];
  balance: number;
};

export function delegationRow(over: Partial<Delegation> = {}): Delegation {
  return {
    version: 1, id: DELEGATION_ID, groupId: GROUP_ID, buyerId: BUYER.canonicalPersonId, candidateId: CANDIDATE.canonicalPersonId,
    allocationId: ALLOCATION_ID, revision: 1, scope: "draft_and_propose", consentVersion: "group-consent-v1",
    consentedAt: "2026-12-18T09:00:00.000Z", expiresAt: "2026-12-30T09:00:00.000Z", revokedAt: null, ...over,
  };
}

export function allocationRow(over: Partial<GroupPlanDelegationAllocation> = {}): GroupPlanDelegationAllocation {
  return {
    id: ALLOCATION_ID, groupId: GROUP_ID, buyerCanonicalPersonId: BUYER.canonicalPersonId, candidateId: CANDIDATE.canonicalPersonId,
    state: "active", paidAt: "2026-12-17T09:00:00.000Z", claimedAt: "2026-12-17T10:00:00.000Z", ...over,
  };
}

export function makeWorld() {
  let rows: Rows = {
    approvals: new Map(),
    delegations: new Map([[DELEGATION_ID, delegationRow()]]),
    allocations: new Map([[ALLOCATION_ID, allocationRow()]]),
    documents: new Map([[301, { ownerUserId: CANDIDATE.userId, requestId: null }], [302, { ownerUserId: CANDIDATE.userId, requestId: null }], [401, { ownerUserId: BUYER.userId, requestId: null }]]),
    requests: [],
    balance: 1,
  };
  const people = new Map<number, { suspended: boolean; deleted: boolean }>();
  const callers = new Map<number, { personId: number; suspended: boolean }>([
    [CANDIDATE.userId, { personId: CANDIDATE.canonicalPersonId, suspended: false }],
    [BUYER.userId, { personId: BUYER.canonicalPersonId, suspended: false }],
  ]);
  const blocks = new Set<string>();
  const companies = new Set(["example"]);
  const events: Array<GroupPlanSendEvent | GroupPlanDelegationEvent> = [];
  const calls = { prepare: 0, create: 0, locked: 0, storeEvents: 0 };
  const hooks: { afterCreate?: () => Promise<void>; failMarkSent?: boolean } = {};
  let coverage: "covered" | "waiting" = "covered";
  const tail = new Map<string, Promise<void>>();

  /** One lock per permission, the in-memory stand-in for the delegation row lock. */
  async function locked<T>(key: string, run: () => Promise<T>): Promise<T> {
    const previous = tail.get(key) ?? Promise.resolve();
    let release = () => undefined as void;
    const current = new Promise<void>(resolve => { release = resolve; });
    tail.set(key, previous.then(() => current));
    await previous;
    try { return await run(); } finally { release(); }
  }
  const clone = (): Rows => ({
    approvals: new Map(rows.approvals), delegations: new Map(rows.delegations), allocations: new Map(rows.allocations),
    documents: new Map(Array.from(rows.documents).map(([id, doc]) => [id, { ...doc }])), requests: rows.requests.map(request => ({ ...request })),
    balance: rows.balance,
  });
  const currentCost = () => coverage === "covered" ? COVERED_COST : WAITING_COST;
  const accountState = async (personId: number) => people.get(personId) ?? { suspended: false, deleted: false };
  const blockedBetween = async (first: number, second: number) => blocks.has(`${first}:${second}`) || blocks.has(`${second}:${first}`);

  const delegationStore: GroupPlanDelegationStore = {
    getAllocation: async id => rows.allocations.get(id),
    getDelegation: async id => rows.delegations.get(id),
    latestForAllocation: async id => Array.from(rows.delegations.values()).filter(row => row.allocationId === id).sort((a, b) => b.revision - a.revision)[0],
    insertDelegation: async row => { rows.delegations.set(row.id, row); return true; },
    revokeDelegation: ({ delegationId, revokedAt }) => locked(delegationId, async () => {
      const row = rows.delegations.get(delegationId);
      if (!row || row.revokedAt !== null) return false;
      rows.delegations.set(delegationId, { ...row, revokedAt });
      return true;
    }),
    accountState,
    recordEvent: async event => { events.push(event); },
  };

  function transaction(approvalId: string): GroupPlanSendTransaction<Prepared> {
    const approval = rows.approvals.get(approvalId);
    if (!approval) throw new GroupPlanSendRefusalError("not_found");
    const delegation = rows.delegations.get(approval.delegationId);
    const update = (state: SendApproval["state"], patch: Partial<SendApproval> = {}) => {
      const current = rows.approvals.get(approvalId);
      if (!current || current.state !== "proposed") throw new GroupPlanSendRefusalError("request_conflict");
      rows.approvals.set(approvalId, { ...current, ...patch, state });
    };
    return {
      approval,
      delegation,
      allocation: delegation ? rows.allocations.get(delegation.allocationId) : undefined,
      accountState,
      callerActive: async caller => {
        const account = callers.get(caller.userId);
        return Boolean(account && !account.suspended && account.personId === caller.canonicalPersonId);
      },
      blockedBetween,
      async createRequest(prepared) {
        calls.create += 1;
        const { userId, input } = prepared;
        const existing = rows.requests.find(request => request.userId === userId && request.idempotencyKey === input.idempotencyKey);
        if (existing) return { requestId: existing.id, companyDomain: "example.com", coverageStatus: "covered", replayed: true };
        const cost = currentCost();
        if (JSON.stringify(cost) !== JSON.stringify(input.expectedCost)) throw new GroupPlanSendRefusalError("quote_changed", cost);
        if (cost.units === 1 && rows.balance < 1) throw new GroupPlanSendRefusalError("insufficient_credits");
        for (const id of input.attachmentIds) {
          const doc = rows.documents.get(id);
          if (!doc || doc.ownerUserId !== userId || doc.requestId !== null) throw new GroupPlanSendRefusalError("invalid_attachment");
        }
        const id = 900 + rows.requests.length + 1;
        rows.requests.push({ id, userId, idempotencyKey: input.idempotencyKey, attachmentIds: [...input.attachmentIds], pitch: input.personalPitch, units: cost.units });
        for (const doc of input.attachmentIds) rows.documents.set(doc, { ownerUserId: userId, requestId: id });
        rows.balance -= cost.units;
        await hooks.afterCreate?.();
        return { requestId: id, companyDomain: "example.com", coverageStatus: cost.units === 1 ? "covered" : "waiting_for_company_coverage", replayed: false };
      },
      async markSent(patch) {
        if (hooks.failMarkSent) throw new Error("process stopped before the proposal completed");
        update("sent", patch);
      },
      async markDenied() { update("denied"); },
      async markExpired() { update("expired"); },
      recordEvent: async event => { events.push(event); },
    };
  }

  const store: GroupPlanSendStore<Prepared> = {
    readApproval: async id => rows.approvals.get(id),
    findProposalByKey: async (candidatePersonId, key) => Array.from(rows.approvals.values()).find(row => row.candidateId === candidatePersonId && row.idempotencyKey === key),
    insertProposal: (approval, { maxOpen, now }) => locked(approval.delegationId, async () => {
      const delegation = rows.delegations.get(approval.delegationId);
      if (!delegation || delegation.revokedAt !== null || Date.parse(delegation.expiresAt) <= now.getTime() || delegation.revision !== approval.delegationRevision) return "inactive";
      if (Array.from(rows.approvals.values()).some(row => row.candidateId === approval.candidateId && row.idempotencyKey === approval.idempotencyKey)) return "duplicate";
      const open = Array.from(rows.approvals.values()).filter(row => row.delegationId === approval.delegationId && row.state === "proposed" && Date.parse(row.expiresAt) > now.getTime()).length;
      if (open >= maxOpen) return "limit";
      rows.approvals.set(approval.id, approval);
      return "inserted";
    }),
    listForCandidate: async (personId, limit) => Array.from(rows.approvals.values()).filter(row => row.candidateId === personId).slice(0, limit),
    listForDelegation: async (delegationId, limit) => Array.from(rows.approvals.values()).filter(row => row.delegationId === delegationId).slice(0, limit),
    companyListed: async slug => companies.has(slug),
    blockedBetween,
    prepareRequest: async (userId, input) => {
      calls.prepare += 1;
      if (!companies.has(input.companySlug)) return { ok: false, code: "company_unavailable" };
      return { ok: true, prepared: { userId, input } };
    },
    withLockedApproval: async (approvalId, run) => {
      calls.locked += 1;
      const head = rows.approvals.get(approvalId);
      if (!head) throw new GroupPlanSendRefusalError("not_found");
      return locked(head.delegationId, async () => {
        const before = clone();
        try { return await run(transaction(approvalId)); } catch (error) { rows = before; throw error; }
      });
    },
    recordEvent: async event => { calls.storeEvents += 1; events.push(event); },
  };

  /** A provider refund or review that moves the seat, serialized like the allocation row lock. */
  const moveSeat = (state: GroupPlanDelegationAllocation["state"]) => locked(DELEGATION_ID, async () => {
    const row = rows.allocations.get(ALLOCATION_ID);
    if (row) rows.allocations.set(ALLOCATION_ID, { ...row, state });
  });

  return {
    store, delegationStore, events, calls, hooks, people, callers, blocks, companies, moveSeat,
    rows: () => rows,
    setCoverage: (value: "covered" | "waiting") => { coverage = value; },
  };
}
