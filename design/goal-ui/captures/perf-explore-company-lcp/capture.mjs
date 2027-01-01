// PERF-explore-company-lcp (D-925, Refs #3632): local slow-4G measurement of /explore/wipro at 390 on a
// production build. Serves dist/public with Brotli-5 assets, runs the real company SEO edge
// (src/companySeoEdge.ts -> shared/companySeoHtml.ts) against the live public company-seo document, and
// proxies public GET /api/* reads to the live API. Same throttle and selector as scripts/live-qa-network.mjs.
import { createServer } from "node:http";
import { readFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { brotliCompressSync, constants as zlibConstants } from "node:zlib";
import { chromium } from "playwright";
import { handleCompanySeoEdge } from "../../../../src/companySeoEdge.ts";
import { onRequest as companyPageOnRequest } from "../../../../functions/explore/[slug].ts";

const ROOT = resolve(import.meta.dirname, "../../../..");
const DIST = join(ROOT, "dist/public");
const OUT = import.meta.dirname;
const API_ORIGIN = process.env.PERF_API_ORIGIN || "https://skipwait.me";
const SLUG = process.env.PERF_SLUG || "wipro";
const PORT = Number(process.env.PERF_PORT || 4181);
const SAMPLES = Number(process.env.PERF_SAMPLES || 3);
const LABEL = process.env.PERF_LABEL || "local";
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

/** The company-seo edge uses Cloudflare's HTMLRewriter; this is the string equivalent for the shell it
 *  rewrites (remove the generic head tags, replace #root, append the head tags). */
function stringRewriter() {
  const ops = [];
  const strip = (pattern, flags = "gi") => text => text.replace(pattern, "");
  const handlers = new Map();
  const api = {
    on(selector, handler) { if (handler.element) ops.push({ selector, element: handler.element }); return api; },
    transform(response) {
      const run = async () => {
        let text = await response.text();
        for (const { selector, element } of ops) {
          if (selector === "title") text = strip(/<title>[^<]*<\/title>/g)(text);
          else if (selector === 'link[rel="canonical"]') text = strip(/<link\b[^>]*rel="canonical"[^>]*>/g)(text);
          else if (selector.startsWith("meta[")) {
            const attr = /^meta\[(name|property)="([^"]+)"\]$/.exec(selector);
            if (attr) text = strip(new RegExp(`<meta\\b[^>]*${attr[1]}="${attr[2].replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"[^>]*>`, "gi"))(text);
          } else if (selector === "script#skipwait-company-seo-data") text = strip(/<script\b[^>]*id="skipwait-company-seo-data"[^>]*>[\s\S]*?<\/script>/g)(text);
          else if (selector === "script[data-skipwait-jsonld]") text = strip(/<script\b[^>]*data-skipwait-jsonld[^>]*>[\s\S]*?<\/script>/g)(text);
          else if (selector === "div#root") {
            let inner = "";
            element({
              remove() {},
              setInnerContent(content, options) { inner = options?.html ? content : content.replace(/[&<>]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c])); },
              append(content, options) { inner += options?.html ? content : content; },
            });
            text = text.replace(/(<div\b[^>]*\bid\s*=\s*["']root["'][^>]*>)[\s\S]*?(<\/div>)/i, (_match, open, close) => `${open}${inner}${close}`);
          } else if (selector === "head") {
            let addition = "";
            element({
              remove() {},
              setInnerContent(content, options) { addition = options?.html ? content : content; },
              append(content, options) { addition += options?.html ? content : content; },
            });
            text = text.replace(/<\/head>/i, () => `${addition}</head>`);
          }
        }
        return text;
      };
      return new Response(new ReadableStream({
        async start(controller) {
          try { controller.enqueue(new TextEncoder().encode(await run())); controller.close(); }
          catch (error) { controller.error(error); }
        },
      }), { status: response.status, headers: response.headers });
    },
  };
  return api;
}

const appShell = readFileSync(join(DIST, "app-shell.html"), "utf8");
let serveDumped = false;
const companyDocumentCache = new Map();
async function companyDocument(slug) {
  if (!companyDocumentCache.has(slug)) {
    const response = await fetch(`${API_ORIGIN}/api/company-seo/directory/${encodeURIComponent(slug)}`, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(15000) });
    companyDocumentCache.set(slug, { status: response.status, body: await response.text() });
  }
  return companyDocumentCache.get(slug);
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
    if (/^\/explore\/[^/]+$/.test(url.pathname) && (req.method === "GET" || req.method === "HEAD")) {
      const slug = decodeURIComponent(url.pathname.split("/").pop() ?? "");
      const document = await companyDocument(slug);
      // Run the real company SEO edge so the measurement includes its document validation and rewrite.
      const response = await handleCompanySeoEdge(new Request(`https://skipwait.me${url.pathname}${url.search}`, { method: req.method }), {
        containerFetch: async input => {
          const target = input instanceof Request ? input.url : String(input);
          const docResponse = target.includes("/api/company-seo/directory/") ? document : await fetch(`${API_ORIGIN}${new URL(target).pathname}`, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(15000) }).then(async r => ({ status: r.status, body: await r.text() }));
          return new Response(docResponse.body, { status: docResponse.status, headers: { "content-type": "application/json" } });
        },
        // Production's origin is Pages: /explore/<slug> runs functions/explore/[slug].ts, whose API reads
        // go through the Pages service binding to the API Worker. Reproduce that path locally.
        // PERF_LEGACY_TEMPLATE=1 strips the shell-only marker to measure the before path on the same build.
        originFetch: async input => {
          let request = input instanceof Request ? input : new Request(String(input));
          if (process.env.PERF_LEGACY_TEMPLATE === "1") {
            const headers = new Headers(request.headers);
            headers.delete("x-skipwait-company-shell");
            request = new Request(request, { headers });
          }
          return companyPageOnRequest({
            request,
            params: { slug },
            env: {
              ASSETS: { fetch: async () => new Response(appShell, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } }) },
              API: { fetch: async (target, init) => {
                const targetUrl = new URL(target instanceof Request ? target.url : String(target));
                return fetch(`${API_ORIGIN}${targetUrl.pathname}${targetUrl.search}`, {
                  ...(init ?? {}),
                  headers: { ...(init?.headers ?? {}), accept: "application/json" },
                });
              } },
            },
            next: async () => new Response("not found", { status: 404 }),
          });
        },
        enabled: true,
        htmlRewriter: stringRewriter,
      });
      const headers = {};
      response.headers.forEach((value, key) => { headers[key] = value; });
      const body = Buffer.from(await response.arrayBuffer());
      if (process.env.PERF_DUMP_HTML && !serveDumped) { serveDumped = true; writeFileSync(process.env.PERF_DUMP_HTML, body); }
      res.writeHead(response.status, headers);
      res.end(body);
      return;
    }
    const path = url.pathname === "/" ? "/index.html" : url.pathname;
    // Serve clean prerendered routes (e.g. /explore -> explore.html) and static assets.
    const clean = path.endsWith("/") ? `${path}html` : `${path}.html`;
    const found = asset(path) || asset(clean) || asset("/index.html");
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
    const routePath = `/explore/${SLUG}`;
    page.on("response", r => {
      if (r.status() >= 400) failed.push(`${r.status()} ${new URL(r.url()).pathname}`);
      if (new URL(r.url()).pathname === routePath) {
        try {
          const timing = r.request().timing();
          docTiming = { ttfbMs: Math.round(timing.responseStart), responseEndMs: Math.round(timing.responseEnd) };
        } catch { /* timing unavailable */ }
      }
    });
    const reqs = new Map();
    const tracing = sample === 1 && viewport.width === 390;
    if (tracing) {
      page.on("request", r => reqs.set(r, { url: r.url(), method: r.method(), start: Date.now() }));
      page.on("requestfinished", async r => { const e = reqs.get(r); if (!e) return; e.end = Date.now(); try { const s = await r.sizes(); e.bytes = s.responseBodySize; } catch { /* sizes unavailable */ } });
      page.on("requestfailed", r => { const e = reqs.get(r); if (e) { e.end = Date.now(); e.failed = r.failure()?.errorText; } });
    }
    const started = Date.now();
    const response = await page.goto(`${ORIGIN}${routePath}`, { waitUntil: "domcontentloaded", timeout: 45000 });
    const selector = '[data-g-primary="true"]';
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
    const shot = join(OUT, `${LABEL}-${viewport.width}-sample${sample}.png`);
    if (process.env.PERF_SCREENSHOTS !== "0") await page.screenshot({ path: shot, fullPage: false });
    results.push({ label: LABEL, width: viewport.width, sample, status: response?.status() ?? null, ttfbMs: docTiming?.ttfbMs ?? null, responseEndMs: docTiming?.responseEndMs ?? null, lcpMs: lcp, lcpElement, commitMs: commit, failed: failed.slice(0, 6), elapsedMs: Date.now() - started, preloads: await page.evaluate(() => document.querySelectorAll('link[rel="modulepreload"]').length), text });
    console.log(JSON.stringify(results[results.length - 1]));
    if (tracing) {
      const list = [...reqs.values()].map(e => ({ url: e.url.replace(ORIGIN, ""), method: e.method, start: e.start - started, end: e.end ? e.end - started : null, bytes: e.bytes, failed: e.failed })).sort((a, b) => a.start - b.start);
      for (const e of list) console.log(`${String(e.start).padStart(5)}-${String(e.end ?? "?").padStart(5)} ${String(e.bytes ?? "").padStart(7)} ${e.method} ${e.url.slice(0, 100)}${e.failed ? " FAILED " + e.failed : ""}`);
      results[results.length - 1].waterfall = list;
    }
    await context.close();
  }
}
await browser.close();
server.close();
mkdirSync(OUT, { recursive: true });
const file = join(OUT, process.env.PERF_RESULTS || "results.json");
let previous = { results: [] };
if (process.env.PERF_APPEND === "1" && existsSync(file)) {
  try { previous = JSON.parse(readFileSync(file, "utf8")); } catch { previous = { results: [] }; }
}
writeFileSync(file, JSON.stringify({ origin: ORIGIN, api: API_ORIGIN, slug: SLUG, results: [...(previous.results ?? []), ...results] }, null, 2));
