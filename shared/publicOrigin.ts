/**
 * Which public origin a page belongs to.
 *
 * skipwait.tech serves the product from 2026-12-16 alongside skipwait.me. A
 * page must describe the host the visitor is actually on: canonical, og:url,
 * structured data, language alternates and absolute links otherwise claim
 * skipwait.me on a .tech page, which is a lie a crawler acts on and a first
 * click that leaves the site the visitor asked for.
 *
 * The canonical origin is still skipwait.me: a request on any other host,
 * including localhost and previews, keeps the old behaviour exactly.
 */
export const CANONICAL_ORIGIN = "https://skipwait.me";
export const PRODUCT_ORIGIN = "https://skipwait.tech";

/** Hosts that serve the product on its own origin. */
export const PRODUCT_HOSTS: readonly string[] = ["skipwait.tech", "www.skipwait.tech"];

export function isProductHost(hostname: string | null | undefined): boolean {
  return PRODUCT_HOSTS.includes((hostname ?? "").trim().toLowerCase());
}

/** The origin to describe a page with, given the host it was requested on. */
export function publicOrigin(hostname: string | null | undefined): string {
  return isProductHost(hostname) ? PRODUCT_ORIGIN : CANONICAL_ORIGIN;
}

/**
 * Rewrite a rendered page so its own origin is the one it was served from.
 * Only the canonical origin is replaced; anything else is left alone.
 */
export function rewriteOriginForHost(html: string, hostname: string | null | undefined): string {
  if (!isProductHost(hostname)) return html;
  return html.split(CANONICAL_ORIGIN).join(PRODUCT_ORIGIN);
}
