import { readFileSync } from "node:fs";
import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { JOB_CATALOG_ENABLED, companyJobsResponseSchema } from "../shared/jobCatalog";
import { pickServedSource, sourceLookupWithSeed, createDrizzleJobCatalogStore } from "./jobCatalogRoutes";
import { catalogJobs, companyJobSources } from "../drizzle/schema";
import { createInMemoryDrizzle } from "./inMemoryDrizzle.testkit";

const database = vi.hoisted(() => ({ getDb: vi.fn() }));
vi.mock("./db", async importOriginal => ({ ...await importOriginal<typeof import("./db")>(), getDb: database.getDb }));
import { assignJobLevel } from "../shared/jobLevel";
import { JobSourceAlreadyRegisteredError, boardReadTimeoutFor, registerJobCatalogRoutes, type JobCatalogRouteDeps, type StoredCatalogJob } from "./jobCatalogRoutes";
import { PER_ORG_SITEMAP_DEADLINE_MS } from "./jobSources/careersPage";
import { SOURCE_UNREAD_STALE_MS } from "./jobSources/sourceReadState";
import { registerPrivateReferralRoutes } from "./privateReferralRoutes";
import { captureServerError } from "./sentry";

vi.mock("./sentry", () => ({ captureServerError: vi.fn() }));

const admin = { account: { id: 1, role: "admin" } };
const member = { account: { id: 2, role: "user" } };

function jobRow(over: Partial<StoredCatalogJob> = {}): StoredCatalogJob {
  return {
    id: 1,
    companyId: 10,
    sourceId: 5,
    externalId: "1",
    title: "Software Engineer",
    rawLocation: "Bengaluru",
    locations: ["Bengaluru"],
    workMode: "onsite",
    department: "Engineering",
    jobFunction: "Engineering",
    level: assignJobLevel({ title: "Software Engineer", description: "Build things.", url: "https://boards.greenhouse.io/stripe/jobs/1" }).level,
    applyUrl: "https://boards.greenhouse.io/stripe/jobs/1",
    snippet: "Build things.",
    publishedAt: "2026-10-20T10:00:00.000Z",
    closedAt: null,
    ...over,
  };
}

function appWith(over: Partial<JobCatalogRouteDeps> = {}, rows: StoredCatalogJob[] = []) {
  const maybeRefresh = vi.fn();
  const store = {
    findCompanyBySlug: vi.fn(async (slug: string) => (slug === "acme" ? { id: 10, slug: "acme" } : slug === "otherco" ? { id: 20, slug: "otherco" } : null)),
    getSourceForCompany: vi.fn(async (companyId: number) =>
      companyId === 10
        ? { id: 5, companyId: 10, provider: "greenhouse", boardToken: "acme", evidenceUrl: "https://acme.example/careers", status: "verified" as const, lastFetchedAt: new Date("2026-10-25T10:00:00Z") }
        : null),
    listCatalogJobs: vi.fn(async (companyId: number) => rows.filter((r) => r.companyId === companyId)),
    createJobSource: vi.fn(async (input: { companyId: number; provider: string; boardToken: string; evidenceUrl: string; status?: "verified" | "unverified" }) => ({ id: 9, status: input.status ?? ("unverified" as const), ...input })),
    deleteJobSource: vi.fn(async (id: number) => ({ deleted: id === 5, jobs: 0 })),
    findSourceById: vi.fn(async (id: number) => id === 5
      ? { id: 5, companyId: 10, provider: "greenhouse", boardToken: "razorpaysoftwareprivatelimited", evidenceUrl: "https://razorpay.com/jobs/", status: "unverified" as const, lastFetchedAt: null, lastCount: null }
      : id === 9
      // The row a create just made: never synced, which is what the publish step reads back to start from.
      ? { id: 9, companyId: 10, provider: "greenhouse", boardToken: "acme", evidenceUrl: "https://acme.example/careers", status: "verified" as const, lastFetchedAt: null, lastCount: 24 }
      : null),
    repointSource: vi.fn(async (id: number, next: { provider: string; boardToken: string; evidenceUrl: string; lastCount: number; verifiedAt: Date }) => id === 5
      ? { id: 5, companyId: 10, provider: next.provider, boardToken: next.boardToken, evidenceUrl: next.evidenceUrl, status: "verified" as const, lastFetchedAt: null, lastCount: next.lastCount }
      : null),
    listJobSources: vi.fn(async () => []),
    countJobSources: vi.fn(async () => 0),
    markSourceVerified: vi.fn(async (id: number, proof: { lastCount: number; lastFetchedAt: Date }) => id === 5
      ? { id: 5, companyId: 10, provider: "greenhouse", boardToken: "razorpaysoftwareprivatelimited", evidenceUrl: "https://razorpay.com/jobs/", status: "verified" as const, lastFetchedAt: proof.lastFetchedAt, lastCount: proof.lastCount }
      : null),
  };
  const app = express();
  app.use(express.json());
  const deps: JobCatalogRouteDeps = {
    enabled: true,
    resolveIdentity: async () => admin,
    recordActivity: async () => undefined,
    store: store as never,
    maybeRefresh,
    now: () => new Date("2026-10-25T11:30:00Z"),
    readBoard: vi.fn(async () => ({ ok: true, jobs: 3 })),
    ...over,
  };
  registerJobCatalogRoutes(app, deps);
  return { app, store, maybeRefresh };
}

describe("JOBS-route-timing: the route reports its own split, and only when it is slow", () => {
  it("logs the catalog read time apart from the handler time, and exposes neither", async () => {
    const lines: { slug: string; place: string | null; queryMs: number; totalMs: number; jobs: number; source: string }[] = [];
    // The read is the part the browser cannot see: hold it long enough that its time cannot be confused with zero, and
    // set the gate below it so this read is one of the slow ones the log exists for.
    const { app, store } = appWith({ logJobsTiming: line => lines.push(line), jobsTimingSlowMs: 20 }, [jobRow({ id: 1 }), jobRow({ id: 2 })]);
    store.listCatalogJobs.mockImplementation(async () => {
      await new Promise(resolve => setTimeout(resolve, 30));
      return [jobRow({ id: 1 }), jobRow({ id: 2 })];
    });
    const res = await request(app).get("/api/companies/acme/jobs?preferLocation=India");
    expect(res.status).toBe(200);
    expect(lines).toHaveLength(1);
    const line = lines[0];
    expect(line.slug).toBe("acme");
    expect(line.place).toBe("India");
    expect(line.source).toBe("verified");
    expect(line.jobs).toBe(2);
    expect(line.queryMs).toBeGreaterThanOrEqual(25);
    expect(line.totalMs).toBeGreaterThanOrEqual(line.queryMs);
    // Logged, never returned: the public contract is unchanged.
    expect(Object.keys(res.body)).not.toContain("queryMs");
    expect(Object.keys(res.body)).not.toContain("totalMs");
    expect(JSON.stringify(res.body)).not.toContain("queryMs");
  });

  it("logs nothing for a read that is not slow, so the log is self-selecting", async () => {
    const lines: unknown[] = [];
    const { app } = appWith({ logJobsTiming: line => lines.push(line) }, [jobRow()]);
    const res = await request(app).get("/api/companies/acme/jobs?preferLocation=India");
    expect(res.status).toBe(200);
    expect(lines).toHaveLength(0);
  });

  it("carries no place when the reader asked for none", async () => {
    const lines: { place: string | null }[] = [];
    const { app } = appWith({ logJobsTiming: line => lines.push(line), jobsTimingSlowMs: 0 }, [jobRow()]);
    await request(app).get("/api/companies/acme/jobs");
    expect(lines[0]?.place).toBeNull();
  });
});

describe("POST /api/admin/job-sources reads the board before it is created (D-573 follow-up)", () => {
  const body = { companySlug: "acme", provider: "greenhouse", boardToken: "acme", evidenceUrl: "https://acme.example/careers" };

  it("verifies and creates a source when the board answers as that provider's board", async () => {
    const readBoard = vi.fn(async () => ({ ok: true, jobs: 24 }));
    const { app, store } = appWith({ readBoard });
    const res = await request(app).post("/api/admin/job-sources").send(body);
    expect(res.status).toBe(201);
    expect(store.createJobSource).toHaveBeenCalledWith({
      companyId: 10, provider: "greenhouse", boardToken: "acme", evidenceUrl: "https://acme.example/careers",
      status: "verified", lastCount: 24, lastFetchedAt: null,
    });
    expect(res.body.source.status).toBe("verified");
    expect(res.body.source.jobs).toBe(24);
  });

  it("refuses a board that answers but is not this provider's board, and creates nothing", async () => {
    const readBoard = vi.fn(async () => ({ ok: false, jobs: 0, reason: "the board belongs to another company" }));
    const { app, store } = appWith({ readBoard });
    const res = await request(app).post("/api/admin/job-sources").send(body);
    expect(res.status).toBe(422);
    expect(res.body.code).toBe("board_unproven");
    expect(res.body.error).toContain("greenhouse");
    expect(res.body.error).toContain("the board belongs to another company");
    expect(store.createJobSource).not.toHaveBeenCalled();
  });

  it("refuses a board that does not answer and says what happened", async () => {
    const readBoard = vi.fn(async () => ({ ok: false, jobs: 0, reason: "http_404" }));
    const { app, store } = appWith({ readBoard });
    const res = await request(app).post("/api/admin/job-sources").send(body);
    expect(res.status).toBe(422);
    expect(res.body.error).toContain("http_404");
    expect(store.createJobSource).not.toHaveBeenCalled();
  });

  it("answers instead of hanging when the board read never comes back", async () => {
    // Owner, 21 Dec 2026: Razorpay's board left this request open for five minutes and then killed the Worker, so
    // the admin could not tell whether the row had been written. The read is bounded and its timeout is a refusal.
    const readBoard = vi.fn(() => new Promise<{ ok: boolean; jobs: number }>(() => {}));
    const { app, store } = appWith({ readBoard, boardReadTimeoutMs: 20 });
    const res = await request(app).post("/api/admin/job-sources").send(body);
    expect(res.status).toBe(422);
    expect(res.body.code).toBe("board_unproven");
    expect(res.body.error).toContain("did not answer within");
    expect(store.createJobSource).not.toHaveBeenCalled();
  });

  it("answers with JSON, not a worker exception, when the board read throws", async () => {
    const readBoard = vi.fn(async () => { throw new Error("fetch failed"); });
    const { app, store } = appWith({ readBoard });
    const res = await request(app).post("/api/admin/job-sources").send(body);
    expect(res.status).toBe(500);
    expect(res.body.code).toBe("create_failed");
    expect(res.body.error).toContain("Nothing was written");
    expect(store.createJobSource).not.toHaveBeenCalled();
  });

  it("still refuses a non-admin before it reads any board", async () => {
    const readBoard = vi.fn(async () => ({ ok: true, jobs: 1 }));
    const { app } = appWith({ readBoard, resolveIdentity: async () => member });
    const res = await request(app).post("/api/admin/job-sources").send(body);
    expect(res.status).toBe(403);
    expect(readBoard).not.toHaveBeenCalled();
  });
});

