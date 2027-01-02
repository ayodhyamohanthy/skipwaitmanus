// AGENT-ACT-developer-apps (D-443 (2), D-929): an agent acting for a signed-in person lists,
// registers, reads, updates the webhook of and submits the person's own developer apps through
// the same developer-app store, validation, ownership and plan gate the person's
// /developer-console routes use. Any live grant lists and reads the grant owner's own apps;
// registering, changing the webhook and submitting need the existing `send` scope. Every audit
// detail names only the app id, never the name, description, website, redirect URLs, webhook URL
// or client id.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP } from "../shared/seekerAgents";
import { ASSISTANT_PLAN_REQUIRED_MESSAGE, type DeveloperApp } from "../shared/assistant";
import { AssistantPlanRequiredError } from "./planGates";
import {
  registerSeekerAgentRoutes, resetAgentCallWindowsForTest,
  type GrantRow, type SeekerAgentRouteDeps,
} from "./seekerAgentRoutes";

const NOW = new Date("2026-12-21T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "a".repeat(64);
const APP: DeveloperApp = {
  id: 11, name: "Instinct", kind: "agent_mcp", description: "AI agent for referrals",
  website: "https://instinct.app", redirectUrls: ["https://instinct.app/cb"], scopes: ["companies:read"],
  status: "test", rejectReasons: [], webhookUrl: null, clientId: "sw_app_abc123",
  createdAt: "2026-12-20T00:00:00.000Z",
};
const OTHER_APP: DeveloperApp = { ...APP, id: 12, name: "Other", clientId: "sw_app_other" };
const CREATE_BODY = {
  name: "Instinct", kind: "agent_mcp", description: "AI agent for referrals",
  website: "https://instinct.app", redirectUrls: ["https://instinct.app/cb"], scopes: ["companies:read"], agreeToTerms: true,
};

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "hunt-bot", keyPrefix: "swa_aaaa", canLookup: true, canDraft: true, canSend: false, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null }>;
  list: ReturnType<typeof vi.fn>;
  create: ReturnType<typeof vi.fn>;
  get: ReturnType<typeof vi.fn>;
  updateWebhook: ReturnType<typeof vi.fn>;
  submit: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  developerAppsDep?: false;
  apps?: DeveloperApp[];
  listError?: unknown;
  createResult?: DeveloperApp | null;
  createError?: unknown;
  getResult?: DeveloperApp | null;
  getError?: unknown;
  webhookResult?: { id: number; webhookUrl: string | null };
  webhookError?: unknown;
  submitResult?: { id: number; status: "in_review" };
  submitError?: unknown;
} = {}): Harness {
  const events: Harness["events"] = [];
  const list = vi.fn(async (_userId: number) => {
    if (options.listError) throw options.listError;
    return options.apps ?? [APP];
  });
  const create = vi.fn(async (_userId: number, _input: Record<string, unknown>) => {
    if (options.createError) throw options.createError;
    return "createResult" in options ? options.createResult : APP;
  });
  const get = vi.fn(async (_userId: number, _appId: number) => {
    if (options.getError) throw options.getError;
    return "getResult" in options ? options.getResult : APP;
  });
  const updateWebhook = vi.fn(async (_userId: number, appId: number, input: { webhookUrl?: unknown }) => {
    if (options.webhookError) throw options.webhookError;
    return options.webhookResult ?? { id: appId, webhookUrl: typeof input.webhookUrl === "string" ? input.webhookUrl : null };
  });
  const submit = vi.fn(async (_userId: number, appId: number) => {
    if (options.submitError) throw options.submitError;
    return options.submitResult ?? { id: appId, status: "in_review" as const };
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
    ...(options.developerAppsDep === false ? {} : {
      developerApps: {
        list: list as unknown as NonNullable<SeekerAgentRouteDeps["developerApps"]>["list"],
        create: create as unknown as NonNullable<SeekerAgentRouteDeps["developerApps"]>["create"],
        get: get as unknown as NonNullable<SeekerAgentRouteDeps["developerApps"]>["get"],
        updateWebhook: updateWebhook as unknown as NonNullable<SeekerAgentRouteDeps["developerApps"]>["updateWebhook"],
        submit: submit as unknown as NonNullable<SeekerAgentRouteDeps["developerApps"]>["submit"],
      },
    }),
  });
  return { app, events, list, create, get, updateWebhook, submit, findGrantByKeyHash };
}

