// PAYFORWARD-ui-release (D-476): captures the Hired -> Verified Insider
// Pay-It-Forward card on the real /landed components at 1280/390/320, with a
// fictional signed-in seeker and synthetic API answers. Checks the one black
// commit, zero horizontal overflow, zero page errors, serious/critical axe
// findings, and that "Copy milestone" copies the exact line without a network
// write. Reproduce:
//   node design/goal-ui/captures/pay-forward-insider/fixture-server.mjs <empty temp dir> &
//   node design/goal-ui/captures/pay-forward-insider/capture.mjs <same temp dir>
import assert from "node:assert/strict";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { WCAG_TAGS, summarizeScan } from "../../../../scripts/liveQaA11y.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const require = createRequire(path.join(repo, "package.json"));
const { chromium } = require("playwright");
const root = path.resolve(process.argv[2] ?? "");
if (!process.argv[2]) throw new Error("Usage: node capture.mjs <fixture temporary output directory>");
const info = JSON.parse(await readFile(path.join(root, "server.json"), "utf8"));
const base = new URL(info.base);
assert.equal(base.protocol, "http:"); assert.equal(base.hostname, "127.0.0.1");
assert.equal(info.syntheticOnly, true); assert.equal(info.path, "/__payforward-fixture");
const files = [
  "client/src/pages/goal/seeker-small/GoalLanded.tsx",
  "client/src/pages/goal/seeker-small/PayForwardInsiderCard.tsx",
  "shared/payForwardInsider.ts", "client/src/index.css",
];
async function identity() {
  const pairs = await Promise.all(files.map(async file => [file, createHash("sha256").update(await readFile(path.join(repo, file))).digest("hex")]));
  return Object.fromEntries(pairs);
}
const sourceHashes = await identity();
const out = path.join(root, "captures");
await mkdir(out, { recursive: false });
const MILESTONE = "An insider opened the door for me at Quillmint. Now I'm paying it forward on SkipWait.";
const COPY_DONE = "Copied. Paste it wherever you like.";
const browser = await chromium.launch({ timeout: 15_000 });
const proof = { syntheticOnly: true, sourceHashes, views: [], errorViews: [] };
const requests = [];

async function reachStep3(page) {
  try {
    await page.getByRole("button", { name: "Thank your referrer" }).waitFor({ timeout: 5_000 });
  } catch {
    // A cold Vite optimizer can reload once after its first dependency scan.
    await page.reload({ waitUntil: "domcontentloaded", timeout: 30_000 });
    await page.getByRole("button", { name: "Thank your referrer" }).waitFor({ timeout: 30_000 });
  }
  await page.getByRole("button", { name: "Thank your referrer" }).click();
  await page.getByRole("button", { name: "Send thanks" }).click();
  await page.getByRole("button", { name: /Yes, I will pay it forward/ }).click();
  await page.getByRole("heading", { name: "Welcome to the other side of the door." }).waitFor({ timeout: 20_000 });
}

