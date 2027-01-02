// D-637 (ADMIN-flow-health-funnel): the admin flow-health "Referral funnel" counts claims and
// decisions from the durable request history, not the row's current shape. Counts only: no
// person, email or request text enters or leaves this module.
import { describe, expect, it } from "vitest";
import { buildFlowHealthFunnel, FLOW_HEALTH_TRANSITION_ACTIONS, type FlowHealthFunnelRequest, type FlowHealthFunnelTransition } from "./flowHealthFunnel";

const request = (id: number, status: string, referrerId: number | null, waitingForCoverage = false) => ({ id, status, referrerId, waitingForCoverage });
const transition = (referralRequestId: number, action: string) => ({ referralRequestId, action });

describe("flow health referral funnel (D-637)", () => {
  it("does not count a waiting personal-link ask as claimed until the referrer acts", () => {
    // A personal-link ask is inserted pending with referrerId already set (D-050): nobody acted yet.
    const funnel = buildFlowHealthFunnel([request(1, "pending", 7)], []);
    expect(funnel).toEqual({ requestsCreated: 1, requestsClaimed: 0, decisionsRecorded: 0, waitingForCoverage: 0 });
  });

  it("counts a claimed-then-passed request once as claimed and once as decided", () => {
    const funnel = buildFlowHealthFunnel([request(2, "pending", null)], [transition(2, "claim"), transition(2, "pass")]);
    expect(funnel).toEqual({ requestsCreated: 1, requestsClaimed: 1, decisionsRecorded: 1, waitingForCoverage: 0 });
  });

  it("does not count a seeker withdrawal before any answer as claimed or decided", () => {
    const funnel = buildFlowHealthFunnel([request(3, "withdrawn", null)], []);
    expect(funnel).toMatchObject({ requestsClaimed: 0, decisionsRecorded: 0, waitingForCoverage: 0 });
  });

  it("does not count an unclaimed expiry as claimed or decided", () => {
    const funnel = buildFlowHealthFunnel([request(4, "closed", null)], [transition(4, "expire")]);
    expect(funnel).toMatchObject({ requestsClaimed: 0, decisionsRecorded: 0, waitingForCoverage: 0 });
  });

  it("counts a claimed and accepted request as claimed and decided", () => {
    const funnel = buildFlowHealthFunnel([request(5, "approved", 9)], [transition(5, "claim"), transition(5, "approve")]);
    expect(funnel).toEqual({ requestsCreated: 1, requestsClaimed: 1, decisionsRecorded: 1, waitingForCoverage: 0 });
  });

  it("counts a claim without a decision as claimed only", () => {
    const funnel = buildFlowHealthFunnel([request(6, "pending", 9)], [transition(6, "claim")]);
    expect(funnel).toMatchObject({ requestsClaimed: 1, decisionsRecorded: 0, waitingForCoverage: 0 });
  });

  it("counts a pass without a prior claim as claimed and decided", () => {
    const funnel = buildFlowHealthFunnel([request(7, "pending", null)], [transition(7, "pass")]);
    expect(funnel).toMatchObject({ requestsClaimed: 1, decisionsRecorded: 1, waitingForCoverage: 0 });
  });

  it("keeps the decision when an approved request is later withdrawn", () => {
    const funnel = buildFlowHealthFunnel([request(8, "withdrawn", 9)], [transition(8, "approve"), transition(8, "withdraw")]);
    expect(funnel).toMatchObject({ requestsClaimed: 1, decisionsRecorded: 1, waitingForCoverage: 0 });
  });

  it("counts a rules decline as claimed and decided", () => {
    const funnel = buildFlowHealthFunnel([request(9, "declined", 9)], [transition(9, "claim"), transition(9, "decline")]);
    expect(funnel).toMatchObject({ requestsClaimed: 1, decisionsRecorded: 1 });
  });

  it("counts the review-route approval action (server/db.ts reviewReferralRequest) as a decision", () => {
    const funnel = buildFlowHealthFunnel([request(10, "closed", 9)], [transition(10, "claim"), transition(10, "review"), transition(10, "progress")]);
    expect(funnel).toMatchObject({ requestsClaimed: 1, decisionsRecorded: 1 });
  });

  it("counts legacy approved and declined statuses with no transition events", () => {
    const funnel = buildFlowHealthFunnel([request(11, "approved", 1), request(12, "declined", 1)], []);
    expect(funnel).toMatchObject({ requestsClaimed: 2, decisionsRecorded: 2 });
  });

  it("does not count a rules request closed by a release transition as a recorded decision (D-180000)", () => {
    // claim lapse: the claim is real, the lapse is not a decision
    const claimLapse = buildFlowHealthFunnel([request(40, "declined", 9)], [transition(40, "claim"), transition(40, "claim_lapse")]);
    expect(claimLapse).toMatchObject({ requestsClaimed: 1, decisionsRecorded: 0 });
    // an approved rules request that lapses/step-backs keeps its real approve decision
    for (const action of ["step_back", "referred_lapse"] as const) {
      const accepted = buildFlowHealthFunnel([request(41, "declined", 9)], [transition(41, "claim"), transition(41, "approve"), transition(41, action)]);
      expect(accepted, action).toMatchObject({ requestsClaimed: 1, decisionsRecorded: 1 });
    }
    // explicit decline and legacy declined with no transitions still count decided
    expect(buildFlowHealthFunnel([request(42, "declined", 9)], [transition(42, "claim"), transition(42, "decline")])).toMatchObject({ requestsClaimed: 1, decisionsRecorded: 1 });
    expect(buildFlowHealthFunnel([request(43, "declined", 9)], [])).toMatchObject({ requestsClaimed: 1, decisionsRecorded: 1 });
  });

  it("reads the rules release actions in the funnel transition set (D-180000)", () => {
    expect(FLOW_HEALTH_TRANSITION_ACTIONS).toEqual(expect.arrayContaining(["claim_lapse", "step_back", "referred_lapse"]));
  });

  it("ignores transitions for ids outside the filtered request list", () => {
    const funnel = buildFlowHealthFunnel([request(13, "pending", null)], [transition(99, "approve"), transition(99, "pass")]);
    expect(funnel).toEqual({ requestsCreated: 1, requestsClaimed: 0, decisionsRecorded: 0, waitingForCoverage: 0 });
  });

  it("counts each distinct request once even with repeated transitions", () => {
    const funnel = buildFlowHealthFunnel([request(14, "pending", null)], [transition(14, "claim"), transition(14, "claim"), transition(14, "pass"), transition(14, "pass")]);
    expect(funnel).toMatchObject({ requestsClaimed: 1, decisionsRecorded: 1 });
  });

  it("keeps waitingForCoverage only for pending requests with the flag and returns counts only", () => {
    const funnel = buildFlowHealthFunnel([
      request(15, "pending", null, true),
      request(16, "pending", null, false),
      request(17, "approved", 5, true),
      request(18, "pending", 5, false),
    ], []);
    expect(funnel).toEqual({ requestsCreated: 4, requestsClaimed: 1, decisionsRecorded: 1, waitingForCoverage: 1 });
    expect(Object.keys(funnel).sort()).toEqual(["decisionsRecorded", "requestsClaimed", "requestsCreated", "waitingForCoverage"]);
    for (const value of Object.values(funnel)) expect(typeof value).toBe("number");
  });

  it("does not count a pending covered ask with no coverage gap as waiting for coverage", () => {
    expect(buildFlowHealthFunnel([request(20, "pending", null, false)], [])).toMatchObject({ waitingForCoverage: 0 });
  });

  it("does not count a claimed-then-passed ask reopened with the flag false", () => {
    expect(buildFlowHealthFunnel([request(21, "pending", null, false)], [transition(21, "claim"), transition(21, "pass")])).toMatchObject({ waitingForCoverage: 0 });
  });

  it("counts a pending ask with the waitingForCoverage flag true once", () => {
    expect(buildFlowHealthFunnel([request(22, "pending", null, true)], [transition(22, "claim"), transition(22, "pass")])).toMatchObject({ waitingForCoverage: 1 });
  });

  it("does not count an approved or closed request whose waitingForCoverage flag is true", () => {
    expect(buildFlowHealthFunnel([request(23, "approved", 9, true), request(24, "closed", null, true)], [])).toMatchObject({ waitingForCoverage: 0 });
  });

  it("does not count a personal-link pending ask with the flag false", () => {
    expect(buildFlowHealthFunnel([request(25, "pending", 7, false)], [])).toMatchObject({ waitingForCoverage: 0 });
  });

  it("counts only pending flagged asks in a mixed fixture", () => {
    const funnel = buildFlowHealthFunnel([
      request(30, "pending", null, true),
      request(31, "pending", null, false),
      request(32, "pending", null, false),
      request(33, "approved", 5, true),
      request(34, "closed", null, true),
      request(35, "pending", 5, false),
    ], [transition(32, "claim"), transition(32, "pass")]);
    expect(funnel).toEqual({ requestsCreated: 6, requestsClaimed: 2, decisionsRecorded: 2, waitingForCoverage: 1 });
  });

  it("returns zeros for an empty request list", () => {
    expect(buildFlowHealthFunnel([], [transition(1, "approve")])).toEqual({ requestsCreated: 0, requestsClaimed: 0, decisionsRecorded: 0, waitingForCoverage: 0 });
  });
});