afterEach(() => resetAgentCallWindowsForTest());

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const listRequest = (app: express.Express) => auth(request(app).get("/api/agent/v1/developer-apps"));
const createRequest = (app: express.Express, body: unknown = CREATE_BODY) => auth(request(app).post("/api/agent/v1/developer-apps")).send(body);
const readRequest = (app: express.Express, id: string | number = 11) => auth(request(app).get(`/api/agent/v1/developer-apps/${id}`));
const webhookRequest = (app: express.Express, id: string | number = 11, body: unknown = { webhookUrl: "https://instinct.app/hooks" }) =>
  auth(request(app).put(`/api/agent/v1/developer-apps/${id}/webhook`)).send(body);
const submitRequest = (app: express.Express, id: string | number = 11) => auth(request(app).post(`/api/agent/v1/developer-apps/${id}/submit`));

describe("agent developer-apps switches (D-443 (2), D-929)", () => {
  it("answers 404 on all five routes while the agent switch is off, before identity or store work", async () => {
    const off = makeApp({ enabled: false });
    expect((await listRequest(off.app)).status).toBe(404);
    expect((await createRequest(off.app)).status).toBe(404);
    expect((await readRequest(off.app)).status).toBe(404);
    expect((await webhookRequest(off.app)).status).toBe(404);
    expect((await submitRequest(off.app)).status).toBe(404);
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.list).not.toHaveBeenCalled();
    expect(off.create).not.toHaveBeenCalled();
    expect(off.get).not.toHaveBeenCalled();
    expect(off.updateWebhook).not.toHaveBeenCalled();
    expect(off.submit).not.toHaveBeenCalled();
  });

  it("answers 503 with a plain fallback on all five routes when the dep is not wired", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }), developerAppsDep: false });
    expect((await listRequest(app.app)).status).toBe(503);
    expect((await createRequest(app.app)).status).toBe(503);
    expect((await readRequest(app.app)).status).toBe(503);
    expect((await webhookRequest(app.app)).status).toBe(503);
    expect((await submitRequest(app.app)).status).toBe(503);
    for (const action of ["agent.developer_app_list", "agent.developer_app_create", "agent.developer_app_read", "agent.developer_app_webhook", "agent.developer_app_submit"]) {
      expect(app.events).toContainEqual(expect.objectContaining({ action, outcome: "failure" }));
    }
  });
});

describe("GET /api/agent/v1/developer-apps (D-443 (2), D-929)", () => {
  it("lets any live grant list only the grant owner's own apps with the console's DeveloperApp fields", async () => {
    const app = makeApp({ grant: grantFor({ canLookup: false, canDraft: false, canSend: false }), apps: [APP] });
    const res = await listRequest(app.app);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ apps: [APP] });
    expect(app.list).toHaveBeenCalledWith(7);
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.developer_app_list", outcome: "success", userId: 7, grantId: 1 }));
    expect(JSON.stringify(res.body)).not.toMatch(/secret/i);
  });

  it("answers 503 with a plain fallback when the store fails and records a failure", async () => {
    const app = makeApp({ listError: new Error("Database unavailable") });
    const res = await listRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: "We could not load your apps", code: "developer_apps_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.developer_app_list", outcome: "failure" }));
  });
});

