#!/usr/bin/env node
// REASONS-coach-ui-qa (D-094/D-431) local pixel proof. Fictional fixtures only:
// no real account, no network beyond 127.0.0.1, no provider or production write.
// The shared source flag stays false; the helper Vite server exposes it only
// for `?coach-proof=on` requests. Run:
//   node design/goal-ui/captures/reasons-coach/capture.mjs
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const directory = fileURLToPath(new URL(".", import.meta.url));
const root = fileURLToPath(new URL("../../../../", import.meta.url));
const coachPath = resolve(root, "shared/reasonsCoach.ts");
const serverScript = resolve(directory, "vite-server.mjs");
const output = resolve(process.argv[2] || directory);
const sourceBefore = readFileSync(coachPath, "utf8");
assert.match(sourceBefore, /export const REASONS_COACH_ENABLED = false;/);
const REASONS = ["Led a checkout redesign that cut drop-off 18%.", "Shipped a design system used by 40 teams.", "Built the onboarding flow end to end."];
const WIPRO = { slug: "wipro", name: "Wipro", initials: "W", industry: "Technology services", location: "Global", functions: ["Engineering", "Data", "Operations"], blurb: "Local fixture company.", domains: ["wipro.com"], openToReferrals: true };
const SETUP = { goal: "Actively looking", roles: [], level: "", links: [], city: "", countries: "", remote: true, visa: "No sponsorship needed", resume: { id: 77, fileName: "ada-resume.pdf" } };
const SEEKER = { id: 7, name: "Ada Byron", email: "ada@fixture.example", role: "user" };
const CREATED = { requestId: 501, companyDomain: "wipro.com", coverageStatus: "visible", fastTrack: false, slots: { plan: "free", planLabel: "Free", open: 1, cap: 3, full: false, nextPlan: null } };

async function startServer() {
  const child = spawn(process.execPath, [serverScript], { cwd: root, stdio: ["ignore", "pipe", "pipe"] });
  let stderr = "";
  child.stderr?.on("data", chunk => { stderr += String(chunk); });
  const line = await new Promise((resolveLine, rejectLine) => {
    const timer = setTimeout(() => rejectLine(new Error(`proof server did not start: ${stderr}`)), 60_000);
    child.once("exit", code => { clearTimeout(timer); rejectLine(new Error(`proof server exited ${code}: ${stderr}`)); });
    const reader = createInterface({ input: child.stdout });
    reader.on("line", text => { if (!text.startsWith("READY ")) return; clearTimeout(timer); reader.close(); resolveLine(text); });
  });
  return { child, base: line.slice("READY ".length).trim() };
}

function stateOf(coachMode) {
  return { coachMode, coachRequests: [], sends: [], unmocked: [], pageErrors: [] };
}

