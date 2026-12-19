import assert from "node:assert/strict";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const require = createRequire(path.join(repo, "package.json"));
const { chromium } = require("playwright");
const root = path.resolve(process.argv[2] ?? "");
if (!process.argv[2]) throw new Error("Usage: node capture.mjs <fixture temporary output directory>");
const info = JSON.parse(await readFile(path.join(root, "server.json"), "utf8"));
const base = new URL(info.base);
assert.equal(base.protocol, "http:"); assert.equal(base.hostname, "127.0.0.1");
assert.equal(info.syntheticOnly, true); assert.equal(info.path, "/__reach-fixture");
const files = [
  "client/src/pages/goal/admin-ops/GoalReachPanel.tsx",
  "client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx",
  "client/src/pages/explore/reachTelemetry.ts", "client/src/index.css",
];
async function identity() {
  const pairs = await Promise.all(files.map(async file => [file, createHash("sha256").update(await readFile(path.join(repo, file))).digest("hex")]));
  return Object.fromEntries(pairs);
}
const sourceHashes = await identity();
const out = path.join(root, "captures");
await mkdir(out, { recursive: false });
const browser = await chromium.launch({ timeout: 15_000 });
const proof = { syntheticOnly: true, sourceHashes, views: [] };
try {
  for (const [width, height] of [[1280, 900], [390, 664], [320, 568]]) {
    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1,
      isMobile: width < 641, hasTouch: width < 641, locale: "en-US", timezoneId: "UTC",
      reducedMotion: "reduce", serviceWorkers: "block" });
    await context.route("**/*", route => new URL(route.request().url()).origin === base.origin
      ? route.continue() : route.abort("blockedbyclient"));
    const page = await context.newPage();
    const pageErrors = [];
    page.on("pageerror", () => pageErrors.push("page_error"));
    await page.goto(`${base.origin}${info.path}`, { waitUntil: "domcontentloaded", timeout: 30_000 });
    const panel = page.locator("section[aria-labelledby=search-reach-heading]");
    await panel.getByText("Recorded company resolutions", { exact: true }).waitFor({ timeout: 20_000 });
    await page.evaluate(() => document.fonts.ready);
    assert.equal(await page.locator("[data-g-primary]").count(), 1, "Keep the existing single commit action");
    assert.equal(await panel.getByText("60%–70%", { exact: true }).count(), 1);
    const invitations = panel.getByRole("region", { name: "Weekly invitation arrivals" });
    await invitations.waitFor({ timeout: 20_000 });
    assert.equal(await invitations.getByText("Verified referrers arrived through an invite", { exact: true }).count(), 1);
    assert.equal(await invitations.getByText("Seekers arrived through an invite", { exact: true }).count(), 1);
    assert.equal(await invitations.getByText("3", { exact: true }).count(), 1);
    assert.equal(await invitations.getByText("5", { exact: true }).count(), 1);
    assert.equal(await invitations.getByText("Both invitation channels are covered for this week.", { exact: true }).count(), 1);
    const invitationText = (await invitations.textContent()) ?? "";
    assert.equal(invitationText.includes("Unavailable"), false, "Covered invitation counts must not read as unavailable");
    assert.equal(invitationText.match(/covered since/g)?.length, 2, "Both invitation channels state their coverage start");
    const measure = await page.evaluate(() => ({ viewport: { width: innerWidth, height: innerHeight },
      horizontalOverflowPx: document.documentElement.scrollWidth - document.documentElement.clientWidth }));
    assert.equal(measure.horizontalOverflowPx, 0, "The page must not overflow the viewport");
    await page.screenshot({ path: path.join(out, `reach-${width}-page.png`), fullPage: true, animations: "disabled" });
    await panel.screenshot({ path: path.join(out, `reach-${width}-panel.png`), animations: "disabled" });
    let details = null;
    if (width < 641) {
      const open = page.getByRole("button", { name: "View daily counts and outreach" });
      await open.focus(); await page.keyboard.press("Enter");
      const sheet = page.getByRole("dialog", { name: "Search reach details" });
      await sheet.waitFor();
      const close = sheet.getByRole("button", { name: "Close details" });
      const box = await close.boundingBox();
      assert.ok(box && box.height >= 44, "Phone close control must retain its touch target");
      details = { closeHeight: box.height, openedBy: "keyboard Enter" };
      await page.screenshot({ path: path.join(out, `reach-${width}-details.png`), animations: "disabled" });
      await close.click();
      await sheet.waitFor({ state: "hidden" });
      assert.equal(await open.evaluate(element => document.activeElement === element), true, "Sheet close restores trigger focus");
    }
    assert.deepEqual(pageErrors, [], "No page errors in the synthetic surface");
    proof.views.push({ ...measure, details, invitations: { referrers: 3, seekers: 5, coverage: "ok, both channels" }, pageErrors });
    console.log(JSON.stringify({ captured: width, overflowPx: measure.horizontalOverflowPx, details }));
    await context.close();
  }
} finally { await browser.close(); }
assert.deepEqual(await identity(), sourceHashes, "Source changed while capturing");
await writeFile(path.join(out, "receipt.json"), `${JSON.stringify(proof, null, 2)}\n`);
console.log("PASS: synthetic Search reach at 1280/390/320, independent report, zero overflow and phone keyboard sheet controls");
