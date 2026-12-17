// PREP-ui-release (D-476 (2)(f)) local pixel proof: the optional three-bullet prep note on an
// accepted referrer conversation. Fictional fixtures only; no account, no network beyond 127.0.0.1.
// Build under test has INSIDER_PREP_NOTE_ENABLED = true.
// Reproduce: pnpm build && node design/goal-ui/captures/insider-prep-note/capture.mjs [dist dir] [out dir]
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

const NOTE_BODY = [
  "Interview prep from your referrer",
  "What our first screen focuses on:\nA system-design discussion on reliability trade-offs.",
  "One thing to highlight from your background:\nYour incident review and the 40% latency cut.",
  "Public prep resource:\nhttps://engineering.acme.com/interview-guide",
  "General guidance only. Interview questions and outcomes are not guaranteed.",
].join("\n\n");
const DETAIL = { request: {
  id: 501, title: "Senior Backend Engineer", candidateMessage: "Built the billing reconciliation service handling 4M daily events.",
  targetRoleUrl: "https://careers.acme.com/jobs/123", companyDomain: "acme.com", companyName: "Acme Labs", companyInitials: "AL",
  jobFunction: "Engineering", candidateName: "Grace Seeker", referrerId: 7, status: "approved",
  attachments: [{ id: 1, fileName: "grace-resume.pdf", url: "https://files.acme.example/grace.pdf" }],
  decisionDueAt: null, referredDueAt: null, extensionUsed: false, vouchBasis: "profile_match",
} };

async function mock(context, state) {
  await context.addInitScript(() => { try { localStorage.setItem("skipwait:cookie-consent", "essential"); localStorage.setItem("sw:language-consent", "1"); localStorage.setItem("sw-signed-in", "1"); } catch {} });
  await context.route("**/*", async route => {
    const request = route.request(); const url = new URL(request.url());
    if (url.hostname !== "127.0.0.1") return route.abort();
    if (!url.pathname.startsWith("/api/")) return route.continue();
    const method = request.method();
    const json = (body, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (url.pathname.startsWith("/api/trpc/")) {
      const names = url.pathname.slice("/api/trpc/".length).split(",");
      const dataFor = name => name === "auth.me" ? { id: 7, name: "Ada Referrer", email: "ada@acme.com" } : null;
      const body = names.map(name => ({ result: { data: { json: dataFor(name) } } }));
      return json(url.searchParams.get("batch") ? body : body[0]);
    }
    if (url.pathname === "/api/company-referrals/mine") return json({ requests: [] });
    if (url.pathname === "/api/company-referrals/501/preview") return json({ error: "not found" }, 404);
    if (url.pathname === "/api/company-referrals/501") return json(DETAIL);
    if (url.pathname === "/api/company-referrals/501/conversation") return json({ messages: [], referenceId: null });
    if (url.pathname === "/api/company-referrals/501/prep-note") {
      if (method === "POST") { state.posts.push(JSON.parse(request.postData() ?? "{}")); return json({ note: { messageId: 44, body: NOTE_BODY }, replayed: false }, 201); }
      return json({ note: null });
    }
    if (url.pathname === "/api/company-referrals/access" || url.pathname === "/api/referrer/access") return json({ verifiedCompanyAccess: true, workEmailDomain: "acme.com", companyName: "Acme Labs", companyInitials: "AL" });
    if (url.pathname.startsWith("/api/credits/summary")) return json({ summary: { totalAvailable: 0 } });
    if (url.pathname === "/api/notifications/unread-count") return json({ count: 0 });
    if (url.pathname === "/api/notifications") return json({ notifications: [], unreadCount: 0 });
    if (url.pathname === "/api/account/preferences") return json({ preferences: { timeZone: "UTC", dateFormat: "mdy", language: "en" } });
    if (url.pathname === "/api/auth/passkey/availability") return json({ available: false });
    if (url.pathname === "/api/auth/passkey/list") return json({ passkeys: [] });
    if (url.pathname === "/api/skippie/access") return json({ available: false });
    if (url.pathname === "/api/company-response-time") return json({ version: 1, windowDays: 90, state: "insufficient" });
    if (url.pathname === "/api/account/signup-language" && method === "POST") return route.fulfill({ status: 204, body: "" });
    state.unmocked.push(`${method} ${url.pathname}`);
    return json({ error: "Fixture route not provided" }, 404);
  });
}

await mkdir(out, { recursive: true });
const browser = await chromium.launch();
const report = { note: "Fictional local fixtures; build has INSIDER_PREP_NOTE_ENABLED = true.", cases: [] };
try {
  for (const [label, width, height] of [["1280", 1280, 800], ["390", 390, 844], ["320", 320, 640]]) {
    const state = { unmocked: [], posts: [], pageErrors: [] };
    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, locale: "en-US", timezoneId: "UTC", reducedMotion: "reduce", serviceWorkers: "block" });
    try {
      await mock(context, state);
      const page = await context.newPage();
      page.on("pageerror", error => state.pageErrors.push(error.message));
      await page.goto(`${origin}/conversation/501`, { waitUntil: "domcontentloaded" });
      const card = page.getByTestId("insider-prep-note-card");
      await card.waitFor({ timeout: 30000 });
      await card.getByLabel("What our first screen focuses on").fill("A system-design discussion on reliability trade-offs.");
      await card.getByLabel("One thing to highlight from your background").fill("Your incident review and the 40% latency cut.");
      await card.getByLabel("Public prep resource / team blog link (optional)").fill("https://engineering.acme.com/interview-guide");
      await card.getByRole("checkbox").check();
      await page.evaluate(() => document.fonts.ready);
      await page.evaluate(() => window.scrollTo(0, 0));
      const overflow = await page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - innerWidth);
      assert.ok(overflow <= 0, `${label}: horizontal overflow ${overflow}`);
      const file = `prep-note-form-${label}.png`;
      await page.screenshot({ path: path.join(out, file), fullPage: true, animations: "disabled" });
      await card.getByRole("button", { name: "Share prep note" }).click();
      await page.getByTestId("insider-prep-note-sent").waitFor({ timeout: 15000 });
      const sentOverflow = await page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - innerWidth);
      assert.ok(sentOverflow <= 0, `${label}: sent horizontal overflow ${sentOverflow}`);
      const sentFile = `prep-note-sent-${label}.png`;
      await page.screenshot({ path: path.join(out, sentFile), fullPage: true, animations: "disabled" });
      report.cases.push({ label, width, height, overflow, sentOverflow, posts: state.posts, unmocked: [...new Set(state.unmocked)], pageErrors: state.pageErrors, files: [file, sentFile] });
      assert.equal(state.posts.length, 1, `${label}: one prep note POST`);
      assert.deepEqual(state.posts[0], { firstScreenFocus: "A system-design discussion on reliability trade-offs.", highlight: "Your incident review and the 40% latency cut.", publicResourceUrl: "https://engineering.acme.com/interview-guide", confidentialityConfirmed: true });
      assert.deepEqual(state.pageErrors, [], `${label}: page errors`);
    } finally { await context.close(); }
  }
} finally { await browser.close(); server.close(); }
await writeFile(path.join(out, "results.json"), `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify({ cases: report.cases.map(c => c.label), overflow: report.cases.map(c => c.overflow), posts: report.cases.map(c => c.posts.length), unmocked: report.cases[0].unmocked }));
