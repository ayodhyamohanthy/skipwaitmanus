import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import assert from "node:assert/strict";
import { apiReply, fixtures, localBase, options, repoRequire, sha256, sourceIdentity, viewports, viewportPolicy } from "./fixture.mjs";
import { receiptSchema } from "./receipt-schema.mjs";

const args = options(["repo", "out", "base", "phase"]);
const info = args.base ? null : JSON.parse(await readFile(path.join(args.out, "runtime", args.phase, "server-info.json"), "utf8"));
const base = localBase(args.base ?? info.base);
const identity = await sourceIdentity(args.repo);
const statusResponse = await fetch(`${base}/__fixture/status`, { redirect: "error", signal: AbortSignal.timeout(5000) });
const status = await statusResponse.json();
assert.equal(statusResponse.ok, true);
assert.equal(status.fixtureVersion, 1);
assert.equal(status.apiMode, "synthetic only");
assert.equal(status.localClientFlag, true);
assert.equal(status.sourceSha, identity.sourceSha);
assert.deepEqual(status.sourceHashes, identity.sourceHashes, "Restart fixture after source changes");
const out = path.join(args.out, args.phase);
await mkdir(out, { recursive: false }); // Never overwrite retained baseline or previous candidate.
const { chromium } = repoRequire(args.repo)("playwright");
const report = { ...identity, base, fixtures, viewportPolicy, states: [], issues: [] };
const images = [];
const browser = await chromium.launch();
const diagnostics = new Set([
  "[auth] VITE_WORKOS_CLIENT_ID is not set; falling back to server-session-only auth",
  "Failed to load resource: the server responded with a status of 401 (Unauthorized)",
  "Failed to load resource: net::ERR_FAILED",
]);
try {
  for (const spec of viewports) {
    const context = await browser.newContext({ viewport: { width: spec.width, height: spec.height }, deviceScaleFactor: 1, isMobile: spec.isMobile, hasTouch: spec.hasTouch, reducedMotion: "reduce", colorScheme: "light", locale: "en-US", timezoneId: "UTC", serviceWorkers: "block" });
    context.setDefaultTimeout(20000);
    await context.addInitScript(() => { localStorage.clear(); sessionStorage.clear(); localStorage.setItem("skipwait:cookie-consent", "essential"); });
    const network = { localAssetRequests: 0, syntheticApi: [], blockedExternal: [], unexpectedApi: [], failedLocal: [], unexpectedMutation: [] };
    const consoleMessages = [], pageErrors = [], pending = [];
    let replyMode = "invalid";
    const append = (array, item) => { if (array.length >= 100) throw new Error("Fixture diagnostic bound exceeded"); array.push(item); };
    await context.route("**/*", async route => {
      const request = route.request(), url = new URL(request.url());
      if (url.origin !== base) {
        append(network.blockedExternal, { method: request.method(), origin: "[external blocked]", pathname: "[redacted]" });
        return route.abort("blockedbyclient");
      }
      if (!url.pathname.startsWith("/api/")) {
        if (!["GET", "HEAD"].includes(request.method())) return route.abort("blockedbyclient");
        network.localAssetRequests += 1;
        return route.continue();
      }
      const reply = apiReply(request.method(), url);
      const entry = { method: request.method(), pathname: reply ? url.pathname : "[unmatched API blocked]", mode: replyMode };
      append(network.syntheticApi, entry);
      if (!reply) {
        append(network.unexpectedApi, entry);
        if (request.method() !== "GET") append(network.unexpectedMutation, entry);
      }
      if (url.pathname === "/api/auth/password/sign-in" && request.method() === "POST" && replyMode === "busy") { pending.push(route); return; }
      return route.fulfill({ status: reply?.status ?? 403, contentType: "application/json", body: JSON.stringify(reply?.body ?? { error: "Unmatched API blocked by capture fixture" }), headers: { "Cache-Control": "no-store" } });
    });
    const page = await context.newPage();
    page.on("console", message => { if (["error", "warning"].includes(message.type())) append(consoleMessages, { type: message.type(), text: diagnostics.has(message.text()) ? message.text() : "[unrecognized diagnostic redacted]" }); });
    page.on("pageerror", () => append(pageErrors, "[page error; inspect locally without publishing raw message]"));
    page.on("requestfailed", request => { const url = new URL(request.url()); if (url.origin === base && !url.pathname.startsWith("/api/")) append(network.failedLocal, { pathname: "[local asset failed]", failure: "[redacted]" }); });
    await page.goto(`${base}/company/claim`, { waitUntil: "domcontentloaded", timeout: 120000 });
    const panel = page.locator(".company-claim-signin");
    await panel.waitFor({ state: "visible", timeout: 120000 });
    await page.evaluate(() => document.fonts.ready);
    await page.locator("html.sw-boot").waitFor({ state: "detached" });
    const checkpoint = async state => {
      await page.evaluate(() => window.scrollTo(0, 0));
      const prefix = `${args.phase}/${state}-${spec.width}`;
      const paths = { full: `${prefix}-page.png`, panel: `${prefix}-panel.png` };
      const capture = async (relative, locator, extra = {}) => {
        await locator.screenshot({ path: path.join(args.out, relative), animations: "disabled", ...extra });
        const bytes = await readFile(path.join(args.out, relative));
        images.push({ path: relative, sha256: sha256(bytes), bytes: bytes.length, retained: true });
      };
      if (state === "methods") { paths.initialViewport = `${prefix}-initial-viewport.png`; await capture(paths.initialViewport, page); }
      const initialScroll = await page.evaluate(() => ({ x: scrollX, y: scrollY }));
      // Keep the original measurement sequence: full-page capture, then scrolled panel capture.
      await capture(paths.full, page, { fullPage: true });
      await capture(paths.panel, panel);
      const measured = await panel.evaluate(section => {
        const rounded = value => Math.round(value * 100) / 100;
        const rect = element => { const box = element.getBoundingClientRect(); return { x: rounded(box.x), y: rounded(box.y), width: rounded(box.width), height: rounded(box.height), pageY: rounded(box.y + scrollY) }; };
        const pStyle = element => { const s = getComputedStyle(element); return { text: element.textContent.trim(), className: element.className, color: s.color, fontSize: s.fontSize, lineHeight: s.lineHeight, marginTop: s.marginTop, marginBottom: s.marginBottom, fontWeight: s.fontWeight, display: s.display }; };
        const controls = [...section.querySelectorAll("button,input,a")].map(element => ({ tag: element.tagName, id: element.id, name: element.getAttribute("aria-label") ?? element.textContent.trim() ?? element.getAttribute("name"), type: element.getAttribute("type"), autocomplete: element.getAttribute("autocomplete"), disabled: element.disabled ?? false, ariaDisabled: element.getAttribute("aria-disabled"), rect: rect(element), focused: document.activeElement === element }));
        const overflowElements = [...document.querySelectorAll("body *")].filter(element => { const r = element.getBoundingClientRect(); return r.width > 0 && (r.left < -1 || r.right > innerWidth + 1); }).slice(0, 30).map(element => ({ tag: element.tagName, className: typeof element.className === "string" ? element.className : "", rect: rect(element) }));
        const alert = section.querySelector("[role=alert]");
        return { viewport: { width: innerWidth, height: innerHeight }, scroll: { x: scrollX, y: scrollY }, pageHeight: document.documentElement.scrollHeight, horizontalOverflowPx: document.documentElement.scrollWidth - document.documentElement.clientWidth, panelRect: rect(section), paragraphs: [...section.querySelectorAll("p")].map(pStyle), alert: alert ? pStyle(alert) : null, controls, overflowElements };
      });
      if (state === "password") {
        await page.locator("#seeker-email").focus();
        const steps = [];
        for (let index = 0; index < 6; index += 1) {
          steps.push(await page.evaluate(() => { const e = document.activeElement, s = getComputedStyle(e); return { tag: e.tagName, id: e.id, text: e.getAttribute("aria-label") ?? e.textContent.trim().slice(0, 100), focusVisible: e.matches(":focus-visible"), outlineStyle: s.outlineStyle, outlineWidth: s.outlineWidth, outlineColor: s.outlineColor, boxShadow: s.boxShadow, scrollY }; }));
          if (index < 5) await page.keyboard.press("Tab");
        }
        measured.focusPath = { entry: "Email input focused; following steps use actual Tab key events", steps };
        await page.locator("#seeker-email").focus();
        paths.keyboardFocus = `${prefix}-focus.png`;
        await capture(paths.keyboardFocus, page);
      }
      const result = { state, width: spec.width, height: spec.height, paths, initialScroll, ...measured };
      report.states.push(result);
      await writeFile(path.join(out, `${state}-${spec.width}-measurements.json`), `${JSON.stringify(result, null, 2)}\n`);
      console.log(JSON.stringify({ captured: state, width: spec.width, overflowPx: measured.horizontalOverflowPx }));
    };
    await checkpoint("methods");
    await page.getByRole("button", { name: "Continue with email" }).click();
    await page.locator("#seeker-password").waitFor();
    await checkpoint("password");
    await page.getByRole("button", { name: "Create a free account" }).click();
    await page.locator("#seeker-password").waitFor({ state: "detached" });
    await checkpoint("create");
    await page.getByLabel("Email address", { exact: true }).fill("capture@example.test");
    await page.getByRole("button", { name: "Create account", exact: true }).click();
    await page.getByTestId("seeker-check-email").waitFor();
    await checkpoint("check-email");
    await page.getByRole("button", { name: "Use a different email" }).click();
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.getByLabel("Email address", { exact: true }).fill("capture@example.test");
    await page.getByLabel("Password", { exact: true }).fill("synthetic-password-123");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.getByRole("alert").waitFor();
    await checkpoint("invalid-credentials");
    replyMode = "busy";
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.getByRole("button", { name: "Signing in…", exact: true }).waitFor();
    await checkpoint("busy");
    for (const route of pending) await route.abort().catch(() => {});
    const issue = { width: spec.width, network, consoleMessages, pageErrors };
    report.issues.push(issue);
    await writeFile(path.join(out, `network-${spec.width}.json`), `${JSON.stringify(issue, null, 2)}\n`);
    await context.close();
  }
} finally { await browser.close(); }
const final = await sourceIdentity(args.repo);
report.finalSha = final.sourceSha;
report.sourceHashesUnchanged = JSON.stringify(final.sourceHashes) === JSON.stringify(identity.sourceHashes);
receiptSchema(args.repo).parse(report);
assert.equal(report.sourceHashesUnchanged, true, "Capture source changed during capture");
assert.equal(report.sourceSha, report.finalSha, "HEAD changed during capture");
await writeFile(path.join(out, "receipt.json"), `${JSON.stringify(report, null, 2)}\n`);
await writeFile(path.join(out, "provenance.json"), `${JSON.stringify({ schemaVersion: 1, phase: args.phase, images }, null, 2)}\n`);
console.log(JSON.stringify({ phase: args.phase, sourceSha: report.sourceSha, captures: report.states.length, receipt: `${args.phase}/receipt.json` }));
