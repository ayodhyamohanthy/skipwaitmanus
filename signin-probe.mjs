import { chromium } from "playwright";
const b = await chromium.launch();
const c = await b.newContext({ viewport: { width: 1280, height: 800 } });
const p = await c.newPage();
await p.goto("https://skipwait.me/sign-in?cb=" + Date.now(), { waitUntil: "load", timeout: 60000 });
await p.waitForTimeout(2500);
const out = await p.evaluate(() => ({
  buttons: Array.from(document.querySelectorAll("button, a[role=button]")).map(b => (b.textContent || "").trim()).filter(Boolean).slice(0, 14),
  hasGiveReferral: /Give a referral/i.test(document.body.innerText),
  bodyStart: document.body.innerText.slice(0, 200).replace(/\n+/g, " | "),
}));
console.log(JSON.stringify(out));
await b.close();
