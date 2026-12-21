// GROUP-send (§6.8, §4.5): the buyer proposes, only the candidate's own approval sends, once, through the
// creator; refusals, races and replays spend nothing twice; the buyer sees coarse progress only.
import { describe, expect, it } from "vitest";
import type { AcceptedAskCost } from "../shared/acceptedAskCost";
import type { GroupPlanSendDecisionInput } from "../shared/groupPlan";
import {
  decideGroupPlanSend, groupPlanBuyerProposal, groupPlanProposalKey, groupPlanSendQuoteFingerprint, groupPlanSendRequestKey,
  GROUP_PLAN_MAX_OPEN_PROPOSALS, GROUP_PLAN_PROPOSAL_TTL_MS, listGroupPlanProposals, proposeGroupPlanSend,
  readGroupPlanProposal,
} from "./groupPlanSend";
import {
  APPROVAL_ID, BUYER, CANDIDATE, COVERED_COST, DELEGATION_ID, GROUP_ID, JOB_URL, makeWorld, NOW, OTHER,
  WAITING_COST, delegationRow,
} from "./groupPlanSend.testkit";

type World = ReturnType<typeof makeWorld>;
const DRAFT = { delegationRevision: 1, jobUrl: JOB_URL, companySlug: "example", candidateMessage: "Draft from the career office" };
const CLIENT_KEY = "client-key-000001";
const LATER = new Date(NOW.getTime() + 60_000);

let ids = 0;
const nextId = () => `30000000-0000-4000-8000-${String(++ids).padStart(12, "0")}`;

function propose(world: World, over: { caller?: typeof BUYER | typeof CANDIDATE | typeof OTHER; proposal?: object; clientKey?: string; now?: Date; id?: string } = {}) {
  return proposeGroupPlanSend({
    caller: over.caller ?? BUYER, delegationId: DELEGATION_ID, proposal: (over.proposal ?? DRAFT) as typeof DRAFT,
    clientKey: over.clientKey ?? CLIENT_KEY, now: over.now ?? NOW, store: world.store, delegationStore: world.delegationStore,
    newId: () => over.id ?? APPROVAL_ID,
  });
}

function approval(cost: AcceptedAskCost = COVERED_COST, over: Partial<Extract<GroupPlanSendDecisionInput, { decision: "approve" }>> = {}): GroupPlanSendDecisionInput {
  return {
    approvalId: APPROVAL_ID, delegationRevision: 1, decision: "approve", documentIds: [301], candidateMessage: "My own final note",
    acceptedCost: cost,
    quoteFingerprint: groupPlanSendQuoteFingerprint({ approvalId: APPROVAL_ID, delegationRevision: 1, jobUrl: JOB_URL, companySlug: "example", acceptedCost: cost }),
    ...over,
  };
}

function decide(world: World, decision: GroupPlanSendDecisionInput, over: { caller?: typeof CANDIDATE | typeof BUYER | typeof OTHER; now?: Date } = {}) {
  return decideGroupPlanSend({ caller: over.caller ?? CANDIDATE, approvalId: APPROVAL_ID, decision, now: over.now ?? LATER, store: world.store });
}

async function proposed() {
  const world = makeWorld();
  const result = await propose(world);
  expect(result.ok).toBe(true);
  return world;
}

const deny = { approvalId: APPROVAL_ID, delegationRevision: 1, decision: "deny" } as const;
const spent = (world: World) => ({ requests: world.rows().requests.length, balance: world.rows().balance });

