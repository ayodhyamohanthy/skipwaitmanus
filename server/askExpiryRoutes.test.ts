import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
// D-174-no-expiry-release: this suite pins the legacy ask clocks, so it forces the switch off; the
// no-expiry path is pinned in the *.noExpiry tests and e2e/reconfirm-money.e2e.ts (D-411).
vi.mock("../shared/askNoExpiry", async importOriginal => ({
  ...await importOriginal<typeof import("../shared/askNoExpiry")>(),
  ASK_NO_EXPIRY_ENABLED: false,
}));
import { registerPrivateReferralRoutes, type PrivateReferralRouteDeps } from "./privateReferralRoutes";

const seeker = { account: { id: 7, openId: "workos-seeker" } };

function setup(deps: Partial<PrivateReferralRouteDeps>) {
  const app = express();
  app.use(express.json());
  registerPrivateReferralRoutes(app, {
    resolveIdentity: async req => (req.header("x-test-user") ? seeker : undefined),
    recordActivity: async () => {},
    getBlockedReferralRequestIds: async () => new Set<number>(),
    ...deps,
  } as unknown as PrivateReferralRouteDeps);
  return app;
}

const staleRow = { id: 501, companyDomain: "acme.com", status: "pending", referrerId: null, createdAt: "2026-09-20T12:00:00.000Z", updatedAt: "2026-09-20T12:00:00.000Z" };
const freshRow = { id: 502, companyDomain: "acme.com", status: "pending", referrerId: null, createdAt: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString(), updatedAt: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString() };

