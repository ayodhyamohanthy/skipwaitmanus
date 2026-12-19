#!/usr/bin/env node
// Refs #2030: a signed-in seeker picks a careers-site job on a company page, the price check fails with 503s, and
// the composer offers "Try again" (never "Edit the job link"); a keyboard press re-prices and unblocks Send.
// Local app with fixture API answers only. Start Vite on a loopback port, then run:
//   ./node_modules/.bin/vite --host 127.0.0.1 --port 3195 --strictPort
//   node scripts/qa/bug-2030-quote-retry.mjs http://127.0.0.1:3195 design/goal-ui/captures/bug-2030
// Nothing leaves the machine: every /api request is answered here, and no request is sent or saved.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import { keyboardStep, settleAnimations } from "../liveQaA11y.mjs";

const origin = new URL(process.argv[2] ?? "http://127.0.0.1:3195");
assert(["127.0.0.1", "localhost"].includes(origin.hostname), "This fixture runs only on a local app");
const output = path.resolve(process.argv[3] ?? "artifacts/bug-2030-quote-retry");
await mkdir(output, { recursive: true });

const VIEWPORTS = [{ width: 1280, height: 900 }, { width: 390, height: 844 }, { width: 320, height: 640 }];
const WIPRO = { slug: "wipro", name: "Wipro", initials: "W", industry: "Technology services", location: "Global", functions: ["Engineering", "Design"], blurb: "Synthetic company for the BUG-2030 fixture.", domains: ["wipro.com"], openToReferrals: true, referrerPresence: "present" };
const JOB = { id: 701, companyId: 7, sourceId: 3, externalId: "designer-701", title: "Senior Product Designer", rawLocation: "Remote", locations: ["Remote"], workMode: "remote", department: "Design", jobFunction: "Design", level: 5, applyUrl: "https://careers.wipro.com/jobs/701-product-designer", snippet: "Design a simpler checkout.", publishedAt: "2026-11-20T09:00:00.000Z" };
const CATALOG = { jobs: [JOB], nextCursor: null, facets: { locations: { Remote: 1 }, levels: { 5: 1 }, functions: { Design: 1 } }, source: { companyId: 7, provider: "greenhouse", boardToken: "wipro", evidenceUrl: "https://careers.wipro.com", status: "verified" }, syncedAt: "2026-11-20T12:00:00.000Z", completeness: "complete" };
const QUOTE = { level: 5, cost: 1, totalAvailable: 3, shortfall: 0, coverageStatus: "covered", acceptedCost: { units: 1, band: "senior", source: [{ bucket: "included", units: 1, cycleKey: "paid-cycle-2026-11" }] } };
const SEEKER = { id: 2030, openId: "qa_bug_2030", name: "QA Seeker", email: "qa.seeker@example.test", role: "user", loginMethod: "dev" };
const SETUP = { goal: "Actively looking", roles: [], level: "", links: [], city: "", countries: "", remote: true, visa: "No sponsorship needed", resume: { id: 77, fileName: "qa-resume.pdf" } };
const REASONS = [
  "Led a checkout redesign that cut drop-off by eighteen percent.",
  "Shipped a design system used by forty product teams.",
  "Built the onboarding flow end to end.",
];

