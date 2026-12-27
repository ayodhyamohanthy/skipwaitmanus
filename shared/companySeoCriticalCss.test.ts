import { describe, expect, it } from "vitest";
import { COMPANY_SEO_CRITICAL_CSS, withCriticalCompanyStyles } from "./companySeoCriticalCss";

const SHELL = `<!doctype html><html><head><title>Generic</title><link rel="stylesheet" crossorigin href="/assets/index-abc.css"></head><body><div id="root"></div></body></html>`;

describe("company page first paint", () => {
  it("inlines the snapshot's rules and keeps the app stylesheet non-blocking", () => {
    const out = withCriticalCompanyStyles(SHELL);
    expect(out).toContain("<style data-skipwait-company-critical>");
    expect(out).toContain('<link rel="preload" as="style" href="/assets/index-abc.css" />');
    expect(out).toContain(`<link rel="stylesheet" href="/assets/index-abc.css" media="print" onload="this.media='all'" />`);
    expect(out).toContain('<noscript><link rel="stylesheet" href="/assets/index-abc.css" /></noscript>');
    expect(out).not.toContain('<link rel="stylesheet" crossorigin href="/assets/index-abc.css">');
    // The rest of the document is untouched.
    expect(out).toContain("<div id=\"root\"></div>");
  });

  it("leaves a shell with no stylesheet link alone", () => {
    const html = `<!doctype html><html><head><title>Generic</title></head><body><div id="root"></div></body></html>`;
    expect(withCriticalCompanyStyles(html)).toBe(html);
  });

  it("leaves an already-deferred stylesheet alone", () => {
    const html = SHELL.replace(
      '<link rel="stylesheet" crossorigin href="/assets/index-abc.css">',
      `<link rel="stylesheet" href="/assets/index-abc.css" media="print" onload="this.media='all'" />`,
    );
    expect(withCriticalCompanyStyles(html)).toBe(html);
  });

  it("does not defer a stylesheet it cannot address", () => {
    const html = SHELL.replace('href="/assets/index-abc.css"', 'href="javascript:alert(1)"');
    expect(withCriticalCompanyStyles(html)).toBe(html);
  });

  // PERF-explore-company-lcp: every class companySeoHtml.ts emits for the snapshot must have its rule inlined, or the
  // page paints unstyled and then restyles when the deferred sheet arrives. Pinned from the served document on
  // production 167e2685. `.text-g-title` is emitted by the renderer but has no rule in the app stylesheet either, so
  // it paints exactly as it does today and is not listed here.
  const EMITTED_CLASSES = [
    "mx-auto", "max-w-[696px]", "break-words", "px-4", "py-6", "text-g-body", "text-g-ink",
    "gdesk:px-8", "gdesk:py-10", "text-g-meta", "inline-flex", "min-h-11", "items-center",
    "text-g-ink-2", "underline", "underline-offset-[3px]", "mt-4", "mt-3", "mt-1", "mt-6",
    "border-y", "border-g-hairline", "py-4", "text-g-heading", "mt-2", "justify-center",
    "rounded-g-control", "bg-g-ink", "py-3", "text-g-surface", "border-t", "pt-4",
  ];

  it("carries a rule for every class the company snapshot paints with", () => {
    const selectorFor = (token: string) => "." + token.replace(/[:[\]]/g, character => `\\${character}`);
    const missing = EMITTED_CLASSES.filter(token => !COMPANY_SEO_CRITICAL_CSS.includes(selectorFor(token)));
    expect(missing).toEqual([]);
  });
});
