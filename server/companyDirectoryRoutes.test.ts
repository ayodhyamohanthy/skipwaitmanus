import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { COMPANY_NOT_FOUND_ERROR, companyDetailResponseSchema, companyDirectoryResponseSchema, type AdminCompany, type PublicCompany } from "../shared/companies";
import { LANDING_PRESENCE_COMPANIES, landingWordmarksResponseSchema } from "../shared/landingContent";
import { companyOpportunitiesResponseSchema } from "../shared/companyOpportunities";
import { CompanyConflictError, CompanyNotFoundError } from "./companyDirectoryAdmin";
import { computeOpportunityRulesVersion } from "../shared/opportunityAskRules";
import { registerCompanyDirectoryRoutes, type CompanyDirectoryRouteDeps } from "./companyDirectoryRoutes";
import { CompanyDirectoryUnavailableError } from "./companyDirectorySource";
import { createReachSigner, createReachWitnessIssuer } from "./reachTelemetry";

const wipro: PublicCompany = { slug: "wipro", name: "Wipro", initials: "W", industry: "Technology services", location: "Global", functions: ["Engineering", "Data", "Operations"], blurb: "Explore roles across technology, consulting, and business operations.", domains: ["wipro.com"], openToReferrals: true };
const adminWipro: AdminCompany = { ...wipro, id: 2, status: "listed", sortOrder: 20, primaryDomain: "wipro.com", updatedAt: "2026-10-01T00:00:00.000Z" };
const identities: Record<string, { account: { id: number; role: "user" | "admin" } }> = { admin: { account: { id: 1, role: "admin" } }, member: { account: { id: 2, role: "user" } } };

function appWith(deps: Partial<CompanyDirectoryRouteDeps> = {}) {
  const app = express();
  const activity: string[] = [];
  registerCompanyDirectoryRoutes(app, { resolveIdentity: async req => identities[String(req.header("x-test-user"))], recordActivity: input => { activity.push(`${input.action}:${input.outcome}`); }, ...deps });
  return { app, activity };
}

// PERF-companies-etag (owner, 22 Dec 2026): the list is 138KB for 875 companies. It carries a version tag over the rows
// it is built from, answers 304 when the caller already holds that version, and keeps the 200 body byte for byte.
describe("GET /api/companies carries a version tag", () => {
  const directory = { companies: [wipro, { ...wipro, slug: "tcs", name: "TCS", domains: ["tcs.com"] }] };

  it("answers 200 with the tag and the unchanged body", async () => {
    const { app } = appWith({ listCompanyDirectoryWithTag: async () => ({ directory, etag: '"v1"' }) });
    const response = await request(app).get("/api/companies");
    expect(response.status).toBe(200);
    expect(response.headers.etag).toBe('"v1"');
    expect(response.headers["cache-control"]).toBe("public, max-age=60, s-maxage=600, stale-while-revalidate=60");
    expect(response.body).toEqual(directory);
  });

  it("answers 304 with no body when the caller already holds that version", async () => {
    const { app } = appWith({ listCompanyDirectoryWithTag: async () => ({ directory, etag: '"v1"' }) });
    const response = await request(app).get("/api/companies").set("If-None-Match", '"v1"');
    expect(response.status).toBe(304);
    expect(response.text).toBe("");
    expect(response.headers.etag).toBe('"v1"');
    expect(response.headers["cache-control"]).toBe("public, max-age=60, s-maxage=600, stale-while-revalidate=60");
  });

  it.each([
    ["a weak validator", 'W/"v1"'],
    ["a list containing it", '"other", "v1"'],
    ["any current representation", "*"],
  ])("accepts %s", async (_label, header) => {
    const { app } = appWith({ listCompanyDirectoryWithTag: async () => ({ directory, etag: '"v1"' }) });
    expect((await request(app).get("/api/companies").set("If-None-Match", header)).status).toBe(304);
  });

  it("serves the body when the caller holds a different version", async () => {
    const { app } = appWith({ listCompanyDirectoryWithTag: async () => ({ directory, etag: '"v2"' }) });
    const response = await request(app).get("/api/companies").set("If-None-Match", '"v1"');
    expect(response.status).toBe(200);
    expect(response.body).toEqual(directory);
  });

  it("never caches the failure", async () => {
    const { app } = appWith({ listCompanyDirectoryWithTag: async () => { throw new CompanyDirectoryUnavailableError(); } });
    const response = await request(app).get("/api/companies");
    expect(response.status).toBe(503);
    expect(response.headers["cache-control"]).toBe("no-store");
  });
});

