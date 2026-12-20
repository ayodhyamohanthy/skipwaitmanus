// START-catalog-preview (D-754): the preview answers a permitted board job from the open catalog
// row by provider + board token + external id through the existing unique indexes, read-only.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { catalogJobs, companies, companyDomains, companyJobSources } from "../drizzle/schema";
import { createInMemoryDrizzle } from "./inMemoryDrizzle.testkit";

const database = vi.hoisted(() => ({ getDb: vi.fn() }));
vi.mock("./db", async importOriginal => ({ ...await importOriginal<typeof import("./db")>(), getDb: database.getDb }));

import { createJobLinkCatalogJobByIdLookup, createJobLinkCatalogJobLookup, createJobLinkCatalogLookup, createJobLinkCatalogPreviewByIdLookup } from "./jobLinkCatalogLookup";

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
      // SEARCH-board-job-link (D-763): a verified Greenhouse board with an open job, a closed job and a Stripe-style apply URL.
      source(9, 20, "greenhouse", "palantir-gh", "verified"),
    ]],
    [catalogJobs, [
      job(100, 10, 5, ASHBY_ID, "Sr. Backend Engineer"),
      job(101, 10, 5, "closed-ashby-1", "Old Role", NOW),
      job(102, 20, 6, LEVER_ID, "Forward Deployed Engineer"),
      job(103, 10, 7, "5514560008", "Unverified Role"),
      job(104, 30, 8, "hidden-1", "Hidden Role"),
      { ...job(105, 20, 9, "8467511", "Head of Specialist Solutions Architecture"), locations: JSON.stringify(["Bengaluru"]), applyUrl: "https://palantir.com/jobs/search?gh_jid=8467511", workMode: "hybrid" },
      job(106, 20, 9, "8467512", "Closed Greenhouse Role", NOW),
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

// SEARCH-board-job-link (D-763): GET /api/search answers a permitted board job URL from the open catalog
// row by the same (provider, boardToken, externalId) lookup the preview route uses; a closed job is no match.
describe("createJobLinkCatalogJobLookup (SEARCH-board-job-link, D-763)", () => {
  it("returns the open catalog row for a Greenhouse board job by provider, board token and external id", async () => {
    const lookup = createJobLinkCatalogJobLookup();
    await expect(lookup({ provider: "greenhouse", boardToken: "palantir-gh", externalId: "8467511" })).resolves.toEqual({
      id: 105, companyId: 20, companySlug: "palantir", companyName: "Palantir",
      title: "Head of Specialist Solutions Architecture", locations: JSON.stringify(["Bengaluru"]),
      applyUrl: "https://palantir.com/jobs/search?gh_jid=8467511", publishedAt: NOW, level: 7,
      closedAt: null, workMode: "hybrid", updatedAt: NOW,
    });
  });

  it("matches a display-capitalised board token to the stored lower-case source", async () => {
    const lookup = createJobLinkCatalogJobLookup();
    await expect(lookup({ provider: "greenhouse", boardToken: "Palantir-GH", externalId: "8467511" })).resolves.toMatchObject({ id: 105, companySlug: "palantir" });
  });

  it("returns null for a closed job, an unknown job or board, an unverified source, a hidden company or no database", async () => {
    const lookup = createJobLinkCatalogJobLookup();
    await expect(lookup({ provider: "greenhouse", boardToken: "palantir-gh", externalId: "8467512" })).resolves.toBeNull();
    await expect(lookup({ provider: "greenhouse", boardToken: "palantir-gh", externalId: "not-a-job" })).resolves.toBeNull();
    await expect(lookup({ provider: "greenhouse", boardToken: "unknown", externalId: "8467511" })).resolves.toBeNull();
    await expect(lookup({ provider: "greenhouse", boardToken: "zapier-gh", externalId: "5514560008" })).resolves.toBeNull();
    await expect(lookup({ provider: "ashby", boardToken: "hiddenco", externalId: "hidden-1" })).resolves.toBeNull();
    database.getDb.mockResolvedValue(null);
    await expect(lookup({ provider: "greenhouse", boardToken: "palantir-gh", externalId: "8467511" })).resolves.toBeNull();
  });
});

// SEARCH-own-job-page-link (D-866): a SkipWait job page URL names a catalog job by its id; the
// preview and search lookups answer the real employer, open or closed, never skipwait.me.
describe("createJobLinkCatalogJobByIdLookup / createJobLinkCatalogPreviewByIdLookup (SEARCH-own-job-page-link, D-866)", () => {
  it("returns the open catalog row by id for search", async () => {
    const lookup = createJobLinkCatalogJobByIdLookup();
    await expect(lookup(105)).resolves.toEqual({
      id: 105, companyId: 20, companySlug: "palantir", companyName: "Palantir",
      title: "Head of Specialist Solutions Architecture", locations: JSON.stringify(["Bengaluru"]),
      applyUrl: "https://palantir.com/jobs/search?gh_jid=8467511", publishedAt: NOW, level: 7,
      closedAt: null, workMode: "hybrid", updatedAt: NOW,
    });
  });

  it("returns a closed catalog row with closedAt set so the caller can answer honestly", async () => {
    const lookup = createJobLinkCatalogJobByIdLookup();
    await expect(lookup(106)).resolves.toMatchObject({ id: 106, companySlug: "palantir", title: "Closed Greenhouse Role", closedAt: NOW });
  });

  it("returns the real employer match for the preview, open and closed", async () => {
    const lookup = createJobLinkCatalogPreviewByIdLookup();
    await expect(lookup(105)).resolves.toEqual({
      companyDomain: "palantir.com", companyName: "Palantir", roleTitle: "Head of Specialist Solutions Architecture", closed: false,
    });
    await expect(lookup(106)).resolves.toEqual({
      companyDomain: "palantir.com", companyName: "Palantir", roleTitle: "Closed Greenhouse Role", closed: true,
    });
  });

  it("returns null for an unknown id, an unverified source, a hidden company, an invalid id or no database", async () => {
    const search = createJobLinkCatalogJobByIdLookup();
    const preview = createJobLinkCatalogPreviewByIdLookup();
    for (const id of [999, 103, 104, 0, -1, 1.5]) {
      await expect(search(id), String(id)).resolves.toBeNull();
      await expect(preview(id), String(id)).resolves.toBeNull();
    }
    database.getDb.mockResolvedValue(null);
    await expect(search(105)).resolves.toBeNull();
    await expect(preview(105)).resolves.toBeNull();
  });
});
