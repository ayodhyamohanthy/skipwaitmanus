// PERF-tokenised-entry: paired cold slow-4G A/B for the five tokenised entry routes on one local
// production build with production-comparable Brotli compression and fictional fresh-link fixtures.
// Each pair serves the route from the landing fallback (index.html, what Pages serves today for
// these parameterised paths) and then from the same template with the route's lazy page preloads
// added as scripts/routePreload.ts adds them. LCP and the first usable real control are measured
// separately against the live QA budgets. Never prerenders, caches or logs private link data.
// Usage: node design/goal-ui/captures/perf-tokenised-entry/capture.mjs <output dir> [pairs390=3] [pairs1280=2]
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { extname, join, relative, resolve, sep } from "node:path";
import { brotliCompressSync, constants } from "node:zlib";
import { chromium } from "playwright";
import { evaluateBudget, NETWORK_BUDGET, throttleSlow4G } from "../../../../scripts/liveQaNetwork.mjs";

const root = resolve(import.meta.dirname, "../../../..");
const output = resolve(process.argv[2] ?? join(import.meta.dirname, "measurement"));
const pairs390 = Number(process.argv[3] ?? 3);
const pairs1280 = Number(process.argv[4] ?? 2);
assert.ok(Number.isSafeInteger(pairs390) && pairs390 >= 1 && pairs390 <= 6);
assert.ok(Number.isSafeInteger(pairs1280) && pairs1280 >= 1 && pairs1280 <= 6);
const TOKEN = "a".repeat(43);
const ROUTES = {
  fast: { path: "/fast/demo1code", control: "Start your referral request", modules: ["src/pages/FastTrackLink.tsx", "src/pages/goal/links/GoalPrivateLinkLanding.tsx"] },
  refer: { path: "/refer/acme/jordan", control: "Start your referral request", modules: ["src/pages/VanityFastTrackLink.tsx", "src/pages/goal/links/GoalPrivateLinkLanding.tsx"] },
  r: { path: `/r/${TOKEN}`, control: "Use your company email", modules: ["src/pages/AskInviteLink.tsx"] },
  appeal: { path: `/appeal/${TOKEN}`, control: "Send my appeal", modules: ["src/pages/Appeal.tsx"] },
  "share-card": { path: `/share-card/${TOKEN}`, control: "Start your referral request", modules: ["src/pages/ShareCard.tsx", "src/pages/goal/links/GoalShareCard.tsx"] },
};
const scrub = text => String(text).split(TOKEN).join("[token]");
const only = process.env.ROUTE ? [process.env.ROUTE] : Object.keys(ROUTES);
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
const identity = () => ({ head: git("rev-parse", "HEAD"), diffSha256: createHash("sha256").update(git("diff", "HEAD", "--binary")).digest("hex") });
const source = identity();
const publicRoot = join(root, "dist/public");
assert.ok(existsSync(join(publicRoot, "index.html")), "Build first");
const manifest = JSON.parse(readFileSync(join(publicRoot, ".vite/manifest.json"), "utf8"));
const manifestHash = createHash("sha256").update(JSON.stringify(manifest)).digest("hex");
const indexHtml = readFileSync(join(publicRoot, "index.html"), "utf8");

