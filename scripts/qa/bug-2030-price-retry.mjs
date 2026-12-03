#!/usr/bin/env node
// Refs #2030: a failed price check on a picked careers-site job used to leave Send disabled with only
// "Edit the job link to try again", and a picked job has no link to edit. This drives the real company page
// against a local app with fixture API answers: the price check fails three times (the first try and two
// automatic retries), the composer offers Try again with the reasons kept, and Try again prices the job and
// unblocks Send. Start Vite on a loopback port, then run:
//   ./node_modules/.bin/vite --host 127.0.0.1 --port 3195 --strictPort
//   node scripts/qa/bug-2030-price-retry.mjs http://127.0.0.1:3195 design/goal-ui/captures/bug-2030
// Nothing leaves the machine: every /api request is answered here, and every write is refused.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import { settleAnimations } from "../liveQaA11y.mjs";

const origin = new URL(process.argv[2] ?? "http://127.0.0.1:3195");
assert(["127.0.0.1", "localhost"].includes(origin.hostname), "This fixture runs only on a local app");
const output = path.resolve(process.argv[3] ?? "artifacts/bug-2030-price-retry");
await mkdir(output, { recursive: true });

const WIPRO = { slug: "wipro", name: "Wipro", initials: "W", industry: "Technology services", location: "Global", functions: ["Engineering", "Data", "Operations"], blurb: "Explore roles across technology, consulting, and business operations.", domains: ["wipro.com"], openToReferrals: true };
const JOB = { id: 701, companyId: 1, sourceId: 2, externalId: "701", title: "Senior Product Designer", rawLocation: "Bengaluru", locations: ["Bengaluru"], workMode: "hybrid", department: "Design", jobFunction: "design", level: 5, applyUrl: "https://careers.wipro.com/jobs/701-senior-product-designer", snippet: "Design a simpler checkout.", publishedAt: "2026-11-20T09:00:00.000Z" };
const JOBS = { jobs: [JOB], nextCursor: null, facets: { locations: { Bengaluru: 1 }, levels: { 5: 1 }, functions: { design: 1 } }, source: { companyId: 1, provider: "greenhouse", boardToken: "wipro", evidenceUrl: "https://careers.wipro.com/", status: "verified" }, syncedAt: "2026-12-03T00:00:00.000Z", completeness: "complete" };
const QUOTE = { level: 5, cost: 1, totalAvailable: 3, shortfall: 0, coverageStatus: "covered", acceptedCost: { units: 1, band: "senior", source: [{ bucket: "included", units: 1, cycleKey: "paid-cycle-2026-12" }] } };
const SEEKER = { id: 2030, openId: "qa_bug_2030_seeker", name: "QA Seeker", email: "qa.seeker@example.test", role: "user", loginMethod: "dev" };
const SETUP = { goal: "Actively looking", roles: [], level: "", links: [], city: "", countries: "", remote: true, visa: "No sponsorship needed", resume: { id: 77, fileName: "qa-resume.pdf" } };
const REASONS = ["Led a checkout redesign that cut drop-off by eighteen percent.", "Shipped a design system used by forty product teams.", "Built the onboarding flow end to end."];

async function seekerContext(browser, viewport, quoteState) {
  const context = await browser.newContext({ viewport, serviceWorkers: "block" });
  await context.addInitScript(() => { try { localStorage.setItem("skipwait:cookie-consent", "essential"); } catch { /* storage blocked */ } });
  const writes = [];
  const quotes = [];
  await context.route("**/api/**", async route => {
    const request = route.request();
    const url = new URL(request.url());
    // The job-link preview is a read that uses POST; it changes nothing, so it is answered, not counted.
    if (url.pathname === "/api/job-link/preview") return route.fulfill({ status: 404, json: { error: "not part of this check" } });
    if (!["GET", "HEAD"].includes(request.method())) { writes.push(`${request.method()} ${url.pathname}`); return route.fulfill({ status: 409, json: { error: "fixture refuses writes" } }); }
    if (url.pathname.startsWith("/api/trpc/")) {
      const procedures = url.pathname.slice("/api/trpc/".length).split(",");
      return route.fulfill({ json: procedures.map(name => ({ result: { data: { json: name === "auth.me" ? SEEKER : null } } })) });
    }
    if (url.pathname === "/api/company-referrals/quote") {
      quotes.push(Date.now());
      return quoteState.fail
        ? route.fulfill({ status: 503, json: { error: "We could not load the referral cost. Try again." } })
        : route.fulfill({ json: QUOTE });
    }
    if (url.pathname === "/api/companies") return route.fulfill({ json: { companies: [WIPRO] } });
    if (url.pathname === "/api/companies/wipro") return route.fulfill({ json: { company: WIPRO } });
    if (url.pathname === "/api/companies/wipro/jobs") return route.fulfill({ json: JOBS });
    if (url.pathname === "/api/companies/wipro/opportunities") return route.fulfill({ json: { opportunities: [] } });
    if (url.pathname === "/api/company-demand/wipro" || url.pathname === "/api/notifications" || url.pathname === "/api/account/preferences") return route.fulfill({ status: 404, json: { error: "not part of this check" } });
    if (url.pathname === "/api/credits/summary") return route.fulfill({ json: { summary: { totalAvailable: 3 } } });
    if (url.pathname === "/api/profile/setup") return route.fulfill({ json: SETUP });
    if (url.pathname === "/api/work-items") return route.fulfill({ json: { items: [] } });
    if (url.pathname === "/api/ask-drafts") return route.fulfill({ json: { draft: null } });
    if (url.pathname === "/api/company-referrals/access") return route.fulfill({ json: { verifiedCompanyAccess: false, workEmailDomain: null, companyName: null, companyInitials: null } });
    return route.fulfill({ status: 404, json: { error: "no fixture" } });
  });
  return { context, writes, quotes };
}

