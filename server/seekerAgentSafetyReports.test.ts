// AGENT-ACT-safety-reports (D-443 (2), D-1058): an agent acting for a seeker can list the person's
// own safety reports and file a new one through the exact same store functions the person's
// /api/safety-reports routes call. Any live grant may read; filing needs `send`. The six reasons,
// target ownership, details trim and 20-a-day cap stay single-sourced in server/db.ts. No reason
// text, details, reported user, message or request id reaches the audit.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP } from "../shared/seekerAgents";
import { registerSeekerAgentRoutes, resetAgentCallWindowsForTest, type GrantRow, type SeekerAgentRouteDeps } from "./seekerAgentRoutes";

const NOW = new Date("2026-12-22T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "a".repeat(64);
const SCOPE = "This agent cannot file safety reports";
const UNAVAILABLE = "Safety reports are unavailable right now. Try again in a moment.";
const INVALID = "Check your report and try again.";
const REPORT_ROWS = [
  { id: 52, reason: "Fake job or scam", status: "open", urgent: true, createdAt: new Date("2026-12-22T08:00:00.000Z") },
  { id: 51, reason: "Harassment or inappropriate messages", status: "reviewed", urgent: false, createdAt: new Date("2026-12-21T08:00:00.000Z") },
];
const REPORT_CREATED = { id: 53, reference: "R-1053", urgent: true };

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "hunt-bot", keyPrefix: "swa_aaaa", canLookup: true, canDraft: true, canSend: true, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null }>;
  list: ReturnType<typeof vi.fn>;
  create: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  safetyReportsDep?: false;
  grantForCall?: () => GrantRow | undefined;
  listResult?: unknown;
  listError?: unknown;
  createResult?: unknown;
  createError?: unknown;
} = {}): Harness {
  const events: Harness["events"] = [];
  const list = vi.fn(async () => {
    if (options.listError) throw options.listError;
    return options.listResult ?? REPORT_ROWS;
  });
  const create = vi.fn(async (_userId: number, _input: unknown) => {
    if (options.createError) throw options.createError;
    return options.createResult ?? REPORT_CREATED;
  });
  const findGrantByKeyHash = vi.fn(async () => {
    if (options.grantForCall) return options.grantForCall();
    return "grant" in options ? options.grant : grantFor();
  });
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
    ...(options.safetyReportsDep === false ? {} : {
      safetyReports: {
        list: list as unknown as NonNullable<SeekerAgentRouteDeps["safetyReports"]>["list"],
        create: create as unknown as NonNullable<SeekerAgentRouteDeps["safetyReports"]>["create"],
      },
    }),
  });
  return { app, events, list, create, findGrantByKeyHash };
}

afterEach(() => resetAgentCallWindowsForTest());

const getReports = (app: express.Express, key = KEY) =>
  request(app).get("/api/agent/v1/safety-reports").set("Authorization", `Bearer ${key}`);
const postReport = (app: express.Express, body: unknown = { reason: "Fake job or scam" }, key = KEY) =>
  request(app).post("/api/agent/v1/safety-reports").set("Authorization", `Bearer ${key}`).send(body as object);