describe("the buyer proposes", () => {
  it("stores a draft with no documents, a server key and expiry, and shows the buyer coarse progress", async () => {
    const world = makeWorld();
    const result = await propose(world);
    expect(result).toEqual({ ok: true, replayed: false, proposal: { id: APPROVAL_ID, groupId: GROUP_ID, state: "awaiting_candidate", createdAt: NOW.toISOString(), updatedAt: NOW.toISOString() } });
    const stored = world.rows().approvals.get(APPROVAL_ID);
    expect(stored).toMatchObject({
      state: "proposed", documentIds: [], buyerId: BUYER.canonicalPersonId, candidateId: CANDIDATE.canonicalPersonId,
      idempotencyKey: groupPlanProposalKey(BUYER.canonicalPersonId, DELEGATION_ID, CLIENT_KEY), approvedAt: null, requestId: null,
      expiresAt: new Date(NOW.getTime() + GROUP_PLAN_PROPOSAL_TTL_MS).toISOString(),
    });
    expect(stored?.acceptedCost.units).toBe(0);
    expect(world.events.at(-1)).toMatchObject({ action: "group.send.proposed", actorRole: "buyer", actorUserId: BUYER.userId, preparerPersonId: BUYER.canonicalPersonId, candidatePersonId: CANDIDATE.canonicalPersonId });
    expect(spent(world)).toEqual({ requests: 0, balance: 1 });
  });

  it("never outlives the permission", async () => {
    const world = makeWorld();
    world.rows().delegations.set(DELEGATION_ID, delegationRow({ expiresAt: "2026-12-19T09:00:00.000Z" }));
    await propose(world);
    expect(world.rows().approvals.get(APPROVAL_ID)?.expiresAt).toBe("2026-12-19T09:00:00.000Z");
  });

  it("replays the same retry key and refuses it for a different draft", async () => {
    const world = await proposed();
    const again = await propose(world, { id: nextId() });
    expect(again).toMatchObject({ ok: true, replayed: true, proposal: { id: APPROVAL_ID } });
    expect(world.rows().approvals.size).toBe(1);
    expect(await propose(world, { id: nextId(), proposal: { ...DRAFT, candidateMessage: "Another draft" } })).toEqual({ ok: false, code: "idempotency_conflict" });
  });

  it.each([
    ["a forged candidate document", { ...DRAFT, documentIds: [301] }],
    ["a forged candidate", { ...DRAFT, candidateId: OTHER.canonicalPersonId }],
    ["a forged cost", { ...DRAFT, acceptedCost: COVERED_COST }],
    ["a forged expiry", { ...DRAFT, expiresAt: "2027-12-01T00:00:00.000Z" }],
    ["an invalid job link", { ...DRAFT, jobUrl: "javascript:alert(1)" }],
    ["an empty note", { ...DRAFT, candidateMessage: "   " }],
  ])("refuses %s with nothing stored", async (_label, body) => {
    const world = makeWorld();
    expect(await propose(world, { proposal: body })).toEqual({ ok: false, code: "invalid_input" });
    expect(world.rows().approvals.size).toBe(0);
  });

  it("refuses a short retry key", async () => {
    const world = makeWorld();
    expect(await propose(world, { clientKey: "short" })).toEqual({ ok: false, code: "invalid_input" });
  });

  it("refuses anyone but the buyer, without saying whether the permission exists", async () => {
    for (const caller of [CANDIDATE, OTHER]) {
      const world = makeWorld();
      expect(await propose(world, { caller })).toEqual({ ok: false, code: "consent_required" });
      expect(world.rows().approvals.size).toBe(0);
    }
  });

  it("refuses a stale revision, a revoked permission, a moved seat and a suspended account", async () => {
    const stale = makeWorld();
    expect(await propose(stale, { proposal: { ...DRAFT, delegationRevision: 2 } })).toEqual({ ok: false, code: "delegation_inactive" });
    const revoked = makeWorld();
    revoked.rows().delegations.set(DELEGATION_ID, delegationRow({ revokedAt: NOW.toISOString() }));
    expect(await propose(revoked)).toEqual({ ok: false, code: "delegation_inactive" });
    const reviewed = makeWorld();
    await reviewed.moveSeat("requires_review");
    expect(await propose(reviewed)).toEqual({ ok: false, code: "delegation_inactive" });
    const suspended = makeWorld();
    suspended.people.set(CANDIDATE.canonicalPersonId, { suspended: true, deleted: false });
    expect(await propose(suspended)).toEqual({ ok: false, code: "delegation_inactive" });
    for (const world of [stale, revoked, reviewed, suspended]) expect(world.rows().approvals.size).toBe(0);
  });

  it("refuses after a block either way and never says why", async () => {
    for (const block of [`${BUYER.canonicalPersonId}:${CANDIDATE.canonicalPersonId}`, `${CANDIDATE.canonicalPersonId}:${BUYER.canonicalPersonId}`]) {
      const world = makeWorld();
      world.blocks.add(block);
      expect(await propose(world)).toEqual({ ok: false, code: "delegation_inactive" });
    }
  });

  it("refuses a company outside the directory", async () => {
    const world = makeWorld();
    expect(await propose(world, { proposal: { ...DRAFT, companySlug: "unlisted" } })).toEqual({ ok: false, code: "company_unavailable" });
  });

  it("caps open proposals per permission", async () => {
    const world = makeWorld();
    for (let index = 0; index < GROUP_PLAN_MAX_OPEN_PROPOSALS; index += 1) {
      expect((await propose(world, { id: nextId(), clientKey: `client-key-${String(index).padStart(8, "0")}` })).ok).toBe(true);
    }
    expect(await propose(world, { id: nextId(), clientKey: "client-key-overflow" })).toEqual({ ok: false, code: "proposal_limit" });
  });

  it("a revocation that commits while the proposal is being written leaves nothing stored", async () => {
    const world = makeWorld();
    const insert = world.store.insertProposal;
    world.store.insertProposal = async (row, options) => {
      await world.delegationStore.revokeDelegation({ delegationId: DELEGATION_ID, revokedAt: NOW.toISOString() });
      return insert(row, options);
    };
    expect(await propose(world)).toEqual({ ok: false, code: "delegation_inactive" });
    expect(world.rows().approvals.size).toBe(0);
  });
});

