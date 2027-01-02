// AGENT-ACT-referrer-ats-send (D-443 (2)): an agent acting for a verified referrer under the person's
// own live grant can send that person's own accepted referral to the employer's connected ATS through
// the same `sendReferral` service the person's POST /api/company-referrals/:requestId/ats-submit route
// calls. Sending needs the `send` scope and a verified work email; the service owns the rules, lease
// and replay. The audit detail names only the request id — never the label, company, provider,
// fields, receipt, error code, sentAt or provider reference.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as seekerAgents from "../shared/seekerAgents";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP } from "../shared/seekerAgents";
import { AtsSubmitError } from "./atsEmployerSubmit";
import { registerAtsEmployerRoutes } from "./atsEmployerRoutes";
import { registerSeekerAgentRoutes, resetAgentCallWindowsForTest, type GrantRow, type SeekerAgentRouteDeps } from "./seekerAgentRoutes";

const NOW = new Date("2026-12-20T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "a".repeat(64);
const REQUEST_ID = 42;
const UNAVAILABLE = "This is unavailable right now. Try again shortly.";
const NOT_AVAILABLE = "This referral request is not available.";

const RECEIPT = {
  state: "sent",
  errorCode: null,
  sentAt: "2026-12-20T08:55:00.000Z",
  provider: "greenhouse",
  providerReference: "901",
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
  access: ReturnType<typeof vi.fn>;
  send: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  atsEnabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  dep?: false;
  noSend?: boolean;
  access?: unknown;
  accessError?: unknown;
  result?: unknown;
  sendError?: unknown;
} = {}): Harness {
  const events: Harness["events"] = [];
  const access = vi.fn(async () => {
    if (options.accessError) throw options.accessError;
    return "access" in options ? options.access : { verified: true };
  });
  const send = vi.fn(async () => {
    if (options.sendError) throw options.sendError;
    return options.result ?? RECEIPT;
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
        ...(options.noSend ? {} : { send: send as unknown as NonNullable<SeekerAgentRouteDeps["referrerAtsSubmit"]>["send"] }),
        get: (async () => { throw new Error("unused"); }) as unknown as NonNullable<SeekerAgentRouteDeps["referrerAtsSubmit"]>["get"],
      } as unknown as NonNullable<SeekerAgentRouteDeps["referrerAtsSubmit"]>,
    }),
  });
  return { app, events, access, send, findGrantByKeyHash };
}

afterEach(() => { resetAgentCallWindowsForTest(); vi.restoreAllMocks(); });

const postSubmit = (app: express.Express, id: string | number = REQUEST_ID, key = KEY) =>
  request(app).post(`/api/agent/v1/requests/${id}/ats-submit`).set("Authorization", `Bearer ${key}`).send({});

describe("POST /api/agent/v1/requests/:requestId/ats-submit: switches and grant checks (D-443 (2))", () => {
  it("answers 404 before identity or store work when the agent switch is off", async () => {
    const h = makeApp({ enabled: false });
    const res = await postSubmit(h.app);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ code: "not_found", error: "Not found" });
    expect(h.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(h.access).not.toHaveBeenCalled();
    expect(h.send).not.toHaveBeenCalled();
    expect(h.events).toEqual([]);
  });

  it("answers 404 before identity or store work when the ATS employer submit switch is off", async () => {
    const h = makeApp({ atsEnabled: false });
    const res = await postSubmit(h.app);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ code: "not_found", error: "Not found" });
    expect(h.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(h.access).not.toHaveBeenCalled();
    expect(h.send).not.toHaveBeenCalled();
    expect(h.events).toEqual([]);
  });

  it("refuses invalid, revoked, expired, paused and over-cap grants as existing agent routes do", async () => {
    const invalid = makeApp({ grant: undefined });
    const invalidRes = await postSubmit(invalid.app);
    expect(invalidRes.status).toBe(401);
    expect(invalidRes.body.error).toBe(AGENT_ERROR.badKey);
    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    const revokedRes = await postSubmit(revoked.app);
    expect(revokedRes.status).toBe(401);
    expect(revokedRes.body.error).toBe(AGENT_ERROR.revoked);
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) });
    expect((await postSubmit(expired.app)).body.error).toBe(AGENT_ERROR.expired);
    const paused = makeApp({ paused: true });
    const pausedRes = await postSubmit(paused.app);
    expect(pausedRes.status).toBe(403);
    expect(pausedRes.body.error).toBe(AGENT_ERROR.paused);
    expect(paused.send).not.toHaveBeenCalled();
    const capped = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) expect((await postSubmit(capped.app)).status).toBe(200);
    const over = await postSubmit(capped.app);
    expect(over.status).toBe(429);
    expect(over.body.error).toBe(AGENT_ERROR.rateLimited);
    expect(capped.send).toHaveBeenCalledTimes(AGENT_HOURLY_CALL_CAP);
  });

  it("answers 503 with a plain message when the dep is not wired", async () => {
    const h = makeApp({ dep: false });
    const res = await postSubmit(h.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ code: "referrer_ats_submit_unavailable", error: UNAVAILABLE });
    expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_ats_submit_sent", outcome: "failure", detail: `request ${REQUEST_ID}` }));
  });

  it("answers 503 with a plain message when the dep has no send function", async () => {
    const h = makeApp({ noSend: true });
    const res = await postSubmit(h.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ code: "referrer_ats_submit_unavailable", error: UNAVAILABLE });
    expect(h.access).not.toHaveBeenCalled();
    expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_ats_submit_sent", outcome: "failure", detail: `request ${REQUEST_ID}` }));
  });

  it("applies the 30-per-minute route limiter with Retry-After beside the per-grant cap", async () => {
    const h = makeApp();
    let nextId = 100;
    h.findGrantByKeyHash.mockImplementation(async () => grantFor({ id: nextId++ }));
    for (let i = 0; i < 30; i += 1) expect((await postSubmit(h.app)).status).toBe(200);
    const over = await postSubmit(h.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ code: "rate_limited", error: AGENT_ERROR.rateLimited });
    expect(over.headers["retry-after"]).toBeDefined();
  });
});

