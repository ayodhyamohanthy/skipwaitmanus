// Per-route SEO: titles, descriptions, canonical URLs, and structured data.
// Single-page apps ship one <head>; without this every route is titled the
// same and search engines index the shell instead of the page.
//
// Titles, descriptions and canonical URLs are declared per route in
// @shared/publicRoutes so the <head> a crawler reads cannot drift from the
// no-JavaScript HTML the build writes.
import { breadcrumbJsonLd } from "@shared/publicRoutes";

const SITE = "https://skipwait.me";
const SUFFIX = " · skipwait.me";
const JSON_LD_MARKER = "data-skipwait-jsonld";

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
    if (document.title === title) document.title = "skipwait.me — Job Referrals";
  };
}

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

export function applySeo(input: SeoInput) {
  if (typeof document === "undefined") return;
  const path = input.path ?? (typeof location !== "undefined" ? location.pathname : "/");
  if (ownedSeo?.path === path) return;
  if (ownedSeo?.description && !input.description) {
    for (const tag of document.querySelectorAll('meta[name="description"], meta[property="og:description"]')) {
      if (tag.getAttribute("content") === ownedSeo.description) tag.remove();
    }
  }
  ownedSeo = undefined;
  seoRevision += 1;
  const url = input.canonicalUrl === undefined ? `${SITE}${path}` : input.canonicalUrl;
  const title = input.fullTitle ?? (input.title ? `${input.title}${SUFFIX}` : "skipwait.me — Job Referrals");
  document.title = title;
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

/** Structured data for a list of publicly listed roles. */
export function jobsJsonLd(jobs: Array<{ id: number; title: string; company: string; location?: string; seniority?: string }>) {
  return {
    "@context": "https://schema.org",
    "@type": "ItemList",
    itemListElement: jobs.slice(0, 50).map((job, index) => ({
      "@type": "ListItem",
      position: index + 1,
      item: {
        "@type": "JobPosting",
        title: job.title,
        hiringOrganization: { "@type": "Organization", name: job.company },
        jobLocation: job.location ? { "@type": "Place", address: { "@type": "PostalAddress", addressLocality: job.location } } : undefined,
        employmentType: job.seniority || undefined,
        url: `${SITE}/jobs?job=${job.id}`,
        datePosted: new Date().toISOString().slice(0, 10),
      },
    })),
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
