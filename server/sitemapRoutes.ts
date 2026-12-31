// Sitemap from the source of truth: the API container reads its own DB, so
// skipwait.me/sitemap.xml never depends on a Pages-to-Worker same-zone fetch
// (those loop back into the Pages project and 404 - the silent failure QA
// found). The Pages Function stays as the fallback shape; both build through
// shared/sitemap.ts. Failures here are loud: error log + the live note.
//
// SEARCH-job-pages-pages (D-545): /sitemap.xml is a sitemap index; page URLs and job URLs live
// in independently managed child sitemaps (/sitemap-pages.xml and the jobs files).
// JOBS-sitemap-split (D-60000): the jobs sitemap is split across child files (/sitemap-jobs.xml,
// /sitemap-jobs-2.xml) so every eligible role is listed past the 50,000-URL single-file limit.
import type { Express, Request, RequestHandler, Response } from "express";
import { inArray } from "drizzle-orm";
import {
  COMPANY_SEO_ENABLED, companySeoDirectoryRecordSchema, createCompanySeoPublicationSchema, createCompanySeoResolver, normalizeCompanySeoDomain,
  type CompanySeoDirectoryRecord, type CompanySeoLookup, type CompanySeoPublication, type CompanySeoResolver,
} from "../shared/companySeo";
import { JOBS_RESULTS_V2 } from "../shared/jobsResults";
import {
  SITEMAP_STATIC_ROUTES, buildSitemapIndexXml, buildSitemapXml, companySitemapEntries,
  companySeoSitemapEntries, companySeoSitemapEntriesFromValidated, jobPageSitemapEntries,
  type SitemapEntry,
} from "../shared/sitemap";
import { catalogJobs } from "../drizzle/schema";
import { createMysqlCompanySeoStore, type CompanySeoStoredSnapshot } from "./companySeoStore";
import { refusedSnapshotSource } from "./companySeoSources";
import {
  SITEMAP_CHILD_PATHS, SITEMAP_JOB_CHILD_PATHS, SITEMAP_PAGES_CHILD_PATH,
  sitemapChildLocations, sitemapIndexNote, type SitemapChildPath,
} from "../shared/sitemapChildren";
import { resolveCompanySource } from "./companyDirectorySource";
import { getDb } from "./db";
import { createJobExplorerStore, JOB_SITEMAP_MAX_URLS, JOB_SITEMAP_PAGE_SIZE } from "./jobExplorerStore";

const SEO_SCAN_PAGE_SIZE = 100;
const SEO_SCAN_MAX_PAGES = 100;
const JOB_TITLE_LOOKUP_CHUNK = 500;
const SEO_SCAN_BATCH_SIZE = 500;

export type SitemapJobRecord = { id: number; title: string; lastmod?: string | null };

export type SitemapRouteDeps = {
  listCompanySlugs: () => Promise<Array<{ slug?: string }>>;
  /** SEO-company-edge: production reads the publication store directly when enabled. */
  listCompanySeoPublications?: () => Promise<readonly CompanySeoPublication[]>;
  /** SEARCH-job-pages-pages: open catalog roles with their titles; production reads the catalog.
   * JOBS-sitemap-split (D-60000): `childIndex` is the 0-based page of the jobs sitemap being built
   * (0 = /sitemap-jobs.xml, 1 = /sitemap-jobs-2.xml); production returns only that page's slice of
   * at most JOB_SITEMAP_MAX_URLS roles, and the note reports any capped or missing roles honestly. */
  listJobsSitemap?: (childIndex: number) => Promise<{ jobs: readonly SitemapJobRecord[]; note?: string }>;
  enabled?: boolean;
  now?: () => number;
};

/** Recheck stored evidence at the consumer's clock and current directory
 * visibility. A stored snapshot is never publication authority by itself. */
