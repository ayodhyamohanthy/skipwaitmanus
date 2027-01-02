// AGENT-ACT-employer-account (D-800000000, D-443 (2)): an agent acting for a signed-in person opens
// or updates the grant owner's own employer account through the same ensureEmployerAccount
// transaction the person's POST /api/employer/account calls. It needs the `send` scope, acts only
// on the grant owner's own id with their verified sign-in email as the billing email, answers the
// person route's validation sentences, re-opens approval and revokes active unlocks on a company
// change through the same service, and its audit event carries only the outcome — never a company
// name, billing email, account id, application version or unlock row.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AGENT_ERROR,
  AGENT_HOURLY_CALL_CAP,
  agentEmployerAccountOpenBodySchema,
  agentEmployerAccountResponseSchema,
} from "../shared/seekerAgents";
import * as db from "./db";
import { registerEmployerRoutes, type EmployerRouteDeps } from "./employerRoutes";
import {
  registerSeekerAgentRoutes, resetAgentCallWindowsForTest,
  type GrantRow, type SeekerAgentRouteDeps,
} from "./seekerAgentRoutes";
import { createSeekerAgentSourceDeps } from "./seekerAgentDeps";

const NOW = new Date("2026-12-31T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "e".repeat(64);
const URL = "/api/agent/v1/employer/account";
const EMAIL = "hiring@northwind.test";
const COMPANY = "Northwind Labs";
const ACCOUNT = {
  id: 42,
  companyName: COMPANY,
  billingEmail: EMAIL,
  credits: 5,
  budgetMonthlyUsdCents: 5000,
  approvalStatus: "pending" as const,
};
const SCOPE = "Opening an employer account needs the send scope.";
const INVALID = "Add your company name and use your verified sign-in email for employer review.";
const UNAVAILABLE = "Opening your employer account is unavailable right now. Try again in a moment.";
const BAD_NAME = "Add your company name for employer review";
const BAD_EMAIL = "Use your verified sign-in email for employer review";

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "employer-bot", keyPrefix: "swa_eeee", canLookup: true, canDraft: true, canSend: true, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

type Event = { action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null };

type Harness = {
  app: express.Express;
  events: Event[];
  openAccount: ReturnType<typeof vi.fn>;
  primaryEmail: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  noDep?: boolean;
  noOpenAccount?: boolean;
  noPrimaryEmail?: boolean;
  openResult?: typeof ACCOUNT | undefined;
  openError?: unknown;
  primaryEmailResult?: string | null;
  primaryEmailError?: unknown;
  allowedUser?: (userId: number) => boolean;
} = {}): Harness {
  const events: Event[] = [];
  const openAccount = vi.fn(async (_userId: number, _companyName: string, _billingEmail: string) => {
    if (options.openError) throw options.openError;
    return "openResult" in options ? options.openResult : ACCOUNT;
  });
  const primaryEmail = vi.fn(async (_userId: number) => {
    if (options.primaryEmailError) throw options.primaryEmailError;
    return "primaryEmailResult" in options ? options.primaryEmailResult : EMAIL;
  });
  const findGrantByKeyHash = vi.fn(async () => ("grant" in options ? options.grant : grantFor()));
  const store = {
    findGrantByKeyHash,
    touchLastUsed: async () => undefined,
    isPaused: async () => options.paused ?? false,
    recordEvent: async (input: Event) => { events.push(input); },
  } as unknown as SeekerAgentRouteDeps["store"];
  const employerTools = {
    account: vi.fn() as unknown as NonNullable<SeekerAgentRouteDeps["employerTools"]>["account"],
    talent: vi.fn() as unknown as NonNullable<SeekerAgentRouteDeps["employerTools"]>["talent"],
    opportunities: vi.fn() as unknown as NonNullable<SeekerAgentRouteDeps["employerTools"]>["opportunities"],
    spendHistory: vi.fn() as unknown as NonNullable<SeekerAgentRouteDeps["employerTools"]>["spendHistory"],
    isEmployer: vi.fn(async () => true) as unknown as NonNullable<SeekerAgentRouteDeps["employerTools"]>["isEmployer"],
    publishOpportunity: vi.fn() as unknown as NonNullable<SeekerAgentRouteDeps["employerTools"]>["publishOpportunity"],
    ...(options.noOpenAccount ? {} : { openAccount: openAccount as unknown as NonNullable<SeekerAgentRouteDeps["employerTools"]>["openAccount"] }),
    ...(options.noPrimaryEmail ? {} : { primaryEmail: primaryEmail as unknown as NonNullable<SeekerAgentRouteDeps["employerTools"]>["primaryEmail"] }),
  } as unknown as NonNullable<SeekerAgentRouteDeps["employerTools"]>;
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
    ...(options.noDep ? {} : { employerTools }),
  });
  return { app, events, openAccount, primaryEmail, findGrantByKeyHash };
}

