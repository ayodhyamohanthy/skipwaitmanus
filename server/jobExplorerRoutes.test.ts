import express from "express";
import request from "supertest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import type { SQL } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { registerPrivateReferralRoutes, type PrivateReferralRouteDeps } from "./privateReferralRoutes";
import { jobFunctionSchema } from "../shared/jobFunctions";
import { jobTitleTermPattern } from "../shared/jobTitleTerms";
import { JOBS_RESULTS_V2, placeOnlyJobQuery, type JobsResultsResponse } from "../shared/jobsResults";
import * as storeModule from "./jobExplorerStore";
import { JOB_SITEMAP_JSON_MAX_PAGE, registerJobExplorerRoutes, registerJobExplorerRoutesWithDrizzle, type JobExplorerRouteDeps } from "./jobExplorerRoutes";
import { splitTrailingLocation } from "./locationSearch";

const identity = { account: { id: 7, openId: "workos_seeker" }, primaryEmail: { emailAddress: "seeker@example.com" } };

function baseDeps(overrides: Partial<PrivateReferralRouteDeps> = {}): PrivateReferralRouteDeps {
  return {
    resolveIdentity: async () => identity,
    dataUrlToBuffer: () => Buffer.alloc(0),
    sanitizeDocumentName: (fileName: string) => fileName,
    storagePut: async () => ({ key: "test-key" }),
    storageGetSignedUrl: async () => "https://signed.test/key",
    createReferralAttachment: async () => ({ id: 1, fileName: "resume.pdf", mimeType: "application/pdf", fileSize: 1 }),
    createCompanyReferralRequest: async () => ({ requestId: 1, companyDomain: "acme.com", notifiedEmployees: 1 }),
    listCompanyReferralInbox: async () => [],
    claimCompanyReferralRequest: async () => ({ requestId: 1, claimed: true, jobSeekerId: 42, companyDomain: "acme.com" }),
    getClaimedCompanyReferralDetail: async () => undefined,
    listPublicCompanyOpportunities: async () => [],
    publishCompanyOpportunity: async () => ({}),
    listJobs: async () => [],
    listSavedRoles: async () => [],
    setSavedRole: async (_userId,_jobId,saved) => ({ saved }),
    ...overrides,
  };
}

function buildApp(deps: PrivateReferralRouteDeps) {
  const app = express();
  app.use(express.json());
  registerPrivateReferralRoutes(app, deps);
  return app;
}

describe("job explorer routes", () => {
  it("serves /api/jobs publicly, passes query/location through, and caps results at 50", async () => {
    const seen: Array<{ query?: string; location?: string }> = [];
    const app = buildApp(baseDeps({ listJobs: async input => { seen.push(input); return Array.from({ length: 55 }, (_, index) => ({ id: index + 1 })); } }));
    const response = await request(app).get("/api/jobs?query=designer&location=Bengaluru");
    expect(response.status).toBe(200);
    expect(seen[0]).toEqual({ query: "designer", location: "Bengaluru" });
    expect(response.body.jobs).toHaveLength(50);
  });

  it("never exposes private referral target rows from /api/jobs", async () => {
    const app = buildApp(baseDeps({ listJobs: async () => [
      { id: 1, title: "Product Designer", description: "Public catalog role" },
      { id: 2, title: "Role from shared job link", description: "Private referral request routed from a Target Role URL." },
      { id: 3, title: "Another role", description: "Private referral request routed from a Target Role URL." },
      { id: 4, title: "Senior Backend Engineer", description: "Ordinary source snippet", isPrivateReferral: true },
      { id: 5, title: "Open referral request", description: "Private referral request to this company, with no specific job selected." },
    ] }));
    const response = await request(app).get("/api/jobs");
    expect(response.status).toBe(200);
    expect(response.body.jobs).toEqual([{ id: 1, title: "Product Designer", description: "Public catalog role" }]);
  });

  it("omits internal snapshot and privacy fields from genuine public jobs", async () => {
    const app = buildApp(baseDeps({ listJobs: async () => [
      { id: 1, title: "Product Designer", description: "Public catalog role", referralRoleTitle: null, isPrivateReferral: false },
    ] }));
    const response = await request(app).get("/api/jobs");
    expect(response.status).toBe(200);
    expect(response.body.jobs).toEqual([{ id: 1, title: "Product Designer", description: "Public catalog role" }]);
  });

  it("requires sign-in for saved roles and returns the saver's list", async () => {
    const signedOut = buildApp(baseDeps({ resolveIdentity: async () => undefined }));
    expect((await request(signedOut).get("/api/saved-roles")).status).toBe(401);
    const app = buildApp(baseDeps({ listSavedRoles: async userId => (userId === 7 ? [{ jobId: 3, title: "Designer" }] : []) }));
    const response = await request(app).get("/api/saved-roles");
    expect(response.status).toBe(200);
    expect(response.body.saved).toEqual([{ jobId: 3, title: "Designer" }]);
  });

  it("rejects an invalid job id for explicit state with 400", async () => {
    const app = buildApp(baseDeps());
    expect((await request(app).put("/api/saved-roles/abc")).status).toBe(400);
    expect((await request(app).put("/api/saved-roles/0")).status).toBe(400);
    expect((await request(app).put("/api/saved-roles/-4")).status).toBe(400);
  });

  it("requires sign-in and forwards explicit desired state", async () => {
    const signedOut = buildApp(baseDeps({ resolveIdentity: async () => undefined }));
    expect((await request(signedOut).put("/api/saved-roles/5")).status).toBe(401);
    const seen: Array<[number, number, boolean]> = [];
    const app = buildApp(baseDeps({ setSavedRole: async (userId, jobId, saved) => { seen.push([userId, jobId, saved]); return { saved }; } }));
    const response = await request(app).put("/api/saved-roles/5");
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ saved: true });
    expect(seen).toEqual([[7, 5, true]]);
  });
});

const resultsBody: JobsResultsResponse = {
  jobs: [{ id: 91, companySlug: "acme", companyName: "Acme", title: "Engineer", locations: ["London"],
    workMode: "remote", department: null, jobFunction: jobFunctionSchema.options[0], level: 5,
    applyUrl: "https://acme.example/careers/engineer", snippet: "Stored public snippet", publishedAt: null,
    referrerPresence: "none", employmentType: null, postedSalary: null }],
  total: 1, facets: { locations: { London: 1 }, workModes: { remote: 1 }, levels: { "5": 1 }, functions: {}, posted: {},
    employmentTypes: {}, postedSalary: {}, referrer: {}, industries: {} }, nextOffset: null,
};

/** Every method the store now owes, so a test only has to supply the one it exercises. */
function fullStore(overrides: Partial<storeModule.JobExplorerStore> = {}): storeModule.JobExplorerStore {
  return {
    results: async () => resultsBody,
    job: async () => null,
    sitemapPage: async () => ({ total: 0, jobs: [] }),
    ...overrides,
  } as storeModule.JobExplorerStore;
}

function resultsApp(overrides: Partial<JobExplorerRouteDeps> = {}) {
  const app = express();
  const results = vi.fn(async (): Promise<JobsResultsResponse> => resultsBody);
  const reportError = vi.fn();
  registerJobExplorerRoutes(app, { store: fullStore({ results }), enabled: () => true, reportError, ...overrides });
  return { app, results, reportError };
}

afterEach(() => vi.restoreAllMocks());

