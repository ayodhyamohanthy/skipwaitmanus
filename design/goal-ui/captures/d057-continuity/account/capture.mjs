// D-057-referrer-continuity.ui local pixel/behavior proof: fictional fixtures only, every external request
// blocked, every /api call answered locally. The build under test had the two continuity switches temporarily
// true for this capture only (the committed switch values stay false; this is not activation).
// Reproduce: with REFERRER_CONTINUITY_ENABLED/REFERRER_EMPLOYMENT_CHANGE_ENABLED locally true, `pnpm build`
// then `node design/goal-ui/captures/d057-continuity/account/capture.mjs`.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { chromium } from "playwright";
import AxeBuilder from "@axe-core/playwright";

const directory = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(directory, "../../../../..");
const dist = path.resolve(process.argv[2] ?? path.join(root, "dist/public"));
const out = path.resolve(process.argv[3] ?? directory);
const indexHtml = await readFile(path.join(dist, "index.html"), "utf8");
const app = express();
app.use(express.static(dist, { index: false }));
app.get("*", (_request, response) => response.type("html").send(indexHtml));
const server = await new Promise(resolve => { const listening = app.listen(0, "127.0.0.1", () => resolve(listening)); });
const address = server.address();
assert.ok(address && typeof address === "object");
const origin = `http://127.0.0.1:${address.port}`;

const SEEKER = { id: 7, name: "Ada Byron", email: "ada@fixture.example", role: "user", openId: "fixture-only", loginMethod: "fixture", createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-04T00:00:00.000Z", lastSignedIn: "2026-12-04T00:00:00.000Z" };
const OPERATION_ID = "11111111-1111-4111-8111-111111111111";
const INTENT_ID = "22222222-2222-4222-8222-222222222222";
const RESET_TOKEN = "fictional-link-token-123456";
const OPERATION = { version: 1, operationId: OPERATION_ID, intentId: INTENT_ID, expiresAt: "2099-01-01T00:10:00.000Z" };
const STATE = (over = {}) => ({
  version: 1, personalLogin: "absent", employment: "verified", companyDomain: "acme-fixture.example",
  companyName: "Acme Fixture", companyInitials: "AF", employmentVersion: 3, canChangeEmployment: false,
  history: { acceptedCount: 5, referredCount: 2 }, ...over,
});
const LINKED = STATE({ personalLogin: "linked", canChangeEmployment: true });
const GAP = STATE({ personalLogin: "linked", employment: "gap", companyDomain: null, companyName: null, companyInitials: null, canChangeEmployment: true, history: { acceptedCount: 7, referredCount: 3 } });

async function mockRoutes(context, fixture) {
  await context.addInitScript(({ seedGoogle }) => {
    try {
      localStorage.setItem("skipwait:cookie-consent", "necessary");
      localStorage.setItem("sw:language-consent", "1");
      localStorage.setItem("sw:signup-language-sent:7", "1");
      if (seedGoogle) sessionStorage.setItem("skipwait:continuity-google:7", JSON.stringify(seedGoogle));
    } catch { /* before the origin document exists */ }
  }, { seedGoogle: fixture.seedGoogle ?? null });
  await context.route("**/*", async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.hostname !== "127.0.0.1") return route.abort("blockedbyclient");
    if (!url.pathname.startsWith("/api/")) return route.continue();
    const method = request.method();
    const json = (status, body) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (method !== "GET") fixture.requests.push(`${method} ${url.pathname}`);
    else fixture.requests.push(`GET ${url.pathname}`);
    if (url.pathname.startsWith("/api/trpc/")) {
      const names = url.pathname.slice("/api/trpc/".length).split(",");
      const body = names.map(name => ({ result: { data: { json: name === "auth.me" ? SEEKER : null } } }));
      return json(200, url.searchParams.get("batch") ? body : body[0]);
    }
    if (url.pathname === "/api/account/signup-language" && method === "POST") return route.fulfill({ status: 204, body: "" });
    if (url.pathname === "/api/chargebee/banded/offer") return json(200, { onSale: false });
    if (url.pathname === "/api/company-referrals/access") return json(200, fixture.access ?? { verifiedCompanyAccess: true, workEmailDomain: "acme-fixture.example", companyName: "Acme Fixture", companyInitials: "AF" });
    if (url.pathname === "/api/account/referrer-continuity" && method === "GET") return json(200, fixture.state ?? STATE());
    if (url.pathname === `/api/account/referrer-continuity/operations/${OPERATION_ID}` && method === "GET") return json(200, { ...OPERATION, state: fixture.operationState ?? "proven" });
    if (url.pathname === "/api/account/referrer-continuity/personal/password/start") return json(200, { response: { ...OPERATION, state: "pending" }, authorizationUrl: null });
    if (url.pathname === "/api/account/referrer-continuity/personal/password/confirm") return json(200, { ...OPERATION, state: "committed", result: { version: 1, kind: "personal_linked", state: LINKED } });
    if (url.pathname === "/api/account/referrer-continuity/cancel") return json(200, { ...OPERATION, state: "cancelled" });
    if (url.pathname === "/api/account/sessions") return json(200, { sessions: [], currentKnown: true });
    if (url.pathname === "/api/privacy/requests") return json(200, { requests: [] });
    if (url.pathname === "/api/privacy/export-requests/latest") return json(200, { export: null });
    if (url.pathname === "/api/account/preferences") return json(200, { preferences: { notifyNewAsk: true, timeZone: "UTC", dateFormat: "mdy", language: "en" } });
    if (url.pathname === "/api/referrer-preferences") return json(200, { preferences: { notifyNewAsk: true } });
    if (url.pathname === "/api/notifications") return json(200, { notifications: [], unreadCount: 0 });
    if (url.pathname === "/api/notifications/unread-count") return json(200, { count: 0 });
    if (url.pathname === "/api/skippie/access") return json(200, { available: false });
    if (url.pathname.startsWith("/api/credits/summary")) return json(200, { summary: { totalAvailable: 0 } });
    if (url.pathname === "/api/auth/passkey/availability") return json(200, { available: false });
    if (url.pathname === "/api/auth/passkey/list") return json(200, { passkeys: [] });
    if (url.pathname === "/api/company-demand") return json(200, { companies: [] });
    if (url.pathname === "/api/referrer/impact-summary") return json(200, { acceptedReferrals: 5, introductions: 2, activeConversations: 0, outcomesShared: 1, pendingRequests: 0, declinedRequests: 0, unreadMessages: 0, recentAccepted: [] });
    if (url.pathname === "/api/giving-card/me") return json(200, { settings: { enabled: false, showOnLink: false, showOnLinkedIn: false, showBesideName: false }, card: { counts: { referred: { total: 0, verified: 0, reported: 0 }, interviews: { total: 0, verified: 0, reported: 0 }, hired: { total: 0, verified: 0, reported: 0 } }, asOf: "2026-12-18" }, shareUrl: null });
    fixture.unmocked.push(`${method} ${url.pathname}`);
    return json(404, { error: "Fixture route not provided" });
  });
}

