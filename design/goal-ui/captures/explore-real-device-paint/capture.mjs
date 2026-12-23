// EXPLORE-real-device-paint (D-1168, issue #4994): local slow-4G measurement of /explore at 390 on a
// production build. Serves dist/public with Brotli-5 assets and proxies public GET /api/* reads to the
// live API. Same throttle and selector as scripts/live-qa-network.mjs and the device journey: open
// /explore?q=Wipro, wait for the company row, open the ask drawer, and record where the time and the
// requests go (the access read is signed-in only, so the local capture measures the signed-out page).
import { createServer } from "node:http";
import { readFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { brotliCompressSync, constants as zlibConstants } from "node:zlib";
import { chromium } from "playwright";

const ROOT = resolve(import.meta.dirname, "../../../..");
const DIST = join(ROOT, "dist/public");
const OUT = import.meta.dirname;
const API_ORIGIN = process.env.PERF_API_ORIGIN || "https://skipwait.me";
const PORT = Number(process.env.PERF_PORT || 4181);
const SAMPLES = Number(process.env.PERF_SAMPLES || 3);
const LABEL = process.env.PERF_LABEL ? `-${process.env.PERF_LABEL}` : "";
const WIDTHS = [{ width: 390, height: 844 }, { width: 1280, height: 900 }];

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".webmanifest": "application/manifest+json", ".txt": "text/plain; charset=utf-8" };
const compressed = new Map();
function asset(path) {
  const file = join(DIST, path.replace(/^\/+/, ""));
  if (!file.startsWith(DIST) || !existsSync(file)) return null;
  const ext = extname(file);
  const type = TYPES[ext] || "application/octet-stream";
  const raw = readFileSync(file);
  if (ext === ".js" || ext === ".css" || ext === ".html") {
    if (!compressed.has(file)) compressed.set(file, brotliCompressSync(raw, { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 5 } }));
    return { body: compressed.get(file), type, encoding: "br" };
  }
  return { body: raw, type, encoding: null };
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
    if (url.pathname.startsWith("/api/")) {
      if (req.method !== "GET" && req.method !== "HEAD") { res.writeHead(405); res.end(); return; }
      const upstream = await fetch(`${API_ORIGIN}${url.pathname}${url.search}`, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(15000) });
      const body = Buffer.from(await upstream.arrayBuffer());
      res.writeHead(upstream.status, { "content-type": upstream.headers.get("content-type") || "application/json", "cache-control": "no-store" });
      res.end(body);
      return;
    }
    // The Pages Function serves explore.html for /explore and /explore/<slug> (the prerendered shell), not the landing.
    const path = url.pathname === "/" ? "/index.html" : url.pathname === "/explore" || url.pathname.startsWith("/explore/") ? "/explore.html" : url.pathname;
    const found = asset(path) || asset("/index.html");
    if (!found) { res.writeHead(404); res.end("not found"); return; }
    const headers = { "content-type": found.type, "cache-control": "no-store" };
    if (found.encoding) headers["content-encoding"] = found.encoding;
    res.writeHead(200, headers);
    res.end(found.body);
  } catch (error) {
    res.writeHead(502); res.end(String(error));
  }
});
await new Promise(resolve => server.listen(PORT, "127.0.0.1", resolve));
const ORIGIN = `http://127.0.0.1:${PORT}`;