describe("GET /api/companies/search", () => {
  const list = async () => ({ companies: [wipro, { ...wipro, slug: "tcs", name: "TCS", domains: ["tcs.com"] }], openCount: 2 });
  it("is not swallowed by /:slug and finds TCS by alias", async () => {
    const getCompanyDirectoryEntry = vi.fn(async () => undefined);
    const { app } = appWith({ listCompanyDirectory: list, getCompanyDirectoryEntry, discoverCompanies: async () => ({ companies: [], degraded: false }) });
    const r = await request(app).get("/api/companies/search?q=tata");
    expect(r.status).toBe(200);
    expect(getCompanyDirectoryEntry).not.toHaveBeenCalled();
    expect(r.headers["cache-control"]).toBe("public, max-age=60");
    expect(r.body.companies.map((c: { slug: string }) => c.slug)).toEqual(["tcs"]);
  });
  // SEARCH-ignore-unknown-params (owner, 22 Dec 2026): a stray tracking parameter used to break company search with a
  // 400. Unknown keys are ignored now; a malformed value of a key this route reads still fails.
  it("ignores an unknown query key instead of refusing the search", async () => {
    const { app } = appWith({ listCompanyDirectory: list, discoverCompanies: async () => ({ companies: [], degraded: false }) });
    const tagged = await request(app).get("/api/companies/search?q=tcs&utm_source=newsletter&industry=x");
    expect(tagged.status).toBe(200);
    expect(tagged.body.companies.map((c: { slug: string }) => c.slug)).toEqual(["tcs"]);
  });

  it.each([
    ["a malformed exact", "?q=tcs&exact=0"],
    ["an over-long q", `?q=${"x".repeat(81)}`],
    ["a repeated q", "?q=tcs&q=wipro"],
  ])("still refuses %s", async (_label, query) => {
    const { app } = appWith({ listCompanyDirectory: list });
    expect((await request(app).get(`/api/companies/search${query}`)).status).toBe(400);
  });
  it("carries no availability field", async () => {
    const { app } = appWith({ listCompanyDirectory: list, discoverCompanies: async () => ({ companies: [], degraded: false }) });
    const r = await request(app).get("/api/companies/search?q=wipro");
    expect(r.body.companies).toHaveLength(1);
    expect(JSON.stringify(r.body)).not.toMatch(/openToReferrals|available/i);
  });

  it("merges worldwide discovery candidates and drops ones the directory already holds (D-174-worldwide-discovery)", async () => {
    const discoverCompanies = vi.fn(async () => ({ companies: [
      { name: "Google", domain: "google.com", logoUrl: "https://commons.wikimedia.org/wiki/Special:FilePath/Google_2015_logo.svg?width=64", source: "wikidata" as const },
      { name: "Wipro", domain: "wipro.com", source: "wikidata" as const },
    ], degraded: false }));
    const { app } = appWith({ listCompanyDirectory: list, discoverCompanies });
    const r = await request(app).get("/api/companies/search?q=google");
    expect(r.status).toBe(200);
    expect(r.body.companies).toEqual([]);
    expect(r.body.discovered).toEqual([{ name: "Google", domain: "google.com", logoUrl: "https://commons.wikimedia.org/wiki/Special:FilePath/Google_2015_logo.svg?width=64", source: "wikidata" }]);
    expect(discoverCompanies).toHaveBeenCalledWith("google", expect.any(String));
    // A healthy discovery portion says so, and the answer is publicly cacheable.
    expect(r.body.discoveryState).toBe("ok");
    expect(r.headers["cache-control"]).toBe("public, max-age=60");
  });

  it("adds a discovery witness only while reach collection is on, leaving the answer byte-identical otherwise (D-429)", async () => {
    const now = new Date("2026-12-03T10:00:00.000Z");
    const discoverCompanies = async () => ({ companies: [{ name: "Google", domain: "google.com", source: "wikidata" as const }, { name: "Wipro", domain: "wipro.com", source: "wikidata" as const }], degraded: false });
    const plain = await request(appWith({ listCompanyDirectory: list, discoverCompanies }).app).get("/api/companies/search?q=google");
    const off = await request(appWith({ listCompanyDirectory: list, discoverCompanies, reachWitness: createReachWitnessIssuer({ enabled: () => false, root: () => "root", now: () => now }) }).app).get("/api/companies/search?q=google");
    expect(off.text).toBe(plain.text);
    expect(plain.text).not.toContain("reachWitness");
    const on = await request(appWith({ listCompanyDirectory: list, discoverCompanies, reachWitness: createReachWitnessIssuer({ enabled: () => true, root: () => "root", now: () => now }) }).app).get("/api/companies/search?q=google");
    expect(on.status).toBe(200);
    expect(on.body.discovered).toHaveLength(1);
    expect(createReachSigner("root").verifyWitness(on.body.discovered[0].reachWitness, "google.com", now)).toBe("valid");
    expect(on.headers["cache-control"]).toBe(plain.headers["cache-control"]);
  });

  it("drops discovery candidates whose domain is a subdomain (or parent) of a directory domain", async () => {
    const discoverCompanies = vi.fn(async () => ({ companies: [
      { name: "TCS Careers", domain: "careers.tcs.com", source: "wikidata" as const },
      { name: "Wipro Parent", domain: "wipro.com", source: "wikidata" as const },
      { name: "Other Co", domain: "other.example.com", source: "wikidata" as const },
    ], degraded: false }));
    const heldSub = async () => ({ companies: [{ ...wipro, slug: "wipro", domains: ["careers.wipro.com"] }, { ...wipro, slug: "tcs", name: "TCS", domains: ["tcs.com"] }], openCount: 2 });
    const { app } = appWith({ listCompanyDirectory: heldSub, discoverCompanies });
    const r = await request(app).get("/api/companies/search?q=co");
    expect(r.status).toBe(200);
    expect(r.body.discovered).toEqual([{ name: "Other Co", domain: "other.example.com", source: "wikidata" }]);
  });

  it("a discovered candidate never carries door, credit or verification authority (D-176 boundary)", async () => {
    const discoverCompanies = vi.fn(async () => ({ companies: [{ name: "Zoho Corporation", domain: "zoho.com", source: "wikidata" as const }], degraded: false }));
    const getCompanyDirectoryEntry = vi.fn(async () => undefined);
    const { app } = appWith({ listCompanyDirectory: list, discoverCompanies, getCompanyDirectoryEntry });
    const r = await request(app).get("/api/companies/search?q=zoho");
    expect(r.status).toBe(200);
    // The strict schema admits only name/domain/logoUrl/source: no slug, no availability, no credits.
    expect(JSON.stringify(r.body.discovered)).not.toMatch(/slug|openToReferrals|available|credits|verified/i);
    // And the discovered company has no door: the directory never resolves it.
    const door = await request(app).get("/api/companies/zoho-corporation");
    expect(door.status).toBe(404);
    expect(door.body.error).toBe(COMPANY_NOT_FOUND_ERROR);
    // The schema itself refuses an attempt to attach authority fields.
    const { discoveredCompanySchema } = await import("../shared/companies");
    expect(discoveredCompanySchema.safeParse({ name: "X Co", domain: "xco.example.com", source: "wikidata", slug: "x-co", openToReferrals: true }).success).toBe(false);
  });

  it("keeps directory search truthful while discovery is throttled or failing", async () => {
    const discoverCompanies = vi.fn(async () => { throw new Error("wikimedia 429"); });
    const { app } = appWith({ listCompanyDirectory: list, discoverCompanies });
    const r = await request(app).get("/api/companies/search?q=tata");
    expect(r.status).toBe(200);
    expect(r.body.companies.map((c: { slug: string }) => c.slug)).toEqual(["tcs"]);
    expect(r.body.discovered).toEqual([]);
    // A degraded discovery portion is said out loud and never publicly cached: it can never
    // masquerade as "no such company" for every visitor of a shared cache.
    expect(r.body.discoveryState).toBe("degraded");
    expect(r.body.discoveryDegradedReason).toBe("unavailable");
    expect(r.headers["cache-control"]).toBe("private, no-store");
  });

  it("marks a throttled discovery portion degraded with its reason and keeps it out of shared caches", async () => {
    const discoverCompanies = vi.fn(async () => ({ companies: [], degraded: true, reason: "budget" as const }));
    const { app } = appWith({ listCompanyDirectory: list, discoverCompanies });
    const r = await request(app).get("/api/companies/search?q=tata");
    expect(r.status).toBe(200);
    expect(r.body.companies.map((c: { slug: string }) => c.slug)).toEqual(["tcs"]);
    expect(r.body.discoveryState).toBe("degraded");
    expect(r.body.discoveryDegradedReason).toBe("busy");
    expect(r.headers["cache-control"]).toBe("private, no-store");
    const limited = vi.fn(async () => ({ companies: [], degraded: true, reason: "rate_limited" as const }));
    const second = appWith({ listCompanyDirectory: list, discoverCompanies: limited });
    const r2 = await request(second.app).get("/api/companies/search?q=tata");
    expect(r2.body.discoveryState).toBe("degraded");
    expect(r2.body.discoveryDegradedReason).toBe("rate_limited");
    expect(r2.headers["cache-control"]).toBe("private, no-store");
  });

  it("caps discovery at five candidates and survives a discovery failure with the directory answer intact", async () => {
    const many = Array.from({ length: 8 }, (_, i) => ({ name: `Co ${i}`, domain: `co${i}.example.com`, source: "wikidata" as const }));
    const { app } = appWith({ listCompanyDirectory: list, discoverCompanies: async () => ({ companies: many, degraded: false }) });
    const r = await request(app).get("/api/companies/search?q=wipro");
    expect(r.status).toBe(200);
    expect(r.body.companies).toHaveLength(1);
    expect(r.body.discovered).toHaveLength(5);
    const boom = appWith({ listCompanyDirectory: list, discoverCompanies: async () => { throw new Error("provider down"); } });
    const failed = await request(boom.app).get("/api/companies/search?q=tata");
    expect(failed.status).toBe(200);
    expect(failed.body.companies.map((c: { slug: string }) => c.slug)).toEqual(["tcs"]);
    expect(failed.body.discovered).toEqual([]);
    expect(failed.body.discoveryState).toBe("degraded");
    expect(failed.headers["cache-control"]).toBe("private, no-store");
  });
});

