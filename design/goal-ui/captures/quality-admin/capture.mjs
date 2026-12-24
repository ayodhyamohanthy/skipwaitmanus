// QUALITY-admin-10-evidence local sandbox capture (D-528, D-437).
// Runs against a built app and the isolated local e2e database with the seeded
// administrator session. Read-only: navigates every audited admin route at
// 1280 and 390, records screenshots, axe WCAG 2.2 AA, primary-name checks,
// document/h1/landmark/overflow facts and read-only network failures.
// Repro (export ADMIN_SMOKE_SECRET to a local e2e fixture value first):
//   E2E_DATABASE_URL=mysql://root:e2e@127.0.0.1:3306/skipwait_adminqa \
//   E2E_PORT=3106 BONUS_PAGES_ENABLED=true ENABLE_ADMIN_SMOKE_FIXTURE=true \
//   ADMIN_SMOKE_SECRET=$ADMIN_SMOKE_SECRET \
//     node scripts/e2e-server.mjs start
//   node design/goal-ui/captures/quality-admin/capture.mjs
import { chromium } from "playwright";
import AxeBuilder from "@axe-core/playwright";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WCAG_TAGS, primaryNameProblems, summarizeScan } from "../../../../scripts/liveQaA11y.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../../..");
const base = process.env.QUALITY_ADMIN_BASE || "http://localhost:3106";
const outDir = path.join(here, "captures-20261218");
mkdirSync(outDir, { recursive: true });

const seed = JSON.parse(readFileSync(path.join(root, "e2e/.auth/seed.json"), "utf8"));
const cookie = process.env.QUALITY_ADMIN_COOKIE || seed.accounts["qa.admin@example.com"];
if (!cookie) throw new Error("No administrator session: run scripts/e2e-server.mjs start first or set QUALITY_ADMIN_COOKIE");
const authHeaders = { cookie: `app_session_id=${cookie}` };

async function getJson(pathname) {
  const response = await fetch(`${base}${pathname}`, { headers: authHeaders });
  return { status: response.status, body: await response.json().catch(() => ({})) };
}
const users = await getJson("/api/admin/users?limit=100");
const seeker = (users.body.users || []).find(user => user.email === "qa.seeker@example.com") || (users.body.users || [])[0];
const queue = await getJson("/api/admin/approval-queue?limit=250");
const queueItem = (queue.body.items || [])[0] || { kind: "employer_application", id: 1 };
const recordPath = `/admin/approvals/${queueItem.kind}/${queueItem.id}`;

export const ROUTES = [
  { slug: "admin", path: "/admin" },
  { slug: "admin-review", path: "/admin-review" },
  { slug: "admin-partners", path: "/admin/partners" },
  { slug: "admin-bonuses", path: "/admin/bonuses" },
  { slug: "admin-activity", path: "/admin/activity" },
  { slug: "admin-approvals", path: "/admin/approvals" },
  { slug: "admin-approval-record", path: recordPath },
  { slug: "admin-payments", path: "/admin/payments" },
  { slug: "admin-catalog-sync", path: "/admin/catalog-sync" },
  { slug: "admin-privacy-requests", path: "/admin/privacy-requests" },
  { slug: "admin-flow-health", path: "/admin/flow-health" },
  { slug: "admin-token-recovery", path: "/admin/token-recovery" },
  { slug: "admin-users", path: "/admin/users" },
  { slug: "admin-user-support", path: `/admin/users/${seeker?.id ?? 1}/support` },
  { slug: "admin-schema", path: "/admin/schema" },
  { slug: "admin-smoke", path: "/admin/smoke" },
  { slug: "admin-money-check", path: "/admin/money-check" },
  { slug: "admin-skippie", path: "/admin/skippie" },
  { slug: "admin-feedback", path: "/admin/feedback" },
  { slug: "admin-open-referrals", path: "/admin/open-referrals" },
];
const WIDTHS = [1280, 390];
const report = { capturedAt: new Date().toISOString(), base, release: { app: process.env.QUALITY_ADMIN_RELEASE || "local build" }, seedAdmin: "seeded local administrator", recordPath, routes: [] };