describe("GET /api/jobs/results", () => {
  it("keeps rollback off before parsing invalid parameters or reading the store", async () => {
    const app = express();
    const results = vi.fn(async () => resultsBody);
    registerJobExplorerRoutes(app, { store: fullStore({ results }), enabled: () => false });
    const response = await request(app).get("/api/jobs/results?offset=bad&extra=secret");
    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: "Not found" });
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(results).not.toHaveBeenCalled();
  });

  it("serves results with the released default switch", async () => {
    expect(JOBS_RESULTS_V2).toBe(true);
    const app = express();
    const results = vi.fn(async () => resultsBody);
    registerJobExplorerRoutes(app, { store: fullStore({ results }) });
    const response = await request(app).get("/api/jobs/results?q=Engineer");
    expect(response.status).toBe(200);
    expect(response.body).toEqual(resultsBody);
    expect(results).toHaveBeenCalledExactlyOnceWith({ q: "Engineer", offset: 0 });
  });

  it("JOBS-company-careers-query (D-771): passes a company-plus-careers query through unchanged and keeps the strict response", async () => {
    const test = resultsApp();
    const response = await request(test.app).get("/api/jobs/results?q=stripe%20careers");
    expect(response.status).toBe(200);
    expect(response.body).toEqual(resultsBody);
    expect(test.results).toHaveBeenCalledExactlyOnceWith({ q: "stripe careers", offset: 0 });
  });

  it("SEARCH-jobs-at-company-place-alias (D-843): passes jobs at <company> through unchanged and keeps the strict response", async () => {
    const test = resultsApp();
    const response = await request(test.app).get("/api/jobs/results?q=jobs%20at%20sofi");
    expect(response.status).toBe(200);
    expect(response.body).toEqual(resultsBody);
    expect(test.results).toHaveBeenCalledExactlyOnceWith({ q: "jobs at sofi", offset: 0 });
  });

  it.each([
    "jobs for stripe",
    "work at stripe",
    "working at stripe",
    "stripe job",
    "stripe job openings",
    "google job",
    "google job openings",
    "jobs for google",
    "work at google",
  ])("SEARCH-company-work-phrases (D-870): passes %j through unchanged and keeps the strict response", async q => {
    const test = resultsApp();
    const response = await request(test.app).get(`/api/jobs/results?q=${encodeURIComponent(q)}`);
    expect(response.status).toBe(200);
    expect(response.body).toEqual(resultsBody);
    expect(test.results).toHaveBeenCalledExactlyOnceWith({ q, offset: 0 });
  });

  it("SEARCH-role-company-place-alias (D-868): passes role + company queries through unchanged and keeps the strict response", async () => {
    for (const q of ["sofi engineer", "engineer at sofi", "engineer in sofi"]) {
      const test = resultsApp();
      const response = await request(test.app).get(`/api/jobs/results?q=${encodeURIComponent(q)}`);
      expect(response.status).toBe(200);
      expect(response.body).toEqual(resultsBody);
      expect(test.results).toHaveBeenCalledExactlyOnceWith({ q, offset: 0 });
    }
  });

  it("wires and reads the production store with the released source switch", async () => {
    const results = vi.fn(async () => resultsBody);
    const factory = vi.spyOn(storeModule, "createJobExplorerStore").mockReturnValue({ results });
    const app = express();
    registerJobExplorerRoutesWithDrizzle(app);
    expect((await request(app).get("/api/jobs/results")).status).toBe(200);
    expect(factory).toHaveBeenCalledTimes(1);
    expect(results).toHaveBeenCalledExactlyOnceWith({ q: "", offset: 0 });
  });

  it("evaluates the injected switch before query parsing and the rate-limit clock", async () => {
    let enabled = false;
    const now = vi.fn(() => 1_000);
    const test = resultsApp({ enabled: () => enabled, now });
    expect((await request(test.app).get("/api/jobs/results?offset=bad")).status).toBe(404);
    expect(now).not.toHaveBeenCalled();
    enabled = true;
    expect((await request(test.app).get("/api/jobs/results")).status).toBe(200);
    expect(test.results).toHaveBeenCalledTimes(1);
  });

  // JOBS-tracking-params (30 Dec 2026): a campaign tag is not a misspelled filter. Every one of these rejected the
  // whole search with "Invalid job search" before the boundary dropped them, so a paid or shared link pointed at the
  // API broke on its own tag.
  it.each([
    "loc=India&offset=0&utm_source=linkedin",
    "loc=India&offset=0&utm_campaign=x&utm_medium=social",
    "loc=India&offset=0&fbclid=abc",
    "loc=India&offset=0&gclid=abc",
    "loc=India&offset=0&msclkid=abc",
    "loc=India&offset=0&ref=abc",
    "loc=India&offset=0&utm_source=a&fbclid=b&ref=c",
  ])("ignores a campaign tag instead of rejecting the search: %s", async params => {
    const test = resultsApp();
    const response = await request(test.app).get(`/api/jobs/results?${params}`);
    expect(response.status).toBe(200);
    // The search ran, the place survived, and no tag reached the store: that is the whole property.
    const parsed = test.results.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(parsed.loc).toBe("India");
    expect(Object.keys(parsed).filter(key => key.startsWith("utm_") || ["fbclid", "gclid", "msclkid", "ref"].includes(key))).toEqual([]);
  });

  it.each([
    "offset=-1", "offset=1000001", "offset=1.5", "offset=01", "level=0", "level=11", "level=01",
    "posted=year", "workMode=home", "function=not-a-function", "extra=1", "q=a&q=b", "q[x]=a",
    "employmentType=unknown", "employmentType=freelance", "postedSalary=yes", "referrer=present",
    "company=BAD_SLUG", `industry=${"x".repeat(81)}`,
    `q=${"x".repeat(301)}`, `location=${"x".repeat(201)}`,
  ])("rejects invalid or extra parameters without reads: %s", async params => {
    const test = resultsApp();
    const response = await request(test.app).get(`/api/jobs/results?${params}`);
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "Invalid job search" });
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(test.results).not.toHaveBeenCalled();
    expect(test.reportError).not.toHaveBeenCalled();
  });

  it("is public and passes the complete normalized filter/offset boundary to the store", async () => {
    const test = resultsApp();
    const response = await request(test.app).get("/api/jobs/results").query({ q: " Engineer ", location: " London ", workMode: "remote", level: "5", function: jobFunctionSchema.options[0], posted: "week", offset: "50" });
    expect(response.status).toBe(200);
    expect(response.body).toEqual(resultsBody);
    expect(test.results).toHaveBeenCalledExactlyOnceWith({ q: "Engineer", location: "London", workMode: "remote", level: 5, function: jobFunctionSchema.options[0], posted: "week", offset: 50 });
    expect(response.headers["cache-control"]).toBe("public, max-age=30");
    expect(response.headers["set-cookie"]).toBeUndefined();
  });

  it("passes loc through and serves the location-matched count and per-job locationMatch (D-441, D-728)", async () => {
    const located: JobsResultsResponse = {
      ...resultsBody,
      locationTotal: 1,
      jobs: [{ ...resultsBody.jobs[0]!, locationMatch: true }],
    };
    const results = vi.fn(async () => located);
    const test = resultsApp({ store: fullStore({ results }) });
    const response = await request(test.app).get("/api/jobs/results?q=dev&loc=India&sort=relevant");
    expect(response.status).toBe(200);
    expect(response.body).toEqual(located);
    expect(results).toHaveBeenCalledExactlyOnceWith({ q: "dev", loc: "India", sort: "relevant", offset: 0 });
  });

  it("D-777: passes a bare remote-jobs split through the strict response with splitWorkMode and no splitQuery", async () => {
    const split: JobsResultsResponse = { ...resultsBody, splitWorkMode: "remote" };
    const results = vi.fn(async () => split);
    const test = resultsApp({ store: fullStore({ results }) });
    const response = await request(test.app).get("/api/jobs/results").query({ q: "remote jobs" });
    expect(response.status).toBe(200);
    expect(response.body.splitWorkMode).toBe("remote");
    expect(response.body).not.toHaveProperty("splitQuery");
    expect(results).toHaveBeenCalledExactlyOnceWith({ q: "remote jobs", offset: 0 });
  });

  it("D-798: passes a remote-in-place split through the strict response with splitWorkMode and splitLocation and no splitQuery", async () => {
    const split: JobsResultsResponse = { ...resultsBody, splitWorkMode: "remote", splitLocation: "india" };
    const results = vi.fn(async () => split);
    const test = resultsApp({ store: fullStore({ results }) });
    const response = await request(test.app).get("/api/jobs/results").query({ q: "remote in india" });
    expect(response.status).toBe(200);
    expect(response.body.splitWorkMode).toBe("remote");
    expect(response.body.splitLocation).toBe("india");
    expect(response.body).not.toHaveProperty("splitQuery");
    expect(results).toHaveBeenCalledExactlyOnceWith({ q: "remote in india", offset: 0 });
  });

  it("D-837: passes a remote-in-place 'in the' split through the strict response with splitWorkMode and splitLocation and no splitQuery", async () => {
    const split: JobsResultsResponse = { ...resultsBody, splitWorkMode: "remote", splitLocation: "uk" };
    const results = vi.fn(async () => split);
    const test = resultsApp({ store: fullStore({ results }) });
    const response = await request(test.app).get("/api/jobs/results").query({ q: "remote in the uk" });
    expect(response.status).toBe(200);
    expect(response.body.splitWorkMode).toBe("remote");
    expect(response.body.splitLocation).toBe("uk");
    expect(response.body).not.toHaveProperty("splitQuery");
    expect(results).toHaveBeenCalledExactlyOnceWith({ q: "remote in the uk", offset: 0 });
  });

  it("D-833: passes a place-first remote split through the strict response with splitWorkMode, splitLocation and splitQuery", async () => {
    const split: JobsResultsResponse = { ...resultsBody, splitWorkMode: "remote", splitLocation: "bengaluru", splitQuery: "engineer" };
    const results = vi.fn(async () => split);
    const test = resultsApp({ store: fullStore({ results }) });
    const response = await request(test.app).get("/api/jobs/results").query({ q: "bengaluru remote engineer" });
    expect(response.status).toBe(200);
    expect(response.body.splitWorkMode).toBe("remote");
    expect(response.body.splitLocation).toBe("bengaluru");
    expect(response.body.splitQuery).toBe("engineer");
    const bare: JobsResultsResponse = { ...resultsBody, splitWorkMode: "remote", splitLocation: "bengaluru" };
    const bareResults = vi.fn(async () => bare);
    const bareApp = resultsApp({ store: fullStore({ results: bareResults }) });
    const bareResponse = await request(bareApp.app).get("/api/jobs/results").query({ q: "bengaluru remote jobs" });
    expect(bareResponse.status).toBe(200);
    expect(bareResponse.body.splitWorkMode).toBe("remote");
    expect(bareResponse.body.splitLocation).toBe("bengaluru");
    expect(bareResponse.body).not.toHaveProperty("splitQuery");
    expect(bareResults).toHaveBeenCalledExactlyOnceWith({ q: "bengaluru remote jobs", offset: 0 });
  });

  it("D-963: passes a bare USPS state code split through the strict response with splitQuery and splitLocation", async () => {
    const split: JobsResultsResponse = { ...resultsBody, splitQuery: "engineer", splitLocation: "tx" };
    const results = vi.fn(async () => split);
    const test = resultsApp({ store: fullStore({ results }) });
    const response = await request(test.app).get("/api/jobs/results").query({ q: "engineer in tx" });
    expect(response.status).toBe(200);
    expect(response.body.splitQuery).toBe("engineer");
    expect(response.body.splitLocation).toBe("tx");
    expect(results).toHaveBeenCalledExactlyOnceWith({ q: "engineer in tx", offset: 0 });
  });

  it("D-915: passes an in-place remote split through the strict response with splitWorkMode, splitLocation and splitQuery", async () => {
    const split: JobsResultsResponse = { ...resultsBody, splitWorkMode: "remote", splitLocation: "india", splitQuery: "engineer" };
    const results = vi.fn(async () => split);
    const test = resultsApp({ store: fullStore({ results }) });
    const response = await request(test.app).get("/api/jobs/results").query({ q: "engineer in india remote" });
    expect(response.status).toBe(200);
    expect(response.body.splitWorkMode).toBe("remote");
    expect(response.body.splitLocation).toBe("india");
    expect(response.body.splitQuery).toBe("engineer");
    const bare: JobsResultsResponse = { ...resultsBody, splitWorkMode: "remote", splitLocation: "india" };
    const bareResults = vi.fn(async () => bare);
    const bareApp = resultsApp({ store: fullStore({ results: bareResults }) });
    const bareResponse = await request(bareApp.app).get("/api/jobs/results").query({ q: "jobs in india remote" });
    expect(bareResponse.status).toBe(200);
    expect(bareResponse.body.splitWorkMode).toBe("remote");
    expect(bareResponse.body.splitLocation).toBe("india");
    expect(bareResponse.body).not.toHaveProperty("splitQuery");
    expect(bareResults).toHaveBeenCalledExactlyOnceWith({ q: "jobs in india remote", offset: 0 });
  });

  it("D-755/D-452 (8): passes the list-level updatedAt through the strict response and refuses a malformed one", async () => {
    const timed: JobsResultsResponse = { ...resultsBody, updatedAt: "2026-12-19T14:40:00.000Z" };
    const test = resultsApp({ store: fullStore({ results: async () => timed }) });
    const response = await request(test.app).get("/api/jobs/results");
    expect(response.status).toBe(200);
    expect(response.body.updatedAt).toBe("2026-12-19T14:40:00.000Z");
    const bad = resultsApp({ store: fullStore({ results: async () => ({ ...resultsBody, updatedAt: "yesterday" }) }) });
    expect((await request(bad.app).get("/api/jobs/results")).status).toBe(500);
  });

  it("D-773: passes exact=1 to the store and returns correctedQuery through the strict response", async () => {
    const corrected: JobsResultsResponse = { ...resultsBody, correctedQuery: "Stripe" };
    const results = vi.fn(async () => corrected);
    const test = resultsApp({ store: fullStore({ results }) });
    const response = await request(test.app).get("/api/jobs/results?q=stirpe&exact=1");
    expect(response.status).toBe(200);
    expect(response.body.correctedQuery).toBe("Stripe");
    expect(results).toHaveBeenCalledExactlyOnceWith({ q: "stirpe", exact: "1", offset: 0 });
    const bad = resultsApp({ store: fullStore({ results: async () => ({ ...resultsBody, correctedQuery: "" }) }) });
    expect((await request(bad.app).get("/api/jobs/results")).status).toBe(500);
  });

  it("SEARCH-role-typos: passes the typed role words to the store and returns the correctedQuery through the strict response", async () => {
    const corrected: JobsResultsResponse = { ...resultsBody, correctedQuery: "software engineer" };
    const results = vi.fn(async () => corrected);
    const test = resultsApp({ store: fullStore({ results }) });
    const response = await request(test.app).get("/api/jobs/results?q=sofware%20engineer");
    expect(response.status).toBe(200);
    expect(response.body.correctedQuery).toBe("software engineer");
    expect(results).toHaveBeenCalledExactlyOnceWith({ q: "sofware engineer", offset: 0 });
    const exact = resultsApp({ store: fullStore({ results: async () => ({ ...resultsBody, correctedQuery: undefined }) }) });
    const literal = await request(exact.app).get("/api/jobs/results?q=sofware%20engineer&exact=1");
    expect(literal.status).toBe(200);
    expect(literal.body.correctedQuery).toBeUndefined();
  });

  it("rejects a locationTotal larger than total as an invalid response (D-441, D-728)", async () => {
    const bad = { ...resultsBody, locationTotal: 2 };
    const test = resultsApp({ store: fullStore({ results: async () => bad }) });
    const response = await request(test.app).get("/api/jobs/results?loc=India");
    expect(response.status).toBe(500);
    expect(response.body).toEqual({ error: "We could not load jobs right now. Please try again." });
  });

  it("passes employment type, posted salary, verified referrer, industry and company filters (JOBS-filters-more)", async () => {
    const test = resultsApp();
    const response = await request(test.app).get("/api/jobs/results").query({
      company: ["stripe", "openai"], employmentType: "full_time", postedSalary: "posted",
      referrer: "verified", industry: " Technology ",
    });
    expect(response.status).toBe(200);
    expect(test.results).toHaveBeenCalledExactlyOnceWith({
      q: "", company: ["stripe", "openai"], employmentType: "full_time",
      postedSalary: "posted", referrer: "verified", industry: "Technology", offset: 0,
    });
  });

  it("normalizes default parameters and preserves a genuine empty response", async () => {
    const empty: JobsResultsResponse = { jobs: [], total: 0, facets: { locations: {}, workModes: {}, levels: {}, functions: {}, posted: {},
      employmentTypes: {}, postedSalary: {}, referrer: {}, industries: {} }, nextOffset: null };
    const results = vi.fn(async () => empty);
    const test = resultsApp({ store: fullStore({ results }) });
    const response = await request(test.app).get("/api/jobs/results");
    expect(response.status).toBe(200);
    expect(response.body).toEqual(empty);
    expect(results).toHaveBeenCalledExactlyOnceWith({ q: "", offset: 0 });
  });

  it("limits each client to 60/minute, ignores spoofed forwarding headers and recovers at the boundary", async () => {
    let now = 1_000;
    const test = resultsApp({ now: () => now });
    for (let index = 0; index < 60; index++) {
      expect((await request(test.app).get("/api/jobs/results").set("X-Forwarded-For", `203.0.113.${index + 1}`).set("CF-Connecting-IP", `198.51.100.${index + 1}`)).status).toBe(200);
    }
    const limited = await request(test.app).get("/api/jobs/results").set("X-Forwarded-For", "192.0.2.10");
    expect(limited.status).toBe(429);
    expect(limited.headers["retry-after"]).toBe("60");
    expect(limited.headers["cache-control"]).toBe("no-store");
    expect(test.results).toHaveBeenCalledTimes(60);
    now += 60_000;
    expect((await request(test.app).get("/api/jobs/results")).status).toBe(200);
    expect(test.results).toHaveBeenCalledTimes(61);
  });

  it.each([new storeModule.JobExplorerUnavailableError(), new Error("SQL failed for secret-query@example.test")])("reports unavailable reads safely, returns 503 and permits retry", async failure => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const results = vi.fn(async (): Promise<JobsResultsResponse> => { throw failure; });
    const test = resultsApp({ store: fullStore({ results }) });
    const failed = await request(test.app).get("/api/jobs/results?q=secret-query%40example.test");
    expect(failed.status).toBe(503);
    expect(failed.body).toEqual({ error: "We could not load jobs right now. Please try again." });
    expect(failed.headers["cache-control"]).toBe("no-store");
    expect(log).toHaveBeenCalledTimes(1);
    expect(test.reportError).toHaveBeenCalledTimes(1);
    const [reported, context] = test.reportError.mock.calls[0] ?? [];
    expect(reported).toBeInstanceOf(Error);
    expect(reported?.message).toBe("Job search results failed");
    expect(context).toEqual({ route: "/api/jobs/results", failure: expect.stringMatching(/^(?:unavailable|read_failed)$/) });
    expect(JSON.stringify(log.mock.calls) + JSON.stringify(test.reportError.mock.calls) + failed.text).not.toContain("secret-query");
    results.mockResolvedValue(resultsBody);
    expect((await request(test.app).get("/api/jobs/results")).status).toBe(200);
  });

  it.each([
    { ...resultsBody, total: -1 },
    { ...resultsBody, privateName: "Do not serialize" },
    { ...resultsBody, jobs: resultsBody.jobs.map(job => ({ ...job, applyUrl: "javascript:alert(1)" })) },
  ])("rejects invalid store output before serialization", async body => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const test = resultsApp({ store: fullStore({ results: async () => body }) });
    const response = await request(test.app).get("/api/jobs/results");
    expect(response.status).toBe(500);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.body).toEqual({ error: "We could not load jobs right now. Please try again." });
    expect(test.reportError).toHaveBeenCalledWith(expect.any(Error), { route: "/api/jobs/results", failure: "invalid_response" });
  });

  it("wins before a jobs/:id handler without changing the exact legacy jobs endpoint", async () => {
    const test = resultsApp();
    test.app.get("/api/jobs/:id", (_req, res) => res.status(418).json({ error: "Not a result route" }));
    registerPrivateReferralRoutes(test.app, baseDeps({ listJobs: async () => [{ id: 1, title: "Legacy role" }] }));
    expect((await request(test.app).get("/api/jobs/results")).body).toEqual(resultsBody);
    expect((await request(test.app).get("/api/jobs")).body).toEqual({ jobs: [{ id: 1, title: "Legacy role" }] });
  });
});