describe("public company directory routes", () => {
  it("serves the listed directory with a public cache header and its version", async () => {
    const directory = { companies: [wipro], openCount: 1 };
    const { app } = appWith({ listCompanyDirectoryWithTag: async () => ({ directory, etag: '"v1"' }) });
    const response = await request(app).get("/api/companies?purpose=verify");
    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("public, max-age=60, s-maxage=600, stale-while-revalidate=60");
    expect(response.headers.etag).toBe('"v1"');
    expect(companyDirectoryResponseSchema.parse(response.body)).toEqual(directory);
  });

  it("serves one company and 404s an unknown or hidden slug with the kit copy", async () => {
    const getCompanyDirectoryEntry = vi.fn(async (slug: string) => (slug === "wipro" ? wipro : undefined));
    const { app } = appWith({ getCompanyDirectoryEntry });
    const found = await request(app).get("/api/companies/wipro");
    expect(found.status).toBe(200);
    expect(companyDetailResponseSchema.parse(found.body).company).toEqual(wipro);
    const missing = await request(app).get("/api/companies/hidden-co");
    expect(missing.status).toBe(404);
    expect(missing.body).toEqual({ error: COMPANY_NOT_FOUND_ERROR });
  });

  it.each(["Wipro", "a_b", "x".repeat(49)])("rejects the malformed slug %s without a lookup", async slug => {
    const getCompanyDirectoryEntry = vi.fn(async () => wipro);
    const { app } = appWith({ getCompanyDirectoryEntry });
    expect((await request(app).get(`/api/companies/${slug}`)).status).toBe(400);
    expect(getCompanyDirectoryEntry).not.toHaveBeenCalled();
  });

  it("answers 503 when the directory is unavailable and never caches the failure", async () => {
    const { app } = appWith({ listCompanyDirectoryWithTag: async () => { throw new CompanyDirectoryUnavailableError(); } });
    const response = await request(app).get("/api/companies");
    expect(response.status).toBe(503);
    expect(response.headers["cache-control"]).toBe("no-store");
  });

  it("without a database outside production serves the five launch companies, none open", async () => {
    const { app } = appWith();
    const response = await request(app).get("/api/companies");
    expect(response.status).toBe(200);
    const body = companyDirectoryResponseSchema.parse(response.body);
    expect(body.companies.map(company => company.name)).toEqual(["skipwait.me", "Wipro", "Neutrinos", "TCS", "Merkle"]);
    // D-174 public-payload (D-176): nobody open is no longer published; the list carries no availability or count.
    expect(response.body).not.toHaveProperty("openCount");
    expect(response.body.companies.some((company: object) => "openToReferrals" in company || "referrerPresence" in company)).toBe(false);
    const detail = (await request(app).get("/api/companies/go-neutrinos")).body.company;
    expect(detail.initials).toBe("N");
    expect(detail).not.toHaveProperty("openToReferrals");
    expect(detail.referrerPresence).toBe("none");
  });
});

