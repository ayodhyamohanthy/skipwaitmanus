// @vitest-environment node
// Refs #2087, #2326: adapted from unpublished PR #2102 (a40b911e), extended for CSS and unsafe graphs.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { PUBLIC_ROUTES, publicRoute } from "../shared/publicRoutes";
import { brandFontPreloadLinks, pagePreloadFiles, parseViteManifest, ROUTE_PAGE_LEVELS, ROUTE_PAGE_MODULES, ROUTE_SHELL_MODULES, ROUTE_SHELL_SKIP_SHARED_CHUNKS, routeDataPreloadLinks, routePreloadFiles, shellAssetFiles, TOKEN_ROUTE_SHELLS, withBrandFontPreloads, withoutLandingFontPreloads, withPagePreloads, type ViteManifest } from "./routePreload";
import { JOBS_RESULTS_V2 } from "../shared/jobsResults";

const PAGE = ROUTE_PAGE_MODULES["/explore"];
const manifest: ViteManifest = {
  "index.html": { file: "assets/index-main.js", src: "index.html", isEntry: true, imports: ["_vendor-shared.js"], dynamicImports: [PAGE], css: ["assets/index-main.css"] },
  "_vendor-shared.js": { file: "assets/vendor-shared.js" },
  [PAGE]: { file: "assets/Explore-a.js", src: PAGE, isDynamicEntry: true, imports: ["index.html", "_GoalField.js", "_useAskComposer.js"], css: ["assets/Explore-a.css"], assets: ["assets/font.woff2", "assets/image.png"], dynamicImports: ["src/pages/Later.tsx"] },
  "_GoalField.js": { file: "assets/GoalField-b.js", imports: ["index.html", "_check.js"], css: ["assets/field.css"] },
  "_useAskComposer.js": { file: "assets/useAskComposer-c.js", imports: ["_GoalField.js", "_check.js", "_vendor-shared.js"], css: ["assets/field.css", "assets/composer.css"] },
  "_check.js": { file: "assets/check-d.js", imports: ["_GoalField.js"] },
  "src/pages/Later.tsx": { file: "assets/Later-e.js", isDynamicEntry: true, css: ["assets/later.css"] },
  "../node_modules/@fontsource/instrument-sans/files/font.woff2": { file: "assets/font.woff2" },
  "src/image.png": { file: "assets/image.png" },
};