describe("GET /api/jobs/results with an oversized stored row (D-761)", () => {
  it("answers 200 with the job clamped to 20 locations instead of 503", async () => {
    const places = Array.from({ length: 23 }, (_, index) => `Place ${index + 1}`);
    const stored = JSON.stringify(places);
    const jobRow = {
      id: 91, companyId: 42, companySlug: "acme", companyName: "Acme", title: "Engineer", locations: stored,
      workMode: "remote", department: null, jobFunction: jobFunctionSchema.options[0], level: 5,
      applyUrl: "https://acme.example/careers/engineer", snippet: "Stored public snippet", publishedAt: null,
      employmentType: null, salaryMin: null, salaryMax: null, salaryCurrency: null, salaryPeriod: null,
    };
    const summary = {
      total: "1", location_total: null, updated_at: null, posted_salary: "0", referrer_count: "0",
      posted_day: "0", posted_week: "0", posted_month: "0",
      work_onsite: null, work_hybrid: null, work_remote: null, work_unknown: null,
      employment_full_time: "0", employment_part_time: "0", employment_contract: "0",
      employment_temporary: "0", employment_internship: "0",
    };
    const replies: object[] = [
      [[summary], []],
      [[{ locations: stored, workMode: "remote", count: "1" }], []],
      [[], []],
      [[], []],
      [[
        { facet: "levels", a: "5", b: "", count: "1" },
        { facet: "functions", a: jobFunctionSchema.options[0], b: "", count: "1" },
        { facet: "workModes", a: "remote", b: "", count: "1" },
      ], []],
      [[jobRow], []],
    ];
    let index = 0;
    const execute = vi.fn(async (): Promise<object> => replies[index++] ?? [[], []]);
    const snapshot = { execute, presentCompanyIds: async () => new Set<number>(), presentCompanyIdsAll: async () => new Set<number>() };
    const store = storeModule.createJobExplorerStore({
      database: async () => ({ readSnapshot: read => read(snapshot) }),
      now: () => new Date("2026-12-19T12:00:00.000Z"),
    });
    const app = express();
    registerJobExplorerRoutes(app, { store, enabled: () => true, reportError: vi.fn() });
    const response = await request(app).get("/api/jobs/results?workMode=remote&offset=0");
    expect(response.status).toBe(200);
    expect(response.body.jobs[0].locations).toEqual(places.slice(0, 20));
    expect(response.body.total).toBe(1);
  });
});

describe("GET /api/jobs/:id and /api/jobs/sitemap", () => {
  it("serves one open job by id and 404s a role that is closed, unlisted or unverified", async () => {
    const job = vi.fn(async (id: number) => (id === 91 ? resultsBody.jobs[0] : null));
    const app = express();
    registerJobExplorerRoutes(app, { store: fullStore({ job }), enabled: () => true });
    const found = await request(app).get("/api/jobs/91");
    expect(found.status).toBe(200);
    expect(found.body.job.id).toBe(91);
    expect(found.headers["cache-control"]).toBe("public, max-age=60");
    expect((await request(app).get("/api/jobs/92")).status).toBe(404);
    expect(job).toHaveBeenCalledWith(91);
    expect(job).toHaveBeenCalledWith(92);
  });

  // JOBS-workday-work-mode (#5730): an unknown-mode Workday job starts a bounded background detail read; the
  // response never waits on Workday, and a stated mode or a non-answer starts nothing.
  it("starts the background Workday detail read for an unknown-mode job and answers without waiting", async () => {
    const unknown = {
      ...resultsBody.jobs[0], id: 95, workMode: "unknown" as const,
      applyUrl: "https://genpact.wd108.myworkdayjobs.com/en-US/External_Careers/job/Malaysia/Role_JR1",
    };
    const resolveWorkdayMode = vi.fn(() => new Promise<void>(() => {}));
    const app = express();
    registerJobExplorerRoutes(app, { store: fullStore({ job: async () => unknown }), enabled: () => true, resolveWorkdayMode });
    const response = await request(app).get("/api/jobs/95");
    expect(response.status).toBe(200);
    expect(response.body.job.workMode).toBe("unknown");
    expect(resolveWorkdayMode).toHaveBeenCalledWith(95, unknown.applyUrl);
  });

  it("does not start a detail read for a stated mode", async () => {
    const resolveWorkdayMode = vi.fn();
    const app = express();
    registerJobExplorerRoutes(app, { store: fullStore({ job: async () => resultsBody.jobs[0] }), enabled: () => true, resolveWorkdayMode });
    expect((await request(app).get("/api/jobs/91")).status).toBe(200);
    expect(resolveWorkdayMode).not.toHaveBeenCalled();
  });

  it("rejects a non-numeric id before reading the store", async () => {
    const job = vi.fn(async () => null);
    const app = express();
    registerJobExplorerRoutes(app, { store: fullStore({ job }), enabled: () => true });
    for (const id of ["abc", "0", "-3", "1.5"]) {
      expect((await request(app).get(`/api/jobs/${id}`)).status, id).toBe(400);
    }
    expect(job).not.toHaveBeenCalled();
  });

  it("serves the sitemap page with the released page size and a one-hour cache", async () => {
    const sitemapPage = vi.fn(async (page: number) => ({ total: 12, jobs: page === 0 ? [{ id: 91, lastmod: "2026-12-11" }] : [] }));
    const app = express();
    registerJobExplorerRoutes(app, { store: fullStore({ sitemapPage }), enabled: () => true });
    const response = await request(app).get("/api/jobs/sitemap?page=0");
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ total: 12, page: 0, pageSize: storeModule.JOB_SITEMAP_PAGE_SIZE, jobs: [{ id: 91, lastmod: "2026-12-11" }] });
    expect(response.headers["cache-control"]).toBe("public, max-age=3600");
    expect(sitemapPage).toHaveBeenCalledWith(0);
  });

  // JOBS-sitemap-split (D-60000): sitemapPage now reads the true eligible total (past the old
  // 50,000 cap); the JSON route stays bounded to pages 0..JOB_SITEMAP_JSON_MAX_PAGE and 400s past it.
  it("reports the true eligible total and keeps /api/jobs/sitemap bounded to its documented page range", async () => {
    const sitemapPage = vi.fn(async (_page: number) => ({ total: 51_778, jobs: [] }));
    const app = express();
    registerJobExplorerRoutes(app, { store: fullStore({ sitemapPage }), enabled: () => true });
    const last = await request(app).get(`/api/jobs/sitemap?page=${JOB_SITEMAP_JSON_MAX_PAGE}`);
    expect(last.status).toBe(200);
    expect(last.body).toEqual({ total: 51_778, page: JOB_SITEMAP_JSON_MAX_PAGE, pageSize: storeModule.JOB_SITEMAP_PAGE_SIZE, jobs: [] });
    expect(JOB_SITEMAP_JSON_MAX_PAGE).toBe(100);
    const over = await request(app).get(`/api/jobs/sitemap?page=${JOB_SITEMAP_JSON_MAX_PAGE + 1}`);
    expect(over.status).toBe(400);
    expect(over.body).toEqual({ error: "Invalid sitemap page" });
    expect((await request(app).get("/api/jobs/sitemap?page=-1")).status).toBe(400);
    expect(sitemapPage).toHaveBeenCalledTimes(1);
    expect(sitemapPage).toHaveBeenCalledWith(JOB_SITEMAP_JSON_MAX_PAGE);
  });

  it("keeps the sitemap path off the id route and reports a failed read as 503", async () => {
    const job = vi.fn(async () => null);
    const app = express();
    registerJobExplorerRoutes(app, {
      store: fullStore({ job, sitemapPage: async () => { throw new storeModule.JobExplorerUnavailableError(); } }),
      enabled: () => true, reportError: vi.fn(),
    });
    expect((await request(app).get("/api/jobs/sitemap")).status).toBe(503);
    expect(job).not.toHaveBeenCalled();
  });

  it("stays 404 when the source switch is off", async () => {
    const app = express();
    registerJobExplorerRoutes(app, { store: fullStore(), enabled: () => false });
    expect((await request(app).get("/api/jobs/91")).status).toBe(404);
    expect((await request(app).get("/api/jobs/sitemap")).status).toBe(404);
  });
});

