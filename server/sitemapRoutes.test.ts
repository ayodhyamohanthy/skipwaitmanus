import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MOBILE_LANDING_V2 } from "@shared/landingContent";
import { companySeoJobSchema, companySeoSourceSchema, createCompanySeoResolver, type CompanySeoPublication } from "@shared/companySeo";
import { SITEMAP_STATIC_ROUTES } from "@shared/sitemap";
import { SITEMAP_CHILD_PATHS, SITEMAP_JOB_CHILD_PATHS, sitemapChildLocations } from "@shared/sitemapChildren";
import type { CompanyDomainRecord, CompanyRecord } from "./companyDirectorySource";
import type { CompanySeoStoredSnapshot } from "./companySeoStore";
import { JOB_SITEMAP_MAX_URLS, JOB_SITEMAP_PAGE_SIZE } from "./jobExplorerStore";
import { companySeoPublicationFromSnapshot, registerSitemapRoutes } from "./sitemapRoutes";

const sitemapStubs = vi.hoisted(() => ({
  resolverCalls: 0,
  source: {
    loadCompanies: async (): Promise<CompanyRecord[]> => [],
    loadDomains: async (): Promise<CompanyDomainRecord[]> => [],
  },
  store: {
    listCurrent: async (_cursor: string | null, _limit: number, _nowMs: number): Promise<{ snapshots: CompanySeoStoredSnapshot[]; nextCursor: string | null }> => ({ snapshots: [], nextCursor: null }),
  } as {
    listCurrent: (cursor: string | null, limit: number, nowMs: number) => Promise<{ snapshots: CompanySeoStoredSnapshot[]; nextCursor: string | null }>;
    listCurrentBatch?: (maxRows: number, nowMs: number) => Promise<CompanySeoStoredSnapshot[] | null>;
  },
}));
vi.mock("../shared/companySeo", async importOriginal => {
  const actual = await importOriginal<typeof import("../shared/companySeo")>();
  return {
    ...actual,
    createCompanySeoResolver: (...args: Parameters<typeof actual.createCompanySeoResolver>) => {
      sitemapStubs.resolverCalls += 1;
      return actual.createCompanySeoResolver(...args);
    },
  };
});
vi.mock("./companySeoStore", () => ({ createMysqlCompanySeoStore: () => sitemapStubs.store }));
vi.mock("./companyDirectorySource", () => ({ resolveCompanySource: async () => sitemapStubs.source }));

// JOBS-sitemap-split (D-60000): the jobs store and title lookup for the >50,000-job split tests.
const jobsStub = vi.hoisted(() => ({
  ids: [] as number[],
  dbDown: false,
  pagesRead: [] as number[],
  slicesRead: [] as Array<{ offset: number; limit: number }>,
  titleReads: 0,
}));
vi.mock("./jobExplorerStore", async importOriginal => {
  const actual = await importOriginal<typeof import("./jobExplorerStore")>();
  return {
    ...actual,
    createJobExplorerStore: () => ({
      sitemapPage: async (page: number) => {
        jobsStub.pagesRead.push(page);
        const start = page * actual.JOB_SITEMAP_PAGE_SIZE;
        return {
          total: jobsStub.ids.length,
          jobs: jobsStub.ids.slice(start, start + actual.JOB_SITEMAP_PAGE_SIZE).map(id => ({ id, lastmod: "2026-12-11" })),
        };
      },
      sitemapSlice: async (offset: number, limit: number) => {
        if (jobsStub.dbDown) throw new Error("Database unavailable");
        jobsStub.slicesRead.push({ offset, limit });
        return {
          total: jobsStub.ids.length,
          jobs: jobsStub.ids.slice(offset, offset + limit).map(id => ({ id, title: `Role ${id}`, lastmod: "2026-12-11" })),
        };
      },
    }),
  };
});
vi.mock("./db", () => ({
  getDb: async () => {
    if (jobsStub.dbDown) return null;
    return {
      select: () => ({
        from: () => ({
          where: async (condition: unknown) => {
            jobsStub.titleReads += 1;
            const ids: number[] = [];
            for (const chunk of ((condition as { queryChunks?: unknown[] }).queryChunks ?? [])) {
              if (!Array.isArray(chunk)) continue;
              for (const entry of chunk) {
                const value = (entry as { value?: unknown }).value;
                if (typeof value === "number") ids.push(value);
              }
            }
            return ids.map(id => ({ id, title: `Role ${id}` }));
          },
        }),
      }),
    };
  },
}));

