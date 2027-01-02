// AGENT-ACT-wall-careers-picks (D-443 (2), D-5000000000000000000000000000000000000000000000000):
// an agent acting for a verified work-email referrer reads the grant owner's employer's
// open careers roles and ticks or unticks one for the Opportunity Wall through the same
// shared surface, rules and strict contracts the person's /api/wall/careers-jobs* routes
// use. Any live grant reads; ticking or unticking needs the `send` scope; the audit
// carries the outcome only — never the role title, job id, company or count.
import express from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  WALL_CAREERS_PICKS_PATH,
  WALL_MAX_OPEN_POSTS,
  wallCareersPicksResponseSchema,
  wallCareersPicksTickResponseSchema,
  wallCareersPicksUntickResponseSchema,
} from "../shared/wallCareersPicks";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP } from "../shared/seekerAgents";
import { catalogJobs, companies, companyDomains, companyJobSources, companyOpportunities, users } from "../drizzle/schema";
import { createInMemoryDrizzle, type Row, type Seed } from "./inMemoryDrizzle.testkit";
import { createMemoryStepUpStore } from "./referrerStepUp";
import { createSeekerAgentSourceDeps } from "./seekerAgentDeps";
import { registerSeekerAgentRoutes, resetAgentCallWindowsForTest, type GrantRow, type SeekerAgentRouteDeps } from "./seekerAgentRoutes";
import { createWallCareersPicksSurface, registerWallCareersPicksRoutes, type WallCareersPicksRouteDeps } from "./wallCareersPicksRoutes";

const database = vi.hoisted(() => ({ getDb: vi.fn() }));
vi.mock("./db", async importOriginal => ({ ...await importOriginal<typeof import("./db")>(), getDb: database.getDb }));
vi.mock("./sentry", () => ({ captureServerError: vi.fn() }));

const NOW_MS = Date.UTC(2026, 11, 18, 10, 0, 0);
const DAY_MS = 86_400_000;
const KEY = "swa_" + "d".repeat(64);
const USER_ID = 5;
const AGENT_LIST = "/api/agent/v1/wall/careers-jobs";
const agentTickPath = (jobId: number | string) => `${AGENT_LIST}/${jobId}/tick`;
const agentUntickPath = (jobId: number | string) => `${AGENT_LIST}/${jobId}/untick`;
const SCOPE = AGENT_ERROR.wallCareersPicksScope;
const VERIFIED_ONLY = AGENT_ERROR.wallCareersPicksVerifiedOnly;
const INVALID = AGENT_ERROR.wallCareersPicksInvalid;
const UNAVAILABLE = AGENT_ERROR.wallCareersPicksUnavailable;
const iso = (ms: number) => new Date(ms).toISOString();

const company = (id: number, slug: string, name: string): Row => ({ id, slug, name, status: "listed" });
const domain = (id: number, companyId: number, value: string, isPrimary = true): Row => ({ id, companyId, domain: value, isPrimary });
const source = (id: number, companyId: number, status: "verified" | "unverified" | "failing", token: string): Row => ({ id, companyId, provider: "greenhouse", boardToken: token, evidenceUrl: `https://boards.greenhouse.io/${token}`, status, lastFetchedAt: new Date(NOW_MS - DAY_MS) });
const job = (over: Partial<Row> & { id: number }): Row => ({
  companyId: 10, sourceId: 5, externalId: String(over.id), title: `Role ${over.id}`, rawLocation: "Bengaluru",
  locations: JSON.stringify(["Bengaluru"]), workMode: "hybrid", department: "Engineering", jobFunction: "Engineering",
  level: 6, applyUrl: `https://boards.greenhouse.io/acme/jobs/${over.id}`, snippet: "Build reliable systems.",
  publishedAt: new Date(NOW_MS - DAY_MS), closedAt: null, createdAt: new Date(NOW_MS - DAY_MS), ...over,
});
const post = (id: number, ownerId: number, over: Partial<Row> = {}): Row => ({
  id, ownerId, companyDomain: "acme.com", kind: "hiring_now", roleTitle: `Open role ${id}`,
  targetRoleUrl: `https://boards.greenhouse.io/acme/jobs/seed-${id}`, location: "Bengaluru", compensation: null,
  walkInAt: null, walkInEndsAt: null, isActive: true, showPosterFirstName: false,
  expiresAt: new Date(NOW_MS + 20 * DAY_MS), createdAt: new Date(NOW_MS - 1000), askRules: null, askRulesVersion: null, ...over,
});

