// GROUP-delegation routes (§6.8): off means 404 before any identity or store read; signed-in,
// same-origin candidate consent and revoke; the buyer reads only their own coarse DTO.
import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import type { Delegation } from "../shared/groupPlan";
import { createMemoryDurableLimitStore } from "./_core/memoryDurableLimitStore";
import type { GroupPlanDelegationAllocation, GroupPlanDelegationCaller, GroupPlanDelegationStore } from "./groupPlanDelegation";
import {
  GROUP_PLAN_DELEGATION_ITEM_PATH, GROUP_PLAN_DELEGATION_PATH, GROUP_PLAN_DELEGATION_REVOKE_PATH,
  registerGroupPlanDelegationRoutes, type GroupPlanDelegationRouteDeps,
} from "./groupPlanDelegationRoutes";

const NOW = new Date("2026-11-26T10:00:00.000Z");
const LATER = new Date("2026-11-26T10:05:00.000Z");
const EXPIRES = "2026-11-26T10:10:00.000Z";
const GROUP_ID = "10000000-0000-4000-8000-000000000001";
const ALLOCATION_ID = "10000000-0000-4000-8000-000000000002";
const DELEGATION_ID = "10000000-0000-4000-8000-000000000003";
const CANDIDATE: GroupPlanDelegationCaller = { userId: 101, canonicalPersonId: 101 };
const BUYER: GroupPlanDelegationCaller = { userId: 102, canonicalPersonId: 102 };
const OTHER = { userId: 103, canonicalPersonId: 103 };
const CONSENT = { allocationId: ALLOCATION_ID, scope: "draft_and_propose", consentVersion: "group-consent-v1", expiresAt: EXPIRES };
const SAME_ORIGIN = { "Content-Type": "application/json", "Sec-Fetch-Site": "same-origin" };

const allocation = (over: Partial<GroupPlanDelegationAllocation> = {}): GroupPlanDelegationAllocation => ({
  id: ALLOCATION_ID, groupId: GROUP_ID, buyerCanonicalPersonId: BUYER.canonicalPersonId,
  candidateId: CANDIDATE.canonicalPersonId, state: "claimed", paidAt: NOW.toISOString(), claimedAt: NOW.toISOString(), ...over,
});

function setup(over: Partial<GroupPlanDelegationRouteDeps> = {}, signedIn = true, allocationOver: Partial<GroupPlanDelegationAllocation> = {}) {
  const activity: Array<Record<string, unknown>> = [];
  const allocations = new Map<string, GroupPlanDelegationAllocation>([[ALLOCATION_ID, allocation(allocationOver)]]);
  const delegations = new Map<string, Delegation>();
  const accounts = new Map<number, { suspended: boolean; deleted: boolean }>();
  const calls = { resolveCaller: 0, getAllocation: 0, getDelegation: 0, insertDelegation: 0, revokeDelegation: 0 };
  const base: GroupPlanDelegationStore = {
    getAllocation: async id => { calls.getAllocation += 1; return allocations.get(id); },
    getDelegation: async id => { calls.getDelegation += 1; return delegations.get(id); },
    latestForAllocation: async allocationId => [...delegations.values()]
      .filter(row => row.allocationId === allocationId).sort((a, b) => b.revision - a.revision)[0],
    insertDelegation: async row => {
      calls.insertDelegation += 1;
      if ([...delegations.values()].some(existing => existing.allocationId === row.allocationId && existing.revision === row.revision)) return false;
      delegations.set(row.id, row);
      return true;
    },
    revokeDelegation: async ({ delegationId, revokedAt }) => {
      calls.revokeDelegation += 1;
      const row = delegations.get(delegationId);
      if (!row || row.revokedAt !== null) return false;
      delegations.set(delegationId, { ...row, revokedAt });
      return true;
    },
    accountState: async canonicalPersonId => accounts.get(canonicalPersonId) ?? { suspended: false, deleted: false },
    recordEvent: async () => undefined,
  };
  let clock = NOW;
  const deps: GroupPlanDelegationRouteDeps = {
    store: base,
    resolveCaller: async () => { calls.resolveCaller += 1; return signedIn ? CANDIDATE : undefined; },
    enabled: () => true,
    now: () => clock.getTime(),
    newId: () => DELEGATION_ID,
    limitStore: createMemoryDurableLimitStore(),
    recordActivity: async input => { activity.push(input as unknown as Record<string, unknown>); },
    ...over,
  };
  const app = express();
  registerGroupPlanDelegationRoutes(app, deps);
  return { app, allocations, delegations, accounts, activity, calls, setClock: (date: Date) => { clock = date; } };
}

