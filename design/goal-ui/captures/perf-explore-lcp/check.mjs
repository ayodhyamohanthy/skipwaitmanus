#!/usr/bin/env node
// Public /explore only. Usage: node design/goal-ui/captures/perf-explore-lcp/check.mjs [origin]
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { EXPLORE_SEARCH_INPUT, PHONE, NETWORK_BUDGET, evaluateBudget, throttleSlow4G } from "../../../../scripts/liveQaNetwork.mjs";

assert.deepEqual(PHONE, { width: 390, height: 844 });
assert.deepEqual(NETWORK_BUDGET, { lcpMs: 4000, commitMs: 5000 });

const live = "https://skipwait.me";
function readOrigin(value = live) {
  const { origin, protocol, hostname } = new URL(value);
  const local = protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(hostname);
  if (process.argv.length > 3 || (!local && origin !== live) || ![origin, `${origin}/`].includes(value)) {
    throw Error("Expected a bare public or loopback origin");
  }
  return origin;
}

function observePaint() {
  window.__explore = { lcpMs: null, commitMs: null, directoryMs: null };
  new PerformanceObserver(list => {
    for (const { startTime, element, size } of list.getEntries()) {
      Object.assign(window.__explore, { lcpMs: Math.round(startTime), tag: element?.tagName ?? null, size });
    }
  }).observe({ type: "largest-contentful-paint", buffered: true });
}

// Do not count a navigation CTA, the prerendered links or a loading skeleton as a usable directory.
function ready(selector) {
  const visible = el => el?.checkVisibility({ opacityProperty: true, visibilityProperty: true })
    && el.offsetWidth > 0 && el.offsetHeight > 0 && !el.closest('[inert], [aria-hidden="true"], [aria-disabled="true"], [aria-busy="true"]');
  const search = document.querySelector(selector);
  const company = document.querySelector('ul[aria-label="Companies"] li a[href^="/explore/"]');
  const usable = visible(search) && getComputedStyle(search).pointerEvents !== "none";
  const populated = visible(company) && company.textContent.trim().length > 0;
  if (usable) window.__explore.commitMs ??= Math.round(performance.now());
  if (populated) window.__explore.directoryMs ??= Math.round(performance.now());
  return usable && populated;
}

// Only fixed categories and numerical timing data leave the browser, never resource names or text.
function snapshot() {
  const timings = {};
  for (const resource of performance.getEntriesByType("resource")) {
    const { origin, pathname } = new URL(resource.name);
    if (origin !== location.origin) continue;
    const kind = pathname === "/api/companies" ? "directory" : pathname.startsWith("/api/") ? "otherApi"
      : pathname.endsWith(".css") ? "css" : /\/instrument-sans-latin-\d+-normal-.*\.woff2$/.test(pathname) ? "brandFonts"
      : pathname.endsWith(".woff2") ? "otherFonts"
      : /\/Explore-[^/]+\.js$/.test(pathname) ? "exploreJs" : pathname.endsWith(".js") ? "otherJs" : "other";
    const group = timings[kind] ??= { count: 0, startMs: Math.round(resource.startTime), endMs: 0, bytes: 0 };
    group.count++;
    group.endMs = Math.max(group.endMs, Math.round(resource.responseEnd));
    group.bytes += resource.transferSize;
    if (kind === "directory") group.status = resource.responseStatus;
  }
  const sha = document.querySelector('meta[name="git-commit"]')?.content;
  return { ...window.__explore, web: /^[0-9a-f]{7,40}$/.test(sha) ? sha : null, timings };
}

async function measure(browser, origin, sample) {
  const target = `${origin}/explore`;
  const context = await browser.newContext({ viewport: PHONE, serviceWorkers: "block" });
  const entry = { sample, fails: [] };
  let stage = "Browser setup";
  try {
    const page = await context.newPage();
    const session = await context.newCDPSession(page);
    await throttleSlow4G(session);
    // CDP pauses every hop, including redirects. Never follow a redirect or forward a write.
    session.on("Fetch.requestPaused", ({ requestId, request, resourceType, redirectedRequestId }) => {
      const url = new URL(request.url);
      const allow = url.origin === origin && !url.username && !url.password && !redirectedRequestId
        && ["GET", "HEAD"].includes(request.method) && (resourceType !== "Document" || request.url === target);
      const action = allow ? session.send("Fetch.continueRequest", { requestId })
        : session.send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" });
      action.catch(() => entry.fails.push("Network guard failed"));
    });
    await session.send("Fetch.enable");
    await page.addInitScript(observePaint);
    stage = "Navigation";
    const response = await page.goto(target, { waitUntil: "domcontentloaded", timeout: 30000 });
    entry.status = response?.status() ?? null;
    if (entry.status !== 200 || response.request().redirectedFrom() || response.url() !== target || page.url() !== target) {
      entry.fails.push("Expected a direct 200 on the public route");
      return entry;
    }
    stage = "Search and populated directory readiness";
    await page.waitForFunction(ready, EXPLORE_SEARCH_INPUT, { polling: 50, timeout: 30000 });
    stage = "Paint measurement";
    await page.waitForTimeout(1500); // Same observation window as scripts/live-qa-network.mjs, after both are ready.
    Object.assign(entry, await page.evaluate(snapshot));
    if (page.url() !== target || !await page.evaluate(ready, EXPLORE_SEARCH_INPUT) || entry.timings.directory?.status !== 200) {
      entry.fails.push("Public route, usable search or loaded directory missing");
    }
    entry.fails.push(...evaluateBudget(entry));
  } catch {
    entry.fails.push(`${stage} failed`); // Browser errors can contain URLs, headers or response text.
  } finally {
    await context.close();
  }
  return entry;
}

let browser;
try {
  const origin = readOrigin(process.argv[2]);
  browser = await chromium.launch();
  console.log(JSON.stringify({ viewport: PHONE, budget: NETWORK_BUDGET, chromium: browser.version() }));
  for (let sample = 1; sample <= 3; sample++) {
    const entry = await measure(browser, origin, sample);
    console.log(JSON.stringify(entry));
    if (entry.fails.length) process.exitCode = 1;
  }
} catch {
  console.error("Check failed: expected a bare canonical or loopback HTTP origin and working Playwright Chromium.");
  process.exitCode = 1;
} finally {
  await browser?.close();
}
