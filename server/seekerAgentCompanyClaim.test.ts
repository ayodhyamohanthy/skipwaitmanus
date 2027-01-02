// AGENT-ACT-company-claim (D-443 (2), D-1032): an agent acting for a signed-in person can send
// the company-claim verification email, confirm with the token from that email and read the
// claimed aggregate-only company dashboard through the same company-claim store, caps, one-time
// token and aggregate projection the person's own /company/claim routes use. Sending and
// confirming need the existing `send` scope; reading the dashboard needs any live grant. Audit
// detail never carries the email, token, domain or slug.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AGENT_ERROR,
  AGENT_HOURLY_CALL_CAP,
  agentCompanyClaimConfirmResponseSchema,
  agentCompanyClaimDashboardSchema,
  agentCompanyClaimSendResponseSchema,
} from "../shared/seekerAgents";
import { CompanyClaimError } from "./companyClaim";
import {
  registerSeekerAgentRoutes, resetAgentCallWindowsForTest,
  type GrantRow, type SeekerAgentRouteDeps,
} from "./seekerAgentRoutes";

const NOW = new Date("2026-12-22T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "c".repeat(64);
const DETAIL_MESSAGE = "Check the verification details and try again";
const TOKEN = "a".repeat(64);
const DASHBOARD = {
  company: { name: "Acme Corp", slug: "acme-corp", domain: "acme.example", openToReferrals: true },
  signal: { state: "shown" as const, answeredThisMonth: 5, usualFirstReplyDays: 2, referrersInside: 4 },
};
const INSUFFICIENT = {
  company: { name: "Globex", slug: "globex", domain: "globex.example", openToReferrals: false },
  signal: { state: "insufficient" as const },
};

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "hunt-bot", keyPrefix: "swa_cccc", canLookup: true, canDraft: true, canSend: false, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null }>;
  send: ReturnType<typeof vi.fn>;
  confirm: ReturnType<typeof vi.fn>;
  dashboard: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  companyClaimFlag?: boolean;
  companyClaimDep?: false;
  sendResult?: { sent: true };
  sendError?: unknown;
  confirmResult?: { slug: string };
  confirmError?: unknown;
  dashboardResult?: unknown;
  dashboardError?: unknown;
} = {}): Harness {
  const events: Harness["events"] = [];
  const send = vi.fn(async (_userId: number, _email: string) => {
    if (options.sendError) throw options.sendError;
    return options.sendResult ?? { sent: true as const };
  });
  const confirm = vi.fn(async (_userId: number, _token: string) => {
    if (options.confirmError) throw options.confirmError;
    return options.confirmResult ?? { slug: "acme-corp" };
  });
  const dashboard = vi.fn(async (_userId: number, _slug: string) => {
    if (options.dashboardError) throw options.dashboardError;
    return options.dashboardResult ?? DASHBOARD;
  });
  const findGrantByKeyHash = vi.fn(async () => ("grant" in options ? options.grant : grantFor({ canSend: true })));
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
    ...(options.companyClaimDep === false ? {} : {
      companyClaim: {
        enabled: () => options.companyClaimFlag ?? true,
        send: send as unknown as NonNullable<SeekerAgentRouteDeps["companyClaim"]>["send"],
        confirm: confirm as unknown as NonNullable<SeekerAgentRouteDeps["companyClaim"]>["confirm"],
        dashboard: dashboard as unknown as NonNullable<SeekerAgentRouteDeps["companyClaim"]>["dashboard"],
      },
    }),
  });
  return { app, events, send, confirm, dashboard, findGrantByKeyHash };
}

afterEach(() => resetAgentCallWindowsForTest());

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const sendRequest = (app: express.Express, body: unknown = { email: "work@acme.example" }) =>
  auth(request(app).post("/api/agent/v1/company-claim/send")).send(body);
const confirmRequest = (app: express.Express, body: unknown = { token: TOKEN }) =>
  auth(request(app).post("/api/agent/v1/company-claim/confirm")).send(body);
const dashboardRequest = (app: express.Express, slug = "acme-corp") =>
  auth(request(app).get(`/api/agent/v1/company-claim/dashboard/${slug}`));

