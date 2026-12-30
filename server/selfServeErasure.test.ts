// PRIVACY-self-serve-account-deletion (D-2023): the signed-in account holder starts deletion
// from /settings. Route tests pin the confirmation gate and every response; service tests pin
// that blockers are refused before any mutation and that a completed run answers only deleted.
import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ErasureSubject } from "./privacyErasureSteps";
import type { ErasureRunResult } from "./privacyErasure";
import { registerPrivateReferralRoutes, type PrivateReferralRouteDeps } from "./privateReferralRoutes";
import { selfServeDeleteAccount, SELF_SERVE_BLOCKED_MESSAGES, type SelfServeDeletionOutcome, type SelfServeErasureDeps } from "./selfServeErasure";

const sentry = vi.hoisted(() => ({ captureServerError: vi.fn() }));
vi.mock("./sentry", () => sentry);

const identity = (role?: "admin") => ({ account: { id: role ? 9 : 1, openId: role ? "admin" : "member", role }, primaryEmail: { emailAddress: role ? "admin@skipwait.me" : "member@example.com", verification: { status: "verified" as const } } });

function makeDeps(overrides: Partial<PrivateReferralRouteDeps> = {}): PrivateReferralRouteDeps {
  return {
    resolveIdentity: async req => req.header("x-test-user") === "admin" ? identity("admin") : req.header("x-test-user") === "member" ? identity() : undefined,
    dataUrlToBuffer: () => Buffer.from("%PDF-test"), sanitizeDocumentName: value => value, storagePut: async () => ({ key: "private/resume.pdf" }), storageGetSignedUrl: async () => "https://signed.example/resume.pdf", createReferralAttachment: async () => ({ id: 1, fileName: "resume.pdf", mimeType: "application/pdf", fileSize: 9 }), getAccessibleReferralAttachment: async () => undefined,
    ...overrides,
  };
}

function appWith(overrides: Partial<PrivateReferralRouteDeps> = {}) {
  const app = express(); app.use(express.json()); registerPrivateReferralRoutes(app, makeDeps(overrides));
  return app;
}

const subject = (overrides: Partial<ErasureSubject> = {}): ErasureSubject => ({
  requestId: 0, userId: 1, personId: 7, accountIds: [1], openIds: ["open-1"], emails: ["member@example.com"], identityReviewPending: false, ...overrides,
});

const completedRun: ErasureRunResult = { request: { id: 12, status: "completed", resolution: "Self-serve deletion requested" }, erasure: { outcome: "completed", failedStep: null, reason: null } };
const incompleteRun: ErasureRunResult = { request: { id: 12, status: "in_review", resolution: "Self-serve deletion requested" }, erasure: { outcome: "incomplete", failedStep: "open_work_closed", reason: "waiting_on_referrer" } };

function serviceDeps(overrides: Partial<SelfServeErasureDeps["store"]> & { run?: ErasureRunResult | Error } = {}) {
  const store = {
    loadSubject: vi.fn(async () => subject()),
    hasHeldOpenWork: vi.fn(async () => false),
    hasOwnOpenWork: vi.fn(async () => false),
    beginRequest: vi.fn(async () => 12),
    ...overrides,
  };
  const runErasure = vi.fn(async () => {
    if (overrides.run instanceof Error) throw overrides.run;
    return overrides.run ?? completedRun;
  });
  return { store, runErasure, deps: { store, runErasure } satisfies SelfServeErasureDeps };
}