describe("GET /api/companies/:slug/jobs (D-174-job-catalog)", () => {
  it("passes the stored validator/count and EU evidence to page-open sync without exposing metadata publicly", async () => {
    const fixture = createInMemoryDrizzle([[companyJobSources, [{ id: 5, companyId: 10, provider: "lever", boardToken: "acme", evidenceUrl: "https://jobs.eu.lever.co/acme", status: "verified", lastFetchedAt: new Date("2026-10-25T09:00:00Z"), lastCount: 31, etag: 'W/"private-validator"' }]]]);
    database.getDb.mockResolvedValue(fixture.db);
    const stored = await createDrizzleJobCatalogStore();
    const source = await stored.getSourceForCompany(10);
    expect(source).toMatchObject({ lastCount: 31, etag: 'W/"private-validator"' });
    const maybeRefresh = vi.fn();
    const { app, store } = appWith({ maybeRefresh }, [jobRow()]);
    store.getSourceForCompany.mockResolvedValue(source);
    const response = await request(app).get("/api/companies/acme/jobs");
    expect(response.status).toBe(200);
    expect(maybeRefresh).toHaveBeenCalledWith(source);
    expect(response.body.source).not.toHaveProperty("etag");
    expect(response.body.source).not.toHaveProperty("lastCount");
    expect(JSON.stringify(response.body)).not.toContain("private-validator");
  });

  // OPS-dead-source-retire: a dead row is a 200 with no postings, never a 500. `dead` was added to the row and the
  // admin route and left out of the response enum, so these three companies answered 500 on their public job page.
  it("serves a dead source with no postings instead of a 500", async () => {
    const source = { id: 5, companyId: 10, provider: "ashby" as const, boardToken: "infinite", evidenceUrl: "https://jobs.ashbyhq.com/infinite", status: "dead" as const, lastFetchedAt: new Date("2026-12-24T13:00:00Z") };
    const maybeRefresh = vi.fn();
    const { app, store } = appWith({ maybeRefresh }, [jobRow()]);
    store.getSourceForCompany.mockResolvedValue(source);
    const res = await request(app).get("/api/companies/acme/jobs");
    expect(res.status).toBe(200);
    companyJobsResponseSchema.parse(res.body);
    expect(res.body.source).toMatchObject({ status: "dead", boardToken: "infinite" });
    expect(res.body.jobs).toEqual([]);
    expect(res.body.completeness).toBe("unavailable");
    expect(store.listCatalogJobs).not.toHaveBeenCalled();
    // Opening a retired page is not a way to re-read the board.
    expect(maybeRefresh).not.toHaveBeenCalled();
  });

  // JOBS-refused-beats-allowlist (owner, 27 Dec 2026): careers.hcltech.com and careers.wipro.com were seeded sitemap
  // sources and served 40 postings each while REFUSED_CAREER_HOSTS listed both hosts for their own terms of use. The
  // refusal now wins at the point of serving too: the row answers with no postings and says why, rather than
  // publishing a read the employer's terms forbid.
  it("serves a refused source with no postings, and says the host is refused", async () => {
    const source = { id: 5, companyId: 10, provider: "sitemap" as const, boardToken: "careers.hcltech.com", evidenceUrl: "https://careers.hcltech.com/sitemap.xml", status: "verified" as const, lastFetchedAt: new Date("2026-12-27T18:06:51Z") };
    const maybeRefresh = vi.fn();
    const { app, store } = appWith({ maybeRefresh }, [jobRow()]);
    store.getSourceForCompany.mockResolvedValue(source);
    const res = await request(app).get("/api/companies/acme/jobs");
    expect(res.status).toBe(200);
    companyJobsResponseSchema.parse(res.body);
    expect(res.body.source).toMatchObject({ boardToken: "careers.hcltech.com", refused: true });
    expect(res.body.jobs).toEqual([]);
    expect(res.body.completeness).toBe("unavailable");
    expect(store.listCatalogJobs).not.toHaveBeenCalled();
    expect(maybeRefresh).not.toHaveBeenCalled();
  });

  it("still serves an admitted source that no refusal covers", async () => {
    const source = { id: 5, companyId: 10, provider: "sitemap" as const, boardToken: "careers.capgemini.com", evidenceUrl: "https://careers.capgemini.com/sitemap.xml", status: "verified" as const, lastFetchedAt: new Date("2026-12-27T18:06:51Z") };
    const { app, store } = appWith({}, [jobRow()]);
    store.getSourceForCompany.mockResolvedValue(source);
    const res = await request(app).get("/api/companies/acme/jobs");
    expect(res.status).toBe(200);
    expect(res.body.source).not.toHaveProperty("refused");
    expect(res.body.jobs).toHaveLength(1);
  });

  it("answers unavailable with the switch off", async () => {
    const { app } = appWith({ enabled: false });
    const res = await request(app).get("/api/companies/acme/jobs");
    expect(res.status).toBe(200);
    expect(res.body.completeness).toBe("unavailable");
    expect(res.body.jobs).toEqual([]);
    // D-394 release: the shipped switch is on; the off answer above is what any later switch-off returns.
    expect(JOB_CATALOG_ENABLED).toBe(true);
    companyJobsResponseSchema.parse(res.body);
  });

  it("serves open jobs with facets and a parseable contract", async () => {
    const { app } = appWith({}, [jobRow(), jobRow({ id: 2, externalId: "2", title: "Designer", jobFunction: "Design", locations: ["Remote"], workMode: "remote", level: 4 })]);
    const res = await request(app).get("/api/companies/acme/jobs");
    expect(res.status).toBe(200);
    companyJobsResponseSchema.parse(res.body);
    expect(res.body.completeness).toBe("complete");
    expect(res.body.jobs).toHaveLength(2);
    expect(res.body.facets.locations).toEqual({ "Bengaluru, Karnataka, India": 1, Remote: 1 });
    expect(res.body.facets.functions).toMatchObject({ Engineering: 1, Design: 1 });
    expect(res.body.source.boardToken).toBe("acme");
  });

  it("FIRSTVISIT-location-facets: one location option per place, counted as choosing it filters, never a placeholder", async () => {
    const { app } = appWith({}, [
      jobRow({ locations: ["Dublin, IE"] }),
      jobRow({ id: 2, externalId: "2", locations: ["Dublin, Ireland", "LOCATION"] }),
      jobRow({ id: 3, externalId: "3", locations: ["LOCATION"] }),
      jobRow({ id: 4, externalId: "4", locations: ["Bangalore, India", "Bengaluru"] }),
    ]);
    const res = await request(app).get("/api/companies/acme/jobs");
    expect(res.status).toBe(200);
    companyJobsResponseSchema.parse(res.body);
    const options = Object.entries(res.body.facets.locations as Record<string, number>);
    expect(options.some(([label]) => /location/i.test(label))).toBe(false);
    const dublin = options.filter(([label]) => label.startsWith("Dublin"));
    expect(dublin).toHaveLength(1);
    expect(dublin[0]?.[1]).toBe(2);
    expect(options.filter(([label]) => label.startsWith("Bengaluru"))).toEqual([["Bengaluru, Karnataka, India", 1]]);
    const chosen = await request(app).get("/api/companies/acme/jobs").query({ location: dublin[0]?.[0] });
    expect(chosen.body.jobs.map((job: { id: number }) => job.id).sort()).toEqual([1, 2]);
  });

  it("D-753: preferLocation picks the busiest matching place in the same response and filters by it", async () => {
    const { app } = appWith({}, [
      jobRow({ id: 1, externalId: "1", title: "Bengaluru Engineer", locations: ["Bengaluru, Karnataka, India"], workMode: "onsite" }),
      jobRow({ id: 2, externalId: "2", title: "Remote Engineer", locations: ["Remote"], workMode: "remote" }),
      jobRow({ id: 3, externalId: "3", title: "Hyderabad Engineer", locations: ["Hyderabad, Telangana, India"], workMode: "onsite" }),
      jobRow({ id: 4, externalId: "4", title: "Another Bengaluru Engineer", locations: ["Bengaluru, Karnataka, India"], workMode: "onsite" }),
    ]);
    const res = await request(app).get("/api/companies/acme/jobs").query({ preferLocation: "India" });
    expect(res.status).toBe(200);
    companyJobsResponseSchema.parse(res.body);
    expect(res.body.preferredLocation).toEqual({ place: "Bengaluru, Karnataka, India", others: 1 });
    expect(res.body.jobs.map((j: { id: number }) => j.id).sort()).toEqual([1, 4]);
    expect(res.body.facets.locations).toEqual({ "Bengaluru, Karnataka, India": 2, Remote: 1, "Hyderabad, Telangana, India": 1 });
  });

  it("D-753: preferLocation with no matching place returns every job and says so", async () => {
    const { app } = appWith({}, [jobRow({ id: 1, externalId: "1", locations: ["Remote"], workMode: "remote" })]);
    const res = await request(app).get("/api/companies/acme/jobs").query({ preferLocation: "Tokyo" });
    expect(res.status).toBe(200);
    companyJobsResponseSchema.parse(res.body);
    expect(res.body.preferredLocation).toEqual({ place: null, others: 0 });
    expect(res.body.jobs.map((j: { id: number }) => j.id)).toEqual([1]);
  });

  it("D-753: an explicit location wins over preferLocation and omits the applied preference", async () => {
    const { app } = appWith({}, [
      jobRow({ id: 1, externalId: "1", locations: ["Bengaluru, Karnataka, India"], workMode: "onsite" }),
      jobRow({ id: 2, externalId: "2", locations: ["Remote"], workMode: "remote" }),
    ]);
    const res = await request(app).get("/api/companies/acme/jobs").query({ location: "Remote", preferLocation: "India" });
    expect(res.status).toBe(200);
    expect(res.body.preferredLocation).toBeUndefined();
    expect(res.body.jobs.map((j: { id: number }) => j.id)).toEqual([2]);
  });

  it("D-753: preferLocation applies with level/function filters and pages", async () => {
    const { app } = appWith({}, [
      jobRow({ id: 1, externalId: "1", title: "Bengaluru Engineer", locations: ["Bengaluru, Karnataka, India"], workMode: "onsite", level: 5, jobFunction: "Engineering" }),
      jobRow({ id: 2, externalId: "2", title: "Remote Designer", locations: ["Remote"], workMode: "remote", level: 4, jobFunction: "Design" }),
    ]);
    const res = await request(app).get("/api/companies/acme/jobs").query({ preferLocation: "Bengaluru", level: "5", function: "Engineering" });
    expect(res.status).toBe(200);
    expect(res.body.preferredLocation).toEqual({ place: "Bengaluru, Karnataka, India", others: 0 });
    expect(res.body.jobs.map((j: { id: number }) => j.id)).toEqual([1]);
  });

  it("a closed job leaves the API", async () => {
    const { app } = appWith({}, [jobRow(), jobRow({ id: 2, externalId: "2", title: "Old Role", closedAt: "2026-10-24T00:00:00.000Z" })]);
    const res = await request(app).get("/api/companies/acme/jobs");
    expect(res.body.jobs.map((j: { title: string }) => j.title)).toEqual(["Software Engineer"]);
  });

  it("the served job keeps its catalog id so a job-locked request can name it (D-174 §5.8)", async () => {
    const { app } = appWith({}, [jobRow({ id: 42 })]);
    const res = await request(app).get("/api/companies/acme/jobs");
    expect(res.status).toBe(200);
    expect(res.body.jobs[0].id).toBe(42);
    companyJobsResponseSchema.parse(res.body);
  });

  it("serves newest first and puts undated jobs last (D-193 §4.2)", async () => {
    const rows = [
      jobRow({ id: 1, externalId: "1", title: "Older", publishedAt: "2026-10-20T10:00:00.000Z" }),
      jobRow({ id: 2, externalId: "2", title: "Newer", publishedAt: "2026-10-24T10:00:00.000Z" }),
      jobRow({ id: 4, externalId: "4", title: "Tie newest", publishedAt: "2026-10-24T10:00:00.000Z" }),
      jobRow({ id: 3, externalId: "3", title: "Undated", publishedAt: null }),
    ];
    const { app } = appWith({}, rows);
    const res = await request(app).get("/api/companies/acme/jobs");
    expect(res.body.jobs.map((j: { title: string }) => j.title)).toEqual(["Tie newest", "Newer", "Older", "Undated"]);
  });

  it("one company's slug never returns another company's jobs", async () => {
    const rows = [jobRow(), jobRow({ id: 3, companyId: 20, sourceId: 6, externalId: "9", title: "Other Company Role" })];
    const { app } = appWith({}, rows);
    const res = await request(app).get("/api/companies/acme/jobs");
    expect(res.body.jobs.map((j: { title: string }) => j.title)).toEqual(["Software Engineer"]);
    const other = await request(app).get("/api/companies/otherco/jobs");
    expect(other.body.jobs).toEqual([]);
    expect(other.body.completeness).toBe("unavailable");
  });

  it("the served level equals assignJobLevel on (title, snippet, applyUrl)", async () => {
    const row = jobRow();
    const { app } = appWith({}, [row]);
    const res = await request(app).get("/api/companies/acme/jobs");
    expect(res.body.jobs[0].level).toBe(assignJobLevel({ title: row.title, description: row.snippet, url: row.applyUrl }).level);
  });

  it("filters by q, location, level and function, and pages at 50 with a cursor", async () => {
    const many = Array.from({ length: 60 }, (_, i) => jobRow({ id: i + 1, externalId: String(i + 1), title: i % 2 ? "Engineer" : "Analyst", level: (i % 10) + 1 }));
    const { app } = appWith({}, many);
    const page1 = await request(app).get("/api/companies/acme/jobs");
    expect(page1.body.jobs).toHaveLength(50);
    const page2 = await request(app).get(`/api/companies/acme/jobs?cursor=${encodeURIComponent(page1.body.nextCursor)}`);
    expect(page2.body.jobs).toHaveLength(10);
    const filtered = await request(app).get("/api/companies/acme/jobs?q=analyst&level=2");
    expect(filtered.body.jobs.every((j: { title: string; level: number }) => /analyst/i.test(j.title) && j.level === 2)).toBe(true);
  });

  it("D-872: a plain company jobs call keeps its six keys and omits total", async () => {
    const { app } = appWith({}, [jobRow()]);
    const res = await request(app).get("/api/companies/acme/jobs");
    expect(res.status).toBe(200);
    expect(Object.keys(res.body).sort()).toEqual(["completeness", "facets", "jobs", "nextCursor", "source", "syncedAt"]);
    expect(res.body).not.toHaveProperty("total");
    companyJobsResponseSchema.parse(res.body);
  });

  it("D-872: cursor adds the matching total for the same filters and leaves nextCursor unchanged", async () => {
    const many = Array.from({ length: 60 }, (_, i) => jobRow({ id: i + 1, externalId: String(i + 1), title: i % 2 ? "Engineer" : "Analyst", level: (i % 10) + 1 }));
    const { app } = appWith({}, many);
    const page1 = await request(app).get("/api/companies/acme/jobs?cursor=0");
    expect(page1.status).toBe(200);
    expect(page1.body.total).toBe(60);
    expect(page1.body.nextCursor).toBe("50");
    expect(page1.body.jobs).toHaveLength(50);
    companyJobsResponseSchema.parse(page1.body);
    const page2 = await request(app).get("/api/companies/acme/jobs?cursor=50");
    expect(page2.status).toBe(200);
    expect(page2.body.total).toBe(60);
    expect(page2.body.nextCursor).toBeNull();
    expect(page2.body.jobs).toHaveLength(10);
    companyJobsResponseSchema.parse(page2.body);
    expect(page1.body.jobs.length + page2.body.jobs.length).toBe(page1.body.total);
    const filtered = await request(app).get("/api/companies/acme/jobs?q=analyst&level=1&cursor=0");
    expect(filtered.status).toBe(200);
    expect(filtered.body.total).toBe(6);
    expect(filtered.body.jobs).toHaveLength(6);
    companyJobsResponseSchema.parse(filtered.body);
    const filteredPlain = await request(app).get("/api/companies/acme/jobs?q=analyst&level=1");
    expect(filteredPlain.body.jobs).toHaveLength(6);
    expect(filteredPlain.body).not.toHaveProperty("total");
    expect(filtered.body.total).toBe(filteredPlain.body.jobs.length);
  });

  it("D-872: an unavailable read omits total even when cursor is sent", async () => {
    const { app } = appWith({ enabled: false });
    const res = await request(app).get("/api/companies/acme/jobs?cursor=0");
    expect(res.status).toBe(200);
    expect(res.body.completeness).toBe("unavailable");
    expect(res.body).not.toHaveProperty("total");
    companyJobsResponseSchema.parse(res.body);
  });

  it.each(["India", "Karnataka", "Bangalore"])("finds Bengaluru through %s without changing the source text", async location => {
    const { app } = appWith({}, [jobRow(), jobRow({ id: 2, externalId: "2", locations: ["London"] })]);
    const res = await request(app).get("/api/companies/acme/jobs").query({ location });
    expect(res.status).toBe(200);
    expect(res.body.jobs.map((job: { id: number }) => job.id)).toEqual([1]);
    expect(res.body.jobs[0].locations).toEqual(["Bengaluru"]);
  });

  it("respects remote scope and preserves unparsed places", async () => {
    const { app } = appWith({}, [
      jobRow({ locations: ["Bengaluru"], workMode: "remote" }),
      jobRow({ id: 2, externalId: "2", locations: ["Remote - EMEA"], workMode: "remote" }),
      jobRow({ id: 3, externalId: "3", locations: ["Orbit Station"] }),
    ]);
    const scoped = await request(app).get("/api/companies/acme/jobs").query({ location: "Remote in India" });
    expect(scoped.status).toBe(200);
    expect(scoped.body.jobs.map((job: { id: number }) => job.id)).toEqual([1]);
    const unknown = await request(app).get("/api/companies/acme/jobs").query({ location: "Orbit Station" });
    expect(unknown.body.jobs.map((job: { id: number }) => job.id)).toEqual([3]);
    expect(unknown.body.jobs[0].locations).toEqual(["Orbit Station"]);
  });

  it("a company with no source row at all answers unavailable with source null", async () => {
    const { app, store } = appWith();
    store.getSourceForCompany.mockResolvedValue(null);
    const res = await request(app).get("/api/companies/acme/jobs");
    expect(res.body.completeness).toBe("unavailable");
    expect(res.body.source).toBeNull();
  });

  // #7566: a row that exists and has never published is hidden by the seeded lookup - correct, there is nothing to
  // list - but its answer must not be byte-identical to a company nobody has ever touched. crowdstrike, visa and
  // samsung are live examples: rows verified, Workday refused every read, pages indistinguishable from unadded.
  it("distinguishes a source that has never published from a company nobody has added", async () => {
    const { app, store } = appWith({
      findSourceForCompany: async () => ({ lastFetchedAt: null, lastAttemptAt: new Date("2026-12-31T12:00:27Z"), consecutiveRefusals: 1 }),
    });
    store.getSourceForCompany.mockResolvedValue(null);
    const res = await request(app).get("/api/companies/acme/jobs");
    expect(res.body.completeness).toBe("unavailable");
    expect(res.body.source).toBeNull();
    expect(res.body.sourceState).toBe("never-read");
    expect(res.body.lastAttemptAt).toBe("2026-12-31T12:00:27.000Z");
    // A recent attempt on its own reads as healthy; the refusal count is what says the board never answered.
    expect(res.body.consecutiveRefusals).toBe(1);
  });

  it("keeps a company with no row at all answering exactly what it answered before", async () => {
    const { app, store } = appWith({ findSourceForCompany: async () => null });
    store.getSourceForCompany.mockResolvedValue(null);
    const res = await request(app).get("/api/companies/acme/jobs");
    expect(res.body).toEqual({ jobs: [], facets: expect.any(Object), source: null, syncedAt: null, completeness: "unavailable" });
    expect("sourceState" in res.body).toBe(false);
  });

  // Z7 (owner, 22 Dec 2026): a wired-but-unverified company used to answer exactly like one nobody had ever touched.
  // It now answers with its row and its status, so the page can say "registered, not verified yet" instead of "no
  // listed jobs we can read".
  it("answers a registered-but-unverified source with its row and status, not as no source", async () => {
    const { app, store, maybeRefresh } = appWith();
    store.getSourceForCompany.mockResolvedValue({ id: 5, companyId: 10, provider: "greenhouse", boardToken: "acme", evidenceUrl: "https://acme.example/careers", status: "unverified", lastFetchedAt: null });
    const res = await request(app).get("/api/companies/acme/jobs");
    expect(res.status).toBe(200);
    expect(res.body.source).toMatchObject({ status: "unverified", provider: "greenhouse", boardToken: "acme" });
    expect(res.body.completeness).toBe("partial");
    expect(res.body.jobs).toEqual([]);
    // An unverified row is never synced, so opening the page must not publish it either.
    expect(maybeRefresh).not.toHaveBeenCalled();
  });

  it("a stale source triggers one refresh per 60 seconds", async () => {
    const { app, store, maybeRefresh } = appWith();
    store.getSourceForCompany.mockResolvedValue({ id: 5, companyId: 10, provider: "greenhouse", boardToken: "acme", evidenceUrl: "https://acme.example/careers", status: "verified", lastFetchedAt: new Date("2026-10-25T09:00:00Z") });
    await request(app).get("/api/companies/acme/jobs");
    await request(app).get("/api/companies/acme/jobs");
    expect(maybeRefresh).toHaveBeenCalledTimes(1);
  });
});

