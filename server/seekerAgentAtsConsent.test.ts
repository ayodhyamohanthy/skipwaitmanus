// AGENT-ACT-ats-consent (D-443 (2), D-863): an agent acting for a seeker can read the person's own
// ATS submission consent and allow or withdraw it through the exact same ATS employer submit service
// the person's /api/company-referrals/:requestId/ats-consent routes call. Any live grant may read;
// allowing the exact fields or withdrawing needs the existing send scope. The audit detail names only
// the request id — never the fields, company name or provider.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP } from "../shared/seekerAgents";
import { AtsSubmitError } from "./atsEmployerSubmit";
import { registerSeekerAgentRoutes, resetAgentCallWindowsForTest, type GrantRow, type SeekerAgentRouteDeps } from "./seekerAgentRoutes";

const NOW = new Date("2026-12-20T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "a".repeat(64);
const REQUEST_ID = 42;
const UNAVAILABLE = "This is unavailable right now. Try again shortly.";
const NOT_AVAILABLE = "This referral request is not available.";
const INVALID_INPUT = "Check the request and try again.";

const CONSENT = {
  state: "awaiting_seeker_consent" as const,
  companyName: "Xero",
  provider: "ashby" as const,
  fields: [
    { key: "full_name" as const, available: true },
    { key: "email" as const, available: true },
    { key: "phone" as const, available: true },
    { key: "resume" as const, available: true },
    { key: "note" as const, available: true },
  ],
  approvedFields: [] as string[],
  seekerApprovedAt: null as string | null,
  seekerWithdrawnAt: null as string | null,
  sentAt: null as string | null,
  errorCode: null as string | null,
};
const APPROVED = {
  ...CONSENT,
  state: "consented" as const,
  approvedFields: ["full_name", "email"],
  seekerApprovedAt: "2026-12-20T08:55:00.000Z",
};
const WITHDRAWN = {
  ...APPROVED,
  state: "withdrawn" as const,
  seekerWithdrawnAt: "2026-12-20T08:56:00.000Z",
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
  get: ReturnType<typeof vi.fn>;
  approve: ReturnType<typeof vi.fn>;
  withdraw: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  atsEnabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  atsConsentDep?: false;
  getResult?: unknown;
  getError?: unknown;
  approveResult?: unknown;
  approveError?: unknown;
  withdrawResult?: unknown;
  withdrawError?: unknown;
} = {}): Harness {
  const events: Harness["events"] = [];
  const get = vi.fn(async () => {
    if (options.getError) throw options.getError;
    return options.getResult ?? CONSENT;
  });
  const approve = vi.fn(async () => {
    if (options.approveError) throw options.approveError;
    return options.approveResult ?? APPROVED;
  });
  const withdraw = vi.fn(async () => {
    if (options.withdrawError) throw options.withdrawError;
    return options.withdrawResult ?? WITHDRAWN;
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
    ...(options.atsConsentDep === false ? {} : {
      atsConsent: {
        enabled: () => options.atsEnabled ?? true,
        get: get as unknown as NonNullable<SeekerAgentRouteDeps["atsConsent"]>["get"],
        approve: approve as unknown as NonNullable<SeekerAgentRouteDeps["atsConsent"]>["approve"],
        withdraw: withdraw as unknown as NonNullable<SeekerAgentRouteDeps["atsConsent"]>["withdraw"],
      },
    }),
  });
  return { app, events, get, approve, withdraw, findGrantByKeyHash };
}

afterEach(() => { resetAgentCallWindowsForTest(); vi.restoreAllMocks(); });

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const getConsent = (app: express.Express, id: string | number = REQUEST_ID, key = KEY) =>
  request(app).get(`/api/agent/v1/requests/${id}/ats-consent`).set("Authorization", `Bearer ${key}`);
const postConsent = (app: express.Express, id: string | number = REQUEST_ID, body: unknown = { approvedFields: ["full_name", "email"] }) =>
  auth(request(app).post(`/api/agent/v1/requests/${id}/ats-consent`)).send(body as object);
