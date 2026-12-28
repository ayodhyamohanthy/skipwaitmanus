// COPY-ask-words-public (D-791): synthetic 1280/390 captures of /sign-in (seeker and referrer),
// /guidelines and /ask?post=123. Fictional fixtures only; every API response is intercepted here.
// Run from the repository root with no inherited secrets:
// env -i HOME="$HOME" PATH="$PATH" LANG=en_US.UTF-8 pnpm exec tsx design/goal-ui/captures/copy-ask-words-public/capture.mjs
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
const SEEKER = { id: 7, name: "Ada Byron", email: "ada@fixture.example", role: "user" };
const SETUP = { goal: "Actively looking", roles: [], level: "", links: [], city: "", countries: "", remote: true, visa: "No sponsorship needed", resume: { id: 77, fileName: "ada-resume.pdf" } };
const WIPRO = { slug: "wipro", name: "Wipro", initials: "W", industry: "Technology services", location: "Global", functions: ["Engineering"], blurb: "Fixture company.", domains: ["wipro.com"], openToReferrals: true };
const manifest = {
  kind: "synthetic-copy-ask-words-public-fixture", status: "running", startedAt: new Date().toISOString(),
  sourceCommit: execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim(),
  component: "client/src/pages/GoalSignIn.tsx, client/src/pages/Guidelines.tsx, client/src/pages/Ask.tsx, client/src/pages/explore/useAskComposer.tsx",
  safety: { configFile: false, envDir: false, syntheticAuth: true, liveProviders: false, productFlagChanged: false },
  scenarios: [], screenshots: [],
  unverified: ["Signed-in live identity or canonical release", "Actual server/storage/catalog lookup", "Screen-reader or axe audit", "Non-English and real-device/installed-app journeys"],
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
      const body = names.map(name => ({ result: { data: { json: name === "auth.me" ? SEEKER : null } } }));
      return json(200, url.searchParams.get("batch") ? body : body[0]);
    }
    if (url.pathname === "/api/companies") return json(200, { companies: [WIPRO], openCount: 1 });
    if (url.pathname === "/api/companies/wipro") return json(200, { company: WIPRO });
    if (url.pathname.endsWith("/opportunities")) return json(200, { opportunities: [] });
    if (url.pathname === "/api/company-referrals/quote") return json(200, { level: 1, cost: 1, totalAvailable: 4, shortfall: 0 });
    if (url.pathname === "/api/company-referrals/mine") return json(200, { requests: [] });
    if (url.pathname === "/api/company-referrals/access") return json(200, { verifiedCompanyAccess: false, workEmailDomain: null, companyName: null, companyInitials: null });
    if (url.pathname === "/api/company-demand") return json(200, { companies: [] });
    if (url.pathname === "/api/skippie/access") return json(200, { available: false });
    if (url.pathname === "/api/locations/default") return json(404, { error: "unavailable" });
    if (url.pathname === "/api/work-items") return json(200, { items: [] });
    if (url.pathname === "/api/seeker/verified-employers") return json(200, { employers: [] });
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
    if (url.pathname === "/api/trust/score-summary") return json(200, { enabled: false, referrer: null, seeker: null });
    if (url.pathname === "/api/chargebee/banded/offer") return json(200, { onSale: false });
    state.unmocked.push(`${method} ${url.pathname}`);
    return json(404, { error: "Fixture route not provided" });
  });
}

const SCENARIOS = [
  {
    id: "signin-default", path: "/sign-in", waitFor: "By continuing, you agree to the",
    mustContain: "By continuing, you agree to the",
    mustNotContain: ["send your ask", "every ask"],
  },
  {
    id: "signin-referrer", path: "/sign-in?passkeys=manage&intent=referrer", waitFor: "Help the right person in.",
    mustContain: "You choose every referral request.",
    mustNotContain: ["every ask"],
  },
  {
    id: "guidelines", path: "/guidelines", waitFor: "Guidelines",
    mustContain: "Don't send identical referral requests in bulk or follow up more than once if there's no reply.",
    mustNotContain: ["identical asks"],
  },
  {
    id: "ask-post", path: "/ask?post=123", waitFor: "Get referred.",
    mustContain: "The employee who posted this role sees your referral request first, for 48 hours. After that, other verified referrers at the company can pick it up.",
    mustNotContain: ["sees your ask first"],
  },
];

async function runScenario(scenario, viewport, origin) {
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
    await mockRoutes(context, { origin, unmocked: result.unmocked });
    await page.goto(`${origin}${scenario.path}`, { waitUntil: "domcontentloaded" });
    await page.getByText(scenario.waitFor, { exact: false }).first().waitFor();
    await page.evaluate(async () => { await document.fonts.ready; });
    const facts = await page.evaluate(({ mustContain, mustNotContain }) => {
      const text = document.body.innerText.replace(/\s+/g, " ");
      return {
        hasExpected: text.includes(mustContain),
        forbiddenPresent: mustNotContain.filter(phrase => text.includes(phrase)),
        overflowX: document.documentElement.scrollWidth > window.innerWidth,
        viewport: window.innerWidth,
        document: document.documentElement.scrollWidth,
      };
    }, scenario);
    result.facts = facts;
    assert.equal(facts.hasExpected, true, `${scenario.id}: expected copy missing`);
    assert.deepEqual(facts.forbiddenPresent, [], `${scenario.id}: forbidden wording present`);
    assert.equal(facts.overflowX, false, `${scenario.id}: no horizontal overflow`);
    const file = `${scenario.id}-${viewport.width}.png`;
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
  cacheDir = await mkdtemp(path.join(tmpdir(), "copy-ask-words-public-"));
  server = await createServer({
    configFile: path.join(root, "vite.config.ts"), mode: "production", envDir: cacheDir, envPrefix: "COPY_ASK_WORDS_PUBLIC_UNUSED_",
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
  for (const viewport of viewports) for (const scenario of SCENARIOS) await runScenario(scenario, viewport, `http://127.0.0.1:${address.port}`);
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
