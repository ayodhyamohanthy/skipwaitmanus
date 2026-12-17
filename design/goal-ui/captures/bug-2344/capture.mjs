#!/usr/bin/env node
// Signed-out, read-only BUG-2344 probe; never imports the signed-in runner.
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { chromium } from "playwright";
import { NETWORK_BUDGET, PHONE, evaluateBudget, throttleSlow4G } from "../../../../scripts/liveQaNetwork.mjs";
import { isSha, readGitCommitMeta } from "../../../../scripts/releaseSmokeCore.mjs";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const TIMEOUT = 30000;
const SELECTOR = '[data-g-primary="true"]';
const { values } = parseArgs({ options: { origin: { type: "string", default: "https://skipwait.me" }, output: { type: "string" } } });
const originUrl = new URL(values.origin);
if (!["http:", "https:"].includes(originUrl.protocol) || originUrl.username || originUrl.password
  || originUrl.pathname !== "/" || originUrl.search || originUrl.hash) throw Error("--origin must be a bare HTTP(S) origin");
const origin = originUrl.origin;
const output = path.resolve(values.output ?? path.join(ROOT, `baseline-${new Date().toISOString().replaceAll(":", "-")}`));
const relativeOutput = path.relative(ROOT, output);
if (!relativeOutput || relativeOutput.startsWith("..") || path.isAbsolute(relativeOutput)) throw Error("--output must be a new directory beneath bug-2344");
await mkdir(ROOT, { recursive: true });
await mkdir(output); // Refuse to overwrite an existing run.

function safeUrl(value) {
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) ? `${url.origin}${url.pathname}` : `${url.protocol}[omitted]`;
  } catch { return "[invalid URL]"; }
}
function safeMessage(value) {
  return String(value).replace(/https?:\/\/[^\s)"'<>]+/g, safeUrl)
    .replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi, "[email omitted]").slice(0, 600);
}
async function publicRead(route) {
  try {
    const response = await fetch(`${origin}${route}`, {
      method: "GET", redirect: "manual", signal: AbortSignal.timeout(TIMEOUT),
      headers: { "cache-control": "no-cache" },
    });
    return { status: response.status, text: response.status === 200 ? await response.text() : "" };
  } catch { return { status: null, text: "" }; }
}
async function release() {
  const [apiResponse, webResponse] = await Promise.all([publicRead("/api/health/ready"), publicRead("/")]);
  let health = null;
  try { health = JSON.parse(apiResponse.text); } catch { /* Report missing identity explicitly. */ }
  const web = readGitCommitMeta(webResponse.text);
  return {
    observedAt: new Date().toISOString(),
    api: { status: apiResponse.status, ready: health?.ok === true && health?.state === "ready", sha: isSha(health?.commitSha) ? health.commitSha : null },
    web: { status: webResponse.status, sha: isSha(web) ? web : null },
  };
}

