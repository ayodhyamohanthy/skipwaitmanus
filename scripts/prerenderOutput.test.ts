// @vitest-environment node
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { main } from "./prerender-public-pages";
import { PUBLIC_ROUTES } from "../shared/publicRoutes";
import { GUIDES } from "../client/src/content/guides";
import { GOAL_LANDING_H1 } from "../shared/landingContent";
import { JSDOM } from "jsdom";

/**
 * The prerender step had no test that ran it. A refactor of the file-writing
 * helper started writing the landing page to `dist/public/.html` instead of
 * `index.html`, and every other test still passed because they all exercised
 * the pure helpers — never the files Cloudflare Pages actually serves.
 *
 * These assertions run the real step against a scratch directory and read the
 * files back, because the deliverable is the file, not the string.
 */
const SHELL = [
  "<!doctype html><html lang=\"en\"><head>",
  '<title>shell</title>',
  '<meta name="description" content="shell" />',
  '<link rel="canonical" href="https://skipwait.me/" />',
  '<meta property="og:title" content="shell" />',
  '<meta property="og:description" content="shell" />',
  '<meta property="og:url" content="https://skipwait.me/" />',
  '<meta name="twitter:title" content="shell" />',
  '<meta name="twitter:description" content="shell" />',
  "</head><body><div id=\"root\"></div></body></html>",
].join("");

/** The one non-route file the step writes: the pristine shell (D-443). */
const APP_SHELL_FILE = "app-shell.html";

/** Cloudflare Pages serves `/` from index.html and `/about` from about.html. */
const fileFor = (routePath: string): string => (routePath === "/" ? "index.html" : `${routePath.slice(1)}.html`);

let dist: string;

/** A small build manifest: the Explore page chunk and the chunks it imports (BUG-2087). */
const MANIFEST = {
  "index.html": { file: "assets/index-main.js", src: "index.html", isEntry: true, dynamicImports: ["src/pages/Explore.tsx"] },
  "src/pages/Explore.tsx": { file: "assets/Explore-page.js", src: "src/pages/Explore.tsx", isDynamicEntry: true, imports: ["index.html", "_useAskComposer.js"] },
  "_useAskComposer.js": { file: "assets/useAskComposer-shared.js", imports: ["index.html"] },
};

beforeAll(async () => {
  dist = mkdtempSync(path.join(tmpdir(), "skipwait-prerender-"));
  writeFileSync(path.join(dist, "index.html"), SHELL);
  mkdirSync(path.join(dist, ".vite"));
  writeFileSync(path.join(dist, ".vite", "manifest.json"), JSON.stringify(MANIFEST));
  await main(dist);
}, 60_000);

afterAll(() => {
  if (dist) rmSync(dist, { recursive: true, force: true });
});

describe("the prerender step writes a file Cloudflare Pages can serve for every route", () => {
  it("writes the home page to index.html, not a file whose name is derived from the path", () => {
    // "/" must never become ".html". Doing so leaves index.html as the empty
    // shell, which is a home page with no H1 and no text for a crawler.
    const written = readdirSync(dist);
    expect(written).not.toContain(".html");
    const home = readFileSync(path.join(dist, "index.html"), "utf8");
    // The h1 carries the goal page's display classes; pin the tag, not a bare one.
    expect(home).toMatch(/<h1[ >]/);
    expect(home).toContain('data-skipwait-snapshot="landing"');
  });

  it("writes one <route>.html per public route and nothing extra", () => {
    // AGENT-READ-company-pages (D-443): app-shell.html is the one deliberate extra, the untouched shell the
    // company-page function fills; it is not a route and is checked on its own below.
    const written = readdirSync(dist).filter(name => name.endsWith(".html") && name !== APP_SHELL_FILE).sort();
    expect(written).toEqual(PUBLIC_ROUTES.map(route => fileFor(route.route)).sort());
  });

  it("keeps the untouched shell as app-shell.html for functions/explore/[slug].ts (D-443)", () => {
    expect(readFileSync(path.join(dist, APP_SHELL_FILE), "utf8")).toBe(SHELL);
  });

  it("has /explore ask for its own page code while the main bundle downloads (BUG-2087)", () => {
    const explore = readFileSync(path.join(dist, "explore.html"), "utf8");
    expect(explore).toContain('<link rel="modulepreload" crossorigin href="/assets/Explore-page.js"><link rel="modulepreload" crossorigin href="/assets/useAskComposer-shared.js"></head>');
    expect(explore).not.toContain('href="/assets/index-main.js"');
    // Only /explore is listed in ROUTE_PAGE_MODULES: other pages and the untouched shell preload nothing extra.
    for (const name of ["index.html", "jobs.html", APP_SHELL_FILE]) expect(readFileSync(path.join(dist, name), "utf8")).not.toContain("modulepreload");
  });

  it("does not publish the build manifest, which names source files (BUG-2087)", () => {
    expect(existsSync(path.join(dist, ".vite"))).toBe(false);
  });

  it("replaces the empty shell placeholder in every route file", () => {
    for (const name of readdirSync(dist).filter(entry => entry.endsWith(".html") && entry !== APP_SHELL_FILE)) {
      const html = readFileSync(path.join(dist, name), "utf8");
      expect(html, `${name} still has the empty SPA shell`).not.toMatch(/<div id="root">\s*<\/div>/);
    }
  });

  it("gives each responsive home view one headline and no unprinted FAQ markup", () => {
    const home = readFileSync(path.join(dist, "index.html"), "utf8");
    expect(home).toContain(GOAL_LANDING_H1);
    expect(home).not.toContain('"@type":"FAQPage"');
    const dom = new JSDOM(home);
    const views = dom.window.document.querySelectorAll('[data-skipwait-snapshot="landing"], [data-skipwait-snapshot="landing-mobile"]');
    expect(views.length).toBeGreaterThan(0);
    for (const view of views) expect(view.querySelectorAll("h1").length).toBe(1);
    dom.window.close();
  });

  it("gives every page a description, a canonical and a breadcrumb", () => {
    for (const route of PUBLIC_ROUTES) {
      const name = route.route === "/" ? "index.html" : `${route.route.slice(1)}.html`;
      expect(existsSync(path.join(dist, name)), `${route.route} was not prerendered`).toBe(true);
      const html = readFileSync(path.join(dist, name), "utf8");
      expect(html, `${route.route} has no description`).toContain(`<meta name="description" content="${route.description.replace(/&/g, "&amp;").replace(/"/g, "&quot;")}" />`);
      expect(html, `${route.route} has the wrong canonical`).toContain(`<link rel="canonical" href="https://skipwait.me${route.route}" />`);
      expect(html, `${route.route} has no WebPage markup`).toContain('"@type":"WebPage"');
      // The home page has nothing above it in the trail, and "Home" on its own
      // is not a breadcrumb, so it is the one page that must not carry one.
      expect(html.includes('aria-label="Breadcrumb"'), `${route.route} should ${route.route === "/" ? "not " : ""}have a breadcrumb`).toBe(route.route !== "/");
    }
  });
});