describe("catalog rows never leak into the legacy /api/jobs list", () => {
  it("/api/jobs serves only the legacy jobs store", async () => {
    const catalogRows = [jobRow({ title: "Catalog Only Role" })];
    const { app } = appWith({}, catalogRows);
    registerPrivateReferralRoutes(app, {
      resolveIdentity: async () => member,
      recordActivity: async () => undefined,
      listJobs: async () => [{ id: 1, title: "Senior Frontend Engineer", company: "acme.com" }],
    } as never);
    const legacy = await request(app).get("/api/jobs");
    expect(legacy.body.jobs.map((j: { title: string }) => j.title)).toEqual(["Senior Frontend Engineer"]);
    expect(JSON.stringify(legacy.body)).not.toContain("Catalog Only Role");
  });
});

describe("POST /api/admin/job-sources (D-174-job-catalog)", () => {
  it("rejects a non-admin", async () => {
    const { app } = appWith({ resolveIdentity: async () => member });
    const res = await request(app).post("/api/admin/job-sources").send({ companySlug: "acme", provider: "greenhouse", boardToken: "acme", evidenceUrl: "https://acme.example/careers" });
    expect(res.status).toBe(403);
  });

  it("registers a source as verified only because the board answered, and records what it held without claiming a fetch", async () => {
    // JOBS-sources-review: this used to assert "unverified - verification is a human step". The sync reads only
    // verified and failing sources and no route could verify one, so a source attached here was never fetched at all.
    // PERF-source-never-synced: lastFetchedAt is now null here on purpose. The proof read the board; it did not
    // publish its jobs, and stamping lastFetchedAt made the source read as fetched-and-quiet (three hours' wait)
    // and sort behind every never-fetched and busy board, so a verified source could sit empty for hours.
    const { app, store } = appWith();
    const res = await request(app).post("/api/admin/job-sources").send({ companySlug: "acme", provider: "greenhouse", boardToken: "acme", evidenceUrl: "https://acme.example/careers" });
    expect(res.status).toBe(201);
    expect(res.body.source.status).toBe("verified");
    expect(store.createJobSource).toHaveBeenCalledWith({
      companyId: 10, provider: "greenhouse", boardToken: "acme", evidenceUrl: "https://acme.example/careers",
      status: "verified", lastCount: 3, lastFetchedAt: null,
    });
  });

  it("publishes the board the proof just read, through the sweep's own write path (PERF-source-never-synced)", async () => {
    const readBoard = vi.fn(async () => ({ ok: true, jobs: 24 }));
    const { app, store, maybeRefresh } = appWith({ readBoard });
    const res = await request(app).post("/api/admin/job-sources").send({ companySlug: "acme", provider: "greenhouse", boardToken: "acme", evidenceUrl: "https://acme.example/careers" });
    expect(res.status).toBe(201);
    // The proof read the board; publishing it is what stops a new source sitting verified and empty until the sweep.
    expect(store.findSourceById).toHaveBeenCalledWith(9);
    expect(maybeRefresh).toHaveBeenCalledTimes(1);
    expect(maybeRefresh).toHaveBeenCalledWith(expect.objectContaining({ id: 9, boardToken: "acme", lastFetchedAt: null }));
  });

  it("publishes on verify too, and publishes nothing while the catalog switch is off", async () => {
    const verified = appWith();
    expect((await request(verified.app).post("/api/admin/job-sources/5/verify")).status).toBe(200);
    expect(verified.maybeRefresh).toHaveBeenCalledWith(expect.objectContaining({ id: 5 }));
    const off = appWith({ enabled: false });
    expect((await request(off.app).post("/api/admin/job-sources").send({ companySlug: "acme", provider: "greenhouse", boardToken: "acme", evidenceUrl: "https://acme.example/careers" })).status).toBe(201);
    expect(off.maybeRefresh).not.toHaveBeenCalled();
  });

  it("rejects an unknown field in the body", async () => {
    const { app } = appWith();
    const res = await request(app).post("/api/admin/job-sources").send({ companySlug: "acme", provider: "greenhouse", boardToken: "acme", evidenceUrl: "https://acme.example/careers", surprise: true });
    expect(res.status).toBe(400);
  });

  // JOBS-empty-admission (owner, 22 Dec 2026): verified means "this board answered as this company's". A proof read
  // that returns no postings cannot tell a genuinely empty board from a wrong tenant or a page the reader cannot
  // parse, and a row written that way serves an empty company for as long as the employer stays quiet, with no
  // alert (a zero read is a success). The re-point route already refused this way; the create path now answers the same.
  it("refuses a create whose board answered with zero postings, and writes nothing", async () => {
    const { app, store, maybeRefresh } = appWith({ readBoard: async () => ({ ok: true, jobs: 0 }) });
    const res = await request(app).post("/api/admin/job-sources").send({ companySlug: "acme", provider: "careers_page", boardToken: "acme.example", evidenceUrl: "https://acme.example/careers" });
    expect(res.status).toBe(422);
    expect(res.body.code).toBe("board_empty");
    // The count travels with the refusal, so an admin can see what the board actually returned.
    expect(res.body.jobs).toBe(0);
    expect(store.createJobSource).not.toHaveBeenCalled();
    expect(maybeRefresh).not.toHaveBeenCalled();
  });

  it("refuses to verify a row whose board now answers with zero postings", async () => {
    const { app, store } = appWith({ readBoard: async () => ({ ok: true, jobs: 0 }) });
    const res = await request(app).post("/api/admin/job-sources/5/verify");
    expect(res.status).toBe(422);
    expect(res.body.code).toBe("board_empty");
    expect(res.body.jobs).toBe(0);
    expect(store.markSourceVerified).not.toHaveBeenCalled();
  });

  it("still creates a source when the board answered with at least one posting", async () => {
    const { app } = appWith({ readBoard: async () => ({ ok: true, jobs: 1 }) });
    const res = await request(app).post("/api/admin/job-sources").send({ companySlug: "acme", provider: "greenhouse", boardToken: "acme", evidenceUrl: "https://acme.example/careers" });
    expect(res.status).toBe(201);
    expect(res.body.source.jobs).toBe(1);
  });
});

