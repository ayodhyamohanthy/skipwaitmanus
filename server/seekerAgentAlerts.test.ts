// AGENT-ACT-job-alerts (D-443 (2), D-640): an agent acting for a seeker lists, saves, pauses/resumes
// and removes the person's own saved job searches through the same store the person's own alert
// routes use. Any live grant reads; writes need the existing `draft` scope; every call records one
// audit event whose detail carries only the alert id and replayed/paused, never the search text.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP } from "../shared/seekerAgents";
import { savedJobAlertDeleteResponseSchema, savedJobAlertListResponseSchema, savedJobAlertResponseSchema, type SavedJobAlert } from "../shared/seekerJobAlerts";
import { SeekerJobAlertsStoreError } from "./seekerJobAlertsStore";
import { registerSeekerAgentRoutes, resetAgentCallWindowsForTest, type GrantRow, type SeekerAgentRouteDeps } from "./seekerAgentRoutes";

const NOW = new Date("2026-12-19T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "a".repeat(64);
const IDEMPOTENCY = "22222222-2222-4222-8222-222222222222";

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "hunt-bot", keyPrefix: "swa_aaaa", canLookup: true, canDraft: true, canSend: false, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

const ALERT: SavedJobAlert = {
  id: 41, query: "product designer", location: "Bengaluru", workMode: "remote", companySlug: "acme",
  paused: false, lastMatchedJobId: 0, lastSentAt: null, createdAt: "2026-12-19T08:00:00.000Z",
};
const INPUT = { query: "product designer", location: "Bengaluru", workMode: "remote", companySlug: "acme", idempotencyKey: IDEMPOTENCY };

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
  alertsEnabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  jobAlertsDep?: false;
  listResult?: SavedJobAlert[];
  listError?: unknown;
  createResult?: { alert: SavedJobAlert; replayed: boolean };
  createError?: unknown;
  setPausedResult?: SavedJobAlert;
  setPausedError?: unknown;
  removeResult?: { deleted: true; id: number };
  removeError?: unknown;
} = {}): Harness {
  const events: Harness["events"] = [];
  const list = vi.fn(async () => {
    if (options.listError) throw options.listError;
    return options.listResult ?? [ALERT];
  });
  const create = vi.fn(async () => {
    if (options.createError) throw options.createError;
    return options.createResult ?? { alert: ALERT, replayed: false };
  });
  const setPaused = vi.fn(async (_userId: number, _alertId: number, input: { paused: boolean }) => {
    if (options.setPausedError) throw options.setPausedError;
    return options.setPausedResult ?? { ...ALERT, paused: input.paused };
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
    ...(options.jobAlertsDep === false ? {} : {
      jobAlerts: {
        enabled: () => options.alertsEnabled ?? true,
        list: list as unknown as NonNullable<SeekerAgentRouteDeps["jobAlerts"]>["list"],
        create: create as unknown as NonNullable<SeekerAgentRouteDeps["jobAlerts"]>["create"],
        setPaused: setPaused as unknown as NonNullable<SeekerAgentRouteDeps["jobAlerts"]>["setPaused"],
        remove: remove as unknown as NonNullable<SeekerAgentRouteDeps["jobAlerts"]>["remove"],
      },
    }),
  });
  return { app, events, list, create, setPaused, remove, findGrantByKeyHash };
}

afterEach(() => resetAgentCallWindowsForTest());

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);

describe("agent job-alert switches (D-443 (2), D-640)", () => {
  it("answers 404 while the agent switch or the alerts switch is off, before identity or store work", async () => {
    for (const method of ["get", "post", "patch", "delete"] as const) {
      const off = makeApp({ enabled: false });
      const path = method === "get" || method === "post" ? "/api/agent/v1/job-alerts" : "/api/agent/v1/job-alerts/41";
      const res = await auth((request(off.app) as unknown as Record<string, (url: string) => request.Test>)[method](path)).send(method === "post" ? INPUT : method === "patch" ? { paused: true } : {});
      expect(res.status, `${method} agent off`).toBe(404);
      expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
      expect(off.list).not.toHaveBeenCalled();
      expect(off.create).not.toHaveBeenCalled();
      resetAgentCallWindowsForTest();

      const closed = makeApp({ alertsEnabled: false });
      const closedRes = await auth((request(closed.app) as unknown as Record<string, (url: string) => request.Test>)[method](path)).send(method === "post" ? INPUT : method === "patch" ? { paused: true } : {});
      expect(closedRes.status, `${method} alerts off`).toBe(404);
      expect(closed.findGrantByKeyHash).not.toHaveBeenCalled();
      expect(closed.list).not.toHaveBeenCalled();
      resetAgentCallWindowsForTest();
    }
  });

  it("answers 503 with a plain fallback when the alert store dep is not wired", async () => {
    const app = makeApp({ jobAlertsDep: false });
    expect((await auth(request(app.app).get("/api/agent/v1/job-alerts"))).status).toBe(503);
    expect((await auth(request(app.app).post("/api/agent/v1/job-alerts")).send(INPUT)).status).toBe(503);
    expect((await auth(request(app.app).patch("/api/agent/v1/job-alerts/41")).send({ paused: true })).status).toBe(503);
    expect((await auth(request(app.app).delete("/api/agent/v1/job-alerts/41"))).status).toBe(503);
  });
});

