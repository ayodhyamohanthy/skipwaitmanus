// PERF-explore-company-lcp: the /explore/<slug> document is rewritten at the edge (src/companySeoEdge.ts) from the
// built shell, and that shell carries the app stylesheet as a render-blocking <link rel="stylesheet"> inside <head>.
// Measured 27 Dec 2026 on production 167e2685, Lighthouse 12.8.2, mobile 412x823 DPR 1.75, Slow 4G,
// --throttling-method=devtools, 4x CPU: the sheet finished at 2688 ms and FCP = LCP = 2819 ms; with the sheet blocked
// the same page painted at 912 ms. /jobs and the landing do not pay it, because their first paint happens before the
// sheet arrives (functions/jobs/[id].ts PERF-job-page-perf, D-1233). So the cost is the document's, not the asset's:
// the sheet must come off this document's critical path, and the snapshot it paints must carry its own rules.
//
// The rules below are copied from the built app stylesheet (not invented) so the deferred sheet restates exactly what
// the snapshot already painted; a rule that disagreed with the sheet would restyle the page after first paint, which
// is the defect the job lane is fixing on its own route. COMPANY_SEO_CRITICAL_CSS is pinned by
// shared/companySeoCriticalCss.test.ts against every class companySeoHtml.ts emits.

const BASE_CSS = [
  ':root{--g-canvas:#fff;--g-surface:#fff;--g-ink:#0a0a0a;--g-ink-2:#52525b;--g-hairline:#ebebeb;--g-font-sans:"Instrument Sans",system-ui,sans-serif;--spacing:.25rem;--tw-border-style:solid;--tw-leading:initial;--tw-font-weight:initial;--tw-tracking:initial}',
  'html{background:var(--g-canvas);scroll-behavior:smooth;line-height:1.5;-webkit-text-size-adjust:100%}',
  'body{margin:0;min-width:320px;background:var(--g-canvas);color:var(--g-ink);font-family:var(--g-font-sans);letter-spacing:0}',
  'h1,h2,h3,h4,h5{font-size:inherit;font-weight:inherit}',
  'h1,h2{font-family:var(--g-font-sans);font-weight:600}',
  'h1,h2,h3,h4,h5,p,ol,ul{margin:0;padding:0}',
  'a{color:inherit;text-decoration:inherit;-webkit-tap-highlight-color:transparent}',
  'ol,ul{list-style:none}',
].join("");

