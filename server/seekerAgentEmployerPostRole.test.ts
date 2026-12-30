// AGENT-ACT-employer-post-role (D-45000, D-443 (2)): an agent acting for an approved employer posts
// the grant owner's own urgent (hiring_now) role through the same publishEmployerOpportunity store
// the person's POST /api/employer/opportunities calls. It needs the `send` scope, publishes only
// under the grant owner's own approved employer account, keeps every other employer write
// person-only, and its audit event carries only the outcome — never a role title, link, location,
// compensation or company domain.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AGENT_ERROR,
  agentEmployerOpportunityPostResponseSchema,
  agentEmployerOpportunityPostSchema,
} from "../shared/seekerAgents";
import { registerEmployerRoutes, type EmployerRouteDeps } from "./employerRoutes";
import {
  registerSeekerAgentRoutes, resetAgentCallWindowsForTest,
  type GrantRow, type SeekerAgentRouteDeps,
} from "./seekerAgentRoutes";

const NOW = new Date("2026-12-20T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "e".repeat(64);
const EMPLOYER_ACCESS_REQUIRED = "Employer access is required";
const EMPLOYER_POST_SCOPE = "Posting a role needs the send scope.";
const EMPLOYER_POST_UNAVAILABLE = "Posting a role is unavailable right now. Nothing was changed.";
const BODY = {
  roleTitle: "Staff Engineer",
  targetRoleUrl: "https://northwind.test/careers/42",
  location: "Remote",
  compensation: "INR 40-50L",
};
const POSTED = {
  id: 42,
  companyDomain: "northwind.test",
  kind: "hiring_now" as const,
  roleTitle: "Staff Engineer",
  location: "Remote",
  compensation: "INR 40-50L",
};

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "employer-bot", keyPrefix: "swa_eeee", canLookup: true, canDraft: true, canSend: true, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null }>;
  publishOpportunity: ReturnType<typeof vi.fn>;
  isEmployer: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  employerToolsDep?: false;
  publishDep?: false;
  isEmployer?: boolean;
  isEmployerError?: unknown;
  publishResult?: typeof POSTED;
  publishError?: unknown;
  allowedUser?: (userId: number) => boolean;
} = {}): Harness {
  const events: Harness["events"] = [];
  const publishOpportunity = vi.fn(async (_userId: number, _input: typeof BODY) => {
    if (options.publishError) throw options.publishError;
    return options.publishResult ?? POSTED;
  });
  const isEmployer = vi.fn(async (_userId: number) => {
    if (options.isEmployerError) throw options.isEmployerError;
    return options.isEmployer ?? true;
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
    allowedUser: options.allowedUser ?? (userId => userId === 7),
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
    ...(options.employerToolsDep === false ? {} : {
      employerTools: {
        account: vi.fn() as unknown as NonNullable<SeekerAgentRouteDeps["employerTools"]>["account"],
        talent: vi.fn() as unknown as NonNullable<SeekerAgentRouteDeps["employerTools"]>["talent"],
        opportunities: vi.fn() as unknown as NonNullable<SeekerAgentRouteDeps["employerTools"]>["opportunities"],
        spendHistory: vi.fn() as unknown as NonNullable<SeekerAgentRouteDeps["employerTools"]>["spendHistory"],
        isEmployer: isEmployer as unknown as NonNullable<SeekerAgentRouteDeps["employerTools"]>["isEmployer"],
        ...(options.publishDep === false ? {} : {
          publishOpportunity: publishOpportunity as unknown as NonNullable<SeekerAgentRouteDeps["employerTools"]>["publishOpportunity"],
        }),
      },
    }),
  });
  return { app, events, publishOpportunity, isEmployer, findGrantByKeyHash };
}

afterEach(() => resetAgentCallWindowsForTest());

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const postRole = (app: express.Express, body: unknown = BODY) => auth(request(app).post("/api/agent/v1/employer/opportunities")).send(body as object);

