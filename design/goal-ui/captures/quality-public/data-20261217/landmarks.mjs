import { createRequire } from "node:module";
import path from "node:path";
const [worktree, ...routes] = process.argv.slice(2);
const require = createRequire(path.join(worktree, "package.json"));
const { chromium } = require("playwright");
const browser = await chromium.launch();
for (const route of routes) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: "block" });
  await context.route("**/*", r => ["GET", "HEAD", "OPTIONS"].includes(r.request().method()) ? r.continue() : r.abort());
  const page = await context.newPage();
  await page.goto(`https://skipwait.me${route}`, { waitUntil: "load", timeout: 60000 });
  await page.waitForTimeout(2500);
  console.log(route, JSON.stringify(await page.evaluate(() => ({ skip: [...document.querySelectorAll("a[href^=\"#\"]")].slice(0,2).map(a => [a.getAttribute("href"), a.textContent.trim().slice(0,30), !!document.getElementById(a.getAttribute("href").slice(1))]), mains: [...document.querySelectorAll("main")].map(m => ({ id: m.id, chars: m.innerText.length, children: m.children.length })), h1InMain: !!document.querySelector("main h1"), h1Parent: document.querySelector("h1")?.closest("main,section,article,div[id]")?.outerHTML.slice(0, 80) }))));
  await context.close();
}
await browser.close();
