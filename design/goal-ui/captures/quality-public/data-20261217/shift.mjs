import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
const [worktree, ...routes] = process.argv.slice(2);
const require = createRequire(path.join(worktree, "package.json"));
const { chromium } = require("playwright");
const net = await import(pathToFileURL(path.join(worktree, "scripts/liveQaNetwork.mjs")).href);
const browser = await chromium.launch();
const tops = async (route, js) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, javaScriptEnabled: js, serviceWorkers: "block" });
  await context.route("**/*", r => ["GET", "HEAD", "OPTIONS"].includes(r.request().method()) ? r.continue() : r.abort());
  const page = await context.newPage();
  await page.goto(`https://skipwait.me${route}`, { waitUntil: "load", timeout: 90_000 });
  if (js) await page.waitForTimeout(2500);
  const r = await page.evaluate(() => [...document.querySelectorAll("header, nav, main *, footer")].filter(e => /^(H1|H2|P|LI|NAV|HEADER|HR|SECTION|A)$/.test(e.tagName)).slice(0, 40).map(e => `${Math.round(e.getBoundingClientRect().top)} ${e.tagName} ${(e.textContent || "").trim().slice(0, 30)}`));
  await context.close();
  return r;
};
for (const route of routes) {
  const a = await tops(route, false), b = await tops(route, true);
  const i = a.findIndex((x, k) => x !== b[k]);
  console.log(route, "first difference at", i, "\n  prerender:", a.slice(Math.max(0, i - 1), i + 3).join(" | "), "\n  app:      ", b.slice(Math.max(0, i - 1), i + 3).join(" | "));
  const context = await browser.newContext({ viewport: net.PHONE, serviceWorkers: "block" });
  await context.route("**/*", r => ["GET", "HEAD", "OPTIONS"].includes(r.request().method()) ? r.continue() : r.abort());
  const page = await context.newPage();
  await net.throttleSlow4G(await context.newCDPSession(page));
  await page.addInitScript(() => { window.__cls = 0; window.__shifts = []; new PerformanceObserver(l => { for (const e of l.getEntries()) if (!e.hadRecentInput) { window.__cls += e.value; window.__shifts.push([Math.round(e.startTime), +e.value.toFixed(4)]); } }).observe({ type: "layout-shift", buffered: true }); });
  await page.goto(`https://skipwait.me${route}`, { waitUntil: "load", timeout: 90_000 });
  await page.waitForTimeout(3000);
  console.log("  slow-4G CLS", await page.evaluate(() => [window.__cls.toFixed(4), JSON.stringify(window.__shifts)]));
  await context.close();
}
await browser.close();
