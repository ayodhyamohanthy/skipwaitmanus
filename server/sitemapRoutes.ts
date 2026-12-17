// Sitemap from the source of truth: the API container reads its own DB, so
// skipwait.me/sitemap.xml never depends on a Pages-to-Worker same-zone fetch
// (those loop back into the Pages project and 404 - the silent failure QA
// found). The Pages Function stays as the fallback shape; both build through
// shared/sitemap.ts. Failures here are loud: error log + the live note.
import type { Express, Request, Response } from "express";
import {
  COMPANY_SEO_ENABLED, companySeoDirectoryRecordSchema, createCompanySeoDocumentSchema,
  createCompanySeoPublicationSchema, createCompanySeoResolver, normalizeCompanySeoDomain,
  type CompanySeoDirectoryRecord, type CompanySeoLookup, type CompanySeoPublication, type CompanySeoResolver,
} from "../shared/companySeo";
import {
  SITEMAP_STATIC_ROUTES, buildSitemapXml, companySitemapEntries, companySeoSitemapEntries,
  type SitemapEntry,
} from "../shared/sitemap";
import { createMysqlCompanySeoStore, type CompanySeoStoredSnapshot } from "./companySeoStore";
import { resolveCompanySource } from "./companyDirectorySource";
import { getDb } from "./db";

const SEO_SCAN_PAGE_SIZE = 100;
const SEO_SCAN_MAX_PAGES = 100;

export type SitemapRouteDeps = {
  listCompanySlugs: () => Promise<Array<{ slug?: string }>>;
  /** SEO-company-edge: production reads the publication store directly when enabled. */
  listCompanySeoPublications?: () => Promise<readonly CompanySeoPublication[]>;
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
  const document = createCompanySeoDocumentSchema(() => nowMs).safeParse({
    ...payload, presence: "unknown", indexable: payload.state === "ready",
  });
  if (!document.success) return null;
  const publication = createCompanySeoPublicationSchema(() => nowMs).safeParse({
    version: 1, document: document.data, lastmod: snapshot.contentLastmod,
  });
  return publication.success ? publication.data : null;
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
  const records = await loadDirectoryRecords();
  const resolve = createCompanySeoResolver(records);
  const publications: CompanySeoPublication[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < SEO_SCAN_MAX_PAGES; page += 1) {
    const result = await store.listCurrent(cursor, SEO_SCAN_PAGE_SIZE, nowMs);
    for (const snapshot of result.snapshots) {
      const publication = companySeoPublicationFromSnapshot(snapshot, resolve, nowMs);
      if (publication !== null) publications.push(publication);
    }
    if (result.nextCursor === null) return publications;
    if (result.nextCursor === cursor) throw new Error("Company SEO cursor did not advance");
    cursor = result.nextCursor;
  }
  throw new Error("Company SEO publication scan exceeded its page bound");
}

export function registerSitemapRoutes(app: Express, deps: SitemapRouteDeps) {
  app.get("/sitemap.xml", async (req: Request, res: Response) => {
    // The container always sits behind the Worker on https; req.protocol is
    // the internal hop, never the public scheme.
    const origin = `https://${req.get("host") ?? "skipwait.me"}`;
    const entries: SitemapEntry[] = SITEMAP_STATIC_ROUTES.map(route => ({ loc: `${origin}${route.path}`, changefreq: route.changefreq, priority: route.priority }));
    const enabled = deps.enabled ?? COMPANY_SEO_ENABLED;
    let companyCount = 0;
    let companiesNote = enabled ? "seo" : "db";
    // SEARCH-job-pages: no job URLs here. /jobs?job=<id> renders the same app shell with a canonical pointing at
    // /jobs, so Google treats every one of them as an alternate of one page (24,366 of them, "Discovered - currently
    // not indexed"). They come back only when a job has its own path, its own title and server-rendered content.
    //
    // The lesson, for whoever adds URLs to this file next: the roles being invisible to search was real, but we
    // shipped a URL shape before the page behind it was worth indexing, and that is what turned a gap into crawl
    // waste. A URL belongs in a sitemap only when a crawler that follows it lands on a page with its own content and
    // its own canonical, not on an app shell shared with every other URL of that shape.
    try {
      if (enabled) {
        // SEO-company-edge: only current, indexable, directory-visible
        // publications from the container's own store; never the raw directory.
        const nowMs = (deps.now ?? Date.now)();
        const publications = await (deps.listCompanySeoPublications ?? (() => listStorePublications(nowMs)))();
        const companyEntries = companySeoSitemapEntries(publications, nowMs);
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
    res.set("content-type", "application/xml; charset=utf-8").set("cache-control", "public, max-age=3600");
    res.send(buildSitemapXml(entries, `jobs=0 (not listed: query-string job URLs are alternates of /jobs), companies=${companyCount} (${companiesNote}), source=api-container`));
  });
}
