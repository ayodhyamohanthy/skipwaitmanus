// A11Y-appshell-one-main captures: drives Chromium (Playwright) against a locally
// served production build (dist/public) at the base URL given as the first
// argument (default http://127.0.0.1:4173, served with SPA fallback so the 23
// AppShell routes answer the app shell). /api/* is intercepted with a local 404
// so the signed-out states render without a backend. Each view asserts exactly
// one <main id="main-content"> holding the page h1, the page's own
// [data-skipwait-screen] container is not a <main>, no horizontal overflow, no
// page errors, and axe-core best-practice reports zero landmark violations.
//   node design/goal-ui/captures/a11y-appshell-one-main/capture.mjs [baseUrl]
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const out = path.dirname(fileURLToPath(import.meta.url));
const origin = new URL(process.argv[2] ?? process.env.CAPTURE_BASE ?? "http://127.0.0.1:4173").origin;
assert.match(origin, /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/, "base URL must be a local http origin");

const require = createRequire(path.join(repo, "package.json"));
const { chromium } = require("playwright");
const AxeBuilder = require("@axe-core/playwright").default;

const ROUTES = [
  { route: "/verify", slug: "verify", screen: "verify-signed-out" },
  { route: "/referrer", slug: "referrer", screen: "referrer-sign-in" },
  { route: "/referrer-home", slug: "referrer-home", screen: "referrer-home-sign-in" },
  { route: "/referrer-setup", slug: "referrer-setup", screen: "referrer-setup-sign-in" },
  { route: "/referrer/impact", slug: "referrer-impact", screen: "referrer-impact-sign-in" },
  { route: "/referrer/find-candidates", slug: "find-candidates", screen: "find-candidates" },
  { route: "/inbox", slug: "inbox", screen: "inbox-sign-in" },
  { route: "/verified-history", slug: "verified-history", screen: "verified-history" },
  { route: "/settings", slug: "settings", screen: "settings" },
  { route: "/profile", slug: "profile", screen: "profile-sign-in" },
  { route: "/work", slug: "work", screen: "work-sign-in" },
  { route: "/onboarding", slug: "onboarding", screen: "onboarding" },
  { route: "/alerts", slug: "alerts", screen: "alerts-sign-in" },
  { route: "/invite", slug: "invite", screen: "invite-sign-in" },
  { route: "/requests", slug: "requests", screen: "my-requests-sign-in" },
  { route: "/billing", slug: "billing", screen: "billing" },
  { route: "/landed", slug: "landed", screen: "landed-sign-in" },
  { route: "/radar", slug: "radar", screen: "radar" },
  { route: "/suggest-company", slug: "suggest-company", screen: "suggest-company-sign-in" },
  { route: "/referral-proof", slug: "referral-proof", screen: "referral-proof" },
  { route: "/approve", slug: "approve", screen: "approve" },
  { route: "/assistants", slug: "assistants", screen: "assistants" },
  { route: "/warm-paths", slug: "warm-paths", screen: "warm-paths" },
];
const WIDTHS = [[1280, 900], [390, 844]];
const LANDMARK_RULES = new Set(["landmark-main-is-top-level", "landmark-no-duplicate-main", "landmark-unique"]);
const receipt = { source: "dist/public (pnpm build)", origin, views: [] };

const browser = await chromium.launch({ timeout: 15_000 });
try {
  for (const [width, height] of WIDTHS) {
    const context = await browser.newContext({
      viewport: { width, height }, deviceScaleFactor: 1,
      isMobile: width < 641, hasTouch: width < 641, locale: "en-US", timezoneId: "UTC",
      reducedMotion: "reduce", serviceWorkers: "block",
    });
    await context.addInitScript(() => {
      try { window.localStorage.setItem("skipwait:cookie-consent", "essential"); } catch { /* storage blocked */ }
    });
    await context.route("**/*", route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort("blockedbyclient");
      if (url.pathname.startsWith("/api/")) {
        return route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: "not_available" }) });
      }
      return route.continue();
    });
    for (const { route, slug, screen } of ROUTES) {
      const page = await context.newPage();
      const pageErrors = [];
      page.on("pageerror", () => pageErrors.push("page_error"));
      await page.goto(`${origin}${route}`, { waitUntil: "load", timeout: 30_000 });
      // The prerendered snapshot is a <main data-skipwait-snapshot>; wait for the hydrated
      // app shell (the page's own data-skipwait-screen container inside main#main-content).
      await page.locator(`main#main-content [data-skipwait-screen="${screen}"]`).waitFor({ timeout: 20_000 });
      await page.locator("h1").first().waitFor({ timeout: 20_000 });
      await page.waitForLoadState("networkidle").catch(() => {});
      await page.evaluate(() => document.fonts.ready);
      const measure = await page.evaluate(expectedScreen => {
        const mains = Array.from(document.querySelectorAll("main"));
        const h1 = document.querySelector("h1");
        const own = document.querySelector(`[data-skipwait-screen="${expectedScreen}"]`);
        return {
          title: document.title,
          h1: (h1?.textContent ?? "").trim(),
          mainCount: mains.length,
          mainId: mains[0]?.id ?? null,
          mainTabIndex: mains[0]?.getAttribute("tabindex") ?? null,
          mainContainsH1: Boolean(mains[0] && h1 && mains[0].contains(h1)),
          ownTag: own?.tagName ?? null,
          ownScreen: own?.getAttribute("data-skipwait-screen") ?? null,
          horizontalOverflowPx: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          height: document.documentElement.scrollHeight,
        };
      }, screen);
      const axe = await new AxeBuilder({ page }).withTags(["best-practice"]).analyze();
      const landmarkViolations = axe.violations
        .filter(v => LANDMARK_RULES.has(v.id) || v.id.startsWith("landmark-"))
        .map(v => ({ id: v.id, impact: v.impact ?? null, nodes: v.nodes.length }));
      assert.equal(measure.mainCount, 1, `${route} at ${width}: exactly one main landmark`);
      assert.equal(measure.mainId, "main-content", `${route} at ${width}: main is the skip-link target`);
      assert.equal(measure.mainContainsH1, true, `${route} at ${width}: the main holds the page h1`);
      assert.equal(measure.ownTag, "DIV", `${route} at ${width}: the page container is not a landmark`);
      assert.equal(measure.ownScreen, screen, `${route} at ${width}: the page container keeps its data-skipwait-screen`);
      assert.equal(measure.horizontalOverflowPx, 0, `${route} at ${width}: no horizontal overflow`);
      assert.equal(pageErrors.length, 0, `${route} at ${width}: no page errors`);
      assert.deepEqual(landmarkViolations, [], `${route} at ${width}: axe best-practice landmark violations`);
      const shot = `${slug}-${width}.png`;
      await page.screenshot({ path: path.join(out, shot), fullPage: true, animations: "disabled" });
      receipt.views.push({
        route, width, shot, ...measure,
        axeBestPracticeViolations: axe.violations.map(v => v.id),
        landmarkViolations,
        pageErrors,
      });
      console.log(`${route} @ ${width}: main=${measure.mainCount} id=${measure.mainId} own=${measure.ownTag} landmarks=${landmarkViolations.length} overflow=${measure.horizontalOverflowPx}`);
      await page.close();
    }
    await context.close();
  }
} finally {
  await browser.close();
}
await writeFile(path.join(out, "receipt.json"), `${JSON.stringify(receipt, null, 2)}\n`);
console.log(`wrote ${receipt.views.length} views to ${out}`);
