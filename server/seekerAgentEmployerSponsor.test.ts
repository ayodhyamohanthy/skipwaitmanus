// AGENT-ACT-employer-sponsor (D-7000000000, D-443 (2)): an agent acting for an approved employer
// sponsors the grant owner's own urgent role through the same sponsorCompanyOpportunity transaction
// the person's POST /api/employer/opportunities/:opportunityId/sponsor calls. It needs the `send`
// scope and an approved employer account, keeps the person route's own validation and D-040 pause
// switch (nothing charged while paused), maps the store's own refusal sentences the same way, and
// its audit event carries only the outcome and the tier — never the opportunity id, title, company
// domain, credits, owner id or idempotency key.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AGENT_ERROR,
  AGENT_HOURLY_CALL_CAP,
  agentEmployerSponsorResponseSchema,
} from "../shared/seekerAgents";
import { registerEmployerRoutes, type EmployerRouteDeps } from "./employerRoutes";
import {
  registerSeekerAgentRoutes, resetAgentCallWindowsForTest,
  type GrantRow, type SeekerAgentRouteDeps,
} from "./seekerAgentRoutes";

const NOW = new Date("2026-12-20T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "e".repeat(64);
const IDEMPOTENCY_KEY = "0123456789abcdef0123456789abcdef";
const EMPLOYER_ACCESS_REQUIRED = "Employer access is required";
const EMPLOYER_SPONSOR_SCOPE = "Sponsoring a role needs the send scope.";
const EMPLOYER_SPONSOR_PAUSED = "Paid placement is paused right now. Nothing was charged — please try again later.";
const EMPLOYER_SPONSOR_UNAVAILABLE = "Sponsoring this role is unavailable right now. Try again in a moment.";
const INVALID_REFERENCE = "Invalid opportunity reference";
const INVALID_TIER = "Choose a featured or spotlight sponsorship tier";
const INVALID_KEY = "A valid Idempotency-Key header is required";
const BODY = { tier: "featured" as const };
const SPONSORED_UNTIL = new Date("2027-01-10T00:00:00.000Z");
const SPONSORSHIP = {
  opportunityId: 5, tier: "featured" as const, sponsoredUntil: SPONSORED_UNTIL,
  creditsSpent: 10, credits: 15, replayed: false,
};
const EXPECTED_SPONSORSHIP = {
  opportunityId: 5, tier: "featured", sponsoredUntil: "2027-01-10T00:00:00.000Z",
  creditsSpent: 10, credits: 15, replayed: false,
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
  sponsorOpportunity: ReturnType<typeof vi.fn>;
  isEmployer: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

type MakeAppOptions = {
  enabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  employerToolsDep?: false;
  sponsorDep?: false;
  sponsorEnabledDep?: false;
  sponsorEnabled?: boolean;
  sponsorResult?: typeof SPONSORSHIP;
  sponsorError?: unknown;
  isEmployer?: boolean;
  isEmployerError?: unknown;
  allowedUser?: (userId: number) => boolean;
};

function makeApp(options: MakeAppOptions = {}): Harness {
  const events: Harness["events"] = [];
  const sponsorOpportunity = vi.fn(async (_userId: number, opportunityId: number, input: { tier: "featured" | "spotlight"; idempotencyKey: string }) => {
    if (options.sponsorError) throw options.sponsorError;
    return options.sponsorResult ?? { ...SPONSORSHIP, opportunityId, tier: input.tier };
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
        ...(options.sponsorDep === false ? {} : {
          sponsorOpportunity: sponsorOpportunity as unknown as NonNullable<SeekerAgentRouteDeps["employerTools"]>["sponsorOpportunity"],
        }),
        ...(options.sponsorEnabledDep === false ? {} : {
          sponsorEnabled: () => options.sponsorEnabled ?? true,
        }),
      },
    }),
  });
  return { app, events, sponsorOpportunity, isEmployer, findGrantByKeyHash };
}

afterEach(() => resetAgentCallWindowsForTest());

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const sponsorFor = (
  app: express.Express,
  options: { opportunityId?: string | number; body?: unknown; key?: string | null; suffix?: string } = {},
) => {
  const id = options.opportunityId ?? 5;
  let req = auth(request(app).post(`/api/agent/v1/employer/opportunities/${id}/sponsor${options.suffix ?? ""}`));
  const key = options.key === undefined ? IDEMPOTENCY_KEY : options.key;
  if (key !== null) req = req.set("Idempotency-Key", key);
  return req.send((options.body === undefined ? BODY : options.body) as object);
};