describe("POST /api/agent/v1/developer-apps (D-443 (2), D-929)", () => {
  it("registers an app for the grant owner with the send scope and answers the same DeveloperApp", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }) });
    const res = await createRequest(app.app);
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ app: APP });
    expect(app.create).toHaveBeenCalledWith(7, {
      name: "Instinct", kind: "agent_mcp", description: "AI agent for referrals",
      website: "https://instinct.app", redirectUrls: ["https://instinct.app/cb"], scopes: ["companies:read"], agreeToTerms: true,
    });
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.developer_app_create", outcome: "success", detail: "app 11" }));
    expect(JSON.stringify(app.events)).not.toMatch(/Instinct|AI agent|instinct\.app|companies:read|sw_app_abc123/);
  });

  it("passes agreeToTerms as false when the body omits it and lets the store refuse", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }), createError: new Error("Agree to the developer terms to register an app") });
    const { agreeToTerms: _omitted, ...withoutTerms } = CREATE_BODY;
    const res = await createRequest(app.app, withoutTerms);
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: "Agree to the developer terms to register an app", code: "developer_app_create_refused"});
    expect(app.create).toHaveBeenCalledWith(7, expect.objectContaining({ agreeToTerms: false }));
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.developer_app_create", outcome: "denied", detail: "invalid input" }));
  });

  it("refuses a grant without the send scope with 403 and never calls the store", async () => {
    const app = makeApp({ grant: grantFor({ canSend: false }) });
    const res = await createRequest(app.app);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: AGENT_ERROR.developerAppsScope, code: "developer_apps_scope"});
    expect(app.create).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.developer_app_create", outcome: "denied", detail: AGENT_ERROR.developerAppsScope }));
  });

  it.each([
    "Give your app a name (2–80 characters)",
    "Choose what you are building",
    "Describe what your app does for job seekers",
    "Enter a valid website URL",
    "Enter 1–10 valid redirect URLs",
    "Choose only the listed permissions",
    "Agree to the developer terms to register an app",
  ])("maps the store's validation message %j to the person's 400", async (message) => {
    const app = makeApp({ grant: grantFor({ canSend: true }), createError: new Error(message) });
    const res = await createRequest(app.app);
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: message, code: "developer_app_create_refused"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.developer_app_create", outcome: "denied", detail: "invalid input" }));
  });

  it("maps the assistant plan gate to the person's 402 and records a denial", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }), createError: new AssistantPlanRequiredError() });
    const res = await createRequest(app.app);
    expect(res.status).toBe(402);
    expect(res.body).toEqual({ error: ASSISTANT_PLAN_REQUIRED_MESSAGE, code: "developer_app_create_refused"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.developer_app_create", outcome: "denied" }));
  });

  it("answers 503 with a plain fallback when the store is unavailable", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }), createError: new Error("Database unavailable") });
    const res = await createRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: "We could not register this app", code: "developer_app_create_refused"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.developer_app_create", outcome: "failure" }));
  });
});

describe("GET /api/agent/v1/developer-apps/:appId (D-443 (2), D-929)", () => {
  it("reads the grant owner's own app with any live grant and audits only the app id", async () => {
    const app = makeApp({ grant: grantFor({ canLookup: false, canDraft: false, canSend: false }) });
    const res = await readRequest(app.app, 11);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ app: APP });
    expect(app.get).toHaveBeenCalledWith(7, 11);
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.developer_app_read", outcome: "success", detail: "app 11" }));
    expect(JSON.stringify(app.events)).not.toMatch(/Instinct|AI agent|instinct\.app|companies:read|sw_app_abc123/);
  });

  it("answers 404 for another user's app or a missing app and never leaks it", async () => {
    const app = makeApp({ getResult: null });
    const res = await readRequest(app.app, 12);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "This app is not in your console", code: "app_not_in_console"});
    expect(app.get).toHaveBeenCalledWith(7, 12);
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.developer_app_read", outcome: "denied", detail: "app 12" }));
  });

  it.each(["abc", "0", "-1", "1.5", "99999999999"])("answers 404 This app is not in your console for the bad id %j without calling the store", async (id) => {
    const app = makeApp();
    const res = await readRequest(app.app, id);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "This app is not in your console", code: "app_not_in_console"});
    expect(app.get).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.developer_app_read", outcome: "denied", detail: "invalid app id" }));
  });

  it("answers 503 with a plain fallback when the store fails", async () => {
    const app = makeApp({ getError: new Error("Database unavailable") });
    const res = await readRequest(app.app, 11);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: "We could not load this app", code: "developer_app_refused"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.developer_app_read", outcome: "failure", detail: "app 11" }));
  });
});

