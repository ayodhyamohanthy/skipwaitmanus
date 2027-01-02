/**
 * The sitemap's single source of truth. Two surfaces serve it:
 *  - the API container (skipwait.me/sitemap.xml, direct DB reads), and
 *  - the Pages Function fallback (functions/sitemap.xml.ts, API fetch).
 * Both build the XML through buildSitemapXml so they can never drift.
 */
import { MOBILE_LANDING_V2 } from "./landingContent";
import { companySeoCanonicalUrl, createCompanySeoPublicationSchema, type CompanySeoPublication } from "./companySeo";
import { jobPath } from "./jobPath";

export const SITEMAP_STATIC_ROUTES: Array<{ path: string; changefreq: string; priority: string }> = [
  { path: "/", changefreq: "daily", priority: "1.0" },
  { path: "/wall", changefreq: "hourly", priority: "0.9" },
  { path: "/jobs", changefreq: "daily", priority: "0.9" },
  { path: "/explore", changefreq: "weekly", priority: "0.7" },
  // PRICING-live-catalog (owner, 2 Jan 2027): /premium is where credits are bought while packs are on
  // sale, so it stays routed and stays prerendered (shared/publicRoutes.ts is the prerender's registry, not
  // a sitemap). It is out of the sitemap because /plans is the page that answers "what can I buy now":
  // /premium is a legacy money URL and it was the highest-ranked one here at 0.7.
  { path: "/plans", changefreq: "weekly", priority: "0.6" },
  { path: "/pricing", changefreq: "weekly", priority: "0.6" },
  { path: "/referrer", changefreq: "weekly", priority: "0.6" },
  { path: "/refer", changefreq: "monthly", priority: "0.6" },
  { path: "/employer", changefreq: "monthly", priority: "0.4" },
  { path: "/what-is-skipwait", changefreq: "monthly", priority: "0.8" },
  { path: "/for-employees", changefreq: "monthly", priority: "0.6" },
  { path: "/how-to-apply-for-jobs", changefreq: "monthly", priority: "0.7" },
  { path: "/job-applying-platforms", changefreq: "monthly", priority: "0.8" },
  { path: "/skipwait-vs-job-boards", changefreq: "monthly", priority: "0.7" },
  { path: "/job-referral-platforms", changefreq: "monthly", priority: "0.6" },
  { path: "/choosing-a-job-referral-platform", changefreq: "monthly", priority: "0.6" },
  { path: "/referral-refund-rules", changefreq: "monthly", priority: "0.7" },
  { path: "/how-employees-refer-candidates", changefreq: "monthly", priority: "0.6" },
  { path: "/referral-request-message-template", changefreq: "monthly", priority: "0.7" },
  { path: "/how-to-ask-for-a-referral", changefreq: "monthly", priority: "0.7" },
  { path: "/how-to-get-a-referral-without-knowing-anyone", changefreq: "monthly", priority: "0.7" },
  { path: "/linkedin-referral-message-examples", changefreq: "monthly", priority: "0.7" },
  { path: "/referral-vs-cold-application", changefreq: "monthly", priority: "0.7" },
  { path: "/job-referral-platform-india", changefreq: "monthly", priority: "0.7" },
  { path: "/hi/job-referral-kaise-maange", changefreq: "monthly", priority: "0.6" },
  { path: "/hi/job-referral-platform", changefreq: "monthly", priority: "0.6" },
  { path: "/es", changefreq: "daily", priority: "1.0" },
  { path: "/pt-br", changefreq: "daily", priority: "1.0" },
  { path: "/es/como-pedir-un-referido", changefreq: "monthly", priority: "0.6" },
  { path: "/es/elegir-plataforma-de-referidos", changefreq: "monthly", priority: "0.6" },
  { path: "/pt-br/como-pedir-uma-indicacao", changefreq: "monthly", priority: "0.6" },
  { path: "/pt-br/como-escolher-plataforma-de-indicacoes", changefreq: "monthly", priority: "0.6" },
  // Follows shared/publicRoutes.ts: /how-it-works is listed only while MOBILE_LANDING_V2 is on (D-414 rule 5).
  ...(MOBILE_LANDING_V2 ? [{ path: "/how-it-works", changefreq: "monthly", priority: "0.6" }] : []),
  // QUALITY-public-agent-read (D-528, D-443): the public info pages that now have their own plain HTML.
  { path: "/help", changefreq: "monthly", priority: "0.4" },
  { path: "/guidelines", changefreq: "monthly", priority: "0.3" },
  { path: "/safety", changefreq: "monthly", priority: "0.3" },
  { path: "/report", changefreq: "monthly", priority: "0.2" },
  { path: "/suggest-company", changefreq: "monthly", priority: "0.2" },
  { path: "/for-companies", changefreq: "monthly", priority: "0.4" },
  { path: "/developers", changefreq: "monthly", priority: "0.4" },
  { path: "/app-states", changefreq: "monthly", priority: "0.2" },
  { path: "/emails", changefreq: "monthly", priority: "0.3" },
  { path: "/about", changefreq: "monthly", priority: "0.4" },
  { path: "/contact", changefreq: "monthly", priority: "0.4" },
  { path: "/privacy", changefreq: "monthly", priority: "0.3" },
  { path: "/account-deletion", changefreq: "monthly", priority: "0.3" },
  { path: "/terms", changefreq: "monthly", priority: "0.3" },
  { path: "/refunds", changefreq: "monthly", priority: "0.3" },
  { path: "/cancellations", changefreq: "monthly", priority: "0.3" },
  { path: "/shipping", changefreq: "monthly", priority: "0.3" },
  { path: "/support", changefreq: "monthly", priority: "0.3" },
  { path: "/status", changefreq: "hourly", priority: "0.3" },
];