describe("shared agent employer sponsor schema (D-7000000000, D-443 (2))", () => {
  it("accepts only the strict sponsorship shape and rejects extra fields or bad values", () => {
    expect(agentEmployerSponsorResponseSchema.parse({ sponsorship: EXPECTED_SPONSORSHIP })).toEqual({ sponsorship: EXPECTED_SPONSORSHIP });
    expect(agentEmployerSponsorResponseSchema.parse({
      sponsorship: { ...EXPECTED_SPONSORSHIP, tier: "spotlight", replayed: true },
    })).toEqual({ sponsorship: { ...EXPECTED_SPONSORSHIP, tier: "spotlight", replayed: true } });
    for (const bad of [
      { sponsorship: { ...EXPECTED_SPONSORSHIP, companyDomain: "northwind.test" } },
      { sponsorship: { ...EXPECTED_SPONSORSHIP, ownerId: 7 } },
      { sponsorship: { ...EXPECTED_SPONSORSHIP, roleTitle: "Staff Engineer" } },
      { sponsorship: { ...EXPECTED_SPONSORSHIP, tier: "gold" } },
      { sponsorship: { ...EXPECTED_SPONSORSHIP, opportunityId: 0 } },
      { sponsorship: { ...EXPECTED_SPONSORSHIP, creditsSpent: -1 } },
      { sponsorship: { ...EXPECTED_SPONSORSHIP, credits: 1.5 } },
      { sponsorship: { ...EXPECTED_SPONSORSHIP, replayed: "no" } },
      { sponsorship: EXPECTED_SPONSORSHIP, extra: true },
      { sponsorship: null },
    ]) expect(agentEmployerSponsorResponseSchema.safeParse(bad).success).toBe(false);
  });
});

describe("POST /api/agent/v1/employer/opportunities/:opportunityId/sponsor switches and keys (D-7000000000)", () => {
  it("answers 404 while the agent switch is off, before identity or store work", async () => {
    const app = makeApp({ enabled: false });
    const res = await sponsorFor(app.app);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Not found", code: "not_found"});
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(app.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(app.isEmployer).not.toHaveBeenCalled();
    expect(app.sponsorOpportunity).not.toHaveBeenCalled();
  });

  it("answers 401 for a missing, invalid, revoked or expired key and never calls the employer store", async () => {
    const missing = makeApp();
    expect((await request(missing.app).post("/api/agent/v1/employer/opportunities/5/sponsor").send(BODY)).status).toBe(401);
    expect(missing.findGrantByKeyHash).not.toHaveBeenCalled();

    const invalid = makeApp({ grant: undefined });
    expect((await sponsorFor(invalid.app)).status).toBe(401);
    expect(invalid.sponsorOpportunity).not.toHaveBeenCalled();

    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    expect((await sponsorFor(revoked.app)).status).toBe(401);
    expect(revoked.isEmployer).not.toHaveBeenCalled();
    expect(revoked.sponsorOpportunity).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - HOUR) }) });
    const expiredRes = await sponsorFor(expired.app);
    expect(expiredRes.status).toBe(401);
    expect(expiredRes.body).toEqual({ error: AGENT_ERROR.expired, code: "expired"});
    expect(expired.isEmployer).not.toHaveBeenCalled();
    expect(expired.sponsorOpportunity).not.toHaveBeenCalled();
  });

  it("answers 403 paused while the grant owner has paused all agents and never calls the store", async () => {
    const app = makeApp({ paused: true });
    const res = await sponsorFor(app.app);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: AGENT_ERROR.paused, code: "paused"});
    expect(app.isEmployer).not.toHaveBeenCalled();
    expect(app.sponsorOpportunity).not.toHaveBeenCalled();
  });

  it("answers 429 when the grant is over its hourly call cap and never calls the store", async () => {
    const app = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) expect((await sponsorFor(app.app)).status).toBe(201);
    const over = await sponsorFor(app.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
    expect(app.sponsorOpportunity).toHaveBeenCalledTimes(AGENT_HOURLY_CALL_CAP);
  });

  it("answers 403 employerSponsorScope for lookup-only and draft-only grants without calling the store", async () => {
    for (const scopes of [
      { canLookup: true, canDraft: false, canSend: false },
      { canLookup: false, canDraft: true, canSend: false },
      { canLookup: true, canDraft: true, canSend: false },
    ]) {
      resetAgentCallWindowsForTest();
      const app = makeApp({ grant: grantFor(scopes) });
      const res = await sponsorFor(app.app);
      expect(res.status).toBe(403);
      expect(res.body).toEqual({ error: EMPLOYER_SPONSOR_SCOPE, code: "employer_sponsor_scope"});
      expect(EMPLOYER_SPONSOR_SCOPE).toBe(AGENT_ERROR.employerSponsorScope);
      expect(app.isEmployer).not.toHaveBeenCalled();
      expect(app.sponsorOpportunity).not.toHaveBeenCalled();
      expect(app.events).toContainEqual(expect.objectContaining({
        action: "agent.employer_opportunity_sponsored", outcome: "denied", userId: 7, grantId: 1,
      }));
    }
  });

  it("answers 503 with the typed sentence when the employer tools dep or its sponsor functions are not wired", async () => {
    for (const options of [{ employerToolsDep: false }, { sponsorDep: false }, { sponsorEnabledDep: false }] as MakeAppOptions[]) {
      resetAgentCallWindowsForTest();
      const app = makeApp(options);
      const res = await sponsorFor(app.app);
      expect(res.status).toBe(503);
      expect(res.body).toEqual({ error: EMPLOYER_SPONSOR_UNAVAILABLE, code: "employer_sponsor_unavailable"});
      expect(app.sponsorOpportunity).not.toHaveBeenCalled();
      expect(app.events).toContainEqual(expect.objectContaining({
        action: "agent.employer_opportunity_sponsored", outcome: "failure", userId: 7, grantId: 1,
      }));
    }
  });
});

