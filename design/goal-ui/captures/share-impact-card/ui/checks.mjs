import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { IMPACT_CARD_COPY, impactReferredBig } from "../../../../../shared/shareImpactCard.ts";
import { CANARY } from "./fixtures.mjs";

export const MAIN = '[data-skipwait-screen="referrer-home"]';
export const cardOf = page => page.getByRole("region", { name: IMPACT_CARD_COPY.heading, exact: true });
export const waitReady = (page, card) => cardOf(page).getByText(impactReferredBig(card.stats.referredThisMonth), { exact: true }).waitFor();
export async function assertHidden(page) {
  const card = cardOf(page);
  assert.equal(await card.locator("dl").count(), 0, "No stale aggregate stats");
  assert.equal(await card.getByRole("button", { name: IMPACT_CARD_COPY.copyText, exact: true }).count(), 0, "No offline/failed copy");
  assert.equal(await card.getByRole("region", { name: "Card text to copy" }).count(), 0, "No stale manual text");
}

export async function assertHome(page, baseline) {
  const main = page.locator(MAIN);
  assert.equal(await page.getByTestId("goal-shell").count(), 1);
  assert.equal(await page.locator("[data-g-primary]").count(), 1, "Single primary action");
  const primary = main.locator("[data-g-primary]");
  assert.equal(await primary.innerText(), "Open referral queue");
  assert.equal(await primary.getAttribute("href"), "/queue");
  assert.equal(await main.getByRole("link", { name: /Platform Engineer/ }).getAttribute("href"), "/queue?request=601");
  const preserved = {};
  for (const label of ["Your private referral record", "Your private thank-you notes"]) {
    preserved[label] = await main.getByRole("region", { name: label, exact: true }).innerText();
  }
  assert.match(preserved["Your private referral record"], /Never ranked\. Never public\./);
  assert.match(preserved["Your private thank-you notes"], /Thank you for helping me take the next step\./);
  if (baseline) assert.deepEqual(preserved, baseline, "Private record and thank-you notes unchanged");
  assert.doesNotMatch(await page.locator("body").innerText(), new RegExp(CANARY));
  return preserved;
}

export async function capture(page, output, report, label, cardOnly = false) {
  await page.evaluate(() => document.fonts.ready);
  assert.equal(await page.evaluate(() => document.fonts.check('400 16px "Instrument Sans"')), true, "Real brand font loaded");
  const overflow = await page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - innerWidth);
  assert.equal(overflow, 0, `${label}: horizontal overflow`);
  const controls = [];
  for (const control of await cardOf(page).getByRole("button").all()) {
    const box = await control.boundingBox();
    assert.ok(box && box.width >= 44 && box.height >= 44, `${label}: impact control must be at least 44×44`);
    assert.equal(await control.getAttribute("data-g-primary"), null);
    controls.push({ name: await control.innerText(), width: box.width, height: box.height });
  }
  await page.evaluate(() => window.scrollTo({ top: 0, left: 0, behavior: "instant" }));
  const options = { animations: "disabled", scale: "css" };
  const bytes = cardOnly ? await cardOf(page).screenshot(options) : await page.screenshot({ ...options, fullPage: true });
  writeFileSync(resolve(output, `${label}.png`), bytes);
  report.captures.push({ name: `${label}.png`, viewport: page.viewportSize(), width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20),
    bytes: bytes.length, horizontalOverflow: overflow, cardControls: controls, sha256: createHash("sha256").update(bytes).digest("hex") });
  console.log(`CAPTURE ${label}`);
}

export async function accessibility(page, report, width, enabled) {
  const summarize = item => ({ id: item.id, impact: item.impact, help: item.help, nodes: item.nodes.map(node => ({ target: node.target, summary: node.failureSummary })) });
  const tags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
  const pageScan = await new AxeBuilder({ page }).withTags(tags).analyze();
  const card = cardOf(page);
  const cardScan = enabled ? await new AxeBuilder({ page }).include(`section[aria-labelledby="${await card.getAttribute("aria-labelledby")}"]`).withTags(tags).analyze() : null;
  const entry = { width, enabled, pageViolations: pageScan.violations.map(summarize), cardViolations: cardScan?.violations.map(summarize) ?? [] };
  report.accessibility.push(entry);
  assert.deepEqual(entry.cardViolations.filter(item => ["serious", "critical"].includes(item.impact)), [], "No serious/critical card axe violations");
  const severePage = entry.pageViolations.filter(item => ["serious", "critical"].includes(item.impact));
  if (severePage.length) report.warnings.push({ kind: "page-axe", width, enabled, violations: severePage });
  // Whole-route hit-target gaps are recorded separately, never represented as card passes.
  const targets = await page.locator("button, a[href], input, select, textarea, [role=button]").evaluateAll(nodes => nodes.flatMap(node => {
    const box = node.getBoundingClientRect(), style = getComputedStyle(node);
    if (!box.width || !box.height || style.visibility === "hidden" || style.display === "none") return [];
    return box.width < 44 || box.height < 44 ? [{ tag: node.tagName, label: node.getAttribute("aria-label") ?? node.textContent?.trim(),
      width: box.width, height: box.height, href: node.getAttribute("href") }] : [];
  }));
  if (targets.length) report.warnings.push({ kind: "existing-page-targets-below-44", width, enabled, targets });
  console.log(`AXE ${width} ${enabled ? "on" : "off"}: page serious/critical=${severePage.length}, card=${entry.cardViolations.length}`);
}
