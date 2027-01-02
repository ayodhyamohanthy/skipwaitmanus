import { chromium } from "playwright";
import { readFileSync, writeFileSync } from "node:fs";
const H2 = "What happens after you ask.";
const STEPS = [
  "Your request goes to verified employees at that company. Nobody else can open it.",
  "They read the role and your note. Your name and résumé stay hidden until one accepts.",
  "An employee accepts or passes. A pass leaves it open for the other verified employees there.",
  "An accept opens a private conversation, and they refer you through their company's own process.",
];
const BRANCH = "If nobody at that company has verified yet, the request waits without spending anything, and it goes to one when they join. You can withdraw it any time.";
const FACTS = [
  ["How we verify a referrer", "A referrer signs in with a six-digit code sent to a work address at that company's domain; personal inboxes are refused. That proves the work address, not a job title, a team or seniority."],
  ["How long it takes", "There is no matching queue: you pick the company and the role. A request reaches a verified employee there when one exists, and not every company has one yet."],
  ["Where it works", "Roles come from the companies' own career systems, worldwide, so coverage is uneven: a few companies have a verified employee today and most do not. A request at the rest waits, and it is delivered when one joins."],
  ["What it costs", "3 free referrals every month with a verified card; extra referral requests use your balance."],
];
const CSS = `
.sw-landing .sw-after { padding-block: 72px; border-top: 1px solid var(--sw-line); }
.sw-landing .sw-after-heading { margin: 0; font-size: 40px; line-height: 1.08; letter-spacing: -.035em; font-weight: 500; }
.sw-landing .sw-after-steps { display: grid; grid-template-columns: repeat(2, minmax(0,1fr)); gap: 30px 56px; margin: 34px 0 0; padding: 0; list-style: none; }
.sw-landing .sw-after-step { display: grid; grid-template-columns: 30px minmax(0,1fr); gap: 14px; align-items: start; }
.sw-landing .sw-after-number { display: grid; place-items: center; width: 26px; height: 26px; border: 1px solid var(--sw-control-line); border-radius: 999px; font-family: var(--g-font-mono); font-size: 12px; line-height: 1; color: var(--sw-body); }
.sw-landing .sw-after-step p { margin: 0; font-size: 17px; line-height: 25px; color: var(--sw-body); text-wrap: pretty; }
.sw-landing .sw-after-branch { margin: 30px 0 0; padding: 18px 20px; border: 1px solid var(--sw-line); border-radius: 10px; max-width: 760px; font-size: 16px; line-height: 24px; color: var(--sw-body); text-wrap: pretty; }
.sw-landing .sw-after-facts { display: grid; grid-template-columns: repeat(2, minmax(0,1fr)); gap: 26px 56px; margin-top: 34px; padding-top: 28px; border-top: 1px solid var(--sw-line); }
.sw-landing .sw-after-fact { margin: 0; font-size: 15px; line-height: 23px; color: var(--sw-body); text-wrap: pretty; }
.sw-landing .sw-after-fact b { display: block; margin-bottom: 5px; font-size: 12px; line-height: 18px; letter-spacing: .06em; text-transform: uppercase; color: var(--sw-ink); font-weight: 600; }
.sw-landing .sw-after-links { margin: 24px 0 0; display: flex; flex-wrap: wrap; gap: 8px 24px; font-size: 14px; line-height: 22px; }
.sw-landing .sw-after-links a { color: var(--sw-ink); text-decoration: underline; text-underline-offset: 4px; }
@media (max-width: 900px) {
  .sw-landing .sw-after { padding-block: 48px; }
  .sw-landing .sw-after-heading { font-size: 32px; }
  .sw-landing .sw-after-steps, .sw-landing .sw-after-facts { grid-template-columns: minmax(0,1fr); gap: 22px; }
  .sw-landing .sw-after-step p { font-size: 16px; line-height: 24px; }
}`;
const section = `<section class="sw-after" data-testid="landing-what-happens" aria-labelledby="landing-after-heading"><div class="sw-width">
<h2 class="sw-after-heading" id="landing-after-heading">${H2}</h2>
<ol class="sw-after-steps">${STEPS.map((s,i)=>`<li class="sw-after-step"><span class="sw-after-number" aria-hidden="true">${i+1}</span><p>${s}</p></li>`).join("")}</ol>
<p class="sw-after-branch">${BRANCH}</p>
<div class="sw-after-facts">${FACTS.map(([l,t])=>`<p class="sw-after-fact"><b>${l}</b>${t}</p>`).join("")}</div>
<p class="sw-after-links"><a href="/pricing">Plans and pricing</a><a href="/privacy">Privacy</a><a href="/suggest-company">Suggest a company</a></p>
</div></section>`;
let html = readFileSync("/tmp/landing-before.html","utf8");
html = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,"").replace(/(href|src)="\/(?!\/)/g,'$1="https://skipwait.me/');
writeFileSync("/tmp/landing-proto2.html", html);
const browser = await chromium.launch({ args: ["--no-sandbox","--disable-dev-shm-usage","--disable-gpu"] });
for (const [name,width,height] of [["desktop",1280,900],["phone",390,844]]) {
  const page = await browser.newPage({ viewport:{width,height} });
  await page.route("**/*", r => r.request().resourceType()==="image" ? r.abort() : r.continue());
  await page.goto("file:///tmp/landing-proto2.html",{waitUntil:"load"});
  await page.waitForTimeout(900);
  await page.addStyleTag({content:CSS});
  await page.evaluate(sec => document.querySelector("section.sw-story").insertAdjacentHTML("afterend", sec), section);
  await page.waitForTimeout(300);
  const box = await page.evaluate(()=>{const s=document.querySelector('[data-testid="landing-what-happens"]');const r=s.getBoundingClientRect();return {top:Math.round(r.top+scrollY),h:Math.round(r.height)};});
  await page.evaluate(()=>document.querySelector('[data-testid="landing-what-happens"]').scrollIntoView({block:"start"}));
  await page.waitForTimeout(400);
  const path=`/tmp/shots/after2-${name}.png`;
  await page.screenshot({path});
  console.log(name, JSON.stringify(box), path);
  await page.close();
}
await browser.close();
