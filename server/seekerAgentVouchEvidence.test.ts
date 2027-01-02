// AGENT-ACT-vouch-evidence (D-443 (2), D-858): an agent acting for a seeker lists, starts a code,
// verifies and removes the person's own verified past employers through the same store, code TTL,
// attempt lock, 5-employer cap, domain-only storage and owner scope the person's own Settings ->
// Verified employers routes use. Any live grant reads; starting a code, verifying it and removing
// one need the existing `send` scope; every call records one audit event whose detail carries only
// the employer or verification id, never the work email, company name or domain.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AGENT_ERROR, AGENT_HOURLY_CALL_CAP, agentVerifiedEmployerCodeResponseSchema,
  agentVerifiedEmployerRemoveResponseSchema, agentVerifiedEmployersResponseSchema,
  agentVerifiedEmployerVerifyResponseSchema,
} from "../shared/seekerAgents";
import {
  AgentVouchEvidenceError, registerSeekerAgentRoutes, resetAgentCallWindowsForTest,
  type GrantRow, type SeekerAgentRouteDeps,
} from "./seekerAgentRoutes";
import { VouchEvidenceStoreError, type VouchStoreErrorCode } from "./vouchEvidenceStore";

const NOW = new Date("2026-12-20T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "a".repeat(64);

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "hunt-bot", keyPrefix: "swa_aaaa", canLookup: true, canDraft: true, canSend: false, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

const EMPLOYER = { id: 31, companyName: "Acme", emailDomain: "acme.com", verifiedAt: "2026-12-20T08:00:00.000Z" };
const VERIFICATION_ID = "3f0c1a2b-4d5e-4f60-8a7b-9c0d1e2f3a4b";
const CODE_BODY = { companyName: "Acme", email: "avery@acme.com" };
const VERIFY_BODY = { verificationId: VERIFICATION_ID, code: "123456" };

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null }>;
  list: ReturnType<typeof vi.fn>;
  createCode: ReturnType<typeof vi.fn>;
  verifyCode: ReturnType<typeof vi.fn>;
  remove: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  vouchEnabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  vouchDep?: false;
  listResult?: unknown[];
  listError?: unknown;
  createResult?: { verificationId: string };
  createError?: unknown;
  verifyResult?: { id: number; companyName: string; emailDomain: string; verifiedAt: string };
  verifyError?: unknown;
  removeError?: unknown;
} = {}): Harness {
  const events: Harness["events"] = [];
  const list = vi.fn(async () => {
    if (options.listError) throw options.listError;
    return options.listResult ?? [EMPLOYER];
  });
  const createCode = vi.fn(async (_userId: number, _input: { companyName: string; email: string }) => {
    if (options.createError) throw options.createError;
    return options.createResult ?? { verificationId: VERIFICATION_ID };
  });
  const verifyCode = vi.fn(async (_userId: number, _input: { verificationId: string; code: string }) => {
    if (options.verifyError) throw options.verifyError;
    return options.verifyResult ?? EMPLOYER;
  });
  const remove = vi.fn(async (_userId: number, _employerId: number) => {
    if (options.removeError) throw options.removeError;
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
    ...(options.vouchDep === false ? {} : {
      vouchEvidence: {
        enabled: () => options.vouchEnabled ?? true,
        list: list as unknown as NonNullable<SeekerAgentRouteDeps["vouchEvidence"]>["list"],
        createCode: createCode as unknown as NonNullable<SeekerAgentRouteDeps["vouchEvidence"]>["createCode"],
        verifyCode: verifyCode as unknown as NonNullable<SeekerAgentRouteDeps["vouchEvidence"]>["verifyCode"],
        remove: remove as unknown as NonNullable<SeekerAgentRouteDeps["vouchEvidence"]>["remove"],
      },
    }),
  });
  return { app, events, list, createCode, verifyCode, remove, findGrantByKeyHash };
}

afterEach(() => resetAgentCallWindowsForTest());

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const codeRequest = (app: express.Express, body: unknown = CODE_BODY) => auth(request(app).post("/api/agent/v1/verified-employers/code")).send(body);
const verifyRequest = (app: express.Express, body: unknown = VERIFY_BODY) => auth(request(app).post("/api/agent/v1/verified-employers/verify")).send(body);
const removeRequest = (app: express.Express, id: string | number = 31) => auth(request(app).delete(`/api/agent/v1/verified-employers/${id}`));

