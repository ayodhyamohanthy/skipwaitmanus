import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { canonicalPeople, companyCoverageRewards, jobs, personalReferralRewards, referralRequests, tokenTransactions, userBlocks, users } from "../drizzle/schema";
import { COLLEAGUE_INVITE_PATH, colleagueInviteResponseSchema, colleagueInviteUrl } from "../shared/colleagueInvite";
import { SANDBOX_SEEKER_EMAIL } from "../shared/sandboxRequests";
import { countColleagueWaitingRequests, registerColleagueInviteRoutes } from "./colleagueInviteRoutes";
import type { ColleagueInviteRouteDeps } from "./colleagueInviteRoutes";
import { createInMemoryDrizzle } from "./inMemoryDrizzle.testkit";
import type { Row } from "./inMemoryDrizzle.testkit";
import { createMemoryStepUpStore } from "./referrerStepUp";
import { captureServerError } from "./sentry";

vi.mock("./sentry", () => ({ captureServerError: vi.fn() }));
const user = (id: number, extra: Row = {}): Row => ({ id, canonicalPersonId: null, role: "user", suspended: false, email: null, ...extra });
const pending = (id: number, jobSeekerId: number, extra: Row = {}): Row => ({ id, jobId: 1, jobSeekerId, status: "pending", waitingForCoverage: true, referrerId: null, ...extra });
function fixture() {
  return createInMemoryDrizzle([
    [users, [user(7, { canonicalPersonId: 70 }), user(8), user(11), user(12), user(13), user(14), user(15, { suspended: true }), user(16, { canonicalPersonId: 160 }), user(17, { email: SANDBOX_SEEKER_EMAIL }), user(18, { canonicalPersonId: 70 }), user(19, { role: "admin" })]],
    [canonicalPeople, [{ id: 70, suspended: false }, { id: 160, suspended: true }]],
    [jobs, [{ id: 1, company: "lumen.example" }, { id: 2, company: "other.example" }]],
    [referralRequests, [pending(1, 11), pending(2, 12), pending(3, 11, { jobId: 2 }), pending(4, 11, { waitingForCoverage: false }), pending(5, 11, { referrerId: 8 }), pending(6, 11, { status: "withdrawn" }), pending(7, 7), pending(8, 13), pending(9, 14), pending(10, 15), pending(11, 16), pending(12, 17), pending(13, 18), pending(14, 19)]],
    [userBlocks, [{ id: 1, blockerUserId: 7, blockedUserId: 13 }, { id: 2, blockerUserId: 14, blockedUserId: 7 }]],
    [tokenTransactions, [{ id: 1, userId: 7, amount: 3 }]],
    [companyCoverageRewards, []], [personalReferralRewards, []],
  ]);
}
function appFor(overrides: Partial<ColleagueInviteRouteDeps> = {}, options: { useDefaultSwitch?: boolean } = {}) {
  const data = fixture();
  const resolveIdentity = vi.fn<ColleagueInviteRouteDeps["resolveIdentity"]>(async () => ({ account: { id: 7, openId: "employee-7" }, sessionAmr: "work_email_otp" }));
  const getAccess = vi.fn(async () => ({ workEmailDomain: "lumen.example" }));
  const loadCount = vi.fn(async (id: number, domain: string) => countColleagueWaitingRequests(id, domain, data.db));
  const gate = { store: createMemoryStepUpStore(), verifySessionCookie: async () => null, getAccountByOpenId: async () => undefined, getProfile: async () => undefined };
  const app = express();
  registerColleagueInviteRoutes(app, {
    resolveIdentity, getAccess, loadCount, gate,
    ...(options.useDefaultSwitch ? {} : { enabled: () => true }),
    ...overrides,
  });
  return { app, data, resolveIdentity, getAccess, loadCount };
}
afterEach(() => vi.clearAllMocks());

describe("colleague invite contract", () => {
  it("has only a verified domain and a nonnegative integer, never a private payload", () => {
    const value = { companyDomain: "lumen.example", waitingCount: 2 };
    expect(colleagueInviteResponseSchema.parse(value)).toEqual(value);
    for (const bad of [{ ...value, candidateName: "Private seeker" }, { ...value, waitingCount: -1 }, { ...value, waitingCount: 0.5 }, { ...value, companyDomain: "gmail.com" }]) {
      expect(colleagueInviteResponseSchema.safeParse(bad).success).toBe(false);
    }
    expect(colleagueInviteUrl(" LUMEN.EXAMPLE ")).toBe("https://skipwait.me/referrer?company=lumen.example");
    expect(() => colleagueInviteUrl("lumen.example&invite=reward")).toThrow();
  });
});

