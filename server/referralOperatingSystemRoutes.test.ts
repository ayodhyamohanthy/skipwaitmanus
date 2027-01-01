import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { registerPrivateReferralRoutes } from "./privateReferralRoutes";

describe("referral operating-system routes", () => {
  it("returns role-scoped homes, records only a claimed referrer decision, and protects aggregate admin health", async () => {
    const app = express(); app.use(express.json());
    const identities = new Map([
      ["seeker", { account: { id: 1, openId: "seeker", role: "user" as const } }],
      ["employee", { account: { id: 2, openId: "employee", role: "user" as const } }],
      ["member", { account: { id: 3, openId: "member", role: "user" as const } }],
      ["admin", { account: { id: 4, openId: "admin", role: "admin" as const } }],
    ]);
    const savedRequests: Array<{ requestId: number; saved: boolean }> = [];
    const activities: any[] = [];
    const reviews: Array<{ userId: number; requestId: number; decision: string; message?: string }> = [];
    let diagnosticFails = false;
    const listInboxByState = vi.fn(async (_userId: number, state: string) => [{ id: 18, companyDomain: "acme.com", status: state === "completed" ? "approved" : "pending", inboxState: state }]);
    registerPrivateReferralRoutes(app, {
      resolveIdentity: async req => identities.get(String(req.header("x-test-user"))),
      dataUrlToBuffer: () => Buffer.from("pdf"), sanitizeDocumentName: value => value, storagePut: async () => ({ key: "private/resume.pdf" }), storageGetSignedUrl: async () => "https://signed.example/resume.pdf",
      createReferralAttachment: async () => ({ id: 1, fileName: "resume.pdf", mimeType: "application/pdf", fileSize: 3 }), getAccessibleReferralAttachment: async () => undefined,
      saveVerifiedWorkEmail: async () => ({ workEmailDomain: "acme.com" }), createCompanyReferralRequest: async () => ({ requestId: 18, companyDomain: "acme.com", notifiedEmployees: 1 }),
      listCompanyReferralInbox: async () => [], listCompanyReferralInboxByState: listInboxByState, listJobSeekerCompanyReferrals: async userId => userId === 1 ? [{ id: 18, companyDomain: "acme.com", status: "pending", referrerId: null, attachmentCount: 1 }] : [],
      saveCompanyReferralRequest: async (_userId, requestId, saved) => { savedRequests.push({ requestId, saved }); return { requestId, saved }; }, claimCompanyReferralRequest: async requestId => ({ requestId, claimed: true }), getClaimedCompanyReferralDetail: async () => undefined,
      reviewReferralRequest: async (userId, input) => { reviews.push({ userId, requestId: input.requestId, decision: input.decision, message: input.message, ...(input.vouchBasis ? { vouchBasis: input.vouchBasis } : {}) }); return { status: input.decision }; },
      listPublicCompanyOpportunities: async () => [], publishCompanyOpportunity: async () => ({ id: 1 }),
      getDomainIntegrity: async () => { if (diagnosticFails) throw new Error("diagnostic failed"); return ({ affectedCount: 2, aggregates: { public_suffix_only: 1, malformed_ip_localhost: 1 }, affectedRows: [{ table: "jobs", rowId: "9", storedDomain: "co.uk", classification: "public_suffix_only" }], evidence: { affectedCount: 0, aggregates: {}, affectedRows: [] } }); },
      recordActivity: async input => { activities.push(input); },
      getBlockedReferralRequestIds: async () => new Set<number>(),
      getReferralFlowHealth: async () => ({ funnel: { requestsCreated: 5, requestsClaimed: 3, decisionsRecorded: 2, waitingForCoverage: 2 }, coverageGaps: [{ companyDomain: "acme.com", waitingRequests: 2, verifiedCoverage: 0 }], instrumentation: { uploadedDocuments: 5, recordedFailures: 1 } }),
    });

    const seekerHome = await request(app).get("/api/company-referrals/mine").set("x-test-user", "seeker");
    expect(seekerHome.status).toBe(200); expect(seekerHome.body.requests).toHaveLength(1); expect(seekerHome.body.requests[0]).not.toHaveProperty("personalPitch");
    expect((await request(app).get("/api/company-referrals/mine")).status).toBe(401);

    const inbox = await request(app).get("/api/company-referrals/inbox?scope=saved").set("x-test-user", "employee");
    expect(inbox.status).toBe(200); expect(inbox.body.scope).toBe("saved"); expect(listInboxByState).toHaveBeenCalledWith(2, "saved");
    const saved = await request(app).post("/api/company-referrals/18/save").set("x-test-user", "employee").send({ saved: true });
    expect(saved.status).toBe(200); expect(savedRequests).toEqual([{ requestId: 18, saved: true }]);

    const reviewed = await request(app).post("/api/company-referrals/18/review").set("x-test-user", "employee").send({ decision: "approved", ethicsConfirmed: true, message: "I can help.", vouchBasis: "known_work" });
    expect(reviewed.status).toBe(200); expect(reviews).toEqual([{ userId: 2, requestId: 18, decision: "approved", message: "I can help.", vouchBasis: "known_work" }]);
    expect((await request(app).post("/api/company-referrals/18/review").set("x-test-user", "employee").send({ decision: "maybe" })).status).toBe(400);

    expect((await request(app).get("/api/admin/flow-health").set("x-test-user", "member")).status).toBe(403);
    const signedOutDiagnostic = await request(app).get("/api/admin/domain-integrity");
    expect(signedOutDiagnostic.status).toBe(403); expect(signedOutDiagnostic.header["cache-control"]).toBe("private, no-store");
    const memberDiagnostic = await request(app).get("/api/admin/domain-integrity").set("x-test-user", "member");
    expect(memberDiagnostic.status).toBe(403); expect(memberDiagnostic.header["cache-control"]).toBe("private, no-store");
    const diagnostic = await request(app).get("/api/admin/domain-integrity").set("x-test-user", "admin");
    expect(diagnostic.status).toBe(200); expect(diagnostic.header["cache-control"]).toBe("private, no-store"); expect(diagnostic.body.diagnostic).toMatchObject({ affectedCount: 2, affectedRows: [{ table: "jobs", rowId: "9", storedDomain: "co.uk", classification: "public_suffix_only" }] });
    diagnosticFails = true;
    const failedDiagnostic = await request(app).get("/api/admin/domain-integrity").set("x-test-user", "admin");
    expect(failedDiagnostic.status).toBe(500); expect(failedDiagnostic.header["cache-control"]).toBe("private, no-store");
    const health = await request(app).get("/api/admin/flow-health").set("x-test-user", "admin");
    expect(health.status).toBe(200); expect(activities.map(item => item.action)).toContain("admin.domain_integrity_viewed"); expect(health.body.health.funnel).toMatchObject({ requestsCreated: 5, waitingForCoverage: 2 }); expect(health.body.health.coverageGaps[0]).toMatchObject({ companyDomain: "acme.com", verifiedCoverage: 0 });
  });
});