describe("agent verified employers switches (D-443 (2), D-858)", () => {
  it("answers 404 while the agent switch is off, before identity or store work", async () => {
    const off = makeApp({ enabled: false });
    expect((await auth(request(off.app).get("/api/agent/v1/verified-employers"))).status).toBe(404);
    expect((await codeRequest(off.app)).status).toBe(404);
    expect((await verifyRequest(off.app)).status).toBe(404);
    expect((await removeRequest(off.app)).status).toBe(404);
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.list).not.toHaveBeenCalled();
    expect(off.createCode).not.toHaveBeenCalled();
    expect(off.verifyCode).not.toHaveBeenCalled();
    expect(off.remove).not.toHaveBeenCalled();
  });

  it("answers 404 while the evidence switch is off, before identity or store work", async () => {
    const off = makeApp({ vouchEnabled: false });
    expect((await auth(request(off.app).get("/api/agent/v1/verified-employers"))).status).toBe(404);
    expect((await codeRequest(off.app)).status).toBe(404);
    expect((await verifyRequest(off.app)).status).toBe(404);
    expect((await removeRequest(off.app)).status).toBe(404);
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.list).not.toHaveBeenCalled();
    expect(off.createCode).not.toHaveBeenCalled();
    expect(off.verifyCode).not.toHaveBeenCalled();
    expect(off.remove).not.toHaveBeenCalled();
  });

  it("answers 503 with a plain fallback when the dep is not wired", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }), vouchDep: false });
    const list = await auth(request(app.app).get("/api/agent/v1/verified-employers"));
    expect(list.status).toBe(503);
    expect(list.body).toEqual({ error: "Your verified employers are unavailable right now. Try again in a moment.", code: "verified_employers_unavailable"});
    const code = await codeRequest(app.app);
    expect(code.status).toBe(503);
    expect(code.body).toEqual({ error: "We could not send a code right now. Try again.", code: "vouch_code_send_unavailable"});
    const verify = await verifyRequest(app.app);
    expect(verify.status).toBe(503);
    expect(verify.body).toEqual({ error: "We could not verify that code right now. Try again.", code: "vouch_verify_unavailable"});
    const remove = await removeRequest(app.app);
    expect(remove.status).toBe(503);
    expect(remove.body).toEqual({ error: "We could not remove that verified employer right now. Try again.", code: "verified_employer_remove_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.verified_employers_list", outcome: "failure" }));
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.verified_employer_code", outcome: "failure" }));
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.verified_employer_verify", outcome: "failure" }));
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.verified_employer_remove", outcome: "failure" }));
  });
});

describe("GET /api/agent/v1/verified-employers (D-443 (2), D-858)", () => {
  it("lets any live grant list only the grant owner's own verified employers", async () => {
    const app = makeApp({ grant: grantFor({ canDraft: false, canSend: false, canLookup: false }) });
    const res = await auth(request(app.app).get("/api/agent/v1/verified-employers"));
    expect(res.status).toBe(200);
    expect(agentVerifiedEmployersResponseSchema.parse(res.body)).toEqual({ employers: [EMPLOYER] });
    expect(app.list).toHaveBeenCalledWith(7);
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.verified_employers_list", outcome: "success", userId: 7, grantId: 1 }));
    expect(JSON.stringify(app.events)).not.toMatch(/acme|Acme|avery@/);
  });

  it("never returns extra fields or a raw work email even if the store row carries them", async () => {
    const app = makeApp({ listResult: [{ ...EMPLOYER, createdAt: "2026-12-20T08:00:00.000Z", email: "avery@acme.com" }] });
    const res = await auth(request(app.app).get("/api/agent/v1/verified-employers"));
    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body)).not.toMatch(/createdAt|avery@/);
    expect(agentVerifiedEmployersResponseSchema.parse(res.body)).toEqual({ employers: [EMPLOYER] });
  });

  it("answers 503 with a plain fallback when the store fails and records a failure", async () => {
    const app = makeApp({ listError: new Error("Database unavailable") });
    const res = await auth(request(app.app).get("/api/agent/v1/verified-employers"));
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: "We could not load your verified employers", code: "verified_employers_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.verified_employers_list", outcome: "failure" }));
  });
});

