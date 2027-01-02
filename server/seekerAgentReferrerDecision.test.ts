// AGENT-ACT-referrer-decision (D-443 (2), D-750000): an agent acting for a verified referrer under
// the person's own live grant accepts or declines the grant owner's own referral request through
// the same `reviewReferralRequest` and `oneClickReviewReferralRequest` services the person's
// `POST /api/company-referrals/:requestId/review` and `/one-click-review` routes call, always on
// the grant owner's own user id. Both routes need the `send` scope, the grant owner's verified
// work email, the block check and a strict body; the audit event carries the outcome only — never
// the vouch answer, message, decline text, company domain, seeker id or resume.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP, agentReferrerOneClickReviewBodySchema, agentReferrerReviewBodySchema } from "../shared/seekerAgents";
import { ReferralTransitionConflict, VouchAnswerConflict } from "./db";
import { registerPrivateReferralRoutes } from "./privateReferralRoutes";
import {
  registerSeekerAgentRoutes, resetAgentCallWindowsForTest,
  type GrantRow, type SeekerAgentRouteDeps,
} from "./seekerAgentRoutes";

const NOW = new Date("2026-12-30T12:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "d".repeat(64);
const REQUEST_ID = 9;
const REVIEW_URL = `/api/agent/v1/requests/${REQUEST_ID}/review`;
const ONE_CLICK_URL = `/api/agent/v1/requests/${REQUEST_ID}/one-click-review`;
const PERSON_REVIEW_URL = `/api/company-referrals/${REQUEST_ID}/review`;
const PERSON_ONE_CLICK_URL = `/api/company-referrals/${REQUEST_ID}/one-click-review`;
const SCOPE = AGENT_ERROR.referrerDecisionScope;
const UNVERIFIED = AGENT_ERROR.referrerDecisionUnverified;
const INVALID = AGENT_ERROR.referrerDecisionInvalid;
const NOT_AVAILABLE = AGENT_ERROR.referrerDecisionNotAvailable;
const BLOCKED = AGENT_ERROR.referrerDecisionBlocked;
const UNAVAILABLE = AGENT_ERROR.referrerDecisionUnavailable;
const ACTION = "agent.referrer_review_decided";

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "referrer-decision-bot", keyPrefix: "swa_dddd", canLookup: true, canDraft: true, canSend: true, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

const APPROVED_RESULT = {
  status: "approved", revision: 4, replayed: false, vouchBasis: "known_work", companyDomain: "acme.com", jobSeekerId: 55,
};
const PASSED_RESULT = {
  status: "passed", revision: 5, replayed: false, vouchBasis: null, reopened: true, companyDomain: "acme.com", jobSeekerId: 55,
  declineReason: "timing",
};
const RULES_DECLINED_RESULT = {
  status: "declined", revision: 6, replayed: false, vouchBasis: null, line: "Didn't follow: Meet every must-have in the job post.",
  ruleIndex: 0, companyDomain: "acme.com", jobSeekerId: 55, declineReason: "role_not_a_fit", declineMessage: "Didn't follow: Meet every must-have in the job post.",
};

type Event = { action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null; agentName?: string };

type Harness = {
  app: express.Express;
  events: Event[];
  access: ReturnType<typeof vi.fn>;
  isBlocked: ReturnType<typeof vi.fn>;
  review: ReturnType<typeof vi.fn>;
  oneClickReview: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  userId?: number;
  noDep?: boolean;
  noAccess?: boolean;
  noBlock?: boolean;
  noReview?: boolean;
  noOneClick?: boolean;
  access?: { workEmailDomain: string; reverifyRequired?: boolean } | null;
  accessError?: unknown;
  blocked?: number[];
  blockError?: unknown;
  reviewResult?: Record<string, unknown>;
  reviewError?: unknown;
  oneClickResult?: Record<string, unknown>;
  oneClickError?: unknown;
} = {}): Harness {
  const userId = options.userId ?? 7;
  const events: Event[] = [];
  const access = vi.fn(async (_userId: number) => {
    if (options.accessError) throw options.accessError;
    return "access" in options ? options.access : { workEmailDomain: "acme.com" };
  });
  const isBlocked = vi.fn(async (_userId: number, requestId: number) => {
    if (options.blockError) throw options.blockError;
    return (options.blocked ?? []).includes(requestId);
  });
  const review = vi.fn(async (_userId: number, _input: Record<string, unknown>) => {
    if (options.reviewError) throw options.reviewError;
    return options.reviewResult ?? APPROVED_RESULT;
  });
  const oneClickReview = vi.fn(async (_userId: number, _input: Record<string, unknown>) => {
    if (options.oneClickError) throw options.oneClickError;
    return options.oneClickResult ?? APPROVED_RESULT;
  });
  const findGrantByKeyHash = vi.fn(async () => ("grant" in options ? options.grant : grantFor({ userId })));
  const store = {
    findGrantByKeyHash,
    touchLastUsed: async () => undefined,
    isPaused: async () => options.paused ?? false,
    recordEvent: async (input: Event) => { events.push(input); },
  } as unknown as SeekerAgentRouteDeps["store"];
  const app = express();
  app.use(express.json());
  const dep = {
    ...(options.noAccess ? {} : { access: access as unknown as NonNullable<SeekerAgentRouteDeps["referrerDecision"]>["access"] }),
    ...(options.noBlock ? {} : { isBlocked: isBlocked as unknown as NonNullable<SeekerAgentRouteDeps["referrerDecision"]>["isBlocked"] }),
    ...(options.noReview ? {} : { review: review as unknown as NonNullable<SeekerAgentRouteDeps["referrerDecision"]>["review"] }),
    ...(options.noOneClick ? {} : { oneClickReview: oneClickReview as unknown as NonNullable<SeekerAgentRouteDeps["referrerDecision"]>["oneClickReview"] }),
  };
  registerSeekerAgentRoutes(app, {
    enabled: () => options.enabled ?? true,
    allowedUser: user => user === userId || user === 7,
    resolveIdentity: async () => ({ account: { id: 7 } }),
    store,
    listCompanies: async () => [],
    prices: async () => ({}) as never,
    quoteCost: () => ({ level: 1, cost: 1 }),
    getCompanyDirectoryEntry: async () => undefined,
    listResumes: async () => [],
    listRequests: async () => [],
    notifySendRequest: async () => undefined,
    now: () => NOW.getTime(),
    ...(options.noDep ? {} : { referrerDecision: dep as NonNullable<SeekerAgentRouteDeps["referrerDecision"]> }),
  });
  return { app, events, access, isBlocked, review, oneClickReview, findGrantByKeyHash };
}