describe("POST /api/agent/v1/requests/:requestId/ats-submit: scope, access and id checks (D-443 (2))", () => {
  it("refuses a grant without the send scope and never touches the dep", async () => {
    expect(AGENT_ERROR.referrerAtsSendScope).toBe("This agent cannot send referrals to the ATS");
    const h = makeApp({ grant: grantFor({ canSend: false }) });
    const res = await postSubmit(h.app);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ code: "referrer_ats_send_scope", error: AGENT_ERROR.referrerAtsSendScope });
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(h.access).not.toHaveBeenCalled();
    expect(h.send).not.toHaveBeenCalled();
    expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_ats_submit_sent", outcome: "denied", detail: `request ${REQUEST_ID}` }));
  });

  it("answers the person route's neutral 404 for a malformed or zero request id without calling the dep", async () => {
    const h = makeApp();
    for (const id of ["0", "abc", "1.5", "-1", "99999999999999999999"]) {
      const res = await postSubmit(h.app, id);
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ error: NOT_AVAILABLE, code: "not_found" });
      expect(res.headers["cache-control"]).toBe("private, no-store");
    }
    expect(h.access).not.toHaveBeenCalled();
    expect(h.send).not.toHaveBeenCalled();
    expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_ats_submit_sent", outcome: "denied", detail: "invalid request id" }));
  });

  it("answers 403 referrerAtsSubmitUnverified and never sends when the grant owner has no verified work email", async () => {
    const h = makeApp({ access: null });
    const res = await postSubmit(h.app);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ code: "referrer_ats_submit_unverified", error: AGENT_ERROR.referrerAtsSubmitUnverified });
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(h.send).not.toHaveBeenCalled();
    expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_ats_submit_sent", outcome: "denied", detail: `request ${REQUEST_ID}` }));
  });

  it("always sends the grant owner's own request and ignores query parameters trying another account", async () => {
    const h = makeApp();
    const res = await request(h.app).post(`/api/agent/v1/requests/${REQUEST_ID}/ats-submit?userId=99&id=99`).set("Authorization", `Bearer ${KEY}`).send({});
    expect(res.status).toBe(200);
    expect(h.access).toHaveBeenCalledWith(7);
    expect(h.send).toHaveBeenCalledTimes(1);
    expect(h.send).toHaveBeenCalledWith(7, REQUEST_ID);
  });
});