describe("GET /api/agent/v1/safety-reports (D-443 (2), D-1058)", () => {
  it("lists only the grant owner's own reports, newest first, with the strict five-field whitelist and no-store", async () => {
    const h = makeApp();
    const res = await getReports(h.app);
    expect(res.status).toBe(200);
    expect(h.list).toHaveBeenCalledTimes(1);
    expect(h.list).toHaveBeenCalledWith(7);
    expect(res.body).toEqual({
      reports: [
        { id: 52, reason: "Fake job or scam", status: "open", urgent: true, createdAt: "2026-12-22T08:00:00.000Z" },
        { id: 51, reason: "Harassment or inappropriate messages", status: "reviewed", urgent: false, createdAt: "2026-12-21T08:00:00.000Z" },
      ],
    });
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(Object.keys(res.body.reports[0])).toEqual(["id", "reason", "status", "urgent", "createdAt"]);
    const body = JSON.stringify(res.body);
    expect(body).not.toContain("reporter");
    expect(body).not.toContain("details");
    expect(h.events).toContainEqual(expect.objectContaining({
      userId: 7, grantId: 1, action: "agent.safety_reports_read", outcome: "success",
    }));
    const audit = JSON.stringify(h.events);
    expect(audit).not.toContain("Fake job or scam");
    expect(audit).not.toContain("Harassment");
  });

  it("needs no scope: lookup-only, draft-only and no-scope grants may read the owner's own reports", async () => {
    for (const [index, overrides] of [
      { canLookup: true, canDraft: false, canSend: false },
      { canLookup: false, canDraft: true, canSend: false },
      { canLookup: false, canDraft: false, canSend: false },
    ].entries()) {
      const h = makeApp({ grant: grantFor({ id: index + 1, ...overrides }) });
      const res = await getReports(h.app);
      expect(res.status, JSON.stringify(overrides)).toBe(200);
      expect(h.list).toHaveBeenCalledWith(7);
    }
  });

  it("answers 404 while the agent switch is off before identity or store work", async () => {
    const h = makeApp({ enabled: false });
    const res = await getReports(h.app);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Not found", code: "not_found"});
    expect(h.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(h.list).not.toHaveBeenCalled();
  });

  it("refuses a missing or unknown key, a revoked or expired grant and a paused grant without reading reports", async () => {
    expect((await request(makeApp().app).get("/api/agent/v1/safety-reports")).status).toBe(401);
    for (const [options, status] of [
      [{ grant: undefined }, 401],
      [{ grant: grantFor({ revokedAt: NOW }) }, 401],
      [{ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) }, 401],
      [{ paused: true }, 403],
    ] as const) {
      const h = makeApp(options as Parameters<typeof makeApp>[0]);
      expect((await getReports(h.app)).status).toBe(status);
      expect(h.list).not.toHaveBeenCalled();
    }
  });

  it("answers 503 and records a failure when the store is unavailable or the dep is unwired", async () => {
    const failing = makeApp({ listError: new Error("Database unavailable") });
    const first = await getReports(failing.app);
    expect(first.status).toBe(503);
    expect(first.body).toEqual({ error: UNAVAILABLE, code: "safety_reports_unavailable"});
    expect(failing.events).toContainEqual(expect.objectContaining({ action: "agent.safety_reports_read", outcome: "failure" }));

    const unwired = makeApp({ safetyReportsDep: false });
    const second = await getReports(unwired.app);
    expect(second.status).toBe(503);
    expect(second.body).toEqual({ error: UNAVAILABLE, code: "safety_reports_unavailable"});
    expect(unwired.list).not.toHaveBeenCalled();
    expect(unwired.events).toContainEqual(expect.objectContaining({ action: "agent.safety_reports_read", outcome: "failure" }));
  });

  it("caps calls per grant at 20 per hour and answers 429 with the agent rate-limit sentence", async () => {
    resetAgentCallWindowsForTest();
    const h = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) expect((await getReports(h.app)).status).toBe(200);
    const over = await getReports(h.app);
    expect(over.status).toBe(429);
    expect(over.body.error).toBe(AGENT_ERROR.rateLimited);
    expect(h.list).toHaveBeenCalledTimes(AGENT_HOURLY_CALL_CAP);
  });

  it("has a route-level 60/min limiter that answers 429 with the agent rate-limit sentence", async () => {
    resetAgentCallWindowsForTest();
    let nextGrantId = 1;
    const h = makeApp({ grantForCall: () => grantFor({ id: nextGrantId++ }) });
    for (let i = 0; i < 60; i += 1) {
      const res = await getReports(h.app);
      expect(res.status, `request ${i + 1}`).toBe(200);
    }
    const over = await getReports(h.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
    expect(h.list).toHaveBeenCalledTimes(60);
  });
});

