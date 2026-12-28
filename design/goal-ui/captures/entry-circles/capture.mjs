// ENTRY-circles (D-898): 1280/390 captures of the account-menu Circles entry and the requests
// empty-state Circles link. Fictional data only; every /api request is answered over loopback by
// this script.
// Reproduce: pnpm build && node design/goal-ui/captures/entry-circles/capture.mjs [dist dir] [out dir]
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { chromium } from "playwright";

const directory = path.dirname(fileURLToPath(import.meta.url));
const dist = path.resolve(process.argv[2] ?? path.join(directory, "../../../../dist/public"));
const out = path.resolve(process.argv[3] ?? directory);
const indexHtml = await readFile(path.join(dist, "index.html"), "utf8");
const app = express();
app.use(express.static(dist, { index: false }));
app.get("*", (_request, response) => response.type("html").send(indexHtml));
const server = await new Promise(resolve => { const listening = app.listen(0, "127.0.0.1", () => resolve(listening)); });
const address = server.address();
assert.ok(address && typeof address === "object");
const origin = `http://127.0.0.1:${address.port}`;

const SEEKER = { id: 11, name: "Asha Example", email: "asha@example.org", role: "user", loginMethod: "otp_work_email", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z", lastSignedIn: "2026-12-20T09:00:00.000Z" };
const UNVERIFIED = { verifiedCompanyAccess: false, workEmailDomain: null, companyName: null, companyInitials: null };
const EMPTY_MINE = { requests: [], slots: { plan: "free", planLabel: "Free", open: 0, cap: 3, full: false, nextPlan: null } };

await mkdir(out, { recursive: true });
const results = [];
const browser = await chromium.launch();

async function openPage(width, height, user, access) {
  const context = await browser.newContext({ viewport: { width, height }, locale: "en-US", timezoneId: "UTC", reducedMotion: "reduce", serviceWorkers: "block" });
  await context.addInitScript(() => {
    try {
      localStorage.setItem("skipwait:cookie-consent", "essential");
      localStorage.setItem("sw:language-consent", "1");
    } catch { /* initial opaque document */ }
  });
  const unmocked = [];
  await context.route("**/*", async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.hostname !== "127.0.0.1") return route.abort("blockedbyclient");
    if (!url.pathname.startsWith("/api/")) return route.continue();
    const method = request.method();
    const json = (status, body) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (url.pathname.startsWith("/api/trpc/")) {
      const names = url.pathname.slice("/api/trpc/".length).split(",");
      const body = names.map(name => ({ result: { data: { json: name === "auth.me" ? user : null } } }));
      return json(200, url.searchParams.get("batch") ? body : body[0]);
    }
    if (url.pathname === "/api/company-referrals/access") return json(200, access);
    if (url.pathname === "/api/company-referrals/mine") return json(200, EMPTY_MINE);
    if (url.pathname === "/api/open-referrals/seeker/interests") return json(200, { interests: [], resumes: [] });
    if (url.pathname === "/api/group-plans/proposals") return json(200, { proposals: [] });
    if (url.pathname === "/api/notifications") return json(200, { notifications: [], unreadCount: 0 });
    if (url.pathname === "/api/skippie/access") return json(200, { available: false });
    if (url.pathname === "/api/employer/account") return json(200, { account: null });
    if (url.pathname === "/api/account/preferences") return json(200, {});
    if (url.pathname === "/api/account/signup-language") return route.fulfill({ status: 204, body: "" });
    if (url.pathname.startsWith("/api/credits/summary")) return json(200, { summary: { totalAvailable: 4, plan: "free" } });
    if (url.pathname === "/api/auth/device-auto-prompt") return json(200, { show: false });
    if (url.pathname.startsWith("/api/account/both-roles-prompt")) return json(200, { show: false });
    if (url.pathname === "/api/trust/score-summary") return json(200, { enabled: false, referrer: null, seeker: null });
    if (url.pathname === "/api/chargebee/banded/offer") return json(200, { onSale: false });
    if (url.pathname.startsWith("/api/referrer-search/")) return json(404, { error: "not_found" });
    unmocked.push(`${method} ${url.pathname}`);
    return json(200, {});
  });
  const errors = [];
  const page = await context.newPage();
  page.on("pageerror", error => errors.push(String(error)));
  return { context, page, errors, unmocked };
}

async function overflowOf(page) {
  return page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth }));
}

async function capture(label, width, height, name, user, access, pathName, waitFor, act) {
  const { context, page, errors, unmocked } = await openPage(width, height, user, access);
  await page.goto(`${origin}${pathName}`, { waitUntil: "networkidle" });
  await waitFor(page);
  if (act) await act(page);
  const overflow = await overflowOf(page);
  assert.ok(overflow.scrollWidth <= overflow.clientWidth, `overflow at ${name} ${label}: ${overflow.scrollWidth} > ${overflow.clientWidth}`);
  await page.screenshot({ path: path.join(out, `${name}-${label}.png`), fullPage: true });
  results.push({ screen: name, width, overflow, errors, unmocked });
  await context.close();
}

for (const [label, width, height] of [["1280", 1280, 800], ["390", 390, 844]]) {
  // 1. Account menu open as a signed-in seeker: the Circles entry beside Referral proofs and Verified work history.
  await capture(label, width, height, "menu", SEEKER, UNVERIFIED, "/requests", async page => {
    await page.getByRole("button", { name: "Account menu" }).waitFor();
  }, async page => {
    await page.getByRole("button", { name: "Account menu" }).click();
    await page.getByRole("menuitem", { name: "Circles" }).waitFor();
  });
  // 2. Requests empty state: the quiet Circles link beside Finish setup.
  await capture(label, width, height, "requests-empty", SEEKER, UNVERIFIED, "/requests", async page => {
    await page.getByRole("link", { name: "Get referred by people you already know in your circles" }).waitFor();
  });
}

await browser.close();
await new Promise(resolve => server.close(resolve));
await writeFile(path.join(out, "results.json"), JSON.stringify(results, null, 2));
for (const result of results) console.log(`${result.screen} ${result.width}: errors=${result.errors.length} overflow=${result.overflow.scrollWidth}/${result.overflow.clientWidth} unmocked=${JSON.stringify(result.unmocked)}`);
