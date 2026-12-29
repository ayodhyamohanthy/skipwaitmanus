// @vitest-environment node
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BOOT_TIMING_SCRIPT, main, protectEmailAddresses, withOrganizationContactPoint } from "./prerender-public-pages";
import { ROUTE_SHELL_MODULES, TOKEN_ROUTE_SHELLS } from "./routePreload";
import { BUSINESS } from "../client/src/lib/business";
import { breadcrumbsFor, ENTRY_ROUTES, PUBLIC_ROUTES } from "../shared/publicRoutes";
import { HI_TWINS } from "../shared/hreflang";
import { GUIDES } from "../client/src/content/guides";
import { HI_GUIDES } from "../client/src/content/guidesHi";
import { ES_GUIDES } from "../client/src/content/guidesEs";
import { PT_BR_GUIDES } from "../client/src/content/guidesPtBr";
import { HOME_FAQ } from "../client/src/pages/goal/home/LandingFaq";
import { GLOBAL_LANDING, GOAL_LANDING_H1 } from "../shared/landingContent";
import { EMPLOYER_RULES_POINTS } from "../shared/employerRulesCopy";
import { REFER_DOOR, REFER_DOOR_ANSWER_ORDER } from "../shared/referDoorContent";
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
  '<script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"Organization","@id":"https://skipwait.me/#organization","name":"skipwait.me"},{"@type":"WebSite","@id":"https://skipwait.me/#website","name":"skipwait.me"}]}</script>',
  // PERF-hero-static-island: the hero island container the prerender fills, outside #root.
  "</head><body><div id=\"sw-hero-island\" data-sw-island=\"hero\" data-sw-island-canonical=\"/\"></div><div id=\"root\"></div></body></html>",
].join("");

/** Refs #2344: index.html preloads the landing's headline font; the company shell leaves it out. */
const LANDING_FONT_PRELOAD = '<link rel="preload" as="font" href="/brand/landing/fonts/sw-instrument-sans-500.woff2" type="font/woff2" crossorigin />';

/** The one non-route file the step writes: the pristine shell (D-443). */
const APP_SHELL_FILE = "app-shell.html";
/** Refs #3528: the /jobs Pages Function's shell, carrying the /jobs lazy page graph. */
const JOBS_SHELL_FILE = "jobs-shell.html";

/** Cloudflare Pages serves `/` from index.html and `/about` from about.html. */
const fileFor = (routePath: string): string => (routePath === "/" ? "index.html" : `${routePath.slice(1)}.html`);

/** Refs #2178, #2664: the routes Pages serves from their own bare shell instead of the landing's index.html. */
const ROUTE_SHELL_FILES = Object.keys(ROUTE_SHELL_MODULES).map(fileFor);
const TOKEN_SHELL_FILES = Object.values(TOKEN_ROUTE_SHELLS).map(spec => spec.file);
const isShellFile = (name: string): boolean => name === APP_SHELL_FILE || name === JOBS_SHELL_FILE || ROUTE_SHELL_FILES.includes(name) || TOKEN_SHELL_FILES.includes(name);