describe("shared agent employer opportunity post schemas (D-45000, D-443 (2))", () => {
  it("accepts the four-field role body trimmed and rejects unknown, missing or over-long fields", () => {
    expect(agentEmployerOpportunityPostSchema.parse({
      roleTitle: " Staff Engineer ", targetRoleUrl: " https://northwind.test/careers/42 ", location: " Remote ", compensation: " INR 40-50L ",
    })).toEqual(BODY);
    expect(agentEmployerOpportunityPostSchema.parse({ roleTitle: "Staff Engineer", targetRoleUrl: "https://northwind.test/careers/42" }))
      .toEqual({ roleTitle: "Staff Engineer", targetRoleUrl: "https://northwind.test/careers/42" });
    for (const bad of [
      { targetRoleUrl: "https://northwind.test/careers/42" },
      { roleTitle: "Staff Engineer" },
      { roleTitle: "   ", targetRoleUrl: "https://northwind.test/careers/42" },
      { roleTitle: "Staff Engineer", targetRoleUrl: "   " },
      { roleTitle: "Staff Engineer", targetRoleUrl: "https://northwind.test/careers/42", userId: 99 },
      { roleTitle: "Staff Engineer", targetRoleUrl: "https://northwind.test/careers/42", companyDomain: "northwind.test" },
      { roleTitle: "x".repeat(181), targetRoleUrl: "https://northwind.test/careers/42" },
      { roleTitle: "Staff Engineer", targetRoleUrl: "x".repeat(2049) },
      { roleTitle: "Staff Engineer", targetRoleUrl: "https://northwind.test/careers/42", location: "x".repeat(181) },
      { roleTitle: "Staff Engineer", targetRoleUrl: "https://northwind.test/careers/42", compensation: "x".repeat(81) },
    ]) expect(agentEmployerOpportunityPostSchema.safeParse(bad).success).toBe(false);
  });

  it("accepts only the strict posted opportunity shape and rejects extra fields or another kind", () => {
    expect(agentEmployerOpportunityPostResponseSchema.parse({ opportunity: POSTED })).toEqual({ opportunity: POSTED });
    expect(agentEmployerOpportunityPostResponseSchema.parse({
      opportunity: { ...POSTED, location: null, compensation: null },
    })).toEqual({ opportunity: { ...POSTED, location: null, compensation: null } });
    expect(agentEmployerOpportunityPostResponseSchema.safeParse({ opportunity: { ...POSTED, targetRoleUrl: "x" } }).success).toBe(false);
    expect(agentEmployerOpportunityPostResponseSchema.safeParse({ opportunity: { ...POSTED, ownerId: 7 } }).success).toBe(false);
    expect(agentEmployerOpportunityPostResponseSchema.safeParse({ opportunity: { ...POSTED, kind: "walk_in" } }).success).toBe(false);
    expect(agentEmployerOpportunityPostResponseSchema.safeParse({ opportunity: POSTED, extra: true }).success).toBe(false);
  });
});