describe("pagePreloadFiles", () => {
  it("walks only static imports, handling cycles and collecting each module and stylesheet once", () => {
    expect(pagePreloadFiles(manifest, PAGE)).toEqual({
      modules: ["assets/Explore-a.js", "assets/GoalField-b.js", "assets/check-d.js", "assets/useAskComposer-c.js", "assets/vendor-shared.js"],
      styles: ["assets/Explore-a.css", "assets/field.css", "assets/composer.css"],
    });
  });

  it("skips named shared manifest chunks without dropping the page or its other dependencies (PERF-requests-usable-live)", () => {
    expect(pagePreloadFiles(manifest, PAGE, new Set(), { skipManifestPrefixes: ["_GoalField"] })).toEqual({
      modules: ["assets/Explore-a.js", "assets/useAskComposer-c.js", "assets/check-d.js", "assets/vendor-shared.js"],
      styles: ["assets/Explore-a.css", "assets/field.css", "assets/composer.css"],
    });
  });

  it("leaves out shell assets without skipping their static dependencies", () => {
    expect(pagePreloadFiles(manifest, PAGE, new Set(["assets/GoalField-b.js", "assets/vendor-shared.js", "assets/field.css"]))).toEqual({
      modules: ["assets/Explore-a.js", "assets/check-d.js", "assets/useAskComposer-c.js"],
      styles: ["assets/Explore-a.css", "assets/composer.css"],
    });
  });

  it("deduplicates assets shared by different manifest keys", () => {
    const duplicate = { ...manifest, [PAGE]: { ...manifest[PAGE], imports: ["first", "second"] }, first: { file: "assets/shared.js", css: ["assets/shared.css"] }, second: { file: "assets/shared.js", css: ["assets/shared.css"] } };
    expect(pagePreloadFiles(duplicate, PAGE)).toEqual({
      modules: ["assets/Explore-a.js", "assets/shared.js"],
      styles: ["assets/Explore-a.css", "assets/shared.css"],
    });
  });

  it("requires the requested page to exist as its own lazy entry", () => {
    expect(() => pagePreloadFiles(manifest, "src/pages/Missing.tsx")).toThrow("not in the Vite manifest");
    for (const page of [
      { file: "assets/page.js" },
      { file: "assets/page.js", isDynamicEntry: false },
      { file: "assets/page.js", isDynamicEntry: true, isEntry: true },
      { file: "assets/page.js", isDynamicEntry: true, src: "src/pages/Wrong.tsx" },
    ]) {
      expect(() => pagePreloadFiles({ ...manifest, [PAGE]: page }, PAGE)).toThrow("not a matching lazy page chunk");
    }
  });

  it.each(["_missing.js", "constructor"])("refuses missing static imports (%s)", imported => {
    expect(() => pagePreloadFiles({ ...manifest, [PAGE]: { ...manifest[PAGE], imports: [imported] } }, PAGE)).toThrow(`${imported}, which is not in the Vite manifest`);
  });

  it("resolves a facade dynamic entry emitted under its chunk key with an emitted name and no src", () => {
    const withFacade: ViteManifest = {
      ...manifest,
      "_JobExplorer-facade.js": {
        file: "assets/JobExplorer-facade.js", name: "JobExplorer", isDynamicEntry: true,
        imports: ["index.html", "_GoalField.js"], css: ["assets/jobs-facade.css"],
      },
    };
    expect(pagePreloadFiles(withFacade, "src/pages/JobExplorer.tsx")).toEqual({
      modules: ["assets/JobExplorer-facade.js", "assets/GoalField-b.js", "assets/check-d.js"],
      styles: ["assets/jobs-facade.css", "assets/field.css"],
    });
    const ambiguous: ViteManifest = {
      ...manifest,
      "_JobExplorer-a.js": { file: "assets/JobExplorer-a.js", name: "JobExplorer", isDynamicEntry: true },
      "_JobExplorer-b.js": { file: "assets/JobExplorer-b.js", name: "JobExplorer", isDynamicEntry: true },
    };
    expect(() => pagePreloadFiles(ambiguous, "src/pages/JobExplorer.tsx")).toThrow("more than one matching lazy page chunk");
  });

  it.each(["assets/wrong.css", "assets/font.woff2", "assets/image.png", "https://other.example/x.js", "assets/../outside.js", 'assets/x.js" onload="bad'])("refuses non-module or unsafe static imports (%s)", file => {
    expect(() => pagePreloadFiles({ ...manifest, "_check.js": { file } }, PAGE)).toThrow();
  });

  it("refuses a non-JavaScript page entry", () => {
    expect(() => pagePreloadFiles({ ...manifest, [PAGE]: { ...manifest[PAGE], file: "assets/page.css" } }, PAGE)).toThrow();
  });

  it.each(["assets/wrong.js", "https://other.example/x.css", "assets/../outside.css", 'assets/x.css" onload="bad'])("refuses unsafe or mistyped stylesheets (%s)", css => {
    expect(() => pagePreloadFiles({ ...manifest, "_check.js": { ...manifest["_check.js"], css: [css] } }, PAGE)).toThrow();
  });
});

describe("parseViteManifest", () => {
  it("accepts Vite's script, stylesheet, font and image records without preloading non-page assets", () => {
    expect(parseViteManifest(JSON.stringify(manifest))).toEqual(manifest);
    const files = pagePreloadFiles(parseViteManifest(JSON.stringify(manifest)), PAGE);
    expect([...files.modules, ...files.styles].join(" ")).not.toMatch(/Later|later|font|image|index-main/);
    expect(() => parseViteManifest("{")).toThrow("not valid JSON");
  });

  it.each([
    null,
    [],
    { x: { file: "assets/../outside.js" } },
    { x: { file: "../outside.js" } },
    { x: { file: "https://other.example/x.js" } },
    { x: { imports: [] } },
    { x: { file: "assets/x.js", imports: "entry" } },
    { x: { file: "assets/x.js", imports: [null] } },
    { x: { file: "assets/x.js", css: "assets/x.css" } },
    { x: { file: "assets/x.js", css: ["assets/wrong.js"] } },
    { x: { file: "assets/x.js", css: ["assets/../outside.css"] } },
  ])("rejects malformed or unsafe manifest records (%#)", input => {
    expect(() => parseViteManifest(JSON.stringify(input))).toThrow("does not match its schema");
  });
});

