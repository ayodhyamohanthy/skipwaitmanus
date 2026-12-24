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

/** The host name a page calls itself by: the one it was served from, or the canonical host. */
export function publicBrandHost(hostname: string | null | undefined): string {
  const origin = isProductHost(hostname) ? PRODUCT_ORIGIN : CANONICAL_ORIGIN;
  return origin.replace(/^https?:\/\//, "");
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
  const brand = publicBrandHost(hostname);
  // A .tech page that titles itself "skipwait.me" is the same lie as a .me canonical.
  // Only the tags that carry the page's own name are touched; the wordmark in the body
  // stays exactly as written.
  const rename = (text: string) => text.replace(/skipwait\.me/g, brand);
  return html
    .split(CANONICAL_ORIGIN).join(PRODUCT_ORIGIN)
    .replace(/(<title>)([^<]*)(<\/title>)/gi, (_whole, open: string, text: string, close: string) => open + rename(text) + close)
    .replace(/(<meta\s[^>]*(?:og:title|og:site_name|twitter:title)[^>]*\bcontent=")([^"]*)(")/gi, (_whole, open: string, text: string, close: string) => open + rename(text) + close);
}
