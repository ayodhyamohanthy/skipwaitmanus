// GROUP-delegation (§6.8 / §4.5): a candidate may permit one buyer to draft and propose on
// their paid, claimed seat. Only the candidate consents; payment and claim are not consent;
// expiry, revocation, suspension and a stale revision deny buyer access; a buyer DTO carries
// no candidate identity, address, document, resume or private history.
//
// AHEAD OF ITS DEPENDENCY (D-315): GROUP-claim/GROUP-payments own the durable allocation row.
// An injected store keeps these security rules executable until that adapter lands.
import { describe, expect, it } from "vitest";
import type { Delegation } from "../shared/groupPlan";
import {
  authorizeBuyerDelegation, consentToDelegation, groupPlanBuyerDelegation,
  groupPlanDelegationStatus, revokeDelegation,
  type GroupPlanDelegationAllocation, type GroupPlanDelegationCaller, type GroupPlanDelegationStore,
} from "./groupPlanDelegation";

const NOW = new Date("2026-11-26T10:00:00.000Z");
const NOW_ISO = NOW.toISOString();
const LATER = new Date("2026-11-26T10:05:00.000Z");
const EXPIRES = "2026-11-26T10:10:00.000Z";
const EXPIRED = new Date("2026-11-26T10:10:00.000Z");
const GROUP_ID = "10000000-0000-4000-8000-000000000001";
const ALLOCATION_ID = "10000000-0000-4000-8000-000000000002";
const DELEGATION_ID = "10000000-0000-4000-8000-000000000003";
const CANDIDATE_EMAIL = "asha.candidate@example.test";
const BUYER: GroupPlanDelegationCaller = { userId: 102, canonicalPersonId: 102 };
const CANDIDATE: GroupPlanDelegationCaller = { userId: 101, canonicalPersonId: 101 };
const OTHER = { userId: 103, canonicalPersonId: 103 };
const consent = {
  allocationId: ALLOCATION_ID,
  scope: "draft_and_propose" as const,
  consentVersion: "group-consent-v1",
  expiresAt: EXPIRES,
};

const claimedAllocation = (over: Partial<GroupPlanDelegationAllocation> = {}): GroupPlanDelegationAllocation => ({
  id: ALLOCATION_ID,
  groupId: GROUP_ID,
  buyerCanonicalPersonId: BUYER.canonicalPersonId,
  candidateId: CANDIDATE.canonicalPersonId,
  state: "claimed",
  paidAt: NOW_ISO,
  claimedAt: NOW_ISO,
  ...over,
});

function makeStore(over: Partial<GroupPlanDelegationStore> = {}, allocation = claimedAllocation()) {
  const events: Array<Record<string, unknown>> = [];
  const allocations = new Map<string, GroupPlanDelegationAllocation>([[allocation.id, allocation]]);
  const delegations = new Map<string, Delegation>();
  const accounts = new Map<number, { suspended: boolean; deleted: boolean }>();
  const store: GroupPlanDelegationStore = {
    getAllocation: async id => allocations.get(id),
    getDelegation: async id => delegations.get(id),
    latestForAllocation: async allocationId => [...delegations.values()]
      .filter(row => row.allocationId === allocationId)
      .sort((a, b) => b.revision - a.revision)[0],
    insertDelegation: async row => {
      if ([...delegations.values()].some(existing => existing.allocationId === row.allocationId
        && existing.revision === row.revision)) return false;
      delegations.set(row.id, row);
      return true;
    },
    revokeDelegation: async ({ delegationId, revokedAt }) => {
      const row = delegations.get(delegationId);
      if (!row || row.revokedAt !== null) return false;
      delegations.set(delegationId, { ...row, revokedAt });
      return true;
    },
    accountState: async canonicalPersonId => accounts.get(canonicalPersonId) ?? { suspended: false, deleted: false },
    recordEvent: async event => { events.push(event as unknown as Record<string, unknown>); },
    ...over,
  };
  return { store, allocations, delegations, accounts, events };
}

function consentIt(store: GroupPlanDelegationStore, over: Partial<Parameters<typeof consentToDelegation>[0]> = {}) {
  return consentToDelegation({ caller: CANDIDATE, consent, now: NOW, store, newId: () => DELEGATION_ID, ...over });
}

function authorizeIt(store: GroupPlanDelegationStore, over: Partial<Parameters<typeof authorizeBuyerDelegation>[0]> = {}) {
  return authorizeBuyerDelegation({
    caller: BUYER, delegationId: DELEGATION_ID, expectedRevision: 1, expectedGroupId: GROUP_ID, now: LATER, store, ...over,
  });
}

