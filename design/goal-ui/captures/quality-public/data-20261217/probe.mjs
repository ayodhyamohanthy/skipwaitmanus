// QUALITY-public-10-evidence probe: signed-out, read-only (GET/HEAD/OPTIONS) checks of live public routes.
// Usage: node probe.mjs <worktree> <outDir> [route ...]
import { createRequire } from "node:module";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

const [worktree, outDir, ...only] = process.argv.slice(2);
const require = createRequire(path.join(worktree, "package.json"));
const { chromium } = require("playwright");
const AxeBuilder = require("@axe-core/playwright").default;
const a11y = await import(pathToFileURL(path.join(worktree, "scripts/liveQaA11y.mjs")).href);
const net = await import(pathToFileURL(path.join(worktree, "scripts/liveQaNetwork.mjs")).href);

const ORIGIN = "https://skipwait.me";
const ROUTES = only.length ? only : (await readFile(path.join(path.dirname(new URL(import.meta.url).pathname), "routes.txt"), "utf8")).split(/\s+/).filter(Boolean);
const WIDTHS = [{ width: 1280, height: 800 }, { width: 390, height: 844 }];
const slug = route => route.replace(/[^a-z0-9-]/gi, "-").replace(/^-+|-+$/g, "") || "home";

function htmlFacts(html) {
  const pick = re => re.exec(html)?.[1]?.replace(/\s+/g, " ").trim() ?? null;
  const strip = s => s?.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, " ").trim() ?? null;
  const types = [];
  for (const m of html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const walk = v => { if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === "object") { if (v["@type"]) types.push(...[].concat(v["@type"])); if (v["@graph"]) walk(v["@graph"]); } };
      walk(JSON.parse(m[1]));
    } catch { types.push("INVALID_JSON"); }
  }
  return {
    title: strip(pick(/<title[^>]*>([\s\S]*?)<\/title>/i)),
    canonical: pick(/<link[^>]+rel=["']canonical["'][^>]*href=["']([^"']+)["']/i) ?? pick(/<link[^>]+href=["']([^"']+)["'][^>]*rel=["']canonical["']/i),
    description: strip(pick(/<meta[^>]+name=["']description["'][^>]*content=["']([^"']*)["']/i)),
    robots: pick(/<meta[^>]+name=["']robots["'][^>]*content=["']([^"']*)["']/i),
    h1: strip(pick(/<h1[^>]*>([\s\S]*?)<\/h1>/i)),
    jsonLd: [...new Set(types)],
    gitCommit: pick(/<meta[^>]+name=["']git-commit["'][^>]*content=["']([^"']*)["']/i),
  };
}

async function plainFetch(route) {
  const response = await fetch(`${ORIGIN}${route}`, { redirect: "manual", headers: { "user-agent": "skipwait-quality-probe/1.0 (+https://skipwait.me/llms.txt)" } });
  const html = await response.text();
  return { status: response.status, location: response.headers.get("location"), ...htmlFacts(html) };
}

async function readOnly(context, blocked = []) {
  await context.route("**/*", async r => {
    const req = r.request();
    let ok = false;
    try { const u = new URL(req.url()); ok = ["GET", "HEAD", "OPTIONS"].includes(req.method()) && (!req.isNavigationRequest() || u.origin === ORIGIN); } catch {}
    if (ok) await r.continue(); else { try { blocked.push(`${req.method()} ${new URL(req.url()).host}${new URL(req.url()).pathname}`); } catch {} await r.abort(); }
  });
}

async function visit(browser, route, viewport, shots) {
  const context = await browser.newContext({ viewport, serviceWorkers: "block" });
  const entry = { route, width: viewport.width, fails: [], findings: [], consoleErrors: [], pageErrors: [], failedRequests: [], blockedWrites: [] };
  await readOnly(context, entry.blockedWrites);
  const page = await context.newPage();
  page.on("console", m => { if (m.type() === "error") entry.consoleErrors.push(m.text().slice(0, 200)); });
  page.on("pageerror", e => entry.pageErrors.push(String(e.message).slice(0, 200)));
  page.on("requestfailed", r => { const f = r.failure()?.errorText ?? ""; if (!/ERR_FAILED|ERR_ABORTED/.test(f) || r.method() === "GET") entry.failedRequests.push(`${r.method()} ${new URL(r.url()).pathname} ${f}`.slice(0, 160)); });
  try {
    const response = await page.goto(`${ORIGIN}${route}`, { waitUntil: "domcontentloaded", timeout: 45_000 });
    entry.status = response?.status() ?? null;
    await page.locator("main, [data-skipwait-screen], form, h1").first().waitFor({ state: "visible", timeout: 30_000 }).catch(() => entry.fails.push("no main/h1 became visible"));
    await page.waitForLoadState("networkidle", { timeout: 12_000 }).catch(() => {});
    await page.waitForTimeout(400);
    const u = new URL(page.url());
    entry.finalPath = u.pathname + u.search;
    Object.assign(entry, await page.evaluate(() => {
      const visible = el => { const r = el.getBoundingClientRect(), s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none"; };
      const name = el => (el.getAttribute("aria-label") || el.innerText || el.value || "").replace(/\s+/g, " ").trim().slice(0, 80);
      const h1 = [...document.querySelectorAll("h1")].filter(visible).map(e => e.innerText.replace(/\s+/g, " ").trim());
      const primary = [...document.querySelectorAll("[data-g-primary]")].filter(visible).map(name);
      const controls = [...document.querySelectorAll("main a[href], main button, main [role=button], main input, main select, main textarea")].filter(visible);
      const unnamed = controls.filter(el => !name(el) && !el.getAttribute("aria-labelledby") && !(el.id && document.querySelector(`label[for="${el.id}"]`)) && !el.getAttribute("title") && !el.getAttribute("placeholder")).length;
      return {
        title: document.title,
        canonicalDom: document.querySelector('link[rel="canonical"]')?.href ?? null,
        h1, primary, controlCount: controls.length, unnamedControls: unnamed,
        firstControls: controls.slice(0, 8).map(e => `${e.tagName.toLowerCase()}:${name(e)}`),
        overflowX: document.documentElement.scrollWidth > window.innerWidth + 1,
        lang: document.documentElement.lang,
        textChars: (document.querySelector("main")?.innerText ?? document.body.innerText).length,
      };
    }));
    if (entry.overflowX) entry.fails.push("sideways scroll");
    const report = await new AxeBuilder({ page }).withTags(a11y.WCAG_TAGS).analyze();
    const measured = await a11y.remeasureBottomBarTargets(page, report.violations, AxeBuilder);
    entry.remeasured = measured.cleared;
    const projected = a11y.summarizeScan({ route, width: viewport.width, violations: measured.violations });
    entry.fails.push(...projected.fails);
    entry.findings.push(...projected.findings);
    entry.fails.push(...await a11y.primaryNameProblems(page));
    // Keyboard: the first Tab lands on a visible, named control.
    await page.keyboard.press("Tab");
    entry.firstTab = await page.evaluate(() => { const el = document.activeElement; if (!el || el === document.body) return null; const r = el.getBoundingClientRect(); return { tag: el.tagName.toLowerCase(), name: (el.getAttribute("aria-label") || el.innerText || "").replace(/\s+/g, " ").trim().slice(0, 60), visible: r.width > 0 && r.height > 0 }; });
    if (!entry.firstTab?.visible || !entry.firstTab?.name) entry.fails.push("first Tab does not reach a visible named control");
    await page.evaluate(() => { document.activeElement?.blur?.(); window.scrollTo(0, 0); });
    await page.waitForTimeout(150);
    const file = `${slug(route)}-${viewport.width}.png`;
    await page.screenshot({ path: path.join(shots, file) });
    entry.capture = file;
  } catch (error) { entry.fails.push(`visit failed: ${String(error.message).split("\n")[0].slice(0, 160)}`); }
  finally { await context.close(); }
  // Console "Failed to load resource: net::ERR_FAILED" lines are this probe's own aborted writes (analytics, CSP reports).
  const guardLines = entry.consoleErrors.filter(t => t === "Failed to load resource: net::ERR_FAILED").length;
  if (guardLines <= entry.blockedWrites.length) entry.consoleErrors = entry.consoleErrors.filter(t => t !== "Failed to load resource: net::ERR_FAILED");
  else entry.fails.push(`console errors beyond blocked writes: ${guardLines - entry.blockedWrites.length}`);
  if (entry.consoleErrors.length) entry.fails.push(`console errors: ${entry.consoleErrors.slice(0, 2).join(" / ")}`);
  // "Failed to fetch" is the page's own reaction to a write this probe aborted (the one-tap ceremony POST).
  if (entry.blockedWrites.length) { entry.guardPageErrors = entry.pageErrors.filter(t => t === "Failed to fetch"); entry.pageErrors = entry.pageErrors.filter(t => t !== "Failed to fetch"); }
  if (entry.pageErrors.length) entry.fails.push(`page errors: ${entry.pageErrors.slice(0, 2).join(" / ")}`);
  if (entry.failedRequests.length) entry.fails.push(`failed GETs: ${entry.failedRequests.slice(0, 3).join(" / ")}`);
  entry.blockedWrites = [...new Set(entry.blockedWrites)];
  return entry;
}

async function slow(browser, route) {
  const context = await browser.newContext({ viewport: net.PHONE, serviceWorkers: "block" });
  await readOnly(context);
  const entry = { route };
  try {
    const page = await context.newPage();
    await net.throttleSlow4G(await context.newCDPSession(page));
    await page.addInitScript(() => {
      window.__lcp = null; window.__commit = null;
      new PerformanceObserver(list => { for (const item of list.getEntries()) window.__lcp = item.startTime; }).observe({ type: "largest-contentful-paint", buffered: true });
    });
    entry.status = (await page.goto(`${ORIGIN}${route}`, { waitUntil: "domcontentloaded", timeout: 60_000 }))?.status() ?? null;
    await page.waitForFunction(() => [...document.querySelectorAll("[data-g-primary], main a[href], main button, h1")].some(el => {
      const r = el.getBoundingClientRect(), s = getComputedStyle(el);
      const ready = r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none" && !el.matches(':disabled,[aria-disabled="true"],[aria-busy="true"]');
      if (ready && window.__commit === null) window.__commit = performance.now();
      return ready;
    }), null, { timeout: 60_000, polling: 50 }).catch(() => { entry.noCommit = true; });
    await page.waitForTimeout(1500);
    Object.assign(entry, await page.evaluate(() => ({ lcpMs: window.__lcp === null ? null : Math.round(window.__lcp), commitMs: window.__commit === null ? null : Math.round(window.__commit) })));
  } catch (error) { entry.error = String(error.message).split("\n")[0].slice(0, 160); }
  finally { await context.close(); }
  return entry;
}

const shots = path.join(outDir, "captures");
await mkdir(shots, { recursive: true });
const browser = await chromium.launch();
const results = [];
const homeHtml = await (await fetch(`${ORIGIN}/`)).text();
const health = await (await fetch(`${ORIGIN}/api/health`)).text().catch(() => "");
const release = { web: htmlFacts(homeHtml).gitCommit, api: /"(?:sha|commit|gitSha|release)"\s*:\s*"([0-9a-f]{7,40})"/.exec(health)?.[1] ?? null, at: new Date().toISOString() };
let i = 0;
async function worker() {
  while (i < ROUTES.length) {
    const route = ROUTES[i++];
    const row = { route, plain: await plainFetch(route).catch(e => ({ error: String(e.message) })), widths: [] };
    for (const vp of WIDTHS) row.widths.push(await visit(browser, route, vp, shots));
    results.push(row);
    process.stderr.write(`${route}: ${row.widths.map(w => `${w.width}:${w.fails.length ? "FAIL " + w.fails.join("; ") : "ok"}`).join(" | ")}\n`);
    await writeFile(path.join(outDir, "visits.json"), JSON.stringify({ release, results }, null, 1));
  }
}
await Promise.all([worker(), worker(), worker()]);
const timings = [];
for (const route of ROUTES) {
  const t = await slow(browser, route);
  timings.push(t);
  process.stderr.write(`slow ${route}: LCP ${t.lcpMs} commit ${t.commitMs}${t.error ? " " + t.error : ""}\n`);
  await writeFile(path.join(outDir, "slow4g.json"), JSON.stringify({ release, note: "local slow-4G (150 ms, 200 kbps, 4x CPU) through the sandbox egress proxy; pessimistic", timings }, null, 1));
}
release.endedAt = new Date().toISOString();
const endHome = htmlFacts(await (await fetch(`${ORIGIN}/`)).text()).gitCommit;
release.webAtEnd = endHome;
await writeFile(path.join(outDir, "visits.json"), JSON.stringify({ release, results }, null, 1));
await browser.close();
process.stderr.write(`done; web ${release.web} -> ${endHome}\n`);