describe("GET /api/jobs/:id failure", () => {
  it("names the job in the captured context, so the next alert identifies it", async () => {
    const reportError = vi.fn();
    const app = express();
    registerJobExplorerRoutes(app, {
      store: fullStore({ job: async () => { throw new storeModule.JobExplorerUnavailableError(); } }),
      enabled: () => true,
      reportError,
    });
    const response = await request(app).get("/api/jobs/458235");
    expect(response.status).toBe(503);
    expect(reportError).toHaveBeenCalledWith(expect.any(Error), expect.objectContaining({ route: "/api/jobs/:id", failure: "unavailable", jobId: 458235 }));
  });
});

describe("D-770 inline place split", () => {
  it("accepts locDefault=1 and returns the additive split fields", async () => {
    const splitBody = { ...resultsBody, splitQuery: "Engineer", splitLocation: "Bengaluru" };
    const results = vi.fn(async () => splitBody);
    const test = resultsApp({ store: fullStore({ results }) });
    const response = await request(test.app).get("/api/jobs/results").query({ q: "Engineer in Bengaluru", location: "India", locDefault: "1" });
    expect(response.status).toBe(200);
    expect(results).toHaveBeenCalledExactlyOnceWith({ q: "Engineer in Bengaluru", location: "India", locDefault: "1", offset: 0 });
    expect(response.body.splitQuery).toBe("Engineer");
    expect(response.body.splitLocation).toBe("Bengaluru");
  });

  it("rejects an invalid locDefault without reads", async () => {
    const test = resultsApp();
    const response = await request(test.app).get("/api/jobs/results?locDefault=true");
    expect(response.status).toBe(400);
    expect(test.results).not.toHaveBeenCalled();
  });
});

describe("SEARCH-in-the-place-query (D-837): the route returns the same jobs for 'in the' and explicit locations", () => {
  it.each([
    ["engineer in the united states", "united states"],
    ["engineer in the uk", "uk"],
  ] as const)("q=%j matches q=engineer&location=%j with splitQuery engineer", async (q, place) => {
    const results = vi.fn(async (input: Parameters<storeModule.JobExplorerStore["results"]>[0]): Promise<JobsResultsResponse> => {
      const split = input.location ? null : await splitTrailingLocation(input.q ?? "");
      const effectiveQuery = split ? split.query : (input.q ?? "");
      const effectiveLocation = input.location ?? split?.location;
      const matches = effectiveQuery === "engineer" && effectiveLocation === place;
      return {
        ...resultsBody,
        jobs: matches ? resultsBody.jobs : [],
        total: matches ? 1 : 0,
        ...(split ? { splitQuery: split.query, splitLocation: split.location } : {}),
      };
    });
    const test = resultsApp({ store: fullStore({ results }) });
    const inline = await request(test.app).get("/api/jobs/results").query({ q });
    const explicit = await request(test.app).get("/api/jobs/results").query({ q: "engineer", location: place });
    expect(inline.status).toBe(200);
    expect(explicit.status).toBe(200);
    expect(inline.body.splitQuery).toBe("engineer");
    expect(inline.body.splitLocation).toBe(place);
    expect(inline.body.jobs).toEqual(explicit.body.jobs);
    expect(inline.body.total).toBe(explicit.body.total);
  });

  it.each([
    ["jobs in the uk", "jobs in uk", "uk"],
    ["jobs in the united states", "jobs in united states", "united states"],
  ] as const)("q=%j answers the same place-only jobs as q=%j with splitLocation %j", async (q, explicitQ, place) => {
    const results = vi.fn(async (input: Parameters<storeModule.JobExplorerStore["results"]>[0]): Promise<JobsResultsResponse> => {
      const split = input.location ? null : await splitTrailingLocation(input.q ?? "");
      const only = split ? placeOnlyJobQuery(input.q ?? "", split.location) : null;
      const effectiveQuery = only ? "" : split ? split.query : (input.q ?? "");
      const effectiveLocation = input.location ?? only?.place ?? split?.location;
      const matches = effectiveQuery === "" && effectiveLocation === place;
      return {
        ...resultsBody,
        jobs: matches ? resultsBody.jobs : [],
        total: matches ? 1 : 0,
        ...(only ? { splitPlaceOnly: true as const, splitLocation: only.place } : split ? { splitQuery: split.query, splitLocation: split.location } : {}),
      };
    });
    const test = resultsApp({ store: fullStore({ results }) });
    const inline = await request(test.app).get("/api/jobs/results").query({ q });
    const explicit = await request(test.app).get("/api/jobs/results").query({ q: explicitQ });
    expect(inline.status).toBe(200);
    expect(explicit.status).toBe(200);
    expect(inline.body.splitPlaceOnly).toBe(true);
    expect(inline.body.splitLocation).toBe(place);
    expect(inline.body).not.toHaveProperty("splitQuery");
    expect(inline.body.jobs).toEqual(explicit.body.jobs);
    expect(inline.body.total).toBe(explicit.body.total);
  });
});

describe("SEARCH-role-jobs-query (D-783): role-query split fields", () => {
  it("returns an additive splitQuery without splitWorkMode in the strict response", async () => {
    const results = vi.fn(async () => ({ ...resultsBody, splitQuery: "engineer", total: 10 }));
    const test = resultsApp({ store: fullStore({ results }) });
    const response = await request(test.app).get("/api/jobs/results").query({ q: "engineer jobs" });
    expect(response.status).toBe(200);
    expect(results).toHaveBeenCalledExactlyOnceWith({ q: "engineer jobs", offset: 0 });
    expect(response.body.splitQuery).toBe("engineer");
    expect(response.body.splitWorkMode).toBeUndefined();
    expect(response.body.total).toBe(10);
  });

  it("passes exact=1 to the store and skips the split", async () => {
    const results = vi.fn(async () => resultsBody);
    const test = resultsApp({ store: fullStore({ results }) });
    const response = await request(test.app).get("/api/jobs/results").query({ q: "engineer jobs", exact: "1" });
    expect(response.status).toBe(200);
    expect(results).toHaveBeenCalledExactlyOnceWith({ q: "engineer jobs", exact: "1", offset: 0 });
    expect(response.body.splitQuery).toBeUndefined();
  });
});

describe("SEARCH-jobs-in-place-query (D-795): place-only split fields", () => {
  it("returns additive splitPlaceOnly with splitLocation and no splitQuery", async () => {
    const splitBody = { ...resultsBody, splitPlaceOnly: true as const, splitLocation: "bengaluru", total: 908 };
    const results = vi.fn(async () => splitBody);
    const test = resultsApp({ store: fullStore({ results }) });
    const response = await request(test.app).get("/api/jobs/results").query({ q: "jobs in bengaluru", location: "India", locDefault: "1" });
    expect(response.status).toBe(200);
    expect(results).toHaveBeenCalledExactlyOnceWith({ q: "jobs in bengaluru", location: "India", locDefault: "1", offset: 0 });
    expect(response.body.splitPlaceOnly).toBe(true);
    expect(response.body.splitLocation).toBe("bengaluru");
    expect(response.body).not.toHaveProperty("splitQuery");
    expect(response.body.total).toBe(908);
  });

  it("returns splitPlaceOnly with splitWorkMode remote for a remote place", async () => {
    const splitBody = { ...resultsBody, splitPlaceOnly: true as const, splitWorkMode: "remote" as const, total: 4713 };
    const test = resultsApp({ store: fullStore({ results: async () => splitBody }) });
    const response = await request(test.app).get("/api/jobs/results").query({ q: "jobs in remote" });
    expect(response.status).toBe(200);
    expect(response.body.splitPlaceOnly).toBe(true);
    expect(response.body.splitWorkMode).toBe("remote");
    expect(response.body).not.toHaveProperty("splitLocation");
  });

  it("refuses a place-only response that also carries splitQuery", async () => {
    const bad = { ...resultsBody, splitPlaceOnly: true, splitLocation: "bengaluru", splitQuery: "jobs" };
    const test = resultsApp({ store: fullStore({ results: async () => bad as JobsResultsResponse }) });
    const response = await request(test.app).get("/api/jobs/results").query({ q: "jobs in bengaluru" });
    expect(response.status).toBe(500);
  });
});

describe("SEARCH-short-country-jobs-query (D-888): uk jobs and remote jobs uk reach the real store", () => {
  it.each([
    ["uk jobs", { splitPlaceOnly: true as const, splitLocation: "uk", total: 1396 }],
    ["us jobs", { splitPlaceOnly: true as const, splitLocation: "us", total: 15762 }],
    ["remote jobs uk", { splitWorkMode: "remote" as const, splitLocation: "uk", total: 178 }],
  ] as const)("%j passes through unchanged with the strict response", async (q, split) => {
    const results = vi.fn(async () => ({ ...resultsBody, ...split }));
    const test = resultsApp({ store: fullStore({ results }) });
    const response = await request(test.app).get("/api/jobs/results").query({ q });
    expect(response.status).toBe(200);
    expect(results).toHaveBeenCalledExactlyOnceWith({ q, offset: 0 });
    expect(response.body).toMatchObject(split);
    expect(response.body).not.toHaveProperty("splitQuery");
  });
});

describe("SEARCH-employment-type-query (D-789): part time and full time reach the real store with no split", () => {
  const jobRow = {
    id: 91, companyId: 42, companySlug: "acme", companyName: "Acme", title: "Part Time - Advanced Practice Provider", locations: '["Remote"]',
    workMode: "remote", department: null, jobFunction: jobFunctionSchema.options[0], level: 5,
    applyUrl: "https://acme.example/careers/part-time", snippet: "Stored public snippet", publishedAt: null,
    employmentType: null, salaryMin: null, salaryMax: null, salaryCurrency: null, salaryPeriod: null,
  };
  function liveStore(total: number) {
    const summary = {
      total: String(total), location_total: null, updated_at: null, posted_salary: "0", referrer_count: "0",
      posted_day: "0", posted_week: "0", posted_month: "0",
      work_onsite: "0", work_hybrid: "0", work_remote: "0", work_unknown: "0",
      employment_full_time: null, employment_part_time: null, employment_contract: null,
      employment_temporary: null, employment_internship: null,
    };
    const replies: object[] = [
      [[summary], []],
      [[], []],
      [[], []],
      [[], []],
      [[], []],
      [[jobRow], []],
    ];
    let index = 0;
    const execute = vi.fn(async (): Promise<object> => replies[index++] ?? [[], []]);
    const snapshot = { execute, presentCompanyIds: async () => new Set<number>(), presentCompanyIdsAll: async () => new Set<number>() };
    const store = storeModule.createJobExplorerStore({
      database: async () => ({ readSnapshot: read => read(snapshot) }),
      now: () => new Date("2026-12-20T12:00:00.000Z"),
    });
    const app = express();
    registerJobExplorerRoutes(app, { store, enabled: () => true, reportError: vi.fn() });
    return app;
  }

  it("q=part time answers total 209 with the part_time split and no query or place split", async () => {
    const response = await request(liveStore(209)).get("/api/jobs/results").query({ q: "part time" });
    expect(response.status).toBe(200);
    expect(response.body.total).toBe(209);
    expect(response.body.splitEmploymentType).toBe("part_time");
    expect(response.body).not.toHaveProperty("splitQuery");
    expect(response.body).not.toHaveProperty("splitLocation");
  });

  it("q=full time answers total 173 with the full_time split and no query or place split", async () => {
    const response = await request(liveStore(173)).get("/api/jobs/results").query({ q: "full time" });
    expect(response.status).toBe(200);
    expect(response.body.total).toBe(173);
    expect(response.body.splitEmploymentType).toBe("full_time");
    expect(response.body).not.toHaveProperty("splitQuery");
    expect(response.body).not.toHaveProperty("splitLocation");
  });
});

