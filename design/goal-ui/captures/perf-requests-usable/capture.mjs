// PERF-requests-usable (Refs #2665): local slow-4G A/B of /requests on one production build.
// The same signed-in seeker fixture, a 200 ms API answer (plus the slow-4G 150 ms latency), Brotli-5 assets, throttle
// and budgets are served two ways in alternating fresh browsers. The delay is calibrated so the landing arm's local LCP
// matches live QA #2665 (4096-4220 ms).
//   landing: /requests answered with index.html (what Cloudflare Pages served with no requests.html)
//   shell:   /requests answered with requests.html (the route shell prerender now writes, MyRequests preloaded)
// Only the HTML differs. All traffic is local; fixtures are read-only GETs. Usage: node <this file> [output dir]
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { extname, join, relative, resolve, sep } from "node:path";
import { brotliCompressSync, constants } from "node:zlib";
import { chromium } from "playwright";
import { evaluateBudget, NETWORK_BUDGET, PHONE, throttleSlow4G } from "../../../../scripts/liveQaNetwork.mjs";

const root = resolve(import.meta.dirname, "../../../..");
const output = resolve(process.argv[2] ?? import.meta.dirname);
mkdirSync(output, { recursive: true });
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
const source = { head: git("rev-parse", "HEAD"), diffSha256: createHash("sha256").update(git("diff", "HEAD", "--binary")).digest("hex") };
const publicRoot = join(root, "dist/public");
assert.ok(existsSync(join(publicRoot, "index.html")), "Run pnpm build first: dist/public/index.html is missing");
assert.ok(existsSync(join(publicRoot, "requests.html")), "Run pnpm build first: dist/public/requests.html is missing");
const manifest = JSON.parse(readFileSync(join(publicRoot, ".vite/manifest.json"), "utf8"));
const manifestHash = createHash("sha256").update(JSON.stringify(manifest)).digest("hex");
const landingHtml = readFileSync(join(publicRoot, "index.html"), "utf8");
const shellHtml = readFileSync(join(publicRoot, "requests.html"), "utf8");
assert.ok(landingHtml.includes('data-skipwait-snapshot="landing"'), "index.html must carry the landing snapshot");
assert.ok(!shellHtml.includes("data-skipwait-snapshot"), "requests.html must be a bare shell with no landing snapshot");
assert.ok(shellHtml.includes('rel="modulepreload"') && shellHtml.includes("/assets/MyRequests-"), "requests.html must preload MyRequests");

const apiDelayMs = Number(process.env.API_DELAY_MS ?? 200);
assert.ok(Number.isFinite(apiDelayMs) && apiDelayMs >= 0 && apiDelayMs <= 2000, "API_DELAY_MS must be 0-2000");
const person = { id: 404, name: "Ada Byron", email: "ada@example.com", role: "user", openId: "synthetic-perf-requests-usable", loginMethod: "test_seed" };
const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
const pending = {
  id: 4201, companyDomain: "acme.com", companyName: "Acme", companyInitials: "AC",
  title: "Product Designer", targetRoleUrl: "https://careers.acme.com/jobs/design", compensation: null,
  status: "pending", referrerId: null, referrerName: null, referrerTitle: null, queueStatus: null,
  waitingForCoverage: false, coverageVisibleAt: null, heldForReferrer: false, unclaimedAssignment: false,
  referrerMessage: null, unreadMessageCount: 0, createdAt: dayAgo, updatedAt: dayAgo, attachmentCount: 1,
};
const slots = { plan: "free", planLabel: "Free", open: 1, cap: 3, full: false, nextPlan: { id: "momentum", label: "Momentum", openRequests: 15 } };
const delay = ms => new Promise(done => setTimeout(done, ms));
const mime = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".woff2": "font/woff2", ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp", ".ico": "image/x-icon", ".webmanifest": "application/manifest+json", ".txt": "text/plain" };
const assets = new Map();
function prepare(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const file = join(directory, entry.name);
    if (entry.isDirectory()) prepare(file);
    else if (entry.isFile()) {
      const bytes = readFileSync(file), extension = extname(file);
      const brotli = /\.(?:html|js|css|json|svg|txt|webmanifest)$/.test(file);
      const encoded = brotli ? brotliCompressSync(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } }) : bytes;
      assets.set(`/${relative(publicRoot, file).split(sep).join("/")}`, { bytes: encoded, type: mime[extension] ?? "application/octet-stream", brotli, rawBytes: bytes.length });
    }
  }
}
prepare(publicRoot);
const shellModules = [...shellHtml.matchAll(/<link rel="modulepreload"[^>]*href="\/([^"]+)"/g)].map(match => match[1]);
const shellStyles = [...shellHtml.matchAll(/<link rel="stylesheet"[^>]*href="\/([^"]+)"/g)].map(match => match[1]);
const shellGraph = {
  modules: shellModules.map(file => ({ file, brotliBytes: assets.get(`/${file}`)?.bytes.length ?? null })),
  styles: shellStyles.map(file => ({ file, brotliBytes: assets.get(`/${file}`)?.bytes.length ?? null })),
  moduleCount: shellModules.length,
  styleCount: shellStyles.length,
  moduleBrotliBytes: shellModules.reduce((sum, file) => sum + (assets.get(`/${file}`)?.bytes.length ?? 0), 0),
  styleBrotliBytes: shellStyles.reduce((sum, file) => sum + (assets.get(`/${file}`)?.bytes.length ?? 0), 0),
};