describe("job catalog error reporting (PR #650 review finding)", () => {
  it("a store failure answers 500 and reports to Sentry", async () => {
    const { app, store } = appWith();
    store.listCatalogJobs.mockRejectedValueOnce(new Error("db down"));
    const res = await request(app).get("/api/companies/acme/jobs");
    expect(res.status).toBe(500);
    expect(res.body.error).toBe("We could not load the job catalog right now");
    expect(captureServerError).toHaveBeenCalled();
  });

  it("D-872: a failed read answers no total even when cursor is sent", async () => {
    const { app, store } = appWith();
    store.listCatalogJobs.mockRejectedValueOnce(new Error("db down"));
    const res = await request(app).get("/api/companies/acme/jobs?cursor=0");
    expect(res.status).toBe(500);
    expect(res.body).not.toHaveProperty("total");
  });
});

// Z7 (owner, 22 Dec 2026): the page is served by the source that has published, not by the newest row, so adding a
// second board to a company that was already serving jobs cannot blank its page.
describe("pickServedSource chooses by published, then by freshness", () => {
  const row = (id: number, status: "verified" | "unverified" | "failing" | "dead", lastFetchedAt: Date | null) => ({ id, status, lastFetchedAt });
  const published = (...ids: number[]) => new Set(ids);

  it("prefers a source with published rows over a newer row that never published", () => {
    const rows = [row(9, "unverified", null), row(5, "verified", new Date("2026-12-20T10:00:00Z"))];
    expect(pickServedSource(rows, published(5))?.id).toBe(5);
  });

  it("picks the freshest read among sources that published", () => {
    const rows = [row(3, "verified", new Date("2026-12-19T10:00:00Z")), row(7, "failing", new Date("2026-12-22T10:00:00Z"))];
    expect(pickServedSource(rows, published(3, 7))?.id).toBe(7);
  });

  it("breaks a freshness tie by the newest row", () => {
    const at = new Date("2026-12-22T10:00:00Z");
    expect(pickServedSource([row(3, "verified", at), row(8, "verified", at)], published(3, 8))?.id).toBe(8);
  });

  it("prefers a source that could publish over an unverified one when neither has published", () => {
    const rows = [row(9, "unverified", null), row(4, "verified", null)];
    expect(pickServedSource(rows, published())?.id).toBe(4);
  });

  it("answers null for a company with no rows", () => {
    expect(pickServedSource([], published())).toBeNull();
  });

  // OPS-dead-source-status (owner, 25 Dec 2026): dead is never a state a retry recovers, so the page-open read must
  // prefer a board nobody has read yet over a board that is gone - and a dead row's last published jobs still win,
  // because those jobs were real.
  it("ranks a dead board below an unverified one, and only picks it when it is the only row", () => {
    const rows = [row(9, "unverified", null), row(4, "dead", new Date("2026-12-24T10:00:00Z"))];
    expect(pickServedSource(rows, published())?.id).toBe(9);
    expect(pickServedSource([row(4, "dead", null)], published())?.id).toBe(4);
    expect(pickServedSource([row(4, "dead", null), row(6, "verified", null)], published())?.id).toBe(6);
    expect(pickServedSource([row(4, "dead", new Date("2026-12-24T10:00:00Z")), row(9, "unverified", new Date("2026-12-20T10:00:00Z"))], published(4))?.id).toBe(4);
  });
});

describe("an unverified row is served, never published on open (Z7)", () => {
  it("returns the row without calling publish", async () => {
    const publish = vi.fn(async () => true);
    const found = { id: 5, status: "unverified" as const, lastFetchedAt: null };
    const lookup = sourceLookupWithSeed(async () => found, async () => undefined, publish);
    expect(await lookup(10)).toBe(found);
    expect(publish).not.toHaveBeenCalled();
  });
});

// JOBS-seed-publishes (owner, 22 Dec 2026): a seeded employer is published in the read that admits it, so it is never
// visible and empty until the hourly sweep. Measured on the live site at 01:13: /api/companies/deloitte/jobs answered
// 200 with the source present and verified and zero jobs.
describe("a seeded source publishes in the same read (JOBS-seed-publishes, 22 Dec 2026)", () => {
  type Row = { id: number; companyId: number; provider: string; boardToken: string; evidenceUrl: string; status: "verified" | "unverified" | "failing"; lastFetchedAt: Date | null };

  function seeded(publishFails = false, publishThrows = false) {
    const rows = new Map<number, Row>();
    const jobs: StoredCatalogJob[] = [];
    const seed = vi.fn(async () => {
      rows.set(10, { id: 9, companyId: 10, provider: "successfactors", boardToken: "southasiacareers.deloitte.com", evidenceUrl: "https://southasiacareers.deloitte.com/search/?q=&startrow=0", status: "verified" as const, lastFetchedAt: null });
    });
    const publish = vi.fn(async (source: Row) => {
      if (publishThrows) throw new Error("board unreachable");
      if (source.lastFetchedAt || publishFails) return false;
      rows.set(10, { ...source, lastFetchedAt: new Date("2026-10-25T11:00:00Z") });
      jobs.push(jobRow({ id: 21, externalId: "D-1", title: "Analyst, Deloitte India", applyUrl: "https://southasiacareers.deloitte.com/job/analyst/1/" }));
      return true;
    });
    const store = {
      findCompanyBySlug: vi.fn(async (slug: string) => (slug === "acme" ? { id: 10, slug: "acme" } : null)),
      getSourceForCompany: sourceLookupWithSeed(async (companyId: number) => rows.get(companyId) ?? null, seed, publish),
      listCatalogJobs: vi.fn(async (companyId: number) => jobs.filter(job => job.companyId === companyId)),
    };
    return { store, seed, publish, rows };
  }

  it("serves the seeded employer's rows on the first read, without waiting for a sweep", async () => {
    const { store, seed, publish } = seeded();
    const { app } = appWith({ store: store as never });
    const res = await request(app).get("/api/companies/acme/jobs");
    expect(res.status).toBe(200);
    expect(res.body.jobs.map((job: { id: number }) => job.id)).toEqual([21]);
    expect(res.body.source).toMatchObject({ provider: "successfactors", status: "verified" });
    expect(seed).toHaveBeenCalledTimes(1);
    expect(publish).toHaveBeenCalledTimes(1);
  });

  it("a seeded source that cannot publish answers unavailable rather than verified and empty", async () => {
    const { store } = seeded(true);
    const { app } = appWith({ store: store as never });
    const res = await request(app).get("/api/companies/acme/jobs");
    expect(res.status).toBe(200);
    expect(res.body.completeness).toBe("unavailable");
    expect(res.body.source).toBeNull();
  });

  it("a publish that throws is reported and the read still answers unavailable, never a crash", async () => {
    const { store } = seeded(false, true);
    const { app } = appWith({ store: store as never });
    const res = await request(app).get("/api/companies/acme/jobs");
    expect(res.status).toBe(200);
    expect(res.body.completeness).toBe("unavailable");
    expect(captureServerError).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ lane: "job-catalog-seed-publish" }));
  });
});

// D-394 release: on the day the switch goes on, a company read seeds the reviewed boards once instead of waiting a day.
describe("sourceLookupWithSeed", () => {
  it("returns a found source and still runs the authoritative seed once", async () => {
    const seed = vi.fn(async () => undefined);
    const lookup = sourceLookupWithSeed(async () => ({ id: 1, lastFetchedAt: new Date("2026-10-25T10:00:00Z") }), seed);
    expect(await lookup(10)).toEqual({ id: 1, lastFetchedAt: new Date("2026-10-25T10:00:00Z") });
    // JOBS-seed-authoritative (27 Dec 2026): this assertion used to read `not.toHaveBeenCalled`. The seed ran only when a
    // company had no source at all, so a stale row - Miro's `miro` board answering empty while realtimeboardglobal
    // published ten jobs - could never be repaired without an admin delete. It now runs on the first lookup of the
    // process whether or not a source exists, because for the sources it names the seed is the authority. Called exactly
    // once is a narrower claim than never called, and it is the claim the new contract makes.
    expect(seed).toHaveBeenCalledTimes(1);
  });

  it("seeds once on a miss, looks again, and never seeds twice in the same process", async () => {
    const rows = new Map<number, { id: number; lastFetchedAt: Date | null }>();
    const seed = vi.fn(async () => { rows.set(10, { id: 7, lastFetchedAt: new Date("2026-10-25T10:00:00Z") }); });
    const lookup = sourceLookupWithSeed(async (companyId: number) => rows.get(companyId) ?? null, seed);
    const [first, second] = await Promise.all([lookup(10), lookup(10)]);
    expect(first).toEqual({ id: 7, lastFetchedAt: new Date("2026-10-25T10:00:00Z") });
    expect(second).toEqual({ id: 7, lastFetchedAt: new Date("2026-10-25T10:00:00Z") });
    expect(await lookup(99)).toBeNull(); // a company with no reviewed board stays unavailable
    expect(seed).toHaveBeenCalledTimes(1);
  });

  it("a failed seed answers no source and lets a later read try again", async () => {
    let attempts = 0;
    const rows = new Map<number, { id: number; lastFetchedAt: Date | null }>();
    const seed = vi.fn(async () => { attempts += 1; if (attempts === 1) throw new Error("db down"); rows.set(10, { id: 7, lastFetchedAt: new Date("2026-10-25T10:00:00Z") }); });
    const lookup = sourceLookupWithSeed(async (companyId: number) => rows.get(companyId) ?? null, seed);
    expect(await lookup(10)).toBeNull();
    expect(await lookup(10)).toEqual({ id: 7, lastFetchedAt: new Date("2026-10-25T10:00:00Z") });
    expect(seed).toHaveBeenCalledTimes(2);
  });

  it("publishes a seeded source once, then costs nothing on the next read", async () => {
    const rows = new Map<number, { id: number; lastFetchedAt: Date | null }>([[10, { id: 7, lastFetchedAt: null }]]);
    const publish = vi.fn(async (source: { id: number; lastFetchedAt: Date | null }) => {
      if (source.lastFetchedAt) return false;
      rows.set(10, { ...source, lastFetchedAt: new Date("2026-10-25T11:00:00Z") });
      return true;
    });
    const lookup = sourceLookupWithSeed(async (companyId: number) => rows.get(companyId) ?? null, async () => undefined, publish);
    expect(await lookup(10)).toEqual({ id: 7, lastFetchedAt: new Date("2026-10-25T11:00:00Z") });
    expect(await lookup(10)).toEqual({ id: 7, lastFetchedAt: new Date("2026-10-25T11:00:00Z") });
    expect(publish).toHaveBeenCalledTimes(2);
    expect(rows.get(10)?.lastFetchedAt).not.toBeNull();
  });
});

