// PERF-phone-budget-2500-next (BUG-5926, BUG-2089): the inbox reads its access verdict and its two employee
// lists in one ungated call, GET /api/company-referrals/access?inbox=1. A seeker's browser no longer asks the
// referrer-only inbox endpoint (403), and a verified referrer whose session passed the gate gets both lists
// beside the verdict in that same answer. Reads happen only when the gate says the session passed.
import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { registerPrivateReferralRoutes, type PrivateReferralRouteDeps } from "./privateReferralRoutes";
import { REFERRER_GATE_IDENTITY_LOCAL, REFERRER_SESSION_LOCAL } from "./referrerSessionGate";

function appFor(overrides: Record<string, unknown> = {}) {
  const app = express();
  app.use(express.json());
  // Stands in for installReferrerSessionGate's own verdict on this path.
  app.use((req, res, next) => {
    const verdict = req.header("x-gate");
    if (verdict === "pass") res.locals[REFERRER_SESSION_LOCAL] = true;
    if (req.header("x-gate-identity")) res.locals[REFERRER_GATE_IDENTITY_LOCAL] = { account: { id: 7, openId: "workos-test" } };
    if (verdict === "fail") res.locals[REFERRER_SESSION_LOCAL] = false;
    next();
  });
  const inbox = vi.fn(async (_userId: number, scope: string) => (scope === "new" ? [{ id: 1 }, { id: 2 }] : [{ id: 3 }]));
  registerPrivateReferralRoutes(app, {
    resolveIdentity: async req => req.header("x-test-user") ? { account: { id: 7, openId: "workos-test" } } : undefined,
    getVerifiedWorkEmailAccess: async () => ({ workEmailDomain: "acme.com" }),
    resolveCompanyIdentities: async () => new Map(),
    listCompanyReferralInboxByState: inbox,
    getBlockedReferralRequestIds: async () => new Set<number>(),
    recordActivity: async () => undefined,
    ...overrides,
  } as unknown as PrivateReferralRouteDeps);
  return { app, inbox };
}

describe("GET /api/company-referrals/access?inbox=1", () => {
  it("leaves the plain verdict unchanged: no list keys without inbox=1 and no inbox read", async () => {
    const { app, inbox } = appFor();
    const res = await request(app).get("/api/company-referrals/access").set("x-test-user", "u").set("x-gate", "pass");
    expect(res.status).toBe(200);
    expect(res.body.verifiedCompanyAccess).toBe(true);
    expect(res.body.codeRequired).toBe(false);
    expect("inboxNew" in res.body).toBe(false);
    expect("inboxCompleted" in res.body).toBe(false);
    expect(inbox).not.toHaveBeenCalled();
  });

  it("carries both employee inbox lists beside the verdict when the session gate passed as a verified referrer", async () => {
    const { app, inbox } = appFor();
    const res = await request(app).get("/api/company-referrals/access?inbox=1").set("x-test-user", "u").set("x-gate", "pass");
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toContain("no-store");
    expect(res.body.verifiedCompanyAccess).toBe(true);
    expect(res.body.codeRequired).toBe(false);
    expect(res.body.inboxNew.requests.map((row: { id: number }) => row.id)).toEqual([1, 2]);
    expect(res.body.inboxCompleted.requests.map((row: { id: number }) => row.id)).toEqual([3]);
    expect(inbox).toHaveBeenCalledTimes(2);
  });

  it("gives a verified referrer whose session needs the work-email code its verdict only and reads no list", async () => {
    const { app, inbox } = appFor();
    const res = await request(app).get("/api/company-referrals/access?inbox=1").set("x-test-user", "u").set("x-gate", "fail");
    expect(res.status).toBe(200);
    expect(res.body.verifiedCompanyAccess).toBe(true);
    expect(res.body.codeRequired).toBe(true);
    expect([res.body.inboxNew, res.body.inboxCompleted]).toEqual([null, null]);
    expect(inbox).not.toHaveBeenCalled();
  });

  it("gives an unverified account, a seeker's browser, its verdict only and never reads an inbox", async () => {
    const { app, inbox } = appFor({ getVerifiedWorkEmailAccess: async () => null });
    const res = await request(app).get("/api/company-referrals/access?inbox=1").set("x-test-user", "u").set("x-gate", "pass");
    expect(res.status).toBe(200);
    expect(res.body.verifiedCompanyAccess).toBe(false);
    expect([res.body.inboxNew, res.body.inboxCompleted]).toEqual([null, null]);
    expect(inbox).not.toHaveBeenCalled();
  });

  it("keeps the verdict when one list fails to read, leaving that list null for the gated reads", async () => {
    const inbox = vi.fn(async (_userId: number, scope: string) => {
      if (scope === "new") throw new Error("block check down");
      return [{ id: 3 }];
    });
    const { app } = appFor({ listCompanyReferralInboxByState: inbox });
    const res = await request(app).get("/api/company-referrals/access?inbox=1").set("x-test-user", "u").set("x-gate", "pass");
    expect(res.status).toBe(200);
    expect(res.body.verifiedCompanyAccess).toBe(true);
    expect(res.body.inboxNew).toBeNull();
    expect(res.body.inboxCompleted.requests.map((row: { id: number }) => row.id)).toEqual([3]);
  });

  it("still requires sign-in", async () => {
    const { app, inbox } = appFor();
    expect((await request(app).get("/api/company-referrals/access?inbox=1").set("x-gate", "pass")).status).toBe(401);
    expect(inbox).not.toHaveBeenCalled();
  });
});

// PERF-referral-access-2300: the gate already resolved the identity for this request. Resolving it again cost a second
// session and user read per access check - both named in Sentry - for an answer the gate was holding.
describe("GET /api/company-referrals/access identity", () => {
  it("uses the identity the session gate resolved instead of resolving it a second time", async () => {
    const resolveIdentity = vi.fn(async () => ({ account: { id: 7, openId: "workos-test" } }));
    const { app } = appFor({ resolveIdentity });
    const res = await request(app).get("/api/company-referrals/access").set("x-gate", "pass").set("x-gate-identity", "1");
    expect(res.status).toBe(200);
    expect(res.body.verifiedCompanyAccess).toBe(true);
    expect(resolveIdentity).not.toHaveBeenCalled();
  });

  it("still answers when no gate ran, resolving for itself", async () => {
    const resolveIdentity = vi.fn(async () => ({ account: { id: 7, openId: "workos-test" } }));
    const { app } = appFor({ resolveIdentity });
    const res = await request(app).get("/api/company-referrals/access").set("x-test-user", "u").set("x-gate", "pass");
    expect(res.status).toBe(200);
    // Two, not one: with no gate in front, the workflow recorder and the handler each resolve. Both are real reads, so
    // the number is asserted rather than hidden - it is the count that falls to zero when the gate has the answer.
    expect(resolveIdentity).toHaveBeenCalledTimes(2);
  });
});