const LANDING_FONT_PRELOAD = /[ \t]*<link\b[^>]*\brel="preload"[^>]*\bhref="\/brand\/landing\/fonts\/[^"]+"[^>]*>[ \t]*\r?\n?/g;
const tokenTemplate = indexHtml.replace(LANDING_FONT_PRELOAD, "");
function shellFor(modules) {
  const loaded = new Set(Array.from(tokenTemplate.matchAll(/(?:src|href)="\/(assets\/[^"]+)"/g), match => match[1]));
  const found = new Set(), styles = new Set(), seen = new Set();
  const visit = key => {
    if (seen.has(key)) return;
    const chunk = manifest[key];
    assert.ok(chunk, `manifest has no ${key}`);
    seen.add(key);
    if (chunk.isEntry) return;
    if (!loaded.has(chunk.file)) found.add(chunk.file);
    for (const css of chunk.css ?? []) if (!loaded.has(css)) styles.add(css);
    for (const imported of chunk.imports ?? []) visit(imported);
  };
  for (const pageModule of modules) {
    let key = pageModule;
    if (!Object.hasOwn(manifest, key)) {
      const matches = Object.entries(manifest).filter(([, chunk]) => chunk.src === undefined && chunk.isDynamicEntry === true && chunk.name === pageModule.slice(pageModule.lastIndexOf("/") + 1, -4)).map(([k]) => k);
      assert.equal(matches.length, 1, `unique facade entry for ${pageModule}`);
      key = matches[0];
    }
    visit(key);
  }
  const links = [...found].map(file => `<link rel="modulepreload" crossorigin href="/${file}" />`).join("")
    + [...styles].map(file => `<link rel="stylesheet" href="/${file}" />`).join("");
  return { html: links ? tokenTemplate.replace("</head>", () => `${links}</head>`) : tokenTemplate, preloaded: [...found, ...styles].length };
}
const delay = ms => new Promise(done => setTimeout(done, ms));
const mime = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".woff2": "font/woff2", ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp", ".ico": "image/x-icon" };
const assets = new Map();
(function prepare(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const file = join(directory, entry.name);
    if (entry.isDirectory()) prepare(file);
    else if (entry.isFile()) {
      const bytes = readFileSync(file), extension = extname(file);
      const brotli = /\.(?:html|js|css|json|svg)$/.test(file);
      assets.set(`/${relative(publicRoot, file).split(sep).join("/")}`, { bytes: brotli ? brotliCompressSync(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } }) : bytes, type: mime[extension] ?? "application/octet-stream", brotli });
    }
  }
})(publicRoot);

function fixture(url) {
  if (url.pathname.startsWith("/api/trpc/")) {
    const answers = url.pathname.slice("/api/trpc/".length).split(",").map(procedure => ({ result: { data: { json: procedure === "auth.me" ? null : null } } }));
    return { status: 200, body: url.searchParams.has("batch") ? answers : answers[0] };
  }
  if (url.pathname === "/api/referrer-fast-track/demo1code" || url.pathname === "/api/referrer-fast-track/vanity/acme/jordan") return { status: 200, body: { link: { companyDomain: "acme.example", isActive: true, screenName: "Jordan" } } };
  if (url.pathname.startsWith("/api/giving-card/")) return { status: 404, body: { error: "This giving card is not available." } };
  if (url.pathname === `/api/ask-invites/${TOKEN}`) return { status: 200, body: { invite: { state: "open", companyName: "Acme", roleTitle: "Product Designer", jobFunction: "Design", workMode: "Hybrid", location: "Mumbai", note: null, lockedFileCount: null } } };
  if (url.pathname === `/api/appeals/${TOKEN}`) return { status: 200, body: { appeal: { status: "open", decisionKind: "suspension", reason: "Repeated spam reports", issuedAt: "2026-12-16T10:00:00.000Z", deadlineAt: "2026-12-30T10:00:00.000Z", canSubmit: true } } };
  if (url.pathname === `/api/referral-share-cards/public/${TOKEN}`) return { status: 200, body: { card: { companyDomain: "acme.example", status: "accepted", inviteCode: "inv-fixture-code" } } };
  if (url.pathname === "/api/company-referrals/access") return { status: 401, body: { error: "Sign in with your work email to continue." } };
  return { status: 200, body: {} };
}

