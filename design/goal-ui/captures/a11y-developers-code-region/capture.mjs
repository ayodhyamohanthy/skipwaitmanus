// A11Y-developers-code-region (D-528): local axe pass and 1280/390 captures of /developers on the built app.
// Serves dist/public the way Pages does (clean URL /developers -> developers.html) and drives headless Chromium.
// Reproduce: pnpm build && node design/goal-ui/captures/a11y-developers-code-region/capture.mjs
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createReadStream, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { extname, join, resolve, sep } from "node:path";
import { chromium } from "playwright";
import AxeBuilder from "@axe-core/playwright";
import { WCAG_TAGS, summarizeScan } from "../../../../scripts/liveQaA11y.mjs";

const root = resolve(import.meta.dirname, "../../../..");
const publicRoot = join(root, "dist/public");
const outDir = import.meta.dirname;
assert.ok(existsSync(join(publicRoot, "developers.html")), "Run `pnpm build` first");
const VIEWPORTS = [
  { width: 390, height: 844 },
  { width: 1280, height: 900 },
];
const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml",
  ".png": "image/png", ".ico": "image/x-icon", ".txt": "text/plain; charset=utf-8", ".woff2": "font/woff2",
  ".webmanifest": "application/manifest+json",
};

function resolveFile(urlPath) {
  const clean = decodeURIComponent(urlPath.split("?")[0]);
  if (clean === "/developers" || clean === "/developers/") return join(publicRoot, "developers.html");
  const candidate = resolve(publicRoot, `.${clean}`);
  if (!candidate.startsWith(publicRoot + sep)) return null;
  if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  return join(publicRoot, "index.html");
}

const server = createServer((req, res) => {
  const file = resolveFile(req.url ?? "/");
  if (!file) { res.writeHead(403).end("Forbidden"); return; }
  res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" });
  createReadStream(file).pipe(res);
});
await new Promise(resolveListen => server.listen(0, "127.0.0.1", resolveListen));
const { port } = server.address();
const baseURL = `http://127.0.0.1:${port}`;

const browser = await chromium.launch();
const evidence = { route: "/developers", baseURL, viewports: [], head: process.env.HEAD_SHA ?? null };
for (const viewport of VIEWPORTS) {
  const context = await browser.newContext({ viewport, serviceWorkers: "block" });
  const page = await context.newPage();
  await page.goto(`${baseURL}/developers`, { waitUntil: "networkidle", timeout: 60_000 });
  await page.waitForSelector('[data-goal-page="developers"]', { timeout: 30_000 });
  const region = page.locator('[data-goal-page="developers"] pre');
  await region.waitFor({ timeout: 30_000 });

  const regionFacts = await region.evaluate(element => {
    const style = getComputedStyle(element);
    return {
      tagName: element.tagName,
      role: element.getAttribute("role"),
      label: element.getAttribute("aria-label"),
      tabIndex: element.getAttribute("tabindex"),
      scrollWidth: element.scrollWidth,
      clientWidth: element.clientWidth,
      overflowX: style.overflowX,
      textStart: (element.textContent ?? "").trim().slice(0, 40),
    };
  });

  const report = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  const scan = summarizeScan({ route: "/developers", width: viewport.width, violations: report.violations });

  const shot = join(outDir, `developers-${viewport.width}.png`);
  await page.screenshot({ path: shot, fullPage: true, animations: "disabled" });

  // Real keyboard path: Tab from the top of the document until the code region has focus, then ArrowRight scrolls it.
  await page.evaluate(() => { document.body.focus(); if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); window.scrollTo(0, 0); });
  let tabs = 0;
  let focused = false;
  for (; tabs < 80; tabs++) {
    await page.keyboard.press("Tab");
    focused = await region.evaluate(element => document.activeElement === element);
    if (focused) break;
  }
  const focusFacts = focused ? await region.evaluate(element => ({
    matchesFocusVisible: element.matches(":focus-visible"),
    boxShadow: getComputedStyle(element).boxShadow,
  })) : {};
  let scrollLeft = regionFacts.scrollWidth > regionFacts.clientWidth
    ? await region.evaluate(element => element.scrollLeft)
    : 0;
  if (focused && regionFacts.scrollWidth > regionFacts.clientWidth) {
    for (let i = 0; i < 6; i++) await page.keyboard.press("ArrowRight");
    await page.waitForTimeout(250);
    scrollLeft = await region.evaluate(element => element.scrollLeft);
  }

  if (focused) await page.screenshot({ path: join(outDir, `developers-${viewport.width}-focus.png`), fullPage: false, animations: "disabled" });
  evidence.viewports.push({
    viewport, region: regionFacts,
    axe: { fails: scan.fails, findings: scan.findings, violations: scan.violations },
    keyboard: { tabsToRegion: focused ? tabs + 1 : null, focused, ...focusFacts, scrollLeftAfterArrows: scrollLeft },
    screenshot: `developers-${viewport.width}.png`,
  });
  await context.close();
}
await browser.close();
await new Promise(resolveClose => server.close(resolveClose));
writeFileSync(join(outDir, "evidence.json"), `${JSON.stringify(evidence, null, 2)}\n`);

const problems = [];
for (const sample of evidence.viewports) {
  if (!sample.region.role || !sample.region.label || sample.region.tabIndex !== "0") problems.push(`${sample.viewport.width}px: code region not named/focusable`);
  if (sample.axe.fails.length) problems.push(`${sample.viewport.width}px: axe serious/critical: ${sample.axe.fails.join("; ")}`);
  if (!sample.keyboard.focused) problems.push(`${sample.viewport.width}px: code region never reached by Tab`);
  if (!sample.keyboard.boxShadow || sample.keyboard.boxShadow === "none") problems.push(`${sample.viewport.width}px: focused code region has no visible focus ring`);
  if (sample.viewport.width === 390) {
    if (!(sample.region.scrollWidth > sample.region.clientWidth)) problems.push("390px: code region does not scroll sideways (fixture changed?)");
    if (!(sample.keyboard.scrollLeftAfterArrows > 0)) problems.push("390px: ArrowRight did not scroll the focused code region");
  }
}
console.log(JSON.stringify(evidence, null, 2));
if (problems.length) { console.error(`FAIL: ${problems.join(" | ")}`); process.exitCode = 1; }
