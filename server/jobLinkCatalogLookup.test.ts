// START-catalog-preview (D-754): the preview answers a permitted board job from the open catalog
// row by provider + board token + external id through the existing unique indexes, read-only.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { catalogJobs, companies, companyDomains, companyJobSources } from "../drizzle/schema";
import { createInMemoryDrizzle } from "./inMemoryDrizzle.testkit";

const database = vi.hoisted(() => ({ getDb: vi.fn() }));
vi.mock("./db", async importOriginal => ({ ...await importOriginal<typeof import("./db")>(), getDb: database.getDb }));

import { createJobLinkCatalogJobByIdLookup, createJobLinkCatalogJobLookup, createJobLinkCatalogLookup, createJobLinkCatalogPreviewByIdLookup, createJobLinkCatalogPreviewByUrlLookup, JOB_LINK_CATALOG_LOOKUP_TIMEOUT_MS, withJobLinkCatalogLookupTimeout } from "./jobLinkCatalogLookup";

const NOW = new Date("2026-12-19T12:00:00Z");
const ASHBY_ID = "b942f43e-6684-47f5-8caf-36af4cbfa7e8";
const LEVER_ID = "f10a06c2-0589-4b4b-8a4d-04deac23c82d";
const LEVER_POSTING = `https://jobs.lever.co/palantir/${LEVER_ID}`;
const LEVER_FORM = "https://jobs.lever.co/palantir/11111111-2222-3333-4444-555555555555/apply";
const CISCO_WORKDAY = "https://cisco.wd5.myworkdayjobs.com/Cisco_Careers/job/Armenia/Software-Engineer_2034829/apply";
const CISCO_CLOSED = "https://cisco.wd5.myworkdayjobs.com/Cisco_Careers/job/Armenia/Closed-Role_1/apply";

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
    [companies, [company(10, "zapier", "Zapier"), company(20, "palantir", "Palantir"), company(30, "hiddenco", "Hidden Co", "hidden"), company(40, "cisco", "Cisco")]],
    [companyDomains, [
      domain(1, 10, "zapier.com", true), domain(2, 10, "zapier.io", false),
      domain(3, 20, "palantir.com", true), domain(4, 30, "hiddenco.com", true),
      domain(5, 40, "cisco.com", true),
    ]],
    [companyJobSources, [
      source(5, 10, "ashby", "zapier", "verified"),
      source(6, 20, "lever", "palantir", "verified"),
      source(7, 10, "greenhouse", "zapier-gh", "unverified"),
      source(8, 30, "ashby", "hiddenco", "verified"),
      // SEARCH-board-job-link (D-763): a verified Greenhouse board with an open job, a closed job and a Stripe-style apply URL.
      source(9, 20, "greenhouse", "palantir-gh", "verified"),
      // START-workday-catalog-preview (D-1308): a verified Workday board whose open and closed postings carry apply URLs.
      source(10, 40, "workday", "cisco.wd5.myworkdayjobs.com/Cisco_Careers", "verified"),
    ]],
    [catalogJobs, [
      job(100, 10, 5, ASHBY_ID, "Sr. Backend Engineer"),
      job(101, 10, 5, "closed-ashby-1", "Old Role", NOW),
      job(102, 20, 6, LEVER_ID, "Forward Deployed Engineer"),
      job(103, 10, 7, "5514560008", "Unverified Role"),
      job(104, 30, 8, "hidden-1", "Hidden Role"),
      { ...job(105, 20, 9, "8467511", "Head of Specialist Solutions Architecture"), locations: JSON.stringify(["Bengaluru"]), applyUrl: "https://palantir.com/jobs/search?gh_jid=8467511", workMode: "hybrid" },
      job(106, 20, 9, "8467512", "Closed Greenhouse Role", NOW),
      // The by-URL lookup matches by canonical apply URL; closed, unverified and hidden rows stay null.
      { ...job(107, 40, 10, "Software-Engineer_2034829", "Software Engineer"), applyUrl: CISCO_WORKDAY },
      { ...job(108, 40, 10, "Closed-Role_1", "Closed Workday Role", NOW), applyUrl: CISCO_CLOSED },
      { ...job(109, 10, 7, "unverified-by-url", "Unverified URL Role"), applyUrl: "https://jobs.example.test/unverified-by-url" },
      { ...job(110, 30, 8, "hidden-by-url", "Hidden URL Role"), applyUrl: "https://jobs.example.test/hidden-by-url" },
      { ...job(111, 20, 6, "lever-posting-1", "Lever Posting Role"), applyUrl: LEVER_POSTING },
      { ...job(112, 20, 6, "lever-form-1", "Lever Form Role"), applyUrl: LEVER_FORM },
      // A spelling variant of row 105's link (www + trailing slash) is matched through the shared apply-URL forms.
      { ...job(113, 20, 9, "8467513", "Spelled Greenhouse Role"), applyUrl: "https://www.palantir.com/jobs/search/?gh_jid=8467513" },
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

// START-workday-catalog-preview (D-1308): a forbidden-host link (Workday) matching an open catalog row by
// canonical apply URL answers from that row through the same predicates and spellings as the search lookup.
describe("createJobLinkCatalogPreviewByUrlLookup (START-workday-catalog-preview)", () => {
  it("matches an open Workday catalog row by its canonical apply URL", async () => {
    const lookup = createJobLinkCatalogPreviewByUrlLookup();
    await expect(lookup(CISCO_WORKDAY)).resolves.toEqual({
      companyDomain: "cisco.com", companyName: "Cisco", roleTitle: "Software Engineer", closed: false,
    });
  });

  it("matches the canonical apply URL spellings shared with the search lookup", async () => {
    const lookup = createJobLinkCatalogPreviewByUrlLookup();
    await expect(lookup("https://palantir.com/jobs/search/?gh_jid=8467513")).resolves.toEqual({
      companyDomain: "palantir.com", companyName: "Palantir", roleTitle: "Spelled Greenhouse Role", closed: false,
    });
    await expect(lookup("https://palantir.com/jobs/search?gh_jid=8467513")).resolves.toEqual({
      companyDomain: "palantir.com", companyName: "Palantir", roleTitle: "Spelled Greenhouse Role", closed: false,
    });
    await expect(lookup("https://www.palantir.com/jobs/search/?gh_jid=8467513")).resolves.toEqual({
      companyDomain: "palantir.com", companyName: "Palantir", roleTitle: "Spelled Greenhouse Role", closed: false,
    });
  });

  it("matches the Ashby/Lever posting/form counterpart in either direction", async () => {
    const lookup = createJobLinkCatalogPreviewByUrlLookup();
    await expect(lookup(LEVER_POSTING)).resolves.toMatchObject({ companyName: "Palantir", roleTitle: "Lever Posting Role", closed: false });
    await expect(lookup(`${LEVER_POSTING}/apply`)).resolves.toMatchObject({ companyName: "Palantir", roleTitle: "Lever Posting Role", closed: false });
    await expect(lookup(LEVER_FORM)).resolves.toMatchObject({ companyName: "Palantir", roleTitle: "Lever Form Role", closed: false });
    await expect(lookup(LEVER_FORM.replace(/\/apply$/, ""))).resolves.toMatchObject({ companyName: "Palantir", roleTitle: "Lever Form Role", closed: false });
  });

  it("returns null for a closed row, an unverified source, a hidden company, an unknown URL or no database", async () => {
    const lookup = createJobLinkCatalogPreviewByUrlLookup();
    await expect(lookup(CISCO_CLOSED)).resolves.toBeNull();
    await expect(lookup("https://jobs.example.test/unverified-by-url")).resolves.toBeNull();
    await expect(lookup("https://jobs.example.test/hidden-by-url")).resolves.toBeNull();
    await expect(lookup("https://cisco.wd5.myworkdayjobs.com/Cisco_Careers/job/Armenia/Unknown_1/apply")).resolves.toBeNull();
    database.getDb.mockResolvedValue(null);
    await expect(lookup(CISCO_WORKDAY)).resolves.toBeNull();
  });
});

describe("withJobLinkCatalogLookupTimeout", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns null after the bound when the catalog read never settles", async () => {
    await expect(withJobLinkCatalogLookupTimeout(new Promise<null>(() => {}), 5)).resolves.toBeNull();
  });

  // START-preview-catalog-timeout (D-41001): a slow-but-successful catalog read is not thrown away at 1.5 s.
  it("returns the match of a lookup that settles after the old 1500 ms bound", async () => {
    vi.useFakeTimers();
    const match = { companyDomain: "cisco.com", companyName: "Cisco", roleTitle: "ASIC Physical Design Engineer", closed: false };
    const slow = new Promise<typeof match>(resolve => { setTimeout(() => resolve(match), 1600); });
    const result = withJobLinkCatalogLookupTimeout(slow);
    await vi.advanceTimersByTimeAsync(1600);
    await expect(result).resolves.toEqual(match);
  });
});

// START-preview-catalog-timeout (D-41001): the shared catalog bound stays inside the client's own preview wait.
describe("JOB_LINK_CATALOG_LOOKUP_TIMEOUT_MS (START-preview-catalog-timeout, D-41001)", () => {
  it("bounds the catalog read at 5000 ms, below the client's 8000 ms preview timeout", () => {
    const source = readFileSync(new URL("../client/src/pages/explore/jobLinkPrefill.ts", import.meta.url), "utf8");
    const clientWait = Number(source.match(/const REQUEST_TIMEOUT_MS = (\d+);/)?.[1]);
    expect(clientWait).toBe(8000);
    expect(JOB_LINK_CATALOG_LOOKUP_TIMEOUT_MS).toBe(5000);
    expect(JOB_LINK_CATALOG_LOOKUP_TIMEOUT_MS).toBeLessThan(clientWait);
  });
});