const consentRequest = (app: express.Express, body: unknown = CONSENT) =>
  request(app).post(GROUP_PLAN_DELEGATION_PATH).set(SAME_ORIGIN).send(body as object);
const revokeRequest = (app: express.Express) =>
  request(app).post(`/api/group-plans/delegations/${DELEGATION_ID}/revoke`).set(SAME_ORIGIN).send({});

describe("off means 404 before every read", () => {
  it("answers 404 on all three routes and touches no identity or store", async () => {
    const { app, calls } = setup({ enabled: () => false }, true);
    expect((await request(app).get(`/api/group-plans/delegations/${DELEGATION_ID}`)).status).toBe(404);
    expect((await consentRequest(app)).status).toBe(404);
    expect((await revokeRequest(app)).status).toBe(404);
    expect(calls).toEqual({ resolveCaller: 0, getAllocation: 0, getDelegation: 0, insertDelegation: 0, revokeDelegation: 0 });
    expect(GROUP_PLAN_DELEGATION_PATH).toBe("/api/group-plans/delegations");
    expect(GROUP_PLAN_DELEGATION_ITEM_PATH).toBe("/api/group-plans/delegations/:delegationId");
    expect(GROUP_PLAN_DELEGATION_REVOKE_PATH).toBe("/api/group-plans/delegations/:delegationId/revoke");
  });
});

describe("candidate consent and revocation", () => {
  it("requires a signed-in candidate and a same-origin JSON POST", async () => {
    const { app, delegations } = setup({}, false);
    expect((await consentRequest(app)).status).toBe(401);
    const signed = setup();
    expect((await request(signed.app).post(GROUP_PLAN_DELEGATION_PATH).set("Content-Type", "application/json").send(CONSENT)).status).toBe(403);
    expect((await request(signed.app).post(GROUP_PLAN_DELEGATION_PATH).set("Content-Type", "text/plain").send("x")).status).toBe(400);
    expect((await consentRequest(signed.app, { ...CONSENT, unexpected: true })).status).toBe(400);
    expect((await consentRequest(signed.app, { ...CONSENT, scope: "send" })).status).toBe(400);
    expect(delegations.size).toBe(0);
  });

  it("consents once with private no-store and a sanitized activity row", async () => {
    const { app, delegations, activity } = setup();
    const res = await consentRequest(app);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toMatchObject({ ok: true, status: "active", delegation: { id: DELEGATION_ID, revision: 1, allocationId: ALLOCATION_ID, scope: "draft_and_propose" } });
    expect(delegations.size).toBe(1);
    expect(activity).toHaveLength(1);
    expect(JSON.stringify(activity)).toContain("group.delegation.consented");
    expect(JSON.stringify(activity)).not.toContain("asha.candidate@example.test");
  });

  it("maps candidate-only, payment and conflict refusals without leaking facts", async () => {
    const notCandidate = setup({ resolveCaller: async () => OTHER });
    const res = await consentRequest(notCandidate.app);
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("candidate_proof_required");
    const unpaid = setup({}, true, { state: "awaiting_payment" });
    expect((await consentRequest(unpaid.app)).status).toBe(409);
    const once = setup();
    await consentRequest(once.app);
    const again = await consentRequest(once.app);
    expect(again.status).toBe(409);
    expect(again.body.code).toBe("already_active");
  });

  it("revokes as the candidate and refuses a buyer or an invalid id, with no-store", async () => {
    const { app } = setup();
    await consentRequest(app);
    const signedOut = setup({}, false);
    expect((await revokeRequest(signedOut.app)).status).toBe(401);
    const buyer = setup({ resolveCaller: async () => BUYER });
    const buyerRes = await revokeRequest(buyer.app);
    expect(buyerRes.status).toBe(404);
    expect(buyerRes.body.code).toBe("delegation_not_found");
    const badId = await request(app).post("/api/group-plans/delegations/not-an-id/revoke").set(SAME_ORIGIN).send({});
    expect(badId.status).toBe(404);
    const res = await revokeRequest(app);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toMatchObject({ ok: true, status: "revoked", delegation: { id: DELEGATION_ID, revokedAt: NOW.toISOString() } });
    expect((await revokeRequest(app)).status).toBe(200);
  });
  it("rate limits candidate consent and revocation per caller, failing closed without a limit store", async () => {
    const limited = setup();
    for (let index = 0; index < 30; index += 1) {
      expect((await consentRequest(limited.app)).status, `consent ${index}`).not.toBe(429);
    }
    const over = await consentRequest(limited.app);
    expect(over.status).toBe(429);
    expect(over.headers["retry-after"]).toBeDefined();
    const unavailable = setup({ limitStore: null });
    expect((await consentRequest(unavailable.app)).status).toBe(503);
    expect((await revokeRequest(unavailable.app)).status).toBe(503);
    const revoked = setup();
    await consentRequest(revoked.app);
    for (let index = 0; index < 60; index += 1) {
      expect((await revokeRequest(revoked.app)).status, `revoke ${index}`).not.toBe(429);
    }
    expect((await revokeRequest(revoked.app)).status).toBe(429);
  });
});

