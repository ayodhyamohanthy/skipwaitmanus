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
  ":root{--spacing:.25rem}",
  ":root{--font-ui:\"Instrument Sans\",sans-serif;--font-label:\"JetBrains Mono\",monospace}",
  ":root{--g-canvas:#fff;--g-surface:#fff;--g-surface-sunken:#fafafa;--g-surface-hover:#f4f4f5;--g-surface-selected:#f4f4f5;--g-scrim:#0a0a0a3d;--g-ink:#0a0a0a;--g-ink-2:#52525b;--g-ink-3:#6b6b73;--g-ink-inverse:#fff;--g-hairline:#ebebeb;--g-control-edge:#8a8a8a;--g-primary:#0a0a0a;--g-primary-hover:#262626;--g-primary-pressed:#404040;--g-on-primary:#fff;--g-on-primary-edge:#fff6;--g-warm-1:#fce9da;--g-warm-2:#f6cfdd;--g-warm-3:#e7d6f4;--g-mark-1:#c9c9c9;--g-mark-2:#8a8a8a;--g-mark-3:#0a0a0a;--g-trust:#1d4ed8;--g-emerald:#047857;--g-amber:#b45309;--g-crimson:#b91c1c;--g-dot:8px;--g-font-sans:\"Instrument Sans\",system-ui,sans-serif;--g-font-mono:\"JetBrains Mono\",ui-monospace,monospace;--g-shadow-popover:0 0 0 1px #00000014,0 1px 1px #00000005,0 4px 8px -4px #0000000a,0 16px 24px -8px #0000000f;--g-shadow-drawer:-1px 0 0 var(--g-hairline),-16px 0 32px -24px #00000029;--g-focus-ring:0 0 0 2px var(--g-surface),0 0 0 4px var(--g-ink);--g-dur-list:0s;--g-dur-hover:.1s;--g-dur-menu:.15s;--g-dur-drawer-in:.2s;--g-dur-drawer-out:.2s;--g-ease-out:cubic-bezier(0,0,.2,1);--g-ease-in:cubic-bezier(.4,0,1,1);--g-rail-w:104px;--g-rail-tile-w:88px;--g-rail-tile-h:56px;--g-topbar-h:56px;--g-bottombar-h:56px;--g-drawer-w:480px;--g-list-w:360px;--g-detail-max:680px;--g-asks-list-w:440px;--g-decision-bar-h:72px;--g-subheader-h-phone:48px;--g-control-h:40px;--g-control-h-phone:48px;--g-touch:44px}",
  "@media(prefers-reduced-motion:reduce){:root{--g-dur-hover:0s;--g-dur-menu:0s;--g-dur-drawer-in:0s;--g-dur-drawer-out:0s}}",
  "*,:before,:after,::backdrop{--tw-translate-x:0;--tw-translate-y:0;--tw-translate-z:0;--tw-rotate-x:initial;--tw-rotate-y:initial;--tw-rotate-z:initial;--tw-skew-x:initial;--tw-skew-y:initial;--tw-space-y-reverse:0;--tw-space-x-reverse:0;--tw-divide-y-reverse:0;--tw-border-style:solid;--tw-leading:initial;--tw-font-weight:initial;--tw-tracking:initial;--tw-ordinal:initial;--tw-slashed-zero:initial;--tw-numeric-figure:initial;--tw-numeric-spacing:initial;--tw-numeric-fraction:initial;--tw-shadow:0 0 #0000;--tw-shadow-color:initial;--tw-shadow-alpha:100%;--tw-inset-shadow:0 0 #0000;--tw-inset-shadow-color:initial;--tw-inset-shadow-alpha:100%;--tw-ring-color:initial;--tw-ring-shadow:0 0 #0000;--tw-inset-ring-color:initial;--tw-inset-ring-shadow:0 0 #0000;--tw-ring-inset:initial;--tw-ring-offset-width:0px;--tw-ring-offset-color:#fff;--tw-ring-offset-shadow:0 0 #0000;--tw-outline-style:solid;--tw-blur:initial;--tw-brightness:initial;--tw-contrast:initial;--tw-grayscale:initial;--tw-hue-rotate:initial;--tw-invert:initial;--tw-opacity:initial;--tw-saturate:initial;--tw-sepia:initial;--tw-drop-shadow:initial;--tw-drop-shadow-color:initial;--tw-drop-shadow-alpha:100%;--tw-drop-shadow-size:initial;--tw-duration:initial;--tw-ease:initial;--tw-content:\"\"}",
  "*,:after,:before,::backdrop{box-sizing:border-box;border:0 solid;margin:0;padding:0}",
  "html{scroll-behavior:smooth;background:var(--g-canvas)}",
  "body{background:var(--g-canvas);min-width:320px;color:var(--g-ink);font-family:var(--g-font-sans);letter-spacing:0;overscroll-behavior-y:contain;margin:0}",
  "a{color:inherit;-webkit-text-decoration:inherit;text-decoration:inherit}",
  "h1,h2,h3,h4,h5,h6{font-size:inherit;font-weight:inherit}",
  "h1,h2{font-family:var(--g-font-sans);font-weight:600}",
  "ol,ul,menu{list-style:none}",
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
  // Tailwind v4 emits hover utilities inside @media(hover:hover); the copy has to keep the condition or a touch
  // device paints a hover state it would never have had in the sheet.
  '@media(hover:hover){.hover\\:underline:hover{text-decoration-line:underline}}',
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
