import { chromium } from "playwright";
const STUB = `
window.__swOneTap = { config: null, listener: null, prompts: 0 };
window.google = { accounts: { id: {
  initialize: function (config) { window.__swOneTap.config = config; },
  prompt: function (listener) { window.__swOneTap.prompts += 1; window.__swOneTap.listener = listener; }
} } };`;
const b = await chromium.launch();
const c = await b.newContext({ viewport: { width: 1280, height: 800 } });
const p = await c.newPage();
await p.addInitScript(STUB);
const calls = [];
p.on("request", r => { const u = r.url(); if (/availability|gsi\/client|one-tap|device-auto/.test(u)) calls.push(u.replace("https://skipwait.me", "")); });
await p.goto("https://skipwait.me/?cb=" + Date.now(), { waitUntil: "load", timeout: 60000 });
await p.waitForTimeout(12000);
const out = await p.evaluate(() => ({ config: window.__swOneTap?.config ?? null, prompts: window.__swOneTap?.prompts ?? null }));
console.log(JSON.stringify({ ...out, calls: [...new Set(calls)].slice(0, 8) }).slice(0, 600));
await b.close();
