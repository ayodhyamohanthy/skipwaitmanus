// PERF-prerender-remount-lcp: paired slow-4G A/B of prerendered public pages on local production builds.
//
// A = the pre-fix build's dist/public (the early reveal paints the prerendered page before the brand font
// loads, then createRoot replaces #root and Chrome records the rebuilt, larger paragraph as LCP).
// B = the fixed build's dist/public (same assets except the fix).
//
// Both arms serve dist/public/<route>.html (what Cloudflare Pages serves), with the scripts/liveQaNetwork.mjs
// slow-4G profile (150 ms latency, 200,000 B/s down, 4x CPU), Brotli-5 assets, a fresh browser/context per
// sample, service workers blocked, every external origin and every non-GET request blocked.
//
// Usage: A_DIST=/path/to/a/dist/public B_DIST=/path/to/b/dist/public \
//   node design/goal-ui/captures/perf-prerender-remount-lcp/capture.mjs <output dir> [pairs390=2] [pairs1280=1]
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { extname, join, relative, resolve, sep } from "node:path";
import { brotliCompressSync, constants } from "node:zlib";
import { chromium } from "playwright";
import { NETWORK_BUDGET, throttleSlow4G } from "../../../../scripts/liveQaNetwork.mjs";

const root = resolve(import.meta.dirname, "../../../..");
const output = resolve(process.argv[2] ?? join("/tmp", "perf-prerender-remount-lcp"));
const pairs390 = Number(process.argv[3] ?? 2);
const pairs1280 = Number(process.argv[4] ?? 1);
assert.ok(Number.isSafeInteger(pairs390) && pairs390 >= 1 && pairs390 <= 6, "pairs390 is 1..6");
assert.ok(Number.isSafeInteger(pairs1280) && pairs1280 >= 1 && pairs1280 <= 6, "pairs1280 is 1..6");

/** The eight listed pages plus the template control that already stayed under budget. */
const ROUTES = [
  "/how-to-ask-for-a-referral",
  "/cancellations",
  "/contact",
  "/skipwait-vs-job-boards",
  "/for-employees",
  "/how-to-get-a-referral-without-knowing-anyone",
  "/hi/job-referral-kaise-maange",
  "/pt-br/como-escolher-plataforma-de-indicacoes",
  "/referral-request-message-template",
].filter(route => !process.env.ROUTE_FILTER || process.env.ROUTE_FILTER.split(",").includes(route));
const distFor = arm => {
  const dir = process.env[`${arm}_DIST`];
  assert.ok(dir, `${arm}_DIST is required`);
  const publicRoot = resolve(dir);
  assert.ok(existsSync(join(publicRoot, "index.html")), `${arm}_DIST has no index.html: ${publicRoot}`);
  for (const route of ROUTES) assert.ok(existsSync(join(publicRoot, `${route.slice(1)}.html`)), `${arm}_DIST has no ${route}.html`);
  return publicRoot;
};
const distA = distFor("A");
const distB = distFor("B");
const manifestHash = dir => createHash("sha256").update(readFileSync(join(dir, ".vite/manifest.json"))).digest("hex");
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
const source = { head: git("rev-parse", "HEAD"), diffSha256: createHash("sha256").update(git("diff", "HEAD", "--binary")).digest("hex") };

const delay = ms => new Promise(done => setTimeout(done, ms));
const mime = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".woff2": "font/woff2", ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp", ".ico": "image/x-icon" };

function prepare(publicRoot) {
  const assets = new Map();
  const visit = directory => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const file = join(directory, entry.name);
      if (entry.isDirectory()) visit(file);
      else if (entry.isFile()) {
        const bytes = readFileSync(file), extension = extname(file);
        const brotli = /\.(?:html|js|css|json|svg)$/.test(file);
        assets.set(`/${relative(publicRoot, file).split(sep).join("/")}`, {
          bytes: brotli ? brotliCompressSync(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } }) : bytes,
          type: mime[extension] ?? "application/octet-stream",
          brotli,
        });
      }
    }
  };
  visit(publicRoot);
  return assets;
}

let apiEvents = [];
function fixture(url) {
  if (url.pathname.startsWith("/api/trpc/")) {
    const answers = url.pathname.slice("/api/trpc/".length).split(",").map(procedure => ({ result: { data: { json: procedure === "auth.me" ? null : null } } }));
    return url.searchParams.has("batch") ? answers : answers[0];
  }
  return {};
}