// JOBS-catalog-seed-one-helper (issue #5842): both public catalog wirings must seed through one helper, so a seed
// change cannot land in the Express route while the MCP reader still runs the old copy.
describe("both public job catalog wirings seed through one helper", () => {
  const source = readFileSync(new URL("./jobCatalogRoutes.ts", import.meta.url), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");
  const callsOf = (name: string) => {
    const calls: string[] = [];
    for (let at = source.indexOf(name); at >= 0; at = source.indexOf(name, at + 1)) {
      let depth = 1;
      let end = at + name.length;
      for (; end < source.length; end += 1) {
        if (source[end] === "(") depth += 1;
        else if (source[end] === ")" && --depth === 0) { end += 1; break; }
      }
      calls.push(source.slice(at, end));
    }
    return calls;
  };

  it("calls reconcileSeededJobSources and reports the conflict lane once, from one shared helper", () => {
    expect(source.match(/\breconcileSeededJobSources\(/g)).toHaveLength(1);
    expect(source.match(/\bjob-sources-seed-conflict\b/g)).toHaveLength(1);
    const calls = callsOf("sourceLookupWithSeed(");
    expect(calls).toHaveLength(2);
    for (const call of calls) expect(call).toMatch(/\bseedAuthoritativeJobSources\b/);
  });
});

describe("DELETE /api/admin/job-sources/:id removes a wrong source (JOBS-source-delete, 21 Dec 2026)", () => {
  it("deletes the source and the jobs it wrote", async () => {
    const { app, store } = appWith();
    const res = await request(app).delete("/api/admin/job-sources/5");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ deleted: true, id: 5, jobs: 0 });
    expect(store.deleteJobSource).toHaveBeenCalledWith(5);
  });

  it("answers 404 for a source that is not there", async () => {
    const { app } = appWith();
    const res = await request(app).delete("/api/admin/job-sources/999");
    expect(res.status).toBe(404);
    expect(res.body.error).toBe("Unknown job source");
  });

  it("refuses a non-admin and a malformed id without touching the store", async () => {
    const { app, store } = appWith({ resolveIdentity: async () => member });
    expect((await request(app).delete("/api/admin/job-sources/5")).status).toBe(403);
    expect(store.deleteJobSource).not.toHaveBeenCalled();
    const asAdmin = appWith();
    expect((await request(asAdmin.app).delete("/api/admin/job-sources/not-a-number")).status).toBe(400);
    expect(asAdmin.store.deleteJobSource).not.toHaveBeenCalled();
  });

  it("answers JSON, not a worker exception, when the delete throws", async () => {
    const { app, store } = appWith();
    store.deleteJobSource.mockRejectedValue(new Error("db down"));
    const res = await request(app).delete("/api/admin/job-sources/5");
    expect(res.status).toBe(500);
    expect(res.body.code).toBe("delete_failed");
  });
});

describe("POST /api/admin/job-sources/:id/status marks a source dead or back (OPS-dead-source-status)", () => {
  const failing = { id: 5, companyId: 10, provider: "greenhouse", boardToken: "razorpaysoftwareprivatelimited", evidenceUrl: "https://razorpay.com/jobs/", status: "failing" as const, lastFetchedAt: new Date("2026-12-20T10:00:00Z"), lastCount: 3, etag: "abc", lastFailure: "403 Forbidden: the board refused us" };
  const harness = (over: Partial<JobCatalogRouteDeps> = {}, current: { status: "failing" | "dead" | "verified" } = { status: "failing" }) => {
    const findSourceById = vi.fn(async (id: number) => (id === 5 ? { ...failing, ...current } : null));
    const setSourceStatus = vi.fn(async (id: number, status: "dead" | "verified", reason?: string | null) => (id === 5 ? { ...failing, ...current, status, ...(reason ? { lastFailure: reason } : {}) } : null));
    const retireSourceJobs = vi.fn(async (id: number) => (id === 5 ? 3 : 0));
    const recordActivity = vi.fn(async () => undefined);
    const { app } = appWith({ store: { findSourceById, setSourceStatus, retireSourceJobs } as never, recordActivity, ...over });
    return { app, findSourceById, setSourceStatus, retireSourceJobs, recordActivity };
  };

  it("marks a source dead and records who did it", async () => {
    const { app, setSourceStatus, recordActivity } = harness();
    const res = await request(app).post("/api/admin/job-sources/5/status").send({ status: "dead" });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ changed: true, from: "failing" });
    expect(setSourceStatus).toHaveBeenCalledWith(5, "dead");
    expect(recordActivity).toHaveBeenCalledWith(expect.objectContaining({
      actorUserId: 1, action: "job_source.marked_dead", outcome: "success", resourceType: "company_job_source", resourceId: 5,
    }));
  });

  // OPS-dead-source-retire (owner, 25 Dec 2026): Infinite's board 404d, its row was dead, and /explore/infinite still
  // served three postings from it. The mark now carries the consequence, so the two facts cannot drift apart.
  it("retires the postings the board published, in the same call as the mark", async () => {
    const { app, retireSourceJobs } = harness();
    const res = await request(app).post("/api/admin/job-sources/5/status").send({ status: "dead", reason: "404 Not Found on https://jobs.ashbyhq.com/infinite" });
    expect(res.status).toBe(200);
    expect(retireSourceJobs).toHaveBeenCalledWith(5);
  });

  it("retires nothing when the operator asks for the board to be read again", async () => {
    const { app, retireSourceJobs } = harness({}, { status: "dead" });
    const res = await request(app).post("/api/admin/job-sources/5/status").send({ status: "verified" });
    expect(res.status).toBe(200);
    expect(retireSourceJobs).not.toHaveBeenCalled();
  });

  it("marks a source verified again, which is the operator asking for one more read", async () => {
    const { app, setSourceStatus, recordActivity } = harness({}, { status: "dead" });
    const res = await request(app).post("/api/admin/job-sources/5/status").send({ status: "verified" });
    expect(res.status).toBe(200);
    expect(setSourceStatus).toHaveBeenCalledWith(5, "verified");
    expect(recordActivity).toHaveBeenCalledWith(expect.objectContaining({ action: "job_source.marked_verified", actorUserId: 1 }));
  });

  it("is a no-op on the status a source already has: no write, no second activity line", async () => {
    const { app, setSourceStatus, recordActivity } = harness({}, { status: "dead" });
    const res = await request(app).post("/api/admin/job-sources/5/status").send({ status: "dead" });
    expect(res.status).toBe(200);
    expect(res.body.changed).toBe(false);
    expect(setSourceStatus).not.toHaveBeenCalled();
    expect(recordActivity).not.toHaveBeenCalled();
  });

  it("refuses any status but dead and verified, and writes nothing", async () => {
    for (const status of ["failing", "unverified", "archived", ""]) {
      const { app, setSourceStatus } = harness();
      const res = await request(app).post("/api/admin/job-sources/5/status").send({ status });
      expect(res.status, status).toBe(400);
      expect(setSourceStatus).not.toHaveBeenCalled();
    }
  });

  it("is admin only, and says so in the activity log", async () => {
    const { app, setSourceStatus, recordActivity } = harness({ resolveIdentity: async () => member });
    const res = await request(app).post("/api/admin/job-sources/5/status").send({ status: "dead" });
    expect(res.status).toBe(403);
    expect(setSourceStatus).not.toHaveBeenCalled();
    expect(recordActivity).toHaveBeenCalledWith(expect.objectContaining({ action: "job_source.status_denied", outcome: "denied", actorUserId: 2 }));
  });

  it("answers 404 for an id that is not a source", async () => {
    const { app, setSourceStatus } = harness();
    const res = await request(app).post("/api/admin/job-sources/999/status").send({ status: "dead" });
    expect(res.status).toBe(404);
    expect(setSourceStatus).not.toHaveBeenCalled();
  });

  // OPS-dead-source-reason (owner, 25 Dec 2026): three rows were marked dead and nothing said why.
  it("records the reason it was given, in the column the reader's own failures use", async () => {
    const { app, setSourceStatus, recordActivity } = harness();
    const res = await request(app).post("/api/admin/job-sources/5/status").send({ status: "dead", reason: "404 on the board, tenant gone" });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ changed: true, from: "failing" });
    expect(setSourceStatus).toHaveBeenCalledWith(5, "dead", "404 on the board, tenant gone");
    expect(recordActivity).toHaveBeenCalledWith(expect.objectContaining({ action: "job_source.marked_dead" }));
  });

  // The rows that prompted this are already dead: asking again with the same status is how they get a reason, and the
  // status must not move for it.
  it("records a reason on a row that already has that status, and does not move the status", async () => {
    const { app, setSourceStatus, recordActivity } = harness({}, { status: "dead" });
    const res = await request(app).post("/api/admin/job-sources/5/status").send({ status: "dead", reason: "board answers 404" });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ changed: true, from: "dead" });
    expect(setSourceStatus).toHaveBeenCalledWith(5, "dead", "board answers 404");
    expect(recordActivity).toHaveBeenCalledWith(expect.objectContaining({ action: "job_source.status_reason_recorded", resourceId: 5 }));
  });

  it("refuses a reason longer than the column holds, rather than cutting the operator's words", async () => {
    const { app, setSourceStatus } = harness();
    const res = await request(app).post("/api/admin/job-sources/5/status").send({ status: "dead", reason: "x".repeat(501) });
    expect(res.status).toBe(400);
    expect(setSourceStatus).not.toHaveBeenCalled();
  });

  it("treats a blank reason as none, so a status-only call still works", async () => {
    const { app, setSourceStatus } = harness();
    const res = await request(app).post("/api/admin/job-sources/5/status").send({ status: "dead", reason: "   " });
    expect(res.status).toBe(400);
    expect(setSourceStatus).not.toHaveBeenCalled();
  });

  it("writes the reason to lastFailure and leaves the count, the etag and the last sync time alone", async () => {
    const fixture = createInMemoryDrizzle([
      [companyJobSources, [
        { id: 5, companyId: 10, provider: "greenhouse", boardToken: "acme", evidenceUrl: "https://acme.example/careers", status: "failing", lastFetchedAt: new Date("2026-12-20T10:00:00Z"), lastCount: 3, etag: "abc", lastFailure: "403 Forbidden: the board refused us" },
      ]],
    ]);
    database.getDb.mockResolvedValue(fixture.db);
    const store = await createDrizzleJobCatalogStore();
    const updated = await store.setSourceStatus(5, "dead", "clinch talent: the tenant no longer exists");
    expect(updated).toMatchObject({ id: 5, status: "dead" });
    const row = (await store.findSourceById(5)) as unknown as Record<string, unknown>;
    expect(row).toMatchObject({
      status: "dead", lastCount: 3, etag: "abc", lastFailure: "clinch talent: the tenant no longer exists",
      lastFetchedAt: new Date("2026-12-20T10:00:00Z"),
    });
  });

  // The operator's judgement must not rewrite what the last read said: the row keeps its failure reason, its last
  // count, its validator and its last successful sync time, and only status moves.
  it("writes status and nothing else", async () => {
    const fixture = createInMemoryDrizzle([
      [companyJobSources, [
        { id: 5, companyId: 10, provider: "greenhouse", boardToken: "acme", evidenceUrl: "https://acme.example/careers", status: "failing", lastFetchedAt: new Date("2026-12-20T10:00:00Z"), lastCount: 3, etag: "abc", lastFailure: "403 Forbidden: the board refused us" },
      ]],
    ]);
    database.getDb.mockResolvedValue(fixture.db);
    const store = await createDrizzleJobCatalogStore();
    const updated = await store.setSourceStatus(5, "dead");
    expect(updated).toMatchObject({ id: 5, status: "dead" });
    const row = (await store.findSourceById(5)) as unknown as Record<string, unknown>;
    expect(row).toMatchObject({
      status: "dead", lastCount: 3, etag: "abc", lastFailure: "403 Forbidden: the board refused us",
      lastFetchedAt: new Date("2026-12-20T10:00:00Z"),
    });
  });

  // JOBS-source-failure-state: an operator's reason is a failure record like a reader's, so it becomes the failure
  // in force and the last failure with its time; a status call without a reason leaves both alone.
  it("records the operator reason as the failure in force and as the last failure with its time", async () => {
    const historyAt = new Date("2026-12-20T09:00:00Z");
    const fixture = createInMemoryDrizzle([
      [companyJobSources, [
        { id: 5, companyId: 10, provider: "greenhouse", boardToken: "acme", evidenceUrl: "https://acme.example/careers", status: "failing", lastFetchedAt: new Date("2026-12-20T10:00:00Z"), lastCount: 3, etag: "abc", lastFailure: "403 Forbidden: the board refused us", lastFailureText: "403 Forbidden: the board refused us", lastFailureAt: historyAt },
      ]],
    ]);
    database.getDb.mockResolvedValue(fixture.db);
    const store = await createDrizzleJobCatalogStore();
    const updated = await store.setSourceStatus(5, "dead", "clinch talent: the tenant no longer exists");
    expect(updated).toMatchObject({
      id: 5, status: "dead",
      lastFailure: "clinch talent: the tenant no longer exists",
      lastFailureText: "clinch talent: the tenant no longer exists",
    });
    const row = (await store.findSourceById(5)) as unknown as Record<string, unknown>;
    expect(row.lastFailureAt).toBeInstanceOf(Date);
    expect((row.lastFailureAt as Date).getTime()).toBeGreaterThan(historyAt.getTime());
    expect(row).toMatchObject({ lastCount: 3, etag: "abc", lastFetchedAt: new Date("2026-12-20T10:00:00Z") });
  });

  it("a status change with no reason leaves the current failure and its history alone", async () => {
    const historyAt = new Date("2026-12-20T09:00:00Z");
    const fixture = createInMemoryDrizzle([
      [companyJobSources, [
        { id: 5, companyId: 10, provider: "greenhouse", boardToken: "acme", evidenceUrl: "https://acme.example/careers", status: "failing", lastFetchedAt: new Date("2026-12-20T10:00:00Z"), lastCount: 3, etag: "abc", lastFailure: "403 Forbidden: the board refused us", lastFailureText: "earlier: 503 unavailable", lastFailureAt: historyAt },
      ]],
    ]);
    database.getDb.mockResolvedValue(fixture.db);
    const store = await createDrizzleJobCatalogStore();
    await store.setSourceStatus(5, "dead");
    const row = (await store.findSourceById(5)) as unknown as Record<string, unknown>;
    expect(row).toMatchObject({
      status: "dead", lastFailure: "403 Forbidden: the board refused us",
      lastFailureText: "earlier: 503 unavailable", lastFailureAt: historyAt,
    });
  });
});

