// Per-route SEO: titles, descriptions, canonical URLs, and structured data.
// Single-page apps ship one <head>; without this every route is titled the
// same and search engines index the shell instead of the page.
//
// Titles, descriptions and canonical URLs are declared per route in
// @shared/publicRoutes so the <head> a crawler reads cannot drift from the
// no-JavaScript HTML the build writes.
import { breadcrumbJsonLd, publicRoute } from "@shared/publicRoutes";
import { hreflangFor } from "@shared/hreflang";
import { CANONICAL_ORIGIN, publicBrandHost, publicOrigin } from "@shared/publicOrigin";

/** The host this page is being read on; skipwait.tech describes itself, not .me. */
function siteOrigin(): string {
  return typeof location !== "undefined" ? publicOrigin(location.hostname) : CANONICAL_ORIGIN;
}
/** The title names the host the page is read on; the wordmark in the page body stays as it is. */
function hostBrand() {
  return publicBrandHost(typeof location !== "undefined" ? location.hostname : null);
}
function suffix() {
  return ` · ${hostBrand()}`;
}
function renameBrand(title: string) {
  const brand = hostBrand();
  return brand === "skipwait.me" ? title : title.replace(/skipwait\.me/g, brand);
}
const JSON_LD_MARKER = "data-skipwait-jsonld";

// A page that sets its own title bumps this counter. The goal shell reads it
// while rendering and only falls back to its page name when the page did not
// write a title in the same commit (WCAG 2.4.2: every page names itself).
let titleWriteVersion = 0;

/** The current title-write version; read by the shell before children's effects run. */
export function seoTitleVersion(): number {
  return titleWriteVersion;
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

function upsertMeta(attribute: "name" | "property", key: string, content: string) {
  if (typeof document === "undefined") return;
  let tag = document.head.querySelector<HTMLMetaElement>(`meta[${attribute}="${key}"]`);
  if (!tag) { tag = document.createElement("meta"); tag.setAttribute(attribute, key); document.head.appendChild(tag); }
  tag.setAttribute("content", content);
}

function upsertCanonical(href: string) {
  if (typeof document === "undefined") return;
  let link = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  if (!link) { link = document.createElement("link"); link.rel = "canonical"; document.head.appendChild(link); }
  link.href = href;
}

function pageTitle(title: string): string {
  return renameBrand(title ? `${title}${suffix()}` : `${hostBrand()} — Job Referrals`);
}

/**
 * Sets the browser title for a page that is not in the public route registry
 * (signed-in screens, private landings). It writes only the title and its
 * share copy, never a canonical URL, and records the write so the shell's
 * fallback title does not replace it.
 */
export function applyPageTitle(title: string) {
  if (typeof document === "undefined") return;
  const value = pageTitle(title);
  document.title = value;
  upsertMeta("property", "og:title", value);
  titleWriteVersion += 1;
}

/**
 * The goal shell's fallback title, applied only when no page set its own title
 * during this commit (`versionAtRender` is read by the shell before children's
 * effects run). A bare brand fallback ("skipwait.me") is left alone.
 */
export function applyShellTitle(pageName: string, versionAtRender: number) {
  if (typeof document === "undefined") return;
  if (titleWriteVersion !== versionAtRender) return;
  if (!pageName || pageName === "skipwait.me") return;
  applyPageTitle(pageName);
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
  titleWriteVersion += 1;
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
  document.documentElement.lang = publicRoute(path)?.lang ?? "en";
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