describe("GET /api/landing/wordmarks (LANDING-hero-referrer-presence, D-592)", () => {
  it("answers present only for wordmarks whose company has a verified referrer, and unknown slugs are false", async () => {
    const getCompanySlugReferrerPresence = vi.fn(async () => new Map<string, "present" | "none">([
      ["stripe", "present"] as const,
      ["openai", "none"] as const,
    ]));
    const getCompanyDirectoryEntry = vi.fn(async (slug: string) => {
      if (slug === "stripe") return { ...wipro, slug, referrerPresence: "present" as const };
      if (slug === "openai") return { ...wipro, slug, referrerPresence: "none" as const };
      return undefined;
    });
    const { app } = appWith({ getCompanySlugReferrerPresence, getCompanyDirectoryEntry });
    const response = await request(app).get("/api/landing/wordmarks");
    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("public, max-age=60");
    expect(response.body).toEqual({ wordmarks: [
      { slug: "stripe", present: true },
      { slug: "openai", present: false },
      { slug: "coinbase", present: false },
      { slug: "pinterest", present: false },
      { slug: "mongodb", present: false },
      { slug: "ibm", present: false },
    ] });
    expect(landingWordmarksResponseSchema.parse(response.body)).toEqual(response.body);
    // PERF-wordmarks-batch: the hero wordmarks come from one pass, and only the slugs it did not answer fall back to
    // the per-slug entry (D-536's opening-only company page).
    expect(getCompanySlugReferrerPresence).toHaveBeenCalledExactlyOnceWith([...LANDING_PRESENCE_COMPANIES]);
    expect(getCompanyDirectoryEntry.mock.calls.map(call => call[0])).toEqual(["coinbase", "pinterest", "mongodb", "ibm"]);
  });

  it("reads the directory once for every hero wordmark", async () => {
    const getCompanySlugReferrerPresence = vi.fn(async () => new Map<string, "present" | "none">(
      LANDING_PRESENCE_COMPANIES.map(slug => [slug, "present"] as const),
    ));
    const getCompanyDirectoryEntry = vi.fn(async () => undefined);
    const { app } = appWith({ getCompanySlugReferrerPresence, getCompanyDirectoryEntry });
    const response = await request(app).get("/api/landing/wordmarks");
    expect(response.status).toBe(200);
    expect(response.body.wordmarks.every((entry: { present: boolean }) => entry.present)).toBe(true);
    expect(getCompanySlugReferrerPresence).toHaveBeenCalledExactlyOnceWith([...LANDING_PRESENCE_COMPANIES]);
    expect(getCompanyDirectoryEntry).not.toHaveBeenCalled();
  });

  it("carries no person, count or availability field", async () => {
    const getCompanySlugReferrerPresence = async () => new Map<string, "present" | "none">(
      LANDING_PRESENCE_COMPANIES.map(slug => [slug, "present"] as const),
    );
    const getCompanyDirectoryEntry = async (slug: string) => ({ ...wipro, slug, referrerPresence: "present" as const });
    const { app } = appWith({ getCompanySlugReferrerPresence, getCompanyDirectoryEntry });
    const response = await request(app).get("/api/landing/wordmarks");
    expect(response.status).toBe(200);
    expect(JSON.stringify(response.body)).not.toMatch(/person|email|count|available|referrerId|name|userId/i);
    for (const entry of response.body.wordmarks) expect(Object.keys(entry).sort()).toEqual(["present", "slug"]);
  });

  it("answers the existing sanitised 503 and never caches when the directory is unavailable", async () => {
    const getCompanySlugReferrerPresence = vi.fn(async () => { throw new CompanyDirectoryUnavailableError(); });
    const getCompanyDirectoryEntry = vi.fn(async () => undefined);
    const { app } = appWith({ getCompanySlugReferrerPresence, getCompanyDirectoryEntry });
    const response = await request(app).get("/api/landing/wordmarks");
    expect(response.status).toBe(503);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.body).toEqual({ error: "The company directory is unavailable right now" });
  });
});

