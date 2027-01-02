// AGENT-ACT-company-bonus-report (D-443 (2), D-978): an agent acting for a seeker reports a wrong
// company referral-bonus figure through the same referral-bonus report store, validation, company
// slug rule, unknown/hidden-company 404 and five-a-day cap the person's own
// POST /api/company-bonuses/:slug/reports route uses. Reporting needs the existing `send` scope.
// Every call records one audit event whose detail names only the outcome — never the report note,
// the suggested source link or the company name.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AGENT_ERROR,
  AGENT_HOURLY_CALL_CAP,
  agentCompanyBonusReportResponseSchema,
} from "../shared/seekerAgents";
import { BONUS_REPORT_LIMIT_MESSAGE, bonusReportInputSchema } from "../shared/referralBonus";
import {
  registerSeekerAgentRoutes, resetAgentCallWindowsForTest,
  type GrantRow, type SeekerAgentRouteDeps,
} from "./seekerAgentRoutes";

const NOW = new Date("2026-12-21T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "b".repeat(64);
const BODY = {
  reason: "figure_changed",
  note: "The careers page now says something else",
  suggestedSourceUrl: "https://acme.example/careers",
};
const BAD_BODY = "Check the report and try again";
const INVALID_SLUG = "Invalid company link";
const UNKNOWN_COMPANY = "This door doesn't lead anywhere";
const UNAVAILABLE = "We could not record the report";

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "hunt-bot", keyPrefix: "swa_bbbb", canLookup: true, canDraft: true, canSend: false, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null }>;
  report: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  bonusEnabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  companyBonusReportsDep?: false;
  reportResult?: "created" | "limited" | "not_found";
  reportError?: unknown;
} = {}): Harness {
  const events: Harness["events"] = [];
  const report = vi.fn(async (_userId: number, _slug: string, _input: unknown) => {
    if (options.reportError) throw options.reportError;
    return options.reportResult ?? "created";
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
    ...(options.companyBonusReportsDep === false ? {} : {
      companyBonusReports: {
        enabled: () => options.bonusEnabled ?? true,
        report: report as unknown as NonNullable<SeekerAgentRouteDeps["companyBonusReports"]>["report"],
      },
    }),
  });
  return { app, events, report, findGrantByKeyHash };
}

afterEach(() => {
  resetAgentCallWindowsForTest();
  vi.unstubAllEnvs();
});

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const reportRequest = (app: express.Express, slug = "acme", body: unknown = BODY) =>
  auth(request(app).post(`/api/agent/v1/company-bonuses/${slug}/reports`)).send(body);

describe("shared company bonus report schemas (D-443 (2), D-978)", () => {
  it("accepts only { ok: true } as the success view", () => {
    expect(agentCompanyBonusReportResponseSchema.parse({ ok: true })).toEqual({ ok: true });
    expect(agentCompanyBonusReportResponseSchema.safeParse({ ok: false }).success).toBe(false);
    expect(agentCompanyBonusReportResponseSchema.safeParse({ ok: true, company: "Acme" }).success).toBe(false);
    expect(agentCompanyBonusReportResponseSchema.safeParse({}).success).toBe(false);
  });

  it("reuses the person's strict report input schema for the agent body", () => {
    expect(bonusReportInputSchema.parse(BODY)).toEqual(BODY);
    expect(bonusReportInputSchema.parse({ reason: "other", note: null, suggestedSourceUrl: null })).toEqual({
      reason: "other", note: null, suggestedSourceUrl: null,
    });
    expect(bonusReportInputSchema.safeParse({ reason: "new_source", note: null, suggestedSourceUrl: null }).success).toBe(false);
    expect(bonusReportInputSchema.safeParse({ reason: "figure_changed", note: "x".repeat(281), suggestedSourceUrl: null }).success).toBe(false);
    expect(bonusReportInputSchema.safeParse({ reason: "figure_changed", note: null, suggestedSourceUrl: "http://acme.example/careers" }).success).toBe(false);
    expect(bonusReportInputSchema.safeParse({ reason: "figure_changed", note: null, suggestedSourceUrl: null, extra: true }).success).toBe(false);
  });
});

describe("agent company bonus report switch and unavailable store (D-443 (2), D-978)", () => {
  it("answers 404 while the agent switch is off, before identity or store work", async () => {
    const off = makeApp({ enabled: false });
    expect((await reportRequest(off.app)).status).toBe(404);
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.report).not.toHaveBeenCalled();
    expect(off.events).toEqual([]);
  });

  it("answers 404 while bonus pages are off, before identity or store work", async () => {
    const off = makeApp({ bonusEnabled: false });
    const res = await reportRequest(off.app);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Not found", code: "not_found"});
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.report).not.toHaveBeenCalled();
    expect(off.events).toEqual([]);
  });

  it("answers 503 with the fallback when the dep is not wired and bonus pages are on", async () => {
    vi.stubEnv("BONUS_PAGES_ENABLED", "true");
    const app = makeApp({ grant: grantFor({ canSend: true }), companyBonusReportsDep: false });
    const res = await reportRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: UNAVAILABLE, code: "company_bonus_report_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.company_bonus_report_create", outcome: "failure", userId: 7, grantId: 1,
    }));
  });
});

