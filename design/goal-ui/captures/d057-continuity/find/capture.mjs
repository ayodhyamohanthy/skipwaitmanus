// D-057-referrer-continuity.find local pixel/behavior proof: fictional fixtures only, every external
// request blocked, every /api call answered locally. The build under test had REFERRER_CONTINUITY_ENABLED
// temporarily true for this capture only (the committed value stays false; this is not activation).
// Reproduce: with REFERRER_CONTINUITY_ENABLED locally true, `pnpm build` then
// `node design/goal-ui/captures/d057-continuity/find/capture.mjs`.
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
const STATE = (over = {}) => ({
  version: 1, personalLogin: "absent", employment: "verified", companyDomain: "acme-fixture.example",
  companyName: "Acme Fixture", companyInitials: "AF", employmentVersion: 3, canChangeEmployment: false,
  history: { acceptedCount: 5, referredCount: 2 }, ...over,
});
const LINKED = STATE({ personalLogin: "linked", canChangeEmployment: true });
const COMPANIES = { companies: [{ slug: "acme-fixture", name: "Acme Fixture", initials: "AF", industry: "Software", location: "Remote", functions: ["Engineering"], blurb: "Fictional fixture company.", domains: ["acme-fixture.example"], openToReferrals: true }], openCount: 1 };
const JOBS = { jobs: [
  { id: 11, title: "Senior Product Designer", company: "Acme Fixture", location: "Remote", seniority: "Senior", workMode: "Remote", targetRoleUrl: "https://careers.acme-fixture.example/jobs/11" },
  { id: 12, title: "Backend Engineer", company: "Acme Fixture", location: "Bengaluru", seniority: "Mid", workMode: "Hybrid", targetRoleUrl: null },
] };
const opening = id => ({ id, companyDomain: "acme-fixture.example", kind: "hiring_now", roleTitle: "Product Designer", targetRoleUrl: `https://careers.acme-fixture.example/jobs/${id}`, location: "Remote", walkInAt: null, walkInEndsAt: null, createdAt: "2026-12-15T00:00:00.000Z", poster: { kind: "anonymous" } });
const WALL = { opportunities: [opening(1), opening(2)] };
const PARTNERS = { modules: [] };
const EMPTY_FACETS = { locations: {}, companies: [], workModes: {}, levels: {}, functions: {}, posted: {}, employmentTypes: {}, postedSalary: {}, referrer: {}, industries: {} };
const WELCOME_KEY = "skipwait_signed_in_welcome_v1";

async function mockRoutes(context, fixture) {
  await context.addInitScript(({ welcomeKey, offline }) => {
    try {
      localStorage.setItem("skipwait:cookie-consent", "essential");
      localStorage.setItem("sw:language-consent", "1");
      localStorage.setItem("sw:signup-language-sent:7", "1");
      sessionStorage.setItem(welcomeKey, "7");
      if (offline) Object.defineProperty(navigator, "onLine", { configurable: true, get: () => false });
    } catch { /* before the origin document exists */ }
  }, { welcomeKey: WELCOME_KEY, offline: Boolean(fixture.offline) });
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
    if (url.pathname === "/api/company-referrals/access") return json(200, fixture.access ?? { verifiedCompanyAccess: true, workEmailDomain: "acme-fixture.example", companyName: "Acme Fixture", companyInitials: "AF" });
    if (url.pathname === "/api/account/referrer-continuity" && method === "GET") {
      if (fixture.continuityError) return json(503, { version: 1, code: "provider_unavailable", retryAfterSeconds: null });
      return json(200, fixture.state ?? STATE());
    }
    if (url.pathname === "/api/companies") return json(200, COMPANIES);
    if (url.pathname === "/api/chargebee/banded/offer") return json(200, { onSale: false });
    if (url.pathname === "/api/best-bets") return json(200, { profilePrompt: false, bets: [] });
    if (url.pathname.startsWith("/api/credits/summary")) return json(200, { summary: { totalAvailable: 0 } });
    if (url.pathname === "/api/profile/setup") return json(200, { resume: null });
    if (url.pathname === "/api/locations/default") return json(200, { place: null });
    if (url.pathname === "/api/company-demand") return json(200, { companies: [] });
    if (url.pathname === "/api/skippie/access") return json(200, { available: false });
    if (url.pathname === "/api/auth/passkey/availability") return json(200, { available: false });
    if (url.pathname === "/api/auth/passkey/list") return json(200, { passkeys: [] });
    if (url.pathname === "/api/notifications") return json(200, { notifications: [], unreadCount: 0 });
    if (url.pathname === "/api/notifications/unread-count") return json(200, { count: 0 });
    if (url.pathname === "/api/account/preferences") return json(200, { preferences: { notifyNewAsk: true, timeZone: "UTC", dateFormat: "mdy", language: "en" } });
    if (url.pathname === "/api/referrer-preferences") return json(200, { preferences: { notifyNewAsk: true } });
    if (url.pathname === "/api/jobs") return json(200, JOBS);
    if (url.pathname === "/api/jobs/results") return json(200, { jobs: [], total: 0, facets: EMPTY_FACETS, nextOffset: null });
    if (url.pathname === "/api/saved-roles") return json(200, { jobs: [] });
    if (url.pathname === "/api/opportunities") return json(200, WALL);
    if (url.pathname === "/api/partners") return json(200, PARTNERS);
    if (url.pathname === "/api/drives") return json(200, { drives: [] });
    if (url.pathname === "/api/wall/job-markers") return json(200, { markers: [] });
    if (url.pathname === "/api/seeker-job-alerts") return json(200, { alerts: [] });
    if (url.pathname.startsWith("/api/companies/")) return json(404, { error: "This door doesn't lead anywhere" });
    fixture.unmocked.push(`${method} ${url.pathname}`);
    return json(404, { error: "Fixture route not provided" });
  });
}