export function companySeoPublicationFromSnapshot(
  snapshot: CompanySeoStoredSnapshot,
  directory: readonly CompanySeoDirectoryRecord[] | CompanySeoResolver,
  nowMs: number,
): CompanySeoPublication | null {
  const payload = snapshot.payload;
  // JOBS-refused-snapshot: the sitemap feed publishes the same rows, so a copy whose own source is refused is not a
  // publication at all. Checked on the copy, not on the writer, so it holds for every copy already in the store.
  if (refusedSnapshotSource(payload)) return null;
  const identity = payload.identity;
  const lookup: CompanySeoLookup = identity.kind === "directory"
    ? { version: 1, kind: "directory", slug: identity.slug }
    : { version: 1, kind: "worldwide", domain: identity.domain };
  const resolve = typeof directory === "function" ? directory : createCompanySeoResolver(directory);
  const resolution = resolve(lookup);
  if (identity.kind === "directory") {
    if (resolution.status !== "resolved" || resolution.redirect || resolution.identity.kind !== "directory"
      || resolution.identity.slug !== identity.slug || resolution.identity.domain !== identity.domain) return null;
  } else if (resolution.status !== "candidate" || resolution.domain !== identity.domain) {
    return null;
  }
  const publication = createCompanySeoPublicationSchema(() => nowMs).safeParse({
    version: 1,
    document: { ...payload, presence: "unknown", indexable: payload.state === "ready" },
    lastmod: snapshot.contentLastmod,
  });
  return publication.success ? publication.data : null;
}

/** For a snapshot that just came from the store's current-scan contract: the store already
 * validated its payload, digest and expiry at `nowMs`, so only the fresh directory identity
 * (never the stored row), readiness, clock and lastmod bound are checked here. */
function verifiedPublicationFromSnapshot(
  snapshot: CompanySeoStoredSnapshot,
  resolve: CompanySeoResolver,
  nowMs: number,
): CompanySeoPublication | null {
  const payload = snapshot.payload;
  // JOBS-refused-snapshot: the sitemap feed publishes the same rows, so a copy whose own source is refused is not a
  // publication at all. Checked on the copy, not on the writer, so it holds for every copy already in the store.
  if (refusedSnapshotSource(payload)) return null;
  const identity = payload.identity;
  const lookup: CompanySeoLookup = identity.kind === "directory"
    ? { version: 1, kind: "directory", slug: identity.slug }
    : { version: 1, kind: "worldwide", domain: identity.domain };
  const resolution = resolve(lookup);
  if (identity.kind === "directory") {
    if (resolution.status !== "resolved" || resolution.redirect || resolution.identity.kind !== "directory"
      || resolution.identity.slug !== identity.slug || resolution.identity.domain !== identity.domain) return null;
  } else if (resolution.status !== "candidate" || resolution.domain !== identity.domain) {
    return null;
  }
  if (payload.state !== "ready" || Date.parse(payload.validUntil) <= nowMs) return null;
  if (snapshot.contentLastmod !== null && Date.parse(snapshot.contentLastmod) > Date.parse(payload.generatedAt)) return null;
  return {
    version: 1,
    document: { ...payload, presence: "unknown", indexable: true },
    lastmod: snapshot.contentLastmod,
  };
}

async function loadDirectoryRecords(): Promise<CompanySeoDirectoryRecord[]> {
  const source = await resolveCompanySource();
  const [companies, domains] = await Promise.all([source.loadCompanies(), source.loadDomains()]);
  const domainsByCompany = new Map<number, typeof domains>();
  for (const domain of domains) {
    const own = domainsByCompany.get(domain.companyId);
    if (own) own.push(domain);
    else domainsByCompany.set(domain.companyId, [domain]);
  }
  const records: CompanySeoDirectoryRecord[] = [];
  for (const company of companies) {
    const own = (domainsByCompany.get(company.id) ?? [])
      .sort((left, right) => Number(right.isPrimary) - Number(left.isPrimary))
      .map(domain => normalizeCompanySeoDomain(domain.domain))
      .filter((domain): domain is string => domain !== null);
    const [primary, ...aliases] = Array.from(new Set(own));
    if (!primary) continue;
    const parsed = companySeoDirectoryRecordSchema.safeParse({
      slug: company.slug, primaryDomain: primary, aliasDomains: aliases.slice(0, 50),
      status: company.status === "listed" ? "listed" : "hidden",
    });
    if (parsed.success) records.push(parsed.data);
  }
  return records;
}

