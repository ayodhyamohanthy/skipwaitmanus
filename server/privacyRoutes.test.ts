import express from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { privacyRequests } from "../drizzle/schema";
import { createInMemoryDrizzle, type Row } from "./inMemoryDrizzle.testkit";
import { registerPrivateReferralRoutes, type PrivateReferralRouteDeps } from "./privateReferralRoutes";

const mocks = vi.hoisted(() => ({ drizzle: vi.fn(), createPool: vi.fn() }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: mocks.drizzle }));
vi.mock("mysql2/promise", () => ({ createPool: mocks.createPool }));

import { createPrivacyErasureRequest, reviewPrivacyRequest } from "./db";

const identity = (role?: "admin") => ({ account: { id: role ? 9 : 1, openId: role ? "admin" : "member", role }, primaryEmail: { emailAddress: role ? "admin@skipwait.me" : "member@example.com", verification: { status: "verified" as const } } });

function makeDeps(): PrivateReferralRouteDeps {
  return {
    resolveIdentity: async req => req.header("x-test-user") === "admin" ? identity("admin") : req.header("x-test-user") === "member" ? identity() : undefined,
    dataUrlToBuffer: () => Buffer.from("%PDF-test"), sanitizeDocumentName: value => value, storagePut: async () => ({ key: "private/resume.pdf" }), storageGetSignedUrl: async () => "https://signed.example/resume.pdf", createReferralAttachment: async () => ({ id: 1, fileName: "resume.pdf", mimeType: "application/pdf", fileSize: 9 }), getAccessibleReferralAttachment: async () => undefined,
    saveVerifiedWorkEmail: async () => ({ workEmailDomain: "acme.com" }), createCompanyReferralRequest: async () => ({ requestId: 1, companyDomain: "acme.com", notifiedEmployees: 0 }), listCompanyReferralInbox: async () => [], claimCompanyReferralRequest: async () => ({ requestId: 1, claimed: true }), getClaimedCompanyReferralDetail: async () => undefined, listPublicCompanyOpportunities: async () => [], publishCompanyOpportunity: async () => ({ id: 1 }),
    exportUserData: async userId => ({ generatedAt: "2026-08-19T00:00:00.000Z", account: { id: userId }, uploadedDocuments: [{ id: 8, downloadPath: "/api/documents/8" }] }), listMyPrivacyRequests: async () => [{ id: 7, kind: "erasure", status: "requested" }], createPrivacyErasureRequest: async () => ({ id: 7, kind: "erasure", status: "requested", createdAt: new Date("2026-08-19"), alreadyRequested: false }), listAdminPrivacyRequests: async () => [{ id: 7, requesterEmail: "member@example.com", status: "requested" }], reviewPrivacyRequest: async (_adminId, requestId, input) => ({ id: requestId, ...input }),
  };
}

function appWith(overrides: Partial<PrivateReferralRouteDeps> = {}) {
  const app = express(); app.use(express.json()); registerPrivateReferralRoutes(app, { ...makeDeps(), ...overrides });
  return app;
}

// D-534: the decline path is exercised through the real db function over the in-memory MySQL stand-in.
const store = createInMemoryDrizzle();
const privacyRow = (over: Row = {}): Row => ({
  id: 7, userId: 9, kind: "erasure", status: "requested", source: "account_settings", activeKey: "erasure:9",
  resolution: null, reviewedByUserId: null, reviewedAt: null,
  createdAt: new Date("2026-12-10T00:00:00.000Z"), updatedAt: new Date("2026-12-10T00:00:00.000Z"), ...over,
});
const seed = (...rows: Row[]) => store.reset([[privacyRequests, rows]]);

beforeEach(() => {
  vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
  mocks.createPool.mockResolvedValue({});
  mocks.drizzle.mockReturnValue(store.db);
  seed(privacyRow());
});
afterEach(() => { vi.unstubAllEnvs(); });