function fixture(url) {
  if (url.pathname.startsWith("/api/trpc/")) {
    const answers = url.pathname.slice("/api/trpc/".length).split(",").map(procedure => ({ result: { data: { json: procedure === "auth.me" ? person : null } } }));
    return url.searchParams.has("batch") ? answers : answers[0];
  }
  if (url.pathname === "/api/company-referrals/access") return { verifiedCompanyAccess: false, workEmailDomain: null, companyName: null, companyInitials: null };
  if (url.pathname === "/api/company-referrals/mine") return { requests: [pending], hasEverAsked: true, slots };
  if (url.pathname === "/api/credits/summary") return { summary: { totalAvailable: 3 } };
  if (url.pathname === "/api/trust/score-summary") return { enabled: false, referrer: null, seeker: null };
  if (url.pathname === "/api/skippie/access") return { available: true };
  if (url.pathname === "/api/account/preferences") return { preferences: { timeZone: "UTC", dateFormat: "dmy", language: "en" } };
  if (url.pathname === "/api/auth/passkey/availability") return { enabled: false };
  if (url.pathname.includes("notification")) return { notifications: [], unreadCount: 0 };
  return {};
}

let servePhase = "landing";
let apiEvents = [];
const server = createServer(async (request, response) => {
  const url = new URL(request.url, "http://127.0.0.1");
  if (!["GET", "HEAD"].includes(request.method)) { response.writeHead(405).end(); return; }
  if (url.pathname.startsWith("/api/")) {
    const event = { path: url.pathname + url.search, method: request.method, startedAt: Date.now() };
    apiEvents.push(event);
    await delay(apiDelayMs);
    const body = fixture(url);
    event.finishedAt = Date.now();
    event.status = 200;
    response.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" }).end(JSON.stringify(body));
    return;
  }
  const ownFile = !extname(url.pathname) && servePhase === "shell"
    ? assets.get(url.pathname === "/requests" ? "/requests.html" : `${url.pathname}.html`)
    : undefined;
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
async function capture(phase, number, viewport = PHONE, screenshot = null) {
  servePhase = phase;
  await delay(50);
  assert.deepEqual({ head: git("rev-parse", "HEAD"), diffSha256: createHash("sha256").update(git("diff", "HEAD", "--binary")).digest("hex") }, source, "Source changed before sample");
  apiEvents = [];
  const result = {
    sample: number, phase, viewport, source, manifestHash, synthetic: true, apiDelayMs, compression: "brotli quality 5",
    budgets: NETWORK_BUDGET, status: null, lcpMs: null, commitMs: null, primaryLabel: null, primaryHref: null,
    fails: [], blockedExternal: [], blockedWrites: [], pageErrors: [],
  };
  results.push(result);
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport, deviceScaleFactor: 1, locale: "en-US", serviceWorkers: "block" });
  const page = await context.newPage();
  page.setDefaultTimeout(60_000);
  const session = await context.newCDPSession(page);
  await throttleSlow4G(session);
  let navigationTimestamp = null;
  const network = new Map();
  session.on("Network.requestWillBeSent", event => {
    if (event.type === "Document" && navigationTimestamp === null) navigationTimestamp = event.timestamp;
    network.set(event.requestId, { url: event.request.url, type: event.type, start: event.timestamp, initiator: event.initiator, method: event.request.method });
  });
  session.on("Network.responseReceived", event => { Object.assign(network.get(event.requestId) ?? {}, { response: event.timestamp, status: event.response.status, fromDiskCache: event.response.fromDiskCache, protocol: event.response.protocol }); });
  session.on("Network.loadingFinished", event => { Object.assign(network.get(event.requestId) ?? {}, { end: event.timestamp, transferBytes: event.encodedDataLength }); });
  session.on("Network.loadingFailed", event => { Object.assign(network.get(event.requestId) ?? {}, { end: event.timestamp, error: event.errorText }); });
  page.on("pageerror", error => result.pageErrors.push(error.message));
  page.on("request", request => {
    const url = new URL(request.url());
    if (!["GET", "HEAD"].includes(request.method())) result.blockedWrites.push({ path: url.pathname, method: request.method() });
  });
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
    localStorage.setItem("sw:display-prefs", JSON.stringify({ timeZone: "UTC", dateFormat: "dmy" }));
    localStorage.setItem("skipwait_passkey_offer_seen", "true");
    window.__networkLcp = null;
    window.__networkCommit = null;
    window.__networkCommitLabel = null;
    new PerformanceObserver(list => {
      for (const entry of list.getEntries()) {
        const element = entry.element;
        window.__networkLcp = {
          t: Math.round(entry.startTime),
          tag: element ? element.tagName.toLowerCase() : null,
          id: element?.id ?? null,
          text: element ? (element.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 80) : null,
          size: entry.size ?? null,
        };
      }
    }).observe({ type: "largest-contentful-paint", buffered: true });
  }, { userId: String(person.id) });
  try {
    result.status = (await page.goto(`${origin}/requests`, { waitUntil: "domcontentloaded", timeout: 120_000 }))?.status() ?? null;
    // Same primary-action selector, visibility/disabled checks, clock and 50 ms polling as live QA.
    await page.waitForFunction(() => [...document.querySelectorAll('[aria-labelledby="requests-next-step"] [data-g-primary="true"]')].some(element => {
      const style = getComputedStyle(element), rect = element.getBoundingClientRect();
      const ready = rect.width > 0 && rect.height > 0 && style.visibility !== "hidden" && style.display !== "none" && !element.matches(':disabled, [aria-disabled="true"], [aria-busy="true"]');
      if (ready && window.__networkCommit === null) { window.__networkCommit = performance.now(); window.__networkCommitLabel = element.textContent.trim(); }
      return ready;
    }), null, { timeout: 60_000, polling: 50 });
    await page.waitForTimeout(2000);
    const measured = await page.evaluate(() => ({
      lcpMs: window.__networkLcp ? window.__networkLcp.t : null,
      lcpElement: window.__networkLcp ?? null,
      commitMs: window.__networkCommit === null ? null : Math.round(window.__networkCommit),
      primaryLabel: window.__networkCommitLabel,
      primaryHref: document.querySelector('[aria-labelledby="requests-next-step"] [data-g-primary="true"]')?.getAttribute("href") ?? null,
      heading: (document.querySelector("#requests-next-step")?.textContent ?? "").trim(),
      requestTitle: [...document.querySelectorAll("main [data-testid], main h3, main p")].some(element => (element.textContent ?? "").includes("Product Designer")),
      slotsText: document.querySelector('[data-testid="asks-slots"]')?.textContent?.trim() ?? null,
      screen: Boolean(document.querySelector('[data-skipwait-screen="my-requests"]')),
      snapshotInDom: Boolean(document.querySelector("[data-skipwait-snapshot]")),
      bodyText: document.body.innerText,
      title: document.title,
    }));
    result.lcpMs = measured.lcpMs;
    result.lcpElement = measured.lcpElement;
    result.commitMs = measured.commitMs;
    result.primaryLabel = measured.primaryLabel;
    result.primaryHref = measured.primaryHref;
    result.heading = measured.heading;
    result.requestTitle = measured.requestTitle;
    result.slotsText = measured.slotsText;
    result.screen = measured.screen;
    result.snapshotInDom = measured.snapshotInDom;
    result.title = measured.title;
    result.bodyText = measured.bodyText;
    result.fails.push(...evaluateBudget(measured));
    // BUG-4356: the phone LCP must be the static page heading, not the availability-gated Skippy paragraph.
    if (viewport === PHONE && result.lcpElement?.tag !== "h1") result.fails.push(`LCP at 390 is not the static page heading: ${result.lcpElement?.tag ?? "unmeasured"}`);
    if (measured.primaryLabel !== "View request") result.fails.push(`Premature or wrong primary action: ${measured.primaryLabel}`);
    if (measured.primaryHref !== "/conversation/4201") result.fails.push(`Primary action href ${measured.primaryHref}`);
    if (!measured.screen) result.fails.push("My Requests screen missing");
    if (!measured.requestTitle) result.fails.push("Synthetic request title missing");
    if (measured.snapshotInDom) result.fails.push("Landing snapshot reached the mounted /requests page");
    if (!String(measured.slotsText ?? "").includes("Open requests")) result.fails.push("Slots line missing");
    assert.deepEqual(result.blockedWrites, []);
    assert.deepEqual(result.pageErrors, []);
    result.dimensions = await page.evaluate(() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth }));
    if (result.dimensions.document > viewport.width) result.fails.push(`Horizontal overflow: ${result.dimensions.document} > ${viewport.width}`);
    if (screenshot) await page.screenshot({ path: join(output, screenshot), fullPage: true, animations: "disabled" });
  } catch (error) { result.fails.push(error instanceof Error ? error.message : String(error)); }
  finally {
    result.resources = await page.evaluate(() => performance.getEntriesByType("resource").map(entry => ({
      path: new URL(entry.name).pathname + new URL(entry.name).search, initiatorType: entry.initiatorType,
      startMs: entry.startTime, endMs: entry.responseEnd, durationMs: entry.duration,
      transferBytes: entry.transferSize, encodedBytes: entry.encodedBodySize, decodedBytes: entry.decodedBodySize,
    }))).catch(() => []);
    result.waterfall = [...network.values()].map(entry => ({
      ...entry, path: new URL(entry.url).pathname + new URL(entry.url).search,
      startMs: (entry.start - navigationTimestamp) * 1000,
      responseMs: entry.response ? (entry.response - navigationTimestamp) * 1000 : null,
      endMs: entry.end ? (entry.end - navigationTimestamp) * 1000 : null,
    }));
    result.apiEvents = [...apiEvents];
    result.sourceUnchanged = JSON.stringify({ head: git("rev-parse", "HEAD"), diffSha256: createHash("sha256").update(git("diff", "HEAD", "--binary")).digest("hex") }) === JSON.stringify(source);
    if (!result.sourceUnchanged) result.fails.push("Source changed during sample");
    result.verdict = result.fails.length ? "RED" : "GREEN";
    console.log(`${phase}-${number}${viewport === PHONE ? "" : `-${viewport.width}`}: ${result.verdict}; LCP=${result.lcpMs ?? "unmeasured"}ms; primary=${result.commitMs ?? "unmeasured"}ms; ${screenshot ?? ""}`);
    for (const fail of result.fails) console.log(`  ${fail}`);
    await context.close();
    await browser.close();
  }
}

