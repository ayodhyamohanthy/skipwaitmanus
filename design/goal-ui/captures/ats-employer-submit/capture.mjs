// ATS-EMPLOYER-ui capture runner: renders each AtsSubmitCard / AtsSubmitStatus state
// at 1280 and 390 through the real component with a stubbed fetch and a capture-only
// switch override (ATS_EMPLOYER_SUBMIT_ENABLED stays false in the shipped code), then
// records overflow and console output into results.json.
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../../..");
const port = 4329;
const base = `http://127.0.0.1:${port}`;
const STATES = [
  ["referrer", ["not_connected", "unsupported_provider", "referrer_not_matched", "awaiting_seeker_consent", "ready_to_send", "sending", "sent_to_ats", "failed", "reconcile_pending"]],
  ["seeker", ["awaiting_seeker_consent", "consented", "withdrawn", "sending", "sent_to_ats", "failed", "reconcile_pending"]],
];
const WIDTHS = [1280, 390];

const vite = spawn(path.join(root, "node_modules/.bin/vite"), ["--config", path.join(here, "vite.config.mjs"), "--port", String(port), "--strictPort", "--host", "127.0.0.1"], { cwd: root, stdio: ["ignore", "pipe", "pipe"] });
let viteLog = "";
vite.stdout.on("data", chunk => { viteLog += String(chunk); });
vite.stderr.on("data", chunk => { viteLog += String(chunk); });

async function waitForServer() {
  for (let attempt = 0; attempt < 120; attempt += 1) {
    try {
      const res = await fetch(`${base}/design/goal-ui/captures/ats-employer-submit/harness.html`);
      if (res.ok) return;
    } catch { /* starting */ }
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  throw new Error(`vite did not start: ${viteLog}`);
}

const results = [];
try {
  await waitForServer();
  const browser = await chromium.launch();
  try {
    for (const [view, states] of STATES) {
      for (const state of states) {
        for (const width of WIDTHS) {
          const context = await browser.newContext({ viewport: { width, height: 900 }, locale: "en-US", timezoneId: "UTC", deviceScaleFactor: 1 });
          const page = await context.newPage();
          const consoleErrors = [];
          page.on("console", message => { if (message.type() === "error") consoleErrors.push(message.text()); });
          page.on("pageerror", error => consoleErrors.push(String(error)));
          await page.goto(`${base}/design/goal-ui/captures/ats-employer-submit/harness.html?view=${view}&state=${state}`, { waitUntil: "load" });
          await page.waitForSelector('section[aria-label="ATS referral"], section[aria-label="ATS sharing"]', { timeout: 15000 });
          await page.waitForTimeout(250);
          const overflow = await page.evaluate(() => Math.max(0, document.documentElement.scrollWidth - window.innerWidth));
          const text = await page.evaluate(() => document.body.innerText);
          const file = `${view}-${state}-${width}.png`;
          await page.screenshot({ path: path.join(here, file), fullPage: true });
          results.push({ view, state, width, file, overflow, consoleErrors, textLength: text.length });
          await context.close();
        }
      }
    }
  } finally { await browser.close(); }
  writeFileSync(path.join(here, "results.json"), JSON.stringify(results, null, 2) + "\n");
  console.log(`captured ${results.length} states`, results.filter(r => r.overflow > 0 || r.consoleErrors.length > 0));
} finally {
  vite.kill("SIGTERM");
}