describe("read view separates candidate and buyer", () => {
  it("shows the candidate their delegation and the buyer only the coarse DTO", async () => {
    let caller: GroupPlanDelegationCaller = CANDIDATE;
    const shared = setup({ resolveCaller: async () => caller });
    await consentRequest(shared.app);
    const candidateRes = await request(shared.app).get(`/api/group-plans/delegations/${DELEGATION_ID}`);
    expect(candidateRes.status).toBe(200);
    expect(candidateRes.headers["cache-control"]).toBe("private, no-store");
    expect(candidateRes.body).toMatchObject({ status: "active", delegation: { candidateId: CANDIDATE.canonicalPersonId, buyerId: BUYER.canonicalPersonId, revision: 1 } });

    caller = BUYER;
    const buyerRes = await request(shared.app).get(`/api/group-plans/delegations/${DELEGATION_ID}`);
    expect(buyerRes.status).toBe(200);
    expect(buyerRes.body).toEqual({
      delegation: { id: DELEGATION_ID, groupId: GROUP_ID, allocationId: ALLOCATION_ID, revision: 1, scope: "draft_and_propose", status: "active", expiresAt: EXPIRES },
    });
    const serialized = JSON.stringify(buyerRes.body);
    for (const forbidden of ["candidateId", "buyerId", "email", "document", "resume", "candidate"]) expect(serialized).not.toContain(forbidden);
  });

  it("answers 401 signed out and 404 for an unknown delegation or another person", async () => {
    const { app } = setup({}, false);
    expect((await request(app).get(`/api/group-plans/delegations/${DELEGATION_ID}`)).status).toBe(401);
    const candidate = setup();
    await consentRequest(candidate.app);
    expect((await request(candidate.app).get(`/api/group-plans/delegations/${DELEGATION_ID}`)).status).toBe(200);
    expect((await request(candidate.app).get("/api/group-plans/delegations/not-an-id")).status).toBe(404);
    expect((await request(candidate.app).get("/api/group-plans/delegations/10000000-0000-4000-8000-000000000099")).status).toBe(404);
    const other = setup({ resolveCaller: async () => OTHER });
    await consentRequest(other.app);
    const res = await request(other.app).get(`/api/group-plans/delegations/${DELEGATION_ID}`);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ code: "not_found", error: "Not found" });
  });

  it("returns an expired status to the buyer after the expiry passes", async () => {
    let caller: GroupPlanDelegationCaller = CANDIDATE;
    const shared = setup({ resolveCaller: async () => caller });
    await consentRequest(shared.app);
    caller = BUYER;
    shared.setClock(LATER);
    const active = await request(shared.app).get(`/api/group-plans/delegations/${DELEGATION_ID}`);
    expect(active.body.delegation.status).toBe("active");
    shared.setClock(new Date("2026-11-26T10:10:00.000Z"));
    const expired = await request(shared.app).get(`/api/group-plans/delegations/${DELEGATION_ID}`);
    expect(expired.body.delegation.status).toBe("expired");
  });
});