describe("flow health referral funnel referrer-actor scope (BUG-8387)", () => {
  const operatorDomains = ["skipwait.me", "reviewer.skipwait.me"];
  const actorTransition = (action: string, overrides: Partial<FlowHealthFunnelTransition> = {}): FlowHealthFunnelTransition => ({
    referralRequestId: 1, action, actorUserId: 20, role: "user",
    userSuspended: false, personSuspended: false, email: "employee@acme.com", ...overrides,
  });
  const excludedActors = [
    { label: "an admin account", fields: { role: "admin" } },
    { label: "a suspended user", fields: { userSuspended: true } },
    { label: "a suspended canonical person", fields: { personSuspended: true } },
    { label: "an operator-domain account", fields: { email: "ops@skipwait.me" } },
    { label: "a mixed-case operator subdomain account", fields: { email: "qa@Careers.SkipWait.ME" } },
  ];
  const actions = ["claim", "approve", "review", "pass", "decline"] as const;

  describe.each(excludedActors)("$label", ({ fields }) => {
    it.each(actions)("excludes its %s transition without excluding the real request", action => {
      expect(buildFlowHealthFunnel([request(1, "pending", null, true)], [actorTransition(action, fields)], operatorDomains))
        .toEqual({ requestsCreated: 1, requestsClaimed: 0, decisionsRecorded: 0, waitingForCoverage: 1 });
    });

    it.each(["approved", "declined", "intro_made", "interview", "offer"])(
      "does not revive an excluded decision through the current %s status", status => {
        expect(buildFlowHealthFunnel([request(1, status, 20)], [actorTransition("approve", fields)], operatorDomains))
          .toMatchObject({ requestsCreated: 1, requestsClaimed: 0, decisionsRecorded: 0 });
      },
    );
  });

  it.each(actions)("preserves an ordinary employee's %s transition", action => {
    expect(buildFlowHealthFunnel([request(1, "pending", null)], [actorTransition(action)], operatorDomains))
      .toMatchObject({ requestsClaimed: 1, decisionsRecorded: action === "claim" ? 0 : 1 });
  });

  it.each(actions)("preserves actor-less legacy %s transitions", action => {
    expect(buildFlowHealthFunnel([request(1, "pending", null)], [transition(1, action)], operatorDomains))
      .toMatchObject({ requestsClaimed: 1, decisionsRecorded: action === "claim" ? 0 : 1 });
  });

  it("preserves a null actor even when its left-joined scope fields are null", () => {
    const event = actorTransition("pass", { actorUserId: null, role: null, userSuspended: null, personSuspended: null, email: null });
    expect(buildFlowHealthFunnel([request(1, "pending", null)], [event], operatorDomains))
      .toMatchObject({ requestsClaimed: 1, decisionsRecorded: 1 });
  });

  it.each(["approved", "declined", "intro_made", "interview", "offer"])("preserves history-free legacy %s status", status => {
    expect(buildFlowHealthFunnel([request(1, status, 20)], [], operatorDomains))
      .toMatchObject({ requestsClaimed: 1, decisionsRecorded: 1 });
  });

  it("preserves a legacy approved status when an excluded claim is the only surviving history", () => {
    expect(buildFlowHealthFunnel([request(1, "approved", 20)], [actorTransition("claim", { role: "admin" })], operatorDomains))
      .toMatchObject({ requestsClaimed: 1, decisionsRecorded: 1 });
  });

  it("keeps an ordinary claim when every recorded decision is excluded", () => {
    expect(buildFlowHealthFunnel([request(1, "approved", 20)], [actorTransition("claim"), actorTransition("approve", { role: "admin" })], operatorDomains))
      .toMatchObject({ requestsClaimed: 1, decisionsRecorded: 0 });
  });

  it.each(["review", "pass", "decline"])("does not restore an excluded %s decision through legacy status after release", action => {
    expect(buildFlowHealthFunnel([request(1, "declined", null)], [actorTransition("claim"), actorTransition(action, { role: "admin" }), transition(1, "step_back")], operatorDomains))
      .toMatchObject({ requestsClaimed: 1, decisionsRecorded: 0 });
  });

  it("counts mixed ordinary and excluded duplicate decisions once", () => {
    const events = [
      actorTransition("claim", { role: "admin" }),
      actorTransition("pass", { personSuspended: true }),
      actorTransition("pass"), actorTransition("pass"),
    ];
    expect(buildFlowHealthFunnel([request(1, "pending", null)], events, operatorDomains))
      .toMatchObject({ requestsClaimed: 1, decisionsRecorded: 1 });
  });

  it.each(["claim_lapse", "step_back", "referred_lapse"])("keeps %s closes out of legacy decision fallback even when the claim is excluded", action => {
    expect(buildFlowHealthFunnel([request(1, "declined", null)], [actorTransition("claim", { role: "admin" }), transition(1, action)], operatorDomains))
      .toMatchObject({ requestsClaimed: 0, decisionsRecorded: 0 });
  });

  it("does not erase a real decision after an excluded release actor", () => {
    expect(buildFlowHealthFunnel([request(1, "declined", null)], [actorTransition("approve"), actorTransition("step_back", { role: "admin" })], operatorDomains))
      .toMatchObject({ requestsClaimed: 1, decisionsRecorded: 1 });
  });
});