function seed(overrides: Partial<{ jobs: Row[]; posts: Row[] }> = {}): Seed {
  return [
    [companies, [company(10, "acme", "Acme"), company(20, "otherco", "Other Co")]],
    [companyDomains, [domain(1, 10, "acme.com"), domain(2, 20, "other.com")]],
    [companyJobSources, [source(5, 10, "verified", "acme"), source(6, 10, "unverified", "acme-old"), source(8, 20, "verified", "otherco")]],
    [users, [
      { id: 5, openId: "workemail_asha@acme.com", name: "Meera Nair", email: "asha@acme.com", suspended: false },
      { id: 6, openId: "workemail_ravi@other.com", name: "Ravi Shah", email: "ravi@other.com", suspended: false },
      { id: 7, openId: "workemail_new@nolist.com", name: "New Person", email: "new@nolist.com", suspended: false },
    ]],
    [catalogJobs, overrides.jobs ?? [
      job({ id: 101, title: "Senior Platform Engineer", publishedAt: new Date(NOW_MS - DAY_MS), rawLocation: "Bengaluru" }),
      job({ id: 102, title: "Product Designer", jobFunction: "Design", locations: JSON.stringify(["London"]), rawLocation: "London", publishedAt: new Date(NOW_MS - 2 * DAY_MS), applyUrl: "https://boards.greenhouse.io/acme/jobs/102" }),
      job({ id: 103, title: "Closed Role", closedAt: new Date(NOW_MS - 3600_000) }),
      job({ id: 104, title: "Unverified Source Role", sourceId: 6, applyUrl: "https://boards.greenhouse.io/acme/jobs/104" }),
      job({ id: 105, title: "Undated Role", publishedAt: null, applyUrl: "https://boards.greenhouse.io/acme/jobs/105" }),
      job({ id: 201, companyId: 20, sourceId: 8, title: "Other Co Role", applyUrl: "https://boards.greenhouse.io/otherco/jobs/201" }),
    ]],
    [companyOpportunities, overrides.posts ?? []],
  ];
}

const accessOf = (userId: number): { workEmailDomain: string } | undefined =>
  userId === 5 ? { workEmailDomain: "acme.com" } : userId === 6 ? { workEmailDomain: "other.com" } : userId === 7 ? { workEmailDomain: "nolist.com" } : undefined;

function identityOf(header?: string) {
  if (header === "referrer") return { account: { id: 5, openId: "workemail_asha@acme.com" }, sessionAmr: "work_email_otp" as const };
  if (header === "other") return { account: { id: 6, openId: "workemail_ravi@other.com" }, sessionAmr: "work_email_otp" as const };
  if (header === "unlisted") return { account: { id: 7, openId: "workemail_new@nolist.com" }, sessionAmr: "work_email_otp" as const };
  return undefined;
}

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: USER_ID, name: "wall-bot", keyPrefix: "swa_dddd", canLookup: true, canDraft: true, canSend: false, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW_MS + 60 * 60 * 1000), revokedAt: null, lastUsedAt: null, createdAt: new Date(NOW_MS),
  ...overrides,
});

type AgentEvent = { action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null; agentName?: string };

