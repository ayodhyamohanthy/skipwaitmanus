// D-057-referrer-continuity.release switch-on browser proof: the real built server, the real
// local e2e MySQL and a seeded work-email-code session (fictional rows only). The branch under
// test carries REFERRER_CONTINUITY_ENABLED = true; this is build-ahead evidence, not activation.
// Reproduce: with MySQL prepared (scripts/e2e-server.mjs prepare), `pnpm build`, start the server
// (node scripts/e2e-server.mjs start or NODE_ENV=test node dist/index.js), then
// `node design/goal-ui/captures/d057-continuity/release/capture.mjs`.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mysql from "mysql2/promise";
import { chromium } from "playwright";
import AxeBuilder from "@axe-core/playwright";

const directory = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(directory, "../../../../..");
const out = path.resolve(process.argv[2] ?? directory);
const base = (process.env.RELEASE_CAPTURE_BASE_URL ?? "http://127.0.0.1:3100").replace(/\/$/, "");
const databaseUrl = process.env.E2E_DATABASE_URL ?? "mysql://root:e2e@127.0.0.1:3306/skipwait";
const jwtSecret = process.env.E2E_JWT_SECRET ?? "e2e-only-session-secret-not-used-anywhere-else";
const seedEnv = { ...process.env, DATABASE_URL: databaseUrl, JWT_SECRET: jwtSecret, VITE_APP_ID: "skipwait" };

const health = await fetch(`${base}/api/health`).catch(() => null);
assert.ok(health?.ok, `server is not ready at ${base}/api/health`);
const seed = JSON.parse(execFileSync("pnpm", ["exec", "tsx", path.join(directory, "seed-session.ts")], { cwd: root, env: seedEnv, encoding: "utf8" }).trim().split("\n").pop());

await mkdir(out, { recursive: true });
const report = {
  note: "Real built server + local e2e MySQL + seeded work-email-code session (fictional rows only); REFERRER_CONTINUITY_ENABLED=true on the branch under test. Build-ahead evidence, not activation; no provider, account or production write.",
  sourceCommit: execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim(),
  base, browser: "", captures: [], cases: [], requests: [],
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
async function axeMain(page, label) {
  const result = await new AxeBuilder({ page }).include("main").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22a", "wcag22aa"]).analyze();
  const serious = result.violations.filter(v => ["serious", "critical"].includes(v.impact ?? ""));
  assert.deepEqual(serious, [], `${label}: serious axe violations`);
  return serious.map(v => ({ id: v.id, impact: v.impact }));
}
async function openCase(label, width, height, run) {
  const state = { requests: [], pageErrors: [], failed: [] };
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, locale: "en-US", timezone: "UTC", reducedMotion: "reduce", serviceWorkers: "block" });
  try {
    await context.addCookies([{ name: "app_session_id", value: seed.cookie, url: base }]);
    await context.addInitScript(({ userId }) => {
      try {
        localStorage.setItem("skipwait:cookie-consent", "essential");
        localStorage.setItem("sw:language-consent", "1");
        localStorage.setItem(`sw:signup-language-sent:${userId}`, "1");
        sessionStorage.setItem("skipwait_signed_in_welcome_v1", userId);
      } catch { /* before the origin document exists */ }
    }, { userId: String(seed.userId) });
    const page = await context.newPage();
    page.on("pageerror", error => state.pageErrors.push(error.message));
    page.on("console", message => {
      // The local Express server sends the stricter API CSP (no inline hashes); production Pages
      // middleware allows the built shell's inline scripts/styles and data fonts. Filter only that
      // local-server artifact, never an app error.
      // Local-server artifacts only: the stricter API CSP (production Pages allows the built shell's
      // inline scripts/styles) and the WorkOS session-management 503 on /api/account/sessions (no
      // WorkOS keys locally; unrelated to D-057 continuity).
      const localArtifact = message.text().includes("VITE_WORKOS_CLIENT_ID is not set")
        || message.text().includes("Content Security Policy directive")
        || message.text().includes("Session management is unavailable right now")
        || message.text().includes("Failed to load resource: the server responded with a status of 503");
      if (message.type() === "error" && !localArtifact) state.pageErrors.push(`console: ${message.text()}`);
    });
    page.on("response", response => {
      const url = new URL(response.url());
      if (url.pathname.startsWith("/api/")) state.requests.push(`${response.request().method()} ${url.pathname} ${response.status()}`);
      if (response.status() >= 400 && url.pathname.startsWith("/api/")) state.failed.push(`${response.request().method()} ${url.pathname} ${response.status()}`);
    });
    await run(page, state, width, height);
    assert.deepEqual(state.pageErrors, [], `${label}: page errors`);
    report.requests.push({ label, requests: state.requests.filter(line => /referrer-continuity|company-referrals\/access|referrer\/impact-summary|referrer\/record|giving-card/.test(line)), failed: state.failed });
  } finally { await context.close(); }
}
const fit = async (page, label, width, height) => {
  const box = await page.getByTestId("goal-sheet").boundingBox();
  assert.ok(box, `${label}: sheet missing`);
  assert.ok(box.x >= -0.5 && box.y >= -0.5 && box.x + box.width <= width + 0.5 && box.y + box.height <= height + 0.5, `${label}: sheet outside viewport ${JSON.stringify(box)}`);
};
const onePrimary = async (page, label) => assert.equal(await page.locator("[data-g-primary]").count(), 1, `${label}: expected one black primary`);
const NUDGE = '[data-testid="referrer-find-nudge"]';

