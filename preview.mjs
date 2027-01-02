import { chromium } from "playwright";
import { readFileSync, writeFileSync } from "node:fs";
const [, , tweaksPath, tag] = process.argv;
const tweaks = tweaksPath ? readFileSync(tweaksPath, "utf8") : "";
const BASE = `
.sw-landing .sw-bar-lead { margin: 0 0 10px; font-size: 16px; line-height: 23px; font-weight: 600; letter-spacing: -.01em; color: var(--sw-ink); text-wrap: pretty; }
.sw-landing .sw-account-note { margin: 2px 0 0; max-width: 560px; font-size: 13px; line-height: 19px; color: var(--sw-muted); text-wrap: pretty; }
@media (max-width: 600px) {
  .sw-landing .sw-bar-lead { font-size: 15px; line-height: 20px; margin-bottom: 6px; }
  .sw-landing .sw-account-note { font-size: 12.5px; line-height: 18px; }
}
${tweaks}`;
const LEAD = "Find a job and ask a verified employee for a referral";
const NOTE = "No account needed to search. You sign in to send: the request opens with your job link, you add your résumé and a short note, and you follow it from your account.";
const browser = await chromium.launch({ args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"] });
const results = [];
for (const [name, width, height] of [["desktop", 1280, 720], ["phone390", 390, 844], ["phone375", 375, 667], ["phone360", 360, 640]]) {
  const page = await browser.newPage({ viewport: { width, height } });
  await page.route("**/*", r => r.request().resourceType() === "image" ? r.abort() : r.continue());
  await page.goto("file:///tmp/landing-before-local.html", { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(600);
  await page.addStyleTag({ content: BASE });
  const before = await page.evaluate(() => {
    const b = s => { const n = document.querySelector(s); if (!n) return null; const r = n.getBoundingClientRect(); return Math.round(r.bottom); };
    return { refer: b('[data-testid="landing-referrer-link"]'), fold: innerHeight };
  });
  await page.evaluate(([lead, note]) => {
    const bar = document.querySelector(".sw-bar");
    const p = document.createElement("p"); p.className = "sw-bar-lead"; p.setAttribute("data-testid", "landing-bar-lead"); p.textContent = lead;
    bar.insertBefore(p, bar.firstElementChild);
    const helper = bar.querySelector(".sw-action-helper");
    const q = document.createElement("p"); q.className = "sw-account-note"; q.setAttribute("data-testid", "landing-account-note"); q.textContent = note;
    helper.insertAdjacentElement("afterend", q);
  }, [LEAD, NOTE]);
  await page.waitForTimeout(200);
  const after = await page.evaluate(() => {
    const b = s => { const n = document.querySelector(s); if (!n) return null; const r = n.getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom) }; };
    return { fold: innerHeight, lead: b('[data-testid="landing-bar-lead"]'), field: b(".sw-search-bar"), door: b('[data-testid="landing-create-account"]'), refer: b('[data-testid="landing-referrer-link"]'), note: b('[data-testid="landing-account-note"]') };
  });
  const path = `/tmp/shots/landing-${tag}-${name}.png`;
  await page.screenshot({ path });
  results.push({ name, path, before, after });
  await page.close();
}
await browser.close();
console.log(JSON.stringify(results, null, 1));
