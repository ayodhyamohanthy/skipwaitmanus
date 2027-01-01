// PERF-jobs-lcp-live (D-925, Refs #3633): measure the live /jobs waterfall at 390 under the same
// throttle, selectors and network guard as scripts/live-qa-network.mjs, and record where the time goes.
// Usage: node design/goal-ui/captures/perf-jobs-lcp/live.mjs [route] [samples]
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";

const ORIGIN = process.env.PERF_ORIGIN || "https://skipwait.me";
const ROUTES = (process.env.PERF_ROUTES || "/jobs,/explore").split(",").map(route => route.trim()).filter(Boolean);
const WIDTH = Number(process.env.PERF_WIDTH || 390);
const HEIGHT = WIDTH === 390 ? 844 : 900;
const SAMPLES = Number(process.env.PERF_SAMPLES || 3);
const OUT = import.meta.dirname;
const SELECTOR = 'form[role="search"] button[type="submit"], [data-g-primary="true"]';

async function guard(context) {
  await context.route("**/*", async route => {
    const request = route.request();
    let allow = false;
    try {
      const url = new URL(request.url());
      const pathname = decodeURIComponent(url.pathname);
      const safe = !/(?:^|\/)(?:admin|payments?|checkout|chargebee)(?:\/|$)/i.test(pathname);
      allow = safe && ["http:", "https:"].includes(url.protocol) && !url.username && !url.password
        && ["GET", "HEAD", "OPTIONS"].includes(request.method()) && (!request.isNavigationRequest() || url.origin === ORIGIN);
    } catch { allow = false; }
    await (allow ? route.continue() : route.abort());
  });
}

const browser = await chromium.launch({ headless: true });
const rows = [];
for (const route of ROUTES) {
  for (let sample = 1; sample <= SAMPLES; sample += 1) {
    const context = await browser.newContext({ viewport: { width: WIDTH, height: HEIGHT }, serviceWorkers: "block" });
    await guard(context);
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
    const started = performance.now();
    const response = await page.goto(`${ORIGIN}${route}`, { waitUntil: "domcontentloaded", timeout: 60000 });
    let commit = null;
    try {
      await page.waitForFunction(selector => [...document.querySelectorAll(selector)].some(element => {
        const style = getComputedStyle(element), rect = element.getBoundingClientRect();
        const ready = rect.width > 0 && rect.height > 0 && style.visibility !== "hidden" && style.display !== "none"
          && !element.matches(':disabled, [aria-disabled="true"], [aria-busy="true"]');
        if (ready && window.__networkCommit === null) window.__networkCommit = performance.now();
        return ready;
      }), SELECTOR, { timeout: 45000, polling: 50 });
      commit = await page.evaluate(() => window.__networkCommit === null ? null : Math.round(window.__networkCommit));
    } catch { /* recorded as null */ }
    await page.waitForTimeout(4000);
    const measured = await page.evaluate(() => ({
      lcpMs: window.__networkLcp === null ? null : Math.round(window.__networkLcp),
      lcpElement: window.__networkLcpElement,
      commitMs: window.__networkCommit === null ? null : Math.round(window.__networkCommit),
      nav: (() => {
        const entry = performance.getEntriesByType("navigation")[0];
        return entry ? { ttfbMs: Math.round(entry.responseStart), responseEndMs: Math.round(entry.responseEnd), domContentLoadedMs: Math.round(entry.domContentLoadedEventEnd), loadMs: Math.round(entry.loadEventEnd), transferBytes: entry.transferSize, decodedBytes: entry.decodedBodySize } : null;
      })(),
      resources: performance.getEntriesByType("resource").map(entry => ({
        name: entry.name.replace(location.origin, ""),
        type: entry.initiatorType,
        startMs: Math.round(entry.startTime),
        durationMs: Math.round(entry.duration),
        transferBytes: entry.transferSize,
        decodedBytes: entry.decodedBodySize,
      })).sort((a, b) => a.startMs - b.startMs),
    }));
    const row = { route, width: WIDTH, sample, status: response?.status() ?? null, elapsedMs: Math.round(performance.now() - started), ...measured };
    rows.push(row);
    console.log(JSON.stringify({ route, width: WIDTH, sample, status: row.status, lcpMs: row.lcpMs, lcpElement: row.lcpElement, commitMs: row.commitMs, ttfbMs: row.nav?.ttfbMs }));
    if (sample === 1) {
      console.log(`  nav ${JSON.stringify(row.nav)}`);
      for (const resource of row.resources) {
        console.log(`  ${String(resource.startMs).padStart(5)}+${String(resource.durationMs).padStart(5)} ${String(resource.transferBytes).padStart(7)} ${resource.type} ${resource.name.slice(0, 90)}`);
      }
    }
    await context.close();
  }
}
await browser.close();
writeFileSync(join(OUT, `live-waterfall-${WIDTH}.json`), JSON.stringify({ origin: ORIGIN, routes: ROUTES, rows }, null, 2));
