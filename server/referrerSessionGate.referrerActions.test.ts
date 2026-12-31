// REFER-gate-missing-routes (D-100000000000000, red first): six referrer actions answered a personal-login
// session with no fresh work-email proof - the accepted referral's step-back and Referred-deadline extension,
// the private conversation read and send, pausing the public link and editing a post's seeker rules. D-057 and
// D-245: a personal-login session may show existing records, but every referrer action needs a fresh work-email
// code in that same session. The harness is the real gate in front of the real router, as in
// referrerSessionGate.requestId.test.ts; only the database functions are stubs.
import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { installReferrerSessionGate, type GateIdentity, type ReferrerSessionGateDeps } from "./referrerSessionGate";
import { createMemoryStepUpStore } from "./referrerStepUp";
import { registerPrivateReferralRoutes, type PrivateReferralRouteDeps } from "./privateReferralRoutes";

const codeRequired = { error: "Confirm your work email with a code to continue.", code: "work_email_code_required" };
const REFERRER_ID = 1;
const SEEKER_ID = 2;
/** The ask whose referrer is REFERRER_ID and whose seeker is SEEKER_ID. */
const OWN_REQUEST = 701;
/** An ask REFERRER_ID is not the referrer of (another referrer's, or still unclaimed). */
const OTHER_REQUEST = 702;

type Session = "plain" | "code";

/** A plain session is a personal login (no `amr`, no step-up proof); a code session signed in with the work-email code. */
function identityFor(userId: number, session: Session): GateIdentity {
  return session === "code"
    ? { account: { id: userId, openId: `workemail_ref${userId}@acme.com` }, sessionKey: `app:session-${userId}`, sessionAmr: "work_email_otp" }
    : { account: { id: userId, openId: `user_${userId}` }, sessionKey: `workos:session_S${userId}` };
}

function harness(options: { userId?: number; session?: Session; readEmployment?: ReferrerSessionGateDeps["readEmployment"] } = {}) {
  const identity = identityFor(options.userId ?? REFERRER_ID, options.session ?? "plain");
  const resolveIdentity = async () => identity;
  const actions = {
    stepBackFromReferral: vi.fn(async () => ({ lapsed: true, reason: "stepped_back" })),
    extendReferredDeadlineTx: vi.fn(async () => ({ extended: true, replayed: false })),
    listReferralConversation: vi.fn(async () => [] as Array<{ id: number; body: string; createdAt: Date; senderRole: "seeker" | "referrer" }>),
    sendReferralConversationMessage: vi.fn(async (_userId: number, _requestId: number, body: string) => ({ id: 5, body })),
    deactivateReferrerFastTrackLink: vi.fn(async () => ({ deactivated: true })),
    updatePosterOpportunityAskRules: vi.fn(async () => ({ status: "updated" as const, rules: [], rulesVersion: null })),
    setReferrerScreenName: vi.fn(async () => ({ screenName: "Sam" })),
    resumeReferrerFastTrackLink: vi.fn(async () => ({ resumed: true })),
  };
  // Any other dependency a handler reaches is a spy too, so "nothing ran" covers every database function.
  const others = new Map<string, ReturnType<typeof vi.fn>>();
  const target: Record<string, unknown> = {
    resolveIdentity,
    referredDeadlineEnabled: true,
    getBlockedReferralRequestIds: async () => new Set<number>(),
    getVerifiedWorkEmailAccess: async () => ({ workEmailDomain: "acme.com" }),
    countRecentMessagesBySender: async () => 0,
    ...actions,
  };
  const deps = new Proxy(target, {
    get: (store, key: string) => {
      if (key in store) return store[key];
      if (key === "then") return undefined;
      let fn = others.get(key);
      if (!fn) { fn = vi.fn(async () => undefined); others.set(key, fn); }
      return fn;
    },
  });
  const isReferrerOfRequest = vi.fn(async (userId: number, requestId: number) => userId === REFERRER_ID && requestId === OWN_REQUEST);
  const gate: ReferrerSessionGateDeps = {
    store: createMemoryStepUpStore(),
    now: () => Date.now(),
    verifySessionCookie: async () => null,
    getAccountByOpenId: async () => ({ id: identity.account.id, suspended: false, sessionsValidAfter: new Date(0) }),
    getProfile: async () => ({ accountType: "referrer", workEmailDomain: "acme.com", workEmailVerifiedAt: new Date() }),
    isReferrerOfRequest,
    ...(options.readEmployment ? { readEmployment: options.readEmployment } : {}),
  };
  const app = express();
  app.use(express.json());
  installReferrerSessionGate(app, { resolveIdentity, gate });
  registerPrivateReferralRoutes(app, deps as unknown as PrivateReferralRouteDeps);
  const calledAnything = () => [...Object.values(actions), ...others.values()].some(fn => fn.mock.calls.length > 0);
  return { app, actions, isReferrerOfRequest, calledAnything };
}

type Action = keyof ReturnType<typeof harness>["actions"];
type RouteCase = { name: string; method: "get" | "post" | "put"; path: string; body?: Record<string, unknown>; action: Action; ok: number };