describe("POST /api/agent/v1/safety-reports (D-443 (2), D-1058)", () => {
  it("files the grant owner's own report through the shared store and answers 201 with only the id, reference and urgent flag", async () => {
    const h = makeApp();
    const res = await postReport(h.app, {
      reason: "  Fake job or scam  ",
      details: "  they asked for a fee  ",
      referralRequestId: 31,
      reportedUserId: 88,
      messageId: 19,
      urgent: true,
    });
    expect(res.status).toBe(201);
    expect(h.create).toHaveBeenCalledTimes(1);
    expect(h.create).toHaveBeenCalledWith(7, {
      reason: "Fake job or scam",
      details: "they asked for a fee",
      referralRequestId: 31,
      reportedUserId: 88,
      messageId: 19,
      urgent: true,
    });
    expect(res.body).toEqual({ report: REPORT_CREATED });
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(Object.keys(res.body.report)).toEqual(["id", "reference", "urgent"]);
    const body = JSON.stringify(res.body);
    expect(body).not.toContain("details");
    expect(body).not.toContain("Fake job");
    expect(body).not.toContain("they asked");
    expect(body).not.toContain("88");
    expect(h.events).toContainEqual(expect.objectContaining({
      userId: 7, grantId: 1, action: "agent.safety_report_create", outcome: "success", detail: "report 53",
    }));
    const audit = JSON.stringify(h.events);
    expect(audit).not.toContain("Fake job");
    expect(audit).not.toContain("they asked");
    expect(audit).not.toContain("88");
    expect(audit).not.toContain("19");
    expect(audit).not.toContain("31");
  });

  it("accepts a minimal body and passes the exact parsed body with no extra fields", async () => {
    const h = makeApp();
    const res = await postReport(h.app, { reason: "  Something else  " });
    expect(res.status).toBe(201);
    expect(h.create).toHaveBeenCalledWith(7, { reason: "Something else" });
    expect(h.events).toContainEqual(expect.objectContaining({
      action: "agent.safety_report_create", outcome: "success", detail: "report 53",
    }));
  });

  it("needs the send scope: lookup-only, draft-only and no-scope grants are refused before the store", async () => {
    for (const [index, overrides] of [
      { canLookup: true, canDraft: false, canSend: false },
      { canLookup: false, canDraft: true, canSend: false },
      { canLookup: false, canDraft: false, canSend: false },
    ].entries()) {
      const h = makeApp({ grant: grantFor({ id: index + 1, ...overrides }) });
      const res = await postReport(h.app, { reason: "Fake job or scam" });
      expect(res.status, JSON.stringify(overrides)).toBe(403);
      expect(res.body).toEqual({ error: SCOPE, code: "safety_reports_scope"});
      expect(h.create).not.toHaveBeenCalled();
      expect(h.events).toContainEqual(expect.objectContaining({
        action: "agent.safety_report_create", outcome: "denied", detail: SCOPE,
      }));
    }
  });

  it("needs only the send scope: a send-only grant may file", async () => {
    const h = makeApp({ grant: grantFor({ canLookup: false, canDraft: false, canSend: true }) });
    const res = await postReport(h.app, { reason: "Fake job or scam" });
    expect(res.status).toBe(201);
    expect(h.create).toHaveBeenCalledWith(7, { reason: "Fake job or scam" });
  });

  it("rejects an invalid body with the generic invalid sentence and a fixed audit detail, never touching the store", async () => {
    const cases: unknown[] = [
      {},
      { reason: "   " },
      { reason: "x".repeat(81) },
      { reason: "Fake job or scam", details: "x".repeat(2001) },
      { reason: "Fake job or scam", referralRequestId: 0 },
      { reason: "Fake job or scam", referralRequestId: -1 },
      { reason: "Fake job or scam", referralRequestId: 1.5 },
      { reason: "Fake job or scam", referralRequestId: "31" },
      { reason: "Fake job or scam", reportedUserId: 0 },
      { reason: "Fake job or scam", messageId: 0 },
      { reason: "Fake job or scam", urgent: "yes" },
      { reason: "Fake job or scam", status: "closed" },
      { reason: "Fake job or scam", reporterUserId: 7 },
      [],
      "not-an-object",
    ];
    for (const [index, body] of cases.entries()) {
      const h = makeApp({ grant: grantFor({ id: index + 1 }) });
      const res = await postReport(h.app, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(res.body, JSON.stringify(body)).toEqual({ error: INVALID, code: "safety_reports_invalid"});
      expect(h.create).not.toHaveBeenCalled();
      expect(h.events).toContainEqual(expect.objectContaining({
        action: "agent.safety_report_create", outcome: "denied", detail: "invalid body",
      }));
    }
  });

  it("delegates the six reasons, target ownership and the 20-a-day cap to the store and answers a refusal with its own sentence", async () => {
    const cases = [
      ["Not one of the six", "Choose the reason that fits best"],
      ["Fake job or scam", "Invalid message reference"],
      ["Fake job or scam", "You can only report messages in your own conversations"],
      ["Fake job or scam", "Invalid referral reference"],
      ["Fake job or scam", "You can only report conversations you are part of"],
      ["Fake job or scam", "Invalid reported account"],
      ["Fake job or scam", "You cannot report yourself"],
      ["Fake job or scam", "You have filed several reports today. Contact support directly for anything urgent."],
    ] as const;
    for (const [index, [reason, message]] of cases.entries()) {
      const h = makeApp({ grant: grantFor({ id: index + 1 }), createError: new Error(message) });
      const res = await postReport(h.app, { reason });
      expect(res.status, message).toBe(400);
      expect(res.body).toEqual({ error: message, code: "invalid_safety_report"});
      expect(h.create).toHaveBeenCalledTimes(1);
      expect(h.create).toHaveBeenCalledWith(7, { reason });
      expect(h.events).toContainEqual(expect.objectContaining({
        action: "agent.safety_report_create", outcome: "denied", detail: "store refusal",
      }));
      const audit = JSON.stringify(h.events);
      expect(audit).not.toContain(message);
      expect(audit).not.toContain(reason);
    }
  });

  it("answers 503 with the honest sentence and a failure event when the store fails or the dep is unwired", async () => {
    const failing = makeApp({ createError: new Error("Database unavailable") });
    const first = await postReport(failing.app, { reason: "Fake job or scam" });
    expect(first.status).toBe(503);
    expect(first.body).toEqual({ error: UNAVAILABLE, code: "safety_reports_unavailable"});
    expect(failing.events).toContainEqual(expect.objectContaining({ action: "agent.safety_report_create", outcome: "failure" }));

    const unwired = makeApp({ safetyReportsDep: false });
    const second = await postReport(unwired.app, { reason: "Fake job or scam" });
    expect(second.status).toBe(503);
    expect(second.body).toEqual({ error: UNAVAILABLE, code: "safety_reports_unavailable"});
    expect(unwired.create).not.toHaveBeenCalled();
    expect(unwired.events).toContainEqual(expect.objectContaining({ action: "agent.safety_report_create", outcome: "failure" }));
  });

  it("answers 404 while the agent switch is off and refuses a missing, unknown, revoked, expired or paused grant before the store", async () => {
    const off = makeApp({ enabled: false });
    const offRes = await postReport(off.app, { reason: "Fake job or scam" });
    expect(offRes.status).toBe(404);
    expect(offRes.body).toEqual({ error: "Not found", code: "not_found"});
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.create).not.toHaveBeenCalled();

    const missing = await request(makeApp().app).post("/api/agent/v1/safety-reports").send({ reason: "Fake job or scam" });
    expect(missing.status).toBe(401);
    for (const [options, status] of [
      [{ grant: undefined }, 401],
      [{ grant: grantFor({ revokedAt: NOW }) }, 401],
      [{ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) }, 401],
      [{ paused: true }, 403],
    ] as const) {
      const h = makeApp(options as Parameters<typeof makeApp>[0]);
      expect((await postReport(h.app, { reason: "Fake job or scam" })).status).toBe(status);
      expect(h.create).not.toHaveBeenCalled();
    }
  });

  it("files a second report on a retry; the route is not idempotent", async () => {
    const h = makeApp();
    const first = await postReport(h.app, { reason: "Fake job or scam", details: "same" });
    const second = await postReport(h.app, { reason: "Fake job or scam", details: "same" });
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(h.create).toHaveBeenCalledTimes(2);
    expect(h.create).toHaveBeenNthCalledWith(1, 7, { reason: "Fake job or scam", details: "same" });
    expect(h.create).toHaveBeenNthCalledWith(2, 7, { reason: "Fake job or scam", details: "same" });
  });

  it("records only the report id and never the reason, details, reported user, message or request in the audit", async () => {
    const h = makeApp();
    await getReports(h.app);
    const res = await postReport(h.app, {
      reason: "Fake job or scam",
      details: "they asked for a fee",
      reportedUserId: 88,
      messageId: 19,
      referralRequestId: 31,
      urgent: true,
    });
    expect(res.status).toBe(201);
    expect(h.events.map(event => event.detail)).toEqual([undefined, "report 53"]);
    const audit = JSON.stringify(h.events);
    expect(audit).not.toContain("Fake job");
    expect(audit).not.toContain("they asked for a fee");
    expect(audit).not.toContain("88");
    expect(audit).not.toContain("19");
    expect(audit).not.toContain("31");
    expect(audit).not.toMatch(/@|email/i);
  });
});
