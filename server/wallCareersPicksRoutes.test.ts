import express from "express";
import request from "supertest";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  WALL_CAREERS_PICKS_PATH,
  WALL_MAX_OPEN_POSTS,
  wallCareersPicksResponseSchema,
  wallCareersPicksTickPath,
  wallCareersPicksTickResponseSchema,
  wallCareersPicksUntickPath,
  wallCareersPicksUntickResponseSchema,
} from "../shared/wallCareersPicks";
import { computeOpportunityRulesVersion } from "../shared/opportunityAskRules";
import { catalogJobs, companies, companyDomains, companyJobSources, companyOpportunities, users } from "../drizzle/schema";
import { createInMemoryDrizzle, type Row, type Seed } from "./inMemoryDrizzle.testkit";
import { createMemoryStepUpStore } from "./referrerStepUp";
import { registerWallCareersPicksRoutes, type WallCareersPicksRouteDeps } from "./wallCareersPicksRoutes";

const database = vi.hoisted(() => ({ getDb: vi.fn() }));
vi.mock("./db", async importOriginal => ({ ...await importOriginal<typeof import("./db")>(), getDb: database.getDb }));
vi.mock("./sentry", () => ({ captureServerError: vi.fn() }));

const NOW_MS = Date.UTC(2026, 11, 18, 10, 0, 0);
const DAY_MS = 86_400_000;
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

function identityOf(header?: string) {
  if (header === "referrer") return { account: { id: 5, openId: "workemail_asha@acme.com" }, sessionAmr: "work_email_otp" as const };
  if (header === "other") return { account: { id: 6, openId: "workemail_ravi@other.com" }, sessionAmr: "work_email_otp" as const };
  if (header === "workos") return { account: { id: 5, openId: "user_workos" } };
  if (header === "unlisted") return { account: { id: 7, openId: "workemail_new@nolist.com" }, sessionAmr: "work_email_otp" as const };
  if (header === "unverified") return { account: { id: 8, openId: "user_unverified" }, sessionAmr: "work_email_otp" as const };
  return undefined;
}

let fixture: ReturnType<typeof createInMemoryDrizzle>;
function appFor(overrides: Partial<WallCareersPicksRouteDeps> = {}) {
  const app = express();
  app.use(express.json());
  const activity: Array<Record<string, unknown>> = [];
  const deps: WallCareersPicksRouteDeps = {
    resolveIdentity: async req => identityOf(req.header("x-test-user")),
    getAccess: async userId => userId === 5 ? { workEmailDomain: "acme.com" } : userId === 6 ? { workEmailDomain: "other.com" } : userId === 7 ? { workEmailDomain: "nolist.com" } : undefined,
    gate: { store: createMemoryStepUpStore(), now: () => NOW_MS, verifySessionCookie: async () => null, getAccountByOpenId: async () => undefined, getProfile: async () => undefined },
    now: () => new Date(NOW_MS),
    recordActivity: async entry => { activity.push(entry as Record<string, unknown>); },
    rateLimitMax: 500,
    ...overrides,
  };
  registerWallCareersPicksRoutes(app, deps);
  return { app, activity };
}

const postAs = (app: express.Express, path: string, user: string, body: Record<string, unknown> = {}) =>
  request(app).post(path).set("x-test-user", user).set("sec-fetch-site", "same-origin").send(body);
const getAs = (app: express.Express, path: string, user: string) => request(app).get(path).set("x-test-user", user);

beforeEach(() => {
  fixture = createInMemoryDrizzle(seed());
  database.getDb.mockResolvedValue(fixture.db);
});
afterEach(() => { vi.clearAllMocks(); });

describe("WALL-refer-from-careers: authentication and session proof", () => {
  it("refuses signed-out, unverified and WorkOS-only sessions before any catalog work", async () => {
    const { app } = appFor();
    const signedOut = await request(app).get(WALL_CAREERS_PICKS_PATH);
    expect(signedOut.status).toBe(401);
    expect(signedOut.headers["cache-control"]).toBe("private, no-store");
    expect(signedOut.body.code).toBe("sign_in_required");

    const unverified = await getAs(app, WALL_CAREERS_PICKS_PATH, "unverified");
    expect(unverified.status).toBe(403);
    expect(unverified.body.code).toBe("verify_required");

    const workos = await getAs(app, WALL_CAREERS_PICKS_PATH, "workos");
    expect(workos.status).toBe(403);
    expect(workos.body.code).toBe("work_email_code_required");
  });

  it("requires a trusted same-origin JSON post before any mutation", async () => {
    const { app } = appFor();
    const refused = await request(app).post(wallCareersPicksTickPath(101)).set("x-test-user", "referrer").send({ policyAnswer: "yes" });
    expect(refused.status).toBe(403);
    expect(refused.body.code).toBe("forbidden_origin");
    expect(fixture.rows(companyOpportunities)).toHaveLength(0);
  });
});