describe("POST /api/agent/v1/requests/:requestId/ats-submit: payload, replay and errors (D-443 (2))", () => {
  it("sends once and answers 200 { receipt } with the strict five-field receipt and private no-store", async () => {
    const h = makeApp({ result: RECEIPT });
    const res = await postSubmit(h.app);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ receipt: RECEIPT });
    expect(Object.keys(res.body.receipt).sort()).toEqual(["errorCode", "provider", "providerReference", "sentAt", "state"]);
    expect(() => seekerAgents.agentReferrerAtsSendResponseSchema.parse(res.body)).not.toThrow();
    expect(h.send).toHaveBeenCalledTimes(1);
    expect(h.send).toHaveBeenCalledWith(7, REQUEST_ID);
    expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_ats_submit_sent", outcome: "success", detail: `request ${REQUEST_ID}` }));
  });

  it("needs no body and no Idempotency-Key header, and a replay answers the same stored receipt", async () => {
    const h = makeApp({ result: RECEIPT });
    const noBody = await request(h.app).post(`/api/agent/v1/requests/${REQUEST_ID}/ats-submit`).set("Authorization", `Bearer ${KEY}`);
    expect(noBody.status).toBe(200);
    const first = await postSubmit(h.app);
    const second = await postSubmit(h.app);
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(second.body).toEqual(first.body);
    expect(h.send).toHaveBeenNthCalledWith(1, 7, REQUEST_ID);
    expect(h.send).toHaveBeenNthCalledWith(2, 7, REQUEST_ID);
    expect(h.send).toHaveBeenNthCalledWith(3, 7, REQUEST_ID);
  });

  it("maps the service's closed errors to their own status, plain message and code", async () => {
    const cases: Array<[ConstructorParameters<typeof AtsSubmitError>[0], number, string]> = [
      ["seeker_consent_missing", 409, "The seeker has not allowed sending this referral yet."],
      ["referrer_not_matched", 409, "We couldn't confirm your employee record in the company's ATS."],
      ["provider_unsupported", 409, "This ATS connection cannot record an attributed referral."],
      ["connection_not_active", 409, "We couldn't confirm the connection. The company needs to reconnect the ATS."],
      ["not_found", 404, "Not found."],
      ["provider_unavailable", 503, "Something went wrong on the ATS side; we'll retry safely."],
    ];
    for (const [code, status, message] of cases) {
      const h = makeApp({ sendError: new AtsSubmitError(code) });
      const res = await postSubmit(h.app);
      expect(res.status, code).toBe(status);
      expect(res.headers["cache-control"], code).toBe("private, no-store");
      expect(res.body, code).toEqual({ error: message, code });
      expect(h.events, code).toContainEqual(expect.objectContaining({ action: "agent.referrer_ats_submit_sent", outcome: "denied", detail: `request ${REQUEST_ID}` }));
    }
    const unavailable = makeApp({ sendError: new AtsSubmitError("temporarily_unavailable") });
    const res503 = await postSubmit(unavailable.app);
    expect(res503.status).toBe(503);
    expect(res503.body).toEqual({ error: UNAVAILABLE, code: "temporarily_unavailable" });
    expect(unavailable.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_ats_submit_sent", outcome: "failure", detail: `request ${REQUEST_ID}` }));
  });

  it("answers 503 with a plain message when access or the service throws an unexpected error and never leaks driver text", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const fromSend = makeApp({ sendError: new Error("driver failed at secret-provider-token") });
    const resSend = await postSubmit(fromSend.app);
    expect(resSend.status).toBe(503);
    expect(resSend.body).toEqual({ code: "referrer_ats_submit_unavailable", error: UNAVAILABLE });
    expect(JSON.stringify(resSend.body)).not.toContain("secret-provider-token");
    expect(errorSpy.mock.calls.flat().join(" ")).not.toContain("secret-provider-token");
    expect(fromSend.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_ats_submit_sent", outcome: "failure", detail: `request ${REQUEST_ID}` }));
    const fromAccess = makeApp({ accessError: new Error("driver failed at access-secret") });
    const resAccess = await postSubmit(fromAccess.app);
    expect(resAccess.status).toBe(503);
    expect(resAccess.body).toEqual({ code: "referrer_ats_submit_unavailable", error: UNAVAILABLE });
    expect(fromAccess.send).not.toHaveBeenCalled();
  });

  it("answers typed 503 when the service receipt does not match the strict five-field schema", async () => {
    const h = makeApp({ result: { ...RECEIPT, extra: "leak" } });
    const res = await postSubmit(h.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ code: "referrer_ats_submit_unavailable", error: UNAVAILABLE });
    expect(JSON.stringify(res.body)).not.toContain("leak");
  });

  it("keeps the audit event to the outcome and request id only — never the provider, receipt, error code, sentAt or provider reference", async () => {
    const h = makeApp({ result: RECEIPT });
    await postSubmit(h.app);
    const line = JSON.stringify(h.events);
    expect(line).toContain("request 42");
    for (const secret of ["Xero", "greenhouse", "Greenhouse", "901", "2026-12-20T08:55:00.000Z", "providerReference", "errorCode", "sentAt"]) {
      expect(line).not.toContain(secret);
    }
  });
});

describe("person ATS submit route unchanged (D-443 (2))", () => {
  it("leaves POST /api/company-referrals/:requestId/ats-submit session-only and unchanged", async () => {
    const app = express();
    app.use(express.json());
    const personService = {
      getReferrerSubmitState: vi.fn(),
      sendReferral: vi.fn(),
      listConnections: vi.fn(),
      connect: vi.fn(),
      disconnect: vi.fn(),
      getSeekerConsent: vi.fn(),
      approveSeekerConsent: vi.fn(),
      withdrawSeekerConsent: vi.fn(),
    };
    registerAtsEmployerRoutes(app, { resolveIdentity: async () => undefined, service: personService as never });
    const res = await request(app).post(`/api/company-referrals/${REQUEST_ID}/ats-submit`).send({});
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: "Sign in to continue." });
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(personService.sendReferral).not.toHaveBeenCalled();
  });
});
