/**
 * Head and body rewriting for the no-JavaScript HTML the build writes.
 *
 * The SPA ships one `index.html`, so without this every route would carry the
 * home page's title, description, and `og:url`. Google, and every chat engine
 * that fetches a URL to answer a question, read this file rather than running
 * the bundle — which is why the structured data is written here as literal
 * markup instead of being left to `client/src/lib/seo.ts`.
 *
 * Every value comes from the route's own `PublicRoute`, so a route cannot be
 * emitted with a missing or stale description.
 */
import { hreflangFor } from "../shared/hreflang";
import { translate } from "../shared/i18n/catalog";
import { breadcrumbsFor, canonicalUrl, type PublicRoute } from "../shared/publicRoutes";

/** The catalogue's code for a document language: pt-BR is the "pt" tree, and hi its own. */
const CATALOGUE_CODE: Record<string, string> = { en: "en", es: "es", "pt-BR": "pt", hi: "hi" };

/**
 * I18N-skip-link-served: the skip link is the first Tab stop on every page and it is written in the SPA
 * template, so every route shipped the English words inside a Spanish or Portuguese document. It is now
 * rewritten here, per route, from the same catalogue the mounted page uses (shell.a11y.skipLink).
 *
 * The own-language rule: an element whose text is in a language other than its document's must say so on
 * itself. Where the catalogue has no translation the label stays honestly English, and then - and only
 * then - the anchor carries lang="en", so a screen reader announces English words in an English voice
 * instead of reading them with Spanish or Portuguese phonetics.
 */
export function skipLinkMarkup(docLang: string): string {
  const code = CATALOGUE_CODE[docLang] ?? "en";
  const { text, fellBack } = translate(code, "shell.a11y.skipLink");
  const ownLang = fellBack && docLang !== "en" ? ' lang="en"' : "";
  return `<a id="sw-skip-link" class="sw-skip-link" href="#main-content"${ownLang}>${escapeHtml(text)}</a>`;
}

export const escapeHtml = (value: string): string => value.replace(/[&<>"]/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[character]!);

/** The policy cross-links the home page and every snapshot ends on. */
export function homeLinks(routes: ReadonlyArray<{ route: string; title: string }>): string {
  const items = routes.map(route => `<li><a href="${route.route}">${escapeHtml(route.title)}</a></li>`).join("");
  return `<nav aria-label="skipwait.me policies"><ul>${items}</ul></nav>`;
}

/** Visible `Home > Page` trail. The public tree is flat, so two levels is all. */
export function breadcrumbsHtml(route: PublicRoute): string {
  const trail = breadcrumbsFor(route);
  if (trail.length < 2) return "";
  const items = trail
    .map((crumb, index) => {
      const label = escapeHtml(crumb.label);
      if (index === trail.length - 1) return `<li aria-current="page">${label}</li>`;
      return `<li><a href="${crumb.path}">${label}</a></li>`;
    })
    .join("");
  return `<nav aria-label="Breadcrumb"><ol style="display:flex;gap:.5rem;flex-wrap:wrap;list-style:none;margin:0 0 1rem;padding:0;font-size:.8125rem">${items}</ol></nav>`;
}

export function breadcrumbJsonLd(route: PublicRoute): Record<string, unknown> | undefined {
  const trail = breadcrumbsFor(route);
  if (trail.length < 2) return undefined;
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: trail.map((crumb, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: crumb.label,
      item: canonicalUrl(crumb.path),
    })),
  };
}

