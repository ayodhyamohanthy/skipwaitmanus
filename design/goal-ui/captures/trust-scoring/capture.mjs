// TRUST-scoring-release (D-478): 1280/390/320 captures + axe scan of the four pages that
// mount TrustScoreCard, against the built server with TRUST_SCORING_ENABLED=true and
// the seeded local accounts (e2e/.auth/seed.json, written by scripts/e2e-server.mjs start).
// Run: PATH="$HOME/.local/node22/bin:$PATH" node design/goal-ui/captures/trust-scoring/capture.mjs
// It prints one JSON line per capture and exits non-zero on any violation or error.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import AxeBuilder from "@axe-core/playwright";
import { chromium } from "playwright";
import { remeasureBottomBarTargets } from "../../../../scripts/liveQaA11y.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..", "..", "..");
const ORIGIN = process.env.TRUST_CAPTURE_ORIGIN || "http://127.0.0.1:3100";
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22a", "wcag22aa"];
const PAGES = [
  { id: "referrer-home", path: "/referrer-home", account: "qa.referrer@acme.example", card: true },
  { id: "queue", path: "/queue", account: "qa.referrer@acme.example", card: false },
  { id: "requests", path: "/requests", account: "qa.seeker@example.com", card: true },
  { id: "ask", path: "/ask", account: "qa.seeker@example.com", card: true },
];
const VIEWPORTS = [
  { width: 1280, height: 900 },
  { width: 390, height: 844 },
  { width: 320, height: 568 },
];
// Seeker identifying values must never appear on referrer surfaces before acceptance.
const SEEKER_PII = ["qa.seeker@example.com", "qa.seeker", "QA Seeker"];

const seed = JSON.parse(readFileSync(join(root, "e2e", ".auth", "seed.json"), "utf8"));
const cookiesFor = account => {
  const value = seed.accounts?.[account];
  if (typeof value !== "string" || !value) throw new Error(`No seeded session for ${account}`);
  return [{ name: "app_session_id", value, url: ORIGIN }];
};

const browser = await chromium.launch();
const results = [];
let failed = false;
try {
  for (const entry of PAGES) {
    for (const viewport of VIEWPORTS) {
      const context = await browser.newContext({ viewport, serviceWorkers: "block" });
      await context.addCookies(cookiesFor(entry.account));
      const page = await context.newPage();
      const pageErrors = [];
      page.on("pageerror", error => pageErrors.push(error.message));
      await page.goto(`${ORIGIN}${entry.path}`, { waitUntil: "domcontentloaded" });
      await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => undefined);
      await page.evaluate(() => document.fonts.ready);
      if (entry.card) {
        const card = page.getByRole("heading", { name: "Your private referral record", exact: true });
        await card.waitFor({ state: "visible", timeout: 15_000 });
      }
      const bodyText = await page.locator("body").innerText();
      const html = await page.content();
      const cardState = entry.card
        ? (bodyText.includes("Building record") ? "building_record" : bodyText.includes("Score:") ? "score" : "other")
        : null;
      const cardError = entry.card && (bodyText.includes("We could not load your private trust score") || bodyText.includes("Checking your referral record"));
      const pii = entry.account.startsWith("qa.referrer")
        ? SEEKER_PII.filter(value => html.includes(value))
        : [];
      const axe = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
      // QA-a11y-precision (#2014): a target-size finding caused only by the phone bottom bar at the
      // fold is re-measured scrolled clear of the bar; it is dropped only when axe then passes it.
      const remeasured = await remeasureBottomBarTargets(page, axe.violations, AxeBuilder);
      const violations = remeasured.violations.map(item => ({ rule: item.id, impact: item.impact, nodes: item.nodes.length }));
      const layout = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      const file = `${entry.id}-${viewport.width}.png`;
      await page.screenshot({ path: join(here, file), fullPage: true, animations: "disabled" });
      const result = { page: entry.path, width: viewport.width, file, cardState, cardError, pii, violations, pageErrors, overflow: layout.scrollWidth - layout.innerWidth };
      results.push(result);
      console.log(JSON.stringify(result));
      if (cardError || pii.length || violations.length || pageErrors.length || result.overflow > 0) failed = true;
      await context.close();
    }
  }
} finally {
  await browser.close();
}
writeFileSync(join(here, "capture-results.json"), `${JSON.stringify(results, null, 2)}\n`);
mkdirSync(here, { recursive: true });
if (failed) process.exitCode = 1;