const postWithdraw = (app: express.Express, id: string | number = REQUEST_ID) =>
  auth(request(app).post(`/api/agent/v1/requests/${id}/ats-consent/withdraw`)).send({});

describe("agent ATS consent routes: switches and grant checks (D-443 (2), D-863)", () => {
  it("answers 404 before identity or store work when the agent switch is off", async () => {
    const h = makeApp({ enabled: false });
    for (const res of [await getConsent(h.app), await postConsent(h.app), await postWithdraw(h.app)]) {
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ error: "Not found", code: "not_found"});
    }
    expect(h.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(h.get).not.toHaveBeenCalled();
    expect(h.approve).not.toHaveBeenCalled();
    expect(h.withdraw).not.toHaveBeenCalled();
    expect(h.events).toEqual([]);
  });

  it("answers 404 before identity or store work when the ATS employer submit switch is off", async () => {
    const h = makeApp({ atsEnabled: false });
    for (const res of [await getConsent(h.app), await postConsent(h.app), await postWithdraw(h.app)]) {
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ error: "Not found", code: "not_found"});
    }
    expect(h.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(h.get).not.toHaveBeenCalled();
    expect(h.approve).not.toHaveBeenCalled();
    expect(h.withdraw).not.toHaveBeenCalled();
    expect(h.events).toEqual([]);
  });

  it("refuses revoked, expired and paused grants and calls over the per-grant cap as existing agent routes do", async () => {
    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    const revokedRes = await getConsent(revoked.app);
    expect(revokedRes.status).toBe(401);
    expect(revokedRes.body.error).toBe(AGENT_ERROR.revoked);
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) });
    expect((await postConsent(expired.app)).body.error).toBe(AGENT_ERROR.expired);
    const paused = makeApp({ paused: true });
    const pausedRes = await postWithdraw(paused.app);
    expect(pausedRes.status).toBe(403);
    expect(pausedRes.body.error).toBe(AGENT_ERROR.paused);
    expect(paused.withdraw).not.toHaveBeenCalled();
    const capped = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) expect((await getConsent(capped.app)).status).toBe(200);
    const over = await getConsent(capped.app);
    expect(over.status).toBe(429);
    expect(over.body.error).toBe(AGENT_ERROR.rateLimited);
  });

  it("answers 503 with a plain message when the ATS consent dep is not wired", async () => {
    const h = makeApp({ atsConsentDep: false });
    const res = await getConsent(h.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: UNAVAILABLE, code: "unavailable"});
    expect((await postConsent(h.app)).status).toBe(503);
    expect((await postWithdraw(h.app)).status).toBe(503);
  });

  it("applies the 30-per-minute route limiter with Retry-After beside the per-grant cap", async () => {
    const h = makeApp();
    let nextId = 100;
    h.findGrantByKeyHash.mockImplementation(async () => grantFor({ id: nextId++ }));
    for (let i = 0; i < 30; i += 1) expect((await getConsent(h.app)).status).toBe(200);
    const over = await getConsent(h.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
    expect(over.headers["retry-after"]).toBeDefined();
  });
});