describe("admin flow-health baseline block (D-018)", () => {
  const app = (deps: Parameters<typeof registerPrivateReferralRoutes>[1]) => { const server = express(); server.use(express.json()); registerPrivateReferralRoutes(server, deps); return server; };
  const identities = {
    member: { account: { id: 3, openId: "member", role: "user" as const } },
    admin: { account: { id: 4, openId: "admin", role: "admin" as const } },
  };
  const baseline = {
    windowDays: 28,
    generatedAt: "2026-10-16T12:00:00.000Z",
    weeks: [{ weekStart: "2026-10-12", asks: 5, accepted: 1, passed: 1, expired: 1, declined: 1, withdrawn: 0, waiting: 1, uncovered: 2 }],
    expiries: { total: 1, last7Days: 1 },
    decisionLatency: { sampleSize: 2, medianHours: 40, p90Hours: 50 },
    coverage: [{ companyDomain: "acme.com", verifiedReferrers: 2, availableReferrers: 1, pausedOrFull: 1, waitingAsks: 1 }],
    demand: [{ companyDomain: "acme.com", waitingAsks: 1, oldestWaitingDays: 3, verifiedReferrers: 2 }],
    externalReferrers: { activeLast7Days: 1, activeInWindow: 2, excludedOperatorDomains: ["skipwait.me"] },
    subscribers: { paid: 3, trialing: 1, byPlan: [{ plan: "momentum", count: 2 }] },
    dataQuality: [{ id: "asks_without_transition", label: "Asks with no state-machine record", count: 2, hint: "Audit the ask." }],
  };

  it("returns the aggregate baseline to an administrator only, and never fakes it without a database", async () => {
    const activities: Array<{ action: string }> = [];
    const wired = app({ resolveIdentity: async req => identities[String(req.header("x-test-user")) as keyof typeof identities], recordActivity: async input => { activities.push({ action: String((input as { action?: string }).action ?? "") }); }, getReferralFlowBaseline: async () => baseline } as Parameters<typeof registerPrivateReferralRoutes>[1]);

    expect((await request(wired).get("/api/admin/flow-health")).status).toBe(403);
    expect((await request(wired).get("/api/admin/flow-health").set("x-test-user", "member")).status).toBe(403);
    const response = await request(wired).get("/api/admin/flow-health").set("x-test-user", "admin");
    expect(response.status).toBe(200);
    expect(response.header["cache-control"]).toBe("private, no-store");
    expect(response.body.baseline).toEqual(baseline);
    expect(response.body.health.funnel).toBeDefined();
    expect(activities.map(item => item.action)).toContain("admin.flow_health_viewed");
    // Counts only: no identity or address may reach the response.
    expect(JSON.stringify(response.body.baseline)).not.toMatch(/userId|actorUserId|email|candidateName/);

    const unwired = app({ resolveIdentity: async req => identities[String(req.header("x-test-user")) as keyof typeof identities], recordActivity: async () => {} } as Parameters<typeof registerPrivateReferralRoutes>[1]);
    const withoutBaseline = await request(unwired).get("/api/admin/flow-health").set("x-test-user", "admin");
    expect(withoutBaseline.status).toBe(200);
    expect(withoutBaseline.body.baseline).toBeNull();
  });
});

