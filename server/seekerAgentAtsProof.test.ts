// AGENT-ACT-ats-proof (D-443 (2)): an agent acting for a seeker can read the person's own ATS
// receipt status and upload the original .eml receipt for the person's accepted request through
// the same receipt service the person's /api/company-referrals/:requestId/ats-proof routes call.
// Any live grant may read; uploading needs the existing send scope. The audit detail names only
// the request id and outcome or refusal reason — never raw email bytes, addresses, URLs, headers
// or signatures.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP } from "../shared/seekerAgents";
import { AtsProofServiceError } from "./atsReferralProof";
import { registerSeekerAgentRoutes, resetAgentCallWindowsForTest, type GrantRow, type SeekerAgentRouteDeps } from "./seekerAgentRoutes";

const NOW = new Date("2026-12-22T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "a".repeat(64);
const REQUEST_ID = 42;
const UNAVAILABLE = "This is unavailable right now. Try again shortly.";
const RECEIPT_EMAIL = Buffer.from("From: no-reply@greenhouse.io\r\nSubject: Referral submitted: Designer at Acme\r\n\r\nGreenhouse referral receipt\r\nCandidate: candidate@example.net\r\n");
const BIG_EMAIL = Buffer.alloc(1024 * 1024 + 10, 65);

const REPORTED = { state: "reported_by_referrer" as const };
const CONFIRMED = {
  state: "confirmed_from_ats_receipt" as const,
  provider: "greenhouse" as const,
  headerTimestamp: "2026-12-22T08:30:00.000Z",
};

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "ats-bot", keyPrefix: "swa_aaaa", canLookup: true, canDraft: true, canSend: true, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null }>;
  status: ReturnType<typeof vi.fn>;
  upload: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  atsEnabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  atsProofDep?: false;
  statusResult?: unknown;
  statusError?: unknown;
  uploadResult?: unknown;
  uploadError?: unknown;
} = {}): Harness {
  const events: Harness["events"] = [];
  const status = vi.fn(async () => {
    if (options.statusError) throw options.statusError;
    return options.statusResult ?? CONFIRMED;
  });
  const upload = vi.fn(async () => {
    if (options.uploadError) throw options.uploadError;
    return options.uploadResult ?? { outcome: "verified", status: CONFIRMED };
  });
  const findGrantByKeyHash = vi.fn(async () => ("grant" in options ? options.grant : grantFor()));
  const store = {
    findGrantByKeyHash,
    touchLastUsed: async () => undefined,
    isPaused: async () => options.paused ?? false,
    recordEvent: async (input: Harness["events"][number]) => { events.push(input); },
  } as unknown as SeekerAgentRouteDeps["store"];
  const app = express();
  app.use(express.json());
  registerSeekerAgentRoutes(app, {
    enabled: () => options.enabled ?? true,
    allowedUser: userId => userId === 7,
    resolveIdentity: async () => ({ account: { id: 7 } }),
    store,
    listCompanies: async () => [],
    prices: async () => ({}) as never,
    quoteCost: () => ({ level: 1, cost: 1 }),
    getCompanyDirectoryEntry: async () => undefined,
    listResumes: async () => [],
    listRequests: async () => [],
    notifySendRequest: async () => undefined,
    now: () => NOW.getTime(),
    ...(options.atsProofDep === false ? {} : {
      atsProof: {
        enabled: () => options.atsEnabled ?? true,
        status: status as unknown as NonNullable<SeekerAgentRouteDeps["atsProof"]>["status"],
        upload: upload as unknown as NonNullable<SeekerAgentRouteDeps["atsProof"]>["upload"],
      },
    }),
  });
  return { app, events, status, upload, findGrantByKeyHash };
}

afterEach(() => { resetAgentCallWindowsForTest(); vi.restoreAllMocks(); });

const getProof = (app: express.Express, id: string | number = REQUEST_ID, key = KEY) =>
  request(app).get(`/api/agent/v1/requests/${id}/ats-proof`).set("Authorization", `Bearer ${key}`);
const postProof = (app: express.Express, id: string | number = REQUEST_ID, body: Buffer | object | null = RECEIPT_EMAIL, key = KEY) => {
  const req = request(app).post(`/api/agent/v1/requests/${id}/ats-proof`).set("Authorization", `Bearer ${key}`);
  if (body === null) return req;
  return Buffer.isBuffer(body) ? req.set("Content-Type", "message/rfc822").send(body) : req.send(body);
};