const normalize = text => String(text ?? "").replace(/\s+/g, " ").trim();
const samples = Number(process.env.SAMPLES ?? 4);
assert.ok(Number.isSafeInteger(samples) && samples >= 1 && samples <= 8, "SAMPLES must be 1-8");
try {
  for (let number = 1; number <= samples; number++) {
    const order = number % 2 === 0 ? ["landing", "shell"] : ["shell", "landing"];
    for (const phase of order) await capture(phase, number, PHONE, number === 1 ? `requests-${phase}-390.png` : null);
  }
  await capture("landing", 1, { width: 1280, height: 800 }, "requests-landing-1280.png");
  await capture("shell", 1, { width: 1280, height: 800 }, "requests-shell-1280.png");
} finally {
  await new Promise(done => server.close(done));
}
const phone = results.filter(result => result.viewport === PHONE);
const summary = Object.fromEntries(["landing", "shell"].map(phase => {
  const runs = phone.filter(result => result.phase === phase);
  const mean = key => Math.round(runs.reduce((sum, result) => sum + (result[key] ?? NaN), 0) / runs.length);
  return [phase, {
    samples: runs.length, green: runs.filter(result => result.verdict === "GREEN").length,
    lcpMs: runs.map(result => result.lcpMs), meanLcpMs: mean("lcpMs"),
    commitMs: runs.map(result => result.commitMs), meanCommitMs: mean("commitMs"),
  }];
}));
const bodyParityAt = width => {
  const runs = results.filter(result => result.viewport.width === width && typeof result.bodyText === "string");
  const landing = runs.find(result => result.phase === "landing");
  const shell = runs.find(result => result.phase === "shell");
  return Boolean(landing && shell) && normalize(landing.bodyText) === normalize(shell.bodyText);
};
const contentParity = { "390": bodyParityAt(390), "1280": bodyParityAt(1280) };
const waterfallKey = result => {
  const resources = result.resources ?? [];
  const chunk = resources.find(entry => /\/assets\/MyRequests-/.test(entry.path));
  const entry = resources.find(entry => /\/assets\/index-[^/]+\.js(\?|$)/.test(entry.path));
  const mine = resources.find(entry => entry.path.startsWith("/api/company-referrals/mine"));
  const auth = resources.find(entry => entry.path.startsWith("/api/trpc/"));
  const pick = entry => entry ? { path: entry.path, startMs: Math.round(entry.startMs), endMs: Math.round(entry.endMs), durationMs: Math.round(entry.durationMs) } : null;
  return { entry: pick(entry), myRequestsChunk: pick(chunk), authMe: pick(auth), mine: pick(mine) };
};
const waterfallSummaries = Object.fromEntries(["landing", "shell"].map(phase => [phase, waterfallKey(phone.find(result => result.phase === phase) ?? {})]));
const full = {
  route: "/requests", source, manifestHash, apiDelayMs, compression: "brotli quality 5", budgets: NETWORK_BUDGET,
  shellGraph,
  summary, contentParity, waterfall: waterfallSummaries,
  results,
};
writeFileSync(join(output, "results.json"), `${JSON.stringify(full, null, 2)}\n`);
writeFileSync(join(output, "summary.json"), `${JSON.stringify({ source, manifestHash, shellGraph, summary, contentParity, waterfall: waterfallSummaries }, null, 2)}\n`);
console.log(JSON.stringify({ summary, contentParity, shellGraph: { moduleCount: shellGraph.moduleCount, styleCount: shellGraph.styleCount, moduleBrotliBytes: shellGraph.moduleBrotliBytes, styleBrotliBytes: shellGraph.styleBrotliBytes } }));
const allGreen = results.every(result => result.verdict === "GREEN") && contentParity["390"] && contentParity["1280"];
if (!allGreen) process.exitCode = 1;
