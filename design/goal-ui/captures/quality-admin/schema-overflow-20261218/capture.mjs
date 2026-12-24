// ADMIN-schema-results-overflow local capture (D-528, D-547): built branch app,
// isolated skipwait_adminqa database and the seeded administrator session.
// Read-only: opens /admin/schema at 1280 and 390, records overflow, document
// height, summary/failure order, the collapsed passed toggle, axe WCAG 2.2 AA,
// page errors and screenshots. Repro (export ADMIN_SMOKE_SECRET to a local e2e fixture value first):
//   E2E_DATABASE_URL=mysql://root:e2e@127.0.0.1:3306/skipwait_adminqa \
//   E2E_PORT=3106 ENABLE_ADMIN_SMOKE_FIXTURE=true \
//   ADMIN_SMOKE_SECRET=$ADMIN_SMOKE_SECRET \
//     node scripts/e2e-server.mjs start
//   node design/goal-ui/captures/quality-admin/schema-overflow-20261218/capture.mjs
import { chromium } from "playwright";
import AxeBuilder from "@axe-core/playwright";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WCAG_TAGS } from "../../../../../scripts/liveQaA11y.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../../../..");
const base = process.env.QUALITY_ADMIN_BASE || "http://localhost:3106";
const seed = JSON.parse(readFileSync(path.join(root, "e2e/.auth/seed.json"), "utf8"));
const cookie = process.env.QUALITY_ADMIN_COOKIE || seed.accounts["qa.admin@example.com"];
if (!cookie) throw new Error("No administrator session: run scripts/e2e-server.mjs start first");

const WIDTHS = [
  { label: "1280", width: 1280, height: 900 },
  { label: "390", width: 390, height: 844 },
];
const results = {};
const browser = await chromium.launch();
try {
  for (const viewport of WIDTHS) {
    const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height }, serviceWorkers: "block" });
    await context.addCookies([{ name: "app_session_id", value: cookie, url: base }]);
    const page = await context.newPage();
    const pageErrors = [];
    page.on("pageerror", error => pageErrors.push(error.message));
    await page.goto(`${base}/admin/schema`, { waitUntil: "domcontentloaded" });
    await page.getByTestId("schema-results-summary").waitFor({ state: "visible", timeout: 30_000 });
    const facts = await page.evaluate(() => {
      const summary = document.querySelector("[data-testid='schema-results-summary']");
      const failed = document.querySelector("[data-testid='schema-results-failed']");
      const statements = document.querySelectorAll("[data-testid='schema-statement']");
      const toggle = Array.from(document.querySelectorAll("button")).find(button => /passed statements/.test(button.textContent ?? ""));
      return {
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        bodyHeight: document.documentElement.scrollHeight,
        summary: summary?.textContent?.replace(/\s+/g, " ").trim() ?? null,
        failedStatementsRendered: failed ? failed.querySelectorAll("li").length : 0,
        statementsRendered: statements.length,
        toggle: toggle ? { label: toggle.textContent?.replace(/\s+/g, " ").trim(), expanded: toggle.getAttribute("aria-expanded") } : null,
      };
    });
    const axe = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
    await page.screenshot({ path: path.join(here, `admin-schema-${viewport.label}.png`), fullPage: true, animations: "disabled" });
    let expanded = null;
    if (facts.toggle) {
      await page.getByRole("button", { name: /Show .* passed statements/ }).click();
      await page.getByTestId("schema-results-passed").waitFor({ state: "visible", timeout: 15_000 });
      const after = await page.evaluate(() => ({
        statementsRendered: document.querySelectorAll("[data-testid='schema-statement']").length,
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        bodyHeight: document.documentElement.scrollHeight,
        more: Array.from(document.querySelectorAll("button")).find(button => /Show more passed statements/.test(button.textContent ?? ""))?.textContent?.replace(/\s+/g, " ").trim() ?? null,
        closeLabel: Array.from(document.querySelectorAll("button")).find(button => /Hide passed statements/.test(button.textContent ?? ""))?.textContent?.replace(/\s+/g, " ").trim() ?? null,
      }));
      await page.screenshot({ path: path.join(here, `admin-schema-${viewport.label}-expanded.png`), fullPage: false, animations: "disabled" });
      expanded = after;
    }
    results[viewport.label] = {
      ...facts,
      expanded,
      axe: axe.violations.map(violation => ({ id: violation.id, impact: violation.impact, nodes: violation.nodes.length })),
      pageErrors,
    };
    await context.close();
  }
} finally {
  await browser.close();
}
writeFileSync(path.join(here, "results.json"), `${JSON.stringify(results, null, 2)}\n`);
console.log(JSON.stringify(results, null, 2));