describe("shared company claim agent schemas (D-443 (2), D-1032)", () => {
  it("accepts the strict send and confirm responses and rejects extra or malformed fields", () => {
    expect(agentCompanyClaimSendResponseSchema.parse({ sent: true })).toEqual({ sent: true });
    expect(agentCompanyClaimSendResponseSchema.safeParse({ sent: false }).success).toBe(false);
    expect(agentCompanyClaimSendResponseSchema.safeParse({ sent: true, extra: true }).success).toBe(false);
    expect(agentCompanyClaimConfirmResponseSchema.parse({ slug: "acme-corp" })).toEqual({ slug: "acme-corp" });
    expect(agentCompanyClaimConfirmResponseSchema.safeParse({ slug: "Acme Corp" }).success).toBe(false);
    expect(agentCompanyClaimConfirmResponseSchema.safeParse({ slug: "a".repeat(101) }).success).toBe(false);
    expect(agentCompanyClaimConfirmResponseSchema.safeParse({ slug: "acme-corp", extra: true }).success).toBe(false);
  });

  it("validates the aggregate-only dashboard view strictly", () => {
    expect(agentCompanyClaimDashboardSchema.parse(DASHBOARD)).toEqual(DASHBOARD);
    expect(agentCompanyClaimDashboardSchema.parse(INSUFFICIENT)).toEqual(INSUFFICIENT);
    expect(agentCompanyClaimDashboardSchema.safeParse({ ...DASHBOARD, extra: true }).success).toBe(false);
    expect(agentCompanyClaimDashboardSchema.safeParse({
      ...DASHBOARD, signal: { ...DASHBOARD.signal, answeredThisMonth: -1 },
    }).success).toBe(false);
    expect(agentCompanyClaimDashboardSchema.safeParse({
      ...DASHBOARD, signal: { state: "hidden" },
    }).success).toBe(false);
    expect(agentCompanyClaimDashboardSchema.safeParse({
      ...DASHBOARD, company: { ...DASHBOARD.company, extra: true },
    }).success).toBe(false);
  });

  it("carries the typed scope and unavailable sentences", () => {
    expect(AGENT_ERROR.companyClaimScope).toBe("This agent cannot manage a company claim");
    expect(AGENT_ERROR.companyClaimUnavailable).toBe("Company verification is unavailable right now. Try again in a moment.");
  });
});

describe("agent company claim switch and unavailable store (D-443 (2), D-1032)", () => {
  it("answers 404 while the agent switch is off, before identity or store work", async () => {
    const off = makeApp({ enabled: false });
    expect((await sendRequest(off.app)).status).toBe(404);
    expect((await confirmRequest(off.app)).status).toBe(404);
    expect((await dashboardRequest(off.app)).status).toBe(404);
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.send).not.toHaveBeenCalled();
    expect(off.confirm).not.toHaveBeenCalled();
    expect(off.dashboard).not.toHaveBeenCalled();
  });

  it("answers 404 while the company-claim feature flag is off on all three routes, before any store call", async () => {
    const off = makeApp({ companyClaimFlag: false, grant: grantFor({ canSend: true }) });
    for (const res of [
      await sendRequest(off.app),
      await confirmRequest(off.app),
      await dashboardRequest(off.app),
    ]) {
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ error: "Not found", code: "not_found"});
    }
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.send).not.toHaveBeenCalled();
    expect(off.confirm).not.toHaveBeenCalled();
    expect(off.dashboard).not.toHaveBeenCalled();
  });

  it("answers 503 with the typed unavailable sentence when the dep is not wired", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }), companyClaimDep: false });
    for (const res of [
      await sendRequest(app.app),
      await confirmRequest(app.app),
      await dashboardRequest(app.app),
    ]) {
      expect(res.status).toBe(503);
      expect(res.body).toEqual({ error: AGENT_ERROR.companyClaimUnavailable, code: "company_claim_unavailable"});
    }
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.company_claim_send", outcome: "failure" }));
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.company_claim_confirm", outcome: "failure" }));
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.company_claim_dashboard_read", outcome: "failure" }));
  });
});