describe("admin company routes", () => {
  const validCreate = { name: "Acme", industry: "Retail", location: "Global", functions: ["Engineering"], blurb: "Build retail tools.", primaryDomain: "acme.com" };

  it("requires sign-in, then the admin role, before any read or write", async () => {
    const listAdminCompanies = vi.fn(async () => [adminWipro]);
    const createCompany = vi.fn(async () => adminWipro);
    const updateCompany = vi.fn(async () => adminWipro);
    const { app, activity } = appWith({ listAdminCompanies, createCompany, updateCompany });
    expect((await request(app).get("/api/admin/companies")).status).toBe(401);
    expect((await request(app).get("/api/admin/companies").set("x-test-user", "member")).status).toBe(403);
    expect((await request(app).post("/api/admin/companies").set("x-test-user", "member").send(validCreate)).status).toBe(403);
    expect((await request(app).patch("/api/admin/companies/2").set("x-test-user", "member").send({ status: "hidden" })).status).toBe(403);
    expect(listAdminCompanies).not.toHaveBeenCalled();
    expect(createCompany).not.toHaveBeenCalled();
    expect(updateCompany).not.toHaveBeenCalled();
    expect(activity.filter(entry => entry.endsWith(":denied"))).toHaveLength(3);
  });

  it("lists every company for an admin, uncached, passing the search", async () => {
    const listAdminCompanies = vi.fn(async () => [adminWipro]);
    const { app } = appWith({ listAdminCompanies });
    const response = await request(app).get("/api/admin/companies?q=wip").set("x-test-user", "admin");
    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(response.body).toEqual({ companies: [adminWipro] });
    expect(listAdminCompanies).toHaveBeenCalledWith("wip");
  });

  it("creates with a strict body and records the admin action", async () => {
    const createCompany = vi.fn(async () => ({ ...adminWipro, id: 9, slug: "acme" }));
    const { app, activity } = appWith({ createCompany });
    const created = await request(app).post("/api/admin/companies").set("x-test-user", "admin").send(validCreate);
    expect(created.status).toBe(201);
    expect(created.body.company.id).toBe(9);
    expect(createCompany).toHaveBeenCalledWith(validCreate);
    expect(activity).toContain("admin.company_created:success");
    expect((await request(app).post("/api/admin/companies").set("x-test-user", "admin").send({ ...validCreate, openToReferrals: true })).status).toBe(400);
    expect((await request(app).post("/api/admin/companies").set("x-test-user", "admin").send({ ...validCreate, primaryDomain: "gmail.com" })).status).toBe(400);
    expect(createCompany).toHaveBeenCalledTimes(1);
  });

  it("maps duplicate slugs or domains to 409", async () => {
    const { app } = appWith({ createCompany: async () => { throw new CompanyConflictError("acme.com already belongs to a company"); } });
    const response = await request(app).post("/api/admin/companies").set("x-test-user", "admin").send(validCreate);
    expect(response.status).toBe(409);
    expect(response.body.error).toMatch(/already belongs/);
  });

  it("edits by id with validation, 404 for an unknown company", async () => {
    const updateCompany = vi.fn(async (id: number) => { if (id === 404) throw new CompanyNotFoundError(); return { ...adminWipro, status: "hidden" as const }; });
    const { app, activity } = appWith({ updateCompany });
    const hidden = await request(app).patch("/api/admin/companies/2").set("x-test-user", "admin").send({ status: "hidden" });
    expect(hidden.status).toBe(200);
    expect(hidden.body.company.status).toBe("hidden");
    expect(updateCompany).toHaveBeenCalledWith(2, { status: "hidden" });
    expect(activity).toContain("admin.company_updated:success");
    expect((await request(app).patch("/api/admin/companies/404").set("x-test-user", "admin").send({ status: "listed" })).status).toBe(404);
    expect((await request(app).patch("/api/admin/companies/abc").set("x-test-user", "admin").send({ status: "listed" })).status).toBe(400);
    expect((await request(app).patch("/api/admin/companies/2").set("x-test-user", "admin").send({})).status).toBe(400);
    expect((await request(app).patch("/api/admin/companies/2").set("x-test-user", "admin").send({ slug: "renamed" })).status).toBe(400);
  });
});

describe("admin unmatched-domain review", () => {
  const domain = { domain: "staff.wipro.com", verifiedReferrers: 2, firstVerifiedAt: "2026-10-01T00:00:00.000Z", suggestedCompany: { id: 2, name: "Wipro", primaryDomain: "wipro.com", matchedDomain: "wipro.com" } };
  const report = { domains: [domain], secondaryDomainReferrers: 3 };

  it("denies anonymous and non-admin readers before either aggregate read", async () => {
    const loadUnmatchedWorkDomainReport = vi.fn(async () => report);
    const listUnmatchedWorkDomains = vi.fn(async () => [domain]);
    const { app } = appWith({ unmatchedDomainsEnabled: () => true, loadUnmatchedWorkDomainReport, listUnmatchedWorkDomains });
    expect((await request(app).get("/api/admin/companies/unmatched-domains")).status).toBe(401);
    expect((await request(app).get("/api/admin/companies/unmatched-domains").set("x-test-user", "member")).status).toBe(403);
    expect(loadUnmatchedWorkDomainReport).not.toHaveBeenCalled();
    expect(listUnmatchedWorkDomains).not.toHaveBeenCalled();
  });

  it("keeps the existing flag dark before any report read", async () => {
    const loadUnmatchedWorkDomainReport = vi.fn(async () => report);
    const { app } = appWith({ unmatchedDomainsEnabled: () => false, loadUnmatchedWorkDomainReport });
    const response = await request(app).get("/api/admin/companies/unmatched-domains").set("x-test-user", "admin");
    expect(response.status).toBe(404);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(loadUnmatchedWorkDomainReport).not.toHaveBeenCalled();
  });

  it("returns the validated hint and separate secondary-domain scope estimate, privately", async () => {
    const updateCompany = vi.fn(async () => adminWipro);
    const { app } = appWith({ unmatchedDomainsEnabled: () => true, loadUnmatchedWorkDomainReport: async () => report, updateCompany });
    const response = await request(app).get("/api/admin/companies/unmatched-domains").set("x-test-user", "admin");
    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(response.body).toEqual(report);
    expect(updateCompany).not.toHaveBeenCalled();
  });

  it.each([
    { domains: [{ ...domain, domain: "invalid domain" }], secondaryDomainReferrers: 3 },
    { domains: [{ ...domain, verifiedReferrers: -1 }], secondaryDomainReferrers: 3 },
    { domains: [{ ...domain, firstVerifiedAt: "not a date" }], secondaryDomainReferrers: 3 },
    { domains: [{ ...domain, suggestedCompany: { id: 0, name: "Wipro", primaryDomain: "wipro.com", matchedDomain: "wipro.com" } }], secondaryDomainReferrers: 3 },
    { domains: [{ ...domain, domain: "other.example" }], secondaryDomainReferrers: 3 },
    { domains: [{ ...domain, workEmail: "private@staff.wipro.com" }], secondaryDomainReferrers: 3 },
    { domains: [], secondaryDomainReferrers: -1 },
    { domains: [], secondaryDomainReferrers: 1.2 },
  ])("fails closed on an invalid report (%j)", async invalid => {
    const { app } = appWith({ unmatchedDomainsEnabled: () => true, loadUnmatchedWorkDomainReport: async () => invalid });
    const response = await request(app).get("/api/admin/companies/unmatched-domains").set("x-test-user", "admin");
    expect(response.status).toBe(500);
    expect(response.headers["cache-control"]).toContain("no-store");
    expect(response.body).toEqual({ error: "We could not load unmatched domains" });
  });

  it("keeps directory failure visible instead of returning a false zero count", async () => {
    const { app } = appWith({ unmatchedDomainsEnabled: () => true, loadUnmatchedWorkDomainReport: async () => { throw new CompanyDirectoryUnavailableError(); } });
    const response = await request(app).get("/api/admin/companies/unmatched-domains").set("x-test-user", "admin");
    expect(response.status).toBe(503);
    expect(response.body.error).toMatch(/unavailable/);
  });

  it("attaches only after explicit strict PATCH, preserving retry and conflict semantics", async () => {
    const updateCompany = vi.fn(async (_id: number, patch: { addDomains?: string[] }) => {
      if (patch.addDomains?.some(domain => domain === "taken.wipro.com")) throw new CompanyConflictError("taken.wipro.com already belongs to a company");
      return { ...adminWipro, domains: ["wipro.com", "staff.wipro.com"] };
    });
    const { app, activity } = appWith({ updateCompany });
    for (let attempt = 0; attempt < 2; attempt += 1) {
      expect((await request(app).patch("/api/admin/companies/2").set("x-test-user", "admin").send({ addDomains: ["staff.wipro.com"] })).status).toBe(200);
    }
    expect(updateCompany).toHaveBeenNthCalledWith(1, 2, { addDomains: ["staff.wipro.com"] });
    expect(updateCompany).toHaveBeenNthCalledWith(2, 2, { addDomains: ["staff.wipro.com"] });
    for (const invalid of [{ addDomains: ["https://staff.wipro.com"] }, { addDomains: ["staff.wipro.com"], suggestedCompany: domain.suggestedCompany }]) {
      expect((await request(app).patch("/api/admin/companies/2").set("x-test-user", "admin").send(invalid)).status).toBe(400);
    }
    expect(updateCompany).toHaveBeenCalledTimes(2);
    const conflict = await request(app).patch("/api/admin/companies/2").set("x-test-user", "admin").send({ addDomains: ["taken.wipro.com"] });
    expect(conflict.status).toBe(409);
    expect(conflict.body.error).toMatch(/already belongs/);
    expect(activity.filter(entry => entry === "admin.company_updated:success")).toHaveLength(2);
  });
});

