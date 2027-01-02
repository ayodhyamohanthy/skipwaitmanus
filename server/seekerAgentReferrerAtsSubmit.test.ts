// AGENT-ACT-referrer-ats-submit (D-443 (2), D-710000): an agent acting for a verified referrer can
// read the ATS referral status on an accepted referral through the exact same `getReferrerSubmitState`
// service the person's GET /api/company-referrals/:requestId/ats-submit route calls. Any live grant may
// read; no scope is needed. The send is the sibling POST route (AGENT-ACT-referrer-ats-send).
// The audit detail names only the request id — never the label, company, provider, preview or receipt.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { atsEmployerTruthLabels, type AtsEmployerTruthLabel } from "../shared/atsEmployerSubmit";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP, agentReferrerAtsSubmitResponseSchema } from "../shared/seekerAgents";
import { AtsSubmitError } from "./atsEmployerSubmit";
import { registerAtsEmployerRoutes } from "./atsEmployerRoutes";
import { registerSeekerAgentRoutes, resetAgentCallWindowsForTest, type GrantRow, type SeekerAgentRouteDeps } from "./seekerAgentRoutes";

const NOW = new Date("2026-12-20T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "a".repeat(64);
const REQUEST_ID = 42;
const UNAVAILABLE = "This is unavailable right now. Try again shortly.";
const NOT_AVAILABLE = "This referral request is not available.";

const viewFor = (label: AtsEmployerTruthLabel, extra: { provider?: "greenhouse" | "ashby" | null; preview?: unknown; receipt?: unknown } = {}) => ({
  label,
  copy: atsEmployerTruthLabels(label),
  provider: extra.provider ?? null,
  preview: extra.preview ?? null,
  receipt: extra.receipt ?? null,
});

const NOT_CONNECTED = viewFor({ state: "not_connected", companyName: "Xero" });
const AWAITING = viewFor({ state: "awaiting_seeker_consent", companyName: "Xero", provider: "greenhouse" }, { provider: "greenhouse" });
const PREVIEW = {
  fullName: "Asha Rao",
  email: "asha@example.com",
  phone: "+91 90000 00000",
  resumeFileName: "asha-rao-resume.pdf",
  note: "I have shipped checkout reliability work for five years.",
};
const READY = viewFor(
  { state: "ready_to_send", companyName: "Xero", provider: "greenhouse", seekerFirstName: "Asha" },
  { provider: "greenhouse", preview: PREVIEW },
);
const SENT = viewFor(
  { state: "sent_to_ats", companyName: "Xero", provider: "ashby", sentAt: "2026-12-20T08:55:00.000Z", providerReference: "ashby-ref-9" },
  { provider: "ashby", receipt: { state: "sent", sentAt: "2026-12-20T08:55:00.000Z", providerReference: "ashby-ref-9" } },
);

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "ats-bot", keyPrefix: "swa_aaaa", canLookup: true, canDraft: true, canSend: true, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null }>;
  access: ReturnType<typeof vi.fn>;
  get: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  atsEnabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  dep?: false;
  access?: unknown;
  accessError?: unknown;
  result?: unknown;
  getError?: unknown;
} = {}): Harness {
  const events: Harness["events"] = [];
  const access = vi.fn(async () => {
    if (options.accessError) throw options.accessError;
    return "access" in options ? options.access : { verified: true };
  });
  const get = vi.fn(async () => {
    if (options.getError) throw options.getError;
    return options.result ?? READY;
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
    ...(options.dep === false ? {} : {
      referrerAtsSubmit: {
        enabled: () => options.atsEnabled ?? true,
        access: access as unknown as NonNullable<SeekerAgentRouteDeps["referrerAtsSubmit"]>["access"],
        get: get as unknown as NonNullable<SeekerAgentRouteDeps["referrerAtsSubmit"]>["get"],
        send: (async () => { throw new Error("unused"); }) as unknown as NonNullable<SeekerAgentRouteDeps["referrerAtsSubmit"]>["send"],
      },
    }),
  });
  return { app, events, access, get, findGrantByKeyHash };
}

afterEach(() => { resetAgentCallWindowsForTest(); vi.restoreAllMocks(); });

const getSubmit = (app: express.Express, id: string | number = REQUEST_ID, key = KEY) =>
  request(app).get(`/api/agent/v1/requests/${id}/ats-submit`).set("Authorization", `Bearer ${key}`);