export type SitemapEntry = { loc: string; changefreq: string; priority: string; lastmod?: string };

export function escapeXml(value: string) {
  return value.replace(/[<>&'"]/g, character => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" }[character] as string));
}

/**
 * The live note keeps the dynamic reads honest: one curl shows exactly how
 * many jobs/companies were listed and from where, instead of a silent drop.
 */
export function buildSitemapXml(entries: SitemapEntry[], liveNote: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!-- live: ${liveNote} -->\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries.map(entry => `  <url>\n    <loc>${escapeXml(entry.loc)}</loc>\n${entry.lastmod ? `    <lastmod>${entry.lastmod}</lastmod>\n` : ""}    <changefreq>${entry.changefreq}</changefreq>\n    <priority>${entry.priority}</priority>\n  </url>`).join("\n")}\n</urlset>\n`;
}

/** SEARCH-job-pages-pages: the /sitemap.xml index lists page URLs and job URLs as separate child sitemaps. */
export type SitemapIndexEntry = { loc: string; lastmod?: string };

export function buildSitemapIndexXml(entries: SitemapIndexEntry[], liveNote: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!-- live: ${liveNote} -->\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries.map(entry => `  <sitemap>\n    <loc>${escapeXml(entry.loc)}</loc>\n${entry.lastmod ? `    <lastmod>${entry.lastmod}</lastmod>\n` : ""}  </sitemap>`).join("\n")}\n</sitemapindex>\n`;
}

/** Job detail entries; only URLs with a numeric id, lastmod when the row has one. */
export function jobSitemapEntries(origin: string, jobs: Array<{ id?: number; updatedAt?: string | Date | null; lastmod?: string | null }>): SitemapEntry[] {
  const entries: SitemapEntry[] = [];
  for (const job of jobs) {
    if (typeof job.id !== "number") continue;
    const entry: SitemapEntry = { loc: `${origin}/jobs?job=${job.id}`, changefreq: "weekly", priority: "0.6" };
    // `lastmod` comes from the catalog read as YYYY-MM-DD; `updatedAt` is the older shape.
    const updatedAt = job.lastmod ?? (job.updatedAt instanceof Date ? job.updatedAt.toISOString() : typeof job.updatedAt === "string" ? job.updatedAt : null);
    if (updatedAt && /^\d{4}-\d{2}-\d{2}/.test(updatedAt)) entry.lastmod = updatedAt.slice(0, 10);
    entries.push(entry);
  }
  return entries;
}

/** SEARCH-job-pages-pages: open roles get their own server-rendered paths (`/jobs/<id>-<slug>`),
 * never the old query-string URLs. A row without a usable id or title is omitted, never guessed. */
export function jobPageSitemapEntries(origin: string, jobs: readonly { id?: number; title?: string; lastmod?: string | null; updatedAt?: string | Date | null }[]): SitemapEntry[] {
  const entries: SitemapEntry[] = [];
  for (const job of jobs) {
    if (typeof job.id !== "number" || !Number.isSafeInteger(job.id) || job.id <= 0 || typeof job.title !== "string" || job.title.trim().length === 0) continue;
    const entry: SitemapEntry = { loc: `${origin}${jobPath({ id: job.id, title: job.title })}`, changefreq: "weekly", priority: "0.6" };
    const updatedAt = job.lastmod ?? (job.updatedAt instanceof Date ? job.updatedAt.toISOString() : typeof job.updatedAt === "string" ? job.updatedAt : null);
    if (updatedAt && /^\d{4}-\d{2}-\d{2}/.test(updatedAt)) entry.lastmod = updatedAt.slice(0, 10);
    entries.push(entry);
  }
  return entries;
}

/** Listed company pages (/explore/<slug>): every card is an anchor a crawler can follow. */
export function companySitemapEntries(origin: string, companies: Array<{ slug?: string }>): SitemapEntry[] {
  const entries: SitemapEntry[] = [];
  for (const company of companies) {
    if (typeof company.slug !== "string" || company.slug.length === 0) continue;
    entries.push({ loc: `${origin}/explore/${encodeURIComponent(company.slug)}`, changefreq: "weekly", priority: "0.7" });
  }
  return entries;
}

/** Revalidate each publication locally; ambiguous identities or snapshots publish nothing.
 * The publication contract supplies the per-record size limit, not a feed/batch contract. */
export function companySeoSitemapEntries(publications: readonly CompanySeoPublication[], nowMs: number): SitemapEntry[] {
  if (!Number.isFinite(nowMs)) return [];
  const schema = createCompanySeoPublicationSchema(() => nowMs);
  const validated: CompanySeoPublication[] = [];
  for (const publication of publications) {
    const parsed = schema.safeParse(publication);
    if (parsed.success && parsed.data.document.state === "ready") validated.push(parsed.data);
  }
  return companySeoSitemapEntriesFromValidated(validated, nowMs);
}

/** The same entry build for publications already validated at `nowMs` (the store scan checks
 * each stored snapshot with the same public contract before returning it). Still dedupes
 * canonical paths, drops conflicts and keeps the binary order. */
export function companySeoSitemapEntriesFromValidated(publications: readonly CompanySeoPublication[], nowMs: number): SitemapEntry[] {
  if (!Number.isFinite(nowMs)) return [];
  const byCanonical = new Map<string, { domain: string; serialized: string; entry: SitemapEntry }>();
  const canonicalByDomain = new Map<string, string>();
  const conflicts = new Set<string>();

  for (const publication of publications) {
    const { document, lastmod } = publication;
    if (document.state !== "ready") continue;
    const canonicalUrl = companySeoCanonicalUrl(document.identity);
    const domain = document.identity.domain;
    const previousCanonical = canonicalByDomain.get(domain);
    if (previousCanonical !== undefined && previousCanonical !== canonicalUrl) {
      conflicts.add(previousCanonical);
      conflicts.add(canonicalUrl);
    }
    canonicalByDomain.set(domain, canonicalUrl);

    const serialized = JSON.stringify(publication);
    const previous = byCanonical.get(canonicalUrl);
    if (previous !== undefined) {
      if (previous.domain !== domain || previous.serialized !== serialized) conflicts.add(canonicalUrl);
      continue;
    }
    const entry: SitemapEntry = { loc: canonicalUrl, changefreq: "weekly", priority: "0.7" };
    if (lastmod !== null) entry.lastmod = lastmod;
    byCanonical.set(canonicalUrl, { domain, serialized, entry });
  }

  return Array.from(byCanonical.values())
    .filter(({ entry }) => !conflicts.has(entry.loc))
    .map(({ entry }) => entry)
    .sort((left, right) => left.loc < right.loc ? -1 : left.loc > right.loc ? 1 : 0);
}