let fixture: ReturnType<typeof createInMemoryDrizzle>;

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  noDep?: boolean;
  verified?: boolean;
} = {}) {
  const events: AgentEvent[] = [];
  const personActivity: Array<Record<string, unknown>> = [];
  const findGrantByKeyHash = vi.fn(async () => ("grant" in options ? options.grant : grantFor({ canSend: true })));
  const store = {
    findGrantByKeyHash,
    touchLastUsed: async () => undefined,
    isPaused: async () => options.paused ?? false,
    recordEvent: async (input: AgentEvent) => { events.push(input); },
  } as unknown as SeekerAgentRouteDeps["store"];
  const verified = async (userId: number) => (options.verified === false ? undefined : accessOf(userId));
  const surface = createWallCareersPicksSurface({ now: () => new Date(NOW_MS) });
  const app = express();
  app.use(express.json());
  const personDeps: WallCareersPicksRouteDeps = {
    resolveIdentity: async req => identityOf(req.header("x-test-user")),
    getAccess: async userId => accessOf(userId),
    gate: { store: createMemoryStepUpStore(), now: () => NOW_MS, verifySessionCookie: async () => null, getAccountByOpenId: async () => undefined, getProfile: async () => undefined },
    now: () => new Date(NOW_MS),
    recordActivity: async entry => { personActivity.push(entry as Record<string, unknown>); },
    rateLimitMax: 500,
  };
  registerWallCareersPicksRoutes(app, personDeps);
  registerSeekerAgentRoutes(app, {
    enabled: () => options.enabled ?? true,
    allowedUser: user => [5, 6, 7].includes(user),
    resolveIdentity: async () => ({ account: { id: 999 } }),
    store,
    listCompanies: async () => [],
    prices: async () => ({}) as never,
    quoteCost: () => ({ level: 1, cost: 1 }),
    getCompanyDirectoryEntry: async () => undefined,
    listResumes: async () => [],
    listRequests: async () => [],
    notifySendRequest: async () => undefined,
    now: () => NOW_MS,
    ...(options.noDep ? {} : {
      wallCareersPicks: {
        verified,
        listOf: surface.listOf,
        tickOf: surface.tickOf,
        untickOf: surface.untickOf,
      },
    }),
  });
  return { app, events, findGrantByKeyHash, personActivity };
}

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const agentGet = (app: express.Express, path = AGENT_LIST) => auth(request(app).get(path));
const agentPost = (app: express.Express, path: string, body: Record<string, unknown> = {}) => auth(request(app).post(path)).send(body);
const personGet = (app: express.Express, path: string, user = "referrer") => request(app).get(path).set("x-test-user", user);
const personPost = (app: express.Express, path: string, user = "referrer", body: Record<string, unknown> = {}) =>
  request(app).post(path).set("x-test-user", user).set("sec-fetch-site", "same-origin").send(body);

beforeEach(() => {
  fixture = createInMemoryDrizzle(seed());
  database.getDb.mockResolvedValue(fixture.db);
});
afterEach(() => { vi.clearAllMocks(); resetAgentCallWindowsForTest(); });

