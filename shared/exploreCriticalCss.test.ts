// PERF-explore-critical-css: /explore's first paint is the shell's static loading frame, and before this the sheet
// that styles it was on the critical path (FCP 2268 ms cold against home's 532 ms). These pin the behaviour and the
// rules the first paint depends on; scripts/check-company-critical-css.mjs compares every rule against the sheet the
// build produced, which is what stops the copy drifting.
import { describe, expect, it } from "vitest";
import { CRITICAL_BASE_CSS } from "./criticalBaseCss";
import { COMPANY_SEO_CRITICAL_CSS } from "./companySeoCriticalCss";
import { EXPLORE_CRITICAL_CSS, withCriticalExploreStyles } from "./exploreCriticalCss";

const SHELL = `<!doctype html><html><head><title>Explore</title><link rel="stylesheet" crossorigin href="/assets/index-abc.css"></head><body><div id="root"></div></body></html>`;

describe("the /explore document's first paint", () => {
  it("inlines the shell's rules and keeps the app stylesheet non-blocking", () => {
    const out = withCriticalExploreStyles(SHELL);
    expect(out).toContain("<style data-skipwait-explore-critical>");
    expect(out).toContain('<link rel="preload" as="style" href="/assets/index-abc.css" />');
    expect(out).toContain(`<link rel="stylesheet" href="/assets/index-abc.css" media="print" onload="this.media='all'" data-skipwait-explore-sheet />`);
    expect(out).toContain('<noscript><link rel="stylesheet" href="/assets/index-abc.css" data-skipwait-explore-fallback /></noscript>');
    expect(out).not.toContain('<link rel="stylesheet" crossorigin href="/assets/index-abc.css">');
    expect(out).toContain('<div id="root"></div>');
  });

  it("leaves a shell with no stylesheet link alone", () => {
    const html = `<!doctype html><html><head><title>Explore</title></head><body><div id="root"></div></body></html>`;
    expect(withCriticalExploreStyles(html)).toBe(html);
  });

  it("leaves an already-deferred stylesheet alone", () => {
    const html = SHELL.replace(
      '<link rel="stylesheet" crossorigin href="/assets/index-abc.css">',
      `<link rel="stylesheet" href="/assets/index-abc.css" media="print" onload="this.media='all'" />`,
    );
    expect(withCriticalExploreStyles(html)).toBe(html);
  });

  it("does not defer a stylesheet it cannot address", () => {
    expect(withCriticalExploreStyles(SHELL.replace('href="/assets/index-abc.css"', 'href="javascript:alert(1)"'))).toBe(SHELL.replace('href="/assets/index-abc.css"', 'href="javascript:alert(1)"'));
  });

  // What painted before the sheet arrived: an unstyled "Skip to main content" link above a bare "Loading your page…",
  // 1.7s of it. These are the rules that decide what that frame looks like, pinned by shape rather than by diff.
  it("carries the rules the loading frame and the skip link paint with", () => {
    for (const rule of [
      ".sw-skip-link{",
      "transform:translateY(-120%)",
      ".sw-skip-link:focus,.sw-skip-link:focus-visible{",
      "#sw-static-shell{display:none}",
      "html.sw-static-shell-visible #sw-static-shell{",
      ".sw-static-frame{",
      ".sw-static-brand{",
      ".sw-static-body{",
      ".sw-static-title{",
      ".sw-static-line,.sw-static-card{",
      ".sw-static-card{height:84px}",
    ]) expect(EXPLORE_CRITICAL_CSS).toContain(rule);
    // The frame must be revealed by the same selector the sheet uses, or the loading screen never appears.
    expect(EXPLORE_CRITICAL_CSS).toContain("html.sw-static-shell-visible #sw-static-shell{background:var(--g-canvas)");
  });

  it("shares one copy of the base element rules with the company pages", () => {
    // Two copies of the base would be two things to drift; both documents start from the same string.
    expect(COMPANY_SEO_CRITICAL_CSS.startsWith(CRITICAL_BASE_CSS)).toBe(true);
    expect(EXPLORE_CRITICAL_CSS.startsWith(CRITICAL_BASE_CSS)).toBe(true);
    expect(CRITICAL_BASE_CSS).toContain("ol,ul,menu{list-style:none}");
  });
});
