// PERF-explore-critical-css: /explore is the route a stranger lands on from a search result, and its document carried
// the app stylesheet as a plain render-blocking <link> with no inline critical CSS at all. Measured 28 Dec 2026 on
// production 66e0c00c, same persistent browser profile (412x823 DPR 1.75, 4x CPU, Slow 4G): FCP 2268 ms cold against
// home's 532 ms, with the 41,957-byte sheet finishing at 2189 ms - so first paint waited 1.7 s for a stylesheet, and
// what painted before it arrived was an unstyled "Skip to main content" link above a bare "Loading your page…".
//
// This is the same shape as the company pages (shared/companySeoCriticalCss.ts, PERF-explore-company-lcp): inline the
// rules the first paint needs, then load the full sheet with preload + media=print onload and a noscript fallback.
//
// What /explore paints first is not a listing - it is the shell's static loading frame (#sw-static-shell, with
// .sw-static-frame/.sw-static-brand/.sw-static-body/.sw-static-title/.sw-static-line/.sw-static-card) plus the skip
// link, which is only visible because the sheet that hides it had not arrived. So the rules below are the base element
// rules plus those eight, lifted verbatim from the built stylesheet.
//
// scripts/check-company-critical-css.mjs compares every rule here against the sheet `pnpm build` produced, and
// shared/exploreCriticalCss.test.ts pins the behaviour and the shapes.
import { CRITICAL_BASE_CSS } from "./criticalBaseCss";
import { withInlinedCriticalCss } from "./criticalCssInjection";

/** The shell's own first paint, each rule copied verbatim from the app stylesheet. */
const SHELL_CSS = [
  // Hidden until focused: without this the skip link is the first thing a reader sees.
  '.sw-skip-link{z-index:1000;background:var(--g-ink);color:var(--g-ink-inverse);font:600 14px/20px var(--g-font-sans);border-radius:0 0 6px;padding:12px 16px;text-decoration:none;position:fixed;top:0;left:0;transform:translateY(-120%)}',
  '.sw-skip-link:focus,.sw-skip-link:focus-visible{outline:2px solid var(--g-ink);outline-offset:2px;transform:translateY(0)}',
  // The frame is display:none until the shell's own boot script adds html.sw-static-shell-visible; both halves are
  // copied so the inline copy reveals it exactly as the sheet would.
  '#sw-static-shell{display:none}',
  'html.sw-static-shell-visible #sw-static-shell{background:var(--g-canvas);min-height:100dvh;color:var(--g-ink);font-family:var(--g-font-sans);display:block}',
  '.sw-static-frame{flex-direction:column;min-height:100dvh;display:flex}',
  '.sw-static-brand{border-bottom:1px solid var(--g-hairline);letter-spacing:-.02em;align-items:center;height:56px;padding:0 24px;font-size:15px;font-weight:700;display:flex}',
  '.sw-static-body{box-sizing:border-box;align-content:start;gap:16px;width:100%;max-width:696px;padding:32px 24px;display:grid}',
  '.sw-static-title{font-size:20px;font-weight:600;line-height:28px}',
  '.sw-static-line,.sw-static-card{background:var(--g-surface-hover);border-radius:8px;display:block}',
  '.sw-static-line{width:min(100%,320px);height:16px}',
  '.sw-static-card{height:84px}',
  // The snapshot's own geometry, and the reason this route inlines two rules the company page does not. The sheet
  // gives html line-height 1.5 in its preflight `html,:host` block and gives form controls `font:inherit`; without
  // them the snapshot painted 145px short of its final height and its search input 9px short. Measured on /explore
  // (mobile, 4x CPU, 1.6Mbps/150ms, N=3): CLS 0.2406 without them, 0.0186 with the line-height alone, 0.0114 with
  // both. The company copy shares CRITICAL_BASE_CSS and deliberately does NOT carry these, so the two copies differ
  // here on purpose. Measured on /explore/stripe with the shared base carrying them (proxy A/B, mobile, 4x CPU,
  // 1.6Mbps/150ms, N=3): CLS 0.3210 / 0.3209 / 0.3210 without, 0.3270 / 0.3270 / 0.3296 with. The company snapshot
  // has no form control, so the form reset can do nothing there, and the line-height measures worse on that page.
  // Do not unify the two copies without re-measuring that page.
  'html{line-height:1.5}',
  'button,input,select,optgroup,textarea{font:inherit;font-feature-settings:inherit;font-variation-settings:inherit;letter-spacing:inherit;color:inherit;opacity:1;background-color:#0000;border-radius:0}',
].join("");

export const EXPLORE_CRITICAL_CSS = CRITICAL_BASE_CSS + SHELL_CSS;

/** Inline the shell's first-paint rules in place of the blocking stylesheet, and load the full sheet without blocking. */
export function withCriticalExploreStyles(html: string): string {
  return withInlinedCriticalCss(html, EXPLORE_CRITICAL_CSS, {
    style: "data-skipwait-explore-critical",
    sheet: "data-skipwait-explore-sheet",
    fallback: "data-skipwait-explore-fallback",
  });
}