describe("POST /api/privacy/account/delete", () => {
  const activity = vi.fn(async () => undefined);
  beforeEach(() => { activity.mockReset(); sentry.captureServerError.mockReset(); });

  it("requires sign-in and the exact DELETE confirmation, changing nothing otherwise", async () => {
    const selfServeDeleteAccount = vi.fn(async (): Promise<SelfServeDeletionOutcome> => ({ outcome: "deleted" }));
    const app = appWith({ selfServeDeleteAccount, recordActivity: activity });
    expect((await request(app).post("/api/privacy/account/delete").send({ confirm: "DELETE" })).status).toBe(401);
    expect((await request(app).post("/api/privacy/account/delete").set("x-test-user", "member")).status).toBe(400);
    expect((await request(app).post("/api/privacy/account/delete").set("x-test-user", "member").send({ confirm: "delete" })).status).toBe(400);
    expect((await request(app).post("/api/privacy/account/delete").set("x-test-user", "member").send({ confirm: "DELETE", extra: true })).status).toBe(400);
    expect(selfServeDeleteAccount).not.toHaveBeenCalled();
    expect(activity.mock.calls.some(([entry]) => typeof (entry as { action?: string })?.action === "string" && (entry as { action: string }).action.startsWith("privacy.self_erasure"))).toBe(false);
  });

  it("runs self-serve deletion for the signed-in account and answers only { deleted: true }", async () => {
    const selfServeDeleteAccount = vi.fn(async (): Promise<SelfServeDeletionOutcome> => ({ outcome: "deleted" }));
    const app = appWith({ selfServeDeleteAccount, recordActivity: activity });
    const response = await request(app).post("/api/privacy/account/delete").set("x-test-user", "member").send({ confirm: "DELETE" });
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ deleted: true });
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(selfServeDeleteAccount).toHaveBeenCalledWith({ userId: 1 });
    expect(activity).toHaveBeenCalledWith(expect.objectContaining({ actorUserId: 1, action: "privacy.self_erasure_completed", outcome: "success", resourceType: "privacy_request" }));
  });

  it("answers 409 with the plain sentence and records the pause when open work blocks deletion", async () => {
    for (const block of ["own_work", "held_work"] as const) {
      activity.mockClear();
      const selfServeDeleteAccount = vi.fn(async (): Promise<SelfServeDeletionOutcome> => ({ outcome: "blocked", block, message: SELF_SERVE_BLOCKED_MESSAGES[block] }));
      const app = appWith({ selfServeDeleteAccount, recordActivity: activity });
      const response = await request(app).post("/api/privacy/account/delete").set("x-test-user", "member").send({ confirm: "DELETE" });
      expect(response.status).toBe(409);
      expect(response.body).toEqual({ code: "deletion_paused", error: SELF_SERVE_BLOCKED_MESSAGES[block] });
      expect(activity).toHaveBeenCalledWith(expect.objectContaining({ actorUserId: 1, action: "privacy.self_erasure_paused", outcome: "failure", metadata: { block } }));
      expect(sentry.captureServerError).not.toHaveBeenCalled();
    }
  });

  it("refuses the founder account with a plain 403", async () => {
    const selfServeDeleteAccount = vi.fn(async (): Promise<SelfServeDeletionOutcome> => ({ outcome: "founder_refused" }));
    const app = appWith({ selfServeDeleteAccount, recordActivity: activity });
    const response = await request(app).post("/api/privacy/account/delete").set("x-test-user", "member").send({ confirm: "DELETE" });
    expect(response.status).toBe(403);
    expect(response.body.error).toMatch(/cannot be deleted here/i);
    expect(activity).toHaveBeenCalledWith(expect.objectContaining({ action: "privacy.self_erasure_refused", outcome: "failure" }));
  });

  it("reports an incomplete erasure with a plain sentence, records it and alerts, never claiming nothing was removed", async () => {
    const selfServeDeleteAccount = vi.fn(async (): Promise<SelfServeDeletionOutcome> => ({ outcome: "incomplete", failedStep: "documents_deleted", reason: "storage_unconfirmed" }));
    const app = appWith({ selfServeDeleteAccount, recordActivity: activity });
    const response = await request(app).post("/api/privacy/account/delete").set("x-test-user", "member").send({ confirm: "DELETE" });
    expect(response.status).toBe(500);
    expect(response.body.code).toBe("deletion_incomplete");
    expect(response.body.error).toMatch(/could not finish deleting your account/i);
    expect(response.body.error).toMatch(/support@skipwait\.me/);
    expect(activity).toHaveBeenCalledWith(expect.objectContaining({ action: "privacy.self_erasure_incomplete", outcome: "failure", metadata: { failedStep: "documents_deleted", reason: "storage_unconfirmed" } }));
    expect(sentry.captureServerError).toHaveBeenCalledWith(expect.any(Error), expect.objectContaining({ route: "POST /api/privacy/account/delete", failedStep: "documents_deleted", reason: "storage_unconfirmed" }));
  });

  it("answers a plain 500 and alerts when the service throws", async () => {
    const selfServeDeleteAccount = vi.fn(async () => { throw new Error("db down"); });
    const app = appWith({ selfServeDeleteAccount, recordActivity: activity });
    const response = await request(app).post("/api/privacy/account/delete").set("x-test-user", "member").send({ confirm: "DELETE" });
    expect(response.status).toBe(500);
    expect(response.body.error).toMatch(/could not delete your account/i);
    expect(response.body.error).not.toMatch(/nothing was removed/i);
    expect(sentry.captureServerError).toHaveBeenCalledWith(expect.any(Error), { route: "POST /api/privacy/account/delete" });
  });
});