export function faqJsonLd(entries: ReadonlyArray<{ question: string; answer: string }>): Record<string, unknown> {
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

/**
 * Structured data for one public route. `WebPage` names the page itself so the
 * breadcrumb trail and the page agree on identity.
 */
export function pageJsonLd(route: PublicRoute, extra: ReadonlyArray<Record<string, unknown>>): Record<string, unknown>[] {
  const graph: Record<string, unknown>[] = [
    {
      "@context": "https://schema.org",
      "@type": "WebPage",
      "@id": `${canonicalUrl(route.route)}#webpage`,
      url: canonicalUrl(route.route),
      name: route.title,
      description: route.description,
      isPartOf: { "@id": "https://skipwait.me/#website" },
      inLanguage: route.lang ?? "en",
    },
  ];
  const crumbs = breadcrumbJsonLd(route);
  if (crumbs) graph.push(crumbs);
  graph.push(...extra);
  return graph;
}

/**
 * `data-skipwait-jsonld` is the marker @client/src/lib/seo.ts owns: its route
 * change removes every script carrying it before adding the current route's.
 * Tagging the prerendered block is what stops the head holding two
 * BreadcrumbList blocks after hydration — one written here, one written by
 * applySeo — and lets the client own the markup from then on.
 */
function jsonLdScript(data: ReadonlyArray<Record<string, unknown>>): string {
  return `<script type="application/ld+json" data-skipwait-jsonld="prerender">${JSON.stringify(data)}</script>`;
}

/**
 * Rewrite the SPA shell for one public route: title, description, canonical,
 * share copy, page structured data, and the crawlable body.
 *
 * Replacements use functions so a `$` inside rendered prices ("$7/month") is
 * never treated as a substitution pattern.
 */
export function renderPublicPage(
  template: string,
  route: PublicRoute,
  markup: string,
  options: {
    prependBody?: string;
    extraJsonLd?: ReadonlyArray<Record<string, unknown>>;
    /**
     * PERF-hero-static-island: markup for the hero island, a container outside #root that paints before
     * React mounts. `canonical` is the only path the island belongs to, so the boot guard can drop it on
     * every other route this document is served for.
     */
    island?: { markup: string; canonical: string };
  } = {},
): string {
  const fullTitle = route.seoTitle ?? `${route.title} — skipwait.me`;
  const canonical = canonicalUrl(route.route);
  const description = escapeHtml(route.description);
  const escapedTitle = escapeHtml(fullTitle);

  const hreflangs = hreflangFor(route.route);
  const alternates = hreflangs ? hreflangs.map(item => `<link rel="alternate" hreflang="${item.hreflang}" href="${canonicalUrl(item.path)}" />`).join("") : "";
  let html = template
    .replace(/<html lang="[^"]*"/, () => `<html lang="${route.lang ?? "en"}"`)
    .replace(/<title>[^<]*<\/title>/, () => `<title>${escapedTitle}</title>`)
    .replace(/<meta name="description" content="[^"]*"\s*\/?>/, () => `<meta name="description" content="${description}" />`)
    .replace(/<link rel="canonical" href="[^"]*"\s*\/?>/, () => `<link rel="canonical" href="${canonical}" />`)
    .replace(/<meta property="og:title" content="[^"]*"\s*\/?>/, () => `<meta property="og:title" content="${escapedTitle}" />`)
    .replace(/<meta property="og:description" content="[^"]*"\s*\/?>/, () => `<meta property="og:description" content="${description}" />`)
    .replace(/<meta property="og:url" content="[^"]*"\s*\/?>/, () => `<meta property="og:url" content="${canonical}" />`)
    .replace(/<meta name="twitter:title" content="[^"]*"\s*\/?>/, () => `<meta name="twitter:title" content="${escapedTitle}" />`)
    .replace(/<meta name="twitter:description" content="[^"]*"\s*\/?>/, () => `<meta name="twitter:description" content="${description}" />`)
    .replace(/<div id="sw-hero-island"[^>]*>\s*<\/div>/, (tag: string): string => {
      if (!options.island) return tag;
      const canonical = escapeHtml(options.island.canonical);
      return `<div id="sw-hero-island" data-sw-island="hero" data-sw-island-canonical="${canonical}">${options.island.markup}</div>`;
    })
    .replace(/<a\b[^>]*\bid="sw-skip-link"[^>]*>[\s\S]*?<\/a>/, () => skipLinkMarkup(route.lang ?? "en"))
    .replace(/<div id="root">\s*<\/div>/, () => `<div id="root">${options.prependBody ?? ""}${markup}</div>`)
    .replace("</head>", () => `${alternates}${jsonLdScript(pageJsonLd(route, options.extraJsonLd ?? []))}</head>`);

  return html;
}