describe("GET /api/agent/v1/requests/:requestId/ats-submit: switches and grant checks (D-443 (2), D-710000)", () => {
  it("answers 404 before identity or store work when the agent switch is off", async () => {
    const h = makeApp({ enabled: false });
    const res = await getSubmit(h.app);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Not found", code: "not_found"});
    expect(h.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(h.access).not.toHaveBeenCalled();
    expect(h.get).not.toHaveBeenCalled();
    expect(h.events).toEqual([]);
  });

  it("answers 404 before identity or store work when the ATS employer submit switch is off", async () => {
    const h = makeApp({ atsEnabled: false });
    const res = await getSubmit(h.app);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Not found", code: "not_found"});
    expect(h.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(h.access).not.toHaveBeenCalled();
    expect(h.get).not.toHaveBeenCalled();
    expect(h.events).toEqual([]);
  });

  it("refuses invalid, revoked, expired, paused and over-cap grants as existing agent routes do", async () => {
    const invalid = makeApp({ grant: undefined });
    const invalidRes = await getSubmit(invalid.app);
    expect(invalidRes.status).toBe(401);
    expect(invalidRes.body.error).toBe(AGENT_ERROR.badKey);
    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    const revokedRes = await getSubmit(revoked.app);
    expect(revokedRes.status).toBe(401);
    expect(revokedRes.body.error).toBe(AGENT_ERROR.revoked);
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) });
    expect((await getSubmit(expired.app)).body.error).toBe(AGENT_ERROR.expired);
    const paused = makeApp({ paused: true });
    const pausedRes = await getSubmit(paused.app);
    expect(pausedRes.status).toBe(403);
    expect(pausedRes.body.error).toBe(AGENT_ERROR.paused);
    expect(paused.access).not.toHaveBeenCalled();
    expect(paused.get).not.toHaveBeenCalled();
    const capped = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) expect((await getSubmit(capped.app)).status).toBe(200);
    const over = await getSubmit(capped.app);
    expect(over.status).toBe(429);
    expect(over.body.error).toBe(AGENT_ERROR.rateLimited);
  });

  it("answers 503 with a plain message when the dep is not wired", async () => {
    const h = makeApp({ dep: false });
    const res = await getSubmit(h.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: UNAVAILABLE, code: "referrer_ats_submit_unavailable"});
    expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_ats_submit_read", outcome: "failure", detail: `request ${REQUEST_ID}` }));
  });

  it("applies the 30-per-minute route limiter with Retry-After beside the per-grant cap", async () => {
    const h = makeApp();
    let nextId = 100;
    h.findGrantByKeyHash.mockImplementation(async () => grantFor({ id: nextId++ }));
    for (let i = 0; i < 30; i += 1) expect((await getSubmit(h.app)).status).toBe(200);
    const over = await getSubmit(h.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
    expect(over.headers["retry-after"]).toBeDefined();
  });
});

describe("GET /api/agent/v1/requests/:requestId/ats-submit: access and authorization (D-443 (2), D-710000)", () => {
  it("answers 403 referrerAtsSubmitUnverified without loading when the grant owner has no verified work email", async () => {
    const h = makeApp({ access: null });
    const res = await getSubmit(h.app);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: AGENT_ERROR.referrerAtsSubmitUnverified, code: "referrer_ats_submit_unverified"});
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(h.get).not.toHaveBeenCalled();
    expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_ats_submit_read", outcome: "denied", detail: `request ${REQUEST_ID}` }));
  });

  it("lets any live grant, including a lookup/draft-only one, read only the grant owner's own request", async () => {
    const h = makeApp({ grant: grantFor({ canSend: false, canLookup: true, canDraft: true }) });
    const res = await getSubmit(h.app);
    expect(res.status).toBe(200);
    expect(h.access).toHaveBeenCalledWith(7);
    expect(h.get).toHaveBeenCalledTimes(1);
    expect(h.get).toHaveBeenCalledWith(7, REQUEST_ID);
    expect(res.body).toEqual({ submit: READY });
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_ats_submit_read", outcome: "success", detail: `request ${REQUEST_ID}` }));
  });

  it("ignores query parameters that try to reach another account's view", async () => {
    const h = makeApp();
    const res = await request(h.app).get(`/api/agent/v1/requests/${REQUEST_ID}/ats-submit?userId=99&id=99`).set("Authorization", `Bearer ${KEY}`);
    expect(res.status).toBe(200);
    expect(h.get).toHaveBeenCalledWith(7, REQUEST_ID);
  });

  it("answers the person route's neutral 404 for a malformed or zero request id without calling the service", async () => {
    const h = makeApp();
    for (const id of ["0", "abc", "1.5", "-1", "99999999999999999999"]) {
      const res = await getSubmit(h.app, id);
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ error: NOT_AVAILABLE, code: "not_found" });
    }
    expect(h.access).not.toHaveBeenCalled();
    expect(h.get).not.toHaveBeenCalled();
    expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_ats_submit_read", outcome: "denied" }));
  });
});

