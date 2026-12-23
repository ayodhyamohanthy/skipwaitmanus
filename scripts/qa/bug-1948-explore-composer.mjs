#!/usr/bin/env node
// Refs #1948: the signed-in seeker's /explore composer, walked exactly as Live QA's a11y mode walks it
// (scripts/live-qa-a11y.mjs seekerJourney), against a local app with fixture API answers only.
// Start Vite on a loopback port with the production typeahead build flag, then run:
//   VITE_COMPANY_TYPEAHEAD=true ./node_modules/.bin/vite --host 127.0.0.1 --port 3194 --strictPort
//   node scripts/qa/bug-1948-explore-composer.mjs http://127.0.0.1:3194 design/goal-ui/captures/bug-1948 [label]
// Nothing leaves the machine: every /api request is answered here, and no request is sent or saved.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import { keyboardStep, primaryNameProblems, settleAnimations } from "../liveQaA11y.mjs";
import { VIEWPORTS } from "../live-qa-signed-in.mjs";

const origin = new URL(process.argv[2] ?? "http://127.0.0.1:3194");
assert(["127.0.0.1", "localhost"].includes(origin.hostname), "This fixture runs only on a local app");
const output = path.resolve(process.argv[3] ?? "artifacts/bug-1948-explore-composer");
const label = /^[a-z0-9-]+$/.test(process.argv[4] ?? "") ? process.argv[4] : "after";
await mkdir(output, { recursive: true });

const SEARCH = '[data-testid="search-dual-bar"] input[role="combobox"][aria-label="Job title, company or job link"]';
const COMPOSER = '[role="dialog"]:has(input[type="url"])';
const SEND = `${COMPOSER} button[data-g-primary="true"]`;
// D-490 A5: "Cookie choices" with an analytics id built in, "Cookie notice" without one.
const BANNER = '[role="dialog"][aria-label="Cookie choices"], [role="dialog"][aria-label="Cookie notice"]';
const WIPRO = { slug: "wipro", name: "Wipro", initials: "W", industry: "Technology services", location: "Global", functions: ["Engineering", "Data", "Operations"], blurb: "Explore roles across technology, consulting, and business operations.", domains: ["wipro.com"] };
const SEARCH_ANSWER = { kind: "company-name", query: "Wipro", companies: [{ ...WIPRO, referrerPresence: "none" }], discovered: [], discoveryState: "ok", jobLink: null, jobs: [], catalogState: "ok" };
const SEEKER = { id: 1948, openId: "qa_bug_1948", name: "QA Seeker", email: "qa.seeker@example.test", role: "user", loginMethod: "dev" };

const rectOf = locator => locator.evaluate(element => {
  const rect = element.getBoundingClientRect();
  return { left: Math.round(rect.left), top: Math.round(rect.top), right: Math.round(rect.right), bottom: Math.round(rect.bottom), shown: getComputedStyle(element).display !== "none" };
});
const overlaps = (a, b) => a.shown && b.shown && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

const browser = await chromium.launch({ headless: true });
const results = [];
try {
  for (const viewport of VIEWPORTS) {
    const context = await browser.newContext({ viewport, serviceWorkers: "block" });
    const sent = [];
    await context.route("**/api/**", async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (!["GET", "HEAD"].includes(request.method())) { sent.push(`${request.method()} ${url.pathname}`); return route.fulfill({ status: 409, json: { error: "fixture refuses writes" } }); }
      if (url.pathname.startsWith("/api/trpc/")) {
        const procedures = url.pathname.slice("/api/trpc/".length).split(",");
        return route.fulfill({ json: procedures.map(name => ({ result: { data: { json: name === "auth.me" ? SEEKER : null } } })) });
      }
      if (url.pathname === "/api/companies") return route.fulfill({ json: { companies: [WIPRO] } });
      if (url.pathname === "/api/search") return route.fulfill({ json: SEARCH_ANSWER });
      return route.fulfill({ status: 404, json: { error: "no fixture" } });
    });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(new URL("/explore", origin).href, { waitUntil: "domcontentloaded" });
    await page.locator(SEARCH).waitFor({ state: "visible" });
    const steps = {};
    steps.search = await keyboardStep(page, { selector: SEARCH });
    const answered = page.waitForResponse(response => new URL(response.url()).pathname === "/api/search");
    await page.keyboard.type("Wipro");
    await answered;
    await page.locator('button[data-g-primary="true"]:not([aria-disabled="true"])').waitFor({ state: "visible" });
    steps.choose = await keyboardStep(page, { selector: 'button[data-g-primary="true"]', activate: "Enter" });
    await page.locator(COMPOSER).waitFor({ state: "visible" });
    assert(await page.getByRole("button", { name: "Send referral request", exact: true }).isVisible(), "signed-in composer offers Send referral request");
    steps.settled = await settleAnimations(page.locator(COMPOSER));
    steps.send = await keyboardStep(page, { selector: SEND });
    const names = await primaryNameProblems(page);
    const send = await rectOf(page.locator(SEND));
    const banner = await page.locator(BANNER).count() ? await rectOf(page.locator(BANNER)) : null;
    const sendOnScreen = send.top >= 0 && send.left >= 0 && send.bottom <= viewport.height && send.right <= viewport.width;
    const sendUnderBanner = banner ? overlaps(send, banner) : false;
    await page.screenshot({ path: path.join(output, `${label}-send-focused-${viewport.width}.png` ) });
    // Closing the composer gives the page, and the cookie choice, back.
    await page.keyboard.press("Escape");
    await page.locator(COMPOSER).waitFor({ state: "detached" }).catch(() => {});
    const bannerAfterClose = await page.locator(BANNER).count() ? await rectOf(page.locator(BANNER)) : null;
    results.push({ width: viewport.width, steps, names, send, banner, sendOnScreen, sendUnderBanner, bannerAfterClose, writes: sent, pageErrors: errors });
    await context.close();
  }
} finally { await browser.close(); }
await writeFile(path.join(output, `${label}-results.json`), JSON.stringify(results, null, 2) + "\n");
console.log(JSON.stringify(results, null, 2));
if (label === "after") {
  for (const result of results) {
    assert(result.steps.settled, `${result.width}: composer finished opening`);
    assert(result.steps.send.ok, `${result.width}: Send reached with visible focus (${result.steps.send.reason})`);
    assert.deepEqual(result.names, [], `${result.width}: primary names match their visible text`);
    assert(result.sendOnScreen, `${result.width}: Send is on screen`);
    assert(!result.sendUnderBanner, `${result.width}: the cookie notice does not cover Send`);
    assert(result.bannerAfterClose?.shown, `${result.width}: the cookie notice returns when the composer closes`);
    assert.deepEqual(result.writes, [], `${result.width}: nothing was sent`);
  }
}