describe("ask expiry routes", () => {
  it("attaches expiresAt per row and reports reconciled ids", async () => {
    const reconcileExpiredPendingReferrals = vi.fn(async () => ({ expiredRequestIds: [500] }));
    const app = setup({ listJobSeekerCompanyReferrals: async () => [staleRow, freshRow], reconcileExpiredPendingReferrals });
    const response = await request(app).get("/api/company-referrals/mine").set("x-test-user", "seeker");
    expect(response.status).toBe(200);
    expect(reconcileExpiredPendingReferrals).toHaveBeenCalledWith(7, expect.any(Number));
    expect(response.body.expiredRequestIds).toEqual([500]);
    const stale = response.body.requests.find((row: { id: number }) => row.id === 501);
    expect(stale.expiresAt).toBe(new Date(new Date("2026-09-20T12:00:00.000Z").getTime() + 7 * 24 * 60 * 60 * 1000).toISOString());
    const fresh = response.body.requests.find((row: { id: number }) => row.id === 502);
    expect(typeof fresh.expiresAt).toBe("string");
  });

  it("starts independent seeker reads together after expiry reconciliation", async () => {
    const reconcile = Promise.withResolvers<{ expiredRequestIds: number[] }>();
    const list = Promise.withResolvers<unknown[]>();
    const calls: string[] = [];
    const app = setup({
      reconcileExpiredPendingReferrals: async () => { calls.push("reconcile"); return reconcile.promise; },
      listJobSeekerCompanyReferrals: async () => { calls.push("list"); return list.promise; },
      getOpenAskSlots: async () => { calls.push("slots"); throw new Error("slot lookup unavailable"); },
      hasEverCreatedReferralRequest: async () => { calls.push("history"); throw new Error("history lookup unavailable"); },
      resolveCompanyIdentities: async () => new Map(),
      getBlockedReferralRequestIds: async (_userId, ids) => new Set(ids.filter(id => id === staleRow.id)),
    });
    const response = request(app).get("/api/company-referrals/mine").set("x-test-user", "seeker").then(result => result);
    try {
      await vi.waitFor(() => expect(calls).toEqual(["reconcile"]));
      reconcile.resolve({ expiredRequestIds: [500] });
      await vi.waitFor(() => expect([...calls].sort()).toEqual(["history", "list", "reconcile", "slots"]));
    } finally {
      reconcile.resolve({ expiredRequestIds: [500] });
      list.resolve([staleRow, freshRow]);
      await response;
    }
    const result = await response;
    expect(result.status).toBe(200);
    expect(result.body.requests.map((row: { id: number }) => row.id)).toEqual([freshRow.id]);
    expect(result.body.expiredRequestIds).toEqual([500]);
    expect(result.body.hasEverAsked).toBe(true);
    expect(result.body).not.toHaveProperty("slots");
  });

  // BUG-5711 (Refs #5711): the /requests primary action waits on this handler, so its independent reads must
  // start together instead of one round trip after another when the database answers slowly.
  it("starts the block check and company names together, and the invite and coverage-code reads together", async () => {
    const waitingRow = { ...freshRow, waitingForCoverage: true };
    const blocked = Promise.withResolvers<Set<number>>();
    const invites = Promise.withResolvers<Map<number, { state: "active"; createdAt: string; expiresAt: string }>>();
    const codes = Promise.withResolvers<Map<number, string>>();
    const calls: string[] = [];
    vi.stubEnv("BYOR_LINK_ENABLED", "true");
    try {
      const app = setup({
        listJobSeekerCompanyReferrals: async () => [waitingRow],
        reconcileExpiredPendingReferrals: async () => ({ expiredRequestIds: [] }),
        getOpenAskSlots: async () => ({ plan: "free" as const, planLabel: "Free", open: 0, cap: 3, full: false, nextPlan: null }),
        hasEverCreatedReferralRequest: async () => true,
        getBlockedReferralRequestIds: async () => { calls.push("blocked"); return blocked.promise; },
        resolveCompanyIdentities: async () => { calls.push("companies"); return new Map(); },
        listAskInvitesForRequests: async () => { calls.push("invites"); return invites.promise; },
        listCoverageInviteCodesForRequests: async () => { calls.push("codes"); return codes.promise; },
      });
      const response = request(app).get("/api/company-referrals/mine").set("x-test-user", "seeker").then(result => result);
      try {
        // The block check and the company directory lookup are independent; both start before either answers.
        await vi.waitFor(() => expect([...calls].sort()).toEqual(["blocked", "companies"]));
        blocked.resolve(new Set<number>());
        // The two optional projections are independent of each other; both start before either answers.
        await vi.waitFor(() => expect([...calls].sort()).toEqual(["blocked", "codes", "companies", "invites"]));
      } finally {
        blocked.resolve(new Set<number>());
        invites.resolve(new Map());
        codes.resolve(new Map());
      }
      const result = await response;
      expect(result.status).toBe(200);
      expect(result.body.requests[0]).not.toHaveProperty("askInvite");
      expect(result.body.requests[0]).not.toHaveProperty("coverageInviteCode");
    } finally { vi.unstubAllEnvs(); }
  });

  it("fails open when reconciliation throws: listing still succeeds", async () => {
    const app = setup({
      listJobSeekerCompanyReferrals: async () => [freshRow],
      reconcileExpiredPendingReferrals: async () => { throw new Error("db down"); },
    });
    const response = await request(app).get("/api/company-referrals/mine").set("x-test-user", "seeker");
    expect(response.status).toBe(200);
    expect(response.body.requests.length).toBe(1);
    expect(response.body.expiredRequestIds).toEqual([]);
  });

  it("works when no reconcile dep is registered", async () => {
    const app = setup({ listJobSeekerCompanyReferrals: async () => [freshRow] });
    const response = await request(app).get("/api/company-referrals/mine").set("x-test-user", "seeker");
    expect(response.status).toBe(200);
    expect(response.body.expiredRequestIds).toEqual([]);
  });

  it("maps an expired claim to 409 with the conflict state", async () => {
    const conflict = Object.assign(new Error("This referral request expired before it could be claimed"), { currentState: { status: "pending", revision: 3 }, name: "ReferralTransitionConflict" });
    const app = setup({ claimCompanyReferralRequest: async () => { throw conflict; } });
    const response = await request(app).post("/api/company-referrals/501/claim").set("x-test-user", "seeker");
    expect(response.status).toBe(409);
    expect(response.body.error).toMatch(/expired/);
    expect(response.body.currentState).toMatchObject({ status: "pending", revision: 3 });
  });
});