afterEach(() => { resetAgentCallWindowsForTest(); });

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const postReview = (app: express.Express, body: unknown, requestId: string | number = REQUEST_ID) =>
  auth(request(app).post(`/api/agent/v1/requests/${requestId}/review`)).send(body as object);
const postOneClick = (app: express.Express, body: unknown, requestId: string | number = REQUEST_ID) =>
  auth(request(app).post(`/api/agent/v1/requests/${requestId}/one-click-review`)).send(body as object);
const APPROVE_BODY = { decision: "approved", ethicsConfirmed: true, vouchBasis: "known_work" };
const DECLINE_BODY = { decision: "declined", declineReason: "timing" };

describe("shared agent referrer decision contracts (D-443 (2), D-750000)", () => {
  it("strict-parses both bodies, requires the ethics confirmation and vouch answer on accept and a valid decline reason", () => {
    expect(agentReferrerReviewBodySchema.safeParse(APPROVE_BODY).success).toBe(true);
    expect(agentReferrerReviewBodySchema.safeParse({ decision: "declined", message: "Not a fit for my team" }).success).toBe(true);
    expect(agentReferrerReviewBodySchema.safeParse({ decision: "declined", declineRuleIndex: 1 }).success).toBe(true);
    expect(agentReferrerReviewBodySchema.safeParse({ decision: "approved" }).success).toBe(false);
    expect(agentReferrerReviewBodySchema.safeParse({ decision: "approved", vouchBasis: "known_work" }).success).toBe(false);
    expect(agentReferrerReviewBodySchema.safeParse({ decision: "approved", ethicsConfirmed: true }).success).toBe(false);
    expect(agentReferrerReviewBodySchema.safeParse({ decision: "approved", ethicsConfirmed: true, vouchBasis: "other" }).success).toBe(false);
    expect(agentReferrerReviewBodySchema.safeParse({ decision: "maybe" }).success).toBe(false);
    expect(agentReferrerReviewBodySchema.safeParse({ decision: "declined", message: "x".repeat(3001) }).success).toBe(false);
    expect(agentReferrerReviewBodySchema.safeParse({ decision: "declined", extra: 1 }).success).toBe(false);

    expect(agentReferrerOneClickReviewBodySchema.safeParse(DECLINE_BODY).success).toBe(true);
    expect(agentReferrerOneClickReviewBodySchema.safeParse({ ...DECLINE_BODY, passReason: "at_capacity" }).success).toBe(true);
    expect(agentReferrerOneClickReviewBodySchema.safeParse({ ...DECLINE_BODY, passReason: null }).success).toBe(true);
    expect(agentReferrerOneClickReviewBodySchema.safeParse(APPROVE_BODY).success).toBe(true);
    expect(agentReferrerOneClickReviewBodySchema.safeParse({ decision: "declined" }).success).toBe(false);
    expect(agentReferrerOneClickReviewBodySchema.safeParse({ decision: "declined", declineReason: "free text" }).success).toBe(false);
    expect(agentReferrerOneClickReviewBodySchema.safeParse({ decision: "declined", declineReason: "timing", passReason: "Jane Doe" }).success).toBe(false);
    expect(agentReferrerOneClickReviewBodySchema.safeParse({ decision: "approved" }).success).toBe(false);
    expect(agentReferrerOneClickReviewBodySchema.safeParse({ decision: "approved", ethicsConfirmed: true }).success).toBe(false);
    expect(agentReferrerOneClickReviewBodySchema.safeParse({ decision: "declined", declineReason: "timing", extra: 1 }).success).toBe(false);

    expect(SCOPE).toBe("This agent cannot accept or decline referral requests");
    expect(UNVERIFIED).toBe("Verify your work email to review referral requests");
    expect(INVALID).toBe("Choose accept or a concise decline reason");
    expect(NOT_AVAILABLE).toBe("This private request is no longer available");
    expect(BLOCKED).toBe(AGENT_ERROR.conversationBlocked);
    expect(UNAVAILABLE).toBe("Your referral decision is unavailable right now. Try again in a moment.");
  });
});