describe("the preload links in a page's head", () => {
  const shell = '<html><head><script type="module" crossorigin src="/assets/index-main.js"></script><link rel="modulepreload" crossorigin href="/assets/vendor-shared.js"><link rel="stylesheet" crossorigin href="/assets/index-main.css"></head><body></body></html>';

  it("reads the files the shell already loads", () => {
    expect([...shellAssetFiles(shell)].sort()).toEqual(["assets/index-main.css", "assets/index-main.js", "assets/vendor-shared.js"]);
  });

  it("appends the static page graph after the shell's own assets and remains idempotent", () => {
    const files = pagePreloadFiles(manifest, PAGE, shellAssetFiles(shell));
    const html = withPagePreloads(shell, files);
    expect(html).toContain('<link rel="modulepreload" crossorigin href="/assets/Explore-a.js" />');
    expect(html).toContain('<link rel="stylesheet" href="/assets/composer.css" /></head>');
    expect(html.indexOf("index-main.css")).toBeLessThan(html.indexOf("Explore-a.js"));
    expect(html).not.toMatch(/Later|later|font|image/);
    expect(withPagePreloads(html, files)).toBe(html);
  });

  it("deduplicates repeated files and shell assets at the HTML boundary", () => {
    const html = withPagePreloads(shell, { modules: ["assets/vendor-shared.js", "assets/page.js", "assets/page.js"], styles: ["assets/index-main.css", "assets/page.css", "assets/page.css"] });
    for (const file of ["vendor-shared.js", "page.js", "index-main.css", "page.css"]) expect(html.split(file)).toHaveLength(2);
  });

  it("changes nothing without added hints and refuses HTML with no head", () => {
    expect(withPagePreloads(shell, { modules: [], styles: [] })).toBe(shell);
    expect(() => withPagePreloads("<body></body>", { modules: ["assets/x.js"], styles: [] })).toThrow("no </head>");
  });

  it("rejects unsafe filenames even when supplied directly to the HTML helper", () => {
    expect(() => withPagePreloads(shell, { modules: ['assets/x.js" onload="bad'], styles: [] })).toThrow();
    expect(() => withPagePreloads(shell, { modules: [], styles: ["https://other.example/x.css"] })).toThrow();
  });
});

describe("ROUTE_PAGE_MODULES", () => {
  const app = readFileSync(path.resolve(import.meta.dirname, "../client/src/App.tsx"), "utf8");

  it("names only Explore and matches its public route and lazy page import", () => {
    expect(Object.keys(ROUTE_PAGE_MODULES)).toEqual(["/explore"]);
    for (const [route, module] of Object.entries(ROUTE_PAGE_MODULES)) {
      expect(publicRoute(route), route).toBeTruthy();
      const page = path.basename(module, ".tsx");
      expect(app).toMatch(new RegExp(`const ${page} = lazy\\(\\(\\) => import\\("\\./pages/${page}"\\)\\)`));
      expect(app).toMatch(new RegExp(`<Route path="${route}" component=\\{${page}\\} />`));
    }
  });

  it("gives /jobs both of its lazy levels in load order, matching the router and each page's own lazy import", () => {
    const jobExplorer = readFileSync(path.resolve(import.meta.dirname, "../client/src/pages/JobExplorer.tsx"), "utf8");
    expect(ROUTE_PAGE_LEVELS).toEqual({
      "/jobs": ["src/pages/JobExplorer.tsx", "src/pages/jobs/JobsResultsPage.tsx"],
    });
    expect(publicRoute("/jobs")).toBeTruthy();
    expect(JOBS_RESULTS_V2).toBe(true);
    expect(app).toMatch(/const JobExplorer = lazy\(\(\) => import\("\.\/pages\/JobExplorer"\)\)/);
    expect(app).toMatch(/<Route path="\/jobs" component=\{JobExplorer\} \/>/);
    expect(jobExplorer).toMatch(/const JobsResultsPage = lazy\(\(\) => import\("\.\/jobs\/JobsResultsPage"\)\)/);
  });
});

