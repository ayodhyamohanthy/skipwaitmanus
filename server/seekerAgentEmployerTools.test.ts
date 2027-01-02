// AGENT-ACT-employer-tools (D-443 (2)): an agent acting for a signed-in employer reads the grant
// owner's own employer account, anonymized talent list, opportunities and spend history through
// the same owner-scoped store functions the person's /api/employer/* read routes call. Read-only,
// any live grant; talent, opportunities and spend history are employer-only (403 Employer access
// is required for a non-employer); the audit event carries the outcome only — never a company
// name, billing email, talent row, opportunity title or spend amount — and no employer write
// stays person-only;
// AGENT-ACT-employer-post-role adds POST /api/agent/v1/employer/opportunities (tested in
// server/seekerAgentEmployerPostRole.test.ts), AGENT-ACT-employer-talent-unlock adds
// POST /api/agent/v1/employer/talent/:displayRef/unlock, AGENT-ACT-employer-ats-connections adds
// the ATS connection routes, AGENT-ACT-employer-sponsor adds
// POST /api/agent/v1/employer/opportunities/:opportunityId/sponsor and
// AGENT-ACT-employer-unlock-credits adds POST /api/agent/v1/employer/unlock-credits/purchase (each
// tested in its own file).
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AGENT_ERROR, AGENT_HOURLY_CALL_CAP,
  agentEmployerAccountResponseSchema, agentEmployerAccountSchema,
  agentEmployerOpportunitiesResponseSchema, agentEmployerTalentResponseSchema,
  agentEmployerSpendResponseSchema, agentEmployerSpendRowSchema,
} from "../shared/seekerAgents";
import {
  registerSeekerAgentRoutes, resetAgentCallWindowsForTest,
  type GrantRow, type SeekerAgentRouteDeps,
} from "./seekerAgentRoutes";