describe("the guides are pages, not link stubs", () => {
  // A component can only add structured data from a useEffect, which
  // renderToStaticMarkup never runs, so the prerender has to write it too. When
  // it did not, the guides shipped with no FAQPage markup at all.
  it("marks up every guide with the questions it also prints on the page", () => {
    for (const guide of GUIDES) {
      const html = readFileSync(path.join(dist, fileFor(guide.route)), "utf8");
      expect(html, `${guide.route} has no FAQPage markup`).toContain('"@type":"FAQPage"');
      for (const entry of guide.faq) {
        // Markup for a question a visitor cannot read is a manual-action risk,
        // so each one has to be visible text on the same page.
        expect(html, `${guide.route} does not print "${entry.question}"`).toContain(entry.question);
      }
    }
  });

  it("keeps each guide substantial enough to answer its question", () => {
    // Thin editorial pages that exist only to hold a keyword are worse than no
    // page: they cost crawl budget and dilute the ones that do answer something.
    for (const guide of GUIDES) {
      const html = readFileSync(path.join(dist, fileFor(guide.route)), "utf8");
      const words = html.replace(/<script[\s\S]*?<\/script>/g, " ").replace(/<[^>]*>/g, " ").split(/\s+/).filter(Boolean).length;
      expect(words, `${guide.route} is only ${words} words`).toBeGreaterThan(500);
      expect(html.match(/<h1/g)?.length, `${guide.route} needs exactly one H1`).toBe(1);
      expect(guide.sections.length, `${guide.route} needs real sections`).toBeGreaterThanOrEqual(4);
    }
  });

  it("prerenders the employer-rules section on /how-employees-refer-candidates (D-323)", () => {
    const html = readFileSync(path.join(dist, "how-employees-refer-candidates.html"), "utf8");
    expect(html).toMatch(/Does this fit my employer(&#x27;|&#39;|')s referral rules\?/);
  });
});

/**
 * A page no other page links to is an orphan: it is in the sitemap but nothing
 * on the site points a crawler at it. `/employer` was one for several deploys
 * because the React footer linked it while the no-JavaScript snapshot did not,
 * and only the snapshot is what a crawler reads.
 *
 * The graph is measured from the written files, not from the source that made
 * them, because the snapshot is allowed to drift from the React page — and it
 * did. Three unique source pages is the floor: not a Google-published rule, but
 * the point at which a route stops depending on the home page alone.
 */
const MIN_INBOUND_SOURCES = 3;

/** Every internal path the written page links to, trailing slashes normalized. */
function outboundTargets(routePath: string): Set<string> {
  const html = readFileSync(path.join(dist, fileFor(routePath)), "utf8");
  return new Set([...html.matchAll(/href="(\/[^"#?]*)"/g)].map(match => match[1].replace(/\/$/, "") || "/"));
}

/** Unique source pages linking to `target`, ignoring self-links. */
function inboundSources(target: string): string[] {
  return PUBLIC_ROUTES.map(route => route.route).filter(source => source !== target && outboundTargets(source).has(target)).sort();
}

describe("every public route is reachable from the rest of the site", () => {
  it("leaves no public page an orphan or a one-link page", () => {
    const thin = PUBLIC_ROUTES
      .map(route => ({ route: route.route, sources: inboundSources(route.route) }))
      .filter(entry => entry.sources.length < MIN_INBOUND_SOURCES)
      .map(entry => `${entry.route} (${entry.sources.length}: ${entry.sources.join(", ") || "nothing"})`);
    expect(thin, `linked from fewer than ${MIN_INBOUND_SOURCES} pages`).toEqual([]);
  });

  it("links each public route to at least two others, so nothing is a dead end", () => {
    const deadEnds = PUBLIC_ROUTES
      .map(route => {
        const others = outboundTargets(route.route);
        others.delete(route.route);
        return { route: route.route, others: others.size };
      })
      .filter(entry => entry.others < 2);
    expect(deadEnds).toEqual([]);
  });
});