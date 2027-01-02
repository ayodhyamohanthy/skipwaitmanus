import { chromium } from "playwright";
import { readFileSync, writeFileSync } from "node:fs";
const LEAD = "Find a job and ask a verified employee for a referral";
const NOTE = "No account needed to search. You sign in to send: the request opens with your job link, you add your résumé and a short note, and you follow it from your account.";
const CSS = `
.sw-landing .sw-bar-lead { margin: 0 0 10px !important; font-size: 16px !important; line-height: 23px !important; font-weight: 600 !important; letter-spacing: -.01em !important; color: var(--sw-ink) !important; }
.sw-landing .sw-account-note { margin: 2px 0 0 !important; max-width: 560px !important; font-size: 13px !important; line-height: 19px !important; color: var(--sw-muted) !important; }
@media (max-width: 600px) {
  .sw-landing { --sw-heading-size: clamp(30px, 9.6vw, 54px) !important; }
  .sw-landing .sw-hero-grid .sw-globe-stage { width: min(100%, max(110px, calc(190px - var(--sw-consent-height, 0px)), calc(100vh - 540px - var(--sw-consent-height, 0px)))) !important; margin-inline: auto !important; }
  .sw-landing .sw-heading { margin-top: 0 !important; font-size: clamp(30px, 9.6vw, 54px) !important; line-height: 1.06 !important; }
  .sw-landing .sw-bar { margin-top: 4px !important; }
  .sw-landing .sw-bar-lead { font-size: 15px !important; line-height: 20px !important; margin-bottom: 6px !important; }
  .sw-landing .sw-account-note { font-size: 12.5px !important; line-height: 18px !important; }
  .sw-landing .sw-hero { padding-top: 0 !important; }
  .sw-landing .sw-hero-grid { gap: 6px !important; }
  @media (max-height: 820px) {
    .sw-landing .sw-hero-grid .sw-globe-stage { display: none !important; }
    .sw-landing .sw-heading { font-size: clamp(32px, 10.26vw, 54px) !important; line-height: 1.125 !important; }
  }
}`;
const globe = await (await fetch("https://skipwait.me/brand/landing/globe.svg")).text();
let html = readFileSync("/tmp/landing-before.html", "utf8");
html = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "").replace(/(href|src)="\/(?!\/)/g, '$1="https://skipwait.me/');
html = html.replace(/(<div class="sw-bar"[^>]*>)/, `$1<p class="sw-bar-lead" data-testid="landing-bar-lead">${LEAD}</p>`);
writeFileSync("/tmp/landing-final.html", html);
const browser = await chromium.launch({ args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"] });
for (const [name, width, height] of [["1280x720", 1280, 720], ["390x844", 390, 844], ["375x667", 375, 667], ["360x640", 360, 640]]) {
  const page = await browser.newPage({ viewport: { width, height } });
  await page.goto("file:///tmp/landing-final.html", { waitUntil: "load", timeout: 30000 });
  await page.waitForTimeout(1200);
  await page.addStyleTag({ content: CSS });
  await page.evaluate(([note, svg]) => {
    const bar = document.querySelector(".sw-bar");
    const helper = bar.querySelector(".sw-action-helper");
    const q = document.createElement("p"); q.className = "sw-account-note"; q.setAttribute("data-testid", "landing-account-note"); q.textContent = note;
    helper.insertAdjacentElement("afterend", q);
    const art = document.querySelector(".sw-globe-art");
    if (art && !art.childElementCount) art.innerHTML = svg;
  }, [NOTE, globe]);
  await page.waitForTimeout(800);
  const path = `/downloads/landing-${name}-phonefold.png`;
  await page.screenshot({ path });
  const geo = await page.evaluate(() => {
    const b = s => { const n = document.querySelector(s); if (!n) return null; const r = n.getBoundingClientRect(); return Math.round(r.bottom); };
    return { fold: innerHeight, door: b('[data-testid="landing-create-account"]'), refer: b('[data-testid="landing-referrer-link"]') };
  });
  console.log(name, JSON.stringify(geo), path);
  await page.close();
}
await browser.close();
