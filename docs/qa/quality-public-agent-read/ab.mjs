// Paired A/B for QUALITY-public-agent-read; see docs/qa/quality-public-agent-read.md.
// QUALITY-public-agent-read A/B: A = home shell (today's live fallback), B = the page's own prerendered HTML.
// Usage: node ab.mjs <worktree> <outFile> <runs>
import http from "node:http";
import zlib from "node:zlib";
import { createRequire } from "node:module";
import { readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
const [worktree, outFile, runsArg] = process.argv.slice(2);
const runs = Number(runsArg || 2);
const require = createRequire(path.join(worktree, "package.json"));
const { chromium } = require("playwright");
const net = await import(pathToFileURL(path.join(worktree, "scripts/liveQaNetwork.mjs")).href);
const root = path.join(worktree, "dist/public");
const ROUTES = ["/help","/guidelines","/safety","/report","/suggest-company","/for-companies","/developers","/app-states","/emails","/sign-in","/offline","/verify","/reviewer-sign-in","/forgot-password","/reset-password"];
const TYPES = { ".js": "text/javascript", ".css": "text/css", ".html": "text/html; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".json": "application/json", ".webmanifest": "application/manifest+json", ".ico": "image/x-icon", ".txt": "text/plain" };
async function exists(p) { try { return (await stat(p)).isFile(); } catch { return false; } }
function server(mode) {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://x");
    if (url.pathname.startsWith("/api/")) { res.writeHead(404, { "content-type": "application/json" }); return res.end('{"error":"not_found"}'); }
    let file = path.join(root, url.pathname);
    if (!(await exists(file))) {
      const own = path.join(root, url.pathname.replace(/\/$/, "") + ".html");
      file = mode === "B" && ROUTES.includes(url.pathname) && (await exists(own)) ? own : path.join(root, "index.html");
    }
    const body = await readFile(file), ext = path.extname(file);
    const zip = process.env.GZIP === "1" && /gzip/.test(req.headers["accept-encoding"] ?? "") && [".js", ".css", ".html", ".svg", ".json"].includes(ext);
    res.writeHead(200, { "content-type": TYPES[ext] ?? "application/octet-stream", ...(zip ? { "content-encoding": "gzip" } : {}) });
    res.end(zip ? zlib.gzipSync(body) : body);
  });
}
const sA = server("A").listen(4801), sB = server("B").listen(4802);
const browser = await chromium.launch();
async function measure(port, route) {
  const context = await browser.newContext({ viewport: net.PHONE, serviceWorkers: "block" });
  const page = await context.newPage();
  await net.throttleSlow4G(await context.newCDPSession(page));
  await page.addInitScript(() => {
    window.__lcp = null; window.__fcp = null; window.__h1AtFcp = null;
    new PerformanceObserver(l => { for (const e of l.getEntries()) window.__lcp = e.startTime; }).observe({ type: "largest-contentful-paint", buffered: true });
    new PerformanceObserver(l => { for (const e of l.getEntries()) if (e.name === "first-contentful-paint") { window.__fcp = e.startTime; window.__h1AtFcp = document.querySelector("h1")?.textContent?.trim() ?? null; } }).observe({ type: "paint", buffered: true });
  });
  const t0 = Date.now();
  await page.goto(`http://127.0.0.1:${port}${route}`, { waitUntil: "load", timeout: 90_000 });
  await page.waitForTimeout(4000);
  const r = await page.evaluate(() => ({ lcpMs: window.__lcp && Math.round(window.__lcp), fcpMs: window.__fcp && Math.round(window.__fcp), h1AtFcp: window.__h1AtFcp, h1: document.querySelector("h1")?.textContent?.trim() ?? null, title: document.title }));
  await context.close();
  return r;
}
const results = [];
for (const route of ROUTES) for (let i = 0; i < runs; i++) for (const [mode, port] of [["A", 4801], ["B", 4802]].filter(([m]) => (process.env.MODES ?? "AB").includes(m))) {
  const r = await measure(port, route);
  results.push({ route, mode, run: i + 1, ...r });
  process.stderr.write(`${mode} ${route} #${i + 1}: FCP ${r.fcpMs} LCP ${r.lcpMs} h1@FCP=${JSON.stringify(r.h1AtFcp)} title=${JSON.stringify(r.title)}\n`);
}
await browser.close(); sA.close(); sB.close();
await writeFile(outFile, JSON.stringify({ note: "local production build, no proxy, scripts/liveQaNetwork.mjs slow-4G at 390x844; A = home shell, B = own HTML", gzip: process.env.GZIP === "1", results }, null, 1));