describe("agent referrer decision switches, scope and verification (D-443 (2), D-750000)", () => {
  it("answers 404 while the agent switch is off before identity or store work on both routes", async () => {
    for (const send of [
      (app: express.Express) => postReview(app, APPROVE_BODY),
      (app: express.Express) => postOneClick(app, APPROVE_BODY),
    ]) {
      const off = makeApp({ enabled: false });
      const res = await send(off.app);
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ error: "Not found", code: "not_found"});
      expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
      expect(off.access).not.toHaveBeenCalled();
      expect(off.isBlocked).not.toHaveBeenCalled();
      expect(off.review).not.toHaveBeenCalled();
      expect(off.oneClickReview).not.toHaveBeenCalled();
      expect(off.events).toEqual([]);
    }
  });

  it("refuses a grant without the send scope 403 before touching the dep on both routes", async () => {
    for (const [send, method] of [
      [(app: express.Express) => postReview(app, APPROVE_BODY), "review"] as const,
      [(app: express.Express) => postOneClick(app, DECLINE_BODY), "oneClickReview"] as const,
    ]) {
      const app = makeApp({ grant: grantFor({ canLookup: true, canDraft: true, canSend: false }) });
      const res = await send(app.app);
      expect(res.status).toBe(403);
      expect(res.body).toEqual({ error: SCOPE, code: "referrer_decision_scope"});
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(app.access).not.toHaveBeenCalled();
      expect(app.isBlocked).not.toHaveBeenCalled();
      expect(app[method]).not.toHaveBeenCalled();
      expect(app.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "denied", userId: 7, grantId: 1 }));
    }
  });

  it("lets a grant with only the send scope accept and decline through the service", async () => {
    const onlySend = grantFor({ canLookup: false, canDraft: false, canSend: true });
    const accepted = makeApp({ grant: onlySend, reviewResult: APPROVED_RESULT });
    expect((await postReview(accepted.app, APPROVE_BODY)).status).toBe(200);
    resetAgentCallWindowsForTest();
    const declined = makeApp({ grant: onlySend, oneClickResult: PASSED_RESULT });
    expect((await postOneClick(declined.app, DECLINE_BODY)).status).toBe(200);
  });

  it("answers 403 when the grant owner has no verified work email, without touching the block check or service", async () => {
    for (const send of [
      (app: express.Express) => postReview(app, APPROVE_BODY),
      (app: express.Express) => postOneClick(app, DECLINE_BODY),
    ]) {
      const app = makeApp({ access: null });
      const res = await send(app.app);
      expect(res.status).toBe(403);
      expect(res.body).toEqual({ error: UNVERIFIED, code: "referrer_decision_unverified"});
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(app.access).toHaveBeenCalledExactlyOnceWith(7);
      expect(app.isBlocked).not.toHaveBeenCalled();
      expect(app.review).not.toHaveBeenCalled();
      expect(app.oneClickReview).not.toHaveBeenCalled();
      expect(app.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "denied", userId: 7, grantId: 1 }));
    }
  });

  it("answers 403 when the work email needs re-verifying, before the block check or the service", async () => {
    for (const send of [
      (app: express.Express) => postReview(app, APPROVE_BODY),
      (app: express.Express) => postOneClick(app, DECLINE_BODY),
    ]) {
      const app = makeApp({ access: { workEmailDomain: "acme.com", reverifyRequired: true } });
      const res = await send(app.app);
      expect(res.status).toBe(403);
      expect(res.body).toEqual({ error: UNVERIFIED, code: "referrer_decision_unverified"});
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(app.access).toHaveBeenCalledExactlyOnceWith(7);
      expect(app.isBlocked).not.toHaveBeenCalled();
      expect(app.review).not.toHaveBeenCalled();
      expect(app.oneClickReview).not.toHaveBeenCalled();
      expect(app.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "denied", userId: 7, grantId: 1 }));
    }
  });

  it("answers 503 typed when the dep, a method, the access check or the block check is unavailable", async () => {
    const noDep = makeApp({ noDep: true });
    expect((await postReview(noDep.app, APPROVE_BODY)).status).toBe(503);
    expect((await postReview(noDep.app, APPROVE_BODY)).body).toEqual({ error: UNAVAILABLE, code: "referrer_decision_unavailable"});
    expect(noDep.review).not.toHaveBeenCalled();
    expect(noDep.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "failure", userId: 7, grantId: 1 }));

    resetAgentCallWindowsForTest();
    const noAccessDep = makeApp({ noAccess: true });
    const accessRes = await postReview(noAccessDep.app, APPROVE_BODY);
    expect(accessRes.status).toBe(503);
    expect(accessRes.body).toEqual({ error: UNAVAILABLE, code: "referrer_decision_unavailable"});

    resetAgentCallWindowsForTest();
    const accessFail = makeApp({ accessError: new Error("Database unavailable") });
    expect((await postOneClick(accessFail.app, DECLINE_BODY)).status).toBe(503);
    expect(accessFail.oneClickReview).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const blockFail = makeApp({ blockError: new Error("userBlocks missing") });
    const blockRes = await postReview(blockFail.app, APPROVE_BODY);
    expect(blockRes.status).toBe(503);
    expect(blockRes.body).toEqual({ error: UNAVAILABLE, code: "referrer_decision_unavailable"});
    expect(blockFail.review).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const noReviewDep = makeApp({ noReview: true });
    expect((await postReview(noReviewDep.app, APPROVE_BODY)).status).toBe(503);
    resetAgentCallWindowsForTest();
    const noOneClickDep = makeApp({ noOneClick: true });
    expect((await postOneClick(noOneClickDep.app, DECLINE_BODY)).status).toBe(503);
  });
});

