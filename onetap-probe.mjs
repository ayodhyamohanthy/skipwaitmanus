import { chromium } from "playwright";
const b = await chromium.launch();
const c = await b.newContext({ viewport: { width: 390, height: 664 }, isMobile: true, hasTouch: true });
const p = await c.newPage();
await p.goto("https://skipwait.me/?cb=" + Date.now(), { waitUntil: "load", timeout: 60000 });
await p.waitForTimeout(4000);
const out = await p.evaluate(() => ({
  hasOneTap: Boolean(window.__swOneTap),
  config: window.__swOneTap?.config ?? null,
  scripts: Array.from(document.querySelectorAll("script[src]")).map(s => s.src).filter(s => /gsi|one-?tap/i.test(s)).slice(0, 3),
}));
console.log(JSON.stringify(out).slice(0, 500));
await b.close();
