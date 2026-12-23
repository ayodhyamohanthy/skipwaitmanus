#!/usr/bin/env node
// Refs #1950 and #1948: axe's label-content-name-mismatch on the signed-in seeker's /explore (composer open, as
// Live QA's a11y mode leaves it) and the signed-in referrer's /inbox, against a local app with fixture API answers.
// The bell carries more than nine unread updates so its "9+" badge is on screen while axe runs.
// Start Vite on a loopback port with the production typeahead build flag, then run:
//   VITE_COMPANY_TYPEAHEAD=true ./node_modules/.bin/vite --host 127.0.0.1 --port 3194 --strictPort
//   node scripts/qa/bug-1950-label-names.mjs http://127.0.0.1:3194 design/goal-ui/captures/bug-1950 [before|after]
// Nothing leaves the machine: every /api request is answered here, and every write is refused.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { chromium } from "playwright";
import { WCAG_TAGS, keyboardStep, settleAnimations } from "../liveQaA11y.mjs";

const origin = new URL(process.argv[2] ?? "http://127.0.0.1:3194");
assert(["127.0.0.1", "localhost"].includes(origin.hostname), "This fixture runs only on a local app");
const output = path.resolve(process.argv[3] ?? "artifacts/bug-1950-label-names");
const label = /^[a-z0-9-]+$/.test(process.argv[4] ?? "") ? process.argv[4] : "after";
await mkdir(output, { recursive: true });

const SEARCH = '[data-testid="search-dual-bar"] input[role="combobox"][aria-label="Job title, company or job link"]';
const COMPOSER = '[role="dialog"]:has(input[type="url"])';
const WIPRO = { slug: "wipro", name: "Wipro", initials: "W", industry: "Technology services", location: "Global", functions: ["Engineering", "Data", "Operations"], blurb: "Explore roles across technology, consulting, and business operations.", domains: ["wipro.com"] };
const SEARCH_ANSWER = { kind: "company-name", query: "Wipro", companies: [{ ...WIPRO, referrerPresence: "none" }], discovered: [], discoveryState: "ok", jobLink: null, jobs: [], catalogState: "ok" };
const ACCOUNTS = {
  seeker: { id: 1950, openId: "qa_bug_1950_seeker", name: "QA Seeker", email: "qa.seeker@example.test", role: "user", loginMethod: "dev" },
  referrer: { id: 1951, openId: "qa_bug_1950_referrer", name: "QA Referrer", email: "qa.referrer@example.test", role: "user", loginMethod: "dev" },
};
const ACCESS = {
  seeker: { verifiedCompanyAccess: false, workEmailDomain: null, companyName: null, companyInitials: null },
  referrer: { verifiedCompanyAccess: true, workEmailDomain: "wipro.com", companyName: "Wipro", companyInitials: "W", codeRequired: false },
};
const UNREAD = 12;
const NOTIFICATIONS = Array.from({ length: UNREAD }, (_, index) => ({ id: index + 1, readAt: null, title: "Update", body: "An update", createdAt: "2026-12-03T00:00:00.000Z" }));

async function signedInContext(browser, viewport, audience) {
  const context = await browser.newContext({ viewport, serviceWorkers: "block" });
  await context.addInitScript(() => { try { localStorage.setItem("skipwait:cookie-consent", "essential"); } catch { /* storage blocked */ } });
  const writes = [];
  await context.route("**/api/**", async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (!["GET", "HEAD"].includes(request.method())) { writes.push(`${request.method()} ${url.pathname}`); return route.fulfill({ status: 409, json: { error: "fixture refuses writes" } }); }
    if (url.pathname.startsWith("/api/trpc/")) {
      const procedures = url.pathname.slice("/api/trpc/".length).split(",");
      return route.fulfill({ json: procedures.map(name => ({ result: { data: { json: name === "auth.me" ? ACCOUNTS[audience] : null } } })) });
    }
    if (url.pathname === "/api/companies") return route.fulfill({ json: { companies: [WIPRO] } });
    if (url.pathname === "/api/search") return route.fulfill({ json: SEARCH_ANSWER });
    if (url.pathname === "/api/credits/summary") return route.fulfill({ json: { summary: { totalAvailable: 3 } } });
    if (url.pathname === "/api/notifications")return route.fulfill({ json: { notifications: NOTIFICATIONS } });
    if (url.pathname === "/api/company-referrals/access") return route.fulfill({ json: ACCESS[audience] });
    if (url.pathname.startsWith("/api/company-referrals/inbox") || url.pathname === "/api/company-referrals/mine") return route.fulfill({ json: { requests: [] } });
    return route.fulfill({ status: 404, json: { error: "no fixture" } });
  });
  return { context, writes };
}

const mismatches = async page => {
  const report = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  return report.violations
    .filter(violation => violation.id === "label-content-name-mismatch")
    .flatMap(violation => violation.nodes.map(node => ({ target: node.target.join(" "), html: node.html.slice(0, 160) })));
};

const executablePath = process.env.CHROMIUM_PATH || undefined;
const browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
const results = [];
try {
  for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) {
    {
      const { context, writes } = await signedInContext(browser, viewport, "seeker");
      const page = await context.newPage();
      await page.goto(new URL("/explore", origin).href, { waitUntil: "domcontentloaded" });
      await page.locator(SEARCH).waitFor({ state: "visible" });
      await keyboardStep(page, { selector: SEARCH });
      const answered = page.waitForResponse(response => new URL(response.url()).pathname === "/api/search");
      await page.keyboard.type("Wipro");
      await answered;
      await page.locator('button[data-g-primary="true"]:not([aria-disabled="true"])').waitFor({ state: "visible" });
      await keyboardStep(page, { selector: 'button[data-g-primary="true"]', activate: "Enter" });
      await page.locator(COMPOSER).waitFor({ state: "visible" });
      await settleAnimations(page.locator(COMPOSER));
      await page.locator('[data-skipwait-notification-count]').first().waitFor({ state: "attached" });
      results.push({ route: "/explore (composer open)", width: viewport.width, mismatches: await mismatches(page), writes });
      await page.screenshot({ path: path.join(output, `${label}-explore-${viewport.width}.png`) });
      await context.close();
    }
    {
      const { context, writes } = await signedInContext(browser, viewport, "referrer");
      const page = await context.newPage();
      await page.goto(new URL("/inbox", origin).href, { waitUntil: "domcontentloaded" });
      await page.locator("main").first().waitFor({ state: "visible" });
      await page.waitForLoadState("networkidle").catch(() => {});
      if (viewport.width >= 1024) await page.locator('[data-skipwait-notification-count]').first().waitFor({ state: "attached" });
      results.push({ route: "/inbox", width: viewport.width, mismatches: await mismatches(page), writes });
      await page.screenshot({ path: path.join(output, `${label}-inbox-${viewport.width}.png`) });
      await context.close();
    }
  }
} finally { await browser.close(); }
await writeFile(path.join(output, `${label}-results.json`), JSON.stringify(results, null, 2) + "\n");
console.log(JSON.stringify(results, null, 2));
if (label === "after") {
  for (const result of results) {
    assert.deepEqual(result.mismatches, [], `${result.route} at ${result.width}: every label contains its visible text`);
    assert.deepEqual(result.writes, [], `${result.route} at ${result.width}: nothing was written`);
  }
}