const executablePath = process.env.CHROMIUM_PATH || undefined;
const browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
const results = [];
try {
  for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) {
    const quoteState = { fail: true };
    const { context, writes, quotes } = await seekerContext(browser, viewport, quoteState);
    const page = await context.newPage();
    await page.goto(new URL("/explore/wipro", origin).href, { waitUntil: "domcontentloaded" });
    // The job's own request button, so the composer is bound to the picked careers-site job (D-174 §6.6).
    const jobButton = page.locator("li, article").filter({ hasText: JOB.title }).getByRole("button", { name: "Ask for a referral" }).last();
    await jobButton.waitFor({ state: "visible" });
    await jobButton.click();
    const drawer = page.getByTestId("goal-drawer");
    await drawer.waitFor({ state: "visible" });
    await settleAnimations(drawer);
    for (const [index, reason] of REASONS.entries()) await drawer.locator("textarea").nth(index).fill(reason);
    const cost = drawer.getByTestId("goal-ask-cost");
    await cost.filter({ hasText: "We could not price this ask" }).waitFor({ timeout: 10_000 }).catch(async error => { await page.screenshot({ path: path.join(output, `debug-${viewport.width}.png`) }); console.error("cost:", await cost.textContent().catch(() => null), "quotes:", quotes.length, "drawer:", (await drawer.textContent())?.slice(0, 600)); throw error; });
    const failedText = await drawer.textContent();
    const send = drawer.getByRole("button", { name: "Send referral request" });
    const retry = drawer.getByRole("button", { name: "Try again" });
    await retry.scrollIntoViewIfNeeded();
    const failed = {
      quoteCalls: quotes.length,
      offersTryAgain: await retry.isVisible(),
      saysEditLink: (failedText ?? "").includes("Edit the job link"),
      saysBalanceLow: (failedText ?? "").includes("Your balance is too low"),
      keepsReasons: await drawer.locator("textarea").first().inputValue() === REASONS[0],
      sendDisabled: await send.getAttribute("aria-disabled") === "true",
    };
    await page.screenshot({ path: path.join(output, `after-failed-${viewport.width}.png`) });

    quoteState.fail = false;
    await retry.click();
    await cost.filter({ hasText: "Uses 1 from your balance" }).waitFor({ timeout: 10_000 });
    await send.scrollIntoViewIfNeeded();
    const recovered = {
      quoteCalls: quotes.length,
      tryAgainGone: await retry.count() === 0,
      sendEnabled: await send.getAttribute("aria-disabled") === null,
      keepsReasons: await drawer.locator("textarea").first().inputValue() === REASONS[0],
    };
    await page.screenshot({ path: path.join(output, `after-retried-${viewport.width}.png`) });
    results.push({ route: "/explore/wipro (picked job)", width: viewport.width, failed, recovered, writes });
    await context.close();
  }
} finally { await browser.close(); }
await writeFile(path.join(output, "after-results.json"), JSON.stringify(results, null, 2) + "\n");
console.log(JSON.stringify(results, null, 2));
for (const result of results) {
  assert.deepEqual(result.failed, { quoteCalls: 3, offersTryAgain: true, saysEditLink: false, saysBalanceLow: false, keepsReasons: true, sendDisabled: true }, `${result.width}: the failure offers a way out`);
  assert.deepEqual(result.recovered, { quoteCalls: 4, tryAgainGone: true, sendEnabled: true, keepsReasons: true }, `${result.width}: Try again unblocks Send`);
  assert.deepEqual(result.writes, [], `${result.width}: nothing was written`);
}