describe("PUT /api/agent/v1/developer-apps/:appId/webhook (D-443 (2), D-929)", () => {
  it("updates the grant owner's webhook with the send scope and answers the updated app", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }) });
    const res = await webhookRequest(app.app, 11, { webhookUrl: "https://instinct.app/hooks" });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ app: { id: 11, webhookUrl: "https://instinct.app/hooks" } });
    expect(app.updateWebhook).toHaveBeenCalledWith(7, 11, { webhookUrl: "https://instinct.app/hooks" });
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.developer_app_webhook", outcome: "success", detail: "app 11" }));
    expect(JSON.stringify(app.events)).not.toMatch(/instinct\.app\/hooks|Instinct|sw_app_abc123/);
  });

  it("refuses a grant without the send scope with 403 and never calls the store", async () => {
    const app = makeApp({ grant: grantFor({ canSend: false }) });
    const res = await webhookRequest(app.app);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: AGENT_ERROR.developerAppsScope, code: "developer_apps_scope"});
    expect(app.updateWebhook).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.developer_app_webhook", outcome: "denied", detail: AGENT_ERROR.developerAppsScope }));
  });

  it("maps a bad webhook URL to the person's 400 and another user's app to 404", async () => {
    const badUrl = makeApp({ grant: grantFor({ canSend: true }), webhookError: new Error("Enter a valid webhook URL") });
    const invalid = await webhookRequest(badUrl.app, 11, { webhookUrl: "not-a-url" });
    expect(invalid.status).toBe(400);
    expect(invalid.body).toEqual({ error: "Enter a valid webhook URL", code: "developer_app_webhook_refused"});
    expect(badUrl.events).toContainEqual(expect.objectContaining({ action: "agent.developer_app_webhook", outcome: "denied", detail: "app 11" }));

    const foreign = makeApp({ grant: grantFor({ canSend: true }), webhookError: new Error("This app is not in your console") });
    const missing = await webhookRequest(foreign.app, 12);
    expect(missing.status).toBe(404);
    expect(missing.body).toEqual({ error: "This app is not in your console", code: "developer_app_webhook_refused" });
    expect(foreign.events).toContainEqual(expect.objectContaining({ action: "agent.developer_app_webhook", outcome: "denied", detail: "app 12" }));
  });

  it("answers 404 for a bad id and 503 when the store is unavailable", async () => {
    const badId = makeApp({ grant: grantFor({ canSend: true }) });
    const invalid = await webhookRequest(badId.app, "abc");
    expect(invalid.status).toBe(404);
    expect(invalid.body).toEqual({ error: "This app is not in your console", code: "app_not_in_console"});
    expect(badId.updateWebhook).not.toHaveBeenCalled();

    const down = makeApp({ grant: grantFor({ canSend: true }), webhookError: new Error("Database unavailable") });
    const unavailable = await webhookRequest(down.app);
    expect(unavailable.status).toBe(503);
    expect(unavailable.body).toEqual({ error: "We could not save that webhook", code: "developer_app_webhook_refused"});
    expect(down.events).toContainEqual(expect.objectContaining({ action: "agent.developer_app_webhook", outcome: "failure", detail: "app 11" }));
  });
});

