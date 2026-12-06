// Bounded signed-out proof only. No genuine session, email or production activation.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright";

const folder = new URL("./", import.meta.url);
const root = fileURLToPath(new URL("../../../../", folder));
const base = "http://127.0.0.1:4311";
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const receipt = { startedAt: new Date().toISOString(), phase: "signed-out; fake-auth transport only", authenticated: false,
  activationProof: false, realEmailsSent: 0, referralCreationMocked: false, scenarios: [], screenshots: [], failures: [],
  pageErrors: [], unexpectedAPI: [], blockedExternalRequests: 0, blockedWebSockets: 0, authMutationRequests: 0,
  limits: ["No genuine authentication or provider/email completion", "No screen-reader certification or physical-phone proof",
    "Chromium, English, stated viewports only; not all browsers/languages", "No production activation, referral creation or canonical-live proof"],
  preview: { port: 4311, ownedPID: null, stopped: false, sanitizedEnvironment: true, nodeEnv: "production",
    occupiedPortPolicy: "fail; never stop another process" }, diagnostics: { previewErrors: [], console: [], requestFailures: [], httpErrors: [] } };
const images = [];
let preview, browser, previewExit;
const metadata = async () => { const response = await fetch(`${base}/__mobile-v2-proof`); assert.equal(response.status, 200); return response.json(); };
const safe = text => String(text).replaceAll(root, "[worktree]").replaceAll(process.env.HOME ?? root, "[home]")
  .replace(/\/Users\/[^/\s]+/g, "[home]").replace(/https?:\/\/\S+/g, "[url]")
  .replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi, "[email]").replace(/\x1b\[[0-9;]*m/g, "");
const clean = error => safe(error.message).slice(0, 650);
const sanitize = value => typeof value === "string" ? safe(value) : Array.isArray(value) ? value.map(sanitize)
  : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, sanitize(entry)])) : value;
try {
  const previous = JSON.parse(await readFile(new URL("keyboard-proof.json", folder), "utf8"));
  receipt.previousRuns = sanitize([...(previous.previousRuns ?? []), { startedAt: previous.startedAt, finishedAt: previous.finishedAt,
    passed: previous.passed, preview: previous.preview, failures: previous.failures, screenshots: previous.screenshots,
    source: previous.sourceAfter ?? previous.source, harnessSHA256: previous.harnessSHA256, scenarios: previous.scenarios,
    note: "Historical failed/incomplete run; not current acceptance. Per-run failures and preview PID retained." }]);
} catch (error) { if (error.code !== "ENOENT") throw error; }

