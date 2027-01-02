import { chromium } from "playwright";
import { readFileSync } from "node:fs";
const html = readFileSync("/tmp/landing-before-local.html", "utf8");
const browser = await chromium.launch({ args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"] });
for (const [name, width, height] of [["phone", 390, 844], ["phone-small", 360, 640], ["desktop", 1280, 720]]) {
  const page = await browser.newPage({ viewport: { width, height } });
  await page.route("**/*", r => r.request().resourceType() === "image" ? r.abort() : r.continue());
  await page.goto("file:///tmp/landing-before-local.html", { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(800);
  const info = await page.evaluate(() => {
    const b = s => { const n = document.querySelector(s); if (!n) return null; const r = n.getBoundingClientRect(); const cs = getComputedStyle(n); return { top: Math.round(r.top), bottom: Math.round(r.bottom), h: Math.round(r.height), w: Math.round(r.width), padTop: cs.paddingTop, marginTop: cs.marginTop }; };
    return {
      fold: innerHeight,
      header: b("header.sw-header"),
      hero: b(".sw-hero"),
      heroGrid: b(".sw-hero-grid"),
      globe: b(".sw-globe-stage"),
      heading: b("h1.sw-heading"),
      bar: b(".sw-bar"),
      field: b(".sw-search-bar"),
      helper: b(".sw-action-helper"),
      doors: b('[data-testid="landing-create-account"]'),
      refer: b('[data-testid="landing-referrer-link"]'),
      footer: b(".sw-hero-footer"),
    };
  });
  console.log(name, JSON.stringify(info));
  await page.close();
}
await browser.close();
