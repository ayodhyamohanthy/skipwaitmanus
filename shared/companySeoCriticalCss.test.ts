import { describe, expect, it } from "vitest";
import { COMPANY_SEO_CRITICAL_CSS, withCriticalCompanyStyles } from "./companySeoCriticalCss";
import type { CompanySeoDocument } from "./companySeo";
import { renderCompanySeoHtml } from "./companySeoHtml";

const NOW = Date.parse("2026-12-06T12:00:00.000Z");
const CHECKED = "2026-12-06T11:50:00.000Z";

/** One document per state the edge serves, shaped like shared/companySeoHtml.test.ts's fixture. */
function seoDocument(state: "ready" | "empty" | "unavailable"): CompanySeoDocument {
  // The unavailable state is the thin page: no jobs, no successful source facts, no known total, and no source check.
  const healthy = state !== "unavailable";
  return {
    version: 1, state, identity: { kind: "directory", slug: "cedarworks", domain: "cedarworks.com" },
    canonicalPath: "/explore/cedarworks", name: "Cedarworks", officialWebsite: "https://cedarworks.com/",
    jobs: state === "ready" ? [{ id: "role-1", sourceKey: "board-1", title: "Software engineer", locations: ["London", "Remote"],
      level: 4, jobFunction: null, publishedAt: "2026-12-05T09:00:00.000Z", applyUrl: "https://boards.greenhouse.io/cedarworks/jobs/1" }] : [],
    sources: state === "ready" ? [{ key: "board-1", provider: "greenhouse", boardUrl: "https://boards.greenhouse.io/cedarworks", checkedAt: CHECKED }] : [],
    checkedAt: healthy ? CHECKED : null, total: healthy ? (state === "ready" ? 1 : 0) : null, truncated: false,
    generatedAt: new Date(NOW).toISOString(), validUntil: new Date(Date.parse(CHECKED) + 6 * 3600_000).toISOString(),
    digest: "a".repeat(64), indexable: state === "ready", presence: "none",
  } as CompanySeoDocument;
}

const SHELL = `<!doctype html><html><head><title>Generic</title><link rel="stylesheet" crossorigin href="/assets/index-abc.css"></head><body><div id="root"></div></body></html>`;

describe("company page first paint", () => {
  it("inlines the snapshot's rules and keeps the app stylesheet non-blocking", () => {
    const out = withCriticalCompanyStyles(SHELL);
    expect(out).toContain("<style data-skipwait-company-critical>");
    expect(out).toContain('<link rel="preload" as="style" href="/assets/index-abc.css" />');
    expect(out).toContain(`<link rel="stylesheet" href="/assets/index-abc.css" media="print" onload="this.media='all'" data-skipwait-company-sheet />`);
    expect(out).toContain('<noscript><link rel="stylesheet" href="/assets/index-abc.css" data-skipwait-company-fallback /></noscript>');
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

  // PERF-explore-company-lcp: the rules are a copy, so the check that keeps them honest is generated from the
  // renderer rather than hand-maintained. Every class renderCompanySeoHtml emits, in each state the edge can serve,
  // must have its rule inlined - otherwise the snapshot paints unstyled and restyles when the deferred sheet lands.
  // `.text-g-title` is emitted for the h1 and has no rule in the app stylesheet either, so it paints as it does today.
  const KNOWN_UNSTYLED = ["text-g-title"];

  // PERF-explore-company-lcp: the base element rules are the half a class pin cannot see, and they had already drifted
  // once - the sheet's heading reset is h1-h6 and its list reset is ol,ul,menu, while the copy said h1-h5 and ol,ul.
  // scripts/check-company-critical-css.mjs compares every inlined rule against the built sheet; this pins the shapes a
  // reader can check without a build, including the two conditions the copy got wrong: the reduced-motion durations and
  // the hover underline were both inlined unconditionally, so every visitor lost transitions and touch devices got a
  // hover state the sheet never gives them.
  it("carries the sheet's base element rules verbatim, conditions included", () => {
    for (const rule of [
      "h1,h2,h3,h4,h5,h6{font-size:inherit;font-weight:inherit}",
      "h1,h2{font-family:var(--g-font-sans);font-weight:600}",
      "ol,ul,menu{list-style:none}",
      "*,:after,:before,::backdrop{box-sizing:border-box;border:0 solid;margin:0;padding:0}",
      "a{color:inherit;-webkit-text-decoration:inherit;text-decoration:inherit}",
      "@media(prefers-reduced-motion:reduce){:root{--g-dur-hover:0s;--g-dur-menu:0s;--g-dur-drawer-in:0s;--g-dur-drawer-out:0s}}",
      "@media(hover:hover){.hover\\:underline:hover{text-decoration-line:underline}}",
    ]) expect(COMPANY_SEO_CRITICAL_CSS).toContain(rule);

    // The duration block must appear only inside its media query: the character before it is the query's brace.
    const durations = COMPANY_SEO_CRITICAL_CSS.indexOf(":root{--g-dur-hover:0s");
    expect(durations).toBeGreaterThan(-1);
    expect(COMPANY_SEO_CRITICAL_CSS.slice(0, durations).endsWith("@media(prefers-reduced-motion:reduce){")).toBe(true);
  });

  it("carries a rule for every class the renderer can emit", () => {
    const documents = [seoDocument("ready"), seoDocument("empty"), seoDocument("unavailable")];
    const tokens = new Set<string>();
    for (const document of documents) {
      for (const match of renderCompanySeoHtml(document, NOW).rootHtml.matchAll(/class="([^"]*)"/g)) {
        for (const token of match[1].split(/\s+/)) if (token) tokens.add(token);
      }
    }
    const selectorFor = (token: string) => "." + token.replace(/[:[\]()/.,%#]/g, character => `\\${character}`);
    const missing = [...tokens].filter(token => !KNOWN_UNSTYLED.includes(token) && !COMPANY_SEO_CRITICAL_CSS.includes(selectorFor(token))).sort();
    expect(missing).toEqual([]);
  });
});