describe("AGENT-ACT-wall-careers-picks: wiring and guard", () => {
  it("wires the agent dependency to the shared wall careers-picks surface", () => {
    const deps = createSeekerAgentSourceDeps();
    expect(deps.wallCareersPicks?.verified).toBeTypeOf("function");
    expect(deps.wallCareersPicks?.listOf).toBeTypeOf("function");
    expect(deps.wallCareersPicks?.tickOf).toBeTypeOf("function");
    expect(deps.wallCareersPicks?.untickOf).toBeTypeOf("function");
  });

  it("answers 404 when the agent switch is off before identity or store work", async () => {
    const harness = makeApp({ enabled: false });
    expect((await agentGet(harness.app)).status).toBe(404);
    expect((await agentPost(harness.app, agentTickPath(101), { policyAnswer: "yes" })).status).toBe(404);
    expect((await agentPost(harness.app, agentUntickPath(101))).status).toBe(404);
    expect(harness.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(harness.events).toEqual([]);
    expect(fixture.rows(companyOpportunities)).toHaveLength(0);
  });

  it("answers typed 503 on every route when the dependency is missing", async () => {
    const harness = makeApp({ noDep: true, grant: grantFor({ canSend: true }) });
    for (const response of [
      await agentGet(harness.app),
      await agentPost(harness.app, agentTickPath(101), { policyAnswer: "yes" }),
      await agentPost(harness.app, agentUntickPath(101)),
    ]) {
      expect(response.status).toBe(503);
      expect(response.body).toEqual({ error: UNAVAILABLE, code: "wall_careers_picks_unavailable"});
    }
    expect(fixture.rows(companyOpportunities)).toHaveLength(0);
  });

  it("refuses revoked, expired, paused and over-cap grants as the sibling agent routes do", async () => {
    const revoked = makeApp({ grant: grantFor({ revokedAt: new Date(NOW_MS) }) });
    expect((await agentGet(revoked.app)).status).toBe(401);
    expect((await agentGet(revoked.app)).body).toEqual({ error: AGENT_ERROR.revoked, code: "revoked"});

    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW_MS - 1000) }) });
    expect((await agentGet(expired.app)).status).toBe(401);
    expect((await agentGet(expired.app)).body).toEqual({ error: AGENT_ERROR.expired, code: "expired"});

    const paused = makeApp({ paused: true });
    expect((await agentGet(paused.app)).status).toBe(403);
    expect((await agentGet(paused.app)).body).toEqual({ error: AGENT_ERROR.paused, code: "paused"});

    resetAgentCallWindowsForTest();
    const over = makeApp();
    for (let index = 0; index < AGENT_HOURLY_CALL_CAP; index += 1) expect((await agentGet(over.app)).status).toBe(200);
    const denied = await agentGet(over.app);
    expect(denied.status).toBe(429);
    expect(denied.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
  });

  it("requires a verified work email for reads and writes", async () => {
    const harness = makeApp({ verified: false, grant: grantFor({ canSend: true }) });
    for (const response of [
      await agentGet(harness.app),
      await agentPost(harness.app, agentTickPath(101), { policyAnswer: "yes" }),
      await agentPost(harness.app, agentUntickPath(101)),
    ]) {
      expect(response.status).toBe(403);
      expect(response.body).toEqual({ error: VERIFIED_ONLY, code: "wall_careers_picks_verified_only"});
    }
    expect(fixture.rows(companyOpportunities)).toHaveLength(0);
  });
});

