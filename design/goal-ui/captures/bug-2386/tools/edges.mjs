// Edge cases around the landing's arrival position (six scenarios, phone and desktop).
// Usage (from the repository root): [ALLOW_INLINE=1] node design/goal-ui/captures/bug-2386/tools/edges.mjs <baseUrl> <label>
//   ALLOW_INLINE=1 for the local server, whose page policy blocks the snapshot's inline scripts; never for the live site.
import { chromium } from "playwright";

const base = process.argv[2];
const label = process.argv[3] ?? "";
const executablePath = process.env.CHROME_BIN || undefined;
const PHONE = { width: 390, height: 664 };
const DESKTOP = { width: 1280, height: 800 };
const mounted = () => document.querySelector("[data-skipwait-snapshot]") === null && document.querySelector(".sw-landing") !== null;
const state = id => ({
  scrollY: Math.round(window.scrollY),
  top: id ? Math.round((Array.from(document.querySelectorAll(`[id="${id}"]`)).find(el => el.getClientRects().length > 0))?.getBoundingClientRect().top ?? NaN) : null,
  url: location.pathname + location.hash,
  historyLength: history.length,
});

const browser = await chromium.launch({ executablePath });
const out = [];
const open = async (viewport, { holdBundleMs = 0 } = {}) => {
  const context = await browser.newContext({ viewport, serviceWorkers: "block", bypassCSP: process.env.ALLOW_INLINE === "1", isMobile: viewport.width < 641, hasTouch: viewport.width < 641 });
  const page = await context.newPage();
  let release = () => {};
  if (holdBundleMs) {
    const gate = new Promise(resolve => { release = resolve; });
    await page.route(/\/assets\/index-[^/]+\.js$/, async route => { await gate; await route.continue(); });
  }
  return { context, page, release };
};
const waitMounted = page => page.waitForFunction(mounted, null, { timeout: 30_000 });

// S1: a phone visitor scrolls the snapshot before the app loads (the issue's UNVERIFIED case).
{
  const { context, page, release } = await open(PHONE, { holdBundleMs: 1 });
  // DOMContentLoaded waits for the held module script, so wait for the snapshot's own markup instead.
  await page.goto(`${base}/`, { waitUntil: "commit" });
  await page.waitForSelector('[data-skipwait-snapshot="landing-mobile"] footer', { state: "attached" });
  await page.waitForTimeout(600);
  await page.evaluate(() => window.scrollTo({ top: 700, behavior: "instant" }));
  await page.waitForTimeout(300);
  const before = await page.evaluate(state, null);
  release();
  await waitMounted(page);
  await page.waitForTimeout(1500);
  const after = await page.evaluate(state, null);
  out.push(["S1 phone, scrolled the snapshot to 700 before the app loaded", `before mount scrollY ${before.scrollY}`, `after mount scrollY ${after.scrollY}`]);
  await context.close();
}

// S2: a phone opens /#how-it-goes on a slow connection (bundle held 3 s).
{
  const { context, page, release } = await open(PHONE, { holdBundleMs: 1 });
  await page.goto(`${base}/#how-it-goes`, { waitUntil: "commit" });
  await page.waitForSelector('[data-skipwait-snapshot="landing-mobile"] footer', { state: "attached" });
  await page.waitForTimeout(3000);
  const before = await page.evaluate(state, "how-it-goes");
  release();
  await waitMounted(page);
  await page.waitForTimeout(300);
  const soon = await page.evaluate(state, "how-it-goes");
  await page.waitForTimeout(4000);
  const settled = await page.evaluate(state, "how-it-goes");
  out.push(["S2 phone, /#how-it-goes, app held back 3 s", `before mount scrollY ${before.scrollY} (section ${before.top}px down)`, `0.3 s after mount scrollY ${soon.scrollY} (section top ${soon.top}); 4.3 s after mount scrollY ${settled.scrollY} (section top ${settled.top})`]);
  await context.close();
}

