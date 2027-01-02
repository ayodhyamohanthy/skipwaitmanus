import { chromium } from "playwright";
import { readFileSync, writeFileSync } from "node:fs";
const LEAD = "Find a job and ask a verified employee for a referral";
const NOTE = "No account needed to search. You sign in to send: the request opens with your job link, you add your résumé and a short note, and you follow it from your account.";
const base = `
.sw-landing .sw-bar-lead { margin: 0 0 10px; font-size: 16px; line-height: 23px; font-weight: 600; letter-spacing: -.01em; color: var(--sw-ink); }
.sw-landing .sw-account-note { margin: 2px 0 0; max-width: 560px; font-size: 13px; line-height: 19px; color: var(--sw-muted); }
`;
const variants = {
  final: `@media (max-width:600px){ .sw-landing .sw-bar-lead{font-size:15px;line-height:20px;margin-bottom:6px} .sw-landing .sw-account-note{font-size:12.5px;line-height:18px} .sw-landing .sw-hero{padding-top:0!important} .sw-landing .sw-bar{margin-top:4px!important}
    .sw-landing .sw-hero-grid .sw-globe-stage{width:min(100%, max(110px, calc(190px - var(--sw-consent-height,0px)), calc(100vh - 540px - var(--sw-consent-height,0px))))!important}
    .sw-landing .sw-heading{line-height:1.06!important;font-size:clamp(30px,9.6vw,54px)!important} .sw-landing .sw-hero-grid{gap:6px!important} }`,
};
const browser = await chromium.launch({ args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"] });
for (const [tag, css] of Object.entries(variants)) {
  const rows = [];
  for (const [name, width, height] of [["desktop", 1280, 720], ["p390", 390, 844], ["p375", 375, 667], ["p360", 360, 640]]) {
    const page = await browser.newPage({ viewport: { width, height } });
    await page.route("**/*", r => r.request().resourceType() === "image" ? r.abort() : r.continue());
    await page.goto("file:///tmp/landing-before-local.html", { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(500);
    await page.addStyleTag({ content: base + css });
    await page.evaluate(([lead, note]) => {
      const bar = document.querySelector(".sw-bar");
      const p = document.createElement("p"); p.className = "sw-bar-lead"; p.textContent = lead;
      bar.insertBefore(p, bar.firstElementChild);
      const helper = bar.querySelector(".sw-action-helper");
      const q = document.createElement("p"); q.className = "sw-account-note"; q.textContent = note;
      helper.insertAdjacentElement("afterend", q);
    }, [LEAD, NOTE]);
    await page.waitForTimeout(200);
    const g = await page.evaluate(() => {
      const b = s => { const n = document.querySelector(s); if (!n) return null; const r = n.getBoundingClientRect(); return Math.round(r.bottom); };
      const gl = document.querySelector(".sw-globe-stage")?.getBoundingClientRect();
      return { fold: innerHeight, door: b('[data-testid="landing-create-account"]'), refer: b('[data-testid="landing-referrer-link"]'), globeH: gl ? Math.round(gl.height) : null };
    });
    rows.push({ name, ...g, doorOk: g.door <= g.fold, referOk: g.refer <= g.fold });
    if (tag === "final" && (name === "p360" || name === "p375")) await page.screenshot({ path: `/tmp/shots/sweep-${tag}-${name}.png` });
    await page.close();
  }
  console.log(tag, JSON.stringify(rows));
}
await browser.close();