try {
  // Strict-port probing plus Vite strictPort prevents silently using another preview.
  await new Promise((resolve, reject) => { const probe = createServer(); probe.once("error", reject);
    probe.listen(4311, "127.0.0.1", () => probe.close(resolve)); });
  const env = { PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: process.env.HOME ?? root,
    LANG: "en_US.UTF-8", TZ: "UTC", NODE_ENV: "production", MOBILE_V2_CANDIDATE: "1" };
  preview = spawn(process.execPath, [fileURLToPath(new URL("serve.mjs", folder))], { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] });
  receipt.preview.ownedPID = preview.pid ?? null;
  const exited = new Promise(resolve => { preview.once("exit", (code, signal) => { previewExit = { code, signal }; resolve(); }); });
  let ready = false, spawnError;
  preview.once("error", error => { spawnError = error; });
  preview.stdout.on("data", bytes => { if (bytes.toString().includes('"ready":true')) ready = true; });
  preview.stderr.on("data", bytes => { if (receipt.diagnostics.previewErrors.length < 12)
    receipt.diagnostics.previewErrors.push(safe(bytes.toString()).slice(0, 1400)); });
  for (let attempt = 0; attempt < 300 && !ready; attempt++) {
    if (spawnError) throw spawnError;
    assert.equal(previewExit, undefined, "Owned preview exited before readiness (possibly port occupied)");
    await delay(100);
  }
  assert.equal(ready, true, "Owned preview did not become ready");
  receipt.source = await metadata();
  assert.equal(receipt.source.candidate, true);
  assert.equal(receipt.source.diskSwitchesFalse, true);
  assert.equal(receipt.source.origin, base);
  receipt.harnessSHA256 = sha(await readFile(fileURLToPath(import.meta.url)));
  browser = await chromium.launch({ args: ["--disable-background-networking"] });
  receipt.browserVersion = browser.version();
  for (const viewport of [{ width: 390, height: 664 }, { width: 320, height: 568 }, { width: 1280, height: 800 }]) {
    const phone = viewport.width < 641;
    for (const storageDenied of [false, true]) {
      const context = await browser.newContext({ viewport, serviceWorkers: "block", reducedMotion: "reduce", locale: "en-US" });
      // Same controlled API response schema as capture.mjs; no creator route is mocked.
      await context.route("**/*", async route => {
        const request = route.request(), url = new URL(request.url());
        if (url.origin !== base) { receipt.blockedExternalRequests++; return route.abort("blockedbyclient"); }
        if (!url.pathname.startsWith("/api/")) return route.continue();
        const json = (body, status = 200) => route.fulfill({ status, json: body });
        if (request.method() === "GET" && url.pathname.startsWith("/api/trpc/")) {
          const rows = decodeURIComponent(url.pathname.slice("/api/trpc/".length)).split(",").map(name => name === "auth.me"
            ? { result: { data: { json: null } } }
            : { error: { json: { message: "Signed-out proof: unavailable", code: -32001, data: { code: "UNAUTHORIZED", httpStatus: 401 } } } });
          return json(url.searchParams.get("batch") === "1" ? rows : rows[0]);
        }
        if (request.method() === "GET" && url.pathname === "/api/auth/passkey/availability") return json({ enabled: false });
        if (request.method() === "POST" && ["/api/auth/otp/send", "/api/auth/workos/email-code/send"].includes(url.pathname)) {
          receipt.authMutationRequests++; return json({ sent: true });
        }
        if (request.method() === "POST" && ["/api/auth/otp/verify", "/api/auth/workos/email-code/verify"].includes(url.pathname)) {
          receipt.authMutationRequests++;
          return json({ signedIn: false, error: "That code could not be verified. Check the latest email and try again." }, 400);
        }
        receipt.unexpectedAPI.push({ method: request.method(), path: url.pathname }); return route.abort("blockedbyclient");
      });
      await context.routeWebSocket(/.*/, socket => {
        if (new URL(socket.url()).host === "127.0.0.1:4311") socket.connectToServer();
        else { receipt.blockedWebSockets++; socket.close(); }
      });
      if (storageDenied) await context.addInitScript(() => {
        window.__keyboardStorage = { localStorage: 0, sessionStorage: 0 };
        for (const key of ["localStorage", "sessionStorage"]) Object.defineProperty(window, key, { configurable: true,
          get() { window.__keyboardStorage[key]++; throw new DOMException("Storage blocked by keyboard proof", "SecurityError"); } });
      });
      const page = await context.newPage();
      page.setDefaultTimeout(10000);
      page.on("pageerror", error => receipt.pageErrors.push({ viewport, storageDenied, name: error.name, message: clean(error) }));
      page.on("console", message => { if (["error", "warning"].includes(message.type()) && receipt.diagnostics.console.length < 24)
        receipt.diagnostics.console.push({ viewport, storageDenied, type: message.type(), text: safe(message.text()).slice(0, 900) }); });
      page.on("requestfailed", request => { if (receipt.diagnostics.requestFailures.length < 24)
        receipt.diagnostics.requestFailures.push({ viewport, storageDenied, path: new URL(request.url()).pathname, error: safe(request.failure()?.errorText ?? "failed") }); });
      page.on("response", response => { if (response.status() >= 400 && receipt.diagnostics.httpErrors.length < 24)
        receipt.diagnostics.httpErrors.push({ viewport, storageDenied, path: new URL(response.url()).pathname, status: response.status() }); });
      let blankBootAbort = false;
      const button = name => page.getByRole("button", { name, exact: true });
      const go = async path => { try {
        const response = await page.goto(base + path, { waitUntil: "domcontentloaded", timeout: 60000 });
        assert.equal(response?.status(), 200); await page.locator("h1").waitFor({ state: "visible", timeout: 60000 });
        assert.equal(await page.locator("h1").count(), 1); await page.evaluate(() => document.fonts.ready);
      } catch (error) {
        const boot = await page.evaluate(() => ({ rootChildren: document.getElementById("root")?.childElementCount ?? 0,
          headings: document.querySelectorAll("h1").length, bootAlive: Boolean(window.__swBootAlive),
          viteOverlay: document.querySelector("vite-error-overlay")?.shadowRoot?.textContent?.slice(0, 1800) ?? null,
          scripts: [...document.scripts].map(script => script.src ? new URL(script.src).pathname : "inline") })).catch(() => null);
        receipt.diagnostics.bootFailure = { viewport, storageDenied, ...boot, viteOverlay: boot?.viteOverlay ? safe(boot.viteOverlay) : null };
        blankBootAbort = boot?.rootChildren === 0; throw error;
      } };
      const visibleFocus = async locator => {
        assert.equal(await locator.count(), 1, "Keyboard target must have one accessible name");
        const state = await locator.evaluate(element => { const css = getComputedStyle(element), box = element.getBoundingClientRect();
          return { active: document.activeElement === element, focusVisible: element.matches(":focus-visible"),
            outlineStyle: css.outlineStyle, outlineWidth: css.outlineWidth, outlineColor: css.outlineColor, boxShadow: css.boxShadow,
            box: { x: box.x, y: box.y, width: box.width, height: box.height } }; });
        assert.equal(state.active, true, "Native Tab did not focus control"); assert.equal(state.focusVisible, true, "No :focus-visible state");
        assert.ok((state.boxShadow !== "none" && !/^rgba\(0, 0, 0, 0\)/.test(state.boxShadow))
          || (parseFloat(state.outlineWidth) > 0 && !["none", "hidden"].includes(state.outlineStyle)
            && !["transparent", "rgba(0, 0, 0, 0)"].includes(state.outlineColor)), "No visible outline or focus shadow");
        assert.ok(state.box.x >= 0 && state.box.x + state.box.width <= viewport.width + 0.5
          && state.box.y >= 0 && state.box.y + state.box.height <= viewport.height + 0.5, "Focused control outside viewport");
        return state;
      };
      const tabTo = async (locator, key = "Tab") => {
        await locator.waitFor({ state: "visible" });
        for (let count = 1; count <= 40; count++) { await page.keyboard.press(key);
          if (await locator.evaluate(element => element === document.activeElement)) return { tabs: count, focus: await visibleFocus(locator) }; }
        throw new Error("Control not reachable by native Tab within 40 presses");
      };
      const shot = async name => {
        const bytes = await page.screenshot({ fullPage: false, animations: "disabled" });
        const dimensions = { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
        assert.deepEqual(dimensions, viewport, "PNG must retain exact requested viewport");
        const layout = await page.evaluate(() => ({ width: innerWidth, height: innerHeight,
          overflow: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - innerWidth }));
        assert.deepEqual({ width: layout.width, height: layout.height }, viewport); assert.equal(layout.overflow, 0);
        const file = `keyboard-${name}-${viewport.width}x${viewport.height}.png`;
        images.push({ file, bytes }); receipt.screenshots.push({ file, viewport, dimensions, sha256: sha(bytes), layout }); return file;
      };
      const check = async (name, run) => {
        const row = { name, viewport, storageDenied, passed: false }; receipt.scenarios.push(row);
        const errorsBefore = receipt.pageErrors.length;
        try { Object.assign(row, await run(row)); assert.equal(receipt.pageErrors.length, errorsBefore, "Page emitted uncaught error"); row.passed = true; }
        catch (error) { row.failure = clean(error); receipt.failures.push({ name, viewport, storageDenied, message: row.failure });
          row.failurePNG = await shot(`failure-${name}`).catch(() => null);
          if (blankBootAbort) throw new Error("App did not mount; see sanitized boot/compile diagnostics. Accessibility untested."); }
      };
      try {
        if (!storageDenied) {
          await check("direct-role-keyboard", async () => {
            await go("/sign-in");
            const seeker = page.getByRole("button", { name: phone ? /^I want a referral/ : /^Find a referral/ });
            const referrer = page.getByRole("button", { name: phone ? /^I can refer someone/ : /^Give a referral/ });
            const seekerTab = await tabTo(seeker), seekerPNG = await shot("role-seeker-focused");
            const referrerTab = await tabTo(referrer), referrerPNG = await shot("role-referrer-focused");
            await page.keyboard.press("Enter"); await page.getByLabel(phone ? "Work email" : "Company email", { exact: true }).waitFor();
            await go("/sign-in"); await tabTo(seeker); await page.keyboard.press("Enter");
            await page.getByLabel("Email address", { exact: true }).waitFor();
            assert.equal(await page.getByRole("heading", { level: 1, name: phone ? "Sign in to get referred." : "Sign in to find or give a referral.", exact: true }).count(), 1);
            await button("Email me a sign-in link").waitFor(); await button("Continue with Google").waitFor();
            return { seekerTab, referrerTab, seekerPNG, referrerPNG, enterActivatedBothRoles: true };
          });
          if (phone) await check("more-methods-keyboard", async row => {
            await go("/sign-in?intent=seeker"); const trigger = button("More ways to sign in");
            const triggerTab = await tabTo(trigger); await page.keyboard.press("Enter");
            const dialog = page.getByRole("dialog", { name: "More ways to sign in", exact: true }); await dialog.waitFor();
            row.triggerTab = triggerTab; row.openedByNativeEnter = true; row.stage = "sheet-control-names";
            for (const name of ["Continue with Microsoft", "Continue with GitHub", "Continue with LinkedIn", "Continue with Slack", "Use a password instead", "Back to email sign-in"])
              assert.equal(await dialog.getByRole("button", { name, exact: true }).count(), 1, `Missing named method: ${name}`);
            const buttonCount = await dialog.getByRole("button").count(), cycles = []; row.cycles = cycles;
            for (const key of ["Tab", "Shift+Tab"]) {
              const seen = new Set();
              for (let index = 0; index < buttonCount * 2 + 1; index++) {
                await page.keyboard.press(key);
                assert.equal(await dialog.evaluate(element => element.contains(document.activeElement)), true, "Tab escaped modal");
                const active = dialog.locator(":focus"); await visibleFocus(active); seen.add((await active.innerText()).trim());
              }
              assert.equal(seen.size, buttonCount, "Not every sheet control reachable by native Tab"); cycles.push({ key, presses: buttonCount * 2 + 1, uniqueControls: seen.size });
            }
            row.trapPassed = true; row.sheetPNG = await shot("sheet-tab-contained"); row.stage = "escape-close";
            await page.keyboard.press("Escape"); await dialog.waitFor({ state: "hidden" }); row.escapeClosed = true;
            row.stage = "escape-focus-restoration";
            row.focusAfterEscape = await page.evaluate(() => { const active = document.activeElement; return {
              tag: active?.tagName ?? null, id: active?.id ?? null, role: active?.getAttribute("role") ?? null,
              accessibleLabel: active?.getAttribute("aria-label") ?? null,
              buttonText: active?.tagName === "BUTTON" ? active.textContent?.trim() : null }; });
            row.triggerFocusedAfterEscape = await trigger.evaluate(element => element === document.activeElement);
            const restoredFocus = await visibleFocus(trigger), restoredPNG = await shot("sheet-escape-restored");
            return { restoredFocus, restoredPNG, stage: "complete" };
          });
        }
        for (const role of storageDenied ? ["seeker", "referrer"] : ["referrer"]) await check(`${storageDenied ? "storage-denied" : "carried-intent"}-${role}`, async () => {
          await go(`/sign-in?intent=${role}`);
          const heading = phone ? role === "seeker" ? "Sign in to get referred." : "Sign in with your work email." : "Sign in to find or give a referral.";
          assert.equal(await page.getByRole("heading", { level: 1, name: heading, exact: true }).count(), 1);
          const email = page.getByLabel(role === "seeker" ? "Email address" : phone ? "Work email" : "Company email", { exact: true });
          assert.equal(await email.count(), 1); await email.waitFor(); assert.equal(await email.getAttribute("type"), "email");
          await button(role === "seeker" ? "Email me a sign-in link" : phone ? "Send my code" : "Send sign-in code").waitFor();
          if (role === "referrer") {
            assert.equal(await page.getByRole("button", { name: /Continue with (Google|Microsoft|GitHub|LinkedIn|Slack)|password|More ways to sign in/i }).count(), 0);
            assert.equal(await page.locator('input[type="password"]').count(), 0);
          } else await button("Continue with Google").waitFor();
          const emailTab = await tabTo(email), file = await shot(`${storageDenied ? "storage-denied" : "carried-intent"}-${role}`);
          const denied = storageDenied ? await page.evaluate(() => window.__keyboardStorage) : null;
          if (storageDenied) assert.ok(denied.localStorage > 0, "Storage denial was not exercised");
          return { heading, emailLabel: role === "seeker" ? "Email address" : phone ? "Work email" : "Company email",
            emailInputId: await email.getAttribute("id"), emailTab, file, storageDeniedAccesses: denied };
        });
      } finally { await context.close(); }
    }
  }
  receipt.sourceAfter = await metadata();
  assert.deepEqual(receipt.sourceAfter.transforms.map(item => item.sourceSHA256), receipt.source.transforms.map(item => item.sourceSHA256));
  assert.equal(receipt.sourceAfter.diskSwitchesFalse, true);
  assert.ok(receipt.sourceAfter.transforms.every(item => item.matches === 1 && item.transformed === true));
  assert.equal(receipt.authMutationRequests, 0, "Keyboard proof must not send or verify any email/code");
  await browser.close(); browser = undefined;
  preview.kill("SIGTERM");
  await Promise.race([exited, delay(10000)]);
} catch (error) { receipt.failures.push({ name: "harness", message: clean(error) }); }
finally {
  if (browser) await browser.close().catch(() => {});
  if (preview?.pid) {
    if (!previewExit) { preview.kill("SIGTERM"); for (let index = 0; index < 100 && !previewExit; index++) await delay(100); }
    if (!previewExit) { preview.kill("SIGKILL"); for (let index = 0; index < 30 && !previewExit; index++) await delay(100); }
    receipt.preview.exit = previewExit ?? null;
    try { process.kill(preview.pid, 0); } catch (error) { if (error.code === "ESRCH") receipt.preview.stopped = true; }
  }
  receipt.finishedAt = new Date().toISOString();
  receipt.passed = receipt.failures.length === 0 && receipt.pageErrors.length === 0 && receipt.unexpectedAPI.length === 0
    && receipt.preview.stopped && receipt.sourceAfter?.diskSwitchesFalse === true;
  for (const { file, bytes } of images) await writeFile(new URL(file, folder), bytes);
  await writeFile(new URL("keyboard-proof.json", folder), JSON.stringify(receipt, null, 2) + "\n");
  console.log(JSON.stringify({ passed: receipt.passed, scenarios: receipt.scenarios.length, screenshots: images.length,
    failures: receipt.failures, pageErrors: receipt.pageErrors, unexpectedAPI: receipt.unexpectedAPI, preview: receipt.preview }));
  if (!receipt.passed) process.exitCode = 1;
}