describe("POST /api/agent/v1/employer/opportunities/:opportunityId/sponsor validation (D-7000000000)", () => {
  it("answers 503 employerSponsorPaused while paid placement is paused and never calls the store", async () => {
    const app = makeApp({ sponsorEnabled: false });
    const res = await sponsorFor(app.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: EMPLOYER_SPONSOR_PAUSED, code: "employer_sponsor_paused"});
    expect(EMPLOYER_SPONSOR_PAUSED).toBe(AGENT_ERROR.employerSponsorPaused);
    expect(app.isEmployer).not.toHaveBeenCalled();
    expect(app.sponsorOpportunity).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.employer_opportunity_sponsored", outcome: "denied", userId: 7, grantId: 1,
    }));
  });

  it("answers 400 Invalid opportunity reference for a malformed or non-positive id and never calls the store", async () => {
    for (const opportunityId of ["abc", "0", "-1", "1.5"]) {
      resetAgentCallWindowsForTest();
      const app = makeApp();
      const res = await sponsorFor(app.app, { opportunityId });
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: INVALID_REFERENCE, code: "employer_sponsor_invalid_reference"});
      expect(INVALID_REFERENCE).toBe(AGENT_ERROR.employerSponsorInvalidReference);
      expect(app.isEmployer).not.toHaveBeenCalled();
      expect(app.sponsorOpportunity).not.toHaveBeenCalled();
    }
  });

  it("answers 400 Choose a featured or spotlight sponsorship tier for another tier and never calls the store", async () => {
    for (const body of [{}, { tier: "gold" }, { tier: 5 }, { tier: null }, { tier: "FEATURED" }]) {
      resetAgentCallWindowsForTest();
      const app = makeApp();
      const res = await sponsorFor(app.app, { body });
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: INVALID_TIER, code: "employer_sponsor_invalid"});
      expect(INVALID_TIER).toBe(AGENT_ERROR.employerSponsorInvalid);
      expect(app.isEmployer).not.toHaveBeenCalled();
      expect(app.sponsorOpportunity).not.toHaveBeenCalled();
      expect(app.events).toContainEqual(expect.objectContaining({
        action: "agent.employer_opportunity_sponsored", outcome: "denied", userId: 7, grantId: 1,
      }));
    }
  });

  it("answers 428 for a missing or malformed Idempotency-Key and never calls the store", async () => {
    for (const key of [null, "", "short", "x".repeat(65), "bad key with spaces 123"]) {
      resetAgentCallWindowsForTest();
      const app = makeApp();
      const res = await sponsorFor(app.app, { key });
      expect(res.status).toBe(428);
      expect(res.body).toEqual({ error: INVALID_KEY, code: "idempotency_key_required"});
      expect(app.isEmployer).not.toHaveBeenCalled();
      expect(app.sponsorOpportunity).not.toHaveBeenCalled();
    }
  });
});