describe("candidate-only consent", () => {
  it("grants nothing by default: payment and the claim alone create no permission", async () => {
    const { store, delegations, events } = makeStore();
    expect(await authorizeIt(store)).toMatchObject({ ok: false, code: "consent_required" });
    expect(delegations.size).toBe(0);
    expect(events.map(event => event.action)).toEqual(["group.delegation.denied"]);
  });

  it("binds group, buyer, candidate, scope, explicit expiry and revision one from server facts", async () => {
    const { store, delegations, events } = makeStore();
    const result = await consentIt(store);
    expect(result).toMatchObject({ ok: true, status: "active" });
    if (!result.ok) throw new Error("expected consent");
    expect(result.delegation).toEqual({
      version: 1, id: DELEGATION_ID, groupId: GROUP_ID, buyerId: BUYER.canonicalPersonId,
      candidateId: CANDIDATE.canonicalPersonId, allocationId: ALLOCATION_ID, revision: 1,
      scope: "draft_and_propose", consentVersion: "group-consent-v1",
      consentedAt: NOW_ISO, expiresAt: EXPIRES, revokedAt: null,
    });
    expect(delegations.get(DELEGATION_ID)).toEqual(result.delegation);
    expect(events.find(event => event.action === "group.delegation.consented")).toMatchObject({
      outcome: "success", delegationId: DELEGATION_ID, allocationId: ALLOCATION_ID,
      canonicalPersonId: CANDIDATE.canonicalPersonId,
    });
  });

  it("refuses anyone but the allocation's own claimed candidate and never reveals its facts", async () => {
    const otherCandidate = { ...OTHER };
    const buyerAsCaller = { ...BUYER };
    for (const caller of [otherCandidate, buyerAsCaller]) {
      const { store, delegations, events } = makeStore();
      expect(await consentIt(store, { caller })).toMatchObject({ ok: false, code: "candidate_proof_required" });
      expect(delegations.size).toBe(0);
      expect(JSON.stringify(events)).not.toContain(CANDIDATE_EMAIL);
    }
    const otherGroup = makeStore({}, claimedAllocation({ candidateId: 7 }));
    expect(await consentIt(otherGroup.store)).toMatchObject({ ok: false, code: "candidate_proof_required" });
    const unclaimed = makeStore({}, claimedAllocation({ candidateId: null, claimedAt: null }));
    expect(await consentIt(unclaimed.store)).toMatchObject({ ok: false, code: "candidate_proof_required" });
  });

  it("refuses unpaid, review, suspended and past-expiry consent", async () => {
    for (const state of ["awaiting_payment", "refunded", "cancelled"] as const) {
      const { store } = makeStore({}, claimedAllocation({ state }));
      expect(await consentIt(store), state).toMatchObject({ ok: false, code: "payment_unverified" });
    }
    const review = makeStore({}, claimedAllocation({ state: "requires_review" }));
    expect(await consentIt(review.store)).toMatchObject({ ok: false, code: "requires_review" });
    const noPaidAt = makeStore({}, claimedAllocation({ paidAt: null }));
    expect(await consentIt(noPaidAt.store)).toMatchObject({ ok: false, code: "payment_unverified" });
    for (const account of [{ suspended: true, deleted: false }, { suspended: false, deleted: true }]) {
      const { store: s, accounts } = makeStore();
      accounts.set(CANDIDATE.canonicalPersonId, account);
      expect(await consentIt(s), JSON.stringify(account)).toMatchObject({ ok: false, code: "account_unavailable" });
    }
    const { store } = makeStore();
    expect(await consentIt(store, { consent: { ...consent, expiresAt: NOW_ISO } })).toMatchObject({ ok: false, code: "expiry_invalid" });
    expect(await consentIt(store, { consent: { ...consent, expiresAt: "2026-11-26T09:59:59.999Z" } })).toMatchObject({ ok: false, code: "expiry_invalid" });
    expect(await consentIt(store, { consent: { ...consent, expiresAt: EXPIRES, allocationId: "10000000-0000-4000-8000-000000000099" } })).toMatchObject({ ok: false, code: "allocation_not_found" });
  });

  it("rejects broader scope, unknown fields and an invalid consent shape", async () => {
    const { store, events } = makeStore();
    for (const patch of [
      { ...consent, scope: "send" }, { ...consent, scope: "purchase" }, { ...consent, autoSend: true },
      { ...consent, consentVersion: " " }, { ...consent, consentVersion: "v".repeat(129) },
      { ...consent, allocationId: "not-an-id" }, { ...consent, extra: "nope" },
    ]) {
      expect(await consentIt(store, { consent: patch as never }), JSON.stringify(patch)).toMatchObject({ ok: false, code: "invalid_input" });
    }
    expect(events).toHaveLength(7);
    expect(events.every(event => event.action === "group.delegation.denied")).toBe(true);
  });
});

