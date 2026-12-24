// VOUCH-backend (D-572): the session-gated employer verification routes, the one evidence
// read route and the send-route evidence boundary. Every route answers 404 while the switch
// is off, 401 signed out, 404 privately for foreign data and never leaks raw email or text.
import express from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const feature = vi.hoisted(() => ({ enabled: true }));
vi.mock("../shared/vouchEvidence", async importOriginal => {
  const actual = await importOriginal<typeof import("../shared/vouchEvidence")>();
  return { ...actual, get VOUCH_EVIDENCE_ENABLED() { return feature.enabled; } };
});

import {
  VOUCH_EMPLOYER_CODE_PATH, VOUCH_EMPLOYER_VERIFY_PATH, VOUCH_EMPLOYERS_PATH, vouchEmployerPath,
} from "../shared/vouchEvidence";
import { VouchEvidenceStoreError, type VouchAiBriefView, type VouchPastEmployer } from "./vouchEvidenceStore";
import { registerVouchEvidenceRoutes, type VouchEvidenceRouteDeps } from "./vouchEvidenceRoutes";
import { registerPrivateReferralRoutes } from "./privateReferralRoutes";

const EMPLOYER = {
  id: 5, companyName: "Acme Corp", emailDomain: "acme.example",
  verifiedAt: "2026-12-01T10:00:00.000Z", createdAt: "2026-12-01T10:00:00.000Z",
};
const VERIFICATION_ID = "11111111-1111-4111-8111-111111111111";
const PAST: VouchPastEmployer[] = [{ companyName: "Acme Corp", emailDomain: "acme.example", verifiedAt: "2026-12-01T10:00:00.000Z" }];
const NOT_REQUESTED: VouchAiBriefView = { state: "not_requested" };
const EVIDENCE = {
  requestId: 41,
  pinnedWork: [{ title: "Billing reconciliation service", kind: "project" as const, source: "GitHub", url: "https://example.test/work/1" }],
  pastEmployers: PAST,
  aiBrief: NOT_REQUESTED,
};

function setup(over: Partial<VouchEvidenceRouteDeps> = {}) {
  const app = express();
  app.use(express.json());
  const store = {
    listVerifiedEmployers: vi.fn(async () => [EMPLOYER]),
    createVerificationCode: vi.fn(async () => ({ verificationId: VERIFICATION_ID, emailDomain: "acme.example", expiresAt: "2026-12-18T10:10:00.000Z" })),
    consumeVerificationCode: vi.fn(async () => EMPLOYER),
    removeVerifiedEmployer: vi.fn(async () => undefined),
  };
  const sendEmail = vi.fn(async () => ({ sent: true, reason: "sent" as const }));
  const consumeRateLimits = vi.fn(async () => undefined);
  const refundRateLimits = vi.fn(async () => undefined);
  const isDeliverableDomain = vi.fn(async () => true);
  const loadEvidence = vi.fn(async () => EVIDENCE);
  const deps: VouchEvidenceRouteDeps = {
    resolveIdentity: async () => ({ account: { id: 7 } }),
    now: () => new Date("2026-12-18T10:00:00.000Z"),
    store, sendEmail, consumeRateLimits, refundRateLimits, isDeliverableDomain, loadEvidence,
    ...over,
  };
  registerVouchEvidenceRoutes(app, deps);
  return { app, store, sendEmail, consumeRateLimits, refundRateLimits, isDeliverableDomain, loadEvidence };
}

beforeEach(() => { feature.enabled = true; });
afterEach(() => { vi.restoreAllMocks(); });