const browser = await chromium.launch({ headless: true });
const results = [];
try {
  for (const viewport of VIEWPORTS) {
    const context = await browser.newContext({ viewport, serviceWorkers: "block" });
    await context.addInitScript(() => { try { localStorage.setItem("skipwait:cookie-consent", "essential"); } catch { /* storage may be off */ } });
    const writes = [];
    const quotes = [];
    let quoteMode = "fail";
    await context.route("**/api/**", async route => {
      const request = route.request();
      const url = new URL(request.url());
      const json = (body, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
      if (url.pathname === "/api/job-link/preview" && request.method() === "POST") return json({ error: "no preview in this fixture" }, 404);
      if (!["GET", "HEAD"].includes(request.method())) { writes.push(`${request.method()} ${url.pathname}`); return json({ error: "fixture refuses writes" }, 409); }
      if (url.pathname.startsWith("/api/trpc/")) {
        const procedures = url.pathname.slice("/api/trpc/".length).split(",");
        return json(procedures.map(name => ({ result: { data: { json: name === "auth.me" ? SEEKER : null } } })));
      }
      if (url.pathname === "/api/company-referrals/quote") {
        quotes.push({ mode: quoteMode, at: Date.now() });
        if (quoteMode === "fail") return json({ error: "We could not load the referral cost. Try again." }, 503);
        await new Promise(resolve => setTimeout(resolve, 1_200));
        return json(QUOTE);
      }
      if (url.pathname === "/api/companies") return json({ companies: [WIPRO], openCount: 1 });
      if (url.pathname === "/api/companies/wipro") return json({ company: WIPRO });
      if (url.pathname === "/api/companies/wipro/jobs") return json(CATALOG);
      if (url.pathname === "/api/companies/wipro/opportunities") return json({ opportunities: [] });
      if (url.pathname === "/api/company-demand/wipro") return json({ demand: { state: "none" } });
      if (url.pathname.startsWith("/api/credits/summary")) return json({ summary: { totalAvailable: 3 } });
      if (url.pathname === "/api/profile/setup") return json(SETUP);
      if (url.pathname === "/api/work-items") return json({ items: [] });
      if (url.pathname === "/api/ask-drafts") return json({ draft: null });
      return json({ error: "no fixture" }, 404);
    });
    const page = await context.newPage();
    const pageErrors = [];
    page.on("pageerror", error => pageErrors.push(error.message));
    await page.goto(new URL("/explore/wipro", origin).href, { waitUntil: "domcontentloaded" });
    const jobs = page.getByRole("region", { name: "Jobs from the company careers site" });
    await jobs.getByRole("heading", { name: JOB.title }).waitFor({ state: "visible", timeout: 30_000 });
    await jobs.getByRole("button", { name: "Ask for a referral" }).first().click();
    const drawer = page.getByTestId("goal-drawer");
    await drawer.getByRole("heading", { name: JOB.title }).waitFor({ state: "visible" });
    for (const [index, reason] of REASONS.entries()) await drawer.getByPlaceholder(index === 0 ? /One result/ : index === 1 ? /Another result/ : /A third reason/).fill(reason);
    const cost = drawer.getByTestId("goal-ask-cost");
    await page.waitForFunction(() => document.querySelector('[data-testid="goal-ask-cost"]')?.textContent === "We could not price this ask", null, { timeout: 15_000 });
    await settleAnimations(drawer);
    const send = drawer.getByRole("button", { name: "Send referral request", exact: true });
    const tryAgain = drawer.getByRole("button", { name: "Try again", exact: true });
    const footerText = await drawer.innerText();
    const error = {
      quoteCalls: quotes.length,
      line: await cost.textContent(),
      liveRegion: await cost.getAttribute("aria-live"),
      tryAgainVisible: await tryAgain.isVisible(),
      sendDisabled: await send.getAttribute("aria-disabled"),
      mentionsEditLink: footerText.includes("Edit the job link"),
      mentionsBalance: footerText.includes("Your balance is too low"),
      keepsReasons: await drawer.getByPlaceholder(/One result/).inputValue() === REASONS[0],
      horizontalOverflow: await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth),
    };
    await tryAgain.scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(output, `error-${viewport.width}.png`) });

    // Keyboard only: reach Try again with Tab from the reasons and press Enter.
    quoteMode = "ok";
    await drawer.getByPlaceholder(/A third reason/).focus();
    const keyboard = await keyboardStep(page, { selector: '[data-testid="goal-drawer"] button:text-is("Try again")', activate: "Enter", maxTabs: 40 });
    await drawer.getByRole("button", { name: "Trying again…" }).waitFor({ state: "visible", timeout: 5_000 });
    const retrying = { busy: await drawer.getByRole("button", { name: "Trying again…" }).getAttribute("aria-busy"), line: await cost.textContent(), focusKept: await page.evaluate(() => document.activeElement?.textContent?.includes("Trying again") ?? false) };
    await page.screenshot({ path: path.join(output, `retrying-${viewport.width}.png`) });
    await page.waitForFunction(() => document.querySelector('[data-testid="goal-ask-cost"]')?.textContent?.startsWith("Uses 1 from your balance"), null, { timeout: 10_000 });
    const recovered = {
      quoteCalls: quotes.length,
      line: await cost.textContent(),
      tryAgainGone: await tryAgain.count() === 0,
      sendDisabled: await send.getAttribute("aria-disabled"),
    };
    await send.scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(output, `recovered-${viewport.width}.png`) });
    results.push({ width: viewport.width, error, keyboard, retrying, recovered, writes, pageErrors });
    await context.close();
  }
} finally { await browser.close(); }
await writeFile(path.join(output, "results.json"), JSON.stringify(results, null, 2) + "\n");
console.log(JSON.stringify(results, null, 2));
for (const result of results) {
  const at = `${result.width}px`;
  assert.equal(result.error.quoteCalls, 3, `${at}: one check and two automatic retries before the error`);
  assert.equal(result.error.line, "We could not price this ask", `${at}: the price failure is stated`);
  assert.equal(result.error.liveRegion, "polite", `${at}: the cost line is a polite live region`);
  assert(result.error.tryAgainVisible, `${at}: Try again is offered`);
  assert.equal(result.error.sendDisabled, "true", `${at}: Send waits for a price`);
  assert(!result.error.mentionsEditLink, `${at}: a picked job is never told to edit a link`);
  assert(!result.error.mentionsBalance, `${at}: a price failure never claims the balance is short`);
  assert(result.error.keepsReasons, `${at}: the reasons stay`);
  assert(!result.error.horizontalOverflow, `${at}: no horizontal page scroll`);
  assert(result.keyboard.ok, `${at}: Try again reached by keyboard with visible focus (${result.keyboard.reason})`);
  assert.equal(result.retrying.busy, "true", `${at}: the retry shows as busy`);
  assert(result.retrying.focusKept, `${at}: focus stays on the retry control while it runs`);
  assert.equal(result.recovered.quoteCalls, 4, `${at}: one press is one new check`);
  assert(result.recovered.tryAgainGone, `${at}: Try again leaves once priced`);
  assert.equal(result.recovered.sendDisabled, null, `${at}: Send unlocks`);
  assert.deepEqual(result.writes, [], `${at}: nothing was sent`);
  assert.deepEqual(result.pageErrors, [], `${at}: no page errors`);
}
