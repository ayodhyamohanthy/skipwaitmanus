// Per-route SEO: titles, descriptions, canonical URLs, and structured data.
// Single-page apps ship one <head>; without this every route is titled the
// same and search engines index the shell instead of the page.
//
// Titles, descriptions and canonical URLs are declared per route in
// @shared/publicRoutes so the <head> a crawler reads cannot drift from the
// no-JavaScript HTML the build writes.
import { breadcrumbJsonLd, publicRoute } from "@shared/publicRoutes";
import { getLanguage } from "./i18nStore";
import { desiredDocumentLang } from "./documentLanguage";
import { hreflangFor } from "@shared/hreflang";
import { CANONICAL_ORIGIN, publicOrigin } from "@shared/publicOrigin";
import { applyPageTitle, applyShellTitle, hostBrand, markTitleWritten, renameBrand, seoTitleVersion, suffix, upsertMeta } from "./pageTitle";

// PERF-phone-budget-2500-next: the title helpers live in ./pageTitle so the goal shell and signed-in
// pages do not pull the public route registry into every route graph; re-exported here unchanged.
export { applyPageTitle, applyShellTitle, seoTitleVersion };

/** The host this page is being read on; skipwait.tech describes itself, not .me. */
function siteOrigin(): string {
  return typeof location !== "undefined" ? publicOrigin(location.hostname) : CANONICAL_ORIGIN;
}
const JSON_LD_MARKER = "data-skipwait-jsonld";

declare global {
  interface Window {
    /** What the first applySeo call on this document resolved and wrote for the document language. */
    __swDocumentLang?: { path: string; locationPath: string; routeLang: string | null; locationLang: string | null; wrote: string; at: number };
  }
}

export interface SeoInput {
  title?: string;
  fullTitle?: string;
  description?: string;
  path?: string;
  canonicalUrl?: string | null;
  robots?: string;
  jsonLd?: unknown;
}

let ownedSeo: { token: symbol; path: string; description?: string } | undefined;
let seoRevision = 0;

/** A meaningful company head wins over generic same-route loading effects.
 * A subsequent ordinary route always supersedes it, including its cleanup. */
export function applyOwnedSeo(input: SeoInput): () => void {
  const token = Symbol("route SEO");
  const path = input.path ?? location.pathname;
  ownedSeo = undefined;
  applySeo(input);
  ownedSeo = { token, path, description: input.description };
  const revision = seoRevision;
  const title = document.title;
  const nodes = Array.from(document.querySelectorAll('meta[name="description"], meta[name="robots"], meta[property="og:description"], meta[property="og:title"], meta[property="og:url"], link[rel="canonical"], script[data-skipwait-jsonld]'), node => ({ node, html: node.outerHTML }));
  return () => {
    if (ownedSeo?.token !== token || seoRevision !== revision) return;
    ownedSeo = undefined;
    for (const { node, html } of nodes) if (node.outerHTML === html) node.remove();
    if (document.title === title) document.title = `${hostBrand()} — Job Referrals`;
  };
}
// Post-deploy asset marker. Changing this string re-hashes every chunk that
// imports this module, which forces Cloudflare Pages to re-upload the lazy
// chunk graph: Pages skips re-upload of objects with identical content
// hashes, so after a regional propagation gap a redeploy of the same commit
// never repairs the gap (see docs/plans/I18N-es-pt-landing.md, 2026-12-07).
export const SEO_ASSET_BUILD = "2026-12-07-seo-asset-bump-1";

function upsertCanonical(href: string) {
  if (typeof document === "undefined") return;
  let link = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  if (!link) { link = document.createElement("link"); link.rel = "canonical"; document.head.appendChild(link); }
  link.href = href;
}