describe("VOUCH-evidence routes while the switch is off or signed out (D-572 §3.1)", () => {
  it("answers 404 on every evidence and employer route while the switch is off, before identity", async () => {
    feature.enabled = false;
    const { app, store, loadEvidence } = setup({ resolveIdentity: async () => undefined });
    const responses = await Promise.all([
      request(app).get("/api/company-referrals/41/evidence"),
      request(app).get(VOUCH_EMPLOYERS_PATH),
      request(app).post(VOUCH_EMPLOYER_CODE_PATH).send({ companyName: "Acme Corp", email: "jordan@acme.example" }),
      request(app).post(VOUCH_EMPLOYER_VERIFY_PATH).send({ verificationId: VERIFICATION_ID, code: "123456" }),
      request(app).delete(vouchEmployerPath(5)),
    ]);
    for (const response of responses) expect(response.status).toBe(404);
    expect(loadEvidence).not.toHaveBeenCalled();
    expect(store.createVerificationCode).not.toHaveBeenCalled();
  });

  it("answers 401 for every route when signed out while the switch is on", async () => {
    const { app, loadEvidence } = setup({ resolveIdentity: async () => undefined });
    const responses = await Promise.all([
      request(app).get("/api/company-referrals/41/evidence"),
      request(app).get(VOUCH_EMPLOYERS_PATH),
      request(app).post(VOUCH_EMPLOYER_CODE_PATH).send({ companyName: "Acme Corp", email: "jordan@acme.example" }),
      request(app).post(VOUCH_EMPLOYER_VERIFY_PATH).send({ verificationId: VERIFICATION_ID, code: "123456" }),
      request(app).delete(vouchEmployerPath(5)),
    ]);
    for (const response of responses) expect(response.status).toBe(401);
    expect(loadEvidence).not.toHaveBeenCalled();
  });
});

describe("GET /api/company-referrals/:requestId/evidence", () => {
  it("returns the strict evidence response with private, no-store caching for an authorized loader caller", async () => {
    const { app, loadEvidence } = setup();
    const response = await request(app).get("/api/company-referrals/41/evidence");
    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(response.body).toEqual(EVIDENCE);
    expect(loadEvidence).toHaveBeenCalledWith(7, 41);
  });

  it("answers the same private 404 for a non-positive or malformed request id and for an unauthorized caller", async () => {
    const loadEvidence = vi.fn(async () => null);
    const { app } = setup({ loadEvidence });
    for (const path of ["/api/company-referrals/abc/evidence", "/api/company-referrals/0/evidence", "/api/company-referrals/41/evidence"]) {
      const response = await request(app).get(path);
      expect(response.status).toBe(404);
      expect(response.body).toEqual({ error: "This private request is not available to your verified employee account." });
      expect(response.headers["cache-control"]).toBe("private, no-store");
    }
    expect(loadEvidence).toHaveBeenCalledTimes(1);
    expect(loadEvidence).toHaveBeenCalledWith(7, 41);
  });

  it("answers a plain 500 without leaking the failure detail", async () => {
    const { app } = setup({ loadEvidence: vi.fn(async () => { throw new Error("secret db detail"); }) });
    const response = await request(app).get("/api/company-referrals/41/evidence");
    expect(response.status).toBe(500);
    expect(response.body).toEqual({ error: "We could not load the evidence" });
    expect(JSON.stringify(response.body)).not.toContain("secret db detail");
  });
});

