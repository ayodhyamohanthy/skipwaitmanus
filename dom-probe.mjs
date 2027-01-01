import { chromium } from "playwright";
const url = process.argv[2];
const b = await chromium.launch();
const c = await b.newContext({ viewport: { width: 412, height: 823 }, deviceScaleFactor: 1.75, isMobile: true, hasTouch: true });
const p = await c.newPage();
await p.goto(url, { waitUntil: "load", timeout: 90000 });
await p.waitForTimeout(2500);
const info = await p.evaluate(() => ({
  desc: document.querySelectorAll("p.mt-3.whitespace-pre-wrap").length,
  descText: (document.querySelector("p.mt-3.whitespace-pre-wrap")?.textContent || "").slice(0, 80),
  h1: (document.querySelector("h1")?.textContent || "").slice(0, 60),
  criticalFaces: (document.querySelector("style[data-skipwait-job-critical]")?.textContent || "").split("@font-face").length - 1,
  criticalToken: (document.querySelector("style[data-skipwait-job-critical]")?.textContent || "").match(/--g-font-sans:[^;}]*/)?.[0]?.slice(0, 140) || "",
}));
console.log(JSON.stringify({ url: url.split("?")[0], ...info }));
await b.close();
