// ADMIN-sandbox-ask-release (D-801): synthetic 1280/390 captures of the admin support view's
// "Try this in the sandbox" control — enabled when the request has a job link, disabled with the
// truthful no-link reason when it has none. Fictional fixtures only; every API response is
// intercepted here. Run from the repository root with no inherited secrets:
// env -i HOME="$HOME" PATH="$PATH" LANG=en_US.UTF-8 pnpm exec tsx design/goal-ui/captures/admin-sandbox-ask-release/capture.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { createServer } from "vite";

const folder = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(folder, "../../../..");
const relativeFolder = path.relative(root, folder).split(path.sep).join("/");
const viewports = [{ width: 1280, height: 900 }, { width: 390, height: 844 }];
const ADMIN = { id: 1, name: "Admin Fixture", email: "admin@fixture.example", role: "admin" };
const STALE = "Sandbox requests arrive with QA-sandbox-requests";
const NO_LINK_REASON = "This request has no job link to open.";

const request = (over = {}) => ({
  id: 41, title: "Backend engineer", companyDomain: "example.test", targetRoleUrl: "https://example.test/jobs/1",
  status: "pending", waitingForCoverage: false, referrerId: null,
  createdAt: "2026-11-20T10:00:00.000Z", updatedAt: "2026-11-21T10:00:00.000Z",
  state: { label: "Privately routed", reason: "It remains private while a verified employee decides whether to claim it." },
  timeline: [{ id: 410, action: "created", fromStatus: "none", resultingStatus: "pending", role: "seeker", createdAt: "2026-11-20T10:00:00.000Z" }],
  sandbox: { available: true, companySlug: "example.test", targetRoleUrl: "https://example.test/jobs/1" },
  ...over,
});

const view = (requests) => ({
  account: {
    id: 7, email: "person7@example.test", name: "Person Seven", role: "user", accountType: "job_seeker", company: null,
    createdAt: "2026-11-01T00:00:00.000Z", suspended: false, canonicalPersonId: 17,
    workEmailVerifiedAt: null, workEmailDomain: null, signInMethods: ["workos"],
    aliases: [{ provider: "workos", email: "person7@example.test", verifiedAt: "2026-11-01T00:00:00.000Z" }],
  },
  wallet: {
    role: "job_seeker", plan: "free", totalAvailable: 2, monthlyCreditsRemaining: 2, purchasedCreditsRemaining: 0,
    promoCreditsRemaining: 0, subscriptionStatus: null, subscriptionCurrentTermEnd: null, cardValidated: false,
    freeCreditsLocked: false,
    ledger: [{ id: 91, kind: "spend", credits: -1, bucket: "monthly", createdAt: "2026-11-20T10:00:00.000Z" }],
  },
  checkoutIntents: [],
  referrer: null,
  blocks: [],
  requests,
  activity: [{ id: 501, action: "company_referral.company_cap_reached", outcome: "denied", metadata: null, createdAt: "2026-11-24T09:00:00.000Z" }],
  newestFailures: [{
    id: 501, action: "company_referral.company_cap_reached", outcome: "denied", metadata: null, createdAt: "2026-11-24T09:00:00.000Z",
    cause: { cause: "Send was blocked: this person already has two open referral requests at that company.", fix: "Wait for one of those requests to be decided, or withdraw one.", adminAction: { label: "Open the activity log", href: "/admin/activity" } },
  }],
});

const SCENARIOS = [
  { id: "enabled", view: view([request()]), enabled: true, file: "admin-sandbox-enabled" },
  {
    id: "no-link",
    view: view([request({ targetRoleUrl: null, sandbox: { available: false, companySlug: "example.test", targetRoleUrl: null } })]),
    enabled: false,
    file: "admin-sandbox-no-link",
  },
];