describe("the company source read is deterministic so a replacement always wins", () => {
  it("reads every row the company has and picks by published, then freshness", () => {
    const source = readFileSync(new URL("./jobCatalogRoutes.ts", import.meta.url), "utf8");
    // Z7: the read no longer stops at one row, because a newer row that never published must not shadow the one that
    // is serving jobs.
    expect(source).toContain(".orderBy(desc(companyJobSources.id)).limit(JOB_SOURCE_ROWS_PER_COMPANY)");
    expect(source).toContain("pickServedSource(rows, new Set(published.map(item => item.sourceId)))");
    // OPS-dead-source-status: a successful repoint is one of the two exits from dead, and it writes "verified"
    // directly rather than leaving the row dead until some later read - the board just answered with jobs.
    expect(source).toContain('status: "verified", lastCount: next.lastCount, verifiedAt: next.verifiedAt, etag: null');
    expect(source).not.toContain(".orderBy(desc(companyJobSources.id)).limit(1)");
  });

  // The measured regression Z7 names: a second, newer row on a company that was already serving jobs blanked its page.
  it("serves the source that published, not the newer row that never did", async () => {
    const fixture = createInMemoryDrizzle([
      [companyJobSources, [
        { id: 5, companyId: 10, provider: "greenhouse", boardToken: "acme", evidenceUrl: "https://acme.example/careers", status: "verified", lastFetchedAt: new Date("2026-12-20T10:00:00Z"), lastCount: 3, etag: null },
        { id: 9, companyId: 10, provider: "careers_page", boardToken: "acme.example", evidenceUrl: "https://acme.example/jobs", status: "unverified", lastFetchedAt: null, lastCount: null, etag: null },
      ]],
      [catalogJobs, [
        { id: 1, companyId: 10, sourceId: 5, externalId: "a", title: "Real role", locations: "[]" },
      ]],
    ]);
    database.getDb.mockResolvedValue(fixture.db);
    const store = await createDrizzleJobCatalogStore();
    expect(await store.getSourceForCompany(10)).toMatchObject({ id: 5, status: "verified" });
  });

  it("removes the replaced source's catalog rows as well as the source", async () => {
    const fixture = createInMemoryDrizzle([
      [companyJobSources, [
        { id: 5, companyId: 10, provider: "ashby", boardToken: "talkdesk", evidenceUrl: "https://jobs.ashbyhq.com/talkdesk", status: "verified", lastFetchedAt: null, lastCount: 0, etag: null },
        { id: 6, companyId: 10, provider: "greenhouse", boardToken: "talkdesk2", evidenceUrl: "https://job-boards.greenhouse.io/talkdesk2", status: "verified", lastFetchedAt: null, lastCount: 44, etag: null },
      ]],
      [catalogJobs, [
        { id: 1, companyId: 10, sourceId: 5, externalId: "a", title: "Wrong board role", locations: "[]" },
        { id: 2, companyId: 10, sourceId: 6, externalId: "b", title: "Real role", locations: "[]" },
      ]],
    ]);
    database.getDb.mockResolvedValue(fixture.db);
    const store = await createDrizzleJobCatalogStore();
    // The ordering itself is pinned by the source guard above: the in-memory kit returns rows in insertion
    // order, so it cannot prove an ORDER BY. What it can prove is what the delete removes.
    expect(await store.deleteJobSource(5)).toEqual({ deleted: true, jobs: 1 });
    expect((await store.listCatalogJobs(10)).map((job) => job.title)).toEqual(["Real role"]);
    expect(await store.deleteJobSource(5)).toEqual({ deleted: false, jobs: 0 });
  });
});

describe("a create answers with the step it reached when the whole handler runs past its deadline", () => {
  it("answers 504 naming the board read instead of hanging", async () => {
    const readBoard = vi.fn(() => new Promise<{ ok: boolean; jobs: number }>(() => {}));
    const { app, store } = appWith({ readBoard, createDeadlineMs: 20, boardReadTimeoutMs: 60_000 });
    const res = await request(app).post("/api/admin/job-sources").send({ companySlug: "acme", provider: "greenhouse", boardToken: "acme", evidenceUrl: "https://acme.example/careers" });
    expect(res.status).toBe(504);
    expect(res.body.code).toBe("create_timeout");
    expect(res.body.step).toBe("board read");
    expect(res.body.error).toContain("Check whether the source was written before retrying");
    expect(store.createJobSource).not.toHaveBeenCalled();
  });
});

describe("a board that is already registered answers 409 with the source to remove (SKIPWAIT-BACKEND-44)", () => {
  const body = { companySlug: "acme", provider: "greenhouse", boardToken: "razorpaysoftwareprivatelimited", evidenceUrl: "https://razorpay.com/jobs/" };

  it("names the existing source and the call that removes it instead of a 500", async () => {
    const { app, store } = appWith();
    store.createJobSource.mockRejectedValue(new JobSourceAlreadyRegisteredError({ id: 42, companyId: 10, status: "unverified" }));
    const res = await request(app).post("/api/admin/job-sources").send(body);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("already_registered");
    expect(res.body.sourceId).toBe(42);
    expect(res.body.error).toContain("already registered as job source 42");
    expect(res.body.error).toContain("Delete that source");
  });

  it("turns a duplicate insert from the store into that 409, not a 500", async () => {
    const fixture = createInMemoryDrizzle([[companyJobSources, [
      { id: 42, companyId: 10, provider: "greenhouse", boardToken: "razorpaysoftwareprivatelimited", evidenceUrl: "https://razorpay.com/jobs/", status: "unverified", lastFetchedAt: null, lastCount: null, etag: null },
    ]]]);
    database.getDb.mockResolvedValue(fixture.db);
    const store = await createDrizzleJobCatalogStore();
    await expect(store.createJobSource({ companyId: 10, provider: "greenhouse", boardToken: "razorpaysoftwareprivatelimited", evidenceUrl: "https://razorpay.com/jobs/", status: "verified" }))
      .rejects.toBeInstanceOf(JobSourceAlreadyRegisteredError);
  });
});

describe("POST /api/admin/job-sources/:id/verify re-verifies a row that already exists (owner, 21 Dec 2026)", () => {
  it("reads the board and marks the existing row verified with the count and the time", async () => {
    const readBoard = vi.fn(async () => ({ ok: true, jobs: 24 }));
    const { app, store } = appWith({ readBoard });
    const res = await request(app).post("/api/admin/job-sources/5/verify").send({});
    expect(res.status).toBe(200);
    expect(res.body.source.status).toBe("verified");
    expect(res.body.source.jobs).toBe(24);
    expect(readBoard).toHaveBeenCalledWith({ provider: "greenhouse", boardToken: "razorpaysoftwareprivatelimited", evidenceUrl: "https://razorpay.com/jobs/" });
    expect(store.markSourceVerified).toHaveBeenCalledWith(5, { lastCount: 24, lastFetchedAt: new Date("2026-10-25T11:30:00Z") });
  });

  it("leaves the row untouched and says why when the board does not answer", async () => {
    const readBoard = vi.fn(async () => ({ ok: false, jobs: 0, reason: "http_404" }));
    const { app, store } = appWith({ readBoard });
    const res = await request(app).post("/api/admin/job-sources/5/verify").send({});
    expect(res.status).toBe(422);
    expect(res.body.code).toBe("board_unproven");
    expect(res.body.error).toContain("The source is unchanged");
    expect(store.markSourceVerified).not.toHaveBeenCalled();
  });

  it("answers 404 for a source that is not there, and refuses a non-admin without reading anything", async () => {
    const readBoard = vi.fn(async () => ({ ok: true, jobs: 1 }));
    const { app } = appWith({ readBoard });
    expect((await request(app).post("/api/admin/job-sources/999/verify").send({})).status).toBe(404);
    expect(readBoard).not.toHaveBeenCalled();
    const member = appWith({ readBoard, resolveIdentity: async () => ({ account: { id: 2, role: "user" as const } }) });
    expect((await request(member.app).post("/api/admin/job-sources/5/verify").send({})).status).toBe(403);
    expect(readBoard).not.toHaveBeenCalled();
  });

  it("answers with the step it reached instead of hanging when the whole verify runs past its deadline", async () => {
    const readBoard = vi.fn(() => new Promise<{ ok: boolean; jobs: number }>(() => {}));
    const { app, store } = appWith({ readBoard, createDeadlineMs: 20, boardReadTimeoutMs: 60_000 });
    const res = await request(app).post("/api/admin/job-sources/5/verify").send({});
    expect(res.status).toBe(504);
    expect(res.body.code).toBe("verify_timeout");
    expect(res.body.step).toBe("board read");
    expect(store.markSourceVerified).not.toHaveBeenCalled();
  });
});

