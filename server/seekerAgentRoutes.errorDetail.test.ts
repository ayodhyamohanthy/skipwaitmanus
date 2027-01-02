// AGENT-route-error-detail (issue #7608, D-1000000000000000000000): an unexpected failure answered directly by an
// agent route reports a closed error to Sentry (route template + reason) before the 5xx leaves, and marks the
// response reported so the D-212 finish hook does not send the same status twice. A designed refusal reports
// nothing, the client body is unchanged, and raw error text (document text, storage keys) never reaches Sentry.
import express from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AGENT_ERROR } from "../shared/seekerAgents";
import type { AgentPaymentRouteDeps } from "./agentPaymentGrants";
import { captureServerError } from "./sentry";
import {
  registerSeekerAgentRoutes, resetAgentCallWindowsForTest,
  type GrantRow, type SeekerAgentRouteDeps,
} from "./seekerAgentRoutes";

vi.mock("./sentry", () => ({ captureServerError: vi.fn(), isServerSentryActive: () => false }));

const NOW = new Date("2026-12-31T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "e".repeat(64);
const ROUTE = "/api/agent/v1/resume-autofill";
const CLOSED = { area: "agent_route", route: ROUTE, reason: "resumeAutofillUnavailable" };

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "autofill-bot", keyPrefix: "swa_eeee", canLookup: true, canDraft: true, canSend: false, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

function makeApp(options: {
  grant?: GrantRow | null;
  resumeAutofill?: SeekerAgentRouteDeps["resumeAutofill"];
} = {}) {
  const grant = options.grant === undefined ? grantFor() : options.grant;
  const store = {
    findGrantByKeyHash: vi.fn(async () => grant ?? undefined),
    getGrantForUser: vi.fn(async () => undefined),
    listEvents: vi.fn(async () => []),
    touchLastUsed: async () => undefined,
    isPaused: async () => false,
    recordEvent: async () => undefined,
  } as unknown as SeekerAgentRouteDeps["store"];
  const seen = { errorReported: false };
  const app = express();
  app.use(express.json());
  app.use((_req, res, next) => {
    res.once("finish", () => { seen.errorReported = res.locals.errorReported === true; });
    next();
  });
  registerSeekerAgentRoutes(app, {
    enabled: () => true,
    allowedUser: user => user === 7,
    resolveIdentity: async () => undefined,
    store,
    listCompanies: async () => [],
    prices: async () => ({}) as never,
    quoteCost: () => ({ level: 1, cost: 1 }),
    getCompanyDirectoryEntry: async () => undefined,
    listResumes: async () => [],
    listRequests: async () => [],
    notifySendRequest: async () => undefined,
    now: () => NOW.getTime(),
    resumeAutofillEnabled: () => true,
    resumeAutofill: options.resumeAutofill,
    agentPayments: {
      enabled: () => false,
      readGrantState: vi.fn(async () => { throw new Error("not used"); }) as unknown as AgentPaymentRouteDeps["readGrantState"],
      saveGrantState: vi.fn(async () => { throw new Error("not used"); }) as unknown as AgentPaymentRouteDeps["saveGrantState"],
      prepareCheckoutIntent: vi.fn(async () => { throw new Error("not used"); }) as unknown as AgentPaymentRouteDeps["prepareCheckoutIntent"],
    },
  });
  return { app, seen };
}

const post = (app: express.Express, body: object = { attachmentId: 55 }) =>
  request(app).post(ROUTE).set("Authorization", `Bearer ${KEY}`).send(body);

beforeEach(() => vi.mocked(captureServerError).mockClear());
afterEach(() => resetAgentCallWindowsForTest());

describe("agent route error detail (issue #7608, D-1000000000000000000000)", () => {
  it("reports a thrown dependency failure with a closed message, route template and reason, and keeps the 503 body", async () => {
    const { app, seen } = makeApp({
      resumeAutofill: async () => { throw new Error("parser exploded on secret document text and storage key"); },
    });
    const res = await post(app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: AGENT_ERROR.resumeAutofillUnavailable, code: "resume_autofill_unavailable"});
    expect(captureServerError).toHaveBeenCalledTimes(1);
    const [reported, context] = vi.mocked(captureServerError).mock.calls[0];
    expect(reported).toBeInstanceOf(Error);
    expect((reported as Error).message).toBe("Agent route failed");
    expect((reported as Error).message).not.toContain("secret document text");
    expect(JSON.stringify(context)).not.toContain("secret document text");
    expect(context).toEqual(CLOSED);
    expect(seen.errorReported).toBe(true);
  });

  it("reports a missing dependency's 503 with the same closed context", async () => {
    const { app, seen } = makeApp({ resumeAutofill: undefined });
    const res = await post(app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: AGENT_ERROR.resumeAutofillUnavailable, code: "resume_autofill_unavailable"});
    expect(captureServerError).toHaveBeenCalledTimes(1);
    expect(vi.mocked(captureServerError).mock.calls[0][1]).toEqual(CLOSED);
    expect(seen.errorReported).toBe(true);
  });

  it("does not report a designed refusal", async () => {
    const { app, seen } = makeApp({ grant: grantFor({ canDraft: false }) });
    const res = await post(app);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: AGENT_ERROR.resumeAutofillScope, code: "resume_autofill_scope"});
    expect(captureServerError).not.toHaveBeenCalled();
    expect(seen.errorReported).toBe(false);
  });

  it("does not report a successful answer", async () => {
    const { app, seen } = makeApp({
      resumeAutofill: async () => ({ ok: false, status: 503, code: "rate_limited", error: "Too many resume autofill requests", retryAfterSeconds: 30 }),
    });
    const res = await post(app);
    expect(res.status).toBe(429);
    expect(captureServerError).not.toHaveBeenCalled();
    expect(seen.errorReported).toBe(false);
  });
});