// PERF-explore-lcp (#2566, D-521): Explore's Ask drawer and composer machinery load on first interaction,
// so explore.html's first-paint graph keeps only what the first paint needs. Red without the lazy import.
describe("Explore's Ask drawer loads on first interaction (PERF-explore-lcp)", () => {
  const source = (file: string) => readFileSync(path.resolve(import.meta.dirname, "../client/src/pages", file), "utf8");

  it("lazy-loads the drawer and its composer from Explore.tsx instead of preloading them", () => {
    const explore = source("Explore.tsx");
    expect(explore).toMatch(/const ExploreAskDrawer = lazy\(\(\) => import\("\.\/explore\/ExploreAskDrawer"\)\)/);
    expect(explore).not.toMatch(/^import \{ AskDrawer \} from "\.\/explore\/AskDrawer";$/m);
    expect(explore).not.toMatch(/^import \{ useAskComposer \} from "\.\/explore\/useAskComposer";$/m);
    expect(explore).toMatch(/<Suspense fallback=\{null\}>\s*<ExploreAskDrawer/);
    const drawer = source("explore/ExploreAskDrawer.tsx");
    expect(drawer).toContain('import { AskDrawer } from "./AskDrawer"');
    expect(drawer).toContain('import { useAskComposer, type AskComposer } from "./useAskComposer"');
  });

  it("keeps the composer's chunk out of the page preload graph and the page's own modules in it", () => {
    const manifest: ViteManifest = {
      "index.html": { file: "assets/index-main.js", src: "index.html", isEntry: true },
      "src/pages/Explore.tsx": { file: "assets/Explore-a.js", src: "src/pages/Explore.tsx", isDynamicEntry: true, imports: ["index.html", "_directory-shared.js"], dynamicImports: ["src/pages/explore/ExploreAskDrawer.tsx"] },
      "_directory-shared.js": { file: "assets/directory-shared-b.js" },
      "src/pages/explore/ExploreAskDrawer.tsx": { file: "assets/ExploreAskDrawer-c.js", src: "src/pages/explore/ExploreAskDrawer.tsx", isDynamicEntry: true, imports: ["index.html", "_useAskComposer.js", "_AskDrawer.js"] },
      "_useAskComposer.js": { file: "assets/useAskComposer-d.js", imports: ["_AskDrawer.js"] },
      "_AskDrawer.js": { file: "assets/AskDrawer-e.js" },
    };
    const files = pagePreloadFiles(manifest, "src/pages/Explore.tsx", new Set(["assets/index-main.js"]));
    expect(files).toEqual({ modules: ["assets/Explore-a.js", "assets/directory-shared-b.js"], styles: [] });
    expect(withPagePreloads("<head></head>", files)).toBe('<head><link rel="modulepreload" crossorigin href="/assets/Explore-a.js" /><link rel="modulepreload" crossorigin href="/assets/directory-shared-b.js" /></head>');
  });
});