describe("agent ATS receipt-proof routes: switches and grant checks (D-443 (2), AGENT-ACT-ats-proof)", () => {
  it("answers 404 before identity or store work when the agent switch is off", async () => {
    const h = makeApp({ enabled: false });
    for (const res of [await getProof(h.app), await postProof(h.app)]) {
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ error: "Not found", code: "not_found"});
    }
    expect(h.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(h.status).not.toHaveBeenCalled();
    expect(h.upload).not.toHaveBeenCalled();
    expect(h.events).toEqual([]);
  });

  it("answers 404 before identity, parse or store work when the ATS receipt-proof switch is off", async () => {
    const h = makeApp({ atsEnabled: false });
    for (const res of [await getProof(h.app), await postProof(h.app)]) {
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ error: "Not found", code: "not_found"});
    }
    expect(h.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(h.status).not.toHaveBeenCalled();
    expect(h.upload).not.toHaveBeenCalled();
    expect(h.events).toEqual([]);
  });

  it("refuses revoked, expired and paused grants and calls over the per-grant cap as existing agent routes do", async () => {
    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    const revokedRes = await getProof(revoked.app);
    expect(revokedRes.status).toBe(401);
    expect(revokedRes.body.error).toBe(AGENT_ERROR.revoked);
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) });
    expect((await postProof(expired.app)).body.error).toBe(AGENT_ERROR.expired);
    const paused = makeApp({ paused: true });
    const pausedRes = await postProof(paused.app);
    expect(pausedRes.status).toBe(403);
    expect(pausedRes.body.error).toBe(AGENT_ERROR.paused);
    expect(paused.upload).not.toHaveBeenCalled();
    const capped = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) expect((await getProof(capped.app)).status).toBe(200);
    const over = await getProof(capped.app);
    expect(over.status).toBe(429);
    expect(over.body.error).toBe(AGENT_ERROR.rateLimited);
  });

  it("answers 503 with a plain message when the ATS receipt-proof dep is not wired", async () => {
    const h = makeApp({ atsProofDep: false });
    const res = await getProof(h.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: UNAVAILABLE, code: "ats_proof_unavailable"});
    const up = await postProof(h.app);
    expect(up.status).toBe(503);
    expect(up.body).toEqual({ error: UNAVAILABLE, code: "ats_proof_unavailable" });
  });

  it("applies the 30-per-minute route limiter with Retry-After beside the per-grant cap", async () => {
    const h = makeApp();
    let nextId = 100;
    h.findGrantByKeyHash.mockImplementation(async () => grantFor({ id: nextId++ }));
    for (let i = 0; i < 30; i += 1) expect((await getProof(h.app)).status).toBe(200);
    const over = await getProof(h.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
    expect(over.headers["retry-after"]).toBeDefined();
  });
});

describe("GET /api/agent/v1/requests/:requestId/ats-proof (D-443 (2), AGENT-ACT-ats-proof)", () => {
  it("lets any live grant read only the grant owner's own receipt status", async () => {
    const h = makeApp({ grant: grantFor({ canSend: false }), statusResult: REPORTED });
    const res = await getProof(h.app);
    expect(res.status).toBe(200);
    expect(h.status).toHaveBeenCalledTimes(1);
    expect(h.status).toHaveBeenCalledWith(7, REQUEST_ID);
    expect(res.body).toEqual(REPORTED);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(h.events).toContainEqual(expect.objectContaining({
      action: "agent.ats_proof_status", outcome: "success", detail: `request ${REQUEST_ID} reported_by_referrer`,
    }));
  });

  it("answers 400 for an invalid or zero request id without calling the service", async () => {
    const h = makeApp();
    for (const id of ["0", "abc", "1.5", "-1", "99999999999999999999"]) {
      const res = await getProof(h.app, id);
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: "Invalid referral request", code: "invalid_referral_request"});
    }
    expect(h.status).not.toHaveBeenCalled();
    expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.ats_proof_status", outcome: "denied" }));
  });

  it("maps the service's closed errors to their own status and plain message", async () => {
    const notFound = makeApp({ statusError: new AtsProofServiceError(404, "This receipt status is not available") });
    const res404 = await getProof(notFound.app);
    expect(res404.status).toBe(404);
    expect(res404.body).toEqual({ error: "This receipt status is not available", code: "request_not_found"});
    expect(notFound.events).toContainEqual(expect.objectContaining({ action: "agent.ats_proof_status", outcome: "denied" }));
    const unavailable = makeApp({ statusError: new AtsProofServiceError(503, "This referral request is unavailable right now") });
    const res503 = await getProof(unavailable.app);
    expect(res503.status).toBe(503);
    expect(res503.body).toEqual({ error: UNAVAILABLE, code: "ats_proof_unavailable" });
    expect(unavailable.events).toContainEqual(expect.objectContaining({ action: "agent.ats_proof_status", outcome: "failure" }));
  });

  it("answers 503 with a plain message when the service throws an unexpected error and never leaks driver text", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const h = makeApp({ statusError: new Error("driver failed at secret-provider-token") });
    const res = await getProof(h.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: UNAVAILABLE, code: "ats_proof_unavailable"});
    expect(JSON.stringify(res.body)).not.toContain("secret-provider-token");
    expect(errorSpy.mock.calls.flat().join(" ")).not.toContain("secret-provider-token");
    expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.ats_proof_status", outcome: "failure" }));
  });
});

