// GROUP-candidate-ui local pixel proof (D-413 §6.10, D-475): fictional fixtures only.
// No account, provider or production write; every external request is blocked.
// Reproduce: pnpm build && node design/goal-ui/captures/groups/candidate/capture.mjs
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { chromium } from "playwright";

const directory = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(directory, "../../../../..");
const dist = path.resolve(process.argv[2] ?? path.join(root, "dist/public"));
const out = path.resolve(process.argv[3] ?? directory);
const indexHtml = await readFile(path.join(dist, "index.html"), "utf8");
const app = express();
app.use(express.static(dist, { index: false }));
app.get("*", (_request, response) => response.type("html").send(indexHtml));
const server = await new Promise(resolve => { const listening = app.listen(0, "127.0.0.1", () => resolve(listening)); });
const address = server.address();
assert.ok(address && typeof address === "object");
const origin = `http://127.0.0.1:${address.port}`;

const TOKEN = "fixture-claim-token-1234567890";
const ALLOCATION_ID = "11111111-1111-4111-8111-111111111111";
const DELEGATION_ID = "22222222-2222-4222-8222-222222222222";
const APPROVAL_ID = "33333333-3333-4333-8333-333333333333";
const SEEKER = { id: 22, name: "Ada Byron", email: "ada@fixture.example", role: "user", openId: "fixture-only", loginMethod: "fixture", createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-04T00:00:00.000Z" };
const PROPOSAL = {
  version: 1, id: APPROVAL_ID, groupId: "44444444-4444-4444-8444-444444444444", delegationId: DELEGATION_ID,
  delegationRevision: 1, buyerId: 11, candidateId: 22, jobUrl: "https://jobs.example.invalid/role/1",
  companySlug: "cedar-labs", candidateMessage: "I shipped the billing rewrite and cut checkout errors by half.",
  documentIds: [], acceptedCost: { units: 1, band: "mid", source: [{ bucket: "free", units: 1, cycleKey: "2026-12" }] },
  quoteFingerprint: "a".repeat(64), idempotencyKey: "b".repeat(64),
  createdAt: "2026-12-19T10:00:00.000Z", expiresAt: "2026-12-20T10:00:00.000Z", state: "proposed", approvedAt: null, requestId: null,
};
const QUOTE = {
  acceptedCost: { units: 1, band: "mid", source: [{ bucket: "free", units: 1, cycleKey: "2026-12" }] },
  coverageStatus: "covered", quoteFingerprint: "c".repeat(64),
};
const DELEGATION = {
  version: 1, id: DELEGATION_ID, groupId: "44444444-4444-4444-8444-444444444444", buyerId: 11, candidateId: 22,
  allocationId: ALLOCATION_ID, revision: 1, scope: "draft_and_propose", consentVersion: "group-consent-v1",
  consentedAt: "2026-12-19T10:00:00.000Z", expiresAt: "2026-12-26T10:00:00.000Z", revokedAt: null,
};

async function mockRoutes(context, state) {
  await context.addInitScript(() => {
    try {
      localStorage.setItem("skipwait:cookie-consent", "necessary");
      localStorage.setItem("sw:language-consent", "1");
      localStorage.setItem("skipwait:preferred-location-source", "cleared");
    } catch { /* before the origin document exists */ }
  });
  await context.route("**/*", async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.hostname !== "127.0.0.1") return route.abort("blockedbyclient");
    if (!url.pathname.startsWith("/api/")) return route.continue();
    const method = request.method();
    const json = (status, body) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (url.pathname.startsWith("/api/trpc/")) {
      const names = url.pathname.slice("/api/trpc/".length).split(",");
      const body = names.map(name => ({ result: { data: { json: name === "auth.me" ? (state.signedIn ? SEEKER : null) : null } } }));
      return json(200, url.searchParams.get("batch") ? body : body[0]);
    }
    if (url.pathname === `/api/group/claim/${TOKEN}` && method === "GET") return json(200, { allocationId: 7, returnPath: "/groups/claim", signInRequired: true });
    if (url.pathname === `/api/group/claim/${TOKEN}` && method === "POST") return json(200, { ok: true, allocationId: 7, alreadyClaimed: false });
    if (url.pathname === "/api/group-plans/proposals") return state.off ? json(404, { error: "Not found" }) : json(200, { proposals: state.proposals ?? [PROPOSAL] });
    if (url.pathname === `/api/group-plans/proposals/${APPROVAL_ID}`) return json(200, { role: "candidate", proposal: PROPOSAL, expired: false, sendable: true, quote: QUOTE });
    if (url.pathname === "/api/seeker/agents/resumes") return json(200, { resumes: [{ id: 5, fileName: "Ada-Byron-CV.pdf" }] });
    if (url.pathname === `/api/group-plans/delegations/${DELEGATION_ID}`) return json(200, { delegation: DELEGATION, status: "active" });
    if (url.pathname === "/api/company-referrals/access") return json(200, { verifiedCompanyAccess: false, workEmailDomain: null, companyName: null, companyInitials: null });
    if (url.pathname === "/api/company-referrals/mine") return json(200, { requests: [], slots: { plan: "free", planLabel: "Free", open: 0, cap: 3, full: false, nextPlan: null } });
    if (url.pathname === "/api/company-demand") return json(200, { companies: [] });
    if (url.pathname === "/api/skippie/access") return json(200, { available: false });
    if (url.pathname === "/api/account/signup-language" && method === "POST") return route.fulfill({ status: 204, body: "" });
    if (url.pathname === "/api/seeker-job-alerts") return json(200, { alerts: [] });
    if (url.pathname.startsWith("/api/credits/summary")) return json(200, { summary: { totalAvailable: 4 } });
    if (url.pathname === "/api/notifications/unread-count") return json(200, { count: 0 });
    if (url.pathname === "/api/notifications") return json(200, { notifications: [], unreadCount: 0 });
    if (url.pathname === "/api/account/preferences") return json(200, { preferences: { timeZone: "UTC", dateFormat: "mdy", language: "en" } });
    if (url.pathname === "/api/auth/passkey/availability") return json(200, { available: false });
    if (url.pathname === "/api/auth/passkey/list") return json(200, { passkeys: [] });
    if (url.pathname === "/api/auth/device-auto-prompt/availability") return json(200, { available: false });
    if (url.pathname === "/api/chargebee/banded/offer") return json(200, { offer: null });
    if (url.pathname === "/api/locations/default") return json(200, { location: "India", source: "network" });
    state.unmocked.push(`${method} ${url.pathname}`);
    return json(404, { error: "Fixture route not provided" });
  });
}