describe("POST /api/agent/v1/employer/opportunities switches and keys (D-45000, D-443 (2))", () => {
  it("answers 404 while the agent switch is off, before identity or store work", async () => {
    const app = makeApp({ enabled: false });
    const res = await postRole(app.app);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Not found" });
    expect(app.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(app.isEmployer).not.toHaveBeenCalled();
    expect(app.publishOpportunity).not.toHaveBeenCalled();
  });

  it("answers 401 for a missing, invalid or revoked agent key and never calls the employer store", async () => {
    const missing = makeApp();
    expect((await request(missing.app).post("/api/agent/v1/employer/opportunities").send(BODY)).status).toBe(401);
    expect(missing.findGrantByKeyHash).not.toHaveBeenCalled();

    const invalid = makeApp({ grant: undefined });
    expect((await postRole(invalid.app)).status).toBe(401);
    expect(invalid.publishOpportunity).not.toHaveBeenCalled();

    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    const revokedRes = await postRole(revoked.app);
    expect(revokedRes.status).toBe(401);
    expect(revoked.isEmployer).not.toHaveBeenCalled();
    expect(revoked.publishOpportunity).not.toHaveBeenCalled();
  });

  it("answers 403 employerPostScope for lookup-only and draft-only grants without calling the store", async () => {
    for (const scopes of [
      { canLookup: true, canDraft: false, canSend: false },
      { canLookup: false, canDraft: true, canSend: false },
      { canLookup: true, canDraft: true, canSend: false },
    ]) {
      resetAgentCallWindowsForTest();
      const app = makeApp({ grant: grantFor(scopes) });
      const res = await postRole(app.app);
      expect(res.status).toBe(403);
      expect(res.body).toEqual({ error: EMPLOYER_POST_SCOPE });
      expect(EMPLOYER_POST_SCOPE).toBe(AGENT_ERROR.employerPostScope);
      expect(app.isEmployer).not.toHaveBeenCalled();
      expect(app.publishOpportunity).not.toHaveBeenCalled();
      expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.employer_opportunity_posted", outcome: "denied", userId: 7, grantId: 1 }));
    }
  });

  it("answers 503 with the typed sentence when the employer tools dep or its publish function is not wired", async () => {
    const noDep = makeApp({ employerToolsDep: false });
    const noDepRes = await postRole(noDep.app);
    expect(noDepRes.status).toBe(503);
    expect(noDepRes.body).toEqual({ error: EMPLOYER_POST_UNAVAILABLE });
    expect(noDep.events).toContainEqual(expect.objectContaining({ action: "agent.employer_opportunity_posted", outcome: "failure", userId: 7, grantId: 1 }));

    resetAgentCallWindowsForTest();
    const noPublish = makeApp({ publishDep: false });
    const noPublishRes = await postRole(noPublish.app);
    expect(noPublishRes.status).toBe(503);
    expect(noPublishRes.body).toEqual({ error: EMPLOYER_POST_UNAVAILABLE });
    expect(noPublish.publishOpportunity).not.toHaveBeenCalled();
  });
});

describe("POST /api/agent/v1/employer/opportunities posting (D-45000, D-443 (2))", () => {
  it("publishes the grant owner's own urgent role through the store with no-store and an outcome-only audit event", async () => {
    const app = makeApp();
    const res = await postRole(app.app);
    expect(res.status).toBe(201);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ opportunity: POSTED });
    expect(agentEmployerOpportunityPostResponseSchema.parse(res.body)).toEqual({ opportunity: POSTED });
    expect(app.isEmployer).toHaveBeenCalledWith(7);
    expect(app.publishOpportunity).toHaveBeenCalledTimes(1);
    expect(app.publishOpportunity).toHaveBeenCalledWith(7, BODY);
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.employer_opportunity_posted", outcome: "success", userId: 7, grantId: 1,
    }));
    expect(JSON.stringify(app.events)).not.toMatch(/Staff Engineer|northwind|careers\/42|Remote|40-50L/);
  });

  it("trims the body before handing it to the store and never accepts a caller-chosen user or company", async () => {
    const app = makeApp();
    const res = await postRole(app.app, {
      roleTitle: " Staff Engineer ", targetRoleUrl: " https://northwind.test/careers/42 ", location: " Remote ", compensation: " INR 40-50L ",
    });
    expect(res.status).toBe(201);
    expect(app.publishOpportunity).toHaveBeenCalledWith(7, BODY);
    expect(app.publishOpportunity.mock.calls[0][0]).toBe(7);
  });

  it("answers 403 Employer access is required for a non-employer grant owner and never calls publish", async () => {
    const app = makeApp({ isEmployer: false });
    const res = await postRole(app.app);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: EMPLOYER_ACCESS_REQUIRED });
    expect(app.isEmployer).toHaveBeenCalledWith(7);
    expect(app.publishOpportunity).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.employer_opportunity_posted", outcome: "denied", userId: 7, grantId: 1 }));
  });

  it("answers 403 Employer access is required when the store refuses an unapproved employer or a missing account", async () => {
    const app = makeApp({ publishError: new Error("Employer access is required") });
    const res = await postRole(app.app);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: EMPLOYER_ACCESS_REQUIRED });
    expect(app.publishOpportunity).toHaveBeenCalledWith(7, BODY);
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.employer_opportunity_posted", outcome: "denied", userId: 7, grantId: 1 }));
  });

  it("answers 400 for unknown fields, a missing title or a missing link and never calls the store", async () => {
    for (const body of [
      { ...BODY, userId: 99 },
      { targetRoleUrl: BODY.targetRoleUrl },
      { roleTitle: BODY.roleTitle },
      { roleTitle: "   ", targetRoleUrl: BODY.targetRoleUrl },
      {},
    ]) {
      resetAgentCallWindowsForTest();
      const app = makeApp();
      const res = await postRole(app.app, body);
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: AGENT_ERROR.employerPostInvalid });
      expect(app.isEmployer).not.toHaveBeenCalled();
      expect(app.publishOpportunity).not.toHaveBeenCalled();
      expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.employer_opportunity_posted", outcome: "denied", userId: 7, grantId: 1 }));
    }
  });

  it("answers 400 with the store's own refusal sentence for the allowance cap, a link outside the company's domains and a missing company domain", async () => {
    for (const refusal of [
      "Add the role you are hiring for",
      "Add the link to the role you are hiring for",
      "You can keep 3 openings live at once. Let one close before adding another.",
      "You have reached today's posting limit of 10. Try again tomorrow.",
      "The job link must belong to your verified company",
      "The job link redirected outside your verified company",
      "This hosted job link could not be matched exactly to your verified company",
      "Your employer account is not linked to a company domain yet, so a post cannot name its company. Add the company domain to your employer application, or ask an administrator to link it.",
    ]) {
      resetAgentCallWindowsForTest();
      const app = makeApp({ publishError: new Error(refusal) });
      const res = await postRole(app.app);
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: refusal });
      expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.employer_opportunity_posted", outcome: "denied", userId: 7, grantId: 1 }));
    }
  });

  it("answers 503 with the typed sentence when the store or the employer check throws, without leaking the error text", async () => {
    const failingStore = makeApp({ publishError: new Error("Database unavailable") });
    const storeRes = await postRole(failingStore.app);
    expect(storeRes.status).toBe(503);
    expect(storeRes.body).toEqual({ error: EMPLOYER_POST_UNAVAILABLE });
    expect(failingStore.events).toContainEqual(expect.objectContaining({ action: "agent.employer_opportunity_posted", outcome: "failure", userId: 7, grantId: 1 }));
    expect(JSON.stringify(failingStore.events)).not.toMatch(/Database unavailable/);

    resetAgentCallWindowsForTest();
    const failingCheck = makeApp({ isEmployerError: new Error("connection ETIMEDOUT") });
    const checkRes = await postRole(failingCheck.app);
    expect(checkRes.status).toBe(503);
    expect(checkRes.body).toEqual({ error: EMPLOYER_POST_UNAVAILABLE });
    expect(failingCheck.publishOpportunity).not.toHaveBeenCalled();
    expect(JSON.stringify(failingCheck.events)).not.toMatch(/ETIMEDOUT/);
  });

  it("always publishes on the grant owner's own user id, never another account", async () => {
    const app = makeApp({ grant: grantFor({ userId: 42 }), allowedUser: userId => userId === 42 });
    const res = await postRole(app.app);
    expect(res.status).toBe(201);
    expect(app.isEmployer).toHaveBeenCalledWith(42);
    expect(app.publishOpportunity).toHaveBeenCalledWith(42, BODY);
    expect(app.publishOpportunity).not.toHaveBeenCalledWith(7, expect.anything());
  });

  it("shares the employer tools 30-a-minute limiter with the agent rate-limit sentence", async () => {
    const app = makeApp();
    for (let i = 0; i < 30; i += 1) expect((await request(app.app).post("/api/agent/v1/employer/opportunities").send(BODY)).status).toBe(401);
    const over = await request(app.app).post("/api/agent/v1/employer/opportunities").send(BODY);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited });
    expect(app.publishOpportunity).not.toHaveBeenCalled();
  });
});

