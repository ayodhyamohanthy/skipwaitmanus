// #3114: pnpm build && node design/goal-ui/captures/a11y-post-opportunity/capture.mjs before|after
// Run before on the original build, then after on the repaired build. No live sign-in or publishing.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import express from "express";
import { rateLimit } from "express-rate-limit";
import { chromium, expect } from "playwright/test";
import { WCAG_TAGS, primaryNameProblems, settleAnimations, summarizeScan } from "../../../../scripts/liveQaA11y.mjs";
import { apiFixture } from "../mobile-device-native-release/fixtures.mjs";

const phase = process.argv[2];
assert(process.argv.length === 3 && ["before", "after"].includes(phase), "Specify before or after");
const before = phase === "before";
const route = "/post-opportunity";
const heading = "Share one useful signal.";
const mismatch = "label-content-name-mismatch";
const viewports = [{ width: 1280, height: 900 }, { width: 390, height: 844 }];
const kinds = [
  { name: "Hiring now", subline: "A role open to referrals.", total: 2 },
  { name: "Walk-in", subline: "A public event.", total: 3 },
];
const dist = resolve(import.meta.dirname, "../../../../dist/public");
const output = name => resolve(import.meta.dirname, name);
const sha256 = data => createHash("sha256").update(data).digest("hex");
const evidence = before ? { route, fixture: "local verified referrer", tags: WCAG_TAGS }
  : JSON.parse(await readFile(output("evidence.json"), "utf8"));
if (!before) {
  assert.equal(evidence.route, route);
  assert.deepEqual(evidence.before.map(row => row.width), viewports.map(view => view.width));
  for (const row of evidence.before) {
    assert.equal(row.h1Count, 0);
    assert.deepEqual(row.axe.violations.map(v => v.rule), [mismatch]);
    assert.equal(sha256(await readFile(output(`before-${row.width}.png`))), row.sha256);
  }
}

const { signedIn, routes } = apiFixture("referrer");
const reads = new Map([
  ["/api/trpc/auth.me", [{ result: { data: { json: signedIn } } }]],
  ["/api/company-referrals/access", routes.get("/api/company-referrals/access").body],
  ["/api/account/preferences", { preferences: { language: "en", timeZone: "UTC", dateFormat: "mdy" } }],
  ["/api/opportunities/last-rules", { rules: [] }],
  ["/api/notifications/unread-count", { count: 0 }],
  ["/api/notifications", { notifications: [], unreadCount: 0 }],
]);