describe("flow health referral funnel real-ask scope (D-807)", () => {
  const operator = ["skipwait.me", "reviewer.skipwait.me"];
  const ask = (id: number, overrides: Partial<FlowHealthFunnelRequest> = {}): FlowHealthFunnelRequest => ({
    id,
    status: "pending",
    referrerId: null,
    waitingForCoverage: true,
    companyDomain: "acme.com",
    role: "user",
    userSuspended: false,
    personSuspended: false,
    ...overrides,
  });

  it("counts only the real pending waiting ask beside admin, suspended and operator-domain asks", () => {
    const funnel = buildFlowHealthFunnel([
      ask(1),
      ask(2, { role: "admin" }),
      ask(3, { userSuspended: true }),
      ask(4, { personSuspended: true }),
      ask(5, { companyDomain: "skipwait.me" }),
    ], [], operator);
    expect(funnel).toEqual({ requestsCreated: 1, requestsClaimed: 0, decisionsRecorded: 0, waitingForCoverage: 1 });
  });

  it("ignores transitions on excluded request ids and never counts an excluded ask as claimed or decided", () => {
    const funnel = buildFlowHealthFunnel([
      ask(1),
      ask(2, { role: "admin", status: "approved" }),
      ask(3, { userSuspended: true }),
      ask(4, { personSuspended: true }),
      ask(5, { companyDomain: "skipwait.me" }),
    ], [
      transition(2, "claim"), transition(2, "approve"),
      transition(3, "claim"), transition(3, "pass"),
      transition(4, "claim"), transition(4, "review"),
      transition(5, "claim"), transition(5, "decline"),
    ], operator);
    expect(funnel).toEqual({ requestsCreated: 1, requestsClaimed: 0, decisionsRecorded: 0, waitingForCoverage: 1 });
  });

  it("keeps the real ask's own claim and decision", () => {
    const funnel = buildFlowHealthFunnel([
      ask(1, { status: "approved", referrerId: 9 }),
      ask(2, { role: "admin", status: "approved", referrerId: 9 }),
    ], [transition(1, "claim"), transition(1, "approve"), transition(2, "claim"), transition(2, "approve")], operator);
    expect(funnel).toEqual({ requestsCreated: 1, requestsClaimed: 1, decisionsRecorded: 1, waitingForCoverage: 0 });
  });

  it("matches operator domains case-insensitively and keeps calls without operator domains valid", () => {
    expect(buildFlowHealthFunnel([ask(1, { companyDomain: "SkipWait.ME" })], [], ["skipwait.me"]))
      .toEqual({ requestsCreated: 0, requestsClaimed: 0, decisionsRecorded: 0, waitingForCoverage: 0 });
    expect(buildFlowHealthFunnel([ask(2)], [])).toEqual({ requestsCreated: 1, requestsClaimed: 0, decisionsRecorded: 0, waitingForCoverage: 1 });
  });

  it("excludes operator-domain account emails from the real-ask scope (D-900000000000)", () => {
    const funnel = buildFlowHealthFunnel([
      ask(1, { email: "seeker@acme.com" }),
      ask(2, { email: "ops@skipwait.me" }),
      ask(3, { email: "qa@reviewer.skipwait.me" }),
      ask(4, { email: "sub@careers.skipwait.me" }),
      ask(5),
    ], [], operator);
    expect(funnel).toEqual({ requestsCreated: 2, requestsClaimed: 0, decisionsRecorded: 0, waitingForCoverage: 2 });
  });
});