describe("AGENT-ACT-wall-careers-picks: reading and ticking the employer's roles", () => {
  it("lets any live grant read the employer's open roles with picked state and rejects caller-selected scope", async () => {
    const harness = makeApp({ grant: grantFor({ canSend: false }) });
    const response = await agentGet(harness.app);
    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    const body = wallCareersPicksResponseSchema.parse(response.body);
    expect(body.company).toEqual({ slug: "acme", name: "Acme", domain: "acme.com" });
    expect(body.jobs.map(row => row.id)).toEqual([101, 102, 105]);
    expect(body.totalOpenJobs).toBe(3);
    expect(body.maxOpenPosts).toBe(WALL_MAX_OPEN_POSTS);
    expect(body.jobs.every(row => row.picked === false && row.opportunityId === null && row.postExpiresAt === null)).toBe(true);
    expect(JSON.stringify(response.body)).not.toContain("asha@acme.com");
    expect(JSON.stringify(response.body)).not.toContain("ownerId");
    expect(harness.events).toContainEqual(expect.objectContaining({ action: "agent.wall_careers_jobs_read", outcome: "success" }));

    const byRole = await agentGet(harness.app, `${AGENT_LIST}?q=designer`);
    expect(byRole.status).toBe(200);
    expect(wallCareersPicksResponseSchema.parse(byRole.body).jobs.map(row => row.id)).toEqual([102]);
    const byLocation = await agentGet(harness.app, `${AGENT_LIST}?location=London`);
    expect(byLocation.status).toBe(200);
    expect(wallCareersPicksResponseSchema.parse(byLocation.body).jobs.map(row => row.id)).toEqual([102]);
    const extra = await agentGet(harness.app, `${AGENT_LIST}?userId=6`);
    expect(extra.status).toBe(400);
    expect(extra.body).toEqual({ code: "invalid_request", error: "Use only a role search and a location." });
  });

  it("refuses tick and untick without the send scope and writes nothing", async () => {
    const harness = makeApp({ grant: grantFor({ canSend: false }) });
    const tick = await agentPost(harness.app, agentTickPath(101), { policyAnswer: "yes" });
    expect(tick.status).toBe(403);
    expect(tick.body).toEqual({ error: SCOPE, code: "wall_careers_picks_scope"});
    const untick = await agentPost(harness.app, agentUntickPath(101));
    expect(untick.status).toBe(403);
    expect(untick.body).toEqual({ error: SCOPE, code: "wall_careers_picks_scope"});
    expect(fixture.rows(companyOpportunities)).toHaveLength(0);
  });

  it("validates the strict body and the job reference before any store work", async () => {
    const harness = makeApp({ grant: grantFor({ canSend: true }) });
    for (const body of [{}, { policyAnswer: "maybe" }, { policyAnswer: "yes", ownerId: 6 }]) {
      const response = await agentPost(harness.app, agentTickPath(101), body);
      expect(response.status).toBe(400);
      expect(response.body).toEqual({ error: INVALID, code: "wall_careers_picks_invalid"});
    }
    const badRule = await agentPost(harness.app, agentTickPath(101), { policyAnswer: "yes", rules: [{ kind: "check", text: "short" }] });
    expect(badRule.status).toBe(400);
    expect(badRule.body).toEqual({ error: INVALID, code: "wall_careers_picks_invalid"});
    const badJob = await agentPost(harness.app, agentTickPath("abc"), { policyAnswer: "yes" });
    expect(badJob.status).toBe(400);
    expect(badJob.body).toEqual({ code: "invalid_job", error: "That role reference is not valid." });
    expect(fixture.rows(companyOpportunities)).toHaveLength(0);
  });

  it("refuses a No employer-policy answer with no post", async () => {
    const harness = makeApp({ grant: grantFor({ canSend: true }) });
    const response = await agentPost(harness.app, agentTickPath(101), { policyAnswer: "no" });
    expect(response.status).toBe(403);
    expect(response.body).toEqual({ code: "employer_policy_no", error: "Your employer's policy comes first. Nothing was posted." });
    expect(fixture.rows(companyOpportunities)).toHaveLength(0);
    expect(harness.events).toContainEqual(expect.objectContaining({ action: "agent.wall_careers_jobs_tick", outcome: "denied" }));
  });

  it("ticks a job into one 30-day hiring_now post with the job's posting link, idempotently on repeat", async () => {
    const harness = makeApp({ grant: grantFor({ canSend: true }) });
    const response = await agentPost(harness.app, agentTickPath(101), { policyAnswer: "yes" });
    expect(response.status).toBe(201);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    const body = wallCareersPicksTickResponseSchema.parse(response.body);
    expect(body).toMatchObject({ picked: true, created: true, reopened: false, openPostCount: 1, maxOpenPosts: 25 });
    expect(body.opportunity).toMatchObject({
      companyDomain: "acme.com", kind: "hiring_now", roleTitle: "Senior Platform Engineer",
      targetRoleUrl: "https://boards.greenhouse.io/acme/jobs/101", location: "Bengaluru", compensation: null,
      walkInAt: null, walkInEndsAt: null, poster: { kind: "anonymous" },
      postedAt: iso(NOW_MS), expiresAt: iso(NOW_MS + 30 * DAY_MS),
    });
    const rows = fixture.rows(companyOpportunities);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      ownerId: USER_ID, companyDomain: "acme.com", kind: "hiring_now", roleTitle: "Senior Platform Engineer",
      targetRoleUrl: "https://boards.greenhouse.io/acme/jobs/101", location: "Bengaluru", isActive: true,
      showPosterFirstName: false, expiresAt: new Date(NOW_MS + 30 * DAY_MS),
    });

    const repeat = await agentPost(harness.app, agentTickPath(101), { policyAnswer: "yes" });
    expect(repeat.status).toBe(200);
    const repeated = wallCareersPicksTickResponseSchema.parse(repeat.body);
    expect(repeated).toMatchObject({ picked: true, created: false, reopened: false, openPostCount: 1 });
    expect(repeated.opportunity.id).toBe(body.opportunity.id);
    expect(fixture.rows(companyOpportunities)).toHaveLength(1);
  });

  it("untick closes the picked post and a later tick reopens the same row", async () => {
    const harness = makeApp({ grant: grantFor({ canSend: true }) });
    const ticked = await agentPost(harness.app, agentTickPath(101), { policyAnswer: "unsure" });
    const postId = wallCareersPicksTickResponseSchema.parse(ticked.body).opportunity.id;
    const unticked = await agentPost(harness.app, agentUntickPath(101));
    expect(unticked.status).toBe(200);
    expect(wallCareersPicksUntickResponseSchema.parse(unticked.body)).toEqual({
      picked: false, closed: true, opportunityId: postId, openPostCount: 0, maxOpenPosts: 25,
    });
    expect(fixture.rows(companyOpportunities)[0]?.isActive).toBe(false);
    const again = await agentPost(harness.app, agentUntickPath(101));
    expect(again.status).toBe(200);
    expect(wallCareersPicksUntickResponseSchema.parse(again.body)).toMatchObject({ closed: false, opportunityId: postId });
    const reopened = await agentPost(harness.app, agentTickPath(101), { policyAnswer: "yes" });
    expect(reopened.status).toBe(200);
    expect(wallCareersPicksTickResponseSchema.parse(reopened.body)).toMatchObject({ created: false, reopened: true, picked: true });
    expect(wallCareersPicksTickResponseSchema.parse(reopened.body).opportunity.id).toBe(postId);
    expect(fixture.rows(companyOpportunities)).toHaveLength(1);
    expect(fixture.rows(companyOpportunities)[0]?.isActive).toBe(true);
  });

  it("refuses another company's job, a closed job, an unverified source and a missing job with the person's codes and sentences", async () => {
    const harness = makeApp({ grant: grantFor({ canSend: true }) });
    const cross = await agentPost(harness.app, agentTickPath(201), { policyAnswer: "yes" });
    expect(cross.status).toBe(403);
    expect(cross.body).toEqual({ code: "not_your_company_job", error: "You can only choose roles at your verified company." });
    const closed = await agentPost(harness.app, agentTickPath(103), { policyAnswer: "yes" });
    expect(closed.status).toBe(409);
    expect(closed.body).toEqual({ code: "job_closed", error: "This role has closed and can't be posted." });
    const unavailable = await agentPost(harness.app, agentTickPath(104), { policyAnswer: "yes" });
    expect(unavailable.status).toBe(409);
    expect(unavailable.body).toEqual({ code: "job_unavailable", error: "This role is not available from your company's verified careers source." });
    const missing = await agentPost(harness.app, agentTickPath(999), { policyAnswer: "yes" });
    expect(missing.status).toBe(404);
    expect(missing.body).toEqual({ code: "job_not_found", error: "This role is no longer available." });
    const crossUntick = await agentPost(harness.app, agentUntickPath(201));
    expect(crossUntick.status).toBe(403);
    expect(crossUntick.body).toEqual({ code: "not_your_company_job", error: "You can only change roles at your verified company." });
    const missingUntick = await agentPost(harness.app, agentUntickPath(999));
    expect(missingUntick.status).toBe(404);
    expect(missingUntick.body).toEqual({ code: "job_not_found", error: "This role is no longer available." });
    expect(fixture.rows(companyOpportunities)).toHaveLength(0);
  });

  it("caps open posts at 25 and keeps an already-live tick idempotent", async () => {
    fixture = createInMemoryDrizzle(seed({ posts: Array.from({ length: 24 }, (_, index) => post(index + 1, USER_ID)) }));
    database.getDb.mockResolvedValue(fixture.db);
    const harness = makeApp({ grant: grantFor({ canSend: true }) });
    const first = await agentPost(harness.app, agentTickPath(101), { policyAnswer: "yes" });
    expect(first.status).toBe(201);
    expect(wallCareersPicksTickResponseSchema.parse(first.body).openPostCount).toBe(25);
    const over = await agentPost(harness.app, agentTickPath(102), { policyAnswer: "yes" });
    expect(over.status).toBe(409);
    expect(over.body).toEqual({ code: "open_post_cap", error: "You can keep 25 open posts at once. Untick one to add another." });
    expect(fixture.rows(companyOpportunities).filter(row => row.ownerId === USER_ID && row.isActive === true)).toHaveLength(25);
    const repeat = await agentPost(harness.app, agentTickPath(101), { policyAnswer: "yes" });
    expect(repeat.status).toBe(200);
    expect(wallCareersPicksTickResponseSchema.parse(repeat.body)).toMatchObject({ created: false, openPostCount: 25 });
  });

  it("keeps rules optional per post and validates them before creating", async () => {
    const harness = makeApp({ grant: grantFor({ canSend: true }) });
    const rules = [{ kind: "check" as const, text: "Meet every must-have in the job post" }];
    const response = await agentPost(harness.app, agentTickPath(102), { policyAnswer: "yes", rules });
    expect(response.status).toBe(201);
    const row = fixture.rows(companyOpportunities)[0];
    expect(row?.askRules).toEqual(rules);
    expect(typeof row?.askRulesVersion).toBe("string");
  });

  it("records audit events with the outcome only, never the role title, link, company or job id", async () => {
    const harness = makeApp({ grant: grantFor({ canSend: true }) });
    expect((await agentPost(harness.app, agentTickPath(101), { policyAnswer: "yes" })).status).toBe(201);
    expect((await agentPost(harness.app, agentUntickPath(101))).status).toBe(200);
    expect((await agentGet(harness.app)).status).toBe(200);
    expect(harness.events.map(event => event.action)).toEqual([
      "agent.wall_careers_jobs_tick", "agent.wall_careers_jobs_untick", "agent.wall_careers_jobs_read",
    ]);
    expect(harness.events.every(event => event.outcome === "success")).toBe(true);
    const audit = JSON.stringify(harness.events);
    for (const secret of ["Senior Platform Engineer", "boards.greenhouse.io", "acme.com", "Bengaluru", "101"]) expect(audit).not.toContain(secret);
  });
});