const NOW = new Date("2026-12-20T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "e".repeat(64);
const EMPLOYER_UNAVAILABLE = "Your employer tools are unavailable right now. Try again in a moment.";
const EMPLOYER_ACCESS_REQUIRED = "Employer access is required";
const EMPLOYER_QUERY_MESSAGE = "Use only a query and location, up to 120 characters each.";

type AccountFixture = {
  id: number; userId: number; companyName: string; billingEmail: string; credits: number; budgetMonthlyUsdCents: number; creditDebt: number;
  approvalStatus: "pending" | "approved" | "rejected" | "suspended" | "revoked"; decisionNote: string | null;
};
const ACCOUNT_ROW: AccountFixture = {
  id: 11,
  userId: 7,
  companyName: "Northwind Labs",
  billingEmail: "billing@northwind.test",
  credits: 7,
  budgetMonthlyUsdCents: 50_000,
  creditDebt: 0,
  approvalStatus: "approved",
  decisionNote: null,
};
const EXPECTED_ACCOUNT = {
  id: 11,
  companyName: "Northwind Labs",
  billingEmail: "billing@northwind.test",
  credits: 7,
  budgetMonthlyUsdCents: 50_000,
  approvalStatus: "approved",
  decisionNote: null,
};
const TALENT_ROWS = [
  { displayRef: "tal_abcdefghijklmnopqrstuvwxyz123456", headline: "Senior Backend Engineer", location: "Bengaluru", skills: ["TypeScript", "SQL"], isUnlocked: false },
  { displayRef: "tal_zyxwvutsrqponmlkjihgfedcba654321", headline: null, location: null, skills: [], isUnlocked: true },
];
const OPPORTUNITY_ROWS = [
  {
    id: 5, companyDomain: "northwind.test", kind: "hiring_now", roleTitle: "Staff Engineer",
    location: "Remote", compensation: "INR 40-50L", isActive: true, sponsoredTier: "featured" as const,
    sponsoredUntil: new Date("2027-01-10T00:00:00.000Z"), createdAt: new Date("2026-12-18T10:00:00.000Z"), isSponsored: true,
  },
  {
    id: 6, companyDomain: "northwind.test", kind: "walk_in", roleTitle: "Product Designer",
    location: null, compensation: null, isActive: false, sponsoredTier: null,
    sponsoredUntil: null, createdAt: new Date("2026-12-17T10:00:00.000Z"), isSponsored: false,
  },
];
const EXPECTED_OPPORTUNITIES = [
  {
    id: 5, companyDomain: "northwind.test", kind: "hiring_now", roleTitle: "Staff Engineer",
    location: "Remote", compensation: "INR 40-50L", isActive: true, sponsoredTier: "featured",
    sponsoredUntil: "2027-01-10T00:00:00.000Z", createdAt: "2026-12-18T10:00:00.000Z", isSponsored: true,
  },
  {
    id: 6, companyDomain: "northwind.test", kind: "walk_in", roleTitle: "Product Designer",
    location: null, compensation: null, isActive: false, sponsoredTier: null,
    sponsoredUntil: null, createdAt: "2026-12-17T10:00:00.000Z", isSponsored: false,
  },
];
const SPEND_ROWS = [
  { kind: "sponsorship" as const, creditsSpent: 3, opportunityId: 5, tier: "featured", createdAt: new Date("2026-12-19T12:00:00.000Z") },
  { kind: "credit_purchase" as const, creditsAdded: 10, pack: "starter", createdAt: new Date("2026-12-18T12:00:00.000Z") },
  { kind: "profile_unlock" as const, creditsSpent: 1, displayRef: "Access record", createdAt: new Date("2026-12-17T12:00:00.000Z") },
];
const EXPECTED_SPEND = [
  { kind: "sponsorship", creditsSpent: 3, opportunityId: 5, tier: "featured", createdAt: "2026-12-19T12:00:00.000Z" },
  { kind: "credit_purchase", creditsAdded: 10, pack: "starter", createdAt: "2026-12-18T12:00:00.000Z" },
  { kind: "profile_unlock", creditsSpent: 1, displayRef: "Access record", createdAt: "2026-12-17T12:00:00.000Z" },
];

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "employer-bot", keyPrefix: "swa_eeee", canLookup: true, canDraft: true, canSend: false, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null }>;
  account: ReturnType<typeof vi.fn>;
  talent: ReturnType<typeof vi.fn>;
  opportunities: ReturnType<typeof vi.fn>;
  spendHistory: ReturnType<typeof vi.fn>;
  isEmployer: ReturnType<typeof vi.fn>;
  publishOpportunity: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  employerToolsDep?: false;
  isEmployer?: boolean;
  accountResult?: AccountFixture | undefined;
  accountError?: unknown;
  talentResult?: typeof TALENT_ROWS;
  talentError?: unknown;
  opportunitiesResult?: typeof OPPORTUNITY_ROWS;
  opportunitiesError?: unknown;
  spendResult?: typeof SPEND_ROWS;
  spendError?: unknown;
  isEmployerError?: unknown;
  allowedUser?: (userId: number) => boolean;
} = {}): Harness {
  const events: Harness["events"] = [];
  const account = vi.fn(async (_userId: number) => {
    if (options.accountError) throw options.accountError;
    return "accountResult" in options ? options.accountResult : ACCOUNT_ROW;
  });
  const talent = vi.fn(async (_userId: number, _input: { query?: string; location?: string }) => {
    if (options.talentError) throw options.talentError;
    return options.talentResult ?? TALENT_ROWS;
  });
  const opportunities = vi.fn(async (_userId: number) => {
    if (options.opportunitiesError) throw options.opportunitiesError;
    return options.opportunitiesResult ?? OPPORTUNITY_ROWS;
  });
  const spendHistory = vi.fn(async (_userId: number) => {
    if (options.spendError) throw options.spendError;
    return options.spendResult ?? SPEND_ROWS;
  });
  const isEmployer = vi.fn(async (_userId: number) => {
    if (options.isEmployerError) throw options.isEmployerError;
    return options.isEmployer ?? true;
  });
  const publishOpportunity = vi.fn(async (_userId: number) => {
    throw new Error("POST /api/agent/v1/employer/opportunities has its own test file");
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
        account: account as unknown as NonNullable<SeekerAgentRouteDeps["employerTools"]>["account"],
        talent: talent as unknown as NonNullable<SeekerAgentRouteDeps["employerTools"]>["talent"],
        opportunities: opportunities as unknown as NonNullable<SeekerAgentRouteDeps["employerTools"]>["opportunities"],
        spendHistory: spendHistory as unknown as NonNullable<SeekerAgentRouteDeps["employerTools"]>["spendHistory"],
        isEmployer: isEmployer as unknown as NonNullable<SeekerAgentRouteDeps["employerTools"]>["isEmployer"],
        publishOpportunity: publishOpportunity as unknown as NonNullable<SeekerAgentRouteDeps["employerTools"]>["publishOpportunity"],
        talentIntro: vi.fn(async () => ({ status: "not_found" as const })) as unknown as NonNullable<SeekerAgentRouteDeps["employerTools"]>["talentIntro"],
      },
    }),
  });
  return { app, events, account, talent, opportunities, spendHistory, isEmployer, publishOpportunity, findGrantByKeyHash };
}

