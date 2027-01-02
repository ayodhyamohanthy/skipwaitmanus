// AGENT-ACT-company-alerts (D-443 (2), D-734): an agent acting for a seeker lists, adds, pauses or
// resumes and removes the person's own watched-company alerts through the same store the person's own
// /api/seeker-alerts routes use. Any live grant reads; writes need the existing `draft` scope; every
// call records one audit event whose detail carries only the alert id, never a user id or person data.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AGENT_ERROR,
  AGENT_HOURLY_CALL_CAP,
  agentCompanyAlertDeleteResponseSchema,
  agentCompanyAlertListResponseSchema,
  agentCompanyAlertResponseSchema,
} from "../shared/seekerAgents";
import { registerSeekerAgentRoutes, resetAgentCallWindowsForTest, type GrantRow, type SeekerAgentRouteDeps } from "./seekerAgentRoutes";

const NOW = new Date("2026-12-21T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "a".repeat(64);
const CREATED = new Date("2026-12-21T08:00:00.000Z");

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "hunt-bot", keyPrefix: "swa_aaaa", canLookup: true, canDraft: true, canSend: false, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

/** The row the store keeps: it holds userId and Date timestamps the agent view must never expose. */
const STORED = { id: 41, userId: 7, companyDomain: "stripe.com", paused: false, notifiedAt: null as Date | null, createdAt: CREATED };
const ALERT = { id: 41, companyDomain: "stripe.com", paused: false, notifiedAt: null as string | null, createdAt: CREATED.toISOString() };
const INPUT = { companyDomain: "stripe.com" };

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null }>;
  list: ReturnType<typeof vi.fn>;
  create: ReturnType<typeof vi.fn>;
  setPaused: ReturnType<typeof vi.fn>;
  remove: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  companyAlertsDep?: false;
  listResult?: typeof STORED[];
  listError?: unknown;
  createResult?: typeof STORED;
  createError?: unknown;
  setPausedResult?: typeof STORED;
  setPausedError?: unknown;
  removeResult?: { deleted: true; id: number };
  removeError?: unknown;
} = {}): Harness {
  const events: Harness["events"] = [];
  const list = vi.fn(async () => {
    if (options.listError) throw options.listError;
    return options.listResult ?? [STORED];
  });
  const create = vi.fn(async (_userId: number, _input: { companyDomain?: unknown }) => {
    if (options.createError) throw options.createError;
    return options.createResult ?? STORED;
  });
  const setPaused = vi.fn(async (_userId: number, _alertId: number, paused: boolean) => {
    if (options.setPausedError) throw options.setPausedError;
    return options.setPausedResult ?? { ...STORED, paused };
  });
  const remove = vi.fn(async (_userId: number, alertId: number) => {
    if (options.removeError) throw options.removeError;
    return options.removeResult ?? { deleted: true as const, id: alertId };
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
    ...(options.companyAlertsDep === false ? {} : {
      companyAlerts: {
        list: list as unknown as NonNullable<SeekerAgentRouteDeps["companyAlerts"]>["list"],
        create: create as unknown as NonNullable<SeekerAgentRouteDeps["companyAlerts"]>["create"],
        setPaused: setPaused as unknown as NonNullable<SeekerAgentRouteDeps["companyAlerts"]>["setPaused"],
        remove: remove as unknown as NonNullable<SeekerAgentRouteDeps["companyAlerts"]>["remove"],
      },
    }),
  });
  return { app, events, list, create, setPaused, remove, findGrantByKeyHash };
}

afterEach(() => resetAgentCallWindowsForTest());

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const send = (app: express.Express, method: "get" | "post" | "patch" | "delete", path: string) =>
  auth((request(app) as unknown as Record<string, (url: string) => request.Test>)[method](path));