// Refs #2178: /inbox loaded entry -> UnifiedInbox -> GoalInbox one slow-4G round trip after another.
describe("routePreloadFiles for a route with more than one lazy level", () => {
  const levels: ViteManifest = {
    "index.html": { file: "assets/index-main.js", src: "index.html", isEntry: true, imports: ["_vendor-shared.js"], dynamicImports: ["src/pages/Outer.tsx"], css: ["assets/index-main.css"] },
    "_vendor-shared.js": { file: "assets/vendor-shared.js" },
    "src/pages/Outer.tsx": { file: "assets/Outer-a.js", src: "src/pages/Outer.tsx", isDynamicEntry: true, imports: ["index.html"], dynamicImports: ["src/pages/Inner.tsx"] },
    "src/pages/Inner.tsx": { file: "assets/Inner-b.js", src: "src/pages/Inner.tsx", isDynamicEntry: true, imports: ["index.html", "_shared.js", "_vendor-shared.js"], css: ["assets/inner.css"], dynamicImports: ["src/pages/Later.tsx"] },
    "_shared.js": { file: "assets/shared-c.js", css: ["assets/shared.css"] },
    "src/pages/Later.tsx": { file: "assets/Later-d.js", isDynamicEntry: true },
  };
  const shell = new Set(["assets/index-main.js", "assets/vendor-shared.js", "assets/index-main.css"]);

  it("joins every level's static graph in load order, once per asset, without the shell or later dynamic imports", () => {
    expect(routePreloadFiles(levels, ["src/pages/Outer.tsx", "src/pages/Inner.tsx"], shell)).toEqual({
      modules: ["assets/Outer-a.js", "assets/Inner-b.js", "assets/shared-c.js"],
      styles: ["assets/inner.css", "assets/shared.css"],
    });
    expect(routePreloadFiles(levels, ["src/pages/Outer.tsx", "src/pages/Inner.tsx", "src/pages/Inner.tsx"], shell).modules).toHaveLength(3);
  });

  it("refuses an empty route and any level that is not a matching lazy page chunk", () => {
    expect(() => routePreloadFiles(levels, [], shell)).toThrow("names no page module");
    expect(() => routePreloadFiles(levels, ["src/pages/Outer.tsx", "src/pages/Missing.tsx"], shell)).toThrow("not in the Vite manifest");
    expect(() => routePreloadFiles(levels, ["_shared.js"], shell)).toThrow("not a matching lazy page chunk");
  });
  it("allows a page the chunk merge inlined into the entry when allowInlinedPage is set", () => {
    const merged: ViteManifest = { "index.html": { file: "assets/index-main.js", src: "index.html", isEntry: true } };
    expect(() => routePreloadFiles(merged, ["src/pages/ReferrerHome.tsx"], shell)).toThrow("not in the Vite manifest");
    expect(routePreloadFiles(merged, ["src/pages/ReferrerHome.tsx"], shell, { allowInlinedPage: true })).toEqual({ modules: [], styles: [] });
  });

});