const manifest = {
  kind: "synthetic-admin-sandbox-ask-release-fixture", status: "running", startedAt: new Date().toISOString(),
  sourceCommit: execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim(),
  component: "client/src/pages/goal/admin/GoalAdminSupport.tsx, shared/adminSupport.ts",
  safety: { configFile: false, envDir: false, syntheticAuth: true, liveProviders: false, productFlagChanged: false },
  scenarios: [], screenshots: [],
  unverified: ["Signed-in live admin session or canonical release", "Actual server/database lookup", "Screen-reader or axe audit", "Non-English and real-device/installed-app journeys"],
};
let server;
let browser;
let cacheDir;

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
    if (url.origin !== state.origin) return route.abort("blockedbyclient");
    if (!url.pathname.startsWith("/api/")) return route.continue();
    const method = request.method();
    const json = (status, body) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (url.pathname.startsWith("/api/trpc/")) {
      const names = url.pathname.slice("/api/trpc/".length).split(",");
      const body = names.map(name => ({ result: { data: { json: name === "auth.me" ? ADMIN : null } } }));
      return json(200, url.searchParams.get("batch") ? body : body[0]);
    }
    if (url.pathname === "/api/admin/users/7/support") return json(200, state.view);
    if (url.pathname === "/api/account/preferences") return json(200, { preferences: { timeZone: "UTC", dateFormat: "mdy", language: "en" } });
    if (url.pathname === "/api/notifications/unread-count") return json(200, { count: 0 });
    if (url.pathname === "/api/notifications") return json(200, { notifications: [], unreadCount: 0 });
    if (url.pathname === "/api/auth/passkey/availability") return json(200, { available: false });
    if (url.pathname === "/api/auth/passkey/list") return json(200, { passkeys: [] });
    if (url.pathname === "/api/trust/score-summary") return json(200, { enabled: false, referrer: null, seeker: null });
    if (url.pathname === "/api/chargebee/banded/offer") return json(200, { onSale: false });
    if (url.pathname === "/api/skippie/access") return json(200, { available: false });
    if (url.pathname === "/api/locations/default") return json(404, { error: "unavailable" });
    if (url.pathname === "/api/work-items") return json(200, { items: [] });
    if (url.pathname === "/api/seeker/verified-employers") return json(200, { employers: [] });
    if (url.pathname === "/api/credits/summary") return json(200, { summary: { totalAvailable: 4 } });
    if (url.pathname === "/api/profile/setup") return json(200, { goal: "Actively looking", roles: [], level: "", links: [], city: "", countries: "", remote: true, visa: "No sponsorship needed", resume: null });
    if (url.pathname === "/api/ask-drafts") return json(200, method === "GET" ? { draft: null } : { ok: true });
    if (url.pathname === "/api/company-response-time") return json(200, { version: 1, windowDays: 90, state: "insufficient" });
    if (url.pathname === "/api/account/signup-language" && method === "POST") return route.fulfill({ status: 204, body: "" });
    if (url.pathname === "/api/companies") return json(200, { companies: [], openCount: 0 });
    if (url.pathname === "/api/company-referrals/quote") return json(200, { level: 1, cost: 1, totalAvailable: 4, shortfall: 0 });
    if (url.pathname === "/api/company-referrals/mine") return json(200, { requests: [] });
    if (url.pathname === "/api/company-referrals/access") return json(200, { verifiedCompanyAccess: false, workEmailDomain: null, companyName: null, companyInitials: null });
    if (url.pathname === "/api/company-demand") return json(200, { companies: [] });
    state.unmocked.push(`${method} ${url.pathname}`);
    return json(404, { error: "Fixture route not provided" });
  });
}