describe("GET /api/admin/companies/discovered", () => {
  it("switch-off rollback hides the route and never reads the admission list", async () => {
    const listDiscoveredCompanies = vi.fn(async () => [adminWipro]);
    const { app } = appWith({ discoveredRequestEnabled: () => false, listDiscoveredCompanies });
    const response = await request(app).get("/api/admin/companies/discovered").set("x-test-user", "admin");
    expect(response.status).toBe(404);
    expect(response.headers["cache-control"]).toContain("no-store");
    expect(listDiscoveredCompanies).not.toHaveBeenCalled();
  });

  it("released default exposes the additions only to administrators, uncached", async () => {
    const listDiscoveredCompanies = vi.fn(async () => [adminWipro]);
    const { app } = appWith({ listDiscoveredCompanies });
    expect((await request(app).get("/api/admin/companies/discovered")).status).toBe(401);
    expect((await request(app).get("/api/admin/companies/discovered").set("x-test-user", "member")).status).toBe(403);
    expect(listDiscoveredCompanies).not.toHaveBeenCalled();
    const response = await request(app).get("/api/admin/companies/discovered").set("x-test-user", "admin");
    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(response.body).toEqual({ companies: [adminWipro] });
    expect(listDiscoveredCompanies).toHaveBeenCalledTimes(1);
  });

  it("requires authentication and the existing administrator role before reading", async () => {
    const listDiscoveredCompanies = vi.fn(async () => [adminWipro]);
    const { app } = appWith({ discoveredRequestEnabled: () => true, listDiscoveredCompanies });
    for (const [identity, status] of [["", 401], ["member", 403]] as const) {
      const response = await request(app).get("/api/admin/companies/discovered").set("x-test-user", identity);
      expect(response.status).toBe(status);
      expect(response.headers["cache-control"]).toContain("no-store");
    }
    expect(listDiscoveredCompanies).not.toHaveBeenCalled();
  });

  it("returns the real source list including empty descriptors and hidden status, uncached", async () => {
    const hidden = { ...adminWipro, status: "hidden" as const, industry: "", location: "", blurb: "", functions: [] };
    const { app } = appWith({ discoveredRequestEnabled: () => true, listDiscoveredCompanies: async () => [hidden] });
    const response = await request(app).get("/api/admin/companies/discovered").set("x-test-user", "admin");
    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(response.body).toEqual({ companies: [hidden] });
  });

  it("refuses an invalid read payload instead of publishing an invented partial company", async () => {
    const { app } = appWith({ discoveredRequestEnabled: () => true, listDiscoveredCompanies: async () => [{ ...adminWipro, primaryDomain: "not a domain" }] });
    const response = await request(app).get("/api/admin/companies/discovered").set("x-test-user", "admin");
    expect(response.status).toBe(500);
    expect(response.headers["cache-control"]).toContain("no-store");
    expect(response.body).toEqual({ error: "We could not load discovered companies" });
  });

  it("reports directory unavailability without caching a false empty list", async () => {
    const { app } = appWith({ discoveredRequestEnabled: () => true, listDiscoveredCompanies: async () => { throw new CompanyDirectoryUnavailableError(); } });
    const response = await request(app).get("/api/admin/companies/discovered").set("x-test-user", "admin");
    expect(response.status).toBe(503);
    expect(response.headers["cache-control"]).toContain("no-store");
    expect(response.body.error).toMatch(/unavailable/);
  });
});

