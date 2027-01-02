import { chromium } from "playwright";
import { readFileSync, writeFileSync } from "node:fs";
const [, , htmlPath, outDir, tag] = process.argv;
let html = readFileSync(htmlPath, "utf8");
html = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
           .replace(/(href|src)="\/(?!\/)/g, '$1="https://skipwait.me/');
const local = htmlPath.replace(/\.html$/, "-local.html");
writeFileSync(local, html);
console.log("wrote", local, html.length);
const browser = await chromium.launch({ args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"] });
console.log("launched");
for (const [name, width, height] of [["desktop", 1280, 720], ["phone", 390, 844]]) {
  const page = await browser.newPage({ viewport: { width, height } });
  page.setDefaultTimeout(15000);
  await page.route("**/*", route => route.request().resourceType() === "image" ? route.abort() : route.continue());
  await page.goto("file://" + local, { waitUntil: "domcontentloaded", timeout: 20000 });
  await page.waitForTimeout(2000);
  const path = `${outDir}/landing-${tag}-${name}.png`;
  await page.screenshot({ path, timeout: 20000 });
  const lead = await page.locator('[data-testid="landing-bar-lead"]').first().textContent({ timeout: 3000 }).catch(() => null);
  const note = await page.locator('[data-testid="landing-account-note"]').first().textContent({ timeout: 3000 }).catch(() => null);
  const boxes = await page.evaluate(() => {
    const q = s => document.querySelector(s);
    const box = n => { if (!n) return null; const r = n.getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), inFold: r.bottom <= window.innerHeight }; };
    return { field: box(q("[data-sw-bar-input]")), door: box(q('[data-testid="landing-create-account"]')), refer: box(q('[data-testid="landing-referrer-link"]')), fold: window.innerHeight };
  });
  console.log(JSON.stringify({ name, path, lead, note, boxes }));
  await page.close();
}
await browser.close();
console.log("done");
