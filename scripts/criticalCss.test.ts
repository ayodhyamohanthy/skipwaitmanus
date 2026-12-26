// PERF-landing-perf (D-1233, #5053): the landing's hero paints from inlined rules, not the 41 KiB stylesheet.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { JSDOM } from "jsdom";
import { BODY_CSS_READY_SCRIPT, criticalCssFor, selectorProbe, splitSelectorList, withInlinedFirstScreenCss, withInlinedHeroCss } from "./criticalCss";
import { JOBS_FIRST_SCREEN_MARKUP } from "../shared/jobsListPageHtml";

const HERO = '<a id="sw-skip-link" class="sw-skip-link" href="#main">Skip</a><div id="sw-hero-island"><header class="sw-header"><details class="sw-mobile-nav"><summary>Menu</summary></details><a class="sw-sign-in" href="/sign-in">Sign in</a></header><h1 class="sw-heading">Get referred</h1></div>';

const normalise = (css: string) => css.replace(/\s+/g, "");

describe("splitSelectorList", () => {
  it("splits on top-level commas only", () => {
    expect(splitSelectorList(".a, .b:is(.c,.d), [data-x=\"1,2\"] .e")).toEqual([".a", ".b:is(.c,.d)", "[data-x=\"1,2\"] .e"]);
  });
});

describe("selectorProbe", () => {
  it("names every class and id and the last compound, without states", () => {
    expect(selectorProbe(".sw-landing .sw-header:hover > a.sw-sign-in::after")).toEqual({ simple: [".sw-landing", ".sw-header", ".sw-sign-in"], subject: "a.sw-sign-in" });
    expect(selectorProbe(".sw-mobile-nav[open] summary")).toEqual({ simple: [".sw-mobile-nav"], subject: "summary" });
    expect(selectorProbe(".md\\:flex")).toEqual({ simple: [".md\\:flex"], subject: ".md\\:flex" });
  });

  it("has no subject for page-wide selectors", () => {
    for (const selector of [":root", "*", "::before", "*, ::after", ":host"]) expect(selectorProbe(selector), selector).toBeNull();
  });
});

describe("criticalCssFor", () => {
  it("keeps the rules the markup needs in any state and drops the rest", () => {
    const css = [
      ".sw-heading{font-size:2rem}",
      ".sw-sign-in:hover{color:red}",
      ".sw-mobile-nav[open] summary{display:none}",
      ".sw-landing .sw-heading{color:blue}",
      ".dashboard{display:grid}",
      ".sw-header .missing{color:green}",
      "#sw-hero-island{display:block}",
      ":root{--g-ink:#0a0a0a}",
      "*,::before{box-sizing:border-box}",
    ].join("");
    const kept = normalise(criticalCssFor(css, HERO));
    expect(kept).toContain(".sw-heading{font-size:2rem}");
    expect(kept).toContain(".sw-sign-in:hover{color:red}");
    expect(kept).toContain(".sw-mobile-nav[open]summary{display:none}");
    expect(kept).toContain("#sw-hero-island{display:block}");
    expect(kept).toContain(":root{--g-ink:#0a0a0a}");
    expect(kept).toContain("*,::before{box-sizing:border-box}");
    expect(kept).not.toContain(".dashboard");
    expect(kept).not.toContain(".missing");
    // .sw-landing is not in this markup, so its descendant rule cannot apply.
    expect(kept).not.toContain("color:blue");
  });

  it("keeps a selector list whole when one of its selectors applies", () => {
    expect(normalise(criticalCssFor(".dashboard,.sw-heading{margin:0}", HERO))).toBe(".dashboard,.sw-heading{margin:0}");
  });

  it("keeps rules inside their layer, media and supports wrappers, in order, and drops emptied wrappers", () => {
    const css = "@layer theme,base,utilities;@layer utilities{.sw-heading{margin:0}.dashboard{margin:1px}@media (min-width:40rem){.sw-heading{margin:2px}}@media print{.dashboard{display:none}}}@supports (display:grid){.sw-header{display:grid}}";
    expect(normalise(criticalCssFor(css, HERO))).toBe("@layertheme,base,utilities;@layerutilities{.sw-heading{margin:0}@media(min-width:40rem){.sw-heading{margin:2px}}}@supports(display:grid){.sw-header{display:grid}}");
  });

  it("keeps a font face only for a family a kept rule uses, directly or through a custom property", () => {
    const css = [
      "@font-face{font-family:\"Hero Sans\";src:url(/hero.woff2)}",
      "@font-face{font-family:\"Body Sans\";src:url(/body.woff2)}",
      "@font-face{font-family:\"Unused Sans\";src:url(/unused.woff2)}",
      ":root{--font-body:\"Body Sans\",sans-serif}",
      ".sw-heading{font-family:\"Hero Sans\",system-ui}",
      ".sw-header{font-family:var(--font-body)}",
      ".dashboard{font-family:\"Unused Sans\"}",
    ].join("");
    const kept = criticalCssFor(css, HERO);
    expect(kept).toContain("/hero.woff2");
    expect(kept).toContain("/body.woff2");
    expect(kept).not.toContain("/unused.woff2");
  });

  it("keeps only the keyframes a kept rule runs, and drops an @property nothing reads", () => {
    const css = "@property --tw-x{syntax:\"*\";inherits:false}@keyframes spin{to{transform:rotate(1turn)}}@keyframes pulse{50%{opacity:.5}}.sw-heading{animation:spin 1s linear infinite}.dashboard{animation:pulse 2s}";
    const kept = normalise(criticalCssFor(css, HERO));
    expect(kept).not.toContain("@property--tw-x");
    expect(kept).toContain("@keyframesspin");
    expect(kept).not.toContain("@keyframespulse");
  });

  it("drops comments and never writes a sequence that would close the inline style element", () => {
    expect(criticalCssFor("/* note */.sw-heading{margin:0}", HERO)).not.toContain("note");
    const kept = criticalCssFor(".sw-heading{content:\"</style>\"}", HERO);
    expect(kept).not.toMatch(/<\/style/i);
    expect(kept).toContain("content:");
  });
});