const appFor = (deps: Parameters<typeof registerSitemapRoutes>[1]) => { const app = express(); registerSitemapRoutes(app, deps); return app; };

const NOW = Date.parse("2026-12-16T10:00:00.000Z");
const CHECKED = "2026-12-16T09:00:00.000Z";
const GENERATED = "2026-12-16T09:30:00.000Z";
const EXPIRES = "2026-12-16T13:30:00.000Z";
const LASTMOD = "2026-12-15T09:30:00.000Z";

function readyDocument(identity: Record<string, unknown>, canonicalPath: string) {
  const domain = identity.domain as string;
  return {
    version: 1 as const, state: "ready" as const, identity, canonicalPath,
    name: identity.kind === "directory" ? "Acme" : "Zeta", officialWebsite: `https://${domain}/`,
    jobs: [{
      id: "role-1", sourceKey: "careers", title: "Software Engineer", locations: ["Remote"],
      level: companySeoJobSchema.shape.level.parse(2), jobFunction: null,
      publishedAt: LASTMOD, applyUrl: `https://${domain}/careers/role-1`,
    }],
    sources: [{
      key: "careers", provider: companySeoSourceSchema.shape.provider.parse("greenhouse"),
      boardUrl: `https://${domain}/careers`, checkedAt: CHECKED,
    }],
    checkedAt: CHECKED, total: 1, truncated: false,
    generatedAt: GENERATED, validUntil: EXPIRES, digest: "a".repeat(64),
    presence: "unknown" as const, indexable: true,
  };
}

function publication(identity: Record<string, unknown> = { kind: "directory", slug: "acme", domain: "acme.com" },
  canonicalPath = "/explore/acme", lastmod: string | null = LASTMOD): CompanySeoPublication {
  return {
    version: 1, lastmod,
    document: readyDocument(identity, canonicalPath),
  } as CompanySeoPublication;
}

function snapshot(identity: Record<string, unknown> = { kind: "directory", slug: "acme", domain: "acme.com" },
  canonicalPath = "/explore/acme", state: "ready" | "empty" = "ready") {
  const document = readyDocument(identity, canonicalPath);
  const { presence: _presence, indexable: _indexable, ...payload } = document;
  return {
    domain: (identity as { domain: string }).domain, companyId: 1, generation: "1", refreshGeneration: "1",
    contentLastmod: LASTMOD, payload: { ...payload, state },
  };
}

const records = [
  { slug: "acme", primaryDomain: "acme.com", aliasDomains: ["acme.co"], status: "listed" as const },
];

