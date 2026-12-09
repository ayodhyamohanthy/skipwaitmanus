// Passive timeline of desktop visits to /#how-it-goes; prints the first run that ends at the top, and one that ends on the section.
// Usage (from the repository root): node design/goal-ui/captures/bug-2386/tools/trace-desktop.mjs <baseUrl> [allowInline 0|1] [maxVisits]
import { chromium } from "playwright";
const [base, allow = "0", max = "24"] = process.argv.slice(2);
const executablePath = process.env.CHROME_BIN || undefined;
const browser = await chromium.launch({ executablePath });
const init = () => {
  const log = (window.__trace = []);
  const snap = why => log.push({ t: Math.round(performance.now()), why, y: Math.round(window.scrollY), h: document.documentElement.scrollHeight, rec: window.__swLandingScrollY, early: window.__swLandingEarly === true, snapshot: document.querySelector("[data-skipwait-snapshot]") !== null, landing: document.querySelector("[data-skipwait-snapshot]") === null && document.querySelector(".sw-landing") !== null, boot: document.documentElement.className });
  window.__snap = snap;
  window.addEventListener("scroll", () => snap("scroll-event"), { passive: true });
  const st = window.scrollTo.bind(window); window.scrollTo = (...a) => { snap(`scrollTo(${JSON.stringify(a)})`); return st(...a); };
  const siv = Element.prototype.scrollIntoView; Element.prototype.scrollIntoView = function (...a) { snap(`scrollIntoView(#${this.id})`); return siv.apply(this, a); };
  document.addEventListener("DOMContentLoaded", () => { const root = document.getElementById("root"); if (root) new MutationObserver(() => snap("root-mutation")).observe(root, { childList: true, subtree: false }); snap("DOMContentLoaded"); });
  window.addEventListener("load", () => snap("load"));
};
const show = (title, trace) => { console.log(`--- ${title}`); let last = ""; for (const e of trace) { const line = `${String(e.t).padStart(6)}ms ${e.why.padEnd(30)} y=${String(e.y).padStart(4)} docH=${String(e.h).padStart(5)} recorded=${String(e.rec).padStart(4)} early=${e.early ? "Y" : "n"} snapshot=${e.snapshot ? "Y" : "n"} landing=${e.landing ? "Y" : "n"} html.class="${e.boot}"`; const key = line.slice(9); if (key !== last) console.log(line); last = key; } };
let good = null, bad = null, counts = { top: 0, section: 0 };
for (let run = 0; run < Number(max) && !(good && bad); run++) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: "block", bypassCSP: allow === "1" });
  const page = await context.newPage();
  await page.addInitScript(init);
  await page.goto(`${base}/#how-it-goes`, { waitUntil: "load" });
  await page.waitForFunction(() => document.querySelector("[data-skipwait-snapshot]") === null && document.querySelector(".sw-landing") !== null, null, { timeout: 45000 });
  await page.waitForTimeout(2500);
  await page.evaluate(() => window.__snap("final"));
  const trace = await page.evaluate(() => window.__trace);
  const atTop = trace.at(-1).y === 0;
  counts[atTop ? "top" : "section"]++;
  if (atTop && !bad) bad = trace; else if (!atTop && !good) good = trace;
  await context.close();
}
await browser.close();
console.log(`### ${base} desktop 1280x800 /#how-it-goes: ${counts.section} on the section, ${counts.top} at the top (stopped once both kinds were seen)`);
if (good) show("a visit that ended on the section", good);
if (bad) show("a visit that ended at the top", bad);
