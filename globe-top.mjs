import { chromium } from "playwright";
import { readFileSync, writeFileSync } from "node:fs";
const globe = await (await fetch("https://skipwait.me/brand/landing/globe.svg")).text();
let html = readFileSync("/tmp/landing-before.html","utf8");
html = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,"").replace(/(href|src)="\/(?!\/)/g,'$1="https://skipwait.me/');
writeFileSync("/tmp/landing-top.html", html);
const browser = await chromium.launch({ args:["--no-sandbox","--disable-dev-shm-usage","--disable-gpu"] });
for (const [tag, extra] of [["base", ""], ["top12", ".sw-landing .sw-hero-grid .sw-globe-stage { margin-top: 14px !important; }"], ["top24", ".sw-landing .sw-hero-grid .sw-globe-stage { margin-top: 24px !important; }"]]) {
  const page = await browser.newPage({ viewport:{width:390,height:844} });
  await page.goto("file:///tmp/landing-top.html",{waitUntil:"load"});
  await page.waitForTimeout(800);
  await page.addStyleTag({ content: `.sw-landing .sw-hero-grid .sw-globe-stage { width: min(100%, max(110px, calc(190px - var(--sw-consent-height, 0px)), calc(100vh - 540px - var(--sw-consent-height, 0px)))) !important; margin-inline: auto !important; } ${extra}` });
  await page.evaluate(svg => { const art = document.querySelector(".sw-globe-art"); if (art && !art.childElementCount) art.innerHTML = svg; }, globe);
  await page.waitForTimeout(400);
  const geo = await page.evaluate(() => { const s = document.querySelector(".sw-globe-stage").getBoundingClientRect(); const h = document.querySelector("header.sw-header").getBoundingClientRect(); const svg = document.querySelector(".sw-globe-svg"); const card = document.querySelector(".sw-orbit-label"); return { stageTop: Math.round(s.top), stageH: Math.round(s.height), headerBottom: Math.round(h.bottom), svgTop: Math.round(svg.getBoundingClientRect().top), cardTop: Math.round(card.getBoundingClientRect().top) }; });
  const path = `/tmp/shots/globe-top-${tag}.png`;
  await page.screenshot({ path, clip: { x: 0, y: 60, width: 390, height: 320 } });
  console.log(tag, JSON.stringify(geo), path);
  await page.close();
}
await browser.close();
