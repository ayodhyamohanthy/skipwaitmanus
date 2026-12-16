import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { realpathSync } from "node:fs";
import path from "node:path";

// Fixture-only UI proof. This never contacts a provider, database or live API.
// Run: VITE_SHARE_IMPACT_CARD=true node design/goal-ui/captures/share-impact-card/ui/capture.mjs
const root = process.cwd();
const require = createRequire(path.join(root, "package.json"));
const { chromium } = require("playwright");
const output = path.join(root, "design/goal-ui/captures/share-impact-card/ui/d14f");
const enabled = process.env.VITE_SHARE_IMPACT_CARD === "true";
const port = enabled ? 4472 : 4473;
const origin = `http://127.0.0.1:${port}`;
const server = await require("vite").createServer({ configFile: path.join(root, "vite.config.ts"), mode: "test", logLevel: "error", server: { host: "127.0.0.1", port, strictPort: true, fs: { allow: [root, realpathSync(path.join(root, "node_modules"))] } } });
await server.listen();
const browser = await chromium.launch();
const ready = { state: "ready", screenName: "quietfalcon", companyName: "Cedar Systems", companySlug: "cedar-systems", linkPath: "/refer/cedar-systems/quietfalcon", stats: { referredThisMonth: 2, medianFirstReplyHours: 12, acceptRatePct: 67 } };
const access = { verifiedCompanyAccess: true, workEmailDomain: "cedar.example", companyName: "Cedar Systems", companyInitials: "CS" };
const profile = { workEmailVerifiedAt: "2026-12-01T00:00:00.000Z", referralCapacity: 3 };
const preferences = { referralCapacity: 3, paused: false, preferAreas: [], preferLevels: [], referrerVisibility: "anon", notifyNewAsk: true };
const impact = { reviewed: 3, approved: 2, introductions: 2, interviews: 0, offers: 0, repliedWithin3DaysPct: 100 };
const bundle = { access, preferences, inboxNew: { requests: [], hasEverReviewed: true }, inboxCompleted: { requests: [] }, profile: { profile }, impact, thankYous: { thankYous: [], total: 0 }, failed: [] };
const results = [];
try {
  await mkdir(output, { recursive: true });
  for (const width of [1280, 390, 320]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: "en-US", timezoneId: "UTC", reducedMotion: "reduce", serviceWorkers: "block" });
    let state = "ready";
    let impactReads = 0;
    let releaseLoading = () => {};
    const copied = [];
    await context.route("**/*", async route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (!url.pathname.startsWith("/api/")) return route.continue();
      const json = body => route.fulfill({ status: 200, json: body });
      if (url.pathname.startsWith("/api/trpc/")) {
        const calls = url.pathname.slice(10).split(",").map(name => ({ result: { data: { json: name === "auth.me" ? { id: 41041, openId: "fictional-impact-referrer", name: "Fictional Referrer", email: "referrer@cedar.example", role: "user" } : null } } }));
        return json(url.searchParams.has("batch") ? calls : calls[0]);
      }
      if (url.pathname === "/api/referrer/impact-card") {
        impactReads++;
        if (state === "loading") await new Promise(resolve => { releaseLoading = resolve; });
        if (state === "error") return route.fulfill({ status: 503, json: { error: "Service unavailable" } });
        return json(state === "insufficient" ? { state: "insufficient" } : ready);
      }
      if (url.pathname === "/api/referrer/home-bundle") return json(bundle);
      if (url.pathname === "/api/company-referrals/access") return json(access);
      if (url.pathname === "/api/referrer-preferences") return json({ preferences });
      if (url.pathname === "/api/company-referrals/inbox") return json({ requests: [], hasEverReviewed: true });
      if (url.pathname === "/api/profile/me") return json({ profile });
      if (url.pathname === "/api/referrer-impact/me") return json({ summary: impact });
      if (url.pathname === "/api/referrer/thank-yous") return json({ thankYous: [], total: 0 });
      if (url.pathname === "/api/account/preferences") return json({ preferences: { timeZone: "UTC", dateFormat: "dmy" } });
      return json({});
    });
    await context.addInitScript(() => {
      localStorage.setItem("skipwait:cookie-consent", "essential");
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: text => window.recordImpactCopy(text) } });
    });
    const page = await context.newPage();
    await page.exposeFunction("recordImpactCopy", text => { copied.push(text); });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    async function capture(name) {
      await page.evaluate(() => document.fonts.ready);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      assert.equal(overflow, 0, `${name}-${width} overflow`);
      assert.equal(await page.locator('[data-g-primary="true"]').count(), 1, "home keeps its one primary action");
      assert.deepEqual(errors, [], "page errors");
      const file = `${name}-${width}.png`;
      const bytes = await page.screenshot({ path: path.join(output, file), fullPage: true, animations: "disabled" });
      results.push({ file, width, overflow, impactReads, sha256: createHash("sha256").update(bytes).digest("hex") });
    }
    async function visit(next) {
      state = next;
      await page.goto(`${origin}/referrer-home`, { waitUntil: "domcontentloaded", timeout: 120000 });
      await page.getByRole("heading", { name: "Your private record", exact: true }).waitFor({ timeout: 120000 });
    }
    await visit("ready");
    if (!enabled) {
      assert.equal(await page.getByRole("heading", { name: "Your impact, shareable" }).count(), 0);
      assert.equal(impactReads, 0, "flag off performs no read");
      await capture("off");
    } else {
      const region = page.getByRole("region", { name: "Your impact, shareable" });
      await region.getByText("2 referrals", { exact: true }).waitFor();
      const controls = await region.getByRole("button").evaluateAll(nodes => nodes.map(node => ({ height: node.getBoundingClientRect().height, width: node.getBoundingClientRect().width })));
      assert.ok(controls.every(item => item.height >= 44 && item.width >= 44));
      await region.getByRole("button", { name: "Copy card as text", exact: true }).focus();
      await page.keyboard.press("Enter");
      await page.waitForFunction(() => document.body.textContent.includes("Copied."));
      assert.equal(copied.length, 1);
      assert.ok(copied[0].includes("requests accepted, all time"));
      assert.ok(!/PRIVATE_|guaranteed|resume/i.test(copied[0]));
      await capture("ready");
      await page.evaluate(() => { Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async () => { throw new Error("Clipboard denied"); } } }); });
      await region.getByRole("button", { name: "Copy card as text", exact: true }).click();
      await region.getByText("We could not copy the card. Select and copy the text below instead.").waitFor();
      await capture("clipboard-denied");
      await page.evaluate(() => { Object.defineProperty(navigator, "onLine", { configurable: true, value: false }); window.dispatchEvent(new Event("offline")); });
      await page.getByText("You’re offline. Reconnect to load your impact card.").waitFor();
      assert.equal(await page.getByRole("button", { name: "Copy card as text" }).count(), 0);
      await capture("offline");
      await page.evaluate(() => { Object.defineProperty(navigator, "onLine", { configurable: true, value: true }); window.dispatchEvent(new Event("online")); });
      await region.getByText("2 referrals", { exact: true }).waitFor();
      await visit("insufficient");
      await page.waitForFunction(() => !document.body.textContent.includes("Your impact, shareable"));
      await capture("insufficient");
      await visit("error");
      await region.getByRole("alert").waitFor();
      await capture("error");
      state = "ready";
      await region.getByRole("button", { name: "Try again" }).click();
      await region.getByText("2 referrals", { exact: true }).waitFor();
      await visit("loading");
      await page.getByText("Loading your impact card…").waitFor();
      await capture("loading");
      state = "ready"; releaseLoading();
      await region.getByText("2 referrals", { exact: true }).waitFor();
    }
    await context.close();
  }
} finally { await browser.close(); await server.close(); }
const sourceHead = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
const report = { fixtureOnly: true, productionProof: false, sourceHead, workingTreeCandidate: true, enabled, results };
await writeFile(path.join(output, enabled ? "on.json" : "off.json"), JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify({ captures: results.length, enabled, output }));
