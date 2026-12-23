#!/usr/bin/env node
// REFER-review-phone-decision (D-414, D-585): measures whether the claimed-review decision is in
// the first phone screen. Renders /referrer?request=9 from a local dev server with the API mocked
// by the fictional fixture, at 1280x900, 390x844 and 320x568, and prints a JSON receipt.
//
// Usage: node design/goal-ui/captures/refer-review-phone/measure.mjs \
//   --base http://127.0.0.1:48743 --fixture design/goal-ui/captures/refer-review-phone/fixtures/claimed-review__pending.json
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../../../..");
const require = createRequire(path.join(repo, "package.json"));
const { chromium } = require("playwright");

const args = { base: "http://127.0.0.1:48743", fixture: path.join(here, "fixtures/claimed-review__pending.json"), out: "" };
for (let i = 2; i < process.argv.length; i += 2) args[process.argv[i].replace(/^--/, "")] = process.argv[i + 1];
const fixture = JSON.parse(await readFile(args.fixture, "utf8"));
const signedIn = fixture.signedIn
  ? { openId: "fixture", loginMethod: "fixture", role: "user", createdAt: "2026-09-01T00:00:00.000Z", updatedAt: "2026-09-01T00:00:00.000Z", lastSignedIn: "2026-10-08T00:00:00.000Z", ...fixture.signedIn }
  : null;

const browser = await chromium.launch();
const receipt = { route: "/referrer?request=9", fixture: path.relative(repo, path.resolve(args.fixture)), viewports: {} };
try {
  for (const [label, width, height, scale] of [["1280", 1280, 900, 1], ["390", 390, 844, 2], ["320", 320, 568, 2]]) {
    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: scale, reducedMotion: "reduce", colorScheme: "light", locale: "en-US", timezoneId: "Asia/Kolkata" });
    if (fixture.localStorage) await context.addInitScript(entries => { for (const [k, v] of Object.entries(entries)) localStorage.setItem(k, typeof v === "string" ? v : JSON.stringify(v)); }, fixture.localStorage);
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
    await page.goto(`${args.base}/referrer?request=9`, { waitUntil: "networkidle", timeout: 45000 });
    await page.evaluate(() => document.fonts && document.fonts.ready);
    await page.waitForSelector("button:has-text('Approve referral')", { timeout: 15000 });
    await page.waitForTimeout(400);
    const measured = await page.evaluate(() => {
      const buttons = Array.from(document.querySelectorAll("button"));
      const approve = buttons.find(button => /Approve referral/.test(button.textContent || ""));
      const decline = buttons.find(button => /Decline respectfully/.test(button.textContent || ""));
      const radios = Array.from(document.querySelectorAll("input[type=radio]"));
      const nextStep = document.querySelector('section[aria-labelledby="goal-next-step-heading"]');
      const evidenceHeading = Array.from(document.querySelectorAll("h2")).find(node => node.textContent === "Role and documents");
      const box = el => {
        if (!el) return null;
        const rect = el.getBoundingClientRect();
        return { top: Math.round((rect.top + window.scrollY) * 10) / 10, bottom: Math.round((rect.bottom + window.scrollY) * 10) / 10 };
      };
      const approveBox = box(approve);
      const declineBox = box(decline);
      const lastRadio = radios.length ? box(radios[radios.length - 1]) : null;
      return {
        viewport: { width: window.innerWidth, height: window.innerHeight },
        documentHeightPx: Math.ceil(document.documentElement.scrollHeight),
        horizontalOverflowPx: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        nextStepBeforeEvidence: Boolean(nextStep && evidenceHeading && (nextStep.compareDocumentPosition(evidenceHeading) & Node.DOCUMENT_POSITION_FOLLOWING)),
        vouchGroupInNextStep: Boolean(nextStep && radios.length > 0 && radios.every(radio => nextStep.contains(radio))),
        approve: approveBox,
        decline: declineBox,
        lastVouchRadio: lastRadio,
        approveInsideFirstScreen: Boolean(approveBox && approveBox.bottom <= window.innerHeight),
        declineInsideFirstScreen: Boolean(declineBox && declineBox.bottom <= window.innerHeight),
        vouchInsideFirstScreen: Boolean(lastRadio && lastRadio.bottom <= window.innerHeight),
      };
    });
    receipt.viewports[label] = { ...measured, consoleErrors: consoleErrors.slice(0, 6) };
    await context.close();
  }
} finally {
  await browser.close();
}
const text = JSON.stringify(receipt, null, 2) + "\n";
if (args.out) await writeFile(args.out, text);
process.stdout.write(text);
