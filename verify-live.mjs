// Renders the HTML production actually serves (scripts stripped, stylesheet from the live origin) in a
// clean signed-out browser, so the landing's first paint can be measured and captured at the two sizes
// the concept names. Read-only: it fetches, it never touches the site.
import { chromium } from "playwright";
import { writeFileSync } from "node:fs";
const [, , tag] = process.argv;
const html = await (await fetch("https://skipwait.me/", { headers: { "cache-control": "no-cache" } })).text();
writeFileSync(`/tmp/landing-${tag}-raw.html`, html);
const local = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "").replace(/(href|src)="\/(?!\/)/g, '$1="https://skipwait.me/');
writeFileSync(`/tmp/landing-${tag}-local.html`, local);
const browser = await chromium.launch({ args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"] });
const out = [];
for (const [name, width, height] of [["desktop", 1280, 720], ["phone", 390, 844]]) {
  const page = await browser.newPage({ viewport: { width, height } });
  await page.route("**/*", r => r.request().resourceType() === "image" ? r.abort() : r.continue());
  await page.goto(`file:///tmp/landing-${tag}-local.html`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(1200);
  const path = `/tmp/shots/landing-${tag}-${name}.png`;
  await page.screenshot({ path });
  const info = await page.evaluate(() => {
    const txt = s => document.querySelector(s)?.textContent ?? null;
    const b = s => { const n = document.querySelector(s); if (!n) return null; const r = n.getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), inFold: r.bottom <= window.innerHeight }; };
    return { fold: innerHeight, lead: txt('[data-testid="landing-bar-lead"]'), note: txt('[data-testid="landing-account-note"]'), leadBox: b('[data-testid="landing-bar-lead"]'), field: b("[data-sw-bar-input]"), door: b('[data-testid="landing-create-account"]'), refer: b('[data-testid="landing-referrer-link"]') };
  });
  out.push({ name, path, ...info });
  await page.close();
}
await browser.close();
console.log(JSON.stringify(out, null, 1));