await mkdir(out, { recursive: true });
const report = {
  note: "Fictional local fixtures over the built production bundle; REFERRER_CONTINUITY_ENABLED temporarily true for capture only (committed value stays false); no account, provider or production write.",
  sourceCommit: execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim(),
  browser: "", captures: [], cases: [],
};
const browser = await chromium.launch({ headless: true });
report.browser = browser.version();
async function capture(page, name, { fullPage = true } = {}) {
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() => window.scrollTo(0, 0));
  const overflow = await page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - innerWidth);
  assert.ok(overflow <= 0, `${name}: horizontal overflow ${overflow}`);
  const bytes = await page.screenshot({ path: path.join(out, `${name}.png`), fullPage, animations: "disabled" });
  report.captures.push({ name: `${name}.png`, width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20), horizontalOverflow: overflow, sha256: createHash("sha256").update(bytes).digest("hex") });
}
// BestBets' empty-state "Update your profile" link has a pre-existing 16px target-size finding
// (BestBets.tsx:62, outside this row's owns and unchanged here); the nudge region gets its own full pass.
async function axeMain(page, label) {
  const nudgeResult = await new AxeBuilder({ page }).include('[data-testid="referrer-find-nudge"]').withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22a", "wcag22aa"]).analyze();
  const nudgeSerious = nudgeResult.violations.filter(v => ["serious", "critical"].includes(v.impact ?? ""));
  assert.deepEqual(nudgeSerious, [], `${label}: serious axe violations in the nudge: ${JSON.stringify(nudgeSerious.map(v => v.id))}`);
  const result = await new AxeBuilder({ page }).include("main").exclude('[data-testid="best-bets"]').withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22a", "wcag22aa"]).analyze();
  const serious = result.violations.filter(v => ["serious", "critical"].includes(v.impact ?? ""));
  assert.deepEqual(serious, [], `${label}: serious axe violations: ${JSON.stringify(serious.map(v => v.id))}`);
  return serious.map(v => ({ id: v.id, impact: v.impact }));
}
async function openCase(label, width, height, fixture, run) {
  const state = { requests: [], unmocked: [], pageErrors: [] };
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, locale: "en-US", timezone: "UTC", reducedMotion: "reduce", serviceWorkers: "block", hasTouch: width <= 390 });
  try {
    await mockRoutes(context, { ...fixture, requests: state.requests, unmocked: state.unmocked });
    const page = await context.newPage();
    page.on("pageerror", error => state.pageErrors.push(error.message));
    const allowedConsole = fixture.allowConsole ?? [];
    page.on("console", message => { if (message.type() === "error" && !message.text().includes("VITE_WORKOS_CLIENT_ID is not set") && !allowedConsole.some(pattern => pattern.test(message.text()))) state.pageErrors.push(`console: ${message.text()}`); });
    await run(page, state, width, height);
    assert.deepEqual(state.unmocked, [], `${label}: unmocked fixture calls`);
    assert.deepEqual(state.pageErrors, [], `${label}: page errors`);
  } finally { await context.close(); }
}

