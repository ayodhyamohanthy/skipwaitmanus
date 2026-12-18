// A11Y-public-one-main captures: serves the production build (dist/public) on
// 127.0.0.1 and records each of the four routes at 1280 and 390: the single
// <main> landmark, that it holds the page h1, horizontal overflow, page errors
// and a full-page screenshot. Run after `pnpm build`:
//   node design/goal-ui/captures/a11y-public-one-main/capture.mjs
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync, readFileSync, statSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const out = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(repo, "dist/public");
assert.ok(existsSync(path.join(root, "index.html")), "Run `pnpm build` first (dist/public is missing)");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
};

function fileFor(urlPath) {
  const clean = decodeURIComponent(urlPath.split("?")[0]);
  const rel = path.normalize(clean).replace(/^([/\\])+/, "");
  const direct = path.join(root, rel);
  assert.ok(direct.startsWith(root), "path must stay inside dist/public");
  if (existsSync(direct) && statSync(direct).isFile()) return direct;
  if (existsSync(`${direct}.html`)) return `${direct}.html`;
  return null;
}

const server = createServer((req, res) => {
  const urlPath = (req.url ?? "/").split("?")[0];
  if (urlPath.startsWith("/api/")) {
    res.writeHead(404, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
    res.end(JSON.stringify({ error: "not_available" }));
    return;
  }
  const file = fileFor(urlPath) ?? path.join(root, "index.html");
  if (!existsSync(file)) {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    res.end("not found");
    return;
  }
  res.writeHead(200, { "content-type": MIME[path.extname(file)] ?? "application/octet-stream", "cache-control": "no-store" });
  res.end(readFileSync(file));
});

await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const { port } = server.address();
const origin = `http://127.0.0.1:${port}`;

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
      return url.origin === origin ? route.continue() : route.abort("blockedbyclient");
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
  await new Promise(resolve => server.close(resolve));
}
await mkdir(out, { recursive: true });
await writeFile(path.join(out, "receipt.json"), `${JSON.stringify(receipt, null, 2)}\n`);
console.log(`wrote ${receipt.views.length} views to ${out}`);
