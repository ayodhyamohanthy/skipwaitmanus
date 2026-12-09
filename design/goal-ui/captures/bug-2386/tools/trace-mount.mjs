// Timeline of scroll position around the app's mount, after the visitor scrolled the prerendered snapshot.
// Usage (from the repository root): node design/goal-ui/captures/bug-2386/tools/trace-mount.mjs <baseUrl> <label> <width> <height> [path]
//   The app's bundle is held back about a second; inline scripts are always allowed here.
import { chromium } from "playwright";

const [base, label, width, height, path = "/"] = process.argv.slice(2);
const executablePath = process.env.CHROME_BIN || undefined;
const viewport = { width: Number(width), height: Number(height) };
const browser = await chromium.launch({ executablePath });
const context = await browser.newContext({ viewport, serviceWorkers: "block", bypassCSP: true, isMobile: viewport.width < 641, hasTouch: viewport.width < 641 });
const page = await context.newPage();
let release = () => {};
const gate = new Promise(resolve => { release = resolve; });
await page.route(/\/assets\/index-[^/]+\.js$/, async route => { await gate; await route.continue(); });
await page.addInitScript(() => {
  const log = (window.__trace = []);
  const t0 = performance.now();
  const snap = why => log.push({
    t: Math.round(performance.now() - t0), why,
    y: Math.round(window.scrollY), h: document.documentElement.scrollHeight,
    recorded: window.__swLandingScrollY,
    snapshot: document.querySelector("[data-skipwait-snapshot]") !== null,
    landing: document.querySelector("#root .sw-landing:not([data-skipwait-snapshot])") !== null && document.querySelector("[data-skipwait-snapshot]") === null,
    rootKids: document.getElementById("root")?.childElementCount ?? -1,
  });
  window.__snap = snap;
  window.addEventListener("scroll", () => snap("scroll-event"), { passive: true });
  const origScrollTo = window.scrollTo.bind(window);
  window.scrollTo = (...args) => { snap(`scrollTo(${JSON.stringify(args)})`); return origScrollTo(...args); };
  document.addEventListener("DOMContentLoaded", () => {
    const root = document.getElementById("root");
    if (root) new MutationObserver(() => snap("root-mutation")).observe(root, { childList: true });
    snap("DOMContentLoaded");
  });
  window.addEventListener("load", () => snap("load"));
});
await page.goto(`${base}${path}`, { waitUntil: "commit" });
await page.waitForSelector("[data-skipwait-snapshot] footer", { state: "attached" });
await page.waitForTimeout(600);
if (!path.includes("#")) await page.evaluate(() => { window.__snap("visitor scrolls to 700"); document.documentElement.style.scrollBehavior = "auto"; window.scrollTo(0, 700); document.documentElement.style.scrollBehavior = ""; });
await page.waitForTimeout(400);
await page.evaluate(() => window.__snap("bundle released"));
release();
await page.waitForFunction(() => document.querySelector("[data-skipwait-snapshot]") === null && document.querySelector(".sw-landing") !== null, null, { timeout: 30_000 });
await page.waitForTimeout(2500);
await page.evaluate(() => window.__snap("final"));
const trace = await page.evaluate(() => window.__trace);
await browser.close();
console.log(`### ${label} ${viewport.width}x${viewport.height} ${path}`);
let last = "";
for (const e of trace) {
  const line = `${String(e.t).padStart(6)}ms  ${e.why.padEnd(34)} scrollY=${String(e.y).padStart(5)} docH=${String(e.h).padStart(5)} recorded=${String(e.recorded).padStart(5)} snapshot=${e.snapshot ? "Y" : "n"} landing=${e.landing ? "Y" : "n"} rootKids=${e.rootKids}`;
  const key = line.slice(10);
  if (key !== last) console.log(line);
  last = key;
}