describe("the candidate approves", () => {
  it("sends once through the creator with the candidate's own documents, note and accepted cost", async () => {
    const world = await proposed();
    const result = await decide(world, approval());
    expect(result).toEqual({ ok: true, state: "sent", requestId: 901, companyDomain: "example.com", coverageStatus: "covered", replayed: false });
    expect(world.rows().requests).toEqual([{
      id: 901, userId: CANDIDATE.userId, idempotencyKey: groupPlanSendRequestKey(APPROVAL_ID),
      attachmentIds: [301], pitch: "My own final note", units: 1,
    }]);
    expect(world.rows().balance).toBe(0);
    expect(world.rows().approvals.get(APPROVAL_ID)).toMatchObject({
      state: "sent", requestId: 901, approvedAt: LATER.toISOString(), documentIds: [301], candidateMessage: "My own final note", acceptedCost: COVERED_COST,
    });
    const sent = world.events.find(event => "action" in event && event.action === "group.send.sent");
    expect(sent).toMatchObject({ actorUserId: CANDIDATE.userId, actorRole: "candidate", preparerPersonId: BUYER.canonicalPersonId, candidatePersonId: CANDIDATE.canonicalPersonId, requestId: 901 });
  });

  it("gives the creator a key its ledger rows can extend within their 64-character column", () => {
    // The creator writes `${key}#1` into tokenTransactions.idempotencyKey (varchar 64); the real-MySQL proof
    // caught the proposal's 64-character key overflowing it on a covered send.
    const key = groupPlanSendRequestKey(APPROVAL_ID);
    expect(key).toBe(`group-send:${APPROVAL_ID}`);
    expect(`${key}#1`.length).toBeLessThanOrEqual(64);
    expect(() => groupPlanSendRequestKey("not-a-uuid")).toThrow();
  });

  it("sends a free waiting request when the candidate accepted the waiting quote", async () => {
    const world = await proposed();
    world.setCoverage("waiting");
    expect(await decide(world, approval(WAITING_COST))).toMatchObject({ ok: true, state: "sent", coverageStatus: "waiting_for_company_coverage" });
    expect(spent(world)).toEqual({ requests: 1, balance: 1 });
  });

  it("a second approval, a retry or a lost response returns the original request and charges nothing more", async () => {
    const world = await proposed();
    const first = await decide(world, approval());
    const again = await decide(world, approval());
    expect(again).toEqual({ ok: true, state: "sent", requestId: first.ok && first.state === "sent" ? first.requestId : -1, companyDomain: null, coverageStatus: null, replayed: true });
    expect(spent(world)).toEqual({ requests: 1, balance: 0 });
    expect(await decide(world, deny)).toEqual({ ok: false, code: "already_decided" });
  });

  it("two approvals at once create one request", async () => {
    const world = await proposed();
    const results = await Promise.all([decide(world, approval()), decide(world, approval())]);
    expect(results.map(result => result.ok && result.state === "sent" && result.replayed).sort()).toEqual([false, true]);
    expect(spent(world)).toEqual({ requests: 1, balance: 0 });
  });

  it("a crash after the creator and before the proposal completes leaves no request, and the retry sends once", async () => {
    const world = await proposed();
    world.hooks.failMarkSent = true;
    await expect(decide(world, approval())).rejects.toThrow("process stopped");
    expect(spent(world)).toEqual({ requests: 0, balance: 1 });
    expect(world.rows().approvals.get(APPROVAL_ID)?.state).toBe("proposed");
    world.hooks.failMarkSent = false;
    expect(await decide(world, approval())).toMatchObject({ ok: true, state: "sent", replayed: false });
    expect(spent(world)).toEqual({ requests: 1, balance: 0 });
  });

  it("only the candidate may approve or deny, and nobody else learns the proposal exists", async () => {
    for (const caller of [BUYER, OTHER]) {
      const world = await proposed();
      expect(await decide(world, approval(), { caller })).toEqual({ ok: false, code: "not_found" });
      expect(await decide(world, deny, { caller })).toEqual({ ok: false, code: "not_found" });
      expect(world.calls.prepare + world.calls.locked).toBe(0);
      expect(world.rows().approvals.get(APPROVAL_ID)?.state).toBe("proposed");
    }
  });

  it("refuses a missing proposal and a mismatched approval id before any read under lock", async () => {
    const world = makeWorld();
    expect(await decide(world, approval())).toEqual({ ok: false, code: "not_found" });
    const other = await proposed();
    expect(await decideGroupPlanSend({ caller: CANDIDATE, approvalId: nextId(), decision: approval(), now: LATER, store: other.store })).toEqual({ ok: false, code: "invalid_input" });
  });

  it.each([
    ["no documents", { documentIds: [] }],
    ["a repeated document", { documentIds: [301, 301] }],
    ["an empty note", { candidateMessage: " " }],
  ])("refuses %s as invalid input", async (_label, over) => {
    const world = await proposed();
    expect(await decide(world, approval(COVERED_COST, over as never))).toEqual({ ok: false, code: "invalid_input" });
    expect(spent(world)).toEqual({ requests: 0, balance: 1 });
  });

  it("refuses a forged field in the decision", async () => {
    const world = await proposed();
    expect(await decide(world, { ...approval(), requestId: 5 } as never)).toEqual({ ok: false, code: "invalid_input" });
  });

  it("refuses a fingerprint that does not bind this cost to this proposal", async () => {
    const world = await proposed();
    expect(await decide(world, approval(COVERED_COST, { quoteFingerprint: "a".repeat(64) }))).toEqual({ ok: false, code: "quote_changed" });
    expect(world.calls.prepare).toBe(0);
  });

  it("refuses a cost that changed since the quote, with the current cost and nothing charged", async () => {
    const world = await proposed();
    world.setCoverage("waiting");
    expect(await decide(world, approval(COVERED_COST))).toEqual({ ok: false, code: "quote_changed", currentCost: WAITING_COST });
    expect(spent(world)).toEqual({ requests: 0, balance: 1 });
    expect(world.rows().approvals.get(APPROVAL_ID)?.state).toBe("proposed");
  });

  it("refuses with no referral available and nothing written", async () => {
    const world = await proposed();
    world.rows().balance = 0;
    expect(await decide(world, approval())).toEqual({ ok: false, code: "insufficient_credits" });
    expect(world.rows().approvals.get(APPROVAL_ID)?.state).toBe("proposed");
  });

  it("refuses a document the candidate does not own, or one already attached", async () => {
    const buyerFile = await proposed();
    expect(await decide(buyerFile, approval(COVERED_COST, { documentIds: [401] }))).toEqual({ ok: false, code: "invalid_attachment" });
    const used = await proposed();
    used.rows().documents.set(302, { ownerUserId: CANDIDATE.userId, requestId: 77 });
    expect(await decide(used, approval(COVERED_COST, { documentIds: [301, 302] }))).toEqual({ ok: false, code: "invalid_attachment" });
    for (const world of [buyerFile, used]) expect(spent(world)).toEqual({ requests: 0, balance: 1 });
  });

  it("refuses when the company left the directory before approval", async () => {
    const world = await proposed();
    world.companies.delete("example");
    expect(await decide(world, approval())).toEqual({ ok: false, code: "company_unavailable" });
  });

  it("refuses a stale permission revision", async () => {
    const world = await proposed();
    expect(await decide(world, approval(COVERED_COST, { delegationRevision: 2 }))).toEqual({ ok: false, code: "delegation_inactive" });
  });

  it("an expired proposal is closed, spends nothing and can still be declined", async () => {
    const world = await proposed();
    const after = new Date(NOW.getTime() + GROUP_PLAN_PROPOSAL_TTL_MS);
    expect(await decide(world, approval(), { now: after })).toEqual({ ok: false, code: "approval_expired" });
    expect(world.rows().approvals.get(APPROVAL_ID)?.state).toBe("expired");
    expect(await decide(world, deny, { now: after })).toEqual({ ok: true, state: "expired" });
    expect(await decide(world, approval(), { now: after })).toEqual({ ok: false, code: "already_decided" });
    expect(world.calls.prepare).toBe(0);
    expect(spent(world)).toEqual({ requests: 0, balance: 1 });
  });

  it("refuses when the candidate's or buyer's account is suspended or deleted", async () => {
    const candidate = await proposed();
    candidate.people.set(CANDIDATE.canonicalPersonId, { suspended: true, deleted: false });
    expect(await decide(candidate, approval())).toEqual({ ok: false, code: "account_unavailable" });
    const signedIn = await proposed();
    signedIn.callers.set(CANDIDATE.userId, { personId: CANDIDATE.canonicalPersonId, suspended: true });
    expect(await decide(signedIn, approval())).toEqual({ ok: false, code: "account_unavailable" });
    const buyer = await proposed();
    buyer.people.set(BUYER.canonicalPersonId, { suspended: false, deleted: true });
    expect(await decide(buyer, approval())).toEqual({ ok: false, code: "delegation_inactive" });
    for (const world of [candidate, signedIn, buyer]) expect(spent(world)).toEqual({ requests: 0, balance: 1 });
  });

  it("refuses after a block between buyer and candidate", async () => {
    const world = await proposed();
    world.blocks.add(`${CANDIDATE.canonicalPersonId}:${BUYER.canonicalPersonId}`);
    expect(await decide(world, approval())).toEqual({ ok: false, code: "delegation_inactive" });
    expect(spent(world)).toEqual({ requests: 0, balance: 1 });
  });

  it.each(["requires_review", "refunded", "cancelled"] as const)("a seat moved to %s refuses with nothing spent", async state => {
    const world = await proposed();
    await world.moveSeat(state);
    expect(await decide(world, approval())).toEqual({ ok: false, code: "requires_review" });
    expect(spent(world)).toEqual({ requests: 0, balance: 1 });
  });

  it("audits a refusal under the locks on the send's own transaction, not a second connection", async () => {
    const world = await proposed();
    await world.moveSeat("requires_review");
    const before = world.calls.storeEvents;
    expect(await decide(world, approval())).toEqual({ ok: false, code: "requires_review" });
    expect(world.calls.storeEvents).toBe(before);
    expect(world.events.at(-1)).toMatchObject({ action: "group.send.refused", detail: "requires_review", actorRole: "candidate", preparerPersonId: BUYER.canonicalPersonId });
  });

  it.each(["awaiting_payment", "paid"] as const)("a seat that is %s, not claimed, refuses", async state => {
    const world = await proposed();
    await world.moveSeat(state);
    expect(await decide(world, approval())).toEqual({ ok: false, code: "delegation_inactive" });
  });
});