async function listStorePublications(nowMs: number): Promise<readonly CompanySeoPublication[]> {
  const store = createMysqlCompanySeoStore(getDb);
  // One query for the whole current set when it fits the batch cap, alongside the directory read;
  // larger directories or feeds without the batch method fall back to cursor pages overlapped
  // with the previous page's identity checks (SEO_SCAN_PAGE_SIZE stays the store's cap).
  const batchSupported = typeof store.listCurrentBatch === "function";
  const batchRead = batchSupported ? store.listCurrentBatch?.(SEO_SCAN_BATCH_SIZE, nowMs) ?? Promise.resolve(null) : Promise.resolve(null);
  const firstPageRead = batchSupported ? null : store.listCurrent(null, SEO_SCAN_PAGE_SIZE, nowMs);
  const [records, batchSnapshots] = await Promise.all([loadDirectoryRecords(), batchRead]);
  const resolve = createCompanySeoResolver(records);
  const publications: CompanySeoPublication[] = [];
  if (batchSnapshots !== null) {
    for (const snapshot of batchSnapshots) {
      const publication = verifiedPublicationFromSnapshot(snapshot, resolve, nowMs);
      if (publication !== null) publications.push(publication);
    }
    return publications;
  }
  let cursor: string | null = null;
  let result: { snapshots: CompanySeoStoredSnapshot[]; nextCursor: string | null } =
    await (firstPageRead ?? store.listCurrent(null, SEO_SCAN_PAGE_SIZE, nowMs));
  for (let page = 0; page < SEO_SCAN_MAX_PAGES; page += 1) {
    if (result.nextCursor !== null && result.nextCursor === cursor) throw new Error("Company SEO cursor did not advance");
    const nextCursor: string | null = result.nextCursor;
    const nextPage = nextCursor !== null && page + 1 < SEO_SCAN_MAX_PAGES
      ? store.listCurrent(nextCursor, SEO_SCAN_PAGE_SIZE, nowMs)
      : null;
    for (const snapshot of result.snapshots) {
      const publication = verifiedPublicationFromSnapshot(snapshot, resolve, nowMs);
      if (publication !== null) publications.push(publication);
    }
    if (nextCursor === null) return publications;
    if (nextPage === null) throw new Error("Company SEO publication scan exceeded its page bound");
    cursor = nextCursor;
    result = await nextPage;
  }
  throw new Error("Company SEO publication scan exceeded its page bound");
}

/** SEARCH-job-pages-pages + JOBS-sitemap-split (D-60000): the eligible open catalog roles (same
 * predicate as /api/jobs/results) with the titles needed to build each role's own path. `childIndex`
 * picks the 0-based page of the jobs sitemap: the children share one deterministic newest-first
 * order, each holds at most JOB_SITEMAP_MAX_URLS roles, and every eligible role appears in exactly
 * one child until the child files' combined capacity is full. Titles are read by id only from the
 * same catalog table, so a missing row is omitted rather than getting an invented slug, and the
 * live note never says "ok" when the eligible catalog holds roles no child lists. */
