import { chromium } from "playwright";
import { readFileSync, writeFileSync } from "node:fs";
const LEAD = "Find a job and ask a verified employee for a referral";
const NOTE = "No account needed to search. You sign in to send: the request opens with your job link, you add your résumé and a short note, and you follow it from your account.";
const H2 = "What happens after you ask.";
const STEPS = [
  "Your request goes to verified employees at that company. Nobody else can open it.",
  "They read the role and your note. Your name and résumé stay hidden until one accepts.",
  "An employee accepts or passes. A pass leaves it open for the other verified employees there.",
  "An accept opens a private conversation, and they refer you through their company's own process.",
];
const BRANCH = "If nobody at that company has verified yet, the request waits without spending anything, and it goes to one when they join. You can withdraw it any time.";
const VERIFY_LABEL = "How we verify a referrer";
const VERIFY = "A referrer signs in with a six-digit code sent to a work address at that company's domain; personal inboxes are refused. That proves the work address, not a job title, a team or seniority.";
const TIMING_LABEL = "How long it takes";
const TIMING = "There is no matching queue: you pick the company and the role. A request reaches a verified employee there when one exists, and not every company has one yet.";
const CSS = `
.sw-landing .sw-bar-lead { margin: 0 0 10px; font-size: 16px; line-height: 23px; font-weight: 600; letter-spacing: -.01em; color: var(--sw-ink); text-wrap: pretty; }
.sw-landing .sw-account-note { margin: 2px 0 0; max-width: 560px; font-size: 13px; line-height: 19px; color: var(--sw-muted); text-wrap: pretty; }
@media (max-width: 600px) {
  .sw-landing .sw-bar-lead { font-size: 15px; line-height: 20px; margin-bottom: 6px; }
  .sw-landing .sw-account-note { font-size: 12.5px; line-height: 18px; }
  .sw-landing .sw-hero { padding-top: 0; }
  .sw-landing .sw-bar { margin-top: 4px; }
}
/* LANDING-after-you-ask */
.sw-landing .sw-after { padding-block: 72px; border-top: 1px solid var(--sw-line); }
.sw-landing .sw-after-heading { margin: 0; font-size: 40px; line-height: 1.08; letter-spacing: -.035em; font-weight: 500; }
.sw-landing .sw-after-steps { display: grid; grid-template-columns: repeat(2, minmax(0,1fr)); gap: 30px 56px; margin: 34px 0 0; padding: 0; list-style: none; }
.sw-landing .sw-after-step { display: grid; grid-template-columns: 30px minmax(0,1fr); gap: 14px; align-items: start; }
.sw-landing .sw-after-number { display: grid; place-items: center; width: 26px; height: 26px; border: 1px solid var(--sw-control-line); border-radius: 999px; font-family: var(--g-font-mono); font-size: 12px; line-height: 1; color: var(--sw-body); }
.sw-landing .sw-after-step p { margin: 0; font-size: 17px; line-height: 25px; color: var(--sw-body); text-wrap: pretty; }
.sw-landing .sw-after-branch { margin: 30px 0 0; padding: 18px 20px; border: 1px solid var(--sw-line); border-radius: 10px; max-width: 760px; font-size: 16px; line-height: 24px; color: var(--sw-body); text-wrap: pretty; }
.sw-landing .sw-after-facts { display: grid; grid-template-columns: repeat(2, minmax(0,1fr)); gap: 26px 56px; margin-top: 30px; padding-top: 26px; border-top: 1px solid var(--sw-line); }
.sw-landing .sw-after-fact { margin: 0; font-size: 15px; line-height: 23px; color: var(--sw-body); text-wrap: pretty; }
.sw-landing .sw-after-fact b { display: block; margin-bottom: 5px; font-size: 13px; line-height: 20px; letter-spacing: .02em; text-transform: uppercase; color: var(--sw-ink); font-weight: 600; }
@media (max-width: 900px) {
  .sw-landing .sw-after { padding-block: 48px; }
  .sw-landing .sw-after-heading { font-size: 32px; }
  .sw-landing .sw-after-steps, .sw-landing .sw-after-facts { grid-template-columns: minmax(0,1fr); gap: 22px; }
  .sw-landing .sw-after-step p { font-size: 16px; line-height: 24px; }
}
`;
const section = `<section class="sw-after" id="what-happens" data-testid="landing-what-happens" aria-labelledby="landing-after-heading"><div class="sw-width">
<h2 class="sw-after-heading" id="landing-after-heading">${H2}</h2>
<ol class="sw-after-steps">${STEPS.map((s, i) => `<li class="sw-after-step"><span class="sw-after-number" aria-hidden="true">${i + 1}</span><p>${s}</p></li>`).join("")}</ol>
<p class="sw-after-branch">${BRANCH}</p>
<div class="sw-after-facts"><p class="sw-after-fact"><b>${VERIFY_LABEL}</b>${VERIFY}</p><p class="sw-after-fact"><b>${TIMING_LABEL}</b>${TIMING}</p></div>
</div></section>`;
let html = readFileSync("/tmp/landing-before.html", "utf8");
html = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "").replace(/(href|src)="\/(?!\/)/g, '$1="https://skipwait.me/');
html = html.replace("</head>", `<style>${CSS}</style></head>`);
html = html.replace(/(<div class="sw-bar"[^>]*>)/, `$1<p class="sw-bar-lead" data-testid="landing-bar-lead">${LEAD}</p>`);
writeFileSync("/tmp/landing-proto.html", html);
const browser = await chromium.launch({ args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"] });
for (const [name, width, height] of [["desktop", 1280, 900], ["phone", 390, 844]]) {
  const page = await browser.newPage({ viewport: { width, height } });
  await page.route("**/*", r => r.request().resourceType() === "image" ? r.abort() : r.continue());
  await page.goto("file:///tmp/landing-proto.html", { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(1000);
  await page.evaluate(([note, sec]) => {
    const bar = document.querySelector(".sw-bar");
    const helper = bar.querySelector(".sw-action-helper");
    const q = document.createElement("p"); q.className = "sw-account-note"; q.setAttribute("data-testid", "landing-account-note"); q.textContent = note;
    helper.insertAdjacentElement("afterend", q);
    document.querySelector("section.sw-story").insertAdjacentHTML("afterend", sec);
  }, [NOTE, section]);
  await page.waitForTimeout(300);
  const path = `/tmp/shots/after-proto-${name}.png`;
  await page.screenshot({ path, fullPage: false });
  const info = await page.evaluate(() => {
    const s = document.querySelector('[data-testid="landing-what-happens"]');
    const r = s.getBoundingClientRect();
    return { top: Math.round(r.top), height: Math.round(r.height), heading: s.querySelector("h2").textContent, steps: s.querySelectorAll(".sw-after-step").length };
  });
  console.log(JSON.stringify({ name, path, ...info }));
  // a crop of the section for close inspection
  await page.evaluate(() => document.querySelector('[data-testid="landing-what-happens"]').scrollIntoView({ block: "start" }));
  await page.waitForTimeout(300);
  await page.screenshot({ path: `/tmp/shots/after-proto-${name}-section.png` });
  await page.close();
}
await browser.close();
