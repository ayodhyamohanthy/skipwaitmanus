// PERF-explore-critical-css: one implementation of "take the app stylesheet off this document's critical path", used
// by the company pages (shared/companySeoCriticalCss.ts) and the /explore listing (shared/exploreCriticalCss.ts).
// Two copies of this rewrite would be two places for the media=print trick to rot.

/**
 * LAYER-critical-css-inline (28 Dec 2026): the inlined copy must sit in `@layer base`, not loose in the document.
 *
 * A rule outside every layer outranks every layered rule, whatever its specificity, so the base copy's
 * `*,:after,:before,::backdrop{box-sizing:border-box;border:0 solid;margin:0;padding:0}` cancelled the app
 * stylesheet's entire `@layer utilities` on /explore: `p-4` computed 0px padding, `mx-*` 0px margin, `border`
 * 0px, the `pl-11` search inset went with them. Measured on production ba715dc34: a fresh `<div class="p-4">`
 * computed padding-top 0px on /explore and 16px on /profile, same browser, same sheet, sheet enabled and media=all.
 *
 * Inside `@layer base` the copy keeps every rule it had - first paint is unchanged, because nothing else has
 * loaded yet - and the sheet's utilities, components and theme layers outrank it once they arrive, which is the
 * order the sheet declares for itself.
 */
export function inLayerBase(css: string): string {
  return `@layer base{${css}}`;
}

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
    return `<style ${markers.style}>${inLayerBase(css)}</style>`
      + `<link rel="preload" as="style" href="${href}" />`
      + `<link rel="stylesheet" href="${href}" media="print" onload="this.media='all'" ${markers.sheet} />`
      + `<noscript><link rel="stylesheet" href="${href}" ${markers.fallback} /></noscript>`;
  });
}