describe("GET colleague invite", () => {
  it("uses the production default-on switch and still writes no reward or ledger row", async () => {
    const { app, data, resolveIdentity, getAccess, loadCount } = appFor({}, { useDefaultSwitch: true });
    const before = [tokenTransactions, companyCoverageRewards, personalReferralRewards, referralRequests].map(table => data.rows(table));
    const response = await request(app).get(COLLEAGUE_INVITE_PATH).expect(200);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(response.body).toEqual({ companyDomain: "lumen.example", waitingCount: 2 });
    expect(resolveIdentity).toHaveBeenCalledTimes(1);
    expect(getAccess).toHaveBeenCalledTimes(1);
    expect(loadCount).toHaveBeenCalledTimes(1);
    expect([tokenTransactions, companyCoverageRewards, personalReferralRewards, referralRequests].map(table => data.rows(table))).toEqual(before);
  });
  it("rollback: stays dark when switched off, without resolving identity, company, session proof or count", async () => {
    const { app, resolveIdentity, getAccess, loadCount } = appFor({ enabled: () => false });
    const response = await request(app).get(COLLEAGUE_INVITE_PATH).expect(404);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(response.body).toEqual({ error: "Not found" });
    expect(resolveIdentity).not.toHaveBeenCalled();
    expect(getAccess).not.toHaveBeenCalled();
    expect(loadCount).not.toHaveBeenCalled();
  });
  it("does not expose a count to signed-out people or an unverified account", async () => {
    const signedOut = appFor({ resolveIdentity: async () => undefined });
    await request(signedOut.app).get(COLLEAGUE_INVITE_PATH).expect(401);
    expect(signedOut.loadCount).not.toHaveBeenCalled();
    const unverified = appFor({ getAccess: async () => undefined });
    await request(unverified.app).get(COLLEAGUE_INVITE_PATH).expect(403);
    expect(unverified.loadCount).not.toHaveBeenCalled();
  });
  it("requires the existing work-email session proof before reading private counts", async () => {
    const { app, loadCount } = appFor({ resolveIdentity: async () => ({ account: { id: 7, openId: "employee-7" } }) });
    const response = await request(app).get(COLLEAGUE_INVITE_PATH).expect(403);
    expect(response.body.code).toBe("work_email_code_required");
    expect(loadCount).not.toHaveBeenCalled();
  });
  it("refuses caller-selected companies and user ids before reading counts", async () => {
    const { app, loadCount } = appFor();
    await request(app).get(`${COLLEAGUE_INVITE_PATH}?companyDomain=other.example`).expect(400);
    await request(app).get(`${COLLEAGUE_INVITE_PATH}?userId=8`).expect(400);
    expect(loadCount).not.toHaveBeenCalled();
  });
  it("counts only real, unassigned waiting requests at the authenticated company and writes no reward", async () => {
    const { app, data } = appFor();
    const before = [tokenTransactions, companyCoverageRewards, personalReferralRewards, referralRequests].map(table => data.rows(table));
    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await request(app).get(COLLEAGUE_INVITE_PATH).expect(200);
      expect(response.body).toEqual({ companyDomain: "lumen.example", waitingCount: 2 });
      expect(response.headers["cache-control"]).toBe("private, no-store");
    }
    expect([tokenTransactions, companyCoverageRewards, personalReferralRewards, referralRequests].map(table => data.rows(table))).toEqual(before);
  });
  it("keeps a different authenticated employee's company isolated", async () => {
    const { app, data } = appFor({
      resolveIdentity: async () => ({ account: { id: 8, openId: "employee-8" }, sessionAmr: "work_email_otp" }),
      getAccess: async () => ({ workEmailDomain: "other.example" }),
    });
    const response = await request(app).get(COLLEAGUE_INVITE_PATH).expect(200);
    expect(response.body).toEqual({ companyDomain: "other.example", waitingCount: 1 });
    expect(await countColleagueWaitingRequests(7, "absent.example", data.db)).toBe(0);
  });
  it("fails closed if block enforcement cannot be read, never replacing failure with zero", async () => {
    const { app, data } = appFor();
    data.failReads(userBlocks);
    const response = await request(app).get(COLLEAGUE_INVITE_PATH).expect(503);
    expect(response.body).toEqual({ error: "We could not load the colleague invite. Try again." });
    expect(response.body).not.toHaveProperty("waitingCount");
    expect(captureServerError).toHaveBeenCalledWith(expect.any(Error), { area: "colleague_invite", reason: "load_failed" });
  });
  it("returns a fixed failure without exception or SQL metadata", async () => {
    const privateMessage = "SELECT private_resume WHERE email='private@example.invalid' token=secret";
    const { app } = appFor({ loadCount: async () => { throw new Error(privateMessage); } });
    const response = await request(app).get(COLLEAGUE_INVITE_PATH).expect(503);
    expect(response.text).not.toContain(privateMessage);
    const [error] = vi.mocked(captureServerError).mock.calls[0] ?? [];
    expect(error).toBeInstanceOf(Error);
    expect(error instanceof Error && error.message).toBe("Colleague invite unavailable");
  });
});