describe("POST /api/agent/v1/requests/:requestId/review (D-443 (2), D-750000)", () => {
  it("accepts the grant owner's claimed request with the strict approve answer and an outcome-only audit", async () => {
    const app = makeApp({ reviewResult: APPROVED_RESULT });
    const res = await postReview(app.app, APPROVE_BODY).query({ userId: 8 });
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ status: "approved", vouchBasis: "known_work", replayed: false });
    expect(app.access).toHaveBeenCalledExactlyOnceWith(7);
    expect(app.isBlocked).toHaveBeenCalledExactlyOnceWith(7, REQUEST_ID);
    expect(app.review).toHaveBeenCalledExactlyOnceWith(7, {
      requestId: REQUEST_ID, decision: "approved", vouchBasis: "known_work",
    });
    expect(app.events.filter(item => item.action === ACTION)).toEqual([{
      userId: 7, grantId: 1, agentName: "referrer-decision-bot", action: ACTION, outcome: "success",
    }]);
    expect(JSON.stringify(app.events)).not.toMatch(/known_work|acme\.com|55|Resume|message|decline|profile_match/i);
  });

  it("declines with the strict passed or declined answer and passes the message and rule index through", async () => {
    const passed = makeApp({ reviewResult: PASSED_RESULT });
    const passedRes = await postReview(passed.app, { decision: "declined", message: "  Not a fit for my team  " });
    expect(passedRes.status).toBe(200);
    expect(passedRes.body).toEqual({ status: "passed" });
    expect(passed.review).toHaveBeenCalledExactlyOnceWith(7, { requestId: REQUEST_ID, decision: "declined", message: "  Not a fit for my team  " });

    resetAgentCallWindowsForTest();
    const rules = makeApp({ reviewResult: RULES_DECLINED_RESULT });
    const rulesRes = await postReview(rules.app, { decision: "declined", declineRuleIndex: 0 });
    expect(rulesRes.status).toBe(200);
    expect(rulesRes.body).toEqual({ status: "declined", declineMessage: "Didn't follow: Meet every must-have in the job post." });
    expect(rules.review).toHaveBeenCalledExactlyOnceWith(7, { requestId: REQUEST_ID, decision: "declined", declineRuleIndex: 0 });
    expect(JSON.stringify(rules.events)).not.toMatch(/Didn't follow|ruleIndex|acme\.com|55/i);
  });

  it("refuses an approve without the ethics confirmation or a valid vouch answer, and any malformed body, with 400", async () => {
    for (const body of [
      { decision: "approved" },
      { decision: "approved", vouchBasis: "known_work" },
      { decision: "approved", ethicsConfirmed: true },
      { decision: "approved", ethicsConfirmed: true, vouchBasis: "other" },
      { decision: "maybe" },
      { decision: "declined", message: "x".repeat(3001) },
      { decision: "declined", userId: 8 },
    ]) {
      resetAgentCallWindowsForTest();
      const app = makeApp();
      const res = await postReview(app.app, body);
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: INVALID, code: "referrer_decision_invalid"});
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(app.access).not.toHaveBeenCalled();
      expect(app.review).not.toHaveBeenCalled();
      expect(app.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "denied", userId: 7, grantId: 1 }));
    }
  });

  it("answers the neutral 404 for a malformed or zero request id and the neutral 404 when the pair is blocked", async () => {
    for (const raw of ["0", "00", "-1", "abc", "1.5", "9999999999999"]) {
      resetAgentCallWindowsForTest();
      const app = makeApp();
      const res = await postReview(app.app, APPROVE_BODY, raw);
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ error: NOT_AVAILABLE, code: "referrer_decision_not_available"});
      expect(app.access).not.toHaveBeenCalled();
      expect(app.review).not.toHaveBeenCalled();
    }
    resetAgentCallWindowsForTest();
    const blocked = makeApp({ blocked: [REQUEST_ID] });
    const blockedRes = await postReview(blocked.app, APPROVE_BODY);
    expect(blockedRes.status).toBe(404);
    expect(blockedRes.headers["cache-control"]).toBe("private, no-store");
    expect(blockedRes.body).toEqual({ error: BLOCKED, code: "referrer_decision_blocked"});
    expect(blocked.review).not.toHaveBeenCalled();
    expect(blocked.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "denied", userId: 7, grantId: 1 }));
  });

  it("replays an identical retry, answers 409 typed on a conflicting decision and 503 on an unexpected failure", async () => {
    const replay = makeApp({ reviewResult: { ...APPROVED_RESULT, replayed: true, vouchBasis: "profile_match" } });
    const replayRes = await postReview(replay.app, APPROVE_BODY);
    expect(replayRes.status).toBe(200);
    expect(replayRes.body).toEqual({ status: "approved", vouchBasis: "profile_match", replayed: true });
    expect(replay.review).toHaveBeenCalledTimes(1);

    resetAgentCallWindowsForTest();
    const conflict = makeApp({ reviewError: new ReferralTransitionConflict("This referral request is no longer available", { status: "approved", revision: 3 }) });
    const conflictRes = await postReview(conflict.app, APPROVE_BODY);
    expect(conflictRes.status).toBe(409);
    expect(conflictRes.headers["cache-control"]).toBe("private, no-store");
    expect(conflictRes.body).toEqual({ error: "This referral request is no longer available", currentState: { status: "approved", revision: 3 } });
    expect(conflict.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "denied", userId: 7, grantId: 1 }));

    resetAgentCallWindowsForTest();
    const vouch = makeApp({ reviewError: new VouchAnswerConflict({ status: "approved", revision: 3 }) });
    const vouchRes = await postReview(vouch.app, APPROVE_BODY);
    expect(vouchRes.status).toBe(409);
    expect(vouchRes.body).toMatchObject({ code: "vouch_conflict", currentState: { status: "approved", revision: 3 } });

    resetAgentCallWindowsForTest();
    const foreign = makeApp({ reviewError: new Error("Referral Request not found") });
    const foreignRes = await postReview(foreign.app, APPROVE_BODY);
    expect(foreignRes.status).toBe(409);
    expect(foreignRes.body).toEqual({ error: "Referral Request not found" });

    resetAgentCallWindowsForTest();
    const broken = makeApp({ reviewError: new Error("Database unavailable") });
    const brokenRes = await postReview(broken.app, APPROVE_BODY);
    expect(brokenRes.status).toBe(503);
    expect(brokenRes.body).toEqual({ error: UNAVAILABLE, code: "referrer_decision_unavailable"});
    expect(broken.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "failure", userId: 7, grantId: 1 }));
  });
});

