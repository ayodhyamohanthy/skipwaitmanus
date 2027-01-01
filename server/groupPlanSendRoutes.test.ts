// GROUP-send routes (§6.8): off means 404 before any identity or store read; signed-in, same-origin JSON
// posts; the buyer proposes and reads coarse progress; only the candidate decides; replays send nothing new.
import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createMemoryDurableLimitStore } from "./_core/memoryDurableLimitStore";
import { groupPlanSendQuoteFingerprint, type GroupPlanSendCaller } from "./groupPlanSend";
import {
  GROUP_PLAN_CANDIDATE_PROPOSALS_PATH, GROUP_PLAN_PROPOSAL_DECISION_PATH, GROUP_PLAN_PROPOSAL_ITEM_PATH,
  GROUP_PLAN_PROPOSALS_PATH, GROUP_PLAN_SEND_LIMITS, registerGroupPlanSendRoutes, type GroupPlanSendRouteDeps,
} from "./groupPlanSendRoutes";
import { APPROVAL_ID, BUYER, CANDIDATE, COVERED_COST, DELEGATION_ID, GROUP_ID, JOB_URL, makeWorld, NOW, OTHER, type Prepared } from "./groupPlanSend.testkit";

const SAME_ORIGIN = { "Content-Type": "application/json", "Sec-Fetch-Site": "same-origin" };
const KEY = { "Idempotency-Key": "client-key-000001" };
const DRAFT = { delegationRevision: 1, jobUrl: JOB_URL, companySlug: "example", candidateMessage: "Draft from the career office" };
const proposalsPath = `/api/group-plans/delegations/${DELEGATION_ID}/proposals`;
const itemPath = `/api/group-plans/proposals/${APPROVAL_ID}`;
const decisionPath = `${itemPath}/decision`;
const APPROVE = {
  approvalId: APPROVAL_ID, delegationRevision: 1, decision: "approve", documentIds: [301], candidateMessage: "My own final note",
  acceptedCost: COVERED_COST,
  quoteFingerprint: groupPlanSendQuoteFingerprint({ approvalId: APPROVAL_ID, delegationRevision: 1, jobUrl: JOB_URL, companySlug: "example", acceptedCost: COVERED_COST }),
};

function setup(over: Partial<GroupPlanSendRouteDeps<Prepared>> = {}) {
  const world = makeWorld();
  const activity: Array<Record<string, unknown>> = [];
  const sentAfter: number[] = [];
  const calls = { resolveCaller: 0 };
  let caller: GroupPlanSendCaller | undefined = BUYER;
  const readApproval = world.store.readApproval;
  const counted = { readApproval: 0 };
  world.store.readApproval = async id => { counted.readApproval += 1; return readApproval(id); };
  const deps: GroupPlanSendRouteDeps<Prepared> = {
    store: world.store,
    delegationStore: world.delegationStore,
    resolveCaller: async () => { calls.resolveCaller += 1; return caller; },
    quote: async () => ({ acceptedCost: COVERED_COST, coverageStatus: "covered" }),
    afterSend: ({ requestId }) => { sentAfter.push(requestId); },
    enabled: () => true,
    now: () => NOW.getTime() + 60_000,
    newId: () => APPROVAL_ID,
    limitStore: createMemoryDurableLimitStore(),
    recordActivity: async input => { activity.push(input as unknown as Record<string, unknown>); },
    ...over,
  };
  const app = express();
  registerGroupPlanSendRoutes(app, deps);
  return { app, world, activity, sentAfter, calls, counted, as: (next: GroupPlanSendCaller | undefined) => { caller = next; } };
}

const propose = (app: express.Express, body: object = DRAFT, headers: Record<string, string> = KEY) =>
  request(app).post(proposalsPath).set(SAME_ORIGIN).set(headers).send(body);
const decide = (app: express.Express, body: object = APPROVE) => request(app).post(decisionPath).set(SAME_ORIGIN).send(body);