export function applySeo(input: SeoInput) {
  if (typeof document === "undefined") return;
  document.documentElement.dataset.skipwaitSeoBuild = SEO_ASSET_BUILD;
  const path = input.path ?? (typeof location !== "undefined" ? location.pathname : "/");
  if (ownedSeo?.path === path) return;
  if (ownedSeo?.description && !input.description) {
    for (const tag of Array.from(document.querySelectorAll('meta[name="description"], meta[property="og:description"]'))) {
      if (tag.getAttribute("content") === ownedSeo.description) tag.remove();
    }
  }
  ownedSeo = undefined;
  seoRevision += 1;
  const url = input.canonicalUrl === undefined ? `${siteOrigin()}${path}` : input.canonicalUrl;
  const title = renameBrand(input.fullTitle ?? (input.title ? `${input.title}${suffix()}` : `${hostBrand()} — Job Referrals`));
  document.title = title;
  markTitleWritten();
  if (input.description) {
    upsertMeta("name", "description", input.description);
    upsertMeta("property", "og:description", input.description);
  }
  upsertMeta("property", "og:title", title);
  if (url === null) {
    document.querySelectorAll('link[rel="canonical"], meta[property="og:url"]').forEach(node => node.remove());
  } else {
    upsertMeta("property", "og:url", url);
    upsertCanonical(url);
  }
  if (input.robots) upsertMeta("name", "robots", input.robots);
  else document.querySelectorAll('meta[name="robots"]').forEach(node => node.remove());
  // I18N-lang-hydration (owner, 26 Dec 2026): this is the second writer of the document language, and it was the one
  // that kept losing the server's answer. The default here said "en" whenever the caller's path did not resolve to a
  // public route - and on /es and /pt-br the landing passes a path the registry does not resolve, so the Spanish page
  // declared itself English after hydration while /hi kept its own language because its caller passes the route.
  // A path that does not resolve is not evidence of English: the location the browser is actually on is, and only
  // when that resolves to nothing too does the person's own language choice apply.
  const routeLang = publicRoute(path)?.lang ?? null;
  const locationLang = publicRoute(location.pathname)?.lang ?? null;
  // I18N-lang-writer (owner, 27 Dec 2026): this used to fall back to the store's default when its own lookup
  // resolved nothing, so a writer with no answer said "en". Measured on the live page at /how-to-ask-for-a-referral:
  // routeLang null, locationLang null, wrote "en". The order is now the route's declaration, then the language the
  // server declared for this document, then the person's own choice - and nothing is written when the answer is
  // the one already on the document.
  const wroteLang = desiredDocumentLang(path);
  if (document.documentElement.lang !== wroteLang) document.documentElement.lang = wroteLang;
  // I18N-lang-hydration (owner, 27 Dec 2026): what this writer resolved and what it wrote, kept on the page so the
  // next person can read it from a live document instead of guessing which of the two writers moved the attribute.
  if (typeof window !== "undefined" && !window.__swDocumentLang) {
    window.__swDocumentLang = { path, locationPath: location.pathname, routeLang, locationLang, wrote: wroteLang, at: Date.now() };
  }
  document.head.querySelectorAll("link[rel=alternate][hreflang]").forEach(stale => stale.remove());
  for (const item of hreflangFor(path) ?? []) {
    const link = document.createElement("link");
    link.rel = "alternate";
    link.hreflang = item.hreflang;
    link.href = `${siteOrigin()}${item.path}`;
    document.head.appendChild(link);
  }

  // Every script this module owns is tagged so a route change clears all of
  // them. A route's own structured data and its breadcrumb trail are separate
  // blocks, so a shared id would leave a stale duplicate in the head.
  document.querySelectorAll(`script[${JSON_LD_MARKER}]`).forEach(stale => stale.remove());
  const crumbs = breadcrumbJsonLd(path);
  const blocks: Array<{ id: string; data: unknown }> = [
    ...(crumbs ? [{ id: "route-breadcrumb-jsonld", data: crumbs }] : []),
    ...(input.jsonLd ? [{ id: "route-jsonld", data: input.jsonLd }] : []),
  ];
  for (const block of blocks) {
    const script = document.createElement("script");
    script.type = "application/ld+json";
    script.id = block.id;
    script.setAttribute(JSON_LD_MARKER, block.id);
    script.textContent = JSON.stringify(block.data);
    document.head.appendChild(script);
  }
}

/** schema.org employmentType values, from the posting's own stated type. */
const EMPLOYMENT_TYPE_SCHEMA: Record<string, string> = {
  full_time: "FULL_TIME", part_time: "PART_TIME", contractor: "CONTRACTOR", temporary: "TEMPORARY",
  intern: "INTERN", internship: "INTERN", volunteer: "VOLUNTEER", per_diem: "PER_DIEM", other: "OTHER",
};
/** schema.org salary unitText, from the posting's own stated period. */
const SALARY_PERIOD_SCHEMA: Record<string, string> = { hour: "HOUR", day: "DAY", week: "WEEK", month: "MONTH", year: "YEAR" };

/**
 * Structured data for a list of publicly listed roles.
 *
 * AUDIT-structured-data (owner, 23 Dec 2026): rich results need the posting's own employment type,
 * pay and validity, so they are emitted from what the posting actually states. Each field is omitted
 * when the posting states nothing: an invented validThrough or salary would be a claim about someone
 * else's job, which is the one thing this markup must never do.
 */
export function jobsJsonLd(jobs: Array<{
  id: number; title: string; company: string; location?: string; seniority?: string;
  employmentType?: string | null;
  postedSalary?: { min: number | null; max: number | null; currency: string | null; period: string | null } | null;
  validThrough?: string | null;
}>) {
  return {
    "@context": "https://schema.org",
    "@type": "ItemList",
    itemListElement: jobs.slice(0, 50).map((job, index) => {
      const employmentType = job.employmentType ? EMPLOYMENT_TYPE_SCHEMA[job.employmentType] : undefined;
      const salary = job.postedSalary;
      const unitText = salary?.period ? SALARY_PERIOD_SCHEMA[salary.period] : undefined;
      const baseSalary = salary && salary.currency && unitText && (salary.min !== null || salary.max !== null)
        ? {
          "@type": "MonetaryAmount",
          currency: salary.currency,
          value: {
            "@type": "QuantitativeValue",
            ...(salary.min !== null ? { minValue: salary.min } : {}),
            ...(salary.max !== null ? { maxValue: salary.max } : {}),
            unitText,
          },
        }
        : undefined;
      return {
        "@type": "ListItem",
        position: index + 1,
        item: {
          "@type": "JobPosting",
          title: job.title,
          hiringOrganization: { "@type": "Organization", name: job.company },
          jobLocation: job.location ? { "@type": "Place", address: { "@type": "PostalAddress", addressLocality: job.location } } : undefined,
          employmentType,
          ...(baseSalary ? { baseSalary } : {}),
          ...(job.validThrough ? { validThrough: job.validThrough } : {}),
          url: `${siteOrigin()}/jobs?job=${job.id}`,
          datePosted: new Date().toISOString().slice(0, 10),
        },
      };
    }),
  };
}

/**
 * FAQ structured data. Only pass entries that are rendered as visible page
 * copy; search engines reject FAQ markup for questions a visitor cannot read.
 */
export function faqJsonLd(entries: ReadonlyArray<{ question: string; answer: string }>) {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: entries.map(entry => ({
      "@type": "Question",
      name: entry.question,
      acceptedAnswer: { "@type": "Answer", text: entry.answer },
    })),
  };
}