describe("POST /api/agent/v1/developer-apps/:appId/submit (D-443 (2), D-929)", () => {
  it("submits the grant owner's test app for review with the send scope and answers the updated app", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }) });
    const res = await submitRequest(app.app, 11);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ app: { id: 11, status: "in_review" } });
    expect(app.submit).toHaveBeenCalledWith(7, 11);
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.developer_app_submit", outcome: "success", detail: "app 11" }));
    expect(JSON.stringify(app.events)).not.toMatch(/Instinct|instinct\.app|sw_app_abc123/);
  });

  it("refuses a grant without the send scope with 403 and never calls the store", async () => {
    const app = makeApp({ grant: grantFor({ canSend: false }) });
    const res = await submitRequest(app.app);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: AGENT_ERROR.developerAppsScope, code: "developer_apps_scope"});
    expect(app.submit).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.developer_app_submit", outcome: "denied", detail: AGENT_ERROR.developerAppsScope }));
  });

  it("maps the status rule to the person's 400 and another user's app to 404", async () => {
    const wrongStatus = makeApp({ grant: grantFor({ canSend: true }), submitError: new Error("Only test apps can be submitted for review") });
    const refused = await submitRequest(wrongStatus.app, 11);
    expect(refused.status).toBe(400);
    expect(refused.body).toEqual({ error: "Only test apps can be submitted for review", code: "developer_app_submit_refused"});
    expect(wrongStatus.events).toContainEqual(expect.objectContaining({ action: "agent.developer_app_submit", outcome: "denied", detail: "app 11" }));

    const foreign = makeApp({ grant: grantFor({ canSend: true }), submitError: new Error("This app is not in your console") });
    const missing = await submitRequest(foreign.app, 12);
    expect(missing.status).toBe(404);
    expect(missing.body).toEqual({ error: "This app is not in your console", code: "developer_app_submit_refused" });
    expect(foreign.events).toContainEqual(expect.objectContaining({ action: "agent.developer_app_submit", outcome: "denied", detail: "app 12" }));
  });

  it("answers 404 for a bad id and 503 when the store is unavailable", async () => {
    const badId = makeApp({ grant: grantFor({ canSend: true }) });
    const invalid = await submitRequest(badId.app, "abc");
    expect(invalid.status).toBe(404);
    expect(invalid.body).toEqual({ error: "This app is not in your console", code: "app_not_in_console"});
    expect(badId.submit).not.toHaveBeenCalled();

    const down = makeApp({ grant: grantFor({ canSend: true }), submitError: new Error("Database unavailable") });
    const unavailable = await submitRequest(down.app);
    expect(unavailable.status).toBe(503);
    expect(unavailable.body).toEqual({ error: "We could not submit this app", code: "developer_app_submit_refused"});
    expect(down.events).toContainEqual(expect.objectContaining({ action: "agent.developer_app_submit", outcome: "failure", detail: "app 11" }));
  });
});

describe("agent developer-apps auth refusals (D-443 (2), D-929)", () => {
  it("refuses revoked, expired, paused and over-cap grants as the existing routes do", async () => {
    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW, canSend: true }) });
    expect((await listRequest(revoked.app)).status).toBe(401);
    expect((await createRequest(revoked.app)).status).toBe(401);
    expect((await readRequest(revoked.app)).status).toBe(401);
    expect((await webhookRequest(revoked.app)).status).toBe(401);
    expect((await submitRequest(revoked.app)).status).toBe(401);
    expect(revoked.list).not.toHaveBeenCalled();
    expect(revoked.create).not.toHaveBeenCalled();
    expect(revoked.get).not.toHaveBeenCalled();
    expect(revoked.updateWebhook).not.toHaveBeenCalled();
    expect(revoked.submit).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1), canSend: true }) });
    expect((await listRequest(expired.app)).status).toBe(401);
    expect((await createRequest(expired.app)).status).toBe(401);
    expect(expired.list).not.toHaveBeenCalled();
    expect(expired.create).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const paused = makeApp({ paused: true, grant: grantFor({ canSend: true }) });
    expect((await listRequest(paused.app)).status).toBe(403);
    expect((await createRequest(paused.app)).status).toBe(403);
    expect(paused.list).not.toHaveBeenCalled();
    expect(paused.create).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const capped = makeApp({ grant: grantFor({ canSend: true }) });
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) {
      expect((await listRequest(capped.app)).status).toBe(200);
    }
    const over = await listRequest(capped.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
  });
});