afterEach(() => resetAgentCallWindowsForTest());

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const openAccountReq = (app: express.Express, body: unknown = { companyName: COMPANY }) =>
  auth(request(app).post(URL)).send(body as object);

describe("shared agent employer account-open schema (D-800000000, D-443 (2))", () => {
  it("accepts the companyName body with an optional billingEmail and refuses unknown or missing fields", () => {
    expect(agentEmployerAccountOpenBodySchema.parse({ companyName: COMPANY })).toEqual({ companyName: COMPANY });
    expect(agentEmployerAccountOpenBodySchema.parse({ companyName: COMPANY, billingEmail: EMAIL })).toEqual({ companyName: COMPANY, billingEmail: EMAIL });
    for (const bad of [
      {},
      { companyName: 42 },
      { companyName: COMPANY, userId: 99 },
      { companyName: COMPANY, billingEmail: 42 },
      { companyName: COMPANY, approvalStatus: "approved" },
    ]) expect(agentEmployerAccountOpenBodySchema.safeParse(bad).success).toBe(false);
    expect(SCOPE).toBe(AGENT_ERROR.employerAccountScope);
    expect(INVALID).toBe(AGENT_ERROR.employerAccountInvalid);
    expect(UNAVAILABLE).toBe(AGENT_ERROR.employerAccountUnavailable);
  });

  it("accepts the strict { account } response the GET read already returns and refuses extra fields", () => {
    expect(agentEmployerAccountResponseSchema.parse({ account: ACCOUNT })).toEqual({ account: ACCOUNT });
    expect(agentEmployerAccountResponseSchema.parse({ account: null })).toEqual({ account: null });
    expect(agentEmployerAccountResponseSchema.safeParse({ account: ACCOUNT, userId: 7 }).success).toBe(false);
    expect(agentEmployerAccountResponseSchema.safeParse({ account: { ...ACCOUNT, unlocks: [] } }).success).toBe(false);
  });
});

describe("source deps wire the account-open store and primary email (D-800000000, D-443 (2))", () => {
  it("uses ensureEmployerAccount and getUserEmailById on the grant owner's id", async () => {
    const getDb = vi.spyOn(db, "getDb").mockResolvedValue({} as never);
    const ensure = vi.spyOn(db, "ensureEmployerAccount").mockResolvedValue(ACCOUNT as never);
    const email = vi.spyOn(db, "getUserEmailById").mockResolvedValue(EMAIL);
    try {
      const { employerTools } = createSeekerAgentSourceDeps();
      expect(typeof employerTools?.openAccount).toBe("function");
      expect(typeof employerTools?.primaryEmail).toBe("function");
      expect(await employerTools!.openAccount!(7, COMPANY, EMAIL)).toEqual(ACCOUNT);
      expect(ensure).toHaveBeenCalledWith(7, COMPANY, EMAIL);
      expect(await employerTools!.primaryEmail!(7)).toBe(EMAIL);
      expect(email).toHaveBeenCalledWith(7);
    } finally {
      getDb.mockRestore(); ensure.mockRestore(); email.mockRestore();
    }
  });
});

describe("POST /api/agent/v1/employer/account switches and keys (D-800000000, D-443 (2))", () => {
  it("answers 404 while the agent switch is off, before identity or store work", async () => {
    const app = makeApp({ enabled: false });
    const res = await openAccountReq(app.app);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Not found", code: "not_found"});
    expect(app.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(app.openAccount).not.toHaveBeenCalled();
    expect(app.primaryEmail).not.toHaveBeenCalled();
  });

  it("refuses a missing or invalid key, a revoked or expired grant and a paused seeker as the other routes do", async () => {
    const missing = makeApp();
    expect((await request(missing.app).post(URL).send({ companyName: COMPANY })).status).toBe(401);
    expect(missing.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(missing.openAccount).not.toHaveBeenCalled();

    const invalid = makeApp({ grant: undefined });
    expect((await openAccountReq(invalid.app)).status).toBe(401);
    expect(invalid.openAccount).not.toHaveBeenCalled();

    const bad = makeApp();
    expect((await request(bad.app).post(URL).set("Authorization", "Bearer nope").send({ companyName: COMPANY })).status).toBe(401);
    expect(bad.openAccount).not.toHaveBeenCalled();

    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    expect((await openAccountReq(revoked.app)).status).toBe(401);
    expect(revoked.openAccount).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) });
    expect((await openAccountReq(expired.app)).status).toBe(401);
    expect(expired.openAccount).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const paused = makeApp({ paused: true });
    expect((await openAccountReq(paused.app)).status).toBe(403);
    expect(paused.openAccount).not.toHaveBeenCalled();
  });

  it("answers 429 with the plain rate sentence once the grant's hourly call cap is spent", async () => {
    const app = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) expect((await openAccountReq(app.app)).status).toBe(201);
    const over = await openAccountReq(app.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
  });
});

