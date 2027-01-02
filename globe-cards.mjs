import { chromium } from "playwright";
import { readFileSync, writeFileSync } from "node:fs";
const raw = await (await fetch("https://skipwait.me/brand/landing/globe.svg")).text();
const NAMES = ["mongodb", "openai", "coinbase", "stripe", "ibm", "pinterest"];
let i = 0;
const globe = raw.replace(/<g class="sw-orbit-label">/g, () => `<g class="sw-orbit-label sw-card-${NAMES[i++]}">`);
const LEAD = "Find a job and ask a verified employee for a referral";
const NOTE = "No account needed to search. You sign in to send: the request opens with your job link, you add your résumé and a short note, and you follow it from your account.";
const BASE = `
.sw-landing .sw-bar-lead { margin: 0 0 10px !important; font-size: 16px !important; line-height: 23px !important; font-weight: 600 !important; color: var(--sw-ink) !important; }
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
}
@media (max-width: 600px) and (max-height: 820px) {
  .sw-landing .sw-globe-svg .sw-card-mongodb, .sw-landing .sw-globe-svg .sw-card-openai, .sw-landing .sw-globe-svg .sw-card-coinbase,
  .sw-landing .sw-globe-svg .sw-card-stripe, .sw-landing .sw-globe-svg .sw-card-ibm, .sw-landing .sw-globe-svg .sw-card-pinterest { display: none; }
  .sw-landing .sw-globe-svg .KEEPSET { display: inline !important; }
}`;
let html = readFileSync("/tmp/landing-before.html", "utf8");
html = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "").replace(/(href|src)="\/(?!\/)/g, '$1="https://skipwait.me/');
html = html.replace(/(<div class="sw-bar"[^>]*>)/, `$1<p class="sw-bar-lead" data-testid="landing-bar-lead">${LEAD}</p>`);
writeFileSync("/tmp/landing-globe.html", html);
const sets = { A: "sw-card-mongodb, .sw-globe-svg .sw-card-coinbase, .sw-globe-svg .sw-card-stripe", B: "sw-card-openai, .sw-globe-svg .sw-card-coinbase, .sw-globe-svg .sw-card-pinterest" };
const browser = await chromium.launch({ args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"] });
for (const [tag, keep] of Object.entries(sets)) {
  const css = BASE.replace(".KEEPSET", keep.split(", ").map(s => s.replace(".sw-globe-svg .", "")).join(", ."));
  for (const [name, width, height] of [["360x640", 360, 640], ["375x667", 375, 667]]) {
    const page = await browser.newPage({ viewport: { width, height } });
    await page.goto("file:///tmp/landing-globe.html", { waitUntil: "load" });
    await page.waitForTimeout(1000);
    await page.addStyleTag({ content: css });
    await page.evaluate(([note, svg]) => {
      const bar = document.querySelector(".sw-bar");
      bar.querySelector(".sw-action-helper").insertAdjacentElement("afterend", Object.assign(document.createElement("p"), { className: "sw-account-note", textContent: note }));
      const art = document.querySelector(".sw-globe-art"); if (art && !art.childElementCount) art.innerHTML = svg;
    }, [NOTE, globe]);
    await page.waitForTimeout(500);
    const path = `/tmp/shots/globe-${tag}-${name}.png`;
    await page.screenshot({ path });
    console.log(tag, name, path);
    await page.close();
  }
}
await browser.close();