describe("GET /api/companies/search company-name typos (SEARCH-company-typos, D-498)", () => {
  const list = async () => ({ companies: [wipro, { ...wipro, slug: "tcs", name: "TCS", domains: ["tcs.com"] }], openCount: 2 });
  it("corrects a clear typo, searching the world under the corrected name, and stays exact with exact=1", async () => {
    const discoverCompanies = vi.fn(async () => ({ companies: [], degraded: false }));
    const { app } = appWith({ listCompanyDirectory: list, discoverCompanies });
    const corrected = await request(app).get("/api/companies/search?q=wiprp");
    expect(corrected.status).toBe(200);
    expect(corrected.body.correctedQuery).toBe(wipro.name);
    expect(corrected.body.companies.map((c: { slug: string }) => c.slug)).toEqual([wipro.slug]);
    expect(discoverCompanies).toHaveBeenLastCalledWith(wipro.name, expect.any(String));
    const exact = await request(app).get("/api/companies/search?q=wiprp&exact=1");
    expect(exact.status).toBe(200);
    expect(exact.body.correctedQuery).toBeUndefined();
    expect(exact.body.companies).toEqual([]);
    expect(discoverCompanies).toHaveBeenLastCalledWith("wiprp", expect.any(String));
    expect((await request(app).get("/api/companies/search?q=wiprp&exact=yes")).status).toBe(400);
  });
  it("never corrects a real company's own name into a different listed company (#3328)", async () => {
    const scaler = { ...wipro, slug: "scaler", name: "Scaler", domains: ["scaler.com"] };
    const zscaler = { name: "Zscaler", domain: "zscaler.com", source: "wikidata" as const };
    const discoverCompanies = vi.fn(async (query: string) => ({ companies: query.toLowerCase() === "zscaler" ? [zscaler] : [], degraded: false }));
    const { app } = appWith({ listCompanyDirectory: async () => ({ companies: [scaler], openCount: 1 }), discoverCompanies });
    const r = await request(app).get("/api/companies/search?q=zscaler");
    expect(r.status).toBe(200);
    expect(r.body.correctedQuery).toBeUndefined();
    expect(r.body.companies).toEqual([]);
    expect(r.body.discovered.map((c: { name: string }) => c.name)).toEqual(["Zscaler"]);
    // The typed-name answer is reused, never read twice.
    expect(discoverCompanies).toHaveBeenCalledTimes(1);
    // A typo with no real company of that name is still corrected.
    const typo = await request(app).get("/api/companies/search?q=scalr");
    expect(typo.body.correctedQuery).toBe("Scaler");
  });
  it("adds nothing to an answer that matched", async () => {
    const { app } = appWith({ listCompanyDirectory: list, discoverCompanies: async () => ({ companies: [], degraded: false }) });
    const r = await request(app).get("/api/companies/search?q=wipro");
    expect(Object.keys(r.body).sort()).toEqual(["companies", "discovered", "discoveryState"]);
  });
});

describe("EXPLORE-clean-slugs retired company addresses", () => {
  const retired = "wipro-com-0123456789abcdef";

  it("answers the current slug for a retired address and 404s a current one", async () => {
    const { app } = appWith({ retiredSlugTarget: async slug => (slug === retired ? "wipro" : undefined) });
    await request(app).get(`/api/companies/${retired}/alias`).expect(200).expect({ slug: "wipro" });
    await request(app).get("/api/companies/wipro/alias").expect(404);
  });

  it("serves the renamed company from the old address so an old link still reads as a page", async () => {
    const { app } = appWith({
      getCompanyDirectoryEntry: async slug => (slug === "wipro" ? wipro : undefined),
      retiredSlugTarget: async () => "wipro",
    });
    const response = await request(app).get(`/api/companies/${retired}`).expect(200);
    expect(response.body.company.slug).toBe("wipro");
  });
});


describe("GET /api/companies/:slug/opportunities rules (D-517)", () => {
  const post = {
    id: 12, companyDomain: "wipro.com", kind: "hiring_now", roleTitle: "Backend Engineer",
    targetRoleUrl: "https://careers.wipro.com/jobs/12", location: null, compensation: null,
    walkInAt: null, walkInEndsAt: null, postedAt: "2026-12-15T10:00:00.000Z",
    expiresAt: "2027-01-14T10:00:00.000Z", poster: { kind: "anonymous" },
  };
  const rules = [{ kind: "check" as const, text: "Meet every must-have in the job post" }];
  const version = computeOpportunityRulesVersion(rules);

  it("returns validated rules and version, never the raw askRules columns", async () => {
    const { app } = appWith({
      getCompanyDirectoryEntry: async () => wipro,
      listCompanyOpportunities: async () => [{ ...post, askRules: rules, askRulesVersion: version }],
    });
    const response = await request(app).get("/api/companies/wipro/opportunities");
    expect(response.status).toBe(200);
    expect(response.body.opportunities[0]).toMatchObject({ id: 12, rules, rulesVersion: version });
    expect(response.body.opportunities[0]).not.toHaveProperty("askRules");
    expect(response.body.opportunities[0]).not.toHaveProperty("askRulesVersion");
  });

  it("fails closed when a stored rules version does not match its rules", async () => {
    const { app } = appWith({
      getCompanyDirectoryEntry: async () => wipro,
      listCompanyOpportunities: async () => [{ ...post, askRules: rules, askRulesVersion: "0000000000000000" }],
    });
    const response = await request(app).get("/api/companies/wipro/opportunities");
    expect(response.status).toBe(500);
  });

  it("reads a post's stored rules by id for the public company JSON", async () => {
    const { app } = appWith({
      getCompanyDirectoryEntry: async () => wipro,
      listCompanyOpportunities: async () => [post],
      listOpportunityAskRules: async ids => (ids.includes(12) ? { 12: { rules, rulesVersion: version } } : {}),
    });
    const response = await request(app).get("/api/companies/wipro/opportunities");
    expect(response.status).toBe(200);
    expect(response.body.opportunities[0]).toMatchObject({ id: 12, rules, rulesVersion: version });
    expect(response.body.opportunities[0]).not.toHaveProperty("askRules");
  });

  it("keeps the openings list when the rules read fails", async () => {
    const { app } = appWith({
      getCompanyDirectoryEntry: async () => wipro,
      listCompanyOpportunities: async () => [post],
      listOpportunityAskRules: async () => { throw new Error("rules read failed"); },
    });
    const response = await request(app).get("/api/companies/wipro/opportunities");
    expect(response.status).toBe(200);
    expect(response.body.opportunities[0]).toEqual(post);
  });
});

