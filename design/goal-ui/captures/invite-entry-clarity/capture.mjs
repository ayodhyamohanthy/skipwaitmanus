// INVITE-entry-clarity captures: serves the production build via the base URL
// argument (default http://127.0.0.1:4173, dist/public with SPA fallback; the
// throwaway server is not committed), intercepts the invite API with fictional
// fixtures and records the offline, deduplicated-fact and permanent states at
// 1280 and 390.
//   VITE_BYOR_LINK=true pnpm build
//   node design/goal-ui/captures/invite-entry-clarity/capture.mjs [baseUrl]
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const out = path.dirname(fileURLToPath(import.meta.url));
const origin = new URL(process.argv[2] ?? process.env.CAPTURE_BASE ?? "http://127.0.0.1:4173").origin;
assert.match(origin, /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/, "base URL must be a local http origin");

const require = createRequire(path.join(repo, "package.json"));
const { chromium } = require("playwright");
const TOKEN = "K".repeat(43);
const ROUTE = `/r/${TOKEN}`;
const OPEN = {
  state: "open", companyName: "Acme", roleTitle: "Product Designer", jobFunction: "Design",
  workMode: "Remote", location: "Remote", note: null, lockedFileCount: null,
};
const EXPIRED = {
  state: "expired", companyName: "Acme", roleTitle: "Product Designer", jobFunction: "Design",
  workMode: "Remote", location: "Remote", note: null, lockedFileCount: null,
};
const STATES = [
  { name: "fresh", offline: false, landing: OPEN, text: "Design · Remote", forbidden: "Remote · Remote" },
  { name: "offline", offline: true, landing: null, alert: "You’re offline. Reconnect to open this referral request, then try again." },
  { name: "expired-offline", offline: true, landing: EXPIRED, status: "The link for this referral request has expired." },
];
const WIDTHS = [[1280, 900], [390, 844]];
const receipt = { source: "dist/public (VITE_BYOR_LINK=true pnpm build)", origin, views: [] };

const browser = await chromium.launch({ timeout: 15_000 });
try {
  for (const [width, height] of WIDTHS) {
    for (const state of STATES) {
      const context = await browser.newContext({
        viewport: { width, height }, deviceScaleFactor: 1,
        isMobile: width < 641, hasTouch: width < 641, locale: "en-US", timezoneId: "UTC",
        reducedMotion: "reduce", serviceWorkers: "block",
      });
      await context.addInitScript(offline => {
        try { window.localStorage.setItem("skipwait:cookie-consent", "essential"); } catch {}
        if (offline) Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => false });
      }, state.offline);
      await context.route("**/*", route => {
        const url = new URL(route.request().url());
        if (url.origin !== origin) return route.abort("blockedbyclient");
        if (url.pathname.startsWith("/api/ask-invites/")) {
          if (state.landing === null) return route.abort("failed");
          return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ invite: state.landing }) });
        }
        if (url.pathname.startsWith("/api/")) {
          return route.fulfill({ status: 401, contentType: "application/json", body: JSON.stringify({ error: "sign_in_required" }) });
        }
        return route.continue();
      });
      const page = await context.newPage();
      const pageErrors = [];
      page.on("pageerror", () => pageErrors.push("page_error"));
      await page.goto(`${origin}${ROUTE}`, { waitUntil: "load", timeout: 30_000 });
      if (state.alert) await page.getByRole("alert").waitFor({ timeout: 20_000 });
      else if (state.status) await page.getByText(state.status).waitFor({ timeout: 20_000 });
      else await page.getByRole("heading", { level: 1 }).waitFor({ timeout: 20_000 });
      await page.waitForLoadState("networkidle").catch(() => {});
      await page.evaluate(() => document.fonts.ready);
      const measure = await page.evaluate(() => ({
        text: document.body.innerText,
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        alerts: Array.from(document.querySelectorAll('[role="alert"]')).map(node => node.textContent ?? ""),
        statuses: Array.from(document.querySelectorAll('[role="status"]')).map(node => node.textContent ?? ""),
        buttons: Array.from(document.querySelectorAll("button")).map(node => node.textContent?.trim() ?? ""),
      }));
      assert.equal(measure.overflow, 0, `${state.name} at ${width}: no horizontal overflow`);
      assert.equal(pageErrors.length, 0, `${state.name} at ${width}: no page errors`);
      if (state.text) {
        assert.ok(measure.text.includes(state.text), `${state.name} at ${width}: shows the single fact "${state.text}"`);
        assert.ok(!measure.text.includes(state.forbidden), `${state.name} at ${width}: never repeats the same fact`);
      }
      if (state.alert) {
        assert.ok(measure.alerts.some(line => line.includes(state.alert)), `${state.name} at ${width}: reconnect guidance`);
        assert.ok(!measure.text.includes("in a moment"), `${state.name} at ${width}: no retryable wording while offline`);
        assert.ok(!measure.buttons.includes("Try again"), `${state.name} at ${width}: retry hidden until online`);
      }
      if (state.status) {
        assert.ok(measure.statuses.some(line => line.includes(state.status)), `${state.name} at ${width}: permanent state copy`);
        assert.equal(measure.alerts.length, 0, `${state.name} at ${width}: the permanent state renders no connection alert`);
        assert.ok(!/reconnect/i.test(measure.text), `${state.name} at ${width}: permanent state never offers reconnect advice`);
        assert.ok(!measure.buttons.includes("Try again"), `${state.name} at ${width}: no retry on a permanent state`);
      }
      const shot = `${state.name}-${width}.png`;
      await page.screenshot({ path: path.join(out, shot), fullPage: true, animations: "disabled" });
      receipt.views.push({ state: state.name, width, shot, overflow: measure.overflow, pageErrors, alerts: measure.alerts });
      console.log(`${state.name} @ ${width}: OK`);
      await context.close();
    }
  }
} finally {
  await browser.close();
}
await writeFile(path.join(out, "receipt.json"), `${JSON.stringify(receipt, null, 2)}\n`);
console.log(`wrote ${receipt.views.length} views to ${out}`);