describe("WALL-refer-from-careers: listing the verified employer's catalog", () => {
  it("returns open jobs from verified sources at the referrer's own company, newest first, with a strict payload", async () => {
    const { app } = appFor();
    const response = await getAs(app, WALL_CAREERS_PICKS_PATH, "referrer");
    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    const body = wallCareersPicksResponseSchema.parse(response.body);
    expect(body.company).toEqual({ slug: "acme", name: "Acme", domain: "acme.com" });
    expect(body.jobs.map(job => job.id)).toEqual([101, 102, 105]);
    expect(body.totalOpenJobs).toBe(3);
    expect(body.maxOpenPosts).toBe(WALL_MAX_OPEN_POSTS);
    expect(body.jobs.every(job => job.picked === false && job.opportunityId === null && job.postExpiresAt === null)).toBe(true);
    expect(JSON.stringify(response.body)).not.toContain("asha@acme.com");
    expect(JSON.stringify(response.body)).not.toContain("ownerId");
  });

  it("filters by role text and location, and rejects caller-selected scope", async () => {
    const { app } = appFor();
    const byRole = await getAs(app, `${WALL_CAREERS_PICKS_PATH}?q=designer`, "referrer");
    expect(byRole.status).toBe(200);
    expect(wallCareersPicksResponseSchema.parse(byRole.body).jobs.map(job => job.id)).toEqual([102]);
    const byLocation = await getAs(app, `${WALL_CAREERS_PICKS_PATH}?location=London`, "referrer");
    expect(byLocation.status).toBe(200);
    expect(wallCareersPicksResponseSchema.parse(byLocation.body).jobs.map(job => job.id)).toEqual([102]);
    expect((await getAs(app, `${WALL_CAREERS_PICKS_PATH}?userId=6`, "referrer")).status).toBe(400);
    expect((await getAs(app, `${WALL_CAREERS_PICKS_PATH}?companyId=20`, "referrer")).status).toBe(400);
  });

  it("shows an empty company without inventing jobs when the employer is not in the listed catalog", async () => {
    const { app } = appFor();
    const response = await getAs(app, WALL_CAREERS_PICKS_PATH, "unlisted");
    expect(response.status).toBe(200);
    const body = wallCareersPicksResponseSchema.parse(response.body);
    expect(body.company).toBeNull();
    expect(body.jobs).toEqual([]);
    expect(body.totalOpenJobs).toBe(0);
  });
});

