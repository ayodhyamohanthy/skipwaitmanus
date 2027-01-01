#!/usr/bin/env node
// Refs #5455: the referrer conversation at 320 px reported "Reach Pass without deciding: focus is not visible in
// the viewport", plus an axe target-size finding on the Inbox back link (.min-h-11). The goal shell scrolls
// smoothly (`html { scroll-behavior: smooth }`), so the Tab that moves focus from "Accept & connect" to the
// below-the-fold "Pass privately" starts an animated scroll that is still in flight when the a11y walk reads its
// focus snapshot and when the axe scan runs. This local fixture holds the accepting referrer one Tab above
// "Pass privately" at the fold and walks with the real keyboardStep.
// Local app with fixture API answers only. Start Vite on a loopback port, then run:
//   ./node_modules/.bin/vite --host 127.0.0.1 --port 3197 --strictPort
//   node scripts/qa/bug-5455-conversation-focus.mjs http://127.0.0.1:3197 design/goal-ui/captures/bug-5455
// Nothing leaves the machine: every /api request is answered here; no request is created, decided or sent.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import AxeBuilder from "@axe-core/playwright";
import { WCAG_TAGS, keyboardStep, settleScroll, summarizeScan } from "../liveQaA11y.mjs";

const origin = new URL(process.argv[2] ?? "http://127.0.0.1:3197");
assert(["127.0.0.1", "localhost"].includes(origin.hostname), "This fixture runs only on a local app");
const output = path.resolve(process.argv[3] ?? "artifacts/bug-5455-conversation-focus");
await mkdir(output, { recursive: true });

const VIEWPORTS = [{ width: 1280, height: 900 }, { width: 390, height: 664 }, { width: 320, height: 568 }];
const REFERRER = { id: 5455, openId: "qa_bug_5455", name: "QA Referrer", email: "qa.referrer@acme.example", role: "user", loginMethod: "dev" };
const DEMO_NOTE = "QA demo request: opens the referrer request view for the accessibility check, withdrawn by this run.";
const REQUEST = {
  id: 601,
  title: "Product Designer",
  targetRoleUrl: "https://careers.acme.com/jobs/design",
  companyDomain: "acme.com",
  companyName: "Acme",
  companyInitials: "A",
  jobFunction: "Design",
  candidateMessage: DEMO_NOTE,
  attachments: [],
  rules: null,
  ruleAnswers: null,
  rulesStillMatch: true,
};

const browser = await chromium.launch({ headless: true });
const results = [];
try {
  for (const viewport of VIEWPORTS) {
    const context = await browser.newContext({ viewport, serviceWorkers: "block" });
    await context.addInitScript(() => {
      try { localStorage.setItem("skipwait:cookie-consent", "essential"); } catch { /* storage may be off */ }
      // The live referrer lands on /referrer-home and /inbox first, so the first-landing welcome line is spent.
      try { sessionStorage.setItem("skipwait_signed_in_welcome_v1", "5455"); } catch { /* storage may be off */ }
    });
    const writes = [];
    await context.route("**/api/**", async route => {
      const request = route.request();
      const url = new URL(request.url());
      const json = (body, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
      if (!["GET", "HEAD"].includes(request.method())) { writes.push(`${request.method()} ${url.pathname}`); return json({ error: "fixture refuses writes" }, 409); }
      if (url.pathname.startsWith("/api/trpc/")) {
        const procedures = url.pathname.slice("/api/trpc/".length).split(",");
        return json(procedures.map(name => ({ result: { data: { json: name === "auth.me" ? REFERRER : null } } })));
      }
      if (url.pathname === "/api/company-referrals/access") return json({ verifiedCompanyAccess: true, workEmailDomain: "acme.com", companyName: "Acme", companyInitials: "A" });
      if (url.pathname === "/api/company-referrals/mine") return json({ requests: [] });
      if (url.pathname === "/api/company-referrals/601/preview") return json({ request: REQUEST });
      if (url.pathname === "/api/company-referrals/601/pre-accept-question") return json({ state: "unavailable" });
      if (url.pathname === "/api/company-referrals/601/evidence") return json({ requestId: 601, pinnedWork: [], pastEmployers: [], aiBrief: { state: "not_requested" } });
      if (url.pathname === "/api/notifications") return json({ notifications: [] });
      return json({ error: "no fixture" }, 404);
    });
    const page = await context.newPage();
    const pageErrors = [];
    page.on("pageerror", error => pageErrors.push(error.message));
    await page.goto(new URL("/conversation/601?from=inbox", origin).href, { waitUntil: "domcontentloaded" });
    await page.locator('[data-testid="goal-referrer-conversation"] h1').waitFor({ state: "visible", timeout: 30_000 });
    await page.getByRole("button", { name: "Pass privately", exact: true }).waitFor({ state: "visible", timeout: 30_000 });
    await page.getByRole("heading", { name: "Evidence" }).waitFor({ state: "visible", timeout: 30_000 });
    if (!await page.getByRole("button", { name: "Accept & connect", exact: true }).isVisible()) throw new Error(`${viewport.width}: deciding controls not rendered`);
    // The previous walk ("Reach Accept without deciding") leaves focus on Accept & connect, scrolled to the fold.
    await page.evaluate(() => {
      const accept = document.querySelector('[data-testid="goal-referrer-conversation"] button[data-g-primary="true"]');
      const rect = accept.getBoundingClientRect();
      window.scrollTo({ top: window.scrollY + rect.bottom - window.innerHeight, behavior: "instant" });
      accept.focus({ preventScroll: true });
    });
    const pass = await keyboardStep(page, { selector: 'button[aria-haspopup="dialog"]' });
    // The a11y scan waits for the focus scroll to settle the same way before axe reads layout.
    await settleScroll(page);
    const focus = await page.evaluate(() => {
      const active = document.activeElement;
      const rect = active?.getBoundingClientRect();
      return { tag: active?.tagName.toLowerCase() ?? "body", text: (active?.textContent ?? "").trim().slice(0, 40), top: rect?.top ?? null, bottom: rect?.bottom ?? null, innerHeight, scrollY };
    });
    const report = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
    const scan = summarizeScan({ route: "/conversation/:demo-request", width: viewport.width, violations: report.violations });
    await page.screenshot({ path: path.join(output, `conversation-${viewport.width}.png`), fullPage: true });
    results.push({ width: viewport.width, pass, focus, scan, writes, pageErrors });
    await context.close();
  }
} finally { await browser.close(); }
await writeFile(path.join(output, "results.json"), JSON.stringify(results, null, 2) + "\n");
console.log(JSON.stringify(results, null, 2));
for (const result of results) {
  const at = `${result.width}px`;
  assert(result.pass.ok, `${at}: Reach Pass without deciding reached with visible focus (${result.pass.reason ?? "ok"})`);
  assert(result.focus.tag === "button" && result.focus.text === "Pass privately", `${at}: focus ends on Pass privately (${result.focus.tag} ${result.focus.text})`);
  assert(result.focus.top >= 0 && result.focus.bottom <= result.focus.innerHeight, `${at}: Pass privately is visible in the viewport once the scroll settles`);
  assert.deepEqual(result.scan.fails, [], `${at}: no serious or critical axe failures`);
  assert.deepEqual(result.writes, [], `${at}: nothing was sent`);
  assert.deepEqual(result.pageErrors, [], `${at}: no page errors`);
}