const browser = await chromium.launch({ headless: true });
try {
  for (const width of WIDTHS) {
    const height = width === 390 ? 844 : 900;
    for (const route of ROUTES) {
      const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, locale: "en-US", timezoneId: "UTC", reducedMotion: "reduce", serviceWorkers: "block" });
      await context.addCookies([{ name: "app_session_id", value: cookie, url: base, httpOnly: true, sameSite: "Lax" }]);
      const page = await context.newPage();
      const pageErrors = [];
      const consoleErrors = [];
      const failedRequests = [];
      page.on("pageerror", error => pageErrors.push(error.message.slice(0, 220)));
      page.on("console", message => { if (message.type() === "error") consoleErrors.push(message.text().slice(0, 220)); });
      page.on("response", response => { if (response.status() >= 400 && response.url().includes("/api/")) failedRequests.push(`${response.status()} ${new URL(response.url()).pathname}`); });
      let status = null;
      let navigationError = null;
      try {
        const response = await page.goto(`${base}${route.path}`, { waitUntil: "domcontentloaded", timeout: 30_000 });
        status = response?.status() ?? null;
        await page.locator("h1").first().waitFor({ state: "visible", timeout: 15_000 });
      } catch (error) { navigationError = error instanceof Error ? error.message.slice(0, 180) : "navigation failed"; }
      await page.waitForLoadState("networkidle", { timeout: 6_000 }).catch(() => {});
      await page.waitForTimeout(500);
      await page.evaluate(() => document.fonts.ready.catch(() => undefined));
      const facts = await page.evaluate(() => {
        const visible = element => { const style = getComputedStyle(element); const rect = element.getBoundingClientRect(); return style.display !== "none" && style.visibility !== "hidden" && rect.width > 0 && rect.height > 0; };
        const h1s = [...document.querySelectorAll("h1")].map(node => (node.textContent ?? "").replace(/\s+/g, " ").trim());
        const kickers = [...document.querySelectorAll("main p, main h2, main h3")].map(node => (node.textContent ?? "").replace(/\s+/g, " ").trim()).filter(Boolean).slice(0, 40);
        const buttons = [...document.querySelectorAll("button, a[href], input, select, textarea")].filter(visible).length;
        return {
          title: document.title,
          h1: h1s,
          h1Count: h1s.length,
          mainCount: document.querySelectorAll("main").length,
          goalPage: document.querySelector("[data-goal-page]")?.getAttribute("data-goal-page") ?? null,
          screen: document.querySelector("[data-skipwait-screen]")?.getAttribute("data-skipwait-screen") ?? null,
          overflow: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - window.innerWidth,
          interactiveCount: buttons,
          primaryCount: document.querySelectorAll("[data-g-primary]").length,
          nextStepCount: document.querySelectorAll('section[aria-labelledby="goal-next-step-heading"]').length,
          hasSkipLink: Boolean(document.querySelector("#sw-skip-link")),
          text: (document.querySelector("main")?.textContent ?? document.body.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 900),
          headings: kickers.slice(0, 14),
        };
      });
      // The global keyboard skip link is the first focus stop on every route.
      await page.keyboard.press("Tab");
      const skipLinkFocused = await page.evaluate(() => document.activeElement?.id === "sw-skip-link");
      await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); });
      const primaryProblems = await primaryNameProblems(page).catch(() => ["primary check failed"]);
      const axe = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
      const scan = summarizeScan({ route: route.path, width, violations: axe.violations });
      const capture = path.join(outDir, `${route.slug}-${width}.png`);
      await page.screenshot({ path: capture, fullPage: true, animations: "disabled" });
      report.routes.push({
        slug: route.slug, path: route.path, width, status, navigationError,
        ...facts,
        skipLinkFocused,
        primaryNameProblems: primaryProblems,
        axe: { browser: axe.testEngine.version, seriousOrCritical: scan.fails, minorOrModerate: scan.findings, violations: axe.violations.map(v => ({ id: v.id, impact: v.impact, nodes: v.nodes.length })) },
        failedRequests: [...new Set(failedRequests)],
        pageErrors,
        consoleErrors,
        capture: path.relative(root, capture),
      });
      await context.close();
    }
  }
} finally { await browser.close(); }

writeFileSync(path.join(outDir, "results.json"), `${JSON.stringify(report, null, 2)}\n`);
const bad = report.routes.filter(r => r.navigationError || r.pageErrors.length || r.axe.seriousOrCritical.length || r.primaryNameProblems.length);
console.log(JSON.stringify({ captured: report.routes.length, bad: bad.map(r => `${r.slug}@${r.width}`), failedRequests: [...new Set(report.routes.flatMap(r => r.failedRequests))], overflow: report.routes.filter(r => r.overflow > 0).map(r => `${r.slug}@${r.width}:${r.overflow}`), skipLinkMisses: report.routes.filter(r => !r.skipLinkFocused).map(r => `${r.slug}@${r.width}`) }, null, 2));