const browser = await chromium.launch({ headless: true });
const results = [];
for (const viewport of WIDTHS) {
  for (let sample = 1; sample <= SAMPLES; sample += 1) {
    const context = await browser.newContext({ viewport, serviceWorkers: "block" });
    const page = await context.newPage();
    const session = await context.newCDPSession(page);
    await session.send("Network.enable");
    await session.send("Network.setCacheDisabled", { cacheDisabled: true });
    await session.send("Network.emulateNetworkConditions", { offline: false, latency: 150, downloadThroughput: 200000, uploadThroughput: 93750, connectionType: "cellular4g" });
    await session.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    await page.addInitScript(() => {
      window.__networkLcp = null;
      window.__networkLcpElement = null;
      new PerformanceObserver(list => { for (const item of list.getEntries()) { window.__networkLcp = item.startTime; window.__networkLcpElement = item.element ? `${item.element.tagName}:${(item.element.textContent || "").trim().slice(0, 60)}` : null; } }).observe({ type: "largest-contentful-paint", buffered: true });
    });
    const requests = [];
    const trace = new Map();
    page.on("request", r => { const entry = { url: r.url(), method: r.method(), start: Date.now() }; requests.push(entry); trace.set(r, entry); });
    page.on("requestfinished", async r => { const entry = trace.get(r); if (!entry) return; entry.end = Date.now(); try { entry.bytes = (await r.sizes()).responseBodySize; } catch { /* sizes unavailable */ } });
    page.on("requestfailed", r => { const entry = trace.get(r); if (entry) { entry.end = Date.now(); entry.failed = r.failure()?.errorText; } });
    const started = Date.now();
    const response = await page.goto(`${ORIGIN}/explore?q=Wipro`, { waitUntil: "domcontentloaded", timeout: 45000 });
    const companyLink = page.locator('a[href="/explore/wipro"]').first();
    await companyLink.waitFor({ state: "visible", timeout: 30000 });
    const rowAt = Date.now() - started;
    const beforeClick = requests.length;
    await companyLink.click({ timeout: 15000 });
    const drawerParagraph = page.getByText("Referrers see your job link and reasons.", { exact: false }).first();
    await drawerParagraph.waitFor({ state: "visible", timeout: 30000 });
    const drawerAt = Date.now() - started;
    await page.waitForTimeout(1500);
    const measured = await page.evaluate(() => {
      const resources = performance.getEntriesByType("resource");
      const buckets = { assets: 0, api: 0, thirdParty: 0, images: 0 };
      let bytes = 0;
      for (const entry of resources) {
        let url;
        try { url = new URL(entry.name, location.href); } catch { continue; }
        if (url.origin === location.origin) {
          if (url.pathname.startsWith("/api/")) buckets.api += 1;
          else if (url.pathname.startsWith("/assets/")) buckets.assets += 1;
        } else buckets.thirdParty += 1;
        if (entry.initiatorType === "img" || /\.(png|jpe?g|svg|webp|avif|gif)$/i.test(url.pathname)) buckets.images += 1;
        bytes += entry.transferSize || 0;
      }
      return {
        lcpMs: window.__networkLcp === null ? null : Math.round(window.__networkLcp),
        lcpElement: window.__networkLcpElement,
        requests: resources.length,
        buckets,
        transferBytes: bytes,
      };
    });
    const afterClick = requests.slice(beforeClick).map(r => r.url.replace(ORIGIN, "").split("?")[0]);
    const row = { width: viewport.width, sample, status: response?.status() ?? null, rowAtMs: rowAt, drawerAtMs: drawerAt, drawerOpenMs: drawerAt - rowAt, afterClickRequests: afterClick.length, afterClickAssets: afterClick.filter(u => u.startsWith("/assets/")).length, ...measured };
    results.push(row);
    console.log(JSON.stringify(row));
    if (sample === 1) {
      const shot = join(OUT, `explore-${viewport.width}${LABEL}-drawer.png`);
      await page.screenshot({ path: shot, fullPage: false });
    }
    if (process.env.PERF_TRACE === "1" && sample === 1) {
      const list = [...trace.values()].map(e => ({ url: e.url.replace(ORIGIN, "").split("?")[0], start: e.start - started, end: e.end ? e.end - started : null, bytes: e.bytes, failed: e.failed })).sort((a, b) => a.start - b.start);
      for (const e of list) console.log(`${String(e.start).padStart(5)}-${String(e.end ?? "?").padStart(5)} ${String(e.bytes ?? "").padStart(7)} ${e.url.slice(0, 100)}${e.failed ? " FAILED " + e.failed : ""}`);
    }
    await context.close();
  }
}
await browser.close();
server.close();
mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, `results${LABEL}.json`), JSON.stringify({ origin: ORIGIN, api: API_ORIGIN, results }, null, 2));
