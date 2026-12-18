import { createRequire } from "node:module";
import path from "node:path";
import { readFile, writeFile } from "node:fs/promises";
const [worktree, out] = process.argv.slice(2);
const require = createRequire(path.join(worktree, "package.json"));
const { chromium } = require("playwright");
const routes = (await readFile(new URL("./routes.txt", import.meta.url), "utf8")).split(/\s+/).filter(Boolean);
const browser = await chromium.launch();
const res = {};
let i = 0;
const work = async () => { while (i < routes.length) { const route = routes[i++];
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: "block" });
  await context.route("**/*", r => ["GET", "HEAD", "OPTIONS"].includes(r.request().method()) ? r.continue() : r.abort());
  const page = await context.newPage();
  try {
    await page.goto(`https://skipwait.me${route}`, { waitUntil: "domcontentloaded", timeout: 45000 });
    await page.locator("h1").first().waitFor({ timeout: 30000 });
    await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});
    res[route] = await page.evaluate(() => (document.querySelector("main") ?? document.body).innerText.replace(/[ \t]+/g, " "));
  } catch (e) { res[route] = "ERROR " + String(e.message).slice(0, 100); }
  await context.close();
} };
await Promise.all([work(), work(), work(), work()]);
await writeFile(out, JSON.stringify(res, null, 1));
await browser.close();