describe("selfServeDeleteAccount service", () => {
  it("refuses a held request before creating a request or running erasure", async () => {
    const { deps } = serviceDeps({ hasHeldOpenWork: vi.fn(async () => true) });
    await expect(selfServeDeleteAccount({ userId: 1 }, deps)).resolves.toEqual({ outcome: "blocked", block: "held_work", message: SELF_SERVE_BLOCKED_MESSAGES.held_work });
    expect(deps.store.beginRequest).not.toHaveBeenCalled();
    expect(deps.runErasure).not.toHaveBeenCalled();
  });

  it("refuses the person's own open work before creating a request or running erasure", async () => {
    const { deps } = serviceDeps({ hasOwnOpenWork: vi.fn(async () => true) });
    await expect(selfServeDeleteAccount({ userId: 1 }, deps)).resolves.toEqual({ outcome: "blocked", block: "own_work", message: SELF_SERVE_BLOCKED_MESSAGES.own_work });
    expect(deps.store.beginRequest).not.toHaveBeenCalled();
    expect(deps.runErasure).not.toHaveBeenCalled();
  });

  it("refuses the founder before any mutation", async () => {
    const { deps } = serviceDeps({ loadSubject: vi.fn(async () => subject({ emails: ["ayodhya@skipwait.me"] })) });
    await expect(selfServeDeleteAccount({ userId: 1 }, deps)).resolves.toEqual({ outcome: "founder_refused" });
    expect(deps.store.hasHeldOpenWork).not.toHaveBeenCalled();
    expect(deps.store.hasOwnOpenWork).not.toHaveBeenCalled();
    expect(deps.store.beginRequest).not.toHaveBeenCalled();
    expect(deps.runErasure).not.toHaveBeenCalled();
  });

  it("moves the request to self-serve review and runs the shared erasure workflow to completion", async () => {
    const { deps, runErasure } = serviceDeps();
    await expect(selfServeDeleteAccount({ userId: 1 }, deps)).resolves.toEqual({ outcome: "deleted" });
    expect(deps.store.beginRequest).toHaveBeenCalledWith(1);
    expect(runErasure).toHaveBeenCalledWith({ requestId: 12, userId: 1 });
  });

  it("reports an incomplete run with its failed step and reason", async () => {
    const { deps } = serviceDeps({ run: incompleteRun });
    await expect(selfServeDeleteAccount({ userId: 1 }, deps)).resolves.toEqual({ outcome: "incomplete", failedStep: "open_work_closed", reason: "waiting_on_referrer" });
  });
});