describe("POST /api/agent/v1/requests/:requestId/ats-proof (D-443 (2), AGENT-ACT-ats-proof)", () => {
  it("needs the send scope and never calls the service without it", async () => {
    const h = makeApp({ grant: grantFor({ canSend: false }) });
    const res = await postProof(h.app);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: AGENT_ERROR.atsProofScope, code: "ats_proof_scope"});
    expect(h.upload).not.toHaveBeenCalled();
    expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.ats_proof_upload", outcome: "denied" }));
  });

  it("uploads a bounded .eml receipt and answers the same status view with an audit event that carries no email content", async () => {
    const h = makeApp();
    const res = await postProof(h.app);
    expect(res.status).toBe(200);
    expect(h.upload).toHaveBeenCalledTimes(1);
    const [userId, requestId, bytes] = h.upload.mock.calls[0] as [number, number, Uint8Array];
    expect(userId).toBe(7);
    expect(requestId).toBe(REQUEST_ID);
    expect(Buffer.isBuffer(bytes) || bytes instanceof Uint8Array).toBe(true);
    expect(Buffer.from(bytes).equals(RECEIPT_EMAIL)).toBe(true);
    expect(res.body).toEqual(CONFIRMED);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(h.events).toContainEqual(expect.objectContaining({
      action: "agent.ats_proof_upload", outcome: "success", detail: `request ${REQUEST_ID} confirmed_from_ats_receipt`,
    }));
    const audited = JSON.stringify(h.events);
    expect(audited).not.toMatch(/candidate@example|no-reply@greenhouse|Referral submitted|greenhouse\.io|Greenhouse referral receipt/i);
  });

  it("maps a closed refusal and an unavailable verifier with the person's statuses and plain messages", async () => {
    const refused = makeApp({ uploadResult: { outcome: "refusal", reason: "company_mismatch", status: 422 } });
    const res422 = await postProof(refused.app);
    expect(res422.status).toBe(422);
    expect(res422.body).toEqual({ verified: false, reason: "company_mismatch" });
    expect(refused.events).toContainEqual(expect.objectContaining({
      action: "agent.ats_proof_upload", outcome: "denied", detail: `request ${REQUEST_ID} company_mismatch`,
    }));
    const unavailable = makeApp({ uploadResult: { outcome: "refusal", reason: "verification_unavailable", status: 503 } });
    const res503 = await postProof(unavailable.app);
    expect(res503.status).toBe(503);
    expect(res503.body).toEqual({ verified: false, reason: "verification_unavailable" });
    expect(unavailable.events).toContainEqual(expect.objectContaining({ action: "agent.ats_proof_upload", outcome: "failure" }));
  });

  it("maps the service's typed errors with the same statuses and plain messages", async () => {
    const digest = makeApp({ uploadResult: { outcome: "error", status: 409, error: "This receipt cannot be used for this referral" } });
    const res409 = await postProof(digest.app);
    expect(res409.status).toBe(409);
    expect(res409.body).toEqual({ error: "This receipt cannot be used for this referral", code: "ats_receipt_conflict"});
    const notYours = makeApp({ uploadResult: { outcome: "error", status: 404, error: "This referral request is not available" } });
    const res404 = await postProof(notYours.app);
    expect(res404.status).toBe(404);
    expect(res404.body).toEqual({ error: "This referral request is not available", code: "request_not_found" });
    const context = makeApp({ uploadResult: { outcome: "error", status: 400, error: "We could not check a receipt for this referral request" } });
    const res400 = await postProof(context.app);
    expect(res400.status).toBe(400);
    expect(res400.body).toEqual({ error: "We could not check a receipt for this referral request", code: "invalid_ats_receipt" });
    expect(digest.events).toContainEqual(expect.objectContaining({ action: "agent.ats_proof_upload", outcome: "denied" }));
  });

  it("answers 400 for an invalid request id, an empty body or a non-raw body without calling the service", async () => {
    const h = makeApp();
    const badId = await postProof(h.app, "0");
    expect(badId.status).toBe(400);
    expect(badId.body).toEqual({ error: "Invalid referral request", code: "invalid_referral_request"});
    const empty = await postProof(h.app, REQUEST_ID, null);
    expect(empty.status).toBe(400);
    expect(empty.body).toEqual({ error: "Upload an ATS email receipt (.eml)", code: "ats_receipt_required"});
    const json = await postProof(h.app, REQUEST_ID, { note: "not an email" });
    expect(json.status).toBe(400);
    expect(json.body).toEqual({ error: "Upload an ATS email receipt (.eml)", code: "ats_receipt_required"});
    expect(h.upload).not.toHaveBeenCalled();
  });

  it("refuses an email over the 1 MB limit with the person's plain 413 message before calling the service", async () => {
    const h = makeApp();
    const res = await postProof(h.app, REQUEST_ID, BIG_EMAIL);
    expect(res.status).toBe(413);
    expect(res.body).toEqual({ error: "That email is too large", code: "email_too_large"});
    expect(h.upload).not.toHaveBeenCalled();
  });

  it("answers 503 with a plain message when the service throws an unexpected error and never leaks driver text", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const h = makeApp({ uploadError: new Error("driver failed at secret-provider-token") });
    const res = await postProof(h.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: UNAVAILABLE, code: "ats_proof_unavailable"});
    expect(JSON.stringify(res.body)).not.toContain("secret-provider-token");
    expect(errorSpy.mock.calls.flat().join(" ")).not.toContain("secret-provider-token");
    expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.ats_proof_upload", outcome: "failure" }));
  });
});