function makeServer(publicRoot, assets) {
  return createServer(async (request, response) => {
    const url = new URL(request.url, "http://127.0.0.1");
    if (!["GET", "HEAD"].includes(request.method)) { response.writeHead(405).end(); return; }
    if (url.pathname.startsWith("/api/")) {
      const event = { path: url.pathname + url.search, method: request.method, startedAt: Date.now() };
      apiEvents.push(event);
      await delay(200);
      event.finishedAt = Date.now();
      event.status = 200;
      response.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" }).end(JSON.stringify(fixture(url)));
      return;
    }
    const clean = url.pathname.replace(/\/+$/, "") || "/";
    const routeFile = clean !== "/" && ROUTES.includes(clean) ? `/${clean.slice(1)}.html` : null;
    const asset = (routeFile ? assets.get(routeFile) : null) ?? assets.get(url.pathname) ?? (extname(url.pathname) ? null : assets.get("/index.html"));
    if (!asset) { response.writeHead(404).end(); return; }
    response.writeHead(200, { "Content-Type": asset.type, "Cache-Control": "no-store", "Content-Length": asset.bytes.length, ...(asset.brotli ? { "Content-Encoding": "br", Vary: "Accept-Encoding" } : {}) });
    response.end(request.method === "HEAD" ? undefined : asset.bytes);
  });
}

const arms = {
  A: { publicRoot: distA, assets: prepare(distA), manifestHash: manifestHash(distA) },
  B: { publicRoot: distB, assets: prepare(distB), manifestHash: manifestHash(distB) },
};
const servers = {};
const origins = {};
for (const arm of ["A", "B"]) {
  servers[arm] = makeServer(arms[arm].publicRoot, arms[arm].assets);
  await new Promise(done => servers[arm].listen(0, "127.0.0.1", done));
  origins[arm] = `http://127.0.0.1:${servers[arm].address().port}`;
}

