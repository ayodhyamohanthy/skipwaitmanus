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
    await page.locator("main, h1").first().waitFor({ timeout: 30000 });
    await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});
    res[route] = await page.evaluate(() => {
      const vis = e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
      const links = [...document.querySelectorAll("main a[href], main button")].filter(vis).map(e => [e.tagName === "A" ? new URL(e.href).pathname + (new URL(e.href).hash || "") : "(button)", (e.getAttribute("aria-label") || e.innerText).replace(/\s+/g, " ").trim().slice(0, 50)]);
      const mainText = (document.querySelector("main")?.innerText ?? "").replace(/\s+/g, " ");
      return { links, words: mainText.split(" ").length, mentions: { cost: /free|₹|\$|Rs|price|cost/i.test(mainText), private: /private|hidden|never (?:shown|public)/i.test(mainText), neverPaid: /never paid/i.test(mainText) } };
    });
  } catch (e) { res[route] = { error: String(e.message).slice(0, 120) }; }
  await context.close();
} };
await Promise.all([work(), work(), work(), work()]);
await writeFile(out, JSON.stringify(res, null, 1));
await browser.close();
