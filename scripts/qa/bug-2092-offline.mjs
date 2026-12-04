#!/usr/bin/env node
// Refs #2092. Run `pnpm build`, then `node scripts/qa/bug-2092-offline.mjs <capture-directory>`.
// Serves only the built public files on loopback; no credentials, database or remote writes.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const publicRoot = fileURLToPath(new URL("../../dist/public/", import.meta.url));
const output = path.resolve(process.argv[2] ?? "artifacts/bug-2092-offline");
await readFile(path.join(publicRoot, "sw.js"));
await mkdir(output, { recursive: true });
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".webmanifest": "application/manifest+json" };
const server = createServer(async (request, response) => {
  const pathname = new URL(request.url, "http://localhost").pathname;
  if (!["GET", "HEAD"].includes(request.method) || pathname.startsWith("/api/")) {
    response.writeHead(401, { "Content-Type": "application/json" }).end('{"error":"signed out local fixture"}');
    return;
  }
  try {
    const filename = pathname === "/" || !path.extname(pathname) ? "index.html" : pathname.slice(1);
    const target = path.resolve(publicRoot, filename);
    assert(target.startsWith(publicRoot), "Public files only");
    const content = await readFile(target);
    response.writeHead(200, { "Content-Type": types[path.extname(filename)] ?? "application/octet-stream", "Cache-Control": "no-store" }).end(content);
  } catch { response.writeHead(404).end(); }
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const address = server.address();
assert(address && typeof address === "object");
const origin = `http://127.0.0.1:${address.port}`;
const browser = await chromium.launch({ headless: true });
const results = [];
try {
  for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 800 }]) {
    const context = await browser.newContext({ viewport, serviceWorkers: "allow" });
    const page = await context.newPage();
    const errors = [], failedAssets = [];
    let disconnected = false;
    page.on("pageerror", error => errors.push(error.name));
    page.on("requestfailed", request => { const pathname = new URL(request.url()).pathname; if (disconnected && pathname.startsWith("/assets/")) failedAssets.push(pathname); });
    try {
      await page.goto(origin, { waitUntil: "networkidle" });
      await page.evaluate(() => Promise.race([navigator.serviceWorker.ready, new Promise((_, reject) => setTimeout(() => reject(Error("worker unavailable")), 20000))]));
      await page.reload({ waitUntil: "networkidle" });
      assert(await page.evaluate(() => Boolean(navigator.serviceWorker.controller)), "Worker controls the page");
      const cached = await page.evaluate(async () => (await Promise.all((await caches.keys()).map(async name => (await (await caches.open(name)).keys()).map(request => new URL(request.url).pathname)))).flat());
      assert(cached.some(url => /\/GoalOffline-[^/]+\.js$/.test(url)), "Lazy offline screen is precached on the first visit");
      assert(!cached.some(url => url.startsWith("/api/")), "No private responses are cached");
      disconnected = true;
      await context.setOffline(true);
      const started = Date.now();
      const response = await page.reload({ waitUntil: "domcontentloaded" });
      assert.equal(response?.status(), 200);
      await page.getByRole("heading", { name: "You're offline.", exact: true }).waitFor({ timeout: 10000 });
      const readyMs = Date.now() - started;
      assert(new URL(page.url()).pathname === "/offline", "Offline fallback reached");
      const retry = page.getByRole("button", { name: "Try again", exact: true });
      assert(await retry.isEnabled());
      await page.keyboard.press("Tab");
      assert(await retry.evaluate(button => document.activeElement === button), "Retry is keyboard reachable");
      assert(!(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)), "No horizontal overflow");
      await page.screenshot({ path: path.join(output, `offline-${viewport.width}.png`), fullPage: true });
      disconnected = false;
      await context.setOffline(false);
      await Promise.all([page.waitForURL(`${origin}/`), page.keyboard.press("Enter")]);
      await page.waitForLoadState("networkidle");
      assert.equal(await page.locator('[data-skipwait-screen="offline"]').count(), 0, "Reconnect retry restores the original page");
      assert.deepEqual(failedAssets, []);
      assert.deepEqual(errors, []);
      results.push({ width: viewport.width, passed: true, readyMs, cachedAssets: cached.length, failedAssets, pageErrors: errors, keyboardRetry: true, reconnect: true });
      console.log(JSON.stringify(results.at(-1)));
    } finally { await context.setOffline(false); await context.close(); }
  }
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
  await writeFile(path.join(output, "results.json"), `${JSON.stringify(results, null, 2)}\n`);
}
