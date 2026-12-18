import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { sha256 } from "./journey-preview.mjs";

export const savedSelector = '[data-skipwait-saved-alerts="live"]';
export const savedRoot = page => page.locator(savedSelector);
export const button = (root, name) => root.getByRole("button", { name, exact: true });
export const rowFor = (page, name) => savedRoot(page).getByRole("listitem").filter({ has: page.getByText(name, { exact: true }) });
export const fieldFor = page => savedRoot(page).getByRole("textbox", { name: "Company domain", exact: true });

export async function renderTurn(page) {
  // Browser frames flush committed React updates; no fixed-delay screenshot sleeps.
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

export async function visible(locator) { await locator.waitFor({ state: "visible", timeout: 8000 }); }
export async function absent(locator) { await locator.waitFor({ state: "hidden", timeout: 8000 }); }
export async function hasValue(locator, expected) { assert.equal(await locator.inputValue(), expected); }
export async function rowCount(page, count) { assert.equal(await savedRoot(page).getByRole("listitem").count(), count); }
export async function hasStatus(row, status) { await visible(row.getByText(status, { exact: true })); }

export async function repeatedActivation(page, control) {
  // Locator.click waits on aria-disabled; real pointer/keyboard activation must
  // still reach the browser while GoalButton's own handler suppresses it.
  await control.scrollIntoViewIfNeeded();
  const box = await control.boundingBox();
  assert.ok(box);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await control.focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Space");
  await renderTurn(page);
}

export async function assertInert(control) {
  assert.equal(await control.getAttribute("aria-disabled"), "true", "Goal controls use aria-disabled while unavailable");
}

export async function keyboardOpen(page) {
  const root = savedRoot(page);
  const newAlert = button(root, "New alert");
  await visible(newAlert);
  await newAlert.focus();
  await page.keyboard.press("Enter");
  const input = fieldFor(page);
  await visible(input);
  await input.focus();
  await page.keyboard.press("Tab");
  assert.equal(await button(root, "Cancel").evaluate(element => element === document.activeElement), true, "Tab reaches Cancel from the company field");
  await page.keyboard.press("Shift+Tab");
  assert.equal(await input.evaluate(element => element === document.activeElement), true, "Shift+Tab returns to the labelled company field");
  const focus = await input.evaluate(element => {
    const style = getComputedStyle(element);
    return { visible: element.matches(":focus-visible"), outlineWidth: parseFloat(style.outlineWidth), outlineStyle: style.outlineStyle, boxShadow: style.boxShadow };
  });
  assert.ok(focus.visible && ((focus.outlineWidth > 0 && focus.outlineStyle !== "none") || focus.boxShadow !== "none"), "Keyboard focus has a visible indicator");
  const label = await input.evaluate(element => [...(element.labels || [])].map(item => ({ text: item.textContent.trim(), htmlFor: item.htmlFor, idMatches: item.htmlFor === element.id })));
  assert.ok(label.some(item => item.text === "Company domain" && item.htmlFor && item.idMatches), "Company domain has an explicit visible htmlFor/id label");
  return { focus, label };
}

export function createProof(page, output, repoRoot, width) {
  const report = { checks: [], captures: [] };
  const record = (name, details = {}) => report.checks.push({ name, passed: true, ...details });
  async function inspect(state) {
    const metrics = await page.evaluate(selector => {
      const root = document.querySelector(selector);
      const main = root?.closest("main");
      const visible = element => !!(element.getClientRects().length && getComputedStyle(element).visibility !== "hidden");
      const controls = [...(main?.querySelectorAll('button, input, select, textarea, a[href], [role="button"]') || [])].filter(visible).map(element => {
        const box = element.getBoundingClientRect();
        const hit = getComputedStyle(element, "::after");
        const expanded = element.classList.contains("g-hit") && hit.content !== "none" && hit.position === "absolute" && hit.pointerEvents !== "none";
        return { name: element.getAttribute("aria-label") || (element instanceof HTMLInputElement ? [...(element.labels || [])].map(label => label.textContent.trim()).join(" ") : element.textContent.trim()),
          width: box.width, height: box.height, hitWidth: expanded ? Math.max(box.width, parseFloat(hit.width)) : box.width,
          hitHeight: expanded ? Math.max(box.height, parseFloat(hit.height)) : box.height, expandedBy: expanded ? "g-hit::after" : null };
      });
      const primary = [...document.querySelectorAll("[data-g-primary]")].filter(visible).length;
      return { overflowPx: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - document.documentElement.clientWidth,
        rootOverflowPx: root ? Math.max(0, root.scrollWidth - root.clientWidth) : null, primary,
        nestedControls: root?.querySelectorAll('button button, button a, a button, [role="button"] button').length,
        heading: main?.querySelector("h1")?.textContent.trim(), controlsScope: "released /alerts main including view tabs", controls };
    }, savedSelector);
    assert.equal(metrics.heading, "See what needs you.", "Released Goal route heading is preserved");
    assert.ok(metrics.overflowPx <= 0 && metrics.rootOverflowPx === 0, `${state}: no horizontal overflow`);
    assert.ok(metrics.primary <= 1, `${state}: at most one primary action`);
    assert.equal(metrics.nestedControls, 0, `${state}: no nested row buttons/links`);
    if (width <= 390) for (const control of metrics.controls) assert.ok(control.hitWidth >= 44 && control.hitHeight >= 44, `${state}: ${control.name} has a ${control.hitWidth}×${control.hitHeight} hit target, below 44px`);
    record(`${state}: layout, heading, primary, controls`, metrics);
    return metrics;
  }
  return { report, record, inspect, async capture(state) {
    await page.evaluate(() => document.fonts.ready);
    await renderTurn(page);
    const file = path.join(output, `${state}-${width}.png`);
    const bytes = await page.screenshot({ path: file, fullPage: true, animations: "disabled", caret: "initial" });
    report.captures.push({ state, path: path.relative(repoRoot, file), sha256: sha256(bytes), png: { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) } });
    await inspect(state);
  } };
}

export async function fileHashes(root, files) {
  return Object.fromEntries(await Promise.all(files.map(async file => [file, sha256(await readFile(path.join(root, file)))])));
}