const report = {
  issue: "BUG-2344", origin, route: "/explore/wipro", viewport: PHONE,
  startedAt: new Date().toISOString(), budget: NETWORK_BUDGET,
  conditions: { latencyMs: 150, downloadBytesPerSecond: 200000, uploadBytesPerSecond: 93750, cpuRate: 4, cacheDisabled: true, serviceWorkers: "block", pollingMs: 50, settleMs: 1500 },
  releaseBefore: await release(), status: null, fails: [], blockedRequests: [],
  errors: { console: [], page: [], requests: [], http: [] },
};
let browser, context;
try {
  browser = await chromium.launch();
  report.browser = browser.version();
  context = await browser.newContext({ viewport: PHONE, serviceWorkers: "block" });
  await context.route("**/*", async route => {
    const request = route.request();
    let allowed = false;
    try {
      const url = new URL(request.url());
      allowed = ["GET", "HEAD"].includes(request.method()) && ["http:", "https:"].includes(url.protocol)
        && !url.username && !url.password && (!request.isNavigationRequest() || url.origin === origin)
        && !/(?:^|\/)(?:admin|payments?|checkout|chargebee)(?:\/|$)/i.test(decodeURIComponent(url.pathname));
    } catch { /* Invalid requests are refused. */ }
    if (!allowed) report.blockedRequests.push({ method: request.method(), url: safeUrl(request.url()) });
    await (allowed ? route.continue() : route.abort());
  });
  const page = await context.newPage();
  page.on("console", message => { if (message.type() === "error") report.errors.console.push(safeMessage(message.text())); });
  page.on("pageerror", error => report.errors.page.push(safeMessage(error.message)));
  page.on("requestfailed", request => report.errors.requests.push({ method: request.method(), url: safeUrl(request.url()), error: safeMessage(request.failure()?.errorText ?? "request failed") }));
  page.on("response", response => { if (response.status() >= 400) report.errors.http.push({ status: response.status(), url: safeUrl(response.url()) }); });
  await throttleSlow4G(await context.newCDPSession(page));
  await page.addInitScript(() => {
    window.__networkLcp = null;
    window.__networkCommit = null;
    window.__bug2344 = { lcpEntries: [], resources: [] };
    performance.setResourceTimingBufferSize(2000);
    const cleanUrl = value => {
      try { const url = new URL(value); return ["http:", "https:"].includes(url.protocol) ? `${url.origin}${url.pathname}` : `${url.protocol}[omitted]`; }
      catch { return null; }
    };
    const describe = element => element ? {
      tag: element.tagName, text: element.textContent?.trim().replace(/\s+/g, " ").slice(0, 600) ?? "",
      id: element.id, class: typeof element.className === "string" ? element.className : "",
    } : null;
    new PerformanceObserver(list => {
      for (const item of list.getEntries()) {
        window.__networkLcp = item.startTime;
        window.__bug2344.lcpEntries.push({ startTime: item.startTime, renderTime: item.renderTime, loadTime: item.loadTime,
          size: item.size, id: item.id, url: item.url ? cleanUrl(item.url) : null, element: describe(item.element) });
      }
    }).observe({ type: "largest-contentful-paint", buffered: true });
    new PerformanceObserver(list => {
      for (const item of list.getEntries()) window.__bug2344.resources.push({
        url: cleanUrl(item.name), initiatorType: item.initiatorType, startTime: item.startTime, duration: item.duration,
        fetchStart: item.fetchStart, requestStart: item.requestStart, responseStart: item.responseStart, responseEnd: item.responseEnd,
        transferSize: item.transferSize, encodedBodySize: item.encodedBodySize, decodedBodySize: item.decodedBodySize,
      });
    }).observe({ type: "resource", buffered: true });
  });
  report.status = (await page.goto(`${origin}${report.route}`, { waitUntil: "domcontentloaded", timeout: TIMEOUT }))?.status() ?? null;
  report.finalUrl = safeUrl(page.url());
  if (page.url() !== `${origin}${report.route}` || report.status !== 200) report.fails.push("Canonical page did not load successfully");
  try {
    // Keep the existing runner's readiness predicate, polling and observation window.
    await page.waitForFunction(selector => [...document.querySelectorAll(selector)].some(element => {
      const style = getComputedStyle(element), rect = element.getBoundingClientRect();
      const ready = rect.width > 0 && rect.height > 0 && style.visibility !== "hidden" && style.display !== "none"
        && !element.matches(':disabled, [aria-disabled="true"], [aria-busy="true"]');
      if (ready && window.__networkCommit === null) window.__networkCommit = performance.now();
      return ready;
    }), SELECTOR, { timeout: TIMEOUT, polling: 50 });
  } catch { report.fails.push("Primary action did not become usable"); }
  await page.waitForTimeout(1500);
  Object.assign(report, await page.evaluate(() => {
    const { lcpEntries, resources } = window.__bug2344;
    const nav = performance.getEntriesByType("navigation")[0];
    const navigation = nav ? Object.fromEntries(Object.entries(nav.toJSON()).filter(([, value]) => typeof value === "number")) : null;
    const describe = element => ({ tag: element.tagName, text: element.textContent?.trim().replace(/\s+/g, " ").slice(0, 600) ?? "",
      id: element.id, class: typeof element.className === "string" ? element.className : "" });
    return {
      lcpMs: window.__networkLcp === null ? null : Math.round(window.__networkLcp),
      commitMs: window.__networkCommit === null ? null : Math.round(window.__networkCommit),
      lcpExactMs: window.__networkLcp, commitExactMs: window.__networkCommit,
      lcp: lcpEntries.at(-1) ?? null, lcpEntries, measuredAtPerformanceMs: performance.now(),
      documentWebSha: document.querySelector('meta[name="git-commit"]')?.getAttribute("content") ?? null,
      navigation, resourceCount: resources.length,
      resourceRanking: "encodedBodySize || transferSize || decodedBodySize; descending; unavailable cross-origin sizes remain zero",
      largest20Resources: [...resources].sort((a, b) => (b.encodedBodySize || b.transferSize || b.decodedBodySize) - (a.encodedBodySize || a.transferSize || a.decodedBodySize)).slice(0, 20),
      primaryElements: [...document.querySelectorAll('[data-g-primary="true"]')].map(describe),
      overflow: { viewportWidth: innerWidth, documentWidth: document.documentElement.scrollWidth, bodyWidth: document.body?.scrollWidth ?? null,
        overflowingElements: [...document.querySelectorAll("body *")].filter(element => { const rect = element.getBoundingClientRect(); return rect.width > 0 && (rect.right > innerWidth + 1 || rect.left < -1); }).slice(0, 20).map(describe) },
    };
  }));
  report.budgetFails = evaluateBudget(report);
  report.fails.push(...report.budgetFails);
  if (report.overflow.documentWidth > PHONE.width) report.fails.push("Horizontal overflow exceeds viewport");
  if (report.errors.page.length || report.errors.http.length) report.fails.push("Page or HTTP errors observed; inspect diagnostics");
  report.screenshot = "public-wipro-390.png";
  await page.screenshot({ path: path.join(output, report.screenshot), fullPage: true, timeout: TIMEOUT });
} catch (error) {
  report.fails.push(`Probe could not complete: ${safeMessage(error.message)}`);
} finally {
  if (context) await context.close().catch(() => {});
  if (browser) await browser.close().catch(() => {});
}
report.releaseAfter = await release();
const validRelease = value => value.api.status === 200 && value.api.ready && isSha(value.api.sha) && value.web.status === 200 && isSha(value.web.sha);
report.releaseStable = validRelease(report.releaseBefore) && validRelease(report.releaseAfter)
  && report.releaseBefore.api.sha === report.releaseAfter.api.sha && report.releaseBefore.web.sha === report.releaseAfter.web.sha
  && report.documentWebSha === report.releaseBefore.web.sha;
if (!report.releaseStable) report.fails.push("Ready API or web identity missing or changed during probe");
report.finishedAt = new Date().toISOString();
report.pass = report.fails.length === 0;
await writeFile(path.join(output, "summary.json"), `${JSON.stringify(report, null, 2)}\n`, { flag: "wx" });
console.log(JSON.stringify({ output, status: report.status, lcpMs: report.lcpMs, lcpExactMs: report.lcpExactMs,
  commitMs: report.commitMs, commitExactMs: report.commitExactMs, lcpElement: report.lcp?.element,
  releaseBefore: report.releaseBefore, releaseAfter: report.releaseAfter, releaseStable: report.releaseStable,
  blockedRequests: report.blockedRequests.length, errors: Object.fromEntries(Object.entries(report.errors).map(([key, entries]) => [key, entries.length])),
  overflow: report.overflow?.documentWidth, pass: report.pass, fails: report.fails }, null, 2));
process.exitCode = report.pass ? 0 : 1;