const nudge = page => page.getByTestId("referrer-find-nudge");
const nudgeVisible = async (page, label) => {
  await nudge(page).waitFor();
  const text = await nudge(page).innerText();
  assert.match(text, /job search/i, `${label}: benefit copy`);
  assert.match(text, /referral record/i, `${label}: record copy`);
  assert.equal(await nudge(page).locator("[data-g-primary]").count(), 1, `${label}: nudge has one black primary`);
  assert.equal(await nudge(page).count(), 1, `${label}: exactly one nudge`);
  return text;
};
const sheetFits = async (page, width, height) => {
  const box = await page.getByTestId("goal-sheet").boundingBox();
  assert.ok(box, "sheet missing");
  assert.ok(box.x >= -0.5 && box.y >= -0.5 && box.x + box.width <= width + 0.5 && box.y + box.height <= height + 0.5, `sheet outside viewport ${JSON.stringify(box)}`);
};

const VIEWPORTS = [["1280", 1280, 800], ["390", 390, 844], ["320", 320, 568]];

try {
  for (const [label, width, height] of VIEWPORTS) {
    // 1. Nudge on /explore, one primary inside the nudge, no overflow, no serious axe findings.
    await openCase(`explore-nudge-${label}`, width, height, { state: STATE() }, async page => {
      await page.goto(`${origin}/explore?q=engineer`, { waitUntil: "domcontentloaded" });
      await nudgeVisible(page, `explore-nudge-${label}`);
      const seriousAxe = await axeMain(page, `explore-nudge-${label}`);
      await capture(page, `explore-nudge-${label}`);
      report.cases.push({ label: `explore-nudge-${label}`, seriousAxe, overflow: 0 });
    });

    // 2. The real personal-login sheet, deep link kept, Escape restores focus.
    await openCase(`explore-sheet-${label}`, width, height, { state: STATE() }, async page => {
      await page.goto(`${origin}/explore?q=engineer`, { waitUntil: "domcontentloaded" });
      await nudgeVisible(page, `explore-sheet-${label}`);
      const add = nudge(page).getByRole("button", { name: "Add a personal login" });
      if (label === "320") { await add.focus(); await page.keyboard.press("Enter"); } else await add.click();
      const dialog = page.getByRole("dialog", { name: "Add a personal login" });
      await dialog.waitFor();
      assert.equal(await page.getByLabel("Personal email").isVisible(), true);
      await sheetFits(page, width, height);
      assert.equal(new URL(page.url()).search, "?q=engineer", `explore-sheet-${label}: deep link kept`);
      await capture(page, `explore-sheet-${label}`, { fullPage: false });
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "detached" });
      assert.equal(new URL(page.url()).search, "?q=engineer", `explore-sheet-${label}: deep link kept after close`);
      assert.equal(await add.evaluate(element => element === document.activeElement), true, `explore-sheet-${label}: focus restored`);
      report.cases.push({ label: `explore-sheet-${label}`, focusRestored: true, deepLink: new URL(page.url()).search });
    });

    // 3. Not now dismisses for this authenticated session/user.
    await openCase(`explore-dismissed-${label}`, width, height, { state: STATE() }, async page => {
      await page.goto(`${origin}/explore`, { waitUntil: "domcontentloaded" });
      await nudgeVisible(page, `explore-dismissed-${label}`);
      await nudge(page).getByRole("button", { name: "Not now" }).click();
      await nudge(page).waitFor({ state: "detached" });
      assert.equal(await page.evaluate(() => sessionStorage.getItem("skipwait:find-nudge-dismissed:7")), "1");
      await capture(page, `explore-dismissed-${label}`);
      report.cases.push({ label: `explore-dismissed-${label}`, dismissed: true });
    });

    // 4. Failed read: nonblocking retryable check failure, never claims absence.
    await openCase(`explore-error-${label}`, width, height, { state: STATE(), continuityError: true, allowConsole: [/503 \(Service Unavailable\)/, /\[API Query Error\] ContinuityApiError/] }, async page => {
      await page.goto(`${origin}/explore`, { waitUntil: "domcontentloaded" });
      const error = page.getByTestId("referrer-find-nudge-error");
      await error.waitFor();
      assert.match(await error.innerText(), /couldn't check/i);
      assert.match(await error.innerText(), /Search still works/i);
      assert.equal(await page.getByRole("button", { name: "Add a personal login" }).count(), 0);
      assert.equal(await page.locator('[data-skipwait-screen="explore"]').count() > 0 || await page.locator("main").count() > 0, true);
      await capture(page, `explore-error-${label}`);
      report.cases.push({ label: `explore-error-${label}`, retryable: true });
    });

    // 5. Offline: quiet notice, no linking action, page still usable.
    await openCase(`explore-offline-${label}`, width, height, { state: STATE(), offline: true }, async page => {
      await page.goto(`${origin}/explore`, { waitUntil: "domcontentloaded" });
      const offline = page.getByTestId("referrer-find-nudge-offline");
      await offline.waitFor();
      assert.match(await offline.innerText(), /offline/i);
      assert.equal(await offline.locator("button").count(), 0);
      assert.equal(await page.getByRole("button", { name: "Add a personal login" }).count(), 0);
      await capture(page, `explore-offline-${label}`);
      report.cases.push({ label: `explore-offline-${label}`, linkingAction: false });
    });

    // 6. Discovery doors: /jobs and /wall mount the nudge once (phone /jobs keeps one across the app shell).
    await openCase(`jobs-nudge-${label}`, width, height, { state: STATE() }, async page => {
      await page.goto(`${origin}/jobs`, { waitUntil: "domcontentloaded" });
      await nudgeVisible(page, `jobs-nudge-${label}`);
      const seriousAxe = await axeMain(page, `jobs-nudge-${label}`);
      await capture(page, `jobs-nudge-${label}`);
      report.cases.push({ label: `jobs-nudge-${label}`, seriousAxe, overflow: 0 });
    });
    await openCase(`wall-nudge-${label}`, width, height, { state: STATE() }, async page => {
      await page.goto(`${origin}/wall`, { waitUntil: "domcontentloaded" });
      await nudgeVisible(page, `wall-nudge-${label}`);
      await capture(page, `wall-nudge-${label}`);
      report.cases.push({ label: `wall-nudge-${label}`, overflow: 0 });
    });
  }

  // 7. A linked personal login never sees the nudge.
  await openCase("explore-linked-1280", 1280, 800, { state: LINKED }, async page => {
    await page.goto(`${origin}/explore`, { waitUntil: "domcontentloaded" });
    await page.locator("main").waitFor();
    await page.waitForTimeout(400);
    assert.equal(await page.getByTestId("referrer-find-nudge").count(), 0);
    assert.equal(await page.getByTestId("referrer-find-nudge-error").count(), 0);
    await capture(page, "explore-linked-1280");
    report.cases.push({ label: "explore-linked-1280", nudge: 0 });
  });

  // 8. Ordinary seeker (no referrer history/employment) never sees the nudge.
  await openCase("explore-seeker-1280", 1280, 800, { state: { ...STATE(), employment: "unverified", companyDomain: null, companyName: null, companyInitials: null, history: { acceptedCount: 0, referredCount: 0 } } }, async page => {
    await page.goto(`${origin}/explore`, { waitUntil: "domcontentloaded" });
    await page.locator("main").waitFor();
    await page.waitForTimeout(400);
    assert.equal(await page.getByTestId("referrer-find-nudge").count(), 0);
    await capture(page, "explore-seeker-1280");
    report.cases.push({ label: "explore-seeker-1280", nudge: 0 });
  });
} finally {
  await browser.close();
  server.close();
}

report.localProof = true;
await writeFile(path.join(out, "local-proof.json"), `${JSON.stringify(report, null, 2)}\n`);
console.log(`captured ${report.captures.length} images, ${report.cases.length} cases with ${report.browser}`);