describe("company SEO publication conversion from stored snapshots", () => {
  it("republishes a listed, current, ready snapshot with its content lastmod", () => {
    const result = companySeoPublicationFromSnapshot(snapshot(), records, NOW);
    expect(result?.document.state).toBe("ready");
    expect(result?.document.identity).toEqual({ kind: "directory", slug: "acme", domain: "acme.com" });
    expect(result?.lastmod).toBe(LASTMOD);
  });

  it("refuses hidden, re-pointed, expired, empty and stale-origin directory snapshots", () => {
    expect(companySeoPublicationFromSnapshot(snapshot(), [{ ...records[0], status: "hidden" }], NOW)).toBeNull();
    expect(companySeoPublicationFromSnapshot(snapshot({ kind: "directory", slug: "acme", domain: "old.com" }, "/explore/acme"), records, NOW)).toBeNull();
    expect(companySeoPublicationFromSnapshot(snapshot(), records, Date.parse(EXPIRES))).toBeNull();
    expect(companySeoPublicationFromSnapshot(snapshot(undefined, undefined, "empty"), records, NOW)).toBeNull();
    expect(companySeoPublicationFromSnapshot(snapshot(), [], NOW)).toBeNull();
  });

  it("keeps an unclaimed worldwide candidate and vetoes a domain now owned by the directory", () => {
    const worldwide = snapshot({ kind: "worldwide", domain: "zeta.com" }, "/companies/zeta.com");
    expect(companySeoPublicationFromSnapshot(worldwide, records, NOW)?.document.identity).toEqual({ kind: "worldwide", domain: "zeta.com" });
    const claimed = snapshot({ kind: "worldwide", domain: "acme.co" }, "/companies/acme.co");
    expect(companySeoPublicationFromSnapshot(claimed, records, NOW)).toBeNull();
    expect(companySeoPublicationFromSnapshot(claimed, [{ ...records[0], status: "hidden" }], NOW)).toBeNull();
  });

  it("accepts one prepared resolver as well as raw directory records", () => {
    const resolver = createCompanySeoResolver(records);
    expect(companySeoPublicationFromSnapshot(snapshot(), resolver, NOW)?.document.state).toBe("ready");
    expect(companySeoPublicationFromSnapshot(snapshot(), resolver, Date.parse(EXPIRES))).toBeNull();
    expect(companySeoPublicationFromSnapshot(snapshot({ kind: "directory", slug: "acme", domain: "old.com" }, "/explore/acme"), resolver, NOW)).toBeNull();
  });
});

