import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { registerPrivateReferralRoutes, type PrivateReferralRouteDeps } from "./privateReferralRoutes";

const CREATED = "2026-12-22T12:00:00.000Z";

/**
 * REFER-coverage-invite-sender (D-1004): the caller's own waiting request carries its active
 * company-coverage invitation code on GET /api/company-referrals/mine; a covered, non-waiting or
 * other user's request never does, and the read mints nothing.
 */
describe("D-1004 company-coverage invite code on /api/company-referrals/mine", () => {
  it("attaches the caller's active code only to their waiting request and never mints or changes one", async () => {
    const app = express();
    app.use(express.json());
    const listedCodes: Array<{ userId: number; requestIds: number[] }> = [];
    const rows = [
      // The caller's waiting request: eligible for its own active code.
      { id: 201, companyDomain: "acme.com", title: "Designer", status: "pending", waitingForCoverage: true, referrerId: null, createdAt: new Date(CREATED), coverageVisibleAt: null, attachmentCount: 0 },
      // Covered: an employee already sees it, so no code.
      { id: 202, companyDomain: "acme.com", title: "Researcher", status: "pending", waitingForCoverage: false, referrerId: 44, createdAt: new Date(CREATED), coverageVisibleAt: new Date(CREATED), attachmentCount: 0 },
      // Not waiting: closed request, no code.
      { id: 203, companyDomain: "acme.com", title: "Engineer", status: "closed", waitingForCoverage: true, referrerId: null, createdAt: new Date(CREATED), coverageVisibleAt: null, attachmentCount: 0 },
      // Waiting but with no active invitation row (the lookup returns nothing): no code.
      { id: 204, companyDomain: "acme.com", title: "Analyst", status: "pending", waitingForCoverage: true, referrerId: null, createdAt: new Date(CREATED), coverageVisibleAt: null, attachmentCount: 0 },
    ];
    registerPrivateReferralRoutes(app, {
      resolveIdentity: async () => ({ account: { id: 7, openId: "test" } }),
      listJobSeekerCompanyReferrals: async () => rows,
      listCoverageInviteCodesForRequests: async (userId: number, requestIds: number[]) => {
        listedCodes.push({ userId, requestIds });
        // 999 is another user's request id: the route must never attach it to this caller's list.
        return new Map<number, string>([[201, "active-code-201"], [202, "covered-code-202"], [203, "closed-code-203"], [999, "other-user-code-999"]]);
      },
      getBlockedReferralRequestIds: async () => new Set<number>(),
      reconcileExpiredPendingReferrals: async () => ({ expiredRequestIds: [] }),
      hasEverCreatedReferralRequest: async () => true,
      resolveCompanyIdentities: async () => new Map(),
    } as unknown as PrivateReferralRouteDeps);

    const response = await request(app).get("/api/company-referrals/mine");
    expect(response.status).toBe(200);
    // Owner-scoped and only the eligible waiting ids are asked for; no other request id is looked up.
    expect(listedCodes).toEqual([{ userId: 7, requestIds: [201, 204] }]);
    const byId = new Map(response.body.requests.map((row: Record<string, unknown>) => [row.id, row]));
    expect(byId.get(201)).toMatchObject({ coverageInviteCode: "active-code-201" });
    expect(byId.get(202)).not.toHaveProperty("coverageInviteCode");
    expect(byId.get(203)).not.toHaveProperty("coverageInviteCode");
    expect(byId.get(204)).not.toHaveProperty("coverageInviteCode");
    expect(byId.has(999)).toBe(false);
    // The code never leaks into the other payload fields or the audit line.
    expect(JSON.stringify(response.body)).not.toMatch(/covered-code-202|closed-code-203|other-user-code-999/);
  });

  it("omits the field entirely when the lookup fails, so the list still loads", async () => {
    const app = express();
    app.use(express.json());
    registerPrivateReferralRoutes(app, {
      resolveIdentity: async () => ({ account: { id: 7, openId: "test" } }),
      listJobSeekerCompanyReferrals: async () => [
        { id: 301, companyDomain: "acme.com", title: "Designer", status: "pending", waitingForCoverage: true, referrerId: null, createdAt: new Date(CREATED), coverageVisibleAt: null, attachmentCount: 0 },
      ],
      listCoverageInviteCodesForRequests: async () => { throw new Error("lookup unavailable"); },
      getBlockedReferralRequestIds: async () => new Set<number>(),
      reconcileExpiredPendingReferrals: async () => ({ expiredRequestIds: [] }),
      hasEverCreatedReferralRequest: async () => true,
      resolveCompanyIdentities: async () => new Map(),
    } as unknown as PrivateReferralRouteDeps);

    const response = await request(app).get("/api/company-referrals/mine");
    expect(response.status).toBe(200);
    expect(response.body.requests[0]).not.toHaveProperty("coverageInviteCode");
  });
});