describe("revocation, refunds and the send serialize", () => {
  it("a revocation that commits first refuses the send with nothing spent", async () => {
    const world = await proposed();
    await world.delegationStore.revokeDelegation({ delegationId: DELEGATION_ID, revokedAt: NOW.toISOString() });
    expect(await decide(world, approval())).toEqual({ ok: false, code: "delegation_inactive" });
    expect(spent(world)).toEqual({ requests: 0, balance: 1 });
  });

  it("a revocation racing an approval waits for the send's lock; the send that committed first stands", async () => {
    const world = await proposed();
    let revoked: Promise<boolean> | undefined;
    world.hooks.afterCreate = async () => {
      revoked = world.delegationStore.revokeDelegation({ delegationId: DELEGATION_ID, revokedAt: LATER.toISOString() });
      await new Promise(resolve => setTimeout(resolve, 5));
      expect(world.rows().delegations.get(DELEGATION_ID)?.revokedAt).toBeNull();
    };
    expect(await decide(world, approval())).toMatchObject({ ok: true, state: "sent", replayed: false });
    expect(await revoked).toBe(true);
    expect(world.rows().approvals.get(APPROVAL_ID)?.state).toBe("sent");
    expect(spent(world)).toEqual({ requests: 1, balance: 0 });
    // After revocation the original request still replays; nothing new is sent.
    expect(await decide(world, approval())).toMatchObject({ ok: true, replayed: true });
  });

  it("a revocation that lands between the candidate's quote preparation and the locks refuses", async () => {
    const world = await proposed();
    const prepare = world.store.prepareRequest;
    world.store.prepareRequest = async (userId, input) => {
      const result = await prepare(userId, input);
      await world.delegationStore.revokeDelegation({ delegationId: DELEGATION_ID, revokedAt: LATER.toISOString() });
      return result;
    };
    expect(await decide(world, approval())).toEqual({ ok: false, code: "delegation_inactive" });
    expect(spent(world)).toEqual({ requests: 0, balance: 1 });
  });

  it("a provider refund that moves the seat while the approval is prepared refuses before the creator", async () => {
    const world = await proposed();
    const prepare = world.store.prepareRequest;
    world.store.prepareRequest = async (userId, input) => {
      const result = await prepare(userId, input);
      await world.moveSeat("requires_review");
      return result;
    };
    expect(await decide(world, approval())).toEqual({ ok: false, code: "requires_review" });
    expect(world.calls.create).toBe(0);
  });

  it("a refund that waits on a committed send leaves the request and the receipt in place", async () => {
    const world = await proposed();
    let moved: Promise<void> | undefined;
    world.hooks.afterCreate = async () => { moved = world.moveSeat("requires_review"); };
    expect(await decide(world, approval())).toMatchObject({ ok: true, state: "sent" });
    await moved;
    expect(world.rows().allocations.values().next().value?.state).toBe("requires_review");
    expect(world.rows().approvals.get(APPROVAL_ID)?.state).toBe("sent");
  });
});