describe("POST /api/agent/v1/employer/account scope, validation and opening (D-800000000, D-443 (2))", () => {
  it("answers 403 employerAccountScope for lookup-only and draft-only grants without touching the store", async () => {
    for (const scopes of [
      { canLookup: true, canDraft: false, canSend: false },
      { canLookup: false, canDraft: true, canSend: false },
      { canLookup: true, canDraft: true, canSend: false },
    ]) {
      resetAgentCallWindowsForTest();
      const app = makeApp({ grant: grantFor(scopes) });
      const res = await openAccountReq(app.app);
      expect(res.status).toBe(403);
      expect(res.body).toEqual({ error: SCOPE, code: "employer_account_scope"});
      expect(app.openAccount).not.toHaveBeenCalled();
      expect(app.primaryEmail).not.toHaveBeenCalled();
      expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.employer_account_opened", outcome: "denied", userId: 7, grantId: 1 }));
    }
  });

  it("answers 503 with the typed sentence when the employer tools dep or either function is not wired", async () => {
    for (const options of [{ noDep: true }, { noOpenAccount: true }, { noPrimaryEmail: true }]) {
      resetAgentCallWindowsForTest();
      const app = makeApp(options);
      const res = await openAccountReq(app.app);
      expect(res.status).toBe(503);
      expect(res.body).toEqual({ error: UNAVAILABLE, code: "employer_account_unavailable"});
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(app.openAccount).not.toHaveBeenCalled();
      expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.employer_account_opened", outcome: "failure", userId: 7, grantId: 1 }));
    }
  });

  it("answers 400 with the person route's own sentences for a missing, short or malformed company name and never calls the store", async () => {
    for (const body of [{}, { companyName: 42 }, { companyName: COMPANY, userId: 99 }, { companyName: COMPANY, billingEmail: 42 }]) {
      resetAgentCallWindowsForTest();
      const app = makeApp();
      const res = await openAccountReq(app.app, body);
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: INVALID, code: "employer_account_invalid"});
      expect(app.openAccount).not.toHaveBeenCalled();
      expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.employer_account_opened", outcome: "denied", userId: 7, grantId: 1 }));
    }
    for (const companyName of ["", " ", "A", " A "]) {
      resetAgentCallWindowsForTest();
      const app = makeApp();
      const res = await openAccountReq(app.app, { companyName });
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: BAD_NAME, code: "employer_name_required"});
      expect(app.openAccount).not.toHaveBeenCalled();
    }
  });

  it("answers 400 Use your verified sign-in email for employer review for a mismatched billing or a missing verified email without calling the store", async () => {
    const mismatched = makeApp();
    const mismatchRes = await openAccountReq(mismatched.app, { companyName: COMPANY, billingEmail: "other@northwind.test" });
    expect(mismatchRes.status).toBe(400);
    expect(mismatchRes.body).toEqual({ error: BAD_EMAIL, code: "employer_email_required"});
    expect(mismatched.openAccount).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const noEmail = makeApp({ primaryEmailResult: null });
    const noEmailRes = await openAccountReq(noEmail.app);
    expect(noEmailRes.status).toBe(400);
    expect(noEmailRes.body).toEqual({ error: BAD_EMAIL, code: "employer_email_required"});
    expect(noEmail.openAccount).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const malformed = makeApp({ primaryEmailResult: "not-an-email" });
    const malformedRes = await openAccountReq(malformed.app);
    expect(malformedRes.status).toBe(400);
    expect(malformedRes.body).toEqual({ error: BAD_EMAIL, code: "employer_email_required"});
    expect(malformed.openAccount).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const failing = makeApp({ primaryEmailError: new Error("connection ETIMEDOUT") });
    const failingRes = await openAccountReq(failing.app);
    expect(failingRes.status).toBe(503);
    expect(failingRes.body).toEqual({ error: UNAVAILABLE, code: "employer_account_unavailable"});
    expect(failing.openAccount).not.toHaveBeenCalled();
    expect(JSON.stringify(failing.events)).not.toMatch(/ETIMEDOUT/);
  });

  it("opens the grant owner's own account through ensureEmployerAccount with the verified email as billing email", async () => {
    const app = makeApp({ grant: grantFor({ userId: 42 }), allowedUser: userId => userId === 42 });
    const res = await auth(request(app.app).post(`${URL}?userId=8`)).send({ companyName: `  ${COMPANY}  `, billingEmail: ` ${EMAIL.toUpperCase()} ` });
    expect(res.status).toBe(201);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ account: ACCOUNT });
    expect(agentEmployerAccountResponseSchema.parse(res.body)).toEqual({ account: ACCOUNT });
    expect(app.primaryEmail).toHaveBeenCalledExactlyOnceWith(42);
    expect(app.openAccount).toHaveBeenCalledExactlyOnceWith(42, COMPANY, EMAIL);
    expect(app.openAccount).not.toHaveBeenCalledWith(8, expect.anything(), expect.anything());
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.employer_account_opened", outcome: "success", userId: 42, grantId: 1 }));
    expect(JSON.stringify(app.events)).not.toMatch(/Northwind|hiring@|northwind|"account"/);
  });

  it("defaults billingEmail to the verified sign-in email and normalises case", async () => {
    const app = makeApp({ primaryEmailResult: "  Hiring@Northwind.Test " });
    const res = await openAccountReq(app.app, { companyName: COMPANY });
    expect(res.status).toBe(201);
    expect(app.openAccount).toHaveBeenCalledExactlyOnceWith(7, COMPANY, "hiring@northwind.test");
  });

  it("returns the updated pending account when the company name changes through the same service", async () => {
    const updated = { ...ACCOUNT, companyName: "Northwind Robotics", approvalStatus: "pending" as const, credits: 0 };
    const app = makeApp({ openResult: updated });
    const res = await openAccountReq(app.app, { companyName: " Northwind Robotics " });
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ account: updated });
    expect(app.openAccount).toHaveBeenCalledExactlyOnceWith(7, "Northwind Robotics", EMAIL);
  });

  it("answers 400 with the store's own sentences and 503 with the typed sentence for any other failure", async () => {
    for (const refusal of ["Add your company name to open an employer account", "Add a billing email for your employer account"]) {
      resetAgentCallWindowsForTest();
      const app = makeApp({ openError: new Error(refusal) });
      const res = await openAccountReq(app.app);
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: refusal, code: "invalid_employer_account"});
      expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.employer_account_opened", outcome: "denied", userId: 7, grantId: 1 }));
    }
    for (const failure of ["Database unavailable", "connection ETIMEDOUT"]) {
      resetAgentCallWindowsForTest();
      const app = makeApp({ openError: new Error(failure) });
      const res = await openAccountReq(app.app);
      expect(res.status).toBe(503);
      expect(res.body).toEqual({ error: UNAVAILABLE, code: "employer_account_unavailable"});
      expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.employer_account_opened", outcome: "failure", userId: 7, grantId: 1 }));
      expect(JSON.stringify(app.events)).not.toMatch(/Database unavailable|ETIMEDOUT/);
    }
  });

  it("answers 503 when the store returns no row and never reports a false opened account", async () => {
    const app = makeApp({ openResult: undefined });
    const res = await openAccountReq(app.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: UNAVAILABLE, code: "employer_account_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.employer_account_opened", outcome: "failure", userId: 7, grantId: 1 }));
  });

  it("shares the employer tools 30-a-minute limiter and answers 429 with Retry-After", async () => {
    const app = makeApp();
    for (let i = 0; i < 30; i += 1) expect((await request(app.app).post(URL).send({ companyName: COMPANY })).status).toBe(401);
    const over = await request(app.app).post(URL).send({ companyName: COMPANY });
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
    expect(over.headers["retry-after"]).toBeDefined();
    expect(app.openAccount).not.toHaveBeenCalled();
  });
});

describe("the person employer account route stays session-only and unchanged (D-800000000, D-443 (2))", () => {
  it("keeps POST /api/employer/account 401 signed out and ignores an agent Bearer key", async () => {
    const ensure = vi.fn(async () => ACCOUNT);
    const employerIdentity = { account: { id: 11, openId: "workos_employer", role: "user" as const }, primaryEmail: { emailAddress: EMAIL } };
    const personApp = express();
    personApp.use(express.json());
    registerEmployerRoutes(personApp, {
      resolveIdentity: async (req: express.Request) => (req.header("x-session") === "employer" ? employerIdentity : undefined),
      ensureEmployerAccount: ensure,
    } as unknown as EmployerRouteDeps);
    const signedOut = await request(personApp).post("/api/employer/account").send({ companyName: COMPANY });
    expect(signedOut.status).toBe(401);
    expect(signedOut.body).toEqual({ error: "Sign in to use the employer tools" });
    const byAgentKey = await auth(request(personApp).post("/api/employer/account")).send({ companyName: COMPANY });
    expect(byAgentKey.status).toBe(401);
    expect(ensure).not.toHaveBeenCalled();
  });
});