afterEach(() => resetAgentCallWindowsForTest());

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const accountRequest = (app: express.Express) => auth(request(app).get("/api/agent/v1/employer/account"));
const talentRequest = (app: express.Express, query = "") => auth(request(app).get(`/api/agent/v1/employer/talent${query}`));
const opportunitiesRequest = (app: express.Express) => auth(request(app).get("/api/agent/v1/employer/opportunities"));
const spendRequest = (app: express.Express) => auth(request(app).get("/api/agent/v1/employer/spend-history"));

describe("shared agent employer tools schemas (D-443 (2))", () => {
  it("accepts the whitelisted employer account view and rejects extra fields or negative values", () => {
    expect(agentEmployerAccountSchema.parse(EXPECTED_ACCOUNT)).toEqual(EXPECTED_ACCOUNT);
    expect(agentEmployerAccountResponseSchema.parse({ account: EXPECTED_ACCOUNT })).toEqual({ account: EXPECTED_ACCOUNT });
    expect(agentEmployerAccountResponseSchema.parse({ account: null })).toEqual({ account: null });
    expect(agentEmployerAccountSchema.safeParse({ ...EXPECTED_ACCOUNT, userId: 7 }).success).toBe(false);
    expect(agentEmployerAccountSchema.safeParse({ ...EXPECTED_ACCOUNT, creditDebt: 0 }).success).toBe(false);
    expect(agentEmployerAccountSchema.safeParse({ ...EXPECTED_ACCOUNT, credits: -1 }).success).toBe(false);
    expect(agentEmployerAccountResponseSchema.safeParse({ account: EXPECTED_ACCOUNT, extra: true }).success).toBe(false);
  });

  it("accepts the anonymized talent rows and rejects a seeker id, name or email", () => {
    expect(agentEmployerTalentResponseSchema.parse({ talent: TALENT_ROWS })).toEqual({ talent: TALENT_ROWS });
    for (const extra of [{ userId: 99 }, { email: "seeker@example.test" }, { resume: "x" }]) {
      expect(agentEmployerTalentResponseSchema.safeParse({ talent: [{ ...TALENT_ROWS[0], ...extra }] }).success).toBe(false);
    }
    expect(agentEmployerTalentResponseSchema.safeParse({ talent: TALENT_ROWS, extra: true }).success).toBe(false);
  });

  it("accepts the opportunities and spend rows and rejects extra fields or an unknown spend kind", () => {
    expect(agentEmployerOpportunitiesResponseSchema.parse({ opportunities: EXPECTED_OPPORTUNITIES })).toEqual({ opportunities: EXPECTED_OPPORTUNITIES });
    expect(agentEmployerOpportunitiesResponseSchema.safeParse({ opportunities: [{ ...EXPECTED_OPPORTUNITIES[0], ownerId: 7 }] }).success).toBe(false);
    expect(agentEmployerSpendResponseSchema.parse({ spend: EXPECTED_SPEND })).toEqual({ spend: EXPECTED_SPEND });
    expect(agentEmployerSpendRowSchema.safeParse({ ...EXPECTED_SPEND[0], extra: 1 }).success).toBe(false);
    expect(agentEmployerSpendRowSchema.safeParse({ kind: "refund", creditsSpent: 1, createdAt: EXPECTED_SPEND[0].createdAt }).success).toBe(false);
  });
});

