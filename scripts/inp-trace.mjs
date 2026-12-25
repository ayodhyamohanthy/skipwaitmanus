#!/usr/bin/env node
// QUALITY-unmeasured-lines (D-1237, issue #5056): a scripted interaction trace that records INP at
// 4x CPU on the public surfaces. Lab INP is a proxy, never field data: the report says so and names
// the date, sample and source. The pure helpers are unit-tested; the CLI runs on demand:
//   node scripts/inp-trace.mjs [--url https://skipwait.me] [--runs 3] [--out docs/qa/inp-trace.json]
import { writeFile } from "node:fs/promises";
import { chromium } from "playwright";

/** The published Core Web Vitals bar for INP (web.dev). */
export const INP_BAR_MS = 200;
/** Below this many interactions the 98th percentile is the worst interaction; above it, the 98th percentile. */
export const INP_PERCENTILE_SAMPLE = 50;

/** One interaction's latency is the longest event duration sharing its interactionId. */
export function summarizeEventEntries(entries) {
  const byInteraction = new Map();
  for (const entry of Array.isArray(entries) ? entries : []) {
    const id = Number(entry?.interactionId);
    const duration = Number(entry?.duration);
    if (!Number.isFinite(id) || id <= 0 || !Number.isFinite(duration) || duration < 0) continue;
    const name = typeof entry?.name === "string" ? entry.name : "event";
    const held = byInteraction.get(id);
    if (!held || duration > held.duration) byInteraction.set(id, { interactionId: id, duration, name });
  }
  const interactions = [...byInteraction.values()].sort((a, b) => b.duration - a.duration);
  if (interactions.length === 0) return { interactions: [], inpMs: null, sample: 0 };
  const sorted = interactions.map(item => item.duration).sort((a, b) => a - b);
  const index = interactions.length >= INP_PERCENTILE_SAMPLE
    ? Math.min(sorted.length - 1, Math.ceil(0.98 * sorted.length) - 1)
    : sorted.length - 1;
  return { interactions, inpMs: Math.round(sorted[index]), sample: interactions.length };
}

/** The web.dev rating for an INP value; null means no interaction was recorded (unmeasured, never a pass). */
export function inpVerdict(ms) {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return "unmeasured";
  if (ms <= INP_BAR_MS) return "good";
  if (ms <= 500) return "needs-improvement";
  return "poor";
}

/** Strict report shape: every number carries its source, date and sample; no invented value when empty. */
export function buildInpReport({ url, date, runs, interactions }) {
  const rows = (Array.isArray(interactions) ? interactions : []).map(row => ({
    name: String(row.name),
    path: String(row.path),
    runs: Number(row.runs),
    inpMs: Number.isFinite(row.inpMs) ? Math.round(row.inpMs) : null,
    sample: Number.isFinite(row.sample) ? row.sample : 0,
    verdict: inpVerdict(Number.isFinite(row.inpMs) ? row.inpMs : null),
  }));
  const measured = rows.filter(row => row.inpMs !== null);
  const worst = measured.length ? Math.max(...measured.map(row => row.inpMs)) : null;
  return {
    schemaVersion: 1,
    kind: "lab-inp-trace",
    source: String(url),
    date: String(date),
    runs: Number(runs),
    barMs: INP_BAR_MS,
    method: "Playwright Chromium, 390x844, 4x CPU throttle, Slow 4G, PerformanceObserver event timing (durationThreshold 16 ms); interaction latency is the longest event per interactionId; INP is the worst interaction below 50 samples, else the 98th percentile. Lab proxy, not field data.",
    interactions: rows,
    worstInpMs: worst,
    verdict: inpVerdict(worst),
  };
}