describe("POST /api/agent/v1/company-bonuses/:slug/reports (D-443 (2), D-978)", () => {
  it("files the report as the grant owner with the validated input and answers 201 { ok: true }", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }) });
    const res = await reportRequest(app.app);
    expect(res.status).toBe(201);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(agentCompanyBonusReportResponseSchema.parse(res.body)).toEqual({ ok: true });
    expect(app.report).toHaveBeenCalledWith(7, "acme", BODY);
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.company_bonus_report_create", outcome: "success", userId: 7, grantId: 1, detail: "created",
    }));
    expect(JSON.stringify(app.events)).not.toMatch(/careers page|acme\.example|Acme|figure_changed/);
  });

  it("accepts a report with a null note and null suggested source", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }) });
    const body = { reason: "source_gone", note: null, suggestedSourceUrl: null };
    const res = await reportRequest(app.app, "globex", body);
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ ok: true });
    expect(app.report).toHaveBeenCalledWith(7, "globex", body);
  });

  it("refuses a grant without the send scope with 403 and never calls the store", async () => {
    for (const grant of [grantFor({ canSend: false }), grantFor({ canSend: false, canLookup: true, canDraft: false })]) {
      resetAgentCallWindowsForTest();
      const app = makeApp({ grant });
      const res = await reportRequest(app.app);
      expect(res.status).toBe(403);
      expect(res.body).toEqual({ error: AGENT_ERROR.companyBonusReportScope, code: "company_bonus_report_scope"});
      expect(app.report).not.toHaveBeenCalled();
      expect(app.events).toContainEqual(expect.objectContaining({
        action: "agent.company_bonus_report_create", outcome: "denied", detail: AGENT_ERROR.companyBonusReportScope,
      }));
    }
  });

  it("answers 401 for a missing, unknown, revoked or expired key and never calls the store", async () => {
    const unknown = makeApp({ grant: undefined });
    expect((await reportRequest(unknown.app)).status).toBe(401);
    expect(unknown.report).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const noAuth = makeApp();
    expect((await request(noAuth.app).post("/api/agent/v1/company-bonuses/acme/reports").send(BODY)).status).toBe(401);
    expect(noAuth.report).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW, canSend: true }) });
    expect((await reportRequest(revoked.app)).status).toBe(401);
    expect(revoked.report).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1), canSend: true }) });
    expect((await reportRequest(expired.app)).status).toBe(401);
    expect(expired.report).not.toHaveBeenCalled();
  });

  it("answers 400 with a plain message for invalid bodies and never calls the store", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }) });
    const cases: unknown[] = [
      {},
      { reason: "new_source", note: null, suggestedSourceUrl: null },
      { reason: "manager", note: null, suggestedSourceUrl: null },
      { reason: "figure_changed", note: "x".repeat(281), suggestedSourceUrl: null },
      { reason: "figure_changed", note: null, suggestedSourceUrl: "http://acme.example/careers" },
      { reason: "figure_changed", note: null, suggestedSourceUrl: null, extra: true },
      { reason: "figure_changed" },
    ];
    for (const body of cases) {
      const res = await reportRequest(app.app, "acme", body);
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: BAD_BODY, code: "invalid_report"});
    }
    expect(app.report).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.company_bonus_report_create", outcome: "denied", detail: "invalid input",
    }));
    expect(JSON.stringify(app.events)).not.toMatch(/new_source|manager|acme\.example|extra/);
  });

  it("answers 400 for an invalid company slug and never calls the store", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }) });
    for (const slug of ["Acme", "acme_corp", "acme%20corp", "a".repeat(61)]) {
      const res = await reportRequest(app.app, slug);
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: INVALID_SLUG, code: "invalid_company_link"});
    }
    expect(app.report).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.company_bonus_report_create", outcome: "denied", detail: "invalid slug",
    }));
  });

  it("answers 404 when the company is unknown or hidden", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }), reportResult: "not_found" });
    const res = await reportRequest(app.app);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: UNKNOWN_COMPANY, code: "door_not_found"});
    expect(app.report).toHaveBeenCalledTimes(1);
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.company_bonus_report_create", outcome: "denied", detail: "not_found",
    }));
  });

  it("answers 429 with the person route's neutral limit message when the daily cap is reached", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }), reportResult: "limited" });
    const res = await reportRequest(app.app);
    expect(res.status).toBe(429);
    expect(res.body).toEqual({ error: BONUS_REPORT_LIMIT_MESSAGE, code: "bonus_report_limit"});
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.company_bonus_report_create", outcome: "denied", detail: "limited",
    }));
  });

  it("follows the person rule on replay: no idempotency key, the next call is counted by the cap", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }) });
    expect((await reportRequest(app.app)).status).toBe(201);
    expect((await reportRequest(app.app)).status).toBe(201);
    expect(app.report).toHaveBeenCalledTimes(2);
    resetAgentCallWindowsForTest();
    const limited = makeApp({ grant: grantFor({ canSend: true }), reportResult: "limited" });
    expect((await reportRequest(limited.app)).status).toBe(429);
  });

  it("answers 503 with a plain fallback on a store failure and records a failure", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }), reportError: new Error("Database unavailable") });
    const res = await reportRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: UNAVAILABLE, code: "company_bonus_report_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.company_bonus_report_create", outcome: "failure", userId: 7, grantId: 1,
    }));
    expect(JSON.stringify(app.events)).not.toMatch(/careers page|acme\.example/);
  });

  it("refuses a paused grant and an over-cap grant as the existing routes do", async () => {
    const paused = makeApp({ paused: true, grant: grantFor({ canSend: true }) });
    expect((await reportRequest(paused.app)).status).toBe(403);
    expect(paused.report).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const capped = makeApp({ grant: grantFor({ canSend: true }) });
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) {
      expect((await reportRequest(capped.app)).status).toBe(201);
    }
    const over = await reportRequest(capped.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
  });
});
