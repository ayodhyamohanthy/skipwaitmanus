// PERF-prerender-remount-lcp: live slow-4G probe of the listed public pages (read-only GET).
// Records the live release's git-commit meta, first-contentful-paint and every LCP entry so the
// pre-fix second paint (after createRoot replaces the prerendered DOM) is visible.
// Usage: node design/goal-ui/captures/perf-prerender-remount-lcp/live-probe.mjs <output file> [pairs390=1] [pairs1280=1]
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { chromium } from "playwright";
import { NETWORK_BUDGET, throttleSlow4G } from "../../../../scripts/liveQaNetwork.mjs";

const output = resolve(process.argv[2] ?? "/tmp/perf-prerender-live.json");
const pairs390 = Number(process.argv[3] ?? 1);
const pairs1280 = Number(process.argv[4] ?? 1);
const ROUTES = [
  "/how-to-ask-for-a-referral",
  "/cancellations",
  "/contact",
  "/skipwait-vs-job-boards",
  "/for-employees",
  "/how-to-get-a-referral-without-knowing-anyone",
  "/hi/job-referral-kaise-maange",
  "/pt-br/como-escolher-plataforma-de-indicacoes",
  "/referral-request-message-template",
].filter(route => !process.env.ROUTE_FILTER || process.env.ROUTE_FILTER.split(",").includes(route));

const browser = await chromium.launch();
const results = [];
for (const [width, pairs] of [[390, pairs390], [1280, pairs1280]]) {
  for (const route of ROUTES) {
    for (let sample = 1; sample <= pairs; sample++) {
      const viewport = { width, height: width === 390 ? 844 : 900 };
      const context = await browser.newContext({ viewport, locale: "en-US", serviceWorkers: "block" });
      const page = await context.newPage();
      await throttleSlow4G(await context.newCDPSession(page));
      await context.addInitScript(() => {
        window.__lcpEntries = [];
        window.__fcp = null;
        new PerformanceObserver(list => {
          for (const entry of list.getEntries()) {
            const el = entry.element;
            window.__lcpEntries.push({
              startTime: Math.round(entry.startTime),
              size: entry.size,
              tag: el ? el.tagName.toLowerCase() : null,
              text: el ? (el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 100) : null,
              rect: el && el.getBoundingClientRect ? (() => { const r = el.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) }; })() : null,
            });
          }
        }).observe({ type: "largest-contentful-paint", buffered: true });
        new PerformanceObserver(list => {
          for (const entry of list.getEntries()) if (entry.name === "first-contentful-paint") window.__fcp = Math.round(entry.startTime);
        }).observe({ type: "paint", buffered: true });
      });
      const result = { route, width, viewport, sample };
      try {
        result.status = (await page.goto(`https://skipwait.me${route}`, { waitUntil: "load", timeout: 120_000 }))?.status() ?? null;
        await page.waitForTimeout(2500);
        Object.assign(result, await page.evaluate(() => ({
          lcpMs: window.__lcpEntries.length ? window.__lcpEntries[window.__lcpEntries.length - 1].startTime : null,
          lcpEntries: window.__lcpEntries,
          fcpMs: window.__fcp,
          title: document.title,
          h1: document.querySelector("h1")?.textContent?.trim() ?? null,
          release: document.querySelector('meta[name="git-commit"]')?.content ?? null,
        })));
        result.verdict = Number.isFinite(result.lcpMs) && result.lcpMs <= NETWORK_BUDGET.lcpMs ? "GREEN" : "RED";
      } catch (error) {
        result.error = error instanceof Error ? error.message : String(error);
        result.verdict = "RED";
      }
      results.push(result);
      console.log(`${route} ${width}px #${sample}: ${result.verdict} FCP=${result.fcpMs ?? "?"} LCP=${result.lcpMs ?? "?"} entries=${(result.lcpEntries ?? []).map(entry => `${entry.startTime}:${entry.size}`).join(",")} release=${result.release ?? "?"}`);
      await context.close();
    }
  }
}
await browser.close();
mkdirSync(dirname(output), { recursive: true });
writeFileSync(output, JSON.stringify({
  note: "live https://skipwait.me, read-only GET, scripts/liveQaNetwork.mjs slow-4G (150 ms, 200,000 B/s down, 4x CPU), fresh browser per sample",
  budgets: NETWORK_BUDGET, results,
}, null, 2) + "\n");