async function runScenario(viewport, scenario, origin) {
  const result = { scenario: scenario.id, viewport, status: "running", facts: null, unmocked: [], pageErrors: [], unexpectedConsoleErrors: [] };
  manifest.scenarios.push(result);
  const context = await browser.newContext({ viewport, locale: "en-US", timezoneId: "UTC", reducedMotion: "reduce", serviceWorkers: "block" });
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  page.on("console", message => {
    if (message.type() !== "error") return;
    const text = message.text();
    if (text.includes("VITE_WORKOS_CLIENT_ID is not set")) return;
    result.unexpectedConsoleErrors.push(text);
  });
  page.on("pageerror", error => result.pageErrors.push(error.message));
  try {
    await mockRoutes(context, { origin, view: scenario.view, unmocked: result.unmocked });
    await page.goto(`${origin}/admin/users/7/support`, { waitUntil: "domcontentloaded" });
    const control = page.getByRole("button", { name: "Try this in the sandbox" });
    await control.waitFor();
    await page.evaluate(async () => { await document.fonts.ready; });
    const facts = await page.evaluate(() => {
      const text = document.body.innerText;
      const button = Array.from(document.querySelectorAll("button")).find(el => (el.textContent || "").includes("Try this in the sandbox"));
      return {
        hasStaleSentence: text.includes("Sandbox requests arrive with QA-sandbox-requests"),
        hasNoLinkReason: text.includes("This request has no job link to open."),
        disabled: button?.getAttribute("aria-disabled") === "true",
        overflowX: document.documentElement.scrollWidth > window.innerWidth,
        viewport: window.innerWidth,
        document: document.documentElement.scrollWidth,
      };
    });
    result.facts = facts;
    assert.equal(facts.hasStaleSentence, false, "the stale QA-sandbox-requests sentence must be gone");
    assert.equal(facts.disabled, !scenario.enabled, scenario.enabled ? "the control is enabled with a job link" : "the control is disabled without a job link");
    assert.equal(facts.hasNoLinkReason, !scenario.enabled, scenario.enabled ? "no no-link reason when the request has a link" : "the truthful no-link reason shows");
    assert.equal(facts.overflowX, false, "no horizontal overflow");
    const file = `${scenario.file}-${viewport.width}.png`;
    await page.screenshot({ path: path.join(folder, file), fullPage: true, animations: "disabled" });
    manifest.screenshots.push(`${relativeFolder}/${file}`);
    assert.equal(result.unmocked.length, 0, `unmocked API calls: ${JSON.stringify(result.unmocked)}`);
    assert.equal(result.pageErrors.length, 0, `page errors: ${JSON.stringify(result.pageErrors)}`);
    assert.equal(result.unexpectedConsoleErrors.length, 0, `console errors: ${JSON.stringify(result.unexpectedConsoleErrors)}`);
    result.status = "passed";
  } catch (error) {
    result.status = "failed";
    result.error = error instanceof Error ? error.message : String(error);
    throw error;
  } finally { await context.close(); }
}

try {
  assert.ok(!Object.keys(process.env).some(key => /(?:SECRET|TOKEN|API_KEY|DATABASE_URL|^VITE_|^WORKOS_)/i.test(key)), "Run with env -i: inherited provider/config values are forbidden");
  await mkdir(tmpdir(), { recursive: true });
  cacheDir = await mkdtemp(path.join(tmpdir(), "admin-sandbox-ask-release-"));
  server = await createServer({
    configFile: path.join(root, "vite.config.ts"), mode: "production", envDir: cacheDir, envPrefix: "ADMIN_SANDBOX_ASK_RELEASE_UNUSED_",
    cacheDir: path.join(cacheDir, "vite-cache"),
    define: {
      "import.meta.env.VITE_WORKOS_CLIENT_ID": JSON.stringify(""),
      "import.meta.env.VITE_CLARITY_PROJECT_ID": JSON.stringify(""),
      "import.meta.env.VITE_SENTRY_DSN": JSON.stringify(""),
    },
    server: { host: "127.0.0.1", port: 0, strictPort: true, open: false, hmr: false, fs: { allow: [root, realpathSync(path.join(root, "node_modules"))] } },
  });
  await server.listen();
  const address = server.httpServer?.address();
  assert.ok(address && typeof address !== "string" && address.address === "127.0.0.1");
  browser = await chromium.launch({ headless: true, args: ["--disable-background-networking", "--disable-component-update", "--disable-domain-reliability"] });
  manifest.browser = browser.version();
  for (const viewport of viewports) for (const scenario of SCENARIOS) await runScenario(viewport, scenario, `http://127.0.0.1:${address.port}`);
  manifest.status = "passed";
} catch (error) {
  manifest.status = "failed";
  manifest.error = error instanceof Error ? error.message : String(error);
  process.exitCode = 1;
} finally {
  await browser?.close();
  await server?.close();
  if (cacheDir) await rm(cacheDir, { recursive: true, force: true });
  manifest.finishedAt = new Date().toISOString();
  await writeFile(path.join(folder, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(JSON.stringify({ status: manifest.status, scenarios: manifest.scenarios.length, screenshots: manifest.screenshots.length, manifest: `${relativeFolder}/manifest.json`, error: manifest.error ?? null }, null, 2));
}
