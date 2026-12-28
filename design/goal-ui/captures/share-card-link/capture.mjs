// SHARE-card-link (D-1250): 1280/390/320 captures of the seeker win card's four link states on the built app:
// off, on, turned off and offline. Every /api call is answered by this script; no backend, sign-in, real account
// or production data is involved. It also records document and card overflow and a local axe pass per screen.
//
// Reproduce: VITE_SHARE_WIN_CARD=true pnpm build && node design/goal-ui/captures/share-card-link/capture.mjs
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { chromium } from "playwright";
import AxeBuilder from "@axe-core/playwright";
import { WCAG_TAGS, summarizeScan } from "../../../../scripts/liveQaA11y.mjs";

const root = resolve(import.meta.dirname, "../../../..");
const publicRoot = join(root, "dist/public");
const outDir = import.meta.dirname;
assert.ok(existsSync(join(publicRoot, "index.html")), "Run `pnpm build` before this capture.");

const NAME = "Meera Iyer";
const COMPANY = { domain: "acme.com", name: "Quillmint", initials: "Q" };
const USER = { id: 11, name: NAME, email: "meera.iyer@example.com", role: "user" };
const SIGNED_IN = { openId: "fixture-meera", loginMethod: "fixture", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z", lastSignedIn: "2026-12-25T04:30:00.000Z", ...USER };
const ACCESS = { verifiedCompanyAccess: true, workEmailDomain: COMPANY.domain, companyName: COMPANY.name, companyInitials: COMPANY.initials };
const SHARE_TOKEN = "0123456789abcdef0123456789abcdef";
const SHARE_URL = `https://skipwait.me/share-card/${SHARE_TOKEN}`;
const REQUEST_ID = 601;
const SEEKER_ROW = {
  id: REQUEST_ID, title: "Product Designer", pitch: "I have led two end-to-end redesigns.", targetRoleUrl: "https://careers.acme.com/jobs/design",
  companyDomain: COMPANY.domain, companyName: COMPANY.name, companyInitials: COMPANY.initials, jobFunction: "design",
  status: "approved", referrerId: 77, referrerName: "Priya Nair", referrerTitle: "Staff Designer", referrerMessage: "Happy to help.",
  referrerMessageFromApi: undefined, createdAt: "2026-12-01T08:00:00.000Z", attachmentCount: 0, heldForReferrer: false,
  unclaimedAssignment: false, queueStatus: null, passedAt: null,
};

const mime = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".woff2": "font/woff2", ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp", ".ico": "image/x-icon", ".xml": "application/xml", ".txt": "text/plain; charset=utf-8", ".webmanifest": "application/manifest+json" };
const server = createServer((req, res) => {
  const url = new URL(req.url, "http://127.0.0.1");
  let file = join(publicRoot, decodeURIComponent(url.pathname));
  if (!existsSync(file) || statSync(file).isDirectory()) {
    if (extname(url.pathname)) { res.writeHead(404).end(); return; }
    file = join(publicRoot, "index.html");
  }
  if (!existsSync(file)) { res.writeHead(404).end(); return; }
  res.writeHead(200, { "Content-Type": mime[extname(file)] ?? "application/octet-stream" }).end(readFileSync(file));
});
await new Promise(done => server.listen(0, "127.0.0.1", done));
const origin = `http://127.0.0.1:${server.address().port}`;

const scenarios = [
  { id: "off", initialActive: false, offline: false },
  { id: "on", initialActive: true, offline: false },
  { id: "turned-off", initialActive: true, offline: false, action: "turn-off" },
  { id: "offline", initialActive: false, offline: true },
];

const browser = await chromium.launch();
const report = [];

async function capture(scenario, width, height) {
  const context = await browser.newContext({
    viewport: { width, height }, deviceScaleFactor: width <= 390 ? 2 : 1, isMobile: width <= 390, hasTouch: width <= 390,
    locale: "en-US", timezoneId: "Asia/Kolkata", reducedMotion: "reduce", colorScheme: "light", serviceWorkers: "block",
  });
  await context.addInitScript(() => {
    try {
      localStorage.setItem("skipwait:cookie-consent", "essential");
      localStorage.setItem("sw:language-consent", "1");
      sessionStorage.setItem("skipwait_signed_in_welcome_v1", "11");
    } catch { /* initial opaque document */ }
    window.__copiedTexts = [];
    Object.defineProperty(Navigator.prototype, "clipboard", { configurable: true, get: () => ({ writeText: async text => { window.__copiedTexts.push(String(text)); } }) });
  }, null);
  if (scenario.offline) await context.addInitScript(() => { Object.defineProperty(Navigator.prototype, "onLine", { configurable: true, get: () => false }); });
  const page = await context.newPage();
  const unmocked = [];
  const failed = [];
  const pageErrors = [];
  const consoleErrors = [];
  const consoleNotices = [];
  let active = scenario.initialActive;
  page.on("pageerror", error => pageErrors.push(String(error)));
  page.on("requestfailed", request => { if (!request.url().startsWith(origin)) failed.push(request.url()); });
  page.on("console", message => {
    if (message.type() !== "error") return;
    const text = message.text().slice(0, 240);
    if (text.includes("VITE_WORKOS_CLIENT_ID is not set")) consoleNotices.push(text);
    // External requests (analytics/fonts) are blocked by the loopback fixture; that is not a product error.
    else if (text.includes("Failed to load resource: net::ERR_FAILED") && failed.length) consoleNotices.push(text);
    else consoleErrors.push(text);
  });
  await context.route("**/*", route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin) return route.abort();
    if (!url.pathname.startsWith("/api/")) return route.continue();
    const method = request.method();
    if (url.pathname.startsWith("/api/trpc/")) {
      const names = url.pathname.slice("/api/trpc/".length).split(",");
      const body = names.map(name => ({ result: { data: { json: name === "auth.me" ? SIGNED_IN : null } } }));
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(url.searchParams.get("batch") ? body : body[0]) });
    }
    const json = (value, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(value) });
    if (url.pathname === `/api/referral-share-cards/${REQUEST_ID}`) {
      if (method === "POST") { active = true; return json({ shareToken: SHARE_TOKEN, shareUrl: SHARE_URL, companyDomain: COMPANY.domain, status: "accepted" }, 201); }
      if (method === "DELETE") { active = false; return json({ revoked: true }); }
      return json({ active, shareUrl: active ? SHARE_URL : null });
    }
    if (url.pathname === "/api/company-referrals/access") return json(ACCESS);
    if (url.pathname === "/api/company-referrals/mine") return json({ requests: [SEEKER_ROW] });
    if (url.pathname === `/api/company-referrals/${REQUEST_ID}/conversation`) return json({ messages: [], referenceId: null });
    if (url.pathname === `/api/company-referrals/${REQUEST_ID}`) return json({ request: SEEKER_ROW });
    if (url.pathname === "/api/notifications") return json({ notifications: [], unreadCount: 0 });
    if (url.pathname === "/api/auth/device-auto-prompt/availability") return json({ enabled: false, oneTap: false });
    if (url.pathname === "/api/account/preferences") return json({});
    if (url.pathname === "/api/account/signup-language") return json({ language: "en" });
    if (url.pathname === "/api/chargebee/banded/offer") return json({ onSale: false });
    if (url.pathname.startsWith("/api/credits/summary")) return json({ summary: { totalAvailable: 4, plan: "free" } });
    if (url.pathname.startsWith("/api/account/both-roles-prompt")) return json({ show: false });
    unmocked.push(`${method} ${url.pathname}${url.search}`);
    return json({});
  });
  await page.goto(`${origin}/conversation/${REQUEST_ID}`, { waitUntil: "domcontentloaded", timeout: 60_000 });
  const card = page.getByTestId("share-win-card");
  await card.waitFor({ state: "visible", timeout: 30_000 });

  const linkNote = "Copying makes a link that shows only the company and that your request was accepted. Turn it off any time.";
  if (scenario.action === "turn-off") {
    await page.getByRole("button", { name: "Turn off link" }).waitFor({ state: "visible", timeout: 30_000 });
    await page.getByRole("button", { name: "Turn off link" }).click();
    await page.getByRole("status").filter({ hasText: "Link turned off. Anyone opening it now sees a private link." }).waitFor({ state: "visible", timeout: 30_000 });
  }
  if (scenario.id === "off") {
    await page.getByText(linkNote).waitFor({ state: "visible", timeout: 30_000 });
  }
  if (scenario.id === "on") {
    await page.getByRole("status").filter({ hasText: "Link on" }).waitFor({ state: "visible", timeout: 30_000 });
    await page.getByRole("button", { name: "Turn off link" }).waitFor({ state: "visible", timeout: 30_000 });
  }
  if (scenario.offline) {
    await page.getByRole("status").filter({ hasText: "Reconnect to make a link" }).waitFor({ state: "visible", timeout: 30_000 });
    // The plain text copy still works offline; only the link actions wait for a connection.
    await page.getByRole("button", { name: "Copy card as text" }).click();
    await page.waitForFunction(() => Array.isArray(window.__copiedTexts) && window.__copiedTexts.length > 0, null, { timeout: 10_000 });
  }
  await page.waitForTimeout(500);

  const facts = await page.evaluate(() => {
    const element = document.querySelector('[data-testid="share-win-card"]');
    const text = document.body.innerText;
    return {
      text: element?.textContent ?? "",
      overflowX: document.documentElement.scrollWidth > window.innerWidth,
      cardOverflowX: Boolean(element && element.scrollWidth > element.clientWidth),
      viewport: window.innerWidth,
      document: document.documentElement.scrollWidth,
      buttons: [...(element?.querySelectorAll("button") ?? [])].map(button => ({ name: (button.textContent ?? "").trim(), disabled: button.getAttribute("aria-disabled") === "true" })),
      copied: Array.isArray(window.__copiedTexts) ? window.__copiedTexts : [],
    };
  });
  if (facts.overflowX || facts.cardOverflowX) throw new Error(`${scenario.id} @${width}: horizontal overflow document=${facts.document}/${facts.viewport} card=${facts.cardOverflowX}`);
  if (facts.text.includes("Priya") || facts.text.includes("Nair") || facts.text.includes("Staff Designer")) throw new Error(`${scenario.id} @${width}: the card names the referrer`);
  if (scenario.id === "offline") {
    if (!facts.copied.some(text => text.includes(COMPANY.name) && text.includes("Accepted"))) {
      throw new Error(`${scenario.id} @${width}: plain text copy did not work offline: ${JSON.stringify(facts.copied)}`);
    }
  }

  const axeReport = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  const scan = summarizeScan({ route: `/conversation/${REQUEST_ID}`, width, violations: axeReport.violations });
  const file = `${scenario.id}-${width}.png`;
  await card.screenshot({ path: join(outDir, file), animations: "disabled" });

  if (scenario.id === "off") {
    // After the off-state capture, copying makes the link through the POST and copies LinkedIn text ending in it.
    await page.getByRole("button", { name: "Copy for LinkedIn" }).click();
    await page.getByRole("status").filter({ hasText: "Link on" }).waitFor({ state: "visible", timeout: 30_000 });
    const afterCopy = await page.evaluate(() => ({ copied: Array.isArray(window.__copiedTexts) ? window.__copiedTexts : [], text: document.querySelector('[data-testid="share-win-card"]')?.textContent ?? "" }));
    if (!afterCopy.copied.some(text => text.split("\n").at(-1) === SHARE_URL)) throw new Error(`${scenario.id} @${width}: LinkedIn copy did not end in the share link: ${JSON.stringify(afterCopy.copied)}`);
    if (!(await page.getByRole("button", { name: "Turn off link" }).isVisible())) throw new Error(`${scenario.id} @${width}: Turn off link missing after copy`);
    facts.afterCopy = { copied: afterCopy.copied, linkOnShown: afterCopy.text.includes("Link on") };
  }

  report.push({ scenario: scenario.id, width, file, facts: { ...facts, text: undefined, copied: undefined }, axe: { fails: scan.fails, findings: scan.findings, violations: scan.violations }, unmocked, externalBlocked: failed, pageErrors, consoleErrors, consoleNotices });
  console.log(`${scenario.id} @${width}: overflow=${facts.document}/${facts.viewport} card=${facts.cardOverflowX} axe=${scan.fails.length}/${scan.violations.length} unmocked=${unmocked.length} errors=${pageErrors.length}/${consoleErrors.length}`);
  await context.close();
}

mkdirSync(outDir, { recursive: true });
try {
  for (const [width, height] of [[1280, 900], [390, 844], [320, 700]]) {
    for (const scenario of scenarios) await capture(scenario, width, height);
  }
} finally {
  await browser.close();
  await new Promise(done => server.close(done));
}
writeFileSync(join(outDir, "manifest.json"), `${JSON.stringify({ kind: "synthetic-share-card-link-fixture", generatedAt: new Date().toISOString(), captures: report }, null, 2)}\n`);
const problems = report.flatMap(sample => [
  ...(sample.axe.fails.length ? [`${sample.scenario}@${sample.width}: axe serious/critical: ${sample.axe.fails.join("; ")}`] : []),
  ...(sample.facts.overflowX || sample.facts.cardOverflowX ? [`${sample.scenario}@${sample.width}: horizontal overflow`] : []),
  ...(sample.pageErrors.length ? [`${sample.scenario}@${sample.width}: page errors ${sample.pageErrors.join(" | ")}`] : []),
]);
if (problems.length) { console.error(`FAIL: ${problems.join(" | ")}`); process.exitCode = 1; }
