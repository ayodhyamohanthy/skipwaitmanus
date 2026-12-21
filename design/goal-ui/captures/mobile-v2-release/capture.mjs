// Signed-out UI proof, NEVER authenticated evidence. No real email or referral writes.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const base = "http://127.0.0.1:4311";
const meta = async () => { const response = await fetch(`${base}/__mobile-v2-proof`); assert.equal(response.status, 200); return response.json(); };
const initial = await meta();
assert.equal(initial.origin, base);
assert.equal(initial.diskSwitchesFalse, true);
const variant = initial.candidate ? "candidate" : "switch-off";
const out = fileURLToPath(new URL(`./${variant}/`, import.meta.url));
await rename(out, out.replace(/\/$/, "") + `-prior-${Date.now()}`).catch(error => { if (error.code !== "ENOENT") throw error; });
await mkdir(out, { recursive: true });
// Keep artifact I/O outside live browser journeys. Never refill to mask a reset.
const screenshots = [];
const receipt = { phase: "signed-out UI; auth/config and OTP transport simulated", authenticated: false,
  realEmailsSent: 0, referralCreationMocked: false, activationProof: false, source: initial,
  artifactWritesAfterBrowserClosed: true, screenshotMode: "viewport-only; exact requested dimensions",
  scenarios: [], failures: [], blockedExternalRequests: 0, unexpectedAPI: [], pageErrors: 0 };
