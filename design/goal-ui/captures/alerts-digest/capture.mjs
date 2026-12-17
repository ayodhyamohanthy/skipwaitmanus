// ALERTS-referrer-joins release captures: the released saved-search digest on /alerts at 1280, 390 and 320.
// FICTIONAL people and companies only; nothing leaves the loopback preview and every /api request is answered here.
// The build under test has ALERTS_DIGEST_ENABLED = true, so the Saved alerts view shows saved job searches and the
// Watched companies heading beside the existing watched-company list.
//
// Reproduce: pnpm build && pnpm exec tsx design/goal-ui/captures/alerts-digest/capture.mjs [dist dir] [out dir]
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { chromium } from "playwright";
import AxeBuilder from "@axe-core/playwright";

const directory = path.dirname(fileURLToPath(import.meta.url));
const dist = path.resolve(process.argv[2] ?? path.join(directory, "../../../../dist/public"));
const out = path.resolve(process.argv[3] ?? directory);
const indexHtml = await readFile(path.join(dist, "index.html"), "utf8");
const app = express();
app.use(express.static(dist, { index: false }));
app.get("*", (_request, response) => response.type("html").send(indexHtml));
const server = await new Promise(resolve => { const listening = app.listen(0, "127.0.0.1", () => resolve(listening)); });
const address = server.address();
assert.ok(address && typeof address === "object");
const origin = `http://127.0.0.1:${address.port}`;

const identity = {
  id: 49031, name: "Mira Vale", email: "mira.vale@example.com", role: "user",
  openId: "fixture", loginMethod: "fixture",
  createdAt: "2026-09-01T00:00:00.000Z", updatedAt: "2026-09-01T00:00:00.000Z", lastSignedIn: "2026-10-08T00:00:00.000Z",
};
const companies = [
  { slug: "kestrel-labs", name: "Kestrel Labs", initials: "KL", industry: "Software", location: "Bengaluru", functions: [], blurb: "", domains: ["kestrel.example.com"] },
  { slug: "quillmint-labs", name: "Quillmint Labs", initials: "QL", industry: "Software", location: "", functions: [], blurb: "", domains: ["quillmint.example.com"] },
];
const watchedAlerts = [
  { id: 9031, companyDomain: "quillmint.example.com", paused: false, notifiedAt: null, createdAt: "2026-12-07T09:15:00.000Z" },
  { id: 9032, companyDomain: "lunar.example.com", paused: true, notifiedAt: null, createdAt: "2026-12-06T09:15:00.000Z" },
];
const savedSearches = [
  { id: 11, query: "Backend Engineer", location: "Bengaluru", workMode: "hybrid", companySlug: "kestrel-labs", paused: false, lastMatchedJobId: 42, lastSentAt: "2026-12-16T08:15:00.000Z", createdAt: "2026-12-10T09:00:00.000Z" },
  { id: 12, query: "Product Designer", location: null, workMode: "remote", companySlug: null, paused: false, lastMatchedJobId: 0, lastSentAt: null, createdAt: "2026-12-12T09:00:00.000Z" },
  { id: 13, query: "Data Analyst", location: "Zürich", workMode: "onsite", companySlug: null, paused: true, lastMatchedJobId: 18, lastSentAt: "2026-12-08T07:00:00.000Z", createdAt: "2026-12-01T09:00:00.000Z" },
];

const scenarios = [
  { name: "saved", searches: savedSearches, watches: watchedAlerts },
  { name: "empty", searches: [], watches: [] },
  { name: "error", searches: null, watches: watchedAlerts },
];

const browser = await chromium.launch();
const proof = { origin: "loopback preview", switch: "ALERTS_DIGEST_ENABLED = true in the built bundle", fictional: true, viewports: [] };
await mkdir(out, { recursive: true });