describe("GET /api/agent/v1/requests/:requestId/ats-submit: payload and errors (D-443 (2), D-710000)", () => {
  it("covers the closed truth labels: not_connected, awaiting_seeker_consent, ready_to_send with preview, sent_to_ats with receipt", async () => {
    for (const view of [NOT_CONNECTED, AWAITING, READY, SENT]) {
      const h = makeApp({ result: view });
      const res = await getSubmit(h.app);
      expect(res.status, `${view.label.state}: ${JSON.stringify(res.body)}`).toBe(200);
      expect(res.body).toEqual({ submit: view });
      expect(() => agentReferrerAtsSubmitResponseSchema.parse(res.body)).not.toThrow();
    }
  });

  it("rejects a preview beside any label other than ready_to_send", () => {
    for (const label of [NOT_CONNECTED.label, AWAITING.label, SENT.label]) {
      expect(() => agentReferrerAtsSubmitResponseSchema.parse({ submit: { ...SENT, label, preview: PREVIEW } })).toThrow();
    }
  });

  it("maps the service's closed errors to their own status and plain message", async () => {
    const notFound = makeApp({ getError: new AtsSubmitError("not_found") });
    const res404 = await getSubmit(notFound.app);
    expect(res404.status).toBe(404);
    expect(res404.body).toEqual({ error: "Not found.", code: "not_found" });
    expect(notFound.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_ats_submit_read", outcome: "denied", detail: `request ${REQUEST_ID}` }));
    const suspended = makeApp({ getError: new AtsSubmitError("identity_unavailable") });
    const res401 = await getSubmit(suspended.app);
    expect(res401.status).toBe(401);
    expect(res401.body).toEqual({ error: "Your account is not available for this right now.", code: "identity_unavailable" });
    const unavailable = makeApp({ getError: new AtsSubmitError("temporarily_unavailable") });
    const res503 = await getSubmit(unavailable.app);
    expect(res503.status).toBe(503);
    expect(res503.body).toEqual({ error: UNAVAILABLE, code: "temporarily_unavailable" });
    expect(unavailable.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_ats_submit_read", outcome: "failure", detail: `request ${REQUEST_ID}` }));
  });

  it("answers 503 with a plain message when access or the service throws an unexpected error and never leaks driver text", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const fromGet = makeApp({ getError: new Error("driver failed at secret-provider-token") });
    const resGet = await getSubmit(fromGet.app);
    expect(resGet.status).toBe(503);
    expect(resGet.body).toEqual({ error: UNAVAILABLE, code: "referrer_ats_submit_unavailable"});
    expect(JSON.stringify(resGet.body)).not.toContain("secret-provider-token");
    expect(errorSpy.mock.calls.flat().join(" ")).not.toContain("secret-provider-token");
    expect(fromGet.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_ats_submit_read", outcome: "failure", detail: `request ${REQUEST_ID}` }));
    const fromAccess = makeApp({ accessError: new Error("driver failed at access-secret") });
    const resAccess = await getSubmit(fromAccess.app);
    expect(resAccess.status).toBe(503);
    expect(resAccess.body).toEqual({ error: UNAVAILABLE, code: "referrer_ats_submit_unavailable"});
    expect(fromAccess.get).not.toHaveBeenCalled();
  });

  it("keeps the audit event to the outcome and request id only — never the label, company, provider, preview or receipt", async () => {
    const h = makeApp({ result: READY });
    await getSubmit(h.app);
    const line = JSON.stringify(h.events);
    expect(line).toContain("request 42");
    for (const secret of ["Xero", "greenhouse", "Greenhouse", "Asha", "asha@example.com", "resume", "ready_to_send", "Send Asha"]) {
      expect(line).not.toContain(secret);
    }
  });
});

describe("person ATS submit route and the agent send route (D-443 (2), D-710000)", () => {
  it("leaves GET /api/company-referrals/:requestId/ats-submit session-only and unchanged", async () => {
    const app = express();
    app.use(express.json());
    const personService = {
      getReferrerSubmitState: vi.fn(async () => READY),
      sendReferral: vi.fn(),
      listConnections: vi.fn(),
      connect: vi.fn(),
      disconnect: vi.fn(),
      getSeekerConsent: vi.fn(),
      approveSeekerConsent: vi.fn(),
      withdrawSeekerConsent: vi.fn(),
    };
    registerAtsEmployerRoutes(app, { resolveIdentity: async () => undefined, service: personService as never });
    const res = await request(app).get(`/api/company-referrals/${REQUEST_ID}/ats-submit`).set("Authorization", `Bearer ${KEY}`);
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: "Sign in to continue." });
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(personService.getReferrerSubmitState).not.toHaveBeenCalled();
  });

  it("serves the agent ATS submit send route with the send-scope refusal instead of the old 404", async () => {
    const h = makeApp({ grant: grantFor({ canSend: false }) });
    const res = await request(h.app).post(`/api/agent/v1/requests/${REQUEST_ID}/ats-submit`).set("Authorization", `Bearer ${KEY}`).send({});
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ code: "referrer_ats_send_scope", error: AGENT_ERROR.referrerAtsSendScope });
    expect(h.get).not.toHaveBeenCalled();
  });
});