describe("person employer writes stay unchanged (D-45000, D-443 (2))", () => {
  it("keeps the person's POST /api/employer/opportunities session-only and posts through the same store", async () => {
    const publish = vi.fn(async (_userId: number, _body: unknown) => ({
      id: 43, companyDomain: "northwind.test", kind: "hiring_now" as const, roleTitle: "Staff Engineer", location: null, compensation: null,
    }));
    const employerIdentity = { account: { id: 11, openId: "workos_employer", role: "user" as const }, primaryEmail: { emailAddress: "hiring@northwind.test" } };
    const personApp = express();
    personApp.use(express.json());
    registerEmployerRoutes(personApp, {
      resolveIdentity: async (req: express.Request) => (req.get("Authorization") ? undefined : employerIdentity),
      isEmployer: async () => true,
      publishEmployerOpportunity: publish,
    } as unknown as EmployerRouteDeps);

    const posted = await request(personApp).post("/api/employer/opportunities").send(BODY);
    expect(posted.status).toBe(201);
    expect(posted.body).toEqual({ opportunity: { id: 43, companyDomain: "northwind.test", kind: "hiring_now", roleTitle: "Staff Engineer", location: null, compensation: null } });
    expect(publish).toHaveBeenCalledWith(11, BODY);

    const byAgentKey = await auth(request(personApp).post("/api/employer/opportunities")).send(BODY);
    expect(byAgentKey.status).toBe(401);
    expect(byAgentKey.body).toEqual({ error: "Sign in to use the employer tools" });
    expect(publish).toHaveBeenCalledTimes(1);
  });

  it("still answers 404 on every other employer write under the grant surface", async () => {
    const app = makeApp();
    const call = (method: "post" | "put" | "patch" | "delete" | "get", path: string) => {
      const req = request(app.app);
      if (method === "post") return auth(req.post(path)).send(BODY);
      if (method === "put") return auth(req.put(path)).send(BODY);
      if (method === "patch") return auth(req.patch(path)).send(BODY);
      if (method === "delete") return auth(req.delete(path));
      return auth(req.get(path));
    };
    const writes: Array<["post" | "put" | "patch" | "delete" | "get", string]> = [
      ["post", "/api/agent/v1/employer/account"],
      ["post", "/api/agent/v1/employer/talent/tal_abcdefghijklmnopqrstuvwxyz123456/unlock"],
      ["post", "/api/agent/v1/employer/unlock-credits/purchase"],
      ["post", "/api/agent/v1/employer/opportunities/5/sponsor"],
      ["post", "/api/agent/v1/employer/talent/tal_abcdefghijklmnopqrstuvwxyz123456/intro"],
      ["put", "/api/agent/v1/employer/account"],
      ["patch", "/api/agent/v1/employer/opportunities/5"],
      ["delete", "/api/agent/v1/employer/opportunities/5"],
      ["get", "/api/agent/v1/employer/ats/connections"],
      ["post", "/api/agent/v1/employer/ats/connections"],
    ];
    for (const [method, path] of writes) {
      const res = await call(method, path);
      expect(res.status, `${method.toUpperCase()} ${path}`).toBe(404);
    }
    expect(app.publishOpportunity).not.toHaveBeenCalled();
  });
});