describe("GET /api/agent/v1/requests/:requestId/ats-consent (D-443 (2), D-863)", () => {
  it("lets any live grant read only the grant owner's own consent view", async () => {
    const h = makeApp({ grant: grantFor({ canSend: false }) });
    const res = await getConsent(h.app);
    expect(res.status).toBe(200);
    expect(h.get).toHaveBeenCalledTimes(1);
    expect(h.get).toHaveBeenCalledWith(7, REQUEST_ID);
    expect(res.body).toEqual({ consent: CONSENT });
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.ats_consent_read", outcome: "success", detail: `request ${REQUEST_ID}` }));
  });

  it("answers 404 for an invalid or zero request id without calling the service", async () => {
    const h = makeApp();
    for (const id of ["0", "abc", "1.5", "-1", "99999999999999999999"]) {
      const res = await getConsent(h.app, id);
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ error: NOT_AVAILABLE, code: "not_found" });
    }
    expect(h.get).not.toHaveBeenCalled();
    expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.ats_consent_read", outcome: "denied" }));
  });

  it("maps the service's closed errors to their own status and plain message", async () => {
    const notFound = makeApp({ getError: new AtsSubmitError("not_found") });
    const res404 = await getConsent(notFound.app);
    expect(res404.status).toBe(404);
    expect(res404.body).toEqual({ error: "Not found.", code: "not_found" });
    const unavailable = makeApp({ getError: new AtsSubmitError("temporarily_unavailable") });
    const res503 = await getConsent(unavailable.app);
    expect(res503.status).toBe(503);
    expect(res503.body).toEqual({ error: UNAVAILABLE, code: "temporarily_unavailable" });
    expect(unavailable.events).toContainEqual(expect.objectContaining({ action: "agent.ats_consent_read", outcome: "failure" }));
  });

  it("answers 503 with a plain message when the service throws an unexpected error and never leaks driver text", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const h = makeApp({ getError: new Error("driver failed at secret-provider-token") });
    const res = await getConsent(h.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: UNAVAILABLE, code: "unavailable"});
    expect(JSON.stringify(res.body)).not.toContain("secret-provider-token");
    expect(errorSpy.mock.calls.flat().join(" ")).not.toContain("secret-provider-token");
    expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.ats_consent_read", outcome: "failure" }));
  });
});

describe("POST /api/agent/v1/requests/:requestId/ats-consent (D-443 (2), D-863)", () => {
  it("needs the send scope and never calls the service without it", async () => {
    const h = makeApp({ grant: grantFor({ canSend: false }) });
    const res = await postConsent(h.app);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: AGENT_ERROR.atsConsentScope, code: "ats_consent_scope"});
    expect(h.approve).not.toHaveBeenCalled();
    expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.ats_consent_approve", outcome: "denied" }));
  });

  it("approves the exact fields with the grant owner's actor and answers the same consent view", async () => {
    const h = makeApp();
    const res = await postConsent(h.app, REQUEST_ID, { approvedFields: ["full_name", "email", "resume"] });
    expect(res.status).toBe(200);
    expect(h.approve).toHaveBeenCalledTimes(1);
    expect(h.approve).toHaveBeenCalledWith(7, REQUEST_ID, { approvedFields: ["full_name", "email", "resume"] });
    expect(res.body).toEqual({ consent: APPROVED });
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.ats_consent_approve", outcome: "success", detail: `request ${REQUEST_ID}` }));
  });

  it("rejects an invalid body with the person's plain message before calling the service", async () => {
    const h = makeApp();
    for (const body of [{}, { approvedFields: [] }, { approvedFields: ["nope"] }, { approvedFields: ["full_name", "email"], extra: 1 }, { approvedFields: "full_name" }]) {
      const res = await postConsent(h.app, REQUEST_ID, body);
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: INVALID_INPUT, code: "invalid_input" });
    }
    expect(h.approve).not.toHaveBeenCalled();
    expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.ats_consent_approve", outcome: "denied" }));
  });

  it("answers 404 for an invalid or zero request id without calling the service", async () => {
    const h = makeApp();
    for (const id of ["0", "abc", "1.5"]) {
      const res = await postConsent(h.app, id);
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ error: NOT_AVAILABLE, code: "not_found" });
    }
    expect(h.approve).not.toHaveBeenCalled();
  });

  it("maps the service's closed errors to their own status and plain message", async () => {
    const cases: Array<[ConstructorParameters<typeof AtsSubmitError>[0], number, string]> = [
      ["invalid_input", 400, INVALID_INPUT],
      ["validation_failed", 400, "We couldn't send this referral: a required detail didn't match the ATS form."],
      ["not_found", 404, "Not found."],
      ["request_not_accepted", 409, "This request is not active, so it can't be sent to the ATS."],
      ["consent_conflict", 409, "The seeker's consent was already recorded for different fields."],
      ["duplicate_application", 409, "The ATS already has an application for this job."],
      ["provider_unsupported", 409, "This ATS connection cannot record an attributed referral."],
      ["connection_not_active", 409, "We couldn't confirm the connection. The company needs to reconnect the ATS."],
      ["scope_missing", 503, "We couldn't confirm the connection. The company needs to reconnect the ATS with the required permissions."],
      ["temporarily_unavailable", 503, UNAVAILABLE],
    ];
    for (const [code, status, message] of cases) {
      const h = makeApp({ approveError: new AtsSubmitError(code) });
      const res = await postConsent(h.app);
      expect(res.status, code).toBe(status);
      expect(res.body, code).toEqual({ error: message, code });
      expect(h.events, code).toContainEqual(expect.objectContaining({ action: "agent.ats_consent_approve", outcome: code === "temporarily_unavailable" ? "failure" : "denied" }));
    }
  });

  it("answers 503 with a plain message when the service throws an unexpected error", async () => {
    const h = makeApp({ approveError: new Error("driver failed") });
    const res = await postConsent(h.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: UNAVAILABLE, code: "unavailable"});
    expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.ats_consent_approve", outcome: "failure" }));
  });
});

