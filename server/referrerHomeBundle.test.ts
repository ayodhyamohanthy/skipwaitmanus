import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { registerPrivateReferralRoutes, type PrivateReferralRouteDeps } from "./privateReferralRoutes";

function appFor(overrides: Record<string, unknown> = {}, blocked = new Set<number>()) {
  const app = express();
  app.use(express.json());
  const thankYous = vi.fn(async () => ({ thankYous: [{ id: 9, message: "You opened the door.", seekerName: "Kavya", roleTitle: "Data Analyst", createdAt: "2026-10-17T09:00:00.000Z" }], total: 2 }));
  registerPrivateReferralRoutes(app, {
    resolveIdentity: async req => req.header("x-test-user") ? { account: { id: 7, openId: "workos-test" } } : undefined,
    getVerifiedWorkEmailAccess: async () => ({ workEmailDomain: "acme.com" }),
    resolveCompanyIdentities: async () => new Map(),
    listCompanyReferralInbox: async () => [{ id: 1 }, { id: 2 }],
    listCompanyReferralInboxByState: async (_id: number, scope: string) => (scope === "new" ? [{ id: 1 }, { id: 2 }] : [{ id: 3 }]),
    getBlockedReferralRequestIds: async (_u: number, ids: number[]) => new Set(ids.filter(id => blocked.has(id))),
    getReferrerPreferences: async () => ({ paused: false }),
    getMyProfile: async () => ({ profile: { referralCapacity: 5 } }),
    getPrivateReferrerImpactSummary: async () => ({ reviewed: 1, approved: 1, introductions: 0, interviews: 0, offers: 0 }),
    listReferrerThankYous: thankYous,
    getReferrerHome: async () => ({ capacity: { total: 3, usedThisMonth: 28, left: 0 }, routing: { state: "at_capacity" }, waiting: 2, expiringSoon: 0 }),
    referrerSearchViewerAvailable: async () => true,
    recordActivity: async () => undefined,
    ...overrides,
  } as unknown as PrivateReferralRouteDeps);
  return { app, thankYous };
}