describe("POST /api/agent/v1/verified-employers/code (D-443 (2), D-858)", () => {
  it("starts a code with the exact validated input and grant.userId and answers the verification id", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }) });
    const res = await codeRequest(app.app, { companyName: "  Acme  ", email: "  Avery@Acme.com " });
    expect(res.status).toBe(200);
    expect(agentVerifiedEmployerCodeResponseSchema.parse(res.body)).toEqual({ verificationId: VERIFICATION_ID });
    expect(app.createCode).toHaveBeenCalledWith(7, { companyName: "Acme", email: "avery@acme.com" });
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.verified_employer_code", outcome: "success", detail: `verification ${VERIFICATION_ID}` }));
    expect(JSON.stringify(app.events)).not.toMatch(/acme|Acme|avery@/);
  });

  it("refuses a grant without the send scope with 403 and never calls the store", async () => {
    const app = makeApp({ grant: grantFor({ canSend: false }) });
    for (const res of [await codeRequest(app.app), await verifyRequest(app.app), await removeRequest(app.app)]) {
      expect(res.status).toBe(403);
      expect(res.body).toEqual({ error: AGENT_ERROR.vouchScope, code: "vouch_scope"});
    }
    expect(app.createCode).not.toHaveBeenCalled();
    expect(app.verifyCode).not.toHaveBeenCalled();
    expect(app.remove).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.verified_employer_code", outcome: "denied", detail: AGENT_ERROR.vouchScope }));
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.verified_employer_verify", outcome: "denied", detail: AGENT_ERROR.vouchScope }));
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.verified_employer_remove", outcome: "denied", detail: AGENT_ERROR.vouchScope }));
  });

  it("answers 400 with the plain field message for an invalid body and never calls the store", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }) });
    for (const body of [{ companyName: "Acme", email: "avery@gmail.com" }, { companyName: "", email: "avery@acme.com" }, { companyName: "Acme" }, { companyName: "Acme", email: "avery@acme.com", extra: 1 }]) {
      const res = await codeRequest(app.app, body);
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/work email|plain text|Required|Unrecognized/i);
    }
    expect(app.createCode).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.verified_employer_code", outcome: "denied", detail: "invalid input" }));
  });

  it("maps a rate limit to 429 with Retry-After and retryAfterSeconds", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }), createError: new AgentVouchEvidenceError(429, "Too many code requests. Try again in a minute.", 42) });
    const res = await codeRequest(app.app);
    expect(res.status).toBe(429);
    expect(res.headers["retry-after"]).toBe("42");
    expect(res.body).toEqual({ error: "Too many code requests. Try again in a minute.", code: "vouch_code_rate_limited", retryAfterSeconds: 42 });
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.verified_employer_code", outcome: "denied" }));
  });

  it("maps a deliverable-domain refusal to 400 and a failed send to 503 with plain messages", async () => {
    const domain = makeApp({ grant: grantFor({ canSend: true }), createError: new AgentVouchEvidenceError(400, "We could not reach a mail server for that work email address. Check it and try again.") });
    const domainRes = await codeRequest(domain.app);
    expect(domainRes.status).toBe(400);
    expect(domainRes.body).toEqual({ error: "We could not reach a mail server for that work email address. Check it and try again.", code: "invalid_vouch_email"});

    resetAgentCallWindowsForTest();
    const send = makeApp({ grant: grantFor({ canSend: true }), createError: new AgentVouchEvidenceError(503, "We could not send the code email. Try again.") });
    const sendRes = await codeRequest(send.app);
    expect(sendRes.status).toBe(503);
    expect(sendRes.body).toEqual({ error: "We could not send the code email. Try again.", code: "vouch_code_send_unavailable" });
  });

  it("maps store errors to their own status and plain message", async () => {
    const limit = makeApp({ grant: grantFor({ canSend: true }), createError: new VouchEvidenceStoreError("employer_limit") });
    const limitRes = await codeRequest(limit.app);
    expect(limitRes.status).toBe(409);
    expect(limitRes.body).toEqual({ error: "You can verify up to 5 employers. Remove one before adding another.", code: "employer_limit"});
    expect(limit.events).toContainEqual(expect.objectContaining({ action: "agent.verified_employer_code", outcome: "denied", detail: "employer_limit" }));

    resetAgentCallWindowsForTest();
    const down = makeApp({ grant: grantFor({ canSend: true }), createError: new VouchEvidenceStoreError("temporarily_unavailable") });
    const downRes = await codeRequest(down.app);
    expect(downRes.status).toBe(503);
    expect(downRes.body).toEqual({ error: "We could not save this right now. Try again.", code: "temporarily_unavailable" });
  });
});

describe("POST /api/agent/v1/verified-employers/verify (D-443 (2), D-858)", () => {
  it("verifies the code with the exact input and grant.userId and answers the employer", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }) });
    const res = await verifyRequest(app.app);
    expect(res.status).toBe(200);
    expect(agentVerifiedEmployerVerifyResponseSchema.parse(res.body)).toEqual({ employer: EMPLOYER });
    expect(app.verifyCode).toHaveBeenCalledWith(7, VERIFY_BODY);
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.verified_employer_verify", outcome: "success", detail: "employer 31" }));
    expect(JSON.stringify(app.events)).not.toMatch(/acme|Acme|avery@/);
  });

  it("answers 400 with the plain code message for an invalid verification id or code and never calls the store", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }) });
    for (const body of [{ verificationId: "not-a-uuid", code: "123456" }, { verificationId: VERIFICATION_ID, code: "12345" }, { verificationId: VERIFICATION_ID, code: "abcdef" }, { code: "123456" }]) {
      const res = await verifyRequest(app.app, body);
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: "Enter the 6-digit code we emailed you.", code: "vouch_code_required"});
    }
    expect(app.verifyCode).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.verified_employer_verify", outcome: "denied", detail: "invalid input" }));
  });

  it.each([
    ["code_invalid", 400, "That code is not correct. Check the 6 digits and try again."],
    ["code_expired", 410, "That code has expired. Send a new code."],
    ["code_locked", 429, "Too many wrong codes. Send a new code."],
    ["employer_limit", 409, "You can verify up to 5 employers. Remove one before adding another."],
    ["temporarily_unavailable", 503, "We could not save this right now. Try again."],
  ] as Array<[VouchStoreErrorCode, number, string]>)("maps %s to %i with its plain message", async (code, status, message) => {
    const app = makeApp({ grant: grantFor({ canSend: true }), verifyError: new VouchEvidenceStoreError(code) });
    const res = await verifyRequest(app.app);
    expect(res.status).toBe(status);
    expect(res.body).toEqual({ error: message, code });
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.verified_employer_verify", outcome: status < 500 ? "denied" : "failure", detail: code }));
  });
});