describe("SEARCH-new-grad-query (D-810): new grad reaches the real store with no split", () => {
  const newGradRow = {
    id: 91, companyId: 42, companySlug: "acme", companyName: "Acme", title: "New Grad Software Engineer", locations: '["India"]',
    workMode: "hybrid", department: null, jobFunction: jobFunctionSchema.options[0], level: 5,
    applyUrl: "https://acme.example/careers/new-grad", snippet: "Stored public snippet", publishedAt: null,
    employmentType: null, salaryMin: null, salaryMax: null, salaryCurrency: null, salaryPeriod: null,
  };
  const engineerRow = { ...newGradRow, id: 92, title: "Engineer", applyUrl: "https://acme.example/careers/engineer" };
  const usNewGradRow = { ...newGradRow, locations: '["United States"]' };

  function liveStore(total: number, jobRow: object = newGradRow, vocabulary: object[] = [{ locations: '["India"]', workMode: "hybrid" }]) {
    const summary = {
      total: String(total), location_total: String(total), updated_at: null, posted_salary: "0", referrer_count: "0",
      posted_day: "0", posted_week: "0", posted_month: "0",
      work_onsite: "0", work_hybrid: "0", work_remote: "0", work_unknown: "0",
      employment_full_time: "0", employment_part_time: "0", employment_contract: "0",
      employment_temporary: "0", employment_internship: "0",
    };
    const replies: object[] = [
      [[summary], []],
      [[], []],
      [[], []],
      [[], []],
      [[], []],
      [[jobRow], []],
    ];
    let index = 0;
    const execute = vi.fn(async (statement: SQL): Promise<object> => {
      const sqlText = new MySqlDialect().sqlToQuery(statement).sql;
      if (sqlText.includes("LOWER(TRIM(c.name)) =")) return [[], []];
      if (sqlText.includes("SELECT DISTINCT j.locations")) return [vocabulary, []];
      return replies[index++] ?? [[], []];
    });
    const snapshot = { execute, presentCompanyIds: async () => new Set<number>(), presentCompanyIdsAll: async () => new Set<number>() };
    const store = storeModule.createJobExplorerStore({
      database: async () => ({ readSnapshot: read => read(snapshot) }),
      now: () => new Date("2026-12-20T12:00:00.000Z"),
    });
    const app = express();
    registerJobExplorerRoutes(app, { store, enabled: () => true, reportError: vi.fn() });
    return app;
  }

  it("D-810: q=new grad answers total 142 with no split fields", async () => {
    const response = await request(liveStore(142)).get("/api/jobs/results").query({ q: "new grad" });
    expect(response.status).toBe(200);
    expect(response.body.total).toBe(142);
    expect(response.body.jobs[0].title).toBe("New Grad Software Engineer");
    expect(response.body).not.toHaveProperty("splitQuery");
    expect(response.body).not.toHaveProperty("splitLocation");
  });

  it("D-810: q=engineer mid answers the same as q=engineer with no split", async () => {
    const mid = await request(liveStore(11_869, engineerRow)).get("/api/jobs/results").query({ q: "engineer mid" });
    const plain = await request(liveStore(11_869, engineerRow)).get("/api/jobs/results").query({ q: "engineer" });
    expect(mid.status).toBe(200);
    expect(mid.body.total).toBe(plain.body.total);
    expect(mid.body.jobs).toEqual(plain.body.jobs);
    expect(mid.body).not.toHaveProperty("splitQuery");
    expect(mid.body).not.toHaveProperty("splitLocation");
  });

  it("D-810: q=new grad&loc=United States keeps the explicit location with no split", async () => {
    const free = await request(liveStore(142, usNewGradRow)).get("/api/jobs/results").query({ q: "new grad" });
    const located = await request(liveStore(142, usNewGradRow, [{ locations: '["United States"]', workMode: "hybrid" }]))
      .get("/api/jobs/results").query({ q: "new grad", loc: "United States" });
    expect(free.status).toBe(200);
    expect(located.status).toBe(200);
    expect(located.body.total).toBe(142);
    expect(located.body.jobs.map((job: { id: number }) => job.id)).toEqual(free.body.jobs.map((job: { id: number }) => job.id));
    expect(located.body).not.toHaveProperty("splitQuery");
    expect(located.body).not.toHaveProperty("splitLocation");
  });

  it("D-810: q=new grad in india still splits the place India", async () => {
    const response = await request(liveStore(1)).get("/api/jobs/results").query({ q: "new grad in india" });
    expect(response.status).toBe(200);
    expect(response.body.splitQuery).toBe("new grad");
    expect(response.body.splitLocation).toBe("india");
  });
});

describe("SEARCH-common-word-place-split (D-829): common job-search words reach the real store with no split", () => {
  const socialRow = {
    id: 92, companyId: 42, companySlug: "acme", companyName: "Acme", title: "Social Media Manager", locations: '["Remote"]',
    workMode: "remote", department: null, jobFunction: jobFunctionSchema.options[0], level: 5,
    applyUrl: "https://acme.example/careers/social-media", snippet: "Stored public snippet", publishedAt: null,
    employmentType: null, salaryMin: null, salaryMax: null, salaryCurrency: null, salaryPeriod: null,
  };
  function commonWordStore(total: number, options: { wholeCompany?: boolean; vocabulary?: object[] } = {}) {
    const summary = {
      total: String(total), location_total: null, updated_at: null, posted_salary: "0", referrer_count: "0",
      posted_day: "0", posted_week: "0", posted_month: "0",
      work_onsite: "0", work_hybrid: "0", work_remote: "0", work_unknown: "0",
      employment_full_time: "0", employment_part_time: "0", employment_contract: "0",
      employment_temporary: "0", employment_internship: "0",
    };
    const replies: object[] = [
      ...(options.wholeCompany ? [[[], []]] : []),
      ...(options.vocabulary ? [[options.vocabulary, []]] : []),
      [[summary], []],
      [[], []],
      [[], []],
      [[], []],
      [[], []],
      [[socialRow], []],
    ];
    let index = 0;
    const execute = vi.fn(async (): Promise<object> => replies[index++] ?? [[], []]);
    const snapshot = { execute, presentCompanyIds: async () => new Set<number>(), presentCompanyIdsAll: async () => new Set<number>() };
    const store = storeModule.createJobExplorerStore({
      database: async () => ({ readSnapshot: read => read(snapshot) }),
      now: () => new Date("2026-12-20T12:00:00.000Z"),
    });
    const app = express();
    registerJobExplorerRoutes(app, { store, enabled: () => true, reportError: vi.fn() });
    return app;
  }

  it.each([
    ["social media", 38],
    ["data center", 99],
    ["dev ops", 81],
  ] as const)("q=%j answers total %i with no splitQuery or splitLocation", async (q, total) => {
    const response = await request(commonWordStore(total)).get("/api/jobs/results").query({ q });
    expect(response.status).toBe(200);
    expect(response.body.total).toBe(total);
    expect(response.body.jobs.map((job: { id: number }) => job.id)).toEqual([92]);
    expect(response.body).not.toHaveProperty("splitQuery");
    expect(response.body).not.toHaveProperty("splitLocation");
  });

  it("q=social media answers the same catalog jobs as the same query with an explicit location", async () => {
    const plain = await request(commonWordStore(38)).get("/api/jobs/results").query({ q: "social media" });
    const located = await request(commonWordStore(38, { vocabulary: [{ locations: '["India"]', workMode: "hybrid" }] })).get("/api/jobs/results").query({ q: "social media", location: "India" });
    expect(plain.status).toBe(200);
    expect(located.status).toBe(200);
    expect(plain.body.jobs.map((job: { id: number }) => job.id)).toEqual(located.body.jobs.map((job: { id: number }) => job.id));
    expect(plain.body).not.toHaveProperty("splitQuery");
    expect(plain.body).not.toHaveProperty("splitLocation");
  });

  it("q=social media in india still splits the place India", async () => {
    const response = await request(commonWordStore(10, { wholeCompany: true, vocabulary: [{ locations: '["India"]', workMode: "hybrid" }] })).get("/api/jobs/results").query({ q: "social media in india" });
    expect(response.status).toBe(200);
    expect(response.body.splitQuery).toBe("social media");
    expect(response.body.splitLocation).toBe("india");
  });
});

describe("SEARCH-bare-place-query (D-862): bare multi-word places reach the real store as the place's jobs", () => {
  const sfRow = {
    id: 93, companyId: 42, companySlug: "acme", companyName: "Acme", title: "Software Engineer", locations: '["San Francisco"]',
    workMode: "onsite", department: null, jobFunction: jobFunctionSchema.options[0], level: 5,
    applyUrl: "https://acme.example/careers/software-engineer", snippet: "Stored public snippet", publishedAt: null,
    employmentType: null, salaryMin: null, salaryMax: null, salaryCurrency: null, salaryPeriod: null,
  };
  function barePlaceStore(total: number) {
    const summary = {
      total: String(total), location_total: String(total), updated_at: null, posted_salary: "0", referrer_count: "0",
      posted_day: "0", posted_week: "0", posted_month: "0",
      work_onsite: "0", work_hybrid: "0", work_remote: "0", work_unknown: "0",
      employment_full_time: "0", employment_part_time: "0", employment_contract: "0",
      employment_temporary: "0", employment_internship: "0",
    };
    const replies: object[] = [
      [[summary], []],
      [[], []],
      [[], []],
      [[], []],
      [[], []],
      [[sfRow], []],
    ];
    let index = 0;
    const execute = vi.fn(async (statement: SQL): Promise<object> => {
      const sqlText = new MySqlDialect().sqlToQuery(statement).sql;
      if (sqlText.includes("LOWER(TRIM(c.name)) =")) return [[], []];
      if (sqlText.includes("SELECT DISTINCT j.locations")) return [[{ locations: '["San Francisco"]', workMode: "onsite" }], []];
      return replies[index++] ?? [[], []];
    });
    const snapshot = { execute, presentCompanyIds: async () => new Set<number>(), presentCompanyIdsAll: async () => new Set<number>() };
    const store = storeModule.createJobExplorerStore({
      database: async () => ({ readSnapshot: read => read(snapshot) }),
      now: () => new Date("2026-12-20T12:00:00.000Z"),
    });
    const app = express();
    registerJobExplorerRoutes(app, { store, enabled: () => true, reportError: vi.fn() });
    return app;
  }

  it.each([
    ["san francisco", "san francisco", 4665],
    ["new york", "new york", 3423],
    ["los angeles", "los angeles", 144],
    ["bay area", "bay area", 4665],
  ] as const)("q=%j answers the place's jobs with splitPlaceOnly, splitLocation %j and no splitQuery", async (q, place, total) => {
    const response = await request(barePlaceStore(total)).get("/api/jobs/results").query({ q });
    expect(response.status).toBe(200);
    expect(response.body.total).toBe(total);
    expect(response.body.splitPlaceOnly).toBe(true);
    expect(response.body.splitLocation).toBe(place);
    expect(response.body).not.toHaveProperty("splitQuery");
  });

  it("q=san francisco answers the same total and jobs as q=jobs in san francisco", async () => {
    const bare = await request(barePlaceStore(4665)).get("/api/jobs/results").query({ q: "san francisco" });
    const jobsIn = await request(barePlaceStore(4665)).get("/api/jobs/results").query({ q: "jobs in san francisco" });
    expect(bare.status).toBe(200);
    expect(jobsIn.status).toBe(200);
    expect(bare.body.total).toBe(jobsIn.body.total);
    expect(bare.body.jobs).toEqual(jobsIn.body.jobs);
    expect(bare.body.splitPlaceOnly).toBe(true);
    expect(bare.body.splitLocation).toBe("san francisco");
  });
});