async function listStoreJobsSitemap(nowMs: number, childIndex = 0): Promise<{ jobs: SitemapJobRecord[]; note: string }> {
  if (!JOBS_RESULTS_V2) return { jobs: [], note: "unavailable" };
  const store = createJobExplorerStore({ now: () => new Date(nowMs) });
  const start = childIndex * JOB_SITEMAP_MAX_URLS;
  const capacity = SITEMAP_JOB_CHILD_PATHS.length * JOB_SITEMAP_MAX_URLS;
  const noteFor = (eligible: number, listedTotal: number, found: number, jobs: number): string => {
    const capped = eligible - listedTotal;
    const titlesMissing = found - jobs;
    return [
      capped > 0 ? `capped=${capped}` : null,
      titlesMissing > 0 ? `titles_missing=${titlesMissing}` : null,
    ].filter(Boolean).join(", ") || "ok";
  };
  if (typeof store.sitemapSlice === "function") {
    const slice = await store.sitemapSlice(start, JOB_SITEMAP_MAX_URLS);
    const eligible = slice.total;
    const listedTotal = Math.min(eligible, capacity);
    const end = Math.min(start + JOB_SITEMAP_MAX_URLS, listedTotal);
    const want = Math.max(0, end - start);
    const found = want > 0 ? slice.jobs.slice(0, want) : [];
    const jobs = found.flatMap(job => typeof job.title === "string" && job.title.trim().length > 0 ? [{ id: job.id, title: job.title, lastmod: job.lastmod }] : []);
    return { jobs, note: noteFor(eligible, listedTotal, found.length, jobs.length) };
  }
  // Compatibility for callers whose store predates the bounded slice read: same old page + title-chunk path.
  const firstPage = Math.floor(start / JOB_SITEMAP_PAGE_SIZE);
  const first = await store.sitemapPage(firstPage);
  const eligible = first.total;
  const listedTotal = Math.min(eligible, capacity);
  const end = Math.min(start + JOB_SITEMAP_MAX_URLS, listedTotal);
  const want = Math.max(0, end - start);
  const found: Array<{ id: number; lastmod: string | null }> = [];
  if (want > 0) {
    const skip = start - firstPage * JOB_SITEMAP_PAGE_SIZE;
    found.push(...first.jobs.slice(skip, skip + want));
    const lastPage = Math.floor((end - 1) / JOB_SITEMAP_PAGE_SIZE);
    for (let page = firstPage + 1; page <= lastPage && found.length < want; page += 1) {
      const next = await store.sitemapPage(page);
      if (next.jobs.length === 0) break;
      found.push(...next.jobs);
    }
    found.length = Math.min(found.length, want);
  }
  const db = await getDb();
  if (!db) throw new Error("Database unavailable");
  const titles = new Map<number, string>();
  for (let index = 0; index < found.length; index += JOB_TITLE_LOOKUP_CHUNK) {
    const ids = found.slice(index, index + JOB_TITLE_LOOKUP_CHUNK).map(job => job.id);
    const rows = await db.select({ id: catalogJobs.id, title: catalogJobs.title }).from(catalogJobs).where(inArray(catalogJobs.id, ids));
    for (const row of rows) titles.set(row.id, row.title);
  }
  const jobs = found.flatMap(job => {
    const title = titles.get(job.id);
    return typeof title === "string" && title.trim().length > 0 ? [{ id: job.id, title, lastmod: job.lastmod }] : [];
  });
  return { jobs, note: noteFor(eligible, listedTotal, found.length, jobs.length) };
}

function originOf(req: Request): string {
  // The container always sits behind the Worker on https; req.protocol is
  // the internal hop, never the public scheme.
  return `https://${req.get("host") ?? "skipwait.me"}`;
}

function sendXml(res: Response, body: string): void {
  res.set("content-type", "application/xml; charset=utf-8").set("cache-control", "public, max-age=3600");
  res.send(body);
}

