// REFER-handoff proof (D-556, D-577): 1280/390 captures of the mounted claimed-review hand-off
// surface. Fictional data only; every /api request is answered over loopback by this script.
// Reproduce: pnpm build && node design/goal-ui/captures/refer-handoff/capture.mjs [dist dir] [out dir]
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
  id: 601, targetRoleUrl: "https://careers.acme.com/jobs/product-designer", companyDomain: "acme.com",
  candidateName: null, attachments: [{ mimeType: "application/pdf", fileSize: 184000 }],
};
const FIT_PACKET = {
  requestId: 601, roleTitle: "Product Designer", companyDomain: "acme.com", verified: [], claimed: [],
  match: {
    state: "unknown", roleFunction: null, profileFunctions: [],
    label: "Not enough information to compare the field",
    detail: "The role or the seeker's stated profile does not name a field. SkipWait does not guess.",
  },
  noScoreNote: "No score, no ranking. SkipWait shows only what it checked and what the seeker stated.",
};
const NOTE = "Priya owns this team; she can judge the fit in a minute.";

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
    if (url.pathname === "/api/referrer/handoff" && method === "POST") {
      const body = JSON.parse(String(request.postData() ?? "{}"));
      if (String(body.colleagueWorkEmail ?? "").includes("unknown")) {
        return json(404, { code: "colleague_not_found", error: "We could not find a verified colleague with that work email at your company." });
      }
      return json(201, { requestId: REQUEST.id, note: body.note, handedAt: "2026-12-18T12:00:00.000Z", replayed: false });
    }
    if (url.pathname === "/api/notifications") return json(200, { notifications: [], unreadCount: 0 });
    if (url.pathname === "/api/account/preferences") return json(200, {});
    if (url.pathname === "/api/account/signup-language") return route.fulfill({ status: 204, body: "" });
    if (url.pathname.startsWith("/api/credits/summary")) return json(200, { summary: { totalAvailable: 4, plan: "free" } });
    if (url.pathname === "/api/auth/device-auto-prompt") return json(200, { show: false });
    if (url.pathname.startsWith("/api/account/both-roles-prompt")) return json(200, { show: false });
    unmocked.push(`${method} ${url.pathname}`);
    return json(404, { error: "not found" });
  });
  const errors = [];
  const page = await context.newPage();
  page.on("pageerror", error => errors.push(String(error)));
  await page.goto(`${origin}/referrer?request=${REQUEST.id}`, { waitUntil: "networkidle" });
  return { context, page, errors, unmocked };
}

async function overflowOf(page) {
  return page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth }));
}

for (const [label, width, height] of [["1280", 1280, 800], ["390", 390, 844]]) {
  // 1. Mounted claimed review: the hand-off entry point sits under the decision, no raw URL or sample data.
  {
    const { context, page, errors, unmocked } = await openPage(width, height);
    await page.getByRole("main").getByRole("heading", { name: /requesting your referral/ }).waitFor();
    const trigger = page.getByRole("button", { name: "Hand off to a colleague" });
    await trigger.waitFor();
    assert.equal(await page.getByRole("button", { name: /Approve referral/ }).count(), 1);
    assert.equal(await page.getByRole("button", { name: "Decline respectfully" }).count(), 1);
    const overflow = await overflowOf(page);
    assert.ok(overflow.scrollWidth <= overflow.clientWidth, `overflow at ${label}: ${overflow.scrollWidth} > ${overflow.clientWidth}`);
    await page.screenshot({ path: path.join(out, `review-${label}.png`), fullPage: true });
    results.push({ screen: "review", width, overflow, errors, unmocked, expected: "Hand off to a colleague entry point mounted" });
    await context.close();
  }
  // 2. Panel open with the one-line form filled.
  {
    const { context, page, errors, unmocked } = await openPage(width, height);
    await page.getByRole("button", { name: "Hand off to a colleague" }).waitFor();
    await page.getByRole("button", { name: "Hand off to a colleague" }).click();
    await page.getByText("Know someone who works this team better?").waitFor();
    await page.getByLabel("Colleague's work email").fill("priya@acme.example");
    await page.getByLabel("One line for your colleague").fill(NOTE);
    await page.getByText(`${NOTE.length}/140`).waitFor();
    const overflow = await overflowOf(page);
    assert.ok(overflow.scrollWidth <= overflow.clientWidth, `overflow at ${label}: ${overflow.scrollWidth} > ${overflow.clientWidth}`);
    await page.screenshot({ path: path.join(out, `handoff-form-${label}.png`), fullPage: true });
    results.push({ screen: "handoff-form", width, overflow, errors, unmocked, expected: "one-line form with colleague email and 140-char counter" });
    await context.close();
  }
  // 3. Honest confirmation and the old holder's decision buttons disabled.
  {
    const { context, page, errors, unmocked } = await openPage(width, height);
    await page.getByRole("button", { name: "Hand off to a colleague" }).waitFor();
    await page.getByRole("button", { name: "Hand off to a colleague" }).click();
    await page.getByLabel("Colleague's work email").fill("priya@acme.example");
    await page.getByLabel("One line for your colleague").fill(NOTE);
    await page.getByRole("button", { name: "Hand off", exact: true }).click();
    await page.getByText("Handed off.", { exact: true }).waitFor();
    await page.getByText("Handed off to your colleague. They decide freely.").waitFor();
    assert.equal(await page.getByRole("button", { name: /Approve referral/ }).isDisabled(), true);
    assert.equal(await page.getByRole("button", { name: "Decline respectfully" }).isDisabled(), true);
    const overflow = await overflowOf(page);
    assert.ok(overflow.scrollWidth <= overflow.clientWidth, `overflow at ${label}: ${overflow.scrollWidth} > ${overflow.clientWidth}`);
    await page.screenshot({ path: path.join(out, `handoff-success-${label}.png`), fullPage: true });
    results.push({ screen: "handoff-success", width, overflow, errors, unmocked, expected: "Handed off. + decision buttons disabled" });
    await context.close();
  }
  // 4. Plain server refusal, never success.
  {
    const { context, page, errors, unmocked } = await openPage(width, height);
    await page.getByRole("button", { name: "Hand off to a colleague" }).waitFor();
    await page.getByRole("button", { name: "Hand off to a colleague" }).click();
    await page.getByLabel("Colleague's work email").fill("unknown@acme.example");
    await page.getByLabel("One line for your colleague").fill(NOTE);
    await page.getByRole("button", { name: "Hand off", exact: true }).click();
    const alert = page.getByRole("alert").filter({ hasText: "We could not find a verified colleague with that work email at your company." });
    await alert.waitFor();
    assert.equal(await page.getByText("Handed off.", { exact: true }).count(), 0);
    const overflow = await overflowOf(page);
    assert.ok(overflow.scrollWidth <= overflow.clientWidth, `overflow at ${label}: ${overflow.scrollWidth} > ${overflow.clientWidth}`);
    await page.screenshot({ path: path.join(out, `handoff-error-${label}.png`), fullPage: true });
    results.push({ screen: "handoff-error", width, overflow, errors, unmocked, expected: "plain colleague_not_found refusal, no success" });
    await context.close();
  }
}

await browser.close();
await new Promise(resolve => server.close(resolve));
await writeFile(path.join(out, "results.json"), JSON.stringify(results, null, 2));
for (const result of results) console.log(`${result.screen} ${result.width}: errors=${result.errors.length} overflow=${result.overflow.scrollWidth}/${result.overflow.clientWidth} unmocked=${JSON.stringify(result.unmocked)}`);