describe("GET /api/agent/v1/job-alerts (D-443 (2), D-640)", () => {
  it("lets any live grant list only the grant owner's own alerts newest first", async () => {
    const app = makeApp({ grant: grantFor({ canDraft: false, canSend: false, canLookup: false }) });
    const res = await auth(request(app.app).get("/api/agent/v1/job-alerts"));
    expect(res.status).toBe(200);
    expect(savedJobAlertListResponseSchema.parse(res.body)).toEqual({ alerts: [ALERT] });
    expect(app.list).toHaveBeenCalledWith(7);
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.job_alerts_list", outcome: "success", userId: 7, grantId: 1 }));
    expect(JSON.stringify(app.events)).not.toContain("product designer");
  });

  it("maps a store error to its own status and message and records a failure", async () => {
    const app = makeApp({ listError: new SeekerJobAlertsStoreError("unavailable", "We could not load your saved job searches.") });
    const res = await auth(request(app.app).get("/api/agent/v1/job-alerts"));
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: "We could not load your saved job searches.", code: "job_alert_error"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.job_alerts_list", outcome: "failure" }));
  });
});

describe("POST /api/agent/v1/job-alerts (D-443 (2), D-640)", () => {
  it("creates with the exact validated input and grant.userId, answering 201 new and 200 replay", async () => {
    const app = makeApp();
    const created = await auth(request(app.app).post("/api/agent/v1/job-alerts")).send(INPUT);
    expect(created.status).toBe(201);
    expect(savedJobAlertResponseSchema.parse(created.body)).toEqual({ alert: ALERT });
    expect(app.create).toHaveBeenCalledWith(7, INPUT);
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.job_alert_create", outcome: "success", detail: "alert 41" }));
    expect(JSON.stringify(app.events)).not.toMatch(/product designer|Bengaluru|acme/);

    resetAgentCallWindowsForTest();
    const replay = makeApp({ createResult: { alert: ALERT, replayed: true } });
    const replayed = await auth(request(replay.app).post("/api/agent/v1/job-alerts")).send(INPUT);
    expect(replayed.status).toBe(200);
    expect(replay.events).toContainEqual(expect.objectContaining({ action: "agent.job_alert_create", outcome: "success", detail: "alert 41 replayed" }));
  });

  it("refuses a grant without the draft scope with 403 and never touches the store", async () => {
    const app = makeApp({ grant: grantFor({ canDraft: false }) });
    const res = await auth(request(app.app).post("/api/agent/v1/job-alerts")).send(INPUT);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: AGENT_ERROR.alertsScope, code: "alerts_scope"});
    expect(app.create).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.job_alert_create", outcome: "denied", detail: AGENT_ERROR.alertsScope }));
  });

  it("refuses invalid input with 400 and never touches the store", async () => {
    for (const body of [{}, { ...INPUT, query: "x" }, { ...INPUT, workMode: "onsite-ish" }, { ...INPUT, idempotencyKey: "not-a-uuid" }, { ...INPUT, extra: true }]) {
      resetAgentCallWindowsForTest();
      const app = makeApp();
      const res = await auth(request(app.app).post("/api/agent/v1/job-alerts")).send(body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(res.body).toEqual({ error: "Check the job search and try again.", code: "invalid_job_search"});
      expect(app.create).not.toHaveBeenCalled();
      expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.job_alert_create", outcome: "denied" }));
    }
  });

  it("keeps the store's own status and plain message for duplicate, cap, account and unavailable errors", async () => {
    for (const [error, status, outcome] of [
      [new SeekerJobAlertsStoreError("duplicate_search", "You already save this search."), 400, "denied"],
      [new SeekerJobAlertsStoreError("search_limit", "You reached your saved-search limit."), 400, "denied"],
      [new SeekerJobAlertsStoreError("account_not_ready", "Sign in again to manage your saved job searches."), 403, "denied"],
      [new SeekerJobAlertsStoreError("unavailable", "We could not save this alert."), 503, "failure"],
    ] as const) {
      resetAgentCallWindowsForTest();
      const app = makeApp({ createError: error });
      const res = await auth(request(app.app).post("/api/agent/v1/job-alerts")).send(INPUT);
      expect(res.status).toBe(status);
      expect(res.body).toEqual({ error: error.message, code: "job_alert_error"});
      expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.job_alert_create", outcome }));
    }
  });
});