describe("agent employer tools switches and unavailable store (D-443 (2))", () => {
  it("answers 404 on all four routes while the agent switch is off, before identity or store work", async () => {
    const off = makeApp({ enabled: false });
    for (const res of [
      await accountRequest(off.app), await talentRequest(off.app),
      await opportunitiesRequest(off.app), await spendRequest(off.app),
    ]) expect(res.status).toBe(404);
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.account).not.toHaveBeenCalled();
    expect(off.talent).not.toHaveBeenCalled();
    expect(off.opportunities).not.toHaveBeenCalled();
    expect(off.spendHistory).not.toHaveBeenCalled();
  });

  it("answers 503 with the plain fallback when the dep is not wired and records a failure", async () => {
    const app = makeApp({ employerToolsDep: false });
    for (const [run, action] of [
      [accountRequest, "agent.employer_account_read"],
      [talentRequest, "agent.employer_talent_read"],
      [opportunitiesRequest, "agent.employer_opportunities_read"],
      [spendRequest, "agent.employer_spend_read"],
    ] as const) {
      const res = await run(app.app);
      expect(res.status).toBe(503);
      expect(res.body).toEqual({ error: EMPLOYER_UNAVAILABLE, code: "employer_tools_unavailable"});
      expect(app.events).toContainEqual(expect.objectContaining({ action, outcome: "failure" }));
    }
  });

  it("answers 401 for a missing, invalid or revoked agent key and never calls the employer store", async () => {
    const missing = makeApp();
    expect((await request(missing.app).get("/api/agent/v1/employer/account")).status).toBe(401);
    expect(missing.findGrantByKeyHash).not.toHaveBeenCalled();

    const invalid = makeApp({ grant: undefined });
    expect((await accountRequest(invalid.app)).status).toBe(401);
    expect(invalid.account).not.toHaveBeenCalled();

    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    for (const res of [
      await accountRequest(revoked.app), await talentRequest(revoked.app),
      await opportunitiesRequest(revoked.app), await spendRequest(revoked.app),
    ]) expect(res.status).toBe(401);
    expect(revoked.account).not.toHaveBeenCalled();
    expect(revoked.talent).not.toHaveBeenCalled();
    expect(revoked.opportunities).not.toHaveBeenCalled();
    expect(revoked.spendHistory).not.toHaveBeenCalled();
  });
});

describe("GET /api/agent/v1/employer/account (D-443 (2))", () => {
  it("lets any live grant read the grant owner's own employer account with no-store and no sensitive audit detail", async () => {
    for (const scopes of [
      { canLookup: true, canDraft: false, canSend: false },
      { canLookup: false, canDraft: true, canSend: false },
      { canLookup: false, canDraft: false, canSend: true },
    ]) {
      resetAgentCallWindowsForTest();
      const app = makeApp({ grant: grantFor(scopes) });
      const res = await accountRequest(app.app);
      expect(res.status).toBe(200);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(res.body).toEqual({ account: EXPECTED_ACCOUNT });
      expect(agentEmployerAccountResponseSchema.parse(res.body)).toEqual({ account: EXPECTED_ACCOUNT });
      expect(app.account).toHaveBeenCalledWith(7);
      expect(app.isEmployer).not.toHaveBeenCalled();
      expect(app.events).toContainEqual(expect.objectContaining({
        action: "agent.employer_account_read", outcome: "success", userId: 7, grantId: 1,
      }));
      expect(JSON.stringify(app.events)).not.toMatch(/Northwind|billing@|northwind\.test|budgetMonthly|decisionNote|credits/);
    }
  });

  it("answers { account: null } when the grant owner has no employer account", async () => {
    const app = makeApp({ accountResult: undefined });
    const res = await accountRequest(app.app);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ account: null });
    expect(app.account).toHaveBeenCalledWith(7);
  });

  it("returns a pending employer account with its status and decision note", async () => {
    const pending = { ...ACCOUNT_ROW, approvalStatus: "pending" as const, decisionNote: "Waiting for review", credits: 0 };
    const app = makeApp({ accountResult: pending, isEmployer: false });
    const res = await accountRequest(app.app);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ account: { ...EXPECTED_ACCOUNT, approvalStatus: "pending", decisionNote: "Waiting for review", credits: 0 } });
  });

  it("answers 503 with the plain fallback when the store fails and records a failure", async () => {
    const app = makeApp({ accountError: new Error("Database unavailable") });
    const res = await accountRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: EMPLOYER_UNAVAILABLE, code: "employer_tools_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.employer_account_read", outcome: "failure", userId: 7, grantId: 1 }));
    expect(JSON.stringify(app.events)).not.toMatch(/Database unavailable|Northwind/);
  });
});

