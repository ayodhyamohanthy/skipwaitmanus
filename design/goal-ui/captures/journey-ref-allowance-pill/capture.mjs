// Synthetic browser proof for D-467. No server, provider, payment or real account.
// Usage: node <this file> <output directory> before|after [preview origin]
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import assert from "node:assert/strict";
import { chromium } from "playwright";

const output = resolve(process.argv[2]);
const phase = process.argv[3];
assert.ok(phase === "before" || phase === "after");
const origin = process.argv[4] ?? "http://127.0.0.1:3196";
assert.ok(new URL(origin).hostname === "127.0.0.1", "Synthetic proof stays local");
const person = { id: 77, name: "Asha Rao", email: "asha@example.com", role: "user", openId: "synthetic-proof", loginMethod: "test_seed" };
const access = { verifiedCompanyAccess: true, workEmailDomain: "example.com", companyName: "Example Works", companyInitials: "EW" };
const preferences = { referralCapacity: 3, preferAreas: ["Engineering"], preferLevels: [], referrerVisibility: "anon", notifyNewAsk: true, paused: false };
const inbox = { requests: [], hasEverReviewed: true };
const impact = { reviewed: 0, approved: 0, introductions: 0, interviews: 0, offers: 0, repliedWithin3DaysPct: null };
const bundle = { access, preferences, inboxNew: inbox, inboxCompleted: inbox, profile: { profile: { workEmailVerifiedAt: new Date().toISOString(), referralCapacity: 3 } }, impact, thankYous: null, failed: [] };
const browser = await chromium.launch();
mkdirSync(output, { recursive: true });
const evidence = [];
try {
  for (const width of [1280, 390, 320]) {
    const context = await browser.newContext({ viewport: { width, height: width === 1280 ? 900 : 844 }, serviceWorkers: "block" });
    await context.addInitScript(() => localStorage.setItem("skipwait:cookie-consent", "essential"));
    const errors = [];
    const page = await context.newPage();
    page.setDefaultNavigationTimeout(120_000);
    page.setDefaultTimeout(60_000);
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/api/**", async route => {
      const url = new URL(route.request().url());
      const json = body => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
      if (url.pathname.startsWith("/api/trpc/")) {
        const answers = url.pathname.slice("/api/trpc/".length).split(",").map(procedure => ({ result: { data: { json: procedure === "auth.me" ? person : null } } }));
        return json(url.searchParams.has("batch") ? answers : answers[0]);
      }
      if (url.pathname === "/api/company-referrals/access") return json(access);
      if (url.pathname === "/api/credits/summary") return json({ summary: { totalAvailable: 3 } });
      if (url.pathname === "/api/referrer/home-bundle") return json(bundle);
      if (url.pathname === "/api/company-referrals/mine") return json({ requests: [], slots: { plan: "free", planLabel: "Free", open: 0, cap: 3, full: false, nextPlan: null } });
      if (url.pathname === "/api/referrer-fast-track/me") return json({ link: { vanityAlias: "maple-owl", companyDomain: "example.com", isActive: true, vanityUrl: "https://skipwait.me/refer/example-works/maple-owl", screenName: "maple-owl" } });
      if (url.pathname === "/api/referrer-preferences") return json({ preferences });
      if (url.pathname === "/api/company-referrals/inbox") return json(inbox);
      if (url.pathname === "/api/profile/me") return json(bundle.profile);
      if (url.pathname === "/api/referrer-impact/me") return json({ summary: impact });
      if (url.pathname === "/api/account/preferences") return json({ preferences: { timeZone: "UTC", dateFormat: "dmy" } });
      if (url.pathname.includes("notification")) return json({ notifications: [], unreadCount: 0 });
      return json({});
    });
    for (const path of ["/referrer-home", "/requests"]) {
      await page.goto(`${origin}${path}`, { waitUntil: "networkidle" });
      await page.evaluate(() => document.fonts.ready);
      const expected = path === "/referrer-home" ? "Monthly capacity remaining" : "Get your referral requests answered.";
      await page.getByText(expected, { exact: true }).first().waitFor();
      const pills = await page.getByTestId("goal-credits-pill").count();
      const dimensions = await page.evaluate(() => ({ width: innerWidth, document: document.documentElement.scrollWidth, header: document.querySelector('[data-testid="goal-shell"] > header')?.getBoundingClientRect().height }));
      assert.ok(dimensions.document <= width, `${path} overflows at ${width}`);
      assert.equal(dimensions.header, 56, `${path} header stays compact`);
      if (phase === "after") assert.equal(pills, path === "/referrer-home" ? 0 : 2);
      if (phase === "before") assert.equal(pills, path === "/referrer-home" ? 2 : 0);
      assert.deepEqual(errors, []);
      const file = `${path.slice(1)}-${width}.png`;
      await page.screenshot({ path: resolve(output, file), fullPage: true, animations: "disabled" });
      evidence.push({ path, width, pills, ...dimensions, file });
      console.log(`${phase} ${path} ${width}: ${pills} allowance nodes, header ${dimensions.header}px, no overflow`);
    }
    await context.close();
  }
  writeFileSync(resolve(output, "manifest.json"), JSON.stringify({ phase, synthetic: true, evidence }, null, 2) + "\n");
} finally { await browser.close(); }
