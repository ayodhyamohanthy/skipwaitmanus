// @vitest-environment node
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { main } from "./prerender-public-pages";
import { breadcrumbsFor, PUBLIC_ROUTES } from "../shared/publicRoutes";
import { ES_TWINS, HI_TWINS, PT_BR_TWINS } from "../shared/hreflang";
import { GUIDES } from "../client/src/content/guides";
import { HOME_FAQ } from "../client/src/pages/goal/home/LandingFaq";
import { GLOBAL_LANDING, GOAL_LANDING_H1 } from "../shared/landingContent";
import { landingContentFor } from "../shared/landingLocales";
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

beforeAll(async () => {
  dist = mkdtempSync(path.join(tmpdir(), "skipwait-prerender-"));
  writeFileSync(path.join(dist, "index.html"), SHELL);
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
    const written = [
      ...readdirSync(dist).filter(name => name.endsWith(".html") && name !== APP_SHELL_FILE),
      ...["hi", "es", "pt-br"].flatMap(dir => (existsSync(path.join(dist, dir)) ? readdirSync(path.join(dist, dir)).map(name => `${dir}/${name}`) : [])),
    ].sort();
    expect(written).toEqual(PUBLIC_ROUTES.map(route => fileFor(route.route)).sort());
  });

  it("writes hreflang pairs and html lang for the Hindi guides and their English twins", () => {
    for (const pair of HI_TWINS) {
      const hi = readFileSync(path.join(dist, fileFor(pair.hi)), "utf8");
      const en = readFileSync(path.join(dist, fileFor(pair.en)), "utf8");
      expect(hi).toContain('<html lang="hi"');
      expect(en).toContain('<html lang="en"');
      for (const html of [hi, en]) {
        expect(html).toContain(`<link rel="alternate" hreflang="hi" href="https://skipwait.me${pair.hi}" />`);
        expect(html).toContain(`<link rel="alternate" hreflang="en" href="https://skipwait.me${pair.en}" />`);
        expect(html).toContain(`<link rel="alternate" hreflang="x-default" href="https://skipwait.me${pair.en}" />`);
      }
      expect(hi).toContain(`<link rel="canonical" href="https://skipwait.me${pair.hi}" />`);
    }
  });

  it.each([
    ...ES_TWINS.map(pair => ({ en: pair.en, translated: pair.es, lang: "es" })),
    ...PT_BR_TWINS.map(pair => ({ en: pair.en, translated: pair.ptBr, lang: "pt-BR" })),
  ])("keeps $lang guide output and its reciprocal English alternate ($translated)", ({ en, translated, lang }) => {
    const localized = readFileSync(path.join(dist, fileFor(translated)), "utf8");
    expect(localized).toContain(`<html lang="${lang}"`);
    expect(localized).toContain(`<link rel="canonical" href="https://skipwait.me${translated}" />`);
    for (const html of [localized, readFileSync(path.join(dist, fileFor(en)), "utf8")]) {
      expect(html).toContain(`<link rel="alternate" hreflang="${lang}" href="https://skipwait.me${translated}" />`);
      expect(html).toContain(`<link rel="alternate" hreflang="en" href="https://skipwait.me${en}" />`);
      expect(html).toContain(`<link rel="alternate" hreflang="x-default" href="https://skipwait.me${en}" />`);
    }
  });

  it("keeps the untouched shell as app-shell.html for functions/explore/[slug].ts (D-443)", () => {
    expect(readFileSync(path.join(dist, APP_SHELL_FILE), "utf8")).toBe(SHELL);
  });

  it("adds the company static graph only to app-shell, never landing or other public routes", async () => {
    const scratch = mkdtempSync(path.join(tmpdir(), "skipwait-company-preloads-"));
    try {
      writeFileSync(path.join(scratch, "index.html"), SHELL);
      mkdirSync(path.join(scratch, ".vite"));
      writeFileSync(path.join(scratch, ".vite/manifest.json"), JSON.stringify({
        "src/pages/ExploreCompany.tsx": { file: "assets/ExploreCompany-123.js", imports: ["shared"], dynamicImports: ["admin"] },
        shared: { file: "assets/shared-123.js" },
        admin: { file: "assets/Admin-123.js" },
      }));
      await main(scratch);
      const companyShell = readFileSync(path.join(scratch, APP_SHELL_FILE), "utf8");
      expect(companyShell).toContain('rel="modulepreload" crossorigin href="/assets/ExploreCompany-123.js"');
      expect(companyShell).toContain('rel="modulepreload" crossorigin href="/assets/shared-123.js"');
      expect(companyShell).not.toContain("Admin-123.js");
      for (const route of PUBLIC_ROUTES) {
        const html = readFileSync(path.join(scratch, fileFor(route.route)), "utf8");
        expect(html).not.toContain("ExploreCompany-123.js");
        expect(html).not.toContain("shared-123.js");
      }
    } finally { rmSync(scratch, { recursive: true, force: true }); }
  }, 60_000);

  it.each(["{", "{}", '{"src/pages/ExploreCompany.tsx":{"file":"https://other.example/x.js"}}'])("fails loudly for a malformed manifest (%#)", async contents => {
    const scratch = mkdtempSync(path.join(tmpdir(), "skipwait-company-bad-manifest-"));
    try {
      writeFileSync(path.join(scratch, "index.html"), SHELL);
      mkdirSync(path.join(scratch, ".vite"));
      writeFileSync(path.join(scratch, ".vite/manifest.json"), contents);
      await expect(main(scratch)).rejects.toThrow();
      expect(existsSync(path.join(scratch, APP_SHELL_FILE))).toBe(false);
    } finally { rmSync(scratch, { recursive: true, force: true }); }
  });

  it("replaces the empty shell placeholder in every route file", () => {
    for (const name of readdirSync(dist).filter(entry => entry.endsWith(".html") && entry !== APP_SHELL_FILE)) {
      const html = readFileSync(path.join(dist, name), "utf8");
      expect(html, `${name} still has the empty SPA shell`).not.toMatch(/<div id="root">\s*<\/div>/);
    }
  });

  it("writes one responsive landing with FAQPage markup matching its visible questions and answers", () => {
    const home = readFileSync(path.join(dist, "index.html"), "utf8");
    expect(home).toContain(GLOBAL_LANDING.h1Lines[0]);
    expect(home).toContain(GLOBAL_LANDING.h1Sr);
    expect(home).toContain('"@type":"FAQPage"');
    const dom = new JSDOM(home, { url: "https://skipwait.me/" });
    const doc = dom.window.document;
    const visibleFaq = Array.from(doc.querySelectorAll('section[aria-label="Common questions"] details'), item => ({
      question: item.querySelector("summary")?.textContent,
      answer: item.querySelector("p")?.textContent,
    }));
    expect(visibleFaq).toEqual(GLOBAL_LANDING.faq);
    const schema = doc.querySelector('script[data-skipwait-jsonld="prerender"]')?.textContent;
    expect(JSON.parse(schema ?? "null")).toEqual(expect.arrayContaining([{
      "@context": "https://schema.org", "@type": "FAQPage",
      mainEntity: visibleFaq.map(entry => ({ "@type": "Question", name: entry.question, acceptedAnswer: { "@type": "Answer", text: entry.answer } })),
    }]));
    expect(doc.querySelectorAll("#root")).toHaveLength(1);
    expect(doc.querySelectorAll('[data-skipwait-snapshot="landing"]')).toHaveLength(1);
    expect(doc.querySelector('[data-skipwait-snapshot="landing-mobile"]')).toBeNull();
    expect(doc.querySelectorAll("h1")).toHaveLength(1);
    expect(doc.querySelector("h1")?.textContent?.replace(/\s+/g, " ").trim()).toBe(GOAL_LANDING_H1);
    expect(doc.querySelectorAll('form[action="/explore"][method="get"]')).toHaveLength(1);
    const proof = new JSDOM(readFileSync(path.join(dist, "how-it-works.html"), "utf8"), { url: "https://skipwait.me/how-it-works" });
    for (const entry of HOME_FAQ) {
      expect(proof.window.document.body.textContent).toContain(entry.question);
      expect(proof.window.document.body.textContent).toContain(entry.answer);
    }
    proof.window.close();
    dom.window.close();
  });

  it.each([
    { route: "/", locale: "en", count: 8 },
    { route: "/es", locale: "es", count: 3 },
    { route: "/pt-br", locale: "pt-BR", count: 3 },
  ] as const)("matches the ordered visible FAQ and JSON-LD to shared $locale content", ({ route, locale, count }) => {
    const content = landingContentFor(locale);
    const faq = content.global.faq ?? content.homeFaq;
    const dom = new JSDOM(readFileSync(path.join(dist, fileFor(route)), "utf8"));
    const doc = dom.window.document;
    const section = Array.from(doc.querySelectorAll("section")).find(item =>
      item.getAttribute("aria-label") === (content.global.faq ? "Common questions" : content.faqKicker));
    const visibleFaq = Array.from(section?.querySelectorAll(content.global.faq ? "details" : "h3") ?? [], item => ({
      question: content.global.faq ? item.querySelector("summary")?.textContent : item.textContent,
      answer: content.global.faq ? item.querySelector("p")?.textContent : item.nextElementSibling?.textContent,
    }));
    expect(visibleFaq).toHaveLength(count);
    expect(visibleFaq).toEqual(faq);
    const schema = doc.querySelector('script[data-skipwait-jsonld="prerender"]')?.textContent;
    expect(schema?.match(/"@type":"FAQPage"/g)).toHaveLength(1);
    expect(JSON.parse(schema ?? "null")).toEqual(expect.arrayContaining([{
      "@context": "https://schema.org", "@type": "FAQPage",
      mainEntity: visibleFaq.map(entry => ({ "@type": "Question", name: entry.question, acceptedAnswer: { "@type": "Answer", text: entry.answer } })),
    }]));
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
      // A home page (the English one or a locale twin) has nothing above it in
      // the trail, and "Home" on its own is not a breadcrumb, so only pages
      // with a real trail carry one.
      const expectsTrail = breadcrumbsFor(route).length > 0;
      expect(html.includes('aria-label="Breadcrumb"'), `${route.route} should ${expectsTrail ? "" : "not "}have a breadcrumb`).toBe(expectsTrail);
    }
  });
});

describe("the organization is named for search engines", () => {
  it("names the organization with its alternate names and profile links, and says what skipwait is", () => {
    const home = readFileSync(path.join(dist, "index.html"), "utf8");
    const shell = readFileSync(path.join(__dirname, "../client/index.html"), "utf8");
    const blocks = [...shell.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map(match => JSON.parse(match[1]));
    const org = blocks.flatMap(block => (block["@graph"] ?? [block]) as Record<string, unknown>[]).find(node => node["@type"] === "Organization");
    expect(org?.alternateName).toEqual(["Skipwait", "SkipWait", "Skip Wait", "skipwait.me"]);
    expect(org?.sameAs).toEqual(["https://www.linkedin.com/company/skipwaitme", "https://x.com/skipwaitme", "https://dev.to/skipwaitme", "https://www.reddit.com/user/skipwaitme", "https://hashnode.com/@skipwaitme", "https://medium.com/@skipwaitme", "https://platform.tracxn.com/a/d/company/69ea2b6b53d81c1b0d68d998/skipwait.me"]);
    expect(home).toContain("skipwait.me is a job referral platform where verified employees refer candidates.");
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