/** The four scripted interactions: tap, search submit, ask submit, checkout tap. */
export const INTERACTIONS = Object.freeze([
  { name: "tap", path: "/", run: async page => { await page.locator('input[type="text"]').first().click(); } },
  { name: "search-submit", path: "/jobs", run: async page => {
    const input = page.locator('input[type="search"]').first();
    await input.fill("Engineer");
    await input.press("Enter");
  } },
  { name: "ask-submit", path: "/ask", run: async page => {
    const input = page.locator('input[type="url"]').first();
    await input.fill("https://boards.greenhouse.io/stripe/jobs/8332467");
    await input.blur();
    await page.getByRole("button", { name: "Sign in and send", exact: true }).click();
  } },
  { name: "checkout-tap", path: "/plans", run: async page => {
    await page.getByRole("button", { name: "Claim Early to Mid", exact: true }).click();
  } },
]);

async function runOnce(browser, origin, interaction) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
  try {
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await cdp.send("Network.enable");
    await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
    await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 150, downloadThroughput: 200000, uploadThroughput: 93750, connectionType: "cellular4g" });
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    await page.addInitScript(() => {
      window.__inpEvents = [];
      // A submit navigates to a new document; sessionStorage keeps the interaction's entries across it.
      const persist = () => { try { sessionStorage.setItem("__inpEvents", JSON.stringify(window.__inpEvents)); } catch { /* storage refused */ } };
      try {
        new PerformanceObserver(list => {
          for (const entry of list.getEntries()) window.__inpEvents.push({ name: entry.name, duration: entry.duration, interactionId: entry.interactionId, startTime: entry.startTime });
          persist();
        }).observe({ type: "event", buffered: true, durationThreshold: 16 });
      } catch { /* event timing unsupported: no entries, reported as unmeasured */ }
    });
    await page.goto(`${origin}${interaction.path}`, { waitUntil: "domcontentloaded", timeout: 45000 });
    await page.locator("main").first().waitFor({ state: "visible", timeout: 30000 });
    await page.waitForTimeout(2500);
    await page.evaluate(() => { window.__inpEvents = []; try { sessionStorage.removeItem("__inpEvents"); } catch { /* storage refused */ } });
    await interaction.run(page);
    await page.waitForTimeout(1500);
    const entries = await page.evaluate(() => {
      try { const stored = sessionStorage.getItem("__inpEvents"); if (stored) return JSON.parse(stored); } catch { /* storage refused */ }
      return window.__inpEvents ?? [];
    });
    return summarizeEventEntries(entries);
  } finally {
    await context.close().catch(() => {});
  }
}

async function main() {
  const args = process.argv.slice(2);
  const value = (flag, fallback) => { const at = args.indexOf(flag); return at >= 0 && args[at + 1] ? args[at + 1] : fallback; };
  const url = value("--url", "https://skipwait.me");
  const runs = Math.max(1, Math.min(10, Number(value("--runs", "3")) || 3));
  const out = value("--out", "");
  const browser = await chromium.launch();
  const rows = [];
  try {
    for (const interaction of INTERACTIONS) {
      const samples = [];
      for (let run = 0; run < runs; run += 1) {
        try { samples.push(await runOnce(browser, url, interaction)); }
        catch { samples.push({ interactions: [], inpMs: null, sample: 0 }); }
      }
      const measured = samples.filter(sample => sample.inpMs !== null);
      rows.push({
        name: interaction.name,
        path: interaction.path,
        runs: measured.length,
        inpMs: measured.length ? Math.max(...measured.map(sample => sample.inpMs)) : null,
        sample: measured.reduce((total, sample) => total + sample.sample, 0),
      });
    }
  } finally {
    await browser.close().catch(() => {});
  }
  const report = buildInpReport({ url, date: new Date().toISOString().slice(0, 10), runs, interactions: rows });
  const text = `${JSON.stringify(report, null, 2)}\n`;
  if (out) await writeFile(out, text);
  console.log(text);
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  main().catch(error => { console.error(error instanceof Error ? error.message : "inp trace failed"); process.exitCode = 1; });
}