describe("DELETE /api/agent/v1/verified-employers/:employerId (D-443 (2), D-858)", () => {
  it("removes the grant owner's own employer and answers the removed id", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }) });
    const res = await removeRequest(app.app, 31);
    expect(res.status).toBe(200);
    expect(agentVerifiedEmployerRemoveResponseSchema.parse(res.body)).toEqual({ removed: true, id: 31 });
    expect(app.remove).toHaveBeenCalledWith(7, 31);
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.verified_employer_remove", outcome: "success", detail: "employer 31" }));
    expect(JSON.stringify(app.events)).not.toMatch(/acme|Acme|avery@/);
  });

  it("answers 404 with the plain message for an invalid employer id and never calls the store", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }) });
    for (const id of ["0", "abc", "-1", "2147483648", "9999999999"]) {
      const res = await removeRequest(app.app, id);
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ error: "That verified employer was not found.", code: "employer_not_found"});
    }
    expect(app.remove).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.verified_employer_remove", outcome: "denied", detail: "invalid employer" }));
  });

  it("answers 404 for another account's employer and 503 when the store is unavailable", async () => {
    const other = makeApp({ grant: grantFor({ canSend: true }), removeError: new VouchEvidenceStoreError("employer_not_found") });
    const otherRes = await removeRequest(other.app, 31);
    expect(otherRes.status).toBe(404);
    expect(otherRes.body).toEqual({ error: "That verified employer was not found.", code: "employer_not_found"});
    expect(other.events).toContainEqual(expect.objectContaining({ action: "agent.verified_employer_remove", outcome: "denied", detail: "employer_not_found" }));

    resetAgentCallWindowsForTest();
    const down = makeApp({ grant: grantFor({ canSend: true }), removeError: new VouchEvidenceStoreError("temporarily_unavailable") });
    const downRes = await removeRequest(down.app, 31);
    expect(downRes.status).toBe(503);
    expect(downRes.body).toEqual({ error: "We could not save this right now. Try again.", code: "temporarily_unavailable" });
    expect(down.events).toContainEqual(expect.objectContaining({ action: "agent.verified_employer_remove", outcome: "failure", detail: "temporarily_unavailable" }));
  });
});

describe("agent verified employers auth refusals (D-443 (2), D-858)", () => {
  it("refuses revoked, expired, paused and over-cap grants as the existing routes do", async () => {
    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW, canSend: true }) });
    expect((await auth(request(revoked.app).get("/api/agent/v1/verified-employers"))).status).toBe(401);
    expect((await codeRequest(revoked.app)).status).toBe(401);
    expect((await verifyRequest(revoked.app)).status).toBe(401);
    expect((await removeRequest(revoked.app)).status).toBe(401);
    expect(revoked.list).not.toHaveBeenCalled();
    expect(revoked.createCode).not.toHaveBeenCalled();
    expect(revoked.verifyCode).not.toHaveBeenCalled();
    expect(revoked.remove).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1), canSend: true }) });
    expect((await auth(request(expired.app).get("/api/agent/v1/verified-employers"))).status).toBe(401);
    expect((await codeRequest(expired.app)).status).toBe(401);
    expect(expired.list).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const paused = makeApp({ paused: true, grant: grantFor({ canSend: true }) });
    expect((await auth(request(paused.app).get("/api/agent/v1/verified-employers"))).status).toBe(403);
    expect((await codeRequest(paused.app)).status).toBe(403);
    expect(paused.list).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const capped = makeApp({ grant: grantFor({ canSend: true }) });
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) {
      expect((await auth(request(capped.app).get("/api/agent/v1/verified-employers"))).status).toBe(200);
    }
    const over = await auth(request(capped.app).get("/api/agent/v1/verified-employers"));
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
  });
});