describe("SEARCH-place-alias-group-split (D-897): bay area queries reach the real store as the place's jobs", () => {
  const sfRow = {
    id: 94, companyId: 42, companySlug: "acme", companyName: "Acme", title: "Software Engineer", locations: '["San Francisco"]',
    workMode: "hybrid", department: null, jobFunction: jobFunctionSchema.options[0], level: 5,
    applyUrl: "https://acme.example/careers/software-engineer", snippet: "Stored public snippet", publishedAt: null,
    employmentType: null, salaryMin: null, salaryMax: null, salaryCurrency: null, salaryPeriod: null,
  };
  function bayAreaStore(total: number, mode?: "hybrid" | "onsite" | "remote") {
    const summary = {
      total: String(total), location_total: String(total), updated_at: null, posted_salary: "0", referrer_count: "0",
      posted_day: "0", posted_week: "0", posted_month: "0",
      work_onsite: mode ? null : "0", work_hybrid: mode ? null : "0", work_remote: mode ? null : "0", work_unknown: mode ? null : "0",
      employment_full_time: "0", employment_part_time: "0", employment_contract: "0",
      employment_temporary: "0", employment_internship: "0",
    };
    const union = [
      { facet: "levels", a: "5", b: "", count: 10 },
      { facet: "functions", a: jobFunctionSchema.options[0], b: "", count: 10 },
      ...(mode ? [{ facet: "workModes", a: mode, b: "", count: 10 }] : []),
    ];
    const replies: object[] = [
      [[summary], []],
      [[], []],
      [[], []],
      [[], []],
      [union, []],
      [[sfRow], []],
    ];
    let index = 0;
    const execute = vi.fn(async (statement: SQL): Promise<object> => {
      const sqlText = new MySqlDialect().sqlToQuery(statement).sql;
      if (sqlText.includes("LOWER(TRIM(c.name)) =")) return [[], []];
      if (sqlText.includes("SELECT DISTINCT j.locations")) return [[{ locations: '["San Francisco"]', workMode: mode ?? "hybrid" }], []];
      return replies[index++] ?? [[], []];
    });
    const snapshot = { execute, presentCompanyIds: async () => new Set<number>(), presentCompanyIdsAll: async () => new Set<number>() };
    const store = storeModule.createJobExplorerStore({
      database: async () => ({ readSnapshot: read => read(snapshot) }),
      now: () => new Date("2026-12-20T12:00:00.000Z"),
    });
    const app = express();
    registerJobExplorerRoutes(app, { store, enabled: () => true, reportError: vi.fn() });
    return app;
  }

  it.each([
    ["bay area hybrid jobs", "hybrid", 247],
    ["bay area onsite jobs", "onsite", 4139],
  ] as const)("q=%j answers 200 with splitWorkMode %j and splitLocation bay area", async (q, mode, total) => {
    const response = await request(bayAreaStore(total, mode)).get("/api/jobs/results").query({ q });
    expect(response.status).toBe(200);
    expect(response.body.total).toBe(total);
    expect(response.body.splitWorkMode).toBe(mode);
    expect(response.body.splitLocation).toBe("bay area");
    expect(response.body).not.toHaveProperty("splitQuery");
  });

  it("q=bay area remote jobs answers 200 with splitWorkMode remote and splitLocation bay area", async () => {
    const response = await request(bayAreaStore(276, "remote")).get("/api/jobs/results").query({ q: "bay area remote jobs" });
    expect(response.status).toBe(200);
    expect(response.body.total).toBe(276);
    expect(response.body.splitWorkMode).toBe("remote");
    expect(response.body.splitLocation).toBe("bay area");
    expect(response.body).not.toHaveProperty("splitQuery");
  });

  it("q=engineer in bay area answers the same jobs as q=engineer&location=bay area", async () => {
    const inline = await request(bayAreaStore(1790)).get("/api/jobs/results").query({ q: "engineer in bay area" });
    const explicit = await request(bayAreaStore(1790)).get("/api/jobs/results").query({ q: "engineer", location: "bay area" });
    expect(inline.status).toBe(200);
    expect(explicit.status).toBe(200);
    expect(inline.body.splitQuery).toBe("engineer");
    expect(inline.body.splitLocation).toBe("bay area");
    expect(inline.body.jobs).toEqual(explicit.body.jobs);
    expect(inline.body.total).toBe(explicit.body.total);
  });
});

describe("SEARCH-abbreviation-place-alias (D-876): two-letter job-title abbreviations reach the real store with no split", () => {
  const qaRow = {
    id: 93, companyId: 42, companySlug: "acme", companyName: "Acme", title: "QA Engineer", locations: '["Remote"]',
    workMode: "remote", department: null, jobFunction: jobFunctionSchema.options[0], level: 5,
    applyUrl: "https://acme.example/careers/qa-engineer", snippet: "Stored public snippet", publishedAt: null,
    employmentType: null, salaryMin: null, salaryMax: null, salaryCurrency: null, salaryPeriod: null,
  };
  function abbreviationStore(total: number, options: { wholeCompany?: boolean; vocabulary?: object[] } = {}) {
    const summary = {
      total: String(total), location_total: null, updated_at: null, posted_salary: "0", referrer_count: "0",
      posted_day: "0", posted_week: "0", posted_month: "0",
      work_onsite: "0", work_hybrid: "0", work_remote: "0", work_unknown: "0",
      employment_full_time: "0", employment_part_time: "0", employment_contract: "0",
      employment_temporary: "0", employment_internship: "0",
    };
    const replies: object[] = [
      ...(options.wholeCompany ? [[[], []]] : []),
      ...(options.vocabulary ? [[options.vocabulary, []]] : []),
      [[summary], []],
      [[], []],
      [[], []],
      [[], []],
      [[], []],
      [[qaRow], []],
    ];
    let index = 0;
    const execute = vi.fn(async (): Promise<object> => replies[index++] ?? [[], []]);
    const snapshot = { execute, presentCompanyIds: async () => new Set<number>(), presentCompanyIdsAll: async () => new Set<number>() };
    const store = storeModule.createJobExplorerStore({
      database: async () => ({ readSnapshot: read => read(snapshot) }),
      now: () => new Date("2026-12-20T12:00:00.000Z"),
    });
    const app = express();
    registerJobExplorerRoutes(app, { store, enabled: () => true, reportError: vi.fn() });
    return app;
  }

  it.each([
    ["qa engineer", 261],
    ["ai engineer", 1172],
    ["hr manager", 58],
    ["bi analyst", 2],
    ["pr manager", 7],
    ["sr software engineer", 261],
    ["sr engineer", 1172],
    ["ba analyst", 2],
    ["ba manager", 7],
  ] as const)("q=%j answers total %i with no splitQuery or splitLocation", async (q, total) => {
    const response = await request(abbreviationStore(total)).get("/api/jobs/results").query({ q });
    expect(response.status).toBe(200);
    expect(response.body.total).toBe(total);
    expect(response.body.jobs.map((job: { id: number }) => job.id)).toEqual([93]);
    expect(response.body).not.toHaveProperty("splitQuery");
    expect(response.body).not.toHaveProperty("splitLocation");
  });

  it("q=qa engineer answers the same catalog jobs as the same query with an explicit location", async () => {
    const plain = await request(abbreviationStore(261)).get("/api/jobs/results").query({ q: "qa engineer" });
    const located = await request(abbreviationStore(261, { vocabulary: [{ locations: '["India"]', workMode: "hybrid" }] })).get("/api/jobs/results").query({ q: "qa engineer", location: "India" });
    expect(plain.status).toBe(200);
    expect(located.status).toBe(200);
    expect(plain.body.jobs.map((job: { id: number }) => job.id)).toEqual(located.body.jobs.map((job: { id: number }) => job.id));
    expect(plain.body).not.toHaveProperty("splitQuery");
    expect(plain.body).not.toHaveProperty("splitLocation");
  });

  it("q=qa engineer in london still splits the place London", async () => {
    const response = await request(abbreviationStore(10, { wholeCompany: true, vocabulary: [{ locations: '["India"]', workMode: "hybrid" }] })).get("/api/jobs/results").query({ q: "qa engineer in london" });
    expect(response.status).toBe(200);
    expect(response.body.splitQuery).toBe("qa engineer");
    expect(response.body.splitLocation).toBe("london");
  });

  it("q=sr software engineer and q=ba analyst answer the same jobs as senior software engineer and business analyst", async () => {
    for (const [short, long] of [["sr software engineer", "senior software engineer"], ["ba analyst", "business analyst"]] as const) {
      const abbreviated = await request(abbreviationStore(261)).get("/api/jobs/results").query({ q: short });
      const spelled = await request(abbreviationStore(261)).get("/api/jobs/results").query({ q: long });
      expect(abbreviated.status, short).toBe(200);
      expect(spelled.status, long).toBe(200);
      expect(abbreviated.body.jobs.map((job: { id: number }) => job.id), short).toEqual(spelled.body.jobs.map((job: { id: number }) => job.id));
      expect(abbreviated.body, short).not.toHaveProperty("splitQuery");
      expect(abbreviated.body, short).not.toHaveProperty("splitLocation");
    }
  });

  it("q=sr engineer in london still splits the place London", async () => {
    const response = await request(abbreviationStore(10, { wholeCompany: true, vocabulary: [{ locations: '["India"]', workMode: "hybrid" }] })).get("/api/jobs/results").query({ q: "sr engineer in london" });
    expect(response.status).toBe(200);
    expect(response.body.splitQuery).toBe("sr engineer");
    expect(response.body.splitLocation).toBe("london");
  });
});

describe("SEARCH-tech-word-place-alias (D-931): tech-skill and role words are never a leading or trailing place", () => {
  const techRow = {
    id: 95, companyId: 42, companySlug: "acme", companyName: "Acme", title: "Rust Developer", locations: '["India"]',
    workMode: "remote", department: null, jobFunction: jobFunctionSchema.options[0], level: 5,
    applyUrl: "https://acme.example/careers/rust-developer", snippet: "Stored public snippet", publishedAt: null,
    employmentType: null, salaryMin: null, salaryMax: null, salaryCurrency: null, salaryPeriod: null,
  };
  function techWordStore(total: number, options: { wholeCompany?: boolean; vocabulary?: object[] } = {}) {
    const summary = {
      total: String(total), location_total: null, updated_at: null, posted_salary: "0", referrer_count: "0",
      posted_day: "0", posted_week: "0", posted_month: "0",
      work_onsite: "0", work_hybrid: "0", work_remote: "0", work_unknown: "0",
      employment_full_time: "0", employment_part_time: "0", employment_contract: "0",
      employment_temporary: "0", employment_internship: "0",
    };
    const replies: object[] = [
      ...(options.wholeCompany ? [[[], []]] : []),
      ...(options.vocabulary ? [[options.vocabulary, []]] : []),
      [[summary], []],
      [[], []],
      [[], []],
      [[], []],
      [[], []],
      [[techRow], []],
    ];
    let index = 0;
    const execute = vi.fn(async (): Promise<object> => replies[index++] ?? [[], []]);
    const snapshot = { execute, presentCompanyIds: async () => new Set<number>(), presentCompanyIdsAll: async () => new Set<number>() };
    const store = storeModule.createJobExplorerStore({
      database: async () => ({ readSnapshot: read => read(snapshot) }),
      now: () => new Date("2026-12-20T12:00:00.000Z"),
    });
    const app = express();
    registerJobExplorerRoutes(app, { store, enabled: () => true, reportError: vi.fn() });
    return app;
  }

  it.each([
    ["rust developer", 8],
    ["spring boot developer", 3],
    ["seo manager", 66],
    ["crm developer", 33],
    ["sre engineer", 29],
    ["sql dba", 2],
    ["mba intern", 10],
  ] as const)("q=%j answers total %i with no splitQuery or splitLocation", async (q, total) => {
    const response = await request(techWordStore(total)).get("/api/jobs/results").query({ q });
    expect(response.status).toBe(200);
    expect(response.body.total).toBe(total);
    expect(response.body.jobs.map((job: { id: number }) => job.id)).toEqual([95]);
    expect(response.body).not.toHaveProperty("splitQuery");
    expect(response.body).not.toHaveProperty("splitLocation");
  });

  it("q=rust developer answers the same catalog jobs as the same query with an explicit location", async () => {
    const plain = await request(techWordStore(8)).get("/api/jobs/results").query({ q: "rust developer" });
    const located = await request(techWordStore(8, { vocabulary: [{ locations: '["India"]', workMode: "hybrid" }] })).get("/api/jobs/results").query({ q: "rust developer", location: "India" });
    expect(plain.status).toBe(200);
    expect(located.status).toBe(200);
    expect(plain.body.jobs.map((job: { id: number }) => job.id)).toEqual(located.body.jobs.map((job: { id: number }) => job.id));
    expect(plain.body).not.toHaveProperty("splitQuery");
    expect(plain.body).not.toHaveProperty("splitLocation");
  });

  it("q=rust developer in london still splits the place London", async () => {
    const response = await request(techWordStore(10, { wholeCompany: true, vocabulary: [{ locations: '["India"]', workMode: "hybrid" }] })).get("/api/jobs/results").query({ q: "rust developer in london" });
    expect(response.status).toBe(200);
    expect(response.body.splitQuery).toBe("rust developer");
    expect(response.body.splitLocation).toBe("london");
  });
});