describe("off means 404 before every read", () => {
  it("answers 404 on all five routes and reads no identity or store", async () => {
    const { app, calls, counted, world } = setup({ enabled: () => false });
    const responses = await Promise.all([
      propose(app), request(app).get(proposalsPath), request(app).get(GROUP_PLAN_CANDIDATE_PROPOSALS_PATH),
      request(app).get(itemPath), decide(app),
    ]);
    for (const res of responses) {
      expect(res.status).toBe(404);
      expect(res.headers["cache-control"]).toBe("private, no-store");
    }
    expect(calls.resolveCaller).toBe(0);
    expect(counted.readApproval).toBe(0);
    expect(world.calls).toEqual({ prepare: 0, create: 0, locked: 0, storeEvents: 0 });
    expect(GROUP_PLAN_PROPOSALS_PATH).toBe("/api/group-plans/delegations/:delegationId/proposals");
    expect(GROUP_PLAN_PROPOSAL_ITEM_PATH).toBe("/api/group-plans/proposals/:approvalId");
    expect(GROUP_PLAN_PROPOSAL_DECISION_PATH).toBe("/api/group-plans/proposals/:approvalId/decision");
  });

  it("defaults to the GROUP_DELEGATED_SEND_ENABLED switch, which is off", async () => {
    const { app, calls } = setup({ enabled: undefined });
    expect((await propose(app)).status).toBe(404);
    expect(calls.resolveCaller).toBe(0);
  });
});

describe("the buyer's proposal", () => {
  it("requires a session, a same-origin JSON post and a retry key", async () => {
    const { app, as, world } = setup();
    as(undefined);
    expect((await propose(app)).status).toBe(401);
    as(BUYER);
    expect((await request(app).post(proposalsPath).set("Content-Type", "application/json").set(KEY).send(DRAFT)).status).toBe(403);
    expect((await request(app).post(proposalsPath).set("Content-Type", "application/json").set("Origin", "https://evil.example").set(KEY).send(DRAFT)).status).toBe(403);
    expect((await request(app).post(proposalsPath).set("Content-Type", "text/plain").set(KEY).send("x")).status).toBe(400);
    expect((await propose(app, DRAFT, {})).status).toBe(428);
    expect(world.rows().approvals.size).toBe(0);
  });

  it("creates a proposal with private no-store, replays the same key, and shows no candidate data", async () => {
    const { app, activity } = setup();
    const first = await propose(app);
    expect(first.status).toBe(201);
    expect(first.headers["cache-control"]).toBe("private, no-store");
    expect(first.body).toEqual({ ok: true, replayed: false, proposal: { id: APPROVAL_ID, groupId: GROUP_ID, state: "awaiting_candidate", createdAt: expect.any(String), updatedAt: expect.any(String) } });
    const again = await propose(app);
    expect(again.status).toBe(200);
    expect(again.body.replayed).toBe(true);
    expect(JSON.stringify(activity)).not.toContain("Draft from the career office");
  });

  it.each([
    ["documents", { documentIds: [301] }],
    ["a candidate", { candidateId: OTHER.canonicalPersonId }],
    ["a cost", { acceptedCost: COVERED_COST }],
    ["a request", { requestId: 1 }],
  ])("refuses a body that names %s", async (_label, extra) => {
    const { app, world } = setup();
    const res = await propose(app, { ...DRAFT, ...extra });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("invalid_input");
    expect(world.rows().approvals.size).toBe(0);
  });

  it("refuses another buyer, the candidate and a bad id the same way", async () => {
    for (const caller of [OTHER, CANDIDATE]) {
      const { app, as } = setup();
      as(caller);
      const res = await propose(app);
      expect(res.status).toBe(409);
      expect(res.body.code).toBe("consent_required");
    }
    const { app } = setup();
    const bad = await request(app).post("/api/group-plans/delegations/not-an-id/proposals").set(SAME_ORIGIN).set(KEY).send(DRAFT);
    expect(bad.body.code).toBe("consent_required");
  });

  it("applies the durable hourly limit and fails closed when it cannot be read", async () => {
    let id = 0;
    const { app } = setup({ newId: () => `40000000-0000-4000-8000-${String(++id).padStart(12, "0")}` });
    for (let index = 0; index < GROUP_PLAN_SEND_LIMITS.proposalsPerHour; index += 1) {
      await propose(app, DRAFT, { "Idempotency-Key": `client-key-${String(index).padStart(8, "0")}` });
    }
    const limited = await propose(app, DRAFT, { "Idempotency-Key": "client-key-overflow" });
    expect(limited.status).toBe(429);
    const unavailable = setup({ limitStore: null });
    expect((await propose(unavailable.app)).status).toBe(503);
    expect(unavailable.world.rows().approvals.size).toBe(0);
  });

  it("lists only the buyer's own permission's coarse progress", async () => {
    const { app, as } = setup();
    await propose(app);
    const listed = await request(app).get(proposalsPath);
    expect(listed.status).toBe(200);
    expect(listed.body).toEqual({ proposals: [expect.objectContaining({ id: APPROVAL_ID, state: "awaiting_candidate" })] });
    expect(Object.keys(listed.body.proposals[0]).sort()).toEqual(["createdAt", "groupId", "id", "state", "updatedAt"]);
    for (const caller of [OTHER, CANDIDATE]) {
      as(caller);
      expect((await request(app).get(proposalsPath)).status).toBe(404);
    }
    as(undefined);
    expect((await request(app).get(proposalsPath)).status).toBe(401);
  });
});