describe("POST /api/agent/v1/requests/:requestId/one-click-review (D-443 (2), D-750000)", () => {
  it("accepts with the strict approve answer, hides the service's internal fields and writes an outcome-only audit", async () => {
    const app = makeApp({ oneClickResult: APPROVED_RESULT });
    const res = await postOneClick(app.app, APPROVE_BODY).query({ userId: 8 });
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ status: "approved", vouchBasis: "known_work", replayed: false });
    expect(JSON.stringify(res.body)).not.toMatch(/acme\.com|jobSeekerId|companyDomain|revision/i);
    expect(app.access).toHaveBeenCalledExactlyOnceWith(7);
    expect(app.isBlocked).toHaveBeenCalledExactlyOnceWith(7, REQUEST_ID);
    expect(app.oneClickReview).toHaveBeenCalledExactlyOnceWith(7, {
      requestId: REQUEST_ID, decision: "approved", declineReason: undefined, passReason: null, vouchBasis: "known_work",
    });
    expect(app.events.filter(item => item.action === ACTION)).toEqual([{
      userId: 7, grantId: 1, agentName: "referrer-decision-bot", action: ACTION, outcome: "success",
    }]);
  });

  it("declines with the strict pass or rules-decline answer and passes the reason, pass reason and rule index through", async () => {
    const passed = makeApp({ oneClickResult: PASSED_RESULT });
    const passedRes = await postOneClick(passed.app, { decision: "declined", declineReason: "timing", passReason: "at_capacity" });
    expect(passedRes.status).toBe(200);
    expect(passedRes.body).toEqual({ status: "passed", declineReason: "timing" });
    expect(JSON.stringify(passedRes.body)).not.toMatch(/acme\.com|jobSeekerId|reopened|revision/i);
    expect(passed.oneClickReview).toHaveBeenCalledExactlyOnceWith(7, {
      requestId: REQUEST_ID, decision: "declined", declineReason: "timing", passReason: "at_capacity",
    });

    resetAgentCallWindowsForTest();
    const rules = makeApp({ oneClickResult: RULES_DECLINED_RESULT });
    const rulesRes = await postOneClick(rules.app, { decision: "declined", declineReason: "role_not_a_fit", declineRuleIndex: 0 });
    expect(rulesRes.status).toBe(200);
    expect(rulesRes.body).toEqual({
      status: "declined", declineReason: "role_not_a_fit", declineMessage: "Didn't follow: Meet every must-have in the job post.",
    });
    expect(rules.oneClickReview).toHaveBeenCalledExactlyOnceWith(7, {
      requestId: REQUEST_ID, decision: "declined", declineReason: "role_not_a_fit", passReason: null, declineRuleIndex: 0,
    });
    expect(JSON.stringify(rules.events)).not.toMatch(/Didn't follow|role_not_a_fit|acme\.com|55/i);
  });

  it("refuses a decline without a valid decline reason or pass reason, and a bare approve, with 400", async () => {
    for (const body of [
      { decision: "declined" },
      { decision: "declined", declineReason: "free text" },
      { decision: "declined", declineReason: "timing", passReason: "Jane Doe" },
      { decision: "approved" },
      { decision: "approved", ethicsConfirmed: true },
      { decision: "approved", ethicsConfirmed: true, vouchBasis: "other" },
      { decision: "maybe" },
      { decision: "declined", declineReason: "timing", extra: 1 },
    ]) {
      resetAgentCallWindowsForTest();
      const app = makeApp();
      const res = await postOneClick(app.app, body);
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: INVALID, code: "referrer_decision_invalid"});
      expect(app.access).not.toHaveBeenCalled();
      expect(app.oneClickReview).not.toHaveBeenCalled();
    }
  });

  it("answers the neutral 404 for a malformed or zero request id and when the pair is blocked", async () => {
    for (const raw of ["0", "abc", "9999999999999"]) {
      resetAgentCallWindowsForTest();
      const app = makeApp();
      const res = await postOneClick(app.app, DECLINE_BODY, raw);
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ error: NOT_AVAILABLE, code: "referrer_decision_not_available"});
      expect(app.oneClickReview).not.toHaveBeenCalled();
    }
    resetAgentCallWindowsForTest();
    const blocked = makeApp({ blocked: [REQUEST_ID] });
    const blockedRes = await postOneClick(blocked.app, DECLINE_BODY);
    expect(blockedRes.status).toBe(404);
    expect(blockedRes.body).toEqual({ error: BLOCKED, code: "referrer_decision_blocked"});
    expect(blocked.oneClickReview).not.toHaveBeenCalled();
  });

  it("replays an identical retry, answers 409 typed on a conflict and 503 on an unexpected failure", async () => {
    const replay = makeApp({ oneClickResult: { ...APPROVED_RESULT, replayed: true } });
    const replayRes = await postOneClick(replay.app, APPROVE_BODY);
    expect(replayRes.status).toBe(200);
    expect(replayRes.body).toEqual({ status: "approved", vouchBasis: "known_work", replayed: true });
    expect(replay.oneClickReview).toHaveBeenCalledTimes(1);

    resetAgentCallWindowsForTest();
    const conflict = makeApp({ oneClickError: new ReferralTransitionConflict("This referral request is no longer available", { status: "passed", revision: 2 }) });
    const conflictRes = await postOneClick(conflict.app, DECLINE_BODY);
    expect(conflictRes.status).toBe(409);
    expect(conflictRes.headers["cache-control"]).toBe("private, no-store");
    expect(conflictRes.body).toEqual({ error: "This referral request is no longer available", currentState: { status: "passed", revision: 2 } });
    expect(conflict.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "denied", userId: 7, grantId: 1 }));

    resetAgentCallWindowsForTest();
    const stale = makeApp({ oneClickError: new Error("Verify your work email to continue with this referral request") });
    const staleRes = await postOneClick(stale.app, DECLINE_BODY);
    expect(staleRes.status).toBe(409);
    expect(staleRes.body).toEqual({ error: "Verify your work email to continue with this referral request" });

    resetAgentCallWindowsForTest();
    const broken = makeApp({ oneClickError: new Error("Database unavailable") });
    const brokenRes = await postOneClick(broken.app, DECLINE_BODY);
    expect(brokenRes.status).toBe(503);
    expect(brokenRes.body).toEqual({ error: UNAVAILABLE, code: "referrer_decision_unavailable"});
  });

  it("adds no other write route: claim is the separate AGENT-ACT-referrer-claim route (D-940000); the GET forms answer 404 without calling the service", async () => {
    const app = makeApp();
    // AGENT-ACT-referrer-claim (D-940000): the claim route exists on the grant surface; this fixture wires no
    // referrerClaim dep, so it answers 503 typed and never reaches the decision services.
    expect((await auth(request(app.app).post("/api/agent/v1/requests/9/claim")).send({})).status).toBe(503);
    expect((await auth(request(app.app).get(REVIEW_URL))).status).toBe(404);
    expect((await auth(request(app.app).get(ONE_CLICK_URL))).status).toBe(404);
    expect(app.review).not.toHaveBeenCalled();
    expect(app.oneClickReview).not.toHaveBeenCalled();
  });
});