/** The lazy page chunks of /inbox (two levels), /referrer-home, /sign-in and /requests, for manifest fixtures. */
const ROUTE_SHELL_MANIFEST = {
  "src/components/AppShell.tsx": {
    file: "assets/AppShell-123.js", src: "src/components/AppShell.tsx", isDynamicEntry: true,
    imports: ["index.html", "_appshell-data.js"],
  },
  "_appshell-data.js": { file: "assets/appshell-data-123.js" },
  "src/pages/UnifiedInbox.tsx": {
    file: "assets/UnifiedInbox-123.js", src: "src/pages/UnifiedInbox.tsx", isDynamicEntry: true,
    imports: ["index.html"], dynamicImports: ["src/pages/goal/inbox/GoalInbox.tsx"],
  },
  "src/pages/goal/inbox/GoalInbox.tsx": {
    file: "assets/GoalInbox-123.js", src: "src/pages/goal/inbox/GoalInbox.tsx", isDynamicEntry: true,
    imports: ["index.html", "_inbox-data.js"], css: ["assets/inbox-123.css"], dynamicImports: ["src/pages/Admin.tsx"],
  },
  "_inbox-data.js": { file: "assets/inbox-data-123.js" },
  "src/pages/ReferrerHome.tsx": {
    file: "assets/ReferrerHome-123.js", src: "src/pages/ReferrerHome.tsx", isDynamicEntry: true,
    imports: ["index.html", "_inbox-data.js", "_referrer-home-data.js"],
  },
  "_referrer-home-data.js": { file: "assets/referrer-home-data-123.js" },
  "src/pages/SignIn.tsx": {
    file: "assets/SignIn-123.js", src: "src/pages/SignIn.tsx", isDynamicEntry: true,
    imports: ["index.html", "_signin-data.js"], css: ["assets/signin-123.css"],
  },
  "_signin-data.js": { file: "assets/signin-data-123.js" },
  "src/pages/MyRequests.tsx": {
    file: "assets/MyRequests-123.js", src: "src/pages/MyRequests.tsx", isDynamicEntry: true,
    imports: ["index.html", "_requests-data.js", "_seo-123.js", "_schemas-123.js"], css: ["assets/requests-123.css"],
    dynamicImports: ["src/pages/Conversation.tsx"],
  },
  "_requests-data.js": { file: "assets/requests-data-123.js" },
  // PERF-requests-usable-live: these two shared chunks are left out of the /requests shell preloads.
  "_seo-123.js": { file: "assets/seo-123.js" },
  "_schemas-123.js": { file: "assets/schemas-123.js" },
  // PERF-phone-budget-2500-next: /queue's own shell starts MyCompanyInbox with the HTML.
  "src/pages/MyCompanyInbox.tsx": {
    file: "assets/MyCompanyInbox-123.js", src: "src/pages/MyCompanyInbox.tsx", isDynamicEntry: true,
    imports: ["index.html", "_queue-data.js", "_seo-123.js", "_schemas-123.js"], css: ["assets/queue-123.css"],
    dynamicImports: ["src/pages/Conversation.tsx"],
  },
  "_queue-data.js": { file: "assets/queue-data-123.js" },
  "src/pages/ReferrerImpact.tsx": {
    file: "assets/ReferrerImpact-123.js", src: "src/pages/ReferrerImpact.tsx", isDynamicEntry: true,
    imports: ["index.html"], dynamicImports: ["src/pages/goal/referrer/GoalReferrerImpact.tsx"],
  },
  "src/pages/goal/referrer/GoalReferrerImpact.tsx": {
    file: "assets/GoalReferrerImpact-123.js", src: "src/pages/goal/referrer/GoalReferrerImpact.tsx", isDynamicEntry: true,
    imports: ["index.html", "_impact-data.js"], css: ["assets/referrer-impact-123.css"],
    dynamicImports: ["src/pages/Admin.tsx"],
  },
  "_impact-data.js": { file: "assets/impact-data-123.js" },
  // PERF-employer-routes-lcp: the three reproduced signed-in employer routes (two lazy levels each).
  "src/pages/TalentDiscovery.tsx": {
    file: "assets/TalentDiscovery-123.js", src: "src/pages/TalentDiscovery.tsx", isDynamicEntry: true,
    imports: ["index.html"], dynamicImports: ["src/pages/goal/employer-talent/GoalEmployerTalent.tsx"],
  },
  "src/pages/goal/employer-talent/GoalEmployerTalent.tsx": {
    file: "assets/GoalEmployerTalent-123.js", src: "src/pages/goal/employer-talent/GoalEmployerTalent.tsx", isDynamicEntry: true,
    imports: ["index.html", "_employer-talent-data.js"], css: ["assets/employer-talent-123.css"],
    dynamicImports: ["src/pages/Admin.tsx"],
  },
  "_employer-talent-data.js": { file: "assets/employer-talent-data-123.js" },
  "src/pages/EmployerBilling.tsx": {
    file: "assets/EmployerBilling-123.js", src: "src/pages/EmployerBilling.tsx", isDynamicEntry: true,
    imports: ["index.html"], dynamicImports: ["src/pages/goal/employer-billing/GoalEmployerBilling.tsx"],
  },
  "src/pages/goal/employer-billing/GoalEmployerBilling.tsx": {
    file: "assets/GoalEmployerBilling-123.js", src: "src/pages/goal/employer-billing/GoalEmployerBilling.tsx", isDynamicEntry: true,
    imports: ["index.html", "_employer-billing-data.js"], css: ["assets/employer-billing-123.css"],
    dynamicImports: ["src/pages/Admin.tsx"],
  },
  "_employer-billing-data.js": { file: "assets/employer-billing-data-123.js" },
  "src/pages/PostOpportunity.tsx": {
    file: "assets/PostOpportunity-123.js", src: "src/pages/PostOpportunity.tsx", isDynamicEntry: true,
    imports: ["index.html"], dynamicImports: ["src/pages/goal/post-opportunity/GoalPostOpportunity.tsx"],
  },
  "src/pages/goal/post-opportunity/GoalPostOpportunity.tsx": {
    file: "assets/GoalPostOpportunity-123.js", src: "src/pages/goal/post-opportunity/GoalPostOpportunity.tsx", isDynamicEntry: true,
    imports: ["index.html", "_post-opportunity-data.js"], css: ["assets/post-opportunity-123.css"],
    dynamicImports: ["src/pages/Admin.tsx"],
  },
  "_post-opportunity-data.js": { file: "assets/post-opportunity-data-123.js" },
  // PERF-tokenised-entry: three parameterised entry routes served by their own preloaded shell.
  "src/pages/FastTrackLink.tsx": {
    file: "assets/FastTrackLink-123.js", src: "src/pages/FastTrackLink.tsx", isDynamicEntry: true,
    imports: ["index.html"], dynamicImports: ["src/pages/goal/links/GoalPrivateLinkLanding.tsx"],
  },
  "src/pages/goal/links/GoalPrivateLinkLanding.tsx": {
    file: "assets/GoalPrivateLinkLanding-123.js", src: "src/pages/goal/links/GoalPrivateLinkLanding.tsx", isDynamicEntry: true,
    imports: ["index.html", "_private-link-data.js"], css: ["assets/private-link-123.css"],
  },
  "_private-link-data.js": { file: "assets/private-link-data-123.js" },
  "src/pages/VanityFastTrackLink.tsx": {
    file: "assets/VanityFastTrackLink-123.js", src: "src/pages/VanityFastTrackLink.tsx", isDynamicEntry: true,
    imports: ["index.html"], dynamicImports: ["src/pages/goal/links/GoalPrivateLinkLanding.tsx"],
  },
  "src/pages/ShareCard.tsx": {
    file: "assets/ShareCard-123.js", src: "src/pages/ShareCard.tsx", isDynamicEntry: true,
    imports: ["index.html"], dynamicImports: ["src/pages/goal/links/GoalShareCard.tsx"],
  },
  "src/pages/goal/links/GoalShareCard.tsx": {
    file: "assets/GoalShareCard-123.js", src: "src/pages/goal/links/GoalShareCard.tsx", isDynamicEntry: true,
    imports: ["index.html"], css: ["assets/share-card-123.css"],
  },
};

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
    // PERF-hero-static-island: the h1 now ships inside the island, which is outside #root and outside the
    // sw-boot visibility gate, so it paints before React mounts. The snapshot below it is still there.
    const island = /<div id="sw-hero-island"[^>]*>([\s\S]*?)<\/div>\s*<script/.exec(home)?.[1] ?? "";
    expect(island).toMatch(/<h1[ >]/);
    expect(home).toContain('data-skipwait-snapshot="landing"');
  });

  it("writes one <route>.html per public route and nothing extra", () => {
    // AGENT-READ-company-pages (D-443): app-shell.html is the one deliberate extra, the untouched shell the
    // company-page function fills; it is not a route and is checked on its own below.
    // QUALITY-newer-routes-identity (D-1054): entry routes can be nested (/company/claim, /referrer/...),
    // so every html file under dist counts, not only the top level and the locale folders.
    const htmlFilesUnder = (dir: string, prefix = ""): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap(entry =>
        entry.isDirectory()
          ? htmlFilesUnder(path.join(dir, entry.name), `${prefix}${entry.name}/`)
          : entry.name.endsWith(".html") ? [`${prefix}${entry.name}`] : [],
      );
    const written = htmlFilesUnder(dist).filter(name => !isShellFile(name)).sort();
    // QUALITY-public-agent-read: the private entry pages also get their own HTML; /sign-in.html
    // is the one of them that is already a shell file (its bare shell is replaced by its entry page).
    expect(written).toEqual([...PUBLIC_ROUTES, ...ENTRY_ROUTES].map(route => fileFor(route.route)).filter(file => !isShellFile(file)).sort());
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

  it("keeps the untouched shell as app-shell.html for functions/explore/[slug].ts (D-443)", () => {
    expect(readFileSync(path.join(dist, APP_SHELL_FILE), "utf8")).toBe(SHELL);
  });

  // Refs #2178, #2664: with no file of their own, Pages served these routes the landing's index.html.
  it("writes a bare shell for each shell route, with no landing snapshot and no public route of the same name", () => {
    expect(ROUTE_SHELL_FILES).toEqual(["inbox.html", "referrer-home.html", "sign-in.html", "requests.html", "queue.html", "referrer/impact.html", "employer/talent.html", "employer/billing.html", "post-opportunity.html"]);
    const entryFiles = new Set(ENTRY_ROUTES.map(route => fileFor(route.route)));
    for (const file of ROUTE_SHELL_FILES) {
      const html = readFileSync(path.join(dist, file), "utf8");
      expect(html, file).not.toContain('data-skipwait-snapshot="landing"');
      if (entryFiles.has(file)) {
        // QUALITY-public-agent-read and QUALITY-signed-in-routes-identity (D-1082): an entry route replaces
        // its bare shell with its own noindex page, while it stays out of the indexable public routes.
        expect(html, file).toContain('data-skipwait-snapshot=');
        expect(html, file).toContain('<meta name="robots" content="noindex, follow" />');
        expect(html, file).toContain(`<link rel="canonical" href="https://skipwait.me/${file.replace(/\.html$/, "")}" />`);
      } else {
        expect(html, file).toBe(SHELL);
      }
    }
    for (const file of ROUTE_SHELL_FILES) {
      expect(PUBLIC_ROUTES.map(route => fileFor(route.route)), file).not.toContain(file);
    }
    // QUALITY-public-agent-read: /sign-in.html replaces its bare shell with its own entry page,
    // noindex and with no landing snapshot, while /sign-in is still not an indexable public route.
    const signIn = readFileSync(path.join(dist, "sign-in.html"), "utf8");
    expect(signIn).not.toContain('data-skipwait-snapshot="landing"');
    expect(signIn).toContain('data-skipwait-snapshot="sign-in"');
    expect(signIn).toContain("<title>Sign in — skipwait.me</title>");
    expect(signIn).toContain('<meta name="robots" content="noindex, follow" />');
    expect(signIn).toContain('<link rel="canonical" href="https://skipwait.me/sign-in" />');
    // QUALITY-referrer-routes-identity (D-PENDING): /referrer-home.html replaces its bare shell with its own entry page.
    const referrerHome = readFileSync(path.join(dist, "referrer-home.html"), "utf8");
    expect(referrerHome).not.toContain('data-skipwait-snapshot="landing"');
    expect(referrerHome).toContain('data-skipwait-snapshot="referrer-home"');
    expect(referrerHome).toContain("<title>Referrer home — skipwait.me</title>");
    expect(referrerHome).toContain('<meta name="robots" content="noindex, follow" />');
    expect(referrerHome).toContain('<link rel="canonical" href="https://skipwait.me/referrer-home" />');
    // Refs #5089: the snapshot heading carries the same display classes as the React H1, so the snapshot
    // is the LCP and the later React H1 is not a larger repaint on slow 4G.
    expect(referrerHome).toContain('<h1 class="text-balance text-g-display text-g-ink">Getting referral requests in your DMs? Send them your SkipWait link.</h1>');
  });

  it("leaves the landing's headline font out of app-shell only, even without a build manifest (Refs #2344)", async () => {
    const scratch = mkdtempSync(path.join(tmpdir(), "skipwait-company-fonts-"));
    try {
      writeFileSync(path.join(scratch, "index.html"), SHELL.replace("<title>", `${LANDING_FONT_PRELOAD}<title>`));
      await main(scratch);
      expect(readFileSync(path.join(scratch, APP_SHELL_FILE), "utf8")).toBe(SHELL);
      for (const route of PUBLIC_ROUTES) {
        expect(readFileSync(path.join(scratch, fileFor(route.route)), "utf8"), route.route).toContain(LANDING_FONT_PRELOAD);
      }
    } finally { rmSync(scratch, { recursive: true, force: true }); }
  }, 60_000);

  it("paints the landing hero from inlined rules and loads the stylesheet just before #root (PERF-landing-perf)", async () => {
    const scratch = mkdtempSync(path.join(tmpdir(), "skipwait-landing-css-"));
    try {
      const stylesheet = '<link rel="stylesheet" crossorigin href="/assets/index-123.css">';
      writeFileSync(path.join(scratch, "index.html"), SHELL.replace("</head>", `${stylesheet}</head>`));
      mkdirSync(path.join(scratch, "assets"));
      writeFileSync(path.join(scratch, "assets/index-123.css"), ".sw-landing{color:#0a0a0a}.only-the-app{display:grid}");
      await main(scratch);
      // Mobile Lighthouse counted the head stylesheet as render-blocking (about 0.4 s on the landing); the hero
      // island now paints from its own rules, and #root (with the app) still waits for the whole stylesheet.
      for (const file of ["index.html", "es.html", "pt-br.html"]) {
        const dom = new JSDOM(readFileSync(path.join(scratch, file), "utf8"));
        try {
          const { document } = dom.window;
          expect(document.head.querySelector('link[rel="stylesheet"]')?.outerHTML ?? null, `${file} has no render-blocking stylesheet`).toBeNull();
          const critical = document.head.querySelector('style[data-sw-critical="hero"]')?.textContent ?? "";
          expect(critical, `${file} inlines the hero's rules`).toContain(".sw-landing{color:#0a0a0a}");
          expect(critical, `${file} inlines only the hero's rules`).not.toContain("only-the-app");
          const link = document.getElementById("root")?.previousElementSibling?.previousElementSibling;
          expect(link?.matches('link[rel="stylesheet"]') && link.getAttribute("href"), `${file} loads the stylesheet before #root`).toBe("/assets/index-123.css");
          expect(document.querySelectorAll('link[rel="stylesheet"]').length, `${file} loads the stylesheet once`).toBe(1);
        } finally { dom.window.close(); }
      }
      // Every other page keeps its stylesheet in the head: none of them has a static first screen to paint
      // before the stylesheet. jobs-shell.html has one (PERF-jobs-lighthouse), covered by its own test below.
      for (const file of [APP_SHELL_FILE, "how-it-works.html", ...ROUTE_SHELL_FILES.slice(0, 2)]) {
        const html = readFileSync(path.join(scratch, file), "utf8");
        expect(html.slice(0, html.indexOf("</head>")), file).toContain(stylesheet);
        expect(html, file).not.toContain("data-sw-critical");
      }
    } finally { rmSync(scratch, { recursive: true, force: true }); }
  }, 60_000);

  it("paints the /jobs first screen from inlined rules and moves the stylesheet before #root (PERF-jobs-lighthouse)", async () => {
    const scratch = mkdtempSync(path.join(tmpdir(), "skipwait-jobs-first-screen-"));
    try {
      const stylesheet = '<link rel="stylesheet" crossorigin href="/assets/index-123.css">';
      writeFileSync(path.join(scratch, "index.html"), SHELL.replace("</head>", `${stylesheet}</head>`));
      mkdirSync(path.join(scratch, "assets"));
      writeFileSync(path.join(scratch, "assets/index-123.css"), ".text-g-display{font-size:40px}.only-the-app{display:grid}");
      await main(scratch);
      const dom = new JSDOM(readFileSync(path.join(scratch, JOBS_SHELL_FILE), "utf8"));
      try {
        const { document } = dom.window;
        expect(document.head.querySelector('link[rel="stylesheet"]')).toBeNull();
        const critical = document.head.querySelector('style[data-sw-critical="jobs"]')?.textContent ?? "";
        expect(critical).toContain(".text-g-display{font-size:40px}");
        expect(critical).not.toContain("only-the-app");
        const link = document.getElementById("root")?.previousElementSibling?.previousElementSibling;
        expect(link?.matches('link[rel="stylesheet"]') && link.getAttribute("href")).toBe("/assets/index-123.css");
        expect(document.querySelectorAll('link[rel="stylesheet"]')).toHaveLength(1);
      } finally { dom.window.close(); }
    } finally { rmSync(scratch, { recursive: true, force: true }); }
  }, 60_000);

  it("adds the company static graph only to app-shell, never landing or other public routes", async () => {
    const scratch = mkdtempSync(path.join(tmpdir(), "skipwait-company-preloads-"));
    try {
      writeFileSync(path.join(scratch, "index.html"), SHELL);
      mkdirSync(path.join(scratch, ".vite"));
      writeFileSync(path.join(scratch, ".vite/manifest.json"), JSON.stringify({
        "src/pages/Explore.tsx": { file: "assets/Explore-123.js", src: "src/pages/Explore.tsx", isDynamicEntry: true },
        "src/pages/JobExplorer.tsx": { file: "assets/JobExplorer-123.js", src: "src/pages/JobExplorer.tsx", isDynamicEntry: true },
        "src/pages/jobs/JobsResultsPage.tsx": { file: "assets/JobsResultsPage-123.js", src: "src/pages/jobs/JobsResultsPage.tsx", isDynamicEntry: true },
        "src/pages/ExploreCompany.tsx": { file: "assets/ExploreCompany-123.js", imports: ["shared"], dynamicImports: ["admin"] },
        shared: { file: "assets/shared-123.js" },
        admin: { file: "assets/Admin-123.js" },
        ...ROUTE_SHELL_MANIFEST,
        "index.html": { file: "assets/index-123.js", src: "index.html", isEntry: true },
      }));
      await main(scratch);
      const companyShell = readFileSync(path.join(scratch, APP_SHELL_FILE), "utf8");
      expect(companyShell).toContain('rel="modulepreload" crossorigin href="/assets/ExploreCompany-123.js"');
      expect(companyShell).toContain('rel="modulepreload" crossorigin href="/assets/shared-123.js"');
      expect(companyShell).not.toContain("Admin-123.js");
      // Refs #3528: the /jobs Pages Function's shell starts the /jobs lazy page graph, never the company graph.
      const jobsShell = readFileSync(path.join(scratch, JOBS_SHELL_FILE), "utf8");
      expect(jobsShell).toContain('rel="modulepreload" crossorigin href="/assets/JobExplorer-123.js"');
      expect(jobsShell).toContain('rel="modulepreload" crossorigin href="/assets/JobsResultsPage-123.js"');
      expect(jobsShell).not.toContain("ExploreCompany-123.js");
      expect(jobsShell).not.toContain("/assets/shared-123.js");
      for (const file of [...PUBLIC_ROUTES.map(route => fileFor(route.route)), ...ROUTE_SHELL_FILES]) {
        const html = readFileSync(path.join(scratch, file), "utf8");
        expect(html, file).not.toContain("ExploreCompany-123.js");
        expect(html, file).not.toContain("/assets/shared-123.js");
      }
    } finally { rmSync(scratch, { recursive: true, force: true }); }
  }, 60_000);

  it("starts the Instrument Sans latin files with every prerendered goal page, never the landing (PERF-prerender-remount-lcp)", async () => {
    const scratch = mkdtempSync(path.join(tmpdir(), "skipwait-brand-fonts-"));
    try {
      writeFileSync(path.join(scratch, "index.html"), SHELL);
      mkdirSync(path.join(scratch, ".vite"));
      const font = (weight: number) => `assets/instrument-sans-latin-${weight}-normal-test${weight}.woff2`;
      writeFileSync(path.join(scratch, ".vite/manifest.json"), JSON.stringify({
        "src/pages/Explore.tsx": { file: "assets/Explore-123.js", src: "src/pages/Explore.tsx", isDynamicEntry: true },
        "src/pages/JobExplorer.tsx": { file: "assets/JobExplorer-123.js", src: "src/pages/JobExplorer.tsx", isDynamicEntry: true },
        "src/pages/jobs/JobsResultsPage.tsx": { file: "assets/JobsResultsPage-123.js", src: "src/pages/jobs/JobsResultsPage.tsx", isDynamicEntry: true },
        "src/pages/ExploreCompany.tsx": { file: "assets/ExploreCompany-123.js" },
        ...ROUTE_SHELL_MANIFEST,
        "index.html": {
          file: "assets/index-123.js", src: "index.html", isEntry: true,
          assets: [font(700), font(400), font(500), font(600), "assets/instrument-sans-latin-400-normal-test400.woff", "assets/instrument-sans-latin-ext-400-normal-ext.woff2"],
        },
      }));
      await main(scratch);
      const guide = readFileSync(path.join(scratch, fileFor("/how-to-ask-for-a-referral")), "utf8");
      for (const weight of [400, 600]) {
        expect(guide).toContain(`<link rel="preload" as="font" type="font/woff2" crossorigin href="/${font(weight)}" />`);
      }
      for (const weight of [500, 700]) expect(guide).not.toContain(font(weight));
      expect(guide).not.toContain("test400.woff\"");
      expect(guide).not.toContain("instrument-sans-latin-ext-400-normal-ext.woff2");
      // Refs #4987: the streamed /jobs page serves jobs-shell.html, so it starts the same weights the
      // early-reveal script waits for; without them the font wait ran to its 1.8 s cap on slow 4G.
      const jobsShell = readFileSync(path.join(scratch, JOBS_SHELL_FILE), "utf8");
      for (const weight of [400, 600]) {
        expect(jobsShell).toContain(`<link rel="preload" as="font" type="font/woff2" crossorigin href="/${font(weight)}" />`);
      }
      for (const weight of [500, 700]) expect(jobsShell).not.toContain(font(weight));
      expect(readFileSync(path.join(scratch, "index.html"), "utf8")).not.toContain(font(400));
    } finally { rmSync(scratch, { recursive: true, force: true }); }
  }, 60_000);

  it("preloads Explore's static graph only on explore.html while keeping the company graph in app-shell", async () => {
    const scratch = mkdtempSync(path.join(tmpdir(), "skipwait-explore-preloads-"));
    try {
      const shell = SHELL.replace("<title>", `${LANDING_FONT_PRELOAD}<title>`).replace("</head>", [
        '<script type="module" crossorigin src="/assets/index-123.js"></script>',
        '<link rel="modulepreload" crossorigin href="/assets/shell-shared-123.js" />',
        '<link rel="stylesheet" href="/assets/index-123.css" />',
        "</head>",
      ].join(""));
      writeFileSync(path.join(scratch, "index.html"), shell);
      // PERF-landing-perf: the landing reads the entry stylesheet to inline its hero's rules.
      mkdirSync(path.join(scratch, "assets"));
      writeFileSync(path.join(scratch, "assets/index-123.css"), ".sw-landing{color:#0a0a0a}");
      mkdirSync(path.join(scratch, ".vite"));
      writeFileSync(path.join(scratch, ".vite/manifest.json"), JSON.stringify({
        "index.html": {
          file: "assets/index-123.js", src: "index.html", isEntry: true,
          imports: ["_shell-shared.js"], css: ["assets/index-123.css"],
          dynamicImports: ["src/pages/Explore.tsx", "src/pages/ExploreCompany.tsx", "src/pages/Admin.tsx", "src/pages/JobExplorer.tsx"],
        },
        "src/pages/Explore.tsx": {
          file: "assets/Explore-123.js", src: "src/pages/Explore.tsx", isDynamicEntry: true,
          imports: ["index.html", "_explore-search.js", "_directory-shared.js"], css: ["assets/explore-123.css"],
          dynamicImports: ["src/pages/Admin.tsx", "src/pages/JobExplorer.tsx"],
        },
        "src/pages/ExploreCompany.tsx": {
          file: "assets/ExploreCompany-123.js", src: "src/pages/ExploreCompany.tsx", isDynamicEntry: true,
          imports: ["index.html", "_company-data.js", "_directory-shared.js"], css: ["assets/company-123.css"],
          dynamicImports: ["src/pages/Admin.tsx"],
        },
        "_shell-shared.js": { file: "assets/shell-shared-123.js" },
        "_explore-search.js": {
          file: "assets/explore-search-123.js", imports: ["_directory-shared.js"], css: ["assets/explore-search-123.css"],
        },
        "_company-data.js": { file: "assets/company-data-123.js", imports: ["_directory-shared.js"] },
        "_directory-shared.js": {
          file: "assets/directory-shared-123.js", imports: ["_shell-shared.js"], css: ["assets/directory-shared-123.css"],
        },
        "src/pages/Admin.tsx": {
          file: "assets/Admin-123.js", src: "src/pages/Admin.tsx", isDynamicEntry: true, css: ["assets/admin-123.css"],
        },
        "src/pages/JobExplorer.tsx": {
          file: "assets/JobExplorer-123.js", src: "src/pages/JobExplorer.tsx", isDynamicEntry: true,
          imports: ["index.html"], css: ["assets/jobs-123.css"],
          dynamicImports: ["src/pages/jobs/JobsResultsPage.tsx", "src/pages/Admin.tsx"],
        },
        "src/pages/jobs/JobsResultsPage.tsx": {
          file: "assets/JobsResultsPage-123.js", src: "src/pages/jobs/JobsResultsPage.tsx", isDynamicEntry: true,
          imports: ["index.html", "_jobs-data.js"], css: ["assets/jobs-results-123.css"],
          dynamicImports: ["src/pages/Admin.tsx"],
        },
        "_jobs-data.js": { file: "assets/jobs-data-123.js" },
        ...ROUTE_SHELL_MANIFEST,
      }));
      await main(scratch);
      const expectedGraphs = [
        {
          file: "explore.html",
          modules: ["/assets/Explore-123.js", "/assets/explore-search-123.js", "/assets/directory-shared-123.js"],
          styles: ["/assets/explore-123.css", "/assets/explore-search-123.css", "/assets/directory-shared-123.css"],
        },
        // Refs #2880: /jobs starts both lazy page levels with the snapshot HTML; later dynamic pages do not.
        {
          file: "jobs.html",
          modules: ["/assets/JobExplorer-123.js", "/assets/JobsResultsPage-123.js", "/assets/jobs-data-123.js"],
          styles: ["/assets/jobs-123.css", "/assets/jobs-results-123.css"],
        },
        // Refs #3528: the /jobs Pages Function serves the server-rendered list inside this shell, so it
        // carries the same /jobs page graph as jobs.html instead of the company graph in app-shell.
        {
          file: JOBS_SHELL_FILE,
          modules: ["/assets/JobExplorer-123.js", "/assets/JobsResultsPage-123.js", "/assets/jobs-data-123.js"],
          styles: ["/assets/jobs-123.css", "/assets/jobs-results-123.css"],
        },
        {
          file: APP_SHELL_FILE,
          modules: ["/assets/ExploreCompany-123.js", "/assets/company-data-123.js", "/assets/directory-shared-123.js"],
          styles: ["/assets/company-123.css", "/assets/directory-shared-123.css"],
        },
        // Refs #2178: both lazy levels of /inbox start with the HTML; the admin page GoalInbox may open later does not.
        {
          file: "inbox.html",
          modules: ["/assets/AppShell-123.js", "/assets/appshell-data-123.js", "/assets/UnifiedInbox-123.js", "/assets/GoalInbox-123.js", "/assets/inbox-data-123.js"],
          styles: ["/assets/inbox-123.css"],
        },
        {
          file: "referrer-home.html",
          modules: ["/assets/AppShell-123.js", "/assets/appshell-data-123.js", "/assets/ReferrerHome-123.js", "/assets/inbox-data-123.js", "/assets/referrer-home-data-123.js"],
          styles: [],
        },
        // Refs #2664: the SignIn page graph starts with the HTML instead of after the app entry finishes.
        {
          file: "sign-in.html",
          modules: ["/assets/SignIn-123.js", "/assets/signin-data-123.js"],
          styles: ["/assets/signin-123.css"],
        },
        // Refs #2665: the MyRequests page graph starts with the HTML; a conversation opened later does not.
        {
          file: "requests.html",
          modules: ["/assets/MyRequests-123.js", "/assets/requests-data-123.js", "/assets/seo-123.js", "/assets/schemas-123.js"],
          styles: ["/assets/requests-123.css"],
        },
        // PERF-phone-budget-2500-next: the MyCompanyInbox graph starts with the HTML, whole static graph included.
        {
          file: "queue.html",
          modules: ["/assets/MyCompanyInbox-123.js", "/assets/queue-data-123.js", "/assets/seo-123.js", "/assets/schemas-123.js"],
          styles: ["/assets/queue-123.css"],
        },
        // PERF-referrer-routes-lcp: /referrer/impact starts both lazy levels with its shell; the admin page later does not.
        {
          file: "referrer/impact.html",
          modules: ["/assets/ReferrerImpact-123.js", "/assets/GoalReferrerImpact-123.js", "/assets/impact-data-123.js"],
          styles: ["/assets/referrer-impact-123.css"],
        },
        // PERF-employer-routes-lcp: the three reproduced employer routes start both lazy levels with their shells.
        {
          file: "employer/talent.html",
          modules: ["/assets/TalentDiscovery-123.js", "/assets/GoalEmployerTalent-123.js", "/assets/employer-talent-data-123.js"],
          styles: ["/assets/employer-talent-123.css"],
        },
        {
          file: "employer/billing.html",
          modules: ["/assets/EmployerBilling-123.js", "/assets/GoalEmployerBilling-123.js", "/assets/employer-billing-data-123.js"],
          styles: ["/assets/employer-billing-123.css"],
        },
        {
          file: "post-opportunity.html",
          modules: ["/assets/PostOpportunity-123.js", "/assets/GoalPostOpportunity-123.js", "/assets/post-opportunity-data-123.js"],
          styles: ["/assets/post-opportunity-123.css"],
        },
        // PERF-tokenised-entry: the three confirmed tokenised routes start both lazy levels with their bare shells.
        {
          file: "token-fast.html",
          modules: ["/assets/FastTrackLink-123.js", "/assets/GoalPrivateLinkLanding-123.js", "/assets/private-link-data-123.js"],
          styles: ["/assets/private-link-123.css"],
        },
        {
          file: "token-refer.html",
          modules: ["/assets/VanityFastTrackLink-123.js", "/assets/GoalPrivateLinkLanding-123.js", "/assets/private-link-data-123.js"],
          styles: ["/assets/private-link-123.css"],
        },
        {
          file: "token-share-card.html",
          modules: ["/assets/ShareCard-123.js", "/assets/GoalShareCard-123.js"],
          styles: ["/assets/share-card-123.css"],
        },
        ...PUBLIC_ROUTES.filter(route => !["/explore", "/jobs"].includes(route.route)).map(route => ({
          file: fileFor(route.route), modules: [], styles: [],
        })),
      ];
      for (const expected of expectedGraphs) {
        const dom = new JSDOM(readFileSync(path.join(scratch, expected.file), "utf8"));
        try {
          const document = dom.window.document;
          const modules = [...document.querySelectorAll('link[rel="modulepreload"]')].map(link => link.getAttribute("href")).sort();
          const styles = [...document.querySelectorAll('link[rel="stylesheet"]')].map(link => link.getAttribute("href")).sort();
          const scripts = [...document.querySelectorAll('script[type="module"][src]')].map(script => script.getAttribute("src"));
          expect(modules, `${expected.file} preloads only its static route graph, without shell duplicates`).toEqual([
            "/assets/shell-shared-123.js", ...expected.modules,
          ].sort());
          expect(styles, `${expected.file} styles belong only to its static route graph`).toEqual([
            "/assets/index-123.css", ...expected.styles,
          ].sort());
          expect(scripts, `${expected.file} retains the shell entry exactly once`).toEqual(["/assets/index-123.js"]);
          // Refs #2344, #2880; PERF-phone-budget-2500 (#2239); PERF-phone-budget-2500-next: the company shell, the
          // /jobs snapshot, /explore and the route shells never use the landing's headline font.
          const html = readFileSync(path.join(scratch, expected.file), "utf8");
          expect(html.includes(LANDING_FONT_PRELOAD), `${expected.file} landing font preload`).toBe(expected.file !== APP_SHELL_FILE && expected.file !== JOBS_SHELL_FILE && expected.file !== "jobs.html" && expected.file !== "explore.html" && !ROUTE_SHELL_FILES.includes(expected.file) && !TOKEN_SHELL_FILES.includes(expected.file));
        } finally { dom.window.close(); }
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

  it.each([
    undefined,
    { file: "assets/Explore-123.js", isDynamicEntry: false },
    { file: "assets/Explore-123.js", isDynamicEntry: true, src: "src/pages/Wrong.tsx" },
    { file: "assets/Explore-123.css", isDynamicEntry: true },
    { file: "assets/Explore-123.js", isDynamicEntry: true, imports: ["missing"] },
    { file: "assets/Explore-123.js", isDynamicEntry: true, css: ["assets/../outside.css"] },
  ])("rejects a broken Explore graph before writing even a valid company shell (%#)", async explore => {
    const scratch = mkdtempSync(path.join(tmpdir(), "skipwait-explore-bad-manifest-"));
    try {
      writeFileSync(path.join(scratch, "index.html"), SHELL);
      mkdirSync(path.join(scratch, ".vite"));
      writeFileSync(path.join(scratch, ".vite/manifest.json"), JSON.stringify({
        "src/pages/Explore.tsx": explore,
        "src/pages/ExploreCompany.tsx": { file: "assets/ExploreCompany-123.js" },
      }));
      await expect(main(scratch)).rejects.toThrow();
      expect(readdirSync(scratch).filter(file => file.endsWith(".html"))).toEqual(["index.html"]);
      expect(readFileSync(path.join(scratch, "index.html"), "utf8")).toBe(SHELL);
    } finally { rmSync(scratch, { recursive: true, force: true }); }
  });

  it("replaces the empty shell placeholder in every route file", () => {
    for (const name of readdirSync(dist).filter(entry => entry.endsWith(".html") && !isShellFile(entry))) {
      const html = readFileSync(path.join(dist, name), "utf8");
      expect(html, `${name} still has the empty SPA shell`).not.toMatch(/<div id="root">\s*<\/div>/);
    }
  });

  // EXPLORE-real-device-paint (D-1212 (3)(c)): on the real iPhone the device LCP observer can arrive after the app
  // mounted, so the reading named no element and no mount time (run 51913865581). The page's own inline script runs
  // while the HTML is parsed and records the same two facts; the observer reads them whether it arrives before or
  // after the mount.
  describe("the prerendered page records its own boot timing", () => {
    it("puts the boot timing script in the /explore snapshot, once, before the app bundle runs", () => {
      const html = readFileSync(path.join(dist, "explore.html"), "utf8");
      expect(html.split(BOOT_TIMING_SCRIPT).length - 1).toBe(1);
      expect(html.indexOf(BOOT_TIMING_SCRIPT)).toBeGreaterThan(html.indexOf('<div id="root">'));
      expect(html.indexOf(BOOT_TIMING_SCRIPT)).toBeLessThan(html.indexOf("</body>"));
    });

    it("keeps the bare shells untouched, so only snapshot pages carry the script", () => {
      const bare = [APP_SHELL_FILE, JOBS_SHELL_FILE, ...ROUTE_SHELL_FILES.filter(name => !ENTRY_ROUTES.some(route => fileFor(route.route) === name))];
      for (const file of bare) expect(readFileSync(path.join(dist, file), "utf8"), file).not.toContain(BOOT_TIMING_SCRIPT);
    });

    it("records the app mount and the boot layers leaving the document", async () => {
      const openEnd = BOOT_TIMING_SCRIPT.indexOf(">");
      const closeStart = BOOT_TIMING_SCRIPT.lastIndexOf("</script>");
      expect(openEnd).toBeGreaterThan(0);
      expect(closeStart).toBeGreaterThan(openEnd);
      const script = BOOT_TIMING_SCRIPT.slice(openEnd + 1, closeStart);
      const dom = new JSDOM(
        '<!doctype html><html><body><div id="root"><main data-skipwait-snapshot="explore">x</main></div><div id="sw-static-shell"></div></body></html>',
        { runScripts: "outside-only" },
      );
      try {
        const win = dom.window as unknown as Window & {
          __appMountedAt?: number | null; __swMounted?: boolean;
          __bootGone?: { shell: number | null; snapshot: number | null };
        };
        win.eval(script);
        expect(win.__appMountedAt).toBeNull();
        win.__swMounted = true;
        expect(typeof win.__appMountedAt).toBe("number");
        win.document.getElementById("sw-static-shell")?.remove();
        win.document.querySelector("[data-skipwait-snapshot]")?.remove();
        await new Promise(resolve => setTimeout(resolve, 0));
        expect(typeof win.__bootGone?.shell).toBe("number");
        expect(typeof win.__bootGone?.snapshot).toBe("number");
      } finally { dom.window.close(); }
    });
  });

  it("gives the home page one h1 across its responsive views and FAQPage markup that matches its printed questions", () => {
    const home = readFileSync(path.join(dist, "index.html"), "utf8");
    expect(home).toContain(GLOBAL_LANDING.h1Lines[0]);
    expect(home).toContain(GLOBAL_LANDING.h1Sr);
    expect(home).toContain('"@type":"FAQPage"');
    expect(HOME_FAQ.length).toBeGreaterThanOrEqual(3);
    for (const entry of HOME_FAQ) {
      expect(home, `printed question: ${entry.question}`).toContain(`>${entry.question}</h3>`);
    }
    const dom = new JSDOM(home);
    const doc = dom.window.document;
    const views = doc.querySelectorAll('[data-skipwait-snapshot="landing"], [data-skipwait-snapshot="landing-mobile"]');
    expect(views.length).toBeGreaterThan(0);
    // PERF-hero-static-island: one hero for every width, in the island, so the document carries exactly one
    // h1 and one search field. The two width-gated halves below it carry none of their own any more - the
    // duplicate h1 and duplicate id="landing-bar-input" they used to print are gone.
    expect(doc.querySelectorAll("h1").length).toBe(1);
    expect(doc.querySelectorAll('[data-testid="landing-bar-input"]').length).toBe(1);
    expect(doc.getElementById("landing-bar-input")).not.toBeNull();
    for (const view of views) expect(view.querySelectorAll("h1").length, view.getAttribute("data-skipwait-snapshot") ?? "").toBe(0);
    expect(doc.getElementById("sw-hero-island")?.textContent).toContain(GLOBAL_LANDING.h1Lines[0]);
    expect(doc.getElementById("root")?.contains(doc.getElementById("sw-hero-island") ?? null)).toBe(false);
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

  // REFER-door (D-508 (2), D-511): the door's facts must be readable with no
  // JavaScript at all - the policy question, all three answers' guidance and the
  // five employer-rules points, plus the one link that opens the existing
  // work-email sign-in (D-443, D-030).
  it("serves the referrer's door as real text and no dead end", () => {
    const html = readFileSync(path.join(dist, "refer.html"), "utf8");
    // Read the served document the way a crawler does: entities decoded, so the
    // assertion is about the sentence a person or agent gets, not its escaping.
    const dom = new JSDOM(html);
    const text = dom.window.document.getElementById("root")?.textContent ?? "";
    dom.window.close();
    expect(text).toContain(REFER_DOOR.policy.question);
    for (const answer of REFER_DOOR_ANSWER_ORDER) expect(text).toContain(REFER_DOOR.policy.answers[answer]);
    for (const point of EMPLOYER_RULES_POINTS) {
      expect(text, `refer.html is missing the rule "${point.title}"`).toContain(point.title);
      expect(text, `refer.html hides the sentence behind "${point.title}"`).toContain(point.body);
    }
    // The single commit is the founder-locked referrer sign-in, and it is a real link in the HTML.
    expect(html).toContain('data-testid="refer-commit"');
    expect(html).toContain("intent=referrer");
    expect(text).toContain(REFER_DOOR.commit);
    // Never a personal, social or password option on this door (D-030).
    expect(html).not.toMatch(/type="password"|Continue with (Google|Microsoft|GitHub|LinkedIn|Slack)/i);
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

  it("prerenders every guide prose link as a real anchor and keeps FAQ JSON-LD plain (GUIDES-inline-page-links)", () => {
    for (const guide of GUIDES) {
      const html = readFileSync(path.join(dist, fileFor(guide.route)), "utf8");
      const prose = [guide.intro, ...guide.sections.flatMap(section => [...section.paragraphs, ...(section.points ?? [])]), ...guide.faq.map(entry => entry.answer)].join("\n");
      const hrefs = [...prose.matchAll(/\[[^\]\n]+\]\((\/[a-z0-9-]+(?:\/[a-z0-9-]+)*)\)/g)].map(match => match[1]);
      for (const href of hrefs) expect(html, `${guide.route} has no anchor for ${href}`).toContain(`<a href="${href}"`);
      expect(html, `${guide.route} still prints a bare path`).not.toMatch(/>[^<]*\s\/[a-z0-9-]+\s[^<]*</);
      expect(html, `${guide.route} FAQ JSON-LD carries markdown`).not.toMatch(/\]\(\/[a-z0-9-]+/);
    }
  });

  it("prerenders one localized next-step block with one black commit on every guide (GUIDES-next-step)", () => {
    const cases = [
      ...GUIDES.map(guide => ({ guide, locale: "en" as const })),
      ...HI_GUIDES.map(guide => ({ guide, locale: "hi" as const })),
      ...ES_GUIDES.map(guide => ({ guide, locale: "es" as const })),
      ...PT_BR_GUIDES.map(guide => ({ guide, locale: "pt-BR" as const })),
    ];
    const steps = {
      en: {
        seeker: { heading: "Your next step", cta: "Find your company", href: "/explore" },
        referrer: { heading: "Your next step", cta: "Open the referrer door", href: "/refer" },
      },
      hi: { heading: "आपका अगला कदम", cta: "अपनी कंपनी खोजें", href: "/explore" },
      es: { heading: "Tu siguiente paso", cta: "Busca tu empresa", href: "/explore" },
      "pt-BR": { heading: "Seu próximo passo", cta: "Encontre sua empresa", href: "/explore" },
    } as const;
    for (const { guide, locale } of cases) {
      const html = readFileSync(path.join(dist, fileFor(guide.route)), "utf8");
      const dom = new JSDOM(html);
      const document = dom.window.document;
      const blocks = document.querySelectorAll('section[aria-labelledby="goal-next-step-heading"]');
      expect(blocks.length, `${guide.route}: one next-step block in plain HTML`).toBe(1);
      const block = blocks[0];
      const primaries = document.querySelectorAll("[data-g-primary]");
      expect(primaries.length, `${guide.route}: one black commit in plain HTML`).toBe(1);
      expect(block.contains(primaries[0]), `${guide.route}: commit inside next-step block`).toBe(true);
      const expected = locale === "en"
        ? (guide.callout ? steps.en.referrer : steps.en.seeker)
        : steps[locale];
      expect(block.querySelector("h2")?.textContent, `${guide.route}: localized heading`).toBe(expected.heading);
      const link = block.querySelector("a");
      expect(link?.getAttribute("href"), `${guide.route}: next-step href`).toBe(expected.href);
      expect(link?.textContent, `${guide.route}: next-step CTA`).toBe(expected.cta);
      expect(block.textContent, `${guide.route}: no invented count`).not.toMatch(/\d/);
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

/**
 * D-973 (REFER-door-referrer-pages): the referrer workspace `/referrer` is entered through the
 * referrer's door `/refer` — the employer-policy question and the five rules come before the
 * work-email sign-in — so the marketing pages and snapshots link to `/refer` instead. The
 * workspace stays in the sitemap; the door is its one entry, and the door itself must be well
 * linked (checked below).
 */
const DOOR_ENTRY_ROUTES: Readonly<Record<string, string>> = { "/referrer": "/refer" };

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
      .filter(entry => entry.sources.length < MIN_INBOUND_SOURCES && DOOR_ENTRY_ROUTES[entry.route] === undefined)
      .map(entry => `${entry.route} (${entry.sources.length}: ${entry.sources.join(", ") || "nothing"})`);
    expect(thin, `linked from fewer than ${MIN_INBOUND_SOURCES} pages`).toEqual([]);
    for (const [route, door] of Object.entries(DOOR_ENTRY_ROUTES)) {
      expect(inboundSources(door).length, `${door} is the entry for ${route}`).toBeGreaterThanOrEqual(MIN_INBOUND_SOURCES);
    }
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

describe("the published support address stays readable without JavaScript (AGENT-public-email-readable)", () => {
  const SUPPORT_EMAIL = BUSINESS.email;
  const SUPPORT_PAGES = ["/contact", "/support", "/about", "/privacy", "/terms"];
  const EMAIL_OFF_REGION = /<!--email_off-->[\s\S]*?<!--\/email_off-->/g;

  it("wraps a mailto anchor whole and a bare address's text, leaving ordinary tags alone", () => {
    const markup = '<p>Write to <a class="x" href="mailto:support@skipwait.me">support@skipwait.me</a> or <span>support@skipwait.me</span>.</p>';
    expect(protectEmailAddresses(markup)).toBe(
      '<p>Write to <!--email_off--><a class="x" href="mailto:support@skipwait.me">support@skipwait.me</a><!--/email_off--> or <span><!--email_off-->support@skipwait.me<!--/email_off--></span>.</p>',
    );
  });

  it("adds the support contactPoint to the Organization JSON-LD without disturbing its other facts", () => {
    const template = '<head><script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"Organization","@id":"https://skipwait.me/#organization","name":"skipwait.me"},{"@type":"WebSite","name":"skipwait.me"}]}</script></head>';
    const once = withOrganizationContactPoint(template);
    const dom = new JSDOM(once);
    const script = dom.window.document.querySelector('script[type="application/ld+json"]');
    const text = script?.textContent ?? "";
    dom.window.close();
    expect(script).not.toBeNull();
    const parsed = JSON.parse(text) as { "@graph": Array<Record<string, unknown>> };
    expect(parsed["@graph"][0]?.contactPoint).toEqual({
      "@type": "ContactPoint",
      contactType: "customer support",
      email: SUPPORT_EMAIL,
      url: "https://skipwait.me/contact",
    });
    expect(parsed["@graph"][0]?.name).toBe("skipwait.me");
    expect(parsed["@graph"][1]).toEqual({ "@type": "WebSite", name: "skipwait.me" });
    expect(withOrganizationContactPoint(once)).toBe(once);
  });

  it.each(SUPPORT_PAGES)("serves %s with the address as plain text inside email_off markers", routePath => {
    const html = readFileSync(path.join(dist, fileFor(routePath)), "utf8");
    const dom = new JSDOM(html);
    const text = dom.window.document.getElementById("root")?.textContent ?? "";
    dom.window.close();
    expect(text).toContain(SUPPORT_EMAIL);
    const body = html.slice(html.indexOf('<div id="root">'), html.indexOf("</body>"));
    expect(body).toMatch(/<!--email_off--><a\b[^>]*href="mailto:support@skipwait\.me/);
    expect(body.match(/<!--email_off-->/g)?.length ?? 0).toBeGreaterThan(0);
    const unprotected = body.replace(EMAIL_OFF_REGION, "");
    expect(unprotected).not.toMatch(/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/);
    expect(html).not.toContain("__cf_email__");
  });

  it.each(SUPPORT_PAGES)("names the support contactPoint in %s's Organization JSON-LD", routePath => {
    const html = readFileSync(path.join(dist, fileFor(routePath)), "utf8");
    const dom = new JSDOM(html);
    const blocks = Array.from(dom.window.document.querySelectorAll('script[type="application/ld+json"]')).flatMap(node => {
      const parsed = JSON.parse(node.textContent ?? "") as Record<string, unknown> | Record<string, unknown>[];
      return Array.isArray(parsed) ? parsed : [parsed];
    });
    dom.window.close();
    const org = blocks
      .flatMap(block => (Array.isArray(block["@graph"]) ? block["@graph"] : [block]) as Record<string, unknown>[])
      .find(node => node["@type"] === "Organization");
    expect(org?.contactPoint).toEqual({
      "@type": "ContactPoint",
      contactType: "customer support",
      email: SUPPORT_EMAIL,
      url: "https://skipwait.me/contact",
    });
  });

  it("lists the support address in llms.txt for agents that read it", () => {
    const text = readFileSync(path.join(__dirname, "../client/public/llms.txt"), "utf8");
    expect(text).toContain(SUPPORT_EMAIL);
  });
});

// PERF-prerender-remount-lcp: the prerendered page used to reveal on the first frame with the fallback font.
// The web font then grew the largest paragraph, and createRoot's rebuilt paragraph recorded LCP at 4.1-4.6 s
// although the page had painted at 1.5 s. The boot reveal now waits for the brand font, like the landing and
// main.tsx, so the first paint is final and the rebuilt paragraph is no larger.
describe("prerendered public pages reveal with the brand font ready (PERF-prerender-remount-lcp)", () => {
  const ROUTE = "/how-to-ask-for-a-referral";
  const TEMPLATE = readFileSync(path.resolve(import.meta.dirname, "../client/index.html"), "utf8");
  type BootWindow = Window & { __swSnapshotEarly?: boolean };
  type FontLoader = { load: (font: string, text?: string) => Promise<unknown> };

  function boot(fonts?: FontLoader, nowMs?: number) {
    const html = TEMPLATE
      .replace(/<script type="module"[\s\S]*?<\/script>/g, "")
      .replace('<link rel="canonical" href="https://skipwait.me/" />', `<link rel="canonical" href="https://skipwait.me${ROUTE}" />`)
      .replace('<div id="root"></div>', '<div id="root"><main><h1>How to ask for a referral</h1><p>Find an open role you actually want and would apply for anyway.</p></main></div>');
    return new JSDOM(html, {
      url: `https://skipwait.me${ROUTE}`,
      runScripts: "dangerously",
      pretendToBeVisual: true,
      beforeParse(window: Window) {
        if (fonts) Object.defineProperty(window.document, "fonts", { configurable: true, value: fonts });
        if (nowMs !== undefined) window.performance.now = () => nowMs;
      },
    });
  }
  function bootJobs(fonts?: FontLoader, nowMs?: number) {
    const html = TEMPLATE
      .replace(/<script type="module"[\s\S]*?<\/script>/g, "")
      .replace('<link rel="canonical" href="https://skipwait.me/" />', '<link rel="canonical" href="https://skipwait.me/jobs" />')
      .replace('<div id="root"></div>', '<div id="root"><main data-skipwait-snapshot="jobs"><h1>Browse roles worth a referral.</h1><p>Search published roles, save the ones you like, and request a private referral from a verified employee at the company. Referrers stay anonymous.</p></main></div>');
    return new JSDOM(html, {
      url: "https://skipwait.me/jobs",
      runScripts: "dangerously",
      pretendToBeVisual: true,
      beforeParse(window: Window) {
        if (fonts) Object.defineProperty(window.document, "fonts", { configurable: true, value: fonts });
        if (nowMs !== undefined) window.performance.now = () => nowMs;
      },
    });
  }
  const settle = (ms = 150) => new Promise(resolve => setTimeout(resolve, ms));
  const hidden = (window: Window) => window.document.documentElement.classList.contains("sw-boot");

  it("waits for every brand font weight, then reveals the prerendered page", async () => {
    const loads: Array<[string, string | undefined]> = [];
    const pending: Array<() => void> = [];
    const dom = boot({ load: (font, text) => { loads.push([font, text]); return new Promise<unknown>(resolve => { pending.push(() => resolve([])); }); } });
    const window = dom.window as BootWindow;
    await settle();
    expect(loads.map(([font]) => font)).toEqual(['400 1em "Instrument Sans"', '500 1em "Instrument Sans"', '600 1em "Instrument Sans"', '700 1em "Instrument Sans"']);
    expect(loads.every(([, text]) => text === "Abc 123 skipwait.me")).toBe(true);
    expect(window.__swSnapshotEarly).toBe(true);
    expect(hidden(window)).toBe(true);
    expect(pending).toHaveLength(4);
    for (const resolve of pending) resolve();
    await settle();
    expect(hidden(window)).toBe(false);
    dom.window.close();
  });

  it("still reveals the prerendered page when a brand font fails to load", async () => {
    const dom = boot({ load: () => Promise.reject(new Error("font blocked")) });
    await settle();
    expect(hidden(dom.window)).toBe(false);
    dom.window.close();
  });

  it("reveals the prerendered page after the 1.8 s failsafe when a font never settles", async () => {
    const dom = boot({ load: () => new Promise(() => {}) });
    await settle();
    expect(hidden(dom.window)).toBe(true);
    await settle(2000);
    expect(hidden(dom.window)).toBe(false);
    dom.window.close();
  });

  it("reveals the prerendered page at once when the browser cannot load fonts", async () => {
    const dom = boot();
    await settle();
    expect(hidden(dom.window)).toBe(false);
    dom.window.close();
  });

  it("does not let the 2.5 s boot failsafe reveal before the brand font wait finishes", async () => {
    // A blocking stylesheet delays the boot script to 2 s navigation time: the head timer would fire
    // 0.5 s later with the fallback font while the body font wait (1.8 s cap) is still pending.
    const dom = boot({ load: () => new Promise(() => {}) }, 2000);
    await settle(700);
    expect(hidden(dom.window)).toBe(true);
    await settle(1300);
    expect(hidden(dom.window)).toBe(false);
    dom.window.close();
  });

  it("Refs #4987: caps the /jobs snapshot font wait at the 2.5 s navigation deadline", async () => {
    // The streamed /jobs snapshot can arrive after a slow stylesheet; its font wait must not run past
    // 2.5 s navigation time, or the snapshot stays hidden until React mounts and the React H1 is the LCP.
    const dom = bootJobs({ load: () => new Promise(() => {}) }, 2000);
    await settle(700);
    expect(hidden(dom.window)).toBe(false);
    dom.window.close();
  });

  it("PERF-jobs-lighthouse: keeps #root hidden while the styled first screen shows, and removes it when the app reveals", async () => {
    const html = TEMPLATE
      .replace(/<script type="module"[\s\S]*?<\/script>/g, "")
      .replace('<link rel="canonical" href="https://skipwait.me/" />', '<link rel="canonical" href="https://skipwait.me/jobs" />')
      .replace("<body>", '<body><div id="sw-jobs-first-screen"><h1>Browse roles worth a referral.</h1></div>')
      .replace('<div id="root"></div>', '<div id="root"><main><h1>Browse roles worth a referral.</h1></main></div>');
    const dom = new JSDOM(html, { url: "https://skipwait.me/jobs", runScripts: "dangerously", pretendToBeVisual: true });
    const window = dom.window as Window & { __swReveal: () => void; __swSnapshotEarly?: boolean };
    await settle();
    expect(hidden(window)).toBe(true);
    expect(window.__swSnapshotEarly).toBeUndefined();
    expect(window.document.getElementById("sw-jobs-first-screen")).not.toBeNull();
    window.__swReveal();
    expect(hidden(window)).toBe(false);
    expect(window.document.getElementById("sw-jobs-first-screen")).toBeNull();
    dom.window.close();
  });
});

describe("PERF-phone-budget-2500-next entry boundary", () => {
  it("loads the landing-island widgets on demand, so their copy decks stay out of the entry", () => {
    const main = readFileSync(path.join(__dirname, "..", "client", "src", "main.tsx"), "utf8");
    expect(main).not.toMatch(/^import\s.*heroIslandWidgets/m);
    expect(main).toContain('import("./pages/goal/home/heroIslandWidgets")');
    expect(main).toMatch(/getElementById\("sw-hero-island"\)/);
  });

  it("loads the Cloudflare Web Analytics beacon after the page load, never in the HTML head", () => {
    const html = readFileSync(path.join(__dirname, "..", "client", "index.html"), "utf8");
    expect(html).not.toContain("static.cloudflareinsights.com/beacon.min.js");
    expect(html).not.toContain("data-cf-beacon");
    const main = readFileSync(path.join(__dirname, "..", "client", "src", "main.tsx"), "utf8");
    expect(main).toContain("https://static.cloudflareinsights.com/beacon.min.js");
    expect(main).toContain("data-cf-beacon");
    expect(main).toMatch(/addEventListener\("load", \(\) => scheduleIdle\(loadCloudflareBeacon\), \{ once: true \}\)/);
  });
});