const SIX: readonly RouteCase[] = [
  { name: "step back from an accepted referral", method: "post", path: `/api/company-referrals/${OWN_REQUEST}/step-back`, action: "stepBackFromReferral", ok: 200 },
  { name: "extend the Referred deadline", method: "post", path: `/api/company-referrals/${OWN_REQUEST}/extend-referred-deadline`, action: "extendReferredDeadlineTx", ok: 200 },
  { name: "read the private conversation", method: "get", path: `/api/company-referrals/${OWN_REQUEST}/conversation`, action: "listReferralConversation", ok: 200 },
  { name: "send a private message", method: "post", path: `/api/company-referrals/${OWN_REQUEST}/conversation`, body: { body: "hi" }, action: "sendReferralConversationMessage", ok: 201 },
  { name: "pause the public link", method: "post", path: "/api/referrer-fast-track/me/deactivate", action: "deactivateReferrerFastTrackLink", ok: 200 },
  { name: "edit a post's seeker rules", method: "put", path: "/api/opportunities/91/rules", body: { rules: [] }, action: "updatePosterOpportunityAskRules", ok: 200 },
];

function send(app: express.Express, route: Pick<RouteCase, "method" | "path" | "body">) {
  const call = request(app)[route.method](route.path);
  return route.body ? call.send(route.body) : call;
}

describe("a personal-login session without fresh work-email proof is refused on every referrer action", () => {
  it.each(SIX)("$method $path ($name) answers 403 before any database function runs", async route => {
    const { app, calledAnything } = harness();
    const response = await send(app, route);
    expect(response.status).toBe(403);
    expect(response.body).toEqual(codeRequired);
    expect(calledAnything()).toBe(false);
  });

  it.each(SIX)("$method $path ($name) still works for a work-email-code session", async route => {
    const { app, actions } = harness({ session: "code" });
    const response = await send(app, route);
    expect(response.status).toBe(route.ok);
    expect(actions[route.action]).toHaveBeenCalledTimes(1);
  });

  it("an unreadable employment guard answers the retryable 503, never 'confirm your work email'", async () => {
    const { app, calledAnything } = harness({ readEmployment: async () => { throw new Error("guard down"); } });
    for (const route of SIX) {
      const response = await send(app, route);
      expect(response.status, route.path).toBe(503);
      expect(response.body?.code, route.path).not.toBe("work_email_code_required");
    }
    expect(calledAnything()).toBe(false);
  });
});

describe("the conversation stays the seeker's own: the gate applies only to the ask's referrer", () => {
  it("a seeker reads and writes their own accepted conversation without any work-email proof", async () => {
    const { app, actions, isReferrerOfRequest } = harness({ userId: SEEKER_ID });
    const read = await request(app).get(`/api/company-referrals/${OWN_REQUEST}/conversation`);
    expect(read.status).toBe(200);
    expect(actions.listReferralConversation).toHaveBeenCalledWith(SEEKER_ID, OWN_REQUEST);
    const sent = await request(app).post(`/api/company-referrals/${OWN_REQUEST}/conversation`).send({ body: "thank you" });
    expect(sent.status).toBe(201);
    expect(actions.sendReferralConversationMessage).toHaveBeenCalledWith(SEEKER_ID, OWN_REQUEST, "thank you");
    expect(isReferrerOfRequest).toHaveBeenCalledWith(SEEKER_ID, OWN_REQUEST);
  });

  it("refuses the referrer only on an ask they are the referrer of; any other ask keeps the route's own check", async () => {
    const { app, actions } = harness();
    expect((await request(app).get(`/api/company-referrals/${OWN_REQUEST}/conversation`)).body).toEqual(codeRequired);
    expect((await request(app).post(`/api/company-referrals/${OWN_REQUEST}/conversation`).send({ body: "hi" })).body).toEqual(codeRequired);
    expect(actions.listReferralConversation).not.toHaveBeenCalled();
    expect(actions.sendReferralConversationMessage).not.toHaveBeenCalled();
    // Not their ask (another referrer's, or unclaimed): the gate steps aside and the service answers as before.
    expect((await request(app).get(`/api/company-referrals/${OTHER_REQUEST}/conversation`)).status).toBe(200);
    expect(actions.listReferralConversation).toHaveBeenCalledWith(REFERRER_ID, OTHER_REQUEST);
    expect((await request(app).post(`/api/company-referrals/${OTHER_REQUEST}/conversation`).send({ body: "hi" })).status).toBe(201);
    expect(actions.sendReferralConversationMessage).toHaveBeenCalledWith(REFERRER_ID, OTHER_REQUEST, "hi");
  });
});

describe("pausing the link is gated like its siblings", () => {
  it("deactivate, resume and screen-name answer the same refusal to a plain session, and deactivate works with a code", async () => {
    const plain = harness();
    for (const route of [
      { method: "post", path: "/api/referrer-fast-track/me/deactivate" },
      { method: "post", path: "/api/referrer-fast-track/me/resume" },
      { method: "put", path: "/api/referrer-fast-track/me/screen-name", body: { screenName: "Sam" } },
    ] as const) {
      const response = await send(plain.app, route);
      expect(response.status, route.path).toBe(403);
      expect(response.body, route.path).toEqual(codeRequired);
    }
    expect(plain.calledAnything()).toBe(false);
    const code = harness({ session: "code" });
    const paused = await request(code.app).post("/api/referrer-fast-track/me/deactivate");
    expect(paused.status).toBe(200);
    expect(paused.body).toEqual({ deactivated: true });
    expect(code.actions.deactivateReferrerFastTrackLink).toHaveBeenCalledWith(REFERRER_ID);
  });
});