describe("buyer draft/propose authorization and privacy", () => {
  it("allows only the named buyer at the exact group, revision, scope and time, and rechecks the allocation", async () => {
    const { store, allocations, accounts } = makeStore();
    await consentIt(store);
    expect(await authorizeIt(store)).toMatchObject({ ok: true, status: "active" });

    expect(await authorizeIt(store, { caller: OTHER })).toMatchObject({ ok: false, code: "consent_required" });
    expect(await authorizeIt(store, { caller: CANDIDATE })).toMatchObject({ ok: false, code: "consent_required" });
    expect(await authorizeIt(store, { delegationId: "10000000-0000-4000-8000-000000000077" })).toMatchObject({ ok: false, code: "consent_required" });
    expect(await authorizeIt(store, { expectedGroupId: "10000000-0000-4000-8000-000000000055" })).toMatchObject({ ok: false, code: "group_mismatch" });
    expect(await authorizeIt(store, { expectedRevision: 2 })).toMatchObject({ ok: false, code: "delegation_inactive" });
    expect(await authorizeIt(store, { now: new Date(EXPIRES) })).toMatchObject({ ok: false, code: "delegation_inactive" });
    expect(await authorizeIt(store, { now: new Date(EXPIRED.getTime() + 1) })).toMatchObject({ ok: false, code: "delegation_inactive" });

    accounts.set(CANDIDATE.canonicalPersonId, { suspended: true, deleted: false });
    expect(await authorizeIt(store)).toMatchObject({ ok: false, code: "delegation_inactive" });
    accounts.set(CANDIDATE.canonicalPersonId, { suspended: false, deleted: false });
    accounts.set(BUYER.canonicalPersonId, { suspended: false, deleted: true });
    expect(await authorizeIt(store)).toMatchObject({ ok: false, code: "delegation_inactive" });
    accounts.set(BUYER.canonicalPersonId, { suspended: false, deleted: false });

    for (const state of ["requires_review", "refunded", "cancelled", "awaiting_payment", "paid"] as const) {
      allocations.set(ALLOCATION_ID, claimedAllocation({ state }));
      expect(await authorizeIt(store), state).toMatchObject({ ok: false, code: "delegation_inactive" });
    }
    allocations.set(ALLOCATION_ID, claimedAllocation());
    allocations.set(ALLOCATION_ID, claimedAllocation({ buyerCanonicalPersonId: OTHER.canonicalPersonId }));
    expect(await authorizeIt(store)).toMatchObject({ ok: false, code: "delegation_inactive" });
    allocations.set(ALLOCATION_ID, claimedAllocation({ candidateId: OTHER.canonicalPersonId }));
    expect(await authorizeIt(store)).toMatchObject({ ok: false, code: "delegation_inactive" });
    allocations.set(ALLOCATION_ID, claimedAllocation({ groupId: "10000000-0000-4000-8000-000000000066" }));
    expect(await authorizeIt(store)).toMatchObject({ ok: false, code: "delegation_inactive" });
  });

  it("keeps candidate and buyer identities, addresses, documents and private history out of the buyer DTO", async () => {
    const { store } = makeStore();
    const result = await consentIt(store);
    if (!result.ok) throw new Error("expected consent");
    const dto = groupPlanBuyerDelegation(result.delegation, NOW);
    expect(dto).toEqual({
      id: DELEGATION_ID, groupId: GROUP_ID, allocationId: ALLOCATION_ID, revision: 1,
      scope: "draft_and_propose", status: "active", expiresAt: EXPIRES,
    });
    expect(Object.keys(dto).sort()).toEqual(["allocationId", "expiresAt", "groupId", "id", "revision", "scope", "status"]);
    const serialized = JSON.stringify(dto);
    for (const forbidden of [
      "buyerId", "candidateId", "candidate", "email", "address", "resume", "document", "wallet",
      "referrer", "reply", "employer", "blockReason", CANDIDATE_EMAIL, "asha", "101", "102",
    ]) expect(serialized, forbidden).not.toContain(forbidden);
    expect(groupPlanBuyerDelegation(result.delegation, new Date(EXPIRES)))
      .toMatchObject({ status: "expired" });
  });
});