// PERF-jobs-lcp-property-prelude (owner, 26 Dec 2026): the job page inlined Tailwind's whole `@property` prelude -
// 25,401 of its 26,792 inline CSS bytes - for `--tw-*` defaults the snapshot's rules never read. Measured with five
// Lighthouse runs: the LCP element is the description paragraph, and its paint waits behind a style/layout pass that
// scaled with main-thread contention.
describe("criticalCssFor keeps only the @property rules a kept rule can use", () => {
  const MARKUP = '<main class="paint-me"><p class="paint-me">text</p></main>';
  const CSS = "@layer properties{@property --tw-shadow{syntax:'*';inherits:false}"
    + "@property --tw-translate-x{syntax:'*';inherits:false}}"
    + "@layer utilities{.paint-me{translate:var(--tw-translate-x) 0;color:#0a0a0a}.app-only{display:grid}}";

  it("drops the defaults nothing on the page reads, and the layer they left empty", () => {
    const critical = criticalCssFor(CSS, MARKUP);
    expect(critical).not.toContain("--tw-shadow");
    expect(critical).toContain("--tw-translate-x");
    expect(critical).toContain(".paint-me");
    expect(critical).not.toContain("app-only");
  });

  it("keeps every default when the page reads one, so a shadow or transform still resolves", () => {
    const withShadow = CSS.replace(".paint-me{", ".paint-me{box-shadow:var(--tw-shadow);");
    expect(criticalCssFor(withShadow, MARKUP)).toContain("--tw-shadow");
  });
});

describe("withInlinedFirstScreenCss for the /jobs first screen (PERF-jobs-lighthouse)", () => {
  const SHELL = '<!doctype html><html><head><title>t</title><link rel="stylesheet" crossorigin href="/assets/index-AbC_1.css"><script type="module" crossorigin src="/assets/index-1.js"></script></head><body><div id="root"></div></body></html>';
  const CSS = ".text-g-display{font-size:40px}.text-g-ink{color:#0a0a0a}.only-the-app{display:grid}";

  it("inlines only the first screen's rules and moves the entry stylesheet before #root", () => {
    const html = withInlinedFirstScreenCss(SHELL, () => CSS, "jobs", JOBS_FIRST_SCREEN_MARKUP);
    const { document } = new JSDOM(html).window;
    expect(document.head.querySelector('link[rel="stylesheet"]')).toBeNull();
    const critical = normalise(document.head.querySelector('style[data-sw-critical="jobs"]')?.textContent ?? "");
    expect(critical).toContain(".text-g-display{font-size:40px}");
    expect(critical).toContain(".text-g-ink{color:#0a0a0a}");
    expect(critical).not.toContain("only-the-app");
    const root = document.getElementById("root");
    const ready = root?.previousElementSibling;
    expect(ready?.outerHTML).toBe(BODY_CSS_READY_SCRIPT);
    expect(ready?.previousElementSibling?.matches('link[rel="stylesheet"]')).toBe(true);
    expect(document.querySelectorAll('link[rel="stylesheet"]')).toHaveLength(1);
  });
});