describe("GET /api/agent/v1/employer/talent (D-443 (2))", () => {
  it("lets any live grant read the grant owner's own anonymized talent list with no-store", async () => {
    const app = makeApp({ grant: grantFor({ canLookup: false, canDraft: false, canSend: false }) });
    const res = await talentRequest(app.app);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ talent: TALENT_ROWS });
    expect(agentEmployerTalentResponseSchema.parse(res.body)).toEqual({ talent: TALENT_ROWS });
    expect(app.talent).toHaveBeenCalledWith(7, {});
    expect(app.isEmployer).toHaveBeenCalledWith(7);
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.employer_talent_read", outcome: "success", userId: 7, grantId: 1 }));
    expect(JSON.stringify(app.events)).not.toMatch(/Senior Backend|Bengaluru|TypeScript|tal_/);
  });

  it("passes query and location through, slicing each to the person route's 120 characters", async () => {
    const app = makeApp();
    const long = "x".repeat(150);
    const res = await talentRequest(app.app, `?query=${long}&location=${"y".repeat(150)}`);
    expect(res.status).toBe(200);
    expect(app.talent).toHaveBeenCalledWith(7, { query: "x".repeat(120), location: "y".repeat(120) });
  });

  it("rejects an unknown or malformed query parameter with 400 and never calls the store", async () => {
    const app = makeApp();
    for (const query of ["?role=admin", "?query=a&query=b", "?query=a&extra=1", "?location=x&limit=10"]) {
      const res = await talentRequest(app.app, query);
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: EMPLOYER_QUERY_MESSAGE, code: "employer_tools_query"});
    }
    expect(app.talent).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.employer_talent_read", outcome: "denied" }));
  });

  it("answers 403 Employer access is required for a non-employer grant owner and never calls the store", async () => {
    const app = makeApp({ isEmployer: false });
    const res = await talentRequest(app.app);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: EMPLOYER_ACCESS_REQUIRED, code: "employer_access_required"});
    expect(app.isEmployer).toHaveBeenCalledWith(7);
    expect(app.talent).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.employer_talent_read", outcome: "denied", userId: 7, grantId: 1 }));
  });

  it("answers 503 with the plain fallback when the store or employer check throws", async () => {
    const failingStore = makeApp({ talentError: new Error("Database unavailable") });
    const storeRes = await talentRequest(failingStore.app);
    expect(storeRes.status).toBe(503);
    expect(storeRes.body).toEqual({ error: EMPLOYER_UNAVAILABLE, code: "employer_tools_unavailable"});
    expect(failingStore.events).toContainEqual(expect.objectContaining({ action: "agent.employer_talent_read", outcome: "failure", userId: 7, grantId: 1 }));

    resetAgentCallWindowsForTest();
    const failingCheck = makeApp({ isEmployerError: new Error("Database unavailable") });
    const checkRes = await talentRequest(failingCheck.app);
    expect(checkRes.status).toBe(503);
    expect(checkRes.body).toEqual({ error: EMPLOYER_UNAVAILABLE, code: "employer_tools_unavailable"});
    expect(failingCheck.talent).not.toHaveBeenCalled();
    expect(failingCheck.events).toContainEqual(expect.objectContaining({ action: "agent.employer_talent_read", outcome: "failure", userId: 7, grantId: 1 }));
  });
});