describe("agent referrer decision auth refusals (D-443 (2), D-750000)", () => {
  it("refuses a missing or invalid key, a revoked or expired grant and a paused seeker as the other routes do", async () => {
    for (const send of [
      (app: express.Express) => postReview(app, APPROVE_BODY),
      (app: express.Express) => postOneClick(app, DECLINE_BODY),
    ]) {
      resetAgentCallWindowsForTest();
      const missing = makeApp({ grant: undefined });
      expect((await send(missing.app)).status).toBe(401);
      expect(missing.access).not.toHaveBeenCalled();

      resetAgentCallWindowsForTest();
      const bad = makeApp();
      expect((await request(bad.app).post(REVIEW_URL).set("Authorization", "Bearer nope").send(APPROVE_BODY)).status).toBe(401);
      expect(bad.access).not.toHaveBeenCalled();

      resetAgentCallWindowsForTest();
      const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
      expect((await send(revoked.app)).status).toBe(401);
      expect(revoked.access).not.toHaveBeenCalled();

      resetAgentCallWindowsForTest();
      const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) });
      expect((await send(expired.app)).status).toBe(401);
      expect(expired.access).not.toHaveBeenCalled();

      resetAgentCallWindowsForTest();
      const paused = makeApp({ paused: true });
      expect((await send(paused.app)).status).toBe(403);
      expect(paused.access).not.toHaveBeenCalled();
    }
  });

  it("answers 429 with the plain rate sentence once the grant's hourly call cap is spent", async () => {
    const app = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) expect((await postReview(app.app, APPROVE_BODY)).status).toBe(200);
    const over = await postReview(app.app, APPROVE_BODY);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
  });

  it("answers 429 past the routes' 30/minute limiter with Retry-After", async () => {
    const app = makeApp();
    let nextId = 100;
    app.findGrantByKeyHash.mockImplementation(async () => grantFor({ id: nextId++, userId: 7 }));
    for (let i = 0; i < 30; i += 1) expect((await postReview(app.app, APPROVE_BODY)).status).toBe(200);
    const over = await postReview(app.app, APPROVE_BODY);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
    expect(over.headers["retry-after"]).toBeDefined();
  });
});