/** Layout and type the company snapshot paints with, each rule copied verbatim from the app stylesheet. */
const SNAPSHOT_CSS = [
  '.mx-auto{margin-inline:auto}',
  '.max-w-\\[696px\\]{max-width:696px}',
  '.break-words{overflow-wrap:break-word}',
  '.px-4{padding-inline:calc(var(--spacing)*4)}',
  '.py-6{padding-block:calc(var(--spacing)*6)}',
  '.py-3{padding-block:calc(var(--spacing)*3)}',
  '.py-4{padding-block:calc(var(--spacing)*4)}',
  '.pt-4{padding-top:calc(var(--spacing)*4)}',
  '.mt-1{margin-top:calc(var(--spacing)*1)}',
  '.mt-2{margin-top:calc(var(--spacing)*2)}',
  '.mt-3{margin-top:calc(var(--spacing)*3)}',
  '.mt-4{margin-top:calc(var(--spacing)*4)}',
  '.mt-6{margin-top:calc(var(--spacing)*6)}',
  '.border-y{border-block-style:var(--tw-border-style);border-block-width:1px}',
  '.border-t{border-top-style:var(--tw-border-style);border-top-width:1px}',
  '.border-g-hairline{border-color:var(--g-hairline)}',
  '.inline-flex{display:inline-flex}',
  '.items-center{align-items:center}',
  '.justify-center{justify-content:center}',
  '.min-h-11{min-height:calc(var(--spacing)*11)}',
  '.rounded-g-control{border-radius:6px}',
  '.bg-g-ink{background-color:var(--g-ink)}',
  '.underline{text-decoration-line:underline}',
  '.underline-offset-\\[3px\\]{text-underline-offset:3px}',
  '.text-g-body{font-size:16px;line-height:var(--tw-leading,24px);letter-spacing:var(--tw-tracking,0);font-weight:var(--tw-font-weight,400)}',
  '.text-g-heading{font-size:20px;line-height:var(--tw-leading,28px);letter-spacing:var(--tw-tracking,-.01em);font-weight:var(--tw-font-weight,600)}',
  '.text-g-meta{font-size:13px;line-height:var(--tw-leading,20px);letter-spacing:var(--tw-tracking,.01em);font-weight:var(--tw-font-weight,500)}',
  '.text-g-ink{color:var(--g-ink)}',
  '.text-g-ink-2{color:var(--g-ink-2)}',
  '.text-g-surface{color:var(--g-surface)}',
  '.block{display:block}',
  '.min-w-0{min-width:calc(var(--spacing)*0)}',
  '.py-2{padding-block:calc(var(--spacing)*2)}',
  '.text-g-label{font-size:14px;line-height:var(--tw-leading,20px);letter-spacing:var(--tw-tracking,.01em);font-weight:var(--tw-font-weight,600)}',
  // The ready state lists jobs with a divide-y list and hover-underlined links; the empty state does not, which is why
  // the first cut of this list (read off a live empty-state page) missed these four. The pin below is generated from
  // the renderer for exactly this reason.
  ':where(.divide-y>:not(:last-child)){--tw-divide-y-reverse:0;border-bottom-style:var(--tw-border-style);border-top-style:var(--tw-border-style);border-top-width:calc(1px*var(--tw-divide-y-reverse));border-bottom-width:calc(1px*calc(1 - var(--tw-divide-y-reverse)))}',
  ':where(.divide-g-hairline>:not(:last-child)){border-color:var(--g-hairline)}',
  '.hover\\:underline:hover{text-decoration-line:underline}',
  // gdesk is the app's desktop breakpoint; the snapshot's desktop padding lives there.
  '@media(min-width:40.0625rem){.gdesk\\:px-8{padding-inline:calc(var(--spacing)*8)}.gdesk\\:py-10{padding-block:calc(var(--spacing)*10)}}',
].join("");

export const COMPANY_SEO_CRITICAL_CSS = BASE_CSS + SNAPSHOT_CSS;

/** A stylesheet <link>, whatever order its attributes are in. */
const STYLESHEET_LINK = /<link\b[^>]*\brel=["']stylesheet["'][^>]*>/i;

/**
 * Take the app stylesheet off the document's critical path: inline the snapshot's rules in its place, then load the
 * full sheet without blocking (preload + media=print onload), with a noscript link so a reader without JavaScript
 * still gets it. Returns the html unchanged when there is no stylesheet link to defer, or when the link is already
 * deferred, so this is safe to run on any shell.
 */
export function withCriticalCompanyStyles(html: string): string {
  return html.replace(STYLESHEET_LINK, tag => {
    const href = /\bhref=["']([^"']+)["']/i.exec(tag)?.[1];
    if (!href || !/^\/(?!\/)/.test(href)) return tag;
    if (/\bmedia=["']print["']/i.test(tag) || /\bonload=/i.test(tag)) return tag;
    // Each element this rewrite adds carries its own marker, so a test (or a failure message) can tell ours apart from
    // anything else on the page: the style, the sheet that loads without blocking, and the noscript fallback.
    return `<style data-skipwait-company-critical>${COMPANY_SEO_CRITICAL_CSS}</style>`
      + `<link rel="preload" as="style" href="${href}" />`
      + `<link rel="stylesheet" href="${href}" media="print" onload="this.media='all'" data-skipwait-company-sheet />`
      + `<noscript><link rel="stylesheet" href="${href}" data-skipwait-company-fallback /></noscript>`;
  });
}