await mkdir(out, { recursive: true });
const report = {
  note: "Fictional local fixtures over the built production bundle; GROUP_PLAN_ENABLED is dark in production; no account, provider or production write.",
  sourceCommit: execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim(),
  browser: "", cases: [], captures: [],
};
const browser = await chromium.launch({ headless: true });
report.browser = browser.version();
let current = null;
async function capture(page, name) {
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() => window.scrollTo(0, 0));
  const overflow = await page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - innerWidth);
  assert.ok(overflow <= 0, `${name}: horizontal overflow ${overflow}`);
  const bytes = await page.screenshot({ path: path.join(out, `${name}.png`), fullPage: true, animations: "disabled" });
  report.captures.push({ name: `${name}.png`, width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20), horizontalOverflow: overflow, sha256: createHash("sha256").update(bytes).digest("hex") });
}

const CASES = [
  { name: "claim-signed-out", path: `/groups/claim/${TOKEN}`, signedIn: false },
  { name: "claim-confirm", path: `/groups/claim/${TOKEN}`, signedIn: true },
  { name: "claim-claimed", path: `/groups/claim/${TOKEN}`, signedIn: true, claim: true },
  { name: "permissions-proposals", path: "/groups/permissions", signedIn: true },
  { name: "permissions-proposal-detail", path: "/groups/permissions", signedIn: true, review: true },
  { name: "permissions-delegation", path: `/groups/permissions?allocation=${ALLOCATION_ID}`, signedIn: true },
  { name: "permissions-off", path: "/groups/permissions", signedIn: true, off: true },
];

try {
  for (const [label, width, height] of [["1280", 1280, 800], ["390", 390, 844]]) {
    for (const testCase of CASES) {
      const state = { signedIn: testCase.signedIn, off: Boolean(testCase.off), proposals: testCase.off ? [] : [PROPOSAL], unmocked: [], pageErrors: [] };
      current = state;
      const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, locale: "en-US", timezoneId: "UTC", reducedMotion: "reduce", serviceWorkers: "block" });
      try {
        await mockRoutes(context, state);
        const page = await context.newPage();
        page.on("pageerror", error => state.pageErrors.push(error.message));
        await page.goto(`${origin}${testCase.path}`, { waitUntil: "domcontentloaded", timeout: 45000 });
        if (testCase.claim) {
          await page.getByRole("button", { name: "Claim this seat" }).click({ timeout: 15000 });
          await page.getByText("Your seat is claimed.", { exact: true }).waitFor({ timeout: 15000 });
        }
        if (testCase.review) {
          await page.getByRole("button", { name: "Review proposal" }).click({ timeout: 15000 });
          await page.getByText(/1 referral request from this month’s free allowance/).waitFor({ timeout: 15000 });
        }
        if (!testCase.claim && !testCase.review) {
          await page.waitForTimeout(2500);
        }
        await capture(page, `${testCase.name}-${label}`);
        report.cases.push({ name: testCase.name, width, height, unmocked: state.unmocked, pageErrors: state.pageErrors });
        assert.deepEqual(state.pageErrors, [], `${testCase.name}: page errors`);
      } finally {
        await context.close();
      }
    }
  }
} finally {
  await browser.close();
  server.close();
}
await writeFile(path.join(out, "results.json"), `${JSON.stringify(report, null, 2)}\n`);
console.log(`captured ${report.captures.length} images`);
