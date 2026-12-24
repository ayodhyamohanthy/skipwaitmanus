#!/usr/bin/env node
// Refs #1931: exercise the real sign-in page without credentials or provider writes.
// Start Vite on a loopback port, then run: node scripts/qa/bug-1931-passkey-autofill.mjs <origin> <output-directory>
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";

const origin = new URL(process.argv[2] ?? "http://127.0.0.1:3193");
assert(["127.0.0.1", "localhost"].includes(origin.hostname), "This fixture runs only on a local app");
const output = path.resolve(process.argv[3] ?? "artifacts/bug-1931-passkey-autofill");
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ headless: true });
const results = [];
try {
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: width === 390 ? 664 : 800 }, serviceWorkers: "block" });
    await context.addInitScript(() => {
      PublicKeyCredential.isConditionalMediationAvailable = async () => true;
      Object.defineProperty(navigator.credentials, "get", {
        configurable: true,
        value: async () => { throw new DOMException("No discoverable credentials provider", "NotSupportedError"); },
      });
    });
    const page = await context.newPage();
    const errors = [];
    const passkeyRequests = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/api/**", async route => {
      const url = new URL(route.request().url());
      if (url.pathname.includes("/auth/passkey/")) passkeyRequests.push(url.pathname);
      let body = {};
      if (url.pathname.endsWith("/passkey/availability")) body = { enabled: true };
      else if (url.pathname.endsWith("/passkey/login/options")) body = { challenge: "dGVzdA", rpId: origin.hostname, allowCredentials: [], userVerification: "preferred", ceremonyId: 1931 };
      else if (url.pathname.includes("/trpc/")) body = [{ result: { data: { json: null } } }];
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    });
    await page.goto(new URL("/sign-in", origin).href, { waitUntil: "networkidle" });
    await page.waitForFunction(() => document.querySelector('input[autocomplete$="webauthn"]'));
    await page.waitForTimeout(250);
    assert(passkeyRequests.includes("/api/auth/passkey/login/options"), "Background autofill must run");
    assert.equal(await page.getByRole("alert").count(), 0, "No failure before the visitor acts");
    const email = page.getByRole("textbox", { name: "Email address" });
    await email.fill("seeker@example.test");
    assert(await page.getByRole("button", { name: "Email me a sign-in link" }).isEnabled());
    await page.screenshot({ path: path.join(output, `after-${width}.png`), fullPage: true });
    // D-440: every layout keeps the saved-passkey button behind "More ways to sign in".
    const more = page.getByRole("button", { name: "More ways to sign in" });
    if (await more.count()) await more.first().click();
    const button = page.getByRole("button", { name: "Use a saved passkey" });
    await button.focus();
    await page.keyboard.press("Enter");
    const alert = page.getByRole("alert").filter({ hasText: "Your device could not start passkey sign-in" });
    await alert.waitFor({ state: "visible" });
    assert(await button.isEnabled(), "Explicit action remains retryable");
    assert(!passkeyRequests.includes("/api/auth/passkey/login/verify"), "No rejected assertion is sent for verification");
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
    assert.equal(overflow, false, "Sign-in fits the viewport");
    assert.deepEqual(errors, [], "No uncaught page errors");
    await page.screenshot({ path: path.join(output, `explicit-error-${width}.png`), fullPage: true });
    results.push({ width, backgroundError: false, explicitError: await alert.textContent(), emailUsable: true, retryable: true, overflow, pageErrors: errors });
    await context.close();
  }
} finally { await browser.close(); }
await writeFile(path.join(output, "results.json"), JSON.stringify(results, null, 2) + "\n");
console.log(JSON.stringify(results, null, 2));
