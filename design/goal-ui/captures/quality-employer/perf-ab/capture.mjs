// PERF-employer-routes-lcp: paired slow-4G A/B of one signed-in employer route on one local production build.
// Adapted from design/goal-ui/captures/perf-referrer-routes-lcp/capture.mjs with the same throttle, budgets,
// fixtures, privacy checks and fresh-browser samples. Each pair serves the route from the landing fallback
// (dist/public/index.html, what Pages answered before its own shell existed) and then from the route's own shell
// (dist/public/<route>.html when the build emits it, else the same template with the route page's manifest preloads
// added as scripts/routePreload.ts would add them — the pre-change measurement). The bundle, fixtures and network
// stay identical; only the HTML served for the route differs.
// Usage: ROUTE=/employer/talent node design/goal-ui/captures/quality-employer/perf-ab/capture.mjs <output dir> [pairs390=3] [pairs1280=2]
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { extname, join, relative, resolve, sep } from "node:path";
import { brotliCompressSync, constants } from "node:zlib";
import { chromium } from "playwright";
import { evaluateBudget, NETWORK_BUDGET, throttleSlow4G } from "../../../../../scripts/liveQaNetwork.mjs";

const root = resolve(import.meta.dirname, "../../../../..");
const route = process.env.ROUTE ?? "";
const ROUTES = {
  "/employer": ["src/pages/EmployerDashboard.tsx", "src/pages/goal/employer/GoalEmployer.tsx"],
  "/employer/talent": ["src/pages/TalentDiscovery.tsx", "src/pages/goal/employer-talent/GoalEmployerTalent.tsx"],
  "/employer/billing": ["src/pages/EmployerBilling.tsx", "src/pages/goal/employer-billing/GoalEmployerBilling.tsx"],
  "/employer/opportunities": ["src/pages/EmployerOpportunities.tsx", "src/pages/goal/employer/GoalEmployerOpportunities.tsx"],
  "/post-opportunity": ["src/pages/PostOpportunity.tsx", "src/pages/goal/post-opportunity/GoalPostOpportunity.tsx"],
};
assert.ok(Object.hasOwn(ROUTES, route), `ROUTE is one of ${Object.keys(ROUTES).join(", ")}`);
const slug = route.replace(/^\//, "").replace(/\//g, "-");
const output = resolve(process.argv[2] ?? join("/tmp", `perf-employer-routes-${slug}`));
const pairs390 = Number(process.argv[3] ?? 3);
const pairs1280 = Number(process.argv[4] ?? 2);
assert.ok(Number.isSafeInteger(pairs390) && pairs390 >= 1 && pairs390 <= 6, "pairs390 is 1..6");
assert.ok(Number.isSafeInteger(pairs1280) && pairs1280 >= 1 && pairs1280 <= 6, "pairs1280 is 1..6");
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
const identity = () => ({ head: git("rev-parse", "HEAD"), diffSha256: createHash("sha256").update(git("diff", "HEAD", "--binary")).digest("hex") });
const source = identity();
const publicRoot = join(root, "dist/public");
assert.ok(existsSync(join(publicRoot, "index.html")), "Build first");
const manifest = JSON.parse(readFileSync(join(publicRoot, ".vite/manifest.json"), "utf8"));
const manifestHash = createHash("sha256").update(JSON.stringify(manifest)).digest("hex");
const routeHtmlPath = join(publicRoot, `${route.slice(1)}.html`);
const indexHtml = readFileSync(join(publicRoot, "index.html"), "utf8");
// PERF-employer-routes-lcp: once the build emits a route's own shell, the default pair would serve the same HTML
// in both phases. FORCE_LANDING=1 serves the pre-change landing HTML as phase A (for /employer/billing with this
// row's early-read branch removed from index.html) and the built route shell as phase B, so one bundle is measured
// with only the served HTML differing.
const forceLanding = process.env.FORCE_LANDING === "1";
const withoutEarlyReadScript = html => html.replace(/<script>\s*\/\/ Refs #2975[\s\S]*?<\/script>/, "");
const beforeHtml = route === "/employer/billing" ? withoutEarlyReadScript(indexHtml) : indexHtml;
if (forceLanding && route === "/employer/billing") assert.notEqual(beforeHtml, indexHtml, "billing early-read script is present in index.html");
// What Cloudflare Pages serves for this route today: its own HTML when one exists (e.g. /verify's entry
// page), else the landing fallback (index.html).
const existingRouteHtml = existsSync(routeHtmlPath) ? readFileSync(routeHtmlPath, "utf8") : null;
// A prerendered public route (e.g. /employer's employer.html snapshot) is served as it is; FORCE_LANDING only
// compares the bare shells this row added, whose pre-change HTML was the landing fallback.
const existingIsSnapshot = existingRouteHtml !== null && existingRouteHtml.includes("data-skipwait-snapshot=");
const forceThisRoute = forceLanding && !existingIsSnapshot;
const landingHtml = forceThisRoute ? beforeHtml : existingRouteHtml ?? indexHtml;

// Preload links exactly as scripts/routePreload.ts adds them, used only when the built route shell is absent.
function routeShellHtml() {
  const loaded = new Set(Array.from(landingHtml.matchAll(/(?:src|href)="\/(assets\/[^"]+)"/g), match => match[1]));
  const modules = new Set(), styles = new Set(), seen = new Set();
  const visit = key => {
    if (seen.has(key)) return;
    const chunk = manifest[key];
    assert.ok(chunk, `manifest has no ${key}`);
    seen.add(key);
    if (chunk.isEntry) return;
    if (!loaded.has(chunk.file)) modules.add(chunk.file);
    for (const css of chunk.css ?? []) if (!loaded.has(css)) styles.add(css);
    for (const imported of chunk.imports ?? []) visit(imported);
  };
  for (const pageModule of ROUTES[route]) {
    let key = pageModule;
    if (!Object.hasOwn(manifest, key)) {
      const matches = Object.entries(manifest).filter(([, chunk]) => chunk.src === undefined && chunk.isDynamicEntry === true && chunk.name === pageModule.slice(pageModule.lastIndexOf("/") + 1, -4)).map(([k]) => k);
      assert.equal(matches.length, 1, `unique facade entry for ${pageModule}`);
      key = matches[0];
    }
    visit(key);
  }
  if (modules.size === 0 && styles.size === 0) return landingHtml;
  const links = [...modules].map(file => `<link rel="modulepreload" crossorigin href="/${file}" />`).join("")
    + [...styles].map(file => `<link rel="stylesheet" href="/${file}" />`).join("");
  return landingHtml.replace("</head>", () => `${links}</head>`);
}
const shellHtml = forceThisRoute && existingRouteHtml ? existingRouteHtml : routeShellHtml();
const shellSource = forceThisRoute && existingRouteHtml ? "built-route-shell" : existingRouteHtml ? "synthesized-over-route-entry" : "synthesized-over-landing";

const person = { id: 77, name: "Synthetic Employer", email: "employer@example.net", role: "user", openId: "synthetic-perf-employer-routes", loginMethod: "test_seed" };
const access = { verified: true, verifiedCompanyAccess: true, domain: "example.com", workEmailDomain: "example.com", companyName: "Example Works", companyInitials: "EW", codeRequired: false };
const account = { id: 7, companyName: "Northwind Robotics", billingEmail: "hire@northwind.example", credits: 8, budgetMonthlyUsdCents: 5000, approvalStatus: "approved" };
const opportunity = { id: 91, companyDomain: "example.com", kind: "hiring_now", roleTitle: "Platform Engineer", location: "Remote", isActive: true, sponsoredTier: null, sponsoredUntil: null, isSponsored: false };
const talent = [
  { displayRef: "tal_nfAQM_mhMoW-xVAnLby9eKLM", headline: "Backend engineer", location: "Pune", skills: ["Go", "Postgres"], isUnlocked: false },
  { displayRef: "tal_sj50_1A9Gy4ztL3B_o7TbNls", headline: "Product designer", location: null, skills: ["Figma"], isUnlocked: true },
];
const talentProfile = { headline: "Product designer", skills: ["Figma"], experience: "6-10 years", expertise: ["Design systems", "Figma"], unlockedAt: "2026-11-01T10:00:00.000Z", expiresAt: "2026-12-01T10:00:00.000Z" };
const protectedPath = path => /^\/api\/employer(?:\/|-)/.test(path) || path.startsWith("/api/opportunities") || path.startsWith("/api/company-referrals") || path === "/api/profile/me";
const delay = ms => new Promise(done => setTimeout(done, ms));
const mime = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".woff2": "font/woff2", ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp", ".ico": "image/x-icon" };
const assets = new Map();
function prepare(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const file = join(directory, entry.name);
    if (entry.isDirectory()) prepare(file);
    else if (entry.isFile()) {
      const bytes = readFileSync(file), extension = extname(file);
      const brotli = /\.(?:html|js|css|json|svg)$/.test(file);
      assets.set(`/${relative(publicRoot, file).split(sep).join("/")}`, { bytes: brotli ? brotliCompressSync(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } }) : bytes, type: mime[extension] ?? "application/octet-stream", brotli });
    }
  }
}
prepare(publicRoot);
let apiEvents = [];
function fixture(url) {
  if (url.pathname.startsWith("/api/trpc/")) {
    const answers = url.pathname.slice("/api/trpc/".length).split(",").map(procedure => ({ result: { data: { json: procedure === "auth.me" ? person : null } } }));
    return url.searchParams.has("batch") ? answers : answers[0];
  }
  if (url.pathname === "/api/employer/account") return { account };
  if (url.pathname === "/api/employer/opportunities") return { opportunities: [opportunity] };
  if (url.pathname === "/api/employer/spend-history") return { spend: [] };
  if (url.pathname === "/api/employer/talent") return { talent };
  if (url.pathname.startsWith("/api/employer/talent/")) return { profile: talentProfile };
  if (url.pathname === "/api/opportunities/last-rules") return { rules: [], rulesVersion: null };
  if (url.pathname === "/api/company-referrals/access") return access;
  if (url.pathname === "/api/companies") return { companies: [] };
  if (url.pathname === "/api/profile/me") return { profile: { handle: null } };
  if (url.pathname === "/api/credits/summary") return { summary: { totalAvailable: 0 } };
  if (url.pathname === "/api/account/preferences") return { preferences: { timeZone: "UTC", dateFormat: "dmy", language: "en" } };
  if (url.pathname === "/api/auth/passkey/availability") return { enabled: false };
  if (url.pathname.includes("notification")) return { notifications: [], unreadCount: 0 };
  return {};
}
let servePhase = "landing";
const server = createServer(async (request, response) => {
  const url = new URL(request.url, "http://127.0.0.1");
  if (!["GET", "HEAD"].includes(request.method)) { response.writeHead(405).end(); return; }
  if (url.pathname.startsWith("/api/")) {
    const event = { path: url.pathname + url.search, method: request.method, startedAt: Date.now() };
    apiEvents.push(event);
    await delay(700);
    const body = fixture(url);
    event.finishedAt = Date.now();
    event.status = 200;
    response.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" }).end(JSON.stringify(body));
    return;
  }
  if (!extname(url.pathname) && url.pathname === route && (servePhase === "shell" || existingRouteHtml)) {
    const html = Buffer.from(servePhase === "shell" ? shellHtml : landingHtml);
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
const address = server.address();
assert.ok(address && typeof address === "object");
const origin = `http://127.0.0.1:${address.port}`;
const results = [];

async function capture(phase, width, number) {
  servePhase = phase;
  assert.deepEqual(identity(), source, "Source changed before sample");
  const directory = join(output, `${phase}-${width}-${number}`);
  mkdirSync(directory, { recursive: true });
  apiEvents = [];
  const viewport = { width, height: width === 390 ? 844 : 900 };
  const result = { route, sample: number, phase, width, viewport, source, manifestHash, shellSource, synthetic: true, apiDelayMs: 700, compression: "brotli quality 5", budgets: NETWORK_BUDGET, fails: [], blockedExternal: [], blockedWrites: [], protectedCalls: [], pageErrors: [] };
  results.push(result);
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport, locale: "en-US", serviceWorkers: "block" });
  const page = await context.newPage();
  page.setDefaultTimeout(60_000);
  const session = await context.newCDPSession(page);
  await throttleSlow4G(session);
  page.on("pageerror", error => result.pageErrors.push(error.message));
  page.on("request", request => { const url = new URL(request.url()); if (protectedPath(url.pathname)) result.protectedCalls.push({ path: url.pathname + url.search, method: request.method() }); });
  await context.route("**/*", route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin !== origin) { result.blockedExternal.push(url.origin + url.pathname); return route.abort("blockedbyclient"); }
    if (!["GET", "HEAD"].includes(request.method())) { result.blockedWrites.push({ path: url.pathname, method: request.method() }); return route.abort("blockedbyclient"); }
    return route.continue();
  });
  await context.addInitScript(({ userId }) => {
    localStorage.setItem("skipwait:cookie-consent", "essential");
    localStorage.setItem("sw-signed-in", "1");
    localStorage.setItem("sw:language", "en");
    localStorage.setItem(`sw:signup-language-sent:${userId}`, "1");
    window.__networkLcp = null;
    window.__lcpElement = null;
    window.__probeHeading = null;
    new PerformanceObserver(list => { for (const entry of list.getEntries()) { window.__networkLcp = entry.startTime; const element = entry.element; window.__lcpElement = element ? { tag: element.tagName, text: (element.textContent || "").trim().slice(0, 80), size: entry.size } : null; } }).observe({ type: "largest-contentful-paint", buffered: true });
  }, { userId: String(person.id) });
  try {
    result.status = (await page.goto(`${origin}${route}`, { waitUntil: "domcontentloaded", timeout: 120_000 }))?.status() ?? null;
    await page.waitForFunction(() => {
      const heading = [...document.querySelectorAll("main h1, [data-skipwait-screen] h1, h1, main h2, [data-skipwait-screen] h2, h2")].find(element => {
        const style = getComputedStyle(element), rect = element.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0 && style.visibility !== "hidden" && style.display !== "none";
      });
      if (heading && window.__probeHeading === null) window.__probeHeading = performance.now();
      return Boolean(heading);
    }, null, { timeout: 60_000, polling: 50 });
    await page.waitForTimeout(2500);
    const measured = await page.evaluate(() => ({
      lcpMs: window.__networkLcp === null ? null : Math.round(window.__networkLcp),
      lcpElement: window.__lcpElement ?? null,
      headingMs: window.__probeHeading === null ? null : Math.round(window.__probeHeading),
    }));
    Object.assign(result, measured);
    result.heading = await page.locator("h1, h2").filter({ visible: true }).first().innerText().catch(() => null);
    result.fails.push(...evaluateBudget({ lcpMs: measured.lcpMs }).filter(fail => /LCP/.test(fail)));
    if (!measured.headingMs || measured.headingMs > NETWORK_BUDGET.commitMs) result.fails.push(`Heading usable ${measured.headingMs ?? "unmeasured"} ms exceeds ${NETWORK_BUDGET.commitMs} ms`);
    result.dimensions = await page.evaluate(() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth }));
    if (result.dimensions.document > viewport.width) result.fails.push(`Horizontal overflow: ${result.dimensions.document} > ${viewport.width}`);
    assert.deepEqual(result.blockedWrites, []);
    assert.deepEqual(result.pageErrors, []);
    result.protectedCalls = result.protectedCalls.map(call => ({ ...call, method: call.method }));
    result.screenshot = join(directory, `${slug}-${phase}-${width}.png`);
    await page.screenshot({ path: result.screenshot, fullPage: true, animations: "disabled" }).catch(() => {});
    result.resources = await page.evaluate(() => performance.getEntriesByType("resource").map(entry => ({ path: new URL(entry.name).pathname, initiatorType: entry.initiatorType, startMs: Math.round(entry.startTime), endMs: Math.round(entry.responseEnd), transferBytes: entry.transferSize }))).catch(() => []);
  } catch (error) { result.fails.push(error instanceof Error ? error.message : String(error)); }
  finally {
    result.apiEvents = [...apiEvents];
    result.sourceUnchanged = JSON.stringify(identity()) === JSON.stringify(source);
    if (!result.sourceUnchanged) result.fails.push("Source changed during sample");
    result.verdict = result.fails.length ? "RED" : "GREEN";
    writeFileSync(join(directory, "result.json"), JSON.stringify(result, null, 2) + "\n");
    console.log(`${route} ${width}px ${phase}-${number}: ${result.verdict}; LCP=${result.lcpMs ?? "unmeasured"}ms; heading=${result.headingMs ?? "unmeasured"}ms; ${directory}`);
    for (const fail of result.fails) console.log(`  ${fail}`);
    await context.close();
    await browser.close();
  }
}
try {
  for (const [width, pairs] of [[390, pairs390], [1280, pairs1280]]) {
    for (let number = 1; number <= pairs; number++) {
      for (const phase of ["landing", "shell"]) await capture(phase, width, number);
    }
  }
} finally {
  await new Promise(done => server.close(done));
}
const summary = {};
for (const width of [390, 1280]) {
  summary[width] = Object.fromEntries(["landing", "shell"].map(phase => {
    const runs = results.filter(result => result.phase === phase && result.width === width);
    const mean = key => runs.length ? Math.round(runs.reduce((sum, result) => sum + (result[key] ?? NaN), 0) / runs.length) : null;
    return [phase, { samples: runs.length, green: runs.filter(result => result.verdict === "GREEN").length, lcpMs: runs.map(result => result.lcpMs), meanLcpMs: mean("lcpMs"), headingMs: runs.map(result => result.headingMs), meanHeadingMs: mean("headingMs") }];
  }));
}
const document = { route, source, manifestHash, shellSource, synthetic: true, budgets: NETWORK_BUDGET, summary, results };
writeFileSync(join(output, "summary.json"), JSON.stringify(document, null, 2) + "\n");
console.log(JSON.stringify(summary));
if (results.some(result => result.verdict !== "GREEN")) process.exitCode = 1;
