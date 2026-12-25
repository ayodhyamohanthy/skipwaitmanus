// PERF-jobs-lcp (D-738, Refs #3528): local slow-4G measurement of /jobs at 390 on a production build.
// Serves dist/public with Brotli-5 assets, the built jobs-shell.html for /jobs, and proxies public GET
// /api/* reads to the live API. Same throttle and selectors as scripts/live-qa-network.mjs.
import { createServer } from "node:http";
import { readFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { brotliCompressSync, constants as zlibConstants } from "node:zlib";
import { chromium } from "playwright";
import { onRequest } from "../../../../functions/jobs/index.ts";

const ROOT = resolve(import.meta.dirname, "../../../..");
const DIST = join(ROOT, "dist/public");
const OUT = import.meta.dirname;
const API_ORIGIN = process.env.PERF_API_ORIGIN || "https://skipwait.me";
const PORT = Number(process.env.PERF_PORT || 4179);
const SAMPLES = Number(process.env.PERF_SAMPLES || 3);
// D-925: emulate the cold /api/jobs/results read (the live container's first answer takes 5-8 s) so the
// streamed response's wait on the API is deterministic in the local A/B.
const API_DELAY_MS = Number(process.env.PERF_API_DELAY_MS || 0);
const LABEL = `${API_DELAY_MS > 0 ? `-cold${API_DELAY_MS}` : ""}${process.env.PERF_LABEL ? `-${process.env.PERF_LABEL}` : ""}`;
const WIDTHS = [{ width: 390, height: 844 }, { width: 1280, height: 900 }];

/** Resolve after API_DELAY_MS for the /api/jobs/results read only; honour the read's abort signal. */
function delayJobsResults(input, signal) {
  if (!(API_DELAY_MS > 0) || new URL(String(input), `http://127.0.0.1:${PORT}`).pathname !== "/api/jobs/results") return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(new DOMException("Aborted", "AbortError")); return; }
    const onAbort = () => { clearTimeout(timer); reject(new DOMException("Aborted", "AbortError")); };
    const timer = setTimeout(() => { signal?.removeEventListener?.("abort", onAbort); resolve(); }, API_DELAY_MS);
    signal?.addEventListener?.("abort", onAbort, { once: true });
  });
}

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
      await delayJobsResults(url.pathname);
      const upstream = await fetch(`${API_ORIGIN}${url.pathname}${url.search}`, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(15000) });
      const body = Buffer.from(await upstream.arrayBuffer());
      res.writeHead(upstream.status, { "content-type": upstream.headers.get("content-type") || "application/json", "cache-control": "no-store" });
      res.end(body);
      return;
    }
    if (url.pathname === "/jobs" && (req.method === "GET" || req.method === "HEAD")) {
      // D-744: run the real Pages Function so the measurement includes the streamed shell and injected list.
      const shellHtml = readFileSync(join(DIST, "jobs-shell.html"), "utf8");
      const indexHtml = readFileSync(join(DIST, "index.html"), "utf8");
      const request = new Request(`http://127.0.0.1:${PORT}/jobs${url.search}`, { method: req.method });
      const response = await onRequest({
        request,
        env: {
          ASSETS: { fetch: async () => new Response(shellHtml, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } }) },
          API: { fetch: async (input, init) => {
            const target = new URL(String(input));
            await delayJobsResults(target.pathname + target.search, init?.signal ?? undefined);
            return fetch(`${API_ORIGIN}${target.pathname}${target.search}`, {
              ...init,
              headers: { ...(init?.headers ?? {}), accept: "application/json" },
            });
          } },
        },
        next: async () => new Response(indexHtml, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } }),
      });
      const headers = {};
      response.headers.forEach((value, key) => { headers[key] = value; });
      res.writeHead(response.status, headers);
      res.flushHeaders();
      if (req.method === "HEAD" || !response.body) { res.end(); return; }
      const reader = response.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        res.write(Buffer.from(value));
      }
      res.end();
      return;
    }
    const path = url.pathname === "/" ? "/index.html" : url.pathname;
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
      window.__networkCommit = null;
      new PerformanceObserver(list => { for (const item of list.getEntries()) { window.__networkLcp = item.startTime; window.__networkLcpElement = item.element ? `${item.element.tagName}:${(item.element.textContent || "").trim().slice(0, 60)}` : null; } }).observe({ type: "largest-contentful-paint", buffered: true });
    });
    const failed = [];
    let docTiming = null;
    page.on("response", r => {
      if (r.status() >= 400) failed.push(`${r.status()} ${new URL(r.url()).pathname}`);
      if (new URL(r.url()).pathname === "/jobs") {
        try {
          const timing = r.request().timing();
          docTiming = { ttfbMs: Math.round(timing.responseStart), responseEndMs: Math.round(timing.responseEnd) };
        } catch { /* timing unavailable */ }
      }
    });
    const trace = [];
    if (process.env.PERF_TRACE === "1" && viewport.width === 390 && sample === 1) {
      const reqs = new Map();
      page.on("request", r => reqs.set(r, { url: r.url(), method: r.method(), start: Date.now() }));
      page.on("requestfinished", async r => { const e = reqs.get(r); if (!e) return; e.end = Date.now(); try { const s = await r.sizes(); e.bytes = s.responseBodySize; } catch {} });
      page.on("requestfailed", r => { const e = reqs.get(r); if (e) { e.end = Date.now(); e.failed = r.failure()?.errorText; } });
      page.on("close", () => {});
      globalThis.__trace = { reqs, trace };
    }
    const started = Date.now();
    const response = await page.goto(`${ORIGIN}/jobs`, { waitUntil: "domcontentloaded", timeout: 45000 });
    const selector = 'form[role="search"] button[type="submit"], [data-g-primary="true"]';
    let commit = null;
    try {
      await page.waitForFunction(sel => [...document.querySelectorAll(sel)].some(element => {
        const style = getComputedStyle(element), rect = element.getBoundingClientRect();
        const ready = rect.width > 0 && rect.height > 0 && style.visibility !== "hidden" && style.display !== "none"
          && !element.matches(':disabled, [aria-disabled="true"], [aria-busy="true"]');
        if (ready && window.__networkCommit === null) window.__networkCommit = performance.now();
        return ready;
      }), selector, { timeout: 30000, polling: 50 });
      commit = await page.evaluate(() => window.__networkCommit === null ? null : Math.round(window.__networkCommit));
    } catch { /* recorded as null */ }
    await page.waitForTimeout(4000);
    const lcp = await page.evaluate(() => window.__networkLcp === null ? null : Math.round(window.__networkLcp));
    const lcpElement = await page.evaluate(() => window.__networkLcpElement);
    const text = await page.evaluate(() => document.body.innerText.replace(/\n+/g, " | ").slice(0, 500));
    const shot = join(OUT, `jobs-${viewport.width}${LABEL}-sample${sample}.png`);
    await page.screenshot({ path: shot, fullPage: false });
    results.push({ width: viewport.width, sample, status: response?.status() ?? null, ttfbMs: docTiming?.ttfbMs ?? null, responseEndMs: docTiming?.responseEndMs ?? null, lcpMs: lcp, lcpElement, commitMs: commit, failed: failed.slice(0, 6), elapsedMs: Date.now() - started, text });
    console.log(JSON.stringify(results[results.length - 1]));
    if (process.env.PERF_TRACE === "1" && viewport.width === 390 && sample === 1 && globalThis.__trace) {
      const list = [...globalThis.__trace.reqs.values()].map(e => ({ url: e.url.replace(ORIGIN, ""), method: e.method, start: e.start - started, end: e.end ? e.end - started : null, bytes: e.bytes, failed: e.failed })).sort((a, b) => a.start - b.start);
      for (const e of list) console.log(`${String(e.start).padStart(5)}-${String(e.end ?? "?").padStart(5)} ${String(e.bytes ?? "").padStart(7)} ${e.method} ${e.url.slice(0, 100)}${e.failed ? " FAILED " + e.failed : ""}`);
    }
    await context.close();
  }
}
await browser.close();
server.close();
mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, `results${LABEL}.json`), JSON.stringify({ origin: ORIGIN, api: API_ORIGIN, apiDelayMs: API_DELAY_MS, results }, null, 2));
