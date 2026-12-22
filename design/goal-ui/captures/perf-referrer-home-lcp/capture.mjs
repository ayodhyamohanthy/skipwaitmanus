// PERF-referrer-home-lcp (Refs #2960): paired slow-4G A/B of /referrer-home on one production build. Adapted from
// design/goal-ui/captures/perf-signed-in-route-preload/capture.mjs with the same fixtures, throttle, budgets,
// selectors and privacy checks; this copy also records the LCP element and the primary-action commit time for
// /referrer-home and takes the viewport from VIEWPORT (1280 -> 1280x900, default PHONE 390x844).
// Usage: [ROUTE=/inbox] [VIEWPORT=1280] node <this file> <absolute artifact root> [pairs, default 3] [hint|signed-in]
// Each pair measures "landing" (/inbox answered with index.html: what Cloudflare Pages serves today, with no file of the
// route's own) and then "shell" (/referrer-home answered with referrer-home.html, as Pages serves a route's own file), in
// fresh browsers. The bundle, fixtures and network are identical; only the HTML differs. All traffic stays local;
// fixtures are read-only.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { extname, join, relative, resolve, sep } from "node:path";
import { brotliCompressSync, constants } from "node:zlib";
import { chromium } from "playwright";
import { evaluateBudget, NETWORK_BUDGET, PHONE, throttleSlow4G } from "../../../../scripts/liveQaNetwork.mjs";

