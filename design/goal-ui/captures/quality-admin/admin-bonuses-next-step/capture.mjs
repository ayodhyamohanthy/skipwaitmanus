// ADMIN-bonuses-next-step (D-150, D-528): signed-in local captures of /admin/bonuses at 1280 and 390 on the
// built app and isolated e2e database. Records the goal line, the single "Your next step" block and black
// commit, axe WCAG 2.2 AA, overflow, keyboard reach and the commit opening/focusing the first company's form.
// Read-only: no mutation request is sent.
// Repro: build, prepare an isolated e2e DB, start the server on E2E_PORT, then
//   QUALITY_ADMIN_BASE=http://localhost:3117 node design/goal-ui/captures/quality-admin/admin-bonuses-next-step/capture.mjs
import { chromium } from "playwright";
import AxeBuilder from "@axe-core/playwright";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WCAG_TAGS, summarizeScan } from "../../../../../scripts/liveQaA11y.mjs";

// Same id as client/src/components/goal/GoalNextStep.tsx (GOAL_NEXT_STEP_HEADING_ID).
const GOAL_NEXT_STEP_HEADING_ID = "goal-next-step-heading";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../../../..");
const base = process.env.QUALITY_ADMIN_BASE || "http://localhost:3117";
const outDir = here;
mkdirSync(outDir, { recursive: true });
const seed = JSON.parse(readFileSync(path.join(root, "e2e/.auth/seed.json"), "utf8"));
const cookie = process.env.QUALITY_ADMIN_COOKIE || seed.accounts["qa.admin@example.com"];
if (!cookie) throw new Error("No administrator session: set QUALITY_ADMIN_COOKIE or start the e2e server");
const evidence = { route: "/admin/bonuses", base, capturedAt: new Date().toISOString(), viewports: [] };
const browser = await chromium.launch({ headless: true });
try {
  for (const width of [1280, 390]) {
    const height = width === 390 ? 844 : 900;
    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, locale: "en-US", timezoneId: "UTC", reducedMotion: "reduce", serviceWorkers: "block" });
    await context.addCookies([{ name: "app_session_id", value: cookie, url: base, httpOnly: true, sameSite: "Lax" }]);
    const page = await context.newPage();
    const pageErrors = [];
    const writes = [];
    page.on("pageerror", error => pageErrors.push(error.message.slice(0, 220)));
    page.on("request", request => { if (["PUT", "POST", "PATCH", "DELETE"].includes(request.method())) writes.push(`${request.method()} ${new URL(request.url()).pathname}`); });
    const response = await page.goto(`${base}/admin/bonuses`, { waitUntil: "domcontentloaded", timeout: 30_000 });
    await page.locator("h1").first().waitFor({ state: "visible", timeout: 15_000 });
    await page.waitForLoadState("networkidle", { timeout: 8_000 }).catch(() => {});
    await page.evaluate(() => document.fonts.ready.catch(() => undefined));

    const facts = await page.evaluate(headingId => {
      const nextStep = document.querySelector(`section[aria-labelledby="${headingId}"]`);
      const primaries = Array.from(document.querySelectorAll("[data-g-primary]"));
      const primary = primaries[0];
      const visible = element => { const style = getComputedStyle(element); const rect = element.getBoundingClientRect(); return style.display !== "none" && style.visibility !== "hidden" && rect.width > 0 && rect.height > 0; };
      return {
        status: document.title,
        h1: document.querySelector("h1")?.textContent?.trim() ?? null,
        goalPage: document.querySelector("[data-goal-page='admin']") ? "admin" : null,
        nextStepCount: nextStep && visible(nextStep) ? 1 : 0,
        nextStepText: nextStep?.textContent?.trim().slice(0, 220) ?? null,
        primaryCount: primaries.filter(visible).length,
        primaryTag: primary?.tagName.toLowerCase() ?? null,
        primaryText: primary?.textContent?.trim() ?? null,
        primaryAccessibleName: primary?.getAttribute("aria-label") || primary?.textContent?.trim() || null,
        primaryInNextStep: Boolean(nextStep && primary && nextStep.contains(primary)),
        neverPaysCopy: document.body.textContent?.includes("skipwait.me never pays referrers") ?? false,
        firstRow: document.querySelector("ul li p")?.textContent?.trim() ?? null,
        overflowPx: Math.max(0, document.documentElement.scrollWidth - window.innerWidth),
        documentHeight: document.documentElement.scrollHeight,
      };
    }, GOAL_NEXT_STEP_HEADING_ID);

    const report = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
    const scan = summarizeScan({ route: "/admin/bonuses", width, violations: report.violations });
    await page.screenshot({ path: path.join(outDir, `bonuses-${width}.png`), fullPage: true, animations: "disabled" });

    // Keyboard path: Tab from the top until the black commit has focus, then Enter opens and focuses the first company's form.
    await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); window.scrollTo(0, 0); });
    let tabs = 0, focused = false;
    for (; tabs < 120; tabs++) {
      await page.keyboard.press("Tab");
      focused = await page.evaluate(() => document.activeElement?.matches("[data-g-primary]") ?? false);
      if (focused) break;
    }
    const focusFacts = focused ? await page.evaluate(() => ({
      focusVisible: document.activeElement?.matches(":focus-visible") ?? false,
      boxShadow: document.activeElement ? getComputedStyle(document.activeElement).boxShadow : null,
    })) : {};
    if (focused) await page.keyboard.press("Enter");
    await page.waitForTimeout(400);
    const edit = await page.evaluate(() => {
      const amount = Array.from(document.querySelectorAll("label")).find(label => label.textContent?.trim().startsWith("Amount"))?.querySelector("input");
      return {
        formOpen: Boolean(amount),
        amountFocused: amount ? document.activeElement === amount : false,
        amountValue: amount?.value ?? null,
      };
    });
    await page.screenshot({ path: path.join(outDir, `bonuses-${width}-edit.png`), fullPage: false, animations: "disabled" });
    evidence.viewports.push({
      width, httpStatus: response?.status() ?? null, facts,
      axe: { fails: scan.fails, findings: scan.findings, violations: scan.violations },
      keyboard: { tabsToPrimary: focused ? tabs + 1 : null, focused, ...focusFacts },
      edit, pageErrors, writeRequests: writes,
    });
    await context.close();
  }
} finally { await browser.close(); }
writeFileSync(path.join(outDir, "evidence.json"), `${JSON.stringify(evidence, null, 2)}\n`);