describe("privacy HTTP routes", () => {
  it("keeps exports and erasure requests authenticated while providing an administrator-only review queue", async () => {
    const app = express(); app.use(express.json()); registerPrivateReferralRoutes(app, makeDeps());
    expect((await request(app).get("/api/privacy/export")).status).toBe(401);
    const exported = await request(app).get("/api/privacy/export").set("x-test-user", "member");
    expect(exported.status).toBe(200); expect(exported.headers["cache-control"]).toBe("private, no-store"); expect(exported.headers["content-disposition"]).toContain("attachment"); expect(exported.body).toMatchObject({ account: { id: 1 } });
    expect((await request(app).post("/api/privacy/requests/erasure").set("x-test-user", "member")).status).toBe(201);
    expect((await request(app).get("/api/admin/privacy-requests").set("x-test-user", "member")).status).toBe(403);
    expect((await request(app).get("/api/admin/privacy-requests").set("x-test-user", "admin")).body.requests).toHaveLength(1);
    const reviewed = await request(app).post("/api/admin/privacy-requests/7/review").set("x-test-user", "admin").send({ status: "in_review", resolution: "Identity review started" });
    expect(reviewed.status).toBe(200); expect(reviewed.body.request).toMatchObject({ id: 7, status: "in_review" });
    const falselyCompleted = await request(app).post("/api/admin/privacy-requests/7/review").set("x-test-user", "admin").send({ status: "completed" });
    expect(falselyCompleted.status).toBe(409); expect(falselyCompleted.body.error).toMatch(/Completion is blocked/);
  });

  // D-534: an administrator can decline an account-deletion request with a resolution note.
  it("declines an open request with a note, records the audit event and answers 409 for a closed one", async () => {
    const activity = vi.fn(async () => undefined);
    const app = appWith({ reviewPrivacyRequest, recordActivity: activity });
    const declined = await request(app).post("/api/admin/privacy-requests/7/review").set("x-test-user", "admin").send({ status: "declined", resolution: "Demo account must survive" });
    expect(declined.status).toBe(200);
    expect(declined.body).toEqual({ request: { id: 7, status: "declined", resolution: "Demo account must survive" } });
    expect(activity).toHaveBeenCalledWith({ actorUserId: 9, action: "admin.privacy_request_reviewed", outcome: "success", resourceType: "privacy_request", resourceId: 7, metadata: { status: "declined" } });
    const row = store.rows(privacyRequests)[0];
    expect(row).toMatchObject({ status: "declined", activeKey: null, resolution: "Demo account must survive", reviewedByUserId: 9 });
    expect(row.reviewedAt).toBeInstanceOf(Date);
    const again = await request(app).post("/api/admin/privacy-requests/7/review").set("x-test-user", "admin").send({ status: "declined", resolution: "Second attempt" });
    expect(again.status).toBe(409);
    expect(again.body.error).toBe("This privacy request is already closed.");
  });

  it("refuses a decline without administrator access, for an unknown request and without a resolution note", async () => {
    const activity = vi.fn(async () => undefined);
    const app = appWith({ reviewPrivacyRequest, recordActivity: activity });
    expect((await request(app).post("/api/admin/privacy-requests/7/review").set("x-test-user", "member").send({ status: "declined", resolution: "Not allowed" })).status).toBe(403);
    expect((await request(app).post("/api/admin/privacy-requests/99/review").set("x-test-user", "admin").send({ status: "declined", resolution: "Unknown" })).status).toBe(404);
    expect((await request(app).post("/api/admin/privacy-requests/7/review").set("x-test-user", "admin").send({ status: "declined" })).status).toBe(400);
    expect((await request(app).post("/api/admin/privacy-requests/7/review").set("x-test-user", "admin").send({ status: "declined", resolution: "   " })).status).toBe(400);
    expect(store.rows(privacyRequests)[0]).toMatchObject({ status: "requested", activeKey: "erasure:9", resolution: null });
    expect(activity.mock.calls.some(([entry]) => (entry as { action?: string }).action === "admin.privacy_request_reviewed")).toBe(false);
  });

  it("answers 409 when the review starts on a terminal request", async () => {
    seed(privacyRow({ status: "completed", resolution: "Done" }));
    const app = appWith({ reviewPrivacyRequest });
    const reviewed = await request(app).post("/api/admin/privacy-requests/7/review").set("x-test-user", "admin").send({ status: "in_review" });
    expect(reviewed.status).toBe(409);
    expect(store.rows(privacyRequests)[0]).toMatchObject({ status: "completed", resolution: "Done" });
  });
});

describe("reviewPrivacyRequest decline semantics (D-534)", () => {
  it("declines, trims the note, stamps the reviewer and clears activeKey so a fresh request can be opened", async () => {
    const result = await reviewPrivacyRequest(9, 7, { status: "declined", resolution: "  Demo account must survive  " });
    expect(result).toEqual({ id: 7, status: "declined", resolution: "Demo account must survive" });
    expect(store.rows(privacyRequests)[0]).toMatchObject({ status: "declined", activeKey: null, resolution: "Demo account must survive", reviewedByUserId: 9 });
    const fresh = await createPrivacyErasureRequest(9);
    expect(fresh).toMatchObject({ id: 8, kind: "erasure", status: "requested", alreadyRequested: false });
    expect(store.rows(privacyRequests).find(row => row.id === 8)).toMatchObject({ activeKey: "erasure:9", status: "requested" });
    expect(store.rows(privacyRequests).find(row => row.id === 7)).toMatchObject({ status: "declined", activeKey: null });
  });

  it("returns undefined for an unknown request", async () => {
    await expect(reviewPrivacyRequest(9, 99, { status: "declined", resolution: "Unknown" })).resolves.toBeUndefined();
  });

  it("leaves a terminal request unchanged with a conflict", async () => {
    for (const status of ["completed", "declined"] as const) {
      seed(privacyRow({ status, resolution: "Closed", activeKey: status === "declined" ? null : "erasure:9" }));
      await expect(reviewPrivacyRequest(9, 7, { status: "in_review" })).rejects.toMatchObject({ name: "PrivacyReviewConflictError" });
      await expect(reviewPrivacyRequest(9, 7, { status: "declined", resolution: "Again" })).rejects.toMatchObject({ name: "PrivacyReviewConflictError" });
      expect(store.rows(privacyRequests)[0]).toMatchObject({ status, resolution: "Closed" });
    }
  });

  it("keeps concurrent declines single-winner", async () => {
    const settled = await Promise.allSettled([
      reviewPrivacyRequest(9, 7, { status: "declined", resolution: "First" }),
      reviewPrivacyRequest(10, 7, { status: "declined", resolution: "Second" }),
    ]);
    const winners = settled.filter(result => result.status === "fulfilled");
    expect(winners).toHaveLength(1);
    const loser = settled.find(result => result.status === "rejected");
    expect(loser && loser.status === "rejected" ? loser.reason?.name : null).toBe("PrivacyReviewConflictError");
    const row = store.rows(privacyRequests)[0];
    expect(row).toMatchObject({ status: "declined", activeKey: null });
    const winner = winners[0] as PromiseFulfilledResult<{ resolution: string }>;
    expect(row.resolution).toBe(winner.value.resolution);
  });
});