describe("withInlinedHeroCss", () => {
  const SHELL = '<!doctype html><html><head><title>t</title><link rel="stylesheet" crossorigin href="/assets/index-AbC_1.css"><script type="module" crossorigin src="/assets/index-1.js"></script></head><body>'
    + `${HERO}<div id="root"><main class="dashboard">x</main></div></body></html>`;
  const CSS = ".sw-heading{margin:0}.dashboard{display:grid}";

  it("inlines the hero's rules in the head and moves the stylesheet to just before #root", () => {
    const reads: string[] = [];
    const html = withInlinedHeroCss(SHELL, href => { reads.push(href); return CSS; });
    expect(reads).toEqual(["/assets/index-AbC_1.css"]);
    const { document } = new JSDOM(html).window;
    expect(document.head.querySelector('link[rel="stylesheet"]')).toBeNull();
    const critical = document.head.querySelector("style[data-sw-critical=\"hero\"]");
    expect(normalise(critical?.textContent ?? "")).toBe(".sw-heading{margin:0}");
    const root = document.getElementById("root");
    const ready = root?.previousElementSibling;
    expect(ready?.tagName).toBe("SCRIPT");
    expect(ready?.outerHTML).toBe(BODY_CSS_READY_SCRIPT);
    expect(ready?.previousElementSibling?.outerHTML).toBe('<link rel="stylesheet" crossorigin="" href="/assets/index-AbC_1.css">');
    expect(document.querySelectorAll('link[rel="stylesheet"]')).toHaveLength(1);
    // Only what was moved changed: the rest of the document is byte for byte the same.
    expect(html.replace(/<style data-sw-critical="hero">[^<]*<\/style>/, '<link rel="stylesheet" crossorigin href="/assets/index-AbC_1.css">').replace(`<link rel="stylesheet" crossorigin href="/assets/index-AbC_1.css">${BODY_CSS_READY_SCRIPT}`, "")).toBe(SHELL);
  });

  it("leaves a shell without the head entry stylesheet unchanged", () => {
    const bare = SHELL.replace(/<link rel="stylesheet"[^>]*>/, "");
    expect(withInlinedHeroCss(bare, () => { throw new Error("not read"); })).toBe(bare);
  });

  it("fails loudly when the stylesheet cannot be read or #root is not exactly once", () => {
    expect(() => withInlinedHeroCss(SHELL, () => { throw new Error("ENOENT"); })).toThrow("ENOENT");
    expect(() => withInlinedHeroCss(SHELL.replace("</body>", '<div id="root"></div></body>'), () => CSS)).toThrow(/exactly one/);
  });
});

describe("the boot reveal waits for the stylesheet moved before #root (client/index.html)", () => {
  type BootWindow = Window & { __swReveal: () => void; __swRevealWanted?: boolean };
  const TEMPLATE = readFileSync(path.resolve(import.meta.dirname, "../client/index.html"), "utf8")
    .replace(/<script type="module"[\s\S]*?<\/script>/g, "")
    .replace("</head>", '<link rel="stylesheet" crossorigin href="/assets/index-1.css"></head>');
  const LANDING = withInlinedHeroCss(TEMPLATE, () => ".sw-skip-link{position:absolute}");
  const READY = /^<script>([\s\S]*)<\/script>$/.exec(BODY_CSS_READY_SCRIPT)?.[1] ?? "";

  const boot = (html: string) => new JSDOM(html, { url: "https://skipwait.me/", runScripts: "dangerously", pretendToBeVisual: true });
  const hidden = (dom: JSDOM) => dom.window.document.documentElement.classList.contains("sw-boot");

  it("keeps #root hidden while the stylesheet is still loading, then reveals once the script after it runs", () => {
    // jsdom does not hold scripts back for stylesheets, so the stylesheet "loads" when the script after it runs.
    const dom = boot(LANDING.replace(BODY_CSS_READY_SCRIPT, ""));
    try {
      const window = dom.window as unknown as BootWindow;
      window.__swReveal();
      expect(hidden(dom), "a failsafe reveal before the stylesheet arrives").toBe(true);
      expect(window.__swRevealWanted).toBe(true);
      dom.window.eval(READY);
      expect(hidden(dom), "revealed once the stylesheet has loaded or failed").toBe(false);
    } finally { dom.window.close(); }
  });

  it("reveals at once after the stylesheet has arrived, and on every page without inlined hero rules", () => {
    for (const html of [LANDING, TEMPLATE]) {
      const dom = boot(html);
      try {
        (dom.window as unknown as BootWindow).__swReveal();
        expect(hidden(dom)).toBe(false);
      } finally { dom.window.close(); }
    }
  });
});