describe("POST /api/agent/v1/requests/:requestId/ats-consent/withdraw (D-443 (2), D-863)", () => {
  it("needs the send scope and never calls the service without it", async () => {
    const h = makeApp({ grant: grantFor({ canSend: false }) });
    const res = await postWithdraw(h.app);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: AGENT_ERROR.atsConsentScope, code: "ats_consent_scope"});
    expect(h.withdraw).not.toHaveBeenCalled();
    expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.ats_consent_withdraw", outcome: "denied" }));
  });

  it("withdraws the grant owner's consent and answers the withdrawn view", async () => {
    const h = makeApp();
    const res = await postWithdraw(h.app);
    expect(res.status).toBe(200);
    expect(h.withdraw).toHaveBeenCalledTimes(1);
    expect(h.withdraw).toHaveBeenCalledWith(7, REQUEST_ID);
    expect(res.body).toEqual({ consent: WITHDRAWN });
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.ats_consent_withdraw", outcome: "success", detail: `request ${REQUEST_ID}` }));
  });

  it("answers 404 for an invalid request id and maps the service's closed errors", async () => {
    const invalid = makeApp();
    const bad = await postWithdraw(invalid.app, "0");
    expect(bad.status).toBe(404);
    expect(bad.body).toEqual({ error: NOT_AVAILABLE, code: "not_found" });
    expect(invalid.withdraw).not.toHaveBeenCalled();
    const notFound = makeApp({ withdrawError: new AtsSubmitError("not_found") });
    const res404 = await postWithdraw(notFound.app);
    expect(res404.status).toBe(404);
    expect(res404.body).toEqual({ error: "Not found.", code: "not_found" });
    const unavailable = makeApp({ withdrawError: new AtsSubmitError("temporarily_unavailable") });
    const res503 = await postWithdraw(unavailable.app);
    expect(res503.status).toBe(503);
    expect(res503.body).toEqual({ error: UNAVAILABLE, code: "temporarily_unavailable" });
  });

  it("answers 503 with a plain message when the service throws an unexpected error", async () => {
    const h = makeApp({ withdrawError: new Error("driver failed") });
    const res = await postWithdraw(h.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: UNAVAILABLE, code: "unavailable"});
    expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.ats_consent_withdraw", outcome: "failure" }));
  });
});

describe("agent ATS consent audit detail (D-443 (2), D-863)", () => {
  it("records only the request id, never the fields, company name or provider", async () => {
    const h = makeApp();
    await getConsent(h.app);
    await postConsent(h.app, REQUEST_ID, { approvedFields: ["full_name", "email", "phone", "resume", "note"] });
    await postWithdraw(h.app);
    expect(h.events.length).toBeGreaterThanOrEqual(3);
    for (const event of h.events) {
      expect(event.detail).toBe(`request ${REQUEST_ID}`);
      expect(JSON.stringify(event)).not.toContain("Xero");
      expect(JSON.stringify(event)).not.toContain("ashby");
      expect(JSON.stringify(event)).not.toContain("full_name");
    }
  });
});