describe("agent company-alert switches (D-443 (2), D-734)", () => {
  it("answers 404 while the agent switch is off, before identity or store work", async () => {
    for (const method of ["get", "post", "patch", "delete"] as const) {
      const off = makeApp({ enabled: false });
      const path = method === "get" || method === "post" ? "/api/agent/v1/company-alerts" : "/api/agent/v1/company-alerts/41";
      const res = await send(off.app, method, path).send(method === "post" ? INPUT : method === "patch" ? { paused: true } : {});
      expect(res.status, `${method}`).toBe(404);
      expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
      expect(off.list).not.toHaveBeenCalled();
      expect(off.create).not.toHaveBeenCalled();
      expect(off.setPaused).not.toHaveBeenCalled();
      expect(off.remove).not.toHaveBeenCalled();
      resetAgentCallWindowsForTest();
    }
  });

  it("answers 503 with a plain fallback when the alert store dep is not wired", async () => {
    const app = makeApp({ companyAlertsDep: false });
    const list = await send(app.app, "get", "/api/agent/v1/company-alerts");
    expect(list.status).toBe(503);
    expect(list.body).toEqual({ error: "We could not load your company alerts.", code: "company_alerts_unavailable"});
    const create = await send(app.app, "post", "/api/agent/v1/company-alerts").send(INPUT);
    expect(create.status).toBe(503);
    expect(create.body).toEqual({ error: "We could not save this company alert.", code: "company_alert_save_unavailable"});
    const patch = await send(app.app, "patch", "/api/agent/v1/company-alerts/41").send({ paused: true });
    expect(patch.status).toBe(503);
    expect(patch.body).toEqual({ error: "We could not update this company alert.", code: "company_alert_update_unavailable"});
    const del = await send(app.app, "delete", "/api/agent/v1/company-alerts/41");
    expect(del.status).toBe(503);
    expect(del.body).toEqual({ error: "We could not remove this company alert.", code: "company_alert_remove_unavailable"});
  });
});

describe("GET /api/agent/v1/company-alerts (D-443 (2), D-734)", () => {
  it("lets any live grant list only the grant owner's own alerts with the whitelisted fields", async () => {
    const app = makeApp({ grant: grantFor({ canDraft: false, canSend: false, canLookup: false }) });
    const res = await auth(request(app.app).get("/api/agent/v1/company-alerts"));
    expect(res.status).toBe(200);
    expect(agentCompanyAlertListResponseSchema.parse(res.body)).toEqual({ alerts: [ALERT] });
    expect(res.body.alerts[0]).not.toHaveProperty("userId");
    expect(app.list).toHaveBeenCalledWith(7);
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.company_alert_list", outcome: "success", userId: 7, grantId: 1 }));
    expect(JSON.stringify(app.events)).not.toContain("stripe.com");
  });

  it("maps a store failure to 503 with a closed sentence and records a failure", async () => {
    const app = makeApp({ listError: new Error("Database unavailable") });
    const res = await auth(request(app.app).get("/api/agent/v1/company-alerts"));
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: "We could not load your company alerts.", code: "company_alerts_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.company_alert_list", outcome: "failure" }));
  });
});

