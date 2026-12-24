#!/usr/bin/env node
// REFER-pass-sheet-scroll (D-517): measures the /queue pass sheet at 320x568, 390x844 and 1280x900 with a
// five-rule request: the sheet stays inside the viewport, its body scrolls to the title and the first rule
// choice, and Cancel and the pass reasons are reachable. Writes full-page PNG captures with --shots <dir>.
//
// Usage: node design/goal-ui/captures/refer-pass-sheet-scroll/measure.mjs \
//   --base http://127.0.0.1:48747 --out design/goal-ui/captures/refer-pass-sheet-scroll/after/measure-receipt.json \
//   --shots design/goal-ui/captures/refer-pass-sheet-scroll/after
import path from "node:path";
import { fileURLToPath } from "node:url";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../../../..");
const require = createRequire(path.join(repo, "package.json"));
const { chromium } = require("playwright");

const args = { base: "http://127.0.0.1:48747", fixture: path.join(here, "fixtures/queue__rules.json"), out: "", shots: "" };
for (let i = 2; i < process.argv.length; i += 2) args[process.argv[i].replace(/^--/, "")] = process.argv[i + 1];
const fixture = JSON.parse(await readFile(args.fixture, "utf8"));
const signedIn = { openId: "fixture", loginMethod: "fixture", role: "user", createdAt: "2026-09-01T00:00:00.000Z", updatedAt: "2026-09-01T00:00:00.000Z", lastSignedIn: "2026-10-08T00:00:00.000Z", ...fixture.signedIn };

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
      if (url.pathname === "/api/dev-auth/session") return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ signedIn: true, account: signedIn }) });
      if (url.pathname.startsWith("/api/trpc/")) {
        const procedures = url.pathname.slice("/api/trpc/".length).split(",");
        const body = procedures.map(name => ({ result: { data: { json: name === "auth.me" ? signedIn : (fixture.trpc?.[name] ?? null) } } }));
        return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(url.searchParams.get("batch") ? body : body[0]) });
      }
      const hit = (fixture.routes || []).find(r => (r.method || "GET").toUpperCase() === request.method() && (r.match === "prefix" ? url.pathname.startsWith(r.path) : url.pathname === r.path));
      return route.fulfill({ status: hit?.status ?? 404, contentType: "application/json", body: JSON.stringify(hit?.body ?? { error: "not mocked" }) });
    });
    await page.goto(`${args.base}/queue?request=7`, { waitUntil: "networkidle", timeout: 45000 });
    await page.waitForFunction(() => { const b = Array.from(document.querySelectorAll("button")).find(n => /Pass privately/.test(n.textContent || "")); return b && b.getAttribute("aria-disabled") !== "true"; }, null, { timeout: 15000 });
    await page.evaluate(() => Array.from(document.querySelectorAll("button")).find(n => /Pass privately/.test(n.textContent || ""))?.click());
    await page.waitForSelector('[data-testid="goal-sheet-body"]', { timeout: 15000 });
    await page.waitForTimeout(300);
    const measured = await page.evaluate(() => {
      const round = n => Math.round(n * 10) / 10;
      const sheet = document.querySelector('[data-testid="goal-sheet"]');
      const body = document.querySelector('[data-testid="goal-sheet-body"]');
      const buttons = () => Array.from(sheet?.querySelectorAll("button") ?? []);
      const cancel = buttons().find(b => (b.textContent || "").trim() === "Cancel");
      const firstRule = buttons().find(b => /^Didn't follow:/.test((b.textContent || "").trim()));
      const reasonGroup = sheet?.querySelector('[aria-label="Pass reason"]');
      const reasons = reasonGroup ? Array.from(reasonGroup.querySelectorAll("button")) : [];
      const reason = reasons[0];
      const lastReason = reasons.at(-1);
      const box = el => { if (!el) return null; const r = el.getBoundingClientRect(); return { top: round(r.top), bottom: round(r.bottom), height: round(r.height) }; };
      const visible = el => { const b = box(el); return Boolean(b && b.top >= 0 && b.bottom <= window.innerHeight); };
      const scrollTo = y => { if (body) body.scrollTop = y; };
      if (body) { body.scrollTop = 0; }
      const topAtStart = { sheet: box(sheet), body: box(body), cancelVisible: visible(cancel), reasonVisible: visible(reason) };
      const firstRuleBox = box(firstRule);
      if (body) { body.scrollTop = body.scrollHeight; }
      const bottomAtEnd = { bodyScrollTop: body?.scrollTop ?? null, cancelVisible: visible(cancel), reasonVisible: visible(reason), body: box(body) };
      const titleEl = sheet?.querySelector("h2");
      return {
        viewport: { width: window.innerWidth, height: window.innerHeight },
        sheetTop: box(sheet)?.top ?? null,
        sheetBottom: box(sheet)?.bottom ?? null,
        sheetHeight: box(sheet)?.height ?? null,
        sheetInsideViewport: (box(sheet)?.top ?? -1) >= 0 && (box(sheet)?.bottom ?? 1e9) <= window.innerHeight,
        sheetOverflowY: sheet ? getComputedStyle(sheet).overflowY : null,
        sheetMaxHeight: sheet ? getComputedStyle(sheet).maxHeight : null,
        bodyScrollHeight: body?.scrollHeight ?? null,
        bodyClientHeight: body?.clientHeight ?? null,
        bodyScrolls: Boolean(body && body.scrollHeight > body.clientHeight),
        bodyOverflowY: body ? getComputedStyle(body).overflowY : null,
        titleText: titleEl?.textContent ?? null,
        titleVisibleAtStart: visible(titleEl),
        firstRuleText: firstRule?.textContent?.trim() ?? null,
        firstRuleVisibleAtEnd: Boolean(firstRuleBox && firstRuleBox.top >= (box(body)?.top ?? 0) && firstRuleBox.bottom <= (box(body)?.bottom ?? 1e9)),
        cancelPresent: Boolean(cancel),
        cancelVisibleAtStart: topAtStart.cancelVisible,
        cancelReachableAtEnd: bottomAtEnd.cancelVisible,
        reasonPresent: Boolean(reason),
        reasonReachableAtEnd: bottomAtEnd.reasonVisible,
        generalReasonCount: reasons.length,
        lastReasonReachableAtEnd: Boolean(lastReason) && (() => { const b = box(lastReason); return Boolean(b && b.top >= (box(body)?.top ?? 0) && b.bottom <= (box(body)?.bottom ?? 1e9)); })(),
        ruleChoiceCount: buttons().filter(b => /^Didn't follow:/.test((b.textContent || "").trim())).length,
      };
    });
    if (args.shots) {
      await mkdir(args.shots, { recursive: true });
      await page.evaluate(() => { const body = document.querySelector('[data-testid="goal-sheet-body"]'); if (body) body.scrollTop = 0; });
      await page.screenshot({ path: path.join(args.shots, `pass-sheet-${label}.png`), fullPage: true, animations: "disabled" });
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