function pagesSitemap(deps: SitemapRouteDeps): RequestHandler {
  return async (req: Request, res: Response) => {
    const origin = originOf(req);
    const entries: SitemapEntry[] = SITEMAP_STATIC_ROUTES.map(route => ({ loc: `${origin}${route.path}`, changefreq: route.changefreq, priority: route.priority }));
    const enabled = deps.enabled ?? COMPANY_SEO_ENABLED;
    let companyCount = 0;
    let companiesNote = enabled ? "seo" : "db";
    // A URL belongs in a sitemap only when a crawler that follows it lands on a page with its own
    // content and its own canonical, not on an app shell shared with every other URL of that shape.
    // Job URLs now live in their own child sitemap (/sitemap-jobs.xml) with their own pages.
    try {
      if (enabled) {
        // SEO-company-edge: only current, indexable, directory-visible
        // publications from the container's own store; never the raw directory.
        const nowMs = (deps.now ?? Date.now)();
        const customPublications = deps.listCompanySeoPublications;
        const publications = await (customPublications ? customPublications() : listStorePublications(nowMs));
        const companyEntries = customPublications
          ? companySeoSitemapEntries(publications, nowMs)
          : companySeoSitemapEntriesFromValidated(publications, nowMs);
        entries.push(...companyEntries);
        companyCount = companyEntries.length;
        const omitted = publications.length - companyEntries.length;
        companiesNote = omitted > 0 ? `seo, omitted=${omitted}` : "seo";
        if (omitted > 0) console.error(`[sitemap] company SEO omitted ${omitted} of ${publications.length} publication(s) as expired or invalid`);
      } else {
        const companies = await deps.listCompanySlugs();
        const companyEntries = companySitemapEntries(origin, companies);
        entries.push(...companyEntries);
        companyCount = companyEntries.length;
      }
    } catch (error) {
      companiesNote = enabled ? "seo-error" : "error";
      console.error(`[sitemap] companies read failed (${companiesNote}):`, error instanceof Error ? error.message : error);
    }
    sendXml(res, buildSitemapXml(entries, `companies=${companyCount} (${companiesNote}), jobs=separate files (${SITEMAP_JOB_CHILD_PATHS.join(", ")}), source=api-container`));
  };
}

export function registerSitemapRoutes(app: Express, deps: SitemapRouteDeps) {
  app.get("/sitemap.xml", (req: Request, res: Response) => {
    const origin = originOf(req);
    // SEARCH-sitemap-children: built from the shared list, the same one the routes below are registered from.
    sendXml(res, buildSitemapIndexXml(sitemapChildLocations(origin), `${sitemapIndexNote()}, source=api-container`));
  });

  // JOBS-sitemap-split (D-60000): one handler per jobs child in the shared list; child 0 is
  // /sitemap-jobs.xml (page 1) and child 1 is /sitemap-jobs-2.xml (the overflow past page 1).
  const jobsSitemapFor = (childIndex: number): RequestHandler => async (req: Request, res: Response) => {
    const origin = originOf(req);
    const nowMs = (deps.now ?? Date.now)();
    try {
      const read = await (deps.listJobsSitemap ?? ((index: number) => listStoreJobsSitemap(nowMs, index)))(childIndex);
      const entries = jobPageSitemapEntries(origin, read.jobs);
      sendXml(res, buildSitemapXml(entries, `jobs=${entries.length} (${read.note ?? "ok"}), source=api-container`));
    } catch (error) {
      console.error("[sitemap-jobs] jobs read failed:", error instanceof Error ? error.message : error);
      sendXml(res, buildSitemapXml([], "jobs=0 (error), source=api-container"));
    }
  };
  // A Record keyed by the shared child list: a child added without a handler is a type error here, and a
  // handler without a child is impossible, so the index and the routes cannot name different paths.
  const handlers: Record<SitemapChildPath, RequestHandler> = {
    [SITEMAP_PAGES_CHILD_PATH]: pagesSitemap(deps),
    [SITEMAP_JOB_CHILD_PATHS[0]]: jobsSitemapFor(0),
    [SITEMAP_JOB_CHILD_PATHS[1]]: jobsSitemapFor(1),
  };
  for (const child of SITEMAP_CHILD_PATHS) app.get(child, handlers[child]);
}