try {
  for (const [label, width, height] of [["1280", 1280, 800], ["390", 390, 844], ["320", 320, 640]]) {
    // 1. Find nudge on /explore, then the real personal-login sheet.
    await openCase(`explore-nudge-${label}`, width, height, async page => {
      await page.goto(`${base}/explore`, { waitUntil: "domcontentloaded" });
      await page.locator(NUDGE).waitFor();
      await page.getByText("Keep your job search and referral record with you").waitFor();
      assert.equal(await page.locator(NUDGE).locator("[data-g-primary]").count(), 1, `explore-nudge-${label}: expected one black primary inside the nudge`);
      const seriousAxe = await axeMain(page, `explore-nudge-${label}`);
      await capture(page, `explore-nudge-${label}`);
      report.cases.push({ label: `explore-nudge-${label}`, seriousAxe });
    });
    await openCase(`explore-sheet-${label}`, width, height, async page => {
      await page.goto(`${base}/explore?q=engineer`, { waitUntil: "domcontentloaded" });
      await page.locator(NUDGE).waitFor();
      await page.getByRole("button", { name: "Add a personal login" }).click();
      await page.getByRole("dialog", { name: "Add a personal login" }).waitFor();
      await fit(page, `explore-sheet-${label}`, width, height);
      assert.equal(new URL(page.url()).search, "?q=engineer");
      await capture(page, `explore-sheet-${label}`, { fullPage: false });
      await page.keyboard.press("Escape");
      await page.getByRole("dialog", { name: "Add a personal login" }).waitFor({ state: "detached" });
      assert.equal(await page.getByRole("button", { name: "Add a personal login" }).evaluate(el => el === document.activeElement), true, `explore-sheet-${label}: focus not restored`);
      report.cases.push({ label: `explore-sheet-${label}` });
    });

    // 2. Account settings: chosen next step, status, private record (2 accepted / 1 referred).
    await openCase(`settings-account-${label}`, width, height, async page => {
      await page.goto(`${base}/settings?section=account`, { waitUntil: "domcontentloaded" });
      await page.getByText("Keep your referral record").waitFor();
      await page.getByText("Personal login · Not added yet").waitFor();
      await page.getByText("Your private record").waitFor();
      assert.equal(await page.getByText("2", { exact: true }).count() > 0, true);
      assert.equal(await page.getByText("1", { exact: true }).count() > 0, true);
      await onePrimary(page, `settings-account-${label}`);
      const seriousAxe = await axeMain(page, `settings-account-${label}`);
      await capture(page, `settings-account-${label}`);
      report.cases.push({ label: `settings-account-${label}`, seriousAxe });
    });

    // 3. Referrer impact: the verified referrer's real summary loads with the seeded history.
    await openCase(`impact-${label}`, width, height, async page => {
      await page.goto(`${base}/referrer/impact`, { waitUntil: "domcontentloaded" });
      await page.getByText("Your private impact at a glance.").waitFor();
      assert.equal(await page.getByText("2", { exact: true }).count() > 0, true);
      const seriousAxe = await axeMain(page, `impact-${label}`);
      await capture(page, `impact-${label}`);
      report.cases.push({ label: `impact-${label}`, seriousAxe });
    });

    // 4. Find nudge on /jobs and /wall.
    for (const [route, name] of [["/jobs", "jobs"], ["/wall", "wall"]]) {
      await openCase(`${name}-nudge-${label}`, width, height, async page => {
        await page.goto(`${base}${route}`, { waitUntil: "domcontentloaded" });
        await page.locator(NUDGE).waitFor();
        assert.equal(await page.locator(NUDGE).count(), 1, `${name}-nudge-${label}: expected one nudge`);
        await capture(page, `${name}-nudge-${label}`);
        report.cases.push({ label: `${name}-nudge-${label}` });
      });
    }
  }
} finally {
  await browser.close();
  const connection = await mysql.createConnection(databaseUrl);
  try {
    await connection.query("DELETE FROM referralRequests WHERE id IN (?)", [seed.requestIds]);
    await connection.query("DELETE FROM jobs WHERE id = ?", [seed.jobId]);
    await connection.query("DELETE FROM tokenTransactions WHERE userId = ?", [seed.userId]);
    await connection.query("DELETE FROM tokenBalances WHERE userId = ?", [seed.userId]);
    await connection.query("DELETE FROM profiles WHERE userId = ?", [seed.userId]);
    await connection.query("DELETE FROM verifiedLoginAliases WHERE canonicalUserId = ?", [seed.userId]);
    await connection.query("DELETE FROM users WHERE id IN (?)", [[seed.userId, seed.seekerId]]);
    await connection.query("DELETE FROM canonicalPeople WHERE id = ?", [seed.personId]);
  } finally { await connection.end(); }
}
await writeFile(path.join(out, "local-proof.json"), `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify({ cases: report.cases.length, captures: report.captures.length }));
