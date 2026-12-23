// VERIFIED-history (D-553): 1280/390 captures from the production build with fictional data.
// The owner page stubs tRPC auth.me (signed in) and GET /api/verified-history/me; the public
// page stubs GET /api/verified-history/public/:token. Nothing leaves 127.0.0.1.
// Usage: pnpm build && node design/goal-ui/captures/verified-history/capture.mjs
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { chromium } from "playwright";

const root = resolve(import.meta.dirname, "../../../..");
const publicRoot = join(root, "dist/public");
const outDir = import.meta.dirname;
mkdirSync(outDir, { recursive: true });
const token = "a".repeat(32);
const ENTRIES = [
  { companyName: "Example Works", verifiedFrom: "2023-01-10", verifiedUntil: null },
  { companyName: "Cedar Labs", verifiedFrom: "2021-04-01", verifiedUntil: "2022-12-31" },
];
const ME_NONE = { entries: ENTRIES, share: { status: "none", url: null, expiresAt: null } };
const ME_ACTIVE = { entries: ENTRIES, share: { status: "active", url: `https://skipwait.me/history/${token}`, expiresAt: "2027-01-17T10:00:00.000Z" } };
const PUBLIC = { entries: ENTRIES };
const SIGNED_IN = { id: 11, name: "Asha Example", email: "asha@example.org", role: "user", loginMethod: "otp_work_email", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z", lastSignedIn: "2026-12-18T09:00:00.000Z" };
const mime = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".woff2": "font/woff2", ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp", ".ico": "image/x-icon" };

const server = createServer((req, res) => {
  const url = new URL(req.url, "http://127.0.0.1");
  let file = join(publicRoot, decodeURIComponent(url.pathname));
  if (!existsSync(file) || statSync(file).isDirectory()) {
    if (extname(url.pathname)) { res.writeHead(404).end(); return; }
    file = join(publicRoot, "index.html");
  }
  res.writeHead(200, { "Content-Type": mime[extname(file)] ?? "application/octet-stream" }).end(readFileSync(file));
});
await new Promise(done => server.listen(0, "127.0.0.1", done));
const origin = `http://127.0.0.1:${server.address().port}`;

const STATES = [
  { name: "owner", path: "/verified-history", screen: "verified-history", wait: "button:has-text('Create share link')", route: () => ME_NONE },
  { name: "active", path: "/verified-history", screen: "verified-history", wait: "input#verified-history-share-url", route: () => ME_ACTIVE },
  { name: "public", path: `/history/${token}`, screen: "verified-history-public", wait: "h2:has-text('Example Works')", route: () => PUBLIC },
];
const browser = await chromium.launch();
const report = [];
try {
  for (const [width, height] of [[1280, 900], [390, 844]]) {
    for (const state of STATES) {
      const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, serviceWorkers: "block" });
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", error => errors.push(String(error)));
      await page.route("**/*", route => {
        const url = new URL(route.request().url());
        if (url.origin !== origin) return route.abort();
        if (url.pathname.startsWith("/api/trpc/")) {
          const procedures = url.pathname.slice("/api/trpc/".length).split(",");
          return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(procedures.map(proc => ({ result: { data: { json: proc === "auth.me" ? SIGNED_IN : null } } }))) });
        }
        if (url.pathname === "/api/verified-history/me" && state.name !== "public") return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(state.route()) });
        if (url.pathname === `/api/verified-history/public/${token}` && state.name === "public") return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(state.route()) });
        if (url.pathname.startsWith("/api/")) return route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: "not_found" }) });
        return route.continue();
      });
      await page.goto(`${origin}${state.path}`, { waitUntil: "domcontentloaded", timeout: 60_000 });
      await page.waitForSelector(`[data-skipwait-screen="${state.screen}"] h1`, { state: "visible", timeout: 30_000 });
      await page.waitForSelector(state.wait, { state: "visible", timeout: 30_000 });
      await page.evaluate(() => document.fonts.ready);
      const info = await page.evaluate(screen => {
        const root = document.querySelector(`[data-skipwait-screen="${screen}"]`);
        const primaries = Array.from(document.querySelectorAll("[data-g-primary]"));
        const regions = Array.from(document.querySelectorAll('section[aria-labelledby="goal-next-step-heading"]'));
        return {
          heading: root?.querySelector("h1")?.textContent?.trim() ?? "",
          text: root?.textContent?.replace(/\s+/g, " ").trim() ?? "",
          primaries: primaries.map(node => node.textContent?.trim() ?? ""),
          nextSteps: regions.length,
          overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          documentHeight: document.documentElement.scrollHeight,
        };
      }, state.screen);
      const file = `${state.name}-${width}.png`;
      await page.screenshot({ path: join(outDir, file), fullPage: true, animations: "disabled" });
      const row = { width, height, state: state.name, file, errors, ...info };
      report.push(row);
      console.log(`${state.name} @${width}: heading=${JSON.stringify(info.heading)} primaries=${JSON.stringify(info.primaries)} nextSteps=${info.nextSteps} overflow=${info.overflowX} errors=${errors.length}`);
      assert.ok(errors.length === 0, `${state.name} @${width} page errors: ${errors.join(" | ")}`);
      assert.ok(info.overflowX <= 0, `${state.name} @${width} overflows horizontally by ${info.overflowX}px`);
      if (state.name !== "public") {
        assert.equal(info.nextSteps, 1, `${state.name} @${width} expected one next-step block`);
        assert.equal(info.primaries.length, 1, `${state.name} @${width} expected one primary action`);
      }
      assert.ok(info.heading.length > 0, `${state.name} @${width} missing h1`);
      await context.close();
    }
  }
} finally {
  await browser.close();
  await new Promise(done => server.close(done));
}
writeFileSync(join(outDir, "results.json"), `${JSON.stringify({ head: process.env.GITHUB_SHA ?? null, report }, null, 2)}\n`);