describe("verified employer routes (D-572 §3.2)", () => {
  it("lists only the signed-in user's verified employers with private, no-store caching and the exact UI-contract shape", async () => {
    const { app, store } = setup();
    const response = await request(app).get(VOUCH_EMPLOYERS_PATH);
    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(response.body).toEqual({
      employers: [{ id: 5, companyName: "Acme Corp", emailDomain: "acme.example", verifiedAt: "2026-12-01T10:00:00.000Z" }],
    });
    expect(Object.keys(response.body.employers[0]).sort()).toEqual(["companyName", "emailDomain", "id", "verifiedAt"]);
    expect(store.listVerifiedEmployers).toHaveBeenCalledWith({ userId: 7 });
  });

  it("sends one 6-digit code through the existing email path with hourly/daily limits and exact honest copy", async () => {
    const { app, store, sendEmail, consumeRateLimits, isDeliverableDomain } = setup();
    const response = await request(app).post(VOUCH_EMPLOYER_CODE_PATH).send({ companyName: " Acme Corp ", email: " Jordan@Acme.Example " });
    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(response.body).toEqual({ verificationId: VERIFICATION_ID });
    expect(Object.keys(response.body)).toEqual(["verificationId"]);
    expect(isDeliverableDomain).toHaveBeenCalledWith("acme.example");
    expect(consumeRateLimits).toHaveBeenCalledTimes(1);
    const limits = (consumeRateLimits.mock.calls[0] as unknown[])[0] as Array<{ key: string; windowMs: number; limit: number }>;
    expect(limits).toEqual(expect.arrayContaining([
      expect.objectContaining({ windowMs: 3_600_000, limit: 10 }),
      expect.objectContaining({ windowMs: 60_000, limit: 1 }),
      expect.objectContaining({ windowMs: 86_400_000, limit: 3 }),
    ]));
    const created = store.createVerificationCode.mock.calls[0]?.[0] as { userId: number; companyName: string; email: string; code: string };
    expect(created).toMatchObject({ userId: 7, companyName: "Acme Corp", email: "jordan@acme.example" });
    expect(created.code).toMatch(/^\d{6}$/);
    const email = sendEmail.mock.calls[0]?.[0] as { to: string; subject: string; text: string; html: string };
    expect(email.to).toBe("jordan@acme.example");
    expect(email.subject).toContain(created.code);
    expect(email.text).toContain(created.code);
    expect(email.text).toContain("10 minutes");
    expect(email.text).toContain("does not confirm a job title, dates or current employment");
    expect(email.html).toContain("Acme Corp");
  });

  it("refuses markup names, personal email domains and undeliverable domains before creating or sending anything", async () => {
    const { app, store, sendEmail } = setup({ isDeliverableDomain: vi.fn(async () => false) });
    for (const body of [
      { companyName: "Acme <script>", email: "jordan@acme.example" },
      { companyName: "Acme Corp", email: "jordan@gmail.com" },
      { companyName: "Acme Corp" },
      { companyName: "Acme Corp", email: "jordan@acme.example", extra: "x" },
    ]) {
      const response = await request(app).post(VOUCH_EMPLOYER_CODE_PATH).send(body);
      expect(response.status).toBe(400);
    }
    const undeliverable = await request(app).post(VOUCH_EMPLOYER_CODE_PATH).send({ companyName: "Acme Corp", email: "jordan@acme.example" });
    expect(undeliverable.status).toBe(400);
    expect(store.createVerificationCode).not.toHaveBeenCalled();
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("answers 429 with Retry-After when the existing limiter refuses, before storing a code", async () => {
    const { app, store, sendEmail } = setup({
      consumeRateLimits: vi.fn(async () => { throw Object.assign(new Error("OTP_RATE_LIMITED"), { retryAfterSeconds: 45 }); }),
    });
    const response = await request(app).post(VOUCH_EMPLOYER_CODE_PATH).send({ companyName: "Acme Corp", email: "jordan@acme.example" });
    expect(response.status).toBe(429);
    expect(response.headers["retry-after"]).toBe("45");
    expect(store.createVerificationCode).not.toHaveBeenCalled();
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("maps a store employer-limit refusal to 409 and a failed email send to an honest 503 while refunding the address limits", async () => {
    const limited = setup({ store: { ...setupStore(), createVerificationCode: vi.fn(async () => { throw new VouchEvidenceStoreError("employer_limit"); }) } });
    const limitResponse = await request(limited.app).post(VOUCH_EMPLOYER_CODE_PATH).send({ companyName: "Acme Corp", email: "jordan@acme.example" });
    expect(limitResponse.status).toBe(409);
    expect(limited.sendEmail).not.toHaveBeenCalled();

    const failed = setup({ sendEmail: vi.fn(async () => ({ sent: false, reason: "not_configured" as const })) });
    const sendResponse = await request(failed.app).post(VOUCH_EMPLOYER_CODE_PATH).send({ companyName: "Acme Corp", email: "jordan@acme.example" });
    expect(sendResponse.status).toBe(503);
    expect(JSON.stringify(sendResponse.body)).not.toContain("not_configured");
    expect(failed.refundRateLimits).toHaveBeenCalledTimes(1);
  });

  it("verifies a 6-digit code into the saved employer and maps wrong, locked and expired codes truthfully", async () => {
    const { app, store } = setup();
    const ok = await request(app).post(VOUCH_EMPLOYER_VERIFY_PATH).send({ verificationId: VERIFICATION_ID, code: "123456" });
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual({ employer: EMPLOYER });
    expect(store.consumeVerificationCode).toHaveBeenCalledWith({ userId: 7, verificationId: VERIFICATION_ID, code: "123456" });

    const invalid = await request(app).post(VOUCH_EMPLOYER_VERIFY_PATH).send({ verificationId: VERIFICATION_ID, code: "12" });
    expect(invalid.status).toBe(400);
    expect(store.consumeVerificationCode).toHaveBeenCalledTimes(1);

    for (const [code, expected] of [["code_invalid", 400], ["code_locked", 429], ["code_expired", 410]] as const) {
      const failing = setup({ store: { ...setupStore(), consumeVerificationCode: vi.fn(async () => { throw new VouchEvidenceStoreError(code); }) } });
      const response = await request(failing.app).post(VOUCH_EMPLOYER_VERIFY_PATH).send({ verificationId: VERIFICATION_ID, code: "123456" });
      expect(response.status).toBe(expected);
      expect(JSON.stringify(response.body)).not.toContain(code);
    }
  });

  it("removes only the caller's own verified employer and answers 404 for an invalid or foreign id", async () => {
    const { app, store } = setup();
    const ok = await request(app).delete(vouchEmployerPath(5));
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual({ removed: true, id: 5 });
    expect(store.removeVerifiedEmployer).toHaveBeenCalledWith({ userId: 7, employerId: 5 });

    const invalid = await request(app).delete(`${VOUCH_EMPLOYERS_PATH}/abc`);
    expect(invalid.status).toBe(404);
    const foreign = setup({ store: { ...setupStore(), removeVerifiedEmployer: vi.fn(async () => { throw new VouchEvidenceStoreError("employer_not_found"); }) } });
    const foreignResponse = await request(foreign.app).delete(vouchEmployerPath(99));
    expect(foreignResponse.status).toBe(404);
  });
});

function setupStore() {
  return {
    listVerifiedEmployers: vi.fn(async () => [EMPLOYER]),
    createVerificationCode: vi.fn(async () => ({ verificationId: VERIFICATION_ID, emailDomain: "acme.example", expiresAt: "2026-12-18T10:10:00.000Z" })),
    consumeVerificationCode: vi.fn(async () => EMPLOYER),
    removeVerifiedEmployer: vi.fn(async () => undefined),
  };
}

const IDEMPOTENCY_KEY = "00000000-0000-4000-8000-000000000001";
const JOB_URL = "https://careers.acme.com/jobs/design";
const attachment = { id: 77, ownerId: 1, fileName: "resume.pdf", fileKey: "private/resume.pdf", mimeType: "application/pdf", fileSize: 3 };

function setupSend(create = vi.fn(async () => ({ requestId: 501, companyDomain: "acme.com", notifiedEmployees: 1 }))) {
  const app = express();
  app.use(express.json());
  registerPrivateReferralRoutes(app, {
    resolveIdentity: async () => ({ account: { id: 1, openId: "workos-seeker" }, primaryEmail: { emailAddress: "seeker@example.com", verification: { status: "verified" } } }),
    dataUrlToBuffer: () => Buffer.from("%PDF-test"), sanitizeDocumentName: value => value,
    storagePut: async () => ({ key: "private/resume.pdf" }), storageGetSignedUrl: async () => "https://signed.example/resume.pdf",
    createReferralAttachment: async () => attachment, getAccessibleReferralAttachment: async () => undefined,
    saveVerifiedWorkEmail: async () => ({ workEmailDomain: "acme.com" }), createCompanyReferralRequest: create,
    listCompanyReferralInbox: async () => [], getUnclaimedCompanyReferralPreview: async () => undefined,
    claimCompanyReferralRequest: async (_userId: number, requestId: number) => ({ requestId, claimed: true }),
    getClaimedCompanyReferralDetail: async () => undefined, listPublicCompanyOpportunities: async () => [],
    publishCompanyOpportunity: async (userId: number, input: Record<string, unknown>) => ({ id: 92, userId, ...input }),
    getBlockedReferralRequestIds: async () => new Set<number>(), recordActivity: async () => undefined,
  });
  return { app, create };
}
const sendAsk = (app: express.Express, body: Record<string, unknown>) =>
  request(app).post("/api/company-referrals").set("Idempotency-Key", IDEMPOTENCY_KEY).send({ targetRoleUrl: JOB_URL, attachmentIds: [77], ...body });

describe("POST /api/company-referrals evidence boundary (D-572 §3.7)", () => {
  it("refuses any provided evidence while the switch is off, before creation, and leaves a plain send unchanged", async () => {
    feature.enabled = false;
    const { app, create } = setupSend();
    const refused = await sendAsk(app, { evidence: { aiBriefConsent: true } });
    expect(refused.status).toBe(400);
    expect(refused.body).toEqual({ error: "Evidence is not available yet.", code: "evidence_unavailable" });
    expect(create).not.toHaveBeenCalled();
    const plain = await sendAsk(app, {});
    expect(plain.status).toBe(201);
    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0]?.[1]).not.toHaveProperty("evidence");
  });

  it("refuses malformed or over-limit evidence with 400 evidence_invalid before any creation", async () => {
    feature.enabled = true;
    const { app, create } = setupSend();
    for (const evidence of [
      { pastEmployerIds: [1, 2, 3, 4] },
      { pastEmployerIds: [1, 1] },
      { pastEmployerIds: ["1"] },
      { aiBriefConsent: "yes" },
      { unknown: true },
    ]) {
      const response = await sendAsk(app, { evidence });
      expect(response.status).toBe(400);
      expect(response.body).toEqual({ error: "Choose up to 3 verified past employers.", code: "evidence_invalid" });
    }
    expect(create).not.toHaveBeenCalled();
  });

  it("forwards only the ticked employer ids and the consent flag to creation inside the same request", async () => {
    feature.enabled = true;
    const { app, create } = setupSend();
    const response = await sendAsk(app, { evidence: { pastEmployerIds: [12, 14], aiBriefConsent: true } });
    expect(response.status).toBe(201);
    expect(create.mock.calls[0]?.[1]?.evidence).toEqual({ pastEmployerIds: [12, 14], aiBriefConsent: true });
    await sendAsk(app, {});
    expect(create.mock.calls[1]?.[1]).not.toHaveProperty("evidence");
    await sendAsk(app, { evidence: { pastEmployerIds: [], aiBriefConsent: false } });
    expect(create.mock.calls[2]?.[1]?.evidence).toEqual({ pastEmployerIds: [], aiBriefConsent: false });
  });

  it("maps a foreign or unknown employer id refused in the creation transaction to 400 evidence_invalid", async () => {
    feature.enabled = true;
    const { app, create } = setupSend(vi.fn(async () => { throw new VouchEvidenceStoreError("employer_invalid"); }));
    const response = await sendAsk(app, { evidence: { pastEmployerIds: [999] } });
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "Choose up to 3 verified past employers.", code: "evidence_invalid" });
    expect(create).toHaveBeenCalledTimes(1);
  });
});