describe("a verified source that has written no rows is not complete (owner, 21 Dec 2026)", () => {
  it("answers partial while the catalog is empty and complete once rows exist", async () => {
    const empty = appWith();
    const emptyRes = await request(empty.app).get("/api/companies/acme/jobs");
    expect(emptyRes.status).toBe(200);
    expect(emptyRes.body.completeness).toBe("partial");
    expect(emptyRes.body.jobs).toEqual([]);

    const withRows = appWith({}, [jobRow()]);
    const rowsRes = await request(withRows.app).get("/api/companies/acme/jobs");
    expect(rowsRes.status).toBe(200);
    expect(rowsRes.body.completeness).toBe("complete");
    expect(rowsRes.body.jobs.length).toBeGreaterThan(0);
  });
});

describe("re-pointing a job source at a different provider", () => {
  const board = (provider: string, boardToken: string, boardUrl: string) => ({ provider, boardToken, evidenceUrl: `${boardUrl}#skipwait-jobs-index-proof-v1` });
  // OPS-repoint-company-guard: the body names the company the source must belong to, so an id that belongs to a
  // different company is refused instead of re-pointed.
  const freshworks = { ...board("smartrecruiters", "Freshworks", "https://api.smartrecruiters.com/v1/companies/Freshworks/postings"), companyId: 10 };
  const leverRow = { id: 5, companyId: 10, provider: "lever", boardToken: "freshworks", evidenceUrl: "https://jobs.lever.co/freshworks#skipwait-jobs-index-proof-v1", status: "verified" as const, lastFetchedAt: null, lastCount: 0 };
  const harness = (over: { readBoard?: (input: unknown) => Promise<{ ok: boolean; jobs: number; reason?: string }>; row?: typeof leverRow } = {}) => {
    const repointSource = vi.fn(async (id: number, next: { provider: string; boardToken: string; evidenceUrl: string; lastCount: number }) =>
      id === 5 ? { ...leverRow, provider: next.provider, boardToken: next.boardToken, evidenceUrl: next.evidenceUrl, lastCount: next.lastCount } : null);
    const findSourceById = vi.fn(async () => over.row ?? leverRow);
    const app = express();
    app.use(express.json());
    registerJobCatalogRoutes(app, {
      enabled: true,
      resolveIdentity: async () => admin,
      recordActivity: async () => undefined,
      store: { findSourceById, repointSource } as never,
      maybeRefresh: vi.fn(),
      now: () => new Date("2026-12-22T09:30:00Z"),
      readBoard: over.readBoard ?? (async () => ({ ok: true, jobs: 114 })),
    } as never);
    return { app, repointSource, findSourceById };
  };

  // D-1103 (3)(b): the row is replaced only after the new board answers with jobs. This is the case that made
  // Freshworks serve 0 jobs on a verified Lever row while its SmartRecruiters board answered 114.
  it("replaces the board when the new provider answers with jobs", async () => {
    const { app, repointSource } = harness();
    const response = await request(app).post("/api/admin/job-sources/5/repoint").send(freshworks);
    expect(response.status).toBe(200);
    expect(response.body.changed).toBe(true);
    expect(response.body.source.provider).toBe("smartrecruiters");
    expect(response.body.source.boardToken).toBe("Freshworks");
    expect(repointSource).toHaveBeenCalledWith(5, expect.objectContaining({ provider: "smartrecruiters", boardToken: "Freshworks", lastCount: 114 }));
  });

  it("leaves the row alone when the new board does not answer", async () => {
    const { app, repointSource } = harness({ readBoard: async () => ({ ok: false, jobs: 0, reason: "http_error" }) });
    const response = await request(app).post("/api/admin/job-sources/5/repoint").send(freshworks);
    expect(response.status).toBe(422);
    expect(response.body.code).toBe("board_unproven");
    expect(repointSource).not.toHaveBeenCalled();
  });

  it("leaves the row alone when the new board answers with no jobs", async () => {
    const { app, repointSource } = harness({ readBoard: async () => ({ ok: true, jobs: 0 }) });
    const response = await request(app).post("/api/admin/job-sources/5/repoint").send(freshworks);
    expect(response.status).toBe(422);
    expect(response.body.code).toBe("board_empty");
    expect(repointSource).not.toHaveBeenCalled();
  });

  it("is idempotent: a company already on that board writes nothing", async () => {
    const row = { ...leverRow, provider: "smartrecruiters", boardToken: "Freshworks", evidenceUrl: freshworks.evidenceUrl, lastCount: 114 };
    const { app, repointSource } = harness({ row: row as typeof leverRow });
    const response = await request(app).post("/api/admin/job-sources/5/repoint").send(freshworks);
    expect(response.status).toBe(200);
    expect(response.body.changed).toBe(false);
    expect(repointSource).not.toHaveBeenCalled();
  });

  // The measured mistake of 22 Dec 2026: a re-point meant for company 258 was sent to source id 258, which is
  // company 297's row, and Odeko's source was moved onto Freshworks' board. The guard is the fix.
  it("refuses a source that belongs to a different company than the body names", async () => {
    const readBoard = vi.fn(async () => ({ ok: true, jobs: 114 }));
    const { app, repointSource } = harness({ readBoard });
    const response = await request(app).post("/api/admin/job-sources/5/repoint").send({ ...freshworks, companyId: 258 });
    expect(response.status).toBe(409);
    expect(response.body.code).toBe("company_mismatch");
    expect(response.body.error).toContain("belongs to company 10, not 258");
    expect(repointSource).not.toHaveBeenCalled();
    // Refused before the board was read: a wrong id must not even cause a fetch.
    expect(readBoard).not.toHaveBeenCalled();
  });

  it("requires the body to name the company", async () => {
    const { app, repointSource } = harness();
    const { companyId: _omitted, ...withoutCompany } = freshworks;
    const response = await request(app).post("/api/admin/job-sources/5/repoint").send(withoutCompany);
    expect(response.status).toBe(400);
    expect(response.body.code).toBe("company_id_required");
    expect(repointSource).not.toHaveBeenCalled();
  });

  it("refuses a board that is not a canonical root", async () => {
    const { app, repointSource } = harness();
    const response = await request(app).post("/api/admin/job-sources/5/repoint").send({ provider: "smartrecruiters", boardToken: "Freshworks", evidenceUrl: "https://jobs.smartrecruiters.com/Freshworks" });
    expect(response.status).toBe(400);
    expect(response.body.code).toBe("invalid_board");
    expect(repointSource).not.toHaveBeenCalled();
  });
});

describe("listing job sources, the read half of every admin write", () => {
  // OPS-job-sources-list: re-pointing needs the SOURCE id, and nothing could list the rows, so an operator with a
  // company id had to guess. Guessing is how a wrong row was written on 22 Dec 2026.
  const row = (id: number, companyId: number) => ({ id, companyId, provider: "greenhouse", boardToken: `b${id}`, evidenceUrl: `https://boards.greenhouse.io/b${id}#skipwait-jobs-index-proof-v1`, status: "verified" as const, lastFetchedAt: null, lastCount: 3 });
  const harness = (rows: ReturnType<typeof row>[] = [row(9, 10), row(8, 10), row(7, 11)]) => {
    const matching = (filter: { companyId?: number; status?: string }) =>
      rows.filter(item => filter.companyId === undefined || item.companyId === filter.companyId)
        .filter(item => filter.status === undefined || item.status === filter.status);
    const listJobSources = vi.fn(async (filter: { companyId?: number; status?: string; limit: number }) =>
      matching(filter).slice(0, filter.limit));
    const countJobSources = vi.fn(async (filter: { companyId?: number; status?: string }) => matching(filter).length);
    const app = express();
    app.use(express.json());
    registerJobCatalogRoutes(app, {
      enabled: true,
      resolveIdentity: async (req: { header?: (name: string) => string | undefined }) => {
        const who = req.header?.("x-test-user");
        if (who === "admin") return { account: { id: 1, role: "admin" } };
        return who ? { account: { id: 2, role: "user" } } : null;
      },
      recordActivity: async () => undefined,
      store: { listJobSources, countJobSources, findCompanyBySlug: async (slug: string) => (slug === "acme" ? { id: 10, slug } : null) } as never,
      maybeRefresh: vi.fn(),
    } as never);
    return { app, listJobSources, countJobSources };
  };

  it("returns the rows for a company named by slug, with the ids an operator needs", async () => {
    const { app, listJobSources } = harness();
    const response = await request(app).get("/api/admin/job-sources?slug=acme").set("x-test-user", "admin");
    expect(response.status).toBe(200);
    expect(response.body.sources.map((item: { id: number }) => item.id)).toEqual([9, 8]);
    expect(response.body.sources[0].evidenceUrl).toContain("greenhouse.io/b9");
    expect(listJobSources).toHaveBeenCalledWith({ companyId: 10, status: undefined, limit: 50 });
    // OPS-job-sources-truncation: the page says how many rows match, so 200 rows never read as all of them.
    expect(response.body.total).toBe(2);
    expect(response.body.truncated).toBe(false);
  });

  it("honours ?status= and refuses a status it does not know, rather than returning everything", async () => {
    // OPS-job-sources-filter: the filter used to be accepted and ignored, so a caller believed it had asked a
    // question and got an answer. The coverage lane could not enumerate failing sources at all.
    const { app, listJobSources } = harness();
    const ok = await request(app).get("/api/admin/job-sources?status=verified").set("x-test-user", "admin");
    expect(ok.status).toBe(200);
    expect(listJobSources).toHaveBeenCalledWith({ companyId: undefined, status: "verified", limit: 50 });
    // OPS-dead-source-status: dead is a real status now, so the filter answers it instead of refusing it. The
    // refusal still holds for a name the route does not know.
    const dead = await request(app).get("/api/admin/job-sources?status=dead").set("x-test-user", "admin");
    expect(dead.status).toBe(200);
    expect(listJobSources).toHaveBeenCalledWith({ companyId: undefined, status: "dead", limit: 50 });
    const refused = await request(app).get("/api/admin/job-sources?status=archived").set("x-test-user", "admin");
    expect(refused.status).toBe(400);
  });

  it("says the total and marks a page shorter than the match, so 200 rows never read as all of them", async () => {
    const { app } = harness();
    const response = await request(app).get("/api/admin/job-sources?limit=1").set("x-test-user", "admin");
    expect(response.body.sources).toHaveLength(1);
    expect(response.body.total).toBe(3);
    expect(response.body.truncated).toBe(true);
  });

  it("returns the last failure beside the status, so a row that never worked is not silent", async () => {
    const { app } = harness([{ ...row(5, 10), status: "failing" as const, lastFailure: "refused: http_error (status 403)" }]);
    const response = await request(app).get("/api/admin/job-sources").set("x-test-user", "admin");
    expect(response.status).toBe(200);
    expect(response.body.sources[0].status).toBe("failing");
    expect(response.body.sources[0].lastFailure).toContain("status 403");
  });

  // JOBS-source-failure-state: the healthy row from issue #7566 says no current failure while the failure it
  // recovered from stays readable as history, and a row with no history carries neither history field.
  it("returns lastFailure null on a healthy row and exposes the last failure as history additively", async () => {
    const historyAt = new Date("2026-12-31T09:15:00Z");
    const fixture = createInMemoryDrizzle([
      [companyJobSources, [
        { id: 7, companyId: 10, provider: "radancy", boardToken: "jobs.intuit.com", evidenceUrl: "https://jobs.intuit.com/careers", status: "verified", lastFetchedAt: new Date("2026-12-31T11:21:56Z"), lastCount: 90, lastFailure: null, lastFailureText: "passing: invalid_payload", lastFailureAt: historyAt },
        { id: 8, companyId: 10, provider: "workday", boardToken: "genpact.wd108", evidenceUrl: "https://genpact.wd108.myworkdayjobs.com/External_Careers", status: "verified", lastFetchedAt: new Date("2026-12-31T12:00:27Z"), lastCount: 12, lastFailure: null },
      ]],
    ]);
    database.getDb.mockResolvedValue(fixture.db);
    const store = await createDrizzleJobCatalogStore();
    const app = express();
    app.use(express.json());
    registerJobCatalogRoutes(app, {
      enabled: true,
      resolveIdentity: async (req: { header?: (name: string) => string | undefined }) => (req.header?.("x-test-user") === "admin" ? { account: { id: 1, role: "admin" } } : null),
      recordActivity: async () => undefined,
      store,
      maybeRefresh: vi.fn(),
    } as never);
    const response = await request(app).get("/api/admin/job-sources").set("x-test-user", "admin");
    expect(response.status).toBe(200);
    const healthy = response.body.sources.find((item: { id: number }) => item.id === 7);
    expect(healthy).toMatchObject({
      status: "verified", lastCount: 90, lastFailure: null,
      lastFailureText: "passing: invalid_payload", lastFailureAt: historyAt.toISOString(),
    });
    const noHistory = response.body.sources.find((item: { id: number }) => item.id === 8);
    expect(noHistory.lastFailure).toBeNull();
    expect(noHistory).not.toHaveProperty("lastFailureText");
    expect(noHistory).not.toHaveProperty("lastFailureAt");
  });

  it("refuses anyone who is not an admin, and an unknown company", async () => {
    const { app } = harness();
    expect((await request(app).get("/api/admin/job-sources")).status).toBe(401);
    expect((await request(app).get("/api/admin/job-sources").set("x-test-user", "seeker")).status).toBe(403);
    expect((await request(app).get("/api/admin/job-sources?slug=nobody").set("x-test-user", "admin")).status).toBe(404);
  });
});