describe("GET /api/referrer/home-bundle", () => {
  it("requires sign-in", async () => {
    expect((await request(appFor().app).get("/api/referrer/home-bundle")).status).toBe(401);
  });

  it("returns every section for a verified referrer in one call", async () => {
    const { app } = appFor();
    const res = await request(app).get("/api/referrer/home-bundle").set("x-test-user", "u");
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toContain("no-store");
    expect(res.body.access.verifiedCompanyAccess).toBe(true);
    expect(res.body.inboxNew.requests.map((r: { id: number }) => r.id)).toEqual([1, 2]);
    expect(res.body.inboxCompleted.requests.map((r: { id: number }) => r.id)).toEqual([3]);
    expect(res.body.preferences).toEqual({ paused: false });
    expect(res.body.profile.profile.referralCapacity).toBe(5);
    expect(res.body.impact.reviewed).toBe(1);
    expect(res.body.thankYous).toMatchObject({ total: 2, thankYous: [{ id: 9, seekerName: "Kavya" }] });
    expect(res.body.failed).toEqual([]);
  });

  it("gives an unverified account no inbox, impact, profile or preference data and never queries them", async () => {
    const inbox = vi.fn(async () => [{ id: 1 }]);
    const impact = vi.fn(async () => ({ reviewed: 9 }));
    const { app, thankYous } = appFor({ getVerifiedWorkEmailAccess: async () => null, listCompanyReferralInboxByState: inbox, getPrivateReferrerImpactSummary: impact });
    const res = await request(app).get("/api/referrer/home-bundle").set("x-test-user", "u");
    expect(res.status).toBe(200);
    expect(res.body.access.verifiedCompanyAccess).toBe(false);
    expect(res.body.inboxNew).toBeNull();
    expect(res.body.inboxCompleted).toBeNull();
    expect(res.body.impact).toBeNull();
    expect(res.body.profile).toBeNull();
    expect(res.body.preferences).toBeNull();
    // A seeker's note about a hire is not for an account whose work email is not verified.
    expect(res.body.thankYous).toBeNull();
    expect(inbox).not.toHaveBeenCalled();
    expect(impact).not.toHaveBeenCalled();
    expect(thankYous).not.toHaveBeenCalled();
  });

  it("with ?parts=inbox reads only the access verdict and both inbox lists (#2077: the inbox loads its referring side in one call)", async () => {
    const preferences = vi.fn(async () => ({ paused: false }));
    const profile = vi.fn(async () => ({ profile: { referralCapacity: 5 } }));
    const impact = vi.fn(async () => ({ reviewed: 1 }));
    const { app, thankYous } = appFor({ getReferrerPreferences: preferences, getMyProfile: profile, getPrivateReferrerImpactSummary: impact });
    const res = await request(app).get("/api/referrer/home-bundle?parts=inbox").set("x-test-user", "u");
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toContain("no-store");
    expect(res.body.access.verifiedCompanyAccess).toBe(true);
    expect(res.body.inboxNew.requests.map((r: { id: number }) => r.id)).toEqual([1, 2]);
    expect(res.body.inboxCompleted.requests.map((r: { id: number }) => r.id)).toEqual([3]);
    expect([res.body.preferences, res.body.profile, res.body.impact, res.body.thankYous]).toEqual([null, null, null, null]);
    expect(res.body.failed).toEqual([]);
    for (const read of [preferences, profile, impact, thankYous]) expect(read).not.toHaveBeenCalled();
  });

  it("with ?parts=inbox gives an unverified account its verdict only and never reads an inbox", async () => {
    const inbox = vi.fn(async () => [{ id: 1 }]);
    const { app } = appFor({ getVerifiedWorkEmailAccess: async () => null, listCompanyReferralInboxByState: inbox });
    const res = await request(app).get("/api/referrer/home-bundle?parts=inbox").set("x-test-user", "u");
    expect(res.status).toBe(200);
    expect(res.body.access.verifiedCompanyAccess).toBe(false);
    expect([res.body.inboxNew, res.body.inboxCompleted]).toEqual([null, null]);
    expect(inbox).not.toHaveBeenCalled();
  });

  it("keeps blocked asks out of both inbox lists", async () => {
    const { app } = appFor({}, new Set([2, 3]));
    const res = await request(app).get("/api/referrer/home-bundle").set("x-test-user", "u");
    expect(res.body.inboxNew.requests.map((r: { id: number }) => r.id)).toEqual([1]);
    expect(res.body.inboxCompleted.requests).toEqual([]);
  });

  it("reports a failing section without hiding the others", async () => {
    const { app } = appFor({ getPrivateReferrerImpactSummary: async () => { throw new Error("boom"); } });
    const res = await request(app).get("/api/referrer/home-bundle").set("x-test-user", "u");
    expect(res.status).toBe(200);
    expect(res.body.impact).toBeNull();
    expect(res.body.failed).toEqual(["impact"]);
    expect(res.body.inboxNew.requests).toHaveLength(2);
  });
  // FIRSTVISIT-referrer-settings-truth (§2.27): the home shows the server's monthly capacity, so the one request the
  // page makes carries the same read model as GET /api/referrer/home.
  it("carries the monthly capacity read model for a verified referrer", async () => {
    const { app } = appFor();
    const res = await request(app).get("/api/referrer/home-bundle").set("x-test-user", "u");
    expect(res.status).toBe(200);
    expect(res.body.home).toEqual({ capacity: { total: 3, usedThisMonth: 28, left: 0 }, routing: { state: "at_capacity" }, waiting: 2, expiringSoon: 0 });
  });

  it("never reads the monthly capacity for an unverified account or for the inbox-only call", async () => {
    const home = vi.fn(async () => ({ capacity: { total: 3, usedThisMonth: 1, left: 2 }, routing: { state: "active" }, waiting: 0, expiringSoon: 0 }));
    const unverified = await request(appFor({ getVerifiedWorkEmailAccess: async () => null, getReferrerHome: home }).app).get("/api/referrer/home-bundle").set("x-test-user", "u");
    expect(unverified.body.home).toBeNull();
    const inboxOnly = await request(appFor({ getReferrerHome: home }).app).get("/api/referrer/home-bundle?parts=inbox").set("x-test-user", "u");
    expect(inboxOnly.body.home).toBeNull();
    expect(home).not.toHaveBeenCalled();
  });

  it("reports a failing capacity read without hiding the other sections", async () => {
    const { app } = appFor({ getReferrerHome: async () => { throw new Error("db down"); } });
    const res = await request(app).get("/api/referrer/home-bundle").set("x-test-user", "u");
    expect(res.status).toBe(200);
    expect(res.body.home).toBeNull();
    expect(res.body.failed).toEqual(["home"]);
    expect(res.body.inboxNew.requests).toHaveLength(2);
  });

  // BUG-3154: the one home request also says whether this verified referrer can use Open to referrals.
  it("carries the Open to referrals verdict for a verified referrer", async () => {
    const available = vi.fn(async () => true);
    const { app } = appFor({ openReferralsViewerAvailable: available });
    const res = await request(app).get("/api/referrer/home-bundle").set("x-test-user", "u");
    expect(res.status).toBe(200);
    expect(res.body.access.openReferralsAvailable).toBe(true);
    expect(available).toHaveBeenCalledWith("acme.com");
  });

  it("answers false for a referrer the card routes refuse and fails closed when the check throws", async () => {
    const denied = await request(appFor({ openReferralsViewerAvailable: async () => false }).app).get("/api/referrer/home-bundle").set("x-test-user", "u");
    expect(denied.status).toBe(200);
    expect(denied.body.access.openReferralsAvailable).toBe(false);
    const broken = await request(appFor({ openReferralsViewerAvailable: async () => { throw new Error("down"); } }).app).get("/api/referrer/home-bundle").set("x-test-user", "u");
    expect(broken.status).toBe(200);
    expect(broken.body.access.openReferralsAvailable).toBe(false);
    expect(broken.body.failed).toEqual([]);
  });

  it("does not ask for the Open to referrals verdict for an unverified account or the inbox-only call", async () => {
    const available = vi.fn(async () => true);
    const unverified = await request(appFor({ getVerifiedWorkEmailAccess: async () => null, openReferralsViewerAvailable: available }).app).get("/api/referrer/home-bundle").set("x-test-user", "u");
    expect(unverified.body.access.openReferralsAvailable).toBeUndefined();
    const inboxOnly = await request(appFor({ openReferralsViewerAvailable: available }).app).get("/api/referrer/home-bundle?parts=inbox").set("x-test-user", "u");
    expect(inboxOnly.body.access.openReferralsAvailable).toBeUndefined();
    expect(available).not.toHaveBeenCalled();
  });

  it("adds the Open to referrals verdict to the access answer only when the home fallback asks (BUG-3154)", async () => {
    const available = vi.fn(async () => true);
    const { app } = appFor({ openReferralsViewerAvailable: available });
    const asked = await request(app).get("/api/company-referrals/access?openReferrals=1").set("x-test-user", "u");
    expect(asked.body).toMatchObject({ verifiedCompanyAccess: true, workEmailDomain: "acme.com", openReferralsAvailable: true });
    const plain = await request(app).get("/api/company-referrals/access").set("x-test-user", "u");
    expect(plain.body).not.toHaveProperty("openReferralsAvailable");
    expect(available).toHaveBeenCalledTimes(1);
    const unverified = await request(appFor({ getVerifiedWorkEmailAccess: async () => null, openReferralsViewerAvailable: available }).app).get("/api/company-referrals/access?openReferrals=1").set("x-test-user", "u");
    expect(unverified.body).not.toHaveProperty("openReferralsAvailable");
    expect(available).toHaveBeenCalledTimes(1);
  });

  // BUG-3347 (live QA): the demo/sandbox referrer is verified but candidate search refuses it with 403; the home
  // must learn the viewer verdict in its one bundle call and never mount the entry or request aggregate.
  it("carries the candidate-search verdict and skips the check for unverified accounts and inbox-only reads (BUG-3347)", async () => {
    const available = vi.fn(async () => true);
    const res = await request(appFor({ referrerSearchViewerAvailable: available }).app).get("/api/referrer/home-bundle").set("x-test-user", "u");
    expect(res.status).toBe(200);
    expect(res.body.access.referrerSearchAvailable).toBe(true);
    expect(available).toHaveBeenCalledWith(7);
    available.mockClear();
    const unverified = await request(appFor({ getVerifiedWorkEmailAccess: async () => null, referrerSearchViewerAvailable: available }).app).get("/api/referrer/home-bundle").set("x-test-user", "u");
    expect(unverified.body.access.referrerSearchAvailable).toBeUndefined();
    const inboxOnly = await request(appFor({ referrerSearchViewerAvailable: available }).app).get("/api/referrer/home-bundle?parts=inbox").set("x-test-user", "u");
    expect(inboxOnly.body.access.referrerSearchAvailable).toBeUndefined();
    expect(available).not.toHaveBeenCalled();
  });

  it("answers false for a sandbox/operator referrer the search routes refuse and fails closed when the check throws", async () => {
    const denied = await request(appFor({ referrerSearchViewerAvailable: async () => false }).app).get("/api/referrer/home-bundle").set("x-test-user", "u");
    expect(denied.status).toBe(200);
    expect(denied.body.access.referrerSearchAvailable).toBe(false);
    const broken = await request(appFor({ referrerSearchViewerAvailable: async () => { throw new Error("down"); } }).app).get("/api/referrer/home-bundle").set("x-test-user", "u");
    expect(broken.status).toBe(200);
    expect(broken.body.access.referrerSearchAvailable).toBe(false);
    expect(broken.body.failed).toEqual([]);
  });

  it("adds the candidate-search verdict to the access fallback only when asked (BUG-3347)", async () => {
    const available = vi.fn(async () => true);
    const { app } = appFor({ referrerSearchViewerAvailable: available });
    const asked = await request(app).get("/api/company-referrals/access?referrerSearch=1").set("x-test-user", "u");
    expect(asked.body).toMatchObject({ verifiedCompanyAccess: true, workEmailDomain: "acme.com", referrerSearchAvailable: true });
    expect(available).toHaveBeenCalledWith(7);
    const plain = await request(app).get("/api/company-referrals/access").set("x-test-user", "u");
    expect(plain.body).not.toHaveProperty("referrerSearchAvailable");
    expect(available).toHaveBeenCalledTimes(1);
    const unverified = await request(appFor({ getVerifiedWorkEmailAccess: async () => null, referrerSearchViewerAvailable: available }).app).get("/api/company-referrals/access?referrerSearch=1").set("x-test-user", "u");
    expect(unverified.body).not.toHaveProperty("referrerSearchAvailable");
    expect(available).toHaveBeenCalledTimes(1);
  });
});