describe("GET /api/agent/v1/employer/opportunities and spend-history (D-443 (2))", () => {
  it("lets any live grant read the grant owner's own opportunities with ISO dates and no-store", async () => {
    const app = makeApp({ grant: grantFor({ canLookup: false, canDraft: false, canSend: false }) });
    const res = await opportunitiesRequest(app.app);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ opportunities: EXPECTED_OPPORTUNITIES });
    expect(agentEmployerOpportunitiesResponseSchema.parse(res.body)).toEqual({ opportunities: EXPECTED_OPPORTUNITIES });
    expect(app.opportunities).toHaveBeenCalledWith(7);
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.employer_opportunities_read", outcome: "success", userId: 7, grantId: 1 }));
    expect(JSON.stringify(app.events)).not.toMatch(/Staff Engineer|Product Designer|northwind|40-50L/);
  });

  it("lets any live grant read the grant owner's own spend history with ISO dates and no-store", async () => {
    const app = makeApp({ grant: grantFor({ canLookup: true, canDraft: false, canSend: false }) });
    const res = await spendRequest(app.app);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ spend: EXPECTED_SPEND });
    expect(agentEmployerSpendResponseSchema.parse(res.body)).toEqual({ spend: EXPECTED_SPEND });
    expect(app.spendHistory).toHaveBeenCalledWith(7);
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.employer_spend_read", outcome: "success", userId: 7, grantId: 1 }));
    expect(JSON.stringify(app.events)).not.toMatch(/featured|starter|Access record|creditsSpent|creditsAdded/);
  });

  it("answers 403 Employer access is required for a non-employer on both routes", async () => {
    const app = makeApp({ isEmployer: false });
    for (const [run, action] of [
      [opportunitiesRequest, "agent.employer_opportunities_read"],
      [spendRequest, "agent.employer_spend_read"],
    ] as const) {
      const res = await run(app.app);
      expect(res.status).toBe(403);
      expect(res.body).toEqual({ error: EMPLOYER_ACCESS_REQUIRED, code: "employer_access_required"});
      expect(app.events).toContainEqual(expect.objectContaining({ action, outcome: "denied", userId: 7, grantId: 1 }));
    }
    expect(app.opportunities).not.toHaveBeenCalled();
    expect(app.spendHistory).not.toHaveBeenCalled();
  });

  it("answers 503 with the plain fallback when the store fails", async () => {
    const opps = makeApp({ opportunitiesError: new Error("Database unavailable") });
    const oppsRes = await opportunitiesRequest(opps.app);
    expect(oppsRes.status).toBe(503);
    expect(oppsRes.body).toEqual({ error: EMPLOYER_UNAVAILABLE, code: "employer_tools_unavailable"});
    expect(opps.events).toContainEqual(expect.objectContaining({ action: "agent.employer_opportunities_read", outcome: "failure" }));

    resetAgentCallWindowsForTest();
    const spend = makeApp({ spendError: new Error("Database unavailable") });
    const spendRes = await spendRequest(spend.app);
    expect(spendRes.status).toBe(503);
    expect(spendRes.body).toEqual({ error: EMPLOYER_UNAVAILABLE, code: "employer_tools_unavailable"});
    expect(spend.events).toContainEqual(expect.objectContaining({ action: "agent.employer_spend_read", outcome: "failure" }));
  });

  it("always calls every store with the grant owner's own user id, never another account", async () => {
    const app = makeApp({ grant: grantFor({ userId: 42 }), allowedUser: userId => userId === 42 });
    for (const run of [accountRequest, talentRequest, opportunitiesRequest, spendRequest]) expect((await run(app.app)).status).toBe(200);
    expect(app.account).toHaveBeenCalledWith(42);
    expect(app.talent).toHaveBeenCalledWith(42, {});
    expect(app.opportunities).toHaveBeenCalledWith(42);
    expect(app.spendHistory).toHaveBeenCalledWith(42);
    expect(app.isEmployer).toHaveBeenCalledWith(42);
  });
});

describe("agent employer tools rate limit and person-only writes (D-443 (2))", () => {
  it("limits the employer read routes to 30 calls a minute per client with the agent rate-limit sentence", async () => {
    const app = makeApp();
    // Missing keys never reach the per-grant hourly cap, so the 31st refusal is the route's own 30/min limiter.
    for (let i = 0; i < 30; i += 1) expect((await request(app.app).get("/api/agent/v1/employer/talent")).status).toBe(401);
    const over = await request(app.app).get("/api/agent/v1/employer/talent");
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
    expect(app.talent).not.toHaveBeenCalled();
  });

  it("has no agent write route for editing an opportunity", async () => {
    const app = makeApp();
    const call = (method: "post" | "put" | "patch" | "delete" | "get", path: string) => {
      const req = request(app.app);
      if (method === "post") return auth(req.post(path));
      if (method === "put") return auth(req.put(path));
      if (method === "patch") return auth(req.patch(path));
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
    expect(app.account).not.toHaveBeenCalled();
    expect(app.talent).not.toHaveBeenCalled();
    expect(app.opportunities).not.toHaveBeenCalled();
    expect(app.spendHistory).not.toHaveBeenCalled();
  });
});