describe("the person's review routes stay session-only and unchanged (D-443 (2), D-750000)", () => {
  it("answers an agent Bearer 401 on the person routes while the grant routes act for the grant owner", async () => {
    const activity: Array<Record<string, unknown>> = [];
    const access = vi.fn(async () => ({ workEmailDomain: "acme.com" }));
    const isBlocked = vi.fn(async () => false);
    const personReview = vi.fn(async () => ({ ...APPROVED_RESULT }));
    const personOneClick = vi.fn(async () => ({ ...APPROVED_RESULT }));
    const agentReview = vi.fn(async () => ({ ...APPROVED_RESULT }));
    const agentOneClick = vi.fn(async () => ({ ...APPROVED_RESULT }));
    const events: Event[] = [];
    const store = {
      findGrantByKeyHash: vi.fn(async () => grantFor()),
      touchLastUsed: async () => undefined,
      isPaused: async () => false,
      recordEvent: async (input: Event) => { events.push(input); },
    } as unknown as SeekerAgentRouteDeps["store"];
    const app = express();
    app.use(express.json());
    registerPrivateReferralRoutes(app, {
      resolveIdentity: async req => (req.header("x-session") === "referrer" ? { account: { id: 7 } } : undefined) as never,
      dataUrlToBuffer: () => Buffer.from("x"), sanitizeDocumentName: value => value,
      storagePut: async () => ({ key: "k" }), storageGetSignedUrl: async () => "https://signed.example/x",
      createReferralAttachment: async () => ({}) as never, getAccessibleReferralAttachment: async () => undefined,
      saveVerifiedWorkEmail: async () => ({ workEmailDomain: "acme.com" }), createCompanyReferralRequest: async () => ({ requestId: 1, companyDomain: "acme.com", notifiedEmployees: 0 }),
      listCompanyReferralInbox: async () => [], claimCompanyReferralRequest: async () => ({ requestId: 1, claimed: true }), getClaimedCompanyReferralDetail: async () => undefined,
      listPublicCompanyOpportunities: async () => [], publishCompanyOpportunity: async () => ({ id: 1 }),
      getBlockedReferralRequestIds: async () => new Set<number>(),
      recordActivity: async input => { activity.push(input as Record<string, unknown>); },
      reviewReferralRequest: personReview as never,
      oneClickReviewReferralRequest: personOneClick as never,
    });
    registerSeekerAgentRoutes(app, {
      enabled: () => true,
      allowedUser: () => true,
      resolveIdentity: async () => ({ account: { id: 7 } }),
      store,
      listCompanies: async () => [],
      prices: async () => ({}) as never,
      quoteCost: () => ({ level: 1, cost: 1 }),
      getCompanyDirectoryEntry: async () => undefined,
      listResumes: async () => [],
      listRequests: async () => [],
      notifySendRequest: async () => undefined,
      now: () => NOW.getTime(),
      referrerDecision: {
        access: access as unknown as NonNullable<SeekerAgentRouteDeps["referrerDecision"]>["access"],
        isBlocked: isBlocked as unknown as NonNullable<SeekerAgentRouteDeps["referrerDecision"]>["isBlocked"],
        review: agentReview as unknown as NonNullable<SeekerAgentRouteDeps["referrerDecision"]>["review"],
        oneClickReview: agentOneClick as unknown as NonNullable<SeekerAgentRouteDeps["referrerDecision"]>["oneClickReview"],
      },
    });

    const personReviewWithAgentKey = await auth(request(app).post(PERSON_REVIEW_URL)).send(APPROVE_BODY);
    expect(personReviewWithAgentKey.status).toBe(401);
    expect(personReviewWithAgentKey.body).toEqual({ error: "Sign in to review a private request" });
    const personOneClickWithAgentKey = await auth(request(app).post(PERSON_ONE_CLICK_URL)).send(APPROVE_BODY);
    expect(personOneClickWithAgentKey.status).toBe(401);
    expect(personOneClickWithAgentKey.body).toEqual({ error: "Sign in with your verified company email to review this private request" });
    expect(personReview).not.toHaveBeenCalled();
    expect(personOneClick).not.toHaveBeenCalled();

    const personReviewWithSession = await request(app).post(PERSON_REVIEW_URL).set("x-session", "referrer").send(APPROVE_BODY);
    expect(personReviewWithSession.status).toBe(200);
    expect(personReview).toHaveBeenCalledWith(7, { requestId: REQUEST_ID, decision: "approved", message: undefined, vouchBasis: "known_work" });
    const personOneClickWithSession = await request(app).post(PERSON_ONE_CLICK_URL).set("x-session", "referrer").send(APPROVE_BODY);
    expect(personOneClickWithSession.status).toBe(200);
    expect(personOneClickWithSession.body).toEqual({ status: "approved", vouchBasis: "known_work", replayed: false });

    const agentWithoutKey = await request(app).post(REVIEW_URL).set("x-session", "referrer").send(APPROVE_BODY);
    expect(agentWithoutKey.status).toBe(401);
    const agentWithKey = await postReview(app, APPROVE_BODY);
    expect(agentWithKey.status).toBe(200);
    expect(agentWithKey.headers["cache-control"]).toBe("private, no-store");
    expect(agentWithKey.body).toEqual({ status: "approved", vouchBasis: "known_work", replayed: false });
    expect(access).toHaveBeenCalledWith(7);
    expect(isBlocked).toHaveBeenCalledWith(7, REQUEST_ID);
    expect(agentReview).toHaveBeenCalledWith(7, expect.objectContaining({ requestId: REQUEST_ID, decision: "approved", vouchBasis: "known_work" }));
    expect(events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "success", userId: 7, grantId: 1 }));
    expect(JSON.stringify(events)).not.toMatch(/known_work|acme\.com|55/i);
    expect(activity).toContainEqual(expect.objectContaining({ actorUserId: 7, action: "company_referral.approved", outcome: "success" }));
  });
});
