import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
const [worktree, ...routes] = process.argv.slice(2);
const require = createRequire(path.join(worktree, "package.json"));
const { chromium } = require("playwright");
const net = await import(pathToFileURL(path.join(worktree, "scripts/liveQaNetwork.mjs")).href);
const browser = await chromium.launch();
const out = [];
for (const route of routes) for (let run = 0; run < 1; run++) {
  const context = await browser.newContext({ viewport: net.PHONE, serviceWorkers: "block" });
  await context.route("**/*", r => ["GET", "HEAD", "OPTIONS"].includes(r.request().method()) ? r.continue() : r.abort());
  const page = await context.newPage();
  await net.throttleSlow4G(await context.newCDPSession(page));
  await page.addInitScript(() => {
    window.__entries = []; window.__mount = null;
    new PerformanceObserver(list => { for (const e of list.getEntries()) window.__entries.push({ t: Math.round(e.startTime), size: e.size, tag: e.element ? e.element.tagName.toLowerCase() + (e.element.id ? "#" + e.element.id : "") : "(removed)", text: e.element?.textContent?.slice(0, 90) ?? null, rect: e.element ? (b => [Math.round(b.top), Math.round(b.width), Math.round(b.height)])(e.element.getBoundingClientRect()) : null, anc: e.element?.closest("[role=dialog],[role=region],aside,footer,section,article,main")?.tagName ?? null, inDom: !!e.element?.isConnected }); }).observe({ type: "largest-contentful-paint", buffered: true });
    new MutationObserver((muts, obs) => { for (const m of muts) if (m.target.id === "root" && m.removedNodes.length) { window.__mount = Math.round(performance.now()); obs.disconnect(); } }).observe(document, { childList: true, subtree: true });
  });
  await page.goto(`https://skipwait.me${route}`, { waitUntil: "load", timeout: 90_000 });
  await page.waitForTimeout(3000);
  const r = await page.evaluate(() => ({ entries: window.__entries, rootReplacedAt: window.__mount, fcp: Math.round(performance.getEntriesByName("first-contentful-paint")[0]?.startTime ?? -1) }));
  out.push({ route, run, ...r });
  console.log(route, run, "FCP", r.fcp, "root replaced at", r.rootReplacedAt, JSON.stringify(r.entries));
  await context.close();
}
await browser.close();
