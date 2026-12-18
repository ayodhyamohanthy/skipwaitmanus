import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { interceptApis, JOB_URL } from "./fixtures.mjs";

export const sizes = [
  { width: 320, height: 568 }, { width: 390, height: 664 }, { width: 1280, height: 800 },
];

export async function openFixture(browser, origin, audience, native, viewport) {
  const context = await browser.newContext({ viewport, locale: "en-US", timezoneId: "UTC",
    deviceScaleFactor: 1, reducedMotion: "reduce", serviceWorkers: "block" });
  const api = await interceptApis(context, audience);
  await context.addInitScript(({ job }) => {
    localStorage.setItem("skipwait:cookie-consent", "necessary");
    localStorage.setItem("sw:language-consent", "1");
    const record = { reads: 0, copies: [], shares: [], haptics: [], shareMode: "success", readMode: "success", copyMode: "success" };
    window.__nativeProof = record;
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
      readText: async () => { record.reads += 1; if (record.readMode === "denied") throw new DOMException("Fixture denied", "NotAllowedError"); return job; },
      writeText: async text => { if (record.copyMode === "denied") throw new DOMException("Fixture denied", "NotAllowedError"); record.copies.push(text); },
    } });
    Object.defineProperty(navigator, "canShare", { configurable: true, value: () => true });
    Object.defineProperty(navigator, "share", { configurable: true, value: async payload => {
      record.shares.push(payload);
      if (record.shareMode === "cancel") throw new DOMException("Fixture cancel", "AbortError");
      if (record.shareMode === "error") throw new DOMException("Fixture error", "NotAllowedError");
    } });
    Object.defineProperty(navigator, "vibrate", { configurable: true, value: pattern => { record.haptics.push(pattern); return true; } });
  }, { job: JOB_URL });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.name));
  await page.clock.setFixedTime(new Date("2026-12-04T12:00:00.000Z"));
  const path = audience === "referrer" ? "/referrer-home" : "/ask";
  await page.goto(`${origin}${path}?native-proof=${native ? "on" : "off"}`, { waitUntil: "networkidle", timeout: 90000 });
  if (audience === "referrer") {
    await page.getByTestId("goal-referral-link-panel").filter({ has: page.getByText("proof-insider", { exact: true }) }).waitFor();
    await page.waitForFunction(() => document.querySelector('[data-testid="goal-referral-link-panel"]')?.getAttribute("data-state") === "on");
  } else {
    await page.getByRole("textbox", { name: "Job link", exact: true }).waitFor();
    await page.getByText("native-proof-resume.pdf", { exact: true }).first().waitFor();
  }
  await page.evaluate(() => document.fonts.ready);
  return { context, page, api, errors };
}

export const deviceRecord = page => page.evaluate(() => structuredClone(window.__nativeProof));
export const deviceMode = (page, patch) => page.evaluate(value => Object.assign(window.__nativeProof, value), patch);

export async function capture(page, output, name, controls = []) {
  await page.evaluate(() => document.fonts.ready);
  const boxes = [];
  for (const control of controls) {
    const box = await control.boundingBox();
    assert.ok(box, `${name}: control must be visible`);
    assert.ok(box.width >= 44 && box.height >= 44, `${name}: phone target must be at least 44px`);
    boxes.push(box);
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  const layout = await page.evaluate(() => ({ viewport: { width: innerWidth, height: innerHeight },
    documentWidth: document.documentElement.scrollWidth, bodyWidth: document.body.scrollWidth,
    scrollHeight: document.documentElement.scrollHeight,
    horizontalOverflow: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - innerWidth }));
  const bytes = await page.screenshot({ path: resolve(output, `${name}.png`), fullPage: true, animations: "disabled", caret: "hide" });
  const receipt = { name, ...layout, controls: boxes, sha256: createHash("sha256").update(bytes).digest("hex"),
    png: { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) } };
  assert.ok(layout.horizontalOverflow <= 0, `${name}: sideways scroll ${layout.horizontalOverflow}px`);
  return { receipt, bytes };
}