describe("TOKEN_ROUTE_SHELLS", () => {
  const read = (file: string) => readFileSync(path.resolve(import.meta.dirname, "../client", file), "utf8");
  const app = read("src/App.tsx");

  it("names only the three confirmed tokenised routes, each with both lazy levels and its own bare shell", () => {
    expect(TOKEN_ROUTE_SHELLS).toEqual({
      fast: { file: "token-fast.html", modules: ["src/pages/FastTrackLink.tsx", "src/pages/goal/links/GoalPrivateLinkLanding.tsx"] },
      refer: { file: "token-refer.html", modules: ["src/pages/VanityFastTrackLink.tsx", "src/pages/goal/links/GoalPrivateLinkLanding.tsx"] },
      "share-card": { file: "token-share-card.html", modules: ["src/pages/ShareCard.tsx", "src/pages/goal/links/GoalShareCard.tsx"] },
    });
  });

  it("matches the router and each page's own lazy import, so a rename fails here instead of preloading the wrong file", () => {
    expect(app).toMatch(/const FastTrackLink = lazy\(\(\) => import\("\.\/pages\/FastTrackLink"\)\)/);
    expect(read("src/pages/FastTrackLink.tsx")).toMatch(/lazy\(\(\) => import\("\.\/goal\/links\/GoalPrivateLinkLanding"\)\.then/);
    expect(app).toMatch(/const VanityFastTrackLink = lazy\(\(\) => import\("\.\/pages\/VanityFastTrackLink"\)\)/);
    expect(read("src/pages/VanityFastTrackLink.tsx")).toMatch(/lazy\(\(\) => import\("\.\/goal\/links\/GoalPrivateLinkLanding"\)\.then/);
    expect(app).toMatch(/const ShareCard = lazy\(\(\) => import\("\.\/pages\/ShareCard"\)\)/);
    expect(read("src/pages/ShareCard.tsx")).toMatch(/lazy\(\(\) => import\("\.\/goal\/links\/GoalShareCard"\)\)/);
  });
});

describe("ROUTE_SHELL_MODULES", () => {
  const read = (file: string) => readFileSync(path.resolve(import.meta.dirname, "../client", file), "utf8");
  const app = read("src/App.tsx");

  it("names /inbox with both of its lazy levels, /referrer-home, /sign-in, /requests, /queue and the reproduced employer routes, none of them an indexable public route", () => {
    expect(ROUTE_SHELL_MODULES).toEqual({
      "/inbox": ["src/components/AppShell.tsx", "src/pages/UnifiedInbox.tsx", "src/pages/goal/inbox/GoalInbox.tsx"],
      "/referrer-home": ["src/components/AppShell.tsx", "src/pages/ReferrerHome.tsx"],
      "/sign-in": ["src/pages/SignIn.tsx"],
      "/requests": ["src/pages/MyRequests.tsx"],
      "/queue": ["src/pages/MyCompanyInbox.tsx"],
      "/referrer/impact": ["src/pages/ReferrerImpact.tsx", "src/pages/goal/referrer/GoalReferrerImpact.tsx"],
      "/employer/talent": ["src/pages/TalentDiscovery.tsx", "src/pages/goal/employer-talent/GoalEmployerTalent.tsx"],
      "/employer/billing": ["src/pages/EmployerBilling.tsx", "src/pages/goal/employer-billing/GoalEmployerBilling.tsx"],
      "/post-opportunity": ["src/pages/PostOpportunity.tsx", "src/pages/goal/post-opportunity/GoalPostOpportunity.tsx"],
    });
    // QUALITY-public-agent-read: /sign-in has an entry-side route entry now, but it is never listed
    // in the indexable PUBLIC_ROUTES (nor in the sitemap), so a shell route still has no snapshot to collide with.
    const indexable = PUBLIC_ROUTES.map(route => route.route);
    for (const route of Object.keys(ROUTE_SHELL_MODULES)) expect(indexable, route).not.toContain(route);
  });

  it("preloads the whole static graph for every shell route (PERF-phone-budget-2500-next: skipped chunks were discovered only after the entry ran)", () => {
    expect(ROUTE_SHELL_SKIP_SHARED_CHUNKS).toEqual({});
    for (const route of Object.keys(ROUTE_SHELL_SKIP_SHARED_CHUNKS)) expect(ROUTE_SHELL_MODULES[route], route).toBeDefined();
  });

  it("matches the router and each page's own lazy import, so a rename fails here instead of preloading the wrong file", () => {
    expect(app).toMatch(/const UnifiedInbox = lazy\(\(\) => Promise\.all\(\[import\("\.\/components\/AppShell"\), import\("\.\/pages\/UnifiedInbox"\)\]\)/);
    expect(app).toMatch(/<Route path="\/inbox" component=\{UnifiedInbox\} \/>/);
    // PERF-phone-budget-2500-next: UnifiedInbox imports GoalInbox statically behind its Suspense fallback so
    // /inbox has one page chunk and one lazy boundary instead of two.
    expect(read("src/pages/UnifiedInbox.tsx")).toMatch(/import GoalInbox from "\.\/goal\/inbox\/GoalInbox"/);
    expect(app).toMatch(/const ReferrerHome = lazy\(\(\) => Promise\.all\(\[import\("\.\/components\/AppShell"\), import\("\.\/pages\/ReferrerHome"\)\]\)/);
    expect(app).toMatch(/<Route path="\/referrer-home" component=\{ReferrerHome\} \/>/);
    expect(app).toMatch(/const SignIn = lazy\(\(\) => import\("\.\/pages\/SignIn"\)\)/);
    expect(app).toMatch(/<Route path="\/sign-in" component=\{SignIn\} \/>/);
    expect(app).toMatch(/const MyRequests = lazy\(\(\) => import\("\.\/pages\/MyRequests"\)\)/);
    expect(app).toMatch(/<Route path="\/requests" component=\{MyRequests\} \/>/);
    expect(app).toMatch(/const MyCompanyInbox = lazy\(\(\) => import\("\.\/pages\/MyCompanyInbox"\)\)/);
    expect(app).toMatch(/<Route path="\/queue" component=\{MyCompanyInbox\} \/>/);
    expect(app).toMatch(/const ReferrerImpact = lazy\(\(\) => import\("\.\/pages\/ReferrerImpact"\)\)/);
    expect(app).toMatch(/<Route path="\/referrer\/impact">\s*<AppShell><ReferrerImpact \/><\/AppShell>/);
    expect(read("src/pages/ReferrerImpact.tsx")).toMatch(/const GoalReferrerImpact = lazy\(\(\) => import\("\.\/goal\/referrer\/GoalReferrerImpact"\)\)/);
    expect(app).toMatch(/const TalentDiscovery = lazy\(\(\) => import\("\.\/pages\/TalentDiscovery"\)\)/);
    expect(app).toMatch(/<Route path="\/employer\/talent" component=\{TalentDiscovery\} \/>/);
    expect(read("src/pages/TalentDiscovery.tsx")).toMatch(/const GoalEmployerTalent = lazy\(\(\) => import\("\.\/goal\/employer-talent\/GoalEmployerTalent"\)\)/);
    expect(app).toMatch(/const EmployerBilling = lazy\(\(\) => import\("\.\/pages\/EmployerBilling"\)\)/);
    expect(app).toMatch(/<Route path="\/employer\/billing" component=\{EmployerBilling\} \/>/);
    expect(read("src/pages/EmployerBilling.tsx")).toMatch(/const GoalEmployerBilling = lazy\(\(\) => import\("\.\/goal\/employer-billing\/GoalEmployerBilling"\)\)/);
    expect(app).toMatch(/const PostOpportunity = lazy\(\(\) => import\("\.\/pages\/PostOpportunity"\)\)/);
    expect(app).toMatch(/<Route path="\/post-opportunity" component=\{PostOpportunity\} \/>/);
    expect(read("src/pages/PostOpportunity.tsx")).toMatch(/const GoalPostOpportunity = lazy\(\(\) => import\("\.\/goal\/post-opportunity\/GoalPostOpportunity"\)\)/);
  });
});

describe("withoutLandingFontPreloads (Refs #2344)", () => {
  const template = readFileSync(path.resolve(import.meta.dirname, "../client/index.html"), "utf8");

  // PERF-landing-perf: Chrome holds the first paint (up to about 100 ms) while a font preload declared in <head> is
  // loading, and in that window the 240 KB app bundle arrived and ran first, so Lighthouse charged the whole bundle
  // to the landing's first paint. Declared first thing in <body> they are found and fetched just as early, but no
  // longer hold the hero's paint; its metric-matched fallback face covers the short swap.
  it("declares the landing headline font preloads first in <body>, never in <head> (PERF-landing-perf)", () => {
    const head = template.slice(0, template.indexOf("</head>"));
    const body = template.slice(template.indexOf("<body>") + "<body>".length);
    expect(head).not.toContain("/brand/landing/fonts/");
    const leading = [...body.matchAll(/<[a-z][^>]*>/gi)].slice(0, 2).map(match => match[0]);
    expect(leading).toEqual([
      '<link rel="preload" as="font" href="/brand/landing/fonts/sw-instrument-sans-500.woff2" type="font/woff2" crossorigin />',
      '<link rel="preload" as="font" href="/brand/landing/fonts/sw-instrument-sans-400.woff2" type="font/woff2" crossorigin />',
    ]);
  });

  it("drops exactly the landing headline font preloads from the real template and nothing else", () => {
    const html = withoutLandingFontPreloads(template);
    expect(template).toContain('href="/brand/landing/fonts/sw-instrument-sans-500.woff2"');
    expect(html).not.toContain("/brand/landing/fonts/");
    const tags = (value: string) => [...value.matchAll(/<(?:link|meta|script)\b[^>]*>/gi)].map(match => match[0]);
    expect(tags(template).filter(tag => !tag.includes("/brand/landing/fonts/"))).toEqual(tags(html));
    expect(html.replace(/\s+/g, "")).toBe(template.replace(/[ \t]*<link\b[^>]*\/brand\/landing\/fonts\/[^>]*>/g, "").replace(/\s+/g, ""));
  });

  it("matches either attribute order and leaves other preloads and a shell without them unchanged", () => {
    const shell = '<head><link rel="preload" href="/brand/landing/fonts/a.woff2" as="font" crossorigin><link rel="preload" as="image" href="/brand/landing/hero.png"><link rel="preload" as="font" href="/assets/other.woff2" crossorigin /></head>';
    expect(withoutLandingFontPreloads(shell)).toBe('<head><link rel="preload" as="image" href="/brand/landing/hero.png"><link rel="preload" as="font" href="/assets/other.woff2" crossorigin /></head>');
    expect(withoutLandingFontPreloads("<head><title>x</title></head>")).toBe("<head><title>x</title></head>");
  });
});

// PERF-prerender-remount-lcp: the goal public pages reveal once Instrument Sans is ready, so their HEAD
// starts the body (400) and heading (600) latin woff2 files with the page instead of leaving them behind the
// render-blocking CSS; the other weights load on demand (PERF-phone-budget-2500-next).
describe("brand font preloads (PERF-prerender-remount-lcp)", () => {
  const brandManifest: ViteManifest = {
    "index.html": {
      file: "assets/index-main.js", src: "index.html", isEntry: true, css: ["assets/index-main.css"],
      assets: [
        "assets/instrument-sans-latin-700-normal-seven.woff2",
        "assets/instrument-sans-latin-400-normal-four.woff2",
        "assets/instrument-sans-latin-500-normal-five.woff2",
        "assets/instrument-sans-latin-600-normal-six.woff2",
        "assets/instrument-sans-latin-400-normal-four.woff",
        "assets/instrument-sans-latin-ext-400-normal-ext.woff2",
        "assets/ibm-plex-mono-latin-400-normal-mono.woff2",
      ],
    },
  };
  const preload = (file: string, weight: number) => `<link rel="preload" as="font" type="font/woff2" crossorigin href="/assets/instrument-sans-latin-${weight}-normal-${file}.woff2" />`;

  it("adds the 400 and 600 Instrument Sans latin woff2 files in weight order before </head>", () => {
    const html = withBrandFontPreloads("<html><head><title>x</title></head><body></body></html>", brandManifest);
    expect(html).toBe(`<html><head><title>x</title>${preload("four", 400)}${preload("six", 600)}</head><body></body></html>`);
    expect(brandFontPreloadLinks(brandManifest, "")).toBe(`${preload("four", 400)}${preload("six", 600)}`);
  });

  it("leaves a page unchanged when the manifest or assets are missing, or the files are already linked", () => {
    const plain = "<head></head>";
    expect(withBrandFontPreloads(plain, null)).toBe(plain);
    expect(withBrandFontPreloads(plain, { "index.html": { file: "assets/index.js", isEntry: true } })).toBe(plain);
    const once = withBrandFontPreloads(plain, brandManifest);
    expect(withBrandFontPreloads(once, brandManifest)).toBe(once);
  });
});

// BUG-5926: /inbox's static HTML is served to every visitor, so its fetch preload links must not start the
// referrer-only employee inbox lists — the referrer session gate answers 403 for a signed-in seeker (401 signed
// out). One ungated verdict-and-lists call carries the access verdict and, only for a verified referrer whose
// session passed the gate, both lists.
describe("route data preloads keep role-gated reads off /inbox's static HTML (BUG-5926)", () => {
  it("preloads the one verdict-and-lists call instead of the employee inbox endpoints a seeker would answer 403", () => {
    const links = routeDataPreloadLinks("/inbox");
    expect(links).not.toContain("/api/company-referrals/inbox");
    expect(links).toContain('href="/api/company-referrals/mine"');
    expect(links).toContain('href="/api/company-referrals/access?inbox=1"');
  });

  it("keeps /queue's referrer preloads, since /queue is a referrer surface", () => {
    expect(routeDataPreloadLinks("/queue")).toContain("/api/company-referrals/inbox?scope=new");
  });
});