const root = resolve(import.meta.dirname, "../../../..");
const output = resolve(process.argv[2] ?? join(root, "artifacts/bug-2178"));
const route = process.env.ROUTE ?? "/inbox";
assert.ok(["/inbox", "/referrer-home"].includes(route), "ROUTE is /inbox or /referrer-home");
const viewport = process.env.VIEWPORT === "1280" ? { width: 1280, height: 900 } : PHONE;
const samples = Number(process.argv[3] ?? 3);
assert.ok(Number.isSafeInteger(samples) && samples >= 1 && samples <= 8);
const hint = process.argv[4] === "hint";
const signedInMark = process.argv[4] === "signed-in";
assert.ok(process.argv[4] === undefined || hint || signedInMark, "The fourth argument is absent, hint or signed-in");
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
const identity = () => ({ head: git("rev-parse", "HEAD"), diffSha256: createHash("sha256").update(git("diff", "HEAD", "--binary")).digest("hex") });
const source = identity();
const publicRoot = join(root, "dist/public");
assert.ok(existsSync(join(publicRoot, `${route.slice(1)}.html`)), `Build and prerender first: ${route.slice(1)}.html is missing`);
const manifest = JSON.parse(readFileSync(join(publicRoot, ".vite/manifest.json"), "utf8"));
const manifestHash = createHash("sha256").update(JSON.stringify(manifest)).digest("hex");
const inboxModules = Object.fromEntries(Object.entries(manifest).filter(([key]) => /UnifiedInbox|GoalInbox/.test(key) || key === "index.html"));
const privateCanaries = ["Fictional Private Candidate", "private-candidate@example.net", "synthetic-private-resume.pdf"];
const person = { id: 77, name: "Synthetic Referrer", email: "referrer@example.net", role: "user", openId: "synthetic-bug-2178", loginMethod: "test_seed" };
const access = { verifiedCompanyAccess: true, codeRequired: false, workEmailDomain: "example.com", companyName: "Example Works", companyInitials: "EW" };
const pending = { id: 21781, companyDomain: "example.com", companyName: "Example Works", companyInitials: "EW", status: "pending", unreadMessageCount: 0, updatedAt: "2026-12-06T09:00:00.000Z", jobTitle: "Engineering", candidateName: privateCanaries[0], candidateEmail: privateCanaries[1], resumeUrl: `/${privateCanaries[2]}` };
const protectedPath = path => /^\/api\/referrer(?:\/|-)/.test(path) || path === "/api/company-referrals/inbox";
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
prepare(publicRoot); // Compression completes before either browser's cold navigation.
let apiEvents = [];
function fixture(url) {
  if (url.pathname.startsWith("/api/trpc/")) {
    const answers = url.pathname.slice("/api/trpc/".length).split(",").map(procedure => ({ result: { data: { json: procedure === "auth.me" ? person : null } } }));
    return url.searchParams.has("batch") ? answers : answers[0];
  }
  if (url.pathname === "/api/company-referrals/access") return access;
  if (url.pathname === "/api/company-referrals/mine") return { requests: [] };
  if (url.pathname === "/api/referrer/home-bundle" && url.searchParams.get("parts") === "inbox") return { access, inboxNew: { requests: [pending] }, inboxCompleted: { requests: [] }, failed: [] };
  if (url.pathname === "/api/referrer/home-bundle" && !url.searchParams.has("parts")) return { access, preferences: {}, inboxNew: { requests: [], hasEverReviewed: true }, inboxCompleted: { requests: [] }, profile: null, impact: null, thankYous: null, home: null, failed: [] };
  if (url.pathname === "/api/referrer/colleague-invite") return { enabled: false };
  if (url.pathname === "/api/referrer-fast-track/me") return { link: null };
  if (url.pathname === "/api/trust/score-summary") return { summary: null };
  if (protectedPath(url.pathname)) return null;
  if (url.pathname === "/api/credits/summary") return { summary: { totalAvailable: 3 } };
  if (url.pathname === "/api/account/preferences") return { preferences: { timeZone: "UTC", dateFormat: "dmy", language: "en" } };
  if (url.pathname === "/api/auth/passkey/availability") return { enabled: false };
  if (url.pathname.includes("notification")) return { notifications: [], unreadCount: 0 };
  return {};
}
const server = createServer(async (request, response) => {
  const url = new URL(request.url, "http://127.0.0.1");
  if (!["GET", "HEAD"].includes(request.method)) { response.writeHead(405).end(); return; }
  if (url.pathname.startsWith("/api/")) {
    const event = { path: url.pathname + url.search, method: request.method, startedAt: Date.now() };
    apiEvents.push(event);
    await delay(700);
    const body = fixture(url);
    event.finishedAt = Date.now();
    event.status = body === null ? 500 : 200;
    response.writeHead(event.status, { "Content-Type": "application/json", "Cache-Control": "no-store" }).end(JSON.stringify(body ?? { error: "Unexpected protected read" }));
    return;
  }
  // Cloudflare Pages serves /inbox from inbox.html when the file exists; "landing" serves index.html as today.
  const ownFile = !extname(url.pathname) && servePhase === "shell" ? assets.get(`${url.pathname}.html`) : undefined;
  const asset = ownFile ?? assets.get(url.pathname) ?? (extname(url.pathname) ? null : assets.get("/index.html"));
  if (!asset) { response.writeHead(404).end(); return; }
  response.writeHead(200, { "Content-Type": asset.type, "Cache-Control": "no-store", "Content-Length": asset.bytes.length, ...(asset.brotli ? { "Content-Encoding": "br", Vary: "Accept-Encoding" } : {}) });
  response.end(request.method === "HEAD" ? undefined : asset.bytes);
});
await new Promise(done => server.listen(0, "127.0.0.1", done));
const address = server.address();
assert.ok(address && typeof address === "object");
const origin = `http://127.0.0.1:${address.port}`;
const results = [];
let servePhase = "landing";
async function capture(phase, number) {
  servePhase = phase;
  assert.deepEqual(identity(), source, "Source changed before sample");
  const directory = join(output, `${phase}-${number}`, "tmp");
  assert.equal(execFileSync("git", ["check-ignore", join(directory, "result.json")], { cwd: root, encoding: "utf8" }).trim(), join(directory, "result.json"), "Artifacts must use existing ignore rules");
  assert.equal(existsSync(join(directory, "result.json")), false, "Never overwrite an earlier sample");
  mkdirSync(directory, { recursive: true });
  apiEvents = [];
  const result = { sample: number, phase, returningReferrerHint: hint, signedInMark: hint || signedInMark, viewport, route, source, manifestHash, synthetic: true, apiDelayMs: 700, compression: "brotli quality 5", budgets: NETWORK_BUDGET, fails: [], blockedExternal: [], blockedWrites: [], protectedCalls: [], pageErrors: [] };
  results.push(result);
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport, locale: "en-US", serviceWorkers: "block" });
  const page = await context.newPage();
  page.setDefaultTimeout(60_000);
  const session = await context.newCDPSession(page);
  await throttleSlow4G(session);
  let accessReceived = false, authMeReceived = false, navigationTimestamp = null;
  const network = new Map();
  session.on("Network.requestWillBeSent", event => {
    if (event.type === "Document" && navigationTimestamp === null) navigationTimestamp = event.timestamp;
    network.set(event.requestId, { url: event.request.url, type: event.type, start: event.timestamp, initiator: event.initiator, method: event.request.method });
  });
  session.on("Network.responseReceived", event => { Object.assign(network.get(event.requestId) ?? {}, { response: event.timestamp, status: event.response.status, fromDiskCache: event.response.fromDiskCache, fromServiceWorker: event.response.fromServiceWorker, protocol: event.response.protocol }); });
  session.on("Network.loadingFinished", event => { Object.assign(network.get(event.requestId) ?? {}, { end: event.timestamp, transferBytes: event.encodedDataLength }); });
  session.on("Network.loadingFailed", event => { Object.assign(network.get(event.requestId) ?? {}, { end: event.timestamp, error: event.errorText }); });
  page.on("pageerror", error => result.pageErrors.push(error.message));
  page.on("response", response => { const pathname = new URL(response.url()).pathname; if (pathname === "/api/company-referrals/access" && response.status() === 200) accessReceived = true; if (pathname.startsWith("/api/trpc/auth.me") && response.status() === 200) authMeReceived = true; });
  page.on("request", request => { const url = new URL(request.url()); if (protectedPath(url.pathname)) result.protectedCalls.push({ path: url.pathname + url.search, beforeAccess: !accessReceived, beforeAuthMe: !authMeReceived, method: request.method() }); });
  await context.route("**/*", route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin !== origin) { result.blockedExternal.push(url.origin + url.pathname); return route.abort("blockedbyclient"); }
    if (!["GET", "HEAD"].includes(request.method())) { result.blockedWrites.push({ path: url.pathname, method: request.method() }); return route.abort("blockedbyclient"); }
    return route.continue();
  });
  await context.addInitScript(({ userId, hint, signedInMark }) => {
    localStorage.setItem("skipwait:cookie-consent", "essential");
    if (hint) localStorage.setItem("sw-home-prefetch-ok", "1");
    if (hint || signedInMark) localStorage.setItem("sw-signed-in", "1");
    // Returning account: English is saved and its one-time device language capture already completed.
    localStorage.setItem("sw:language", "en");
    localStorage.setItem(`sw:signup-language-sent:${userId}`, "1");
    window.__networkLcp = null;
    window.__networkLcpElement = null;
    window.__networkCommit = null;
    window.__networkCommitLabel = null;
    window.__reviewCommit = null;
    new PerformanceObserver(list => {
      for (const entry of list.getEntries()) {
        window.__networkLcp = entry.startTime;
        if (entry.element) {
          const element = entry.element;
          const rect = element.getBoundingClientRect();
          window.__networkLcpElement = { tag: element.tagName.toLowerCase(), id: element.id || null, className: typeof element.className === "string" ? element.className.slice(0, 160) : null, text: (element.textContent || "").trim().replace(/\s+/g, " ").slice(0, 160), rect: { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) } };
        } else if (entry.url) window.__networkLcpElement = { url: entry.url };
      }
    }).observe({ type: "largest-contentful-paint", buffered: true });
  }, { userId: String(person.id), hint, signedInMark });
  try {
    result.status = (await page.goto(`${origin}${route}`, { waitUntil: "domcontentloaded", timeout: 120_000 }))?.status() ?? null;
    if (route === "/referrer-home") {
      await page.locator("main h1").first().waitFor({ state: "visible", timeout: 60_000 });
      // Same primary-action selector, visibility/disabled checks and 50ms polling as live QA.
      try {
        await page.waitForFunction(() => [...document.querySelectorAll('[data-g-primary="true"]')].some(element => {
          const style = getComputedStyle(element), rect = element.getBoundingClientRect();
          const ready = rect.width > 0 && rect.height > 0 && style.visibility !== "hidden" && style.display !== "none" && !element.matches(':disabled, [aria-disabled="true"], [aria-busy="true"]');
          if (ready && window.__networkCommit === null) { window.__networkCommit = performance.now(); window.__networkCommitLabel = element.textContent.trim(); }
          return ready;
        }), null, { timeout: 60_000, polling: 50 });
      } catch { /* reported below if the measure stays null */ }
      await page.waitForTimeout(2500);
      const measured = await page.evaluate(() => ({ lcpMs: window.__networkLcp === null ? null : Math.round(window.__networkLcp), lcpElement: window.__networkLcpElement, commitMs: window.__networkCommit === null ? null : Math.round(window.__networkCommit), primaryLabel: window.__networkCommitLabel }));
      Object.assign(result, measured);
      result.heading = await page.locator("main h1").first().innerText();
      if (result.lcpMs === null || result.lcpMs > NETWORK_BUDGET.lcpMs) result.fails.push(`LCP ${result.lcpMs} ms exceeds ${NETWORK_BUDGET.lcpMs} ms`);
      if (measured.commitMs !== null && measured.commitMs > NETWORK_BUDGET.commitMs) result.fails.push(`Primary usable ${measured.commitMs} ms exceeds ${NETWORK_BUDGET.commitMs} ms`);
      assert.ok(result.protectedCalls.every(call => call.method === "GET"), "Protected referrer reads are GETs");
      // A first visit (signed-in mark without the returning hint) sends no protected read before the signed-in identity check.
      assert.ok(hint ? true : result.protectedCalls.every(call => !call.beforeAuthMe), "Protected referrer read must follow the signed-in identity check");
      assert.deepEqual(result.blockedWrites, []);
      assert.deepEqual(result.pageErrors, []);
      result.dimensions = await page.evaluate(() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth }));
      assert.ok(result.dimensions.document <= viewport.width, "Horizontal overflow");
      result.privacyAndAccessPassed = true;
      writeFileSync(join(directory, "page.html"), await page.content());
      writeFileSync(join(directory, "accessibility.txt"), await page.locator("body").ariaSnapshot());
      return;
    }
    // Same primary-action selector, visibility/disabled checks, clock and 50ms polling as live QA.
    await page.waitForFunction(() => [...document.querySelectorAll('[data-g-primary="true"]')].some(element => {
      const style = getComputedStyle(element), rect = element.getBoundingClientRect();
      const ready = rect.width > 0 && rect.height > 0 && style.visibility !== "hidden" && style.display !== "none" && !element.matches(':disabled, [aria-disabled="true"], [aria-busy="true"]');
      if (ready && window.__networkCommit === null) { window.__networkCommit = performance.now(); window.__networkCommitLabel = element.textContent.trim(); }
      if (ready && element.textContent.trim() === "Review the request" && window.__reviewCommit === null) window.__reviewCommit = performance.now();
      return ready;
    }), null, { timeout: 60_000, polling: 50 });
    await page.waitForFunction(() => [...document.querySelectorAll('[data-g-primary="true"]')].some(element => {
      const style = getComputedStyle(element), rect = element.getBoundingClientRect();
      const ready = element.textContent.trim() === "Review the request" && rect.width > 0 && rect.height > 0 && style.visibility !== "hidden" && style.display !== "none" && !element.matches(':disabled, [aria-disabled="true"], [aria-busy="true"]');
      if (ready && window.__reviewCommit === null) window.__reviewCommit = performance.now();
      return ready;
    }), null, { timeout: 60_000, polling: 50 });
    await page.waitForTimeout(1500);
    const measured = await page.evaluate(() => ({ lcpMs: window.__networkLcp === null ? null : Math.round(window.__networkLcp), lcpElement: window.__networkLcpElement, commitMs: window.__networkCommit === null ? null : Math.round(window.__networkCommit), reviewMs: window.__reviewCommit === null ? null : Math.round(window.__reviewCommit), primaryLabel: window.__networkCommitLabel }));
    Object.assign(result, measured);
    result.fails.push(...evaluateBudget(measured));
    if (measured.reviewMs > NETWORK_BUDGET.commitMs) result.fails.push(`Real Review usable ${measured.reviewMs} ms exceeds 5000 ms`);
    if (measured.primaryLabel !== "Review the request") result.fails.push(`Premature primary action: ${measured.primaryLabel}`);
    const main = page.locator('main[data-skipwait-screen="inbox"]');
    const review = main.getByRole("link", { name: "Review the request", exact: true });
    assert.equal(await review.getAttribute("href"), "/conversation/21781?from=inbox");
    assert.equal(await main.getByRole("link", { name: /^Seeker · identity hidden/ }).count(), 1);
    const body = await page.locator("body").innerText(), html = await page.content();
    for (const canary of privateCanaries) assert.equal(body.includes(canary) || html.includes(canary), false, `Private canary leaked: ${canary}`);
    const early = result.protectedCalls.filter(call => call.beforeAccess);
    assert.ok(result.protectedCalls.length > 0 && result.protectedCalls.every(call => call.method === "GET"), "Protected inbox reads are GETs");
    // A returning referrer's page may start only the inbox bundle at load; with no hint nothing protected precedes access.
    assert.ok(hint ? early.length <= 1 && early.every(call => call.path === "/api/referrer/home-bundle?parts=inbox") : early.length === 0, "Protected inbox read must follow verified access");
    assert.deepEqual(result.blockedWrites, []);
    assert.deepEqual(result.pageErrors, []);
    result.dimensions = await page.evaluate(() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth }));
    assert.ok(result.dimensions.document <= viewport.width, "Horizontal overflow");
    result.privacyAndAccessPassed = true;
    writeFileSync(join(directory, "page.html"), html);
    writeFileSync(join(directory, "accessibility.txt"), await page.locator("body").ariaSnapshot());
  } catch (error) { result.fails.push(error instanceof Error ? error.message : String(error)); }
  finally {
    try { await page.screenshot({ path: join(directory, `${route.slice(1)}-${viewport.width}.png`), fullPage: true, animations: "disabled" }); } catch (error) { result.fails.push(`Capture failed: ${String(error)}`); }
    result.resources = await page.evaluate(() => performance.getEntriesByType("resource").map(entry => ({ path: new URL(entry.name).pathname + new URL(entry.name).search, initiatorType: entry.initiatorType, startMs: entry.startTime, endMs: entry.responseEnd, durationMs: entry.duration, transferBytes: entry.transferSize, encodedBytes: entry.encodedBodySize, decodedBytes: entry.decodedBodySize }))).catch(() => []);
    result.waterfall = [...network.values()].map(entry => ({ ...entry, path: new URL(entry.url).pathname + new URL(entry.url).search, startMs: (entry.start - navigationTimestamp) * 1000, responseMs: entry.response ? (entry.response - navigationTimestamp) * 1000 : null, endMs: entry.end ? (entry.end - navigationTimestamp) * 1000 : null }));
    result.apiEvents = [...apiEvents];
    result.sourceUnchanged = JSON.stringify(identity()) === JSON.stringify(source);
    if (!result.sourceUnchanged) result.fails.push("Source changed during sample");
    result.verdict = result.fails.length ? "RED" : "GREEN";
    writeFileSync(join(directory, "result.json"), JSON.stringify(result, null, 2) + "\n");
    writeFileSync(join(directory, "manifest.json"), JSON.stringify({ manifestHash, inboxModules, manifest }, null, 2) + "\n");
    console.log(`${phase}-${number}: ${result.verdict}; LCP=${result.lcpMs ?? "unmeasured"}ms; primary=${result.commitMs ?? "unmeasured"}ms; Review=${result.reviewMs ?? "unmeasured"}ms; element=${result.lcpElement ? `${result.lcpElement.tag}${result.lcpElement.className ? "." + result.lcpElement.className.split(" ")[0] : ""} "${(result.lcpElement.text ?? "").slice(0, 40)}"` : "unmeasured"}; ${directory}`);
    for (const fail of result.fails) console.log(`  ${fail}`);
    await context.close();
    await browser.close();
  }
}
try {
  for (let number = 1; number <= samples; number++) {
    for (const phase of ["landing", "shell"]) {
      try { await capture(phase, number); } catch (error) { console.error(`${phase}-${number} failed before navigation: ${String(error)}`); results.push({ sample: number, phase, verdict: "RED", fails: [String(error)] }); }
    }
  }
} finally {
  await new Promise(done => server.close(done));
}
const summary = Object.fromEntries(["landing", "shell"].map(phase => {
  const runs = results.filter(result => result.phase === phase);
  const mean = key => Math.round(runs.reduce((sum, result) => sum + (result[key] ?? NaN), 0) / runs.length);
  return [phase, { samples: runs.length, green: runs.filter(result => result.verdict === "GREEN").length, lcpMs: runs.map(result => result.lcpMs), meanLcpMs: mean("lcpMs"), commitMs: runs.map(result => result.commitMs), meanCommitMs: mean("commitMs"), reviewMs: runs.map(result => result.reviewMs), meanReviewMs: mean("reviewMs"), lcpElements: runs.map(result => result.lcpElement ?? null) }];
}));
mkdirSync(output, { recursive: true });
writeFileSync(join(output, "summary.json"), JSON.stringify({ source, manifestHash, mode: hint ? "hint" : signedInMark ? "signed-in" : "none", viewport, route, summary }, null, 2) + "\n");
console.log(JSON.stringify(summary));
if (results.some(result => result.verdict !== "GREEN")) process.exitCode = 1;