const browser = await chromium.launch({ args: ["--disable-background-networking"] });
try {
  for (const viewport of [{ width: 390, height: 664 }, { width: 320, height: 568 }, { width: 1280, height: 800 }]) {
    const context = await browser.newContext({ viewport, serviceWorkers: "block", reducedMotion: "reduce", locale: "en-US" });
    const phone = initial.candidate && viewport.width < 641;
    let sendMode = "success";
    await context.route("**/*", async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== base) { receipt.blockedExternalRequests++; return route.abort("blockedbyclient"); }
      if (!url.pathname.startsWith("/api/")) return route.continue();
      const json = (body, status = 200) => route.fulfill({ status, json: body });
      if (request.method() === "GET" && url.pathname.startsWith("/api/trpc/")) {
        const procedures = decodeURIComponent(url.pathname.slice("/api/trpc/".length)).split(",");
        const rows = procedures.map(name => name === "auth.me" ? { result: { data: { json: null } } }
          : { error: { json: { message: "Signed-out proof: unavailable", code: -32001, data: { code: "UNAUTHORIZED", httpStatus: 401 } } } });
        return json(url.searchParams.get("batch") === "1" ? rows : rows[0]);
      }
      if (request.method() === "GET" && url.pathname === "/api/auth/passkey/availability") return json({ enabled: false });
      if (request.method() === "POST" && ["/api/auth/otp/send", "/api/auth/workos/email-code/send"].includes(url.pathname)) {
        if (sendMode === "error") return json({ error: "We could not send the email. Try again shortly." }, 503);
        if (sendMode === "dropped") return route.abort("failed");
        return json({ sent: true });
      }
      if (request.method() === "POST" && ["/api/auth/otp/verify", "/api/auth/workos/email-code/verify"].includes(url.pathname))
        return json({ signedIn: false, error: "That code could not be verified. Check the latest email and try again." }, 400);
      receipt.unexpectedAPI.push({ method: request.method(), path: url.pathname });
      return route.abort("blockedbyclient");
    });
    await context.routeWebSocket(/.*/, socket => { if (new URL(socket.url()).host === "127.0.0.1:4311") socket.connectToServer(); else socket.close(); });
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    page.on("pageerror", () => receipt.pageErrors++);
    const button = name => page.getByRole("button", { name, exact: true });
    const go = async path => {
      // Cold Vite compilation is not an app state. Wait for DOM + visible app controls,
      // not global network idleness (the dev server maintains an HMR connection).
      const response = await page.goto(base + path, { waitUntil: "domcontentloaded", timeout: 60000 });
      assert.equal(response?.status(), 200);
      await page.locator("h1").first().waitFor({ state: "visible", timeout: 60000 });
      await page.evaluate(() => document.fonts.ready);
    };
    const shot = async (name, controls, label = "signed-out") => {
      const boxes = [];
      const initialBoxes = await Promise.all(controls.map(async ([, locator]) => {
        await locator.waitFor({ state: "visible" });
        return locator.boundingBox();
      }));
      for (const [index, [label, locator]] of controls.entries()) {
        const initialBox = initialBoxes[index];
        await locator.scrollIntoViewIfNeeded();
        const box = await locator.boundingBox();
        assert.ok(box && box.width > 0 && box.height > 0, `${label} has no box`);
        assert.ok(box.x >= -0.5 && box.x + box.width <= viewport.width + 0.5, `${label} clipped horizontally`);
        assert.ok(box.y + box.height > 0 && box.y < viewport.height, `${label} unreachable vertically`);
        boxes.push({ label, ...box, initialBox, initiallyInViewport: Boolean(initialBox && initialBox.x >= 0
          && initialBox.x + initialBox.width <= viewport.width && initialBox.y >= 0 && initialBox.y + initialBox.height <= viewport.height) });
      }
      await page.evaluate(() => window.scrollTo(0, 0));
      const layout = await page.evaluate(() => ({ width: innerWidth, height: innerHeight, phoneMedia: matchMedia("(max-width:640px)").matches,
        visibleVisualViewport: visualViewport ? { width: visualViewport.width, height: visualViewport.height } : null,
        documentWidth: document.documentElement.scrollWidth,
        horizontalOverflow: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - innerWidth }));
      const file = `${name}-${viewport.width}x${viewport.height}.png`;
      const inputState = () => page.locator("input").evaluateAll(inputs => inputs.map(input => ({ id: input.id, hasValue: Boolean(input.value) })));
      const beforeScreenshot = await inputState();
      await page.evaluate(() => { window.__captureInputs = [...document.querySelectorAll("input")]; });
      const bytes = await page.screenshot({ animations: "disabled", fullPage: false });
      screenshots.push({ file, bytes });
      const afterScreenshot = await inputState();
      const sameInputNodes = await page.evaluate(() => { const inputs = [...document.querySelectorAll("input")];
        return inputs.length === window.__captureInputs.length && inputs.every((input, index) => input === window.__captureInputs[index]); });
      const screenshotDimensions = { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
      const afterViewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
      receipt.scenarios.push({ name, label, viewport, file, sha256: createHash("sha256").update(bytes).digest("hex"), layout, controls: boxes,
        beforeScreenshot, afterScreenshot, sameInputNodes, screenshotDimensions, afterViewport });
      assert.deepEqual(screenshotDimensions, viewport, `${name}: PNG must match exact requested viewport`);
      assert.deepEqual(afterViewport, viewport, `${name}: screenshot must not resize the app`);
      assert.equal(sameInputNodes, true, `${name}: screenshot must not remount form inputs`);
      assert.deepEqual(afterScreenshot, beforeScreenshot, `${name}: screenshot must not reset form input state`);
      assert.equal(layout.horizontalOverflow, 0, `${name}: horizontal overflow`);
    };
    try {
      await go("/");
      if (phone) await page.getByTestId("goal-mobile-landing").waitFor();
      await shot("home", [["Sign in", page.getByRole("link", { name: "Sign in", exact: true }).first()],
        ["Search", phone ? page.getByRole("searchbox").first() : page.getByRole("textbox", { name: "Search companies", exact: true })]]);
      await go("/sign-in");
      await shot("direct-role-choice", [["Seeker", page.getByRole("button", { name: phone ? /I want a referral/ : /Find a referral/ })],
        ["Referrer", page.getByRole("button", { name: phone ? /I can refer someone/ : /Give a referral/ })]]);
      await page.getByRole("button", { name: phone ? /I want a referral/ : /Find a referral/ }).click();
      await shot("seeker-initial", [["Email", page.getByLabel("Email address", { exact: true })], ["Send link", button("Email me a sign-in link")],
        ["Google", button("Continue with Google")]]);
      if (phone) {
        await button("More ways to sign in").click();
        await shot("more-methods", [["Sheet", page.getByRole("dialog")], ["Microsoft", button("Continue with Microsoft")],
          ["GitHub", button("Continue with GitHub")], ["LinkedIn", button("Continue with LinkedIn")], ["Slack", button("Continue with Slack")],
          ["Password", button("Use a password instead")], ["Back", button("Back to email sign-in")]]);
        await button("Back to email sign-in").click();
      } else {
        await shot("more-methods-inline-desktop", [["Microsoft", button("Continue with Microsoft")], ["Password", button("Use a password instead")]]);
      }
      await go("/sign-in?intent=referrer");
      assert.equal(await page.getByRole("button", { name: /Continue with (Google|Microsoft|GitHub|LinkedIn|Slack)/ }).count(), 0);
      assert.equal(await page.getByLabel("Password", { exact: true }).count(), 0);
      const referrerEmail = page.getByLabel(phone ? "Work email" : "Company email", { exact: true });
      const sendReferrer = button(phone ? "Send my code" : "Send sign-in code");
      await shot("referrer-initial", [["Work email", referrerEmail], ["Send code", sendReferrer]]);
      await referrerEmail.fill("person@employer.example");
      await sendReferrer.click();
      await shot("referrer-code", [["Code", page.getByLabel("Six-digit code", { exact: true })], ["Verify", button("Verify & sign in")],
        ["Change email", button("Change email")]], "signed-out; OTP send UI simulated; no email sent");
      await page.getByLabel("Six-digit code", { exact: true }).fill("000000");
      await button("Verify & sign in").click();
      await page.getByRole("alert").waitFor();
      await shot("referrer-code-rejected", [["Recovery", button("Change email")]], "signed-out; OTP verify rejection simulated");
      await go("/sign-in#email-link&p=s");
      await page.getByRole("alert").filter({ hasText: "This sign-in link is invalid" }).waitFor();
      await shot("invalid-link", [["Restart", button("Send a new link")]]);
      assert.equal(new URL(page.url()).hash, "");
      await button("Send a new link").click();
      await shot("invalid-link-recovery", [["Email", page.getByLabel("Email address", { exact: true })], ["Send", button("Email me a sign-in link")]]);
      await page.getByLabel("Email address", { exact: true }).fill("candidate@example.com");
      sendMode = "error";
      await button("Email me a sign-in link").click();
      await page.getByRole("alert").filter({ hasText: "We could not send" }).waitFor();
      await shot("send-error", [["Retry", button("Email me a sign-in link")]], "signed-out; send HTTP 503 simulated");
      sendMode = "dropped";
      await button("Email me a sign-in link").click();
      await page.getByRole("alert").filter({ hasText: "Check your connection" }).waitFor();
      await shot("send-network-failure", [["Retry", button("Email me a sign-in link")]], "signed-out; dropped send transport simulated");
      await context.setOffline(true);
      await page.getByRole("status").filter({ hasText: "You are offline" }).waitFor();
      assert.equal(await button("Email me a sign-in link").getAttribute("aria-disabled"), "true");
      await shot("offline", [["Email", page.getByLabel("Email address", { exact: true })], ["Disabled send", button("Email me a sign-in link")]], "signed-out; browser offline");
      await context.setOffline(false);
      sendMode = "success";
      await button("Email me a sign-in link").click();
      await shot("seeker-code-reconnected", [["Code", page.getByLabel("Six-digit code", { exact: true })], ["Change email", button("Use a different email")]], "signed-out; reconnected; OTP send UI simulated");
    } catch (error) {
      const file = `failure-${viewport.width}x${viewport.height}.png`;
      await page.screenshot({ fullPage: false }).then(bytes => screenshots.push({ file, bytes })).catch(() => {});
      // Assertions never include request payloads, fragments, headers, cookies or credentials.
      receipt.failures.push({ viewport, file, message: String(error.message).replace(/http[^\s]+/g, "[local-url]").slice(0, 700) });
    } finally { await context.close(); }
  }
} finally {
  await browser.close();
  for (const { file, bytes } of screenshots) await writeFile(out + file, bytes);
  receipt.source = await meta();
  receipt.passed = receipt.failures.length === 0 && receipt.pageErrors === 0 && receipt.unexpectedAPI.length === 0
    && receipt.source.diskSwitchesFalse && receipt.source.transforms.every(item => item.matches === 1 && item.transformed === initial.candidate);
  await writeFile(out + "summary.json", JSON.stringify(receipt, null, 2) + "\n");
  console.log(JSON.stringify({ variant, passed: receipt.passed, scenarios: receipt.scenarios.length, failures: receipt.failures,
    unexpectedAPI: receipt.unexpectedAPI, pageErrors: receipt.pageErrors, summary: `design/goal-ui/captures/mobile-v2-release/${variant}/summary.json` }));
  if (!receipt.passed) process.exitCode = 1;
}