await mkdir(out, { recursive: true });
const report = {
  note: "Fictional local fixtures over the built production bundle; continuity switches temporarily true for capture only (committed values stay false); no account, provider or production write.",
  sourceCommit: execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim(),
  browser: "", captures: [], cases: [],
};
const browser = await chromium.launch({ headless: true });
report.browser = browser.version();
let current = null;
async function capture(page, name, { fullPage = true } = {}) {
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() => window.scrollTo(0, 0));
  const overflow = await page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - innerWidth);
  assert.ok(overflow <= 0, `${name}: horizontal overflow ${overflow}`);
  const bytes = await page.screenshot({ path: path.join(out, `${name}.png`), fullPage, animations: "disabled" });
  report.captures.push({ name: `${name}.png`, width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20), horizontalOverflow: overflow, sha256: createHash("sha256").update(bytes).digest("hex") });
}
async function axeMain(page, label) {
  const result = await new AxeBuilder({ page }).include("main").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22a", "wcag22aa"]).analyze();
  const serious = result.violations.filter(v => ["serious", "critical"].includes(v.impact ?? ""));
  assert.deepEqual(serious, [], `${label}: serious axe violations`);
  return serious.map(v => ({ id: v.id, impact: v.impact }));
}
async function openCase(label, width, height, fixture, run) {
  const state = { requests: [], unmocked: [], pageErrors: [] };
  current = state;
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, locale: "en-US", timezone: "UTC", reducedMotion: "reduce", serviceWorkers: "block" });
  try {
    await mockRoutes(context, { ...fixture, requests: state.requests, unmocked: state.unmocked });
    const page = await context.newPage();
    page.on("pageerror", error => state.pageErrors.push(error.message));
    page.on("console", message => { if (message.type() === "error" && !message.text().includes("VITE_WORKOS_CLIENT_ID is not set")) state.pageErrors.push(`console: ${message.text()}`); });
    await run(page, state, width, height);
    assert.deepEqual(state.unmocked, [], `${label}: unmocked fixture calls`);
    assert.deepEqual(state.pageErrors, [], `${label}: page errors`);
  } finally { await context.close(); }
}
const fit = async (page, label, width, height) => {
  const box = await page.getByTestId("goal-sheet").boundingBox();
  assert.ok(box, `${label}: sheet missing`);
  assert.ok(box.x >= -0.5 && box.y >= -0.5 && box.x + box.width <= width + 0.5 && box.y + box.height <= height + 0.5, `${label}: sheet outside viewport ${JSON.stringify(box)}`);
};
const onePrimary = async (page, label) => assert.equal(await page.locator("[data-g-primary]").count(), 1, `${label}: expected one black primary`);

