// PERF-explore-critical-css: one implementation of "take the app stylesheet off this document's critical path", used
// by the company pages (shared/companySeoCriticalCss.ts) and the /explore listing (shared/exploreCriticalCss.ts).
// Two copies of this rewrite would be two places for the media=print trick to rot.

/** A stylesheet <link>, whatever order its attributes are in. */
const STYLESHEET_LINK = /<link\b[^>]*\brel=["']stylesheet["'][^>]*>/i;

/**
 * Inline `css` in place of the blocking stylesheet link, then load the full sheet without blocking (preload +
 * media=print onload), with a noscript link so a reader without JavaScript still gets it. Returns the html unchanged
 * when there is no stylesheet link to defer, when the link is not same-origin, or when it is already deferred, so this
 * is safe to run on any shell.
 *
 * Each element the rewrite adds carries its own marker, so a test (or a failure message) can tell ours apart from
 * anything else on the page: the style, the sheet that loads without blocking, and the noscript fallback.
 */
export function withInlinedCriticalCss(
  html: string,
  css: string,
  markers: { style: string; sheet: string; fallback: string },
): string {
  return html.replace(STYLESHEET_LINK, tag => {
    const href = /\bhref=["']([^"']+)["']/i.exec(tag)?.[1];
    if (!href || !/^\/(?!\/)/.test(href)) return tag;
    if (/\bmedia=["']print["']/i.test(tag) || /\bonload=/i.test(tag)) return tag;
    return `<style ${markers.style}>${css}</style>`
      + `<link rel="preload" as="style" href="${href}" />`
      + `<link rel="stylesheet" href="${href}" media="print" onload="this.media='all'" ${markers.sheet} />`
      + `<noscript><link rel="stylesheet" href="${href}" ${markers.fallback} /></noscript>`;
  });
}