async function mockRoutes(context, state) {
  await context.addInitScript(() => {
    try {
      localStorage.setItem("skipwait:cookie-consent", "essential");
      localStorage.setItem("sw:language-consent", "1");
    } catch { /* before the origin document exists */ }
  });
  await context.route("**/*", async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.hostname !== "127.0.0.1") return route.abort("blockedbyclient");
    if (!url.pathname.startsWith("/api/")) return route.continue();
    const method = request.method();
    const json = (status, body) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (url.pathname.startsWith("/api/trpc/")) {
      const names = url.pathname.slice("/api/trpc/".length).split(",");
      const body = names.map(name => ({ result: { data: { json: name === "auth.me" ? SEEKER : null } } }));
      return json(200, url.searchParams.get("batch") ? body : body[0]);
    }
    if (url.pathname === "/api/ask/reasons-coach" && method === "POST") {
      state.coachRequests.push({ key: request.headers()["idempotency-key"], body: JSON.parse(request.postData() ?? "{}") });
      if (state.coachMode === "unavailable") return json(503, { error: "Coaching is unavailable right now." });
      return json(200, { questions: ["Which result did you get there?"] });
    }
    if (url.pathname === "/api/company-referrals" && method === "POST") { state.sends.push(JSON.parse(request.postData() ?? "{}")); return json(200, CREATED); }
    if (url.pathname === "/api/companies") return json(200, { companies: [WIPRO], openCount: 1 });
    if (url.pathname === "/api/companies/wipro") return json(200, { company: WIPRO });
    if (url.pathname === "/api/companies/wipro/opportunities") return json(200, { opportunities: [] });
    if (url.pathname === "/api/company-referrals/quote") return json(200, { level: 1, cost: 1, totalAvailable: 4, shortfall: 0 });
    if (url.pathname === "/api/company-referrals/mine") return json(200, { requests: [] });
    if (url.pathname === "/api/company-referrals/access") return json(200, { verifiedCompanyAccess: false, workEmailDomain: null, companyName: null, companyInitials: null });
    if (url.pathname === "/api/company-demand") return json(200, { companies: [] });
    if (url.pathname === "/api/skippie/access") return json(200, { available: false });
    if (url.pathname === "/api/locations/default") return json(404, { error: "unavailable" });
    if (url.pathname === "/api/job-link/preview" && method === "POST") return json(404, { error: "preview unavailable" });
    if (url.pathname === "/api/work-items") return json(200, { items: [] });
    if (url.pathname === "/api/account/signup-language" && method === "POST") return route.fulfill({ status: 204, body: "" });
    if (url.pathname.startsWith("/api/credits/summary")) return json(200, { summary: { totalAvailable: 4 } });
    if (url.pathname === "/api/profile/setup") return json(200, SETUP);
    if (url.pathname === "/api/ask-drafts") return json(200, method === "GET" ? { draft: null } : { ok: true });
    if (url.pathname === "/api/company-response-time") return json(200, { version: 1, windowDays: 90, state: "insufficient" });
    if (url.pathname === "/api/notifications/unread-count") return json(200, { count: 0 });
    if (url.pathname === "/api/notifications") return json(200, { notifications: [], unreadCount: 0 });
    if (url.pathname === "/api/account/preferences") return json(200, { preferences: { timeZone: "UTC", dateFormat: "mdy", language: "en" } });
    if (url.pathname === "/api/auth/passkey/availability") return json(200, { available: false });
    if (url.pathname === "/api/auth/passkey/list") return json(200, { passkeys: [] });
    state.unmocked.push(`${method} ${url.pathname}`);
    return json(404, { error: "Fixture route not provided" });
  });
}

async function fillAsk(page) {
  const link = page.getByLabel("Job link");
  await link.fill("https://careers.wipro.com/jobs/1234567-product-designer");
  await link.blur();
  await page.getByPlaceholder(/One result/).fill(REASONS[0]);
  await page.getByPlaceholder(/Another result/).fill(REASONS[1]);
  await page.getByPlaceholder(/A third reason/).fill(REASONS[2]);
  await page.getByTestId("goal-verified-mark").waitFor();
}

const cases = [
  { name: "ask-off", width: 1280, mode: "off", path: "/ask?coach-proof=off", view: "ask" },
  { name: "ask-question", width: 1280, mode: "questions", path: "/ask?coach-proof=on", view: "ask" },
  { name: "ask-question", width: 390, mode: "questions", path: "/ask?coach-proof=on", view: "ask" },
  { name: "ask-help", width: 390, mode: "unavailable", path: "/ask?coach-proof=on", view: "ask" },
  { name: "drawer-question", width: 1280, mode: "questions", path: "/explore?coach-proof=on", view: "drawer" },
  { name: "drawer-question", width: 390, mode: "questions", path: "/explore?coach-proof=on", view: "drawer" },
];