// REFERRER-home-waiting-truth: scope=new drops an ask the moment the referrer saves it, so the home counted 0 while
// /queue listed the same ask. The saved list now rides in the page's one request, the same way inboxNew does.
describe("GET /api/referrer/home-bundle saved asks", () => {
  it("carries the saved asks beside the new ones in the same call", async () => {
    const byState = vi.fn(async (_id: number, scope: string) => (scope === "new" ? [{ id: 1 }] : scope === "saved" ? [{ id: 5 }] : [{ id: 3 }]));
    const { app } = appFor({ listCompanyReferralInboxByState: byState });
    const res = await request(app).get("/api/referrer/home-bundle").set("x-test-user", "u");
    expect(res.status).toBe(200);
    expect(res.body.inboxNew.requests.map((r: { id: number }) => r.id)).toEqual([1]);
    expect(res.body.inboxSaved.requests.map((r: { id: number }) => r.id)).toEqual([5]);
    expect(res.body.inboxCompleted.requests.map((r: { id: number }) => r.id)).toEqual([3]);
    expect(byState.mock.calls.map(([, scope]) => scope).sort()).toEqual(["completed", "new", "saved"]);
  });

  it("gives an unverified account no saved list and never reads one", async () => {
    const inbox = vi.fn(async () => [{ id: 1 }]);
    const { app } = appFor({ getVerifiedWorkEmailAccess: async () => null, listCompanyReferralInboxByState: inbox });
    const res = await request(app).get("/api/referrer/home-bundle").set("x-test-user", "u");
    expect(res.body.inboxSaved).toBeNull();
    expect(inbox).not.toHaveBeenCalled();
  });
});