describe("SEARCH-in-company-query (D-896): 'jobs/engineer in <listed company>' reaches the company reader", () => {
  const stripeRow = {
    id: 94, companyId: 43, companySlug: "stripe", companyName: "Stripe", title: "Payments Engineer", locations: '["India"]',
    workMode: "hybrid", department: null, jobFunction: jobFunctionSchema.options[0], level: 5,
    applyUrl: "https://stripe.example/careers/payments-engineer", snippet: "Stored public snippet", publishedAt: null,
    employmentType: null, salaryMin: null, salaryMax: null, salaryCurrency: null, salaryPeriod: null,
  };
  function inCompanyStore(total: number, options: { engineer?: boolean } = {}) {
    const summary = {
      total: String(total), location_total: null, updated_at: null, posted_salary: "0", referrer_count: "0",
      posted_day: "0", posted_week: "0", posted_month: "0",
      work_onsite: "0", work_hybrid: "0", work_remote: "0", work_unknown: "0",
      employment_full_time: "0", employment_part_time: "0", employment_contract: "0",
      employment_temporary: "0", employment_internship: "0",
    };
    const replies: object[] = options.engineer
      ? [
        [[{ name: "Stripe" }], []],
        [[summary], []],
        [[], []],
        [[], []],
        [[], []],
        [[], []],
        [[stripeRow], []],
      ]
      : [
        [[{ name: "Stripe" }], []],
        [[{ slug: "stripe", name: "Stripe" }], []],
        [[], []],
        [[{ name: "Stripe" }], []],
        [[summary], []],
        [[], []],
        [[], []],
        [[], []],
        [[], []],
        [[stripeRow], []],
      ];
    let index = 0;
    const execute = vi.fn(async (): Promise<object> => replies[index++] ?? [[], []]);
    const snapshot = { execute, presentCompanyIds: async () => new Set<number>(), presentCompanyIdsAll: async () => new Set<number>() };
    const store = storeModule.createJobExplorerStore({
      database: async () => ({ readSnapshot: read => read(snapshot) }),
      now: () => new Date("2026-12-20T12:00:00.000Z"),
    });
    const app = express();
    registerJobExplorerRoutes(app, { store, enabled: () => true, reportError: vi.fn() });
    return { app, execute };
  }

  it("q=jobs in stripe answers 725 Stripe jobs with no place split", async () => {
    const { app } = inCompanyStore(725);
    const response = await request(app).get("/api/jobs/results").query({ q: "jobs in stripe" });
    expect(response.status).toBe(200);
    expect(response.body.total).toBe(725);
    expect(response.body.jobs.map((job: { id: number }) => job.id)).toEqual([94]);
    expect(response.body).not.toHaveProperty("splitLocation");
    expect(response.body).not.toHaveProperty("splitQuery");
  });

  it("q=engineer in stripe searches engineer at stripe", async () => {
    const { app, execute } = inCompanyStore(157, { engineer: true });
    const response = await request(app).get("/api/jobs/results").query({ q: "engineer in stripe" });
    expect(response.status).toBe(200);
    expect(response.body.total).toBe(157);
    expect(response.body.jobs.map((job: { id: number }) => job.id)).toEqual([94]);
    expect(response.body).not.toHaveProperty("splitLocation");
    expect(response.body).not.toHaveProperty("splitQuery");
    const summary = new MySqlDialect().sqlToQuery(execute.mock.calls[1]![0] as SQL);
    expect(summary.params).toContain(jobTitleTermPattern("engineer", "[:alnum:]"));
    expect(summary.params).toContain(jobTitleTermPattern("stripe", "[:alnum:]", true));
    expect(summary.params.some(value => typeof value === "string" && value.toLowerCase() === "%engineer in stripe%")).toBe(false);
  });
});

describe("SEARCH-career-stage-level-query (D-892): splitLevel reaches the strict response", () => {
  it.each([
    ["fresher engineer", { splitQuery: "engineer", splitLevel: 2, total: 4973 }],
    ["fresher", { splitLevel: 2, total: 13843 }],
    ["mid level engineer", { splitQuery: "engineer", splitLevel: 4, total: 109 }],
  ] as const)("%j passes through with the strict response", async (q, split) => {
    const results = vi.fn(async () => ({ ...resultsBody, ...split }));
    const test = resultsApp({ store: fullStore({ results }) });
    const response = await request(test.app).get("/api/jobs/results").query({ q });
    expect(response.status).toBe(200);
    expect(results).toHaveBeenCalledExactlyOnceWith({ q, offset: 0 });
    expect(response.body).toMatchObject(split);
    expect(response.body).not.toHaveProperty("splitLocation");
  });

  it("still accepts level as an input filter beside q", async () => {
    const results = vi.fn(async () => resultsBody);
    const test = resultsApp({ store: fullStore({ results }) });
    const response = await request(test.app).get("/api/jobs/results").query({ q: "engineer", level: "2" });
    expect(response.status).toBe(200);
    expect(results).toHaveBeenCalledExactlyOnceWith({ q: "engineer", level: 2, offset: 0 });
  });
});

describe("SEARCH-company-place-jobs-query (D-966): a company and a place with a job-search word on /api/jobs/results", () => {
  const stripeRow = {
    id: 94, companyId: 43, companySlug: "stripe", companyName: "Stripe", title: "Payments Engineer", locations: '["London"]',
    workMode: "hybrid", department: null, jobFunction: jobFunctionSchema.options[0], level: 5,
    applyUrl: "https://stripe.example/careers/payments-engineer", snippet: "Stored public snippet", publishedAt: null,
    employmentType: null, salaryMin: null, salaryMax: null, salaryCurrency: null, salaryPeriod: null,
  };
  const listed = [
    { slug: "stripe", name: "Stripe" }, { slug: "google", name: "Google" }, { slug: "meta", name: "Meta" },
  ];
  function companyPlaceStore(total = 43) {
    const summary = {
      total: String(total), location_total: String(total), updated_at: null, posted_salary: "0", referrer_count: "0",
      posted_day: "0", posted_week: "0", posted_month: "0",
      work_onsite: "0", work_hybrid: "0", work_remote: "0", work_unknown: "0",
      employment_full_time: "0", employment_part_time: "0", employment_contract: "0",
      employment_temporary: "0", employment_internship: "0",
    };
    const replies: object[] = [
      [[summary], []],
      [[], []],
      [[], []],
      [[], []],
      [[], []],
      [[stripeRow], []],
    ];
    let index = 0;
    const execute = vi.fn(async (statement: SQL): Promise<object> => {
      const sqlText = new MySqlDialect().sqlToQuery(statement).sql;
      if (sqlText.includes("FROM companies c WHERE c.status = 'listed' ORDER BY c.sortOrder ASC, c.id ASC")) return [listed, []];
      if (sqlText.includes("SELECT DISTINCT j.locations")) return [[{ locations: '["London"]', workMode: "hybrid" }], []];
      if (sqlText.includes("LOWER(TRIM(c.name)) =")) return [[], []];
      return replies[index++] ?? [[], []];
    });
    const snapshot = { execute, presentCompanyIds: async () => new Set<number>(), presentCompanyIdsAll: async () => new Set<number>() };
    const store = storeModule.createJobExplorerStore({
      database: async () => ({ readSnapshot: read => read(snapshot) }),
      now: () => new Date("2026-12-21T12:00:00.000Z"),
    });
    const app = express();
    registerJobExplorerRoutes(app, { store, enabled: () => true, reportError: vi.fn() });
    return { app, execute };
  }

  it.each([
    ["stripe london jobs", "stripe"],
    ["stripe london careers", "stripe"],
    ["london stripe jobs", "stripe"],
    ["london stripe", "stripe"],
    ["london google jobs", "google"],
    ["london meta jobs", "meta"],
  ] as const)("q=%j answers splitQuery %j and splitLocation london", async (q, company) => {
    const response = await request(companyPlaceStore().app).get("/api/jobs/results").query({ q });
    expect(response.status).toBe(200);
    expect(response.body.total).toBe(43);
    expect(response.body.splitQuery).toBe(company);
    expect(response.body.splitLocation).toBe("london");
    expect(response.body.jobs.map((job: { id: number }) => job.id)).toEqual([94]);
  });

  it("q=stripe london jobs answers the same catalog jobs as q=stripe&location=london", async () => {
    const inline = companyPlaceStore();
    const explicit = companyPlaceStore();
    const inlineResponse = await request(inline.app).get("/api/jobs/results").query({ q: "stripe london jobs" });
    const explicitResponse = await request(explicit.app).get("/api/jobs/results").query({ q: "stripe", location: "london" });
    expect(inlineResponse.status).toBe(200);
    expect(explicitResponse.status).toBe(200);
    expect(inlineResponse.body.splitQuery).toBe("stripe");
    expect(inlineResponse.body.splitLocation).toBe("london");
    expect(inlineResponse.body.total).toBe(explicitResponse.body.total);
    expect(inlineResponse.body.jobs).toEqual(explicitResponse.body.jobs);
  });

  it("q=london stripe answers the same catalog jobs as q=stripe&location=london", async () => {
    const inline = companyPlaceStore();
    const explicit = companyPlaceStore();
    const inlineResponse = await request(inline.app).get("/api/jobs/results").query({ q: "london stripe" });
    const explicitResponse = await request(explicit.app).get("/api/jobs/results").query({ q: "stripe", location: "london" });
    expect(inlineResponse.status).toBe(200);
    expect(inlineResponse.body.splitQuery).toBe("stripe");
    expect(inlineResponse.body.splitLocation).toBe("london");
    expect(inlineResponse.body.total).toBe(explicitResponse.body.total);
    expect(inlineResponse.body.jobs).toEqual(explicitResponse.body.jobs);
  });
});