// D-1245: the admin signup attribution split is admin-only, no-store, records one view
// event with no label text, defaults to the last 30 days and rejects a malformed range.
describe("admin signup attribution split (D-1245)", () => {
  const app = (deps: Parameters<typeof registerPrivateReferralRoutes>[1]) => { const server = express(); server.use(express.json()); registerPrivateReferralRoutes(server, deps); return server; };
  const identities = {
    member: { account: { id: 3, openId: "member", role: "user" as const } },
    admin: { account: { id: 4, openId: "admin", role: "admin" as const } },
  };
  const resolveIdentity = async (req: express.Request) => identities[String(req.header("x-test-user")) as keyof typeof identities];

  it("is admin only, no-store, records one view event with no label text, and defaults to the last 30 days", async () => {
    const activities: Array<Record<string, unknown>> = [];
    const ranges: Array<{ from: Date; to: Date }> = [];
    const split = { from: "2026-11-26", to: "2026-12-26", total: 2, experiments: [{ label: "guide", signups: 2 }], channels: [{ label: "linkedin", signups: 1 }, { label: "none", signups: 1 }] };
    const server = app({ resolveIdentity, recordActivity: async input => { activities.push(input as Record<string, unknown>); }, getSignupAttributionSplit: async range => { ranges.push(range); return split; } });
    const signedOut = await request(server).get("/api/admin/signup-attribution");
    expect(signedOut.status).toBe(403);
    expect(signedOut.body.error).toBe("Administrator access is required");
    expect((await request(server).get("/api/admin/signup-attribution").set("x-test-user", "member")).status).toBe(403);
    const admin = await request(server).get("/api/admin/signup-attribution").set("x-test-user", "admin");
    expect(admin.status).toBe(200);
    expect(admin.header["cache-control"]).toBe("private, no-store");
    expect(admin.body.split).toEqual(split);
    expect(ranges).toHaveLength(1);
    expect(ranges[0].to.getTime() - ranges[0].from.getTime()).toBe(30 * 24 * 60 * 60 * 1000);
    expect(ranges[0].to.getUTCHours()).toBe(0);
    const views = activities.filter(item => item.action === "admin.signup_attribution_viewed");
    expect(views).toEqual([{ actorUserId: 4, action: "admin.signup_attribution_viewed", outcome: "success", resourceType: "signup_attribution" }]);
    expect(JSON.stringify(views)).not.toContain("guide");
    expect(JSON.stringify(views)).not.toContain("linkedin");
  });

  it("passes an explicit YYYY-MM-DD range through and rejects a malformed or inverted one", async () => {
    const ranges: Array<{ from: Date; to: Date }> = [];
    const server = app({ resolveIdentity, getSignupAttributionSplit: async range => { ranges.push(range); return { from: "2026-12-01", to: "2026-12-25", total: 0, experiments: [{ label: "none", signups: 0 }], channels: [{ label: "none", signups: 0 }] }; } });
    const ok = await request(server).get("/api/admin/signup-attribution?from=2026-12-01&to=2026-12-25").set("x-test-user", "admin");
    expect(ok.status).toBe(200);
    expect(ranges[0]).toEqual({ from: new Date("2026-12-01T00:00:00.000Z"), to: new Date("2026-12-25T00:00:00.000Z") });
    for (const query of ["from=2026-12-25&to=2026-12-01", "from=2026-12-01", "from=nope&to=2026-12-25", "from=2026-12-01&to=2026-02-30"]) {
      const bad = await request(server).get(`/api/admin/signup-attribution?${query}`).set("x-test-user", "admin");
      expect(bad.status, query).toBe(400);
    }
    expect(ranges).toHaveLength(1);
  });

  it("answers 503 when the split reader is not wired rather than showing zero", async () => {
    const server = app({ resolveIdentity });
    const res = await request(server).get("/api/admin/signup-attribution").set("x-test-user", "admin");
    expect(res.status).toBe(503);
    expect(res.body.error).toBeTruthy();
  });
});
