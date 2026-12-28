// ENTRY-live-pages (D-891): 1280/390 captures of the account-menu entries and the contextual
// links to /referral-proof, /verified-history and /drives/new. Fictional data only; every /api
// request is answered over loopback by this script.
// Reproduce: pnpm build && node design/goal-ui/captures/entry-live-pages/capture.mjs [dist dir] [out dir]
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
const REFERRER = { id: 22, name: "Ravi Referrer", email: "ravi@fixture.example", role: "user", loginMethod: "otp_work_email", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z", lastSignedIn: "2026-12-20T09:00:00.000Z" };
const VERIFIED = { verifiedCompanyAccess: true, workEmailDomain: "acme.com", companyName: "Acme Labs", companyInitials: "AL" };
const UNVERIFIED = { verifiedCompanyAccess: false, workEmailDomain: null, companyName: null, companyInitials: null };
const PREFERENCES = { referralCapacity: 3, preferAreas: ["Design"], preferLevels: [], referrerVisibility: "anon", notifyNewAsk: true, paused: false };
const HOME = { home: { capacity: { total: 3, allocated: 0, usedThisMonth: 0, left: 3 }, routing: { state: "active" }, waiting: 0, expiringSoon: 0 } };
const MINE = {
  requests: [{
    id: 601, title: "Product Designer", pitch: "I have led two end-to-end redesigns.", targetRoleUrl: "https://careers.acme.com/jobs/design",
    companyDomain: "acme.com", companyName: "Acme Labs", companyInitials: "AL", jobFunction: "Design", status: "approved", referrerId: 77,
    referrerName: "Ravi", referrerTitle: "Design Lead", referrerMessage: null, createdAt: "2026-12-01T08:00:00.000Z", attachmentCount: 1,
    queueStatus: "available_for_review",
  }],
};
const ATS_CONSENT = { consent: { state: "not_connected", companyName: "Acme Labs", provider: null, fields: [], approvedFields: [], seekerApprovedAt: null, seekerWithdrawnAt: null, sentAt: null, errorCode: null } };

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
    if (url.pathname === "/api/company-referrals/mine") return json(200, MINE);
    if (url.pathname === "/api/company-referrals/601/conversation") return json(200, { messages: [], referenceId: null });
    if (url.pathname === "/api/company-referrals/601/ats-consent") return json(200, ATS_CONSENT);
    if (url.pathname === "/api/company-referrals/601/ats-proof") return json(404, { error: "not_found" });
    if (url.pathname === "/api/referrer/home") return json(200, HOME);
    if (url.pathname === "/api/referrer-preferences") return json(200, { preferences: PREFERENCES });
    if (url.pathname === "/api/profile/me") return json(200, { profile: { workEmailVerifiedAt: "2026-12-01T09:00:00.000Z", referralCapacity: 3 } });
    if (url.pathname === "/api/referrer-impact/me") return json(200, { summary: { reviewed: 2, approved: 1, introductions: 1, interviews: 0, offers: 0, repliedWithin3DaysPct: 100 } });
    if (url.pathname === "/api/company-referrals/inbox" && url.searchParams.get("scope") === "new") return json(200, { requests: [], hasEverReviewed: true });
    if (url.pathname === "/api/company-referrals/inbox" && url.searchParams.get("scope") === "completed") return json(200, { requests: [] });
    if (url.pathname === "/api/company-referrals" && url.searchParams.get("scope") === "new") return json(200, { requests: [], hasEverReviewed: true });
    if (url.pathname === "/api/company-referrals" && url.searchParams.get("scope") === "completed") return json(200, { requests: [] });
    if (url.pathname === "/api/open-referrals/referrer/cards") return json(200, { companySlug: "acme", companyName: "Acme Labs", cards: [], nextCursor: null });
    if (url.pathname === "/api/referrer/thank-yous") return json(200, { thankYous: [], total: 0 });
    if (url.pathname === "/api/opportunities") return json(200, { opportunities: [] });
    if (url.pathname === "/api/drives") return json(200, { drives: [] });
    if (url.pathname === "/api/partners") return json(200, { modules: [] });
    if (url.pathname === "/api/companies") return json(200, { companies: [] });
    if (url.pathname === "/api/notifications") return json(200, { notifications: [], unreadCount: 0 });
    if (url.pathname === "/api/skippie/access") return json(200, { available: false });
    if (url.pathname === "/api/employer/account") return json(200, { account: null });
    if (url.pathname === "/api/account/preferences") return json(200, {});
    if (url.pathname === "/api/account/signup-language") return route.fulfill({ status: 204, body: "" });
    if (url.pathname.startsWith("/api/credits/summary")) return json(200, { summary: { totalAvailable: 4, plan: "free" } });
    if (url.pathname === "/api/auth/device-auto-prompt") return json(200, { show: false });
    if (url.pathname.startsWith("/api/account/both-roles-prompt")) return json(200, { show: false });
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
  // 1. Account menu open as a verified referrer: Referral proofs, Verified work history, Share a referral drive.
  await capture(label, width, height, "menu", REFERRER, VERIFIED, "/referrer-home", async page => {
    await page.getByRole("button", { name: "Account menu" }).waitFor();
  }, async page => {
    await page.getByRole("button", { name: "Account menu" }).click();
    await page.getByRole("menuitem", { name: "Referral proofs" }).waitFor();
    await page.getByRole("menuitem", { name: "Verified work history" }).waitFor();
    await page.getByRole("menuitem", { name: "Share a referral drive" }).waitFor();
  });
  // 2. Accepted seeker conversation: Share proof link.
  await capture(label, width, height, "conversation", SEEKER, UNVERIFIED, "/conversation/601", async page => {
    await page.getByRole("link", { name: "Share proof" }).waitFor();
  });
  // 3. Verified referrer home: Verified work history and Share a referral drive links.
  await capture(label, width, height, "referrer-home", REFERRER, VERIFIED, "/referrer-home", async page => {
    await page.getByRole("link", { name: "Verified work history" }).waitFor();
    await page.getByRole("link", { name: "Share a referral drive" }).waitFor();
  });
  // 4. Wall as a verified referrer: Share a referral drive link beside the opening link.
  await capture(label, width, height, "wall", REFERRER, VERIFIED, "/wall", async page => {
    await page.getByRole("link", { name: "Share a referral drive" }).waitFor();
  });
}

await browser.close();
await new Promise(resolve => server.close(resolve));
await writeFile(path.join(out, "results.json"), JSON.stringify(results, null, 2));
for (const result of results) console.log(`${result.screen} ${result.width}: errors=${result.errors.length} overflow=${result.overflow.scrollWidth}/${result.overflow.clientWidth} unmocked=${JSON.stringify(result.unmocked)}`);