mkdirSync(output, { recursive: true });
const { child, base } = await startServer();
const browser = await chromium.launch({ headless: true });
const report = {
  note: "Fictional local fixtures with the switch forced on in a test-only Vite transform; not production data, not live acceptance.",
  sourceCommit: execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim(),
  productionFlagFalse: true,
  sourceHash: createHash("sha256").update(sourceBefore).digest("hex"),
  browser: browser.version(),
  captures: [],
  cases: [],
};
try {
  for (const item of cases) {
    const state = stateOf(item.mode === "unavailable" ? "unavailable" : "questions");
    const context = await browser.newContext({ viewport: { width: item.width, height: item.width === 1280 ? 800 : 844 }, locale: "en-US", timezoneId: "UTC", reducedMotion: "reduce", serviceWorkers: "block" });
    try {
      await mockRoutes(context, state);
      const page = await context.newPage();
      page.on("pageerror", error => state.pageErrors.push(error.message));
      await page.goto(`${base}${item.path}`, { waitUntil: "domcontentloaded" });
      if (item.view === "drawer") {
        await page.getByRole("link", { name: /Wipro/ }).first().click();
        await page.getByRole("button", { name: "Send referral request" }).waitFor();
      } else {
        await page.getByRole("heading", { name: "Get referred." }).waitFor();
      }
      await fillAsk(page);
      if (item.mode === "off") {
        assert.equal(await page.getByRole("button", { name: "Sharpen this" }).count(), 0);
      } else {
        await page.getByRole("button", { name: "Sharpen this" }).click();
        if (item.mode === "unavailable") await page.getByText("Three reasons, up to 140 characters each. One specific result beats a list of skills.").waitFor();
        else await page.getByText("Which result did you get there?").waitFor();
      }
      await page.evaluate(() => document.fonts.ready);
      await page.evaluate(() => window.scrollTo(0, 0));
      const overflow = await page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - innerWidth);
      assert.ok(overflow <= 0, `${item.name}-${item.width}: horizontal overflow ${overflow}`);
      const file = `${item.name}-${item.width}.png`;
      const bytes = await page.screenshot({ path: resolve(output, file), fullPage: true, animations: "disabled" });
      report.captures.push({
        name: file, state: item.name, width: item.width, height: bytes.readUInt32BE(20), horizontalOverflow: overflow,
        sha256: createHash("sha256").update(bytes).digest("hex"),
      });
      report.cases.push({
        name: `${item.name}-${item.width}`, coachRequests: state.coachRequests.length,
        coachKeyIsUuid: state.coachRequests.every(request => /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(request.key ?? "")),
        coachBodyExact: state.coachRequests.every(request => JSON.stringify(request.body) === JSON.stringify({ reasons: REASONS, companyName: "Wipro" })),
        writes: state.sends.length, unmocked: [...new Set(state.unmocked)], pageErrors: state.pageErrors,
      });
      assert.deepEqual(state.unmocked, [], `${item.name}-${item.width}: unmocked fixture calls`);
      assert.deepEqual(state.pageErrors, [], `${item.name}-${item.width}: page errors`);
      assert.equal(state.sends.length, 0, `${item.name}-${item.width}: no production write`);
      if (item.mode !== "off") {
        assert.equal(state.coachRequests.length, 1);
        assert.match(state.coachRequests[0].key, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
        assert.deepEqual(state.coachRequests[0].body, { reasons: REASONS, companyName: "Wipro" });
      }
    } finally { await context.close(); }
  }
  assert.equal(readFileSync(coachPath, "utf8"), sourceBefore);
  assert.match(readFileSync(coachPath, "utf8"), /export const REASONS_COACH_ENABLED = false;/);
  report.captures.sort((left, right) => left.name.localeCompare(right.name));
} finally {
  await browser.close();
  child.kill("SIGTERM");
  await new Promise(resolveExit => {
    const timer = setTimeout(() => { child.kill("SIGKILL"); resolveExit(undefined); }, 5_000);
    child.once("exit", () => { clearTimeout(timer); resolveExit(undefined); });
  });
}
const text = `${JSON.stringify(report, null, 2)}\n`;
const { writeFileSync } = await import("node:fs");
writeFileSync(resolve(output, "local-proof.json"), text);
console.log(JSON.stringify({ captures: report.captures.length, cases: report.cases.map(item => item.name), browser: report.browser, sourceCommit: report.sourceCommit }));