describe("immediate revocation and regrant", () => {
  it("is candidate-only: a buyer or another person learns nothing and cannot revoke", async () => {
    const { store, events } = makeStore();
    await consentIt(store);
    for (const caller of [BUYER, OTHER]) {
      expect(await revokeDelegation({ delegationId: DELEGATION_ID, caller, now: LATER, store }))
        .toMatchObject({ ok: false, code: "delegation_not_found" });
    }
    expect(events.filter(event => event.action === "group.delegation.revoked")).toHaveLength(0);
    expect((await authorizeIt(store)).ok).toBe(true);
  });

  it("revokes immediately, is idempotent, denies the buyer and regrants as revision two", async () => {
    const { store, delegations, events } = makeStore();
    await consentIt(store);
    const revoked = await revokeDelegation({ delegationId: DELEGATION_ID, caller: CANDIDATE, now: LATER, store });
    expect(revoked).toMatchObject({ ok: true, status: "revoked" });
    if (!revoked.ok) throw new Error("expected revoke");
    expect(revoked.delegation.revokedAt).toBe(LATER.toISOString());
    expect(groupPlanDelegationStatus(revoked.delegation, NOW)).toBe("revoked");
    expect(await authorizeIt(store, { now: LATER })).toMatchObject({ ok: false, code: "delegation_inactive" });

    const again = await revokeDelegation({ delegationId: DELEGATION_ID, caller: CANDIDATE, now: new Date(LATER.getTime() + 60_000), store });
    expect(again).toMatchObject({ ok: true, status: "revoked" });
    if (again.ok) expect(again.delegation.revokedAt).toBe(LATER.toISOString());
    expect(events.filter(event => event.action === "group.delegation.revoked")).toHaveLength(1);

    const regrant = await consentIt(store, { now: LATER, newId: () => "10000000-0000-4000-8000-000000000004" });
    expect(regrant).toMatchObject({ ok: true, status: "active" });
    if (!regrant.ok) throw new Error("expected regrant");
    expect(regrant.delegation).toMatchObject({ revision: 2, revokedAt: null, consentedAt: LATER.toISOString() });
    expect(delegations.size).toBe(2);
    // The old revoked revision stays revoked; a proposal holding it gets no access.
    expect(await authorizeIt(store, { now: LATER })).toMatchObject({ ok: false, code: "delegation_inactive" });
    expect(await authorizeIt(store, { delegationId: regrant.delegation.id, expectedRevision: 2, now: LATER }))
      .toMatchObject({ ok: true, status: "active" });
  });

  it("refuses a second active consent while the first is still valid, and allows one after expiry", async () => {
    const { store } = makeStore();
    await consentIt(store);
    expect(await consentIt(store, { newId: () => "10000000-0000-4000-8000-000000000005" })).toMatchObject({ ok: false, code: "already_active" });
    const afterExpiry = await consentIt(store, { now: new Date(EXPIRES), consent: { ...consent, expiresAt: "2026-11-26T10:20:00.000Z" }, newId: () => "10000000-0000-4000-8000-000000000006" });
    expect(afterExpiry).toMatchObject({ ok: true, status: "active" });
    if (afterExpiry.ok) expect(afterExpiry.delegation.revision).toBe(2);
    expect(groupPlanDelegationStatus((await store.latestForAllocation(ALLOCATION_ID))!, new Date(EXPIRES))).toBe("active");
    expect(groupPlanDelegationStatus((await store.latestForAllocation(ALLOCATION_ID))!, new Date("2026-11-26T10:20:00.000Z"))).toBe("expired");

    // An expired prior revision allows the next consent as revision two and the buyer sees expiry.
    const { store: expiredStore, delegations } = makeStore();
    await consentIt(expiredStore);
    const regrant = await consentIt(expiredStore, { now: new Date(EXPIRES), consent: { ...consent, expiresAt: "2026-11-26T10:20:00.000Z" }, newId: () => "10000000-0000-4000-8000-000000000007" });
    expect(regrant).toMatchObject({ ok: true, status: "active" });
    expect(delegations.size).toBe(2);
  });

  it("refuses revocation before the consent instant", async () => {
    const { store } = makeStore();
    await consentIt(store, { now: LATER });
    const early = await revokeDelegation({ delegationId: DELEGATION_ID, caller: CANDIDATE, now: new Date(LATER.getTime() - 1), store });
    expect(early).toMatchObject({ ok: false, code: "invalid_input" });
    expect((await store.getDelegation(DELEGATION_ID))?.revokedAt).toBeNull();
  });
});