describe("POST /api/agent/v1/company-alerts (D-443 (2), D-734)", () => {
  it("creates with the exact domain and grant owner's id, answering 201 with the whitelisted alert", async () => {
    const app = makeApp();
    const res = await auth(request(app.app).post("/api/agent/v1/company-alerts")).send(INPUT);
    expect(res.status).toBe(201);
    expect(agentCompanyAlertResponseSchema.parse(res.body)).toEqual({ alert: ALERT });
    expect(res.body.alert).not.toHaveProperty("userId");
    expect(app.create).toHaveBeenCalledTimes(1);
    expect(app.create).toHaveBeenCalledWith(7, { companyDomain: "stripe.com" });
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.company_alert_create", outcome: "success", detail: "alert 41" }));
    expect(JSON.stringify(app.events)).not.toContain("stripe.com");
  });

  it("refuses a grant without the draft scope with 403 and never touches the store", async () => {
    const app = makeApp({ grant: grantFor({ canDraft: false }) });
    const res = await auth(request(app.app).post("/api/agent/v1/company-alerts")).send(INPUT);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: AGENT_ERROR.companyAlertsScope, code: "company_alerts_scope"});
    expect(app.create).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.company_alert_create", outcome: "denied", detail: AGENT_ERROR.companyAlertsScope }));
  });

  it("refuses a malformed body with 400 and never touches the store", async () => {
    for (const body of [{}, { companyDomain: "" }, { companyDomain: "   " }, { companyDomain: 42 }, { companyDomain: "stripe.com", paused: true }]) {
      resetAgentCallWindowsForTest();
      const app = makeApp();
      const res = await auth(request(app.app).post("/api/agent/v1/company-alerts")).send(body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(res.body).toEqual({ error: "Check the company domain and try again.", code: "invalid_company_domain"});
      expect(app.create).not.toHaveBeenCalled();
      expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.company_alert_create", outcome: "denied" }));
    }
  });

  it("keeps the store's own plain 400 message for an invalid domain, duplicate and cap, and 503 for an unavailable store", async () => {
    for (const [message, status, outcome] of [
      ["Enter a valid company domain, like acme.com", 400, "denied"],
      ["You already watch stripe.com", 400, "denied"],
      ["Free accounts keep 3 alerts. Upgrade for unlimited alerts.", 400, "denied"],
      ["Database unavailable", 503, "failure"],
    ] as const) {
      resetAgentCallWindowsForTest();
      const app = makeApp({ createError: new Error(message) });
      const res = await auth(request(app.app).post("/api/agent/v1/company-alerts")).send(INPUT);
      expect(res.status, message).toBe(status);
      expect(res.body).toEqual({ error: status === 503 ? "We could not save this company alert." : message, code: status === 503 ? "company_alerts_unavailable" : "invalid_company_alert" });
      expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.company_alert_create", outcome }));
    }
  });
});