describe("WALL-refer-from-careers: ticking creates one D-022 post per job", () => {
  it("ticks a verified employer job into a 30-day wall post with the job's posting link", async () => {
    const { app, activity } = appFor();
    const response = await postAs(app, wallCareersPicksTickPath(101), "referrer", { policyAnswer: "yes" });
    expect(response.status).toBe(201);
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
      ownerId: 5, companyDomain: "acme.com", kind: "hiring_now", roleTitle: "Senior Platform Engineer",
      targetRoleUrl: "https://boards.greenhouse.io/acme/jobs/101", location: "Bengaluru", isActive: true,
      showPosterFirstName: false, expiresAt: new Date(NOW_MS + 30 * DAY_MS), askRules: null, askRulesVersion: null,
    });
    expect(activity).toContainEqual(expect.objectContaining({ action: "wall_careers_picks.ticked", outcome: "success", resourceId: 101 }));
  });

  it("is idempotent per referrer and catalog job, including concurrent-looking repeats", async () => {
    const { app } = appFor();
    const first = await postAs(app, wallCareersPicksTickPath(101), "referrer", { policyAnswer: "yes" });
    expect(first.status).toBe(201);
    const firstId = wallCareersPicksTickResponseSchema.parse(first.body).opportunity.id;
    const second = await postAs(app, wallCareersPicksTickPath(101), "referrer", { policyAnswer: "yes" });
    expect(second.status).toBe(200);
    const body = wallCareersPicksTickResponseSchema.parse(second.body);
    expect(body).toMatchObject({ picked: true, created: false, reopened: false, openPostCount: 1 });
    expect(body.opportunity.id).toBe(firstId);
    expect(fixture.rows(companyOpportunities)).toHaveLength(1);
  });

  it("refuses another company's job and an unverified source before creating anything", async () => {
    const { app } = appFor();
    const cross = await postAs(app, wallCareersPicksTickPath(201), "referrer", { policyAnswer: "yes" });
    expect(cross.status).toBe(403);
    expect(cross.body.code).toBe("not_your_company_job");
    const unverified = await postAs(app, wallCareersPicksTickPath(104), "referrer", { policyAnswer: "yes" });
    expect(unverified.status).toBe(409);
    expect(unverified.body.code).toBe("job_unavailable");
    const missing = await postAs(app, wallCareersPicksTickPath(999), "referrer", { policyAnswer: "yes" });
    expect(missing.status).toBe(404);
    expect(missing.body.code).toBe("job_not_found");
    expect(fixture.rows(companyOpportunities)).toHaveLength(0);
  });

  it("lets the job's real company tick its own job", async () => {
    const { app } = appFor();
    const response = await postAs(app, wallCareersPicksTickPath(201), "other", { policyAnswer: "yes" });
    expect(response.status).toBe(201);
    expect(wallCareersPicksTickResponseSchema.parse(response.body).opportunity.companyDomain).toBe("other.com");
  });
});