// S3: the landing mounts again after an in-app visit to another page (Back), phone and desktop.
for (const [name, viewport] of [["phone", PHONE], ["desktop", DESKTOP]]) {
  const { context, page } = await open(viewport);
  await page.goto(`${base}/`, { waitUntil: "load" });
  await waitMounted(page);
  await page.waitForTimeout(800);
  await page.evaluate(() => window.scrollTo({ top: 900, behavior: "instant" }));
  await page.waitForTimeout(300);
  const onLanding = await page.evaluate(state, null);
  // An in-app navigation, exactly what a router link does.
  await page.evaluate(() => history.pushState(null, "", "/how-it-works"));
  await page.waitForFunction(() => document.querySelector(".sw-landing") === null || location.pathname === "/how-it-works", null, { timeout: 15_000 });
  await page.waitForTimeout(1500);
  await page.evaluate(() => window.scrollTo({ top: 400, behavior: "instant" }));
  await page.waitForTimeout(400);
  const away = await page.evaluate(state, null);
  await page.evaluate(() => history.back());
  await page.waitForFunction(() => location.pathname === "/", null, { timeout: 15_000 });
  await page.waitForTimeout(2500);
  const back = await page.evaluate(state, null);
  out.push([`S3 ${name}, landing at 900 -> in-app to /how-it-works, scrolled to 400 -> Back`, `left the landing at scrollY ${onLanding.scrollY}; other page at scrollY ${away.scrollY} (${away.url})`, `back on the landing scrollY ${back.scrollY} (${back.url})`]);
  await context.close();
}

// S4: phone Menu -> How it goes -> reload (the issue's motivating case).
{
  const { context, page } = await open(PHONE);
  await page.goto(`${base}/`, { waitUntil: "load" });
  await waitMounted(page);
  await page.waitForTimeout(800);
  const menu = page.locator(".sw-mobile-nav summary").first();
  await menu.click();
  await page.locator('.sw-mobile-nav a[href="#how-it-goes"]').first().click();
  await page.waitForTimeout(2000);
  const tapped = await page.evaluate(state, "how-it-goes");
  await page.reload({ waitUntil: "load" });
  await waitMounted(page);
  await page.waitForTimeout(2000);
  const reloaded = await page.evaluate(state, "how-it-goes");
  out.push(["S4 phone, Menu -> How it goes, then reload", `after the tap ${tapped.url} scrollY ${tapped.scrollY} (section top ${tapped.top}), history ${tapped.historyLength}`, `after reload ${reloaded.url} scrollY ${reloaded.scrollY} (section top ${reloaded.top}), history ${reloaded.historyLength}`]);
  await context.close();
}

// S5: a plain phone visit stays on the hero.
{
  const { context, page } = await open(PHONE);
  await page.goto(`${base}/`, { waitUntil: "load" });
  await waitMounted(page);
  await page.waitForTimeout(2000);
  const plain = await page.evaluate(state, null);
  out.push(["S5 phone, plain /", "", `scrollY ${plain.scrollY}`]);
  await context.close();
}

// S6: after arriving on /#how-it-goes the visitor scrolls back to the top and turns the phone (crosses the 641px breakpoint).
{
  const { context, page } = await open(PHONE);
  await page.goto(`${base}/#how-it-goes`, { waitUntil: "load" });
  await waitMounted(page);
  await page.waitForTimeout(1500);
  const arrived = await page.evaluate(state, "how-it-goes");
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await page.waitForTimeout(400);
  await page.setViewportSize({ width: 844, height: 390 });
  await page.waitForTimeout(2000);
  const turned = await page.evaluate(() => ({ scrollY: Math.round(window.scrollY), phoneLanding: document.querySelector('[data-testid="goal-mobile-landing"]') !== null }));
  out.push(["S6 phone at /#how-it-goes, back to the top, then turned to 844x390", `arrived scrollY ${arrived.scrollY}`, `after the turn scrollY ${turned.scrollY} (phone landing still mounted: ${turned.phoneLanding})`]);
  await context.close();
}

await browser.close();
console.log(`### ${label} ${base}`);
for (const [name, a, b] of out) console.log(`- ${name}\n    ${a}\n    ${b}`);