describe("SEARCH-place-typo-query (D-960): a misspelled place in the query reaches the place's jobs", () => {
  function placeTypoStore(total: number, stored: string) {
    const placeRow = {
      id: 96, companyId: 42, companySlug: "acme", companyName: "Acme", title: "Engineer", locations: stored,
      workMode: "hybrid", department: null, jobFunction: jobFunctionSchema.options[0], level: 5,
      applyUrl: "https://acme.example/careers/engineer", snippet: "Stored public snippet", publishedAt: null,
      employmentType: null, salaryMin: null, salaryMax: null, salaryCurrency: null, salaryPeriod: null,
    };
    const summary = {
      total: String(total), location_total: String(total), updated_at: null, posted_salary: "0", referrer_count: "0",
      posted_day: "0", posted_week: "0", posted_month: "0",
      work_onsite: "0", work_hybrid: "0", work_remote: "0", work_unknown: "0",
      employment_full_time: "0", employment_part_time: "0", employment_contract: "0",
      employment_temporary: "0", employment_internship: "0",
    };
    const replies: object[] = [
      [[summary], []],
      [[], []],
      [[], []],
      [[], []],
      [[], []],
      [[placeRow], []],
    ];
    let index = 0;
    const execute = vi.fn(async (statement: SQL): Promise<object> => {
      const sqlText = new MySqlDialect().sqlToQuery(statement).sql;
      if (sqlText.includes("SELECT DISTINCT j.locations")) return [[{ locations: stored, workMode: "hybrid" }], []];
      if (sqlText.includes("LOWER(TRIM(c.name)) =")) return [[], []];
      if (sqlText.includes("LOWER(c.name) LIKE")) return [[], []];
      return replies[index++] ?? [[], []];
    });
    const snapshot = { execute, presentCompanyIds: async () => new Set<number>(), presentCompanyIdsAll: async () => new Set<number>() };
    const store = storeModule.createJobExplorerStore({
      database: async () => ({ readSnapshot: read => read(snapshot) }),
      now: () => new Date("2026-12-21T12:00:00.000Z"),
    });
    const app = express();
    registerJobExplorerRoutes(app, { store, enabled: () => true, reportError: vi.fn() });
    return { app, execute };
  }

  it.each([
    ["engineer in banglore", "bengaluru", '["Bengaluru"]'],
    ["engineer in hyderbad", "hyderabad", '["Hyderabad"]'],
    ["engineer in berln", "berlin", '["Berlin"]'],
  ] as const)("q=%j answers the same total as q=engineer&location=%j with splitQuery and splitLocation", async (q, place, stored) => {
    const inline = placeTypoStore(333, stored);
    const explicit = placeTypoStore(333, stored);
    const inlineResponse = await request(inline.app).get("/api/jobs/results").query({ q });
    const explicitResponse = await request(explicit.app).get("/api/jobs/results").query({ q: "engineer", location: place });
    expect(inlineResponse.status).toBe(200);
    expect(explicitResponse.status).toBe(200);
    expect(inlineResponse.body.total).toBe(333);
    expect(inlineResponse.body.splitQuery).toBe("engineer");
    expect(inlineResponse.body.splitLocation).toBe(place);
    expect(inlineResponse.body.total).toBe(explicitResponse.body.total);
    expect(inlineResponse.body.jobs.map((job: { id: number }) => job.id)).toEqual(explicitResponse.body.jobs.map((job: { id: number }) => job.id));
    const statements = inline.execute.mock.calls.map(([statement]) => new MySqlDialect().sqlToQuery(statement as SQL));
    expect(statements.some(statement => statement.sql.includes("j.locations in") && statement.params.includes(stored))).toBe(true);
    expect(statements.filter(statement => statement.params.some(param => /banglore|hyderbad|berln/i.test(String(param))))
      .every(statement => statement.sql.includes("LOWER(c.name) LIKE") || statement.sql.includes("LOWER(TRIM(c.name)) ="))).toBe(true);
  });

  it("keeps q=engineer in bengaluru unchanged", async () => {
    const response = await request(placeTypoStore(333, '["Bengaluru"]').app).get("/api/jobs/results").query({ q: "engineer in bengaluru" });
    expect(response.status).toBe(200);
    expect(response.body.splitQuery).toBe("engineer");
    expect(response.body.splitLocation).toBe("bengaluru");
    expect(response.body.total).toBe(333);
  });
});

describe("SEARCH-company-remote-role-query (D-971): the route passes the company-first remote split through", () => {
  it("passes splitWorkMode remote and splitQuery with the company kept and no splitLocation", async () => {
    const split: JobsResultsResponse = { ...resultsBody, splitWorkMode: "remote", splitQuery: "stripe software engineer" };
    const results = vi.fn(async () => split);
    const test = resultsApp({ store: fullStore({ results }) });
    const response = await request(test.app).get("/api/jobs/results").query({ q: "stripe remote software engineer" });
    expect(response.status).toBe(200);
    expect(response.body.splitWorkMode).toBe("remote");
    expect(response.body.splitQuery).toBe("stripe software engineer");
    expect(response.body).not.toHaveProperty("splitLocation");
    expect(results).toHaveBeenCalledExactlyOnceWith({ q: "stripe remote software engineer", offset: 0 });
  });
});

describe("JOBS-short-role-word-substring (D-961): short role queries on /api/jobs/results read whole-word title terms", () => {
  const titlesByQuery: Record<string, string> = {
    hr: "Senior HR Business Partner",
    it: "IT Helpdesk Specialist II",
    ai: "AI Support Engineer, Ads",
    ui: "UI/UX Designer | Banking",
    ux: "UX Design Intern",
    qa: "QA Automation Engineer, Oracle ERP",
    ml: "ML Engineer",
    pm: "PM- Channels",
    bi: "BI Analyst",
    pr: "PR Lead, EMEA",
  };
  function shortRoleStore(title: string) {
    const summary = {
      total: "7", location_total: null, updated_at: null, posted_salary: "0", referrer_count: "0",
      posted_day: "0", posted_week: "0", posted_month: "0",
      work_onsite: "0", work_hybrid: "0", work_remote: "0", work_unknown: "0",
      employment_full_time: "0", employment_part_time: "0", employment_contract: "0",
      employment_temporary: "0", employment_internship: "0",
    };
    const jobRow = {
      id: 71, companyId: 42, companySlug: "acme", companyName: "Acme", title, locations: '["Remote"]',
      workMode: "remote", department: null, jobFunction: jobFunctionSchema.options[0], level: 5,
      applyUrl: "https://acme.example/careers/role", snippet: "through ability building training", publishedAt: null,
      employmentType: null, salaryMin: null, salaryMax: null, salaryCurrency: null, salaryPeriod: null,
    };
    const replies: object[] = [
      [[summary], []], [[], []], [[], []], [[], []], [[], []], [[jobRow], []],
    ];
    const statements: Array<{ sql: string; params: unknown[] }> = [];
    let index = 0;
    const execute = vi.fn(async (statement: SQL): Promise<object> => {
      const rendered = new MySqlDialect().sqlToQuery(statement);
      statements.push({ sql: rendered.sql, params: rendered.params });
      if (rendered.sql.includes("FROM companies c WHERE c.status = 'listed'")) return [[], []];
      if (rendered.sql.includes("SELECT DISTINCT j.locations")) return [[], []];
      return replies[index++] ?? [[], []];
    });
    const snapshot = { execute, presentCompanyIds: async () => new Set<number>(), presentCompanyIdsAll: async () => new Set<number>() };
    const store = storeModule.createJobExplorerStore({
      database: async () => ({ readSnapshot: read => read(snapshot) }),
      now: () => new Date("2026-12-20T12:00:00.000Z"),
    });
    const app = express();
    registerJobExplorerRoutes(app, { store, enabled: () => true, reportError: vi.fn() });
    return { app, statements };
  }

  it.each([
    ["hr jobs", "hr"], ["it jobs", "it"], ["ai jobs", "ai"], ["ui jobs", "ui"], ["ux jobs", "ux"],
    ["qa jobs", "qa"], ["ml jobs", "ml"], ["pm jobs", "pm"], ["bi jobs", "bi"], ["pr jobs", "pr"],
  ] as const)("q=%j answers the role row with splitQuery %j and a whole-word title predicate", async (q, kept) => {
    const test = shortRoleStore(titlesByQuery[kept]!);
    const response = await request(test.app).get("/api/jobs/results").query({ q });
    expect(response.status, q).toBe(200);
    expect(response.body.splitQuery, q).toBe(kept);
    expect(response.body.total, q).toBe(7);
    expect(response.body.jobs[0].title, q).toBe(titlesByQuery[kept]);
    const summary = test.statements.find(entry => entry.sql.includes("COUNT(*) AS total"));
    expect(summary, q).toBeDefined();
    expect(summary!.sql, q).not.toContain("j.snippet LIKE ?");
    expect(summary!.sql, q).not.toContain("j.locations LIKE ?");
    expect(summary!.sql, q).toContain("REGEXP_LIKE(j.title, ?, 'i')");
  });

  it("keeps a long control query on the full-text path", async () => {
    const test = shortRoleStore("QA Automation Engineer");
    const response = await request(test.app).get("/api/jobs/results").query({ q: "quality assurance engineer" });
    expect(response.status).toBe(200);
    const summary = test.statements.find(entry => entry.sql.includes("COUNT(*) AS total"));
    expect(summary!.sql).toContain("MATCH(j.title) AGAINST (? IN BOOLEAN MODE)");
    expect(summary!.sql).not.toContain("REGEXP_LIKE");
  });
});

describe("ANALYTICS-search-executed-route: /api/jobs/results counts only a search that starts here", () => {
  const NOW = Date.parse("2026-12-28T10:00:00.000Z");
  const MOBILE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";

  function counting(overrides: Partial<JobExplorerRouteDeps> = {}) {
    const countSearch = vi.fn(() => true);
    const test = resultsApp({ countSearch, now: () => NOW, ...overrides });
    return { ...test, countSearch };
  }

  it("counts a first-page query search once with its closed source and device labels", async () => {
    const { app, countSearch } = counting();
    const response = await request(app).get("/api/jobs/results?q=engineer").set("User-Agent", MOBILE_UA);
    expect(response.status).toBe(200);
    expect(countSearch).toHaveBeenCalledExactlyOnceWith("direct", "mobile", NOW);
  });

  it("counts a first-page filter search once", async () => {
    const { app, countSearch } = counting();
    const response = await request(app).get("/api/jobs/results?workMode=remote").set("User-Agent", MOBILE_UA);
    expect(response.status).toBe(200);
    expect(countSearch).toHaveBeenCalledExactlyOnceWith("direct", "mobile", NOW);
  });

  it("counts a first-page Employment-type-only filter search once", async () => {
    const { app, countSearch } = counting();
    const response = await request(app).get("/api/jobs/results?employmentType=full_time").set("User-Agent", MOBILE_UA);
    expect(response.status).toBe(200);
    expect(countSearch).toHaveBeenCalledExactlyOnceWith("direct", "mobile", NOW);
  });

  it("does not count an employmentType continuation page (offset=50)", async () => {
    const { app, countSearch } = counting();
    const response = await request(app).get("/api/jobs/results?employmentType=full_time&offset=50").set("User-Agent", MOBILE_UA);
    expect(response.status).toBe(200);
    expect(countSearch).not.toHaveBeenCalled();
  });

  it("does not count a modifier-only request (sort, locDefault, exact)", async () => {
    for (const path of ["/api/jobs/results?sort=relevant", "/api/jobs/results?locDefault=1", "/api/jobs/results?exact=1"]) {
      const { app, countSearch } = counting();
      const response = await request(app).get(path).set("User-Agent", MOBILE_UA);
      expect(response.status, path).toBe(200);
      expect(countSearch, path).not.toHaveBeenCalled();
    }
  });

  it.each([50, 100])("does not count a continuation page (offset=%i)", async offset => {
    const { app, countSearch } = counting();
    const response = await request(app).get(`/api/jobs/results?q=engineer&offset=${offset}`).set("User-Agent", MOBILE_UA);
    expect(response.status).toBe(200);
    expect(countSearch).not.toHaveBeenCalled();
  });

  it("does not count the bare /jobs browse with no words and no filter", async () => {
    for (const path of ["/api/jobs/results", "/api/jobs/results?q=%20%20"]) {
      const { app, countSearch } = counting();
      const response = await request(app).get(path).set("User-Agent", MOBILE_UA);
      expect(response.status, path).toBe(200);
      expect(countSearch, path).not.toHaveBeenCalled();
    }
  });

  it("does not count the Explore paged read marked explore=1", async () => {
    const { app, countSearch } = counting();
    const response = await request(app).get("/api/jobs/results?q=engineer&explore=1").set("User-Agent", MOBILE_UA);
    expect(response.status).toBe(200);
    expect(countSearch).not.toHaveBeenCalled();
  });

  it("does not count a crawler", async () => {
    const { app, countSearch } = counting();
    const response = await request(app).get("/api/jobs/results?q=engineer").set("User-Agent", "Slackbot-LinkExpanding 1.0");
    expect(response.status).toBe(200);
    expect(countSearch).not.toHaveBeenCalled();
  });
});
