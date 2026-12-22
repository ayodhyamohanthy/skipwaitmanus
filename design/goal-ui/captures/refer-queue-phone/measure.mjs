#!/usr/bin/env node
// REFER-queue-phone-decision (D-414, D-585, D-1027): measures whether the /queue request detail's
// decision block (Your next step, locked panel, Pass privately, Accept & connect) is in the first
// screen. Renders /queue?request=7 from a local dev server with the API mocked by the fictional
// fixture, at 1280x900, 390x844 and 320x568, and prints a JSON receipt. With --shots <dir> it also
// writes full-page PNG captures for each viewport.
//
// Usage: node design/goal-ui/captures/refer-queue-phone/measure.mjs \
//   --base http://127.0.0.1:48745 --out design/goal-ui/captures/refer-queue-phone/after/measure-receipt.json \
//   --shots design/goal-ui/captures/refer-queue-phone/after
import path from "node:path";
import { fileURLToPath } from "node:url";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../../../..");
const require = createRequire(path.join(repo, "package.json"));
const { chromium } = require("playwright");

const args = { base: "http://127.0.0.1:48745", fixture: path.join(here, "fixtures/queue__pending.json"), out: "", shots: "" };
for (let i = 2; i < process.argv.length; i += 2) args[process.argv[i].replace(/^--/, "")] = process.argv[i + 1];
const fixture = JSON.parse(await readFile(args.fixture, "utf8"));
const signedIn = fixture.signedIn
  ? { openId: "fixture", loginMethod: "fixture", role: "user", createdAt: "2026-09-01T00:00:00.000Z", updatedAt: "2026-09-01T00:00:00.000Z", lastSignedIn: "2026-10-08T00:00:00.000Z", ...fixture.signedIn }
  : null;

const browser = await chromium.launch();
const receipt = { route: "/queue?request=7", fixture: path.relative(repo, path.resolve(args.fixture)), viewports: {} };
try {
  for (const [label, width, height, scale] of [["1280", 1280, 900, 1], ["390", 390, 844, 2], ["320", 320, 568, 2]]) {
    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: scale, reducedMotion: "reduce", colorScheme: "light", locale: "en-US", timezoneId: "Asia/Kolkata" });
    if (fixture.localStorage) await context.addInitScript(entries => { for (const [k, v] of Object.entries(entries)) localStorage.setItem(k, typeof v === "string" ? v : JSON.stringify(v)); }, fixture.localStorage);
    if (fixture.sessionStorage) await context.addInitScript(entries => { for (const [k, v] of Object.entries(entries)) sessionStorage.setItem(k, typeof v === "string" ? v : JSON.stringify(v)); }, fixture.sessionStorage);
    const page = await context.newPage();
    const consoleErrors = [];
    page.on("console", msg => { if (msg.type() === "error") consoleErrors.push(msg.text().slice(0, 240)); });
    await page.route(url => new URL(url).pathname.startsWith("/api/"), async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.pathname === "/api/dev-auth/session") return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(signedIn ? { signedIn: true, account: signedIn } : { signedIn: false }) });
      if (url.pathname.startsWith("/api/trpc/")) {
        const procedures = url.pathname.slice("/api/trpc/".length).split(",");
        const body = procedures.map(name => ({ result: { data: { json: name === "auth.me" ? signedIn : (fixture.trpc?.[name] ?? null) } } }));
        return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(url.searchParams.get("batch") ? body : body[0]) });
      }
      const hit = (fixture.routes || []).find(r => (r.method || "GET").toUpperCase() === request.method() && (r.match === "prefix" ? url.pathname.startsWith(r.path) : url.pathname === r.path));
      return route.fulfill({ status: hit?.status ?? 404, contentType: "application/json", body: JSON.stringify(hit?.body ?? { error: "not mocked" }) });
    });
    await page.goto(`${args.base}/queue?request=7`, { waitUntil: "networkidle", timeout: 45000 });
    await page.evaluate(() => document.fonts && document.fonts.ready);
    await page.waitForSelector("button:has-text('Accept & connect')", { timeout: 15000 });
    await page.waitForFunction(() => document.querySelector('[aria-keyshortcuts="a"]')?.getAttribute("aria-disabled") !== "true", null, { timeout: 15000 });
    await page.waitForSelector("h3:has-text('Why me')", { timeout: 15000 });
    await page.waitForTimeout(400);
    const measured = await page.evaluate(() => {
      const buttons = Array.from(document.querySelectorAll("button"));
      const pass = buttons.find(button => /Pass privately/.test(button.textContent || ""));
      const accept = buttons.find(button => /Accept & connect/.test(button.textContent || ""));
      const decision = document.querySelector('section[aria-labelledby="queue-decision-next-step"]');
      const locked = document.querySelector('[data-testid="goal-locked-panel"]');
      const evidence = Array.from(document.querySelectorAll("h3")).find(node => node.textContent === "Why me");
      const box = el => {
        if (!el) return null;
        const rect = el.getBoundingClientRect();
        return { top: Math.round((rect.top + window.scrollY) * 10) / 10, bottom: Math.round((rect.bottom + window.scrollY) * 10) / 10 };
      };
      const passBox = box(pass);
      const acceptBox = box(accept);
      const lockedBox = box(locked);
      const decisionBox = box(decision);
      const evidenceBox = box(evidence);
      return {
        viewport: { width: window.innerWidth, height: window.innerHeight },
        documentHeightPx: Math.ceil(document.documentElement.scrollHeight),
        horizontalOverflowPx: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        decisionBeforeEvidence: Boolean(decision && evidence && (decision.compareDocumentPosition(evidence) & Node.DOCUMENT_POSITION_FOLLOWING)),
        decision: decisionBox,
        lockedPanel: lockedBox,
        pass: passBox,
        accept: acceptBox,
        evidence: evidenceBox,
        lockedPanelVisible: Boolean(lockedBox && lockedBox.top >= 0 && lockedBox.bottom <= window.innerHeight),
        passInsideFirstScreen: Boolean(passBox && passBox.bottom <= window.innerHeight),
        acceptInsideFirstScreen: Boolean(acceptBox && acceptBox.bottom <= window.innerHeight),
        primaryActions: document.querySelectorAll("[data-g-primary]").length,
      };
    });
    if (args.shots) {
      await mkdir(args.shots, { recursive: true });
      await page.screenshot({ path: path.join(args.shots, `queue-pending-${label}.png`), fullPage: true, animations: "disabled" });
    }
    receipt.viewports[label] = { ...measured, consoleErrors: consoleErrors.slice(0, 6) };
    await context.close();
  }
} finally {
  await browser.close();
}
const text = JSON.stringify(receipt, null, 2) + "\n";
if (args.out) await writeFile(args.out, text);
process.stdout.write(text);