try {
  for (const [width, height] of [[1280, 900], [390, 664], [320, 568]]) {
    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1,
      isMobile: width < 641, hasTouch: width < 641, locale: "en-US", timezoneId: "UTC",
      reducedMotion: "reduce", serviceWorkers: "block", permissions: ["clipboard-read", "clipboard-write"] });
    await context.route("**/*", route => {
      const url = new URL(route.request().url());
      if (url.origin !== base.origin) return route.abort("blockedbyclient");
      if (url.pathname.startsWith("/api/")) requests.push(`${route.request().method()} ${url.pathname}${url.search}`);
      return route.continue();
    });
    const page = await context.newPage();
    const pageErrors = [];
    page.on("pageerror", () => pageErrors.push("page_error"));
    await page.goto(`${base.origin}${info.path}`, { waitUntil: "domcontentloaded", timeout: 30_000 });
    await reachStep3(page);

    const card = page.getByTestId("pay-forward-insider-card");
    await card.waitFor({ timeout: 20_000 });
    await card.getByRole("heading", { name: "Become a Verified Insider at Quillmint" }).waitFor({ timeout: 20_000 });
    assert.equal(await card.getByText(MILESTONE, { exact: true }).count(), 1, "The one-line milestone renders once");
    assert.equal(await card.getByText("Copy it only if you want to share it. SkipWait never posts it for you.", { exact: true }).count(), 1);
    assert.equal(await card.getByRole("button", { name: "Copy milestone" }).count(), 1);
    assert.equal(await page.locator("[data-g-primary]").count(), 1, "Keep the page's single black commit");
    const bodyText = (await page.locator("body").textContent()) ?? "";
    assert.equal(/\basks?\b/.test(bodyText), false, "Referral-only copy never renders the retired noun");

    const writesBeforeCopy = requests.filter(item => item.startsWith("POST ")).length;
    const readsBeforeCopy = requests.length;
    await card.getByRole("button", { name: "Copy milestone" }).click();
    await card.getByText(COPY_DONE, { exact: true }).waitFor({ timeout: 10_000 });
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    assert.equal(copied, MILESTONE, "Copy milestone copies the exact line");
    assert.equal(requests.filter(item => item.startsWith("POST ")).length, writesBeforeCopy, "Copying the milestone performs no write");
    assert.equal(requests.length, readsBeforeCopy, "Copying the milestone performs no network call");

    const measure = await page.evaluate(() => ({
      viewport: { width: innerWidth, height: innerHeight },
      horizontalOverflowPx: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    }));
    assert.equal(measure.horizontalOverflowPx, 0, `The page must not overflow at ${width}px`);
    const contained = await page.evaluate(() => {
      const section = document.querySelector('section[aria-label="Your next step"]');
      if (!section) return false;
      const box = section.getBoundingClientRect();
      return [...section.querySelectorAll("a,button")].every(el => {
        const rect = el.getBoundingClientRect();
        return rect.left >= box.left - 0.5 && rect.right <= box.right + 0.5;
      });
    });
    assert.equal(contained, true, `Every control stays inside its card at ${width}px`);
    const scan = summarizeScan({
      route: "/landed", width,
      violations: (await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze()).violations,
    });
    assert.deepEqual(scan.fails, [], `No serious/critical axe findings at ${width}px`);
    assert.deepEqual(pageErrors, [], "No page errors on the synthetic /landed surface");
    await page.screenshot({ path: path.join(out, `eligible-${width}.png`), fullPage: true, animations: "disabled" });
    proof.views.push({ ...measure, pageErrors, copiedMilestone: copied === MILESTONE, axe: scan, screenshot: `eligible-${width}.png` });
    console.log(JSON.stringify({ captured: width, overflowPx: measure.horizontalOverflowPx, axeFails: scan.fails.length }));

    if (width === 1280 || width === 390) {
      // Error state: the eligibility read answers 503; the card keeps a plain error and a retry.
      await page.route("**/api/account/pay-forward-insider*", route => route.fulfill({
        status: 503, contentType: "application/json", body: JSON.stringify({ error: "temporarily unavailable" }),
      }));
      await page.reload({ waitUntil: "domcontentloaded", timeout: 30_000 });
      await reachStep3(page);
      const alert = page.getByRole("alert");
      await alert.waitFor({ timeout: 20_000 });
      assert.equal(await alert.textContent(), "We could not load your insider card. Try again.");
      assert.equal(await page.getByRole("button", { name: "Try again" }).count(), 1);
      const errorOverflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      assert.equal(errorOverflow, 0, `Error state must not overflow at ${width}px`);
      await page.screenshot({ path: path.join(out, `error-${width}.png`), fullPage: true, animations: "disabled" });
      proof.errorViews.push({ width, horizontalOverflowPx: errorOverflow, alert: await alert.textContent(), screenshot: `error-${width}.png` });
      await page.unroute("**/api/account/pay-forward-insider*");
    }
    assert.deepEqual(pageErrors, [], "No page errors after error-state capture");
    await context.close();
  }
} finally { await browser.close(); }
assert.equal(requests.every(item =>
  item === "GET /api/company-referrals/mine"
  || item === "POST /api/landed/journey"
  || item === "GET /api/account/pay-forward-insider?requestId=41"), true,
"Only the known /landed and eligibility endpoints are called");
assert.equal(requests.filter(item => item === "POST /api/landed/journey").length, 10, "Two landed writes per journey (thank-you and pay-forward)");
assert.equal(requests.filter(item => item === "GET /api/account/pay-forward-insider?requestId=41").length, 3, "One eligibility read per eligible-per-state journey");
assert.deepEqual(await identity(), sourceHashes, "Source changed while capturing");
await writeFile(path.join(out, "receipt.json"), `${JSON.stringify(proof, null, 2)}\n`);
console.log("PASS: synthetic /landed Pay-It-Forward card at 1280/390/320, one black commit, zero overflow, zero page errors, zero serious axe findings, exact copied milestone");