describe("POST /api/agent/v1/company-claim/send (D-443 (2), D-1032)", () => {
  it("sends the verification email for the grant owner and answers { sent: true }", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }) });
    const res = await sendRequest(app.app, { email: "work@acme.example" });
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ sent: true });
    expect(app.send).toHaveBeenCalledWith(7, "work@acme.example");
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.company_claim_send", outcome: "success", userId: 7, grantId: 1,
    }));
    expect(JSON.stringify(app.events)).not.toMatch(/work@acme\.example|acme\.example|acme/);
  });

  it("refuses a grant without the send scope with 403 and never calls the store", async () => {
    const app = makeApp({ grant: grantFor({ canSend: false }) });
    const res = await sendRequest(app.app);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: AGENT_ERROR.companyClaimScope, code: "company_claim_scope"});
    expect(app.send).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.company_claim_send", outcome: "denied", detail: AGENT_ERROR.companyClaimScope,
    }));
  });

  it("answers 400 for an invalid email or unknown field and never calls the store", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }) });
    const cases: unknown[] = [
      {},
      { email: "not-an-email" },
      { email: "a".repeat(310) + "@acme.example" },
      { email: 12 },
      { email: "work@acme.example", extra: true },
    ];
    for (const body of cases) {
      const res = await sendRequest(app.app, body);
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: DETAIL_MESSAGE, code: "invalid_company_claim"});
    }
    expect(app.send).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.company_claim_send", outcome: "denied", detail: "invalid input",
    }));
    expect(JSON.stringify(app.events)).not.toMatch(/work@acme\.example|not-an-email/);
  });

  it.each([
    [400, "Enter a work email address", "denied"],
    [400, "Enter a deliverable work email address", "denied"],
    [400, "This company is not in the directory yet. Suggest it first.", "denied"],
    [429, "Too many verification requests. Try again later.", "denied"],
    [429, "Wait 10 minutes before requesting another company link", "denied"],
    [503, "We could not deliver the verification link. Try again later.", "failure"],
  ] as const)("maps a store CompanyClaimError(%i, %s)", async (status, message, outcome) => {
    const app = makeApp({ grant: grantFor({ canSend: true }), sendError: new CompanyClaimError(status, message) });
    const res = await sendRequest(app.app);
    expect(res.status).toBe(status);
    expect(res.body).toEqual({ error: message, code: status >= 500 ? "company_claim_unavailable" : "company_claim_refused" });
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.company_claim_send", outcome }));
    expect(JSON.stringify(app.events)).not.toMatch(/work@acme\.example|acme\.example/);
  });

  it("answers 503 with the typed sentence on an unexpected store failure", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }), sendError: new Error("Database unavailable") });
    const res = await sendRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: AGENT_ERROR.companyClaimUnavailable, code: "company_claim_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.company_claim_send", outcome: "failure" }));
  });
});

describe("POST /api/agent/v1/company-claim/confirm (D-443 (2), D-1032)", () => {
  it("confirms with the token and answers { slug }", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }) });
    const res = await confirmRequest(app.app, { token: TOKEN });
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(agentCompanyClaimConfirmResponseSchema.parse(res.body)).toEqual({ slug: "acme-corp" });
    expect(app.confirm).toHaveBeenCalledWith(7, TOKEN);
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.company_claim_confirm", outcome: "success", userId: 7, grantId: 1,
    }));
    expect(JSON.stringify(app.events)).not.toMatch(new RegExp(TOKEN.slice(0, 12)) );
    expect(JSON.stringify(app.events)).not.toMatch(/acme-corp|acme\.example/);
  });

  it("refuses a grant without the send scope with 403 and never calls the store", async () => {
    const app = makeApp({ grant: grantFor({ canSend: false }) });
    const res = await confirmRequest(app.app);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: AGENT_ERROR.companyClaimScope, code: "company_claim_scope"});
    expect(app.confirm).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.company_claim_confirm", outcome: "denied", detail: AGENT_ERROR.companyClaimScope,
    }));
  });

  it("answers 400 for an invalid token or unknown field and never calls the store", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }) });
    const cases: unknown[] = [
      {},
      { token: TOKEN.toUpperCase() },
      { token: "a".repeat(63) },
      { token: TOKEN + "a" },
      { token: 12 },
      { token: TOKEN, extra: true },
    ];
    for (const body of cases) {
      const res = await confirmRequest(app.app, body);
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: DETAIL_MESSAGE, code: "invalid_company_claim"});
    }
    expect(app.confirm).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.company_claim_confirm", outcome: "denied", detail: "invalid input",
    }));
    expect(JSON.stringify(app.events)).not.toMatch(TOKEN.slice(0, 12));
  });

  it.each([
    [400, "This verification link is invalid or expired", "denied"],
    [400, "This company is no longer available", "denied"],
    [503, "Company verification is unavailable right now", "failure"],
  ] as const)("maps a store CompanyClaimError(%i, %s)", async (status, message, outcome) => {
    const app = makeApp({ grant: grantFor({ canSend: true }), confirmError: new CompanyClaimError(status, message) });
    const res = await confirmRequest(app.app);
    expect(res.status).toBe(status);
    expect(res.body).toEqual({ error: message, code: status >= 500 ? "company_claim_unavailable" : "company_claim_refused" });
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.company_claim_confirm", outcome }));
  });

  it("answers 503 with the typed sentence on an unexpected store failure", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }), confirmError: new Error("Database unavailable") });
    const res = await confirmRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: AGENT_ERROR.companyClaimUnavailable, code: "company_claim_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.company_claim_confirm", outcome: "failure" }));
  });
});