describe("POST /api/agent/v1/employer/opportunities/:opportunityId/sponsor sponsor (D-7000000000)", () => {
  it("sponsors the grant owner's own urgent role through the store with no-store and an outcome-and-tier-only audit event", async () => {
    const app = makeApp();
    const res = await sponsorFor(app.app);
    expect(res.status).toBe(201);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ sponsorship: EXPECTED_SPONSORSHIP });
    expect(agentEmployerSponsorResponseSchema.parse(res.body)).toEqual({ sponsorship: EXPECTED_SPONSORSHIP });
    expect(app.isEmployer).toHaveBeenCalledWith(7);
    expect(app.sponsorOpportunity).toHaveBeenCalledTimes(1);
    expect(app.sponsorOpportunity).toHaveBeenCalledWith(7, 5, { tier: "featured", idempotencyKey: IDEMPOTENCY_KEY });
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.employer_opportunity_sponsored", outcome: "success", userId: 7, grantId: 1, detail: "featured",
    }));
    expect(JSON.stringify(app.events)).not.toMatch(/creditsSpent|"credits":|opportunityId|0123456789abcdef|northwind|Staff Engineer/);
  });

  it("accepts the spotlight tier and passes it through to the store", async () => {
    const app = makeApp();
    const res = await sponsorFor(app.app, { body: { tier: "spotlight" } });
    expect(res.status).toBe(201);
    expect(app.sponsorOpportunity).toHaveBeenCalledWith(7, 5, { tier: "spotlight", idempotencyKey: IDEMPOTENCY_KEY });
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.employer_opportunity_sponsored", outcome: "success", detail: "spotlight",
    }));
  });

  it("always sponsors on the grant owner's own user id and ignores caller-chosen user ids", async () => {
    const app = makeApp({ grant: grantFor({ userId: 42 }), allowedUser: userId => userId === 42 });
    const res = await sponsorFor(app.app, { body: { tier: "featured", userId: 99 }, suffix: "?userId=99" });
    expect(res.status).toBe(201);
    expect(app.isEmployer).toHaveBeenCalledWith(42);
    expect(app.sponsorOpportunity).toHaveBeenCalledWith(42, 5, { tier: "featured", idempotencyKey: IDEMPOTENCY_KEY });
    expect(app.sponsorOpportunity).not.toHaveBeenCalledWith(7, expect.anything(), expect.anything());
  });

  it("answers 200 with replayed: true on an idempotent replay and spends nothing new", async () => {
    const app = makeApp({ sponsorResult: { ...SPONSORSHIP, replayed: true } });
    const res = await sponsorFor(app.app);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ sponsorship: { ...EXPECTED_SPONSORSHIP, replayed: true } });
    expect(app.sponsorOpportunity).toHaveBeenCalledTimes(1);
    expect(app.sponsorOpportunity).toHaveBeenCalledWith(7, 5, { tier: "featured", idempotencyKey: IDEMPOTENCY_KEY });
  });

  it("answers 403 Employer access is required for a non-employer grant owner and never calls sponsor", async () => {
    const app = makeApp({ isEmployer: false });
    const res = await sponsorFor(app.app);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: EMPLOYER_ACCESS_REQUIRED, code: "employer_access_required"});
    expect(app.isEmployer).toHaveBeenCalledWith(7);
    expect(app.sponsorOpportunity).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.employer_opportunity_sponsored", outcome: "denied", userId: 7, grantId: 1,
    }));
  });

  it("answers 400 with the store's own refusal sentences for owner, account and unknown-role refusals", async () => {
    for (const refusal of [
      "Only the opportunity owner or an administrator can sponsor this role",
      "Open an employer account before sponsoring a role",
      "This opportunity could not be found",
    ]) {
      resetAgentCallWindowsForTest();
      const app = makeApp({ sponsorError: new Error(refusal) });
      const res = await sponsorFor(app.app);
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: refusal, code: "invalid_employer_sponsor"});
      expect(app.events).toContainEqual(expect.objectContaining({
        action: "agent.employer_opportunity_sponsored", outcome: "denied", userId: 7, grantId: 1,
      }));
    }
  });

  it("answers 402 with the store's own refusal sentences for inactive, credits, debt, allowance and replay conflicts", async () => {
    for (const refusal of [
      "This opportunity is not active and publishable",
      "Sponsoring costs 10 unlock credits; you have 5",
      "Refunded credit debt must be resolved before further spending",
      "Not enough unlock credits for this sponsorship",
      "The opportunity owner wallet must fund this sponsorship",
      "Idempotency-Key is already bound to a different sponsorship",
      "This opportunity changed while sponsorship was being purchased",
    ]) {
      resetAgentCallWindowsForTest();
      const app = makeApp({ sponsorError: new Error(refusal) });
      const res = await sponsorFor(app.app);
      expect(res.status).toBe(402);
      expect(res.body).toEqual({ error: refusal, code: "employer_sponsor_payment_required"});
      expect(app.events).toContainEqual(expect.objectContaining({
        action: "agent.employer_opportunity_sponsored", outcome: "denied", userId: 7, grantId: 1,
      }));
    }
  });

  it("answers 503 with the typed sentence when the store reports Database unavailable or an unexpected failure", async () => {
    for (const failure of [new Error("Database unavailable"), new Error("connection ETIMEDOUT")]) {
      resetAgentCallWindowsForTest();
      const app = makeApp({ sponsorError: failure });
      const res = await sponsorFor(app.app);
      expect(res.status).toBe(503);
      expect(res.body).toEqual({ error: EMPLOYER_SPONSOR_UNAVAILABLE, code: "employer_sponsor_unavailable"});
      expect(EMPLOYER_SPONSOR_UNAVAILABLE).toBe(AGENT_ERROR.employerSponsorUnavailable);
      expect(app.events).toContainEqual(expect.objectContaining({
        action: "agent.employer_opportunity_sponsored", outcome: "failure", userId: 7, grantId: 1,
      }));
      expect(JSON.stringify(app.events)).not.toMatch(/Database unavailable|ETIMEDOUT/);
    }

    resetAgentCallWindowsForTest();
    const checkApp = makeApp({ isEmployerError: new Error("connection ETIMEDOUT") });
    const checkRes = await sponsorFor(checkApp.app);
    expect(checkRes.status).toBe(503);
    expect(checkRes.body).toEqual({ error: EMPLOYER_SPONSOR_UNAVAILABLE, code: "employer_sponsor_unavailable"});
    expect(checkApp.sponsorOpportunity).not.toHaveBeenCalled();
    expect(JSON.stringify(checkApp.events)).not.toMatch(/ETIMEDOUT/);
  });

  it("shares the employer tools 30-a-minute limiter with Retry-After and the agent rate-limit sentence", async () => {
    const app = makeApp();
    for (let i = 0; i < 30; i += 1) {
      expect((await request(app.app).post("/api/agent/v1/employer/opportunities/5/sponsor").send(BODY)).status).toBe(401);
    }
    const over = await request(app.app).post("/api/agent/v1/employer/opportunities/5/sponsor").send(BODY);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
    expect(over.headers["retry-after"]).toBeDefined();
    expect(app.sponsorOpportunity).not.toHaveBeenCalled();
  });
});

describe("person employer sponsor route stays unchanged (D-7000000000, D-443 (2))", () => {
  it("keeps the person's POST /api/employer/opportunities/:opportunityId/sponsor signed-in and answers 401 signed out", async () => {
    const personApp = express();
    personApp.use(express.json());
    registerEmployerRoutes(personApp, {
      resolveIdentity: async () => undefined,
    } as unknown as EmployerRouteDeps);
    const res = await auth(request(personApp).post("/api/employer/opportunities/5/sponsor"))
      .set("Idempotency-Key", IDEMPOTENCY_KEY)
      .send(BODY);
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: "Sign in to use the employer tools" });
  });

  it("adds no other agent employer write route", async () => {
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
      ["patch", "/api/agent/v1/employer/opportunities/5"],
      ["delete", "/api/agent/v1/employer/opportunities/5"],
    ];
    for (const [method, path] of writes) {
      const res = await call(method, path);
      expect(res.status, `${method.toUpperCase()} ${path}`).toBe(404);
    }
    expect(app.sponsorOpportunity).not.toHaveBeenCalled();
  });
});
