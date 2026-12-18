// A11Y-public-one-main captures: drives Chromium (Playwright) against a locally
// served production build (dist/public) at the base URL given as the first
// argument (default http://127.0.0.1:4173, served with SPA fallback so /help,
// /safety and /report answer the app shell). /api/* is intercepted with a local
// 404 so the public-proof section stays hidden and no backend is needed.
//   node design/goal-ui/captures/a11y-public-one-main/capture.mjs [baseUrl]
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
const ROUTES = [
  { route: "/how-it-works", slug: "how-it-works" },
  { route: "/help", slug: "help" },
  { route: "/safety", slug: "safety" },
  { route: "/report", slug: "report" },
];
const WIDTHS = [[1280, 900], [390, 844]];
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
    for (const { route, slug } of ROUTES) {
      const page = await context.newPage();
      const pageErrors = [];
      page.on("pageerror", () => pageErrors.push("page_error"));
      await page.goto(`${origin}${route}`, { waitUntil: "load", timeout: 30_000 });
      await page.locator("h1").first().waitFor({ timeout: 20_000 });
      await page.waitForLoadState("networkidle").catch(() => {});
      await page.evaluate(() => document.fonts.ready);
      const measure = await page.evaluate(() => {
        const mains = Array.from(document.querySelectorAll("main"));
        const h1 = document.querySelector("h1");
        const own = document.querySelector("[data-goal-page]");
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
      });
      assert.equal(measure.mainCount, 1, `${route} at ${width}: exactly one main landmark`);
      assert.equal(measure.mainId, "main-content", `${route} at ${width}: main is the skip-link target`);
      assert.equal(measure.mainContainsH1, true, `${route} at ${width}: the main holds the page h1`);
      assert.equal(measure.horizontalOverflowPx, 0, `${route} at ${width}: no horizontal overflow`);
      assert.equal(pageErrors.length, 0, `${route} at ${width}: no page errors`);
      const shot = `${slug}-${width}.png`;
      await page.screenshot({ path: path.join(out, shot), fullPage: true, animations: "disabled" });
      receipt.views.push({ route, width, shot, ...measure, pageErrors });
      console.log(`${route} @ ${width}: main=${measure.mainCount} id=${measure.mainId} overflow=${measure.horizontalOverflowPx}`);
      await page.close();
    }
    await context.close();
  }
} finally {
  await browser.close();
}
await writeFile(path.join(out, "receipt.json"), `${JSON.stringify(receipt, null, 2)}\n`);
console.log(`wrote ${receipt.views.length} views to ${out}`);
