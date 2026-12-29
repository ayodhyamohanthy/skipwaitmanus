// PERF-explore-company-lcp: live slow-4G probe of /explore/wipro at 390 with the same throttle and selector
// as scripts/live-qa-network.mjs. Prints the waterfall for the first sample.
import { chromium } from "playwright";

const ORIGIN = process.env.PERF_ORIGIN || "https://skipwait.me";
const ROUTE = process.env.PERF_ROUTE || "/explore/wipro";
const WIDTH = Number(process.env.PERF_WIDTH || 390);
const HEIGHT = Number(process.env.PERF_HEIGHT || 844);

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: WIDTH, height: HEIGHT }, serviceWorkers: "block" });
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
  new PerformanceObserver(list => {
    for (const item of list.getEntries()) {
      window.__networkLcp = item.startTime;
      window.__networkLcpElement = item.element ? `${item.element.tagName}:${(item.element.textContent || "").trim().slice(0, 60)}` : null;
    }
  }).observe({ type: "largest-contentful-paint", buffered: true });
});
const reqs = new Map();
const started = Date.now();
page.on("request", r => reqs.set(r, { url: r.url(), method: r.method(), start: Date.now() }));
page.on("requestfinished", async r => {
  const e = reqs.get(r);
  if (!e) return;
  e.end = Date.now();
  try { const s = await r.sizes(); e.bytes = s.responseBodySize; } catch { /* sizes unavailable */ }
});
page.on("requestfailed", r => {
  const e = reqs.get(r);
  if (e) { e.end = Date.now(); e.failed = r.failure()?.errorText; }
});
const response = await page.goto(`${ORIGIN}${ROUTE}`, { waitUntil: "domcontentloaded", timeout: 45000 });
let commit = null;
try {
  await page.waitForFunction(sel => [...document.querySelectorAll(sel)].some(element => {
    const style = getComputedStyle(element), rect = element.getBoundingClientRect();
    const ready = rect.width > 0 && rect.height > 0 && style.visibility !== "hidden" && style.display !== "none"
      && !element.matches(':disabled, [aria-disabled="true"], [aria-busy="true"]');
    if (ready && window.__networkCommit === null) window.__networkCommit = performance.now();
    return ready;
  }), '[data-g-primary="true"]', { timeout: 45000, polling: 50 });
  commit = await page.evaluate(() => window.__networkCommit === null ? null : Math.round(window.__networkCommit));
} catch { /* recorded as null */ }
await page.waitForTimeout(4000);
const measured = await page.evaluate(() => ({
  lcpMs: window.__networkLcp === null ? null : Math.round(window.__networkLcp),
  lcpElement: window.__networkLcpElement,
  preloads: document.querySelectorAll('link[rel="modulepreload"]').length,
  commitMs: window.__networkCommit === null ? null : Math.round(window.__networkCommit),
  text: document.body.innerText.replace(/\n+/g, " | ").slice(0, 300),
}));
console.log(JSON.stringify({ route: ROUTE, origin: ORIGIN, status: response?.status() ?? null, ...measured, commit }));
const list = [...reqs.values()].map(e => ({ url: e.url.replace(ORIGIN, ""), method: e.method, start: e.start - started, end: e.end ? e.end - started : null, bytes: e.bytes, failed: e.failed })).sort((a, b) => a.start - b.start);
for (const e of list) console.log(`${String(e.start).padStart(5)}-${String(e.end ?? "?").padStart(5)} ${String(e.bytes ?? "").padStart(7)} ${e.method} ${e.url.slice(0, 100)}${e.failed ? " FAILED " + e.failed : ""}`);
await browser.close();