describe("container sitemap (served from the DB, no cross-service fetch)", () => {
  // SEARCH-sitemap-children (owner, 28 Dec 2026): the index named two children and the edge answered both
  // with a 404 and the app shell, so the site published no URLs at all. This is the container half of the
  // guarantee: the index names the shared list, and every child in that list answers XML here.
  it("names the shared children in its index and serves each one as XML", async () => {
    const app = appFor({
      listCompanySlugs: async () => [{ slug: "wipro" }],
      listJobsSitemap: async () => ({ jobs: [], note: "ok" }),
      enabled: false,
    });
    const index = await request(app).get("/sitemap.xml").set("Host", "skipwait.me");
    expect(index.status).toBe(200);
    const named = Array.from(index.text.matchAll(/<loc>([^<]+)<\/loc>/g)).map(match => match[1]);
    expect(named).toEqual(sitemapChildLocations("https://skipwait.me").map(entry => entry.loc));
    for (const child of SITEMAP_CHILD_PATHS) {
      const res = await request(app).get(child).set("Host", "skipwait.me");
      expect(res.status, child).toBe(200);
      expect(res.headers["content-type"], child).toContain("application/xml");
      expect(res.text, child).toContain("<urlset");
      expect(res.text, child).toContain("source=api-container");
    }
    const pages = await request(app).get(SITEMAP_CHILD_PATHS[0]).set("Host", "skipwait.me");
    expect(pages.text).toContain("<loc>https://skipwait.me/</loc>");
  });

  it("lists real pages only: static routes and company pages, and no query-string job URLs", async () => {
    const app = appFor({ listCompanySlugs: async () => [{ slug: "wipro" }, { slug: "" }, {}], enabled: false });
    const res = await request(app).get("/sitemap-pages.xml").set("Host", "skipwait.me");
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("application/xml");
    // SEARCH-job-pages: /jobs?job=<id> is the app shell with a canonical at /jobs, so it is not a page to index.
    expect(res.text).toContain(`<!-- live: companies=1 (db), jobs=separate files (${SITEMAP_JOB_CHILD_PATHS.join(", ")}), source=api-container -->`);
    expect(res.text).toContain("<loc>https://skipwait.me/</loc>");
    expect(res.text).toContain("<loc>https://skipwait.me/explore/wipro</loc>");
    expect(res.text).not.toContain("/jobs?job=");
    // 47 static routes now (REFER-door adds /refer; QUALITY-public-agent-read adds the 9 public info pages:
    // /help, /guidelines, /safety, /report, /suggest-company, /for-companies, /developers, /app-states, /emails),
    // plus /how-it-works while MOBILE_LANDING_V2 is on, plus one company page.
    // +1 for the /es landing twin (I18N-es-pt-landing wave B); wave C adds one more for /pt-br; +1 for /account-deletion (D-2023).
    // This literal and seoRouteCoverage.test.ts guard different failures on purpose: the count catches a route that
    // disappears from the sitemap, and the coverage check catches a route that is still advertised while nothing
    // renders it. Neither implies the other, so both stay.
    expect(res.text.match(/<loc>/g)).toHaveLength((MOBILE_LANDING_V2 ? 53 : 51) + 1);
    expect(res.text.includes("<loc>https://skipwait.me/how-it-works</loc>")).toBe(MOBILE_LANDING_V2);
  });

  it("a failing read is loud: error log, stamped note, static routes still served", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const app = appFor({ listCompanySlugs: async () => { throw new Error("db down"); }, enabled: false });
    const res = await request(app).get("/sitemap-pages.xml").set("Host", "skipwait.me");
    expect(res.status).toBe(200);
    expect(res.text).toContain(`<!-- live: companies=0 (error), jobs=separate files (${SITEMAP_JOB_CHILD_PATHS.join(", ")}), source=api-container -->`);
    expect(res.text).not.toContain("/jobs?job=");
    expect(res.text).toContain("<loc>https://skipwait.me/</loc>");
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it("off preserves legacy company URLs and never calls the SEO publication feed", async () => {
    const listCompanySeoPublications = vi.fn(async () => [publication()]);
    const app = appFor({ listCompanySlugs: async () => [{ slug: "wipro" }], listCompanySeoPublications, enabled: false });
    const res = await request(app).get("/sitemap-pages.xml").set("Host", "skipwait.me");
    expect(res.text).toContain("<loc>https://skipwait.me/explore/wipro</loc>");
    expect(res.text).toContain("companies=1 (db)");
    expect(listCompanySeoPublications).not.toHaveBeenCalled();
  });

  it("on consumes only the typed publication feed, never the raw directory list", async () => {
    const listCompanySlugs = vi.fn(async () => [{ slug: "legacy-company" }]);
    const publications = [
      publication(),
      publication({ kind: "worldwide", domain: "zeta.com" }, "/companies/zeta.com", null),
    ];
    const app = appFor({
      listCompanySlugs, enabled: true, now: () => NOW,
      listCompanySeoPublications: async () => publications,
    });
    const res = await request(app).get("/sitemap-pages.xml").set("Host", "skipwait.me");
    expect(res.status).toBe(200);
    expect(listCompanySlugs).not.toHaveBeenCalled();
    expect(res.text).toContain(`<!-- live: companies=2 (seo), jobs=separate files (${SITEMAP_JOB_CHILD_PATHS.join(", ")}), source=api-container -->`);
    expect(res.text).toContain("<loc>https://skipwait.me/explore/acme</loc>");
    expect(res.text).toContain("<loc>https://skipwait.me/companies/zeta.com</loc>");
    expect(res.text).toContain(`<lastmod>${LASTMOD}</lastmod>`);
    expect(res.text).not.toContain("legacy-company");
    expect(res.text.match(/<loc>/g)).toHaveLength(SITEMAP_STATIC_ROUTES.length + 2);
  });

  it("on omits expired or invalid publications and reports the omission", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const app = appFor({
      listCompanySlugs: async () => [], enabled: true, now: () => Date.parse(EXPIRES),
      listCompanySeoPublications: async () => [publication()],
    });
    const res = await request(app).get("/sitemap-pages.xml").set("Host", "skipwait.me");
    expect(res.status).toBe(200);
    expect(res.text).toContain("companies=0 (seo, omitted=1)");
    expect(res.text).not.toContain("/explore/acme");
    expect(res.text).toContain("<loc>https://skipwait.me/</loc>");
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it("on keeps static routes and reports a loud degraded error when the store read fails", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const app = appFor({
      listCompanySlugs: async () => [], enabled: true, now: () => NOW,
      listCompanySeoPublications: async () => { throw new Error("store down"); },
    });
    const res = await request(app).get("/sitemap-pages.xml").set("Host", "skipwait.me");
    expect(res.status).toBe(200);
    expect(res.text).toContain("companies=0 (seo-error)");
    expect(res.text).toContain("<loc>https://skipwait.me/</loc>");
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it("re-checks fresh directory identity, readiness, expiry and lastmod for store-verified snapshots", async () => {
    const listedCompany: CompanyRecord = {
      id: 1, slug: "acme", name: "Acme", initials: "AC", industry: "", location: "", functions: "[]", blurb: "",
      status: "listed", sortOrder: 1, updatedAt: new Date(NOW),
    };
    const listedDomain: CompanyDomainRecord = { companyId: 1, domain: "acme.com", isPrimary: true };
    const valid = snapshot();
    const repointed = snapshot({ kind: "directory", slug: "acme", domain: "old.com" }, "/explore/acme");
    const endedSnapshot = snapshot(); endedSnapshot.payload = { ...endedSnapshot.payload, validUntil: new Date(NOW).toISOString() };
    const lateLastmod = { ...snapshot(), contentLastmod: "2026-12-16T09:45:00.000Z" };
    const empty = snapshot(undefined, undefined, "empty");
    sitemapStubs.source = { loadCompanies: async () => [listedCompany], loadDomains: async () => [listedDomain] };
    sitemapStubs.store = {
      listCurrent: async () => ({ snapshots: [valid, repointed, endedSnapshot, lateLastmod, empty], nextCursor: null }),
    };
    const app = appFor({ listCompanySlugs: async () => [], enabled: true, now: () => NOW });
    const shown = await request(app).get("/sitemap-pages.xml").set("Host", "skipwait.me");
    expect(shown.text).toContain("companies=1 (seo)");
    expect(shown.text).toContain("<loc>https://skipwait.me/explore/acme</loc>");
    expect(shown.text.match(/<loc>/g)).toHaveLength(SITEMAP_STATIC_ROUTES.length + 1);

    sitemapStubs.store = { listCurrent: async () => ({ snapshots: [valid], nextCursor: null }) };
    const listedNow = await request(app).get("/sitemap-pages.xml").set("Host", "skipwait.me");
    expect(listedNow.text).toContain("companies=1 (seo)");

    sitemapStubs.source = { loadCompanies: async () => [{ ...listedCompany, status: "hidden" as const }], loadDomains: async () => [listedDomain] };
    const hiddenNow = await request(app).get("/sitemap-pages.xml").set("Host", "skipwait.me");
    expect(hiddenNow.text).toContain("companies=0 (seo)");
  });

  it("uses one batch store scan when available and never pages", async () => {
    const calls = { batch: 0, listCurrent: 0 };
    const acme: CompanyRecord = {
      id: 1, slug: "acme", name: "Acme", initials: "AC", industry: "", location: "", functions: "[]", blurb: "",
      status: "listed", sortOrder: 1, updatedAt: new Date(NOW),
    };
    sitemapStubs.source = { loadCompanies: async () => [acme], loadDomains: async () => [{ companyId: 1, domain: "acme.com", isPrimary: true }] };
    sitemapStubs.store = {
      listCurrent: async () => { calls.listCurrent += 1; return { snapshots: [], nextCursor: null }; },
      listCurrentBatch: async () => { calls.batch += 1; return [snapshot()]; },
    };
    const app = appFor({ listCompanySlugs: async () => [], enabled: true, now: () => NOW });
    const res = await request(app).get("/sitemap-pages.xml").set("Host", "skipwait.me");
    expect(res.text).toContain("companies=1 (seo)");
    expect(res.text).toContain("<loc>https://skipwait.me/explore/acme</loc>");
    expect(calls).toEqual({ batch: 1, listCurrent: 0 });
  });

  it("serves a 30,000-company directory with 200 snapshots using one directory resolver and one domain scan", async () => {
    const COMPANY_COUNT = 30_000;
    const SNAPSHOT_COUNT = 200;
    const DOMAIN_READ_BOUND = COMPANY_COUNT * 2;
    const pad = (value: number) => String(value).padStart(5, "0");
    const companies: CompanyRecord[] = Array.from({ length: COMPANY_COUNT }, (_, index) => ({
      id: index + 1, slug: `company-${pad(index + 1)}`, name: `Company ${pad(index + 1)}`, initials: "CO",
      industry: "", location: "", functions: "[]", blurb: "", status: "listed", sortOrder: index + 1, updatedAt: new Date(NOW),
    }));
    let domainReads = 0;
    const domains: CompanyDomainRecord[] = companies.map(company => ({
      get companyId() {
        domainReads += 1;
        if (domainReads > DOMAIN_READ_BOUND) throw new Error("directory domains were re-scanned per company");
        return company.id;
      },
      domain: `company-${pad(company.id)}.com`,
      isPrimary: true,
    }));
    const snapshots = companies.slice(0, SNAPSHOT_COUNT).map(company => snapshot(
      { kind: "directory", slug: company.slug, domain: `company-${pad(company.id)}.com` }, `/explore/${company.slug}`));
    sitemapStubs.source = { loadCompanies: async () => companies, loadDomains: async () => domains };
    sitemapStubs.store = {
      listCurrent: async (cursor, limit) => {
        const start = cursor === null ? 0 : snapshots.findIndex(item => item.domain > cursor);
        const from = start < 0 ? snapshots.length : start;
        const page = snapshots.slice(from, from + limit);
        return { snapshots: page, nextCursor: page.length === limit ? page[page.length - 1].domain : null };
      },
    };
    sitemapStubs.resolverCalls = 0;
    domainReads = 0;
    const app = appFor({ listCompanySlugs: async () => [], enabled: true, now: () => NOW });
    const res = await request(app).get("/sitemap-pages.xml").set("Host", "skipwait.me");
    expect(res.status).toBe(200);
    expect(res.text).toContain(`companies=${SNAPSHOT_COUNT} (seo)`);
    expect(res.text.match(/<loc>/g)).toHaveLength(SITEMAP_STATIC_ROUTES.length + SNAPSHOT_COUNT);
    expect(sitemapStubs.resolverCalls).toBe(1);
    expect(domainReads).toBeLessThanOrEqual(DOMAIN_READ_BOUND);
  });
});

describe("sitemap index and job child sitemap (D-545)", () => {
  it("serves /sitemap.xml as a sitemap index listing page and job child sitemaps", async () => {
    const app = appFor({ listCompanySlugs: async () => [] });
    const res = await request(app).get("/sitemap.xml").set("Host", "skipwait.me");
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("application/xml");
    expect(res.text).toContain("<sitemapindex xmlns=\"http://www.sitemaps.org/schemas/sitemap/0.9\">");
    expect(res.text).toContain("<loc>https://skipwait.me/sitemap-pages.xml</loc>");
    expect(res.text).toContain("<loc>https://skipwait.me/sitemap-jobs.xml</loc>");
    expect(res.text).toContain("<loc>https://skipwait.me/sitemap-jobs-2.xml</loc>");
    expect(res.text).toContain(`<!-- live: pages=/sitemap-pages.xml, jobs=${SITEMAP_JOB_CHILD_PATHS.join(",")}, source=api-container -->`);
    expect(res.text.match(/<sitemap>/g)).toHaveLength(1 + SITEMAP_JOB_CHILD_PATHS.length);
    expect(res.text).not.toContain("<url>");
    expect(res.text).not.toContain("/jobs?job=");
  });

  it("lists open roles under /jobs/<id>-<slug> with their title facts, lastmod and no query URLs", async () => {
    const app = appFor({
      listCompanySlugs: async () => [],
      listJobsSitemap: async () => ({
        jobs: [
          { id: 91, title: "Senior Software Engineer", lastmod: "2026-12-11" },
          { id: 7, title: "Data <script> & Analyst", lastmod: null },
          { id: 0, title: "Invalid id" },
        ],
        note: "ok",
      }),
    });
    const res = await request(app).get("/sitemap-jobs.xml").set("Host", "skipwait.me");
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("application/xml");
    expect(res.text).toContain("<loc>https://skipwait.me/jobs/91-senior-software-engineer</loc>");
    expect(res.text).toContain("<lastmod>2026-12-11</lastmod>");
    expect(res.text).toContain("<loc>https://skipwait.me/jobs/7-data-script-analyst</loc>");
    expect(res.text).toContain("<!-- live: jobs=2 (ok), source=api-container -->");
    expect(res.text).not.toContain("/jobs?job=");
    expect(res.text.match(/<url>/g)).toHaveLength(2);
  });

  it("omits a role without a title and reports a failed job read loudly", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const app = appFor({
      listCompanySlugs: async () => [],
      listJobsSitemap: async () => ({ jobs: [{ id: 5, title: "   " }, { id: 6, title: "Analyst" }] }),
    });
    const one = await request(app).get("/sitemap-jobs.xml").set("Host", "skipwait.me");
    expect(one.text.match(/<url>/g)).toHaveLength(1);
    expect(one.text).toContain("/jobs/6-analyst");
    expect(one.text).not.toContain("/jobs/5");
    const failing = appFor({ listCompanySlugs: async () => [], listJobsSitemap: async () => { throw new Error("db down"); } });
    const failed = await request(failing).get("/sitemap-jobs.xml").set("Host", "skipwait.me");
    expect(failed.status).toBe(200);
    expect(failed.text).toContain("<!-- live: jobs=0 (error), source=api-container -->");
    expect(failed.text).not.toContain("/jobs/");
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });
});

// JOBS-sitemap-split (D-60000): the live catalog (51,778 eligible roles) is past the 50,000-URL
// single-file cap. These are the assertions that fail before the split: more than 50,000 eligible
// jobs are spread over the job child files, each job appears in exactly one child file, each child
// holds at most 50,000 URLs, and the live note never says ok when the eligible catalog is capped.
describe("jobs sitemap splits across child files above the per-file cap (JOBS-sitemap-split, D-60000)", () => {
  const idsIn = (text: string) => Array.from(text.matchAll(/<loc>https:\/\/skipwait\.me\/jobs\/(\d+)-[^<]+<\/loc>/g)).map(match => Number(match[1]));
  const eligibleIds = (count: number) => Array.from({ length: count }, (_, index) => 900_000 - index);
  afterEach(() => { jobsStub.ids = []; jobsStub.dbDown = false; jobsStub.pagesRead = []; jobsStub.slicesRead = []; jobsStub.titleReads = 0; });

  it("JOBS-sitemap-latency: reads a 50,000-URL child in one bounded slice with joined titles, not five pages and 100 title reads", async () => {
    jobsStub.ids = eligibleIds(JOB_SITEMAP_MAX_URLS);
    const app = appFor({ listCompanySlugs: async () => [], enabled: false });
    const res = await request(app).get("/sitemap-jobs.xml").set("Host", "skipwait.me");
    expect(res.status).toBe(200);
    expect(jobsStub.slicesRead).toEqual([{ offset: 0, limit: JOB_SITEMAP_MAX_URLS }]);
    expect(jobsStub.pagesRead).toEqual([]);
    expect(jobsStub.titleReads).toBe(0);
    expect(idsIn(res.text)).toEqual(jobsStub.ids);
    expect(res.text).toContain(`<!-- live: jobs=${JOB_SITEMAP_MAX_URLS} (ok), source=api-container -->`);
  });

  it("splits more than 50,000 eligible jobs across the job child files with every job exactly once", async () => {
    jobsStub.ids = eligibleIds(51_778);
    const app = appFor({ listCompanySlugs: async () => [], enabled: false });
    const first = await request(app).get("/sitemap-jobs.xml").set("Host", "skipwait.me");
    const second = await request(app).get("/sitemap-jobs-2.xml").set("Host", "skipwait.me");
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(first.headers["content-type"]).toContain("application/xml");
    expect(second.headers["content-type"]).toContain("application/xml");
    const firstIds = idsIn(first.text);
    const secondIds = idsIn(second.text);
    expect(firstIds.length).toBeLessThanOrEqual(JOB_SITEMAP_MAX_URLS);
    expect(secondIds.length).toBeLessThanOrEqual(JOB_SITEMAP_MAX_URLS);
    expect(firstIds).toHaveLength(JOB_SITEMAP_MAX_URLS);
    expect(secondIds).toHaveLength(51_778 - JOB_SITEMAP_MAX_URLS);
    const union = [...firstIds, ...secondIds];
    expect(new Set(union).size).toBe(51_778);
    expect(union).toEqual(jobsStub.ids);
    expect(first.text).toContain(`<!-- live: jobs=${JOB_SITEMAP_MAX_URLS} (ok), source=api-container -->`);
    expect(second.text).toContain(`<!-- live: jobs=${51_778 - JOB_SITEMAP_MAX_URLS} (ok), source=api-container -->`);
    const index = await request(app).get("/sitemap.xml").set("Host", "skipwait.me");
    for (const child of SITEMAP_JOB_CHILD_PATHS) expect(index.text, child).toContain(`<loc>https://skipwait.me${child}</loc>`);
  });

  it("reports capped in the live note, never ok, when the eligible catalog exceeds every job child file", async () => {
    const capacity = SITEMAP_JOB_CHILD_PATHS.length * JOB_SITEMAP_MAX_URLS;
    jobsStub.ids = eligibleIds(capacity + 250);
    const app = appFor({ listCompanySlugs: async () => [], enabled: false });
    const first = await request(app).get("/sitemap-jobs.xml").set("Host", "skipwait.me");
    const second = await request(app).get("/sitemap-jobs-2.xml").set("Host", "skipwait.me");
    for (const res of [first, second]) {
      expect(res.status).toBe(200);
      expect(idsIn(res.text)).toHaveLength(JOB_SITEMAP_MAX_URLS);
      expect(res.text).not.toContain("(ok)");
      expect(res.text).toContain("(capped=250)");
    }
    expect(new Set([...idsIn(first.text), ...idsIn(second.text)]).size).toBe(capacity);
  });

  it("reads only the store slice of the child file it serves", async () => {
    jobsStub.ids = eligibleIds(51_778);
    const app = appFor({ listCompanySlugs: async () => [], enabled: false });
    const second = await request(app).get("/sitemap-jobs-2.xml").set("Host", "skipwait.me");
    expect(second.status).toBe(200);
    expect(jobsStub.slicesRead).toEqual([{ offset: JOB_SITEMAP_MAX_URLS, limit: 51_778 - JOB_SITEMAP_MAX_URLS }]);
    expect(jobsStub.pagesRead).toEqual([]);
    expect(jobsStub.titleReads).toBe(0);
  });

  it("keeps the degraded read loud when the database or title lookup is unavailable", async () => {
    jobsStub.ids = eligibleIds(3);
    jobsStub.dbDown = true;
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const failing = await request(appFor({ listCompanySlugs: async () => [], enabled: false })).get("/sitemap-jobs.xml").set("Host", "skipwait.me");
    expect(failing.status).toBe(200);
    expect(failing.text).toContain("<!-- live: jobs=0 (error), source=api-container -->");
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });
});