const problems = [];
for (const sample of evidence.viewports) {
  const w = sample.width;
  if (sample.httpStatus !== 200) problems.push(`${w}px: status ${sample.httpStatus}`);
  if (sample.facts.nextStepCount !== 1) problems.push(`${w}px: nextStepCount ${sample.facts.nextStepCount}`);
  if (sample.facts.primaryCount !== 1 || !sample.facts.primaryInNextStep) problems.push(`${w}px: primaryCount ${sample.facts.primaryCount} inNextStep ${sample.facts.primaryInNextStep}`);
  if (!sample.facts.neverPaysCopy) problems.push(`${w}px: no-payout copy missing`);
  if (sample.facts.overflowPx !== 0) problems.push(`${w}px: overflow ${sample.facts.overflowPx}px`);
  if (sample.axe.fails.length) problems.push(`${w}px: axe serious/critical: ${sample.axe.fails.join("; ")}`);
  if (!sample.keyboard.focused) problems.push(`${w}px: primary never reached by Tab`);
  if (!sample.edit.formOpen || !sample.edit.amountFocused) problems.push(`${w}px: commit did not open/focus the Edit form (${JSON.stringify(sample.edit)})`);
  if (sample.pageErrors.length) problems.push(`${w}px: page errors: ${sample.pageErrors.join("; ")}`);
  const bonusWrites = sample.writeRequests.filter(url => url.includes("/api/admin/company-bonus"));
  if (bonusWrites.length) problems.push(`${w}px: unexpected bonus write requests: ${bonusWrites.join("; ")}`);
}
console.log(JSON.stringify(evidence, null, 2));
if (problems.length) { console.error(`FAIL: ${problems.join(" | ")}`); process.exitCode = 1; }