const slugOf = route => route.replace(/^\//, "").replace(/\//g, "-");
const results = [];

async function capture(arm, route, width, number) {
  const directory = join(output, `${slugOf(route)}-${width}`);
  mkdirSync(directory, { recursive: true });
  apiEvents = [];
  const viewport = { width, height: width === 390 ? 844 : 900 };
  const result = {
    route, sample: number, arm, width, viewport, source: { ...source, manifestHash: arms[arm].manifestHash },
    synthetic: true, apiDelayMs: 200, compression: "brotli quality 5", budgets: NETWORK_BUDGET,
    fails: [], blockedExternal: [], blockedWrites: [], pageErrors: [],
  };
  results.push(result);
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport, locale: "en-US", serviceWorkers: "block" });
  const page = await context.newPage();
  page.setDefaultTimeout(120_000);
  const session = await context.newCDPSession(page);
  await throttleSlow4G(session);
  page.on("pageerror", error => result.pageErrors.push(error.message));
  await context.route("**/*", routeRequest => {
    const request = routeRequest.request(), url = new URL(request.url());
    if (url.origin !== origins[arm]) { result.blockedExternal.push(url.origin + url.pathname); return routeRequest.abort("blockedbyclient"); }
    if (!["GET", "HEAD"].includes(request.method())) { result.blockedWrites.push({ path: url.pathname, method: request.method() }); return routeRequest.abort("blockedbyclient"); }
    return routeRequest.continue();
  });
  await context.addInitScript(() => {
    localStorage.setItem("skipwait:cookie-consent", "essential");
    localStorage.setItem("sw:language", "en");
    window.__lcpEntries = [];
    window.__fcp = null;
    window.__h1AtFcp = null;
    new PerformanceObserver(list => {
      for (const entry of list.getEntries()) {
        const el = entry.element;
        window.__lcpEntries.push({
          startTime: Math.round(entry.startTime),
          renderTime: Math.round(entry.renderTime || entry.startTime),
          size: entry.size,
          tag: el ? el.tagName.toLowerCase() : null,
          className: el && typeof el.className === "string" ? el.className.slice(0, 120) : null,
          text: el ? (el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 100) : null,
          rect: el && el.getBoundingClientRect ? (() => { const r = el.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) }; })() : null,
        });
      }
    }).observe({ type: "largest-contentful-paint", buffered: true });
    new PerformanceObserver(list => {
      for (const entry of list.getEntries()) if (entry.name === "first-contentful-paint") {
        window.__fcp = Math.round(entry.startTime);
        window.__h1AtFcp = document.querySelector("h1")?.textContent?.trim() ?? null;
      }
    }).observe({ type: "paint", buffered: true });
  });
  try {
    result.status = (await page.goto(`${origins[arm]}${route}`, { waitUntil: "load", timeout: 120_000 }))?.status() ?? null;
    await page.waitForTimeout(3000);
    const measured = await page.evaluate(() => {
      const entries = window.__lcpEntries ?? [];
      const last = entries[entries.length - 1] ?? null;
      const h1 = document.querySelector("h1");
      return {
        lcpMs: last ? last.startTime : null,
        lcpEntries: entries,
        fcpMs: window.__fcp,
        h1AtFcp: window.__h1AtFcp,
        h1: h1?.textContent?.trim() ?? null,
        title: document.title,
        swBoot: document.documentElement.classList.contains("sw-boot"),
        fontsReady: document.fonts?.status ?? null,
        dimensions: { viewport: innerWidth, document: document.documentElement.scrollWidth },
      };
    });
    Object.assign(result, measured);
    if (!Number.isFinite(measured.lcpMs)) result.fails.push("LCP was not measured");
    else if (measured.lcpMs > NETWORK_BUDGET.lcpMs) result.fails.push(`LCP ${measured.lcpMs} ms exceeds 4000 ms`);
    if (measured.dimensions.document > viewport.width) result.fails.push(`Horizontal overflow: ${measured.dimensions.document} > ${viewport.width}`);
    assert.deepEqual(result.blockedWrites, []);
    assert.deepEqual(result.blockedExternal, []);
    result.screenshot = join(directory, `${arm}-${result.sample}.png`);
    await page.screenshot({ path: result.screenshot, fullPage: true, animations: "disabled" }).catch(() => {});
    result.resources = await page.evaluate(() => performance.getEntriesByType("resource").map(entry => ({
      path: new URL(entry.name).pathname, initiatorType: entry.initiatorType,
      startMs: Math.round(entry.startTime), endMs: Math.round(entry.responseEnd), transferBytes: entry.transferSize,
    }))).catch(() => []);
  } catch (error) {
    result.fails.push(error instanceof Error ? error.message : String(error));
  } finally {
    result.apiEvents = [...apiEvents];
    result.verdict = result.fails.length ? "RED" : "GREEN";
    writeFileSync(join(directory, `${arm}-${result.sample}.json`), JSON.stringify(result, null, 2) + "\n");
    console.log(`${arm} ${route} ${width}px #${number}: ${result.verdict}; FCP=${result.fcpMs ?? "?"}ms LCP=${result.lcpMs ?? "?"}ms entries=${(result.lcpEntries ?? []).map(entry => `${entry.startTime}:${entry.size}`).join(",")}`);
    for (const fail of result.fails) console.log(`  ${fail}`);
    await context.close();
    await browser.close();
  }
}

try {
  for (const [width, pairs] of [[390, pairs390], [1280, pairs1280]]) {
    for (const route of ROUTES) {
      for (let number = 1; number <= pairs; number++) {
        await capture("A", route, width, number);
        await capture("B", route, width, number);
      }
    }
  }
} finally {
  for (const server of Object.values(servers)) await new Promise(done => server.close(done));
}

const summary = {};
for (const route of ROUTES) {
  summary[route] = {};
  for (const width of [390, 1280]) {
    summary[route][width] = Object.fromEntries(["A", "B"].map(arm => {
      const runs = results.filter(result => result.route === route && result.arm === arm && result.width === width);
      const mean = key => runs.length ? Math.round(runs.reduce((sum, result) => sum + (result[key] ?? NaN), 0) / runs.length) : null;
      return [arm, {
        samples: runs.length,
        green: runs.filter(result => result.verdict === "GREEN").length,
        lcpMs: runs.map(result => result.lcpMs),
        meanLcpMs: mean("lcpMs"),
        fcpMs: runs.map(result => result.fcpMs),
        meanFcpMs: mean("fcpMs"),
      }];
    }));
  }
}
const documentFile = {
  note: "local production builds, scripts/liveQaNetwork.mjs slow-4G (150 ms, 200,000 B/s down, 4x CPU), Brotli-5 assets, fresh browser per sample",
  source, aManifestHash: arms.A.manifestHash, bManifestHash: arms.B.manifestHash,
  budgets: NETWORK_BUDGET, summary, results,
};
writeFileSync(join(output, "summary.json"), JSON.stringify(documentFile, null, 2) + "\n");
console.log(JSON.stringify(summary, null, 2));