let servePhase = "landing", currentRoute = null;
let apiEvents = [];
const server = createServer(async (request, response) => {
  const url = new URL(request.url, "http://127.0.0.1");
  if (!["GET", "HEAD"].includes(request.method)) { response.writeHead(405).end(); return; }
  if (url.pathname.startsWith("/api/")) {
    const event = { path: url.pathname + url.search, method: request.method, startedAt: Date.now() };
    apiEvents.push(event);
    await delay(700);
    const answer = fixture(url);
    event.finishedAt = Date.now();
    event.status = answer.status;
    response.writeHead(answer.status, { "Content-Type": "application/json", "Cache-Control": "no-store" }).end(JSON.stringify(answer.body));
    return;
  }
  if (currentRoute && url.pathname === currentRoute.path) {
    const html = Buffer.from(servePhase === "shell" ? currentRoute.shell.html : indexHtml);
    const bytes = brotliCompressSync(html, { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } });
    response.writeHead(200, { "Content-Type": "text/html", "Cache-Control": "no-store", "Content-Length": bytes.length, "Content-Encoding": "br", Vary: "Accept-Encoding" });
    response.end(request.method === "HEAD" ? undefined : bytes);
    return;
  }
  const asset = assets.get(url.pathname) ?? (extname(url.pathname) ? null : assets.get("/index.html"));
  if (!asset) { response.writeHead(404).end(); return; }
  response.writeHead(200, { "Content-Type": asset.type, "Cache-Control": "no-store", "Content-Length": asset.bytes.length, ...(asset.brotli ? { "Content-Encoding": "br", Vary: "Accept-Encoding" } : {}) });
  response.end(request.method === "HEAD" ? undefined : asset.bytes);
});
await new Promise(done => server.listen(0, "127.0.0.1", done));
const origin = `http://127.0.0.1:${server.address().port}`;