try {
  // 1. Account settings, absent personal login: chosen next step, status and private record.
  for (const [label, width, height] of [["1280", 1280, 800], ["390", 390, 844], ["320", 320, 640]]) {
    await openCase(`account-absent-${label}`, width, height, { state: STATE() }, async page => {
      await page.goto(`${origin}/settings?section=account`, { waitUntil: "domcontentloaded" });
      await page.getByText("Keep your referral record").waitFor();
      await page.getByText("Personal login · Not added yet").waitFor();
      assert.equal(await page.getByText("Add a personal login").count() > 0, true);
      await onePrimary(page, `account-absent-${label}`);
      const seriousAxe = await axeMain(page, `account-absent-${label}`);
      await capture(page, `account-absent-${label}`);
      report.cases.push({ label: `account-absent-${label}`, seriousAxe, overflow: 0 });
    });
    await openCase(`personal-sheet-${label}`, width, height, { state: STATE() }, async page => {
      await page.goto(`${origin}/settings?section=account`, { waitUntil: "domcontentloaded" });
      await page.getByRole("button", { name: "Add a personal login" }).click();
      await page.getByRole("dialog", { name: "Add a personal login" }).waitFor();
      await fit(page, `personal-sheet-${label}`, width, height);
      assert.equal(await page.getByLabel("Personal email").isVisible(), true);
      await capture(page, `personal-sheet-${label}`, { fullPage: false });
      report.cases.push({ label: `personal-sheet-${label}` });
    });
  }

  // 2. Password email sent step (390 / 320).
  for (const [label, width, height] of [["390", 390, 844], ["320", 320, 640]]) {
    await openCase(`personal-sent-${label}`, width, height, { state: STATE() }, async page => {
      await page.goto(`${origin}/settings?section=account`, { waitUntil: "domcontentloaded" });
      await page.getByRole("button", { name: "Add a personal login" }).click();
      await page.getByLabel("Personal email").fill("ada.fixture@example.org");
      await page.getByRole("button", { name: "Email me a link" }).click();
      await page.getByRole("dialog", { name: "Check your personal email" }).waitFor();
      await fit(page, `personal-sent-${label}`, width, height);
      assert.equal(await page.getByText("ada.fixture@example.org").count(), 1);
      await capture(page, `personal-sent-${label}`, { fullPage: false });
      report.cases.push({ label: `personal-sent-${label}` });
    });
  }

  // 3. Linked account with employment switch on: only the employment action is primary, sheet explains consequences.
  for (const [label, width, height] of [["1280", 1280, 800], ["390", 390, 844]]) {
    await openCase(`account-linked-employer-${label}`, width, height, { state: LINKED }, async page => {
      await page.goto(`${origin}/settings?section=account`, { waitUntil: "domcontentloaded" });
      await page.getByRole("button", { name: "Update your work email" }).waitFor();
      await page.getByText("Personal login · Added").waitFor();
      await onePrimary(page, `account-linked-employer-${label}`);
      await capture(page, `account-linked-employer-${label}`);
      report.cases.push({ label: `account-linked-employer-${label}` });
    });
  }
  for (const [label, width, height] of [["390", 390, 844], ["320", 320, 640]]) {
    await openCase(`employment-sheet-${label}`, width, height, { state: LINKED }, async page => {
      await page.goto(`${origin}/settings?section=account`, { waitUntil: "domcontentloaded" });
      await page.getByRole("button", { name: "Update your work email" }).click();
      await page.getByRole("dialog", { name: "Your work details" }).waitFor();
      await fit(page, `employment-sheet-${label}`, width, height);
      await page.getByText(/old company's requests ends/).waitFor();
      await capture(page, `employment-sheet-${label}`, { fullPage: false });
      report.cases.push({ label: `employment-sheet-${label}` });
    });
  }

  // 4. Google return: settings selects Account, fragment stripped before network, confirm step opens.
  for (const [label, width, height] of [["1280", 1280, 800], ["390", 390, 844], ["320", 320, 640]]) {
    await openCase(`google-return-${label}`, width, height, { state: STATE(), seedGoogle: { operationId: OPERATION_ID, intentId: INTENT_ID, expiresAt: "2099-01-01T00:00:00.000Z" }, operationState: "proven" }, async page => {
      await page.goto(`${origin}/settings#purpose=continuity-link&result=proven`, { waitUntil: "domcontentloaded" });
      await page.getByRole("dialog", { name: "Add this personal login?" }).waitFor();
      assert.equal(new URL(page.url()).hash, "");
      assert.equal((await page.content()).includes("purpose=continuity-link"), false);
      await fit(page, `google-return-${label}`, width, height);
      assert.equal(await page.getByRole("button", { name: "Add personal login" }).isVisible(), true);
      await capture(page, `google-return-${label}`, { fullPage: false });
      report.cases.push({ label: `google-return-${label}` });
    });
  }

  // 5. Password linking page: fragment cleared, form shown; explicit submit completes through the continuity route.
  for (const [label, width, height] of [["1280", 1280, 800], ["390", 390, 844], ["320", 320, 640]]) {
    await openCase(`password-link-${label}`, width, height, { state: STATE() }, async (page, state) => {
      await page.goto(`${origin}/reset-password#purpose=continuity-link&intent=${INTENT_ID}&token=${RESET_TOKEN}`, { waitUntil: "domcontentloaded" });
      await page.getByRole("button", { name: "Add personal login" }).waitFor();
      assert.equal(new URL(page.url()).hash, "");
      assert.equal((await page.content()).includes(RESET_TOKEN), false);
      assert.ok(!state.requests.some(line => line.includes("/api/auth/password")), `ordinary password route called: ${state.requests}`);
      const seriousAxe = await axeMain(page, `password-link-${label}`);
      await capture(page, `password-link-${label}`);
      report.cases.push({ label: `password-link-${label}`, seriousAxe });
    });
  }
  await openCase("password-link-done-390", 390, 844, { state: STATE() }, async (page, state) => {
    await page.goto(`${origin}/reset-password#purpose=continuity-link&intent=${INTENT_ID}&token=${RESET_TOKEN}`, { waitUntil: "domcontentloaded" });
    await page.getByLabel("New password", { exact: true }).fill("FixturePass9!");
    await page.getByLabel("Confirm password", { exact: true }).fill("FixturePass9!");
    await page.getByRole("button", { name: "Add personal login" }).click();
    await page.getByText("Personal login added").waitFor();
    assert.ok(state.requests.some(line => line === "POST /api/account/referrer-continuity/personal/password/confirm"));
    assert.ok(!state.requests.some(line => line.includes("/api/auth/password")), "ordinary password finalizer must not be called");
    await capture(page, "password-link-done-390");
    report.cases.push({ label: "password-link-done-390" });
  });

  // 6. Impact during a gap: private record visible, active actions gated.
  for (const [label, width, height] of [["1280", 1280, 800], ["390", 390, 844]]) {
    await openCase(`impact-gap-${label}`, width, height, { state: GAP, access: { verifiedCompanyAccess: false, workEmailDomain: null, companyName: null, companyInitials: null } }, async page => {
      await page.goto(`${origin}/referrer/impact`, { waitUntil: "domcontentloaded" });
      await page.getByText("Your private record").waitFor();
      await page.getByText("7").waitFor();
      await page.getByText("3").waitFor();
      assert.equal(await page.getByText(/between companies/).count() > 0, true);
      assert.equal(await page.getByText(/Open my inbox/).count(), 0);
      assert.equal(await page.getByText(/private impact at a glance/).count(), 0);
      await onePrimary(page, `impact-gap-${label}`);
      const seriousAxe = await axeMain(page, `impact-gap-${label}`);
      await capture(page, `impact-gap-${label}`);
      report.cases.push({ label: `impact-gap-${label}`, seriousAxe });
    });
  }
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
}
await writeFile(path.join(out, "local-proof.json"), `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify({ cases: report.cases.length, captures: report.captures.length }));
