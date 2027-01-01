// Page-title writes shared by the goal shell and lib/seo.ts (WCAG 2.4.2, AUDIT-page-identity).
// PERF-phone-budget-2500-next: split from lib/seo.ts so the shell and signed-in pages do not pull the
// public route registry (shared/publicRoutes.ts, ~24 KB raw) into every route graph. applySeo still
// owns the public-route head (canonical, hreflang, breadcrumb JSON-LD) and re-exports these helpers.
import { CANONICAL_ORIGIN, publicBrandHost, publicOrigin } from "@shared/publicOrigin";

/** The title names the host the page is read on; the wordmark in the page body stays as it is. */
export function hostBrand() {
  return publicBrandHost(typeof location !== "undefined" ? location.hostname : null);
}
export function suffix() {
  return ` · ${hostBrand()}`;
}
export function renameBrand(title: string) {
  const brand = hostBrand();
  return brand === "skipwait.me" ? title : title.replace(/skipwait\.me/g, brand);
}

export function upsertMeta(attribute: "name" | "property", key: string, content: string) {
  if (typeof document === "undefined") return;
  let tag = document.head.querySelector<HTMLMetaElement>(`meta[${attribute}="${key}"]`);
  if (!tag) { tag = document.createElement("meta"); tag.setAttribute(attribute, key); document.head.appendChild(tag); }
  tag.setAttribute("content", content);
}

function pageTitle(title: string): string {
  return renameBrand(title ? `${title}${suffix()}` : `${hostBrand()} — Job Referrals`);
}

// A page that sets its own title bumps this counter. The goal shell reads it
// while rendering and only falls back to its page name when the page did not
// write a title in the same commit (WCAG 2.4.2: every page names itself).
let titleWriteVersion = 0;

/** The current title-write version; read by the shell before children's effects run. */
export function seoTitleVersion(): number {
  return titleWriteVersion;
}

/** Records a title write (applySeo calls this too, so the shell's fallback never replaces a route title). */
export function markTitleWritten(): void {
  titleWriteVersion += 1;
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

/**
 * Head for a signed-in, noindex route that is not in the public route registry: the same title, description,
 * canonical and robots the registry-driven applySeo writes, without importing the whole registry. The route
 * strings come from shared/signedInRouteMeta.ts, which shared/publicRoutes.ts also reads.
 */
export function applySignedInSeo(input: { title: string; description: string; path: string; robots?: string }) {
  if (typeof document === "undefined") return;
  const origin = typeof location !== "undefined" ? publicOrigin(location.hostname) : CANONICAL_ORIGIN;
  const value = pageTitle(input.title);
  document.title = value;
  upsertMeta("name", "description", input.description);
  upsertMeta("property", "og:description", input.description);
  upsertMeta("property", "og:title", value);
  upsertMeta("property", "og:url", `${origin}${input.path}`);
  let link = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  if (!link) { link = document.createElement("link"); link.rel = "canonical"; document.head.appendChild(link); }
  link.href = `${origin}${input.path}`;
  // I18N-lang-hydration (28 Dec 2026): this writer was written for a signed-in, noindex route, and it
  // used to act on every caller. /explore calls it from a PUBLIC route with no robots value, so after
  // hydration the served robots meta and every hreflang alternate were deleted and the document
  // declared itself English - indexable pages losing their own metadata to a writer that was never
  // meant for them.
  //
  // The guard is the declaration, not the path: a signed-in noindex route states its robots value (all
  // three signed-in callers do), and a public route does not. So the three things that only make sense
  // for a noindex signed-in page - dropping the robots meta, declaring the document English, and
  // removing the localised alternates - happen only when the caller declared its robots value. A
  // caller that omits it gets the public writer's decisions left alone, which is the safe direction.
  // (A registry check was the first idea and it does not work: "/explore" is not in
  // shared/publicRoutes.ts at all, so publicRoute("/explore") is undefined and that guard would never
  // have fired for the caller that is broken.)
  const noindexRoute = Boolean(input.robots);
  // A caller that declares no robots value gets no robots decision from this writer at all: it neither
  // sets one nor removes the served one. Only a declared noindex route has its robots meta replaced.
  if (input.robots) upsertMeta("name", "robots", input.robots);
  if (noindexRoute) {
    document.documentElement.lang = "en";
    document.head.querySelectorAll("link[rel=alternate][hreflang]").forEach(stale => stale.remove());
  }
  titleWriteVersion += 1;
}
