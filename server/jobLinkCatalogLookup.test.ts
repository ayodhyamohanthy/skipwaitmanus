// START-catalog-preview (D-754): the preview answers a permitted board job from the open catalog
// row by provider + board token + external id through the existing unique indexes, read-only.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { catalogJobs, companies, companyDomains, companyJobSources } from "../drizzle/schema";
import { createInMemoryDrizzle } from "./inMemoryDrizzle.testkit";

const database = vi.hoisted(() => ({ getDb: vi.fn() }));
vi.mock("./db", async importOriginal => ({ ...await importOriginal<typeof import("./db")>(), getDb: database.getDb }));

import { createJobLinkCatalogLookup } from "./jobLinkCatalogLookup";

const NOW = new Date("2026-12-19T12:00:00Z");
const ASHBY_ID = "b942f43e-6684-47f5-8caf-36af4cbfa7e8";
const LEVER_ID = "f10a06c2-0589-4b4b-8a4d-04deac23c82d";

const company = (id: number, slug: string, name: string, status: "listed" | "hidden" = "listed") => ({
  id, slug, name, initials: name.slice(0, 2).toUpperCase(), industry: "Software", location: "Remote",
  functions: "[]", blurb: "", status, sortOrder: 0, createdAt: NOW, updatedAt: NOW,
});
const domain = (id: number, companyId: number, value: string, isPrimary: boolean) => ({ id, companyId, domain: value, isPrimary, createdAt: NOW });
const source = (id: number, companyId: number, provider: string, boardToken: string, status: "verified" | "unverified" | "failing") => ({
  id, companyId, provider, boardToken, evidenceUrl: `https://jobs.example.test/${boardToken}`, verifiedAt: NOW,
  lastFetchedAt: NOW, lastCount: 1, etag: null, status, createdAt: NOW, updatedAt: NOW,
});
const job = (id: number, companyId: number, sourceId: number, externalId: string, title: string, closedAt: Date | null = null) => ({
  id, companyId, sourceId, externalId, title, rawLocation: "Remote", locations: "[]", workMode: "remote",
  department: null, jobFunction: null, level: 7, applyUrl: `https://jobs.example.test/${externalId}`, snippet: "",
  publishedAt: NOW, createdAt: NOW, updatedAt: NOW, firstSeenAt: NOW, lastSeenAt: NOW, closedAt,
  employmentType: null, salaryMin: null, salaryMax: null, salaryCurrency: null, salaryPeriod: null, dedupeKey: null,
});

function fixture() {
  return createInMemoryDrizzle([
    [companies, [company(10, "zapier", "Zapier"), company(20, "palantir", "Palantir"), company(30, "hiddenco", "Hidden Co", "hidden")]],
    [companyDomains, [
      domain(1, 10, "zapier.com", true), domain(2, 10, "zapier.io", false),
      domain(3, 20, "palantir.com", true), domain(4, 30, "hiddenco.com", true),
    ]],
    [companyJobSources, [
      source(5, 10, "ashby", "zapier", "verified"),
      source(6, 20, "lever", "palantir", "verified"),
      source(7, 10, "greenhouse", "zapier-gh", "unverified"),
      source(8, 30, "ashby", "hiddenco", "verified"),
    ]],
    [catalogJobs, [
      job(100, 10, 5, ASHBY_ID, "Sr. Backend Engineer"),
      job(101, 10, 5, "closed-ashby-1", "Old Role", NOW),
      job(102, 20, 6, LEVER_ID, "Forward Deployed Engineer"),
      job(103, 10, 7, "5514560008", "Unverified Role"),
      job(104, 30, 8, "hidden-1", "Hidden Role"),
    ]],
  ]);
}

beforeEach(() => {
  database.getDb.mockReset();
  database.getDb.mockResolvedValue(fixture().db);
});

describe("createJobLinkCatalogLookup (START-catalog-preview, D-754)", () => {
  it("finds an open Ashby catalog job by provider, board token and external id", async () => {
    const lookup = createJobLinkCatalogLookup();
    await expect(lookup({ provider: "ashby", boardToken: "zapier", externalId: ASHBY_ID })).resolves.toEqual({
      companyDomain: "zapier.com", companyName: "Zapier", roleTitle: "Sr. Backend Engineer", closed: false,
    });
  });

  it("finds an open Lever catalog job and reports a closed catalog job as closed", async () => {
    const lookup = createJobLinkCatalogLookup();
    await expect(lookup({ provider: "lever", boardToken: "palantir", externalId: LEVER_ID })).resolves.toEqual({
      companyDomain: "palantir.com", companyName: "Palantir", roleTitle: "Forward Deployed Engineer", closed: false,
    });
    await expect(lookup({ provider: "ashby", boardToken: "zapier", externalId: "closed-ashby-1" })).resolves.toEqual({
      companyDomain: "zapier.com", companyName: "Zapier", roleTitle: "Old Role", closed: true,
    });
  });

  it("matches a display-capitalised board token to the stored lower-case source", async () => {
    const lookup = createJobLinkCatalogLookup();
    await expect(lookup({ provider: "ashby", boardToken: "Zapier", externalId: ASHBY_ID })).resolves.toMatchObject({ companyName: "Zapier", closed: false });
  });

  it("returns null for an unknown board, unknown job, unverified source or hidden company", async () => {
    const lookup = createJobLinkCatalogLookup();
    await expect(lookup({ provider: "ashby", boardToken: "unknown", externalId: ASHBY_ID })).resolves.toBeNull();
    await expect(lookup({ provider: "ashby", boardToken: "zapier", externalId: "not-a-job" })).resolves.toBeNull();
    await expect(lookup({ provider: "greenhouse", boardToken: "zapier-gh", externalId: "5514560008" })).resolves.toBeNull();
    await expect(lookup({ provider: "ashby", boardToken: "hiddenco", externalId: "hidden-1" })).resolves.toBeNull();
  });

  it("returns null when the database is unavailable", async () => {
    database.getDb.mockResolvedValue(null);
    const lookup = createJobLinkCatalogLookup();
    await expect(lookup({ provider: "ashby", boardToken: "zapier", externalId: ASHBY_ID })).resolves.toBeNull();
  });
});