describe("the candidate's decision", () => {
  it("sends once, runs delivery once and replays the original request", async () => {
    const { app, as, world, sentAfter } = setup();
    await propose(app);
    as(CANDIDATE);
    const view = await request(app).get(itemPath);
    expect(view.status).toBe(200);
    expect(view.headers["cache-control"]).toBe("private, no-store");
    expect(view.body).toMatchObject({ role: "candidate", sendable: true, quote: { quoteFingerprint: APPROVE.quoteFingerprint } });
    expect(view.body.proposal).not.toHaveProperty("buyerId");
    expect(view.body.proposal).not.toHaveProperty("idempotencyKey");
    const sent = await decide(app);
    expect(sent.status).toBe(201);
    expect(sent.body).toEqual({ ok: true, state: "sent", requestId: 901, replayed: false, coverageStatus: "covered" });
    const replay = await decide(app);
    expect(replay.status).toBe(200);
    expect(replay.body).toEqual({ ok: true, state: "sent", requestId: 901, replayed: true });
    expect(sentAfter).toEqual([901]);
    expect(world.rows().requests).toHaveLength(1);
  });

  it("the buyer and anyone else cannot decide or read the candidate's view", async () => {
    for (const caller of [BUYER, OTHER]) {
      const { app, as, world } = setup();
      await propose(app);
      as(caller);
      const res = await decide(app);
      expect(res.status).toBe(404);
      expect(res.body.code).toBe("not_found");
      expect(world.rows().requests).toHaveLength(0);
    }
    const { app, as } = setup();
    await propose(app);
    const buyerView = await request(app).get(itemPath);
    expect(buyerView.body).toEqual({ role: "buyer", proposal: expect.objectContaining({ id: APPROVAL_ID }) });
    expect(JSON.stringify(buyerView.body)).not.toMatch(/documentIds|quote|candidateMessage|requestId|jobUrl/);
    as(OTHER);
    expect((await request(app).get(itemPath)).status).toBe(404);
  });

  it("requires a session and a same-origin JSON post", async () => {
    const { app, as, world } = setup();
    await propose(app);
    as(undefined);
    expect((await decide(app)).status).toBe(401);
    as(CANDIDATE);
    expect((await request(app).post(decisionPath).set("Content-Type", "application/json").send(APPROVE)).status).toBe(403);
    expect((await request(app).post("/api/group-plans/proposals/not-an-id/decision").set(SAME_ORIGIN).send(APPROVE)).status).toBe(404);
    expect(world.rows().requests).toHaveLength(0);
  });

  it("maps a changed cost to 409 with the current cost and nothing sent", async () => {
    const { app, as, world, sentAfter } = setup();
    await propose(app);
    as(CANDIDATE);
    world.setCoverage("waiting");
    const res = await decide(app);
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ code: "quote_changed", currentCost: { units: 0 } });
    expect(sentAfter).toEqual([]);
  });

  it("declines with 200 and no delivery", async () => {
    const { app, as, sentAfter } = setup();
    await propose(app);
    as(CANDIDATE);
    const res = await decide(app, { approvalId: APPROVAL_ID, delegationRevision: 1, decision: "deny" });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, state: "denied" });
    expect(sentAfter).toEqual([]);
  });

  it("answers an unexpected failure without claiming nothing was sent", async () => {
    const { app, as, world } = setup();
    await propose(app);
    as(CANDIDATE);
    world.hooks.failMarkSent = true;
    const res = await decide(app);
    expect(res.status).toBe(503);
    expect(res.body.error).toMatch(/retry never sends or charges twice/);
  });

  it("lists the candidate's own proposals, and an empty list for anyone else", async () => {
    const { app, as } = setup();
    await propose(app);
    as(CANDIDATE);
    const listed = (await request(app).get(GROUP_PLAN_CANDIDATE_PROPOSALS_PATH)).body;
    expect(listed).toEqual({ proposals: [expect.objectContaining({ id: APPROVAL_ID, documentIds: [] })] });
    expect(listed.proposals[0]).not.toHaveProperty("buyerId");
    expect(listed.proposals[0]).not.toHaveProperty("idempotencyKey");
    as(OTHER);
    expect((await request(app).get(GROUP_PLAN_CANDIDATE_PROPOSALS_PATH)).body).toEqual({ proposals: [] });
  });
});