async function sample(routeKey, phase, width, number) {
  const spec = ROUTES[routeKey];
  currentRoute = { ...spec, shell: shellFor(spec.modules) };
  servePhase = phase;
  const directory = join(output, `${routeKey}-${phase}-${width}-${number}`);
  mkdirSync(directory, { recursive: true });
  apiEvents = [];
  const viewport = { width, height: width === 390 ? 844 : 900 };
  const result = { route: routeKey, sample: number, phase, width, viewport, source, manifestHash, preloadedAssets: currentRoute.shell.preloaded, synthetic: true, apiDelayMs: 700, compression: "brotli quality 5", budgets: NETWORK_BUDGET, fails: [], blockedExternal: [], blockedWrites: [], pageErrors: [] };
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport, locale: "en-US", serviceWorkers: "block" });
  const page = await context.newPage();
  page.setDefaultTimeout(60_000);
  const session = await context.newCDPSession(page);
  await throttleSlow4G(session);
  page.on("pageerror", error => result.pageErrors.push(error.message));
  await context.route("**/*", route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin !== origin) { result.blockedExternal.push(url.origin + url.pathname); return route.abort("blockedbyclient"); }
    if (!["GET", "HEAD"].includes(request.method())) { result.blockedWrites.push({ path: url.pathname, method: request.method() }); return route.abort("blockedbyclient"); }
    return route.continue();
  });
  await context.addInitScript(() => {
    localStorage.setItem("skipwait:cookie-consent", "essential");
    localStorage.setItem("sw:language", "en");
    window.__networkLcp = null;
    window.__probeHeading = null;
    window.__probeControl = null;
    new PerformanceObserver(list => { for (const entry of list.getEntries()) window.__networkLcp = entry.startTime; }).observe({ type: "largest-contentful-paint", buffered: true });
  });
  try {
    result.status = (await page.goto(`${origin}${spec.path}`, { waitUntil: "domcontentloaded", timeout: 120_000 }))?.status() ?? null;
    // First usable REAL control: the page's primary goal action, never the header brand link or a
    // loading placeholder. [data-g-primary] only renders with the landed data; its label must match.
    await page.waitForFunction(expected => {
      const element = document.querySelector("main [data-g-primary], [data-skipwait-screen] [data-g-primary], main h1");
      const primary = document.querySelector("main [data-g-primary], [data-skipwait-screen] [data-g-primary]");
      if (!primary) return false;
      const rect = primary.getBoundingClientRect(), style = getComputedStyle(primary);
      const visible = rect.width > 0 && rect.height > 0 && style.visibility !== "hidden" && style.display !== "none";
      const enabled = primary.getAttribute("aria-disabled") !== "true" && !primary.hasAttribute("disabled");
      if (!visible || !enabled || !(primary.textContent || "").includes(expected)) return false;
      if (window.__probeControl === null) window.__probeControl = performance.now();
      if (window.__probeHeading === null) {
        const heading = [...document.querySelectorAll("main h1, [data-skipwait-screen] h1, h1")].find(node => {
          const box = node.getBoundingClientRect(), css = getComputedStyle(node);
          return box.width > 0 && box.height > 0 && css.visibility !== "hidden" && css.display !== "none";
        });
        if (heading) window.__probeHeading = performance.now();
      }
      return true;
    }, spec.control, { timeout: 60_000, polling: 50 });
    await page.waitForTimeout(2500);
    const measured = await page.evaluate(() => ({
      lcpMs: window.__networkLcp === null ? null : Math.round(window.__networkLcp),
      headingMs: window.__probeHeading === null ? null : Math.round(window.__probeHeading),
      controlMs: window.__probeControl === null ? null : Math.round(window.__probeControl),
    }));
    Object.assign(result, measured);
    result.heading = scrub(await page.locator("h1").filter({ visible: true }).first().innerText().catch(() => null));
    result.control = scrub(await page.locator("main [data-g-primary], [data-skipwait-screen] [data-g-primary]").first().innerText().catch(() => null));
    result.fails.push(...evaluateBudget({ lcpMs: measured.lcpMs, commitMs: measured.controlMs }));
    result.dimensions = await page.evaluate(() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth }));
    if (result.dimensions.document > viewport.width) result.fails.push(`Horizontal overflow: ${result.dimensions.document} > ${viewport.width}`);
    assert.deepEqual(result.blockedWrites, []);
    assert.deepEqual(result.pageErrors, []);
    if (number === 1) {
      result.screenshot = join(directory, `${routeKey}-${phase}-${width}.png`);
      await page.screenshot({ path: result.screenshot, fullPage: true, animations: "disabled" }).catch(() => {});
    }
  } catch (error) { result.fails.push(error instanceof Error ? error.message : String(error)); }
  finally {
    result.apiEvents = apiEvents.map(event => ({ ...event, path: scrub(event.path) }));
    result.sourceUnchanged = JSON.stringify(identity()) === JSON.stringify(source);
    if (!result.sourceUnchanged) result.fails.push("Source changed during sample");
    result.verdict = result.fails.length ? "RED" : "GREEN";
    writeFileSync(join(directory, "result.json"), scrub(JSON.stringify(result, null, 2)) + "\n");
    console.log(`${routeKey} ${width}px ${phase}-${number}: ${result.verdict}; LCP=${result.lcpMs ?? "unmeasured"}ms; heading=${result.headingMs ?? "unmeasured"}ms; control=${result.controlMs ?? "unmeasured"}ms`);
    for (const fail of result.fails) console.log(`  ${scrub(fail)}`);
    await context.close();
    await browser.close();
  }
  return result;
}
const results = [];
try {
  for (const routeKey of only) {
    for (const [width, pairs] of [[390, pairs390], [1280, pairs1280]]) {
      for (let number = 1; number <= pairs; number++) {
        for (const phase of ["landing", "shell"]) results.push(await sample(routeKey, phase, width, number));
      }
    }
  }
} finally { await new Promise(done => server.close(done)); }
const summary = {};
for (const routeKey of only) {
  summary[routeKey] = {};
  for (const width of [390, 1280]) {
    summary[routeKey][width] = Object.fromEntries(["landing", "shell"].map(phase => {
      const runs = results.filter(result => result.route === routeKey && result.phase === phase && result.width === width);
      const mean = key => runs.length ? Math.round(runs.reduce((sum, result) => sum + (result[key] ?? NaN), 0) / runs.length) : null;
      return [phase, { samples: runs.length, green: runs.filter(result => result.verdict === "GREEN").length, lcpMs: runs.map(result => result.lcpMs), meanLcpMs: mean("lcpMs"), controlMs: runs.map(result => result.controlMs), meanControlMs: mean("controlMs") }];
    }));
  }
}
const document = { source, manifestHash, synthetic: true, budgets: NETWORK_BUDGET, summary, results };
writeFileSync(join(output, "summary.json"), JSON.stringify(document, null, 2) + "\n");
console.log(JSON.stringify(summary));
