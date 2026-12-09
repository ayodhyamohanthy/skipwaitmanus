// Run-to-run variation of a desktop visit to /#<hash>: RUNS (default 8) fresh visits, where each one ends.
// Usage (from the repository root): [RUNS=24] node design/goal-ui/captures/bug-2386/tools/desktop-visits.mjs <baseUrl> <label> <allowInline 0|1> [hash]
import { chromium } from "playwright";
const [base, label, allow, hash = "fair-rules"] = process.argv.slice(2);
const executablePath = process.env.CHROME_BIN || undefined;
const browser = await chromium.launch({ executablePath });
const out = [];
for (let run = 0; run < Number(process.env.RUNS || 8); run++) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: "block", bypassCSP: allow === "1" });
  const page = await context.newPage();
  await page.addInitScript(() => { window.__jumps = 0; const o = Element.prototype.scrollIntoView; Element.prototype.scrollIntoView = function (...a) { window.__jumps++; return o.apply(this, a); }; });
  await page.goto(`${base}/#${hash}`, { waitUntil: "load" });
  await page.waitForFunction(() => document.querySelector("[data-skipwait-snapshot]") === null && document.querySelector(".sw-landing") !== null, null, { timeout: 45000 });
  await page.waitForTimeout(2500);
  out.push(await page.evaluate(id => `${Math.round(window.scrollY)}/${Math.round(document.getElementById(id).getBoundingClientRect().top)}${window.__jumps ? "*" : ""}`, hash));
  await context.close();
}
await browser.close();
console.log(`${label.padEnd(34)} #${hash} scrollY/top over ${out.length} runs (* = the page's own scrollIntoView ran): ${out.join("  ")}`);