describe("WALL-refer-from-careers: cap, closed jobs, policy and untick", () => {
  it("allows 25 open posts, refuses the 26th, and still answers an already-live tick idempotently", async () => {
    const posts = Array.from({ length: 24 }, (_, index) => post(index + 1, 5));
    fixture = createInMemoryDrizzle(seed({ posts }));
    database.getDb.mockResolvedValue(fixture.db);
    const { app } = appFor();
    const first = await postAs(app, wallCareersPicksTickPath(101), "referrer", { policyAnswer: "yes" });
    expect(first.status).toBe(201);
    expect(wallCareersPicksTickResponseSchema.parse(first.body).openPostCount).toBe(25);
    const over = await postAs(app, wallCareersPicksTickPath(102), "referrer", { policyAnswer: "yes" });
    expect(over.status).toBe(409);
    expect(over.body.code).toBe("open_post_cap");
    expect(fixture.rows(companyOpportunities).filter(row => row.ownerId === 5 && row.isActive === true)).toHaveLength(25);
    const repeat = await postAs(app, wallCareersPicksTickPath(101), "referrer", { policyAnswer: "yes" });
    expect(repeat.status).toBe(200);
    expect(wallCareersPicksTickResponseSchema.parse(repeat.body)).toMatchObject({ created: false, openPostCount: 25 });
  });

  it("refuses a closed job and closes its post when the catalog job closes", async () => {
    const { app } = appFor();
    const closed = await postAs(app, wallCareersPicksTickPath(103), "referrer", { policyAnswer: "yes" });
    expect(closed.status).toBe(409);
    expect(closed.body.code).toBe("job_closed");
    expect(fixture.rows(companyOpportunities)).toHaveLength(0);

    const ticked = await postAs(app, wallCareersPicksTickPath(101), "referrer", { policyAnswer: "yes" });
    expect(ticked.status).toBe(201);
    const postId = wallCareersPicksTickResponseSchema.parse(ticked.body).opportunity.id;
    await fixture.db.update(catalogJobs).set({ closedAt: new Date(NOW_MS) }).where(eq(catalogJobs.id, 101));
    const listed = await getAs(app, WALL_CAREERS_PICKS_PATH, "referrer");
    expect(listed.status).toBe(200);
    expect(wallCareersPicksResponseSchema.parse(listed.body).jobs.map(job => job.id)).toEqual([102, 105]);
    const row = fixture.rows(companyOpportunities).find(candidate => candidate.id === postId);
    expect(row?.isActive).toBe(false);
    const refused = await postAs(app, wallCareersPicksTickPath(101), "referrer", { policyAnswer: "yes" });
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe("job_closed");
  });

  it("closes the post on untick and reopens the same row on a later tick", async () => {
    const { app } = appFor();
    const ticked = await postAs(app, wallCareersPicksTickPath(101), "referrer", { policyAnswer: "unsure" });
    expect(ticked.status).toBe(201);
    const postId = wallCareersPicksTickResponseSchema.parse(ticked.body).opportunity.id;
    const unticked = await postAs(app, wallCareersPicksUntickPath(101), "referrer");
    expect(unticked.status).toBe(200);
    expect(wallCareersPicksUntickResponseSchema.parse(unticked.body)).toEqual({
      picked: false, closed: true, opportunityId: postId, openPostCount: 0, maxOpenPosts: 25,
    });
    expect(fixture.rows(companyOpportunities)[0]?.isActive).toBe(false);
    const again = await postAs(app, wallCareersPicksUntickPath(101), "referrer");
    expect(again.status).toBe(200);
    expect(wallCareersPicksUntickResponseSchema.parse(again.body)).toMatchObject({ closed: false, opportunityId: postId });
    const reopened = await postAs(app, wallCareersPicksTickPath(101), "referrer", { policyAnswer: "yes" });
    expect(reopened.status).toBe(200);
    expect(wallCareersPicksTickResponseSchema.parse(reopened.body)).toMatchObject({ created: false, reopened: true, picked: true });
    expect(wallCareersPicksTickResponseSchema.parse(reopened.body).opportunity.id).toBe(postId);
    expect(fixture.rows(companyOpportunities)).toHaveLength(1);
    expect(fixture.rows(companyOpportunities)[0]?.isActive).toBe(true);
  });

  it("shows the picked state and expiry on the list", async () => {
    const { app } = appFor();
    const ticked = await postAs(app, wallCareersPicksTickPath(101), "referrer", { policyAnswer: "yes" });
    const postId = wallCareersPicksTickResponseSchema.parse(ticked.body).opportunity.id;
    const listed = await getAs(app, WALL_CAREERS_PICKS_PATH, "referrer");
    const body = wallCareersPicksResponseSchema.parse(listed.body);
    const job101 = body.jobs.find(job => job.id === 101);
    expect(job101).toMatchObject({ picked: true, opportunityId: postId, postExpiresAt: iso(NOW_MS + 30 * DAY_MS) });
    expect(body.openPostCount).toBe(1);
  });

  it("requires the employer-policy answer before ticking and refuses a No; Not sure is allowed", async () => {
    const { app } = appFor();
    const missing = await postAs(app, wallCareersPicksTickPath(101), "referrer", {});
    expect(missing.status).toBe(400);
    const no = await postAs(app, wallCareersPicksTickPath(101), "referrer", { policyAnswer: "no" });
    expect(no.status).toBe(403);
    expect(no.body.code).toBe("employer_policy_no");
    expect(fixture.rows(companyOpportunities)).toHaveLength(0);
    const unsure = await postAs(app, wallCareersPicksTickPath(101), "referrer", { policyAnswer: "unsure" });
    expect(unsure.status).toBe(201);
  });

  it("keeps D-517 rules optional per post and validates them before creating", async () => {
    const { app } = appFor();
    const rules = [{ kind: "check" as const, text: "Meet every must-have in the job post" }];
    const bad = await postAs(app, wallCareersPicksTickPath(101), "referrer", { policyAnswer: "yes", rules: [{ kind: "check", text: "short" }] });
    expect(bad.status).toBe(400);
    expect(fixture.rows(companyOpportunities)).toHaveLength(0);
    const response = await postAs(app, wallCareersPicksTickPath(102), "referrer", { policyAnswer: "yes", rules });
    expect(response.status).toBe(201);
    const row = fixture.rows(companyOpportunities)[0];
    expect(row?.askRules).toEqual(rules);
    expect(row?.askRulesVersion).toBe(computeOpportunityRulesVersion(rules));
  });

  it("keeps posts anonymous by default and shows only a chosen first name", async () => {
    const { app } = appFor();
    const named = await postAs(app, wallCareersPicksTickPath(101), "referrer", { policyAnswer: "yes", showPosterFirstName: true });
    expect(named.status).toBe(201);
    expect(wallCareersPicksTickResponseSchema.parse(named.body).opportunity.poster).toEqual({ kind: "firstName", firstName: "Meera" });
    const anonymous = await postAs(app, wallCareersPicksTickPath(102), "referrer", { policyAnswer: "yes" });
    expect(wallCareersPicksTickResponseSchema.parse(anonymous.body).opportunity.poster).toEqual({ kind: "anonymous" });
  });
});
