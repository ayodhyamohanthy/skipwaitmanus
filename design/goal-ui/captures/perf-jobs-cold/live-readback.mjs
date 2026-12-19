// PERF-jobs-cold (D-751, #3585, #3586): signed-out live readback at 390 and 1280.
// Checks the default /api/jobs/results edge-cache header, the company page's single jobs request
// after the location default settles, and records the timings. Same throttle as live-qa-network.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";

const ORIGIN = process.env.PERF_ORIGIN || "https://skipwait.me";
const OUT = import.meta.dirname;
const WIDTHS = [{ width: 390, height: 844 }, { width: 1280, height: 900 }];
const results = [];

async function throttle(session) {
  await session.send("Network.enable");
  await session.send("Network.setCacheDisabled", { cacheDisabled: true });
  await session.send("Network.emulateNetworkConditions", { offline: false, latency: 150, downloadThroughput: 200000, uploadThroughput: 93750, connectionType: "cellular4g" });
  await session.send("Emulation.setCPUThrottlingRate", { rate: 4 });
}

const browser = await chromium.launch({ headless: true });
for (const viewport of WIDTHS) {
  const context = await browser.newContext({ viewport, serviceWorkers: "block" });
  const page = await context.newPage();
  const session = await context.newCDPSession(page);
  await throttle(session);
  await page.addInitScript(() => {
    window.__lcp = null;
    new PerformanceObserver(list => { for (const item of list.getEntries()) window.__lcp = item.startTime; }).observe({ type: "largest-contentful-paint", buffered: true });
  });
  const requests = [];
  const responses = [];
  page.on("request", request => {
    const url = new URL(request.url());
    if (url.origin === ORIGIN && (url.pathname.startsWith("/api/companies/stripe/jobs") || url.pathname === "/api/locations/default" || url.pathname === "/api/jobs/results" || url.pathname === "/api/notifications")) {
      requests.push({ path: url.pathname + url.search, at: Date.now() });
    }
  });
  page.on("response", response => {
    const url = new URL(response.url());
    if (url.origin === ORIGIN && (url.pathname === "/api/jobs/results" || url.pathname.startsWith("/api/companies/stripe/jobs"))) {
      responses.push({ path: url.pathname + url.search, status: response.status(), edgeCache: response.headers()["x-edge-cache"] ?? null });
    }
  });

  const started = Date.now();
  const atMs = request => request.at - started;
  await page.goto(`${ORIGIN}/explore/stripe`, { waitUntil: "domcontentloaded", timeout: 45000 });
  let firstRowMs = null;
  try {
    await page.waitForFunction(() => [...document.querySelectorAll("main li h3, main li a")].some(element => element.getBoundingClientRect().height > 0), null, { timeout: 30000, polling: 50 });
    firstRowMs = Date.now() - started;
  } catch { /* recorded as null */ }
  await page.waitForTimeout(4000);
  const lcpMs = await page.evaluate(() => window.__lcp === null ? null : Math.round(window.__lcp));
  const companyJobs = requests.filter(request => request.path.startsWith("/api/companies/stripe/jobs"));
  const locationDefault = requests.filter(request => request.path === "/api/locations/default");
  const notifications = requests.filter(request => request.path === "/api/notifications");
  const screenshot = join(OUT, `live-explore-stripe-${viewport.width}.png`);
  await page.screenshot({ path: screenshot, fullPage: false });
  results.push({
    width: viewport.width, route: "/explore/stripe", status: "ok", lcpMs, firstRowMs,
    companyJobsRequests: companyJobs.map(request => ({ path: request.path, atMs: atMs(request) })),
    locationDefaultRequests: locationDefault.map(request => ({ path: request.path, atMs: atMs(request) })),
    notificationRequests: notifications.map(request => ({ path: request.path, atMs: atMs(request) })),
    companyJobsResponses: responses.filter(response => response.path.startsWith("/api/companies/stripe/jobs")),
    screenshot,
  });
  await context.close();
}
await browser.close();
mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, "live-readback.json"), JSON.stringify({ origin: ORIGIN, results }, null, 2));
for (const result of results) console.log(JSON.stringify(result));