describe("D-536 unlisted-domain opening company pages", () => {
  const reviewerPost = {
    id: 501, companyDomain: "reviewer.skipwait.me", kind: "walk_in", roleTitle: "QA Walk-in Role",
    targetRoleUrl: null, location: "Pune", compensation: null,
    walkInAt: "2026-12-17T09:00:00.000Z", walkInEndsAt: "2026-12-17T13:00:00.000Z",
    postedAt: "2026-12-16T10:00:00.000Z", expiresAt: "2027-01-15T10:00:00.000Z", poster: { kind: "anonymous" },
  };

  it("serves the live opening and minimal factual company for an unlisted verified domain", async () => {
    const { app } = appWith({
      listCompanyDirectory: async () => ({ companies: [wipro] }),
      getCompanyDirectoryEntry: async () => undefined,
      listUnlistedOpeningPosts: async () => [reviewerPost],
      getDomainReferrerPresence: async domain => (domain === "reviewer.skipwait.me" ? "present" : "none"),
    });
    const list = await request(app).get("/api/companies/reviewer/opportunities");
    expect(list.status).toBe(200);
    expect(list.headers["cache-control"]).toBe("public, max-age=60");
    expect(companyOpportunitiesResponseSchema.parse(list.body)).toEqual({ opportunities: [reviewerPost] });
    expect(JSON.stringify(list.body)).not.toMatch(/ownerId|ownerEmail|workEmail/i);

    const detail = await request(app).get("/api/companies/reviewer");
    expect(detail.status).toBe(200);
    expect(detail.headers["cache-control"]).toBe("public, max-age=60");
    expect(companyDetailResponseSchema.parse(detail.body).company).toEqual({
      slug: "reviewer", name: "reviewer.skipwait.me", initials: "RS",
      industry: "", location: "", functions: [], blurb: "",
      domains: ["reviewer.skipwait.me"], referrerPresence: "present",
    });
    expect(JSON.stringify(detail.body)).not.toMatch(/ownerId|ownerEmail|workEmail/i);
  });

  it("a listed company slug always wins and never shows the unlisted post", async () => {
    const listedReviewer: PublicCompany = { ...wipro, slug: "reviewer", name: "Reviewer Corp", initials: "RC", domains: ["reviewer.com"] };
    const listOpportunities = vi.fn(async () => []);
    const listUnlistedOpeningPosts = vi.fn(async () => [reviewerPost]);
    const { app } = appWith({
      listCompanyDirectory: async () => ({ companies: [listedReviewer] }),
      getCompanyDirectoryEntry: async slug => (slug === "reviewer" ? listedReviewer : undefined),
      listCompanyOpportunities: listOpportunities,
      listUnlistedOpeningPosts,
    });
    const list = await request(app).get("/api/companies/reviewer/opportunities");
    expect(list.status).toBe(200);
    expect(list.body.opportunities).toEqual([]);
    expect(listOpportunities).toHaveBeenCalledWith(["reviewer.com"], expect.any(Number));
    expect(listUnlistedOpeningPosts).not.toHaveBeenCalled();
    const detail = await request(app).get("/api/companies/reviewer");
    expect(detail.status).toBe(200);
    expect(detail.body.company.name).toBe("Reviewer Corp");
  });

  it("excludes a domain owned by a listed company from an unlisted slug", async () => {
    const listedAcme: PublicCompany = { ...wipro, slug: "go-acme", name: "Acme", initials: "A", domains: ["acme.com"] };
    const listedPost = { ...reviewerPost, companyDomain: "acme.com" };
    const { app } = appWith({
      listCompanyDirectory: async () => ({ companies: [listedAcme] }),
      getCompanyDirectoryEntry: async () => undefined,
      listUnlistedOpeningPosts: async () => [listedPost],
    });
    expect((await request(app).get("/api/companies/acme/opportunities")).status).toBe(404);
    expect((await request(app).get("/api/companies/acme")).status).toBe(404);
  });

  it("keeps unknown, malformed and closed/expired slugs away from the page", async () => {
    const { app } = appWith({
      listCompanyDirectory: async () => ({ companies: [wipro] }),
      getCompanyDirectoryEntry: async () => undefined,
      listUnlistedOpeningPosts: async () => [],
    });
    expect((await request(app).get("/api/companies/unknown/opportunities")).status).toBe(404);
    expect((await request(app).get("/api/companies/unknown")).status).toBe(404);
    expect((await request(app).get("/api/companies/Bad_Slug")).status).toBe(400);
    expect((await request(app).get("/api/companies/Bad_Slug/opportunities")).status).toBe(400);
  });
});