describe("PATCH and DELETE /api/agent/v1/job-alerts/:alertId (D-443 (2), D-640)", () => {
  it("pauses and resumes the grant owner's alert and answers the shared schema", async () => {
    for (const paused of [true, false]) {
      resetAgentCallWindowsForTest();
      const app = makeApp();
      const res = await auth(request(app.app).patch("/api/agent/v1/job-alerts/41")).send({ paused });
      expect(res.status).toBe(200);
      expect(savedJobAlertResponseSchema.parse(res.body)).toEqual({ alert: { ...ALERT, paused } });
      expect(app.setPaused).toHaveBeenCalledWith(7, 41, { paused });
      expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.job_alert_update", outcome: "success", detail: `alert 41 paused ${paused}` }));
    }
  });

  it("deletes the grant owner's alert and answers the shared schema", async () => {
    const app = makeApp();
    const res = await auth(request(app.app).delete("/api/agent/v1/job-alerts/41"));
    expect(res.status).toBe(200);
    expect(savedJobAlertDeleteResponseSchema.parse(res.body)).toEqual({ deleted: true, id: 41 });
    expect(app.remove).toHaveBeenCalledWith(7, 41);
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.job_alert_delete", outcome: "success", detail: "alert 41" }));
  });

  it("refuses a grant without the draft scope with 403 on pause and delete", async () => {
    const app = makeApp({ grant: grantFor({ canDraft: false }) });
    const patch = await auth(request(app.app).patch("/api/agent/v1/job-alerts/41")).send({ paused: true });
    expect(patch.status).toBe(403);
    expect(patch.body).toEqual({ error: AGENT_ERROR.alertsScope, code: "alerts_scope"});
    const del = await auth(request(app.app).delete("/api/agent/v1/job-alerts/41"));
    expect(del.status).toBe(403);
    expect(del.body).toEqual({ error: AGENT_ERROR.alertsScope, code: "alerts_scope"});
    expect(app.setPaused).not.toHaveBeenCalled();
    expect(app.remove).not.toHaveBeenCalled();
  });

  it("refuses an invalid or out-of-range alert id and an invalid pause body with 400", async () => {
    for (const id of ["0", "abc", "-1", "12345678901", "99999999999999999999"]) {
      resetAgentCallWindowsForTest();
      const app = makeApp();
      const res = await auth(request(app.app).patch(`/api/agent/v1/job-alerts/${id}`)).send({ paused: true });
      expect(res.status, id).toBe(400);
      expect(res.body).toEqual({ error: "Invalid saved search.", code: "invalid_saved_search"});
      expect(app.setPaused).not.toHaveBeenCalled();
      const del = await auth(request(app.app).delete(`/api/agent/v1/job-alerts/${id}`));
      expect(del.status, id).toBe(400);
      expect(del.body).toEqual({ error: "Invalid saved search.", code: "invalid_saved_search"});
      expect(app.remove).not.toHaveBeenCalled();
    }
    for (const body of [{}, { paused: "yes" }, { paused: true, extra: 1 }]) {
      resetAgentCallWindowsForTest();
      const app = makeApp();
      const res = await auth(request(app.app).patch("/api/agent/v1/job-alerts/41")).send(body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(res.body).toEqual({ error: "Choose pause or resume for this saved search.", code: "saved_search_action_required"});
      expect(app.setPaused).not.toHaveBeenCalled();
    }
  });

  it("answers 404 with the store's message for another account's alert", async () => {
    const notFound = new SeekerJobAlertsStoreError("not_found", "This saved search is not in your account.");
    const patch = makeApp({ setPausedError: notFound });
    const patchRes = await auth(request(patch.app).patch("/api/agent/v1/job-alerts/41")).send({ paused: true });
    expect(patchRes.status).toBe(404);
    expect(patchRes.body).toEqual({ error: notFound.message, code: "job_alert_error"});
    expect(patch.events).toContainEqual(expect.objectContaining({ action: "agent.job_alert_update", outcome: "denied", detail: "alert 41" }));

    resetAgentCallWindowsForTest();
    const del = makeApp({ removeError: notFound });
    const delRes = await auth(request(del.app).delete("/api/agent/v1/job-alerts/41"));
    expect(delRes.status).toBe(404);
    expect(delRes.body).toEqual({ error: notFound.message, code: "job_alert_error" });
    expect(del.events).toContainEqual(expect.objectContaining({ action: "agent.job_alert_delete", outcome: "denied", detail: "alert 41" }));
  });
});

describe("agent job-alert auth refusals (D-443 (2), D-640)", () => {
  it("refuses revoked, expired, paused and over-cap grants as the existing routes do", async () => {
    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    expect((await auth(request(revoked.app).get("/api/agent/v1/job-alerts"))).status).toBe(401);
    expect(revoked.list).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) });
    expect((await auth(request(expired.app).get("/api/agent/v1/job-alerts"))).status).toBe(401);
    expect(expired.list).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const paused = makeApp({ paused: true });
    expect((await auth(request(paused.app).get("/api/agent/v1/job-alerts"))).status).toBe(403);
    expect(paused.list).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const capped = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) {
      expect((await auth(request(capped.app).get("/api/agent/v1/job-alerts"))).status).toBe(200);
    }
    const over = await auth(request(capped.app).get("/api/agent/v1/job-alerts"));
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
  });
});