describe("the candidate declines", () => {
  it("closes the proposal, spends nothing and is idempotent", async () => {
    const world = await proposed();
    expect(await decide(world, deny)).toEqual({ ok: true, state: "denied" });
    expect(await decide(world, deny)).toEqual({ ok: true, state: "denied" });
    expect(await decide(world, approval())).toEqual({ ok: false, code: "already_decided" });
    expect(world.calls.prepare).toBe(0);
    expect(spent(world)).toEqual({ requests: 0, balance: 1 });
    expect(world.events.find(event => "action" in event && event.action === "group.send.denied")).toMatchObject({ actorRole: "candidate", actorUserId: CANDIDATE.userId });
  });

  it("works on a revoked permission too", async () => {
    const world = await proposed();
    await world.delegationStore.revokeDelegation({ delegationId: DELEGATION_ID, revokedAt: LATER.toISOString() });
    expect(await decide(world, deny)).toEqual({ ok: true, state: "denied" });
  });
});

describe("views", () => {
  const quote = async () => ({ acceptedCost: COVERED_COST, coverageStatus: "covered" as const });

  it("the buyer sees only coarse progress: awaiting, sent or closed", async () => {
    const world = await proposed();
    const read = () => readGroupPlanProposal({ caller: BUYER, approvalId: APPROVAL_ID, now: LATER, store: world.store, delegationStore: world.delegationStore, quote });
    expect(await read()).toEqual({ role: "buyer", proposal: { id: APPROVAL_ID, groupId: GROUP_ID, state: "awaiting_candidate", createdAt: NOW.toISOString(), updatedAt: NOW.toISOString() } });
    await decide(world, approval());
    const sent = await read();
    expect(sent).toEqual({ role: "buyer", proposal: { id: APPROVAL_ID, groupId: GROUP_ID, state: "sent", createdAt: NOW.toISOString(), updatedAt: LATER.toISOString() } });
    const text = JSON.stringify(sent);
    for (const secret of ["301", "901", "My own final note", "example.com", String(CANDIDATE.userId), "candidate", "cost"]) expect(text).not.toContain(secret);
  });

  it("a declined, expired or revoked proposal reads as closed to the buyer, with no reason", async () => {
    const denied = await proposed();
    await decide(denied, deny);
    const revoked = await proposed();
    await revoked.delegationStore.revokeDelegation({ delegationId: DELEGATION_ID, revokedAt: LATER.toISOString() });
    for (const world of [denied, revoked]) {
      const view = await readGroupPlanProposal({ caller: BUYER, approvalId: APPROVAL_ID, now: LATER, store: world.store, delegationStore: world.delegationStore });
      expect(view).toEqual({ role: "buyer", proposal: expect.objectContaining({ state: "closed", updatedAt: NOW.toISOString() }) });
    }
    const stored = (await proposed()).rows().approvals.get(APPROVAL_ID);
    if (!stored) throw new Error("missing proposal");
    expect(groupPlanBuyerProposal(stored, delegationRow(), new Date(NOW.getTime() + GROUP_PLAN_PROPOSAL_TTL_MS)).state).toBe("closed");
  });

  it("the candidate sees the full proposal and a fresh quote bound to it while it can be sent", async () => {
    const world = await proposed();
    const view = await readGroupPlanProposal({ caller: CANDIDATE, approvalId: APPROVAL_ID, now: LATER, store: world.store, delegationStore: world.delegationStore, quote });
    expect(view).toMatchObject({ role: "candidate", expired: false, sendable: true, quote: { acceptedCost: COVERED_COST, coverageStatus: "covered", quoteFingerprint: approval().quoteFingerprint } });
    if (view?.role !== "candidate") throw new Error("expected the candidate view");
    // GROUP-qa gap 6: the candidate view carries no buyer id and no server idempotency key.
    expect(view.proposal).not.toHaveProperty("buyerId");
    expect(view.proposal).not.toHaveProperty("idempotencyKey");
    expect(view.proposal).toMatchObject({ id: APPROVAL_ID, candidateId: CANDIDATE.canonicalPersonId, jobUrl: JOB_URL });
    expect(await decide(world, approval(COVERED_COST, { quoteFingerprint: view.quote?.quoteFingerprint ?? "" }))).toMatchObject({ ok: true, state: "sent" });
  });

  it("the candidate gets no quote on a revoked permission or a failed quote", async () => {
    const world = await proposed();
    const failing = async () => { throw new Error("quote down"); };
    expect(await readGroupPlanProposal({ caller: CANDIDATE, approvalId: APPROVAL_ID, now: LATER, store: world.store, delegationStore: world.delegationStore, quote: failing })).toMatchObject({ sendable: true, quote: null });
    await world.delegationStore.revokeDelegation({ delegationId: DELEGATION_ID, revokedAt: LATER.toISOString() });
    expect(await readGroupPlanProposal({ caller: CANDIDATE, approvalId: APPROVAL_ID, now: LATER, store: world.store, delegationStore: world.delegationStore, quote })).toMatchObject({ sendable: false, quote: null });
  });

  it("anyone else reads nothing", async () => {
    const world = await proposed();
    expect(await readGroupPlanProposal({ caller: OTHER, approvalId: APPROVAL_ID, now: LATER, store: world.store, delegationStore: world.delegationStore })).toBeUndefined();
    expect(await readGroupPlanProposal({ caller: OTHER, approvalId: "not-a-uuid", now: LATER, store: world.store, delegationStore: world.delegationStore })).toBeUndefined();
  });

  it("lists the candidate's own proposals, and only the buyer's own permission's progress", async () => {
    const world = await proposed();
    const listed = await listGroupPlanProposals({ caller: CANDIDATE, now: LATER, store: world.store, delegationStore: world.delegationStore });
    expect(listed).toMatchObject({ role: "candidate", proposals: [{ id: APPROVAL_ID }] });
    if (listed?.role !== "candidate") throw new Error("expected the candidate list");
    expect(listed.proposals[0]).not.toHaveProperty("buyerId");
    expect(listed.proposals[0]).not.toHaveProperty("idempotencyKey");
    expect(await listGroupPlanProposals({ caller: OTHER, now: LATER, store: world.store, delegationStore: world.delegationStore })).toEqual({ role: "candidate", proposals: [] });
    expect(await listGroupPlanProposals({ caller: BUYER, delegationId: DELEGATION_ID, now: LATER, store: world.store, delegationStore: world.delegationStore })).toEqual({ role: "buyer", proposals: [expect.objectContaining({ id: APPROVAL_ID, state: "awaiting_candidate" })] });
    for (const caller of [CANDIDATE, OTHER]) {
      expect(await listGroupPlanProposals({ caller, delegationId: DELEGATION_ID, now: LATER, store: world.store, delegationStore: world.delegationStore })).toBeUndefined();
    }
  });
});

describe("audit", () => {
  it("names the preparer and the candidate separately and never an agent", async () => {
    const world = await proposed();
    await decide(world, approval());
    const actions = world.events.filter(event => "actorRole" in event);
    expect(actions.map(event => [event.action, event.actorRole])).toEqual([["group.send.proposed", "buyer"], ["group.send.sent", "candidate"]]);
    expect(JSON.stringify(actions)).not.toMatch(/agent|model/i);
  });
});