describe("AGENT-ACT-wall-careers-picks: the person routes stay unchanged", () => {
  it("keeps the person session gate and shows the agent's tick on both reads", async () => {
    const harness = makeApp({ grant: grantFor({ canSend: true }) });
    const signedOut = await request(harness.app).get(WALL_CAREERS_PICKS_PATH);
    expect(signedOut.status).toBe(401);
    expect(signedOut.body).toEqual({ code: "sign_in_required", error: "Sign in with your work email to choose roles." });

    const ticked = await agentPost(harness.app, agentTickPath(102), { policyAnswer: "yes" });
    expect(ticked.status).toBe(201);
    const postId = wallCareersPicksTickResponseSchema.parse(ticked.body).opportunity.id;
    const personRead = await personGet(harness.app, WALL_CAREERS_PICKS_PATH, "referrer");
    expect(personRead.status).toBe(200);
    const personBody = wallCareersPicksResponseSchema.parse(personRead.body);
    expect(personBody.jobs.find(row => row.id === 102)).toMatchObject({ picked: true, opportunityId: postId });
    expect(personBody.openPostCount).toBe(1);

    const personTick = await personPost(harness.app, `${WALL_CAREERS_PICKS_PATH}/101/tick`, "referrer", { policyAnswer: "yes" });
    expect(personTick.status).toBe(201);
    const agentRead = await agentGet(harness.app);
    expect(agentRead.status).toBe(200);
    const agentBody = wallCareersPicksResponseSchema.parse(agentRead.body);
    expect(agentBody.jobs.find(row => row.id === 101)).toMatchObject({ picked: true, opportunityId: wallCareersPicksTickResponseSchema.parse(personTick.body).opportunity.id });
    expect(agentBody.openPostCount).toBe(2);
  });
});
