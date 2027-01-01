// JOIN-coverage-notice: a verified employee joining a company tells the seekers whose open request waits there, and
// nobody else. The copy states the join and stops (see shared/joinCoverageNotice.ts); these tests pin who hears it and
// that both legs behave like the claim handler's.
import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { seekersWithOpenRequests } from "../shared/joinCoverageNotice";
import { registerPrivateReferralRoutes, type PrivateReferralRouteDeps } from "./privateReferralRoutes";

// The switch ships off; these cases pin the on state without touching the constant's default.
vi.mock("../shared/joinCoverageNotice", async importOriginal => ({
  ...await importOriginal<typeof import("../shared/joinCoverageNotice")>(),
  JOIN_COVERAGE_NOTICE_ENABLED: true,
}));

function setup(seekers: Array<{ userId: number; email: string | null }>) {
  const app = express();
  app.use(express.json());
  const createNotification = vi.fn(async () => ({}));
  const sendEmail = vi.fn(async () => ({}));
  const getUserEmailById = vi.fn(async (userId: number) => seekers.find(seeker => seeker.userId === userId)?.email ?? null);
  const findSeekers = vi.fn(async (_companyDomain: string, _excludeUserId?: number) => seekers);
  registerPrivateReferralRoutes(app, {
    getBlockedReferralRequestIds: async () => new Set<number>(),
    resolveIdentity: async req => req.header("x-test-user") ? { account: { id: Number(req.header("x-test-user")), openId: "workos-test" } } : undefined,
    completeWorkEmailOtpEnrollment: async ({ email }: { email: string }) => ({ workEmailDomain: email.split("@")[1] ?? "", reward: { rewarded: false }, replayed: false }),
    saveVerifiedWorkEmail: async (_userId: number, email: string) => ({ workEmailDomain: email.split("@")[1] ?? "" }),
    notifySeekerAlertsForCompany: async () => ({ notified: 0 }),
    recordActivity: async () => {},
    createNotification,
    sendEmail,
    getUserEmailById,
    seekersWithOpenRequestsAtCompany: findSeekers,
  } as unknown as PrivateReferralRouteDeps);
  return { app, createNotification, sendEmail, findSeekers };
}

const post = (app: express.Express) => request(app).post("/api/company-referrals/verify-work-email").set("x-test-user", "7").send({ email: "employee@beta.com", receipt: "receipt-7" });

describe("join-time notice", () => {
  it("tells each seeker waiting at the company once, in-app, and emails only the ones with an address", async () => {
    const { app, createNotification, sendEmail } = setup([{ userId: 41, email: "one@example.com" }, { userId: 42, email: null }]);
    expect((await post(app)).status).toBe(200);
    expect(createNotification).toHaveBeenCalledTimes(2);
    expect(createNotification.mock.calls.map(call => (call as unknown as [number, string, string])[0])).toEqual([41, 42]);
    expect(sendEmail).toHaveBeenCalledTimes(1);
    const [who, category, title, body] = createNotification.mock.calls[0] as unknown as [number, string, string, string];
    expect(who).toBe(41);
    expect(category).toBe("status");
    expect(title).toBe("A verified employee just joined beta.com");
    expect(body).toBe("Your referral request at beta.com is waiting for them. Nothing has been claimed yet.");
  });

  it("says nothing when nobody is waiting at that company", async () => {
    const { app, createNotification, sendEmail } = setup([]);
    expect((await post(app)).status).toBe(200);
    expect(createNotification).not.toHaveBeenCalled();
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("asks for the seekers at the joining employee's company, excluding the employee", async () => {
    const { app, findSeekers } = setup([]);
    await post(app);
    expect(findSeekers).toHaveBeenCalledWith("beta.com", 7);
  });
});

describe("seekersWithOpenRequests", () => {
  const domains = ["beta.com"];
  const row = (userId: number, extra: Record<string, unknown> = {}) => ({ userId, email: `u${userId}@example.com`, status: "pending", companyDomain: "beta.com", ...extra });

  it("counts an open request and skips a closed one", () => {
    expect(seekersWithOpenRequests([row(41), row(42, { status: "approved" }), row(43, { status: "rejected" })], { domains })).toEqual([{ userId: 41, email: "u41@example.com" }]);
  });

  it("skips a request at another company", () => {
    expect(seekersWithOpenRequests([row(41, { companyDomain: "gamma.com" })], { domains })).toEqual([]);
  });

  it("lists one person once however many requests they have there", () => {
    expect(seekersWithOpenRequests([row(41), row(41), row(41, { email: null })], { domains })).toEqual([{ userId: 41, email: "u41@example.com" }]);
  });

  it("never tells the employee who just joined about their own company", () => {
    expect(seekersWithOpenRequests([row(7), row(41)], { domains, excludeUserId: 7 })).toEqual([{ userId: 41, email: "u41@example.com" }]);
  });

  it("keeps a seeker whose address we do not have, so the in-app notice still lands", () => {
    expect(seekersWithOpenRequests([row(41, { email: null })], { domains })).toEqual([{ userId: 41, email: null }]);
  });
});
