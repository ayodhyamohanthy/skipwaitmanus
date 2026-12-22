import { chromium } from "playwright";
const target = process.argv[2] ?? "https://skipwait.me/companies/google.com";
const tag = process.argv[3] ?? "google";
const browser = await chromium.launch();
for (const [name, width, height, mobile] of [["desktop", 1440, 900, false], ["390", 390, 844, true]]) {
  const page = await browser.newPage({ viewport: { width, height }, isMobile: mobile, deviceScaleFactor: mobile ? 2 : 1 });
  try {
    await page.goto(target + (target.includes("?") ? "&" : "?") + "cb=" + Date.now(), { waitUntil: "domcontentloaded", timeout: 45000 });
    await page.waitForTimeout(6000);
    const text = await page.evaluate(() => document.body.innerText);
    const links = await page.evaluate(() => [...document.querySelectorAll("a")].filter(a => /dashboard|work here|claim this company/i.test(a.textContent || "")).map(a => ({ text: (a.textContent || "").trim(), href: a.getAttribute("href") })));
    const jobs = await page.evaluate(() => [...document.querySelectorAll("a[href*='/jobs/'], li, article")].map(e => (e.textContent || "").trim()).filter(t => t.length > 10).slice(0, 8));
    console.log(JSON.stringify({ name, url: page.url(), newCopy: text.includes("Company dashboard"), oldCopy: text.includes("Claim this company if you work here"), links, jobsSample: jobs.slice(0, 5) }));
    await page.screenshot({ path: `/downloads/live-${tag}-${name}.png`, fullPage: false });
  } catch (e) { console.log(JSON.stringify({ name, error: String(e).slice(0, 120) })); }
  await page.close();
}
await browser.close();
