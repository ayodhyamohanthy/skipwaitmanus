// HELP-plan-carryover-truth (docs/plans/QUALITY-ten.md): synthetic local evidence only.
// Every /api call is answered in the browser by this script (signed out); nothing reaches a
// backend and no account is used. Run a local client, for example
//   node node_modules/vite/bin/vite.js --port 5199 --strictPort
// then: node design/goal-ui/captures/help-plan-carryover-truth/capture.mjs
// With CAPTURE_PLAIN_BASE set to a static server over a production build's dist/public
// (python3 -m http.server 5198 -d dist/public), it also captures help.html and support.html
// with JavaScript off: what an agent or a no-script browser reads.
// Output: <scenario>-<width>.png (whole page; help-plans-answer is the viewport) and manifest.json. The script
// fails if the visible text of /help (every answer opened in turn) or /support says "credit".
import { createRequire } from "node:module";
import { writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";

const require = createRequire(new URL("../../../../package.json", import.meta.url));
const { chromium } = require("playwright");
const BASE = process.env.CAPTURE_BASE || "http://localhost:5199";
const PLAIN_BASE = process.env.CAPTURE_PLAIN_BASE || "";
const out = new URL("./", import.meta.url);
const QUESTION = "Do unused referrals expire or carry over?";
const commit = execFileSync("git", ["rev-parse", "--short=9", "HEAD"]).toString().trim();

// Clicks leave focus and scroll mid-page; reset both so the fixed shell paints as on arrival.
async function settle(page) {
  await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); window.scrollTo(0, 0); });
  await page.waitForTimeout(200);
}

const browser = await chromium.launch();
const manifest = { commit, base: BASE, capturedAt: new Date().toISOString(), scenarios: [] };
try {
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 900 }, reducedMotion: "reduce", colorScheme: "light", locale: "en-US", timezoneId: "UTC" });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.route(url => new URL(url).pathname.startsWith("/api/"), route => route.fulfill({ status: 401, contentType: "application/json", body: JSON.stringify({ error: "signed_out" }) }));

    // /help: the plans answer open, filtered to its category.
    await page.goto(`${BASE}/help`, { waitUntil: "domcontentloaded" });
    await page.getByRole("heading", { level: 1, name: "Get help." }).waitFor();
    const helpTexts = [await page.locator("body").innerText()];
    for (const button of await page.getByRole("list", { name: "Answers" }).getByRole("button").all()) {
      if (await button.getAttribute("aria-expanded") !== "true") await button.click();
      helpTexts.push(await page.locator("body").innerText());
    }
    await page.getByRole("button", { name: "Plans & referrals" }).click();
    const plans = page.getByRole("button", { name: QUESTION });
    if (await plans.getAttribute("aria-expanded") !== "true") await plans.click();
    const answer = (await plans.locator("xpath=following-sibling::p").innerText()).trim();
    await settle(page);
    await page.screenshot({ path: new URL(`help-plans-open-${width}.png`, out).pathname, fullPage: true });
    // The fixed bottom nav paints over mid-page content in a whole-page shot at 390, so the answer
    // is also captured as the viewport a person sees with the question scrolled to the top.
    await plans.evaluate(element => element.scrollIntoView({ block: "start" }));
    await page.evaluate(() => window.scrollBy(0, -80));
    await page.waitForTimeout(200);
    await page.screenshot({ path: new URL(`help-plans-answer-${width}.png`, out).pathname });
    const helpCredit = helpTexts.filter(text => /credit/i.test(text)).length;

    // /support: the self-serve card and the status section name /premium by its heading.
    await page.goto(`${BASE}/support`, { waitUntil: "domcontentloaded" });
    await page.getByRole("heading", { level: 1, name: "Contact support." }).waitFor();
    const supportText = await page.locator("body").innerText();
    const premiumLinks = await page.locator('[data-skipwait-screen="support"] a[href="/premium"]').allInnerTexts();
    await settle(page);
    await page.screenshot({ path: new URL(`support-${width}.png`, out).pathname, fullPage: true });

    const noHorizontalScroll = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
    manifest.scenarios.push({ width, helpAnswer: answer, helpCreditMatches: helpCredit, supportCreditMatches: /credit/i.test(supportText) ? 1 : 0, premiumLinks: premiumLinks.map(text => text.trim()), noHorizontalScroll, pageErrors: errors });
    assert.equal(helpCredit, 0, `/help shows "credit" at ${width}`);
    assert.ok(!/credit/i.test(supportText), `/support shows "credit" at ${width}`);
    assert.ok(premiumLinks.length > 0 && premiumLinks.every(text => text.trim() === "Get more referral requests"), `premium links ${premiumLinks}`);
    assert.match(answer, /unused ones don't carry forward\./);
    assert.ok(noHorizontalScroll, `horizontal scroll at ${width}`);
    assert.deepEqual(errors, []);
    await context.close();
  }
  if (PLAIN_BASE) {
    manifest.plain = [];
    for (const width of [1280, 390]) {
      const context = await browser.newContext({ javaScriptEnabled: false, viewport: { width, height: width === 390 ? 844 : 900 }, colorScheme: "light", locale: "en-US" });
      const page = await context.newPage();
      const row = { width };
      for (const name of ["help", "support"]) {
        await page.goto(`${PLAIN_BASE}/${name}.html`, { waitUntil: "load" });
        const text = await page.locator("body").innerText();
        const html = await page.content();
        row[`${name}CreditMatches`] = /credit/i.test(text) ? 1 : 0;
        if (name === "help") row.helpCarryAnswerInHtml = html.includes("unused ones don&#39;t carry forward") || html.includes("unused ones don't carry forward");
        await page.screenshot({ path: new URL(`${name}-plain-${width}.png`, out).pathname, fullPage: true });
        assert.ok(!/credit/i.test(text), `${name}.html shows "credit" at ${width}`);
      }
      assert.ok(row.helpCarryAnswerInHtml, "help.html lacks the carry-over answer");
      manifest.plain.push(row);
      await context.close();
    }
  }
} finally {
  await browser.close();
}
await writeFile(new URL("manifest.json", out), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(JSON.stringify(manifest, null, 2));