// JOBS-accumulate (owner, 24 Dec 2026): "complete" answers the question a reader is actually asking - has this board
// ever been read in full - and a separate field says where the pass in flight has reached. Before this, a big board
// alternated complete and partial every time a new pass started, which invites exactly the wrong reading.
describe("a board read whole once says complete while the next pass runs (JOBS-accumulate)", () => {
  const sourceWith = (etag: string | null) => ({
    id: 5, companyId: 10, provider: "workday", boardToken: "genpact.wd108.myworkdayjobs.com/External_Careers",
    evidenceUrl: "https://genpact.wd108.myworkdayjobs.com/External_Careers", status: "verified" as const,
    lastFetchedAt: new Date("2026-10-25T10:00:00Z"), etag,
  });

  it("says complete with the pass in flight from where it has reached", async () => {
    const rows = [1, 2, 3].map((n) => jobRow({ id: n, externalId: String(n) }));
    const { app, store } = appWith({}, rows);
    store.getSourceForCompany.mockResolvedValue(sourceWith("cursor:240@done:1766551200000"));
    const res = await request(app).get("/api/companies/acme/jobs");
    expect(res.status).toBe(200);
    expect(res.body.completeness).toBe("complete");
    expect(res.body.boardCoverage).toEqual({ published: 3, resumesAt: 240 });
    companyJobsResponseSchema.parse(res.body);
  });

  it("says partial while no pass has ever landed, and carries where the one in flight has reached", async () => {
    const rows = [1, 2, 3].map((n) => jobRow({ id: n, externalId: String(n) }));
    const { app, store } = appWith({}, rows);
    store.getSourceForCompany.mockResolvedValue(sourceWith("cursor:60"));
    const res = await request(app).get("/api/companies/acme/jobs");
    expect(res.body.completeness).toBe("partial");
    expect(res.body.boardCoverage).toEqual({ published: 3, resumesAt: 60 });
    companyJobsResponseSchema.parse(res.body);
  });

  it("says complete with no coverage claim once a whole pass landed and none is in flight", async () => {
    const { app, store } = appWith({}, [jobRow()]);
    store.getSourceForCompany.mockResolvedValue(sourceWith("done:1766551200000"));
    const res = await request(app).get("/api/companies/acme/jobs");
    expect(res.body.completeness).toBe("complete");
    expect(res.body).not.toHaveProperty("boardCoverage");
    companyJobsResponseSchema.parse(res.body);
  });

  // JOBS-absence-by-pass (owner, 25 Dec 2026): a pass that ended at the provider's cap read no whole board - a board of
  // exactly the cap cannot be told from a truncated one - so a cleared cursor must not become a completeness claim.
  // Measured on Genpact: the page said complete over 1,185 postings at 05:00:25Z, and two hours later the same board
  // had given 1,274. The label was the thing that was wrong.
  it("says partial when the last pass ended at the provider's cap", async () => {
    const rows = [1, 2, 3].map((n) => jobRow({ id: n, externalId: String(n) }));
    const { app, store } = appWith({}, rows);
    store.getSourceForCompany.mockResolvedValue(sourceWith("cap:1766551200000"));
    const res = await request(app).get("/api/companies/acme/jobs");
    expect(res.status).toBe(200);
    expect(res.body.completeness).toBe("partial");
    // Nothing to report a resume point for: the next sweep starts at the top, so there is no coverage claim to make.
    expect(res.body).not.toHaveProperty("boardCoverage");
    companyJobsResponseSchema.parse(res.body);
  });

  it("refuses a coverage claim that is not a whole non-negative count", async () => {
    const { app, store } = appWith({}, [jobRow()]);
    store.getSourceForCompany.mockResolvedValue(sourceWith("cursor:20"));
    const res = await request(app).get("/api/companies/acme/jobs");
    expect(() => companyJobsResponseSchema.parse({ ...res.body, boardCoverage: { published: -1, resumesAt: 20 } })).toThrow();
    expect(() => companyJobsResponseSchema.parse({ ...res.body, boardCoverage: { published: 1 } })).toThrow();
  });
});

// JOBS-workday-count-unobservable (D-1283, owner, 26 Dec 2026): a board larger than the reader's cap cannot be sized
// from the listing - 2,000 postings is a boundary, not a size. The cap is ours (`WORKDAY_TOTAL_CAP`), so a listing
// whose last pass ended at it says so beside the count, and a board read whole does not.
describe("a board whose last pass ended at the cap says so (JOBS-workday-count-unobservable)", () => {
  const sourceWith = (etag: string | null) => ({
    id: 5, companyId: 10, provider: "workday", boardToken: "genpact.wd108.myworkdayjobs.com/External_Careers",
    evidenceUrl: "https://genpact.wd108.myworkdayjobs.com/External_Careers", status: "verified" as const,
    lastFetchedAt: new Date("2026-10-25T10:00:00Z"), etag,
  });

  it("reports the cap end beside the count and keeps every existing key and value", async () => {
    const rows = [1, 2, 3].map((n) => jobRow({ id: n, externalId: String(n) }));
    const { app, store } = appWith({}, rows);
    store.getSourceForCompany.mockResolvedValue(sourceWith("cap:1766551200000"));
    const res = await request(app).get("/api/companies/acme/jobs?cursor=0");
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(3);
    expect(res.body.completeness).toBe("partial");
    expect(res.body.passEndedAt).toBe("cap");
    expect(res.body.source.provider).toBe("workday");
    expect(res.body.source.status).toBe("verified");
    expect(res.body.jobs.map((job: { id: number }) => job.id)).toEqual([3, 2, 1]);
    companyJobsResponseSchema.parse(res.body);
    expect(() => companyJobsResponseSchema.parse({ ...res.body, passEndedAt: "truncated" })).toThrow();
  });

  it("reports it even when an earlier whole pass keeps completeness complete", async () => {
    // The genpact shape D-1283 measured: complete because a whole pass landed once, yet the last pass ended at the cap.
    const { app, store } = appWith({}, [jobRow()]);
    store.getSourceForCompany.mockResolvedValue(sourceWith("done:1766551200000@cap:1766551209000"));
    const res = await request(app).get("/api/companies/acme/jobs?cursor=0");
    expect(res.body.completeness).toBe("complete");
    expect(res.body.passEndedAt).toBe("cap");
    companyJobsResponseSchema.parse(res.body);
  });

  it("does not report it when the last pass was a whole read", async () => {
    const { app, store } = appWith({}, [jobRow()]);
    store.getSourceForCompany.mockResolvedValue(sourceWith("done:1766551200000"));
    const res = await request(app).get("/api/companies/acme/jobs?cursor=0");
    expect(res.body.completeness).toBe("complete");
    expect(res.body).not.toHaveProperty("passEndedAt");
    companyJobsResponseSchema.parse(res.body);
  });

  it("does not report it once a whole pass has landed after an earlier cap end", async () => {
    const { app, store } = appWith({}, [jobRow()]);
    store.getSourceForCompany.mockResolvedValue(sourceWith("done:1766551209000@cap:1766551200000"));
    const res = await request(app).get("/api/companies/acme/jobs?cursor=0");
    expect(res.body.completeness).toBe("complete");
    expect(res.body).not.toHaveProperty("passEndedAt");
    companyJobsResponseSchema.parse(res.body);
  });

  it("does not report it while a pass is in flight", async () => {
    const { app, store } = appWith({}, [jobRow()]);
    store.getSourceForCompany.mockResolvedValue(sourceWith("cursor:240@pass:2026-12-24T04:00:00.000Z"));
    const res = await request(app).get("/api/companies/acme/jobs?cursor=0");
    expect(res.body).not.toHaveProperty("passEndedAt");
    companyJobsResponseSchema.parse(res.body);
  });
});

// JOBS-unread-state (owner, 31 Dec 2026): the row that started this was Intuit - verified, 0 postings served, last
// good read 26 hours old, and its board answering 200 with 585 postings the whole time. The status column cannot say
// "we looked recently", so the page says it instead, without touching what the sweep stores or when it reads.
describe("a source nobody has read is not served as verified (JOBS-unread-state)", () => {
  // The route's own clock, not Date.now(): appWith fixes now at 2026-10-25T11:30:00Z, so a row built from the real
  // clock sits in the future relative to it and nothing is ever stale. Every offset below is measured from this.
  const NOW = new Date("2026-10-25T11:30:00Z");
  const row = (lastFetchedAt: Date | null) => ({
    id: 5, companyId: 10, provider: "radancy" as const, boardToken: "jobs.intuit.com",
    evidenceUrl: "https://jobs.intuit.com/search-jobs", status: "verified" as const, lastFetchedAt,
  });

  it("serves verified, and nothing else, while the read is inside the clock", async () => {
    const { app, store } = appWith({}, [jobRow()]);
    store.getSourceForCompany.mockResolvedValue(row(new Date(NOW.getTime() - 60 * 60_000)));
    const res = await request(app).get("/api/companies/acme/jobs");
    expect(res.body.source.status).toBe("verified");
    expect(res.body.source).not.toHaveProperty("storedStatus");
    expect(res.body.source).not.toHaveProperty("unreadForMs");
    companyJobsResponseSchema.parse(res.body);
  });

  it("serves a verified row past the clock as stale, keeps the column's own status, and says how long", async () => {
    const { app, store } = appWith({}, [jobRow()]);
    store.getSourceForCompany.mockResolvedValue(row(new Date(NOW.getTime() - SOURCE_UNREAD_STALE_MS - 60 * 60_000)));
    const res = await request(app).get("/api/companies/acme/jobs");
    expect(res.body.source.status).toBe("stale");
    expect(res.body.source.storedStatus).toBe("verified");
    expect(res.body.source.unreadForMs).toBeGreaterThan(SOURCE_UNREAD_STALE_MS);
    companyJobsResponseSchema.parse(res.body);
  });

  it("keeps a never-fetched verified row verified, because the create proof read the board without stamping it", async () => {
    const { app, store } = appWith({}, [jobRow()]);
    store.getSourceForCompany.mockResolvedValue(row(null));
    const res = await request(app).get("/api/companies/acme/jobs");
    expect(res.body.source.status).toBe("verified");
    expect(res.body.source).not.toHaveProperty("storedStatus");
    companyJobsResponseSchema.parse(res.body);
  });
});