async function inspect(browser, origin, viewport) {
  const { width, height } = viewport;
  // A returning fixture has already reported its device language. Refuse every non-GET.
  const localStorage = [{ name: `sw:signup-language-sent:${signedIn.id}`, value: "1" }];
  const context = await browser.newContext({ viewport, serviceWorkers: "block", locale: "en-US",
    storageState: { cookies: [], origins: [{ origin, localStorage }] } });
  const errors = [];
  const seen = new Set();
  await context.route("**/*", requestRoute => {
    const request = requestRoute.request();
    const url = new URL(request.url());
    if (url.origin !== origin || request.method() !== "GET") {
      errors.push(`refused ${request.method()} ${url.pathname}`);
      return requestRoute.abort();
    }
    if (!url.pathname.startsWith("/api/")) return requestRoute.continue();
    if (!reads.has(url.pathname)) return requestRoute.fulfill({ status: 404 });
    seen.add(url.pathname);
    return requestRoute.fulfill({ json: reads.get(url.pathname) });
  });
  const page = await context.newPage();
  const consoleErrors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (message.type() === "error") consoleErrors.push(message.text()); });
  page.on("requestfailed", request => errors.push(`failed ${new URL(request.url()).pathname}`));
  page.on("response", response => {
    if (response.status() >= 400) errors.push(`${response.status()} ${new URL(response.url()).pathname}`);
  });
  const start = performance.now();
  const elapsed = () => Math.round(performance.now() - start);
  const status = (await page.goto(origin + route, { waitUntil: "domcontentloaded" }))?.status();
  assert.equal(status, 200);
  const form = page.locator('[data-skipwait-screen="post-opportunity"] form');
  const goal = form.getByRole("heading", { name: heading, exact: true, level: before ? 2 : 1 });
  await expect(goal).toBeVisible();
  const goalVisibleMs = elapsed();
  const goalTag = await goal.evaluate(element => element.localName);
  assert.equal(goalTag, before ? "h2" : "h1");
  const field = form.getByRole("textbox", { name: "Role or job title", exact: true });
  await expect(field).toBeVisible();
  await expect(field).toHaveValue("");
  const group = form.getByRole("group", { name: "Opportunity kind", exact: true });
  await expect(group.getByRole("button")).toHaveCount(2);
  assert(await page.evaluate(async () => {
    await document.fonts.ready;
    return [...document.fonts].some(font => font.family.includes("Instrument Sans") && font.status === "loaded");
  }), "Brand font did not load");
  assert(await settleAnimations(page.locator("body")), "Page did not settle");
  const readyMs = elapsed();
  assert.equal(page.url(), origin + route);
  assert(seen.has("/api/trpc/auth.me") && seen.has("/api/company-referrals/access"));
  const h1 = await page.locator("h1").allInnerTexts();
  assert.deepEqual(h1, before ? [] : [heading]);
  const button = kind => group.getByRole("button", { name: kind.name, exact: true });
  const buttons = [];
  for (const kind of kinds) {
    const control = button(kind);
    await expect(control).toBeVisible();
    await expect(control).toContainText(kind.name, { useInnerText: true });
    await expect(control).toHaveAttribute("type", "button");
    const subline = form.getByText(kind.subline, { exact: true });
    await expect(subline).toBeVisible();
    const ariaLabel = await control.getAttribute("aria-label");
    const labelledBy = await control.getAttribute("aria-labelledby");
    const describedBy = await control.getAttribute("aria-describedby");
    await expect(control).toHaveAccessibleName(kind.name);
    if (before) {
      assert.equal(ariaLabel, kind.name);
      assert.equal(describedBy, null);
    } else {
      assert.equal(ariaLabel, null);
      assert.equal(labelledBy, null);
      assert(describedBy, `Missing description for ${kind.name}`);
      await expect(subline).toHaveAttribute("id", describedBy);
      await expect(control).toHaveAccessibleDescription(kind.subline);
    }
    buttons.push({ name: kind.name, subline: await subline.innerText(), ariaLabel, labelledBy,
      describedBy, pressed: await control.getAttribute("aria-pressed") });
  }
  const checkSelection = async selected => {
    const step = form.getByText(`STEP 1 OF ${selected.total} · VERIFIED COMPANY OPPORTUNITY`, { exact: true });
    await expect(step).toBeVisible();
    for (const kind of kinds) await expect(button(kind)).toHaveAttribute("aria-pressed", String(kind === selected));
    return { step: await step.innerText(), pressed: selected.name };
  };
  const initial = await checkSelection(kinds[0]);
  const overflowPx = await page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - innerWidth);
  assert.equal(overflowPx, 0);
  const png = await page.screenshot({ fullPage: true });
  assert.equal(png.readUInt32BE(16), width);
  assert(png.readUInt32BE(20) >= height);

  const scanStart = elapsed();
  const report = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  const axeMs = elapsed() - scanStart;
  const { violations } = summarizeScan({ route, width, violations: report.violations });
  if (before) {
    assert.deepEqual(violations.map(v => [v.rule, v.impact]), [[mismatch, "serious"]]);
    const { nodes } = report.violations[0];
    assert.equal(nodes.length, 2);
    const targets = page.locator(nodes.map(node => node.target.join(" ")).join(","));
    await expect(targets).toHaveCount(2);
    for (const kind of kinds) await expect(button(kind).and(targets)).toHaveCount(1);
  } else {
    // axe 4.14.1 only targets ARIA name overrides here; native names are checked directly above.
    assert.deepEqual(report.violations, []);
  }
  const incompleteTargets = [];
  if (!before) for (const rule of report.incomplete) for (const node of rule.nodes) {
    assert(node.target.length === 1 && typeof node.target[0] === "string", "Expected one document selector");
    const target = page.locator(node.target[0]);
    assert.equal(await target.count(), 1, "Incomplete selector must resolve uniquely");
    for (const kind of kinds) assert.equal(await target.and(button(kind)).count(), 0, `${width}: ${rule.id} incomplete on ${kind.name}`);
    const [safe] = summarizeScan({ route, width, violations: [{ ...rule, nodes: [node] }] }).violations;
    const [label] = await target.and(page.getByRole("button", { name: "Dismiss welcome", exact: true })).allInnerTexts();
    incompleteTargets.push({ rule: rule.id, selector: safe.selectors[0], ...(label === "×" ? { role: "button", name: "Dismiss welcome", label } : {}) });
  }
  assert.deepEqual(await primaryNameProblems(page), []);
  const axe = { version: report.testEngine.version, passes: report.passes.length,
    incomplete: report.incomplete.map(v => v.id), incompleteTargets, violations };
  const keyboard = [];
  await expect(field).toBeFocused();
  for (const [kind, key] of [[kinds[1], "Enter"], [kinds[0], "Space"]]) {
    await page.keyboard.press("Shift+Tab");
    await expect(button(kind)).toBeFocused();
    await page.keyboard.press(key);
    keyboard.push({ keys: `Shift+Tab, ${key}`, ...await checkSelection(kind) });
  }
  assert.equal(page.url(), origin + route);
  assert.deepEqual(errors, []);
  // AuthProvider logs this once on a keyless build. Keep it in the evidence, reject anything else.
  const localAuth = "[auth] VITE_WORKOS_CLIENT_ID is not set; falling back to server-session-only auth";
  if (consoleErrors.length) assert.deepEqual(consoleErrors, [localAuth]);
  const file = `${phase}-${width}.png`;
  await writeFile(output(file), png);
  await context.close();
  return { width, height, status, file, sha256: sha256(png), goalTag, h1Count: h1.length, h1, buttons, initial,
    keyboard, axe, overflowPx, errors, consoleErrors, timing: { goalVisibleMs, readyMs, axeMs, totalMs: elapsed() } };
}

const app = express();
// Local proof server only: a bounded request rate keeps the capture harness safe and CodeQL-clean.
app.use(rateLimit({ windowMs: 60_000, limit: 240, standardHeaders: false, legacyHeaders: false }));
app.use(express.static(dist));
app.get(route, (_request, response) => response.sendFile(resolve(dist, "index.html")));
const server = app.listen(0, "127.0.0.1");
let browser;
try {
  await once(server, "listening");
  const origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch();
  evidence[phase] = [];
  for (const viewport of viewports) {
    const row = await inspect(browser, origin, viewport);
    evidence[phase].push(row);
    console.log(phase, JSON.stringify(row));
  }
  await writeFile(output("evidence.json"), JSON.stringify(evidence, null, 2) + "\n");
} finally {
  await browser?.close();
  server.close();
}
