// REFER-claimed-review-ethics (D-970, D-480, D-511, D-019(e)): 1280/390 captures of the claimed
// review (/referrer?request=501) from the production build with synthetic API fixtures (fictional
// data only; every /api request is answered over loopback by this script). The decision must show
// the official-process checkbox unchecked next to the vouch choice, keep "Approve referral"
// disabled until both are present, and enable it once both are given. No request is sent.
// Usage: pnpm build && node design/goal-ui/captures/refer-claimed-review-ethics/capture.mjs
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

const REFERRER = { id: 22, name: "Ravi Referrer", email: "ravi@fixture.example", role: "user" };
const ACCESS = { verifiedCompanyAccess: true, workEmailDomain: "acme.com", companyName: "Acme Labs", companyInitials: "AL" };
const REQUEST = {
  id: 501, targetRoleUrl: "https://careers.acme.com/jobs/product-designer", companyDomain: "acme.com",
  candidateName: null, attachments: [{ mimeType: "application/pdf", fileSize: 184000 }],
};
const FIT_PACKET = {
  requestId: 501, roleTitle: "Product Designer", companyDomain: "acme.com", verified: [], claimed: [],
  match: {
    state: "unknown", roleFunction: null, profileFunctions: [],
    label: "Not enough information to compare the field",
    detail: "The role or the seeker's stated profile does not name a field. SkipWait does not guess.",
  },
  noScoreNote: "No score, no ranking. SkipWait shows only what it checked and what the seeker stated.",
};
const EVIDENCE = { requestId: 501, pinnedWork: [], pastEmployers: [], aiBrief: { state: "not_requested" } };
const CHECKBOX_COPY = "I’ll refer only through acme.com’s official process and won’t accept anything in return.";

await mkdir(out, { recursive: true });
const results = [];
const browser = await chromium.launch();

async function openPage(width, height) {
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
      const body = names.map(name => ({ result: { data: { json: name === "auth.me" ? REFERRER : null } } }));
      return json(200, url.searchParams.get("batch") ? body : body[0]);
    }
    if (url.pathname === "/api/company-referrals/access") return json(200, ACCESS);
    if (url.pathname === `/api/company-referrals/${REQUEST.id}` && method === "GET") return json(200, { request: REQUEST });
    if (url.pathname === `/api/company-referrals/${REQUEST.id}/fit-packet`) return json(200, FIT_PACKET);
    if (url.pathname === `/api/company-referrals/${REQUEST.id}/evidence`) return json(200, EVIDENCE);
    if (url.pathname === "/api/notifications") return json(200, { notifications: [], unreadCount: 0 });
    if (url.pathname === "/api/account/preferences") return json(200, {});
    if (url.pathname === "/api/account/signup-language") return route.fulfill({ status: 204, body: "" });
    if (url.pathname.startsWith("/api/credits/summary")) return json(200, { summary: { totalAvailable: 4, plan: "free" } });
    if (url.pathname === "/api/auth/device-auto-prompt") return json(200, { show: false });
    if (url.pathname === "/api/auth/device-auto-prompt/availability") return json(200, { enabled: false, oneTap: false });
    if (url.pathname.startsWith("/api/account/both-roles-prompt")) return json(200, { show: false });
    unmocked.push(`${method} ${url.pathname}`);
    return json(404, { error: "not found" });
  });
  const errors = [];
  const page = await context.newPage();
  page.on("pageerror", error => errors.push(String(error)));
  await page.goto(`${origin}/referrer?request=${REQUEST.id}`, { waitUntil: "networkidle" });
  await page.getByRole("main").getByRole("heading", { name: /requesting your referral/ }).waitFor();
  return { context, page, errors, unmocked };
}

async function overflowOf(page) {
  return page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth }));
}

for (const [label, width, height] of [["1280", 1280, 800], ["390", 390, 844]]) {
  // 1. The gate: checkbox unchecked, approve disabled until both the vouch choice and the tick are given.
  {
    const { context, page, errors, unmocked } = await openPage(width, height);
    const checkbox = page.getByRole("checkbox", { name: CHECKBOX_COPY });
    const approve = page.getByRole("button", { name: /Approve referral/ });
    await checkbox.waitFor();
    assert.equal(await checkbox.isChecked(), false, `checkbox must start unchecked at ${label}`);
    assert.equal(await approve.getAttribute("aria-disabled"), "true", `approve must start disabled at ${label}`);
    await page.getByRole("radio", { name: "I know their work" }).check();
    assert.equal(await approve.getAttribute("aria-disabled"), "true", `vouch alone must not enable approve at ${label}`);
    await checkbox.check();
    assert.equal(await checkbox.isChecked(), true, `checkbox must be tickable at ${label}`);
    assert.equal(await approve.getAttribute("aria-disabled"), null, `vouch + tick must enable approve at ${label}`);
    const overflow = await overflowOf(page);
    assert.ok(overflow.scrollWidth <= overflow.clientWidth, `overflow at ${label}: ${overflow.scrollWidth} > ${overflow.clientWidth}`);
    await page.screenshot({ path: path.join(out, `review-${label}.png`), fullPage: true });
    results.push({ screen: "review", width, overflow, errors, unmocked, expected: "official-process checkbox unchecked by default; approve disabled until vouch + tick; enabled after both" });
    await context.close();
  }
  // 2. The initial untouched state (checkbox unchecked, approve disabled) for the record.
  {
    const { context, page, errors, unmocked } = await openPage(width, height);
    const checkbox = page.getByRole("checkbox", { name: CHECKBOX_COPY });
    const approve = page.getByRole("button", { name: /Approve referral/ });
    await checkbox.waitFor();
    assert.equal(await checkbox.isChecked(), false);
    assert.equal(await approve.getAttribute("aria-disabled"), "true");
    const overflow = await overflowOf(page);
    assert.ok(overflow.scrollWidth <= overflow.clientWidth, `overflow at ${label}: ${overflow.scrollWidth} > ${overflow.clientWidth}`);
    await page.screenshot({ path: path.join(out, `review-untouched-${label}.png`), fullPage: true });
    results.push({ screen: "review-untouched", width, overflow, errors, unmocked, expected: "checkbox unchecked and approve disabled on arrival" });
    await context.close();
  }
}

await browser.close();
server.close();
await writeFile(path.join(out, "results.json"), JSON.stringify({ requestId: REQUEST.id, checkboxCopy: CHECKBOX_COPY, results }, null, 2));
console.log(JSON.stringify(results.map(row => ({ screen: row.screen, width: row.width, overflow: row.overflow, errors: row.errors.length, unmocked: row.unmocked })), null, 2));