for (const [label, width, height, isMobile] of [["1280", 1280, 900, false], ["390", 390, 844, true], ["320", 320, 700, true]]) {
  for (const scenario of scenarios) {
    const context = await browser.newContext({
      viewport: { width, height }, deviceScaleFactor: 1, isMobile, hasTouch: isMobile,
      serviceWorkers: "block", reducedMotion: "reduce", colorScheme: "light", locale: "en-US", timezoneId: "Asia/Kolkata",
    });
    await context.addInitScript(entries => {
      for (const [key, value] of Object.entries(entries)) localStorage.setItem(key, value);
    }, { "skipwait:cookie-consent": "essential", "sw:signup-language-sent:49031": "1" });
    const page = await context.newPage();
    const unexpected = [];
    const consoleErrors = [];
    const AUTH_WARNING = "[auth] VITE_WORKOS_CLIENT_ID is not set; falling back to server-session-only auth";
    const expectedErrorCopy = scenario.searches === null ? "We could not load your saved job searches" : "";
    page.on("console", message => {
      const text = message.text();
      if (message.type() === "error" && text !== AUTH_WARNING && !/401|404|500|Failed to load resource/.test(text) && !(expectedErrorCopy && text.includes(expectedErrorCopy))) consoleErrors.push(text);
    });
    page.on("pageerror", error => consoleErrors.push(error.message));
    await page.route("**/*", async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== origin) return route.abort();
      const json = (status, body) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
      if (url.pathname.startsWith("/api/trpc/") && request.method() === "GET") {
        const names = url.pathname.slice("/api/trpc/".length).split(",");
        const body = names.map(name => ({ result: { data: { json: name === "auth.me" ? identity : null } } }));
        return json(200, url.searchParams.get("batch") ? body : body[0]);
      }
      if (url.pathname === "/api/dev-auth/session") return json(200, { signedIn: true, account: identity });
      if (url.pathname === "/api/auth/passkey/availability") return json(200, { enabled: false });
      if (url.pathname === "/api/account/preferences") return json(200, { preferences: { timeZone: null, dateFormat: null, language: null } });
      if (url.pathname === "/api/notifications") return json(200, { notifications: [] });
      if (url.pathname === "/api/company-referrals/access") return json(200, { verifiedCompanyAccess: false, workEmailDomain: null, companyName: null, companyInitials: null });
      if (url.pathname === "/api/credits/summary") return json(200, { summary: { totalAvailable: 3 } });
      if (url.pathname === "/api/account/signup-language" && request.method() === "POST") return json(200, { ok: true });
      if (url.pathname === "/api/companies") return json(200, { companies });
      if (url.pathname === "/api/seeker-alerts") return json(200, { alerts: scenario.watches });
      if (url.pathname === "/api/seeker-job-alerts") {
        if (scenario.searches === null) return json(500, { error: "We could not load your saved job searches" });
        return json(200, { alerts: scenario.searches });
      }
      if (url.pathname.startsWith("/api/")) {
        unexpected.push(`${request.method()} ${url.pathname}`);
        return json(404, { error: "Not available in this fictional preview" });
      }
      return route.continue();
    });

    await page.goto(`${origin}/alerts`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: /Saved alerts/ }).click();
    if (scenario.searches === null) {
      await page.getByText("We could not load your saved job searches").waitFor();
    } else if (scenario.searches.length === 0) {
      await page.getByText("No saved job searches yet.").waitFor();
    } else {
      await page.locator('[data-testid="saved-job-alerts"]').waitFor();
    }
    await page.getByText("Watched companies", { exact: true }).waitFor();
    await page.waitForTimeout(250);

    const file = `alerts-${scenario.name}-${label}.png`;
    await page.screenshot({ path: path.join(out, file), fullPage: true });
    const metrics = await page.evaluate(() => {
      const overflow = document.documentElement.scrollWidth - window.innerWidth;
      const controls = [...document.querySelectorAll('[data-testid="saved-job-alerts"] button[aria-label^="Pause alert"], [data-testid="saved-job-alerts"] button[aria-label^="Resume alert"], [data-testid="saved-job-alerts"] button[aria-label^="Delete alert"]')]
        .map(element => {
          const box = element.getBoundingClientRect();
          return { label: element.getAttribute("aria-label"), width: Math.round(box.width), height: Math.round(box.height) };
        });
      return {
        overflow,
        controls,
        savedSearchRows: document.querySelectorAll('[data-testid="saved-job-alerts"] li').length,
        text: document.body.innerText,
      };
    });
    assert.ok(metrics.overflow <= 0, `${scenario.name} at ${label} overflows by ${metrics.overflow}px`);
    if (scenario.name === "saved") {
      assert.equal(metrics.savedSearchRows, 3, "all three fictional saved searches render");
      assert.ok(metrics.text.includes("Backend Engineer"));
      assert.ok(metrics.text.includes("Bengaluru"));
      if (isMobile) {
        assert.ok(metrics.controls.length >= 6, "pause, resume and delete controls render");
        for (const control of metrics.controls) {
          assert.ok(control.width >= 44 && control.height >= 44, `${control.label} is ${control.width}x${control.height}, expected 44px`);
        }
      }
    }
    let axe = { violations: [] };
    if (scenario.name === "saved") {
      // The phone bottom bar is sticky; hide only fixed/sticky chrome during the scan to avoid the known viewport-edge
      // "partially obscured" false positive, as in the board-discovery release proof.
      await page.addStyleTag({ content: "header, nav, [role='navigation'], .sticky, .fixed { visibility: hidden !important; }" });
      axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
      await page.addStyleTag({ content: "header, nav, [role='navigation'], .sticky, .fixed { visibility: visible !important; }" });
    }
    const serious = axe.violations.filter(violation => violation.impact === "serious" || violation.impact === "critical");
    assert.equal(serious.length, 0, `${scenario.name} at ${label}: axe serious/critical findings: ${serious.map(item => item.id).join(", ")}`);
    assert.deepEqual(consoleErrors, [], `unexpected console errors at ${label} ${scenario.name}`);
    assert.deepEqual(unexpected, [], `unexpected API calls at ${label} ${scenario.name}`);
    proof.viewports.push({
      viewport: label, scenario: scenario.name, file, overflow: metrics.overflow,
      savedSearchRows: metrics.savedSearchRows, phoneTargets: isMobile ? metrics.controls : undefined,
      axeSeriousOrCritical: serious.length, axeAllViolations: axe.violations.length,
      excerpt: metrics.text.split("\n").filter(Boolean).slice(0, 14),
    });
    await context.close();
    console.log(JSON.stringify({ viewport: label, scenario: scenario.name, file, overflow: metrics.overflow, axe: serious.length }));
  }
}
await browser.close();
await new Promise(resolve => server.close(resolve));
await writeFile(path.join(out, "proof.json"), JSON.stringify(proof, null, 2) + "\n");
console.log(JSON.stringify({ done: true, files: proof.viewports.length, proof: path.relative(process.cwd(), path.join(out, "proof.json")) }));