describe("GET /api/agent/v1/company-claim/dashboard/:slug (D-443 (2), D-1032)", () => {
  it("lets any live grant read only the grant owner's verified aggregate dashboard", async () => {
    const app = makeApp({ grant: grantFor({ canLookup: false, canDraft: false, canSend: false }) });
    const res = await dashboardRequest(app.app, "acme-corp");
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(agentCompanyClaimDashboardSchema.parse(res.body)).toEqual(DASHBOARD);
    expect(app.dashboard).toHaveBeenCalledWith(7, "acme-corp");
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.company_claim_dashboard_read", outcome: "success", userId: 7, grantId: 1,
    }));
    expect(JSON.stringify(app.events)).not.toMatch(/acme-corp|acme\.example|Acme Corp/);
  });

  it("returns the insufficient signal unchanged without extra fields", async () => {
    const app = makeApp({ dashboardResult: INSUFFICIENT });
    const res = await dashboardRequest(app.app, "globex");
    expect(res.status).toBe(200);
    expect(res.body).toEqual(INSUFFICIENT);
  });

  it("answers 400 for an invalid slug and never calls the store", async () => {
    const app = makeApp();
    for (const slug of ["Acme", "acme_corp", "a".repeat(101), "-acme", "acme-"]) {
      const res = await dashboardRequest(app.app, slug);
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: DETAIL_MESSAGE, code: "invalid_company_claim"});
    }
    expect(app.dashboard).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.company_claim_dashboard_read", outcome: "denied", detail: "invalid input",
    }));
  });

  it.each([
    [403, "Verify a work email for this company first", "denied"],
    [404, "Company not found", "denied"],
    [503, "Company verification is unavailable right now", "failure"],
  ] as const)("maps a store CompanyClaimError(%i, %s)", async (status, message, outcome) => {
    const app = makeApp({ dashboardError: new CompanyClaimError(status, message) });
    const res = await dashboardRequest(app.app);
    expect(res.status).toBe(status);
    expect(res.body).toEqual({ error: message, code: status >= 500 ? "company_claim_unavailable" : "company_claim_refused" });
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.company_claim_dashboard_read", outcome }));
  });

  it("answers 503 with the typed sentence on an unexpected store failure", async () => {
    const app = makeApp({ dashboardError: new Error("Database unavailable") });
    const res = await dashboardRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: AGENT_ERROR.companyClaimUnavailable, code: "company_claim_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.company_claim_dashboard_read", outcome: "failure" }));
  });
});

describe("agent company claim auth refusals (D-443 (2), D-1032)", () => {
  it("refuses missing, revoked, expired, paused and over-cap grants as the existing routes do", async () => {
    const missing = makeApp({ grant: undefined });
    for (const res of [
      await sendRequest(missing.app),
      await confirmRequest(missing.app),
      await dashboardRequest(missing.app),
    ]) {
      expect(res.status).toBe(401);
      expect(res.body).toEqual({ error: AGENT_ERROR.badKey, code: "unknown_key"});
    }
    expect(missing.send).not.toHaveBeenCalled();
    expect(missing.confirm).not.toHaveBeenCalled();
    expect(missing.dashboard).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW, canSend: true }) });
    expect((await sendRequest(revoked.app)).status).toBe(401);
    expect((await confirmRequest(revoked.app)).status).toBe(401);
    expect((await dashboardRequest(revoked.app)).status).toBe(401);
    expect(revoked.send).not.toHaveBeenCalled();
    expect(revoked.dashboard).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1), canSend: true }) });
    expect((await sendRequest(expired.app)).status).toBe(401);
    expect((await dashboardRequest(expired.app)).status).toBe(401);
    expect(expired.send).not.toHaveBeenCalled();
    expect(expired.dashboard).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const paused = makeApp({ paused: true, grant: grantFor({ canSend: true }) });
    expect((await sendRequest(paused.app)).status).toBe(403);
    expect((await dashboardRequest(paused.app)).status).toBe(403);
    expect(paused.send).not.toHaveBeenCalled();
    expect(paused.dashboard).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const capped = makeApp({ grant: grantFor({ canSend: true }) });
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) {
      expect((await dashboardRequest(capped.app)).status).toBe(200);
    }
    const over = await dashboardRequest(capped.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
  });
});