describe("PATCH and DELETE /api/agent/v1/company-alerts/:alertId (D-443 (2), D-734)", () => {
  it("pauses and resumes the grant owner's alert and answers the whitelisted alert", async () => {
    for (const paused of [true, false]) {
      resetAgentCallWindowsForTest();
      const app = makeApp();
      const res = await auth(request(app.app).patch("/api/agent/v1/company-alerts/41")).send({ paused });
      expect(res.status).toBe(200);
      expect(agentCompanyAlertResponseSchema.parse(res.body)).toEqual({ alert: { ...ALERT, paused } });
      expect(res.body.alert).not.toHaveProperty("userId");
      expect(app.setPaused).toHaveBeenCalledWith(7, 41, paused);
      expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.company_alert_update", outcome: "success", detail: `alert 41 paused ${paused}` }));
    }
  });

  it("deletes the grant owner's alert and answers the shared shape", async () => {
    const app = makeApp();
    const res = await auth(request(app.app).delete("/api/agent/v1/company-alerts/41"));
    expect(res.status).toBe(200);
    expect(agentCompanyAlertDeleteResponseSchema.parse(res.body)).toEqual({ deleted: true, id: 41 });
    expect(app.remove).toHaveBeenCalledWith(7, 41);
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.company_alert_delete", outcome: "success", detail: "alert 41" }));
  });

  it("refuses a grant without the draft scope with 403 on pause and delete and never touches the store", async () => {
    const app = makeApp({ grant: grantFor({ canDraft: false }) });
    const patch = await auth(request(app.app).patch("/api/agent/v1/company-alerts/41")).send({ paused: true });
    expect(patch.status).toBe(403);
    expect(patch.body).toEqual({ error: AGENT_ERROR.companyAlertsScope, code: "company_alerts_scope"});
    const del = await auth(request(app.app).delete("/api/agent/v1/company-alerts/41"));
    expect(del.status).toBe(403);
    expect(del.body).toEqual({ error: AGENT_ERROR.companyAlertsScope, code: "company_alerts_scope"});
    expect(app.setPaused).not.toHaveBeenCalled();
    expect(app.remove).not.toHaveBeenCalled();
  });

  it("refuses an invalid or out-of-range alert id and an invalid pause body with 400", async () => {
    for (const id of ["0", "abc", "-1", "12345678901", "99999999999999999999"]) {
      resetAgentCallWindowsForTest();
      const app = makeApp();
      const res = await auth(request(app.app).patch(`/api/agent/v1/company-alerts/${id}`)).send({ paused: true });
      expect(res.status, id).toBe(400);
      expect(res.body).toEqual({ error: "Invalid alert", code: "invalid_alert"});
      expect(app.setPaused).not.toHaveBeenCalled();
      const del = await auth(request(app.app).delete(`/api/agent/v1/company-alerts/${id}`));
      expect(del.status, id).toBe(400);
      expect(del.body).toEqual({ error: "Invalid alert", code: "invalid_alert"});
      expect(app.remove).not.toHaveBeenCalled();
    }
    for (const body of [{}, { paused: "yes" }, { paused: 1 }, { paused: true, extra: 1 }]) {
      resetAgentCallWindowsForTest();
      const app = makeApp();
      const res = await auth(request(app.app).patch("/api/agent/v1/company-alerts/41")).send(body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(res.body).toEqual({ error: "Choose pause or resume for this alert.", code: "company_alert_action_required"});
      expect(app.setPaused).not.toHaveBeenCalled();
    }
  });

  it("answers 404 with the store's own message for another account's or a missing alert", async () => {
    const notFound = new Error("This alert is not in your account");
    const patch = makeApp({ setPausedError: notFound });
    const patchRes = await auth(request(patch.app).patch("/api/agent/v1/company-alerts/41")).send({ paused: true });
    expect(patchRes.status).toBe(404);
    expect(patchRes.body).toEqual({ error: notFound.message, code: "company_alert_not_found"});
    expect(patch.events).toContainEqual(expect.objectContaining({ action: "agent.company_alert_update", outcome: "denied", detail: "alert 41" }));

    resetAgentCallWindowsForTest();
    const del = makeApp({ removeError: notFound });
    const delRes = await auth(request(del.app).delete("/api/agent/v1/company-alerts/41"));
    expect(delRes.status).toBe(404);
    expect(delRes.body).toEqual({ error: notFound.message, code: "company_alert_not_found" });
    expect(del.events).toContainEqual(expect.objectContaining({ action: "agent.company_alert_delete", outcome: "denied", detail: "alert 41" }));
  });

  it("maps an unavailable store on pause and delete to 503 with a closed sentence and a failure", async () => {
    const patch = makeApp({ setPausedError: new Error("Database unavailable") });
    const patchRes = await auth(request(patch.app).patch("/api/agent/v1/company-alerts/41")).send({ paused: true });
    expect(patchRes.status).toBe(503);
    expect(patchRes.body).toEqual({ error: "We could not update this company alert.", code: "company_alerts_unavailable"});
    expect(patch.events).toContainEqual(expect.objectContaining({ action: "agent.company_alert_update", outcome: "failure", detail: "alert 41" }));

    resetAgentCallWindowsForTest();
    const del = makeApp({ removeError: new Error("We could not remove this alert") });
    const delRes = await auth(request(del.app).delete("/api/agent/v1/company-alerts/41"));
    expect(delRes.status).toBe(503);
    expect(delRes.body).toEqual({ error: "We could not remove this company alert.", code: "company_alerts_unavailable" });
    expect(del.events).toContainEqual(expect.objectContaining({ action: "agent.company_alert_delete", outcome: "failure", detail: "alert 41" }));
  });
});

describe("agent company-alert auth refusals (D-443 (2), D-734)", () => {
  it("refuses an unknown key with 401 before any store work", async () => {
    const app = makeApp({ grant: undefined });
    const res = await auth(request(app.app).get("/api/agent/v1/company-alerts"));
    expect(res.status).toBe(401);
    expect(app.list).not.toHaveBeenCalled();
  });

  it("refuses revoked, expired, paused and over-cap grants as the existing routes do", async () => {
    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    expect((await auth(request(revoked.app).get("/api/agent/v1/company-alerts"))).status).toBe(401);
    expect(revoked.list).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) });
    expect((await auth(request(expired.app).get("/api/agent/v1/company-alerts"))).status).toBe(401);
    expect(expired.list).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const paused = makeApp({ paused: true });
    expect((await auth(request(paused.app).get("/api/agent/v1/company-alerts"))).status).toBe(403);
    expect(paused.list).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const capped = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) {
      expect((await auth(request(capped.app).get("/api/agent/v1/company-alerts"))).status).toBe(200);
    }
    const over = await auth(request(capped.app).get("/api/agent/v1/company-alerts"));
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
  });
});
